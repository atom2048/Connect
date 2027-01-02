import { materialSymbol } from '../materialSymbols.ts';
import { showAppToast } from '../appToast.ts';
import { confirmAppAction } from '../modalInteractions.ts';
import { buildProfileQRUrl, profileIdFromQR } from '../profileQr.ts';
import { getState, setState } from '../state.ts';
import { escapeHtml, formatTime, formatRelativeTime, getFirebaseErrorMessage, isIndexError, getFirestoreIndexUrl, normalizeProfileBio } from '../utils.ts';
import { t } from '../i18n.ts';
import { APP_ICON_PATH } from '../config.ts';
import {
  loginWithEmail, registerWithEmail,
  sendResetPasswordEmail, verifyResetPasswordCode, confirmResetPassword,
  logout,
} from '../auth.ts';
import {
  getUserProfile, getDisplayUserProfile, updateUserProfile, createUserProfile,
  getFeedPosts, getUserPosts, getPostById, createPost, createQuotePost, updatePost, deletePost,
  toggleLike, getComments, addComment,
  searchUsers, getAllUsers,
  getUserFriends, getUserFriendIds, getUserFriendCount, sendFriendRequest, acceptFriendRequest,
  removeFriend, getFriendshipStatus, getPendingRequests,
  getNotifications, getUnreadNotificationCount,
  markNotificationRead, markAllNotificationsRead,
  createNotification,
  getTrendingPosts,
  votePoll, uploadFile,
  toggleRepost, getUserComments, getUserPostCount,
  toggleCommentLike,
  getFollowers, getFollowing, areMutualFriends,
  createStory, deleteStory, getHomeStoryGroups, getUserStoryGroup, markStoryViewed, reactToStory, voteStoryPoll, STORY_REACTIONS,
  recordPostView, recordPostProfileClick, getLikes, getUserLikedPosts, toggleBookmark, getUserBookmarks, getPostViewerStates, enrichCommentRecords,
} from '../db.ts';
import {
  renderPostCard, renderComment,
  renderNotification, renderCreatePostForm,
  renderLoadingSpinner, renderEmptyState,
  renderLoadMoreButton, renderModal, createAvatarHTML,
  renderPoll, linkifyHashtags, renderExpandablePostText, renderUserListItem,
} from '../components.ts';
import { db } from '../firebase.ts';
import type { Comment, Post, UserProfile } from '../types/domain.ts';
import { doc, getDoc, collection, updateDoc, serverTimestamp } from 'firebase/firestore';

const MB = 1024 * 1024;
const MAX_IMAGE_UPLOAD_BYTES = 15 * MB;
const MAX_VIDEO_UPLOAD_BYTES = 3 * 1024 * MB;
const MAX_VIDEO_UPLOAD_SECONDS = 180;
const MAX_POST_IMAGE_COUNT = 20;
const MAX_OTHER_UPLOAD_BYTES = 10 * MB;
let homeStoryGroupsCache: unknown[] = [];

type CurrentUser = {
  uid: string;
  email?: string | null;
  displayName?: string | null;
  photoURL?: string | null;
};

type EnrichedPost = Post & {
  author: UserProfile | null;
  liked: boolean;
  bookmarked?: boolean;
  reposted: boolean;
};

type CommentAuthorSnapshot = {
  authorDisplayName?: string;
  authorUsername?: string;
  authorPhotoURL?: string;
  authorAvatarColor?: string;
};

type EnrichedComment = Comment & CommentAuthorSnapshot & {
  author?: UserProfile | null;
  liked?: boolean;
};

type MaybeUserProfile = UserProfile & {
  id?: string;
  avatarColor?: string;
};

type PendingFriendRequest = {
  id: string;
  requester: string;
  requesterProfile?: MaybeUserProfile | null;
};

type FriendQrPayload = string | Record<string, unknown>;

type FriendQrVerifyResult = {
  target: MaybeUserProfile;
  status: string;
};

