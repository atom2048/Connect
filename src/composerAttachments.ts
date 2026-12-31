import { resolveAttachmentMimeType, sniffAttachmentMimeType } from './attachments.ts';
import { t } from './i18n.ts';

export const composerMediaAccept = 'image/*,video/*';

type AndroidMediaPicker = (options: {
  id: string;
  startIn: 'pictures';
  multiple: boolean;
  types: { accept: Record<string, string[]> }[];
}) => Promise<FileSystemFileHandle[]>;

// Chromium uses OPEN_DOCUMENT for this API on Android. Concrete MIME types let
// Android's document picker filter media without opening a camera chooser.
const androidMediaTypes = [{
  accept: {
    'image/jpeg': ['.jpg', '.jpeg'],
    'image/png': ['.png'],
    'image/gif': ['.gif'],
    'image/webp': ['.webp'],
    'image/avif': ['.avif'],
    'image/bmp': ['.bmp'],
    'image/x-ms-bmp': ['.bmp'],
    'image/heic': ['.heic'],
    'image/heif': ['.heif'],
    'image/svg+xml': ['.svg'],
    'video/mp4': ['.mp4', '.m4v'],
    'video/quicktime': ['.mov'],
    'video/webm': ['.webm'],
    'video/3gpp': ['.3gp'],
    'video/mpeg': ['.mpeg', '.mpg'],
    'video/ogg': ['.ogv'],
    'video/x-matroska': ['.mkv'],
    'video/avi': ['.avi'],
    'video/x-msvideo': ['.avi'],
  },
}];

/** Keep the picker inside the original click's transient user activation. */
export function bindAttachmentPicker(
  input: HTMLInputElement,
  buttons: Array<HTMLElement | null>,
  options: {
    accept: string;
    isActive: () => boolean;
    onFiles: (files: File[], start: number) => void;
    onError?: (message: string) => void;
    sniffUnknown?: boolean;
    getRevision?: () => number;
  },
): void {
  input.accept = options.accept;
  input.removeAttribute('capture');
  const platform = (navigator as Navigator & { userAgentData?: { platform: string } }).userAgentData?.platform;
  const android = platform === 'Android' || /\bAndroid\b/i.test(navigator.userAgent);
  const openFilePicker = (window as Window & { showOpenFilePicker?: AndroidMediaPicker }).showOpenFilePicker;
  let openDirectly = options.accept === composerMediaAccept && android && typeof openFilePicker === 'function';
  let pickerPending = false;
  let selection = 0;
  for (const button of buttons) {
    button?.addEventListener('click', () => {
      if (!options.isActive() || pickerPending) return;
      if (openDirectly && openFilePicker) void openAndroidMedia(openFilePicker);
      else input.click();
    });
  }
  const isCurrent = (current: number, revision: number | undefined) =>
    current === selection && revision === options.getRevision?.() && input.isConnected && options.isActive();

  async function openAndroidMedia(openPicker: AndroidMediaPicker): Promise<void> {
    const current = ++selection;
    const revision = options.getRevision?.();
    pickerPending = true;
    try {
      let handles: FileSystemFileHandle[];
      try {
        handles = await openPicker.call(window, {
          id: 'connect-media',
          startIn: 'pictures',
          multiple: input.multiple,
          types: androidMediaTypes,
        });
      } catch (error) {
        if (!isCurrent(current, revision) || (error instanceof DOMException && error.name === 'AbortError')) return;
        openDirectly = false;
        if (navigator.userActivation?.isActive) input.click();
        else options.onError?.(t('写真・動画を開けませんでした。添付をもう一度押してください。'));
        return;
      }
      if (!handles.length || !isCurrent(current, revision)) return;
      const start = performance.now();
      const results = await Promise.allSettled(handles.map(async handle => handle.getFile()));
      if (!isCurrent(current, revision)) return;
      const files = results.flatMap(result => result.status === 'fulfilled' ? [result.value] : []);
      deliverFiles(files, start, current, revision);
      if (files.length < results.length) options.onError?.(t('読み込めなかったファイルがあります。'));
    } finally {
      pickerPending = false;
    }
  }

  input.addEventListener('change', () => {
    const start = performance.now();
    const current = ++selection;
    const revision = options.getRevision?.();
    const files = Array.from(input.files || []);
    input.value = '';
    deliverFiles(files, start, current, revision);
  });

  function deliverFiles(files: File[], start: number, current: number, revision: number | undefined) {
    if (!files.length || !isCurrent(current, revision)) return;
    const unknown = options.sniffUnknown
      ? files.filter(file => resolveAttachmentMimeType(file) === 'application/octet-stream')
      : [];
    if (!unknown.length) {
      options.onFiles(files, start);
      return;
    }
    void Promise.all(unknown.map(file => sniffAttachmentMimeType(file).catch(() => ''))).then(() => {
      if (isCurrent(current, revision)) {
        options.onFiles(files, start);
      }
    });
  }
}

