/**
 * Loaded into `next start` by the browser test (NODE_OPTIONS=--import). The app's database calls go to the local
 * stand-in, and every other outside call is refused, so a test run can never reach the real database or storage.
 */
const FAKE = process.env.FAKE_NEON_URL;
const realFetch = globalThis.fetch;

globalThis.fetch = (input, init) => {
  const url = new URL(typeof input === 'string' || input instanceof URL ? input : input.url);
  if (url.hostname === '127.0.0.1' || url.hostname === 'localhost') return realFetch(input, init);
  if (FAKE && url.hostname.endsWith('neon.tech') && url.pathname === '/sql') {
    return realFetch(FAKE, init ?? { method: input.method, headers: input.headers, body: input.body });
  }
  return Promise.reject(new TypeError(`Outside call blocked during the browser test: ${url.hostname}`));
};
