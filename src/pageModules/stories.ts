import { showAppToast } from '../appToast.ts';
import { resolveAttachmentMimeType, sniffAttachmentMimeType } from '../attachments.ts';
import { createAvatarHTML, renderEmptyState } from '../components.ts';
import {
  createStory, deleteStory, getHomeStoryGroups, getUserStoryGroup, markStoryViewed,
  reactToStory, voteStoryPoll, uploadAttachmentFile, STORY_REACTIONS,
} from '../db.ts';
import { t } from '../i18n.ts';
import { confirmAppAction } from '../modalInteractions.ts';
import { getState } from '../state.ts';
import { escapeHtml, formatRelativeTime, getFirebaseErrorMessage } from '../utils.ts';
import { getEl, isVideoFile, toRenderProfile, toTimestampLike, type AppDomElement } from './home.ts';

type RenderProfile = Parameters<typeof createAvatarHTML>[0];

const MB = 1024 * 1024;
let homeStoryGroupsCache: StoryGroupView[] = [];

type StoryPollOptionView = { text?: string; votes?: string[] | number };
type StoryPollView = { question?: string; options?: StoryPollOptionView[]; totalVotes?: number; expiresAt?: unknown };
type StoryBgmPreset = {
  id: string;
  title: string;
  mood: string;
  bpm: number;
  style: string;
  bass: number[];
  chords: number[][];
  lead: number[];
  drum: string;
};
type StoryBgmPlayer = {
  ctx: AudioContext;
  master: GainNode;
  nodes: Array<AudioScheduledSourceNode | AudioNode>;
  timer: ReturnType<typeof setInterval>;
};
type StoryView = Record<string, unknown> & {
  id?: string;
  authorId?: string;
  text?: string;
  mediaUrl?: string;
  mediaType?: string;
  viewedByMe?: boolean;
  createdAt?: unknown;
  expiresAt?: unknown;
  audioPresetId?: string;
  audioTitle?: string;
  audioUrl?: string;
  muteVideo?: boolean;
  overlayText?: string;
  background?: string;
  poll?: unknown;
  options?: Array<{ text: string; votes?: number | string[] }>;
};
type StoryGroupView = Record<string, unknown> & {
  authorId?: string;
  author?: unknown;
  profile?: unknown;
  stories: StoryView[];
  hasUnseen?: boolean;
};
const STORY_BACKGROUNDS = [
  'linear-gradient(135deg, #4f46e5, #8b5cf6)',
  'linear-gradient(135deg, #0ea5e9, #6366f1)',
  'linear-gradient(135deg, #f97316, #ec4899)',
  'linear-gradient(135deg, #14b8a6, #22c55e)',
];
const STORY_BGM_PRESETS = [
  {
    id: 'epic-trailer',
    title: 'Epic Trailer',
    mood: '重厚・映画予告',
    bpm: 124,
    style: 'cinematic',
    bass: [43.65, 43.65, 51.91, 38.89, 46.25, 34.65],
    chords: [[87.31, 130.81, 196.0, 261.63], [103.83, 155.56, 233.08, 311.13], [77.78, 116.54, 174.61, 233.08], [92.5, 138.59, 207.65, 277.18], [69.3, 103.83, 155.56, 207.65], [98.0, 146.83, 220.0, 293.66]],
    lead: [392.0, 523.25, 587.33, 698.46, 783.99, 698.46, 587.33, 523.25],
    drum: 'trailer',
  },
  {
    id: 'taiko-impact',
    title: 'Taiko Impact',
    mood: '和太鼓・突進',
    bpm: 132,
    style: 'taiko',
    bass: [73.42, 73.42, 87.31, 65.41, 98.0, 87.31, 73.42],
    chords: [[146.83, 220.0, 293.66, 440.0], [174.61, 261.63, 349.23, 523.25], [130.81, 196.0, 261.63, 392.0], [196.0, 293.66, 392.0, 587.33]],
    lead: [293.66, 349.23, 440.0, 523.25, 440.0, 392.0, 349.23, 293.66],
    drum: 'taiko',
  },
  {
    id: 'hero-rise',
    title: 'Hero Rise',
    mood: '冒険・上昇',
    bpm: 118,
    style: 'heroic',
    bass: [65.41, 82.41, 98.0, 73.42, 87.31, 110.0],
    chords: [[130.81, 164.81, 196.0, 261.63], [164.81, 207.65, 246.94, 329.63], [196.0, 246.94, 293.66, 392.0], [146.83, 185.0, 220.0, 293.66], [174.61, 220.0, 261.63, 349.23], [220.0, 277.18, 329.63, 440.0]],
    lead: [523.25, 587.33, 659.25, 783.99, 880.0, 987.77, 880.0, 783.99],
    drum: 'march',
  },
  {
    id: 'dark-tension',
    title: 'Dark Tension',
    mood: '緊張・追跡',
    bpm: 116,
    style: 'dark',
    bass: [55.0, 58.27, 51.91, 61.74, 46.25, 55.0],
    chords: [[55.0, 82.41, 110.0, 164.81], [58.27, 87.31, 116.54, 174.61], [51.91, 77.78, 103.83, 155.56], [61.74, 92.5, 123.47, 185.0]],
    lead: [220.0, 233.08, 261.63, 311.13, 293.66, 261.63, 233.08],
    drum: 'pulse',
  },
  {
    id: 'emotional-climax',
    title: 'Emotional Climax',
    mood: '感動・高揚',
    bpm: 112,
    style: 'strings',
    bass: [65.41, 98.0, 82.41, 110.0, 73.42, 87.31],
    chords: [[130.81, 164.81, 196.0, 261.63], [196.0, 246.94, 293.66, 392.0], [164.81, 207.65, 246.94, 329.63], [220.0, 277.18, 329.63, 440.0], [146.83, 185.0, 220.0, 293.66], [174.61, 220.0, 261.63, 349.23]],
    lead: [392.0, 493.88, 523.25, 659.25, 783.99, 659.25, 587.33, 523.25],
    drum: 'slow-build',
  },
  {
    id: 'victory-fanfare',
    title: 'Victory Fanfare',
    mood: '勝利・祝祭',
    bpm: 140,
    style: 'fanfare',
    bass: [98.0, 130.81, 146.83, 196.0, 174.61, 220.0],
    chords: [[196.0, 246.94, 293.66, 392.0], [261.63, 329.63, 392.0, 523.25], [293.66, 369.99, 440.0, 587.33], [220.0, 277.18, 329.63, 440.0], [349.23, 440.0, 523.25, 698.46], [392.0, 493.88, 587.33, 783.99]],
    lead: [587.33, 783.99, 880.0, 987.77, 1174.66, 987.77, 880.0, 783.99],
    drum: 'fanfare',
  },
];
const MAX_STORY_TEXT = 280;
const MAX_STORY_IMAGE_BYTES = 8 * MB;
const MAX_STORY_VIDEO_BYTES = 100 * MB;
const MAX_STORY_AUDIO_BYTES = 15 * MB;
const MAX_STORY_VIDEO_SECONDS = 60;
const STORY_LIFETIME_MS = 24 * 60 * 60 * 1000;
let storyBgmPlayer: StoryBgmPlayer | null = null;

