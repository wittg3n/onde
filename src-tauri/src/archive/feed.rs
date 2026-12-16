use crate::{
    catalog::{self, EpisodeInput},
    media::publisher,
};
use quick_xml::{
    Reader, XmlVersion,
    events::{BytesStart, Event},
};
use std::time::Duration;
use time::{
    OffsetDateTime,
    format_description::well_known::{Rfc2822, Rfc3339},
};
use url::Url;

const INVALID: &str = "The publisher returned an unreadable episode feed.";
const UNAVAILABLE: &str = "Couldn't reach the publisher's episode feed.";
const MAX_BYTES: usize = 64 * 1024 * 1024;
const XML: XmlVersion = XmlVersion::Implicit1_0;

#[derive(Default)]
pub(crate) struct Document {
    pub language: Option<String>,
    pub episodes: Vec<EpisodeInput>,
    pub artwork: Option<String>,
    pub links: Vec<String>,
}

pub(super) async fn download(
    client: &reqwest::Client,
    url: &str,
) -> Result<(Url, Vec<u8>), String> {
    let mut response = publisher::fetch(client, url, false, None)
        .await
        .map_err(|_| UNAVAILABLE)?;
    if !response.status().is_success() {
        return Err(UNAVAILABLE.into());
    }
    let too_large = "This publisher feed exceeds the 64 MB document limit.";
    if response
        .content_length()
        .is_some_and(|n| n > MAX_BYTES as u64)
    {
        return Err(too_large.into());
    }
    let base = response.url().clone();
    let mut bytes = Vec::new();
    while let Some(chunk) = response.chunk().await.map_err(|_| UNAVAILABLE)? {
        if bytes.len() + chunk.len() > MAX_BYTES {
            return Err(too_large.into());
        }
        bytes.extend_from_slice(&chunk);
    }
    Ok((base, bytes))
}

pub(super) fn fetch(client: &reqwest::Client, url: &str) -> Result<Document, String> {
    let (base, bytes) = tauri::async_runtime::block_on(async {
        tokio::time::timeout(Duration::from_secs(60), download(client, url)).await
    })
    .map_err(|_| UNAVAILABLE)??;
    parse(&base, &bytes).inspect_err(|_| crate::diagnostics::record("publisher feed parse failed"))
}

fn attr(tag: &BytesStart<'_>, name: &str) -> Option<String> {
    let value = tag.try_get_attribute(name).ok()??;
    value.normalized_value(XML).ok().map(|s| s.into_owned())
}

fn resource(base: &Url, value: &str) -> Option<String> {
    let value = value.trim();
    if value.is_empty() {
        return None;
    }
    catalog::canonical_url(base.join(value).ok()?.as_str()).ok()
}

fn duration(value: &str) -> Option<i64> {
    let mut parts = value.split(':');
    let mut seconds = parts.next()?.parse::<u32>().ok()? as i64;
    for (i, part) in parts.enumerate() {
        let n = part.parse::<u32>().ok()?;
        if i >= 2 || n >= 60 {
            return None;
        }
        seconds = seconds * 60 + i64::from(n);
    }
    Some(seconds)
}

fn clip(value: &str, max: usize) -> &str {
    let value = value.trim();
    &value[..value.floor_char_boundary(max.min(value.len()))]
}

struct Frame {
    name: String,
    base: Url,
}

