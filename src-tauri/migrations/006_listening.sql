CREATE TABLE listening_activity (
    id INTEGER PRIMARY KEY,
    episode_id INTEGER UNIQUE REFERENCES episodes(id) ON DELETE CASCADE,
    directory_id INTEGER UNIQUE,
    orphan TEXT,
    played INTEGER,
    liked INTEGER,
    position REAL NOT NULL DEFAULT 0,
    duration REAL NOT NULL DEFAULT 0,
    CHECK ((episode_id IS NULL) != (directory_id IS NULL))
);
CREATE INDEX listening_recent ON listening_activity(played DESC);
CREATE INDEX listening_likes ON listening_activity(liked DESC);
CREATE INDEX episodes_by_directory ON episodes(provider_id) WHERE provider_id IS NOT NULL;

CREATE TABLE subscriptions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    podcast_id INTEGER NOT NULL UNIQUE REFERENCES podcasts(id) ON DELETE CASCADE,
    followed_at INTEGER NOT NULL,
    checked_at INTEGER
);
CREATE TABLE subscription_episodes (
    subscription_id INTEGER NOT NULL REFERENCES subscriptions(id) ON DELETE CASCADE,
    episode_id INTEGER NOT NULL REFERENCES episodes(id) ON DELETE CASCADE,
    notice_at INTEGER,
    is_read INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (subscription_id,episode_id)
);
CREATE INDEX release_inbox ON subscription_episodes(notice_at DESC) WHERE notice_at IS NOT NULL;

CREATE TABLE discovery_cache (
    name TEXT PRIMARY KEY,
    updated_at INTEGER NOT NULL,
    value TEXT NOT NULL
);
