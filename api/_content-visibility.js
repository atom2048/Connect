export function postTime(value) {
  if (typeof value?.toMillis === 'function') return value.toMillis();
  if (value instanceof Date) return value.getTime();
  if (typeof value === 'number') return value;
  return typeof value === 'string' ? Date.parse(value) : NaN;
}

export function visiblePost(post, viewerId, friendIds, now) {
  if (!post || !post.userId || post.deletedAt || post.moderationStatus === 'removed'
    || post.publishedAt === null || postTime(post.scheduledAt) > now) return false;
  const visibility = post.visibility || 'public';
  return visibility === 'public' || Boolean(viewerId && (
    post.userId === viewerId || (visibility === 'friends' && friendIds.has(post.userId))
  ));
}

const FIELDS = [
  'userId', 'text', 'imageURL', 'imageURLs', 'imageAlts', 'gifURL', 'attachments', 'videoURL',
  'threadId', 'threadIndex', 'threadCount', 'quotedPostId', 'quotedCommentId', 'quoteUnavailableAtPublication',
  'hashtags', 'mentions', 'visibility', 'viewCount', 'profileClickCount', 'likesCount', 'commentsCount',
  'repostsCount', 'sharesCount', 'poll', 'contentType', 'contentKind', 'isSponsored', 'sponsored', 'isAd',
  'createdAt', 'publishedAt', 'scheduledAt', 'editedAt', 'updatedAt',
];

function normalizeWireValue(value) {
  if (value instanceof Date || typeof value?.toMillis === 'function') return postTime(value);
  if (Array.isArray(value)) return value.map(normalizeWireValue);
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, normalizeWireValue(item)]));
  }
  return value;
}

export function serializeContent(snapshot, fields = FIELDS) {
  const data = snapshot.data() || {};
  return Object.fromEntries([['id', snapshot.id], ...fields
    .filter(field => data[field] !== undefined).map(field => [field, normalizeWireValue(data[field])])]);
}
