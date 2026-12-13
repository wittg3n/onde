use reqwest::{
    StatusCode,
    blocking::{Client, Response},
    header::{ACCEPT, AUTHORIZATION, HeaderMap, HeaderValue, RETRY_AFTER},
    redirect,
};
use serde_json::Value;
use sha1::{Digest, Sha1};
use std::{
    fmt::Write,
    io::Read,
    sync::OnceLock,
    time::{Duration, SystemTime, UNIX_EPOCH},
};
use url::Url;

const MAX_BYTES: usize = 2 * 1024 * 1024;
const KEY: &str = "PODCAST_INDEX_API_KEY";
const SECRET: &str = "PODCAST_INDEX_API_SECRET";

#[derive(Clone, Copy, Debug, PartialEq)]
pub(super) enum Failure {
    Credentials,
    Authentication,
    Offline,
    RateLimited,
    NotFound,
    Unavailable,
    Invalid,
    TooLarge,
    Clock,
}

impl Failure {
    pub(super) fn message(self) -> &'static str {
        match self {
            Self::NotFound => "Podcast Index could not find this resource.",
            Self::Credentials => {
                "Set PODCAST_INDEX_API_KEY and PODCAST_INDEX_API_SECRET for the desktop app."
            }
            Self::Authentication => {
                "Podcast Index rejected the credentials. Check the key, secret and system clock."
            }
            Self::Offline => "Couldn’t reach Podcast Index. Check your connection and try again.",
            Self::RateLimited => "Podcast Index is receiving too many requests. Try again later.",
            Self::Unavailable => "Podcast Index is temporarily unavailable.",
            Self::Invalid => "Podcast Index returned an unexpected catalog response.",
            Self::TooLarge => "The Podcast Index response exceeded the size limit.",
            Self::Clock => "The system clock could not be used to sign this request.",
        }
    }
}

pub(super) fn unix_time() -> Result<i64, Failure> {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs() as i64)
        .map_err(|_| Failure::Clock)
}

struct Credentials {
    key: String,
    secret: String,
}

impl Credentials {
    fn read() -> Result<Self, Failure> {
        let key = std::env::var(KEY).ok();
        let secret = std::env::var(SECRET).ok();
        #[cfg(debug_assertions)]
        let (key, secret) = if key.is_none() && secret.is_none() {
            let (mut key, mut secret) = (None, None);
            let file = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../.env");
            if let Ok(entries) = dotenvy::from_path_iter(file) {
                for entry in entries {
                    let (name, value) = entry.map_err(|_| Failure::Credentials)?;
                    match name.as_str() {
                        KEY => key = Some(value),
                        SECRET => secret = Some(value),
                        _ => {}
                    }
                }
            }
            (key, secret)
        } else {
            (key, secret)
        };
        let key = key
            .filter(|v| !v.trim().is_empty())
            .ok_or(Failure::Credentials)?;
        let secret = secret
            .filter(|v| !v.trim().is_empty())
            .ok_or(Failure::Credentials)?;
        Ok(Self { key, secret })
    }

    fn headers(&self, now: i64) -> Result<HeaderMap, Failure> {
        let date = now.to_string();
        let digest = Sha1::new()
            .chain_update(self.key.as_bytes())
            .chain_update(self.secret.as_bytes())
            .chain_update(date.as_bytes())
            .finalize();
        let mut key = HeaderValue::from_str(&self.key).map_err(|_| Failure::Credentials)?;
        key.set_sensitive(true);
        let mut hex = String::with_capacity(40);
        for byte in digest {
            write!(hex, "{byte:02x}").expect("writing to a String");
        }
        let mut signature = HeaderValue::from_str(&hex).map_err(|_| Failure::Credentials)?;
        signature.set_sensitive(true);
        let mut headers = HeaderMap::new();
        headers.insert("x-auth-key", key);
        headers.insert(
            "x-auth-date",
            HeaderValue::from_str(&date).map_err(|_| Failure::Clock)?,
        );
        headers.insert(AUTHORIZATION, signature);
        headers.insert(ACCEPT, HeaderValue::from_static("application/json"));
        Ok(headers)
    }
}