type BarcodeDetectorResult = {
  rawValue?: string;
};

type BarcodeDetectorInstance = {
  detect(source: HTMLVideoElement): Promise<BarcodeDetectorResult[]>;
};

type BarcodeDetectorConstructor = new (options?: { formats?: string[] }) => BarcodeDetectorInstance;

function getRequiredElement<T extends HTMLElement>(id: string, ctor: { new (...args: never[]): T }): T {
  const element = document.getElementById(id);
  if (element instanceof ctor) return element;
  throw new Error(`Missing required element: ${id}`);
}

function getOptionalElement<T extends HTMLElement>(id: string, ctor: { new (...args: never[]): T }): T | null {
  const element = document.getElementById(id);
  return element instanceof ctor ? element : null;
}

function getInputValue(id: string): string {
  return getRequiredElement(id, HTMLInputElement).value;
}

function isObjectRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function stringField(value: Record<string, unknown>, key: string): string {
  const field = value[key];
  return typeof field === 'string' ? field : '';
}

function toDisplayProfile(value: unknown, fallbackUid: string): MaybeUserProfile | null {
  if (!isObjectRecord(value)) return null;
  const uid = stringField(value, 'uid') || stringField(value, 'id') || fallbackUid;
  if (!uid) return null;
  return {
    uid,
    id: stringField(value, 'id') || uid,
    displayName: stringField(value, 'displayName') || stringField(value, 'username') || 'User',
    username: stringField(value, 'username'),
    email: stringField(value, 'email') || undefined,
    bio: stringField(value, 'bio') || undefined,
    photoURL: stringField(value, 'photoURL') || stringField(value, 'profileImage') || undefined,
    profileImage: stringField(value, 'profileImage') || undefined,
    coverImage: stringField(value, 'coverImage') || undefined,
    avatarColor: stringField(value, 'avatarColor') || undefined,
  };
}

function getUserId(user: MaybeUserProfile): string {
  return user.uid || user.id || '';
}

function toPendingFriendRequest(value: unknown): PendingFriendRequest | null {
  if (!isObjectRecord(value)) return null;
  const requester = stringField(value, 'requester') || stringField(value, 'requesterId') || stringField(value, 'fromUserId');
  if (!requester) return null;
  return {
    id: stringField(value, 'id'),
    requester,
    requesterProfile: toDisplayProfile(value.requesterProfile, requester),
  };
}

function toDisplayProfiles(values: readonly unknown[]): MaybeUserProfile[] {
  return values
    .map(value => {
      const fallbackUid = isObjectRecord(value) ? stringField(value, 'uid') || stringField(value, 'id') : '';
      return toDisplayProfile(value, fallbackUid);
    })
    .filter((profile): profile is MaybeUserProfile => Boolean(profile));
}

function getCurrentUser(): CurrentUser | null {
  const user = getState('user') as unknown;
  return isObjectRecord(user) && typeof user.uid === 'string' ? user as CurrentUser : null;
}

function validateUploadFile(file: File | null | undefined, inputEl: HTMLInputElement | null = null): boolean {
  if (!file) return false;
  const isVideo = file.type.startsWith('video/');
  const isImage = file.type.startsWith('image/');
  const limit = isVideo ? MAX_VIDEO_UPLOAD_BYTES : (isImage ? MAX_IMAGE_UPLOAD_BYTES : MAX_OTHER_UPLOAD_BYTES);
  if (file.size > limit) {
    const label = isVideo ? '動画' : (isImage ? '画像' : 'ファイル');
    const mb = Math.floor(limit / MB);
    showAppToast(`${label}は${mb}MB以下にしてください`, 'error');
    if (inputEl) inputEl.value = '';
    return false;
  }
  return true;
}


