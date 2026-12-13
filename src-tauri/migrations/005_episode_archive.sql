CREATE TABLE episode_archives (
    podcast_id INTEGER PRIMARY KEY REFERENCES podcasts(id) ON DELETE CASCADE,
    root_checked INTEGER NOT NULL DEFAULT 0,
    directory_checked INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE episode_archive_documents (
    id INTEGER PRIMARY KEY,
    podcast_id INTEGER NOT NULL REFERENCES episode_archives(podcast_id) ON DELETE CASCADE,
    url TEXT NOT NULL,
    fetched INTEGER NOT NULL DEFAULT 0,
    UNIQUE (podcast_id, url)
);
CREATE INDEX episode_archive_pending ON episode_archive_documents(podcast_id,id) WHERE fetched=0;
CREATE INDEX episodes_by_podcast_id ON episodes(podcast_id,id);
