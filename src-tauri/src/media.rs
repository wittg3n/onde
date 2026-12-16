pub(crate) mod publisher;
#[cfg(test)]
mod tests;

use crate::{catalog, catalog_commands::catalog_path};
use publisher::{MAX_AUDIO, Result};
use reqwest::{Client, StatusCode as Status, header};
use rusqlite::{OptionalExtension, params};
use std::{
    path::PathBuf,
    sync::Arc,
    time::{Duration, SystemTime, UNIX_EPOCH},
};
use tauri::{AppHandle, State};
use tokio::{
    io::{AsyncReadExt, AsyncWriteExt},
    net::{TcpListener, TcpStream},
    sync::{OnceCell, Semaphore},
    time::timeout,
};

#[derive(Default)]
pub(crate) struct MediaServer(OnceCell<String>);

#[tauri::command]
pub(crate) async fn get_media_origin(
    app: AppHandle,
    state: State<'_, MediaServer>,
) -> std::result::Result<String, String> {
    let path = catalog_path(&app)?;
    state
        .0
        .get_or_try_init(|| async { start(path, publisher::client()?).await })
        .await
        .cloned()
        .map_err(|status: Status| {
            crate::diagnostics::record(&format!("media listener startup failed HTTP {}", status.as_u16()));
            "Couldn't start the local media player. Try again.".to_string()
        })
}

struct Service {
    host: String,
    prefix: String,
    db: PathBuf,
    client: Client,
    images: Semaphore,
    audio: Semaphore,
}

async fn start(db: PathBuf, client: Client) -> Result<String> {
    let listener = TcpListener::bind((std::net::Ipv4Addr::LOCALHOST, 0))
        .await
        .map_err(|_| Status::SERVICE_UNAVAILABLE)?;
    let host = listener
        .local_addr()
        .map_err(|_| Status::SERVICE_UNAVAILABLE)?
        .to_string();
    let prefix = format!("/{}/", uuid::Uuid::new_v4().simple());
    let origin = format!("http://{host}{prefix}");
    let service = Arc::new(Service {
        host,
        prefix,
        db,
        client,
        images: Semaphore::new(6),
        audio: Semaphore::new(6),
    });
    tauri::async_runtime::spawn(async move {
        let connections = Arc::new(Semaphore::new(64));
        while let Ok((mut socket, _)) = listener.accept().await {
            let Ok(slot) = connections.clone().try_acquire_owned() else {
                continue;
            };
            let service = service.clone();
            tokio::spawn(async move {
                let _slot = slot;
                if let Err(status) = serve(&mut socket, &service).await {
                    crate::diagnostics::record(&format!("media local HTTP {}", status.as_u16()));
                    let _ = send_headers(
                        &mut socket,
                        status,
                        "text/plain",
                        Some(0),
                        None,
                        false,
                        false,
                    )
                    .await;
                }
            });
        }
    });
    crate::diagnostics::record("media loopback listener ready");
    Ok(origin)
}

#[derive(Clone, Copy, Debug, PartialEq)]
enum Range {
    From(u64, Option<u64>),
    Suffix(u64),
}

impl Range {
    fn parse(value: &str) -> Option<Self> {
        fn decimal(s: &str) -> Option<u64> {
            if s.is_empty() || !s.bytes().all(|c| c.is_ascii_digit()) {
                None
            } else {
                s.parse().ok()
            }
        }
        let (start, end) = value.strip_prefix("bytes=")?.split_once('-')?;
        if start.is_empty() {
            return decimal(end).filter(|n| *n > 0).map(Self::Suffix);
        }
        let first = decimal(start)?;
        let last = if end.is_empty() {
            None
        } else {
            Some(decimal(end)?)
        };
        if last.is_some_and(|last| last < first) {
            return None;
        }
        Some(Self::From(first, last))
    }

    fn matches(self, start: u64, end: u64, total: u64) -> bool {
        match self {
            Self::From(first, last) => start == first && last.is_none_or(|last| end <= last),
            Self::Suffix(n) => start == total.saturating_sub(n) && end == total - 1,
        }
    }
}