export function measureAttachmentPreview(start: number): void {
  performance.measure('connect:media:selection-to-preview-dom', { start, end: performance.now() });
}

export function afterAttachmentPaint(work: () => void): void {
  requestAnimationFrame(() => requestAnimationFrame(work));
}

export function updateAttachmentVideo(video: HTMLVideoElement | null, wrapper: HTMLElement | null, url: string): void {
  wrapper?.classList.toggle('hidden', !url);
  if (!video || (video.getAttribute('src') || '') === url) return;
  if (url) video.src = url;
  else {
    video.removeAttribute('src');
    video.load();
  }
}

/** Keep blob URLs stable during edits and release them when the draft leaves the DOM. */
export function createAttachmentPreviewURLs(owner: HTMLElement) {
  const urls = new Map<File, string>();
  const observer = new MutationObserver(() => { if (!owner.isConnected) clear(); });

  function clear() {
    for (const url of urls.values()) URL.revokeObjectURL(url);
    urls.clear();
    observer.disconnect();
  }

  return {
    get(file: File): string {
      const existing = urls.get(file);
      if (existing) return existing;
      if (!urls.size) {
        for (let parent = owner.parentElement; parent; parent = parent.parentElement) {
          observer.observe(parent, { childList: true });
        }
      }
      const mimeType = resolveAttachmentMimeType(file);
      const source = mimeType === file.type || mimeType === 'application/octet-stream'
        ? file
        : file.slice(0, file.size, mimeType);
      const url = URL.createObjectURL(source);
      urls.set(file, url);
      return url;
    },
    retain(files: readonly File[]): void {
      const retained = new Set(files);
      for (const [file, url] of urls) {
        if (retained.has(file)) continue;
        URL.revokeObjectURL(url);
        urls.delete(file);
      }
      if (!urls.size) observer.disconnect();
    },
    clear,
  };
}

/** Reuse image/video elements so adding or removing a file does not reload the rest. */
export function reconcileAttachmentPreviews<T>(
  root: HTMLElement,
  items: readonly T[],
  keyFor: (item: T) => string,
  create: (item: T) => HTMLElement,
  update: (element: HTMLElement, item: T, index: number) => void,
): void {
  const existing = new Map<string, HTMLElement[]>();
  for (const child of Array.from(root.children) as HTMLElement[]) {
    const key = child.dataset.attachmentPreview || '';
    const matches = existing.get(key);
    if (matches) matches.push(child);
    else existing.set(key, [child]);
  }
  const elements = items.map((item, index) => {
    const key = keyFor(item);
    const element = existing.get(key)?.shift() ?? create(item);
    element.dataset.attachmentPreview = key;
    update(element, item, index);
    return element;
  });
  for (const leftovers of existing.values()) leftovers.forEach(element => element.remove());
  elements.forEach((element, index) => {
    const current = root.children[index];
    if (current !== element) root.insertBefore(element, current || null);
  });
}
