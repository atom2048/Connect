-- Account deletion job / audit log. Stores only the uid, step names, counts
-- and timestamps — never email, display name, content or media keys.
-- Completed rows are the deletion audit log (retained 365 days by operator
-- cleanup); partial rows stay until the deletion is resolved.
CREATE TABLE IF NOT EXISTS `account_deletion_jobs` (
  `uid` text PRIMARY KEY NOT NULL,
  `status` text NOT NULL DEFAULT 'in_progress',
  `steps_json` text NOT NULL DEFAULT '[]',
  `attempt_count` integer NOT NULL DEFAULT 0,
  `requested_at` integer NOT NULL,
  `updated_at` integer NOT NULL,
  `completed_at` integer
);