struct Request {
    id: i64,
    head: bool,
    range: Option<String>,
}

async fn read_request(socket: &mut TcpStream, service: &Service) -> Result<Request> {
    let mut buffer = [0; 8192];
    let mut used = 0;
    loop {
        if used == buffer.len() {
            return Err(Status::REQUEST_HEADER_FIELDS_TOO_LARGE);
        }
        let n = socket
            .read(&mut buffer[used..])
            .await
            .map_err(|_| Status::BAD_REQUEST)?;
        if n == 0 {
            return Err(Status::BAD_REQUEST);
        }
        used += n;
        let mut headers = [httparse::EMPTY_HEADER; 40];
        let mut request = httparse::Request::new(&mut headers);
        if request
            .parse(&buffer[..used])
            .map_err(|_| Status::BAD_REQUEST)?
            .is_partial()
        {
            continue;
        }
        let head = match request.method {
            Some("HEAD") => true,
            Some("GET") => false,
            _ => return Err(Status::METHOD_NOT_ALLOWED),
        };
        let path = request
            .path
            .and_then(|p| p.strip_prefix(&service.prefix))
            .ok_or(Status::NOT_FOUND)?;
        let id = path
            .parse::<i64>()
            .ok()
            .filter(|v| *v > 0 && path.bytes().all(|c| c.is_ascii_digit()))
            .ok_or(Status::NOT_FOUND)?;
        let mut host = false;
        let mut range = None;
        for field in request.headers {
            if field.name.eq_ignore_ascii_case("host") {
                if host || field.value != service.host.as_bytes() {
                    return Err(Status::NOT_FOUND);
                }
                host = true;
            } else if field.name.eq_ignore_ascii_case("range") {
                let s =
                    std::str::from_utf8(field.value).map_err(|_| Status::RANGE_NOT_SATISFIABLE)?;
                if range.is_some() || Range::parse(s).is_none() {
                    return Err(Status::RANGE_NOT_SATISFIABLE);
                }
                range = Some(s.to_owned());
            }
        }
        if !host {
            return Err(Status::NOT_FOUND);
        }
        return Ok(Request { id, head, range });
    }
}

struct Artwork {
    mime: String,
    bytes: Vec<u8>,
    fetched: i64,
}
struct Source {
    kind: String,
    url: String,
    cached: Option<Artwork>,
}

fn lookup(path: &std::path::Path, id: i64) -> Result<Source> {
    let db = catalog::open(path).map_err(|_| Status::INTERNAL_SERVER_ERROR)?;
    db.query_row(
        "SELECT m.kind,m.url,c.mime,c.bytes,c.fetched_at FROM publisher_media m
        LEFT JOIN artwork_cache c ON c.media_id=m.id WHERE m.id=?1",
        [id],
        |r| {
            let cached = match r.get::<_, Option<String>>(2)? {
                Some(mime) => Some(Artwork {
                    mime,
                    bytes: r.get(3)?,
                    fetched: r.get(4)?,
                }),
                None => None,
            };
            Ok(Source {
                kind: r.get(0)?,
                url: r.get(1)?,
                cached,
            })
        },
    )
    .optional()
    .map_err(|_| Status::INTERNAL_SERVER_ERROR)?
    .ok_or(Status::NOT_FOUND)
}

fn store_art(path: &std::path::Path, id: i64, art: &Artwork) -> rusqlite::Result<()> {
    let mut db = rusqlite::Connection::open(path)?;
    db.busy_timeout(Duration::from_secs(3))?;
    let tx = db.transaction()?;
    tx.execute("INSERT INTO artwork_cache(media_id,fetched_at,mime,bytes) VALUES(?1,?2,?3,?4)
        ON CONFLICT(media_id) DO UPDATE SET fetched_at=excluded.fetched_at,mime=excluded.mime,bytes=excluded.bytes",
        params![id,art.fetched,art.mime,art.bytes])?;
    tx.execute_batch("DELETE FROM artwork_cache WHERE media_id IN (SELECT media_id FROM
        (SELECT media_id,sum(length(bytes)) OVER (ORDER BY fetched_at DESC,media_id DESC) AS size FROM artwork_cache)
        WHERE size>50331648)")?;
    tx.commit()
}

