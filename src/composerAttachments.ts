import { resolveAttachmentMimeType, sniffAttachmentMimeType } from './attachments.ts';

export const composerMediaAccept = 'image/*,video/*';

/** Keep the picker inside the original click's transient user activation. */
export function bindAttachmentPicker(
  input: HTMLInputElement,
  buttons: Array<HTMLElement | null>,
  options: {
    accept: string;
    isActive: () => boolean;
    onFiles: (files: File[], start: number) => void;
    sniffUnknown?: boolean;
    getRevision?: () => number;
  },
): void {
  input.accept = options.accept;
  input.removeAttribute('capture');
  for (const button of buttons) {
    button?.addEventListener('click', () => {
      if (options.isActive()) input.click();
    });
  }
  let selection = 0;
  input.addEventListener('change', () => {
    const start = performance.now();
    const current = ++selection;
    const revision = options.getRevision?.();
    const files = Array.from(input.files || []);
    input.value = '';
    if (!files.length || !options.isActive()) return;

    const unknown = options.sniffUnknown
      ? files.filter(file => resolveAttachmentMimeType(file) === 'application/octet-stream')
      : [];
    if (!unknown.length) {
      options.onFiles(files, start);
      return;
    }
    void Promise.all(unknown.map(file => sniffAttachmentMimeType(file).catch(() => ''))).then(() => {
      if (current === selection && revision === options.getRevision?.() && input.isConnected && options.isActive()) {
        options.onFiles(files, start);
      }
    });
  });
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
