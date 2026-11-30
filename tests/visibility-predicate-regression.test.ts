import { DatabaseSync } from 'node:sqlite';
import { describe, expect, it } from 'vitest';
import { cursorPredicate, visibilityPredicate } from '../worker/lib';

/**
 * Regression tests for the visibilityPredicate() operator-precedence bug.
 *
 * The unfixed predicate grouped as:
 *   public OR author = viewer OR (friends AND friendship AND deleted_at IS NULL AND NOT blocked)
 * so for an authenticated viewer, `deleted_at IS NULL` and the block guard
 * bound ONLY to the friends branch: deleted public posts and public posts by
 * blocked/blocking authors were returned by every post-fetch path.
 *
 * These tests execute the actual generated SQL against a real in-memory
 * SQLite database (same engine family as D1) instead of asserting on the
 * SQL string, so the semantics — not the spelling — are what is verified.
 */

type PostSeed = {
  id: string;
  authorId: string;
  visibility: 'public' | 'friends';
  deletedAt: number | null;
  createdAt: number;
};

const VIEWER = 'viewer-1';
const AUTHOR = 'author-1'; // no relation to viewer
const FRIEND = 'friend-1'; // accepted friendship with viewer
const STRANGER = 'stranger-1'; // no friendship (friends-post author)
const BLOCKED_BY_VIEWER = 'blocked-by-viewer-1'; // viewer blocked them
const BLOCKS_VIEWER = 'blocks-viewer-1'; // they blocked the viewer

function buildDb(): DatabaseSync {
  const db = new DatabaseSync(':memory:');
  db.exec(`
    CREATE TABLE posts (
      id TEXT PRIMARY KEY,
      author_id TEXT NOT NULL,
      visibility TEXT NOT NULL,
      deleted_at INTEGER,
      created_at INTEGER NOT NULL
    );
    CREATE TABLE friendships (
      requester_id TEXT NOT NULL,
      addressee_id TEXT NOT NULL,
      status TEXT NOT NULL
    );
    CREATE TABLE blocks (
      blocker_id TEXT NOT NULL,
      blocked_id TEXT NOT NULL
    );
  `);
  const insertPost = db.prepare('INSERT INTO posts(id, author_id, visibility, deleted_at, created_at) VALUES(?, ?, ?, ?, ?)');
  const posts: PostSeed[] = [
    { id: 'pub-normal', authorId: AUTHOR, visibility: 'public', deletedAt: null, createdAt: 100 },
    { id: 'pub-deleted', authorId: AUTHOR, visibility: 'public', deletedAt: 999, createdAt: 101 },
    { id: 'pub-own', authorId: VIEWER, visibility: 'public', deletedAt: null, createdAt: 102 },
    { id: 'pub-own-deleted', authorId: VIEWER, visibility: 'public', deletedAt: 999, createdAt: 103 },
    { id: 'pub-blocked-by-viewer', authorId: BLOCKED_BY_VIEWER, visibility: 'public', deletedAt: null, createdAt: 104 },
    { id: 'pub-blocks-viewer', authorId: BLOCKS_VIEWER, visibility: 'public', deletedAt: null, createdAt: 105 },
    { id: 'pub-deleted-and-blocked', authorId: BLOCKED_BY_VIEWER, visibility: 'public', deletedAt: 999, createdAt: 106 },
    { id: 'fr-friend', authorId: FRIEND, visibility: 'friends', deletedAt: null, createdAt: 107 },
    { id: 'fr-friend-deleted', authorId: FRIEND, visibility: 'friends', deletedAt: 999, createdAt: 108 },
    { id: 'fr-stranger', authorId: STRANGER, visibility: 'friends', deletedAt: null, createdAt: 109 },
    { id: 'fr-own', authorId: VIEWER, visibility: 'friends', deletedAt: null, createdAt: 110 },
  ];
  for (const post of posts) insertPost.run(post.id, post.authorId, post.visibility, post.deletedAt, post.createdAt);
  db.prepare('INSERT INTO friendships(requester_id, addressee_id, status) VALUES(?, ?, ?)').run(VIEWER, FRIEND, 'accepted');
  db.prepare('INSERT INTO friendships(requester_id, addressee_id, status) VALUES(?, ?, ?)').run(VIEWER, STRANGER, 'pending');
  db.prepare('INSERT INTO blocks(blocker_id, blocked_id) VALUES(?, ?)').run(VIEWER, BLOCKED_BY_VIEWER);
  db.prepare('INSERT INTO blocks(blocker_id, blocked_id) VALUES(?, ?)').run(BLOCKS_VIEWER, VIEWER);
  return db;
}

function visiblePostIds(db: DatabaseSync, viewerId: string | null, cursor: { createdAt: number; postId: string } | null = null): string[] {
  const visibility = visibilityPredicate(viewerId, 'p');
  const cursorPart = cursorPredicate(cursor, 'p');
  const rows = db
    .prepare(`SELECT p.id FROM posts p WHERE ${visibility.sql} ${cursorPart.sql} ORDER BY p.created_at DESC, p.id DESC`)
    .all(...visibility.bindings, ...cursorPart.bindings) as { id: string }[];
  return rows.map((row) => row.id);
}

