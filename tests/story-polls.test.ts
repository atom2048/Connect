import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createStory, voteStoryPoll } from '../src/db';

const firestore = vi.hoisted(() => ({
  doc: vi.fn((_db: unknown, collection: string, id: string) => `${collection}/${id}`),
  collection: vi.fn((_db: unknown, name: string) => name),
  addDoc: vi.fn(async () => ({ id: 'story' })),
  runTransaction: vi.fn(),
}));

vi.mock('firebase/firestore', async importOriginal => ({
  ...await importOriginal<typeof import('firebase/firestore')>(),
  ...firestore,
}));
vi.mock('../src/firebase.ts', () => ({ app: {}, auth: {}, db: {} }));

describe('story polls', () => {
  beforeEach(() => vi.clearAllMocks());

  it('persists the options and expiration when a story is published', async () => {
    const story = await createStory({
      authorId: 'author',
      poll: { question: 'Choice?', options: [{ text: 'One' }, { text: 'Two' }] },
    });

    expect(firestore.addDoc).toHaveBeenCalledWith('stories', expect.objectContaining({
      poll: {
        question: 'Choice?',
        options: [{ text: 'One', votes: [] }, { text: 'Two', votes: [] }],
        totalVotes: 0,
        expiresAt: story.expiresAt,
      },
    }));
  });

  it('records a vote with the latest options and vote count in the transaction', async () => {
    const expiresAt = Date.now() + 60_000;
    const transaction = {
      get: vi.fn(async () => ({
        exists: () => true,
        data: () => ({
          expiresAt,
          poll: {
            options: [{ text: 'One', votes: ['prior'] }, { text: 'Two', votes: [] }],
            totalVotes: 1,
            expiresAt,
          },
        }),
      })),
      update: vi.fn(),
    };
    firestore.runTransaction.mockImplementationOnce((_db, callback) => callback(transaction));

    const next = await voteStoryPoll('story', 1, 'viewer');

    expect(transaction.update).toHaveBeenCalledExactlyOnceWith('stories/story', {
      'poll.options': [{ text: 'One', votes: ['prior'] }, { text: 'Two', votes: ['viewer'] }],
      'poll.totalVotes': 2,
    });
    expect(next).toMatchObject({ totalVotes: 2, expiresAt });
  });

  it('does not write a second vote when the transaction sees an existing vote', async () => {
    const transaction = {
      get: vi.fn(async () => ({
        exists: () => true,
        data: () => ({
          expiresAt: Date.now() + 60_000,
          poll: { options: [{ text: 'One', votes: ['viewer'] }], totalVotes: 1 },
        }),
      })),
      update: vi.fn(),
    };
    firestore.runTransaction.mockImplementationOnce((_db, callback) => callback(transaction));

    await expect(voteStoryPoll('story', 0, 'viewer')).rejects.toThrow('Already voted');
    expect(transaction.update).not.toHaveBeenCalled();
  });
});