fn client() -> Result<&'static Client, Failure> {
    static CLIENT: OnceLock<Result<Client, Failure>> = OnceLock::new();
    CLIENT
        .get_or_init(|| {
            let _ = rustls::crypto::ring::default_provider().install_default();
            Client::builder()
                .https_only(true)
                .redirect(redirect::Policy::none())
                .user_agent(concat!("onde/", env!("CARGO_PKG_VERSION")))
                .connect_timeout(Duration::from_secs(3))
                .timeout(Duration::from_secs(8))
                .build()
                .map_err(|_| Failure::Unavailable)
        })
        .as_ref()
        .map_err(|e| *e)
}

fn bounded_json(input: impl Read, length: Option<u64>, limit: usize) -> Result<Value, Failure> {
    if length.is_some_and(|n| n > limit as u64) {
        return Err(Failure::TooLarge);
    }
    let mut bytes = Vec::new();
    input
        .take(limit as u64 + 1)
        .read_to_end(&mut bytes)
        .map_err(|_| Failure::Offline)?;
    if bytes.len() > limit {
        return Err(Failure::TooLarge);
    }
    serde_json::from_slice(&bytes).map_err(|_| Failure::Invalid)
}

fn status_policy(
    status: StatusCode,
    retry_after: Option<&HeaderValue>,
) -> (Failure, Option<Duration>) {
    let delay = match retry_after {
        None => Some(Duration::from_millis(350)),
        Some(v) => v
            .to_str()
            .ok()
            .and_then(|s| s.parse::<u64>().ok())
            .filter(|s| *s <= 2)
            .map(Duration::from_secs),
    };
    match status {
        StatusCode::NOT_FOUND => (Failure::NotFound, None),
        StatusCode::UNAUTHORIZED | StatusCode::FORBIDDEN => (Failure::Authentication, None),
        StatusCode::TOO_MANY_REQUESTS => (Failure::RateLimited, delay),
        StatusCode::BAD_GATEWAY | StatusCode::SERVICE_UNAVAILABLE | StatusCode::GATEWAY_TIMEOUT => {
            (Failure::Unavailable, delay)
        }
        _ => (Failure::Invalid, None),
    }
}

fn with_retry<T>(
    mut attempt: impl FnMut() -> Result<T, (Failure, Option<Duration>)>,
    wait: impl FnOnce(Duration),
) -> Result<T, Failure> {
    match attempt() {
        Ok(value) => Ok(value),
        Err((_, Some(delay))) => {
            wait(delay);
            attempt().map_err(|(error, _)| error)
        }
        Err((error, None)) => Err(error),
    }
}

pub(super) fn fetch(url: &Url) -> Result<Value, Failure> {
    fetch_with_limit(url, MAX_BYTES)
}