// Read one RSS/Atom document. Track the feed and entry depths so that an
// episode's links, artwork or nested HTML cannot become the archive cursor.
pub(super) fn parse(base: &Url, bytes: &[u8]) -> Result<Document, String> {
    let mut reader = Reader::from_reader(bytes);
    reader.config_mut().expand_empty_elements = true;
    let mut out = Document::default();
    let mut stack: Vec<Frame> = Vec::new();
    let mut feed_depth = None;
    let mut entry: Option<(usize, EpisodeInput)> = None;
    let mut field = String::new();
    let mut seen_feed = false;
    loop {
        match reader.read_event().map_err(|_| INVALID)? {
            Event::Start(tag) => {
                if stack.len() >= 96 {
                    return Err(INVALID.into());
                }
                let name = tag.local_name().as_ref().to_ascii_lowercase();
                let parent = stack.last().map(|f| f.name.as_str());
                let parent_base = stack.last().map(|f| &f.base).unwrap_or(base);
                let base = attr(&tag, "xml:base")
                    .and_then(|v| parent_base.join(&v).ok())
                    .unwrap_or_else(|| parent_base.clone());
                let depth = stack.len() + 1;
                if (parent == Some("rss") && name == "channel") || (depth == 1 && name == "feed") {
                    seen_feed = true;
                    feed_depth = Some(depth);
                    out.language = attr(&tag, "xml:lang");
                } else if feed_depth == Some(depth - 1) && matches!(name.as_str(), "item" | "entry")
                {
                    entry = Some((depth, EpisodeInput::default()));
                } else if let Some((at, ep)) = &mut entry {
                    if depth == *at + 1 {
                        field.clear();
                        let mime = attr(&tag, "type").unwrap_or_default().to_ascii_lowercase();
                        match name.as_str() {
                            "enclosure" if !mime.starts_with("image/") => {
                                ep.enclosure_url = ep
                                    .enclosure_url
                                    .take()
                                    .or_else(|| resource(&base, &attr(&tag, "url")?));
                            }
                            "link"
                                if attr(&tag, "rel").as_deref() == Some("enclosure")
                                    && !mime.starts_with("image/") =>
                            {
                                ep.enclosure_url = ep
                                    .enclosure_url
                                    .take()
                                    .or_else(|| resource(&base, &attr(&tag, "href")?));
                            }
                            "content" if mime.starts_with("audio/") => {
                                ep.enclosure_url = ep
                                    .enclosure_url
                                    .take()
                                    .or_else(|| resource(&base, &attr(&tag, "url")?));
                            }
                            "image" | "thumbnail" => {
                                ep.artwork_url = resource(
                                    &base,
                                    &attr(&tag, "href")
                                        .or_else(|| attr(&tag, "url"))
                                        .unwrap_or_default(),
                                )
                                .or(ep.artwork_url.take());
                            }
                            _ => {}
                        }
                    }
                } else if feed_depth == Some(depth - 1) {
                    field.clear();
                    match name.as_str() {
                        "link" => {
                            let rel = attr(&tag, "rel").unwrap_or_default().to_ascii_lowercase();
                            if matches!(rel.as_str(), "next" | "prev-archive")
                                && let Some(url) =
                                    attr(&tag, "href").and_then(|s| resource(&base, &s))
                            {
                                out.links.push(url);
                            }
                        }
                        "image" => {
                            if let Some(image) =
                                attr(&tag, "href").and_then(|s| resource(&base, &s))
                            {
                                out.artwork = Some(image)
                            }
                        }
                        _ => {}
                    }
                } else if parent == Some("image") && name == "url" {
                    field.clear();
                }
                stack.push(Frame { name, base });
            }
            Event::Text(text) => {
                if field.len() < 131072 {
                    field.push_str(&text.xml_content(XML));
                }
            }
            Event::CData(text) => {
                if field.len() < 131072 {
                    field.push_str(&text.xml_content(XML));
                }
            }
            Event::GeneralRef(entity) if field.len() < 131072 => {
                if let Some(ch) = entity.resolve_char_ref().map_err(|_| INVALID)? {
                    field.push(ch);
                } else if let Some(value) = quick_xml::escape::resolve_predefined_entity(&entity) {
                    field.push_str(value);
                }
            }
            Event::End(_) => {
                let depth = stack.len();
                let frame = stack.pop().ok_or(INVALID)?;
                let value = field.trim();
                if let Some((at, ep)) = &mut entry {
                    if depth == *at + 1 && !value.is_empty() {
                        match frame.name.as_str() {
                            "title" => ep.title = clip(value, 4096).into(),
                            "guid" | "id" if value.len() <= 8192 => ep.guid = Some(value.into()),
                            "description" | "summary" | "encoded" | "content"
                                if ep.description.is_empty() =>
                            {
                                ep.description = clip(value, 16384).into()
                            }
                            "duration" => ep.duration_seconds = duration(value),
                            "pubdate" | "published" | "updated" | "date"
                                if ep.published_at.is_none() || frame.name == "published" =>
                            {
                                ep.published_at = OffsetDateTime::parse(value, &Rfc2822)
                                    .or_else(|_| OffsetDateTime::parse(value, &Rfc3339))
                                    .ok()
                                    .map(|v| v.unix_timestamp())
                                    .or(ep.published_at);
                            }
                            _ => {}
                        }
                    }
                    if depth == *at {
                        let (_, ep) = entry.take().unwrap();
                        if !ep.title.is_empty() && (ep.guid.is_some() || ep.enclosure_url.is_some())
                        {
                            out.episodes.push(ep);
                        }
                    }
                } else if feed_depth == Some(depth - 1) && frame.name == "language" && !value.is_empty() {
                    out.language = Some(clip(value, 128).into());
                } else if out.artwork.is_none()
                    && (matches!(frame.name.as_str(), "icon" | "logo")
                        && feed_depth == Some(depth - 1)
                        || frame.name == "url"
                            && stack.last().is_some_and(|f| f.name == "image")
                            && feed_depth == depth.checked_sub(2))
                {
                    out.artwork = resource(&frame.base, value);
                }
                if feed_depth == Some(depth) {
                    feed_depth = None;
                }
            }
            Event::DocType(_) => return Err(INVALID.into()),
            Event::Eof if stack.is_empty() && seen_feed => return Ok(out),
            Event::Eof => return Err(INVALID.into()),
            _ => {}
        }
    }
}

#[cfg(test)]
mod language_tests {
    use super::*;
    #[test]
    fn reads_only_feed_language() {
        let base = Url::parse("https://example.org/feed").unwrap();
        let xml = br#"<rss><channel><language>en-US</language><item><title>A</title><language>fr</language><guid>1</guid></item></channel></rss>"#;
        assert_eq!(parse(&base, xml).unwrap().language.as_deref(), Some("en-US"));
    }
}
