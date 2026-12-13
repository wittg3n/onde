CREATE TABLE podcasts (
    id INTEGER PRIMARY KEY,
    provider_id INTEGER UNIQUE CHECK (provider_id > 0),
    feed_url TEXT NOT NULL,
    title TEXT NOT NULL,
    creator TEXT NOT NULL DEFAULT '',
    description TEXT NOT NULL DEFAULT '',
    category TEXT NOT NULL DEFAULT '',
    language TEXT NOT NULL DEFAULT ''
);
CREATE TABLE feed_urls (
    url TEXT PRIMARY KEY,
    podcast_id INTEGER NOT NULL REFERENCES podcasts(id) ON DELETE CASCADE
);
CREATE INDEX feed_urls_by_podcast ON feed_urls(podcast_id);

CREATE TABLE episodes (
    id INTEGER PRIMARY KEY,
    podcast_id INTEGER NOT NULL REFERENCES podcasts(id) ON DELETE CASCADE,
    provider_id INTEGER CHECK (provider_id > 0),
    guid TEXT,
    enclosure_url TEXT,
    title TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    duration_seconds INTEGER CHECK (duration_seconds >= 0),
    published_at INTEGER,
    UNIQUE (podcast_id, provider_id),
    UNIQUE (podcast_id, guid)
);
CREATE INDEX episodes_by_date ON episodes(podcast_id, published_at DESC, id DESC);
CREATE INDEX episodes_by_enclosure ON episodes(podcast_id, enclosure_url);