pub(super) fn fetch_with_limit(url: &Url, limit: usize) -> Result<Value, Failure> {
    // The operation enum constructs this URL. A second boundary also protects
    // the signer if another caller is added later.
    if url.origin().ascii_serialization() != "https://api.podcastindex.org"
        || !url.username().is_empty()
        || url.password().is_some()
        || !url.path().starts_with("/api/1.0/")
    {
        return Err(Failure::Invalid);
    }
    let credentials = Credentials::read()?;
    let client = client()?;
    let response: Response = with_retry(
        || {
            let headers = credentials
                .headers(unix_time().map_err(|e| (e, None))?)
                .map_err(|e| (e, None))?;
            let response = client
                .get(url.clone())
                .headers(headers)
                .send()
                .map_err(|e| {
                    (
                        Failure::Offline,
                        (e.is_connect() || e.is_timeout()).then(|| Duration::from_millis(350)),
                    )
                })?;
            if !response.status().is_success() {
                return Err(status_policy(
                    response.status(),
                    response.headers().get(RETRY_AFTER),
                ));
            }
            Ok(response)
        },
        std::thread::sleep,
    )?;
    let size = response.content_length();
    bounded_json(response, size, limit)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::cell::Cell;

    #[test]
    fn signing_uses_the_contract_and_marks_authentication_headers_sensitive() {
        let auth = Credentials {
            key: "sample-key".into(),
            secret: "sample-secret".into(),
        };
        let headers = auth.headers(1_700_000_000).unwrap();
        assert_eq!(&headers["x-auth-date"], "1700000000");
        assert_eq!(&headers["x-auth-key"], "sample-key");
        assert_eq!(
            &headers[AUTHORIZATION],
            "ff0963cf733a33c7fc3a9edd8938e9c176c43a9c"
        );
        assert!(headers["x-auth-key"].is_sensitive() && headers[AUTHORIZATION].is_sensitive());
        assert!(headers.values().all(|v| v.as_bytes() != b"sample-secret"));
    }

    #[test]
    fn rejects_other_destinations_and_redirects_before_following_them() {
        for invalid in [
            "http://api.podcastindex.org/api/1.0/search/byterm",
            "https://example.org/api/1.0/search/byterm",
            "https://api.podcastindex.org/other",
            "https://api.podcastindex.org:8443/api/1.0/other",
            "https://user@api.podcastindex.org/api/1.0/other",
        ] {
            assert_eq!(fetch(&Url::parse(invalid).unwrap()), Err(Failure::Invalid));
        }
        assert_eq!(
            status_policy(StatusCode::TEMPORARY_REDIRECT, None),
            (Failure::Invalid, None)
        );
    }

    #[test]
    fn bounds_declared_and_streamed_bytes_and_rejects_malformed_json() {
        assert_eq!(
            bounded_json("{}".as_bytes(), Some(MAX_BYTES as u64 + 1), MAX_BYTES),
            Err(Failure::TooLarge)
        );
        assert_eq!(
            bounded_json(std::io::repeat(b'x'), None, MAX_BYTES),
            Err(Failure::TooLarge)
        );
        assert_eq!(
            bounded_json("broken".as_bytes(), None, MAX_BYTES),
            Err(Failure::Invalid)
        );
        assert_eq!(
            bounded_json("[]".as_bytes(), Some(2), MAX_BYTES).unwrap(),
            serde_json::json!([])
        );
    }

    #[test]
    fn retries_only_once_for_transient_failures_and_respects_retry_after() {
        let attempts = Cell::new(0);
        let result: Result<(), _> = with_retry(
            || {
                attempts.set(attempts.get() + 1);
                Err(status_policy(
                    StatusCode::SERVICE_UNAVAILABLE,
                    Some(&HeaderValue::from_static("1")),
                ))
            },
            |delay| assert_eq!(delay, Duration::from_secs(1)),
        );
        assert_eq!(attempts.get(), 2);
        assert_eq!(result, Err(Failure::Unavailable));
        for status in [StatusCode::UNAUTHORIZED, StatusCode::FORBIDDEN] {
            assert_eq!(status_policy(status, None), (Failure::Authentication, None));
        }
        assert_eq!(
            status_policy(
                StatusCode::TOO_MANY_REQUESTS,
                Some(&HeaderValue::from_static("30"))
            ),
            (Failure::RateLimited, None)
        );
        assert_eq!(
            status_policy(StatusCode::TOO_MANY_REQUESTS, None).1,
            Some(Duration::from_millis(350))
        );
        let refused: Result<(), _> = with_retry(
            || Err((Failure::Authentication, None)),
            |_| panic!("unexpected retry"),
        );
        assert_eq!(refused, Err(Failure::Authentication));
    }
}
