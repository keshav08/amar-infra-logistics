/**
 * Deploys the committed code (HEAD) to the DEMO site, backend amar-infra-demo, with apphosting.demo.yaml in place of
 * apphosting.yaml. The live site is deployed as usual with `firebase deploy --only apphosting`.
 *
 *   node scripts/deploy-demo.mjs
 *
 * Needs the Firebase CLI signed in to project amar-infra-ltd. Uncommitted changes are not included.
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PROJECT = 'amar-infra-ltd';
const BACKEND = 'amar-infra-demo';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'siteprocure-demo-deploy-'));
try {
  const head = execFileSync('git', ['rev-parse', '--short', 'HEAD'], { cwd: ROOT, encoding: 'utf8' }).trim();
  const archive = path.join(dir, 'source.tar');
  execFileSync('git', ['archive', '--format=tar', '-o', archive, 'HEAD'], { cwd: ROOT });
  const src = path.join(dir, 'src-tree');
  fs.mkdirSync(src);
  execFileSync('tar', ['-xf', archive, '-C', src]);

  fs.copyFileSync(path.join(src, 'apphosting.demo.yaml'), path.join(src, 'apphosting.yaml'));
  fs.writeFileSync(
    path.join(src, 'firebase.json'),
    JSON.stringify({ apphosting: { backendId: BACKEND, rootDir: '/', ignore: ['node_modules', '.git', '.env*', '.next', 'out'] } }, null, 2)
  );

  console.log(`Deploying ${head} to the demo site (${BACKEND})…`);
  execFileSync('firebase', ['deploy', '--only', 'apphosting', '--project', PROJECT, '--non-interactive'], { cwd: src, stdio: 'inherit' });
} finally {
  fs.rmSync(dir, { recursive: true, force: true });
}
