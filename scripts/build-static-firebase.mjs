import { execSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const rootDir = process.cwd();
const apiDir = path.join(rootDir, 'src', 'app', 'api');
const backupDir = path.join(rootDir, '.api_static_backup');
const proxyFile = path.join(rootDir, 'src', 'proxy.ts');
const proxyBackupFile = path.join(rootDir, '.proxy_static_backup.ts');
const nextTypesDir = path.join(rootDir, '.next');

function main() {
  const hasApi = fs.existsSync(apiDir);
  const hasProxy = fs.existsSync(proxyFile);
  if (fs.existsSync(backupDir)) {
    fs.rmSync(backupDir, { recursive: true, force: true });
  }
  if (fs.existsSync(proxyBackupFile)) {
    fs.rmSync(proxyBackupFile, { force: true });
  }

  try {
    if (hasApi) {
      fs.renameSync(apiDir, backupDir);
    }
    if (hasProxy) {
      fs.renameSync(proxyFile, proxyBackupFile);
    }
    // Clear stale typed route cache pointing to src/app/api
    if (fs.existsSync(nextTypesDir)) {
      fs.rmSync(nextTypesDir, { recursive: true, force: true });
    }

    let envDatabaseUrl = process.env.NEXT_PUBLIC_NEON_DATABASE_URL || process.env.DATABASE_URL || '';
    if (!envDatabaseUrl) {
      const envLocalPath = path.join(rootDir, '.env.local');
      if (fs.existsSync(envLocalPath)) {
        const envText = fs.readFileSync(envLocalPath, 'utf8');
        const match = envText.match(/^DATABASE_URL=(.+)$/m);
        if (match) {
          envDatabaseUrl = match[1].trim().replace(/^['"]|['"]$/g, '');
        }
      }
    }

    execSync('npx next build', {
      stdio: 'inherit',
      env: {
        ...process.env,
        STATIC_EXPORT: 'true',
        NEXT_PUBLIC_API_BASE_URL:
          process.env.NEXT_PUBLIC_API_BASE_URL || 'https://amar-infra-logistics.vercel.app',
        ...(envDatabaseUrl ? { NEXT_PUBLIC_NEON_DATABASE_URL: envDatabaseUrl } : {}),
      },
    });
  } finally {
    if (fs.existsSync(backupDir)) {
      if (fs.existsSync(apiDir)) {
        fs.rmSync(apiDir, { recursive: true, force: true });
      }
      fs.renameSync(backupDir, apiDir);
    }
    if (fs.existsSync(proxyBackupFile)) {
      if (fs.existsSync(proxyFile)) {
        fs.rmSync(proxyFile, { force: true });
      }
      fs.renameSync(proxyBackupFile, proxyFile);
    }
  }
}

main();
