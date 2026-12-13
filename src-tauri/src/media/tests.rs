use super::*;
use crate::catalog::{self, FeedInput, TestFile};
use serde_json::json;
use std::net::SocketAddr;

#[cfg(windows)]
#[test]
#[ignore = "opens an isolated Windows WebView; build the frontend and enable tauri/custom-protocol"]
fn windows_webview_catalog_art_and_playback() {
    use tauri::Manager;
    let profile = tempfile::tempdir().unwrap();
    let path = profile.path().join("onde.sqlite3");
    let (origin, feeds, upstream) = tauri::async_runtime::block_on(async {
        let (addr, upstream) = fixture().await;
        seed(&path, addr);
        let db = catalog::open(&path).unwrap();
        db.execute(
            "INSERT INTO directory_cache(request_key,fetched_at,payload) VALUES(?1,unixepoch(),?2)",
            [
                "https://api.podcastindex.org/api/1.0/podcasts/trending?max=24",
                r#"{"podcasts":[],"episodes":[],"categories":[]}"#,
            ],
        )
        .unwrap();
        (
            start(path.clone(), fixture_client(addr)).await.unwrap(),
            crate::archive::PublisherFeeds(fixture_client(addr).into()),
            upstream,
        )
    });
    let server = MediaServer::default();
    server.0.set(origin).unwrap();
    let mut context = tauri::generate_context!();
    context.config_mut().app.app_directories_override = Some(
        tauri::utils::config::AppDirectoriesOverride::Root(profile.path().into()),
    );
    let window = &mut context.config_mut().app.windows[0];
    window.visible = false;
    window.additional_browser_args=Some("--autoplay-policy=no-user-gesture-required --disable-background-timer-throttling --disable-renderer-backgrounding".into());
    let (done, result) = std::sync::mpsc::channel();
    let app = crate::app_builder(server, feeds)
        .any_thread()
        .on_page_load(|view, payload| {
            if matches!(payload.event(), tauri::webview::PageLoadEvent::Finished) {
                view.eval(include_str!("webview-test.js")).unwrap();
            }
        })
        .setup(move |app| {
            let window = app.get_webview_window("main").unwrap();
            let handle = app.handle().clone();
            std::thread::spawn(move || {
                let deadline = std::time::Instant::now() + Duration::from_secs(85);
                let mut answer = String::from("WebView did not report a result");
                while std::time::Instant::now() < deadline {
                    let (send, recv) = std::sync::mpsc::channel();
                    if window
                        .eval_with_callback("window.__ondeMediaCheck || ''", move |v| {
                            let _ = send.send(v);
                        })
                        .is_err()
                    {
                        break;
                    }
                    if let Ok(value) = recv.recv_timeout(Duration::from_secs(2)) {
                        let value = serde_json::from_str::<String>(&value).unwrap_or(value);
                        if value == "passed" || value.starts_with("failed ") {
                            answer = value;
                            break;
                        }
                    }
                    std::thread::sleep(Duration::from_millis(200));
                }
                let _ = done.send(answer);
                handle.exit(0);
            });
            Ok(())
        })
        .build(context)
        .unwrap();
    app.run_return(|_, _| {});
    upstream.abort();
    assert_eq!(
        result.recv_timeout(Duration::from_secs(3)).unwrap(),
        "passed"
    );
}

const COVER: &[u8] = include_bytes!("../../../src/assets/artwork/birdnote.webp");
const EPISODE_COVER: &[u8] = include_bytes!("../../../src/assets/artwork/atlas-obscura.webp");

fn wav() -> Vec<u8> {
    let samples = 8_000_u32 * 24;
    let mut b = Vec::new();
    b.extend(b"RIFF");
    b.extend((36 + samples).to_le_bytes());
    b.extend(b"WAVEfmt ");
    b.extend(16_u32.to_le_bytes());
    b.extend(1_u16.to_le_bytes());
    b.extend(1_u16.to_le_bytes());
    b.extend(8_000_u32.to_le_bytes());
    b.extend(8_000_u32.to_le_bytes());
    b.extend(1_u16.to_le_bytes());
    b.extend(8_u16.to_le_bytes());
    b.extend(b"data");
    b.extend(samples.to_le_bytes());
    b.extend((0..samples).map(|i| (128.0 + 18.0 * (i as f64 * 0.18).sin()) as u8));
    b
}

