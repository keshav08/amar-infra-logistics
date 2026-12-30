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
/** A delivery date typed as DDMMYYYY, some days from today: never before the PO date (client 11 Dec, item 9). */
const typedDateAhead = (days) => {
  const d = new Date(Date.now() + days * 86400000);
  return `${String(d.getDate()).padStart(2, '0')}${String(d.getMonth() + 1).padStart(2, '0')}${d.getFullYear()}`;
};
/**
 * The Payments tab opens on the Party Wise Ledger, one row per party, with each party's bills shut away until it is
 * tapped (client 11 Dec, item 3). Open every party so its bill and advance rows can be read.
 */
const openParties = async (who) => {
  await who.ev(`[...document.querySelectorAll('[data-testid^="party-toggle-"][aria-expanded="false"]')].forEach((b) => b.click()); true`);
  await sleep(400);
};

if (!fs.existsSync(path.join(ROOT, '.next', 'BUILD_ID'))) {
  console.error('No production build found. Run `pnpm build` first.');
  process.exit(1);
}

const fake = await import('./e2e/fake-neon-server.mjs');
// The run takes about 15 minutes: a Mac left alone would go to sleep part way through and the run would stand still
if (process.platform === 'darwin') spawn('caffeinate', ['-i', '-w', String(process.pid)], { stdio: 'ignore' });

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
// A command Chrome never answers stops the run with its name, instead of leaving it waiting for ever
const ANSWER_WITHIN = 60000;
const send = (method, params = {}, sessionId) => new Promise((res, rej) => {
  const id = ++seq;
  const timer = setTimeout(() => {
    pending.delete(id);
    rej(new Error(`${method} got no answer from Chrome in ${ANSWER_WITHIN / 1000} seconds: ${String(params.expression ?? params.url ?? '').slice(0, 200)}`));
  }, ANSWER_WITHIN);
  pending.set(id, (m) => { clearTimeout(timer); if (m.error) rej(new Error(`${method}: ${m.error.message}`)); else res(m.result); });
  ws.send(JSON.stringify({ id, method, params, sessionId }));
});
ws.addEventListener('message', (ev) => {
  const m = JSON.parse(ev.data);
  if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); return; }
  if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error' && /failed/i.test(String(m.params.args?.[0]?.value))) pageErrors.push('console: ' + m.params.args.map((a) => a.value ?? a.description).join(' ').slice(0, 600));
  if (m.method === 'Runtime.exceptionThrown') pageErrors.push(m.params.exceptionDetails?.exception?.description?.split('\n')[0]);
});