describe('visibilityPredicate regression: deleted/block guards apply to every branch', () => {
  it('shows a normal public post to an authenticated third party', () => {
    const db = buildDb();
    expect(visiblePostIds(db, VIEWER)).toContain('pub-normal');
  });

  it('hides a deleted public post from an authenticated third party', () => {
    const db = buildDb();
    expect(visiblePostIds(db, VIEWER)).not.toContain('pub-deleted');
  });

  it('hides the author’s own deleted public post even from the author', () => {
    const db = buildDb();
    expect(visiblePostIds(db, VIEWER)).not.toContain('pub-own-deleted');
    expect(visiblePostIds(db, VIEWER)).toContain('pub-own');
  });

  it('hides public posts by an author the viewer blocked', () => {
    const db = buildDb();
    expect(visiblePostIds(db, VIEWER)).not.toContain('pub-blocked-by-viewer');
  });

  it('hides public posts by an author who blocked the viewer', () => {
    const db = buildDb();
    expect(visiblePostIds(db, VIEWER)).not.toContain('pub-blocks-viewer');
  });

  it('applies block exclusion symmetrically: the blocked party does not see the blocker either', () => {
    const db = buildDb();
    // From BLOCKED_BY_VIEWER's perspective, VIEWER is the counterparty of a block row.
    expect(visiblePostIds(db, BLOCKED_BY_VIEWER)).not.toContain('pub-own');
    expect(visiblePostIds(db, BLOCKS_VIEWER)).not.toContain('pub-own');
  });

  it('hides a post that is simultaneously deleted and block-related', () => {
    const db = buildDb();
    expect(visiblePostIds(db, VIEWER)).not.toContain('pub-deleted-and-blocked');
  });

  it('keeps friends-visibility semantics: friend sees live friends post, stranger does not', () => {
    const db = buildDb();
    const ids = visiblePostIds(db, VIEWER);
    expect(ids).toContain('fr-friend');
    expect(ids).not.toContain('fr-stranger');
    expect(ids).toContain('fr-own');
  });

  it('hides a deleted friends post from a friend', () => {
    const db = buildDb();
    expect(visiblePostIds(db, VIEWER)).not.toContain('fr-friend-deleted');
  });

  it('returns exactly the expected visible set for an authenticated viewer', () => {
    const db = buildDb();
    expect(visiblePostIds(db, VIEWER).sort()).toEqual(['fr-friend', 'fr-own', 'pub-normal', 'pub-own'].sort());
  });

  it('unauthenticated viewers see only live public posts (no block context exists)', () => {
    const db = buildDb();
    // The anonymous branch has no viewer identity, so block rows cannot be
    // evaluated; it must still exclude deleted and friends posts.
    expect(visiblePostIds(db, null).sort()).toEqual(
      ['pub-normal', 'pub-own', 'pub-blocked-by-viewer', 'pub-blocks-viewer'].sort(),
    );
  });

  it('composes with the pagination cursor without leaking guarded posts across the boundary', () => {
    const db = buildDb();
    const page1 = visiblePostIds(db, VIEWER);
    // Cursor positioned after the newest visible post (fr-own, created_at 110).
    const afterNewest = visiblePostIds(db, VIEWER, { createdAt: 110, postId: 'fr-own' });
    expect(afterNewest.sort()).toEqual(['fr-friend', 'pub-normal', 'pub-own'].sort());
    // Cursor in the middle of the guarded region must not resurrect deleted/blocked rows.
    const afterDeleted = visiblePostIds(db, VIEWER, { createdAt: 106, postId: 'pub-deleted-and-blocked' });
    expect(afterDeleted).not.toContain('pub-deleted');
    expect(afterDeleted).not.toContain('pub-blocked-by-viewer');
    expect(afterDeleted).not.toContain('pub-blocks-viewer');
    expect(page1.length).toBe(4);
  });

  it('reflects a deletion/block that happens after a first fetch (no stale predicate state)', () => {
    const db = buildDb();
    expect(visiblePostIds(db, VIEWER)).toContain('pub-normal');
    db.prepare('UPDATE posts SET deleted_at = ? WHERE id = ?').run(1000, 'pub-normal');
    expect(visiblePostIds(db, VIEWER)).not.toContain('pub-normal');
    db.prepare('UPDATE posts SET deleted_at = NULL WHERE id = ?').run('pub-normal');
    db.prepare('INSERT INTO blocks(blocker_id, blocked_id) VALUES(?, ?)').run(AUTHOR, VIEWER);
    expect(visiblePostIds(db, VIEWER)).not.toContain('pub-normal');
  });
});

describe('visibilityPredicate: mute is not part of the access-control predicate', () => {
  it('generates no mute condition: master has no user-mute feature, so none may be invented here', () => {
    // As of master (4ec41b4) there is no mutes table and no mute concept in
    // the Worker; muting exists only as a story-video playback flag in the
    // client. The hotfix must not silently turn mute into an exclusion.
    expect(visibilityPredicate(VIEWER).sql.toLowerCase()).not.toContain('mute');
    expect(visibilityPredicate(null).sql.toLowerCase()).not.toContain('mute');
  });
});
