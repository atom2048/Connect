import { deleteDraftMedia, readDraftMedia, saveDraftMedia } from './postDraftMedia.ts';
import { mutateCommentCount } from './commentCounts.ts';
import { addComment, createNotification, getPostsByIds, prepareAttachmentFile, uploadAttachmentFile, uploadComposerAttachments } from './db.ts';
import { createPostMediaStoragePath, detectAttachmentKind, getAttachmentValidationError, sniffAttachmentMimeType } from './attachments.ts';
import { t } from './i18n.ts';
import { escapeHtml } from './utils.ts';

type SavedComment = Awaited<ReturnType<typeof addComment>>['comment'];

export function bindCommentComposer(options: {
  input: HTMLTextAreaElement;
  picker: HTMLInputElement;
  attach: HTMLButtonElement;
  preview: HTMLElement;
  submit: HTMLButtonElement;
  postId: string;
  authorId: string;
  postAuthorId: string;
  getParent: () => { id: string; userId?: string } | undefined;
  onSaved: (comment: SavedComment) => void;
  restoreParent?: (parent: { id: string; userId?: string }) => void;
  onError: (message: string) => void;
}) {
  const { input, picker, attach, preview, submit, postId, authorId } = options;
  const files: { file: File; url: string }[] = [];
  let sending = false;
  let draftId: string = crypto.randomUUID();
  let prepared: Awaited<ReturnType<typeof uploadComposerAttachments>> | undefined;
  let revision = 0;
  const mediaId = 'comment/' + postId;
  const storageKey = 'connect_comment_draft_' + JSON.stringify([authorId, postId]);
  type Snapshot = { id: string; text: string; parent?: { id: string; userId?: string } };

  function loadDraft(): Snapshot | null {
    try {
      const value = JSON.parse(localStorage.getItem(storageKey) || 'null') as Snapshot | null;
      return value && typeof value.id === 'string' && typeof value.text === 'string' ? value : null;
    } catch { return null; }
  }

  function writeDraft() {
    try {
      localStorage.setItem(storageKey, JSON.stringify({ id: draftId, text: input.value, parent: options.getParent() }));
    } catch { /* A full or unavailable store does not stop the current submission. */ }
  }

  function writeMedia() {
    return saveDraftMedia(authorId, mediaId, { images: files.map(entry => entry.file), video: null, ...(prepared ? { uploaded: prepared } : {}) })
      .catch(() => {});
  }

  function changed() {
    if (sending) return;
    draftId = crypto.randomUUID();
    prepared = undefined;
    revision++;
    writeDraft();
  }

  const draft = loadDraft();
  if (draft) {
    draftId = draft.id;
    input.value = draft.text;
    if (draft.parent) options.restoreParent?.(draft.parent);
    const restoringRevision = revision;
    void readDraftMedia(authorId, mediaId).then(media => {
      if (!media || restoringRevision !== revision || !input.isConnected || sending) return;
      files.push(...media.images.map(file => ({ file, url: URL.createObjectURL(file) })));
      prepared = media.uploaded;
      render();
    }).catch(() => {});
  }
  const changeContent = () => {
    const hadUploadedMedia = Boolean(prepared?.length);
    changed();
    if (hadUploadedMedia) void writeMedia();
  };
  input.addEventListener('input', changeContent);
  input.addEventListener('connect-comment-parent', changeContent);

  function render() {
    preview.classList.toggle('hidden', files.length === 0);
    preview.innerHTML = files.map(({ file, url }, index) => `
      <div class="preview-item ${detectAttachmentKind(file) === 'image' ? '' : 'preview-file'}">
        ${detectAttachmentKind(file) === 'image' ? `<img src="${escapeHtml(url)}" alt="${escapeHtml(file.name)}">` : `<span class="preview-file-name">${escapeHtml(file.name)}</span>`}
        <button type="button" class="preview-remove-btn" data-remove="${index}" aria-label="${t('削除')} ${escapeHtml(file.name)}">×</button>
      </div>`).join('');
  }
  function clear() {
    files.splice(0).forEach(({ url }) => URL.revokeObjectURL(url));
    picker.value = '';
    render();
  }
  attach.addEventListener('click', () => picker.click());
  picker.addEventListener('change', () => {
    for (const file of Array.from(picker.files || [])) {
      if (files.length >= 10) {
        options.onError('添付は10件までです');
        break;
      }
      const error = getAttachmentValidationError(file, detectAttachmentKind(file) === 'image' ? 15 * 1024 * 1024 : undefined);
      if (error || !file.size) {
        options.onError(error || '空のファイルは添付できません');
        continue;
      }
      files.push({ file, url: URL.createObjectURL(file) });
      void prepareAttachmentFile(file, detectAttachmentKind(file) !== 'image').catch(() => {});
    }
    picker.value = '';
    changed();
    void writeMedia();
    render();
  });
  preview.addEventListener('click', event => {
    if (sending || !(event.target instanceof Element)) return;
    const index = event.target.closest<HTMLButtonElement>('[data-remove]')?.dataset.remove;
    if (index === undefined) return;
    const [removed] = files.splice(Number(index), 1);
    if (removed) URL.revokeObjectURL(removed.url);
    changed();
    void writeMedia();
    render();
  });

  submit.addEventListener('click', async () => {
    const text = input.value.trim();
    if (sending || (!text && !files.length)) return;
    sending = true;
    submit.disabled = attach.disabled = input.readOnly = true;
    const parent = options.getParent();
    async function persistDraft() {
      const id = draftId;
      writeDraft();
      prepared ??= await uploadComposerAttachments(files.map(entry => entry.file), async (file, index) => {
        await sniffAttachmentMimeType(file);
        const safeName = createPostMediaStoragePath(authorId, file, 'attachment', String(index)).split('/').at(-1);
        const path = `comment-media/${authorId}/${postId}/${id}/${safeName}`;
        return uploadAttachmentFile(file, path);
      });
      await writeMedia();
      return addComment({ id, postId, userId: authorId, text, attachments: prepared, parentId: parent?.id });
    }
    const save = mutateCommentCount(postId, `add:${draftId}`, 1, async () => {
      let result: Awaited<ReturnType<typeof addComment>>;
      try {
        result = await persistDraft();
      } catch (error) {
        if (!(error instanceof Error) || error.message !== 'comment_media_expired' || !files.length) throw error;
        const retryKey = await crypto.subtle.digest('SHA-256', new TextEncoder().encode('comment-media-retry:' + draftId));
        draftId = Array.from(new Uint8Array(retryKey), byte => byte.toString(16).padStart(2, '0')).join('');
        prepared = undefined;
        writeDraft();
        await writeMedia();
        result = await persistDraft();
      }
      const post = result.inserted ? undefined : await getPostsByIds([postId]).then(posts => posts[0], (): undefined => undefined);
      return { value: result.comment, change: result.inserted ? 1 : 0, count: post?.commentsCount };
    });
    let created: SavedComment;
    try {
      if (!save) return;
      created = await save;
    } catch (error) {
      console.error('Comment submission failed', error instanceof Error ? error.name : '');
      options.onError(t('コメント投稿に失敗しました'));
      return;
    } finally {
      sending = false;
      submit.disabled = attach.disabled = input.readOnly = false;
    }
    const saved = loadDraft();
    if (!saved || saved.id === draftId) {
      try { localStorage.removeItem(storageKey); } catch { /* Unavailable storage. */ }
      void deleteDraftMedia(authorId, mediaId).catch(() => {});
    }
    input.value = '';
    prepared = undefined;
    draftId = crypto.randomUUID();
    clear();
    options.onSaved(created);
    const userId = parent?.userId || options.postAuthorId;
    if (userId && userId !== authorId) {
      void createNotification({
        userId, type: parent ? 'reply' : 'comment', fromUserId: authorId, postId,
        commentId: created.id, eventId: created.id,
      }).catch(() => {});
    }
  });
  return clear;
}
