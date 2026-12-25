import { afterEach, describe, expect, it, vi } from 'vitest';
import type { D1Database, R2Bucket } from '@cloudflare/workers-types';
import { sweepFirestoreCommentMedia } from '../worker/commentMedia';

const now = Date.UTC(2026, 11, 23);
const expired = new Date(now - 8 * 86_400_000);
const liveKey = 'comment-media/owner/post/live/live.png';
const orphanKey = 'comment-media/owner/post/expired/orphan.png';
const otherOwnerKey = 'comment-media/other/post/expired/orphan.png';

function fixture() {
  const advance = vi.fn(async () => ({}));
  const stmt = { first: async () => ({ firestore_cursor: 'current' }), bind: () => ({ run: advance }) };
  const db = { prepare: vi.fn(() => stmt) } as unknown as D1Database;
  const list = vi.fn(async () => ({
    truncated: true, cursor: 'next',
    objects: [
      { key: liveKey, uploaded: expired }, { key: orphanKey, uploaded: expired },
      { key: otherOwnerKey, uploaded: expired },
      { key: 'comment-media/owner/post/new/current.png', uploaded: new Date(now) },
      { key: 'comment-media/owner/post/not-eligible.csv', uploaded: expired },
    ],
  }));
  const remove = vi.fn(async () => undefined);
  const bucket = { list, delete: remove } as unknown as R2Bucket;
  return { db, bucket, list, remove, advance };
}

afterEach(() => vi.unstubAllGlobals());

describe('Firestore comment media sweep', () => {
  it('removes only the expired owners and comment IDs confirmed by the canonical store', async () => {
    const { db, bucket, list, remove, advance } = fixture();
    vi.stubGlobal('fetch', vi.fn(async (url, init) => {
      expect(String(url)).toBe('https://example.test/api/comment-media-cleanup');
      expect(init.redirect).toBe('error');
      expect(JSON.parse(init.body).candidates).toEqual([
        { ownerId: 'owner', commentId: 'live' },
        { ownerId: 'owner', commentId: 'expired' },
        { ownerId: 'other', commentId: 'expired' },
      ]);
      return Response.json({ abandoned: [{ ownerId: 'owner', commentId: 'expired' }] });
    }));
    await sweepFirestoreCommentMedia(db, bucket, now, 'https://example.test', 'test-secret');
    expect(list).toHaveBeenCalledExactlyOnceWith({ prefix: 'comment-media/', limit: 32, cursor: 'current' });
    expect(remove).toHaveBeenCalledExactlyOnceWith([orphanKey]);
    expect(advance).toHaveBeenCalledOnce();
  });

  it('preserves every object and retries the page when canonical verification fails', async () => {
    const { db, bucket, remove, advance } = fixture();
    vi.stubGlobal('fetch', vi.fn(async () => new Response(null, { status: 503 })));
    await expect(sweepFirestoreCommentMedia(db, bucket, now, 'https://example.test', 'test-secret')).rejects.toThrow('verification_failed');
    expect(remove).not.toHaveBeenCalled();
    expect(advance).not.toHaveBeenCalled();
  });
});
