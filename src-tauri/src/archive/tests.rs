use super::*;
use crate::catalog::TestFile;
use std::{
    cell::{Cell, RefCell},
    collections::HashSet,
};
use url::Url;

const NOW: i64 = 1_800_000_000;
const BASE: &str = "https://publisher.example.org/series/main.xml";

fn podcast(db: &Connection) {
    db.execute(
        "INSERT INTO podcasts(id,feed_url,title) VALUES(1,?1,'Field notes')",
        [BASE],
    )
    .unwrap();
}

fn source(url: &str, start: i32, end: i32, next: &str) -> feed::Document {
    let mut xml = format!(
        r#"<rss xmlns:atom="http://www.w3.org/2005/Atom" xmlns:itunes="http://www.itunes.com/dtds/podcast-1.0.dtd"><channel><title>Field notes</title><atom:link rel="next" href="{next}"/><itunes:image href="/cover.png"/>"#
    );
    for n in start..end {
        let date = if n % 4 == 0 {
            ""
        } else {
            "<pubDate>Wed, 02 Oct 2002 13:00:00 GMT</pubDate>"
        };
        xml.push_str(&format!(r#"<item><guid>ep-{n}</guid><title>Episode {n}</title>{date}<enclosure type="audio/mpeg" url="/media/{n}.mp3"/></item>"#));
    }
    xml.push_str("</channel></rss>");
    feed::parse(&Url::parse(url).unwrap(), xml.as_bytes()).unwrap()
}

fn resume(page: &Page) -> Option<Position> {
    page.next_cursor
        .as_ref()
        .map(|s| serde_json::from_str::<Cursor>(s).unwrap().position)
}

#[test]
fn loads_a_thousand_plus_publisher_items_and_linked_pages_once_across_restart() {
    let file = TestFile::new();
    let mut db = catalog::open(&file.0).unwrap();
    podcast(&db);
    let requests = RefCell::new(Vec::new());
    let fetch = |url: &str| {
        requests.borrow_mut().push(url.to_owned());
        Ok(if url == BASE {
            source(url, 0, 1051, "older.xml")
        } else {
            source(url, 1020, 1137, "main.xml")
        })
    };
    let mut page = load(&mut db, 1, None, NOW, &fetch).unwrap();
    let mut seen = HashSet::new();
    let mut pages = 0;
    loop {
        pages += 1;
        assert!(page.episodes.len() <= PAGE_SIZE as usize);
        for item in &page.episodes {
            assert!(seen.insert(item.id.clone()), "duplicate {}", item.id);
            assert!(item.audio_id.is_some() && item.podcast_artwork_id.is_some());
        }
        let Some(next) = resume(&page) else { break };
        if pages == 3 {
            drop(db);
            db = catalog::open(&file.0).unwrap();
        }
        page = load(&mut db, 1, Some(next), NOW, &fetch).unwrap();
        assert!(pages < 50);
    }
    assert_eq!(seen.len(), 1137);
    assert_eq!(
        &*requests.borrow(),
        &[BASE, "https://publisher.example.org/series/older.xml"]
    );
    let offline = |_: &str| -> Result<feed::Document, String> {
        panic!("cached archive made a network request")
    };
    let mut page = load(&mut db, 1, None, NOW + 42, &offline).unwrap();
    let mut titles: Vec<String> = Vec::new();
    let mut dates = Vec::new();
    loop {
        titles.extend(page.episodes.iter().map(|e| e.title.clone()));
        dates.extend(
            page.episodes
                .iter()
                .map(|e| (e.published_at, e.id.parse::<i64>().unwrap())),
        );
        let Some(next) = resume(&page) else { break };
        page = load(&mut db, 1, Some(next), NOW + 42, &offline).unwrap();
    }
    assert_eq!(titles.len(), 1137);
    assert!(dates.windows(2).all(|pair| pair[0] > pair[1]));
}

#[test]
fn failed_link_can_be_retried_without_replaying_the_first_page() {
    let file = TestFile::new();
    let mut db = catalog::open(&file.0).unwrap();
    podcast(&db);
    let calls = Cell::new(0);
    let fetch = |url: &str| {
        calls.set(calls.get() + 1);
        if url == BASE {
            Ok(source(url, 0, 12, "older.xml"))
        } else if calls.get() == 2 {
            Err("Publisher temporarily offline".into())
        } else {
            Ok(source(url, 10, 20, "main.xml"))
        }
    };
    let page = load(&mut db, 1, None, NOW, &fetch).unwrap();
    assert_eq!(page.episodes.len(), 12);
    assert_eq!(
        load(&mut db, 1, resume(&page), NOW, &fetch).err().unwrap(),
        "Publisher temporarily offline"
    );
    let recovered = load(&mut db, 1, resume(&page), NOW, &fetch).unwrap();
    assert_eq!(recovered.episodes.len(), 8);
    assert!(recovered.next_cursor.is_none());
    assert_eq!(calls.get(), 3);
}

#[test]
fn atom_entries_use_scoped_media_dates_and_archive_links() {
    let url = Url::parse(BASE).unwrap();
    let xml=br#"<feed xmlns="http://www.w3.org/2005/Atom" xmlns:itunes="urn:itunes" xml:base="/audio/">
        <icon>series.jpg</icon><link rel="prev-archive" href="archive.xml"/><link rel="next" href="page2.xml"/>
        <entry xml:base="season/"><id>episode-one</id><title>Stones &amp; Sea &#x26; Sky</title>
        <published>2025-01-03T08:30:00Z</published><itunes:duration>1:02:03</itunes:duration>
        <summary><![CDATA[An interview.]]></summary><itunes:image href="one.jpg"/>
        <link rel="next" href="wrong"/><link rel="enclosure" type="audio/mpeg" href="ep.mp3"/></entry></feed>"#;
    let doc = feed::parse(&url, xml).unwrap();
    let e = &doc.episodes[0];
    assert_eq!(
        doc.links,
        [
            "https://publisher.example.org/audio/archive.xml",
            "https://publisher.example.org/audio/page2.xml"
        ]
    );
    assert_eq!(
        doc.artwork.as_deref(),
        Some("https://publisher.example.org/audio/series.jpg")
    );
    assert_eq!(e.title, "Stones & Sea & Sky");
    assert_eq!(e.duration_seconds, Some(3723));
    assert_eq!(e.description, "An interview.");
    assert!(e.published_at.is_some());
    assert_eq!(
        e.enclosure_url.as_deref(),
        Some("https://publisher.example.org/audio/season/ep.mp3")
    );
    assert_eq!(
        e.artwork_url.as_deref(),
        Some("https://publisher.example.org/audio/season/one.jpg")
    );
    for corrupt in [
        "<html>Gateway error</html>",
        "<rss><channel><item>",
        "<!DOCTYPE feed><feed/>",
    ] {
        assert!(feed::parse(&url, corrupt.as_bytes()).is_err());
    }
}
