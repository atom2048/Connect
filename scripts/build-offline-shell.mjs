import { createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { build } from 'esbuild';

// Embed the shell and its dependencies in the same versioned worker response.
// This avoids pairing cached HTML with chunks from an adjacent deployment.
export function offlineShellPlugin(repositoryRoot) {
  return {
    name: 'connect-offline-shell',
    apply: 'build',
    async writeBundle(options) {
      const files = await build({
        absWorkingDir: repositoryRoot,
        entryPoints: ['src/offlineShell.ts'],
        outdir: 'offline',
        bundle: true,
        format: 'iife',
        target: 'es2022',
        minify: true,
        write: false,
      });
      const js = files.outputFiles.find(file => file.path.endsWith('.js')).text;
      const css = files.outputFiles.find(file => file.path.endsWith('.css')).text;
      const template = await readFile(resolve(repositoryRoot, 'legacy/offline.html'), 'utf8');
      const html = template
        .replace('<!-- OFFLINE_THEME_STYLE -->', () => `<style>${css.replace(/<\/style/gi, '<\\/style')}</style>`)
        .replace('<!-- OFFLINE_THEME_SCRIPT -->', () => `<script>${js.replace(/<\/script/gi, '<\\/script')}</script>`);
      if (Buffer.byteLength(html) > 64 * 1024) throw new Error('Connect offline shell exceeds 64 KiB');
      const version = createHash('sha256').update(html).digest('hex').slice(0, 16);
      const worker = await readFile(resolve(repositoryRoot, 'public/sw.js'), 'utf8');
      const configuration = JSON.stringify({ html, version });
      await writeFile(resolve(options.dir, 'sw.js'), `self.CONNECT_OFFLINE_SHELL = ${configuration};\n${worker}`);
    },
  };
}