async fn fixture() -> (SocketAddr, tokio::task::JoinHandle<()>) {
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr = listener.local_addr().unwrap();
    let task = tokio::spawn(async move {
        let audio = Arc::new(wav());
        let feed_reads = Arc::new(std::sync::atomic::AtomicUsize::new(0));
        while let Ok((mut stream, _)) = listener.accept().await {
            let audio = audio.clone();
            let feed_reads = feed_reads.clone();
            tokio::spawn(async move {
                let mut bytes = Vec::new();
                let mut buf = [0; 1024];
                while !bytes.windows(4).any(|s| s == b"\r\n\r\n") && bytes.len() < 8192 {
                    let n = stream.read(&mut buf).await.unwrap_or(0);
                    if n == 0 {
                        return;
                    }
                    bytes.extend_from_slice(&buf[..n]);
                }
                let req = String::from_utf8_lossy(&bytes).to_ascii_lowercase();
                assert!(!req.contains("authorization:") && !req.contains("x-auth-key:"));
                let route = req.split_ascii_whitespace().nth(1).unwrap();
                if matches!(route, "/feed.xml" | "/older.xml") {
                    let mut xml =
                        String::from(r#"<rss xmlns:atom="http://www.w3.org/2005/Atom"><channel>"#);
                    let range = if route == "/feed.xml" {
                        if feed_reads.fetch_add(1, std::sync::atomic::Ordering::Relaxed) >= 2 {
                            xml.push_str(r#"<item><title>A new field recording</title><guid>new-release</guid><enclosure type="audio/wav" url="/no-range"/></item>"#);
                        }
                        xml.push_str(r#"<atom:link rel="next" href="older.xml"/>"#);
                        1..81
                    } else {
                        77..138
                    };
                    for n in range {
                        xml.push_str(&format!(r#"<item><title>Field tape {n}</title><guid>tape-{n}</guid><enclosure type="audio/wav" url="/audio.wav"/></item>"#));
                    }
                    xml.push_str("</channel></rss>");
                    send_headers(
                        &mut stream,
                        Status::OK,
                        "application/rss+xml",
                        Some(xml.len() as u64),
                        None,
                        false,
                        false,
                    )
                    .await
                    .unwrap();
                    let _ = stream.write_all(xml.as_bytes()).await;
                    return;
                }
                if route == "/redirect" || route == "/private" {
                    let target = if route == "/private" {
                        "http://127.0.0.1/private"
                    } else {
                        "/audio.wav"
                    };
                    let _=stream.write_all(format!("HTTP/1.1 302 Found\r\nLocation: {target}\r\nContent-Length: 0\r\nConnection: close\r\n\r\n").as_bytes()).await;
                    return;
                }
                let (mime, body) = match route {
                    "/cover" => ("image/webp", COVER),
                    "/episode-cover" => ("image/webp", EPISODE_COVER),
                    "/audio.wav" | "/no-range" => ("audio/wav", audio.as_slice()),
                    _ => ("text/html", b"<html>not an image</html>".as_slice()),
                };
                let range = req
                    .lines()
                    .find_map(|s| s.strip_prefix("range: ").and_then(Range::parse));
                let (lo, hi) = match range {
                    Some(Range::From(a, b)) => (
                        a,
                        b.unwrap_or(body.len() as u64 - 1)
                            .min(body.len() as u64 - 1),
                    ),
                    Some(Range::Suffix(n)) => {
                        ((body.len() as u64).saturating_sub(n), body.len() as u64 - 1)
                    }
                    None => (0, body.len() as u64 - 1),
                };
                let partial = range.is_some() && route != "/no-range";
                if partial && (lo > hi || lo >= body.len() as u64) {
                    let _ = send_headers(
                        &mut stream,
                        Status::RANGE_NOT_SATISFIABLE,
                        "text/plain",
                        Some(0),
                        Some(&format!("bytes */{}", body.len())),
                        true,
                        false,
                    )
                    .await;
                    return;
                }
                let (status, content, range) = if partial {
                    (
                        Status::PARTIAL_CONTENT,
                        &body[lo as usize..=hi as usize],
                        Some(format!("bytes {lo}-{hi}/{}", body.len())),
                    )
                } else {
                    (Status::OK, body, None)
                };
                let _ = send_headers(
                    &mut stream,
                    status,
                    mime,
                    Some(content.len() as u64),
                    range.as_deref(),
                    route != "/no-range",
                    false,
                )
                .await;
                if !req.starts_with("head ") {
                    let _ = stream.write_all(content).await;
                }
            });
        }
    });
    (addr, task)
}

fn fixture_client(addr: SocketAddr) -> Client {
    // Replace DNS only in this test. The app always uses PublicDns.
    let _ = rustls::crypto::ring::default_provider().install_default();
    Client::builder()
        .no_proxy()
        .redirect(reqwest::redirect::Policy::none())
        .resolve("media.publisher.example.org", addr)
        .build()
        .unwrap()
}

fn seed(path: &std::path::Path, addr: SocketAddr) -> (String, String, String) {
    let mut db = catalog::open(path).unwrap();
    let base = format!("http://media.publisher.example.org:{}", addr.port());
    let feed:FeedInput=serde_json::from_value(json!({
        "feedUrl":format!("{base}/feed.xml"),"title":"Field recordings","artworkUrl":format!("{base}/cover"),
        "episodes":[{"guid":"one","providerId":91234,"title":"At the river","enclosureUrl":format!("{base}/redirect"),"artworkUrl":format!("{base}/episode-cover"),"durationSeconds":24,"publishedAt":100},
                    {"guid":"two","title":"In the woods","enclosureUrl":format!("{base}/no-range"),"publishedAt":90}]
    })).unwrap();
    let id = catalog::cache_feed(&mut db, &feed).unwrap();
    let data = catalog::podcast(&db, id).unwrap().unwrap();
    let first = data
        .episodes
        .iter()
        .find(|e| e.title == "At the river")
        .unwrap();
    let second = data
        .episodes
        .iter()
        .find(|e| e.title == "In the woods")
        .unwrap();
    assert_ne!(first.artwork_id, first.podcast_artwork_id);
    assert!(second.artwork_id.is_none() && second.podcast_artwork_id.is_some());
    (
        data.podcast.artwork_id.unwrap(),
        first.audio_id.clone().unwrap(),
        second.audio_id.clone().unwrap(),
    )
}

#[test]
fn cached_catalog_migration_preserves_existing_enclosures() {
    let file = TestFile::new();
    {
        let db = rusqlite::Connection::open(&file.0).unwrap();
        for sql in [
            include_str!("../../migrations/001_catalog.sql"),
            include_str!("../../migrations/002_catalog_search.sql"),
            include_str!("../../migrations/003_directory_cache.sql"),
        ] {
            db.execute_batch(sql).unwrap();
        }
        db.execute_batch("PRAGMA user_version=3; INSERT INTO podcasts(id,feed_url,title) VALUES(5,'https://publisher.example.org/feed','Archive');
            INSERT INTO episodes(id,podcast_id,guid,enclosure_url,title) VALUES(8,5,'old','https://publisher.example.org/old.mp3','Before upgrade');").unwrap();
    }
    let db = catalog::open(&file.0).unwrap();
    let e = catalog::episode(&db, 8).unwrap().unwrap();
    let source = lookup(&file.0, e.audio_id.unwrap().parse().unwrap()).unwrap();
    assert_eq!(source.url, "https://publisher.example.org/old.mp3");
}

#[test]
fn native_media_streams_ranges_accepts_full_responses_and_caches_real_covers() {
    tauri::async_runtime::block_on(async {
        let file = TestFile::new();
        let (addr, publisher) = fixture().await;
        let (cover, audio, full) = seed(&file.0, addr);
        let origin = start(file.0.clone(), fixture_client(addr)).await.unwrap();
        let local = Client::builder().no_proxy().build().unwrap();
        let get = |id: &str| local.get(format!("{origin}{id}"));
        let art = get(&cover).send().await.unwrap();
        assert_eq!(art.headers()[header::CONTENT_TYPE], "image/webp");
        assert_eq!(art.bytes().await.unwrap().as_ref(), COVER);
        let response = get(&audio)
            .header(header::RANGE, "bytes=44-2047")
            .send()
            .await
            .unwrap();
        assert_eq!(response.status(), Status::PARTIAL_CONTENT);
        assert_eq!(
            response.headers()[header::CONTENT_RANGE],
            format!("bytes 44-2047/{}", wav().len())
        );
        assert_eq!(response.bytes().await.unwrap().as_ref(), &wav()[44..2048]);
        let response = get(&full)
            .header(header::RANGE, "bytes=0-")
            .send()
            .await
            .unwrap();
        assert_eq!(response.status(), Status::OK);
        assert_eq!(response.bytes().await.unwrap().as_ref(), wav().as_slice());
        let head = local.head(format!("{origin}{audio}")).send().await.unwrap();
        assert_eq!(head.headers()[header::CONTENT_TYPE], "audio/wav");
        assert_eq!(
            head.headers()[header::CONTENT_LENGTH],
            wav().len().to_string()
        );
        assert_eq!(
            get(&audio)
                .header(header::RANGE, "bytes=500000-")
                .send()
                .await
                .unwrap()
                .status(),
            Status::RANGE_NOT_SATISFIABLE
        );
        assert_eq!(
            get(&audio)
                .header(header::HOST, "wrong.example.org")
                .send()
                .await
                .unwrap()
                .status(),
            Status::NOT_FOUND
        );
        assert_eq!(
            get("999999").send().await.unwrap().status(),
            Status::NOT_FOUND
        );
        let base = format!("http://media.publisher.example.org:{}", addr.port());
        assert_eq!(
            publisher::fetch(
                &fixture_client(addr),
                &format!("{base}/private"),
                false,
                None
            )
            .await
            .unwrap_err(),
            Status::BAD_GATEWAY
        );
        assert_eq!(
            publisher::image(&fixture_client(addr), &format!("{base}/html"))
                .await
                .unwrap_err(),
            Status::UNSUPPORTED_MEDIA_TYPE
        );
        publisher.abort();
        assert_eq!(
            get(&cover)
                .send()
                .await
                .unwrap()
                .bytes()
                .await
                .unwrap()
                .as_ref(),
            COVER
        );
    })
}
