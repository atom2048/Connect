import type { D1Database, R2Bucket } from '@cloudflare/workers-types';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { parseManagedPostMediaKey, postMediaObjectKeys } from '../worker/legacyMedia';
import { sweepFirestorePostMedia } from '../worker/postMediaCleanup';

const now = Date.UTC(2026, 11, 29);
const aged = new Date(now - 8 * 86_400_000);
const postId = 'p-' + 'a'.repeat(64) + '-0';
const selected = 'posts/owner/submission/' + postId + '/image_0.png';
const preview = selected.replace('.png', '_preview.webp');
const otherOwner = selected.replace('/owner/', '/other/');

function fixture() {
  const run = vi.fn(async () => ({}));
  const bind = vi.fn(() => ({ run }));
  const db = { prepare: () => ({ first: async () => ({ post_cursor: 'start' }), bind }) } as unknown as D1Database;
  const list = vi.fn(async () => ({
    truncated: true, cursor: 'next',
    objects: [
      { key: selected, uploaded: aged }, { key: preview, uploaded: aged }, { key: otherOwner, uploaded: aged },
      { key: selected.replace('image_0', 'image_1'), uploaded: new Date(now) },
      { key: 'posts/owner/legacy-photo.png', uploaded: aged },
      { key: 'posts/owner/submission/arbitrary/image_0.png', uploaded: aged },
    ],
  }));
  const remove = vi.fn(async () => undefined);
  const bucket = { list, delete: remove } as unknown as R2Bucket;
  return { db, bucket, list, remove, bind, run };
}

afterEach(() => vi.unstubAllGlobals());

describe('Firestore post media reclamation', () => {
  it('only accepts post-bound keys and never checks unscoped legacy aliases for them', () => {
    expect(parseManagedPostMediaKey(selected)).toEqual({ ownerId: 'owner', postId });
    expect(parseManagedPostMediaKey(selected.replace('-0/', '-r1798528775007-0/'))?.postId).toContain('-r1798528775007-0');
    expect(postMediaObjectKeys(selected)).toEqual([selected]);
    expect(parseManagedPostMediaKey('posts/owner/picture.webp')).toBeNull();
    expect(postMediaObjectKeys('posts/owner/picture.webp')).toEqual(['posts/owner/picture.webp', 'owner/picture.webp']);
  });

  it('deduplicates ownership checks and reclaims only confirmed expired originals and previews', async () => {
    const { db, bucket, list, remove, bind } = fixture();
    vi.stubGlobal('fetch', vi.fn(async (endpoint, init) => {
      expect(String(endpoint)).toBe('https://connect.test/api/comment-media-cleanup');
      expect(init.redirect).toBe('error');
      expect(JSON.parse(init.body)).toEqual({
        type: 'post', candidates: [{ ownerId: 'owner', postId }, { ownerId: 'other', postId }],
      });
      return Response.json({ abandoned: [{ ownerId: 'owner', postId }] });
    }));
    await expect(sweepFirestorePostMedia(db, bucket, now, 'https://connect.test', 'fixture-secret'))
      .resolves.toEqual({ listed: 6, eligible: 3, deleted: 2 });
    expect(list).toHaveBeenCalledExactlyOnceWith({ prefix: 'posts/', limit: 32, cursor: 'start' });
    expect(remove).toHaveBeenCalledExactlyOnceWith([selected, preview]);
    expect(bind).toHaveBeenCalledExactlyOnceWith('next');
  });

  it('keeps the page and its objects when the canonical store is unavailable', async () => {
    const { db, bucket, remove, run } = fixture();
    vi.stubGlobal('fetch', vi.fn(async () => new Response(null, { status: 503 })));
    await expect(sweepFirestorePostMedia(db, bucket, now, 'https://connect.test', 'fixture-secret'))
      .rejects.toThrow('verification_failed');
    expect(remove).not.toHaveBeenCalled();
    expect(run).not.toHaveBeenCalled();
  });
});