function extractGifUrlsFromText(text = ''): string[] {
  const matches = String(text).match(/https?:\/\/[^\s"'<>]+/gi) || [];
  return matches
    .map(url => url.replace(/[)、。.,]+$/g, ''))
    .filter(url => /\.gif(?:\?|#|$)/i.test(url) || /(?:tenor|giphy|gfycat|media\.discordapp|c.tenor)\./i.test(url));
}

function normalizeGifUrl(url = ''): string {
  const cleaned = String(url).trim().replace(/[)、。.,]+$/g, '');
  if (!/^https?:\/\//i.test(cleaned)) return '';
  return cleaned;
}

// ============================================================
// ヘルパー: 投稿にユーザー情報とライク状態を付与
// ============================================================
async function enrichPosts(posts: Post[], currentUserId: string | null | undefined): Promise<EnrichedPost[]> {
  const viewerStates = currentUserId
    ? await getPostViewerStates(posts.map(post => post.id), currentUserId).catch(() => ({ liked: new Set<string>(), bookmarked: new Set<string>(), reposted: new Set<string>() }))
    : { liked: new Set<string>(), bookmarked: new Set<string>(), reposted: new Set<string>() };
  return Promise.all(posts.map(async (post): Promise<EnrichedPost> => {
    try {
      const author = await getDisplayUserProfile(post.userId).then(profile => toDisplayProfile(profile, post.userId)).catch((): null => null);
      return { ...post, author, liked: viewerStates.liked.has(post.id), bookmarked: viewerStates.bookmarked.has(post.id), reposted: viewerStates.reposted.has(post.id) };
    } catch (e) {
      return { ...post, author: null, liked: false, bookmarked: false, reposted: false };
    }
  }));
}

// ============================================================
// ヘルパー: コメントにユーザー情報を付与
// ============================================================
async function enrichComments(comments: EnrichedComment[], currentUserId: string | null | undefined): Promise<EnrichedComment[]> {
  const enriched = await enrichCommentRecords(comments, currentUserId || '');
  return enriched.map(comment => ({
    ...comment,
    id: comment.id || '',
    postId: comment.postId || '',
    userId: comment.userId || '',
    text: comment.text || '',
    likesCount: comment.likesCount,
    author: toDisplayProfile(comment.author, comment.userId || ''),
    liked: comment.liked,
  }));
}

function renderCommentThread(comments: EnrichedComment[]): string {
  if (!comments.length) return '';

  const childrenByParent = new Map<string, EnrichedComment[]>();
  const topLevel: EnrichedComment[] = [];
  comments.forEach(comment => {
    if (comment.parentId) {
      const replies = childrenByParent.get(comment.parentId) || [];
      replies.push(comment);
      childrenByParent.set(comment.parentId, replies);
    } else {
      topLevel.push(comment);
    }
  });

  const renderNode = (comment: EnrichedComment, depth = 0): string => {
    const replies = childrenByParent.get(comment.id) || [];
    return `
      <div class="comment-thread" style="--thread-depth:${depth}">
        ${renderComment(comment, comment.author, comment.liked)}
        ${replies.length ? `<div class="comment-replies">${replies.map(reply => renderNode(reply, depth + 1)).join('')}</div>` : ''}
      </div>
    `;
  };

  return topLevel.map(comment => renderNode(comment)).join('');
}

// ============================================================
// ログインページ
// ============================================================

export async function renderFriendsPage(): Promise<void> {
  const currentUser = getCurrentUser();

  const container = getRequiredElement('page-content', HTMLElement);
  if (!currentUser) {
    window.location.hash = '#/login';
    return;
  }
  container.innerHTML = `
    <div class="friends-page">
      <div class="friends-header">
        <h2 class="page-title">${t('友達')}</h2>
        <div class="friends-header-actions">
          <button class="btn btn-secondary" id="btn-show-friend-qr" aria-label="${t('自分のQRコードを表示')}">QR</button>
          <button class="btn btn-primary" id="btn-scan-friend-qr" aria-label="${t('友達QRコードを読み取る')}">${t('QR読取')}</button>
        </div>
      </div>

      <div class="friends-search">
        <input type="text" class="form-input" id="friends-search-input" placeholder="${t('ユーザー名または表示名で検索…')}">
        <button class="btn btn-primary" id="friends-search-btn">${t('検索')}</button>
      </div>

      <div class="friends-search-results" id="friends-search-results"></div>

      <div class="friends-pending" id="friends-pending">
        <h3 class="section-title">${t('保留中のリクエスト')}</h3>
        <div id="pending-requests">${renderLoadingSpinner()}</div>
      </div>

      <div class="friends-list-section">
        <h3 class="section-title">${t('友達一覧')}</h3>
        <div id="friends-list">${renderLoadingSpinner()}</div>
      </div>
    </div>
  `;

  loadFriendsList(currentUser.uid);

  // 保留中リクエスト
  loadPendingRequests(currentUser.uid);

  document.getElementById('btn-show-friend-qr')?.addEventListener('click', () => openFriendQrModal(currentUser));
  document.getElementById('btn-scan-friend-qr')?.addEventListener('click', () => openFriendQrScanner(currentUser));

  // 検索
  const searchInput = getRequiredElement('friends-search-input', HTMLInputElement);
  const searchBtn = getRequiredElement('friends-search-btn', HTMLButtonElement);

  const doSearch = async () => {
    const query = searchInput.value.trim();
    const resultsDiv = getRequiredElement('friends-search-results', HTMLElement);
    if (!query) {
      resultsDiv.innerHTML = '';
      return;
    }

    resultsDiv.innerHTML = renderLoadingSpinner();
    const users = await searchUsers(query);
    const filtered = users.filter(u => u.uid !== currentUser.uid);

    if (filtered.length === 0) {
      resultsDiv.innerHTML = renderEmptyState(t('ユーザーが見つかりません'), 'search');
      return;
    }

    let html = '<div class="search-results-list">';
    for (const user of filtered) {
      const name = escapeHtml(user.displayName || 'User');
      const uname = escapeHtml(user.username || 'user');
      const status = await getFriendshipStatus(currentUser.uid, user.uid);

      let actionBtn = '';
      if (status === 'none') {
        actionBtn = `<button class="btn btn-sm btn-primary add-friend-btn" data-uid="${user.uid}">${t('追加')}</button>`;
      } else if (status === 'pending_sent') {
        actionBtn = `<span class="status-text">${t('送信済み')}</span>`;
      } else if (status === 'pending_received') {
        actionBtn = `<button class="btn btn-sm btn-primary accept-friend-btn" data-uid="${user.uid}">${t('承認')}</button>`;
      } else if (status === 'friends') {
        actionBtn = `<span class="status-text friend-status">${t('友達')}</span>`;
      }

      html += `
        <div class="search-result-item">
          <a href="#/profile/${user.uid}" class="search-result-link" data-navigate>
            ${createAvatarHTML(user as unknown as Partial<UserProfile>, 40, { imageClassName: 'search-result-avatar', fallbackClassName: 'search-result-avatar-initials' })}
            <div class="search-result-info">
              <div class="search-result-name">${name}</div>
              <div class="search-result-username">@${uname}</div>
            </div>
          </a>
          <div class="search-result-action">${actionBtn}</div>
        </div>
      `;
    }
    html += '</div>';
    resultsDiv.innerHTML = html;

    // 友達追加ボタン
    resultsDiv.querySelectorAll<HTMLButtonElement>('.add-friend-btn').forEach(btn => {
      btn.addEventListener('click', async () => {
        const targetUid = btn.dataset.uid;
        if (!targetUid) return;
        await sendFriendRequest(currentUser.uid, targetUid);
        btn.textContent = t('送信済み');
        btn.disabled = true;
      });
    });

    resultsDiv.querySelectorAll<HTMLButtonElement>('.accept-friend-btn').forEach(btn => {
      btn.addEventListener('click', async () => {
        try {
          const targetUid = btn.dataset.uid;
          if (!targetUid) return;
          await acceptFriendRequest(currentUser.uid, targetUid);
          btn.textContent = t('友達になりました！');
          btn.disabled = true;
        } catch (e) {
          console.error('accept error:', e);
        }
      });
    });
  };

  searchBtn.addEventListener('click', doSearch);
  searchInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') doSearch();
  });
}

function closeModalById(id: string): void {
  document.getElementById(id)?.remove();
}

export async function openFriendQrModal(currentUser: CurrentUser): Promise<void> {
  const profile = toDisplayProfile(getState('userProfile'), currentUser.uid) || {
    uid: currentUser.uid,
    displayName: currentUser.displayName || 'User',
    username: '',
    photoURL: currentUser.photoURL || undefined,
  };
  const modalId = 'friend-qr-modal';
  closeModalById(modalId);
  document.body.insertAdjacentHTML('beforeend', `
    <div class="modal-overlay" id="${modalId}" role="dialog" aria-modal="true" aria-label="${t('自分のQRコード')}">
      <div class="modal-container friend-qr-dialog">
        <div class="modal-header">
          <h3 class="modal-title">${t('自分のQRコード')}</h3>
          <button type="button" class="modal-close" id="friend-qr-close" aria-label="${t('閉じる')}">&times;</button>
        </div>
        <div class="modal-body">
          <div class="friend-qr-profile">
            ${createAvatarHTML(profile, 44)}
            <div>
              <div class="friend-qr-name">${escapeHtml(profile.displayName || 'User')}</div>
              <div class="friend-qr-sub">@${escapeHtml(profile.username || 'user')}</div>
            </div>
          </div>
          <div class="friend-qr-code" id="friend-qr-code">${renderLoadingSpinner()}</div>
          <p class="friend-qr-note">プロフィールを共有して、相手から友達申請を受け取れます。</p>
          <label class="form-label" for="friend-qr-url">プロフィールURL</label>
          <input class="form-input" id="friend-qr-url" readonly value="${escapeHtml(buildProfileQRUrl(currentUser.uid))}">
          <button type="button" class="btn btn-secondary" id="friend-qr-copy">リンクをコピー</button>
        </div>
      </div>
    </div>
  `);

  const close = () => closeModalById(modalId);
  document.getElementById('friend-qr-close')?.addEventListener('click', close);
  document.getElementById(modalId)?.addEventListener('click', (e) => {
    if (e.target === e.currentTarget) close();
  });

  document.getElementById('friend-qr-copy')?.addEventListener('click', async () => {
    const field = getRequiredElement('friend-qr-url', HTMLInputElement);
    try {
      await navigator.clipboard.writeText(field.value);
      document.getElementById('friend-qr-copy')!.textContent = 'コピーしました';
    } catch { field.select(); }
  });
  try {
    const { default: QRCode } = await import('qrcode');
    const dataUrl = await QRCode.toDataURL(buildProfileQRUrl(currentUser.uid), { width: 260, margin: 2, errorCorrectionLevel: 'M' });
    const code = document.getElementById('friend-qr-code');
    if (code) code.innerHTML = `<img src="${dataUrl}" alt="${t('友達追加用QRコード')}" class="friend-qr-img">`;
  } catch (e) {
    const code = document.getElementById('friend-qr-code');
    if (code) code.innerHTML = `<div class="form-error">${escapeHtml(getFirebaseErrorMessage(e))}</div>`;
  }
}

export async function openFriendQrScanner(currentUser: CurrentUser): Promise<void> {
  const modalId = 'friend-qr-scan-modal';
  closeModalById(modalId);
  document.body.insertAdjacentHTML('beforeend', `
    <div class="modal-overlay" id="${modalId}" role="dialog" aria-modal="true" aria-label="${t('QRコードを読み取る')}">
      <div class="modal-container friend-qr-dialog">
        <div class="modal-header">
          <h3 class="modal-title">${t('QRコードを読み取る')}</h3>
          <button type="button" class="modal-close" id="friend-qr-scan-close" aria-label="${t('閉じる')}">&times;</button>
        </div>
        <div class="modal-body">
          <video class="friend-qr-video" id="friend-qr-video" autoplay playsinline muted></video>
          <div class="friend-qr-scan-status" id="friend-qr-scan-status"></div>
          <div class="friend-qr-manual">
            <label class="form-label" for="friend-qr-file">QRコードの画像を選ぶ</label>
            <input type="file" class="form-input" id="friend-qr-file" accept="image/*">
            <label class="form-label" for="friend-qr-manual-input">プロフィールURLを貼り付け</label>
            <textarea class="form-input" id="friend-qr-manual-input" rows="2"></textarea>
            <button class="btn btn-secondary btn-full" id="friend-qr-manual-btn">${t('確認する')}</button>
          </div>
          <div id="friend-qr-result" aria-live="polite"></div>
        </div>
      </div>
    </div>
  `);

  let stream: MediaStream | null = null;
  let stopped = false;
  const video = getRequiredElement('friend-qr-video', HTMLVideoElement);
  const status = getOptionalElement('friend-qr-scan-status', HTMLElement);
  const result = getRequiredElement('friend-qr-result', HTMLElement);
  let readGeneration = 0;
  const close = () => {
    stopped = true;
    stream?.getTracks().forEach((track: MediaStreamTrack) => track.stop());
    closeModalById(modalId);
  };
  document.getElementById('friend-qr-scan-close')?.addEventListener('click', close);
  document.getElementById(modalId)?.addEventListener('click', (e) => {
    if (e.target === e.currentTarget) close();
  });
  document.getElementById('friend-qr-manual-btn')?.addEventListener('click', async () => {
    const value = getOptionalElement('friend-qr-manual-input', HTMLTextAreaElement)?.value.trim();
    if (value && await confirmPayload(value)) stopCamera();
  });

  async function confirmPayload(value: string, generation = ++readGeneration): Promise<boolean> {
    const isCurrent = () => result.isConnected && generation === readGeneration;
    result.setAttribute('aria-busy', 'true');
    try {
      return await handleFriendQrPayload(value, currentUser, result, isCurrent);
    } finally {
      if (isCurrent()) result.removeAttribute('aria-busy');
    }
  }

  function stopCamera() {
    stopped = true;
    stream?.getTracks().forEach(track => track.stop());
    video.srcObject = null;
  }
  const canvas = document.createElement('canvas');
  const context = canvas.getContext('2d', { willReadFrequently: true });
  let decoder: typeof import('jsqr') | undefined;
  let decoderRequest: Promise<typeof import('jsqr')> | undefined;
  const decode = async (source: CanvasImageSource, width: number, height: number) => {
    if (!context || !width || !height) return '';
    decoder ??= await (decoderRequest ??= import('jsqr'));
    if (!video.isConnected) return '';
    const scale = Math.min(1, 1600 / Math.max(width, height));
    canvas.width = Math.max(1, Math.round(width * scale));
    canvas.height = Math.max(1, Math.round(height * scale));
    context.drawImage(source, 0, 0, canvas.width, canvas.height);
    const pixels = context.getImageData(0, 0, canvas.width, canvas.height);
    return decoder.default(pixels.data, pixels.width, pixels.height)?.data || '';
  };
  document.getElementById('friend-qr-file')?.addEventListener('change', async event => {
    const field = event.currentTarget as HTMLInputElement;
    const file = field.files?.[0];
    field.value = '';
    if (!file) return;
    const generation = ++readGeneration;
    const url = URL.createObjectURL(file);
    const image = new Image();
    result.replaceChildren();
    result.setAttribute('aria-busy', 'true');
    try {
      image.src = url;
      await image.decode();
      if (!result.isConnected || generation !== readGeneration) return;
      const payload = await decode(image, image.naturalWidth, image.naturalHeight);
      if (!result.isConnected || generation !== readGeneration) return;
      if (!payload) throw new Error('QRコードが見つかりません');
      if (await confirmPayload(payload, generation)) stopCamera();
    } catch {
      if (result.isConnected && generation === readGeneration) {
        result.textContent = '画像を読み取れませんでした。';
      }
    } finally {
      URL.revokeObjectURL(url);
      if (generation === readGeneration) result.removeAttribute('aria-busy');
    }
  });

  try {
    if (stopped) return;
    stream = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: { ideal: 'environment' }, width: { ideal: 640 }, height: { ideal: 480 } },
      audio: false,
    });
    if (stopped || !video.isConnected) return stopCamera();
    video.srcObject = stream;
    if (status) status.textContent = t('QRコードをカメラに映してください');
    const scan = async () => {
      if (stopped || !video.isConnected) return stopCamera();
      const payload = await decode(video, video.videoWidth, video.videoHeight);
      if (stopped || !video.isConnected) return stopCamera();
      if (payload && !result.hasAttribute('aria-busy')) {
        stopCamera();
        await confirmPayload(payload);
        return;
      }
      setTimeout((): void => {
        void scan().catch(() => {
          stopCamera();
          if (status) status.textContent = '画像またはプロフィールURLを使ってください。';
        });
      }, 200);
    };
    await video.play();
    await scan();
  } catch {
    stopCamera();
    if (status) status.textContent = 'カメラを利用できません。画像またはプロフィールURLを使ってください。';
  }
}

