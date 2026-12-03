/**
 * Browser test of sign-in and access control, on a 390px phone screen: the production build (`next start`) against a
 * local stand-in database (scripts/e2e/fake-neon-server.mjs). Every outside call from the server is refused, so it
 * never reaches the real database or storage.
 *
 *   pnpm build && pnpm test:e2e
 *
 * Needs Google Chrome (CHROME_PATH to override) and Node 22.18 or later. Screenshots go to E2E_OUT (default: a temp folder).
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = process.env.E2E_OUT || fs.mkdtempSync(path.join(os.tmpdir(), 'siteprocure-e2e-'));
const CHROME_PATH = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
fs.mkdirSync(OUT, { recursive: true });
const APP_PORT = 3477, CDP_PORT = 9338, DB_PORT = 9411;
const BASE = `http://localhost:${APP_PORT}`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

if (!fs.existsSync(path.join(ROOT, '.next', 'BUILD_ID'))) {
  console.error('No production build found. Run `pnpm build` first.');
  process.exit(1);
}

const fake = await import('./e2e/fake-neon-server.mjs');
const dbServer = await fake.start(DB_PORT);

// The server gets a test secret and the stand-in database; storage, push and AI settings are blanked so nothing leaves
const testEnv = {
  ...process.env,
  NODE_ENV: 'production',
  DATABASE_URL: 'postgresql://test:test@ep-offline-test.neon.tech/test',
  DATABASE_URL_UNPOOLED: 'postgresql://test:test@ep-offline-test.neon.tech/test',
  SESSION_SECRET: 'browser-e2e-secret-0123456789-abcdefghijklmnop',
  FAKE_NEON_URL: `http://127.0.0.1:${DB_PORT}/sql`,
  AWS_ACCESS_KEY_ID: '', AWS_SECRET_ACCESS_KEY: '', AWS_ENDPOINT_URL_S3: 'http://127.0.0.1:9/',
  NEON_REALTIME_URL: '', NEON_REALTIME_SECRET: '', NEON_AI_GATEWAY_TOKEN: '', NEON_AI_GATEWAY_BASE_URL: '', SITEPROCURE_PUSH_WEBHOOK_URL: '',
  NODE_OPTIONS: `--import ${path.join(ROOT, 'scripts/e2e/offline-preload.mjs')}`,
};
delete testEnv.NEXT_PUBLIC_SHOW_DEMO_LOGIN;
const app = spawn(path.join(ROOT, 'node_modules/.bin/next'), ['start', '-p', String(APP_PORT)], { cwd: ROOT, env: testEnv, stdio: ['ignore', 'pipe', 'pipe'] });
let appLog = '';
app.stdout.on('data', (d) => (appLog += d));
app.stderr.on('data', (d) => (appLog += d));
for (let i = 0; i < 80; i++) { try { await fetch(`${BASE}/login`); break; } catch { await sleep(250); } }

const chrome = spawn(CHROME_PATH, [
  '--headless=new', `--remote-debugging-port=${CDP_PORT}`, '--no-first-run', '--no-default-browser-check', '--disable-gpu',
  `--user-data-dir=${fs.mkdtempSync(path.join(os.tmpdir(), 'siteprocure-e2e-chrome-'))}`, 'about:blank',
], { stdio: 'ignore' });
let ver; for (let i = 0; i < 120 && !ver; i++) { try { ver = await (await fetch(`http://127.0.0.1:${CDP_PORT}/json/version`)).json(); } catch { await sleep(250); } }
if (!ver) {
  // Leave nothing running behind, or the next run would talk to this run's server
  chrome.kill(); app.kill(); dbServer.close();
  console.error('Chrome did not start within 30 seconds.');
  process.exit(1);
}
const ws = new WebSocket(ver.webSocketDebuggerUrl);
await new Promise((r) => ws.addEventListener('open', r, { once: true }));
let seq = 0; const pending = new Map(); const pageErrors = [];
const send = (method, params = {}, sessionId) => new Promise((res, rej) => { const id = ++seq;
  pending.set(id, (m) => (m.error ? rej(new Error(`${method}: ${m.error.message}`)) : res(m.result))); ws.send(JSON.stringify({ id, method, params, sessionId })); });
ws.addEventListener('message', (ev) => {
  const m = JSON.parse(ev.data);
  if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); return; }
  if (m.method === 'Runtime.exceptionThrown') pageErrors.push(m.params.exceptionDetails?.exception?.description?.split('\n')[0]);
});

const results = [];
const check = (name, ok, detail = '') => { results.push({ name, ok }); console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ' — ' + detail : ''}`); };

async function phone(label) {
  const { browserContextId } = await send('Target.createBrowserContext', { disposeOnDetach: true });
  const { targetId } = await send('Target.createTarget', { url: 'about:blank', browserContextId });
  const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
  const s = (mm, p) => send(mm, p, sessionId);
  await s('Page.enable'); await s('Runtime.enable'); await s('Network.enable');
  await s('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
  const ev = async (expr) => {
    const r = await s('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) throw new Error(`${label}: ${r.exceptionDetails.exception?.description ?? r.exceptionDetails.text}`);
    return r.result.value;
  };
  const d = {
    s, ev,
    go: async (p) => { await s('Page.navigate', { url: BASE + p }); await sleep(2500); },
    shot: async (name) => { const { data } = await s('Page.captureScreenshot', { format: 'png' }); fs.writeFileSync(path.join(OUT, `${label}-${name}.png`), Buffer.from(data, 'base64')); },
    text: () => ev('document.body.innerText'),
    click: (text, within = 'button') => ev(`(() => { const el = [...document.querySelectorAll(${JSON.stringify(within)})].find(e => e.offsetParent && e.textContent.trim().includes(${JSON.stringify(text)})); if (!el) return false; el.click(); return true; })()`),
    clickSel: (sel) => ev(`(() => { const el = document.querySelector(${JSON.stringify(sel)}); if (!el) return false; el.click(); return true; })()`),
    type: async (sel, value) => {
      await ev(`(() => { const el = document.querySelector(${JSON.stringify(sel)}); el.focus(); el.select?.(); return true; })()`);
      await s('Input.insertText', { text: value });
    },
    signIn: async (phoneNo, role, pin) => {
      await d.click('Sign In (PIN)');
      await d.ev(`(() => { const el = document.getElementById('login-contact-phone'); el.focus(); el.select(); return true; })()`);
      await s('Input.insertText', { text: phoneNo });
      await d.click(role);
      for (let i = 0; i < 4; i++) { await d.clickSel(`input[aria-label="PIN digit ${i + 1}"]`); await d.type(`input[aria-label="PIN digit ${i + 1}"]`, pin[i]); }
      await d.click('Sign In with PIN', 'button[type="submit"]');
      await sleep(2500);
    },
    alert: () => ev(`[...document.querySelectorAll('[role="alert"],[role="status"]')].map(e => e.textContent.trim()).filter(Boolean).join(' | ')`),
    cookies: async () => (await s('Network.getCookies', { urls: [BASE] })).cookies,
    api: (p, init = {}) => ev(`fetch(${JSON.stringify(p)}, ${JSON.stringify(init)}).then(async r => ({ status: r.status, body: await r.text() }))`),
    store: (key) => ev(`JSON.parse(localStorage.getItem(${JSON.stringify(key)}) || '[]')`),
    tab: async (short) => { await ev(`(() => { const b = [...document.querySelectorAll('nav[aria-label="Primary navigation"] button')].find(b => b.textContent.includes(${JSON.stringify(short)})); b?.click(); return !!b; })()`); await sleep(1500); },
    logout: async () => { await d.clickSel('button[aria-label^="Account"]'); await sleep(400); await d.click('Logout'); await sleep(1500); },
  };
  return d;
}

try {
  // ---- 0. Nothing without signing in ----
  const anon = await fetch(`${BASE}/api/neon/sync`);
  check('the data API refuses a request without a session', anon.status === 401, `status ${anon.status}`);
  const forged = await fetch(`${BASE}/api/neon/sync`, { headers: { cookie: '__session=eyJ1aWQiOiJ1c2VyLWthcmFuIn0.forged' } });
  check('the data API refuses a forged session cookie', forged.status === 401, `status ${forged.status}`);
  const crossSite = await fetch(`${BASE}/api/auth/session`, { method: 'POST', headers: { origin: 'https://evil.example', 'content-type': 'application/json' }, body: '{}' });
  check('a sign-in posted from another website is refused', crossSite.status === 403, `status ${crossSite.status}`);
  const dir = await (await fetch(`${BASE}/api/auth/directory`)).json();
  check('the sign-up directory lists sites and purchase heads without phone numbers', dir.sites?.length > 0 && !JSON.stringify(dir).match(/phone|\d{10}/), `${dir.sites?.length} sites, ${dir.purchaseHeads?.length} heads`);

  // ---- 1. Site Engineer's phone ----
  const eng = await phone('engineer');
  await eng.go('/login');
  await eng.shot('1-login');
  const loginText = await eng.text();
  check('no demo quick-fill or shared PIN on the sign-in page', !/Quick Fill|PIN: 1234/.test(loginText));
  await eng.signIn('9826100099', 'Site Engineer', '1111');
  check('a wrong PIN is refused with the same message as an unknown account', /Phone number, role or PIN is incorrect/.test(await eng.alert()), await eng.alert());
  await eng.signIn('9826100099', 'Site Engineer', fake.PINS['user-engineer']);
  await sleep(3000);
  const afterLogin = await eng.ev('location.pathname');
  check('the engineer signs in with the right PIN', afterLogin === '/', afterLogin);
  const ck = (await eng.cookies()).find((c) => c.name === '__session');
  check('session cookie is httpOnly, SameSite=Strict, 12 hours', ck && ck.httpOnly && ck.sameSite === 'Strict' && Math.abs(ck.expires - Date.now() / 1000 - 43200) < 120,
    ck ? `httpOnly=${ck.httpOnly} sameSite=${ck.sameSite} secure=${ck.secure} (http on localhost) ttl=${Math.round(ck.expires - Date.now() / 1000)}s` : 'no cookie');
  check('page scripts cannot read the session cookie', !(await eng.ev('document.cookie')).includes('__session'));

  await eng.tab('Requests');
  await eng.shot('2-requests');
  const reqs = await eng.store('siteprocure_requirements');
  check('the engineer\'s phone holds only OD-01 requirements', reqs.length > 0 && reqs.every((r) => r.site_id === 'site-odi'), reqs.map((r) => `${r.id}@${r.site_id}`).join(', '));
  const pays = await eng.store('siteprocure_payments');
  const vendors = await eng.store('siteprocure_vendors');
  check('no payments or vendor bank details on the engineer\'s phone', pays.length === 0 && vendors.length === 0, `payments ${pays.length}, vendors ${vendors.length}`);
  const apiPays = await eng.api('/api/neon/sync?collection=siteprocure_payments');
  check('asking the API directly for payments returns none to the engineer', apiPays.status === 200 && (JSON.parse(apiPays.body).collections?.siteprocure_payments ?? []).length === 0, apiPays.body.slice(0, 120));
  const apiOther = await eng.api('/api/neon/sync?collection=siteprocure_requirements');
  const reqRows = JSON.parse(apiOther.body).collections?.siteprocure_requirements ?? [];
  const otherSites = reqRows.filter((r) => (r.payload ?? r).site_id !== 'site-odi');
  check('asking the API for all requirements returns only the engineer\'s site', reqRows.length > 0 && otherSites.length === 0, `${reqRows.length} rows`);
  const forgedWrite = await eng.api('/api/neon/sync', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ items: [{ collection: 'siteprocure_payments', record: { id: 'PAY-FAKE', site_id: 'site-cg3', status: 'Paid', amount_to_pay: 999999, updated_at: new Date().toISOString() } }, { collection: 'siteprocure_requirements', record: { id: 'REQ-2026-002', site_id: 'site-cg3', status: 'Rejected', updated_at: new Date().toISOString() } }] }) });
  check('the engineer cannot write a payment or another site\'s requirement through the API', forgedWrite.status === 200 && !fake.db.payload('siteprocure_payments', 'PAY-FAKE') && fake.db.payload('siteprocure_requirements', 'REQ-2026-002')?.status !== 'Rejected', forgedWrite.body.slice(0, 200));
  const peers = await eng.store('siteprocure_users');
  check('the engineer\'s phone holds no phone numbers or PINs of colleagues', !peers.some((u) => u.id !== 'user-engineer' && (u.phone || u.pin)) && !peers.some((u) => u.pin), `${peers.length} users`);

  // Change own PIN from the profile menu
  await eng.clickSel('button[aria-label^="Account"]'); await sleep(500);
  await eng.shot('3a-profile-menu');
  check('the profile menu has Change PIN', await eng.clickSel('button[aria-label="Change my PIN"]'));
  await sleep(600);
  await eng.shot('3-change-pin');
  const nInputs = await eng.ev(`document.querySelectorAll('input[autocomplete="current-password"], input[autocomplete="new-password"]').length`);
  await eng.type('input[autocomplete="current-password"]', fake.PINS['user-engineer']);
  await eng.ev(`document.querySelectorAll('input[autocomplete="new-password"]')[0].focus()`); await eng.s('Input.insertText', { text: '5820' });
  await eng.ev(`document.querySelectorAll('input[autocomplete="new-password"]')[1].focus()`); await eng.s('Input.insertText', { text: '5820' });
  await eng.click('Change PIN', 'button[type="submit"]'); await sleep(2000);
  check('the engineer changes their PIN', (await fake.db.credentials.get('user-engineer'))?.pin_version >= 2, `${nInputs} PIN fields, pin_version ${fake.db.credentials.get('user-engineer')?.pin_version}`);
  const stillIn = await eng.api('/api/auth/session');
  check('this phone stays signed in after its own PIN change', JSON.parse(stillIn.body).authenticated === true);
  // A phone's network delay: the old logout left the page before the server's reply, and the cookie survived
  await eng.s('Network.emulateNetworkConditions', { offline: false, latency: 600, downloadThroughput: -1, uploadThroughput: -1 });
  await eng.logout();
  await sleep(2500);
  await eng.s('Network.emulateNetworkConditions', { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
  const afterLogout = await eng.api('/api/auth/session');
  const cookieLeft = (await eng.cookies()).some((c) => c.name === '__session');
  await eng.go('/');
  await sleep(1500);
  check('logout ends the session: cookie gone, server says signed out, reload stays on sign-in',
    !cookieLeft && JSON.parse(afterLogout.body).authenticated === false && (await eng.ev('location.pathname')) === '/login',
    `cookie=${cookieLeft} authenticated=${JSON.parse(afterLogout.body).authenticated} path=${await eng.ev('location.pathname')}`);
  await eng.go('/login');
  await eng.signIn('9826100099', 'Site Engineer', fake.PINS['user-engineer']);
  check('the old PIN no longer works', /incorrect/.test(await eng.alert()), await eng.alert());
  await eng.signIn('9826100099', 'Site Engineer', '5820');
  await sleep(2000);
  check('the new PIN works', (await eng.ev('location.pathname')) === '/');

  // ---- 2. Lockout on the Purchase Associate's account ----
  const pur = await phone('purchaser');
  await pur.go('/login');
  let lastAlert = '';
  for (let i = 0; i < 5; i++) { await pur.signIn('9826144556', 'Purchase Associate', '9090'.slice(0, 3) + String(i)); lastAlert = await pur.alert(); }
  check('five wrong PINs lock the account for 15 minutes', /locked for 15 minutes/.test(lastAlert), lastAlert);
  await pur.signIn('9826144556', 'Purchase Associate', fake.PINS['user-purchaser']);
  check('the right PIN is refused while locked', /locked/.test(await pur.alert()), await pur.alert());
  await pur.shot('4-locked');

  // ---- 3. Sign-up stays pending ----
  const newbie = await phone('newbie');
  await newbie.go('/login');
  await newbie.click('New User Request'); await sleep(500);
  await newbie.type('#login-full-name', 'Test Engineer Two');
  await newbie.type('#login-contact-phone', '9811122233');
  await newbie.click('Site Engineer'); await sleep(300);
  await newbie.click('Select sites...'); await sleep(300);
  await newbie.ev(`(() => { const l = [...document.querySelectorAll('label')].find(l => l.textContent.includes('OD-01')); l?.querySelector('input')?.click(); return !!l; })()`);
  await newbie.ev(`document.body.click()`);
  for (let i = 0; i < 4; i++) await newbie.type(`input[aria-label="PIN digit ${i + 1}"]`, '3917'[i]);
  await newbie.click('Submit Account for Approval', 'button[type="submit"]'); await sleep(2500);
  await newbie.shot('5-signup');
  const created = [...fake.db.entities.values()].find((r) => r.collection === 'siteprocure_users' && r.payload.name === 'Test Engineer Two');
  check('sign-up creates a pending account with no PIN in the record', created?.payload.account_status === 'Pending' && !('pin' in (created?.payload ?? {})), JSON.stringify(created?.payload ?? null).slice(0, 160) + ' | ' + (await newbie.alert()));
  await newbie.signIn('9811122233', 'Site Engineer', '3917');
  check('a pending account cannot sign in', /awaiting approval|waiting for approval/i.test(await newbie.alert()), await newbie.alert());

  // ---- 4. Director: sees the pending account, resets the locked PIN ----
  const owner = await phone('director');
  await owner.go('/login');
  await owner.signIn('9876543210', 'Admin / Director', fake.PINS['user-karan']);
  await sleep(2500);
  const ownerPays = await owner.store('siteprocure_payments');
  check('the Director sees payments', ownerPays.length > 0, `${ownerPays.length}`);
  await owner.tab('Users'); await sleep(1000);
  await owner.shot('6-users');
  check('the Director sees the pending sign-up', (await owner.text()).includes('Test Engineer Two'));
  const resetOpened = await owner.clickSel('button[aria-label="Reset PIN for Alok Khandelwal"]');
  await sleep(600);
  await owner.ev(`document.querySelectorAll('input[autocomplete="new-password"]')[0].focus()`); await owner.s('Input.insertText', { text: '6402' });
  await owner.ev(`document.querySelectorAll('input[autocomplete="new-password"]')[1].focus()`); await owner.s('Input.insertText', { text: '6402' });
  await owner.shot('7-reset-pin');
  await owner.click('Set PIN', 'button[type="submit"]'); await sleep(2000);
  check('the Director resets the Purchase Associate\'s PIN', resetOpened && fake.db.credentials.get('user-purchaser')?.pin_version >= 2, `pin_version ${fake.db.credentials.get('user-purchaser')?.pin_version}`);
  await pur.signIn('9826144556', 'Purchase Associate', '6402'); await sleep(2000);
  check('the reset clears the lock and the new PIN signs in', (await pur.ev('location.pathname')) === '/', await pur.alert());
  const ownerStatus = await owner.api('/api/neon/status');
  const engStatus = await eng.api('/api/neon/status');
  check('database status is for the Director only', ownerStatus.status === 200 && engStatus.status === 403, `${ownerStatus.status}/${engStatus.status}`);

  // ---- 5. Purchase Head raises a PO, only for the materials they look after ----
  const head = await phone('purchase-head');
  await head.go('/login');
  await head.signIn('9826110001', 'Purchase Head', fake.PINS['user-yogesh']);
  await sleep(2500);
  await head.tab('POs');
  const formOpened = await head.click('Issue Purchase Order');
  await sleep(1500);
  await head.shot('8-head-create-po');
  const reqOptions = (await head.ev(`[...document.querySelectorAll('select option')].map(o => o.textContent.trim())`)).filter((o) => o.startsWith('REQ-'));
  check('the Purchase Head can open Create PO', formOpened && reqOptions.length > 0, reqOptions.join(' / '));
  check('the Purchase Head\'s PO form lists only their materials (Steel, not Diesel)',
    reqOptions.some((o) => o.includes('REQ-2026-003')) && !reqOptions.some((o) => o.includes('REQ-2026-004')), reqOptions.join(' / '));
  const inHouseOff = await head.ev(`[...document.querySelectorAll('button')].find(b => b.textContent.includes('In-House Store'))?.disabled === true`);
  check('in-house store categories outside their materials are not offered', inHouseOff);
  // The test site has no incharge on record, so fill them in as the head would
  for (const value of ['Site Incharge', '9826100099']) {
    await head.ev(`document.querySelector('form :invalid')?.focus()`);
    await head.s('Input.insertText', { text: value });
  }
  const blocking = await head.ev(`[...document.querySelectorAll('form :invalid')].map(e => (e.name || e.id || e.placeholder || e.tagName) + '=' + JSON.stringify(e.value)).join(', ')`);
  await head.click('Linked to REQ-2026-003', 'button[type="submit"]');
  await sleep(3000);
  await head.shot('9-head-po-issued');
  const headPO = [...fake.db.entities.values()].find((r) => r.collection === 'siteprocure_pos' && r.payload.requirement_id === 'REQ-2026-003');
  check('the Purchase Head issues the PO and it reaches the database as Issued',
    headPO?.payload.status === 'Issued' && headPO?.payload.created_by_id === 'user-yogesh', JSON.stringify(headPO?.payload ?? null).slice(0, 160) + ' | ' + (await head.alert()) + ' | blocking: ' + blocking);
} catch (err) {
  console.log('ERROR', err.message);
  results.push({ name: 'script', ok: false });
} finally {
  console.log(`\n${results.filter((r) => r.ok).length}/${results.length} passed; page errors: ${JSON.stringify(pageErrors.slice(0, 5))}`);
  const serverLines = appLog.split('\n').filter((l) => /error|blocked/i.test(l));
  console.log('server log (errors):', serverLines.slice(0, 15).join('\n') || 'none');
  console.log('screenshots:', OUT);
  ws.close(); chrome.kill(); app.kill(); dbServer.close();
  process.exit(results.every((r) => r.ok) ? 0 : 1);
}