async fn serve(socket: &mut TcpStream, service: &Service) -> Result<()> {
    let request = timeout(Duration::from_secs(5), read_request(socket, service))
        .await
        .map_err(|_| Status::REQUEST_TIMEOUT)??;
    let path = service.db.clone();
    let id = request.id;
    let source = tokio::task::spawn_blocking(move || lookup(&path, id))
        .await
        .map_err(|_| Status::INTERNAL_SERVER_ERROR)??;
    if source.kind == "image" {
        let _slot = service
            .images
            .acquire()
            .await
            .map_err(|_| Status::SERVICE_UNAVAILABLE)?;
        let now = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap_or_default()
            .as_secs() as i64;
        let art = match source.cached {
            Some(art) if (0..604800).contains(&(now - art.fetched)) => art,
            previous => match publisher::image(&service.client, &source.url).await {
                Ok((mime, bytes)) => {
                    let art = Artwork {
                        mime: mime.into(),
                        bytes,
                        fetched: now,
                    };
                    let path = service.db.clone();
                    tokio::task::spawn_blocking(move || {
                        let _ = store_art(&path, id, &art);
                        art
                    })
                    .await
                    .map_err(|_| Status::INTERNAL_SERVER_ERROR)?
                }
                Err(error) => previous.ok_or(error)?,
            },
        };
        let mime = publisher::image_type(&art.bytes).ok_or(Status::UNSUPPORTED_MEDIA_TYPE)?;
        if send_headers(
            socket,
            Status::OK,
            mime,
            Some(art.bytes.len() as u64),
            None,
            false,
            true,
        )
        .await
        .is_ok()
            && !request.head
        {
            let _ = write_bytes(socket, &art.bytes).await;
        }
        return Ok(());
    }
    let _slot = service
        .audio
        .acquire()
        .await
        .map_err(|_| Status::SERVICE_UNAVAILABLE)?;
    let result = stream_audio(socket, &service.client, &source.url, request).await;
    if let Err(status) = &result {
        eprintln!("[onde-media] audio id={id} failed: local status={status}");
    }
    result
}

fn partial_bounds(value: &str, request: Range) -> Result<(u64, String)> {
    let (interval, total) = value
        .strip_prefix("bytes ")
        .and_then(|v| v.split_once('/'))
        .ok_or(Status::BAD_GATEWAY)?;
    let (start, end) = interval.split_once('-').ok_or(Status::BAD_GATEWAY)?;
    let number = |v: &str| v.parse::<u64>().map_err(|_| Status::BAD_GATEWAY);
    let (start, end, total) = (number(start)?, number(end)?, number(total)?);
    if start > end || end >= total || total > MAX_AUDIO || !request.matches(start, end, total) {
        return Err(Status::BAD_GATEWAY);
    }
    Ok((end - start + 1, format!("bytes {start}-{end}/{total}")))
}

