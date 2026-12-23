import { ACTIVE_NOTIFICATION_TYPES, PUSH_ENABLED_TYPES } from './notification-domain.js';

async function documentData(adminDb, path) {
  if (!path || path.endsWith('/_')) return null;
  const snapshot = await adminDb.doc(path).get();
  return snapshot.exists ? { id: snapshot.id, ...snapshot.data() } : null;
}

function eventMatches(notification, eventId) {
  return typeof notification?.eventId === 'string'
    && notification.eventId.length > 0
    && notification.eventId === eventId;
}

export async function validateNotificationSource(adminDb, actorId, notification, { requirePushType = false } = {}) {
  if (!notification || !actorId) return { valid: false, reason: 'invalid_notification' };
  if (notification.fromUserId !== actorId || notification.userId === actorId) return { valid: false, reason: 'actor_recipient_mismatch' };
  if (!ACTIVE_NOTIFICATION_TYPES.has(notification.type)) return { valid: false, reason: 'unknown_type' };
  if (requirePushType && !PUSH_ENABLED_TYPES.has(notification.type)) return { valid: false, reason: 'push_type_not_allowed' };
  if (typeof notification.eventId !== 'string' || notification.eventId.length === 0) return { valid: false, reason: 'missing_event_id' };

  if (notification.type === 'like' && notification.commentId) {
    const [comment, like, post] = await Promise.all([
      documentData(adminDb, `comments/${notification.commentId}`),
      documentData(adminDb, `likes/comment_${notification.commentId}_${actorId}`),
      documentData(adminDb, `posts/${notification.postId || '_'}`),
    ]);
    return comment && like && post && comment.userId === notification.userId
      && comment.postId === notification.postId && like.type === 'comment'
      && like.commentId === notification.commentId && like.userId === actorId
      && eventMatches(notification, `comment_${notification.commentId}_${actorId}`)
      && eventMatches(notification, like.eventId)
      ? { valid: true } : { valid: false, reason: 'invalid_comment_like_source' };
  }

  if (notification.type === 'like') {
    const [post, like] = await Promise.all([
      documentData(adminDb, `posts/${notification.postId || '_'}`),
      documentData(adminDb, `likes/${notification.postId || '_'}_${actorId}`),
    ]);
    return post && like && post.userId === notification.userId && like.userId === actorId && eventMatches(notification, like.eventId)
      ? { valid: true } : { valid: false, reason: 'invalid_like_source' };
  }

  if (['comment', 'reply'].includes(notification.type)) {
    const [comment, post] = await Promise.all([
      documentData(adminDb, `comments/${notification.commentId || '_'}`),
      documentData(adminDb, `posts/${notification.postId || '_'}`),
    ]);
    if (!post || post.deletedAt) return { valid: false, reason: 'missing_post_source' };
    if (!comment || comment.userId !== actorId || comment.postId !== notification.postId) return { valid: false, reason: 'invalid_comment_source' };
    if (!eventMatches(notification, comment.id)) return { valid: false, reason: 'comment_event_mismatch' };
    if (notification.type === 'reply') {
      if (!comment.parentId) return { valid: false, reason: 'missing_reply_parent' };
      const parent = await documentData(adminDb, `comments/${comment.parentId}`);
      return parent?.userId === notification.userId && parent.postId === comment.postId
        ? { valid: true } : { valid: false, reason: 'invalid_reply_target' };
    }
    return post.userId === notification.userId
      ? { valid: true } : { valid: false, reason: 'invalid_comment_recipient' };
  }

  if (notification.type === 'repost') {
    const [post, repost] = await Promise.all([
      documentData(adminDb, `posts/${notification.postId || '_'}`),
      documentData(adminDb, `reposts/${actorId}_${notification.postId || '_'}`),
    ]);
    if (!post || !repost || post.userId !== notification.userId || repost.userId !== actorId) return { valid: false, reason: 'invalid_repost_source' };
    if (String(notification.eventId).startsWith('quote-repost:')) {
      const quotePostId = String(notification.eventId).slice('quote-repost:'.length);
      const quotePost = await documentData(adminDb, `posts/${quotePostId}`);
      return quotePost?.userId === actorId && quotePost.quotedPostId === notification.postId
        && repost.quotePostId === quotePostId && repost.eventId === notification.eventId
        ? { valid: true } : { valid: false, reason: 'invalid_quote_repost_source' };
    }
    return repost.eventId === notification.eventId ? { valid: true } : { valid: false, reason: 'repost_event_mismatch' };
  }

  return { valid: false, reason: 'unsupported_source' };
}