async function handleFriendQrPayload(
  payload: string, currentUser: CurrentUser, result: HTMLElement, isCurrent: () => boolean,
): Promise<boolean> {
  if (!isCurrent()) return false;
  try {
    const uid = profileIdFromQR(payload);
    if (!uid || uid === currentUser.uid) throw new Error('別のユーザーのConnectプロフィールURLを指定してください。');
    const target = toDisplayProfile(await getDisplayUserProfile(uid), uid);
    if (!isCurrent()) return false;
    if (!target || !target.displayName) throw new Error('ユーザーが見つかりません。');
    result.innerHTML = `
      <div class="friend-qr-confirm">
        ${createAvatarHTML(target, 48)}
        <div class="friend-qr-confirm-body">
          <div class="friend-qr-name">${escapeHtml(target.displayName)}</div>
          <div class="friend-qr-sub">@${escapeHtml(target.username || '')}</div>
        </div>
        <a class="btn btn-primary" href="#/profile/${encodeURIComponent(uid)}">プロフィールを確認</a>
      </div>`;
    result.querySelector('a')?.addEventListener('click', () => closeModalById('friend-qr-scan-modal'));
    return true;
  } catch (error) {
    if (!isCurrent()) return false;
    result.innerHTML = `<div class="form-error">${escapeHtml(error instanceof Error ? error.message : 'QRコードを確認できませんでした')}</div>`;
    return false;
  }
}

