/**
 * Deploys the committed code (HEAD) to one App Hosting backend, with the chosen config in place of apphosting.yaml.
 *
 *   node scripts/deploy-backend.mjs <backendId> [--demo] [--min-instances=N]
 *
 * --demo uses apphosting.demo.yaml (the demo site's settings). --min-instances overrides the config's minInstances,
 * e.g. 0 for the old US backends, which only send people on to Singapore and need no server kept warm. The live site is also deployed by a plain
 * `firebase deploy --only apphosting`, which takes the backend from firebase.json. Run one deploy at a time: two at
 * once fail with a 409 while each grants the backend access to its secrets. Needs the Firebase CLI signed in to
 * project amar-infra-ltd. Uncommitted changes are not included.
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PROJECT = 'amar-infra-ltd';
const [backend, ...flags] = process.argv.slice(2);
if (!backend || backend.startsWith('-')) {
  console.error('Usage: node scripts/deploy-backend.mjs <backendId> [--demo] [--min-instances=N]');
  process.exit(1);
}
const demo = flags.includes('--demo');
const minInstances = flags.find((f) => f.startsWith('--min-instances='))?.split('=')[1];
if (minInstances !== undefined && !/^\d+$/.test(minInstances)) {
  console.error('--min-instances needs a whole number');
  process.exit(1);
}

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'siteprocure-deploy-'));
try {
  const head = execFileSync('git', ['rev-parse', '--short', 'HEAD'], { cwd: ROOT, encoding: 'utf8' }).trim();
  const archive = path.join(dir, 'source.tar');
  execFileSync('git', ['archive', '--format=tar', '-o', archive, 'HEAD'], { cwd: ROOT });
  const src = path.join(dir, 'src-tree');
  fs.mkdirSync(src);
  execFileSync('tar', ['-xf', archive, '-C', src]);

  if (demo) fs.copyFileSync(path.join(src, 'apphosting.demo.yaml'), path.join(src, 'apphosting.yaml'));
  if (minInstances !== undefined) {
    const config = path.join(src, 'apphosting.yaml');
    const text = fs.readFileSync(config, 'utf8');
    if (!/^  minInstances: \d+$/m.test(text)) throw new Error('apphosting.yaml has no minInstances line to override');
    fs.writeFileSync(config, text.replace(/^  minInstances: \d+$/m, `  minInstances: ${minInstances}`));
  }
  fs.writeFileSync(
    path.join(src, 'firebase.json'),
    JSON.stringify({ apphosting: { backendId: backend, rootDir: '/', ignore: ['node_modules', '.git', '.env*', '.next', 'out'] } }, null, 2)
  );

  console.log(`Deploying ${head} to ${backend}${demo ? ' with the demo settings' : ''}${minInstances !== undefined ? `, minInstances ${minInstances}` : ''}…`);
  execFileSync('firebase', ['deploy', '--only', 'apphosting', '--project', PROJECT, '--non-interactive'], { cwd: src, stdio: 'inherit' });
} finally {
  fs.rmSync(dir, { recursive: true, force: true });
}
