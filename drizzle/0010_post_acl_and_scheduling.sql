ALTER TABLE posts ADD COLUMN scheduled_at integer;
--> statement-breakpoint
CREATE TABLE post_acl (
  post_id text NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
  allowed_user_id text NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  created_at integer NOT NULL,
  PRIMARY KEY (post_id, allowed_user_id)
);
--> statement-breakpoint
CREATE INDEX post_acl_user_post_idx ON post_acl(allowed_user_id, post_id);