async function loadPendingRequests(uid: string): Promise<void> {
  const container = getOptionalElement('pending-requests', HTMLElement);
  if (!container) return;
  try {
    const requests = await getPendingRequests(uid);
    if (requests.length === 0) {
      container.innerHTML = `
        <div class="empty-state empty-state-compact">
          <div class="empty-emoji">${materialSymbol('waving_hand')}</div>
          <div class="empty-text">${t('保留中のリクエストはありません')}</div>
          <button class="btn btn-sm btn-secondary" id="focus-friend-search">${t('ユーザーを検索')}</button>
        </div>
      `;
      document.getElementById('focus-friend-search')?.addEventListener('click', () => {
        getOptionalElement('friends-search-input', HTMLInputElement)?.focus();
      });
      return;
    }
    let html = '';
    for (const req of requests) {
      const request = toPendingFriendRequest(req);
      if (!request) continue;
      const profile = request.requesterProfile;
      const name = escapeHtml(profile?.displayName || t('不明なユーザー'));
      html += `
        <div class="pending-request-item" data-request-id="${request.id}">
          <a href="#/profile/${request.requester}" class="pending-request-link" data-navigate>
            ${createAvatarHTML(profile, 36)}
            <span class="pending-request-name">${name}</span>
          </a>
          <div class="pending-request-actions">
            <button class="btn btn-sm btn-primary accept-request-btn" data-uid="${request.requester}">${t('承認')}</button>
            <button class="btn btn-sm btn-secondary reject-request-btn" data-uid="${request.requester}">${t('拒否')}</button>
          </div>
        </div>
      `;
    }
    container.innerHTML = html;

    container.querySelectorAll<HTMLButtonElement>('.accept-request-btn').forEach(btn => {
      btn.addEventListener('click', async () => {
        try {
          const targetUid = btn.dataset.uid;
          if (!targetUid) return;
          await acceptFriendRequest(uid, targetUid);
          btn.closest('.pending-request-item')?.remove();
          if (container.querySelectorAll('.pending-request-item').length === 0) {
            loadPendingRequests(uid);
          }
          loadFriendsList(uid);
        } catch (e) {
          console.error('accept error:', e);
        }
      });
    });

    container.querySelectorAll<HTMLButtonElement>('.reject-request-btn').forEach(btn => {
      btn.addEventListener('click', async () => {
        if (!await confirmAppAction(t('このリクエストを拒否しますか？'))) return;
        const targetUid = btn.dataset.uid;
        if (!targetUid) return;
        btn.disabled = true;
        try {
          await removeFriend(uid, targetUid);
          btn.closest('.pending-request-item')?.remove();
          if (container.querySelectorAll('.pending-request-item').length === 0) {
            loadPendingRequests(uid);
          }
        } catch (error) {
          btn.disabled = false;
          showAppToast(getFirebaseErrorMessage(error), 'error');
        }
      });
    });
  } catch (e) {
    container.innerHTML = renderEmptyState(t('読み込みに失敗しました'), 'warning');
  }
}

