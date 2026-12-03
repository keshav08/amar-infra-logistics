/**
 * Deploys the committed code (HEAD) to the DEMO site (backend siteprocure-demo, Singapore) with apphosting.demo.yaml.
 * The live site is deployed with `firebase deploy --only apphosting`.
 *
 *   node scripts/deploy-demo.mjs
 */
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
execFileSync('node', [path.join(here, 'deploy-backend.mjs'), 'siteprocure-demo', '--demo'], { stdio: 'inherit' });
