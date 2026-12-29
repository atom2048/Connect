import { describe, expect, it, vi } from 'vitest';
import { CONNECT_PRODUCTION_ORIGIN, CONNECT_WORKER_ORIGIN } from '../src/config.ts';
import { postMediaUploadEndpoint } from '../src/mediaUpload.ts';
import type { Env } from '../worker/types';

vi.mock('cloudflare:workers', () => ({ DurableObject: class {} }));
const { default: worker } = await import('../worker/index');

const key = 'posts/owner/submission/p-' + 'a'.repeat(64) + '-0/image_1.png';
const media = '/media/' + key;
const env = { CONNECT_ALLOWED_ORIGINS: CONNECT_PRODUCTION_ORIGIN } as Env;

function request(path: string, method: string, origin = CONNECT_PRODUCTION_ORIGIN, requestedMethod = 'PUT') {
  return new Request(CONNECT_WORKER_ORIGIN + path, {
    method,
    headers: { Origin: origin, 'Access-Control-Request-Method': requestedMethod },
  });
}

describe('large image upload transport', () => {
  it('keeps previews, small images, large multipart files and other origins on the app route', () => {
    expect(postMediaUploadEndpoint(key, 512 * 1024, CONNECT_PRODUCTION_ORIGIN)).toBe(CONNECT_WORKER_ORIGIN + media);
    expect(postMediaUploadEndpoint(key, 512 * 1024 - 1, CONNECT_PRODUCTION_ORIGIN)).toBe(media);
    expect(postMediaUploadEndpoint(key, 16 * 1024 * 1024 + 1, CONNECT_PRODUCTION_ORIGIN)).toBe(media);
    expect(postMediaUploadEndpoint(key, 1024 * 1024, 'https://preview.example.test')).toBe(media);
    expect(postMediaUploadEndpoint(key.replace('image_1.png', 'image_1_preview.webp'), 1024 * 1024, CONNECT_PRODUCTION_ORIGIN))
      .toBe(media.replace('image_1.png', 'image_1_preview.webp'));
    expect(postMediaUploadEndpoint('comment-media/owner/post/comment/attachment_0.png', 1024 * 1024, CONNECT_PRODUCTION_ORIGIN))
      .toBe('/media/comment-media/owner/post/comment/attachment_0.png');
  });

  it('grants only preflighted PUT for a managed original, without sharing credentials or private reads', async () => {
    const allowed = await worker.fetch(request(media, 'OPTIONS'), env);
    expect(allowed.status).toBe(204);
    expect(allowed.headers.get('Access-Control-Allow-Origin')).toBe(CONNECT_PRODUCTION_ORIGIN);
    expect(allowed.headers.get('Access-Control-Allow-Methods')).toBe('PUT');
    expect(allowed.headers.has('Access-Control-Allow-Credentials')).toBe(false);

    const otherOrigin = await worker.fetch(request(media, 'OPTIONS', 'https://other.example.test'), env);
    expect(otherOrigin.status).toBe(403);
    expect(otherOrigin.headers.has('Access-Control-Allow-Origin')).toBe(false);

    const wrongMethod = await worker.fetch(request(media, 'OPTIONS', CONNECT_PRODUCTION_ORIGIN, 'GET'), env);
    expect(wrongMethod.status).toBe(403);
    expect(wrongMethod.headers.has('Access-Control-Allow-Origin')).toBe(false);

    const read = await worker.fetch(request(media, 'GET'), env);
    expect(read.headers.has('Access-Control-Allow-Origin')).toBe(false);
    const uploadFailure = await worker.fetch(request(media, 'PUT'), env);
    expect(uploadFailure.status).toBe(503);
    expect(uploadFailure.headers.get('Access-Control-Allow-Origin')).toBe(CONNECT_PRODUCTION_ORIGIN);
  });
});
