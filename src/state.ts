import type { AppState } from './types/domain';

type StateKey = keyof AppState;
type StateListener<K extends StateKey> = (value: AppState[K], oldValue: AppState[K]) => void;
type ListenerMap = { [K in StateKey]?: Array<StateListener<K>> };

type Theme = AppState['theme'];
const themeKey = 'connect-theme';
const legacyThemeKey = 'theme';
const systemThemeMedia = window.matchMedia?.('(prefers-color-scheme: dark)');

function storedManualTheme(): Theme | null | undefined {
  try {
    const stored = localStorage.getItem(themeKey);
    if (stored === 'dark' || stored === 'light') return stored;
    const legacy = localStorage.getItem(legacyThemeKey);
    return legacy === 'dark' || legacy === 'light' ? legacy : null;
  } catch {
    return undefined;
  }
}

function systemTheme(): Theme {
  return systemThemeMedia?.matches ? 'dark' : 'light';
}

let manualTheme = storedManualTheme() ?? null;
let themeWriteFailed = false;

const state: AppState = {
  user: null,
  userProfile: null,
  currentPage: 'feed',
  theme: manualTheme ?? systemTheme(),
  unreadNotifications: 0,
  loading: false,
};

const listeners: ListenerMap = {};

export function setState<K extends StateKey>(key: K, value: AppState[K]): void {
  const oldValue = state[key];
  state[key] = value;
  const keyListeners = listeners[key] as Array<StateListener<K>> | undefined;
  keyListeners?.forEach(cb => cb(value, oldValue));
}

export function getState<K extends StateKey>(key: K): AppState[K] {
  return state[key];
}

export function onStateChange<K extends StateKey>(key: K, callback: StateListener<K>): () => void {
  const keyListeners = (listeners[key] ??= []) as Array<StateListener<K>>;
  keyListeners.push(callback);
  return () => {
    const current = (listeners[key] ?? []) as Array<StateListener<K>>;
    listeners[key] = current.filter(cb => cb !== callback) as ListenerMap[K];
  };
}

export function toggleTheme(): void {
  manualTheme = state.theme === 'light' ? 'dark' : 'light';
  updateTheme(manualTheme);
  try {
    localStorage.setItem(themeKey, manualTheme);
  } catch {
    themeWriteFailed = true;
    return;
  }
  themeWriteFailed = false;
  try { localStorage.removeItem(legacyThemeKey); } catch { /* The current key takes precedence. */ }
}

function applyTheme(theme: Theme): void {
  document.documentElement.setAttribute('data-theme', theme);
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', theme === 'dark' ? '#0f172a' : '#f8fafc');
}

function updateTheme(theme: Theme): void {
  if (state.theme === theme) return;
  applyTheme(theme);
  setState('theme', theme);
}

function syncStoredTheme(): void {
  const stored = storedManualTheme();
  if (stored === undefined) return;
  themeWriteFailed = false;
  manualTheme = stored;
  updateTheme(manualTheme ?? systemTheme());
}

applyTheme(state.theme);

window.addEventListener('storage', event => {
  if (event.key !== null && event.key !== themeKey && event.key !== legacyThemeKey) return;
  // Read the latest value in case another tab wrote again before this event arrived.
  try { if (event.storageArea !== localStorage) return; } catch { return; }
  syncStoredTheme();
});

window.addEventListener('pageshow', event => {
  if (!event.persisted) return;
  if (!themeWriteFailed) syncStoredTheme();
  if (manualTheme === null) updateTheme(systemTheme());
});

if (systemThemeMedia) {
  const updateSystemTheme = () => {
    if (manualTheme === null) updateTheme(systemTheme());
  };
  if (systemThemeMedia.addEventListener) systemThemeMedia.addEventListener('change', updateSystemTheme);
  else systemThemeMedia.addListener?.(updateSystemTheme);
}
