use crate::catalog::{canonical_url, public_ip};
use reqwest::{Client, Method, Response, StatusCode, dns, header, redirect};
use std::{io, net::SocketAddr, sync::Arc, time::Duration};
use url::Url;

pub(super) const MAX_AUDIO: u64 = 2 * 1024 * 1024 * 1024;
pub(super) const MAX_IMAGE: u64 = 8 * 1024 * 1024;
pub(super) type Result<T> = std::result::Result<T, StatusCode>;

struct PublicDns;

fn checked_addresses(addrs: Vec<SocketAddr>) -> io::Result<dns::Addrs> {
    if addrs.is_empty() || addrs.iter().any(|a| !public_ip(a.ip())) {
        crate::diagnostics::record("publisher DNS rejected non-public or empty addresses");
        eprintln!("[onde-media] DNS rejected: empty or non-public address (count={})", addrs.len());
        return Err(io::Error::other("Publisher address is unavailable"));
    }
    Ok(Box::new(addrs.into_iter()))
}

impl dns::Resolve for PublicDns {
    fn resolve(&self, name: dns::Name) -> dns::Resolving {
        Box::pin(async move {
            let answers = tokio::net::lookup_host((name.as_str(), 0)).await?.collect();
            Ok(checked_addresses(answers)?)
        })
    }
}

pub(crate) fn client() -> Result<Client> {
    let _ = rustls::crypto::ring::default_provider().install_default();
    Client::builder()
        .dns_resolver(Arc::new(PublicDns))
        .no_proxy()
        .redirect(redirect::Policy::none())
        .user_agent(concat!("onde/", env!("CARGO_PKG_VERSION")))
        .connect_timeout(Duration::from_secs(8))
        .read_timeout(Duration::from_secs(30))
        .build()
        .map_err(|_| StatusCode::SERVICE_UNAVAILABLE)
}

pub(crate) async fn fetch(
    client: &Client,
    source: &str,
    head: bool,
    range: Option<&str>,
) -> Result<Response> {
    let mut url = Url::parse(source).map_err(|_| {
        crate::diagnostics::record("publisher URL invalid");
        eprintln!("[onde-media] invalid publisher URL");
        StatusCode::BAD_GATEWAY
    })?;
    for hop in 0..=8 {
        let host = url.host_str().unwrap_or("unknown").to_owned();
        let safe = canonical_url(url.as_str()).map_err(|_| {
            crate::diagnostics::record("publisher destination rejected by URL safety policy");
            eprintln!("[onde-media] unsafe publisher URL: host={host}, hop={hop}");
            StatusCode::BAD_GATEWAY
        })?;
        let mut request = client
            .request(if head { Method::HEAD } else { Method::GET }, safe)
            .header(header::ACCEPT_ENCODING, "identity");
        if let Some(range) = range {
            request = request.header(header::RANGE, range);
        }
        let response = tokio::time::timeout(Duration::from_secs(20), request.send())
            .await
            .map_err(|_| {
                crate::diagnostics::record("publisher request timed out");
                eprintln!("[onde-media] publisher request timed out: host={host}, hop={hop}");
                StatusCode::GATEWAY_TIMEOUT
            })?
            .map_err(|error| {
                crate::diagnostics::record(&format!("publisher transport failure connect={} timeout={}", error.is_connect(), error.is_timeout()));
                eprintln!("[onde-media] publisher request failed: host={host}, hop={hop}, connect={}, timeout={}, request={}, body={}", error.is_connect(), error.is_timeout(), error.is_request(), error.is_body());
                StatusCode::BAD_GATEWAY
            })?;
        if !matches!(response.status().as_u16(), 301 | 302 | 303 | 307 | 308) {
            crate::diagnostics::record(&format!("publisher HTTP {}", response.status().as_u16()));
            return Ok(response);
        }
        let next = response
            .headers()
            .get(header::LOCATION)
            .and_then(|v| v.to_str().ok())
            .ok_or_else(|| {
                eprintln!("[onde-media] missing/invalid redirect Location: host={host}, hop={hop}");
                StatusCode::BAD_GATEWAY
            })?;
        url = url.join(next).map_err(|_| {
            eprintln!("[onde-media] invalid redirect URL: host={host}, hop={hop}");
            StatusCode::BAD_GATEWAY
        })?;
    }
    eprintln!("[onde-media] publisher redirect limit exceeded");
    Err(StatusCode::BAD_GATEWAY)
}

