-- Additive authorization projection for Firestore-backed content. Existing
-- rows are deliberately marked legacy and are not eligible for API/media
-- reads until they are re-synced against their canonical Firestore version.
ALTER TABLE profiles ADD COLUMN content_source text NOT NULL DEFAULT 'legacy';
ALTER TABLE profiles ADD COLUMN firestore_update_time text;

ALTER TABLE posts ADD COLUMN content_source text NOT NULL DEFAULT 'legacy';

ALTER TABLE comments ADD COLUMN media_json text;
ALTER TABLE comments ADD COLUMN firestore_update_time text;
ALTER TABLE comments ADD COLUMN content_source text NOT NULL DEFAULT 'legacy';

CREATE TABLE stories (
  id text PRIMARY KEY NOT NULL,
  author_id text NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  body text NOT NULL DEFAULT '',
  media_json text,
  visibility text NOT NULL DEFAULT 'private',
  created_at integer NOT NULL,
  expires_at integer NOT NULL,
  deleted_at integer,
  firestore_update_time text,
  content_source text NOT NULL DEFAULT 'legacy'
);
CREATE INDEX stories_author_expiry_idx ON stories(author_id, expires_at);
CREATE INDEX stories_expiry_idx ON stories(expires_at, id);

CREATE TABLE firestore_projection_versions (
  collection_name text NOT NULL,
  document_id text NOT NULL,
  source_update_time text NOT NULL,
  payload_hash text NOT NULL,
  synced_at integer NOT NULL,
  PRIMARY KEY(collection_name, document_id)
);
CREATE INDEX firestore_projection_versions_synced_idx ON firestore_projection_versions(synced_at);

-- Staging row allows ACL and post create/update events to arrive out of order.
-- It contains recipient IDs only and is replaced atomically on each source
-- version; no post_acl grants are materialized until the canonical post is
-- present and currently marked LIMITED.
CREATE TABLE firestore_post_acl_payloads (
  post_id text PRIMARY KEY NOT NULL,
  source_update_time text NOT NULL,
  payload_hash text NOT NULL,
  allowed_user_ids_json text NOT NULL,
  synced_at integer NOT NULL
);

-- Contains only a Firebase Storage object path (never a download URL/token)
-- and its private R2 copy key. Reads still require a live parent ACL check.
CREATE TABLE legacy_media_map (
  source_path text PRIMARY KEY NOT NULL,
  object_key text NOT NULL,
  content_type text NOT NULL,
  source_generation text,
  updated_at integer NOT NULL,
  source_update_time text NOT NULL
);
CREATE INDEX legacy_media_map_object_idx ON legacy_media_map(object_key);

-- Authenticated multipart uploads retain the existing large video/comment
-- limits without exposing an R2 bearer URL. Sessions are short-lived and
-- bound to one owner and one validated object path.
CREATE TABLE media_upload_sessions (
  session_id text PRIMARY KEY NOT NULL,
  owner_id text NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  object_key text NOT NULL,
  upload_id text NOT NULL,
  content_type text NOT NULL,
  expected_bytes integer NOT NULL,
  created_at integer NOT NULL
);
CREATE INDEX media_upload_sessions_owner_idx ON media_upload_sessions(owner_id, created_at);
CREATE TABLE media_upload_parts (
  session_id text NOT NULL REFERENCES media_upload_sessions(session_id) ON DELETE CASCADE,
  part_number integer NOT NULL,
  etag text NOT NULL,
  size integer NOT NULL,
  PRIMARY KEY(session_id, part_number)
);

CREATE TABLE acl_projection_state (
  scope text PRIMARY KEY NOT NULL,
  last_synced_at integer NOT NULL,
  last_event_type text NOT NULL,
  source_update_time text NOT NULL,
  rejected_stale_events integer NOT NULL DEFAULT 0
);
