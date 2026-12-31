import { afterEach, expect, it, vi } from 'vitest';
import { getDocs } from 'firebase/firestore';
import { getFeedPosts } from '../src/db';

vi.mock('../src/firebase.ts', () => ({
  app: {},
  auth: { currentUser: { uid: 'viewer', getIdToken: async () => 'fixture-token' } },
  db: {},
}));

vi.mock('firebase/firestore', async importOriginal => ({
  ...(await importOriginal<typeof import('firebase/firestore')>()),
  collection: (_db: unknown, name: string) => name,
  query: (collection: string) => collection,
  getDocs: vi.fn(),
}));

afterEach(() => vi.unstubAllGlobals());

it('starts the authorized content request before the friend list resolves', async () => {
  const friendDocument = { data: () => ({ userId: 'viewer', friendId: 'friend', status: 'accepted' }) };
  const friends = {
    forEach: (visit: (document: typeof friendDocument) => void) => visit(friendDocument),
  } as Awaited<ReturnType<typeof getDocs>>;
  let resolveFriends: (value: typeof friends) => void = () => {};
  const pendingFriends = new Promise<typeof friends>(resolve => { resolveFriends = resolve; });
  vi.mocked(getDocs).mockImplementation(async query => query as unknown === 'friendships'
    ? pendingFriends
    : { docs: [], forEach: () => {} } as unknown as typeof friends);
  const fetchContent = vi.fn(async () => Response.json({ posts: [
    { id: 'stranger-post', userId: 'stranger', text: 'Public post' },
    { id: 'friend-post', userId: 'friend', text: 'Friend post' },
  ] }));
  vi.stubGlobal('fetch', fetchContent);

  const pendingFeed = getFeedPosts('viewer', null, 10, 'friends');
  try {
    await new Promise<void>(resolve => setImmediate(resolve));
    expect(fetchContent).toHaveBeenCalledExactlyOnceWith('/api/content', expect.objectContaining({
      method: 'POST',
      headers: expect.any(Headers),
      body: JSON.stringify({ action: 'feed', cursor: null, limit: 10 }),
    }));
  } finally {
    resolveFriends(friends);
    await pendingFeed;
  }
  expect((await pendingFeed).posts.map(post => post.id)).toEqual(['friend-post']);
});