async function loadFriendsList(uid: string): Promise<void> {
  const container = getOptionalElement('friends-list', HTMLElement);
  if (!container) return;
  try {
    const rawFriends = await getUserFriends(uid);
    const friends = toDisplayProfiles(rawFriends);
    if (friends.length === 0) {
      container.innerHTML = renderEmptyState(t('まだ友達がいません。「検索」から友達を追加しましょう'), 'group');
      return;
    }
    const friendCounts = await Promise.all(friends.map(friend => getUserFriendCount(getUserId(friend)).catch(() => 0)));
    let html = '<div class="friends-list-compact">';
    for (const [index, friend] of friends.entries()) {
      const name = escapeHtml(friend.displayName || 'User');
      const friendBio = normalizeProfileBio(friend.bio);
      const bio = friendBio
        ? `${escapeHtml(friendBio.substring(0, 64))}${friendBio.length > 64 ? `… <span class="friend-bio-more">${t('プロフィールで全文を見る')}</span>` : ''}`
        : t('自己紹介はまだありません');
      const count = `${friendCounts[index]} ${t('人の友達')}`;
      html += `
        <div class="friend-card">
          <a href="#/profile/${getUserId(friend)}" class="friend-card-main" data-navigate>
            ${createAvatarHTML(friend as unknown as Partial<UserProfile>, 46, { imageClassName: 'friend-avatar-img', fallbackClassName: 'friend-avatar-initials' })}
            <div class="friend-info">
              <div class="friend-name">${name}</div>
              <div class="friend-username">@${escapeHtml(friend.username || '')}</div>
              <div class="friend-bio">${bio}</div>
            </div>
          </a>
          <div class="friend-card-actions">
            <div class="friend-meta">${count}</div>
          </div>
        </div>
      `;
    }
    html += '</div>';
    container.innerHTML = html;
  } catch (e) {
    container.innerHTML = renderEmptyState(t('読み込みに失敗しました'), 'warning');
  }
}

// ============================================================
// トレンド/探索ページ
// ============================================================





