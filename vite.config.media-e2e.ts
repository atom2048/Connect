import { defineConfig } from 'vite';

export default defineConfig({
  root: process.cwd(),
  // Worktrees can share node_modules while running independent browser fixtures.
  cacheDir: '.vercel/playwright-vite-cache',
  publicDir: false,
  // Cold browser tests should not reload halfway through a navigation when
  // the dependency optimizer discovers a lazy Firebase or media import.
  optimizeDeps: {
    noDiscovery: true,
    include: ['firebase/app', 'firebase/auth', 'firebase/firestore', 'firebase/storage', 'firebase/app-check', 'jsqr', 'qrcode'],
  },
  define: {
    'import.meta.env.VITE_FIREBASE_API_KEY': JSON.stringify('connect-playwright-fixture-key'),
    'import.meta.env.VITE_FIREBASE_PROJECT_ID': JSON.stringify('demo-connect-playwright'),
  },
  server: { host: '127.0.0.1', port: 4178, strictPort: true },
});
