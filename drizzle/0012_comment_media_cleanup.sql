CREATE TABLE comment_media_sweep (
  id INTEGER PRIMARY KEY CHECK(id = 1),
  cursor TEXT NOT NULL DEFAULT ''
);
