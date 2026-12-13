CREATE TABLE publisher_media (
    id INTEGER PRIMARY KEY,
    kind TEXT NOT NULL CHECK(kind IN ('image','audio')),
    url TEXT NOT NULL,
    UNIQUE(kind,url)
);
ALTER TABLE podcasts ADD COLUMN artwork_id INTEGER REFERENCES publisher_media(id);
ALTER TABLE episodes ADD COLUMN artwork_id INTEGER REFERENCES publisher_media(id);
ALTER TABLE episodes ADD COLUMN audio_id INTEGER REFERENCES publisher_media(id);

INSERT INTO publisher_media(kind,url)
SELECT DISTINCT 'audio',enclosure_url FROM episodes WHERE enclosure_url IS NOT NULL AND enclosure_url <> '';
UPDATE episodes SET audio_id = (SELECT id FROM publisher_media WHERE kind='audio' AND url=episodes.enclosure_url)
WHERE enclosure_url IS NOT NULL;

CREATE TABLE artwork_cache (
    media_id INTEGER PRIMARY KEY REFERENCES publisher_media(id) ON DELETE CASCADE,
    fetched_at INTEGER NOT NULL,
    mime TEXT NOT NULL,
    bytes BLOB NOT NULL
);
-- Older results retain their offline details until a refresh supplies artwork.
UPDATE directory_cache SET partial=1;