function validateStoryFile(file: File | null | undefined): boolean {
  if (!file) return true;
  const mimeType = resolveAttachmentMimeType(file);
  const isImage = mimeType.startsWith('image/');
  const isVideo = mimeType.startsWith('video/');
  if (!isImage && !isVideo) {
    showAppToast(t('画像または動画ファイルを選択してください'), 'error');
    return false;
  }
  const limit = isVideo ? MAX_STORY_VIDEO_BYTES : MAX_STORY_IMAGE_BYTES;
  if (file.size > limit) {
    showAppToast(`${isVideo ? t('動画') : t('画像')}は${Math.floor(limit / MB)}MB以下にしてください`, 'error');
    return false;
  }
  return true;
}

function validateStoryAudio(file: File | null | undefined): boolean {
  if (!file) return true;
  if (!file.type.startsWith('audio/')) {
    showAppToast(t('音声ファイルを選択してください'), 'error');
    return false;
  }
  if (file.size > MAX_STORY_AUDIO_BYTES) {
    showAppToast(`${t('BGMは')} ${Math.floor(MAX_STORY_AUDIO_BYTES / MB)}MB${t('以下にしてください')}`, 'error');
    return false;
  }
  return true;
}

function getVideoDuration(file: File): Promise<number> {
  return new Promise((resolve) => {
    const video = document.createElement('video');
    const url = URL.createObjectURL(file);
    video.preload = 'none';
    video.onloadedmetadata = () => {
      URL.revokeObjectURL(url);
      resolve(video.duration || 0);
    };
    video.onerror = () => {
      URL.revokeObjectURL(url);
      resolve(0);
    };
    video.src = url;
  });
}

function stopStoryPresetBgm() {
  if (storyBgmPlayer?.timer) clearInterval(storyBgmPlayer.timer);
  if (storyBgmPlayer?.master) {
    try { storyBgmPlayer.master.gain.cancelScheduledValues(0); } catch (e) {}
    try { storyBgmPlayer.master.gain.value = 0; } catch (e) {}
  }
  storyBgmPlayer?.nodes?.forEach((node: AudioScheduledSourceNode | AudioNode) => {
    try { if ('stop' in node && typeof node.stop === 'function') node.stop(); } catch (e) {}
    try { node.disconnect?.(); } catch (e) {}
  });
  try { storyBgmPlayer?.ctx?.close?.(); } catch (e) {}
  storyBgmPlayer = null;
}

