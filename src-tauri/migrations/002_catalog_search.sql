CREATE VIRTUAL TABLE podcast_search USING fts5(
    title, creator, description, category, language, content='podcasts', content_rowid='id'
);
CREATE TRIGGER podcast_search_insert AFTER INSERT ON podcasts BEGIN
    INSERT INTO podcast_search(rowid, title, creator, description, category, language)
    VALUES (new.id, new.title, new.creator, new.description, new.category, new.language);
END;
CREATE TRIGGER podcast_search_update AFTER UPDATE ON podcasts BEGIN
    INSERT INTO podcast_search(podcast_search, rowid, title, creator, description, category, language)
    VALUES ('delete', old.id, old.title, old.creator, old.description, old.category, old.language);
    INSERT INTO podcast_search(rowid, title, creator, description, category, language)
    VALUES (new.id, new.title, new.creator, new.description, new.category, new.language);
END;
CREATE TRIGGER podcast_search_delete AFTER DELETE ON podcasts BEGIN
    INSERT INTO podcast_search(podcast_search, rowid, title, creator, description, category, language)
    VALUES ('delete', old.id, old.title, old.creator, old.description, old.category, old.language);
END;
INSERT INTO podcast_search(podcast_search) VALUES ('rebuild');

CREATE VIRTUAL TABLE episode_search USING fts5(title, description, content='episodes', content_rowid='id');
CREATE TRIGGER episode_search_insert AFTER INSERT ON episodes BEGIN
    INSERT INTO episode_search(rowid, title, description) VALUES (new.id, new.title, new.description);
END;
CREATE TRIGGER episode_search_update AFTER UPDATE ON episodes BEGIN
    INSERT INTO episode_search(episode_search, rowid, title, description) VALUES ('delete', old.id, old.title, old.description);
    INSERT INTO episode_search(rowid, title, description) VALUES (new.id, new.title, new.description);
END;
CREATE TRIGGER episode_search_delete AFTER DELETE ON episodes BEGIN
    INSERT INTO episode_search(episode_search, rowid, title, description) VALUES ('delete', old.id, old.title, old.description);
END;
INSERT INTO episode_search(episode_search) VALUES ('rebuild');
