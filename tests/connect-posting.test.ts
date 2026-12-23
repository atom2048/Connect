import { describe, expect, it, vi } from 'vitest';
import { createAttachmentRecord, uploadAttachmentsInOrder } from '../src/attachments';
import { buildProfileQRUrl, profileIdFromQR } from '../src/profileQr';
import { isQuoteSourceAvailable, publishScheduledPosts, scheduledPostTaskTime } from '../functions/lib/scheduled-posts.js';

describe('posting', () => {
  it('schedules near posts at the requested millisecond and bounds far-future wakeups', () => {
    const now = Date.UTC(2026, 11, 23);
    const due = now + 60_001;
    const farFuture = now + 365 * 86_400_000;
    expect(scheduledPostTaskTime(due, now)).toBe(due);
    expect(scheduledPostTaskTime(farFuture, now)).toBeGreaterThan(now);
    expect(scheduledPostTaskTime(farFuture, now)).toBeLessThan(now + 15 * 86_400_000);
    expect(scheduledPostTaskTime(farFuture, now + 1000)).toBe(scheduledPostTaskTime(farFuture, now));
  });

  it('keeps media order and removes successful uploads from a failed batch', async () => {
    const files = Array.from({ length: 4 }, (_, index) => new File(['png'], `${index}.png`, { type: 'image/png' }));
    const delays = [15, 5, 0, 0];
    const upload = vi.fn(async (file: File, index: number) => {
      await new Promise(resolve => setTimeout(resolve, delays[index]));
      return createAttachmentRecord(file, '/' + file.name);
    });
    const cleanUp = vi.fn(async () => {});
    expect((await uploadAttachmentsInOrder(files, upload, cleanUp)).map(value => value.name)).toEqual(files.map(file => file.name));
    upload.mockRejectedValueOnce(new Error('upload failed'));
    await expect(uploadAttachmentsInOrder(files, upload, cleanUp)).rejects.toThrow('upload failed');
    expect(cleanUp).toHaveBeenCalledExactlyOnceWith([expect.objectContaining({ name: '1.png' }), expect.objectContaining({ name: '2.png' })]);
  });

  it('publishes a due quote at execution time and hides a source that became private', async () => {
    const clock = () => 2000;
    const Timestamp = { fromMillis: (millis: number) => ({ toMillis: () => millis }) };
    const target = { quotedPostId: 'source', publishedAt: null, scheduledAt: Timestamp.fromMillis(1000) };
    const document = { id: 'target', ref: 'scheduled/target' };
    const transaction = {
      get: vi.fn(async ref => ({ data: () => ref === 'scheduled/target' ? target : { visibility: 'private' } })),
      create: vi.fn(),
      delete: vi.fn(),
    };
    const query = { where: () => query, orderBy: () => query, limit: () => query, get: async () => ({ docs: [document] }),
      doc: (id: string) => id };
    const db = { collection: () => query, runTransaction: async callback => callback(transaction) };
    await publishScheduledPosts(db, Timestamp, clock);
    expect(transaction.create).toHaveBeenCalledExactlyOnceWith('target', {
      ...target,
      publishedAt: { toMillis: expect.any(Function) }, quoteUnavailableAtPublication: true,
    });
    expect(transaction.delete).toHaveBeenCalledExactlyOnceWith('scheduled/target');
    expect(transaction.create.mock.calls[0][1].publishedAt.toMillis()).toBe(2000);
    expect(isQuoteSourceAvailable({ visibility: 'public' }, { postId: 'other' }, 'source', 'reply', 2000)).toBe(false);
    expect(isQuoteSourceAvailable({ visibility: 'public' }, { postId: 'source' }, 'source', 'reply', 2000)).toBe(true);
  });

  it('encodes only a same-origin public profile reference', () => {
    const origin = 'https://connect.example';
    expect(profileIdFromQR(buildProfileQRUrl('person_1', origin), origin)).toBe('person_1');
    expect(profileIdFromQR('https://other.example/#/profile/person_1', origin)).toBeNull();
    expect(profileIdFromQR(origin + '/?key=value#/profile/person_1', origin)).toBeNull();
    expect(profileIdFromQR(origin + '/#/profile/person_1?key=value', origin)).toBeNull();
  });
});
