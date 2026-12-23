import { defineConfig } from 'vite';

export default defineConfig({
  root: process.cwd(),
  publicDir: false,
  define: {
    'import.meta.env.VITE_FIREBASE_API_KEY': JSON.stringify('connect-playwright-fixture-key'),
    'import.meta.env.VITE_FIREBASE_PROJECT_ID': JSON.stringify('demo-connect-playwright'),
  },
  server: { host: '127.0.0.1', port: 4178, strictPort: true },
});
