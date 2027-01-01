import { afterEach, describe, expect, it, vi } from 'vitest';
import { getDocFromServer } from 'firebase/firestore';
import { getPostAuthorProfilesByIds } from '../src/db.ts';

vi.mock('../src/firebase.ts', () => ({ app: {}, auth: { currentUser: null }, db: {} }));
vi.mock('firebase/firestore', async importOriginal => ({
  ...(await importOriginal<typeof import('firebase/firestore')>()),
  doc: (_db: unknown, collection: string, id: string) => ({ collection, id }),
  getDocFromServer: vi.fn(),
}));

const projection = {
  id: 'migrated-author', displayName: 'Current Author', username: 'current', avatarColor: '#123456',
  avatarUrl: '/media/profiles/migrated-author/avatar.webp',
};

function profileSnapshot(id: string) {
  return {
    id,
    exists: () => true,
    data: () => ({ uid: id, displayName: 'Legacy Author', username: 'legacy', photoURL: 'https://example.invalid/avatar.png' }),
  } as Awaited<ReturnType<typeof getDocFromServer>>;
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
  vi.clearAllMocks();
});

describe('timeline author profiles', () => {
  it('uses complete current projections without reading full Firestore profiles', async () => {
    const fetchProfiles = vi.fn(async () => Response.json({ profiles: [projection] }));
    vi.stubGlobal('fetch', fetchProfiles);
    const result = await getPostAuthorProfilesByIds([projection.id, projection.id]);
    expect(getDocFromServer).not.toHaveBeenCalled();
    expect(fetchProfiles).toHaveBeenCalledExactlyOnceWith('/api/profiles?id=migrated-author', { cache: 'no-store' });
    expect(result[projection.id]).toMatchObject({
      uid: projection.id, displayName: projection.displayName, username: projection.username, photoURL: projection.avatarUrl,
    });
  });

  it('loads Firestore for missing or incomplete projections and keeps legacy avatars', async () => {
    const incomplete = { ...projection, id: 'legacy-author', displayName: 'Current Legacy Name', avatarUrl: null };
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({ profiles: [projection, incomplete] })));
    vi.mocked(getDocFromServer).mockImplementation(async reference => profileSnapshot(reference.id));
    const result = await getPostAuthorProfilesByIds([projection.id, incomplete.id, 'missing-author']);
    expect(vi.mocked(getDocFromServer).mock.calls.map(([ref]) => ref.id)).toEqual([incomplete.id, 'missing-author']);
    expect(result[incomplete.id]).toMatchObject({ displayName: incomplete.displayName, photoURL: 'https://example.invalid/avatar.png' });
    expect(result['missing-author']).toMatchObject({ displayName: 'Legacy Author' });
  });

  it('starts the Firestore fallback while waiting and prefers a newer Worker avatar', async () => {
    vi.useFakeTimers();
    let resolveFetch: (response: Response) => void = () => {};
    vi.stubGlobal('fetch', vi.fn(() => new Promise<Response>(resolve => { resolveFetch = resolve; })));
    vi.mocked(getDocFromServer).mockResolvedValue(profileSnapshot(projection.id));
    const pending = getPostAuthorProfilesByIds([projection.id]);
    await vi.advanceTimersByTimeAsync(649);
    expect(getDocFromServer).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(getDocFromServer).toHaveBeenCalledTimes(1);
    resolveFetch(Response.json({ profiles: [projection] }));
    expect((await pending)[projection.id]?.photoURL).toBe(projection.avatarUrl);
  });
});

it('uses bundled author data for a complete feed and falls back for a missing author', async () => {
  const fetchProfiles = vi.fn(async () => Response.json({ profiles: [projection] }));
  vi.stubGlobal('fetch', fetchProfiles);
  const bundled = await getPostAuthorProfilesByIds([projection.id], undefined, [projection]);
  expect(bundled[projection.id]?.photoURL).toBe(projection.avatarUrl);
  expect(fetchProfiles).not.toHaveBeenCalled();
  expect(getDocFromServer).not.toHaveBeenCalled();
  await getPostAuthorProfilesByIds([projection.id], undefined, []);
  expect(fetchProfiles).toHaveBeenCalledTimes(1);
});
