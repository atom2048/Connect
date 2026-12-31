import { beforeEach, describe, expect, it, vi } from 'vitest';
import { recordPostProfileClick, recordPostView } from '../src/db.ts';

const firestore = vi.hoisted(() => ({
  auth: { currentUser: null as { uid: string } | null },
  getDoc: vi.fn(),
  set: vi.fn(),
  update: vi.fn(),
  commit: vi.fn(),
  writeBatch: vi.fn(),
}));

vi.mock('../src/firebase.ts', () => ({ app: {}, auth: firestore.auth, db: {} }));
vi.mock('firebase/firestore', async importOriginal => ({
  ...(await importOriginal<typeof import('firebase/firestore')>()),
  collection: (_db: unknown, name: string) => name,
  doc: (source: unknown, collectionName?: string, id?: string) => collectionName ? [collectionName, id] : [source, 'auto-id'],
  getDoc: firestore.getDoc,
  increment: (value: number) => ({ increment: value }),
  serverTimestamp: () => 'server-time',
  writeBatch: firestore.writeBatch,
}));

beforeEach(() => {
  vi.clearAllMocks();
  firestore.auth.currentUser = { uid: 'viewer' };
  firestore.commit.mockResolvedValue(undefined);
  firestore.writeBatch.mockReturnValue({ set: firestore.set, update: firestore.update, commit: firestore.commit });
});

describe('post metrics', () => {
  it('does not access Firestore for a guest or after the viewer changes', async () => {
    firestore.auth.currentUser = null;
    await recordPostView('post', '');
    await recordPostProfileClick('post', '');
    firestore.auth.currentUser = { uid: 'other' };
    await recordPostView('post', 'viewer');
    await recordPostProfileClick('post', 'viewer');
    expect(firestore.writeBatch).not.toHaveBeenCalled();
    expect(firestore.getDoc).not.toHaveBeenCalled();
  });

  it('commits a daily view and its counter in the same batch without reading the event', async () => {
    await recordPostView('post', 'viewer');
    expect(firestore.set).toHaveBeenCalledWith(
      ['postViews', expect.stringMatching(/^post_viewer_\d{4}-\d{2}-\d{2}$/)],
      { postId: 'post', viewerId: 'viewer', viewedAt: 'server-time' },
    );
    expect(firestore.update).toHaveBeenCalledWith(['posts', 'post'], { viewCount: { increment: 1 } });
    expect(firestore.writeBatch).toHaveBeenCalledTimes(1);
    expect(firestore.commit).toHaveBeenCalledTimes(1);
    expect(firestore.getDoc).not.toHaveBeenCalled();
  });

  it('commits a profile click and its counter in one best-effort batch', async () => {
    firestore.commit.mockRejectedValueOnce(new Error('denied'));
    await expect(recordPostProfileClick('post', 'viewer')).resolves.toBeUndefined();
    expect(firestore.set).toHaveBeenCalledWith(
      ['postProfileClicks', 'auto-id'],
      { postId: 'post', viewerId: 'viewer', clickedAt: 'server-time' },
    );
    expect(firestore.update).toHaveBeenCalledWith(['posts', 'post'], { profileClickCount: { increment: 1 } });
    expect(firestore.commit).toHaveBeenCalledTimes(1);
  });
});
