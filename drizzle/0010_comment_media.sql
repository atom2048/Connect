ALTER TABLE comments ADD COLUMN media_json TEXT NOT NULL DEFAULT '[]';

ALTER TABLE posts ADD COLUMN source_backend TEXT NOT NULL DEFAULT 'd1' CHECK(source_backend IN ('d1', 'firestore'));

-- Worker-created post IDs are UUIDs. The original bulk import had no source
-- column and retained Firestore document IDs.
UPDATE posts SET source_backend='firestore'
WHERE firestore_update_time IS NOT NULL OR NOT (
  length(id)=36 AND substr(id,9,1)='-' AND substr(id,14,1)='-'
  AND substr(id,19,1)='-' AND substr(id,24,1)='-'
);
