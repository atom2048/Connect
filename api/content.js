import { FieldPath, Timestamp } from 'firebase-admin/firestore';
import { adminDb, signLegacyMedia } from './_firebase-admin.js';
import { setApiHeaders, verifyFirebaseUser } from './_auth.js';
import { serializeContent, visiblePost } from './_content-visibility.js';
import { referencedLegacyObject } from './_legacy-storage-media.js';

const validId = value => typeof value === 'string' && /^[A-Za-z0-9_-]{1,160}$/.test(value);
const COMMENT_FIELDS = ['postId', 'userId', 'text', 'mentions', 'attachments', 'imageURL', 'imageURLs',
  'videoURL', 'audioURL', 'fileURL', 'fileName', 'parentId', 'likesCount', 'createdAt', 'editedAt'];

function pageQuery(query, cursor, orderField, size) {
  let ordered = query.orderBy(orderField, 'desc').orderBy(FieldPath.documentId(), 'desc');
  if (cursor) {
    const time = new Timestamp(cursor.seconds, cursor.nanoseconds);
    ordered = ordered.startAfter(time, cursor.id);
  }
  return ordered.limit(size);
}

function cursorFrom(snapshot, field = 'createdAt') {
  const value = snapshot?.get(field);
  if (!value || !Number.isInteger(value.seconds) || !Number.isInteger(value.nanoseconds)) return null;
  return { id: snapshot.id, seconds: value.seconds, nanoseconds: value.nanoseconds };
}

function isValidCursor(value) {
  return value == null || (validId(value.id) && Number.isInteger(value.seconds)
    && value.seconds >= 0 && value.seconds <= 253402300799
    && Number.isInteger(value.nanoseconds) && value.nanoseconds >= 0 && value.nanoseconds < 1e9);
}

async function visibleSnapshots(db, viewerId, snapshots, now) {
  const candidates = snapshots.filter(snapshot => snapshot.exists);
  const authors = new Set(viewerId ? candidates.flatMap(snapshot => {
    const post = snapshot.data();
    return post.visibility === 'friends' && validId(post.userId) && post.userId !== viewerId ? [post.userId] : [];
  }) : []);
  const friendIds = new Set();
  if (authors.size) {
    const refs = Array.from(authors, authorId => db.collection('friendships').doc([viewerId, authorId].sort().join('_')));
    const relationships = await db.getAll(...refs);
    for (const relationship of relationships) {
      const data = relationship.data();
      if (data?.status !== 'accepted') continue;
      if (data.userId === viewerId && authors.has(data.friendId)) friendIds.add(data.friendId);
      if (data.friendId === viewerId && authors.has(data.userId)) friendIds.add(data.userId);
    }
  }
  return candidates.filter(snapshot => visiblePost(snapshot.data(), viewerId, friendIds, now));
}

export function createContentHandler(db, verifyUser, signMedia = signLegacyMedia) {
  return async function handler(req, res) {
    setApiHeaders(res, 'POST');
    if (req.method === 'OPTIONS') return res.status(204).end();
    if (req.method !== 'POST') return res.status(405).json({ error: 'method_not_allowed' });
    let viewerId = null;
    if (req.headers.authorization) {
      try { viewerId = (await verifyUser(req)).sub; }
      catch { return res.status(401).json({ error: 'unauthorized' }); }
    }
    const input = req.body || {};
    const { action, cursor, authorId } = input;
    if (!isValidCursor(cursor)) return res.status(422).json({ error: 'invalid_cursor' });
    const posts = db.collection('posts');
    const now = Date.now();
    try {
      if (action === 'legacy-media') {
        const { postId, commentId, source } = input;
        if (!validId(postId) || (commentId != null && !validId(commentId)) || typeof source !== 'string' || source.length > 4096) {
          return res.status(422).json({ error: 'invalid_media_reference' });
        }
        const refs = [posts.doc(postId)];
        if (commentId) refs.push(db.collection('comments').doc(commentId));
        const [post, comment] = await db.getAll(...refs);
        const [visible] = await visibleSnapshots(db, viewerId, [post], now);
        const target = commentId ? comment?.data() : visible?.data();
        const bucket = process.env.FIREBASE_STORAGE_BUCKET || process.env.VITE_FIREBASE_STORAGE_BUCKET;
        const path = visible && target && !target.deletedAt && (!commentId || target.postId === postId)
          ? referencedLegacyObject(target, bucket, source, commentId ? 'comments' : 'posts') : '';
        if (!path) return res.status(404).json({ error: 'media_not_found' });
        return res.status(200).json({ url: await signMedia(bucket, path) });
      }
      if (action === 'posts-by-id') {
        if (!Array.isArray(input.ids) || input.ids.length > 100 || !input.ids.every(validId)) {
          return res.status(422).json({ error: 'invalid_post_ids' });
        }
        const refs = Array.from(new Set(input.ids), id => posts.doc(id));
        const docs = refs.length ? await db.getAll(...refs) : [];
        const visible = await visibleSnapshots(db, viewerId, docs, now);
        return res.status(200).json({ posts: visible.map(snapshot => serializeContent(snapshot)) });
      }
      if (action === 'feed' || action === 'profile-posts') {
        if (action === 'profile-posts' && !validId(authorId)) return res.status(422).json({ error: 'invalid_author' });
        const scope = action === 'profile-posts' ? posts.where('userId', '==', authorId) : posts;
        const size = Math.max(1, Math.min(action === 'feed' ? 30 : 100, Math.trunc(Number(input.limit)) || 20));
        const scanSize = size * (action === 'feed' ? 2 : 1);
        const [primary, recentPublished] = await Promise.all([
          pageQuery(scope, cursor, 'createdAt', scanSize).get(),
          action === 'feed' && !cursor ? pageQuery(posts, null, 'publishedAt', size).get() : null,
        ]);
        const merged = new Map(primary.docs.map(doc => [doc.id, doc]));
        recentPublished?.docs.forEach(doc => merged.set(doc.id, doc));
        const visible = await visibleSnapshots(db, viewerId, [...merged.values()], now);
        return res.status(200).json({
          posts: visible.map(doc => serializeContent(doc)),
          cursor: primary.size === scanSize ? cursorFrom(primary.docs.at(-1)) : null,
        });
      }
      if (action === 'profile-comments') {
        if (!validId(authorId)) return res.status(422).json({ error: 'invalid_author' });
        const page = await pageQuery(db.collection('comments').where('userId', '==', authorId), cursor, 'createdAt', 50).get();
        const postIds = new Set(page.docs.map(doc => doc.get('postId')).filter(validId));
        const targets = postIds.size ? await db.getAll(...Array.from(postIds, id => posts.doc(id))) : [];
        const visible = new Set((await visibleSnapshots(db, viewerId, targets, now)).map(doc => doc.id));
        return res.status(200).json({
          comments: page.docs.filter(doc => !doc.get('deletedAt') && visible.has(doc.get('postId')))
            .map(doc => serializeContent(doc, COMMENT_FIELDS)),
          cursor: page.size === 50 ? cursorFrom(page.docs.at(-1)) : null,
        });
      }
      return res.status(422).json({ error: 'invalid_content_action' });
    } catch (error) {
      console.error('connect_content_read_failed', { action, code: error?.code || 'unknown' });
      return res.status(503).json({ error: 'content_unavailable' });
    }
  };
}

export default createContentHandler(adminDb, verifyFirebaseUser);