function playStoryPresetBgm(presetId: string): void {
  stopStoryPresetBgm();
  const preset = STORY_BGM_PRESETS.find(item => item.id === presetId);
  if (!preset) return;
  const AudioContextCtor = window.AudioContext || window.webkitAudioContext;
  if (!AudioContextCtor) return;
  const ctx = new AudioContextCtor();
  const master = ctx.createGain();
  master.gain.value = 0.18;
  const lowpass = ctx.createBiquadFilter();
  lowpass.type = 'lowpass';
  lowpass.frequency.value = ['dark', 'strings'].includes(preset.style) ? 1800 : 2600;
  lowpass.Q.value = 0.7;
  lowpass.connect(ctx.destination);
  master.connect(lowpass);
  let step = 0;

  const trackNode = <T extends AudioScheduledSourceNode | AudioNode>(node: T): T => {
    storyBgmPlayer?.nodes?.push(node);
    return node;
  };
  const makeGain = (volume: number, start: number, attack = 0.01, release = 0.35, target: AudioNode = master): GainNode => {
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.0001, start);
    gain.gain.linearRampToValueAtTime(volume, start + attack);
    gain.gain.exponentialRampToValueAtTime(0.0001, start + release);
    gain.connect(target);
    return gain;
  };
  const note = (freq: number, start: number, duration: number, type: OscillatorType = 'sine', volume = 0.14, detune = 0, attack = 0.015, target: AudioNode = master): void => {
    const osc = ctx.createOscillator();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, start);
    osc.detune.value = detune;
    osc.connect(makeGain(volume, start, attack, Math.max(0.08, duration), target));
    trackNode(osc);
    osc.start(start);
    osc.stop(start + duration + 0.04);
  };
  const noise = (start: number, duration: number, volume: number, filterFreq: number, type: BiquadFilterType = 'highpass'): void => {
    const buffer = ctx.createBuffer(1, Math.max(1, ctx.sampleRate * duration), ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
    const source = ctx.createBufferSource();
    source.buffer = buffer;
    const filter = ctx.createBiquadFilter();
    filter.type = type;
    filter.frequency.value = filterFreq;
    source.connect(filter).connect(makeGain(volume, start, 0.004, duration));
    trackNode(source);
    source.start(start);
    source.stop(start + duration);
  };
  const impact = (start: number, power = 1): void => {
    const osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(95 * power, start);
    osc.frequency.exponentialRampToValueAtTime(32, start + 0.34);
    osc.connect(makeGain(0.85, start, 0.006, 0.42));
    trackNode(osc);
    osc.start(start);
    osc.stop(start + 0.46);
    noise(start, 0.12, 0.24, 180, 'lowpass');
  };
  const taiko = (start: number, pitch = 80): void => {
    note(pitch, start, 0.28, 'sine', 0.62, 0, 0.004);
    noise(start, 0.16, 0.2, 320, 'bandpass');
  };
  const cymbal = (start: number, soft = false): void => noise(start, soft ? 0.22 : 0.36, soft ? 0.06 : 0.11, 3600, 'highpass');
  const snare = (start: number): void => noise(start, 0.16, 0.18, 780, 'bandpass');
  const brass = (freq: number, start: number, duration: number, volume = 0.075): void => {
    note(freq, start, duration, 'sawtooth', volume, -7, 0.07, lowpass);
    note(freq * 1.005, start, duration, 'sawtooth', volume * 0.65, 7, 0.07, lowpass);
  };
  const strings = (freq: number, start: number, duration: number, volume = 0.052): void => {
    note(freq, start, duration, 'triangle', volume, -5, 0.16, lowpass);
    note(freq * 2, start, duration, 'sine', volume * 0.35, 4, 0.16, lowpass);
  };
  const chord = (freqs: number[], start: number, duration: number): void => {
    freqs.forEach((freq: number) => {
      if (['strings', 'dark'].includes(preset.style)) strings(freq, start, duration, 0.06);
      else brass(freq, start, duration, ['fanfare', 'heroic'].includes(preset.style) ? 0.09 : 0.065);
    });
  };
  const bass = (freq: number, start: number, duration: number): void => {
    note(freq, start, duration, 'sine', 0.35, 0, 0.008);
    if (preset.style !== 'dark') note(freq * 2, start, duration * 0.8, 'triangle', 0.08, 0, 0.02, lowpass);
  };
  const lead = (freq: number, start: number): void => {
    if (['fanfare', 'heroic', 'cinematic'].includes(preset.style)) brass(freq, start, 0.22, 0.08);
    else if (preset.style === 'taiko') note(freq, start, 0.16, 'triangle', 0.06, 0, 0.02, lowpass);
    else strings(freq, start, 0.28, 0.05);
  };

  const playStep = () => {
    const beat = 60 / preset.bpm;
    const sixteenth = beat / 2;
    const now = ctx.currentTime + 0.02;
    const chordIndex = Math.floor(step / 8) % preset.chords.length;
    const local = step % 16;

    if (local === 0) impact(now, preset.style === 'dark' ? 0.75 : 1);
    if (['trailer', 'fanfare'].includes(preset.drum) && local === 8) impact(now, 0.88);
    if (preset.drum === 'taiko' && [0, 3, 6, 8, 11, 14].includes(local)) taiko(now, local % 8 === 0 ? 72 : 98);
    if (preset.drum === 'march' && [0, 4, 8, 12].includes(local)) taiko(now, 92);
    if (preset.drum === 'pulse' && [0, 8].includes(local)) taiko(now, 58);
    if ([4, 12].includes(local) && !['pulse', 'slow-build'].includes(preset.drum)) snare(now);
    if ([2, 6, 10, 14].includes(local) && !['pulse'].includes(preset.drum)) cymbal(now, preset.style === 'strings');

    if (local % 8 === 0) chord(preset.chords[chordIndex], now, beat * (preset.style === 'minimal' ? 3.4 : 2.7));
    if ([0, 3, 8, 11].includes(local)) bass(preset.bass[Math.floor(step / 4) % preset.bass.length], now, sixteenth * 1.2);

    const leadPattern = preset.style === 'dark' ? [4, 12] : preset.style === 'strings' ? [2, 6, 10, 14] : [1, 3, 6, 9, 11, 14];
    if (leadPattern.includes(local)) lead(preset.lead[step % preset.lead.length], now);

    if (preset.style === 'dark' && local === 15) noise(now, 0.18, 0.08, 1200, 'lowpass');
    if (preset.style === 'cinematic' && local === 15) cymbal(now, false);

    step = (step + 1) % 64;
  };
  storyBgmPlayer = {
    ctx,
    master,
    nodes: [],
    timer: setInterval(playStep, Math.max(95, (60 / preset.bpm / 2) * 1000)),
  };
  playStep();
}

function renderBgmPresetList(query = ''): string {
  const q = query.trim().toLowerCase();
  const items = STORY_BGM_PRESETS.filter(p => !q || `${p.title} ${p.mood}`.toLowerCase().includes(q));
  return items.map(p => `
    <button class="story-bgm-preset" data-bgm-id="${p.id}" type="button">
      <strong>${escapeHtml(p.title)}</strong>
      <span>${escapeHtml(p.mood)} · ${escapeHtml(p.style)} · ${p.bpm} BPM</span>
    </button>
  `).join('') || `<div class="story-bgm-empty">${t('BGMが見つかりません')}</div>`;
}

function renderStoryAvatar(profile: RenderProfile | null, size = 56, state = 'none', options: { plus?: boolean } = {}): string {
  const ringClass = state === 'unseen' ? 'story-ring-unseen' : (state === 'seen' ? 'story-ring-seen' : 'story-ring-none');
  const plus = options.plus ? '<span class="story-add-badge">＋</span>' : '';
  return `<span class="story-avatar-ring ${ringClass}" style="width:${size + 10}px;height:${size + 10}px;">${createAvatarHTML(profile, size)}${plus}</span>`;
}

