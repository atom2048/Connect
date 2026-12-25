import { adminDb } from './_firebase-admin.js';
import { createCommentMediaCleanupHandler } from './_comment-media-cleanup.js';

export default createCommentMediaCleanupHandler(adminDb, process.env.COMMENT_MEDIA_CLEANUP_SECRET);
