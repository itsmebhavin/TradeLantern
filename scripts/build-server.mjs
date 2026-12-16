// Bundles the server and the password reset command into one file each, so the Docker image needs no node_modules.
// Also writes the license notices of everything bundled into the app, which those licenses ask to travel with it.
import { build } from 'esbuild';
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';

await build({
  entryPoints: { server: 'server/index.ts', 'reset-password': 'server/resetPassword.ts' },
  outdir: 'dist',
  bundle: true,
  platform: 'node',
  target: 'node22',
  format: 'esm',
  sourcemap: false,
  minify: false,
  legalComments: 'none',
  banner: {
    js: "import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);"
  }
});

const { packages } = JSON.parse(readFileSync('package-lock.json', 'utf8'));
const notices = Object.entries(packages)
  .filter(([dir, p]) => dir && !p.dev)
  .map(([dir, p]) => {
    const file = readdirSync(dir).find((f) => /^licen[sc]e/i.test(f));
    const text = file ? readFileSync(`${dir}/${file}`, 'utf8').trim() : `License: ${p.license}`;
    return `${dir.replace('node_modules/', '')} ${p.version}\n\n${text}\n`;
  });
writeFileSync('dist/THIRD-PARTY-LICENSES.txt', notices.join(`\n${'-'.repeat(80)}\n\n`));
console.log('built dist/server.js, dist/reset-password.js and dist/THIRD-PARTY-LICENSES.txt');