function getLocalViewedStoryMap(userId: string): Record<string, number> {
  if (!userId) return {};
  try {
    const key = `connect_viewed_stories_${userId}`;
    const raw = JSON.parse(localStorage.getItem(key) || '{}');
    const now = Date.now();
    const cleaned: Record<string, number> = {};
    Object.entries(raw).forEach(([storyId, expiresAt]) => {
      if (Number(expiresAt) > now) cleaned[storyId] = Number(expiresAt);
    });
    if (Object.keys(cleaned).length !== Object.keys(raw).length) {
      localStorage.setItem(key, JSON.stringify(cleaned));
    }
    return cleaned;
  } catch (_) {
    return {};
  }
}

function rememberLocalViewedStory(userId: string, story: StoryView | null | undefined): void {
  if (!userId || !story?.id) return;
  try {
    const key = `connect_viewed_stories_${userId}`;
    const viewed = getLocalViewedStoryMap(userId);
    const expiresAt = (() => { const ts = toTimestampLike(story.expiresAt); return typeof ts === 'object' && ts !== null && 'toDate' in ts ? ts.toDate().getTime() : 0; })()
      || (() => { const ts = toTimestampLike(story.createdAt); return typeof ts === 'object' && ts !== null && 'toDate' in ts ? ts.toDate().getTime() : 0; })() + 24 * 60 * 60 * 1000
      || Date.now() + 24 * 60 * 60 * 1000;
    viewed[story.id] = Math.max(Date.now() + 60 * 1000, expiresAt);
    localStorage.setItem(key, JSON.stringify(viewed));
  } catch (_) {}
}

export function applyLocalViewedStories<T extends { stories?: unknown[] }>(groups: T[] = [], userId = ''): T[] {
  const viewed = getLocalViewedStoryMap(userId);
  return (groups || []).filter(Boolean).map((group: T): T => {
    const stories = (group.stories || []).map((story: unknown) => {
      const item = story as StoryView;
      return item.id && viewed[item.id] ? { ...item, viewedByMe: true } : item;
    });
    return { ...group, stories, hasUnseen: stories.some((story: StoryView) => !story.viewedByMe) };
  });
}

