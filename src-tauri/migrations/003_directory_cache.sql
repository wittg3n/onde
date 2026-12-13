CREATE TABLE directory_cache (
    request_key TEXT PRIMARY KEY,
    fetched_at INTEGER NOT NULL,
    partial INTEGER NOT NULL DEFAULT 0 CHECK(partial IN (0, 1)),
    payload TEXT NOT NULL
);
CREATE INDEX directory_cache_by_age ON directory_cache(fetched_at);