pub(super) fn image_type(bytes: &[u8]) -> Option<&'static str> {
    if bytes.starts_with(b"\x89PNG\r\n\x1a\n") {
        Some("image/png")
    } else if bytes.starts_with(&[255, 216, 255]) {
        Some("image/jpeg")
    } else if bytes.starts_with(b"GIF87a") || bytes.starts_with(b"GIF89a") {
        Some("image/gif")
    } else if bytes.starts_with(b"RIFF") && bytes.get(8..12) == Some(b"WEBP") {
        Some("image/webp")
    } else if bytes.get(4..8) == Some(b"ftyp")
        && matches!(bytes.get(8..12), Some(b"avif" | b"avis"))
    {
        Some("image/avif")
    } else {
        None
    }
}

pub(super) async fn image(client: &Client, url: &str) -> Result<(&'static str, Vec<u8>)> {
    let mut response = fetch(client, url, false, None).await?;
    if response.status() != StatusCode::OK {
        return Err(StatusCode::BAD_GATEWAY);
    }
    if response.content_length().is_some_and(|n| n > MAX_IMAGE) {
        return Err(StatusCode::PAYLOAD_TOO_LARGE);
    }
    let mut bytes = Vec::new();
    while let Some(chunk) = response
        .chunk()
        .await
        .map_err(|_| StatusCode::BAD_GATEWAY)?
    {
        if bytes.len() + chunk.len() > MAX_IMAGE as usize {
            return Err(StatusCode::PAYLOAD_TOO_LARGE);
        }
        bytes.extend_from_slice(&chunk);
    }
    Ok((
        image_type(&bytes).ok_or(StatusCode::UNSUPPORTED_MEDIA_TYPE)?,
        bytes,
    ))
}

pub(super) fn audio_type(mime: &str, path: &str) -> Result<&'static str> {
    let mime = mime
        .split(';')
        .next()
        .unwrap_or("")
        .trim()
        .to_ascii_lowercase();
    Ok(match mime.as_str() {
        "audio/mpeg" | "audio/mp3" | "audio/x-mpeg" | "audio/x-mp3" | "audio/mpeg3" => "audio/mpeg",
        "audio/mp4" | "video/mp4" | "audio/m4a" | "audio/x-m4a" => "audio/mp4",
        "audio/aac" | "audio/aacp" | "audio/x-aac" => "audio/aac",
        "audio/ogg" | "audio/opus" | "application/ogg" => "audio/ogg",
        "audio/wav" | "audio/wave" | "audio/x-wav" | "audio/vnd.wave" => "audio/wav",
        "audio/flac" | "audio/x-flac" => "audio/flac",
        "audio/webm" | "video/webm" => "audio/webm",
        "" | "application/octet-stream" | "binary/octet-stream" | "application/mp3" => match path
            .rsplit('.')
            .next()
            .unwrap_or("")
            .to_ascii_lowercase()
            .as_str()
        {
            "mp3" => "audio/mpeg",
            "m4a" | "m4b" | "mp4" => "audio/mp4",
            "aac" => "audio/aac",
            "ogg" | "opus" => "audio/ogg",
            "wav" => "audio/wav",
            "flac" => "audio/flac",
            "webm" => "audio/webm",
            _ => "application/octet-stream",
        },
        _ => return Err(StatusCode::UNSUPPORTED_MEDIA_TYPE),
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn resolver_checks_the_addresses_used_by_the_connector() {
        let public: SocketAddr = "1.1.1.1:0".parse().unwrap();
        assert_eq!(
            checked_addresses(vec![public]).unwrap().next(),
            Some(public)
        );
        for addr in [
            "127.0.0.1:0",
            "10.1.2.3:0",
            "[::1]:0",
            "[::ffff:127.0.0.1]:0",
        ] {
            assert!(checked_addresses(vec![public, addr.parse().unwrap()]).is_err());
        }
        assert!(checked_addresses(vec![]).is_err());
    }
}