function syncViewedStoryLocally(authorId: string, storyId = ''): void {
  if (!authorId) return;
  homeStoryGroupsCache = (homeStoryGroupsCache || []).map((group: StoryGroupView) => {
    if (group.authorId !== authorId) return group;
    const stories = (group.stories || []).map((story: StoryView) => (
      !storyId || story.id === storyId ? { ...story, viewedByMe: true } : story
    ));
    return { ...group, stories, hasUnseen: stories.some((story: StoryView) => !story.viewedByMe) };
  });
  const safeAuthorId = window.CSS?.escape ? CSS.escape(authorId) : String(authorId).replace(/["\\]/g, '\\$&');
  document.querySelectorAll<AppDomElement>(`[data-story-author-id="${safeAuthorId}"]`).forEach(node => {
    node.classList.remove('story-ring-unseen');
    node.classList.remove('story-avatar-clickable');
    node.classList.add('story-ring-none');
  });
  document.querySelectorAll<AppDomElement>(`.story-chip[data-author-id="${safeAuthorId}"] .story-avatar-ring`).forEach(node => {
    node.classList.remove('story-ring-unseen');
    node.classList.add('story-ring-none');
  });
  document.querySelectorAll<AppDomElement>(`.story-chip[data-author-id="${safeAuthorId}"]`).forEach(node => node.remove());
  document.querySelectorAll<AppDomElement>(`.profile-story-open[data-author-id="${safeAuthorId}"]`).forEach(node => node.remove());
}

async function renderHomeStories() {
  const currentUser = getState('user');
  const shelf = getEl('story-shelf');
  if (!currentUser || !shelf) return;

  try {
    const groups = applyLocalViewedStories(await getHomeStoryGroups(currentUser.uid), currentUser.uid);
    homeStoryGroupsCache = Array.isArray(groups) ? groups.filter(group => group?.stories?.length) : [];
    const ownProfile = toRenderProfile(getState('userProfile') || currentUser);
    const ownGroup = groups.find(g => g.authorId === currentUser.uid);
    let html = `
      <button class="story-chip story-chip-own" data-action="add-story" aria-label="${t('ストーリーを追加')}">
        ${renderStoryAvatar(ownProfile, 56, ownGroup ? (ownGroup.hasUnseen ? 'unseen' : 'seen') : 'none', { plus: true })}
        <span>${t('追加')}</span>
      </button>
    `;
    html += groups
      .filter(group => group.authorId !== currentUser.uid && group.hasUnseen)
      .map(group => `
        <button class="story-chip" data-action="open-story" data-author-id="${group.authorId}" aria-label="${escapeHtml(toRenderProfile(group.author)?.displayName || 'User')} ${t('のストーリー')}">
          ${renderStoryAvatar(toRenderProfile(group.author), 56, 'unseen')}
          <span>${escapeHtml(toRenderProfile(group.author)?.displayName || 'User')}</span>
        </button>
      `).join('');
    shelf.innerHTML = html;
    shelf.querySelector<AppDomElement>('[data-action="add-story"]')?.addEventListener('click', openStoryComposer);
    shelf.querySelectorAll<AppDomElement>('[data-action="open-story"]').forEach(btn => {
      btn.addEventListener('click', () => openStoryViewer(btn.dataset.authorId, homeStoryGroupsCache));
    });
  } catch (e) {
    shelf.innerHTML = renderEmptyState(t('ストーリーを読み込めませんでした'), 'warning');
  }
}

function openStoryComposer() {
  const currentUser = getState('user');
  if (!currentUser) return;
  let selectedFile: File | null = null;
  let selectedAudioPreset: StoryBgmPreset | null = null;
  let muteVideo = true;
  let background = STORY_BACKGROUNDS[Math.floor(Math.random() * STORY_BACKGROUNDS.length)];
  const html = `
    <div class="story-composer-overlay" id="story-composer" role="dialog" aria-modal="true" aria-label="${t('ストーリーを作成')}">
      <div class="story-composer-card">
        <div class="story-composer-header">
          <h3>${t('ストーリーを作成')}</h3>
          <button type="button" class="modal-close" id="story-composer-close" aria-label="${t('閉じる')}">×</button>
        </div>
        <textarea id="story-text" class="form-input story-textarea" maxlength="${MAX_STORY_TEXT}" placeholder="${t('気軽に近況を書いてみましょう')}"></textarea>
        <div class="story-bg-options">
          ${STORY_BACKGROUNDS.map(bg => `<button class="story-bg-option" data-bg="${escapeHtml(bg)}" style="background:${bg}" aria-label="${t('背景を選択')}"></button>`).join('')}
        </div>
        <input type="file" id="story-file" style="display:none">
        <button class="btn btn-secondary" id="story-file-btn">${t('画像/動画を追加')}</button>
        <div class="story-edit-panel">
          <label class="story-edit-toggle">
            <input type="checkbox" id="story-mute-video" checked>
            <span>${t('動画の元音声をミュート')}</span>
          </label>
          <div class="story-bgm-search">
            <input class="form-input" id="story-bgm-search" placeholder="${t('BGMを検索…')}">
            <div class="story-bgm-presets" id="story-bgm-presets">${renderBgmPresetList()}</div>
          </div>
          <span class="story-audio-name" id="story-audio-name"></span>
        </div>
        <div class="story-poll-editor">
          <label class="story-edit-toggle"><input type="checkbox" id="story-poll-enabled"><span>${t('投票を追加')}</span></label>
          <div id="story-poll-fields" class="story-poll-fields hidden">
            <input class="form-input" id="story-poll-question" maxlength="80" placeholder="${t('質問')}">
            <input class="form-input story-poll-option-input" maxlength="60" placeholder="${t('選択肢')} 1">
            <input class="form-input story-poll-option-input" maxlength="60" placeholder="${t('選択肢')} 2">
            <input class="form-input story-poll-option-input" maxlength="60" placeholder="${t('選択肢')} 3（${t('任意')}）">
            <input class="form-input story-poll-option-input" maxlength="60" placeholder="${t('選択肢')} 4（${t('任意')}）">
          </div>
        </div>
        <div id="story-preview" class="story-preview" style="background:${background}"><span>${t('プレビュー')}</span></div>
        <div id="story-status" class="post-submit-status hidden" role="status" aria-live="polite"></div>
        <div id="story-error" class="post-retry-box hidden"><span></span><button class="btn btn-secondary btn-sm" id="story-retry">${t('再試行')}</button></div>
        <button class="btn btn-primary" id="story-submit" disabled>${t('投稿する')}</button>
      </div>
    </div>
  `;
  document.body.insertAdjacentHTML('beforeend', html);


  const modal = getEl('story-composer');
  const textEl = getEl('story-text');
  const submit = getEl('story-submit');
  const fileInput = getEl('story-file');
  const audioName = getEl('story-audio-name');
  const bgmSearch = getEl('story-bgm-search');
  const bgmPresets = getEl('story-bgm-presets');
  const muteInput = getEl('story-mute-video');
  const pollEnabled = getEl('story-poll-enabled');
  const pollFields = getEl('story-poll-fields');
  const pollQuestion = getEl('story-poll-question');
  const pollOptionInputs = Array.from(document.querySelectorAll<AppDomElement>('.story-poll-option-input'));
  const preview = getEl('story-preview');
  const status = getEl('story-status');
  const error = getEl('story-error');
  const setStatus = (msg: string, visible = true): void => {
    status.textContent = msg;
    status.classList.toggle('hidden', !visible);
  };
  const getStoryPollDraft = () => {
    if (!pollEnabled?.checked) return null;
    const question = (pollQuestion?.value || '').trim();
    const options = pollOptionInputs.map(input => input.value.trim()).filter(Boolean).slice(0, 4);
    if (!question || options.length < 2) return null;
    return { question, options: options.map(text => ({ text })), expiresAt: Date.now() + STORY_LIFETIME_MS };
  };
  const refresh = () => {
    const pollDraft = getStoryPollDraft();
    submit.disabled = !(textEl.value.trim() || selectedFile || pollDraft);
    if (!selectedFile) {
      preview.style.background = background;
      preview.innerHTML = `<span>${escapeHtml(textEl.value.trim() || t('プレビュー'))}</span>`;
    }
  };
  const close = () => {
    stopStoryPresetBgm();
    modal?.remove();
  };

  getEl('story-composer-close')?.addEventListener('click', close);
  modal?.addEventListener('click', (e) => { if (e.target === modal) close(); });
  textEl?.addEventListener('input', refresh);
  pollEnabled?.addEventListener('change', () => {
    pollFields?.classList.toggle('hidden', !pollEnabled.checked);
    refresh();
  });
  pollQuestion?.addEventListener('input', refresh);
  pollOptionInputs.forEach(input => input.addEventListener('input', refresh));
  getEl('story-file-btn')?.addEventListener('click', () => fileInput?.click());
  muteInput?.addEventListener('change', () => {
    muteVideo = !!muteInput.checked;
    const video = preview?.querySelector<AppDomElement>('video');
    if (video) video.muted = muteVideo;
  });
  const bindBgmPresetButtons = () => {
    bgmPresets?.querySelectorAll<AppDomElement>('.story-bgm-preset').forEach(btn => {
      btn.addEventListener('click', () => {
        selectedAudioPreset = STORY_BGM_PRESETS.find(p => p.id === btn.dataset.bgmId) || null;
        bgmPresets.querySelectorAll<AppDomElement>('.story-bgm-preset').forEach(el => el.classList.remove('active'));
        btn.classList.add('active');
        if (audioName) audioName.textContent = selectedAudioPreset ? `♪ ${selectedAudioPreset.title}` : '';
        if (selectedAudioPreset) playStoryPresetBgm(selectedAudioPreset.id);
      });
    });
  };
  bindBgmPresetButtons();
  bgmSearch?.addEventListener('input', () => {
    bgmPresets.innerHTML = renderBgmPresetList(bgmSearch.value);
    bindBgmPresetButtons();
  });
  document.querySelectorAll<AppDomElement>('.story-bg-option').forEach(btn => {
    btn.addEventListener('click', () => {
      background = btn.dataset.bg || background;
      refresh();
    });
  });
  fileInput?.addEventListener('change', async () => {
    const file = fileInput.files?.[0];
    if (file) await sniffAttachmentMimeType(file);
    if (!file || !validateStoryFile(file)) {
      fileInput.value = '';
      return;
    }
    if (isVideoFile(file)) {
      const duration = await getVideoDuration(file);
      if (duration > MAX_STORY_VIDEO_SECONDS) {
        showAppToast(`${t('動画は')} ${MAX_STORY_VIDEO_SECONDS}${t('秒以内にしてください')}`, 'error');
        fileInput.value = '';
        return;
      }
    }
    selectedFile = file;
    const url = URL.createObjectURL(file);
    preview.style.background = 'transparent';
    preview.innerHTML = resolveAttachmentMimeType(file).startsWith('video/')
      ? `<video src="${url}" controls ${muteVideo ? 'muted' : ''} playsinline></video>`
      : `<img src="${url}" alt="${t('ストーリープレビュー')}">`;
    refresh();
  });
  const submitStory = async () => {
    const text = textEl.value.trim();
    const poll = getStoryPollDraft();
    if (!text && !selectedFile && !poll) return;
    submit.disabled = true;
    error.classList.add('hidden');
    try {
      let mediaUrl = '';
      let storyAttachment: import('../types/domain.ts').Attachment | null = null;
      let mediaType = text ? 'text' : 'text';
      if (selectedFile) {
        mediaType = resolveAttachmentMimeType(selectedFile).startsWith('video/') ? 'video' : 'image';
        const ext = selectedFile.name.split('.').pop() || (mediaType === 'video' ? 'mp4' : 'jpg');
        storyAttachment = await uploadAttachmentFile(selectedFile, `stories/${currentUser.uid}/${Date.now()}_${Math.random().toString(36).slice(2)}.${ext}`);
        mediaUrl = storyAttachment.url;
      }
      const story = await createStory({
        authorId: currentUser.uid,
        text,
        mediaUrl,
        mediaType,
        audioUrl: '',
        audioTitle: selectedAudioPreset?.title || '',
        audioPresetId: selectedAudioPreset?.id || '',
        muteVideo,
        overlayText: text,
        background,
        visibility: 'public',
        poll,
        thumbnailUrl: storyAttachment?.thumbnailUrl || storyAttachment?.previewUrl || '',
        previewStoragePath: storyAttachment?.previewStoragePath || '',
        mediaStoragePath: storyAttachment?.storagePath || '',
        mediaWidth: storyAttachment?.width,
        mediaHeight: storyAttachment?.height,
        mediaDuration: storyAttachment?.duration,
      });
      showAppToast(t('ストーリーを投稿しました'), 'success');
      close();
      await renderHomeStories();
    } catch (e) {
      const msg = `${t('投稿に失敗しました')}: ${getFirebaseErrorMessage(e)}`;
      error.querySelector<AppDomElement>('span').textContent = msg;
      error.classList.remove('hidden');
      showAppToast(msg, 'error');
    } finally {
      setStatus('', false);
      refresh();
    }
  };
  submit?.addEventListener('click', submitStory);
  getEl('story-retry')?.addEventListener('click', submitStory);
  refresh();
}

export async function openStoryViewer(authorId: string, storyGroups: StoryGroupView[] | null = null): Promise<void> {
  const currentUser = getState('user');
  if (!currentUser || !authorId) return;
  let groups: StoryGroupView[] = Array.isArray(storyGroups)
    ? storyGroups.filter((group: StoryGroupView) => group?.authorId && group?.stories?.length)
    : [];
  try {
    if (!groups.length) {
      const group = await getUserStoryGroup(authorId, currentUser.uid);
      groups = group?.stories?.length ? [group] : [];
    }
  } catch (e) {}
  if (!groups.length) {
    showAppToast(t('このストーリーは期限切れです'), 'error');
    await renderHomeStories();
    return;
  }

  let groupIndex = Math.max(0, groups.findIndex(group => group.authorId === authorId));
  let index = Math.max(0, groups[groupIndex].stories.findIndex((s: StoryView) => !s.viewedByMe));
  let startX = 0;
  let startY = 0;

  const cleanupViewer = async () => {
    document.removeEventListener('keydown', window.__storyViewerKey || (() => {}));
    getEl('story-bgm')?.pause?.();
    stopStoryPresetBgm();
    getEl('story-viewer')?.remove();
    await renderHomeStories();
  };

  const move = async (delta: number): Promise<void> => {
    const group = groups[groupIndex];
    if (!group) return cleanupViewer();
    const nextStoryIndex = index + delta;
    if (nextStoryIndex >= 0 && nextStoryIndex < group.stories.length) {
      index = nextStoryIndex;
      await render();
      return;
    }
    const nextGroupIndex = groupIndex + delta;
    if (nextGroupIndex < 0 || nextGroupIndex >= groups.length) {
      if (delta > 0) await cleanupViewer();
      return;
    }
    groupIndex = nextGroupIndex;
    const nextGroup = groups[groupIndex];
    index = delta > 0 ? Math.max(0, nextGroup.stories.findIndex((s: StoryView) => !s.viewedByMe)) : nextGroup.stories.length - 1;
    await render();
  };

  const onKey = (e: KeyboardEvent): void => {
    if (e.key === 'Escape') cleanupViewer();
    if (e.key === 'ArrowRight') move(1);
    if (e.key === 'ArrowLeft') move(-1);
  };

  const render = async () => {
    const group = groups[groupIndex];
    const story = group.stories[index];
    if (!story) return;
    const isOwner = story.authorId === currentUser.uid;
    const media = story.mediaType === 'image'
      ? `<img class="story-viewer-media" src="${escapeHtml(story.mediaUrl)}" alt="${t('ストーリー画像')}">`
      : story.mediaType === 'video'
        ? `<video id="story-video" class="story-viewer-media" src="${escapeHtml(story.mediaUrl)}" autoplay ${story.muteVideo !== false ? 'muted' : ''} playsinline></video>`
        : `<div class="story-viewer-text" style="background:${escapeHtml(story.background || STORY_BACKGROUNDS[0])}">${escapeHtml(story.text || '')}</div>`;
    const bgm = story.audioUrl ? `<audio id="story-bgm" src="${escapeHtml(story.audioUrl)}" loop></audio>` : '';
    const videoControls = story.mediaType === 'video' ? `
      <div class="story-video-controls" data-no-close>
        <button id="story-video-play" aria-label="${t('再生/停止')}">⏯</button>
        <button id="story-video-mute" aria-label="${t('ミュート切替')}">${story.muteVideo !== false ? '🔇' : '🔊'}</button>
        <button id="story-video-fullscreen" aria-label="${t('全画面')}">⛶</button>
      </div>
    ` : '';
    const textOverlay = story.mediaType !== 'text' && story.text
      ? `<div class="story-viewer-caption">${escapeHtml(story.text)}</div>`
      : '';
    const poll = story.poll as StoryPollView | null;
    const storyPoll = poll?.options?.length ? (() => {
      const total = poll.totalVotes || 0;
      const voted = poll.options.some((option: StoryPollOptionView) => Array.isArray(option.votes) && option.votes.includes(currentUser.uid));
      const optionsHtml = poll.options.map((option: StoryPollOptionView, pollIndex: number) => {
        const votes = Array.isArray(option.votes) ? option.votes.length : Number(option.votes || 0);
        const pct = total ? Math.round(votes / total * 100) : 0;
        return `<button class="story-poll-option ${voted ? 'is-voted' : ''}" data-story-poll-option="${pollIndex}" ${voted ? 'disabled' : ''}><span>${escapeHtml(option.text || '')}</span><strong>${voted ? pct + '%' : ''}</strong></button>`;
      }).join('');
      return `<div class="story-poll" data-story-poll-id="${escapeHtml(story.id)}"><div class="story-poll-question">${escapeHtml(poll.question || t('投票'))}</div>${optionsHtml}<small>${total}${t('票')}</small></div>`;
    })() : '';
    const progress = group.stories.map((_, i) => `<span class="story-progress-seg ${i <= index ? 'active' : ''}"></span>`).join('');
    const overlay = getEl('story-viewer');
    if (!overlay) return;
    overlay.innerHTML = `
      <div class="story-viewer-card" role="dialog" aria-modal="true" aria-label="${t('ストーリー')}">
        <div class="story-progress">${progress}</div>
        <div class="story-viewer-top">
          <a href="#/profile/${story.authorId}" class="story-viewer-author" id="story-viewer-author-link" data-navigate>
            ${createAvatarHTML(toRenderProfile(group.author), 36)}
            <span>${escapeHtml(toRenderProfile(group.author)?.displayName || 'User')}</span>
            <small>${story.createdAt ? formatRelativeTime(toTimestampLike(story.createdAt)) : ''}</small>
          </a>
          <div class="story-viewer-actions">
            ${isOwner ? `<button class="story-delete" id="story-delete" aria-label="${t('削除')}">🗑️</button>` : ''}
            <button type="button" class="story-close" id="story-close" aria-label="${t('閉じる')}">×</button>
          </div>
        </div>
        <button class="story-nav story-nav-prev" id="story-prev" aria-label="${t('前へ')}">‹</button>
        <div class="story-viewer-stage">${media}${bgm}${videoControls}${story.audioTitle ? `<div class="story-bgm-pill">♪ ${escapeHtml(story.audioTitle)}</div>` : ''}${textOverlay}${storyPoll}</div>
        <button class="story-nav story-nav-next" id="story-next" aria-label="${t('次へ')}">›</button>
        ${!isOwner ? `
          <div class="story-reaction-bar">
            <div class="story-reactions">
              ${STORY_REACTIONS.map(r => `<button class="story-reaction" data-reaction="${escapeHtml(r)}" aria-label="${t('リアクション')} ${escapeHtml(r)}">${escapeHtml(r)}</button>`).join('')}
            </div>
          </div>
        ` : `<div class="story-owner-meta">${story.reactionCount || 0}${t('件のリアクション')}</div>`}
      </div>
    `;
    story.viewedByMe = true;
    rememberLocalViewedStory(currentUser.uid, story);
    group.hasUnseen = group.stories.some(s => !s.viewedByMe && s.authorId !== currentUser.uid);
    syncViewedStoryLocally(story.authorId, story.id);
    if (story.authorId !== currentUser.uid) {
      markStoryViewed(story.id, currentUser.uid).catch(() => {});
    }
    const bgmEl = getEl('story-bgm');
    bgmEl?.play?.().catch(() => {});
    if (story.audioPresetId) playStoryPresetBgm(story.audioPresetId);
    else stopStoryPresetBgm();

    document.removeEventListener('keydown', window.__storyViewerKey || (() => {}));
    window.__storyViewerKey = onKey;
    document.addEventListener('keydown', onKey);
    getEl('story-close')?.addEventListener('click', cleanupViewer);
    getEl('story-viewer-author-link')?.addEventListener('click', async (e) => {
      e.preventDefault();
      e.stopPropagation();
      const href = e.currentTarget instanceof HTMLAnchorElement ? e.currentTarget.getAttribute('href') : null;
      await cleanupViewer();
      if (href) window.location.hash = href.replace(/^#/, '');
    });
    getEl('story-prev')?.addEventListener('click', () => move(-1));
    getEl('story-next')?.addEventListener('click', () => move(1));
    document.querySelector<AppDomElement>('.story-viewer-stage')?.addEventListener('pointerdown', (e) => {
      startX = e.clientX;
      startY = e.clientY;
    });
    document.querySelector<AppDomElement>('.story-viewer-stage')?.addEventListener('pointerup', (e) => {
      const dx = e.clientX - startX;
      const dy = e.clientY - startY;
      if (Math.abs(dx) < 46 || Math.abs(dx) < Math.abs(dy) * 1.2) return;
      move(dx < 0 ? 1 : -1);
    });
    getEl('story-video-play')?.addEventListener('click', (e) => {
      e.stopPropagation();
      const video = getEl('story-video');
      if (!video) return;
      if (video.paused) video.play().catch(() => {});
      else video.pause();
    });
    getEl('story-video-mute')?.addEventListener('click', (e) => {
      e.stopPropagation();
      const video = getEl('story-video');
      if (!video) return;
      video.muted = !video.muted;
      if (e.currentTarget instanceof HTMLElement) e.currentTarget.textContent = video.muted ? '🔇' : '🔊';
    });
    getEl('story-video-fullscreen')?.addEventListener('click', (e) => {
      e.stopPropagation();
      const video = getEl('story-video');
      video?.requestFullscreen?.();
    });

    getEl('story-delete')?.addEventListener('click', async () => {
      if (!await confirmAppAction(t('このストーリーを削除してもよろしいですか？'))) return;
      await deleteStory(story.id, currentUser.uid);
      showAppToast(t('ストーリーを削除しました'), 'success');
      group.stories.splice(index, 1);
      if (group.stories.length === 0) {
        groups.splice(groupIndex, 1);
        if (!groups.length) await cleanupViewer();
        else {
          groupIndex = Math.min(groupIndex, groups.length - 1);
          index = 0;
          await render();
        }
      }
      else {
        index = Math.min(index, group.stories.length - 1);
        await render();
      }
    });
    document.querySelectorAll<AppDomElement>('[data-story-poll-option]').forEach(btn => {
      btn.addEventListener('click', async () => {
        btn.disabled = true;
        try {
          story.poll = await voteStoryPoll(story.id, Number(btn.dataset.storyPollOption), currentUser.uid);
          await render();
        } catch (error) {
          showAppToast(t('投票に失敗しました') + ': ' + getFirebaseErrorMessage(error), 'error');
          btn.disabled = false;
        }
      });
    });
    document.querySelectorAll<AppDomElement>('.story-reaction').forEach(btn => {
      btn.addEventListener('click', async () => {
        btn.disabled = true;
        try {
          await reactToStory(story.id, currentUser.uid, btn.dataset.reaction);
          showAppToast(t('リアクションを送信しました'), 'success');
        } catch (e) {
          showAppToast(t('リアクション送信に失敗しました'), 'error');
        } finally {
          btn.disabled = false;
        }
      });
    });
  };

  getEl('story-viewer')?.remove();
  document.body.insertAdjacentHTML('beforeend', '<div class="story-viewer-overlay" id="story-viewer"></div>');
  getEl('story-viewer')?.addEventListener('click', (e) => {
    if ((e.target instanceof HTMLElement ? e.target.id : '') === 'story-viewer') {
      getEl('story-close')?.click();
    }
  });
  await render();
}

export async function decorateStoryAvatars(container: HTMLElement | null): Promise<void> {
  const currentUser = getState('user');
  if (!currentUser || !container) return;
  const nodes = Array.from(container.querySelectorAll<AppDomElement>('[data-story-author-id]'));
  const authorIds = Array.from(new Set(nodes.map(n => n.dataset.storyAuthorId).filter(Boolean)));
  if (authorIds.length === 0) return;
  const cachedByAuthor = new Map<string, StoryGroupView>((homeStoryGroupsCache || []).filter((g): g is StoryGroupView => !!g?.authorId).map((g): [string, StoryGroupView] => [g.authorId || '', g]));
  const missingIds = authorIds.filter(id => !cachedByAuthor.has(id));
  const groups = applyLocalViewedStories(
    await Promise.all(missingIds.map((id: string): Promise<StoryGroupView | null> => getUserStoryGroup(id, currentUser.uid).catch((_error: unknown): null => null) as Promise<StoryGroupView | null>)),
    currentUser.uid
  );
  const byAuthor = new Map<string, StoryGroupView>([...cachedByAuthor, ...groups.filter((g): g is StoryGroupView => !!g?.authorId).map((g): [string, StoryGroupView] => [g.authorId || '', g])]);
  nodes.forEach(node => {
    const group = byAuthor.get(node.dataset.storyAuthorId);
    if (!group) return;
    node.classList.remove('story-ring-unseen', 'story-ring-seen', 'story-ring-none');
    node.classList.toggle('story-avatar-clickable', !!group.hasUnseen);
    if (!group.hasUnseen) {
      node.classList.add('story-ring-none');
      return;
    }
    node.classList.add('story-ring-unseen');
    if (node.dataset.storyOpenBound === 'true') return;
    node.dataset.storyOpenBound = 'true';
    node.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      openStoryViewer(group.authorId);
    });
  });
}
