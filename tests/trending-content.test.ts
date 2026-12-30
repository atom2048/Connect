import { expect, it, vi } from 'vitest';
import { createContentHandler } from '../api/content.js';

vi.mock('../api/_firebase-admin.js', () => ({ adminDb: {} }));
vi.mock('../api/_auth.js', () => ({ setApiHeaders: vi.fn(), verifyFirebaseUser: vi.fn() }));

it('returns only recent public trends in popularity order for a signed-in viewer', async () => {
  const now = Date.now();
  const post = (id: string, data: Record<string, unknown>) => {
    const fields: Record<string, unknown> = { userId: id, createdAt: now - 1000, likesCount: 3, ...data };
    return { id, data: () => fields, get: (key: string) => fields[key] };
  };
  const rows = [
    post('recent', { likesCount: 12 }),
    post('blocked', { likesCount: 99 }),
    post('private', { userId: 'viewer', visibility: 'private', likesCount: 99 }),
    post('friends', { visibility: 'friends', likesCount: 99 }),
    post('removed', { moderationStatus: 'removed', likesCount: 99 }),
    post('deleted', { deletedAt: now, likesCount: 99 }),
    post('draft', { publishedAt: null, likesCount: 99 }),
    post('scheduled', { scheduledAt: now + 60_000, likesCount: 99 }),
    post('old', { createdAt: now - 8 * 86_400_000, likesCount: 99 }),
    post('popular', { visibility: 'public', likesCount: 23 }),
    post('third', {}),
  ];
  const postQuery = {
    orderBy: vi.fn().mockReturnThis(),
    limit: vi.fn().mockReturnThis(),
    get: vi.fn(async () => ({ docs: rows })),
  };
  const blocked = {
    where: vi.fn().mockReturnThis(),
    select: vi.fn().mockReturnThis(),
    get: vi.fn(async () => ({ docs: [{ get: (field: string) => field === 'blockerId' ? 'viewer' : 'blocked' }] })),
  };
  const database = { collection: vi.fn((name: string) => name === 'posts' ? postQuery : blocked) };
  const response = { status: vi.fn().mockReturnThis(), json: vi.fn() };
  const handler = createContentHandler(database, async () => ({ sub: 'viewer' }));

  await handler({ method: 'POST', headers: { authorization: 'test-session' }, body: { action: 'trending', limit: 2 } }, response);

  expect(response.status).toHaveBeenCalledWith(200);
  expect(response.json).toHaveBeenCalledWith({
    posts: [expect.objectContaining({ id: 'popular' }), expect.objectContaining({ id: 'recent' })],
  });
});
