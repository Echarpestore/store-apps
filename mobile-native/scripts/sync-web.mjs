// Copies the customer web pages that the native apps bundle from this repo
// (store-apps, the live echarpe.store site) into source-web/, then writes
// source-manifest.json so build.mjs can verify exactly what it packages.
// Run: node scripts/sync-web.mjs        (CI runs it before every iOS build)
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';

const root = fileURLToPath(new URL('..', import.meta.url));
const site = path.resolve(root, '..');
process.chdir(root);

// Only what the customer apps load. Admin, POS and staff pages stay out.
const FILES = [
  'logo.png',
  'loyalty/index.html', 'loyalty/app.js', 'loyalty/manifest.json', 'loyalty/privacy.html', 'loyalty/delete-account.html',
  'loyalty/icon-192.png', 'loyalty/icon-512.png', 'loyalty/icon-maskable-512.png',
  'loyalty/wf26.mp4', 'loyalty/wf26-loop.mp4', 'loyalty/wf26-poster.jpg', 'loyalty/wf26-full-poster.jpg',
  'glow/index.html', 'glow/manifest.json', 'glow/privacy.html', 'glow/delete-account.html',
  'glow/icon-192.png', 'glow/icon-512.png', 'glow/icon-maskable-512.png', 'glow/instapay-qr.png',
  'pos/chat-core.js', 'pos/color-match-app.js', 'pos/color-match-core.js', 'pos/i18n-core.js', 'pos/orders-core.js',
  'pos/stories-app.js', 'pos/tiers-core.js', 'pos/video-shop-core.js', 'pos/friend-ref-app.js', 'pos/fav-app.js', 'pos/season-app.js',
  // «غرفة القياس» opens ../atelier/?embed=1 inside the echarpe app.
  'atelier/index.html', 'atelier/atelier-core.js', 'atelier/atelier.js', 'atelier/atelier.css', 'atelier/theme.css',
  'atelier/i18n.js', 'atelier/chat.js', 'atelier/marketing.js',
  'tryon/index.html', 'tryon/photo.html', 'tryon/prep.html', 'tryon/recolor.html', 'tryon/catalog.js', 'tryon/grid-split.js',
  'tryon/bandana-tint.js', 'tryon/photo-core.js', 'tryon/prep-core.js', 'tryon/recolor-core.js', 'tryon/template-01-head.png',
  'tryon/tryon-3d-core.js', 'tryon/tryon-3d.js', 'tryon/tryon-app.js', 'tryon/tryon-core.js', 'tryon/tryon-mesh-core.js', 'tryon/tryon-mesh.js',
];
const DIRS = ['atelier/collection', 'tryon/assets'];

async function walk(dir) {
  const out = [];
  for (const entry of await fs.readdir(path.join(site, dir), { withFileTypes: true })) {
    const rel = dir + '/' + entry.name;
    if (entry.isDirectory()) out.push(...(await walk(rel)));
    else if (entry.isFile()) out.push(rel);
  }
  return out;
}

const list = [...FILES];
for (const dir of DIRS) list.push(...(await walk(dir)));
list.sort();

await fs.rm('source-web', { recursive: true, force: true });
const files = {};
for (const rel of list) {
  const from = path.join(site, rel);
  const data = await fs.readFile(from).catch(() => { throw Error(`Missing site file: ${rel}`); });
  await fs.mkdir(path.dirname(path.join('source-web', rel)), { recursive: true });
  await fs.writeFile(path.join('source-web', rel), data);
  files[rel] = createHash('sha256').update(data).digest('hex');
}
let commit = 'local';
try { commit = execFileSync('git', ['rev-parse', '--short', 'HEAD'], { cwd: site, encoding: 'utf8' }).trim(); } catch {}
await fs.writeFile('source-manifest.json', JSON.stringify({ archive: `store-apps @ ${commit}`, files }, null, 2) + '\n');
console.log(`source-web: ${list.length} files from store-apps @ ${commit}`);
