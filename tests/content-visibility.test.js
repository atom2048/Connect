import { describe, expect, it } from 'vitest';
import { serializeContent, visiblePost } from '../api/_content-visibility.js';
import { referencedLegacyObject } from '../worker/legacyMedia.ts';

describe('Firestore content response policy', () => {
  const now = 1000;
  const author = 'author';
  const friend = 'friend';
  const privatePost = { userId: author, visibility: 'private' };
  const friendsPost = { ...privatePost, visibility: 'friends' };

  it('returns only published, current posts to eligible viewers', () => {
    expect(visiblePost(privatePost, null, new Set(), now)).toBe(false);
    expect(visiblePost(privatePost, friend, new Set([author]), now)).toBe(false);
    expect(visiblePost(privatePost, author, new Set(), now)).toBe(true);
    expect(visiblePost(friendsPost, friend, new Set([author]), now)).toBe(true);
    expect(visiblePost(friendsPost, friend, new Set(), now)).toBe(false);
    expect(visiblePost({ ...friendsPost, publishedAt: null }, author, new Set(), now)).toBe(false);
    expect(visiblePost({ ...friendsPost, deletedAt: 999 }, author, new Set(), now)).toBe(false);
  });

  it('serializes a quote reference without a saved copy of the source', () => {
    expect(serializeContent({ id: 'quote', data: () => ({
      userId: 'author', text: 'quote body', quotedPostId: 'source',
      quotedPost: { text: 'old visibility' }, quotedPostSnapshot: { text: 'old visibility' },
      publishedAt: { toMillis: () => 1000 },
    }) })).toEqual({ id: 'quote', userId: 'author', text: 'quote body', quotedPostId: 'source', publishedAt: 1000 });
  });

  it('matches only the trusted bucket, owner and exact object referenced in the document', () => {
    const project = 'connect-test';
    const bucket = project + '.appspot.com';
    const makeURL = (path, host = 'firebasestorage.googleapis.com') =>
      `https://${host}/v0/b/${bucket}/o/${encodeURIComponent(path)}?alt=media`;
    const path = 'comments/author/画像.png';
    const source = makeURL(path);
    const data = { userId: author, attachments: [{ previewUrl: source + '&token=old' }] };
    expect(referencedLegacyObject(data, project, source, 'comments')).toBe(path);
    expect(referencedLegacyObject(data, project, source, 'posts')).toBe('');
    expect(referencedLegacyObject(data, project, makeURL(path, 'example.com'), 'comments')).toBe('');
    expect(referencedLegacyObject(data, 'different-bucket', source, 'comments')).toBe('');
    expect(referencedLegacyObject({ ...data, userId: 'another' }, project, source, 'comments')).toBe('');
    expect(referencedLegacyObject(data, project, makeURL('comments/author/../secret/file.png'), 'comments')).toBe('');
  });
});
