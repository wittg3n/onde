//! Only the fixed public chart and its Apple metadata requests use this client.
//! Re-read Windows settings on each refresh, including retries from the tray.
use crate::{diagnostics::record, regional};
use reqwest::{blocking::Client, header::RETRY_AFTER};
use serde_json::Value;
use std::{
    sync::OnceLock,
    time::{Duration, Instant},
};

// Share the budget across Charthaus and all metadata batches. A slow Apple
// lookup must not keep the cached carousel waiting for four full timeouts.
const REFRESH_BUDGET: Duration = Duration::from_secs(16);
const REQUEST_LIMIT: Duration = Duration::from_secs(12);

#[cfg(any(windows, test))]
fn https_server(settings: &str) -> Option<&str> {
    let server = if settings.contains('=') {
        settings.split(';').find_map(|part| {
            let (scheme, address) = part.split_once('=')?;
            scheme
                .trim()
                .eq_ignore_ascii_case("https")
                .then_some(address)
        })?
    } else {
        settings
    };
    Some(server.trim()).filter(|s| !s.is_empty())
}

#[cfg(windows)]
fn windows_proxy() -> Option<reqwest::Proxy> {
    use winreg::{RegKey, enums::HKEY_CURRENT_USER};
    // Keep reqwest's normal environment handling for explicitly configured shells.
    if ["HTTPS_PROXY", "ALL_PROXY"]
        .iter()
        .any(|k| std::env::var_os(k).is_some_and(|s| !s.is_empty()))
    {
        return None;
    }
    let settings = RegKey::predef(HKEY_CURRENT_USER)
        .open_subkey(r"Software\Microsoft\Windows\CurrentVersion\Internet Settings")
        .ok()?;
    if settings.get_value::<u32, _>("ProxyEnable").ok()? == 0 {
        return None;
    }
    let servers: String = settings.get_value("ProxyServer").ok()?;
    let proxy = reqwest::Proxy::https(https_server(&servers)?).ok()?;
    let bypass: String = settings.get_value("ProxyOverride").unwrap_or_default();
    let mut exceptions = bypass
        .split(';')
        .map(|s| s.trim().trim_start_matches("*."))
        .collect::<Vec<_>>();
    let env = std::env::var("NO_PROXY").unwrap_or_default();
    exceptions.push(&env);
    Some(proxy.no_proxy(reqwest::NoProxy::from_string(&exceptions.join(","))))
}

fn client() -> reqwest::Result<Client> {
    let builder = regional::public_client();
    #[cfg(windows)]
    let builder = match windows_proxy() {
        Some(proxy) => {
            record("chart client Windows proxy configured");
            builder.proxy(proxy)
        }
        None => builder,
    };
    builder.build()
}

fn fetch_json(
    mut send: impl FnMut(Duration) -> reqwest::Result<reqwest::blocking::Response>,
    service: &str,
    deadline: Instant,
) -> Result<Value, String> {
    let unreachable = || format!("Couldn't reach {service}.");
    let mut retried = false;
    loop {
        if retried {
            std::thread::sleep(
                Duration::from_millis(350).min(deadline.saturating_duration_since(Instant::now())),
            );
        }
        let remaining = deadline.saturating_duration_since(Instant::now());
        if remaining.is_zero() {
            record(&format!("chart {service} refresh deadline"));
            return Err(unreachable());
        }
        let response = match send(remaining.min(REQUEST_LIMIT)) {
            Ok(response) => response,
            Err(e) => {
                record(&format!(
                    "chart {service} transport connect={} timeout={}",
                    e.is_connect(),
                    e.is_timeout()
                ));
                if !retried && (e.is_connect() || e.is_timeout()) {
                    retried = true;
                    continue;
                }
                return Err(unreachable());
            }
        };
        let status = response.status();
        record(&format!("chart {service} HTTP {}", status.as_u16()));
        if !retried
            && matches!(status.as_u16(), 502..=504)
            && !response.headers().contains_key(RETRY_AFTER)
        {
            retried = true;
            continue;
        }
        if status.as_u16() == 429 {
            return Err(format!("{service} is receiving too many requests."));
        }
        if !status.is_success() {
            return Err(format!("{service} is temporarily unavailable."));
        }
        return regional::read_json(response).map_err(|reason| {
            record(&format!("chart {service} {reason}"));
            format!("{service} returned an unexpected catalog response.")
        });
    }
}

pub(super) fn fetcher() -> impl Fn(&str) -> Result<Value, String> {
    let http = OnceLock::new();
    let deadline = Instant::now() + REFRESH_BUDGET;
    move |url| {
        let service = if url == super::URL {
            "Charthaus"
        } else {
            "Apple Podcasts"
        };
        let client = http
            .get_or_init(client)
            .as_ref()
            .map_err(|_| super::UNAVAILABLE)?;
        fetch_json(
            |timeout| client.get(url).timeout(timeout).send(),
            service,
            deadline,
        )
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use tauri::http::Response;

    #[test]
    fn retries_gateway_failure_once_and_honors_rate_limits() {
        let mut responses = [
            Response::builder().status(502),
            Response::builder().status(200),
            Response::builder().status(429),
            Response::builder().status(503).header(RETRY_AFTER, "30"),
            Response::builder().status(504),
            Response::builder().status(502),
        ]
        .into_iter();
        let mut fetch = || {
            fetch_json(
                |timeout| {
                    assert!(timeout <= REQUEST_LIMIT);
                    Ok(responses
                        .next()
                        .expect("unexpected retry")
                        .body("[]")
                        .unwrap()
                        .into())
                },
                "Charthaus",
                Instant::now() + REFRESH_BUDGET,
            )
        };
        assert_eq!(fetch().unwrap(), serde_json::json!([]));
        assert!(fetch().unwrap_err().contains("too many requests"));
        assert!(fetch().unwrap_err().contains("temporarily unavailable"));
        assert!(fetch().unwrap_err().contains("temporarily unavailable"));
        assert!(responses.next().is_none());
        assert_eq!(
            fetch_json(|_| panic!("deadline expired"), "Charthaus", Instant::now()).unwrap_err(),
            "Couldn't reach Charthaus."
        );
    }
    #[test]
    fn selects_only_the_https_proxy_or_shared_server() {
        assert_eq!(https_server("127.0.0.1:8080"), Some("127.0.0.1:8080"));
        assert_eq!(
            https_server("http=a:80; HTTPS=b:81;socks=c:82"),
            Some("b:81")
        );
        assert_eq!(https_server("http=a:80"), None);
        assert_eq!(https_server("https= "), None);
    }
}
