import { beforeEach, describe, expect, it, vi } from 'vitest';
import { acceptFriendRequest, removeFriend } from '../src/db';

const firestore = vi.hoisted(() => ({
  doc: vi.fn((_db: unknown, collection: string, id: string) => `${collection}/${id}`),
  deleteDoc: vi.fn<(ref: string) => Promise<void>>(),
  updateDoc: vi.fn(),
  runTransaction: vi.fn(),
}));

vi.mock('firebase/firestore', async importOriginal => ({
  ...await importOriginal<typeof import('firebase/firestore')>(),
  ...firestore,
}));
vi.mock('../src/firebase.ts', () => ({ app: {}, auth: {}, db: {} }));

describe('friendship mutations', () => {
  beforeEach(() => vi.clearAllMocks());

  it('accepts pending requests without updating either profile document', async () => {
    const transaction = {
      get: vi.fn(async () => ({ exists: () => true, data: () => ({ status: 'pending' }) })),
      update: vi.fn(),
    };
    firestore.runTransaction.mockImplementationOnce((_db, callback) => callback(transaction));

    await acceptFriendRequest('recipient', 'peer');

    expect(transaction.update).toHaveBeenCalledExactlyOnceWith('friendships/peer_recipient', {
      status: 'accepted', acceptEventId: expect.any(String),
    });
    expect(firestore.updateDoc).not.toHaveBeenCalled();
  });

  it('reports a request that disappeared before acceptance', async () => {
    const transaction = { get: vi.fn(async () => ({ exists: () => false })), update: vi.fn() };
    firestore.runTransaction.mockImplementationOnce((_db, callback) => callback(transaction));

    await expect(acceptFriendRequest('recipient', 'peer')).rejects.toThrow('friend_request_unavailable');
    expect(transaction.update).not.toHaveBeenCalled();
  });

  it('removes only the friendship and surfaces a failed delete', async () => {
    firestore.deleteDoc.mockResolvedValueOnce(undefined);
    await removeFriend('recipient', 'peer');
    expect(firestore.deleteDoc).toHaveBeenCalledExactlyOnceWith('friendships/peer_recipient');
    expect(firestore.updateDoc).not.toHaveBeenCalled();

    const unavailable = new Error('unavailable');
    firestore.deleteDoc.mockRejectedValueOnce(unavailable);
    await expect(removeFriend('recipient', 'peer')).rejects.toBe(unavailable);
  });
});