const results = [];
const check = (name, ok, detail = '') => { results.push({ name, ok }); console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ' — ' + detail : ''}`); };

/**
 * Opens a tab the way a person would on a phone: its own bottom-bar button, or the group button
 * (Orders, Bills) and then the switch at the top of the page, or the account menu (the Director's Users).
 */
const tabScript = (short) => `(async () => {
  const want = ${JSON.stringify(short)};
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const visible = (sel) => [...document.querySelectorAll(sel)].filter((e) => e.offsetParent);
  const bar = visible('nav[aria-label="Primary navigation"] button');
  const direct = bar.find((b) => b.textContent.includes(want));
  if (direct) { direct.click(); return 'bar'; }
  const group = bar.find((b) => (b.dataset.subtabs || '').split('|').includes(want));
  if (group) {
    group.click(); await wait(600);
    const sub = visible('[data-section-tab]').find((b) => b.textContent.includes(want));
    sub?.click(); return sub ? 'group' : false;
  }
  document.querySelector('button[aria-label^="Account"]')?.click(); await wait(400);
  const item = visible('[data-nav-tab]').find((b) => b.textContent.includes(want));
  item?.click(); return item ? 'menu' : false;
})()`;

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
    // Sets a React-controlled select or field: `expr` is a page expression for the element
    set: (expr, value) => ev(`(() => { const el = ${expr}; if (!el) return false;
      const proto = el.tagName === 'SELECT' ? HTMLSelectElement.prototype : el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
      Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, ${JSON.stringify(String(value))});
      el.dispatchEvent(new Event(el.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true }));
      return true; })()`),
    upload: async (selector, file) => {
      await s('DOM.enable');
      const { root } = await s('DOM.getDocument', { depth: -1 });
      const { nodeId } = await s('DOM.querySelector', { nodeId: root.nodeId, selector });
      if (nodeId) await s('DOM.setFileInputFiles', { nodeId, files: [file] });
      return Boolean(nodeId);
    },
    alert: () => ev(`[...document.querySelectorAll('[role="alert"],[role="status"]')].map(e => e.textContent.trim()).filter(Boolean).join(' | ')`),
    cookies: async () => (await s('Network.getCookies', { urls: [BASE] })).cookies,
    api: (p, init = {}) => ev(`fetch(${JSON.stringify(p)}, ${JSON.stringify(init)}).then(async r => ({ status: r.status, body: await r.text() }))`),
    store: (key) => ev(`JSON.parse(localStorage.getItem(${JSON.stringify(key)}) || '[]')`),
    tab: async (short) => { await ev(tabScript(short)); await sleep(1500); },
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
  // The requirement date: from the 1st of this month to today, until the Director allows earlier dates
  const todayKey = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
  await eng.click('New request'); await sleep(1200);
  // Changes.pdf point 6: the site list is A to Z, and a site engineer is offered no "+ Add"
  const engSites = await eng.ev(`[...(document.querySelector('[data-testid="requirement-site-select"]')?.options ?? [])].map((o) => o.value)`);
  check('a site engineer is offered no "+ Add" in the site list', engSites.length > 0 && !engSites.includes('__NEW_SITE__'), engSites.join(', '));
  // Changes.pdf 1.1 and 1.2: the site picks the purchase person (the Purchase Head accounts, A to Z, then the
  // Transport Department, T.D note), not a material, and Required By is off the form
  const personBox = await eng.ev(`(() => { const el = document.getElementById('requirement-purchase-person'); return el && { options: [...el.options].filter((o) => !o.disabled).map((o) => o.textContent.trim()), label: document.querySelector('label[for="requirement-purchase-person"]')?.textContent.trim(), materialBox: Boolean(document.getElementById('requirement-material-type')), requiredBy: Boolean(document.getElementById('required-by-date')) }; })()`);
  check('1.1, 1.2: the requirement form asks for the purchase person (or the Transport Department), not a material, and has no Required By',
    personBox?.label === 'Purchase person *' && JSON.stringify(personBox.options) === JSON.stringify(['Yogesh Sir', 'Transport Department']) && !personBox.materialBox && !personBox.requiredBy, JSON.stringify(personBox));
  const dateField = await eng.ev(`(() => { const el = document.getElementById('requirement-date'); return el && { value: el.dataset.dateValue, shown: el.value, min: el.dataset.min, max: el.dataset.max }; })()`);
  const shownKey = (key) => `${key.slice(8, 10)}/${key.slice(5, 7)}/${key.slice(0, 4)}`;
  check('a new requirement is dated today, shown as DD/MM/YYYY, and can go back only to the 1st of this month',
    dateField?.value === todayKey() && dateField?.shown === shownKey(todayKey()) && dateField?.max === todayKey() && dateField?.min === todayKey().slice(0, 8) + '01', JSON.stringify(dateField));
  // Changes.pdf 1.3: the date is typed as digits, the slashes come by themselves; an impossible date is refused, a good one kept
  await eng.type('#requirement-date', '31022026'); await sleep(300);
  const impossible = await eng.ev(`({ shown: document.getElementById('requirement-date').value, problem: document.getElementById('requirement-date-problem')?.textContent ?? '', valid: document.getElementById('requirement-date').validity.valid })`);
  const firstOfMonth = todayKey().slice(0, 8) + '01';
  await eng.type('#requirement-date', shownKey(firstOfMonth).replaceAll('/', '')); await sleep(300);
  const typedDate = await eng.ev(`({ shown: document.getElementById('requirement-date').value, value: document.getElementById('requirement-date').dataset.dateValue, valid: document.getElementById('requirement-date').validity.valid })`);
  const calendarButton = await eng.ev(`!!document.getElementById('requirement-date')?.parentElement?.querySelector('button[aria-label="Open the calendar"]')`);
  await eng.shot('2b-requirement-date-typed');
  check('a date is typed as DD/MM/YYYY with a calendar button in the box; 31/02 is refused, the 1st of the month is kept',
    impossible.shown === '31/02/2026' && /no day 31/.test(impossible.problem) && !impossible.valid &&
      typedDate.shown === shownKey(firstOfMonth) && typedDate.value === firstOfMonth && typedDate.valid && calendarButton,
    JSON.stringify({ impossible, typedDate, calendarButton }));
  await eng.go('/');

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
  // T.D note, decision B: the Director names the Transport Department's people on Users; nobody is named at first
  const tdOpened = await owner.clickSel('[data-testid="transport-settings-open"]'); await sleep(600);
  const tdDialog = await owner.ev(`(() => { const d = document.querySelector('[data-testid="transport-settings-dialog"]'); return d && { text: d.innerText.slice(0, 400), boxes: d.querySelectorAll('input[type="checkbox"]').length, ticked: d.querySelectorAll('input[type="checkbox"]:checked').length }; })()`);
  await owner.shot('6b-transport-settings');
  check('T.D decision B: Users has the Director\'s Transport Department settings, with nobody named yet',
    tdOpened && Boolean(tdDialog) && tdDialog.boxes > 0 && tdDialog.ticked === 0 && /Yogesh Sir/.test(tdDialog.text), JSON.stringify(tdDialog));
  await owner.clickSel('[data-testid="transport-settings-dialog"] button[aria-label="Close"]'); await sleep(400);
  // The Director deletes the sign-up: the server keeps it as deleted, so it cannot sign in, and it leaves the list
  const deleteOpened = await owner.clickSel('button[aria-label="Delete Test Engineer Two"]'); await sleep(500);
  const ownDeleteOffered = await owner.ev(`!!document.querySelector('button[aria-label="Delete Karan"]')`);
  await owner.shot('6b-delete-user');
  await owner.click('Delete account', 'button[type="submit"]'); await sleep(2000);
  const deletedRow = [...fake.db.entities.values()].find((r) => r.collection === 'siteprocure_users' && r.payload.name === 'Test Engineer Two');
  check('the Director deletes an account (never their own), and it is gone from the list and kept as deleted on the server',
    deleteOpened && !ownDeleteOffered && !!deletedRow?.payload.deleted_at && !(await owner.ev(`!!document.querySelector('button[aria-label="Delete Test Engineer Two"]')`)),
    JSON.stringify({ deleteOpened, ownDeleteOffered, deleted_at: deletedRow?.payload.deleted_at ?? null }));
  await newbie.signIn('9811122233', 'Site Engineer', '3917');
  check('a deleted account cannot sign in', (await newbie.ev('location.pathname')) === '/login', await newbie.alert());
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
  // The Director allows past requirement dates from Settings, for everyone (no reload here: a reload uploads the
  // app's built-in vendor list, which this test database does not hold, and changes what later steps see)
  await owner.clickSel('button[aria-label^="Account"]'); await sleep(500);
  await owner.ev(`[...document.querySelectorAll('button')].find(b => b.offsetParent && b.textContent.trim() === 'Admin')?.click()`); await sleep(1200);
  const switchBefore = await owner.ev(`document.querySelector('button[role="switch"][aria-labelledby="past-requirement-dates-label"]')?.getAttribute('aria-checked') ?? null`);
  await owner.clickSel('button[role="switch"][aria-labelledby="past-requirement-dates-label"]'); await sleep(1500);
  await owner.shot('7b-past-dates-on');
  const savedSetting = fake.db.payload('siteprocure_settings', 'app-settings');
  check('the Director turns on "Allow past requirement dates", and it is saved for everyone',
    switchBefore === 'false' && savedSetting?.allow_past_requirement_dates === true && savedSetting?.updated_by === 'Karan', JSON.stringify({ switchBefore, savedSetting }));
  await owner.ev(`[...document.querySelectorAll('button')].find(b => b.offsetParent && b.textContent.trim() === 'Back')?.click()`); await sleep(500);
  check('database status is for the Director only', ownerStatus.status === 200 && engStatus.status === 403, `${ownerStatus.status}/${engStatus.status}`);

  // ---- 5. Purchase Head raises a PO, only for the materials they look after ----
  const head = await phone('purchase-head');
  await head.go('/login');
  await head.signIn('9826110001', 'Purchase Head', fake.PINS['user-yogesh']);
  await sleep(2500);
  await head.tab('POs');
  await head.click('New PO'); // the phone's add button
  await sleep(1500);
  const poKinds = await head.ev(`[...document.querySelectorAll('[data-testid^="po-kind-"]')].map((b) => b.dataset.testid)`);
  check('27 Dec: a new PO first asks what it is for; the old entry is not offered to a Purchase Head', poKinds.join() === 'po-kind-requirement,po-kind-store', JSON.stringify(poKinds));
  const formOpened = await head.clickSel('[data-testid="po-kind-requirement"]'); await sleep(500);
  // The Steel requirement raised before the purchase person came in: it goes to Yogesh Sir by its material
  await head.set(`document.querySelector('[data-testid="po-requirement-select"]')`, 'REQ-2026-003'); await sleep(800);
  await head.shot('8-head-create-po');
  // The requirement's photo can stay beside the form: pinned above it on a phone, zoomable, while the PO is typed
  const besideOpened = await head.click('Keep photo beside the form'); await sleep(600);
  await head.shot('8a-head-photo-beside-phone');
  await head.ev(`window.scrollBy(0, 900); true`); await sleep(500);
  const pinned = await head.ev(`(() => { const a = document.querySelector('aside[aria-label="Requirement photo beside the form"]'); if (!a) return null; const r = a.getBoundingClientRect(); return { top: Math.round(r.top), height: Math.round(r.height), scrolled: Math.round(window.scrollY) }; })()`);
  await head.shot('8b-head-photo-pinned-while-scrolling');
  await head.clickSel('aside[aria-label="Requirement photo beside the form"] button[aria-label="Zoom in"]'); await sleep(300);
  const zoomed = Number(await head.ev(`document.querySelector('[data-testid="zoom-pan-frame"]')?.dataset.scale ?? 0`));
  check('the requirement photo stays pinned above the PO form on a phone while the form scrolls, and zooms in place',
    besideOpened && pinned && pinned.scrolled > 300 && pinned.top >= 0 && pinned.top < 140 && pinned.height < 844 * 0.6 && zoomed > 1, JSON.stringify({ besideOpened, pinned, zoomed }));
  await head.s('Emulation.setDeviceMetricsOverride', { width: 1366, height: 900, deviceScaleFactor: 1, mobile: false });
  await head.ev(`window.scrollTo(0, 0); true`); await sleep(800);
  await head.clickSel('aside[aria-label="Requirement photo beside the form"] button[aria-label="Fit the photo"]'); await sleep(300);
  await head.shot('8c-head-photo-beside-desktop');
  const sideBySide = await head.ev(`(() => { const a = document.querySelector('aside[aria-label="Requirement photo beside the form"]')?.getBoundingClientRect(); const f = document.querySelector('aside[aria-label="Requirement photo beside the form"] ~ form')?.getBoundingClientRect(); return a && f ? { photoRight: Math.round(a.right), formLeft: Math.round(f.left), photoWidth: Math.round(a.width), formWidth: Math.round(f.width) } : null; })()`);
  check('on a desktop screen the photo and the PO form sit side by side, half each', sideBySide && sideBySide.photoRight <= sideBySide.formLeft && Math.abs(sideBySide.photoWidth - sideBySide.formWidth) < 40, JSON.stringify(sideBySide));
  await head.ev(`window.scrollBy(0, 300); true`); await sleep(500);
  const deskPinned = await head.ev(`Math.round(document.querySelector('aside[aria-label="Requirement photo beside the form"]').getBoundingClientRect().top)`);
  check('on a desktop screen the photo stays in view while the form scrolls', deskPinned >= 0 && deskPinned <= 40, `top=${deskPinned}`);
  await head.s('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
  await head.click('Close', 'aside[aria-label="Requirement photo beside the form"] button'); await sleep(400);
  await head.ev(`window.scrollTo(0, 0); true`); await sleep(300);
  const reqOptions = (await head.ev(`[...document.querySelectorAll('select option')].map(o => o.textContent.trim())`)).filter((o) => o.startsWith('REQ-'));
  check('the Purchase Head can open Create PO', formOpened && reqOptions.length > 0, reqOptions.join(' / '));
  check('the Purchase Head\'s PO form lists only their materials (Steel, not Diesel)',
    reqOptions.some((o) => o.includes('REQ-2026-003')) && !reqOptions.some((o) => o.includes('REQ-2026-004')), reqOptions.join(' / '));
  // Changes.pdf point 6: the party dropdown starts with "+ Add", then the parties A to Z. A party added there keeps only
  // what was typed and links to its creditor owner, the Purchase Head adding it; a repeat of a name is refused.
  const vendorSel = `document.querySelector('[data-testid="po-vendor-select"]')`;
  const vendorOptions = () => head.ev(`[...(${vendorSel}?.options ?? [])].filter((o) => !o.disabled).map((o) => o.textContent.trim())`);
  const partiesBefore = await vendorOptions();
  await head.set(vendorSel, '__add__'); await sleep(500);
  const ownerBox = await head.ev(`(() => { const el = document.getElementById('new-vendor-owner'); return el && { value: el.value, readOnly: el.readOnly }; })()`);
  await head.type('#new-vendor-name', 'test  VENDOR');
  await head.type('#new-vendor-gstin', '22AAAAA0000A1Z5');
  await head.click('Add Vendor', '[data-testid="add-party-form"] button[type="submit"]'); await sleep(400);
  await head.shot('8d-head-add-party-repeat-refused');
  const repeatRefused = await head.ev(`document.querySelector('[data-testid="add-party-form"] [role="alert"]')?.textContent ?? ''`);
  // GSTIN is optional (Karan, 21 Dec): this party is added with none
  await head.set(`document.getElementById('new-vendor-gstin')`, '');
  await head.type('#new-vendor-name', 'Aarav Party Traders');
  await head.click('Add Vendor', '[data-testid="add-party-form"] button[type="submit"]'); await sleep(2500);
  const addedParty = [...fake.db.entities.values()].find((r) => r.collection === 'siteprocure_vendors' && r.payload.name === 'Aarav Party Traders')?.payload;
  const partiesAfter = await vendorOptions();
  const pickedParty = await head.ev(`${vendorSel}?.selectedOptions[0]?.textContent.trim()`);
  check('the party dropdown starts with "+ Add", then A to Z; a new party keeps only what was typed, with its creditor owner',
    partiesBefore[0] === '+ Add New Vendor' && ownerBox?.value === 'Yogesh Sir' && ownerBox.readOnly && /already in the party list/.test(repeatRefused) &&
      addedParty?.assigned_owner === 'Yogesh Sir' && addedParty.gstin === '' && addedParty.phone === '' && addedParty.bank_name === '' && addedParty.ifsc === '' && addedParty.email === '' &&
      JSON.stringify(partiesAfter) === JSON.stringify(['+ Add New Vendor', 'Aarav Party Traders', 'Second Steel Traders', 'Test Vendor']) && pickedParty === 'Aarav Party Traders',
    JSON.stringify({ partiesBefore, ownerBox, repeatRefused, addedParty: addedParty && { owner: addedParty.assigned_owner, phone: addedParty.phone, bank: addedParty.bank_name, ifsc: addedParty.ifsc }, partiesAfter, pickedParty }));
  // Changes.pdf 2.2, 2.3: the material comes first, from Yogesh Sir's item heads and his Miscellaneous; the parties are
  // his own only (not Raghav Sir's), A to Z
  const materialBox = await head.ev(`(() => { const el = document.querySelector('[data-testid="po-material-select"]'); return el && { value: el.value, options: [...el.options].filter((o) => !o.disabled).map((o) => o.value), person: document.querySelector('[data-testid="po-purchase-person"]')?.textContent.trim() }; })()`);
  check('2.2, 2.3: material first (Yogesh Sir\'s heads, then his Miscellaneous), and only his parties',
    materialBox?.value === 'Steel' && materialBox.options.includes('Cement') && materialBox.options.at(-1) === 'Miscellaneous (Yogesh Sir)' && !materialBox.options.includes('Diesel') &&
      /Yogesh Sir/.test(materialBox.person) && !partiesBefore.some((p) => p.includes('Raghav')),
    JSON.stringify({ materialBox, partiesBefore }));
  // The rest of the run issues this PO to its usual party
  await head.set(vendorSel, 'vendor-1'); await sleep(300);
  // The line comes from the requirement with its name, quantity and unit only: no rate is made up. The line ends at
  // GST: freight is one row under the lines, with its own GST, left empty (Changes.pdf 2.6)
  const lineStart = await head.ev(`(() => { const v = (l) => document.querySelector('[aria-label="Line 1 ' + l + '"]'); const charges = document.querySelector('[data-testid="po-charges"]'); return { qty: v('quantity')?.value, unit: v('unit')?.value, rate: v('rate')?.value, lineFreight: Boolean(v('freight')), freightRow: charges?.textContent.includes('(+) Freight'), freightAmount: charges?.querySelector('input[id^="charge-amount-"]')?.value, totals: [...document.querySelectorAll('[data-testid="po-totals"] dt')].map((d) => d.textContent) }; })()`);
  check('a PO line from the requirement keeps its quantity and unit, with the rate left empty and no freight on the line',
    lineStart?.qty === '10' && lineStart?.unit === 'MT' && lineStart?.rate === '' && lineStart?.lineFreight === false, JSON.stringify(lineStart));
  check('2.6: freight is a row under the lines, and the totals end with the grand total',
    lineStart?.freightRow === true && lineStart?.freightAmount === '' &&
      JSON.stringify(lineStart?.totals?.slice(0, 5)) === JSON.stringify(['Items value', 'GST on items', 'Freight', 'Other charges', 'GST on charges']) &&
      lineStart?.totals?.length === 6 && lineStart.totals[5].startsWith('Grand Total'),
    JSON.stringify(lineStart));
  // Karan, 21 Dec (video 11:10): Enter after Quantity goes to Unit and opens its list; picking a unit moves on to Rate
  await head.ev(`document.querySelector('[aria-label="Line 1 quantity"]').focus(); true`);
  await head.s('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, text: '\r' });
  await head.s('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 });
  await sleep(300);
  const unitFocus = await head.ev(`({ label: document.activeElement?.getAttribute('aria-label'), opened: document.activeElement?.dataset?.enterOpened ?? null, last: [...(document.querySelector('[aria-label="Line 1 unit"]')?.options ?? [])].at(-1)?.value })`);
  // No Escape first: Chrome hands it to the page, not to the open list, and the page closes the PO form
  await head.set(`document.querySelector('[aria-label="Line 1 unit"]')`, 'MT'); await sleep(300);
  const afterUnit = await head.ev(`document.activeElement?.getAttribute('aria-label')`);
  check('21 Dec: Enter after Quantity opens the Unit list ("+ Add unit" last), and picking a unit moves on to Rate',
    unitFocus.label === 'Line 1 unit' && unitFocus.opened === '1' && unitFocus.last === '__add__' && afterUnit === 'Line 1 rate', JSON.stringify({ unitFocus, afterUnit }));
  // Karan, 21 Dec (video 11:03): the Purchase Head dates the PO, from the 1st of this month at the earliest
  const poDateBox = await head.ev(`(() => { const el = document.getElementById('po-date'); return el && { min: el.dataset.min ?? el.getAttribute('min') ?? '', help: el.closest('[data-testid="po-date-wrap"]')?.textContent ?? '' }; })()`);
  check('21 Dec: the Purchase Head sees the PO date box, any day of this month up to today', Boolean(poDateBox) && /to today/.test(poDateBox.help), JSON.stringify(poDateBox));
  await head.type('input[aria-label="Line 1 rate"]', '57800.50');
  // Nothing is filled in for the delivery date either (2.4): typed as DD/MM/YYYY
  // Client 11 Dec, item 9: a day before the PO date (today) is refused in the box
  await head.type('#po-delivery-date', typedDateAhead(-1)); await sleep(200);
  await head.ev(`document.querySelector('#po-delivery-date')?.blur()`); await sleep(200);
  const pastDelivery = await head.ev(`({ min: document.querySelector('#po-delivery-date')?.dataset.min ?? '', problem: document.getElementById('po-delivery-date-problem')?.textContent ?? '', invalid: !document.querySelector('#po-delivery-date')?.validity.valid })`);
  check('item 9: an expected delivery date before the PO date is refused', /^Pick a date from \d{2}\/\d{2}\/\d{4}/.test(pastDelivery.problem) && pastDelivery.invalid && /^\d{4}-\d{2}-\d{2}$/.test(pastDelivery.min),
    JSON.stringify(pastDelivery));
  await head.type('#po-delivery-date', typedDateAhead(9)); await sleep(200);
  // The test site has no incharge on record, so fill them in as the head would
  for (const value of ['Site Incharge', '9826100099']) {
    await head.ev(`document.querySelector('form :invalid')?.focus()`);
    await head.s('Input.insertText', { text: value });
  }
  const blocking = await head.ev(`[...document.querySelectorAll('form :invalid')].map(e => (e.name || e.id || e.placeholder || e.tagName) + '=' + JSON.stringify(e.value)).join(', ')`);
  // Material that comes straight to site: no challan, so the site receives it against the PO (step 6)
  await head.click('No, Not Required');
  // Karan, 25 Dec evening: a new PO takes only an advance already paid, so nothing asks "To be paid" here
  await head.click('An advance is already paid', 'label'); await sleep(300);
  const advanceStart = await head.ev(`(() => { const box = document.querySelector('[data-testid="po-advance-ask"]'); return { director: box?.querySelector('[data-testid="director-select"]')?.value ?? null, choices: [...(box?.querySelectorAll('[role="radio"]') ?? [])].map((b) => b.textContent.trim()), text: box?.innerText ?? '' }; })()`);
  await head.shot('8d-head-po-advance-paid-only');
  check('25 Dec: the advance on the PO form asks who approved it and how it was paid, with no "To be paid"',
    advanceStart.director === '' && advanceStart.choices.length === 2 && !/To be paid/.test(advanceStart.text) && /Paid by/.test(advanceStart.text) && /UTR/.test(advanceStart.text), JSON.stringify(advanceStart));
  await head.click('An advance is already paid', 'label'); await sleep(200);
  // Item 6 (QA 1112, B4): GST starts as "Select GST"; issuing without it is refused by the form, naming the line
  const gstStart = await head.ev(`document.querySelector('[aria-label="Line 1 GST"]')?.value ?? null`);
  await head.click('Linked to REQ-2026-003', 'button[type="submit"]'); await sleep(800);
  const gstRefused = await head.alert();
  const notIssuedYet = ![...fake.db.entities.values()].some((r) => r.collection === 'siteprocure_pos' && r.payload.requirement_id === 'REQ-2026-003');
  await head.shot('8e-head-po-gst-to-pick');
  check('item 6: GST on a PO line starts as "Select GST", and the PO is refused naming the line until it is picked',
    gstStart === '' && /Line 1\b[^:]*: select the GST\./.test(gstRefused) && notIssuedYet, JSON.stringify({ gstStart, gstRefused, notIssuedYet }));
  await head.set(`document.querySelector('[aria-label="Line 1 GST"]')`, '18'); await sleep(200);
  // Karan, 23 Dec: a rate quoted with GST in it is worked back to the rate before GST; the box keeps what was typed
  await head.type('input[aria-label="Line 1 rate"]', '118'); await sleep(200);
  await head.click('Incl. GST'); await sleep(200);
  const incl = await head.ev(`({ note: document.querySelector('[data-testid="po-line-back-rate"]')?.textContent ?? '', box: document.querySelector('input[aria-label="Line 1 rate"]')?.value })`);
  await head.shot('05-po-rate-incl-gst');
  check('23 Dec: a rate of 118 with 18% GST in it is ₹100 + GST, and the box keeps 118', /^₹100 \+ 18% GST/.test(incl.note) && incl.box === '118', JSON.stringify(incl));
  await head.click('Excl. GST'); await sleep(200);
  await head.type('input[aria-label="Line 1 rate"]', '57800.50'); await sleep(200);
  await head.click('Linked to REQ-2026-003', 'button[type="submit"]');
  await sleep(3000);
  await head.shot('9-head-po-issued');
  const headPO = [...fake.db.entities.values()].find((r) => r.collection === 'siteprocure_pos' && r.payload.requirement_id === 'REQ-2026-003');
  check('the Purchase Head issues the PO and it reaches the database as Issued',
    headPO?.payload.status === 'Issued' && headPO?.payload.created_by_id === 'user-yogesh', JSON.stringify(headPO?.payload ?? null).slice(0, 160) + ' | ' + (await head.alert()) + ' | blocking: ' + blocking);
  check('it is marked as having no challan', headPO?.payload.challan_required === false);
  check('a rate with paise is kept: 10 MT at ₹57,800.50 + 18% GST is ₹6,82,045.90, not rounded to the rupee',
    headPO?.payload.items?.[0]?.rate === 57800.5 && headPO?.payload.grand_total === 682045.9, JSON.stringify({ rate: headPO?.payload.items?.[0]?.rate, total: headPO?.payload.grand_total }));

  // ---- 5a. Changes.pdf 2.1: the site sent REQ-2026-005 to Yogesh Sir by name; he buys it from two parties in one submit ----
  await head.go('/'); await sleep(2000);
  await head.tab('POs');
  await head.click('New PO'); await sleep(1500);
  await head.clickSel('[data-testid="po-kind-requirement"]'); await sleep(500);
  await head.set(`document.querySelector('[data-testid="po-requirement-select"]')`, 'REQ-2026-005'); await sleep(800);
  await head.click('Multiple POs'); await sleep(400);
  const partyCount = await head.ev(`document.querySelector('[data-testid="po-party-count"]')?.textContent.trim()`);
  const fillPO = async (party, name, qty, rate) => {
    await head.set(`document.querySelector('[data-testid="po-material-select"]')`, 'Steel'); await sleep(200);
    await head.set(vendorSel, party); await sleep(200);
    await head.type('input[aria-label="Line 1 item name"]', name);
    await head.type('input[aria-label="Line 1 quantity"]', qty);
    await head.set(`document.querySelector('[aria-label="Line 1 unit"]')`, 'MT'); await sleep(200);
    await head.type('input[aria-label="Line 1 rate"]', rate);
    await head.set(`document.querySelector('[aria-label="Line 1 GST"]')`, '18'); await sleep(200);
    await head.type('#po-delivery-date', typedDateAhead(11)); await sleep(200);
  };
  await fillPO('vendor-1', 'TMT Steel 16mm', '2', '50000');
  // Item 6: the item suggestions open as a list under the name box, above the Quantity box rather than over it
  await head.type('input[aria-label="Line 1 item name"]', 'T'); await sleep(300);
  const suggest = await head.ev(`(() => { const list = document.querySelector('[data-testid="po-item-suggestions"]'); const qty = document.querySelector('input[aria-label="Line 1 quantity"]'); if (!list || !qty) return { list: Boolean(list), datalist: Boolean(document.querySelector('datalist')) }; const l = list.getBoundingClientRect(), q = qty.getBoundingClientRect(); return { list: true, options: list.querySelectorAll('[role=option]').length, clear: l.bottom <= q.top + 1, datalist: Boolean(document.querySelector('datalist')) }; })()`);
  await head.shot('9c-head-po-item-suggestions');
  check('item 6: the item suggestions open under the name box and do not cover the Quantity box',
    suggest.list && suggest.options > 0 && suggest.clear && !suggest.datalist, JSON.stringify(suggest));
  await head.type('input[aria-label="Line 1 item name"]', 'TMT Steel 16mm'); await sleep(200);
  await head.clickSel('[data-testid="po-party-tab-2"]'); await sleep(400);
  const po2Start = await head.ev(`({ party: document.querySelector('[data-testid="po-vendor-select"]')?.value, name: document.querySelector('input[aria-label="Line 1 item name"]')?.value, material: document.querySelector('[data-testid="po-material-select"]')?.value })`);
  // Client 15 Dec, item 8: issuing with PO 2 still empty lists everything missing at the top, marks PO 2's tab and
  // its boxes red, and opens PO 2 at the first one
  await head.clickSel('[data-testid="po-party-tab-1"]'); await sleep(300);
  await head.click('Issue 2 POs', 'button[type="submit"]'); await sleep(900);
  const missingLook = await head.ev(`(() => {
    const box = document.querySelector('[data-testid="po-missing-summary"]');
    return {
      items: box ? [...box.querySelectorAll('li')].map((li) => li.innerText.trim()) : null,
      tab2Red: document.querySelector('[data-testid="po-party-tab-2"]')?.hasAttribute('data-has-issues'),
      tab1Red: document.querySelector('[data-testid="po-party-tab-1"]')?.hasAttribute('data-has-issues'),
      onTab2: document.querySelector('[data-testid="po-party-tab-2"]')?.getAttribute('aria-selected') === 'true',
      redBoxes: document.querySelectorAll('[data-testid="po-create-form"] [data-po-invalid]').length,
      lineMsg: document.querySelector('[data-testid="po-line-missing"]')?.innerText.trim() ?? null,
    };
  })()`);
  await head.shot('9c2-head-multiple-po-missing');
  const noPOsYet = ![...fake.db.entities.values()].some((r) => r.collection === 'siteprocure_pos' && r.payload.requirement_id === 'REQ-2026-005');
  check('15 Dec, item 8: a refused Multiple PO lists every missing box at the top, marks PO 2 red and opens it, with its boxes red',
    noPOsYet && missingLook.items && missingLook.items.includes('PO 2: vendor missing') && missingLook.items.some((t) => /^PO 2, line 1: .*missing/.test(t)) &&
      missingLook.items.some((t) => /Site in-charge/.test(t)) && missingLook.tab2Red && !missingLook.tab1Red && missingLook.onTab2 && missingLook.redBoxes >= 2 && /^Line 1: enter the/.test(missingLook.lineMsg ?? ''),
    JSON.stringify(missingLook));
  await fillPO('vendor-2', 'TMT Steel 20mm', '3', '51000');
  await head.clickSel('[data-testid="po-party-tab-1"]'); await sleep(400);
  const po1Kept = await head.ev(`document.querySelector('input[aria-label="Line 1 item name"]')?.value`);
  for (const value of ['Site Incharge', '9826100099']) {
    await head.ev(`document.querySelector('form :invalid')?.focus()`);
    await head.s('Input.insertText', { text: value });
  }
  await head.shot('9d-head-multiple-po');
  const issuedTwo = await head.click('Issue 2 POs', 'button[type="submit"]'); await sleep(3000);
  const setPOs = [...fake.db.entities.values()].filter((r) => r.collection === 'siteprocure_pos' && r.payload.requirement_id === 'REQ-2026-005').map((r) => r.payload);
  const setReq = fake.db.payload('siteprocure_requirements', 'REQ-2026-005');
  check('2.1: Multiple POs for two parties: PO 2 starts empty, PO 1 keeps what was typed, one submit gives two POs',
    partyCount === '2' && po2Start?.party === '' && po2Start?.name === '' && po1Kept === 'TMT Steel 16mm' && issuedTwo &&
      setPOs.length === 2 && new Set(setPOs.map((p) => p.po_number)).size === 2 && JSON.stringify(setPOs.map((p) => p.vendor_id).sort()) === JSON.stringify(['vendor-1', 'vendor-2']) &&
      setPOs.every((p) => p.po_set_size === 2 && p.purchase_person_id === 'user-yogesh' && p.material === 'Steel') && setReq?.po_ids?.length === 2,
    JSON.stringify({ partyCount, po2Start, po1Kept, issuedTwo, pos: setPOs.map((p) => ({ n: p.po_number, v: p.vendor_id, set: `${p.po_set_index}/${p.po_set_size}`, total: p.grand_total })), poIds: setReq?.po_ids, alert: await head.alert() }));

  // ---- 5b. The advance: recorded in Payments as approved by Karan, to be paid (item 1), then paid from there ----
  await head.go('/'); await sleep(2000);
  await head.tab('Payments'); await sleep(1200);
  // Karan, 25 Dec evening: the PO in "Record advance" is found by typing, not by scrolling a long list
  await head.clickSel('[data-testid="record-advance-phone"]'); await sleep(400);
  const poSearch = '[data-testid="record-advance-po"] input';
  await head.type(poSearch, 'zzz no such po'); await sleep(200);
  const noMatch = await head.ev(`document.querySelector('[role="dialog"][aria-label="Record advance"]')?.innerText ?? ''`);
  await head.type(poSearch, headPO?.payload.po_number.toLowerCase()); await sleep(200);
  await head.shot('9d-head-record-advance-search');
  const foundPOs = await head.ev(`[...document.querySelectorAll('[data-testid="record-advance-po-list"] [role="option"]')].map((o) => o.textContent)`);
  await head.clickSel('[data-testid="record-advance-po-list"] [role="option"]'); await sleep(300);
  await head.shot('9d-head-record-advance-picked');
  const pickedPO = await head.ev(`({ box: document.querySelector('${poSearch}')?.value, form: Boolean(document.querySelector('[role="dialog"][aria-label="Record advance"] [data-testid="advance-details"]')) })`);
  check('25 Dec: Record advance finds a PO by its number, says when none matches, and opens its form once picked',
    /No PO matches/.test(noMatch) && foundPOs.length === 1 && foundPOs[0].includes(headPO?.payload.po_number) && pickedPO.box?.startsWith(headPO?.payload.po_number) && pickedPO.form,
    JSON.stringify({ noMatch, foundPOs, pickedPO }));
  // The vendor wants 10% of the PO value in advance: recorded once, naming the Director who approved it, to be paid later
  // (client 11 Dec, item 1)
  const advanceDialog = '[role="dialog"][aria-label="Record advance"]';
  await head.click('% of PO value', `${advanceDialog} label`); await sleep(200);
  await head.type(`${advanceDialog} input[data-number-field]`, '10');
  await head.set(`document.querySelector('${advanceDialog} [data-testid="director-select"]')`, 'user-karan'); await sleep(200);
  await head.click('To be paid', `${advanceDialog} button`); await sleep(200);
  await head.click('Record advance', `${advanceDialog} button[type="submit"]`); await sleep(2500);
  const advanceOf = () => [...fake.db.entities.values()].find((r) => r.collection === 'siteprocure_advance' && r.payload.po_id === headPO?.payload.id)?.payload;
  const asked = advanceOf();
  // 10% to the paisa: 10 MT at ₹57,800.50 + 18% GST is ₹6,82,045.90, so ₹68,204.59
  const paise = (n) => Math.round(n * 100) / 100;
  const tenPercent = paise((headPO?.payload.grand_total ?? 0) / 10);
  const askNote = [...fake.db.entities.values()].find((r) => r.collection === 'siteprocure_app_notifications' && r.payload.type === 'ADVANCE_APPROVED' && r.payload.entity_id === asked?.id);
  check('item 1: the advance recorded on the PO is approved by the Director named, with no approval step, and Karan is told at once',
    asked?.status === 'Approved' && asked?.recorded_at_po === true && asked?.approved_by_name === 'Karan' && asked?.amount === tenPercent &&
      askNote?.payload.targetUserIds?.includes('user-karan') && /approved by you, to be paid, entered by/.test(askNote?.payload.message ?? ''),
    JSON.stringify({ status: asked?.status, by: asked?.approved_by_name, amount: asked?.amount, tenPercent, notice: askNote?.payload.message }));
  const openPO = async (who) => {
    await who.go('/'); await sleep(2000);
    await who.tab('POs');
    await who.clickSel(`#po-card-${headPO?.payload.id}`); await sleep(800);
  };
  await openPO(owner);
  const ownerPOBadge = await owner.ev(`[...document.querySelectorAll('nav[aria-label="Primary navigation"] button')].find(b => b.textContent.includes('Orders') || b.textContent.includes('POs'))?.textContent.trim()`);
  await owner.shot('9a-director-advance-recorded');
  const ownerAdvance = await owner.ev(`({ text: document.querySelector('[data-testid="advance-${asked?.id}"]')?.innerText ?? '', approve: [...document.querySelectorAll('button')].some((b) => b.offsetParent && b.textContent.includes('Approve advance')) })`);
  check('item 1: the Director sees it on the PO as approved by Karan, to pay, with nothing to approve',
    /Approved by Karan: to pay/.test(ownerAdvance.text) && !ownerAdvance.approve, `${JSON.stringify(ownerAdvance)} | badge ${ownerPOBadge}`);
  // The approved advance waits on the purchase team's Payments tab, with a Pay button
  const advanceRow = async () =>
    head.ev(`(() => { const r = document.querySelector('[data-testid="advance-row-${advanceOf()?.id}"]'); return r ? { status: r.dataset.status, stage: r.dataset.stage, text: r.innerText } : null; })()`);
  await head.go('/'); await sleep(2000);
  await head.tab('Payments'); await sleep(1200);
  await openParties(head);
  const toPay = await advanceRow();
  await head.shot('9b-head-payments-advance-to-pay');
  check('the approved advance shows on the Payments tab, to pay there', toPay?.status === 'Approved' && /Pay advance/.test(toPay.text), JSON.stringify(toPay));
  await head.ev(`[...document.querySelector('[data-testid="advance-row-${advanceOf()?.id}"]').querySelectorAll('button')].find((b) => b.textContent.includes('Pay advance'))?.click(); true`); await sleep(500);
  await head.type('[data-testid="advance-pay-form"] input[aria-label="Bank UTR or reference"]', 'UTRADV0001');
  // Item 1, A3: the day it went may be earlier than today, never later
  await head.type('[data-testid="advance-pay-form"] input[aria-label="Date paid"]', typedDateAhead(1)); await sleep(200);
  await head.ev(`document.querySelector('[data-testid="advance-pay-form"] input[aria-label="Date paid"]')?.blur()`); await sleep(200);
  const futurePaid = await head.ev(`!document.querySelector('[data-testid="advance-pay-form"] input[aria-label="Date paid"]')?.validity.valid`);
  await head.type('[data-testid="advance-pay-form"] input[aria-label="Date paid"]', typedDateAhead(-1)); await sleep(200);
  await head.click('Record payment'); await sleep(2500);
  const paidRow = await advanceRow();
  await head.shot('9c-head-advance-paid');
  const paidPO = fake.db.payload('siteprocure_pos', headPO?.payload.id);
  // Client 11 Dec, item 1: paid before the goods came, it waits as "Advance, not yet billed", owing nothing
  check('the purchase team pays it with its UTR from Payments; it stays there as an advance not yet billed, and the PO has it as advance paid',
    advanceOf()?.status === 'Paid' && advanceOf()?.utr_reference === 'UTRADV0001' && paidPO?.advance_amount_paid === tenPercent && paidRow?.status === 'Paid' &&
      paidRow?.stage === 'unbilled' && /Advance, not yet billed/.test(paidRow.text) && /Comes off the bill/.test(paidRow.text),
    `${advanceOf()?.status} ${advanceOf()?.utr_reference} | PO advance ${paidPO?.advance_amount_paid} | row ${JSON.stringify(paidRow)} | ${await head.alert()}`);
  const yesterdayKey = (() => { const d = new Date(Date.now() - 86400000); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; })();
  check('item 1, A3: the date paid refuses tomorrow and keeps an earlier day', futurePaid && advanceOf()?.paid_on === yesterdayKey,
    JSON.stringify({ futurePaid, paidOn: advanceOf()?.paid_on, yesterdayKey }));

  // ---- 6. No challan: the site receives it against the PO, and the purchase team is asked for the invoice ----
  const poId = headPO?.payload.id;
  const poNumber = headPO?.payload.po_number;
  const site = await phone('engineer-site');
  await site.go('/login');
  await site.signIn('9826100099', 'Site Engineer', '5820'); // changed in step 1
  await sleep(3000);
  await site.tab('Requests');
  await site.click('New request'); await sleep(1200);
  const widerField = await site.ev(`(() => { const el = document.getElementById('requirement-date'); return el && { min: el.dataset.min ?? '', max: el.dataset.max, hint: el.closest('div:has(> label)')?.innerText }; })()`);
  await site.shot('9b-site-requirement-date');
  // Only the Director back-dates, even with the switch on (Karan, 7 Dec): the engineer's phone keeps this month
  check("with the Director's switch on, the engineer's phone still allows only this month up to today (only the Director back-dates)",
    widerField && widerField.min === `${todayKey().slice(0, 7)}-01` && widerField.max === todayKey(), JSON.stringify(widerField));
  await site.go('/'); await sleep(1500);
  const receiveNote = [...fake.db.entities.values()].find((r) => r.collection === 'siteprocure_app_notifications' && r.payload.type === 'RECEIVE_AT_SITE' && r.payload.entity_id === poId);
  check('the site engineer is told to receive it at site', receiveNote?.payload.targetRoles?.includes('site_engineer'), receiveNote?.payload.title ?? `notices in the database: ${[...fake.db.entities.values()].filter((r) => r.collection === 'siteprocure_app_notifications').map((r) => r.payload.type).join(', ')}`);
  // Tapping the notice opens the GRN tab with that PO brought into view
  await site.go('/'); await sleep(2500);
  await site.clickSel('button[aria-label^="Notifications"]'); await sleep(600);
  const receiveTapped = await site.ev(`(() => { const el = [...document.querySelectorAll('div.cursor-pointer')].find(e => e.offsetParent && e.textContent.trim().startsWith('Receive at site: ' + ${JSON.stringify(poNumber)})); el?.click(); return !!el; })()`);
  await sleep(1500);
  const receiveFocused = await site.ev(`document.getElementById(${JSON.stringify('receive-item-' + poId)})?.getAttribute('aria-current') === 'true'`);
  await site.shot('9c-site-receive-focused');
  check('tapping "Receive at site" opens the GRN tab on that PO', receiveTapped && receiveFocused, `${receiveTapped} ${receiveFocused}`);
  const grnBadge = await site.ev(`[...document.querySelectorAll('nav[aria-label="Primary navigation"] button')].find(b => b.textContent.includes('GRN'))?.textContent.trim()`);
  check('the GRN tab shows it waiting', /GRN\D*1|1\D*GRN/.test(grnBadge ?? ''), grnBadge);
  await site.tab('GRN');
  const listed = await site.ev(`document.querySelector('section[aria-label="POs to receive at site"]')?.innerText.includes(${JSON.stringify(poNumber)}) ?? false`);
  check('the GRN tab lists the PO under "POs to receive at site"', listed);
  // Client 11 Dec, item 8: a PO without a challan is "Verify & receive", and the site can refuse the delivery with a
  // reason, as it can a challan: nothing is received, and the purchase person is told
  await site.click('Verify & receive');
  await sleep(1000);
  const verifyHeading = await site.ev(`[...document.querySelectorAll('h3')].some((h) => h.offsetParent && h.textContent.trim() === ${JSON.stringify('Verify & receive ' + poNumber)})`);
  await site.type('input[id^="direct-vehicle-"]', 'CG07LY4441');
  await site.click('Reject delivery'); await sleep(500);
  await site.click('Confirm rejection'); await sleep(500);
  const rejectNeedsReason = /Enter the reason for rejecting this delivery/.test(await site.ev('document.body.innerText'));
  await site.type('input[id^="reject-direct-"]', 'Wet bags, cement set hard');
  await site.shot('9b2-site-reject-delivery');
  await site.click('Confirm rejection');
  await sleep(2500);
  const poRefused = fake.db.payload('siteprocure_pos', poId);
  const refusedNotice = [...fake.db.entities.values()].find((r) => r.collection === 'siteprocure_app_notifications' && r.payload.title === `Delivery rejected: ${poNumber}`);
  const refusedLine = await site.ev(`document.querySelector('[data-testid="delivery-rejected-${poId}"]')?.innerText ?? ''`);
  await site.shot('9b3-site-delivery-rejected');
  check('item 8: "Verify & receive" can reject the delivery with a reason; nothing is received, the PO stays open and the purchase team is told',
    verifyHeading && rejectNeedsReason && poRefused?.status === 'Issued' && poRefused?.delivery_rejections?.length === 1 &&
      poRefused.delivery_rejections[0].reason === 'Wet bags, cement set hard' && poRefused.delivery_rejections[0].vehicle_number === 'CG-07-LY-4441' &&
      ![...fake.db.entities.values()].some((r) => r.collection === 'siteprocure_grns' && r.payload.po_id === poId) &&
      Boolean(refusedNotice) && /Wet bags, cement set hard/.test(refusedLine),
    JSON.stringify({ verifyHeading, rejectNeedsReason, status: poRefused?.status, refusals: poRefused?.delivery_rejections, notice: refusedNotice?.payload.title, refusedLine, alert: await site.alert() }));
  await site.click('Verify & receive');
  await sleep(1000);
  // Client 11 Dec, item 5: the quantity and vehicle boxes start empty, and the engineer types them
  const directStart = await site.ev(`[...document.querySelectorAll('input[id^="direct-received-"], input[id^="direct-vehicle-"]')].filter((e) => e.offsetParent).map((e) => e.value)`);
  for (const it of fake.db.payload('siteprocure_pos', poId)?.items ?? []) {
    await site.type(`input[aria-label=${JSON.stringify('Received quantity for ' + it.item_name)}]`, String(it.quantity));
  }
  await site.type('input[id^="direct-vehicle-"]', 'CG07LY4441');
  const photo = path.join(OUT, 'site-photo.png');
  fs.writeFileSync(photo, Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAEAAAABACAIAAAAlC+aJAAAAQklEQVR42u3PMQ0AAAgDoPWPpB0ZQ3wIFBLqOgqICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAh8XwUrAAEEFTZ+AAAAAElFTkSuQmCC', 'base64'));
  await site.s('DOM.enable');
  for (let i = 0; i < 3; i++) {
    const { root } = await site.s('DOM.getDocument', { depth: -1 });
    const { nodeId } = await site.s('DOM.querySelector', { nodeId: root.nodeId, selector: 'input[type=file][accept="image/*"]' });
    if (nodeId) await site.s('DOM.setFileInputFiles', { nodeId, files: [photo] });
    for (let t = 0; t < 15; t++) { await sleep(400); if (!/Compressing/.test(await site.ev('document.body.innerText'))) break; }
  }
  // Item 4: each receipt photo shows whole, and a tap opens it full screen before the receipt is saved
  await site.clickSel('[data-testid="receipt-photo-preview"]'); await sleep(600);
  const photoPreview = await site.ev(`({ open: document.body.innerText.includes('Receipt photo 1 of 3'), fit: getComputedStyle(document.querySelector('[data-testid="receipt-photo-preview"] img')).objectFit })`);
  await site.shot('9e-site-receipt-photo-full-screen');
  await site.s('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 }); await sleep(600);
  const previewClosed = await site.ev(`!document.body.innerText.includes('Receipt photo 1 of 3')`);
  check('item 4: a receipt photo shows whole, and opens full screen before receiving', photoPreview.open && photoPreview.fit === 'contain' && previewClosed,
    JSON.stringify({ ...photoPreview, previewClosed }));
  await site.ev(`document.querySelector('[data-testid="receipt-documents"]')?.scrollIntoView({ block: 'center' })`);
  await site.shot('9d-site-receipt-pdf');
  await site.click('Mark as received');
  await sleep(3500);
  await site.shot('10-site-received-direct');
  const grns = [...fake.db.entities.values()].filter((r) => r.collection === 'siteprocure_grns' && r.payload.po_id === poId);
  const poAfter = fake.db.payload('siteprocure_pos', poId);
  const pay = [...fake.db.entities.values()].find((r) => r.collection === 'siteprocure_payments' && r.payload.po_id === poId);
  check('the receipt reaches the database: GRN without a challan, PO Received, payment task raised',
    grns.length === 1 && !grns[0].payload.challan_id && poAfter?.status === 'Received' && pay?.payload.status === 'Pending',
    `${grns.map((g) => g.payload.id)} | PO ${poAfter?.status} | ${pay?.payload.id} ${pay?.payload.status} | ${await site.alert()}`);
  check('item 5: the receipt\'s quantity and vehicle start empty, and the vehicle typed CG07LY4441 is kept as CG-07-LY-4441',
    directStart.length >= 2 && directStart.every((v) => v === '') && grns[0]?.payload.vehicle_number === 'CG-07-LY-4441',
    JSON.stringify({ directStart, vehicle: grns[0]?.payload.vehicle_number }));
  // The three photos go up as one PDF of three pages (kept inline when the test has no storage bucket)
  const docFile = grns[0]?.payload.documents_file ?? '';
  const pdfText = docFile.startsWith('data:application/pdf;base64,') ? Buffer.from(docFile.split(',')[1], 'base64').toString('latin1') : '';
  const pdfPages = (pdfText.match(/\/Type \/Page\b/g) ?? []).length;
  check('the receipt\'s photos are joined on the phone into one PDF, a page each',
    grns[0]?.payload.receipt_proof === 'one_file' && (pdfText ? pdfText.startsWith('%PDF') && pdfPages === 3 : /^\/api\/files\//.test(docFile)),
    `${grns[0]?.payload.receipt_proof} ${docFile.slice(0, 40)} pages=${pdfPages}`);
  check('the payment raised on the engineer\'s phone is numbered after another site\'s it cannot see', /^PAY-2026-0151-/.test(pay?.payload.id ?? ''), pay?.payload.id);

  // The Director is told the invoice is due, and their home lists the receipt under "Invoices not uploaded"
  const invoiceDueNote = [...fake.db.entities.values()].find((r) => r.collection === 'siteprocure_app_notifications' && r.payload.title === `Invoice due: ${poNumber}`);
  check('the Director is told the invoice is now due', JSON.stringify(invoiceDueNote?.payload.targetRoles ?? invoiceDueNote?.payload.target_roles ?? '').includes('director'), JSON.stringify(invoiceDueNote?.payload ?? null).slice(0, 200));
  await owner.go('/');
  await sleep(2500);
  await owner.ev(`document.querySelector('[data-testid="pending-work"]')?.scrollIntoView({ block: 'start' }); true`); await sleep(400);
  await owner.shot('10b-director-pending-work');
  const pendingText = await owner.ev(`document.querySelector('[data-testid="pending-invoices"]')?.innerText ?? ''`);
  const pendingOpened = await owner.ev(`(() => { const b = [...document.querySelectorAll('[data-testid="pending-invoices"] button')].find(e => e.textContent.includes(${JSON.stringify(poNumber)})); b?.click(); return !!b; })()`);
  await sleep(1500);
  const ownerChosen = await owner.ev(`document.querySelector('[data-testid="invoice-po"]')?.dataset.poId ?? ''`);
  check('the Director\'s home lists the receipt under "Invoices not uploaded", and it opens that PO\'s invoice upload',
    pendingText.includes(poNumber) && pendingOpened && ownerChosen === poId, JSON.stringify({ pendingText: pendingText.replace(/\s+/g, ' ').slice(0, 160), pendingOpened, ownerChosen }));

  // The Purchase Head opens the app: the bell has "Upload invoice", which opens the upload for that PO
  await head.go('/');
  await sleep(2500);
  await head.clickSel('button[aria-label^="Notifications"]');
  await sleep(600);
  // The notice in the bell's list (the same notice may also be on screen as a toast, which is not the list)
  const tapped = await head.ev(`(() => { const el = [...document.querySelectorAll('div.cursor-pointer')].find(e => e.offsetParent && e.textContent.trim().startsWith('Upload invoice: ' + ${JSON.stringify(poNumber)})); el?.click(); return !!el; })()`);
  await sleep(2000);
  await head.shot('11-head-invoice-tab');
  const chosen = await head.ev(`document.querySelector('[data-testid="invoice-po"]')?.dataset.poId ?? ''`);
  const highlighted = await head.ev(`[...document.querySelectorAll('[data-invoice-po=${JSON.stringify(poId)}][aria-pressed="true"]')].some((e) => e.offsetParent)`);
  const queueText = await head.ev(`document.querySelector('section[aria-labelledby="invoice-queue-heading"]')?.innerText ?? ''`);
  check('the Purchase Head\'s "Upload invoice" opens the invoice upload with that PO chosen and highlighted in the list', tapped && chosen === poId && highlighted, `${tapped} ${chosen} ${highlighted}`);
  check('the list of POs waiting for an invoice shows it with what arrived', queueText.includes(poNumber) && /MT/.test(queueText), queueText.replace(/\s+/g, ' ').slice(0, 200));

  // The same list on a desktop screen is a table; the chosen PO is highlighted there too
  await head.s('Emulation.setDeviceMetricsOverride', { width: 1366, height: 900, deviceScaleFactor: 1, mobile: false });
  await sleep(800);
  await head.ev(`document.querySelector('section[aria-labelledby="invoice-queue-heading"]')?.scrollIntoView({ block: 'start' }); true`);
  await sleep(500);
  await head.shot('11b-head-invoice-tab-desktop');
  const deskRow = await head.ev(`(() => { const tr = [...document.querySelectorAll('tr[data-invoice-po=${JSON.stringify(poId)}]')].find((e) => e.offsetParent); return tr ? { cells: tr.cells.length, picked: tr.querySelector('button[aria-pressed="true"]') !== null } : null; })()`);
  check('on a desktop screen the list is a table with every column, the chosen PO highlighted', deskRow?.cells === 9 && deskRow?.picked, JSON.stringify(deskRow));
  // Changes.pdf 7.1: a creditor-owner filter on the list, with CSV and PDF exports; picking the vendor's owner keeps the PO
  const ownerFilter = await head.ev(`(() => { const sel = document.querySelector('[data-testid="invoice-queue-owner"]'); return sel ? { options: [...sel.options].map((o) => o.value), pdf: Boolean(document.querySelector('[data-testid="invoice-queue-pdf"]')) } : null; })()`);
  const ownerPick = ownerFilter?.options.find((v) => v !== 'all');
  if (ownerPick) await head.set(`document.querySelector('[data-testid="invoice-queue-owner"]')`, ownerPick);
  await sleep(400);
  const keptByOwner = await head.ev(`[...document.querySelectorAll('tr[data-invoice-po=${JSON.stringify(poId)}]')].some((e) => e.offsetParent)`);
  await head.set(`document.querySelector('[data-testid="invoice-queue-owner"]')`, 'all');
  check('the invoice list has a creditor-owner filter and a PDF export; the PO stays under its vendor\'s owner',
    Boolean(ownerFilter?.pdf) && Boolean(ownerPick) && keptByOwner, JSON.stringify({ ownerFilter, ownerPick, keptByOwner }));
  await head.s('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
  await sleep(800);

  // ---- 7. The invoice moves it to payment and makes the vendor a creditor; both screens agree at each step ----
  /** The Director's two figures: the owner dashboard's "owed to creditors" and the Payments screen's balance. */
  let lastAwaitingInvoice = 0;
  const creditors = async () => {
    await owner.go('/');
    await sleep(2500);
    const dashboard = Number(await owner.ev(`[...document.querySelectorAll('[data-testid="creditors-total"]')].find((e) => e.offsetParent)?.dataset.value ?? NaN`));
    lastAwaitingInvoice = Number(await owner.ev(`document.querySelector('[data-testid="awaiting-invoice"]')?.dataset.count ?? 0`));
    await owner.tab('Payments');
    await sleep(1000);
    await openParties(owner);
    const payments = Number(await owner.ev(`[...document.querySelectorAll('[data-testid="creditors-total"]')].find((e) => e.offsetParent)?.dataset.value ?? NaN`));
    return { dashboard, payments };
  };
  const payId = pay?.payload.id;
  const lotValue = pay?.payload.amount_to_pay ?? 0; // what is left to pay on the lot once the advance is off
  const lotBilled = paise(lotValue + (pay?.payload.advance_adjusted ?? 0)); // the vendor bills the whole lot
  check('the advance comes off the payment task the receipt raised', (pay?.payload.advance_adjusted ?? 0) === tenPercent, `${pay?.payload.advance_adjusted} vs ${tenPercent}`);
  const afterGrn = await creditors();
  // No vendor invoice yet: the lot waits on the Invoice tab, and is not on Payments
  const notOnPayments = await owner.ev(`!document.getElementById(${JSON.stringify('payment-row-' + payId)})`);
  check('after the receipt, both screens show the same amount owed, and the lot is not on Payments until its invoice',
    afterGrn.dashboard === afterGrn.payments && lotValue > 0 && notOnPayments, JSON.stringify({ ...afterGrn, lotValue, notOnPayments }));
  const awaitingAfterGrn = lastAwaitingInvoice;
  const dueAtReceipt = [...fake.db.entities.values()].filter((r) => r.collection === 'siteprocure_app_notifications' && r.payload.entity_id === payId && ['PAYMENT_DUE', 'INVOICE_LOGGED'].includes(r.payload.type));
  check('the receipt asks nobody to approve or pay yet; the owner dashboard shows it as received, awaiting invoice',
    dueAtReceipt.length === 0 && awaitingAfterGrn > 0, JSON.stringify({ notices: dueAtReceipt.map((r) => r.payload.type), awaitingAfterGrn }));

  // Item 5: the invoice amount starts empty; the vendor's figure is typed
  const amountField = await head.ev(`document.querySelector('#invoice-form [data-testid="invoice-amount"]')?.value ?? null`);
  // Changes.pdf 5.2: PO amount | Invoice amount | Difference. A lower amount asks for the reason; back to the PO
  // amount, it is not asked
  const diffBox = () => head.ev(`({ po: Number(document.querySelector('#invoice-form [data-testid="invoice-po-amount"]')?.dataset.value), diff: Number(document.querySelector('#invoice-form [data-testid="invoice-difference-value"]')?.dataset.value), text: document.querySelector('#invoice-form [data-testid="invoice-difference-value"]')?.textContent.trim(), reason: Boolean(document.querySelector('#invoice-form [data-testid="invoice-difference-reason"]')) })`);
  const atPOAmount = await diffBox();
  await head.type('#invoice-form [data-testid="invoice-amount"]', String(paise(lotBilled - 3000)));
  await sleep(300);
  const lower = await diffBox();
  await head.ev(`document.querySelector('#invoice-form [data-testid="invoice-difference"]')?.scrollIntoView({ block: 'center' }); true`); await sleep(300);
  await head.shot('11b-head-invoice-difference-reason');
  await head.type('#invoice-form [data-testid="invoice-amount"]', String(lotBilled));
  await sleep(300);
  const back = await diffBox();
  // Client 11 Dec, item 1: the advance on this bill comes off with its number, and the net payable shows
  const advanceOnBill = await head.ev(`(() => { const box = document.querySelector('#invoice-form [data-testid="invoice-advance"]'); return box && { text: box.innerText, advance: Number(box.querySelector('[data-testid="invoice-advance-amount"]')?.dataset.value), net: Number(box.querySelector('[data-testid="invoice-net-payable"]')?.dataset.value) }; })()`);
  await head.ev(`document.querySelector('#invoice-form [data-testid="invoice-advance"]')?.scrollIntoView({ block: 'center' }); true`); await sleep(300);
  await head.shot('11b2-head-invoice-advance-net');
  check('item 1: the invoice screen shows the advance paid on this PO with its number, and the net payable',
    advanceOnBill?.advance === tenPercent && advanceOnBill?.text.includes(advanceOf()?.id ?? '?') && advanceOnBill?.net === lotValue,
    JSON.stringify({ advanceOnBill, tenPercent, lotValue, id: advanceOf()?.id }));
  check('5.2 and item 5: the invoice form shows the PO amount, no difference until an amount is typed, and asks the reason only when they differ',
    atPOAmount.po === lotBilled && atPOAmount.text === '—' && !atPOAmount.reason && lower.diff === -3000 && lower.reason && back.diff === 0 && !back.reason,
    JSON.stringify({ atPOAmount, lower, back, lotBilled }));
  await head.type('#invoice-form input[placeholder^="e.g."]', 'TV/2026/0042');
  // The deliveries waiting for an invoice are listed, ticked: the invoice covers them as one payment
  await head.ev(`document.querySelector('#invoice-form [data-testid="invoice-deliveries"]')?.scrollIntoView({ block: 'center' }); true`); await sleep(400);
  await head.shot('11c-head-invoice-deliveries');
  const deliveries = await head.ev(`[...document.querySelectorAll('#invoice-form [data-testid="invoice-deliveries"] input[type=checkbox]')].map((c) => c.checked)`);
  const invoiceScan = path.join(OUT, 'invoice-scan.png');
  fs.copyFileSync(photo, invoiceScan);
  {
    const { root } = await head.s('DOM.getDocument', { depth: -1 });
    const { nodeId } = await head.s('DOM.querySelector', { nodeId: root.nodeId, selector: '#invoice-form input[type=file]' });
    if (nodeId) await head.s('DOM.setFileInputFiles', { nodeId, files: [invoiceScan] });
  }
  for (let t = 0; t < 25; t++) { await sleep(400); if (await head.ev(`document.querySelector('#invoice-form')?.innerText.includes('invoice-scan') ?? false`)) break; }
  await head.ev(`document.getElementById('invoice-form').requestSubmit(); true`);
  await sleep(3500);
  await head.shot('12-head-invoice-uploaded');
  const inv = [...fake.db.entities.values()].find((r) => r.collection === 'siteprocure_invoices' && r.payload.po_id === poId);
  const billed = fake.db.payload('siteprocure_payments', payId);
  check('the invoice form lists the delivery waiting for it, ticked, and the invoice records it',
    JSON.stringify(deliveries) === '[true]' && JSON.stringify(inv?.payload.grn_ids ?? []) === JSON.stringify(billed?.grn_ids ?? ['?']), JSON.stringify({ deliveries, invoiceGrns: inv?.payload.grn_ids, taskGrns: billed?.grn_ids }));
  check('the invoice amount starts empty, and the amount typed is recorded and bills the payment task',
    Boolean(inv) && amountField === '' && inv?.payload.amount === lotBilled && billed?.bill_amount === lotBilled, `${inv?.payload.invoice_number} | field ${amountField} vs ${lotBilled} | bill ${billed?.bill_amount} | ${await head.alert()}`);
  const notesFor = (type) => [...fake.db.entities.values()].filter((r) => r.collection === 'siteprocure_app_notifications' && r.payload.type === type && r.payload.entity_id === payId).map((r) => r.payload);
  const ready = notesFor('PAYMENT_READY');
  const approve = notesFor('INVOICE_LOGGED');
  check('the purchase team is told it is ready to pay, and the Director to approve it, both pointing at that payment',
    ready.some((n) => n.targetRoles?.includes('purchase_head')) && ready.some((n) => n.targetRoles?.includes('purchaser')) && approve.some((n) => n.targetRoles?.includes('director')),
    JSON.stringify({ ready: ready.map((n) => n.targetRoles), approve: approve.map((n) => n.targetRoles) }));
  const afterInvoice = await creditors();
  check('the invoice makes the vendor a creditor: what is owed rises by the bill less the advance, the same on both screens',
    afterInvoice.dashboard === afterInvoice.payments && paise(afterInvoice.dashboard - afterGrn.dashboard) === lotValue, JSON.stringify({ before: afterGrn, after: afterInvoice, lotValue }));
  // Client 11 Dec, item 1: one row per bill. The advance sits in the bill's Advance column, and has no row of its own.
  const billColumns = await owner.ev(`(() => { const n = (id) => Number(document.querySelector('[data-testid="' + id + '"]')?.dataset.value); return { bill: Boolean(document.getElementById(${JSON.stringify('payment-row-' + payId)})), advance: n('row-advance-${payId}'), credit: n('row-credit-${payId}'), paid: n('row-paid-${payId}'), advanceRow: Boolean(document.querySelector('[data-testid="advance-row-${advanceOf()?.id}"]')) }; })()`);
  check("item 1: once billed, the advance shows in the bill row's Advance column and has no row of its own",
    billColumns.bill && billColumns.advance === tenPercent && billColumns.credit === 0 && billColumns.paid === 0 && !billColumns.advanceRow, JSON.stringify({ billColumns, tenPercent }));
  check('once invoiced, the PO leaves the owner\'s "awaiting invoice" figure',
    lastAwaitingInvoice === awaitingAfterGrn - 1, JSON.stringify({ before: awaitingAfterGrn, after: lastAwaitingInvoice }));

  // A period long before this bill: the Payments list still shows it, with its age, because it is still owed
  await owner.go('/?from=2020-01-01&to=2020-01-31');
  await owner.tab('Payments');
  await sleep(1000);
  // Client 11 Dec, item 3: the list is one row per party; with more than one, their bills stay shut until tapped
  const partyView = await owner.ev(`(() => {
    const parties = [...document.querySelectorAll('[data-testid^="party-row-"]')];
    const balances = parties.map((r) => Number(r.querySelector('[data-testid^="party-balance-"]')?.dataset.value ?? NaN));
    return { parties: parties.length, open: parties.filter((r) => r.querySelector('[aria-expanded="true"]')).length, billRows: document.querySelectorAll('[id^="payment-row-"]').length,
      sum: Math.round(balances.reduce((a, b) => a + b, 0) * 100) / 100, total: Number(document.querySelector('[data-testid="ledger-total-balance"]')?.dataset.value ?? NaN),
      label: document.querySelector('[data-testid="ledger-total"] td')?.textContent ?? '', partyPdf: Boolean(document.querySelector('[data-testid="party-pdf-bills"]')) };
  })()`);
  await owner.shot('12a-owner-payments-by-party');
  await openParties(owner);
  const partyOpened = await owner.ev(`document.querySelectorAll('[id^="payment-row-"]').length`);
  // The same on a desktop screen: the party row's columns line up with its bills' (Purchase | Advance | Credit note | Paid | Balance O/S)
  await owner.s('Emulation.setDeviceMetricsOverride', { width: 1366, height: 900, deviceScaleFactor: 1, mobile: false });
  await sleep(800);
  await owner.ev(`document.querySelector('[data-testid^="party-row-"]')?.scrollIntoView({ block: 'center' }); true`);
  await sleep(400);
  await owner.shot('12a2-owner-payments-by-party-desktop');
  await owner.s('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
  await sleep(600);
  check('item 3: Payments lists one row per party, adding up to the Total row; a tap opens its bills',
    partyView.parties > 0 && partyView.sum === partyView.total && /Total, \d+ part(y|ies)/.test(partyView.label) &&
      (partyView.parties === 1 ? partyView.billRows > 0 : partyView.billRows === 0 && partyView.open === 0) && partyOpened > 0,
    JSON.stringify({ ...partyView, partyOpened }));
  const oldPeriodRow = await owner.ev(`(() => { const r = document.getElementById(${JSON.stringify('payment-row-' + payId)}); return r ? { age: r.querySelector('[data-testid="payment-age"]')?.textContent ?? '', total: Number([...document.querySelectorAll('[data-testid="creditors-total"]')].find((e) => e.offsetParent)?.dataset.value ?? NaN) } : null; })()`);
  await owner.shot('12b-owner-payments-old-period');
  check('an unpaid bill stays on the Payments list in any period, with its age, and the total does not change',
    Boolean(oldPeriodRow) && /^(Today|\d+ days?)$/.test(oldPeriodRow.age) && oldPeriodRow.total === afterInvoice.payments, JSON.stringify(oldPeriodRow));
  // Changes.pdf 6.3: a Total row under the list, its balance the same as the tile (no advance is left to pay here)
  const totalRow = await owner.ev(`(() => { const t = document.querySelector('[data-testid="ledger-total"]'); return t ? { balance: Number(t.querySelector('[data-testid="ledger-total-balance"]')?.dataset.value), bill: Number(t.querySelector('[data-testid="ledger-total-bill"]')?.dataset.value), text: t.innerText } : null; })()`);
  check('the Payments list ends with a Total row whose balance is the amount owed on the tile',
    totalRow?.balance === afterInvoice.payments && totalRow.bill >= lotBilled && /Total/.test(totalRow.text), JSON.stringify({ totalRow, tile: afterInvoice.payments }));

  // Changes.pdf 7.2: the Creditors tab has the Payments filters and a Total row equal to what is owed; the bill is
  // awaiting the Director's approval, so it shows under "Pending approval" and not under "Approved"
  await owner.go('/');
  await sleep(2500);
  await owner.ev(`[...document.querySelectorAll('button[role="tab"]')].find((b) => b.offsetParent && b.textContent.trim() === 'Creditors')?.click(); true`);
  await sleep(1200);
  const creditorTotal = () => owner.ev(`Number(document.querySelector('[data-testid="creditors-total-balance"]')?.dataset.value ?? 0)`);
  const statusSelect = `[...document.querySelectorAll('[data-testid="creditor-filters"] select')][2]`;
  const creditorsTab = await owner.ev(`({ filters: document.querySelectorAll('[data-testid="creditor-filters"] select').length, pdf: Boolean(document.querySelector('[data-testid="creditors-pdf"]')) })`);
  const creditorsAll = await creditorTotal();
  await owner.shot('12d-owner-creditors-filters');
  await owner.set(statusSelect, 'Pending'); await sleep(500);
  const creditorsPending = await creditorTotal();
  const pendingNote = await owner.ev(`document.querySelector('[data-testid="creditors-filter-note"]')?.textContent ?? ''`);
  await owner.set(statusSelect, 'Approved'); await sleep(500);
  const creditorsApproved = await creditorTotal();
  await owner.set(statusSelect, 'all'); await sleep(300);
  check('the Creditors tab has vendor, creditor-owner and status filters, a PDF export, and a Total row equal to what is owed',
    creditorsTab.filters === 3 && creditorsTab.pdf && creditorsAll === afterInvoice.dashboard && creditorsPending === creditorsAll && creditorsApproved === 0 && /matches your filters/.test(pendingNote),
    JSON.stringify({ ...creditorsTab, creditorsAll, creditorsPending, creditorsApproved, pendingNote, owed: afterInvoice.dashboard }));

  // The same long-ago period on the dashboard: "All purchases" keeps to the period, and lists this purchase, which is
  // still open, once the open ones from other dates are ticked (Karan, 23 Dec)
  await owner.go('/?from=2020-01-01&to=2020-01-31');
  await owner.ev(`[...document.querySelectorAll('button[role="tab"]')].find((b) => b.offsetParent && b.textContent.trim().startsWith('All'))?.click(); true`);
  await sleep(1000);
  const inOldPeriod = await owner.ev(`[...document.querySelectorAll('li > button')].some((e) => e.offsetParent && e.textContent.includes(${JSON.stringify(poNumber)}))`);
  await owner.ev(`document.querySelector('[data-testid="purchases-show-open"]')?.click(); true`); await sleep(500);
  const openInOldPeriod = await owner.ev(`[...document.querySelectorAll('li > button')].some((e) => e.offsetParent && e.textContent.includes(${JSON.stringify(poNumber)}))`);
  await owner.shot('12c-owner-purchases-old-period');
  check('23 Dec: "All purchases" keeps to the period, and shows an open purchase from other dates when asked', inOldPeriod === false && openInOldPeriod === true, JSON.stringify({ inOldPeriod, openInOldPeriod }));

  // The head logged the invoice, so is not told "Ready to pay" for it (QA 1313: nobody is told what they just did);
  // where tapping that notice goes is checked in the unit tests. The head opens the payment from the Payments tab.
  await head.go('/');
  await sleep(2500);
  await head.clickSel('button[aria-label^="Notifications"]');
  await sleep(600);
  const readyShown = await head.ev(`[...document.querySelectorAll('div.cursor-pointer')].some(e => e.offsetParent && e.textContent.trim().startsWith('Ready to pay: ' + ${JSON.stringify(poNumber)}))`);
  check('QA 1313: the head who logged the invoice is not told "Ready to pay" for it', readyShown === false, String(readyShown));
  await head.go('/'); await sleep(2500);
  await head.tab('Payments'); await sleep(1000);
  await openParties(head);
  const headListed = await head.ev(`!!document.getElementById(${JSON.stringify('payment-row-' + payId)})`);
  await head.shot('13-head-payment-listed');
  const adviceButton = await head.ev(`[...document.querySelectorAll('button')].some((b) => b.offsetParent && /Payment Advice PDF/.test(b.textContent))`);
  check("the payment is on the head's Payments tab", headListed === true, String(headListed));
  check('the opened payment row has no "Payment Advice PDF" button (Changes.pdf 6.4)', adviceButton === false, String(adviceButton));
  // Until the Director approves the bill, the purchase team sees it waiting, with no Release Pay
  const rowAction = (who) => who.ev(`(() => { const r = document.getElementById(${JSON.stringify('payment-row-' + payId)}); return r ? { waiting: !!r.querySelector('[data-testid="awaiting-approval"]'), approve: !!r.querySelector('[data-testid="approve-payment"]'), release: [...r.querySelectorAll('button')].some((b) => b.textContent.includes('Release Pay')) } : null; })()`);
  const beforeApproval = await rowAction(head);
  check('before the Director approves the bill, the purchase team sees "Awaiting approval" and no Release Pay',
    beforeApproval?.waiting && !beforeApproval.release && !beforeApproval.approve, JSON.stringify(beforeApproval));
  // The Director approves it from the same row on their Payments tab
  await owner.go('/'); await sleep(2500);
  await owner.tab('Payments'); await sleep(1000);
  await openParties(owner);
  const ownerRow = await rowAction(owner);
  await owner.ev(`document.getElementById(${JSON.stringify('payment-row-' + payId)})?.querySelector('[data-testid="approve-payment"]')?.click(); true`);
  await sleep(2500);
  await owner.shot('13a-director-approves-bill');
  const approvedPay = fake.db.payload('siteprocure_payments', payId);
  check('the Director approves the bill on the Payments tab', ownerRow?.approve && !ownerRow.release && approvedPay?.status === 'Approved' && approvedPay?.approved_by === 'Karan',
    JSON.stringify({ ownerRow, status: approvedPay?.status, by: approvedPay?.approved_by }));
  // Karan, 26 Dec evening: Approve goes straight on to Release Pay
  const onToPay = await owner.ev(`[...document.querySelectorAll('h3')].some((h) => h.offsetParent && h.textContent.includes('Final Pre-Payment Checklist'))`);
  check('Karan 26 Dec evening: Approve opens Release Pay on the same bill', onToPay === true, String(onToPay));
  await head.go('/'); await sleep(2500);
  await head.tab('Payments'); await sleep(1200);
  await openParties(head);
  const afterApproval = await rowAction(head);
  check('once approved, the purchase team gets Release Pay', afterApproval?.release && !afterApproval.waiting, JSON.stringify(afterApproval));
  await head.ev(`[...document.getElementById(${JSON.stringify('payment-row-' + payId)}).querySelectorAll('button')].find((b) => b.textContent.includes('Release Pay'))?.click(); true`);
  await sleep(1200);
  const gate = await head.ev(`(() => { const shown = (t) => [...document.querySelectorAll('h3')].some((h) => h.offsetParent && h.textContent.includes(t)); return { checklist: shown('Final Pre-Payment Checklist'), form: shown('Release Vendor Disbursal') }; })()`);
  check('Release Pay shows the checklist alone; the payment form waits for it', gate.checklist && !gate.form, JSON.stringify(gate));
  const checklistText = await head.ev(`[...document.querySelectorAll('.fixed')].map((m) => m.innerText).find((t) => t.includes('Final Pre-Payment Checklist')) ?? ''`);
  check('the checklist names the requirement approval, not a "Director Approval"', checklistText.includes('2. Requirement Approved') && !/Commercial & Director|Approved by Director/.test(checklistText), checklistText.match(/2\. [^\n]*/)?.[0]);
  await head.click('Proceed to Payment Release');
  await sleep(800);
  const payFormOpened = await head.ev(`[...document.querySelectorAll('h3')].some((h) => h.offsetParent && h.textContent.includes('Release Vendor Disbursal'))`);
  check('"Proceed to Payment Release" opens the payment form', payFormOpened);
  await head.type('input[placeholder="e.g. UTR number"]', 'HDFCR52026120400001');
  await head.click('Confirm Disbursal');
  await sleep(3500);
  await head.shot('14-head-paid');
  const paidPay = fake.db.payload('siteprocure_payments', payId);
  check('the payment is recorded as paid', paidPay?.status === 'Paid' && paidPay?.amount_paid === lotValue, `${paidPay?.status} ${paidPay?.amount_paid} | ${await head.alert()}`);
  const afterPayment = await creditors();
  check('after the payment, both screens drop by exactly what was paid', afterPayment.dashboard === afterPayment.payments && paise(afterInvoice.dashboard - afterPayment.dashboard) === lotValue,
    JSON.stringify({ before: afterInvoice.dashboard, after: afterPayment, lotValue }));

  // Client 11 Dec, item 11: the vendor's credit note on the bill. The bill is paid in full, so nothing is left to take
  // off it: all of it is owed back, on the row and on the Creditors tab. The Director is told, and deletes it.
  await head.go('/'); await sleep(2500);
  await head.tab('Payments'); await sleep(1200);
  await openParties(head);
  await head.ev(`document.getElementById(${JSON.stringify('payment-row-' + payId)})?.click(); true`); await sleep(500);
  const cnButton = await head.clickSel(`[data-testid="upload-credit-note-${payId}"]`); await sleep(600);
  const cnForm = '[data-testid="credit-note-form"]';
  await head.type(`${cnForm} input[aria-label="Credit note number"]`, 'CN/E2E/1');
  await head.type(`${cnForm} input[aria-label="Credit note date"]`, typedDateAhead(-1));
  await head.ev(`document.querySelector('${cnForm} input[aria-label="Credit note date"]')?.blur(); true`);
  await head.type(`${cnForm} input[aria-label="Credit note amount"]`, '1180');
  await head.set(`document.querySelector('${cnForm} select[aria-label="Reason for the credit note"]')`, 'rate_difference');
  await head.upload(`${cnForm} input[type=file]`, photo);
  for (let t = 0; t < 25; t++) { await sleep(400); if (await head.ev(`document.querySelector('${cnForm}')?.innerText.includes('Credit note attached') ?? false`)) break; }
  const cnAfterText = await head.ev(`document.querySelector('[data-testid="credit-note-after"]')?.textContent ?? ''`);
  await head.shot('14b-head-credit-note-form');
  await head.click('Save credit note'); await sleep(2500);
  const cnRecord = () => [...fake.db.entities.values()].find((r) => r.collection === 'siteprocure_credit_notes' && r.payload.payment_id === payId)?.payload;
  const cn = cnRecord();
  const cnRow = await head.ev(`(() => {
    const n = (id) => Number(document.querySelector('[data-testid="' + id + '"]')?.dataset.value);
    return { credit: n('row-credit-${payId}'), line: document.querySelector('[data-testid="credit-note-line-${payId}"]')?.textContent ?? '',
      owedBack: document.querySelector('[data-testid="advance-owed-back-${payId}"]')?.textContent ?? '', listed: document.querySelector('[data-testid="bill-credit-notes-${payId}"]')?.innerText ?? '' };
  })()`);
  await head.shot('14c-head-credit-note-on-bill');
  const cnTold = [...fake.db.entities.values()].filter((r) => r.collection === 'siteprocure_app_notifications' && r.payload.type === 'CREDIT_NOTE_RECORDED' && r.payload.entity_id === payId);
  const cnBill = fake.db.payload('siteprocure_payments', payId);
  check("item 11: the purchase team uploads the vendor's credit note on the bill; paid in full already, all of it is owed back, and the Director is told",
    cnButton && cn?.status === 'Active' && cn.amount === 1180 && cn.applied === 0 && cn.owes_back === 1180 && Boolean(cn.file_url) &&
      cnBill?.credit_note_owes_back === 1180 && /CN\/E2E\/1/.test(cnRow.line) && /Vendor owes back ₹1,180/.test(cnRow.owedBack) && /Rate difference/.test(cnRow.listed) &&
      /owes back ₹1,180/.test(cnAfterText) && cnTold.some((n) => n.payload.targetRoles?.includes('director')),
    JSON.stringify({ cnButton, cn: cn && { status: cn.status, applied: cn.applied, owes_back: cn.owes_back, file: Boolean(cn.file_url) }, owesBackOnBill: cnBill?.credit_note_owes_back, cnRow, cnAfterText, told: cnTold.length, alert: await head.alert() }));
  // The Director sees it owed back on the Creditors tab, then deletes it with a reason; the uploader is told
  await owner.go('/'); await sleep(2500);
  await owner.ev(`[...document.querySelectorAll('button[role="tab"]')].find((b) => b.offsetParent && b.textContent.trim() === 'Creditors')?.click(); true`);
  await sleep(1200);
  const creditorsText = await owner.ev(`[...document.querySelectorAll('[data-testid="vendor-credit"]')].filter((e) => e.offsetParent).map((e) => e.textContent + ' | ' + (e.title ?? '')).join(' || ')`);
  await owner.tab('Payments'); await sleep(1000);
  await openParties(owner);
  await owner.ev(`document.getElementById(${JSON.stringify('payment-row-' + payId)})?.click(); true`); await sleep(500);
  await owner.clickSel(`[data-testid="delete-credit-note-${cn?.id}"]`); await sleep(300);
  await owner.type('input[aria-label="Why the credit note is deleted"]', 'Uploaded on the wrong bill');
  await owner.click('Delete credit note'); await sleep(2500);
  await owner.shot('14d-director-credit-note-deleted');
  const cnGone = cnRecord();
  const cnGoneBill = fake.db.payload('siteprocure_payments', payId);
  const cnBackTold = [...fake.db.entities.values()].filter((r) => r.collection === 'siteprocure_app_notifications' && r.payload.type === 'CREDIT_NOTE_DELETED');
  check('item 11: the Director deletes the credit note with a reason; nothing is owed back any more, and whoever uploaded it is told',
    /Vendor owes ₹1,180.*CN\/E2E\/1 \(credit note more than the bill\)/.test(creditorsText) && cnGone?.status === 'Deleted' && cnGone.removed_reason === 'Uploaded on the wrong bill' &&
      (cnGoneBill?.credit_note_owes_back ?? 0) === 0 && cnGoneBill?.status === 'Paid' && cnBackTold.some((n) => n.payload.targetUserIds?.includes('user-yogesh')),
    JSON.stringify({ creditorsText, status: cnGone?.status, reason: cnGone?.removed_reason, owesBack: cnGoneBill?.credit_note_owes_back, billStatus: cnGoneBill?.status, told: cnBackTold.map((n) => n.payload.targetUserIds), alert: await owner.alert() }));

  // A phone that signs in now gets the app's built-in vendors from the server first (the Director's phone sent them
  // on a reload), ahead of the test vendor. The Payments tab must still show when a payment has no vendor name (PAY-1).
  const errorsBefore = pageErrors.length;
  const head2 = await phone('purchase-head-second-phone');
  await head2.go('/login');
  await head2.signIn('9826110001', 'Purchase Head', fake.PINS['user-yogesh']);
  await sleep(3000);
  await head2.tab('Payments'); await sleep(1500);
  await openParties(head2);
  await head2.shot('15-second-phone-payments');
  const shownRows = await head2.ev(`document.querySelectorAll('[id^="payment-row-"]').length`);
  const holdsNameless = (await head2.store('siteprocure_payments')).some((p) => !p.vendor_name);
  check('the Payments tab shows even when a payment has no vendor name', shownRows > 0 && pageErrors.length === errorsBefore,
    `${shownRows} rows, a payment with no vendor name on the phone: ${holdsNameless}, new page errors: ${JSON.stringify(pageErrors.slice(errorsBefore))}`);

  // The Director opens this purchase from "All purchases" and sees every step, with who did it
  await owner.go('/'); await sleep(2500);
  await owner.ev(`[...document.querySelectorAll('button[role="tab"]')].find((b) => b.offsetParent && b.textContent.trim().startsWith('All'))?.click(); true`);
  await sleep(1000);
  const rowOpened = await owner.ev(`(() => { const b = [...document.querySelectorAll('li > button')].find((e) => e.offsetParent && e.textContent.includes(${JSON.stringify(poNumber)})); b?.click(); return !!b; })()`);
  await sleep(1200);
  const trailText = await owner.ev(`document.querySelector('[aria-labelledby="purchase-trail-title"]')?.innerText ?? ''`);
  await owner.shot('16-purchase-trail');
  check('the Director opens a purchase and sees its whole trail, with who did each step',
    rowOpened && ['Requirement raised', 'PO raised', 'Received at site', 'without a challan', 'Vendor invoice uploaded', 'Paid in full'].every((t) => trailText.includes(t)),
    trailText.replace(/\s+/g, ' ').slice(0, 400));

  // Lists open newest first, and sort from the "Sort by" menu on a phone or by a header on a desktop
  await head2.tab('Requests'); await sleep(1200);
  const phoneMenu = await head2.ev(`(() => { const m = [...document.querySelectorAll('[data-testid="sort-menu"]')].find((e) => e.offsetParent); return m ? m.querySelector('select').value : null; })()`);
  await head2.s('Emulation.setDeviceMetricsOverride', { width: 1366, height: 900, deviceScaleFactor: 1, mobile: false });
  await sleep(800);
  const readTable = `(() => {
    const table = [...document.querySelectorAll('table')].find((t) => t.offsetParent && t.querySelector('th[aria-sort]'));
    if (!table) return null;
    const heads = [...table.querySelectorAll('thead th')];
    const col = (name) => heads.findIndex((th) => th.textContent.trim().startsWith(name));
    const rows = [...table.querySelectorAll('tbody > tr')].filter((tr) => tr.cells.length === heads.length);
    return {
      dateSort: heads[col('Date')]?.getAttribute('aria-sort'),
      dates: rows.map((tr) => Date.parse(tr.cells[col('Date')].innerText.trim())).filter((d) => !Number.isNaN(d)),
      sites: rows.map((tr) => tr.cells[col('Site')].innerText.trim()),
    };
  })()`;
  const ordered = (list, dir) => list.every((v, i) => i === 0 || (dir === 'desc' ? list[i - 1] >= v : list[i - 1] <= v));
  const atFirst = await head2.ev(readTable);
  await head2.ev(`[...document.querySelectorAll('th[aria-sort] button')].find((b) => b.offsetParent && b.textContent.trim().startsWith('Date'))?.click(); true`);
  await sleep(400);
  const flipped = await head2.ev(readTable);
  await head2.ev(`[...document.querySelectorAll('th[aria-sort] button')].find((b) => b.offsetParent && b.textContent.trim().startsWith('Site'))?.click(); true`);
  await sleep(400);
  const bySite = await head2.ev(readTable);
  const collate = new Intl.Collator('en-IN', { numeric: true, sensitivity: 'base' });
  await head2.shot('17-requirements-sorted-by-site-desktop');
  await head2.s('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
  check('lists open newest first and sort by a header (desktop) or the "Sort by" menu (phone)',
    phoneMenu === 'date' &&
      atFirst?.dateSort === 'descending' && atFirst.dates.length > 1 && ordered(atFirst.dates, 'desc') &&
      flipped?.dateSort === 'ascending' && ordered(flipped.dates, 'asc') &&
      bySite?.sites.every((v, i, a) => i === 0 || collate.compare(a[i - 1], v) <= 0),
    JSON.stringify({ phoneMenu, first: atFirst?.dateSort, n: atFirst?.dates.length, flipped: flipped?.dateSort, sites: bySite?.sites.slice(0, 4) }));

  // On a tablet (820 px) the Director's header fits: the bell, account menu and Logout on screen, the notices inside it
  // (QA 1112, defect 10: the header was 1127 px wide there)
  await owner.s('Emulation.setDeviceMetricsOverride', { width: 820, height: 1180, deviceScaleFactor: 2, mobile: false });
  await owner.go('/'); await sleep(2500);
  const inView = `((el) => { if (!el) return null; const r = el.getBoundingClientRect(); return r.width > 0 && r.left >= 0 && r.right <= window.innerWidth; })`;
  const tabletHeader = await owner.ev(`(() => {
    const row = document.querySelector('header > div');
    const on = ${inView};
    return { scroll: row.scrollWidth, width: window.innerWidth, bell: on(document.querySelector('header button[title="Notifications"]')),
      account: on(document.querySelector('header button[aria-label^="Account"]')), logout: on(document.querySelector('header button[aria-label="Logout"]')),
      page: document.documentElement.scrollWidth };
  })()`);
  await owner.ev(`document.querySelector('header button[title="Notifications"]')?.click(); true`); await sleep(600);
  const tabletNotices = await owner.ev(`(${inView})([...document.querySelectorAll('header div')].find((d) => d.className.includes('sm:w-96')))`);
  await owner.shot('17b-director-header-tablet-820');
  await owner.ev(`document.querySelector('header button[title="Notifications"]')?.click(); true`); await sleep(300);
  await owner.s('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
  check('on a tablet (820 px) the header fits: bell, account menu, Logout and the notices on screen (QA 1112, defect 10)',
    tabletHeader.scroll <= tabletHeader.width && tabletHeader.page <= tabletHeader.width && tabletHeader.bell && tabletHeader.account && tabletHeader.logout && tabletNotices === true,
    JSON.stringify({ ...tabletHeader, notices: tabletNotices }));

  // ---- 8. With a challan: 111.72 MT ordered, the challan sends 111.72, the site receives 111.72 and the PO closes ----
  // A requirement approved after the steps above, so it changes nothing they check
  const nowIso = new Date().toISOString();
  fake.db.put('siteprocure_requirements', {
    id: 'REQ-2026-009', site_id: 'site-odi', site_name: 'OD-01 Narbhangpur Odisha', item_category: 'Steel', categories: ['Steel'],
    items: [{ id: 'REQ-2026-009-1', category: 'Steel', item_name: 'TMT Steel 12mm', quantity: 111.72, unit: 'MT' }], input_mode: 'typed',
    priority: 'normal', required_by_date: '2026-12-20', requested_by_id: 'user-engineer', requested_by_name: 'Ramesh Mohanty',
    status: 'Approved', created_at: nowIso, updated_at: nowIso,
  });
  await head.go('/'); await sleep(2000);
  await head.tab('POs');
  await head.click('New PO'); await sleep(1500);
  await head.clickSel('[data-testid="po-kind-requirement"]'); await sleep(500);
  const reqPicked = await head.set(`[...document.querySelectorAll('select')].find(s => [...s.options].some(o => o.value === 'REQ-2026-009'))`, 'REQ-2026-009'); await sleep(1200);
  const challanLine = await head.ev(`(() => { const v = (l) => document.querySelector('[aria-label="Line 1 ' + l + '"]')?.value; return { qty: v('quantity'), unit: v('unit'), rate: v('rate') }; })()`);
  // The party and the delivery date start empty (Changes.pdf 2.4): picked and typed as the head would
  await head.set(vendorSel, 'vendor-1'); await sleep(200);
  await head.type('input[aria-label="Line 1 rate"]', '1250.50');
  // Item 6: GST is picked, never pre-set
  await head.set(`document.querySelector('[aria-label="Line 1 GST"]')`, '18'); await sleep(200);
  await head.type('#po-delivery-date', typedDateAhead(11)); await sleep(200);
  for (let i = 0; i < 2; i++) {
    const empty = await head.ev(`(() => { const el = document.querySelector('form :invalid'); if (!el || /^Line /.test(el.getAttribute('aria-label') ?? '')) return null; el.focus(); return el.name || el.id || el.placeholder || el.tagName; })()`);
    if (!empty) break;
    await head.s('Input.insertText', { text: i === 0 ? 'Site Incharge' : '9826100099' });
  }
  await head.click('Yes, Required'); await sleep(300);
  const challanBlocking = await head.ev(`[...document.querySelectorAll('form :invalid')].map(e => (e.getAttribute('aria-label') || e.name || e.id || e.tagName) + '=' + JSON.stringify(e.value)).join(', ')`);
  await head.click('Linked to REQ-2026-009', 'button[type="submit"]'); await sleep(3000);
  await head.shot('18-head-po-with-challan');
  const chPO = [...fake.db.entities.values()].find((r) => r.collection === 'siteprocure_pos' && r.payload.requirement_id === 'REQ-2026-009')?.payload;
  check('a PO with a challan keeps the requirement\'s 111.72 MT and the typed rate ₹1,250.50',
    reqPicked && challanLine?.qty === '111.72' && challanLine?.unit === 'MT' && challanLine?.rate === '' &&
      chPO?.status === 'Issued' && chPO?.challan_required !== false && chPO?.items?.[0]?.quantity === 111.72 && chPO?.items?.[0]?.rate === 1250.5,
    JSON.stringify({ reqPicked, challanLine, status: chPO?.status, challan: chPO?.challan_required, qty: chPO?.items?.[0]?.quantity, rate: chPO?.items?.[0]?.rate, blocking: challanBlocking, alert: await head.alert() }));
  const challanDue = [...fake.db.entities.values()].filter((r) => r.collection === 'siteprocure_app_notifications' && r.payload.type === 'CHALLAN_DUE' && r.payload.entity_id === chPO?.id).map((r) => r.payload);
  check('the purchase team is told a challan is due, but not the head who issued the PO',
    challanDue.some((n) => n.targetRoles?.includes('purchaser') && n.targetUserIds?.includes('user-purchaser')) && !challanDue.some((n) => n.targetUserIds?.includes('user-yogesh')),
    JSON.stringify(challanDue.map((n) => ({ title: n.title, roles: n.targetRoles, ids: n.targetUserIds }))));

  // The associate taps "Challan due": the Challan tab opens on that PO, and they enter the challan from its row
  await pur.go('/'); await sleep(2500);
  await pur.clickSel('button[aria-label^="Notifications"]'); await sleep(600);
  const dueTapped = await pur.ev(`(() => { const el = [...document.querySelectorAll('div.cursor-pointer')].find(e => e.offsetParent && e.textContent.trim().startsWith('Challan due: ' + ${JSON.stringify(chPO?.po_number ?? '~')})); el?.click(); return !!el; })()`);
  await sleep(1500);
  const rowLit = await pur.ev(`document.getElementById(${JSON.stringify('challan-po-' + chPO?.id)})?.className.includes('ring-2') ?? false`);
  await pur.shot('19-associate-challan-due');
  check('"Challan due" opens the Challan tab with that PO picked out', dueTapped && rowLit, `${dueTapped} ${rowLit}`);
  await pur.ev(`[...document.getElementById(${JSON.stringify('challan-po-' + chPO?.id)}).querySelectorAll('button')].find((b) => b.textContent.includes('New challan'))?.click(); true`);
  await sleep(1500);
  // 4.1 and T.D decision C: only T.D (as the Director allows) and the Director send from Head Office stock, so an
  // associate outside T.D has no "Head Office (H.O.)" in From; the party of the PO stays picked
  const fromScript = `(() => { const sel = [...document.querySelectorAll('select')].find((e) => e.offsetParent && [...e.options].some((o) => o.value === ${JSON.stringify(chPO?.vendor_name ?? '~')})); return sel ? { options: [...sel.options].map((o) => o.value), first: sel.options[0]?.value, picked: sel.value } : null; })()`;
  const fromBox = await pur.ev(fromScript);
  check('4.1, T.D decision C: an associate outside T.D has no "Head Office (H.O.)" in the challan\'s From, with the PO\'s party picked',
    Boolean(fromBox) && !fromBox.options.includes('Head Office (H.O.)') && fromBox.picked === chPO?.vendor_name, JSON.stringify(fromBox));
  // The Director has it first
  await owner.go('/'); await sleep(2500);
  await owner.tab('Challan'); await sleep(1500);
  const ownerNew = await owner.ev(`(() => { const b = [...(document.getElementById(${JSON.stringify('challan-po-' + chPO?.id)})?.querySelectorAll('button') ?? [])].find((e) => e.textContent.includes('New challan')); b?.click(); return !!b; })()`);
  await sleep(1500);
  const ownerFrom = await owner.ev(fromScript);
  await owner.shot('19b-director-challan-from');
  check('4.1: "Head Office (H.O.)" is first in the Director\'s challan From, with the PO\'s party picked',
    ownerFrom?.first === 'Head Office (H.O.)' && ownerFrom?.picked === chPO?.vendor_name, JSON.stringify({ ownerNew, ownerFrom }));
  await owner.go('/'); await sleep(1500);
  // Item 5: no vehicle and no quantity is filled in for the person; "Fill Remaining Qty" puts in what is left
  const challanStart = await pur.ev(`({ vehicle: document.querySelector('input[placeholder^="e.g. CG07LY4441"]')?.value ?? null, qty: [...document.querySelectorAll('input[aria-label^="TMT Steel 12mm"]:not([aria-label$="requirement"])')].filter((e) => e.offsetParent).map((e) => e.value), requirement: [...document.querySelectorAll('input[aria-label="TMT Steel 12mm requirement"]')].filter((e) => e.offsetParent).map((e) => e.value) })`);
  check('item 5: a new challan starts with the vehicle and the quantities empty',
    challanStart.vehicle === '' && challanStart.qty.length === 2 && challanStart.qty.every((v) => v === ''), JSON.stringify(challanStart));
  // Karan, 21 Dec evening: a Requirement column, starting at the linked requirement's quantity
  check('the challan line shows the requirement, from the linked requirement', challanStart.requirement.length === 1 && challanStart.requirement[0] === '111.72', JSON.stringify(challanStart));
  // Karan, 23 and 24 Dec: "Same as PO" fills all three boxes with the PO's quantity, for all items or box by box; typing still works
  const lotBox = (label) => `[...document.querySelectorAll('input[aria-label="${label}"]')].find((e) => e.offsetParent)`;
  const sameTicks = ['Same as PO: TMT Steel 12mm', 'Same as PO, Rec. From Shop: TMT Steel 12mm', 'Same as PO, Sent to Site: TMT Steel 12mm'];
  const sameState = () => pur.ev(`({ all: document.querySelector('[data-testid="same-as-po-all"]')?.checked, ticks: [${sameTicks.map((l) => `${lotBox(l)}?.checked`)}], boxes: [${['requirement', 'received from shop', 'sent to site'].map((n) => `${lotBox(`TMT Steel 12mm ${n}`)}?.value`)}] })`);
  const sameSteps = [await sameState()];
  await pur.clickSel('[data-testid="same-as-po-all"]'); await sleep(300);
  sameSteps.push(await sameState());
  await pur.clickSel('[data-testid="same-as-po-all"]'); await sleep(300);
  sameSteps.push(await sameState());
  for (const label of sameTicks) { await pur.ev(`${lotBox(label)}?.click(); true`); await sleep(300); }
  sameSteps.push(await sameState());
  // The lot table on a phone, then on a tablet as in the client's video
  const showLotTable = async (name) => { await pur.ev(`document.querySelector('[data-testid="same-as-po-all"]')?.scrollIntoView({ block: 'center' }); true`); await sleep(400); await pur.shot(name); };
  await showLotTable('20a-same-as-po-phone');
  await pur.s('Emulation.setDeviceMetricsOverride', { width: 1180, height: 820, deviceScaleFactor: 2, mobile: false }); await sleep(600);
  await showLotTable('20a-same-as-po-tablet');
  await pur.s('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true }); await sleep(600);
  const sameFull = { all: true, ticks: [true, true, true], boxes: ['111.72', '111.72', '111.72'] };
  const sameEmpty = { all: false, ticks: [false, false, false], boxes: ['', '', ''] };
  check('Karan 24 Dec: "Same as PO" fills the requirement, from shop and sent boxes, together or one by one, and empties them when unticked',
    JSON.stringify(sameSteps) === JSON.stringify([{ all: false, ticks: [true, false, false], boxes: ['111.72', '', ''] }, sameFull, sameEmpty, sameFull]), JSON.stringify(sameSteps));
  // Emptied again, so the next check sees "Fill Remaining Qty" do the filling
  for (const label of sameTicks.slice(1)) { await pur.ev(`${lotBox(label)}?.click(); true`); await sleep(200); }
  await pur.type('input[placeholder^="e.g. CG07LY4441"]', 'CG-04-AB-1234');
  await pur.click('Fill Remaining Qty'); await sleep(500);
  const challanBoxes = await pur.ev(`[...document.querySelectorAll('input[aria-label^="TMT Steel 12mm"]:not([aria-label$="requirement"])')].filter((e) => e.offsetParent).map((e) => ({ label: e.getAttribute('aria-label'), value: e.value, valid: e.validity.valid }))`);
  await pur.shot('20-associate-challan-111.72');
  check('Fill Remaining Qty puts 111.72 in both boxes, and the boxes accept it',
    challanBoxes.length === 2 && challanBoxes.every((b) => b.value === '111.72' && b.valid), JSON.stringify(challanBoxes));
  await pur.click('Save Delivery Challan', 'button[type=submit]'); await sleep(3000);
  const challan = [...fake.db.entities.values()].find((r) => r.collection === 'siteprocure_challans' && r.payload.po_id === chPO?.id)?.payload;
  check('the challan is saved with 111.72 sent, not 111.7', challan?.lines?.[0]?.qty_sent_site === 111.72 && challan?.lines?.[0]?.qty_received_shop === 111.72,
    `${challan?.challan_number} ${JSON.stringify(challan?.lines?.map((l) => [l.qty_received_shop, l.qty_sent_site]))} | ${await pur.alert()}`);
  // Changes.pdf 4.2: once saved, the challan screen offers the challan as a PDF, and so does the challan list
  const savedPanel = await pur.ev(`(() => { const sec = document.querySelector('[data-testid="challan-saved"]'); return sec ? { text: sec.innerText, pdf: [...sec.querySelectorAll('button')].some((b) => b.textContent.includes('Download challan (PDF)')) } : null; })()`);
  await pur.shot('20b-associate-challan-saved');
  await pur.click('Download challan (PDF)'); await sleep(800);
  await pur.click('Done'); await sleep(1500);
  await pur.ev(`document.getElementById(${JSON.stringify('challan-po-' + chPO?.id)})?.querySelector('button[aria-expanded="false"]')?.click(); true`); await sleep(600);
  const listPdf = await pur.ev(`!!document.getElementById(${JSON.stringify('challan-row-' + challan?.id)})?.querySelector('[data-testid="challan-pdf"]')`);
  check('the saved challan is offered as a PDF on its screen and in the challan list',
    Boolean(savedPanel?.pdf) && savedPanel.text.includes(challan?.challan_number ?? '~') && listPdf, JSON.stringify({ savedPanel, listPdf }));

  // Sunny, 20 Dec: the associate asks to change the challan's vehicle; it waits for the Director, who approves it on
  // the Challan tab. The challan shows where its goods come from, and the PO can be checked end to end
  const chSourceChip = await pur.ev(`document.getElementById(${JSON.stringify('challan-row-' + challan?.id)})?.innerText.includes('Vendor:') ?? false`);
  const chAskOpened = await pur.clickSel(`[data-testid="challan-edit-${challan?.id}"]`); await sleep(600);
  await pur.type('input[aria-label="Vehicle number"]', 'CG04AB9999'); await sleep(200);
  await pur.type('input[aria-label="Reason for the change"]', 'Truck changed at the shop'); await sleep(200);
  await pur.shot('20d-associate-challan-change');
  await pur.clickSel('[data-testid="challan-edit-save"]'); await sleep(2500);
  const chAsked = fake.db.payload('siteprocure_challans', challan?.id);
  const chAskNote = [...fake.db.entities.values()].find((r) => r.collection === 'siteprocure_app_notifications' && r.payload.type === 'CHALLAN_EDIT_REQUESTED')?.payload;
  check('a challan change by the associate waits for the Director, who is told; the challan is not changed yet',
    chSourceChip && chAskOpened && chAsked?.pending_edit?.summary?.includes('CG-04-AB-9999') && chAsked?.vehicle_number === challan?.vehicle_number && chAskNote?.targetRoles?.includes('director'),
    JSON.stringify({ chSourceChip, chAskOpened, pending: chAsked?.pending_edit?.summary, vehicle: chAsked?.vehicle_number, note: chAskNote?.title, alert: await pur.alert() }));
  await owner.go('/'); await sleep(2500);
  await owner.tab('Challan'); await sleep(1200);
  const chEditPanel = await owner.ev(`document.querySelector('[data-testid="challan-edits-panel"]')?.innerText ?? ''`);
  await owner.shot('20e-director-challan-change-panel');
  await owner.ev(`document.querySelector('[data-testid="challan-edits-panel"] [data-testid="challan-edit-approve"]')?.click(); true`); await sleep(2500);
  const chApproved = fake.db.payload('siteprocure_challans', challan?.id);
  check('the Director approves the change from the Challan tab: the vehicle changes and the history keeps who asked',
    chEditPanel.includes(challan?.challan_number ?? '~') && chApproved?.vehicle_number === 'CG-04-AB-9999' && !chApproved?.pending_edit && chApproved?.edit_history?.[0]?.decision === 'Approved' && chApproved?.edit_history?.[0]?.requested_by_name,
    JSON.stringify({ chEditPanel: chEditPanel.slice(0, 160), vehicle: chApproved?.vehicle_number, history: chApproved?.edit_history, alert: await owner.alert() }));
  await owner.clickSel('[data-testid="challan-view-store"]'); await sleep(600);
  const chStoreView = await owner.ev(`!!document.querySelector('[data-testid="store-challan-list"]') || document.body.innerText.includes('No challan from the store yet')`);
  await owner.clickSel('[data-testid="challan-view-vendor"]'); await sleep(600);
  const poCheckOpened = await owner.clickSel(`[data-testid="po-check-${chPO?.id}"]`); await sleep(800);
  const poCheckText = await owner.ev(`document.querySelector('[data-testid="po-check-modal"]')?.innerText ?? ''`);
  await owner.shot('20f-director-po-end-to-end');
  await owner.ev(`document.querySelector('[data-testid="po-check-modal"] button[aria-label="Close"]')?.click(); true`); await sleep(400);
  check('the Challan tab has a From store view, and the PO opens on one end-to-end screen',
    chStoreView && poCheckOpened && ['PO', 'Challan', 'Receipt', 'Invoice', 'Payment', 'still on its way'].every((t) => poCheckText.includes(t)),
    JSON.stringify({ chStoreView, poCheckOpened, poCheckText: poCheckText.slice(0, 300) }));

  // The site engineer verifies the challan on the GRN tab and receives all 111.72
  await site.go('/'); await sleep(2500);
  await site.tab('GRN'); await sleep(1000);
  const verifyOpened = await site.ev(`(() => { const sec = document.querySelector('section[aria-label="Challans awaiting receipt"]'); const b = [...(sec?.querySelectorAll('button') ?? [])].find((e) => e.offsetParent && e.textContent.includes('Verify')); b?.click(); return !!b; })()`);
  await sleep(1200);
  // Item 5: the box starts empty; the engineer types what arrived
  const receivedStart = await site.ev(`document.querySelector('input[aria-label="Received quantity for TMT Steel 12mm"]')?.value ?? null`);
  // Items 10b/10c: a line short of the challan asks whether the rest will come, and the remark becomes compulsory
  await site.type('input[aria-label="Received quantity for TMT Steel 12mm"]', '100'); await sleep(500);
  const shortAsk = await site.ev(`({ choice: !!document.querySelector('[data-testid="short-choice"]'), status: document.body.innerText.includes('Short by 11.72'), remark: document.body.innerText.includes('Receiving remarks *') })`);
  await site.ev(`document.querySelector('[data-testid="short-choice"]')?.scrollIntoView({ block: 'center' })`);
  await site.shot('20c-site-receipt-short-choice');
  await site.click('Mark as received'); await sleep(600);
  const shortRefused = await site.alert();
  await site.type('input[aria-label="Received quantity for TMT Steel 12mm"]', '111.72'); await sleep(500);
  const shortCleared = await site.ev(`!document.querySelector('[data-testid="short-choice"]') && !document.body.innerText.includes('Receiving remarks *')`);
  check('items 10b/10c: a short line asks "More will come later" or "Short: will not come", and the remark becomes compulsory',
    shortAsk.choice && shortAsk.status && shortAsk.remark && /TMT Steel 12mm: 11\.72( \S+)? short\. Choose/.test(shortRefused) && shortCleared,
    JSON.stringify({ shortAsk, shortRefused, shortCleared }));
  const receivedBox = await site.ev(`(() => { const el = document.querySelector('input[aria-label="Received quantity for TMT Steel 12mm"]'); return el && { value: el.value, valid: el.validity.valid }; })()`);
  for (let i = 0; i < 3; i++) {
    await site.upload('input[type=file][accept="image/*"]', photo);
    for (let t = 0; t < 15; t++) { await sleep(400); if (!/Compressing/.test(await site.text())) break; }
  }
  const receiptVehicle = await site.ev(`document.querySelector('[data-testid="receipt-vehicle"]')?.innerText ?? ''`);
  await site.click('Mark as received'); await sleep(3500);
  await site.shot('21-site-received-challan');
  const chGrn = [...fake.db.entities.values()].find((r) => r.collection === 'siteprocure_grns' && r.payload.po_id === chPO?.id)?.payload;
  const chPOAfter = fake.db.payload('siteprocure_pos', chPO?.id);
  check('Karan 22 Dec: the challan number has no letters after the year, no remark is filled in, and the GRN takes the challan\'s vehicle by itself',
    /^CHAL\/\d{4}-\d+\/\d+$/.test(challan?.challan_number ?? '') && !challan?.remarks && Boolean(chApproved?.vehicle_number) && receiptVehicle.includes(chApproved.vehicle_number) && chGrn?.vehicle_number === chApproved.vehicle_number,
    JSON.stringify({ number: challan?.challan_number, remarks: challan?.remarks, receiptVehicle, grn: chGrn?.vehicle_number }));
  const chPay = [...fake.db.entities.values()].find((r) => r.collection === 'siteprocure_payments' && r.payload.po_id === chPO?.id)?.payload;
  check('the site receives the challan\'s 111.72: GRN against the challan, PO Received, nothing outstanding, payment task raised',
    verifyOpened && receivedStart === '' && receivedBox?.value === '111.72' && receivedBox?.valid && chGrn?.challan_id === challan?.id && chGrn?.qty_received === 111.72 &&
      chPOAfter?.status === 'Received' && chPay?.status === 'Pending' && chPay?.three_way_match?.grn_calculated_value === chPO?.grand_total,
    JSON.stringify({ verifyOpened, receivedStart, receivedBox, grn: chGrn && { challan: chGrn.challan_id, qty: chGrn.qty_received }, po: chPOAfter?.status, pay: chPay && { status: chPay.status, value: chPay.three_way_match?.grn_calculated_value, total: chPO?.grand_total }, alert: await site.alert() }));

  // ---- 8b. QA 1312, defect 1: the site receives 124.78 of 125 Bags on a PO with no challan, "Short: will not come".
  // The server used to refuse the PO ("Only the purchase team edits a PO"), losing the closure and the status ----
  const shortAt = new Date().toISOString();
  fake.db.put('siteprocure_requirements', {
    id: 'REQ-2026-1312', site_id: 'site-odi', site_name: 'OD-01 Narbhangpur Odisha', item_category: 'Cement', categories: ['Cement'], items: [], input_mode: 'photo',
    priority: 'normal', required_by_date: '2026-12-20', requested_by_id: 'user-engineer', requested_by_name: 'Ramesh Mohanty', requested_by_phone: '9826100099',
    status: 'Approved', created_at: shortAt, updated_at: shortAt,
  });
  fake.db.put('siteprocure_pos', {
    id: 'PO-E2E-1312', po_number: 'PO-2026-1312-QA', requirement_id: 'REQ-2026-1312', site_id: 'site-odi', site_name: 'OD-01 Narbhangpur Odisha',
    vendor_id: 'vendor-e2e-1312', vendor_name: 'QA Party 1312', status: 'Issued', challan_required: false,
    items: [{ id: 'cement-b', item_name: 'QA 1312 Cement B', category: 'Cement', specifications: '', unit: 'Bags', quantity: 125, rate: 354, gst_percent: 0, amount: 44250, freight_amount: 0 }],
    total_base_amount: 44250, total_tax_amount: 0, total_freight: 0, grand_total: 44250, advance_amount_paid: 0, balance_payable: 44250,
    delivery_date: '2026-12-20', created_by_id: 'user-yogesh', created_by_name: 'Yogesh Sir', created_at: shortAt, updated_at: shortAt,
  });
  await site.go('/'); await sleep(2500);
  await site.tab('GRN'); await sleep(1000);
  const shortOpened = await site.ev(`(() => { const b = [...(document.getElementById('receive-item-PO-E2E-1312')?.querySelectorAll('button') ?? [])].find((e) => e.textContent.trim() === 'Verify & receive'); b?.click(); return !!b; })()`);
  await sleep(1000);
  await site.type('input[aria-label="Received quantity for QA 1312 Cement B"]', '124.78'); await sleep(500);
  await site.clickSel('[data-testid="short-choice"] input[value="will_not_come"]'); await sleep(200);
  await site.type('input[id^="direct-remarks-"]', 'Bags torn at the gate');
  await site.type('input[id^="direct-vehicle-"]', 'CG04AB1312');
  for (let i = 0; i < 3; i++) {
    await site.upload('input[type=file][accept="image/*"]', photo);
    for (let t = 0; t < 15; t++) { await sleep(400); if (!/Compressing/.test(await site.text())) break; }
  }
  await site.shot('21b-site-short-will-not-come');
  await site.click('Mark as received'); await sleep(4000);
  const shortGrn = [...fake.db.entities.values()].find((r) => r.collection === 'siteprocure_grns' && r.payload.po_id === 'PO-E2E-1312')?.payload;
  const shortPO = fake.db.payload('siteprocure_pos', 'PO-E2E-1312');
  const shortNotSaved = await site.store('siteprocure_not_saved');
  await site.shot('21c-site-short-received');
  check('QA 1312 defect 1: 124.78 of 125 Bags, "Short: will not come", reaches the server whole: the PO Received with the line closed 0.22 Bags short (₹77.88), and no "Not saved"',
    shortOpened && shortGrn?.qty_received === 124.78 && shortGrn?.short_choice === 'will_not_come' && shortPO?.status === 'Received' &&
      shortPO?.short_closures?.length === 1 && shortPO.short_closures[0].qty === 0.22 && shortPO.short_closures[0].value === 77.88 &&
      shortPO.short_closures[0].grn_id === shortGrn?.id && shortNotSaved.length === 0,
    JSON.stringify({ shortOpened, grn: shortGrn && { qty: shortGrn.qty_received, choice: shortGrn.short_choice }, status: shortPO?.status, closures: shortPO?.short_closures, notSaved: shortNotSaved, alert: await site.alert() }));

  // ---- 9. Approve asks which Director approved, from the Director's own login too, himself picked first (Changes.pdf 2.0) ----
  const reqAt = new Date().toISOString();
  fake.db.put('siteprocure_requirements', {
    id: 'REQ-2026-010', site_id: 'site-odi', site_name: 'OD-01 Narbhangpur Odisha', item_category: 'Steel', categories: ['Steel'],
    items: [{ id: 'REQ-2026-010-1', category: 'Steel', item_name: 'TMT Steel 16mm', quantity: 5, unit: 'MT' }], input_mode: 'typed',
    priority: 'normal', required_by_date: '2026-12-20', requested_by_id: 'user-engineer', requested_by_name: 'Ramesh Mohanty', requested_by_phone: '9826100099',
    status: 'Submitted', created_at: reqAt, updated_at: reqAt,
  });
  await owner.go('/'); await sleep(2500);
  await owner.tab('Requests'); await sleep(1200);
  // The cards open on a tap; Approve is inside
  await owner.ev(`[...document.querySelectorAll('button[aria-expanded="false"]')].find((b) => b.offsetParent && b.textContent.includes('REQ-2026-010'))?.click(); true`);
  await sleep(600);
  const approvePressed = await owner.ev(`(() => {
    const cardOf = (el) => { let n = el; while (n && !/REQ-\\d{4}-\\d{3}/.test(n.textContent)) n = n.parentElement; return n; };
    const b = [...document.querySelectorAll('button')].find((e) => e.offsetParent && e.textContent.trim() === 'Approve' && cardOf(e)?.textContent.includes('REQ-2026-010'));
    b?.click(); return !!b; })()`);
  await sleep(600);
  const picker = await owner.ev(`(() => { const sel = [...document.querySelectorAll('select[id$="-REQ-2026-010"]')].find((e) => e.offsetParent); return sel ? { picked: sel.selectedOptions[0]?.textContent, options: [...sel.options].map((o) => o.textContent) } : null; })()`);
  await owner.shot('21-director-approve-asks-which-director');
  await owner.ev(`[...document.querySelectorAll('button')].find((b) => b.offsetParent && b.textContent.trim() === 'Confirm approval')?.click(); true`);
  await sleep(2500);
  const approvedReq = fake.db.payload('siteprocure_requirements', 'REQ-2026-010');
  check('the Director\'s Approve asks which Director approved, with himself picked, and the requirement keeps the name',
    approvePressed && picker?.picked === 'Karan' && ['C.B Sir', 'Narendra Sir', 'Surendra Sir', 'Sushil Sir', 'Raghav Sir', 'Mondal Sir', 'Deven Sir', 'Aditya Sir', 'Yash Sir'].every((n) => picker.options.includes(n)) && approvedReq?.status === 'Approved' && approvedReq?.confirmed_with_director_name === 'Karan',
    JSON.stringify({ approvePressed, picker, status: approvedReq?.status, director: approvedReq?.confirmed_with_director_name, alert: await owner.alert() }));

  // ---- 9b. Karan, 24 Dec: a diesel PO's vehicle number is optional, and a diesel party's owner is Arvind Sir ----
  fake.db.put('siteprocure_vendors', { id: 'vendor-diesel', name: 'Shri Maruti Nandan Fuels', assigned_owner: 'Diesel And Petrol', category: 'Diesel & Petrol', categories: ['Diesel & Petrol'], updated_at: reqAt });
  await owner.go('/'); await sleep(2500);
  await owner.tab('POs'); await sleep(1200);
  await owner.click('New PO'); await sleep(1500);
  await owner.clickSel('[data-testid="po-kind-requirement"]'); await sleep(500);
  await owner.set(`document.querySelector('[data-testid="po-requirement-select"]')`, 'REQ-2026-004'); await sleep(800);
  await owner.set(`document.querySelector('[data-testid="po-vendor-select"]')`, 'vendor-diesel'); await sleep(400);
  await owner.type('[aria-label="Line 1 rate"]', '90'); await sleep(200);
  await owner.set(`document.querySelector('[aria-label="Line 1 GST"]')`, '18'); await sleep(200);
  for (const value of ['Site Incharge', '9826100099']) {
    await owner.ev(`document.querySelector('form :invalid')?.focus()`);
    await owner.s('Input.insertText', { text: value });
  }
  const dieselForm = await owner.ev(`({ label: document.querySelector('label[for="po-vehicle-number"]')?.textContent.trim() ?? null, required: document.getElementById('po-vehicle-number')?.required ?? null, owner: /Owner: Arvind Sir/.test(document.body.innerText), department: /Diesel And Petrol/.test(document.body.innerText) })`);
  await owner.ev(`document.getElementById('po-vehicle-number')?.scrollIntoView({ block: 'center' }); true`); await sleep(300);
  await owner.shot('21b-diesel-po-vehicle-optional');
  await owner.click('Linked to REQ-2026-004', 'button[type="submit"]'); await sleep(2500);
  const dieselPO = [...fake.db.entities.values()].find((r) => r.collection === 'siteprocure_pos' && r.payload.requirement_id === 'REQ-2026-004')?.payload;
  check('Karan 24 Dec: a diesel PO is issued with its vehicle number left empty, and its party shows Arvind Sir as owner',
    dieselForm.label === 'Vehicle number (optional)' && dieselForm.required === false && dieselForm.owner && !dieselForm.department && Boolean(dieselPO) && !dieselPO.vehicle_number,
    JSON.stringify({ dieselForm, po: dieselPO?.po_number, vehicle: dieselPO?.vehicle_number, alert: await owner.alert() }));

  // ---- 10. Changes.pdf 3.1: with the Director's switch on, a wrong PO is deleted with a remark, and leaves every list ----
  const setOf5 = () => [...fake.db.entities.values()]
    .filter((r) => r.collection === 'siteprocure_pos' && r.payload.requirement_id === 'REQ-2026-005')
    .map((r) => r.payload).sort((a, b) => (a.po_set_index ?? 0) - (b.po_set_index ?? 0));
  const wrongPO = setOf5()[1];
  await owner.go('/'); await sleep(2500);
  // Point 9 and client 11 Dec, item 2.5: the Director's Home shows a short Head Office stock card (nothing recorded
  // there in this test database); "View stock" opens the Stock page
  const hoCard = await owner.ev(`(() => { const c = document.querySelector('[data-testid="head-office-stock"]'); return c && c.innerText.replace(/\\s+/g, ' ').trim(); })()`);
  await owner.clickSel('[data-testid="view-stock"]'); await sleep(1500);
  const onStockPage = await owner.ev(`Boolean([...document.querySelectorAll('[data-testid="stock-page"]')].find((e) => e.offsetParent))`);
  check('point 9 and item 2.5: the Director\'s Home shows a short Head Office stock card, and View stock opens the Stock page',
    hoCard === 'Head Office stock nothing recorded yet View stock' && onStockPage, JSON.stringify({ hoCard, onStockPage }));
  // T.D note 2 and decision G: opening stock and its import moved under Manage on the Stock page
  await owner.clickSel('[data-testid="stock-manage"]'); await sleep(400);
  const manageMenu = await owner.ev(`[...document.querySelectorAll('[role="menuitem"]')].map((b) => b.textContent.trim())`);
  await owner.clickSel('[data-testid="stock-manage"]'); await sleep(300);
  check('T.D note 2 and decision G: the Stock page\'s Manage menu offers the Director Add opening stock and Import opening stock',
    manageMenu.includes('Add opening stock') && manageMenu.includes('Import opening stock'), JSON.stringify(manageMenu));
  await owner.go('/'); await sleep(2500);
  const deleteBefore = await owner.ev(`Boolean(document.querySelector('[data-testid^="delete-"]'))`);
  await owner.clickSel('button[aria-label^="Account"]'); await sleep(500);
  await owner.ev(`[...document.querySelectorAll('button')].find(b => b.offsetParent && b.textContent.trim() === 'Admin')?.click()`); await sleep(1200);
  await owner.clickSel('[data-testid="allow-deleting-switch"]'); await sleep(1500);
  const deleteSetting = fake.db.payload('siteprocure_settings', 'app-settings');
  const banner = await owner.ev(`document.querySelector('[data-testid="deleting-banner"]')?.textContent ?? null`);
  await owner.shot('22-director-deleting-on');
  await owner.ev(`[...document.querySelectorAll('button')].find(b => b.offsetParent && b.textContent.trim() === 'Back')?.click()`); await sleep(500);
  await owner.tab('POs'); await sleep(1200);
  await owner.clickSel(`#po-card-${wrongPO?.id}`); await sleep(600);
  await owner.clickSel(`[data-testid="delete-po-${wrongPO?.id}"]`); await sleep(600);
  const dialog = await owner.ev(`(() => { const d = document.querySelector('[data-testid="delete-entry-dialog"]'); return d && { title: d.getAttribute('aria-label'), effects: d.querySelector('[data-testid="delete-entry-effects"]')?.textContent ?? '', submit: [...d.querySelectorAll('button[type="submit"]')].map((b) => b.textContent.trim()) }; })()`);
  // No remark: nothing is deleted
  await owner.clickSel('[data-testid="delete-entry-dialog"] button[type="submit"]'); await sleep(400);
  const keptWithoutRemark = !fake.db.payload('siteprocure_pos', wrongPO?.id)?.deleted_at;
  await owner.type('#delete-remark', 'Second party was not needed');
  await owner.shot('23-delete-po-dialog');
  await owner.clickSel('[data-testid="delete-entry-dialog"] button[type="submit"]'); await sleep(3000);
  const gone = fake.db.payload('siteprocure_pos', wrongPO?.id);
  const reqAfter = fake.db.payload('siteprocure_requirements', 'REQ-2026-005');
  const stillListed = await owner.ev(`Boolean(document.getElementById('po-card-${wrongPO?.id}'))`);
  const deletedLog = [...fake.db.entities.values()].find((r) => r.collection === 'siteprocure_audit' && r.payload.action === 'ENTRY_DELETED' && r.payload.entity_id === wrongPO?.id)?.payload;
  check('3.1: the Director turns deleting on (banner shown), deletes a wrong PO with a remark, and it leaves every list; the requirement keeps its other PO',
    deleteBefore === false && deleteSetting?.allow_deleting_entries === true && deleteSetting?.deleting_turned_on_by === 'Karan' && /Deleting is on \(turned on by Karan/.test(banner ?? '') &&
      dialog?.title === `Delete ${wrongPO?.po_number}?` && keptWithoutRemark &&
      Boolean(gone?.deleted_at) && gone?.delete_remark === 'Second party was not needed' && gone?.deleted_by_name === 'Karan' && !stillListed &&
      JSON.stringify(reqAfter?.po_ids) === JSON.stringify([setOf5()[0]?.id]) && Boolean(deletedLog),
    JSON.stringify({ deleteBefore, setting: deleteSetting && { on: deleteSetting.allow_deleting_entries, by: deleteSetting.deleting_turned_on_by }, banner, dialog, keptWithoutRemark, gone: gone && { at: gone.deleted_at, remark: gone.delete_remark, by: gone.deleted_by_name }, stillListed, poIds: reqAfter?.po_ids, log: Boolean(deletedLog), alert: await owner.alert() }));

  // ---- 11. Client 11 Dec, item 12b: at the shop, "bring this too": Edit PO adds an item; saving makes the next revision ----
  const keepPO = setOf5()[0];
  await owner.clickSel(`#po-card-${keepPO?.id}`); await sleep(600);
  const editOpened = await owner.ev(`(() => { const b = [...document.querySelectorAll('button')].find((e) => e.offsetParent && e.textContent.trim() === 'Edit'); b?.click(); return !!b; })()`);
  await sleep(800);
  const nextRev = await owner.ev(`document.querySelector('[data-testid="po-edit-next-rev"]')?.textContent ?? null`);
  const added = (keepPO?.items?.length ?? 0) + 1;
  // A window taller than the phone starts at its top: centred, its title and first rate could not be scrolled to (demo test, 23 Dec)
  const editTop = await owner.ev(`(() => { const t = document.querySelector('[data-testid="po-edit-next-rev"]'); const w = t.closest('.fixed'); w.scrollTop = 0; return { titleTop: Math.round(t.getBoundingClientRect().top), taller: w.scrollHeight > w.clientHeight }; })()`);
  check('Edit PO on a phone scrolls up to its title', editTop.taller && editTop.titleTop >= 0, JSON.stringify(editTop));
  await owner.click('Add material item'); await sleep(400);
  const addedStart = await owner.ev(`(() => { const q = (l) => document.querySelector('[aria-label="Line ${added} ' + l + '"]'); return q('item name') && { name: q('item name').value, qty: q('quantity').value, unit: q('unit').value, rate: q('rate').value, gst: q('GST').value }; })()`);
  await owner.type(`input[aria-label="Line ${added} item name"]`, 'River Sand');
  await owner.type(`input[aria-label="Line ${added} quantity"]`, '10');
  const unitPick = await owner.ev(`(() => { const o = [...document.querySelector('[aria-label="Line ${added} unit"]').options].map((x) => x.value).filter((v) => v && v !== '__add__'); return o.includes('CUM') ? 'CUM' : o[0]; })()`);
  await owner.set(`document.querySelector('[aria-label="Line ${added} unit"]')`, unitPick); await sleep(200);
  await owner.type(`input[aria-label="Line ${added} rate"]`, '1200');
  await owner.type('input[placeholder^="e.g. Mill price"]', 'Site asked for sand at the shop');
  // GST is picked, as on Issue PO: saving without it names the line
  await owner.click('Save Revision'); await sleep(600);
  const editGstRefused = await owner.alert();
  await owner.set(`document.querySelector('[aria-label="Line ${added} GST"]')`, '5'); await sleep(200);
  await owner.ev(`document.querySelector('[data-testid="po-edit-added-lines"]')?.scrollIntoView({ block: 'center' })`);
  await owner.shot('24-edit-po-added-item');
  await owner.click('Save Revision'); await sleep(2500);
  const revisedPO = fake.db.payload('siteprocure_pos', keepPO?.id);
  const rev = revisedPO?.revisions?.[0];
  await owner.ev(`document.querySelector('[data-testid="po-revisions-${keepPO?.id}"]')?.scrollIntoView({ block: 'center' })`);
  const historyText = await owner.ev(`document.querySelector('[data-testid="po-revisions-${keepPO?.id}"]')?.innerText ?? null`);
  await owner.shot('25-po-revision-history');
  check('item 12b: Edit PO adds an item with empty boxes and GST picked; saving makes Rev. 1 of the same PO, shown in its history',
    editOpened && nextRev === 'Saves as Rev. 1' && addedStart?.name === '' && addedStart?.qty === '' && addedStart?.rate === '' && addedStart?.gst === '' &&
      /select the GST/.test(editGstRefused ?? '') &&
      revisedPO?.po_number === keepPO?.po_number && revisedPO?.revision_number === 1 && revisedPO?.items?.length === added &&
      revisedPO?.items?.[added - 1]?.item_name === 'River Sand' && revisedPO?.items?.[added - 1]?.gst_percent === 5 &&
      rev?.reason === 'Site asked for sand at the shop' && rev?.previous_items?.length === added - 1 &&
      rev?.changes_json?.some((c) => c.field === 'Line added') && /Revisions \(1\)/.test(historyText ?? '') && /Added River Sand: 10/.test(historyText ?? ''),
    JSON.stringify({ editOpened, nextRev, addedStart, editGstRefused, po: revisedPO && { n: revisedPO.po_number, rev: revisedPO.revision_number, items: revisedPO.items?.map((l) => [l.item_name, l.quantity, l.unit, l.rate, l.gst_percent]) }, rev: rev && { reason: rev.reason, prev: rev.previous_items?.length, changes: rev.changes_json }, historyText }));

  // ---- 11b. Karan, 23 Dec evening: the GST of an item already on the PO is changed in Edit PO, and its rate can include GST ----
  const gstLine = revisedPO?.items?.[added - 1];
  const gstEditOpened = await owner.ev(`(() => { const b = [...document.querySelectorAll('button')].find((e) => e.offsetParent && e.textContent.trim() === 'Edit'); b?.click(); return !!b; })()`);
  await sleep(800);
  await owner.type('input[aria-label="River Sand rate"]', '1180');
  await owner.set(`document.querySelector('[aria-label="River Sand GST"]')`, '0'); await sleep(200);
  await owner.ev(`[...document.querySelectorAll('[aria-label="River Sand: GST in the rate"] button')].find((b) => b.textContent === 'Incl. GST')?.click(); true`); await sleep(200);
  await owner.type('input[placeholder^="e.g. Mill price"]', 'Rate had GST in it');
  await owner.click('Save Revision'); await sleep(600);
  const zeroGstRefused = await owner.alert();
  await owner.set(`document.querySelector('[aria-label="River Sand GST"]')`, '18'); await sleep(200);
  await owner.ev(`document.querySelector('[aria-label="River Sand GST"]')?.scrollIntoView({ block: 'center' })`);
  const backRate = await owner.ev(`document.querySelector('[aria-label="River Sand: GST in the rate"]')?.parentElement.innerText ?? ''`);
  await owner.shot('25b-edit-po-line-gst');
  await owner.click('Save Revision'); await sleep(2500);
  const gstPO = fake.db.payload('siteprocure_pos', keepPO?.id);
  const gstFixed = gstPO?.items?.find((l) => l.id === gstLine?.id);
  check('23 Dec evening: Edit PO changes the GST of an item already on the PO, and takes its rate with GST in it',
    gstEditOpened && /not 0%/.test(zeroGstRefused ?? '') && /₹1,000 \+ 18% GST/.test(backRate) && gstPO?.revision_number === 2 &&
      gstFixed?.rate === 1000 && gstFixed?.rate_incl_gst === 1180 && gstFixed?.gst_percent === 18 &&
      gstPO?.revisions?.[0]?.changes_json?.some((c) => c.field === 'Line changed' && /GST 18%/.test(String(c.new_value))),
    JSON.stringify({ gstEditOpened, zeroGstRefused, backRate, rev: gstPO?.revision_number, gstFixed, changes: gstPO?.revisions?.[0]?.changes_json }));

  // ---- 12. Client 11 Dec, item 2: Head Office stock moves quantities only (2.1); Issue from stock is full screen on a
  // phone, lists what is in hand A to Z and shows Stock after (2.2); the saved screen offers the PO for the rest (2.3) ----
  const stockAt = new Date().toISOString();
  const openingRow = (id, item, unit, qty) => ({
    id, site_id: 'site-head-office', site_name: 'Head Office', item_category: 'Opening stock', item_name: item, unit, opening_stock: qty,
    received_qty: 0, issued_qty: 0, closing_stock: qty, minimum_threshold: 0, opening_date: `${todayKey()}T00:00:00.000Z`, opening_entered_by: 'Karan', updated_at: stockAt,
  });
  fake.db.put('siteprocure_stock', openingRow('HO-OPEN-E2E-TYRE', 'QA Tyre 1112', 'Nos', 22));
  fake.db.put('siteprocure_stock', openingRow('HO-OPEN-E2E-TUBE', 'QA Tube 1112', 'Nos', 0.75));
  fake.db.put('siteprocure_stock', openingRow('HO-OPEN-E2E-BOLT', 'Bolt M16', 'PC', 120));
  // His case 3: the site asked T.D for 50 tyres and 50 tubes
  fake.db.put('siteprocure_requirements', {
    id: 'REQ-2026-080', site_id: 'site-odi', site_name: 'OD-01 Narbhangpur Odisha', item_category: 'Spare Parts', categories: ['Spare Parts'],
    items: [
      { id: 'REQ-2026-080-1', category: 'Spare Parts', item_name: 'QA Tyre 1112', quantity: 50, unit: 'Nos' },
      { id: 'REQ-2026-080-2', category: 'Spare Parts', item_name: 'QA Tube 1112', quantity: 50, unit: 'Nos' },
    ],
    input_mode: 'typed', priority: 'normal', required_by_date: '2026-12-20', requested_by_id: 'user-engineer', requested_by_name: 'Ramesh Mohanty', requested_by_phone: '9826100099',
    purchase_person_id: 'transport-department', purchase_person_name: 'Transport Department', status: 'Approved', created_at: stockAt, updated_at: stockAt,
  });
  await owner.s('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
  await owner.go('/'); await sleep(2500);
    // Karan, 24 Dec evening: it starts on the Challan tab, not on the requirement
  const issueFor080 = async () => {
    await owner.tab('Challan'); await sleep(1200);
    await owner.clickSel('[data-testid="challan-issue-from-store"]'); await sleep(500);
    return owner.clickSel('[data-testid="issue-from-store-REQ-2026-080"]');
  };
  const issueOpened = await issueFor080();
  await sleep(800);
  // Client 15 Dec, item 7: "+ Add item" at the bottom adds a row whose own box offers the items in hand, A to Z
  await owner.clickSel('[data-testid="stock-add-item"]'); await sleep(400);
  const addRowLook = await owner.ev(`(() => {
    const rows = [...document.querySelectorAll('[data-testid="stock-add-row"]')];
    const last = rows[rows.length - 1];
    const lines = [...document.querySelectorAll('[data-testid^="stock-line-"]')];
    return {
      rows: rows.length,
      focused: document.activeElement === last?.querySelector('input'),
      belowLines: Boolean(last && lines.length && (lines[lines.length - 1].compareDocumentPosition(last) & Node.DOCUMENT_POSITION_FOLLOWING)),
      underBox: (() => { const list = last?.querySelector('[data-testid="stock-item-suggestions"]'); const box = last?.querySelector('input'); return Boolean(list && box && list.getBoundingClientRect().top >= box.getBoundingClientRect().bottom - 1); })(),
    };
  })()`);
  const dialogLook = await owner.ev(`(() => {
    const d = document.querySelector('[data-testid="stock-issue-dialog"]');
    if (!d) return null;
    const text = d.innerText;
    return {
      width: Math.round(d.getBoundingClientRect().width), viewport: window.innerWidth,
      pick: [...d.querySelectorAll('[data-testid="stock-item-suggestions"] [role="option"]')].map((b) => b.innerText.replace(/\\s+/g, ' ').trim()),
      lines: [...d.querySelectorAll('[data-testid^="stock-line-"]')].map((l) => l.querySelector('input')?.value),
      charge: /Charge to site|Rate \\(/.test(text),
    };
  })()`);
  check('15 Dec, item 7: "+ Add item" adds a row below the lines with the cursor in its own box, and its list opens right under it',
    addRowLook.rows === 1 && addRowLook.focused && addRowLook.belowLines && addRowLook.underBox, JSON.stringify(addRowLook));
  await owner.clickSel('button[aria-label="Remove empty item row 1"]'); await sleep(200);
  await owner.type('input[aria-label="Quantity of QA Tyre 1112 to send"]', '5'); await sleep(300);
  const tyreAfter = await owner.ev(`document.querySelector('[data-testid="stock-after-qa tyre 1112"]')?.innerText.replace(/\\s+/g, ' ').trim()`);
  await owner.type('[data-testid="stock-issue-dialog"] input[placeholder^="e.g. CG07LY4441"]', 'CG04JB8821');
  // Client 15 Dec, item 5: Escape and the X ask "Discard N lines?"; Keep editing keeps everything; a reload brings the
  // lines back from the draft; the window fills a desktop screen too
  const escKey = () => owner.s('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
  await escKey(); await sleep(400);
  const escAsk = await owner.ev(`document.querySelector('[data-testid="discard-confirm"]')?.innerText.replace(/\\s+/g, ' ').trim() ?? null`);
  await owner.clickSel('[data-testid="discard-keep"]'); await sleep(300);
  const keptOpen = await owner.ev(`!!document.querySelector('[data-testid="stock-issue-dialog"]') && !document.querySelector('[data-testid="discard-confirm"]')`);
  await owner.clickSel('[data-testid="stock-issue-close"]'); await sleep(300);
  const xAsk = await owner.ev(`!!document.querySelector('[data-testid="discard-confirm"]')`);
  await escKey(); await sleep(300);
  const escOnAskKeeps = await owner.ev(`!!document.querySelector('[data-testid="stock-issue-dialog"]') && !document.querySelector('[data-testid="discard-confirm"]')`);
  await owner.go('/'); await sleep(2500);
    await issueFor080();
  await sleep(800);
  const restored = await owner.ev(`(() => {
    const d = document.querySelector('[data-testid="stock-issue-dialog"]');
    return d && {
      note: !!d.querySelector('[data-testid="stock-issue-draft-restored"]'),
      tyre: d.querySelector('input[aria-label="Quantity of QA Tyre 1112 to send"]')?.value,
      vehicle: d.querySelector('input[placeholder^="e.g. CG07LY4441"]')?.value,
    };
  })()`);
  // A desktop-sized window below the wide-table breakpoint, so the same dialog stays mounted: it used to be a centred
  // box from 640px up
  await owner.s('Emulation.setDeviceMetricsOverride', { width: 1000, height: 700, deviceScaleFactor: 1, mobile: false }); await sleep(500);
  const desktopLook = await owner.ev(`(() => { const r = document.querySelector('[data-testid="stock-issue-dialog"]').getBoundingClientRect(); return { w: Math.round(r.width), h: Math.round(r.height), vw: document.documentElement.clientWidth, vh: window.innerHeight }; })()`);
  await owner.shot('26b-issue-from-stock-desktop');
  await owner.s('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true }); await sleep(500);
  check('15 Dec, item 5: Escape and the X ask "Discard 2 lines?", Keep editing (or Escape again) keeps the window, a reload brings the lines back, and it fills a desktop screen',
    /^Discard 2 lines\?/.test(escAsk ?? '') && keptOpen && xAsk && escOnAskKeeps &&
      restored && restored.note && restored.tyre === '5' && restored.vehicle === 'CG04JB8821' &&
      desktopLook.w === desktopLook.vw && desktopLook.h === desktopLook.vh,
    JSON.stringify({ escAsk, keptOpen, xAsk, escOnAskKeeps, restored, desktopLook }));
  // Client 15 Dec, item 6: in the stock search Down highlights an item and Enter adds it; Enter in the vehicle box
  // moves on and saves nothing
  const key = async (k, code, vk, text) => {
    await owner.s('Input.dispatchKeyEvent', { type: 'keyDown', key: k, code, windowsVirtualKeyCode: vk, ...(text ? { text } : {}) });
    await owner.s('Input.dispatchKeyEvent', { type: 'keyUp', key: k, code, windowsVirtualKeyCode: vk });
  };
  await owner.clickSel('[data-testid="stock-add-item"]'); await sleep(300);
  await owner.type('[data-testid="stock-add-row"] input', 'bolt'); await sleep(300);
  await key('ArrowDown', 'ArrowDown', 40); await sleep(200);
  const highlightedPick = await owner.ev(`document.querySelector('[data-testid="stock-item-suggestions"] [aria-selected="true"]')?.innerText.replace(/\\s+/g, ' ').trim() ?? null`);
  await key('Enter', 'Enter', 13, '\r'); await sleep(300);
  const boltAdded = await owner.ev(`!!document.querySelector('[data-testid="stock-line-bolt m16"]')`);
  await owner.clickSel('button[aria-label="Remove Bolt M16"]'); await sleep(200);
  await owner.ev(`document.querySelector('[data-testid="stock-issue-dialog"] input[placeholder^="e.g. CG07LY4441"]').focus(); true`);
  await key('Enter', 'Enter', 13, '\r'); await sleep(800);
  const afterEnter = await owner.ev(`({ saved: !!document.querySelector('[data-testid="stock-issue-saved"]'), open: !!document.querySelector('[data-testid="stock-issue-dialog"]'), focus: document.activeElement?.getAttribute('aria-label') || document.activeElement?.placeholder || document.activeElement?.tagName })`);
  check('15 Dec, item 6: Down highlights the item found and Enter adds it; Enter in the vehicle box moves to the next box and saves nothing',
    highlightedPick === 'Bolt M16 120 PC' && boltAdded && !afterEnter.saved && afterEnter.open && !String(afterEnter.focus).startsWith('e.g. CG07LY4441'),
    JSON.stringify({ highlightedPick, boltAdded, afterEnter }));
  await owner.shot('26-issue-from-stock-phone');
  await owner.clickSel('[data-testid="stock-issue-save"]'); await sleep(2500);
  // The challan reaches the database with the next sync: wait up to 10 seconds for it
  let stockChallan;
  for (let i = 0; i < 20 && !stockChallan; i++) {
    stockChallan = [...fake.db.entities.values()].find((r) => r.collection === 'siteprocure_challans' && r.payload?.stock_issue && r.payload.requirement_id === 'REQ-2026-080')?.payload;
    if (!stockChallan) await sleep(500);
  }
  // Its notice and history lines go once the challan is saved (12 Dec: they wait for it)
  const toldOf = (id) => [...fake.db.entities.values()]
    .filter((r) => (r.collection === 'siteprocure_app_notifications' || r.collection === 'siteprocure_audit') && id && (r.payload.entity_id === id || r.payload.waits_for?.id === id))
    .map((r) => r.payload.title ?? r.payload.action);
  for (let i = 0; i < 20 && stockChallan && toldOf(stockChallan.id).length < 3; i++) await sleep(500);
  const stockTold = toldOf(stockChallan?.id).sort();
  check('12 Dec: once the stock challan is saved, its "Challan dispatched" notice and both history lines reach the database',
    JSON.stringify(stockTold) === JSON.stringify(['CHALLAN_DELIVERY_RECORDED', `Challan dispatched: ${stockChallan?.challan_number}`, 'ISSUED_FROM_STOCK'].sort()),
    JSON.stringify(stockTold));
  const restText = await owner.ev(`document.querySelector('[data-testid="stock-issue-rest"]')?.innerText.trim() ?? null`);
  const savedButtons = await owner.ev(`[...document.querySelectorAll('[data-testid="stock-issue-saved"] button')].map((b) => b.innerText.trim())`);
  await owner.shot('27-stock-issue-saved');
  check('item 2.1 and 2.2: Issue from stock is full screen on a phone, with no charge or rate; it lists what is in hand A to Z, starts each asked line at what is in hand, and shows Stock after',
    issueOpened && dialogLook && dialogLook.width === dialogLook.viewport && !dialogLook.charge && JSON.stringify(dialogLook.pick) === JSON.stringify(['Bolt M16 120 PC']) &&
      JSON.stringify(dialogLook.lines) === JSON.stringify(['22', '0.75']) && /17/.test(tyreAfter ?? '') &&
      stockChallan && stockChallan.charge_to_site === undefined && stockChallan.lines.every((l) => l.rate === undefined) &&
      JSON.stringify(stockChallan.lines.map((l) => [l.item_name, l.qty_sent_site])) === JSON.stringify([['QA Tyre 1112', 5], ['QA Tube 1112', 0.75]]),
    JSON.stringify({ issueOpened, dialogLook, tyreAfter, challan: stockChallan && { n: stockChallan.challan_number, charge: stockChallan.charge_to_site, lines: stockChallan.lines.map((l) => [l.item_name, l.qty_sent_site, l.rate]) }, alert: await owner.alert() }));
  await owner.ev(`[...document.querySelectorAll('[data-testid="stock-issue-raise-po"]')].find((b) => b.offsetParent)?.click(); true`);
  await sleep(1800);
  const restPO = await owner.ev(`(() => { const v = (n, l) => document.querySelector('[aria-label="Line ' + n + ' ' + l + '"]')?.value; return { linked: document.body.innerText.includes('Linked to REQ-2026-080'), lines: [[v(1, 'item name'), v(1, 'quantity')], [v(2, 'item name'), v(2, 'quantity')]] }; })()`);
  await owner.shot('28-raise-po-for-the-rest');
  check('item 2.3: after the stock challan, the saved screen says 45 tyres and 49.25 tubes are still to find, and "Raise PO for the rest" opens Issue PO on the requirement with those quantities',
    restText === '45 Nos QA Tyre 1112 and 49.25 Nos QA Tube 1112 still to find.' && savedButtons.includes('Raise PO for the rest') && savedButtons.includes('Download challan PDF') &&
      restPO.linked && JSON.stringify(restPO.lines) === JSON.stringify([['QA Tyre 1112', '45'], ['QA Tube 1112', '49.25']]),
    JSON.stringify({ restText, savedButtons, restPO }));

  // ---- 12c. Item 2.5: the Stock page. On a phone GRN and Stock share one button with a switch (B2); the list, an item's
  // trail from the balance brought forward, real .xlsx exports (B3), and merging with a confirmation (QA defect 27) ----
  const downloads = path.join(OUT, 'downloads');
  fs.mkdirSync(downloads, { recursive: true });
  try { await owner.s('Page.setDownloadBehavior', { behavior: 'allow', downloadPath: downloads }); } catch { /* checked below */ }
  await owner.go('/'); await sleep(2500);
  await owner.tab('Stock'); await sleep(1200);
  const stockSwitch = await owner.ev(`[...document.querySelectorAll('[data-section-tab]')].filter((b) => b.offsetParent).map((b) => b.dataset.sectionTab)`);
  const line = `(e) => e ? e.innerText.replace(/\\s+/g, ' ').trim() : null`;
  const stockList = await owner.ev(`(() => ({
    count: document.querySelector('[data-testid="stock-count"]')?.innerText.trim(),
    rows: [...document.querySelectorAll('[data-testid="stock-list"] tbody tr')].map(${line}).filter((t) => /^(Bolt M16|QA Tube 1112|QA Tyre 1112) /.test(t)),
  }))()`);
  await owner.clickSel('[data-testid="stock-xlsx"]'); await sleep(1500);
  await owner.shot('29-stock-page-phone');
  const fileText = (name) => { const f = path.join(downloads, name); return fs.existsSync(f) ? fs.readFileSync(f).toString('latin1') : null; };
  const listXlsx = fileText(`AmarInfra_Head_Office_Stock_${todayKey()}.xlsx`);
  check('item 2.5 and B2: on a phone GRN and Stock share one button with a switch; the Stock page lists each item A to Z with what is in hand and its last movement',
    JSON.stringify(stockSwitch) === JSON.stringify(['grn', 'stock']) && /items? in hand/.test(stockList.count ?? '') && stockList.rows.length === 3 &&
      // (the Director also sees "No rate" beside items whose opening stock has no rate)
      /^Bolt M16 (No rate )?\d{2} \w{3}, opening stock (₹.* )?120 PC$/.test(stockList.rows[0]) && /^QA Tube 1112 (No rate )?\d{2} \w{3}, issued to \S+ (₹.* )?0 Nos$/.test(stockList.rows[1]) &&
      /^QA Tyre 1112 (No rate )?\d{2} \w{3}, issued to \S+ (₹.* )?17 Nos$/.test(stockList.rows[2]),
    JSON.stringify({ stockSwitch, stockList }));
  check('item 2.5 and B3: the current stock downloads as a real .xlsx workbook (a zip of the Excel parts) with the items in it',
    Boolean(listXlsx && listXlsx.startsWith('PK\x03\x04') && listXlsx.includes('xl/workbook.xml') && listXlsx.includes('QA Tyre 1112') && listXlsx.includes('Last movement')),
    listXlsx ? `${listXlsx.length} bytes` : `no file in ${downloads}: ${JSON.stringify(fs.readdirSync(downloads))}`);

  await owner.ev(`[...document.querySelectorAll('[data-testid="stock-list"] tbody tr button')].find((b) => b.offsetParent && b.textContent.trim() === 'QA Tyre 1112')?.click(); true`);
  await sleep(800);
  const dmy = (key) => `${key.slice(8, 10)}/${key.slice(5, 7)}/${key.slice(0, 4)}`;
  const trailLook = await owner.ev(`(() => {
    const t = document.querySelector('[data-testid="stock-trail"]');
    if (!t) return null;
    const line = ${line};
    return {
      from: t.querySelector('[data-testid="stock-trail-from"]')?.value, to: t.querySelector('[data-testid="stock-trail-to"]')?.value,
      bf: line(t.querySelector('[data-testid="stock-trail-bf"]')),
      rows: [...t.querySelectorAll('[data-testid="stock-trail-row"]')].map(line),
      closing: line(t.querySelector('[data-testid="stock-trail-closing"]')),
    };
  })()`);
  await owner.clickSel('[data-testid="stock-trail-xlsx"]'); await sleep(1500);
  await owner.shot('30-stock-trail-phone');
  const monthStartKey = `${todayKey().slice(0, 8)}01`;
  const trailXlsx = fileText(`AmarInfra_Stock_Trail_QA_Tyre_1112_${monthStartKey}_${todayKey()}.xlsx`);
  check('item 2.5: tapping an item opens its trail for this month, from the balance brought forward: the opening stock, the issue to the site, and 17 in hand at the end; it exports as .xlsx',
    trailLook && trailLook.from === dmy(monthStartKey) && trailLook.to === dmy(todayKey()) && /Brought forward 0$/.test(trailLook.bf ?? '') && trailLook.rows.length === 2 &&
      /Opening stock Karan \+22 22$/.test(trailLook.rows[0]) && /Issued to \S+ CHAL\S+ −5 17$/.test(trailLook.rows[1]) && /In hand at the end 17$/.test(trailLook.closing ?? '') &&
      Boolean(trailXlsx && trailXlsx.startsWith('PK\x03\x04') && trailXlsx.includes('Brought forward')),
    JSON.stringify({ trailLook, trailXlsx: Boolean(trailXlsx) }));

  // Karan, 26 Dec evening: the calendar button of a date box did nothing on the iPad; the app has its own calendar now
  const trailFromBox = `document.querySelector('[data-testid="stock-trail-from"]')`;
  await owner.ev(`${trailFromBox}.parentElement.querySelector('[data-testid="open-calendar"]').click(); true`); await sleep(500);
  const calendarLook = await owner.ev(`(() => { const r = document.querySelector('[data-testid="calendar"]')?.getBoundingClientRect(); return r ? { inside: r.left >= 0 && r.top >= 0 && r.right <= innerWidth && r.bottom <= innerHeight, days: document.querySelectorAll('[data-testid="calendar"] [data-day]').length } : null; })()`);
  await owner.shot('30a-calendar-phone');
  await owner.clickSel('[data-testid="calendar-before"]'); await sleep(300);
  const pickedDay = await owner.ev(`(() => { const d = document.querySelectorAll('[data-testid="calendar"] [data-day]')[9]; d.click(); return d.dataset.day; })()`); await sleep(500);
  const boxAfter = await owner.ev(`({ value: ${trailFromBox}.dataset.dateValue, open: !!document.querySelector('[data-testid="calendar"]'), trail: !!document.querySelector('[data-testid="stock-trail"]') })`);
  check('Karan 26 Dec evening: the calendar button of a date box opens a calendar on the screen, and the day tapped fills the box',
    calendarLook?.inside && calendarLook.days >= 28 && pickedDay?.endsWith('-10') && boxAfter.value === pickedDay && !boxAfter.open && boxAfter.trail, JSON.stringify({ calendarLook, pickedDay, boxAfter }));
  // The correction opens inside the item's own trail: the right quantity, a reason to tap, what will be in hand
  await owner.clickSel('[data-testid="stock-trail-correct"]'); await sleep(400);
  await owner.type('[data-testid="opening-correct-qty"]', '24'); await sleep(200);
  const becomes = await owner.ev(`document.querySelector('[data-testid="stock-trail"] [data-testid="opening-correct-becomes"]')?.innerText`);
  await owner.shot('30b-correct-opening-phone');
  await owner.clickSel('[data-testid="opening-correct-save"]'); await sleep(400);
  const askedReason = await owner.ev(`document.querySelector('[data-testid="opening-correct-form"] [role="alert"]')?.innerText`);
  await owner.ev(`[...document.querySelectorAll('[data-testid="opening-correct-form"] button')].find((b) => b.textContent === 'Cancel').click(); true`); await sleep(300);
  check('Karan 26 Dec evening: the opening stock is corrected inside the item\'s trail, with a reason to tap',
    /In hand now 17\. After this: 19/.test(becomes ?? '') && askedReason === 'Tap a reason.', JSON.stringify({ becomes, askedReason }));

  // QA defect 27: merging asks which name to keep, shows both quantities and the total, and changes nothing until confirmed
  await owner.clickSel('[data-testid="stock-trail-back"]'); await sleep(500);
  await owner.clickSel('[data-testid="stock-manage"]'); await sleep(400);
  await owner.click('Merge two items', '[role="menuitem"]'); await sleep(500);
  // Each item is found by typing (a list of thousands cannot be a dropdown), then tapped
  await owner.set(`document.querySelector('[data-testid="stock-merge-first"]')`, 'qa tube 1112'); await sleep(300);
  await owner.ev(`document.querySelector('[data-testid="stock-merge-first-matches"] button')?.click(); true`); await sleep(300);
  await owner.set(`document.querySelector('[data-testid="stock-merge-second"]')`, 'qa tyre 1112'); await sleep(300);
  await owner.ev(`document.querySelector('[data-testid="stock-merge-second-matches"] button')?.click(); true`); await sleep(300);
  await owner.ev(`[...document.querySelectorAll('[data-testid="stock-merge"] input[type="radio"]')][1]?.click(); true`); await sleep(300);
  const mergePreviewText = await owner.ev(`document.querySelector('[data-testid="stock-merge-preview"]')?.innerText.trim() ?? null`);
  await owner.clickSel('[data-testid="stock-merge-next"]'); await sleep(400);
  const beforeYes = await owner.ev(`({ confirm: document.querySelector('[data-testid="stock-merge-confirm"]')?.innerText.trim() ?? null, tubeRow: Boolean(document.querySelector('[data-testid="stock-row-qa tube 1112"]')) })`);
  await owner.shot('31-stock-merge-confirm');
  await owner.clickSel('[data-testid="stock-merge-yes"]'); await sleep(1200);
  const afterYes = await owner.ev(`({ tubeRow: Boolean(document.querySelector('[data-testid="stock-row-qa tube 1112"]')), tyre: (${line})(document.querySelector('[data-testid="stock-row-qa tyre 1112"]')), status: document.querySelector('[data-testid="stock-page"] [role="status"]')?.innerText.trim() })`);
  check('QA defect 27: Merge two items shows both quantities and the total under the name kept, asks to confirm, and only then counts QA Tube 1112 as QA Tyre 1112',
    mergePreviewText === 'QA Tube 1112 (0 Nos) will count as QA Tyre 1112 (17 Nos): 17 Nos in hand together.' && /^Merge QA Tube 1112 into QA Tyre 1112\?/.test(beforeYes.confirm ?? '') && beforeYes.tubeRow &&
      !afterYes.tubeRow && /17 Nos$/.test(afterYes.tyre ?? '') && /^QA Tube 1112 now counts as QA Tyre 1112: 17 Nos in hand/.test(afterYes.status ?? ''),
    JSON.stringify({ mergePreviewText, beforeYes, afterYes }));
  await owner.clickSel('[data-testid="stock-manage"]'); await sleep(400);
  await owner.click('Merged names', '[role="menuitem"]'); await sleep(500);
  await owner.click('Separate', '[data-testid="stock-merged-names"] button'); await sleep(1200);
  const separated = await owner.ev(`Boolean(document.querySelector('[data-testid="stock-row-qa tube 1112"]'))`);
  check('QA defect 27: Merged names separates the two items again', separated, JSON.stringify({ separated, alert: await owner.alert() }));

  // Client 15 Dec, item 4: the Director turns on stock count update (banner), counts QA Tyre 1112 at 15 against 17 on
  // the book, and the adjustment −2 is added with its reason; nothing earlier is changed
  await owner.clickSel('button[aria-label^="Account"]'); await sleep(500);
  await owner.ev(`[...document.querySelectorAll('button')].find(b => b.offsetParent && b.textContent.trim() === 'Admin')?.click()`); await sleep(1200);
  // Sunny, 21 Dec: the Director's switch for Purchase Head verify & receive, on until turned off; it reaches the database
  const phSwitch = () => owner.ev(`document.querySelector('[data-testid="allow-purchase-head-grn-switch"]')?.getAttribute('aria-checked') ?? null`);
  const phBefore = await phSwitch();
  await owner.clickSel('[data-testid="allow-purchase-head-grn-switch"]'); await sleep(1500);
  const phOff = await phSwitch();
  const phSaved = [...fake.db.entities.values()].find((r) => r.collection === 'siteprocure_settings')?.payload?.allow_purchase_head_grn;
  await owner.clickSel('[data-testid="allow-purchase-head-grn-switch"]'); await sleep(1500);
  check('21 Dec: the Director turns Purchase Head verify & receive off and on again in Settings; it is on to start with',
    phBefore === 'true' && phOff === 'false' && phSaved === false && (await phSwitch()) === 'true', JSON.stringify({ phBefore, phOff, phSaved }));
  await owner.clickSel('[data-testid="allow-stock-count-switch"]'); await sleep(1500);
  const countBanner = await owner.ev(`document.querySelector('[data-testid="stock-count-banner"]')?.textContent ?? null`);
  await owner.ev(`[...document.querySelectorAll('button')].find(b => b.offsetParent && b.textContent.trim() === 'Back')?.click()`); await sleep(500);
  await owner.ev(`(() => { const b = [...document.querySelectorAll('nav[aria-label="Primary navigation"] button[aria-label="Head Office stock"]')].find((e) => e.offsetParent); b?.click(); return Boolean(b); })()`);
  await sleep(1200);
  if (!(await owner.ev(`Boolean([...document.querySelectorAll('[data-testid="stock-page"]')].find((e) => e.offsetParent))`))) {
    await owner.go('/'); await sleep(2500);
    await owner.clickSel('[data-testid="view-stock"]'); await sleep(1500);
  }
  await owner.clickSel('[data-testid="stock-manage"]'); await sleep(400);
  await owner.click('Update stock count', '[role="menuitem"]'); await sleep(500);
  await owner.set(`document.querySelector('[data-testid="stock-count-form"] input[role="combobox"]')`, 'qa tyre 1112'); await sleep(400);
  await owner.ev(`document.querySelector('[data-testid="stock-count-suggestions"] [role="option"]')?.click(); true`); await sleep(400);
  const countBook = await owner.ev(`document.querySelector('[data-testid="stock-count-book"]')?.textContent.trim() ?? null`);
  await owner.set(`document.querySelector('[data-testid="stock-count-qty"]')`, '15'); await sleep(300);
  const countDiff = await owner.ev(`document.querySelector('[data-testid="stock-count-diff"]')?.textContent.trim() ?? null`);
  await owner.ev(`(() => { const s = document.querySelector('[data-testid="stock-count-reason"]'); const set = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set; set.call(s, 'Lost'); s.dispatchEvent(new Event('change', { bubbles: true })); return true; })()`); await sleep(200);
  await owner.shot('32-stock-count');
  await owner.clickSel('[data-testid="stock-count-save"]'); await sleep(2500);
  const countStatus = await owner.ev(`document.querySelector('[data-testid="stock-page"] [role="status"]')?.innerText.trim() ?? null`);
  const countTyre = await owner.ev(`(${line})(document.querySelector('[data-testid="stock-row-qa tyre 1112"]'))`);
  const countRow = [...fake.db.entities.values()].find((r) => r.collection === 'siteprocure_stock' && r.payload.item_category === 'Stock count')?.payload;
  check('client 15 Dec, item 4: with the Director\'s switch on (banner shown), a count of 15 against 17 on the book adds an adjustment of −2 with its reason, saved to the server',
    /^Stock count update is on/.test(countBanner ?? '') && countBook === '17 Nos' && /^[-−]2$/.test(countDiff ?? '') && /QA Tyre 1112 [-−]2 Nos/.test(countStatus ?? '') && /15 Nos$/.test(countTyre ?? '') &&
      countRow?.adjustment_qty === -2 && countRow?.book_qty === 17 && countRow?.count_reason === 'Lost',
    JSON.stringify({ countBanner, countBook, countDiff, countStatus, countTyre, countRow: countRow && { a: countRow.adjustment_qty, b: countRow.book_qty, r: countRow.count_reason } }));

  // Client 15 Dec, item 3: the Director adds a vehicle to the fleet list on Stock > Manage > Vehicles; it reaches the server
  await owner.clickSel('[data-testid="stock-manage"]'); await sleep(400);
  await owner.click('Vehicles (fleet list)', '[role="menuitem"]'); await sleep(500);
  await owner.set(`document.querySelector('[data-testid="fleet-add-number"]')`, 'cg-07-ly-4441'); await sleep(200);
  await owner.clickSel('[data-testid="fleet-add-save"]'); await sleep(2500);
  const fleetMessage = await owner.ev(`document.querySelector('[data-testid="fleet-message"]')?.textContent.trim() ?? null`);
  const fleetListed = await owner.ev(`[...document.querySelectorAll('[data-testid="fleet-vehicle"]')].map((b) => b.textContent.trim().slice(0, 10))`);
  const fleetRow = [...fake.db.entities.values()].find((r) => r.collection === 'siteprocure_vehicles')?.payload;
  check('client 15 Dec, item 3: the Director adds CG07LY4441 to the fleet list, in one format, saved to the server',
    fleetMessage === 'CG07LY4441 added to the fleet.' && (fleetListed ?? []).includes('CG07LY4441') && fleetRow?.number === 'CG07LY4441',
    JSON.stringify({ fleetMessage, fleetListed, fleetRow: fleetRow && fleetRow.number }));
  // Set it "Not in use" so the later stock issues on this run need no vehicle (an empty fleet leaves it optional)
  await owner.ev(`[...document.querySelectorAll('[data-testid="fleet-list"] button')].find((b) => b.textContent.trim() === 'Not in use')?.click(); true`); await sleep(1500);

  // B2: on a tablet or desktop the Stock page is its own tab
  await owner.s('Emulation.setDeviceMetricsOverride', { width: 1366, height: 900, deviceScaleFactor: 1, mobile: false });
  await owner.go('/'); await sleep(2500);
  const ownTab = await owner.ev(`(() => { const b = [...document.querySelectorAll('nav[aria-label="Primary navigation"] button[aria-label="Head Office stock"]')].find((e) => e.offsetParent); b?.click(); return Boolean(b); })()`);
  await sleep(1200);
  const desktopStock = await owner.ev(`Boolean([...document.querySelectorAll('[data-testid="stock-page"]')].find((e) => e.offsetParent))`);
  check('item 2.5 and B2: on a desktop, Head Office stock is its own tab', ownTab && desktopStock, JSON.stringify({ ownTab, desktopStock }));
  await owner.s('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });

  // ---- 12d. 12 Dec: an entry the server refuses is "Not saved" on the device that made it, until dismissed or removed ----
  // In all the work above no device shows the notice: the copies the server refuses by design (the built-in parties
  // and item permissions a phone sends again, history, notices) are nothing a person entered
  const notSavedOn = {};
  for (const [name, d] of Object.entries({ eng, pur, newbie, owner, head, site, head2 })) {
    notSavedOn[name] = (await d.store('siteprocure_not_saved')).map((e) => `${e.what}: ${e.reason}`);
  }
  check('12 Dec: in the whole run above no device shows "Not saved": nothing a person entered was refused',
    Object.values(notSavedOn).every((list) => list.length === 0), JSON.stringify(notSavedOn));
  // The Director issues 2 more tyres for REQ-2026-080 while the 17 left were just sent from another device
  await owner.go('/'); await sleep(2500);
    await issueFor080();
  await sleep(800);
  await owner.type('input[aria-label="Quantity of QA Tyre 1112 to send"]', '2'); await sleep(300);
  await owner.type('[data-testid="stock-issue-dialog"] input[placeholder^="e.g. CG07LY4441"]', 'CG04JB8822');
  const raceAt = new Date().toISOString();
  fake.db.put('siteprocure_challans', {
    ...stockChallan, id: 'CHAL-E2E-RACE', challan_number: 'CHAL/HO/2026-079/1', requirement_id: 'REQ-2026-079', site_to_id: 'site-cg3', created_at: raceAt, updated_at: raceAt,
    lines: [{ ...stockChallan.lines[0], id: 'CHAL-E2E-RACE-1', challan_id: 'CHAL-E2E-RACE', qty_received_shop: 17, qty_required_po: 17, qty_sent_site: 17 }],
  });
  await owner.clickSel('[data-testid="stock-issue-save"]'); await sleep(3000);
  const savedHere = await owner.ev(`document.querySelector('[data-testid="stock-issue-saved"]')?.innerText.split('\\n')[0] ?? null`);
  await owner.ev(`[...document.querySelectorAll('[data-testid="stock-issue-saved"] button')].find((b) => b.textContent.trim() === 'Done')?.click(); true`);
  await sleep(800);
  const notSavedLook = await owner.ev(`(() => {
    const b = document.querySelector('[data-testid="not-saved"]');
    return b && { visible: Boolean(b.offsetParent), role: b.getAttribute('role'), text: b.innerText.replace(/\\s+/g, ' ').trim(), entries: b.querySelectorAll('[data-testid="not-saved-entry"]').length };
  })()`);
  const onServer = [...fake.db.entities.values()].some((r) => r.collection === 'siteprocure_challans' && r.payload.challan_number === 'CHAL/HO/2026-080/2');
  // Nobody is told of the refused challan: its notice and history lines wait for it on the phone
  const raceId = await owner.ev(`JSON.parse(localStorage.getItem('siteprocure_challans') || '[]').find((c) => c.challan_number === 'CHAL/HO/2026-080/2')?.id ?? null`);
  const waitingRace = `['siteprocure_app_notifications', 'siteprocure_audit'].flatMap((k) => JSON.parse(localStorage.getItem(k) || '[]')).filter((r) => r.waits_for?.id === ${JSON.stringify(raceId)}).length`;
  await sleep(1500);
  const raceTold = { server: toldOf(raceId), heldOnPhone: await owner.ev(waitingRace) };
  check('12 Dec: the refused stock challan tells nobody: no "Challan dispatched" notice or history line reaches the database; they wait on the Director\'s phone',
    raceId && raceTold.server.length === 0 && raceTold.heldOnPhone === 3, JSON.stringify({ raceId, raceTold }));
  await owner.shot('32-not-saved-notice');
  check('12 Dec: a challan the server refuses (the stock was just sent from another device) shows "Not saved" on every screen of the Director\'s phone, with the challan and the reason',
    savedHere === 'CHAL/HO/2026-080/2 saved' && !onServer && notSavedLook?.visible && notSavedLook.role === 'alert' && notSavedLook.entries === 1 &&
      notSavedLook.text.startsWith('Not saved. The server refused this entry, so it is only on this device and nobody else sees it.') &&
      notSavedLook.text.includes('Challan CHAL/HO/2026-080/2: QA Tyre 1112 is not in hand at Head Office (0 Nos): this sends 2.') &&
      notSavedLook.text.includes('Remove from this device') && notSavedLook.text.includes('Dismiss'),
    JSON.stringify({ savedHere, onServer, notSavedLook }));
  // Removing it from the phone asks first; Back leaves it as it was
  const heldRace = `JSON.parse(localStorage.getItem('siteprocure_challans') || '[]').some((c) => c.challan_number === 'CHAL/HO/2026-080/2')`;
  await owner.clickSel('[data-testid="not-saved-remove"]'); await sleep(400);
  const confirmLook = await owner.ev(`document.querySelector('[data-testid="not-saved-confirm"]')?.innerText.replace(/\\s+/g, ' ').trim() ?? null`);
  await owner.shot('32b-not-saved-remove-confirm');
  await owner.clickSel('[data-testid="not-saved-remove-back"]'); await sleep(400);
  const afterBack = await owner.ev(`({ entries: document.querySelectorAll('[data-testid="not-saved-entry"]').length, confirm: Boolean(document.querySelector('[data-testid="not-saved-confirm"]')), held: ${heldRace} })`);
  await owner.clickSel('[data-testid="not-saved-remove"]'); await sleep(400);
  await owner.clickSel('[data-testid="not-saved-remove-yes"]'); await sleep(800);
  const afterRemove = await owner.ev(`({ banner: Boolean(document.querySelector('[data-testid="not-saved"]')), kept: JSON.parse(localStorage.getItem('siteprocure_not_saved') || '[]').length, held: ${heldRace}, waiting: ${waitingRace} })`);
  await sleep(1500);
  const sentAfterRemove = [...fake.db.entities.values()].some((r) => r.collection === 'siteprocure_challans' && r.payload.challan_number === 'CHAL/HO/2026-080/2');
  check('12 Dec: "Remove from this device" asks first ("It was never saved: it goes from this device only."), Back keeps it, and Yes takes the challan, its held notice and history lines and the Not saved notice off the phone, sending nothing',
    confirmLook === 'It was never saved: it goes from this device only. Yes, remove Back' &&
      afterBack.entries === 1 && !afterBack.confirm && afterBack.held &&
      !afterRemove.banner && afterRemove.kept === 0 && !afterRemove.held && afterRemove.waiting === 0 && !sentAfterRemove && toldOf(raceId).length === 0,
    JSON.stringify({ confirmLook, afterBack, afterRemove, sentAfterRemove }));

  // Sunny, 22 Dec: one challan for several POs, from its own button on the Challan tab. Two more POs for the site
  // of section 8's PO, of two parties, go on one vehicle; the second sends less than its requirement, and the site receives both once
  const severalPOs = ['A', 'B'].map((n) => ({
    ...fake.db.payload('siteprocure_pos', chPO.id), id: `PO-E2E-SEVERAL-${n}`, po_number: `PO-2026-099${n}`, requirement_id: undefined, status: 'Issued',
    ...(n === 'B' ? { vendor_id: 'vendor-3', vendor_name: 'Raghav Steel Yard' } : {}),
    items: [{ ...chPO.items[0], id: `several-${n}`, item_name: `Several ${n}`, quantity: 100 }],
  }));
  for (const po of severalPOs) fake.db.put('siteprocure_pos', po);
  await owner.go('/'); await sleep(3000);
  await owner.tab('Challan'); await sleep(1200);
  const severalOpened = await owner.clickSel('[data-testid="challan-several-pos"]'); await sleep(800);
  const severalStart = await owner.ev(`document.querySelectorAll('[data-testid="merged-challan-po"]').length`);
  for (const po of severalPOs) { await owner.set(`document.querySelector('[data-testid="merged-challan-add-po"]')`, po.id); await sleep(400); }
  for (const po of severalPOs) { await owner.clickSel(`[aria-label="Fill remaining quantity of ${po.po_number}"]`); await sleep(200); }
  await owner.type('[aria-label="PO-2026-099B Several B requirement"]', '60'); await sleep(200);
  await owner.type('[aria-label="PO-2026-099B Several B sent to site"]', '40'); await sleep(200);
  await owner.type('[data-testid="merged-challan-vehicle"]', 'CG07LY4441'); await sleep(200);
  // Sunny, 22 Dec: who took the goods, beside the vehicle
  await owner.type('[data-testid="merged-challan-taken-by"]', 'Ramu Yadav'); await sleep(200);
  const severalWide = await owner.ev('document.documentElement.scrollWidth <= window.innerWidth');
  await owner.shot('33-one-challan-several-pos');
  await owner.s('Emulation.setDeviceMetricsOverride', { width: 1180, height: 820, deviceScaleFactor: 2, mobile: false }); await sleep(600);
  await owner.ev(`document.querySelector('[data-testid="merged-challan-po"]')?.scrollIntoView({ block: 'start' }); true`); await sleep(400);
  await owner.shot('33a-one-challan-several-pos-tablet');
  await owner.s('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true }); await sleep(600);
  await owner.clickSel('[data-testid="merged-challan-save"]'); await sleep(2500);
  await owner.shot('33b-one-challan-several-pos-saved');
  const several = severalPOs.map((po) => [...fake.db.entities.values()].find((r) => r.collection === 'siteprocure_challans' && r.payload.po_id === po.id)?.payload);
  const [sevA, sevB] = several.map((c) => c?.lines?.[0]);
  check('one challan for several POs: its button opens the form with no PO picked, and POs of two parties save under one number with each line\'s requirement, outstanding and stock',
    severalOpened && severalStart === 0 && severalWide && several.every(Boolean) && several[0].challan_number === several[1].challan_number && several[0].challan_group_id === several[1].challan_group_id &&
      several[0].vendor_id === chPO.vendor_id && several[1].vendor_id === 'vendor-3' &&
      sevA.qty_sent_site === 100 && sevA.qty_requirement === undefined && sevA.outstanding_qty === 0 && sevA.stock_qty === 0 &&
      sevB.qty_sent_site === 40 && sevB.qty_requirement === 60 && sevB.outstanding_qty === 20 && sevB.stock_qty === 60,
    JSON.stringify({ severalOpened, severalStart, severalWide, numbers: several.map((c) => c?.challan_number), sevA, sevB, alert: await owner.alert() }));
  await owner.click('Done'); await sleep(1500);
  await site.go('/'); await sleep(2500);
  await site.tab('GRN'); await sleep(1000);
  const severalCard = await site.ev(`[...document.querySelectorAll('[id^="receive-item-"]')].filter((e) => e.innerText.includes(${JSON.stringify(several[0]?.challan_number ?? '~')})).map((e) => e.innerText)`);
  await site.ev(`[...document.querySelectorAll('[id^="receive-item-"]')].find((e) => e.innerText.includes(${JSON.stringify(several[0]?.challan_number ?? '~')}))?.querySelector('button')?.click(); true`); await sleep(800);
  const severalReceive = await site.ev(`document.querySelector('[aria-label="Quantity tally"]')?.innerText ?? ''`);
  await site.shot('33c-site-receives-several-parties');
  const severalTakenBy = await site.ev(`document.querySelector('[data-testid="receipt-taken-by"]')?.innerText ?? ''`);
  check('Sunny 22 Dec: who took the goods is saved on the challan and shown to the site when it receives',
    several.every((c) => c?.taken_by_name === 'Ramu Yadav') && severalTakenBy === 'Taken by: Ramu Yadav', JSON.stringify({ saved: several.map((c) => c?.taken_by_name), severalTakenBy }));
  check('the site sees the challan of two parties once, with both parties named and each line under its own',
    severalCard.length === 1 && [chPO.vendor_name, 'Raghav Steel Yard'].every((v) => severalCard[0].includes(v) && severalReceive.includes(v)), JSON.stringify({ severalCard, severalReceive }));

  // Sunny, 22 Dec: two people verify the goods after the site's GRN, and the bill waits for both. The Director names
  // them in Settings; a receipt and its approved bill then arrive, and each person verifies from their own phone
  await owner.go('/'); await sleep(2500);
  await owner.clickSel('button[aria-label^="Account"]'); await sleep(500);
  await owner.ev(`[...document.querySelectorAll('button')].find(b => b.offsetParent && b.textContent.trim() === 'Admin')?.click()`); await sleep(1200);
  const verifyStateBefore = await owner.ev(`document.querySelector('[data-testid="grn-verifiers-state"]')?.textContent ?? null`);
  await owner.set(`document.querySelector('[data-testid="grn-verifier-1"]')`, 'user-karan'); await sleep(300);
  await owner.set(`document.querySelector('[data-testid="grn-verifier-2"]')`, 'user-yogesh'); await sleep(300);
  await owner.ev(`document.querySelector('[data-testid="grn-verifiers-setting"]')?.scrollIntoView({ block: 'center' }); true`); await sleep(200);
  await owner.shot('34-two-people-verify-setting');
  await owner.clickSel('[data-testid="grn-verifiers-save"]'); await sleep(2000);
  const verifySetting = fake.db.payload('siteprocure_settings', 'app-settings');
  check('Sunny 22 Dec: the Director names the two people who verify receipts; the step is off until then, and is saved for everyone',
    /^Off/.test(verifyStateBefore ?? '') && JSON.stringify(verifySetting?.grn_verifier_ids) === JSON.stringify(['user-karan', 'user-yogesh']) && Boolean(verifySetting?.grn_verify_from),
    JSON.stringify({ verifyStateBefore, ids: verifySetting?.grn_verifier_ids, from: verifySetting?.grn_verify_from }));
  const verifyNow = new Date(Date.now() + 1000).toISOString();
  const paidBill = fake.db.payload('siteprocure_payments', payId);
  const paidGrn = fake.db.payload('siteprocure_grns', paidBill.grn_ids[0]);
  fake.db.put('siteprocure_grns', { ...paidGrn, id: 'GRN-E2E-VERIFY', created_at: verifyNow });
  fake.db.put('siteprocure_payments', {
    ...paidBill, id: 'PAY-E2E-VERIFY', grn_ids: ['GRN-E2E-VERIFY'], status: 'Approved', amount_paid: 0, tds_amount: 0, retention_amount: 0,
    balance_outstanding: paidBill.amount_to_pay, payment_parts: undefined, utr_number: undefined, paid_at: undefined, created_at: verifyNow, updated_at: verifyNow,
  });
  const payIt = () => head.api('/api/neon/sync', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ items: [{ collection: 'siteprocure_payments', record: { ...fake.db.payload('siteprocure_payments', 'PAY-E2E-VERIFY'), status: 'Paid', amount_paid: paidBill.amount_to_pay, balance_outstanding: 0, updated_at: new Date().toISOString() } }] }) });
  await head.go('/'); await sleep(3000);
  await head.tab('Payments'); await sleep(1200);
  await openParties(head);
  const verifyChip = await head.ev(`document.getElementById('payment-row-PAY-E2E-VERIFY')?.querySelector('[data-testid="goods-to-verify"]')?.textContent.trim() ?? null`);
  await head.ev(`document.getElementById('payment-row-PAY-E2E-VERIFY')?.querySelector('[data-testid="goods-to-verify"]')?.click(); true`); await sleep(1000);
  const verifyLock = await head.ev(`(() => { const p = document.querySelector('[data-testid="checklist-needs-verify"]'); const b = [...document.querySelectorAll('button')].find((e) => e.offsetParent && e.textContent.includes('Payment Locked')); return { why: p?.textContent.trim() ?? null, locked: Boolean(b?.disabled) }; })()`);
  await head.shot('34b-payment-waits-for-two-people');
  const refusedPay = await payIt();
  check('Sunny 22 Dec: an approved bill whose goods are not verified is locked on the Payments tab, naming both people, and the server refuses its payment',
    verifyChip === 'Goods to verify' && verifyLock.locked && /Karan/.test(verifyLock.why ?? '') && /Yogesh/.test(verifyLock.why ?? '') &&
      /cannot be paid yet/.test(refusedPay.body) && fake.db.payload('siteprocure_payments', 'PAY-E2E-VERIFY').status === 'Approved',
    JSON.stringify({ verifyChip, verifyLock, refused: refusedPay.body.slice(0, 200) }));
  const verifyOn = async (who, shot) => {
    await who.go('/'); await sleep(3000);
    await who.tab('GRN'); await sleep(1200);
    const band = await who.ev(`document.querySelector('[data-testid="grn-to-verify"]')?.innerText ?? null`);
    await who.clickSel('[data-testid="grn-to-verify-only"]'); await sleep(500);
    const wide = await who.ev('document.documentElement.scrollWidth <= window.innerWidth');
    await who.shot(shot);
    const pressed = await who.clickSel('[data-testid="verify-grn-GRN-E2E-VERIFY"]'); await sleep(2500);
    return { band, wide, pressed, by: (fake.db.payload('siteprocure_grns', 'GRN-E2E-VERIFY').verifications ?? []).map((v) => v.user_id) };
  };
  const firstVerify = await verifyOn(owner, '34c-director-verifies');
  const refusedAgain = await payIt();
  const secondVerify = await verifyOn(head, '34d-second-person-verifies');
  await head.tab('Payments'); await sleep(1200);
  await openParties(head);
  const released = await head.ev(`[...(document.getElementById('payment-row-PAY-E2E-VERIFY')?.querySelectorAll('button') ?? [])].some((b) => b.textContent.includes('Release Pay'))`);
  const paidNow = await payIt();
  check('Sunny 22 Dec: each of the two verifies from their own GRN tab; after one the bill still waits, after both it can be paid',
    firstVerify.pressed && firstVerify.wide && firstVerify.by.join() === 'user-karan' && /Yogesh/.test(refusedAgain.body) && !/by Karan/.test(refusedAgain.body) &&
      secondVerify.pressed && secondVerify.wide && secondVerify.by.join() === 'user-karan,user-yogesh' && released && fake.db.payload('siteprocure_payments', 'PAY-E2E-VERIFY').status === 'Paid',
    JSON.stringify({ firstVerify, refusedAgain: refusedAgain.body.slice(0, 160), secondVerify, released, paid: paidNow.body.slice(0, 160) }));

  // Demo test, 23 Dec: the Director's pop-up offers only what works on a payment, and never asks about one already approved
  await owner.go('/'); await sleep(4000);
  const askAbout = (id, status) => {
    const at = new Date().toISOString();
    fake.db.put('siteprocure_payments', { ...paidBill, id, grn_ids: [], status, amount_paid: 0, balance_outstanding: paidBill.amount_to_pay, payment_parts: undefined, created_at: at, updated_at: at });
    fake.db.put('siteprocure_app_notifications', { id: `NOTIF-${id}`, type: 'PAYMENT_DUE', title: `Approve payment ${id}`, message: 'E2E', entity_id: id, targetRoles: ['director'], created_at: at, updated_at: at });
  };
  const popup = () => owner.ev(`document.querySelector('[data-testid="director-popup-scrim"]')?.innerText ?? null`);
  askAbout('PAY-E2E-DONE', 'Approved');
  await sleep(28000);
  const askedAgain = await popup();
  const doneArrived = (await owner.store('siteprocure_payments')).some((p) => p.id === 'PAY-E2E-DONE');
  askAbout('PAY-E2E-ASK', 'Pending');
  for (let t = 0; t < 70 && !(await popup()); t++) await sleep(500);
  await sleep(600);
  const popupAsked = await popup();
  await owner.shot('35-director-payment-popup');
  await owner.clickSel('[data-testid="payment-popup-later"]'); await sleep(800);
  check('demo test 23 Dec: the payment pop-up offers Approve or Not now, leaves the bill waiting, and does not come up for a bill already approved',
    doneArrived && askedAgain === null && /PAY-E2E-ASK/.test(popupAsked ?? '') && /Not now/.test(popupAsked ?? '') && !/Reject|Query/i.test(popupAsked ?? '') && (await popup()) === null &&
      fake.db.payload('siteprocure_payments', 'PAY-E2E-ASK').status === 'Pending',
    JSON.stringify({ doneArrived, askedAgain, popupAsked: (popupAsked ?? '').slice(0, 300) }));

  // Demo test, 23 Dec: one invoice for two POs is shown and approved whole from the pop-up
  const groupAt = new Date().toISOString();
  const groupRow = (n, amount) => ({ ...paidBill, id: `PAY-E2E-GRP-${n}`, po_id: `PO-E2E-GRP-${n}`, po_number: `PO-2026-90${n}`, grn_ids: [], status: 'Pending', invoice_number: 'E2E-GRP', bill_number: 'E2E-GRP',
    bill_group_id: 'BILL-E2E', bill_amount: amount, amount_to_pay: amount, net_payable: amount, advance_adjusted: 0, amount_paid: 0, balance_outstanding: amount, payment_parts: undefined, created_at: groupAt, updated_at: groupAt });
  for (const [n, amount] of [[1, 224], [2, 3386]]) {
    fake.db.put('siteprocure_invoices', { id: `INV-E2E-GRP-${n}`, invoice_number: 'E2E-GRP', po_id: `PO-E2E-GRP-${n}`, po_number: `PO-2026-90${n}`, vendor_id: paidBill.vendor_id, vendor_name: paidBill.vendor_name,
      site_id: paidBill.site_id, site_name: paidBill.site_name, date: groupAt.slice(0, 10), amount, group_amount: 3610, bill_group_id: 'BILL-E2E', group_po_numbers: ['PO-2026-901', 'PO-2026-902'], status: 'Payment Ready', files: [], created_at: groupAt, updated_at: groupAt });
    fake.db.put('siteprocure_payments', groupRow(n, amount));
  }
  fake.db.put('siteprocure_app_notifications', { id: 'NOTIF-E2E-GRP', type: 'PAYMENT_DUE', title: 'Approve payment E2E-GRP', message: 'E2E', entity_id: 'PAY-E2E-GRP-1', targetRoles: ['director'], created_at: groupAt, updated_at: groupAt });
  for (let t = 0; t < 70 && !(await popup()); t++) await sleep(500);
  await sleep(600);
  const groupAsked = (await popup()) ?? '';
  await owner.shot('36-director-popup-one-bill-two-pos');
  await owner.ev(`[...document.querySelectorAll('[data-testid="director-popup-scrim"] button')].find((b) => /Approve/i.test(b.textContent))?.click(); true`);
  await sleep(3500);
  const groupStatus = [1, 2].map((n) => fake.db.payload('siteprocure_payments', `PAY-E2E-GRP-${n}`).status);
  check('demo test 23 Dec: the pop-up shows a two-PO invoice whole (₹3,610, both POs) and approves both',
    /3,610/.test(groupAsked) && /PO-2026-901/.test(groupAsked) && /PO-2026-902/.test(groupAsked) && groupStatus.join() === 'Approved,Approved',
    JSON.stringify({ groupStatus, groupAsked: groupAsked.slice(0, 400) }));

  // Karan, 26 Dec evening: no box above the ledger for such a bill; Release Pay on its row pays it whole, and cash asks for a voucher number
  await owner.tab('Payments'); await sleep(1200);
  await openParties(owner);
  const boxAbove = await owner.ev(`/One invoice, several POs/.test(document.body.innerText)`);
  await owner.ev(`[...(document.getElementById('payment-row-PAY-E2E-GRP-1')?.querySelectorAll('button') ?? [])].find((b) => b.textContent.includes('Release Pay'))?.click(); true`);
  await sleep(800);
  await owner.set(`document.querySelector('[data-testid="bill-group-pay-mode"]')`, 'Cash'); await sleep(300);
  const wholeBill = await owner.ev(`document.querySelector('[data-testid="bill-group-dialog"]')?.innerText ?? ''`);
  await owner.shot('36a-release-pay-one-bill-two-pos');
  check('Karan 26 Dec evening: a two-PO bill is paid whole from its own row, with no box above the ledger; cash asks for a voucher number',
    boxAbove === false && /3,610/.test(wholeBill) && /PO-2026-901/.test(wholeBill) && /PO-2026-902/.test(wholeBill) && /Voucher number/.test(wholeBill), JSON.stringify({ boxAbove, wholeBill }));
  await owner.ev('history.back()'); await sleep(600);

  // Karan's PDF of 24 Dec, point 3: a vendor's PDF bill showed as a broken picture; the viewer now draws its pages
  const { jsPDF } = await import('jspdf');
  const billPdf = new jsPDF();
  billPdf.text('Tax invoice RCPI/457', 20, 20);
  billPdf.addPage();
  billPdf.text('Page two', 20, 20);
  const pdfAt = new Date().toISOString();
  fake.db.put('siteprocure_invoices', { id: 'INV-E2E-PDF', invoice_number: 'E2E-PDF-457', po_id: paidBill.po_id, po_number: paidBill.po_number, vendor_id: paidBill.vendor_id, vendor_name: paidBill.vendor_name,
    site_id: paidBill.site_id, site_name: paidBill.site_name, date: pdfAt.slice(0, 10), amount: 100, status: 'Payment Ready', created_at: pdfAt, updated_at: pdfAt,
    files: [{ file_name: 'bill.pdf', file_url: `data:application/pdf;base64,${Buffer.from(billPdf.output('arraybuffer')).toString('base64')}` }] });
  await owner.tab('Invoice');
  const pdfRow = `[...document.querySelectorAll('tr')].find((r) => r.offsetParent && r.textContent.includes('E2E-PDF-457'))`;
  for (let t = 0; t < 70 && !(await owner.ev(`Boolean(${pdfRow})`)); t++) await sleep(500);
  await owner.ev(`[...(${pdfRow}?.querySelectorAll('button') ?? [])].find((b) => b.textContent.includes('View'))?.click(); true`);
  const pagesDrawn = () => owner.ev(`document.querySelectorAll('[data-testid="pdf-page"][data-drawn="true"]').length`);
  for (let t = 0; t < 30 && (await pagesDrawn()) < 2; t++) await sleep(500);
  await owner.shot('36b-invoice-pdf');
  check('Karan 24 Dec: a PDF bill opens in the viewer, every page drawn', (await pagesDrawn()) === 2, `${await pagesDrawn()} pages`);
  await owner.clickSel('button[title^="Close Lightbox"]');

  // Sunny, 25 Dec: a bill scanned in black and white opened as an empty white page, though the viewer counted it as drawn
  const scanAt = new Date().toISOString();
  fake.db.put('siteprocure_invoices', { ...fake.db.payload('siteprocure_invoices', 'INV-E2E-PDF'), id: 'INV-E2E-SCAN', invoice_number: 'E2E-SCAN-332', created_at: scanAt, updated_at: scanAt,
    files: [{ file_name: 'scan.pdf', file_url: `data:application/pdf;base64,${fs.readFileSync(path.join(ROOT, 'scripts/e2e/scanned-bill.pdf')).toString('base64')}` }] });
  const scanRow = `[...document.querySelectorAll('tr')].find((r) => r.offsetParent && r.textContent.includes('E2E-SCAN-332'))`;
  for (let t = 0; t < 70 && !(await owner.ev(`Boolean(${scanRow})`)); t++) await sleep(500);
  await owner.ev(`[...(${scanRow}?.querySelectorAll('button') ?? [])].find((b) => b.textContent.includes('View'))?.click(); true`);
  for (let t = 0; t < 30 && (await pagesDrawn()) < 1; t++) await sleep(500);
  const scanInk = await owner.ev(`(() => { const c = document.querySelector('[data-testid="pdf-page"]'); if (!c) return -1;
    const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; let dark = 0; for (let i = 0; i < d.length; i += 4) if (d[i] < 128) dark++; return dark / (c.width * c.height); })()`);
  await owner.shot('36c-invoice-scan');
  check('Sunny 25 Dec: a black-and-white scanned bill shows its writing, not an empty page', scanInk > 0.005 && scanInk < 0.5, `${scanInk}`);
  await owner.clickSel('button[title^="Close Lightbox"]');

  // Karan's PDF of 24 Dec, point 5: the diesel PO issued above goes straight to its invoice, with no challan or GRN
  const dieselRow = `[...document.querySelectorAll('[data-invoice-po="${dieselPO.id}"]')].find((n) => n.offsetParent)`;
  for (let t = 0; t < 20 && !(await owner.ev(`Boolean(${dieselRow})`)); t++) await sleep(500);
  await owner.ev(`(() => { const row = ${dieselRow}; const button = row?.matches('button') ? row : row?.querySelector('button'); (button ?? row)?.click(); return true; })()`);
  await sleep(800);
  const dieselInvoice = await owner.ev(`({ note: Boolean(document.querySelector('#invoice-form [data-testid="invoice-direct-bill"]')), deliveries: Boolean(document.querySelector('#invoice-form [data-testid="invoice-deliveries"]')), po: Number(document.querySelector('#invoice-form [data-testid="invoice-po-amount"]')?.dataset.value) })`);
  await owner.type('#invoice-form [data-testid="invoice-amount"]', String(dieselPO.grand_total));
  await owner.type('#invoice-form input[placeholder^="e.g."]', 'DSL/2026/01');
  await owner.upload('#invoice-form input[type=file]', invoiceScan);
  for (let t = 0; t < 25; t++) { await sleep(400); if (await owner.ev(`document.querySelector('#invoice-form')?.innerText.includes('invoice-scan') ?? false`)) break; }
  await owner.shot('36c-diesel-invoice');
  await owner.ev(`document.getElementById('invoice-form').requestSubmit(); true`);
  const dieselPayment = () => [...fake.db.entities.values()].find((r) => r.collection === 'siteprocure_payments' && r.payload.po_id === dieselPO.id)?.payload;
  for (let t = 0; t < 20 && !dieselPayment(); t++) await sleep(500);
  check('Karan 24 Dec: a diesel PO is billed with no challan or GRN, and its payment waits for the Director',
    dieselInvoice.note && !dieselInvoice.deliveries && dieselInvoice.po === dieselPO.grand_total && dieselPayment()?.bill_amount === dieselPO.grand_total && dieselPayment()?.status === 'Pending' && dieselPayment()?.grn_ids.length === 0,
    JSON.stringify({ dieselInvoice, total: dieselPO.grand_total, status: dieselPO.status, payment: dieselPayment() && { bill: dieselPayment().bill_amount, status: dieselPayment().status }, alert: await owner.alert() }));

  // Karan, 24 Dec evening: 30 cones taken from the shop and 9 sent. "Same as PO" on the next challan takes nothing more
  // from the shop (it took 21 again, and showed 21 in stock), and "Issue from store" adds bolts to the same challan
  const coneAt = new Date().toISOString();
  const conePO = { ...severalPOs[0], id: 'PO-E2E-CONE', po_number: 'PO-2026-0990', status: 'Dispatched', created_at: coneAt, updated_at: coneAt,
    items: [{ ...severalPOs[0].items[0], id: 'cone', item_name: 'QA Safety Cone', unit: 'Nos', quantity: 30 }] };
  fake.db.put('siteprocure_pos', conePO);
  fake.db.put('siteprocure_challans', { id: 'CHAL-E2E-CONE', challan_number: 'CHAL/2026-0990/1', po_id: conePO.id, po_number: conePO.po_number, vendor_id: conePO.vendor_id, vendor_name: conePO.vendor_name,
    site_from_id: 'shop-vendor', site_from_name: conePO.vendor_name, site_to_id: conePO.site_id, site_to_name: conePO.site_name, date: todayKey(), vehicle_number: 'CG07LY4441', actual_qty: 9, attachments: {}, status: 'Dispatched',
    lines: [{ id: 'cone-1', challan_id: 'CHAL-E2E-CONE', po_line_id: 'cone', item_name: 'QA Safety Cone', qty_received_shop: 30, qty_required_po: 30, qty_sent_site: 9, outstanding_qty: 0, stock_qty: 21, qty_requirement: 9 }],
    created_by_id: 'user-karan', created_by_name: 'Karan', created_at: coneAt, updated_at: coneAt });
  await owner.go('/'); await sleep(3000);
  await owner.tab('Challan'); await sleep(1200);
  for (let t = 0; t < 30 && !(await owner.ev(`Boolean(document.getElementById('challan-po-PO-E2E-CONE'))`)); t++) await sleep(500);
  await owner.ev(`[...document.getElementById('challan-po-PO-E2E-CONE').querySelectorAll('button')].find((b) => b.textContent.includes('New challan'))?.click(); true`);
  await sleep(1200);
  // Sunny, 24 Dec: what was bought over the requirement goes into the store's stock (25 needed of 30: 5 extra)
  await owner.type('input[aria-label="QA Safety Cone requirement"]', '25'); await sleep(200);
  await owner.type('input[aria-label="QA Safety Cone sent to site"]', '16'); await sleep(400);
  const coneExtra = await owner.ev(`[...document.querySelectorAll('[data-testid="challan-line-extra"]')].find((e) => e.offsetParent)?.innerText ?? ''`);
  await owner.shot('36c-extra-to-store-phone');
  check('Sunny 24 Dec: New challan says 5 cones bought over the requirement go into store stock', coneExtra === '5 extra: goes into store stock', coneExtra);
  await owner.clickSel('[data-testid="same-as-po-all"]'); await sleep(400);
  const seen = (sel) => `[...document.querySelectorAll('${sel}')].find((e) => e.offsetParent)`;
  const coneLook = await owner.ev(`({ needs: ${seen('input[aria-label="QA Safety Cone requirement"]')}?.value, shop: ${seen('input[aria-label="QA Safety Cone received from shop"]')}?.value, sent: ${seen('input[aria-label="QA Safety Cone sent to site"]')}?.value, outstanding: ${seen('[data-testid="challan-line-outstanding"]')}?.innerText, stock: ${seen('[data-testid="challan-line-stock"]')}?.innerText, ticked: document.querySelector('[data-testid="same-as-po-all"]').checked })`);
  check('Karan 24 Dec evening: "Same as PO" after 30 taken and 9 sent takes 0 more from the shop, sends 21, and leaves 0 outstanding and 0 in stock',
    JSON.stringify(coneLook) === JSON.stringify({ needs: '30', shop: '', sent: '21', outstanding: 'Outstanding: 0', stock: 'Stock: 0', ticked: true }), JSON.stringify(coneLook));
  await owner.clickSel('[data-testid="challan-store-add"]'); await sleep(400);
  await owner.type('[data-testid="challan-store-items"] input', 'bolt'); await sleep(400);
  await owner.shot('36d-store-item-search-phone');
  await key('ArrowDown', 'ArrowDown', 40); await key('Enter', 'Enter', 13, '\r'); await sleep(400);
  await owner.type('input[aria-label="Bolt M16 sent from store"]', '20'); await sleep(300);
  const boltLeft = await owner.ev(`document.querySelector('[data-testid="challan-store-left"]')?.innerText`);
  await owner.type('input[placeholder^="e.g. CG07LY4441"]', 'CG04JB8833'); await sleep(200);
  const coneFits = await owner.ev('document.documentElement.scrollWidth <= window.innerWidth');
  await owner.type('[data-testid="challan-store-requirement"]', '25'); await sleep(200);
  await owner.ev(`document.querySelector('[data-testid="challan-store-items"]').scrollIntoView({ block: 'center' }); true`); await sleep(300);
  await owner.shot('36e-po-and-store-phone');
  await owner.s('Emulation.setDeviceMetricsOverride', { width: 1180, height: 820, deviceScaleFactor: 2, mobile: false }); await sleep(600);
  await owner.ev(`document.querySelector('[data-testid="challan-store-items"]').scrollIntoView({ block: 'center' }); true`); await sleep(300);
  await owner.shot('36f-po-and-store-tablet');
  await owner.s('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true }); await sleep(600);
  await owner.click('Save Delivery Challan', 'button[type=submit]');
  const coneSaved = () => [...fake.db.entities.values()].filter((r) => r.collection === 'siteprocure_challans' && r.payload.vehicle_number?.replace(/\W/g, '') === 'CG04JB8833').map((r) => r.payload);
  for (let t = 0; t < 20 && coneSaved().length < 2; t++) await sleep(500);
  await owner.shot('36g-po-and-store-saved');
  const [conePart, storePart] = [coneSaved().find((c) => c.po_id), coneSaved().find((c) => c.stock_issue)];
  check('Karan 24 Dec evening: the PO\'s cones and 20 bolts from store are saved as one challan, one number',
    boltLeft === '100' && coneFits && coneSaved().length === 2 && conePart?.lines[0].qty_sent_site === 21 && conePart.lines[0].stock_qty === 0 && storePart?.lines[0].qty_sent_site === 20 && storePart.lines[0].qty_requirement === 25 &&
      conePart.challan_group_id === storePart.challan_group_id && conePart.challan_number === storePart.challan_number,
    JSON.stringify({ boltLeft, coneFits, saved: coneSaved().map((c) => [c.challan_number, c.po_number, c.lines.map((l) => [l.item_name, l.qty_sent_site, l.stock_qty])]), alert: await owner.alert() }));

  // ---- 24 Dec: Karan's asks that were partly built: general items and rates in Issue from stock, a PO without a
  // requirement, no list on an empty PO item box, a material's vendors and past purchases ----
  const rest = await phone('rest');
  await rest.go('/login');
  await rest.signIn('9876543210', 'Admin / Director', fake.PINS['user-karan']); await sleep(2500);
  const restAt = new Date().toISOString();
  fake.db.put('siteprocure_vehicles', { id: 'VEH-E2E-REST', number: 'CG07LY5555', type: 'Hyva', active: true, created_at: restAt, updated_at: restAt });
  fake.db.put('siteprocure_stock', {
    id: 'HO-OPEN-E2E-WASTE', site_id: 'site-head-office', site_name: 'Head Office', item_category: 'Opening stock', item_name: 'Cotton Waste 2412', unit: 'Kg', opening_stock: 9, opening_rate: 80,
    received_qty: 0, issued_qty: 0, closing_stock: 9, minimum_threshold: 0, opening_date: `${todayKey()}T00:00:00.000Z`, opening_entered_by: 'Karan', updated_at: restAt,
  });
  fake.db.put('siteprocure_requirements', {
    id: 'REQ-2026-092', site_id: 'site-odi', site_name: 'OD-01 Narbhangpur Odisha', item_category: 'Spare Parts', categories: ['Spare Parts'],
    items: [{ id: 'REQ-2026-092-1', category: 'Spare Parts', item_name: 'Cotton Waste 2412', quantity: 5, unit: 'Kg' }],
    input_mode: 'typed', priority: 'normal', required_by_date: '2026-12-30', requested_by_id: 'user-engineer', requested_by_name: 'Ramesh Mohanty', requested_by_phone: '9826100099',
    purchase_person_id: 'transport-department', purchase_person_name: 'Transport Department', status: 'Approved', created_at: restAt, updated_at: restAt,
  });
  await rest.go('/'); await sleep(2500);
  await rest.tab('Challan'); await sleep(1200);
  await rest.clickSel('[data-testid="challan-issue-from-store"]'); await sleep(500);
  await rest.clickSel('[data-testid="issue-from-store-REQ-2026-092"]'); await sleep(800);
  await rest.type('input[aria-label="Quantity of Cotton Waste 2412 to send"]', '3'); await sleep(300);
  await rest.type('[data-testid="stock-issue-dialog"] input[placeholder^="e.g. CG07LY4441"]', 'CG07LY5555'); await sleep(200);
  await rest.clickSel('[data-testid="stock-issue-save"]'); await sleep(600);
  const vehicleAsked = await rest.alert();
  await rest.clickSel('[data-testid="stock-issue-general"]'); await sleep(300);
  const issueLook = await rest.ev(`({ rate: document.querySelector('[data-testid="stock-rate"]')?.textContent, amount: document.querySelector('[data-testid="stock-amount"]')?.textContent, worth: document.querySelector('[data-testid="stock-issue-worth"]')?.textContent, wide: document.documentElement.scrollWidth <= window.innerWidth })`);
  await rest.shot('38-issue-general-items');
  await rest.s('Emulation.setDeviceMetricsOverride', { width: 820, height: 1180, deviceScaleFactor: 1, mobile: true }); await sleep(500);
  await rest.shot('38b-issue-general-items-tablet');
  await rest.s('Emulation.setDeviceMetricsOverride', { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false }); await sleep(500);
  await rest.shot('38c-issue-general-items-computer');
  await rest.s('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true }); await sleep(300);
  await rest.clickSel('[data-testid="stock-issue-save"]'); await sleep(3000);
  const generalChallan = [...fake.db.entities.values()].find((r) => r.collection === 'siteprocure_challans' && r.payload.requirement_id === 'REQ-2026-092')?.payload;
  check('24 Dec: Issue from stock asks for a fleet vehicle or "General items", shows the rate and what it is worth, and saves general items on whichever truck carries them',
    /General items, no vehicle/.test(vehicleAsked) && /80.*per Kg.*opening stock/.test(issueLook.rate ?? '') && issueLook.amount === '₹240' && /240/.test(issueLook.worth ?? '') && issueLook.wide &&
      generalChallan?.general_items === true && !generalChallan.lines[0].for_vehicle_id && generalChallan.lines[0].qty_sent_site === 3,
    JSON.stringify({ vehicleAsked, issueLook, saved: generalChallan && { g: generalChallan.general_items, v: generalChallan.vehicle_number } }));

  await rest.go('/'); await sleep(2000);
  await rest.tab('POs'); await rest.click('New PO'); await sleep(1500);
  await rest.clickSel('[data-testid="po-kind-direct"]'); await sleep(500);
  await rest.shot('39-po-without-requirement');
  await rest.set(`document.querySelector('[data-testid="po-material-select"]')`, 'Steel'); await sleep(300);
  await rest.set(vendorSel, 'vendor-1'); await sleep(300);
  await rest.ev(`document.querySelector('input[aria-label="Line 1 item name"]').focus(); true`); await sleep(400);
  const listWhenEmpty = await rest.ev(`Boolean(document.querySelector('[data-testid="po-item-suggestions"]'))`);
  await rest.shot('39b-po-item-box-empty');
  await rest.type('input[aria-label="Line 1 item name"]', 'TMT Steel 12mm');
  await rest.type('input[aria-label="Line 1 quantity"]', '2');
  await rest.set(`document.querySelector('[aria-label="Line 1 unit"]')`, 'MT'); await sleep(200);
  await rest.type('input[aria-label="Line 1 rate"]', '50000');
  await rest.set(`document.querySelector('[aria-label="Line 1 GST"]')`, '18'); await sleep(200);
  await rest.type('#po-delivery-date', typedDateAhead(11)); await sleep(200);
  for (const value of ['Site Incharge', '9826100099']) {
    await rest.ev(`document.querySelector('form :invalid')?.focus()`);
    await rest.s('Input.insertText', { text: value });
  }
  await rest.click('Issue Purchase Order (No requirement)', 'button[type="submit"]'); await sleep(3000);
  const directPO = [...fake.db.entities.values()].find((r) => r.collection === 'siteprocure_pos' && r.payload.without_requirement)?.payload;
  check('24 Dec: the Director raises a Steel PO with no requirement, saved on the server for its site and its purchase head; an empty item box opens no list',
    !listWhenEmpty && directPO?.status === 'Issued' && !directPO.requirement_id && !directPO.is_inhouse_store && directPO.material === 'Steel' && directPO.purchase_person_id === 'user-yogesh',
    JSON.stringify({ listWhenEmpty, po: directPO && { n: directPO.po_number, s: directPO.status, m: directPO.material, p: directPO.purchase_person_name, inhouse: directPO.is_inhouse_store }, alert: await rest.alert() }));

  // Karan and Sunny, 27 Dec: "Purchase for Store" has its own form, waits for the Director, and its goods go into the
  // store picked. The Purchase Head raises it, the Director approves and receives it
  await head.go('/'); await sleep(2500);
  await head.tab('POs'); await head.click('New PO'); await sleep(1500);
  await head.shot('41-new-po-choice');
  await head.clickSel('[data-testid="po-kind-store"]'); await sleep(600);
  await head.clickSel('[data-testid="store-pick-Main"]'); await sleep(300);
  await head.click('Send for approval', 'button[type="submit"]'); await sleep(600);
  const storeMissing = await head.ev(`document.querySelector('[data-testid="store-missing-summary"]')?.innerText ?? ''`);
  if (await head.ev(`Boolean(document.getElementById('store-incharge'))`)) await head.type('#store-incharge', 'Piyush Sir');
  await head.type('input[aria-label="Line 1 item name"]', 'Store Broom');
  await head.type('input[aria-label="Line 1 quantity"]', '12');
  await head.set(`document.querySelector('[aria-label="Line 1 unit"]')`, 'Nos'); await sleep(200);
  await head.type('input[aria-label="Line 1 rate"]', '100');
  await head.set(`document.querySelector('[aria-label="Line 1 GST"]')`, '18'); await sleep(200);
  await head.set(vendorSel, 'vendor-1'); await sleep(300);
  await head.shot('41b-store-purchase-form');
  const storeWide = await head.ev(`document.documentElement.scrollWidth <= window.innerWidth`);
  await head.click('Send for approval', 'button[type="submit"]'); await sleep(3000);
  const storeSent = await head.ev(`document.querySelector('[data-testid="store-purchase-sent"]')?.innerText ?? ''`);
  await head.shot('41c-store-purchase-sent');
  const storePO = () => [...fake.db.entities.values()].find((r) => r.collection === 'siteprocure_pos' && r.payload.stock_store)?.payload;
  const storeWaiting = storePO();
  check('27 Dec: Purchase for Store says what is missing, then waits for the Director with no requirement and no challan',
    /missing/i.test(storeMissing) && /Sent to the Director/.test(storeSent) && storeWide && storeWaiting?.status === 'Pending Approval' && storeWaiting.stock_store === 'Main' && !storeWaiting.requirement_id && storeWaiting.challan_required === false,
    JSON.stringify({ storeMissing, storeSent: storeSent.slice(0, 120), storeWide, po: storeWaiting && { s: storeWaiting.status, store: storeWaiting.stock_store }, alert: await head.alert() }));
  await head.click('See this PO'); await sleep(1200);
  const headMayApprove = await head.ev(`Boolean(document.querySelector('[data-testid="store-approvals"]')) && [...document.querySelectorAll('[data-testid="store-approvals"] button')].some((b) => /Approve|Reject/.test(b.textContent))`);
  const headSeesIt = await head.ev(`/Waiting for the Director/.test(document.querySelector('[data-testid="store-approvals"]')?.innerText ?? '')`);
  await rest.go('/'); await sleep(4000);
  await rest.tab('POs'); await sleep(800);
  await rest.shot('41d-store-purchase-approval');
  await rest.click('Approve and issue PO'); await sleep(3500);
  check('27 Dec: only the Director can approve a store purchase, and it is then issued', headSeesIt && !headMayApprove && storePO()?.status === 'Issued' && storePO()?.approving_director_name === 'Karan',
    JSON.stringify({ headSeesIt, headMayApprove, s: storePO()?.status, by: storePO()?.approving_director_name }));
  await rest.clickSel('[data-testid="receive-into-stock"]'); await sleep(600);
  await rest.type('[aria-label="Store Broom into stock"]', '12'); await sleep(200);
  await rest.shot('41e-store-purchase-receive');
  await rest.click('Receive into stock', '[role="dialog"] button[type="submit"]'); await sleep(3500);
  const storeGRN = [...fake.db.entities.values()].find((r) => r.collection === 'siteprocure_grns' && r.payload.po_id === storeWaiting?.id)?.payload;
  check('27 Dec: the goods of a store purchase are received into the store it names', storeGRN?.stock_store === 'Main' && storePO()?.status === 'Received', JSON.stringify({ grn: storeGRN && { store: storeGRN.stock_store }, s: storePO()?.status }));

  await rest.go('/'); await sleep(2500);
  await rest.click('Material', '[role="tab"]'); await sleep(1000);
  // In the materials list only: Home names parties such as "Raghav Steel Yard" too
  await rest.ev(`(() => { const list = [...document.querySelectorAll('h2')].find((h) => h.textContent.includes('Materials & Commodity'))?.closest('.space-y-6');
    [...(list?.querySelectorAll('button, tr, [role="button"]') ?? [])].find((e) => e.offsetParent && /^\\s*(TMT )?Steel/.test(e.innerText))?.click(); return true; })()`); await sleep(1200);
  const bought = await rest.ev(`({ vendors: document.querySelector('[data-testid="material-vendors"]')?.innerText, rows: document.querySelector('[data-testid="material-purchase-rows"]')?.innerText, wide: document.documentElement.scrollWidth <= window.innerWidth })`);
  await rest.ev(`document.querySelector('[data-testid="material-purchases"]')?.scrollIntoView(); true`); await sleep(400);
  await rest.shot('40-material-vendors');
  await rest.s('Emulation.setDeviceMetricsOverride', { width: 820, height: 1180, deviceScaleFactor: 1, mobile: true }); await sleep(600);
  await rest.ev(`document.querySelector('[data-testid="material-purchases"]')?.scrollIntoView(); true`); await sleep(300);
  await rest.shot('40b-material-vendors-tablet');
  check('24 Dec: tapping a material shows its vendors and past purchases, the new PO among them',
    /Test Vendor/.test(bought.vendors ?? '') && Boolean(directPO) && (bought.rows ?? '').includes(directPO.po_number) && bought.wide, JSON.stringify(bought).slice(0, 500));

  // The Director's End of day and End of month screens: every figure opens the list it was counted from, Back returns,
  // and nothing runs off the side of a phone
  await owner.go('/'); await sleep(2500);
  await owner.ev(`document.querySelector('[role="dialog"]') && window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))`); await sleep(500);
  const homeSwitch = await owner.ev(`({ views: [...document.querySelectorAll('[data-testid^="home-view-"]')].map((b) => b.textContent.trim()), overview: !!document.querySelector('[data-testid="dashboard-tab-reports"]') })`);
  check('the Director\'s Home opens on the overview, with End of day, End of month and Downloads beside it',
    JSON.stringify(homeSwitch) === JSON.stringify({ views: ['Overview', 'End of day', 'End of month', 'Downloads'], overview: true }), JSON.stringify(homeSwitch));
  const listOf = async (figure) => {
    await owner.clickSel(figure); await sleep(500);
    const list = await owner.ev(`({ open: !!document.querySelector('[data-testid="figure-list"]'), summary: document.querySelector('[data-testid="figure-list-summary"]')?.textContent ?? '', wide: document.documentElement.scrollWidth <= innerWidth })`);
    await owner.ev('history.back()'); await sleep(600);
    return { ...list, back: await owner.ev(`!!document.querySelector(${JSON.stringify(figure)})`) };
  };
  await owner.clickSel('[data-testid="home-view-day"]'); await sleep(800);
  await owner.shot('36a-end-of-day');
  const stages = await owner.ev(`[...document.querySelectorAll('[data-testid^="day-stage-"]')].map((b) => ({ id: b.dataset.testid, count: b.dataset.count }))`);
  const dayLists = [];
  for (const s of stages) dayLists.push({ ...s, ...(await listOf(`[data-testid="${s.id}"]`)) });
  check('End of day: each of the six steps opens its own list with the same count, and Back returns to the day',
    stages.length === 6 && stages.some((s) => Number(s.count) > 0) && dayLists.every((l) => l.open && l.back && l.wide && l.summary.startsWith(`${l.count} `)), JSON.stringify(dayLists).slice(0, 700));
  // Karan, 28 Dec: what is bought for the store shows at the store, not as Head Office
  await owner.clickSel('[data-testid="day-stage-orders"]'); await sleep(500);
  const storeOption = await owner.ev(`[...document.querySelectorAll('[data-testid="figure-list-site"] option')].map((o) => o.textContent).find((t) => t.startsWith('For store (Main)')) ?? ''`);
  await owner.set(`document.querySelector('[data-testid="figure-list-site"]')`, 'store:Main'); await sleep(500);
  const storeList = await owner.ev(`document.querySelector('[data-testid="figure-list"]')?.innerText ?? ''`);
  await owner.shot('36a2-for-store');
  await owner.ev('history.back()'); await sleep(600);
  const storeLine = await owner.ev(`document.querySelector('[data-testid="day-sites"]')?.innerText.includes('For store (Main)') ?? false`);
  check('28 Dec: a store purchase shows as "For store" in the day\'s orders, their site filter and the site totals', Boolean(storeOption) && storeList.includes(storePO().po_number) && storeLine,
    JSON.stringify({ storeOption, storeLine, list: storeList.slice(0, 300) }));
  // Sunny, 26 Dec: key highlights lead both reports, and each opens what it speaks of
  const highlightsOpen = async () => {
    const ids = await owner.ev(`[...document.querySelectorAll('[data-testid^="highlight-"]')].map((e) => ({ id: e.dataset.testid, text: e.innerText }))`);
    const rows = [];
    for (const h of ids) if (['largest-order', 'ordered'].includes(h.id.replace('highlight-', ''))) rows.push({ ...h, ...(await listOf(`[data-testid="${h.id}"] button`)) });
    return { ids, rows, wide: await owner.ev('document.documentElement.scrollWidth <= innerWidth') };
  };
  const dayHigh = await highlightsOpen();
  await owner.s('Emulation.setDeviceMetricsOverride', { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false }); await sleep(500);
  await owner.shot('36a-end-of-day-computer');
  await owner.s('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true }); await sleep(400);
  await owner.clickSel('[data-testid="home-view-month"]'); await sleep(800);
  await owner.shot('36b-end-of-month');
  const monthHigh = await highlightsOpen();
  await owner.s('Emulation.setDeviceMetricsOverride', { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false }); await sleep(500);
  await owner.shot('36b-end-of-month-computer');
  await owner.s('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true }); await sleep(400);
  check('26 Dec: key highlights lead End of day and End of month, and open the list behind them',
    [dayHigh, monthHigh].every((v) => v.ids.length > 0 && v.wide && v.rows.length === 1 && v.rows.every((r) => r.open && r.back && r.wide && !r.summary.startsWith('0 '))), JSON.stringify({ dayHigh, monthHigh }).slice(0, 900));
  const heads = await owner.ev(`[...document.querySelectorAll('[data-testid^="month-head-"]')].map((b) => ({ id: b.dataset.testid, value: Number(b.dataset.value) }))`);
  const monthLists = [];
  for (const h of heads) monthLists.push({ ...h, ...(await listOf(`[data-testid="${h.id}"]`)) });
  const rupees = (text) => Number((text.split('₹')[1] ?? '0').replace(/,/g, '').replace(/\.$/, ''));
  const monthWide = await owner.ev('document.documentElement.scrollWidth <= innerWidth');
  check('End of month: each of the four amounts opens a list that adds up to it, and Back returns to the month',
    heads.length === 4 && heads.some((h) => h.value > 0) && monthWide && monthLists.every((l) => l.open && l.back && l.wide && Math.abs(rupees(l.summary) - l.value) < 0.01), JSON.stringify(monthLists).slice(0, 700));
  // Karan, 25 Dec evening: the lists filter by creditor owner, and add up that owner's purchases
  await owner.clickSel('[data-testid="month-head-orders"]'); await sleep(500);
  const allOrders = await owner.ev(`document.querySelector('[data-testid="figure-list-summary"]')?.textContent ?? ''`);
  const ownerNames = await owner.ev(`[...document.querySelectorAll('[data-testid="figure-list-owner"] option')].map((o) => o.value)`);
  await owner.set(`document.querySelector('[data-testid="figure-list-owner"]')`, ownerNames[1] ?? ''); await sleep(400);
  await owner.shot('36c-list-by-creditor-owner');
  await owner.s('Emulation.setDeviceMetricsOverride', { width: 1180, height: 820, deviceScaleFactor: 1, mobile: true }); await sleep(600);
  await owner.shot('36d-list-by-creditor-owner-tablet');
  await owner.s('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true }); await sleep(400);
  const ownersOrders = await owner.ev(`document.querySelector('[data-testid="figure-list-summary"]')?.textContent ?? ''`);
  check('25 Dec: the month\'s purchase list filters by creditor owner, with its own count and total',
    ownerNames.length > 1 && / of \d+ purchase orders?, ₹/.test(ownersOrders) && ownersOrders !== allOrders, JSON.stringify({ allOrders, ownerNames, ownersOrders }));
  // Karan, 26 Dec: paid and outstanding on each PO, and the same POs added up by party
  const listTotals = () => owner.ev(`({ total: [...document.querySelectorAll('[data-testid="figure-list"] tfoot td')].slice(-3).map((c) => c.textContent), heads: [...document.querySelectorAll('[data-testid="figure-list"] table.table-fixed > thead th')].map((c) => c.textContent), wide: document.documentElement.scrollWidth <= innerWidth })`);
  await owner.shot('36e-orders-phone');
  const eachPO = await listTotals();
  await owner.clickSel('[data-testid="figure-list-by-party"]'); await sleep(400);
  const byParty = await listTotals();
  await owner.shot('36f-orders-by-party-phone');
  await owner.s('Emulation.setDeviceMetricsOverride', { width: 1180, height: 820, deviceScaleFactor: 1, mobile: true }); await sleep(500);
  await owner.shot('36g-orders-by-party-tablet');
  await owner.clickSel('[data-testid="figure-list-by-po"]'); await sleep(400);
  await owner.shot('36h-orders-by-item-tablet');
  await owner.s('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true }); await sleep(400);
  check('26 Dec: the purchase list shows paid and outstanding in place of the status, and party wise it adds up the same',
    eachPO.heads.slice(-3).join() === 'PO amount,Paid,Outstanding' && byParty.heads.join() === 'Party,Purchase orders,PO amount,Paid,Outstanding' && eachPO.total.length === 3 && eachPO.total.join() === byParty.total.join() && eachPO.wide && byParty.wide, JSON.stringify({ eachPO, byParty }));
  await owner.ev('history.back()'); await sleep(600);
  // The Downloads screen (25 Dec): two lists added up by site then month make an Excel, a PDF and a zip of CSVs; a party
  // picked leaves out the list with no party. The files are caught as the page saves them
  await owner.clickSel('[data-testid="home-view-downloads"]'); await sleep(800);
  await owner.ev(`(() => { window.__saved = []; HTMLAnchorElement.prototype.click = function () { if (this.download) { const name = this.download; fetch(this.href).then((r) => r.arrayBuffer()).then((b) => window.__saved.push({ name, size: b.byteLength, start: String.fromCharCode(...new Uint8Array(b).slice(0, 4)) })); } }; return true; })()`);
  await owner.clickSel('[data-testid="downloads-list-stock-in"]'); await sleep(300);
  await owner.set(`document.querySelector('[data-testid="downloads-by-0"]')`, 'site'); await sleep(300);
  await owner.set(`document.querySelector('[data-testid="downloads-by-1"]')`, 'month'); await sleep(300);
  for (const format of ['xlsx', 'pdf', 'csv']) { await owner.clickSel(`[data-testid="downloads-${format}"]`); await sleep(1500); }
  const saved = await owner.ev('window.__saved');
  await owner.clickSel('[data-testid="downloads-filter-party"]'); await sleep(300);
  await owner.clickSel('[data-testid="downloads-picker-panel"] input[type="checkbox"]'); await sleep(300);
  const picked = await owner.ev(`({ summary: document.querySelector('[data-testid="downloads-summary"]')?.innerText ?? '', preview: document.querySelector('[data-testid="downloads-preview"] h2 + p, [data-testid="downloads-preview"] table caption')?.textContent, wide: document.documentElement.scrollWidth <= innerWidth })`);
  await owner.shot('36c-downloads');
  check('Downloads: two lists added up by site and month are saved as Excel, PDF and CSV, and a filter leaves out the list that lacks it',
    saved.length === 3 && saved.every((f) => /^AmarInfra_/.test(f.name) && f.size > 500) && saved[0].start.startsWith('PK') && saved[1].start === '%PDF' && /Left out: it has no party/.test(picked.summary) && picked.wide, JSON.stringify({ saved, picked }));
  await owner.clickSel('[data-testid="home-view-overview"]');

  // Sunny, 25 Dec: the Auditor login has Explore, where it cuts the lists as it likes, and can write only its own views
  const { hashPin } = await import(path.join(ROOT, 'src/lib/server/pin.ts'));
  fake.db.put('siteprocure_users', { id: 'user-explorer', name: 'Data Viewer', phone: '9826100077', role: 'explorer', account_status: 'Approved', updated_at: new Date().toISOString() });
  fake.db.credentials.set('user-explorer', { user_id: 'user-explorer', pin_hash: await hashPin('4826'), pin_version: 1, failed_attempts: 0, locked_until: null });
  const explorer = await phone('explorer');
  await explorer.go('/login');
  await explorer.signIn('9826100077', 'Auditor', '4826');
  await sleep(4000);
  const exploreText = (id) => explorer.ev(`document.querySelector('[data-testid="${id}"]')?.innerText ?? ''`);
  const exploreCount = async () => Number((await exploreText('explore-count')).match(/^[\d,]+/)?.[0].replace(/,/g, '') ?? 0);
  // Sunny, 27 Dec: it opens on what to check; a mark reaches the server and the record's own data does not change
  const checksOpen = await explorer.ev(`document.querySelectorAll('[data-testid="checks-row"]').length`);
  await explorer.shot('37-checks');
  const checksWide = await explorer.ev('document.documentElement.scrollWidth <= innerWidth');
  if (checksOpen) {
    await explorer.clickSel('[data-testid="checks-row"] button'); await sleep(600);
    await explorer.clickSel('[data-testid="mark-ask"]'); await sleep(300);
    await explorer.set(`document.querySelector('[data-testid="mark-note"]')`, 'Where is the receipt?'); await sleep(200);
    await explorer.clickSel('[data-testid="mark-ask-go"]'); await sleep(3500);
    await explorer.shot('37b-checks-question');
    await explorer.clickSel('[data-testid="explore-record-close"]'); await sleep(300);
  }
  const marksKept = (await explorer.api('/api/neon/sync')).body;
  const askedCount = await explorer.ev(`document.querySelector('[data-testid="checks-look-question"]')?.innerText ?? ''`);
  check('Auditor: opens on To check, and a question on a record is kept on the server',
    checksOpen > 0 && checksWide && /Where is the receipt\?/.test(marksKept) && /\(1\)/.test(askedCount), JSON.stringify({ checksOpen, checksWide, askedCount }));
  await explorer.tab('Explore'); await sleep(1500);
  const tiles = await explorer.ev(`document.querySelectorAll('[data-testid="explore-tile"]').length`);
  await explorer.shot('38-explore-board');
  await explorer.clickSel('[data-testid="explore-topic-buying"]'); await sleep(400);
  await explorer.clickSel('[data-testid="explore-set-orders"]'); await sleep(500);
  const every = await exploreCount();
  await explorer.clickSel('[data-testid="explore-show-totals"]'); await sleep(500);
  await explorer.clickSel('[data-testid="explore-group"] button'); await sleep(500);
  const behindTotal = await exploreCount();
  await explorer.clickSel('[data-testid="explore-card"]'); await sleep(600);
  await explorer.shot('38b-explore-record');
  const recordText = await exploreText('explore-record');
  // Karan, 26 Dec evening: the PO's own PDF opens in the viewer, as a bill's file does
  await explorer.clickSel('[data-testid="explore-record"] [data-testid="explore-paper"]');
  const poPages = () => explorer.ev(`document.querySelectorAll('[data-testid="pdf-page"][data-drawn="true"]').length`);
  for (let t = 0; t < 30 && (await poPages()) < 1; t++) await sleep(500);
  await explorer.shot('38c-po-pdf-in-explorer');
  check('Karan 26 Dec evening: a PO\'s record opens our PO PDF', (await poPages()) >= 1, `${await poPages()} pages`);
  await explorer.clickSel('button[title^="Close Lightbox"]'); await sleep(400);
  await explorer.clickSel('[data-testid="explore-record-close"]'); await sleep(300);
  await explorer.clickSel('[data-testid="explore-open-save"]'); await sleep(300);
  await explorer.clickSel('[data-testid="explore-save-go"]'); await sleep(3500);
  const exploreWide = await explorer.ev('document.documentElement.scrollWidth <= innerWidth');
  const keptViews = (await explorer.api('/api/neon/sync')).body;
  await explorer.api('/api/neon/sync', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ collection: 'siteprocure_sites', records: [{ id: 'site-x', name: 'X', updated_at: new Date().toISOString() }] }) });
  const wroteSite = /"site-x"/.test((await explorer.api('/api/neon/sync')).body);
  check('Auditor: Explore opens on its board, a total opens the records behind it, a record opens in full, its view is kept on the server, and it writes nothing else',
    tiles > 3 && every > 0 && behindTotal > 0 && behindTotal <= every && /Everything saved on this record/.test(recordText) && exploreWide && /siteprocure_views/.test(keptViews) && !wroteSite,
    JSON.stringify({ tiles, every, behindTotal, exploreWide, views: /siteprocure_views/.test(keptViews), wroteSite }));

  // Sunny, 25 Dec: that login has its own tabs alone; Lifecycle takes a requirement from start to finish
  const explorerTabs = await explorer.ev(`[...document.querySelectorAll('nav[aria-label="Primary navigation"] button')].filter((b) => b.offsetParent).map((b) => b.innerText.trim()).join('|')`);
  await explorer.tab('Lifecycle'); await sleep(1500);
  await explorer.shot('39-lifecycle');
  const lifeCount = async () => Number((await exploreText('lifecycle-count')).match(/^[\d,]+/)?.[0].replace(/,/g, '') ?? 0);
  const lifeAll = await lifeCount();
  const atSteps = await explorer.ev(`['approved','ordered','sent','received','billed','paid','finished'].reduce((n, s) => n + Number(document.querySelector('[data-testid="lifecycle-at-' + s + '"]').innerText.match(/\\d+/)[0]), 0)`);
  const lifeWide = await explorer.ev('document.documentElement.scrollWidth <= innerWidth');
  await explorer.clickSel('[data-testid="lifecycle-row"]'); await sleep(700);
  await explorer.shot('39b-lifecycle-one');
  const lifeSteps = await explorer.ev(`document.querySelectorAll('[data-testid^="lifecycle-step-"]').length`);
  await explorer.ev('history.back()'); await sleep(700);
  const lifeBack = await explorer.ev(`document.querySelectorAll('[data-testid="lifecycle-row"]').length`);
  check('Auditor: three tabs only; Lifecycle counts every requirement at its step, opens one with its seven steps, and Back returns to the list',
    explorerTabs === 'To check|Explore|Lifecycle' && lifeAll > 0 && atSteps > 0 && atSteps <= lifeAll && lifeSteps === 7 && lifeBack > 0 && lifeWide,
    JSON.stringify({ explorerTabs, lifeAll, atSteps, lifeSteps, lifeBack, lifeWide }));

  // Sunny, 25 Dec: the Director has Lifecycle too and sets the time limit for each step; an explorer follows a
  // requirement and hears when it moves; bank details the Director hides never reach that login
  await explorer.ev('history.back()'); await sleep(500);
  fake.db.put('siteprocure_requirements', { ...fake.db.payload('siteprocure_requirements', 'REQ-2026-003'), id: 'REQ-2025-777', status: 'Submitted', po_id: undefined, po_ids: undefined, input_mode: undefined, media_url: undefined, created_at: new Date().toISOString(), updated_at: new Date().toISOString() });
  await explorer.go('/'); await sleep(5000);
  await explorer.tab('Lifecycle'); await sleep(1500);
  await explorer.set(`document.querySelector('[data-testid="lifecycle-search"]')`, 'REQ-2025-777'); await sleep(800);
  await explorer.clickSel('[data-testid="lifecycle-row"]'); await sleep(700);
  await explorer.clickSel('[data-testid="lifecycle-follow"]'); await sleep(3500);
  const bankSeen = /123456789012/.test((await explorer.api('/api/neon/sync')).body);
  await rest.go('/'); await sleep(3500);
  await rest.tab('Lifecycle'); await sleep(1500);
  await rest.clickSel('[data-testid="lifecycle-limits"]'); await sleep(400);
  await rest.set(`document.querySelector('[data-testid="step-limit-sent"]')`, '9'); await sleep(200);
  await rest.clickSel('[data-testid="step-limits-save"]'); await sleep(3500);
  await rest.shot('40-lifecycle-director');
  const limits = JSON.stringify(fake.db.payload('siteprocure_settings', 'app-settings')?.step_days ?? null);
  fake.db.put('siteprocure_users', { ...fake.db.payload('siteprocure_users', 'user-explorer'), hide_bank: true, updated_at: new Date().toISOString() });
  fake.db.put('siteprocure_requirements', { ...fake.db.payload('siteprocure_requirements', 'REQ-2025-777'), status: 'Approved', updated_at: new Date().toISOString() });
  await explorer.go('/'); await sleep(7000);
  const bankAfter = /123456789012/.test((await explorer.api('/api/neon/sync')).body);
  await explorer.clickSel('button[aria-label*="otification"]'); await sleep(800);
  await explorer.shot('40b-followed-moved');
  const noticed = /REQ-2025-777: /.test(await explorer.text());
  check('Auditor: the Director sets a step limit on Lifecycle, a followed requirement that moves gives a notice, and hidden bank details are not sent',
    /"sent":9/.test(limits) && noticed && bankSeen && !bankAfter, JSON.stringify({ limits, noticed, bankSeen, bankAfter }));

  // Demo test, 23 Dec: a tab not opened before opens with no signal. The network throttle does not reach the service
  // worker, so what counts is that opening the tab asks for no file at all
  const field = await phone('field');
  await field.go('/login');
  await field.signIn('9826100099', 'Site Engineer', '5820');
  await sleep(15000);
  const filesLoaded = () => field.ev(`performance.getEntriesByType('resource').filter((e) => e.name.includes('/_next/static/')).length`);
  const filesBefore = await filesLoaded();
  const kept = await field.ev(`(async () => { let n = 0; for (const c of await caches.keys()) n += (await (await caches.open(c)).keys()).filter((r) => r.url.includes('/_next/static/')).length; return n; })()`);
  await field.s('Network.emulateNetworkConditions', { offline: true, latency: 0, downloadThroughput: 0, uploadThroughput: 0 });
  await field.tab('GRN'); await sleep(1500);
  await field.shot('37-grn-first-opened-offline');
  const offlineText = await field.text();
  const filesAfter = await filesLoaded();
  check('demo test 23 Dec: with no signal, the GRN tab opens the first time it is tapped, and the app files are kept on the phone',
    !/couldn.t load|Loading view/.test(offlineText) && /GRN/.test(offlineText) && filesAfter === filesBefore && kept > 10,
    JSON.stringify({ filesBefore, filesAfter, kept, text: offlineText.slice(0, 200) }));

  // ---- 28 Dec (Sunny): a Purchase Associate has every step, and receives at the site as well; and (Karan's recording)
  // stock and what is issued from it show their rate and amount in a table ----
  const assoc = await phone('associate');
  const assocAt = new Date().toISOString();
  fake.db.put('siteprocure_pos', {
    ...fake.db.payload('siteprocure_pos', poId), id: 'PO-E2E-ASSOC', po_number: 'PO-2026-0991', status: 'Issued', challan_required: false, delivery_rejections: undefined,
    items: [
      { id: 'a1', item_name: 'Belcha 2812', unit: 'Nos', quantity: 4, rate: 254.23, gst_percent: 18, tax_amount: 183.05, total: 1199.97 },
      { id: 'a2', item_name: 'Line Dori 2812', unit: 'Kg', quantity: 10, rate: 190, gst_percent: 18, tax_amount: 342, total: 2242 },
    ],
    created_at: assocAt, updated_at: assocAt,
  });
  await assoc.go('/login');
  await assoc.signIn('9826144556', 'Purchase Associate', '6402'); await sleep(2500);
  await assoc.tab('GRN'); await sleep(1500);
  const assocListed = await assoc.ev(`document.querySelector('section[aria-label="POs to receive at site"]')?.innerText.includes('PO-2026-0991') ?? false`);
  await assoc.ev(`(() => { const b = [...document.querySelector('#receive-item-PO-E2E-ASSOC')?.querySelectorAll('button') ?? []].find((e) => e.textContent.includes('Verify & receive')); b?.click(); return Boolean(b); })()`); await sleep(1000);
  await assoc.type('input[aria-label="Received quantity for Belcha 2812"]', '4');
  await assoc.type('input[aria-label="Received quantity for Line Dori 2812"]', '10');
  await assoc.type('input[id^="direct-vehicle-"]', 'CG07LY4442');
  await assoc.s('DOM.enable');
  for (let i = 0; i < 3; i++) {
    const { root } = await assoc.s('DOM.getDocument', { depth: -1 });
    const { nodeId } = await assoc.s('DOM.querySelector', { nodeId: root.nodeId, selector: 'input[type=file][accept="image/*"]' });
    if (nodeId) await assoc.s('DOM.setFileInputFiles', { nodeId, files: [photo] });
    for (let t = 0; t < 15; t++) { await sleep(400); if (!/Compressing/.test(await assoc.ev('document.body.innerText'))) break; }
  }
  await assoc.shot('41-associate-receives');
  await assoc.click('Mark as received'); await sleep(3500);
  const assocGrns = [...fake.db.entities.values()].filter((r) => r.collection === 'siteprocure_grns' && r.payload.po_id === 'PO-E2E-ASSOC').map((r) => r.payload);
  check('28 Dec: a Purchase Associate verifies and receives goods at a site, saved to the server',
    assocListed && assocGrns.length > 0 && fake.db.payload('siteprocure_pos', 'PO-E2E-ASSOC')?.status === 'Received', JSON.stringify({ assocListed, grns: assocGrns.map((g) => [g.id, g.qty_received]), alert: await assoc.alert() }));

  await rest.s('Emulation.setDeviceMetricsOverride', { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false });
  await rest.go('/?tab=stock'); await sleep(3000);
  if (!(await rest.ev(`Boolean(document.querySelector('[data-testid="stock-list"]'))`))) {
    await rest.ev(`[...document.querySelectorAll('nav button')].find((b) => b.offsetParent && /stock/i.test(b.getAttribute('aria-label') ?? b.textContent))?.click(); true`); await sleep(1500);
  }
  const wasteRow = await rest.ev(`[...document.querySelectorAll('[data-testid="stock-list"] tbody tr')].find((r) => /Cotton Waste 2412/.test(r.textContent))?.innerText.replace(/\\s+/g, ' ') ?? null`);
  await rest.shot('42-stock-rates-computer');
  check('28 Dec: the stock list shows the rate of what is left and what it is worth: 6 Kg at ₹80 is ₹480', /6 ₹80 ₹480/.test(wasteRow ?? ''), JSON.stringify({ wasteRow }));
  await rest.ev(`[...document.querySelectorAll('nav button')].find((b) => b.offsetParent && /challan/i.test(b.getAttribute('aria-label') ?? b.textContent))?.click(); true`); await sleep(1500);
  await rest.clickSel('[data-testid="challan-view-store"]'); await sleep(800);
  const wasteIssued = await rest.ev(`[...document.querySelectorAll('[data-testid="store-challan-lines"]')].map((t) => t.innerText.replace(/\\s+/g, ' ')).find((t) => /Cotton Waste 2412/.test(t)) ?? null`);
  await rest.shot('43-store-challans-computer');
  await rest.s('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true }); await sleep(500);
  await rest.shot('43b-store-challans-phone');
  const challansFit = await rest.ev('document.documentElement.scrollWidth <= innerWidth');
  check('28 Dec: a challan from the store lists each item with its rate, amount and total', /Cotton Waste 2412 3 Kg ₹80.*₹240.*Total before GST ₹240/.test(wasteIssued ?? '') && challansFit, JSON.stringify({ wasteIssued, challansFit }));

  // Karan, 29 Dec: what the store gave a site is shown with the site's day and spend; the Purchase orders list has rates with GST
  await rest.go('/'); await sleep(2500);
  await rest.ev(`document.querySelector('[role="dialog"]') && window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))`); await sleep(400);
  await rest.click('Site', '[role="tab"]'); await sleep(1000);
  await rest.ev(`document.querySelector('[data-testid="site-from-store"]')?.scrollIntoView({ block: 'center' }); true`); await sleep(400);
  const tileStore = await rest.ev(`document.querySelector('[data-testid="site-from-store"]')?.innerText.replace(/\\s+/g, ' ') ?? ''`);
  await rest.shot('43c-site-goods-from-store');
  await rest.s('Emulation.setDeviceMetricsOverride', { width: 1024, height: 900, deviceScaleFactor: 1, mobile: false }); await sleep(500);
  await rest.ev(`[...document.querySelectorAll('th')].find((h) => /From store/.test(h.textContent))?.scrollIntoView({ block: 'center' }); true`); await sleep(300);
  await rest.shot('43c2-sites-table-from-store');
  await rest.s('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true }); await sleep(500);
  await rest.clickSel('[data-testid="home-view-day"]'); await sleep(800);
  await rest.ev(`document.querySelector('[data-testid="day-sites"]')?.scrollIntoView(); true`); await sleep(300);
  const dayStore = await rest.ev(`document.querySelector('[data-testid="day-sites"]')?.innerText ?? ''`);
  await rest.shot('43d-day-from-store');
  await rest.clickSel('[data-testid="day-stage-orders"]'); await sleep(600);
  const orderHeads = await rest.ev(`document.querySelector('[data-testid="order-lines"]')?.innerText ?? ''`);
  await rest.shot('43e-orders-rate-with-gst');
  const useFits = await rest.ev('document.documentElement.scrollWidth <= innerWidth');
  check('29 Dec: goods from store show with the site they went to, and the Purchase orders list has rates with GST',
    /Goods from store ₹.* in all/.test(tileStore) && /from store ₹\d/i.test(dayStore) && /Rate with GST/.test(orderHeads) && useFits, JSON.stringify({ tileStore, dayStore: dayStore.slice(0, 400), orderHeads: orderHeads.slice(0, 120), useFits }));

  // ---- 29 Dec (Sunny): one Purchase Associate works under several Purchase Heads, set by the Director in Users ----
  const teamAt = new Date().toISOString();
  fake.db.put('siteprocure_users', { id: 'user-piyush-2912', name: 'Piyush Sir', phone: '9826112912', role: 'purchase_head', account_status: 'Approved', updated_at: teamAt });
  for (const [id, person_id, person] of [['REQ-2912-Y', 'user-yogesh', 'Yogesh Sir'], ['REQ-2912-P', 'user-piyush-2912', 'Piyush Sir']]) {
    fake.db.put('siteprocure_requirements', {
      id, site_id: 'site-odi', site_name: 'OD-01 Narbhangpur Odisha', item_category: '', categories: [], items: [{ id: `${id}-1`, category: '', item_name: `Item ${id}`, quantity: 2, unit: 'Nos' }],
      input_mode: 'typed', priority: 'normal', required_by_date: teamAt.slice(0, 10), requested_by_id: 'user-engineer', requested_by_name: 'Ramesh Mohanty', requested_by_phone: '9826100099',
      status: 'Approved', purchase_person_id: person_id, purchase_person_name: person, created_at: teamAt, updated_at: teamAt,
    });
  }
  const boss = await phone('team-director');
  await boss.go('/login');
  await boss.signIn('9876543210', 'Director', fake.PINS['user-karan']); await sleep(2500);
  // The heads ticked in the dialog, each as "name: ticked"
  const pickHeads = async (names) => {
    await boss.ev(`[...document.querySelectorAll('[data-testid="purchase-heads"]')].find((b) => b.offsetParent && /Alok/.test(b.getAttribute('aria-label')))?.click(); true`); await sleep(600);
    await boss.ev(`[...document.querySelectorAll('[data-testid="head-picks"] label')].forEach((l) => { const box = l.querySelector('input'); if (box.checked !== ${JSON.stringify(names)}.some((n) => l.textContent.includes(n))) box.click(); }); true`); await sleep(300);
  };
  const alok = () => fake.db.payload('siteprocure_users', 'user-purchaser');
  await boss.tab('Users'); await sleep(1500);
  await pickHeads(['Yogesh']);
  await boss.ev(`document.querySelector('[data-testid="purchase-heads-dialog"] button[type="submit"]')?.click(); true`); await sleep(2500);
  const oneHead = alok()?.reports_to_head_ids;
  const team = await phone('team-associate');
  const teamSees = async () => { await team.go('/'); await sleep(2000); await team.tab('Requests'); await sleep(1000); const text = await team.text(); return ['REQ-2912-Y', 'REQ-2912-P'].map((id) => text.includes(id)); };
  await team.go('/login');
  await team.signIn('9826144556', 'Purchase Associate', '6402'); await sleep(2500);
  const seesOne = await teamSees();
  await pickHeads(['Yogesh', 'Piyush']);
  await boss.shot('44-purchase-heads-of-associate');
  await boss.ev(`document.querySelector('[data-testid="purchase-heads-dialog"] button[type="submit"]')?.click(); true`); await sleep(2500);
  await boss.shot('45-users-works-under');
  const underShown = /Works under (Yogesh Sir, Piyush Sir|Piyush Sir, Yogesh Sir)/.test(await boss.text());
  const seesBoth = await teamSees();
  await team.shot('46-associate-sees-both');
  check('29 Dec: the Director puts an associate under two Purchase Heads, saved to the server and shown in Users',
    JSON.stringify(oneHead) === '["user-yogesh"]' && alok()?.reports_to_head_ids?.length === 2 && underShown, JSON.stringify({ oneHead, now: alok()?.reports_to_head_ids, underShown }));
  check('29 Dec: the associate sees the requirements of both heads, and of one head while under one',
    JSON.stringify([seesOne, seesBoth]) === '[[true,false],[true,true]]', JSON.stringify({ seesOne, seesBoth }));
  // A store purchase of theirs says whose it is
  await team.tab('POs'); await team.click('New PO'); await sleep(1500);
  await team.clickSel('[data-testid="po-kind-store"]'); await sleep(600);
  await team.clickSel('[data-testid="store-pick-Main"]'); await sleep(300);
  if (await team.ev(`Boolean(document.getElementById('store-incharge'))`)) await team.type('#store-incharge', 'Piyush Sir');
  await team.type('input[aria-label="Line 1 item name"]', 'Store Rope 2912');
  await team.type('input[aria-label="Line 1 quantity"]', '3');
  await team.set(`document.querySelector('[aria-label="Line 1 unit"]')`, 'Nos'); await sleep(200);
  await team.type('input[aria-label="Line 1 rate"]', '100');
  await team.set(`document.querySelector('[aria-label="Line 1 GST"]')`, '18'); await sleep(200);
  await team.set(`document.querySelector('[data-testid="po-vendor-select"]')`, 'vendor-1'); await sleep(300);
  const headChoices = await team.ev(`[...document.querySelectorAll('#store-head option')].map((o) => o.textContent)`);
  await team.set(`document.getElementById('store-head')`, 'user-piyush-2912'); await sleep(300);
  await team.ev(`document.getElementById('store-head')?.scrollIntoView({ block: 'center' }); true`);
  await team.shot('47-store-purchase-for-head');
  await team.click('Send for approval', 'button[type="submit"]'); await sleep(3000);
  const ropePO = [...fake.db.entities.values()].find((r) => r.collection === 'siteprocure_pos' && r.payload.items?.some((i) => i.item_name === 'Store Rope 2912'))?.payload;
  check('29 Dec: an associate under two heads picks whose store purchase it is, and the PO is saved under that head',
    headChoices.length === 2 && ropePO?.purchase_person_id === 'user-piyush-2912', JSON.stringify({ headChoices, person: ropePO?.purchase_person_name, alert: await team.alert() }));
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
