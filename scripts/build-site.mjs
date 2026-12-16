// Puts the project's web page together in dist/site: the page itself, plus the screenshots, icons and font the repo already has.
import { cpSync, mkdirSync, rmSync } from 'node:fs';

const out = 'dist/site';
const font = 'node_modules/@fontsource-variable/atkinson-hyperlegible-next';

rmSync(out, { recursive: true, force: true });
mkdirSync(`${out}/fonts`, { recursive: true });
cpSync('site', out, { recursive: true });
cpSync('docs/images', `${out}/images`, { recursive: true });
for (const icon of ['favicon.svg', 'apple-touch-icon.png']) cpSync(`public/${icon}`, `${out}/${icon}`);
cpSync(`${font}/files/atkinson-hyperlegible-next-latin-wght-normal.woff2`, `${out}/fonts/atkinson-hyperlegible-next.woff2`);
cpSync(`${font}/LICENSE`, `${out}/fonts/LICENSE.txt`);
console.log(`built ${out}`);
