import { readFile, writeFile } from 'node:fs/promises';

const { color } = JSON.parse(await readFile(new URL('../design.tokens.json', import.meta.url), 'utf8'));
const target = new URL('../src/material-theme.css', import.meta.url);
const materialColors = Object.entries(color).filter(([name]) => /^(md-|connect-brand-)/.test(name));
const light = [];
const dark = [];
for (const [name, token] of materialColors) {
  const hex = token.$value.hex;
  if (!/^#[\da-f]{6}$/i.test(hex)) throw new Error(`Missing sRGB hex value for ${name}`);
  const declarations = name.endsWith('-dark') ? dark : light;
  declarations.push(`  --${name.replace(/-dark$/, '')}: ${hex};`);
}

const declarations = `/* Generated from DESIGN.md by npm run design:export. */
:root {
${light.join('\n')}
  --md-surface: var(--connect-brand-white);
  --md-on-surface: var(--connect-brand-black);
  --md-hover-opacity: 8%;
  --md-pressed-opacity: 12%;
}

[data-theme="dark"] {
  color-scheme: dark;
${dark.join('\n')}
  --md-surface: var(--connect-brand-black);
  --md-on-surface-variant: var(--connect-brand-gray);
}
`;

if (process.argv.includes('--check')) {
  const current = (await readFile(target, 'utf8')).replaceAll('\r\n', '\n');
  if (current !== declarations) throw new Error('Material theme CSS does not match DESIGN.md. Run npm run design:export.');
} else {
  await writeFile(target, declarations);
}
