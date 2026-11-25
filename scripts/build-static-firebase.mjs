import { execSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const rootDir = process.cwd();
const apiDir = path.join(rootDir, 'src', 'app', 'api');
const backupDir = path.join(rootDir, '.api_static_backup');
const nextTypesDir = path.join(rootDir, '.next');

function main() {
  const hasApi = fs.existsSync(apiDir);
  if (fs.existsSync(backupDir)) {
    fs.rmSync(backupDir, { recursive: true, force: true });
  }

  try {
    if (hasApi) {
      fs.renameSync(apiDir, backupDir);
    }
    // Clear stale typed route cache pointing to src/app/api
    if (fs.existsSync(nextTypesDir)) {
      fs.rmSync(nextTypesDir, { recursive: true, force: true });
    }

    execSync('npx next build', {
      stdio: 'inherit',
      env: { ...process.env, STATIC_EXPORT: 'true' },
    });
  } finally {
    if (fs.existsSync(backupDir)) {
      if (fs.existsSync(apiDir)) {
        fs.rmSync(apiDir, { recursive: true, force: true });
      }
      fs.renameSync(backupDir, apiDir);
    }
  }
}

main();

