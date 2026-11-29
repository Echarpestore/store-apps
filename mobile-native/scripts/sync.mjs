import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const root = fileURLToPath(new URL('..', import.meta.url));
const platform = process.argv[2];
if (platform && !['ios', 'android'].includes(platform)) throw Error('Usage: npm run sync -- [android|ios]');
for (const name of ['echarpe', 'glow']) {
  const run = spawnSync(process.execPath, [path.join(root, 'node_modules/@capacitor/cli/bin/capacitor'), 'sync', ...(platform ? [platform] : [])], { cwd: path.join(root, 'apps', name), stdio: 'inherit' });
  if (run.status !== 0) process.exit(run.status || 1);
}