async fn stream_audio(
    socket: &mut TcpStream,
    client: &Client,
    url: &str,
    request: Request,
) -> Result<()> {
    let mut upstream =
        publisher::fetch(client, url, request.head, request.range.as_deref()).await?;
    let status = upstream.status();
    crate::diagnostics::record(&format!("audio upstream HTTP {}", status.as_u16()));
    let headers = upstream.headers();
    eprintln!(
        "[onde-media] audio id={} upstream host={} status={} request_range={:?} content_type={:?} content_range={:?} content_length={:?}",
        request.id, upstream.url().host_str().unwrap_or("unknown"), status,
        request.range, headers.get(header::CONTENT_TYPE),
        headers.get(header::CONTENT_RANGE), headers.get(header::CONTENT_LENGTH)
    );
    let mut length = headers
        .get(header::CONTENT_LENGTH)
        .map(|v| {
            v.to_str()
                .ok()
                .and_then(|s| s.parse::<u64>().ok())
                .ok_or(Status::BAD_GATEWAY)
        })
        .transpose()?;
    if status == Status::RANGE_NOT_SATISFIABLE {
        let range = headers
            .get(header::CONTENT_RANGE)
            .and_then(|v| v.to_str().ok())
            .and_then(|v| v.strip_prefix("bytes */"))
            .and_then(|v| v.parse::<u64>().ok())
            .map(|n| format!("bytes */{n}"));
        let _ = send_headers(
            socket,
            status,
            "text/plain",
            Some(0),
            range.as_deref(),
            true,
            false,
        )
        .await;
        return Ok(());
    }
    if !matches!(status, Status::OK | Status::PARTIAL_CONTENT) {
        eprintln!("[onde-media] upstream HTTP status rejected: {status}");
        return Err(Status::BAD_GATEWAY);
    }
    let range = if status == Status::PARTIAL_CONTENT {
        let range = request
            .range
            .as_deref()
            .and_then(Range::parse)
            .ok_or(Status::BAD_GATEWAY)?;
        let value = headers
            .get(header::CONTENT_RANGE)
            .and_then(|v| v.to_str().ok())
            .ok_or(Status::BAD_GATEWAY)?;
        let (expected, normalized) = partial_bounds(value, range).map_err(|status| {
            eprintln!("[onde-media] invalid or mismatched Content-Range");
            status
        })?;
        if length.is_some_and(|n| n != expected) {
            eprintln!("[onde-media] Content-Length does not match Content-Range: expected={expected}, received={length:?}");
            return Err(Status::BAD_GATEWAY);
        }
        length = Some(expected);
        Some(normalized)
    } else {
        None
    };
    if length.is_some_and(|n| n > MAX_AUDIO) {
        return Err(Status::PAYLOAD_TOO_LARGE);
    }
    let mime = publisher::audio_type(
        headers
            .get(header::CONTENT_TYPE)
            .and_then(|v| v.to_str().ok())
            .unwrap_or(""),
        upstream.url().path(),
    )?;
    let seekable = range.is_some()
        || headers
            .get(header::ACCEPT_RANGES)
            .is_some_and(|v| v.as_bytes().eq_ignore_ascii_case(b"bytes"));
    if send_headers(
        socket,
        status,
        mime,
        length,
        range.as_deref(),
        seekable,
        false,
    )
    .await
    .is_err()
        || request.head
    {
        return Ok(());
    }
    let mut remaining = length.unwrap_or(MAX_AUDIO);
    while let Ok(Some(chunk)) = upstream.chunk().await {
        if chunk.len() as u64 > remaining || write_bytes(socket, &chunk).await.is_err() {
            break;
        }
        remaining -= chunk.len() as u64;
    }
    Ok(())
}

async fn write_bytes(socket: &mut TcpStream, bytes: &[u8]) -> std::io::Result<()> {
    timeout(Duration::from_secs(30), socket.write_all(bytes)).await?
}

async fn send_headers(
    socket: &mut TcpStream,
    status: Status,
    mime: &str,
    length: Option<u64>,
    range: Option<&str>,
    seekable: bool,
    cache: bool,
) -> std::io::Result<()> {
    use std::fmt::Write;
    let mut out = format!(
        "HTTP/1.1 {} {}\r\nConnection: close\r\nContent-Type: {mime}\r\nX-Content-Type-Options: nosniff\r\nContent-Security-Policy: default-src 'none'; sandbox\r\n",
        status.as_u16(),
        status.canonical_reason().unwrap_or("Error")
    );
    if let Some(len) = length {
        write!(out, "Content-Length: {len}\r\n").unwrap()
    }
    if let Some(range) = range {
        write!(out, "Content-Range: {range}\r\n").unwrap()
    }
    if seekable {
        out.push_str("Accept-Ranges: bytes\r\n")
    }
    out.push_str(if cache {
        "Cache-Control: private, max-age=86400\r\n\r\n"
    } else {
        "Cache-Control: no-store\r\n\r\n"
    });
    write_bytes(socket, out.as_bytes()).await
}
