// Does the live admin still render after a real login? Exits non-zero when it does not.
//
// An uptime check that fetches a URL and gets a 200 cannot see this class of
// failure: the page, its scripts and the API can all answer normally while the app
// crashes the moment a user signs in. Only signing in, in a real browser, shows it.
//
// Broken means any one of:
//   - sign-in never reaches the logged-in shell,
//   - the app's error screen ("Something went wrong") is showing,
//   - the app root is empty or near-empty,
//   - an uncaught page error was thrown.
// Console errors are logged but not fatal: a routine 4xx is not a crash.
//
// A profile that fails gets one immediate retry, in a fresh context, before it
// counts as broken: a one-off network blip (e.g. a `page.goto` timeout) gets a
// second chance, but a real crash fails the same way twice and still reports at
// once. This trades nothing for a genuine outage, since a persistent failure
// fails the retry too.
//
// It reports to a heartbeat monitor: a success ping when healthy, a /fail ping when
// broken (an incident opens immediately), and no ping at all if it never runs,
// which the heartbeat's grace period turns into an alert. Silence is the alarm.
//
// Good-citizen behaviour, because it signs in to production on a timer:
//   - it signs in to a demo venue, never a real one,
//   - its own sessions are not reported to error tracking (requests to the error
//     reporter are dropped), so real user crashes stay easy to find,
//   - it reuses one device identity per viewport, so repeated sign-ins do not
//     register as a stream of new devices,
//   - it revokes its session when done.
//
// Env (all supplied as repository secrets in the workflow):
//   RBS_EMAIL, RBS_PASSWORD          required. The demo login.
//   BASE_URL                         default https://app.tablekeep.com.au
//   HEARTBEAT_URL                    optional. Heartbeat to ping.
//   SUPABASE_URL, SUPABASE_ANON_KEY  optional. Enables revoking the session.
//   PROBE_PROFILES                   optional, comma list. Default tablet-landscape,phone.
//   PROBE_OUT                        optional. Directory for failure screenshots.
import pw from 'playwright';
import { mkdirSync } from 'node:fs';
import path from 'node:path';

const BASE = process.env.BASE_URL || 'https://app.tablekeep.com.au';
const EMAIL = process.env.RBS_EMAIL;
const PASSWORD = process.env.RBS_PASSWORD;
const HEARTBEAT = process.env.HEARTBEAT_URL;
const OUT = process.env.PROBE_OUT || 'probe-out';

// A tablet in landscape, which is how venues run service, and a phone.
const PROFILES = {
  'tablet-landscape': { viewport: { width: 1194, height: 834 }, deviceScaleFactor: 2, isMobile: false, hasTouch: true },
  phone:              { viewport: { width: 390, height: 844 },  deviceScaleFactor: 2, isMobile: true,  hasTouch: true },
};
const wanted = (process.env.PROBE_PROFILES || 'tablet-landscape,phone').split(',').map((s) => s.trim()).filter(Boolean);

// A healthy logged-in shell is tens of thousands of characters; a crashed one is
// empty. The floor sits far from both, so ordinary content changes cannot flap it.
const MIN_ROOT_CHARS = 5000;

const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);

async function probe(browser, key) {
  const failures = [];
  const ctx = await browser.newContext(PROFILES[key]);

  // Keep the probe's own sessions out of error tracking.
  await ctx.route('**/envelope/**', (r) => r.abort());

  // One stable device identity per viewport, set before the app boots.
  await ctx.addInitScript((k) => {
    try { localStorage.setItem('rbs.device.id', k); } catch { /* no storage: nothing to set */ }
  }, `render-probe-${key}`);

  const page = await ctx.newPage();
  const pageErrors = [];
  page.on('pageerror', (e) => pageErrors.push(String(e).split('\n')[0].slice(0, 240)));
  page.on('console', (m) => { if (m.type() === 'error') log(key, 'console error:', m.text().slice(0, 200)); });

  try {
    await page.goto(BASE, { waitUntil: 'load', timeout: 45000 });
    // .first(): a second matching field on the sign-in screen must not turn into a
    // strict-mode error and a false alarm.
    const email = page.locator('input[type="email"]').first();
    await email.waitFor({ state: 'visible', timeout: 30000 });
    await email.fill(EMAIL);
    await page.locator('input[type="password"]').first().fill(PASSWORD);
    await page.getByRole('button', { name: /^sign in$/i }).click();

    // Logged in: the wide layout shows a Service destination, the phone a List tab.
    await page.getByRole('button', { name: /^(service|list)$/i }).first()
      .waitFor({ state: 'visible', timeout: 30000 });
  } catch (e) {
    failures.push(`never reached the logged-in shell: ${String(e).split('\n')[0].slice(0, 200)}`);
  }

  // Some crashes fire just after the first render. Wait before judging.
  await page.waitForTimeout(3000);

  if (await page.getByRole('heading', { name: /something went wrong/i }).isVisible().catch(() => false)) {
    failures.push('the error screen is showing');
  }
  const rootChars = await page.evaluate(() => document.getElementById('root')?.innerHTML.length ?? -1).catch(() => -1);
  log(key, `#root length: ${rootChars}`);
  if (rootChars < MIN_ROOT_CHARS) failures.push(`#root is ${rootChars} chars (floor ${MIN_ROOT_CHARS}): the shell did not render`);
  if (pageErrors.length) failures.push(`uncaught page error: ${pageErrors.join(' | ')}`);

  if (failures.length) {
    try {
      mkdirSync(OUT, { recursive: true });
      await page.screenshot({ path: path.join(OUT, `${key}.png`), fullPage: false });
    } catch { /* a screenshot is a nicety, never the verdict */ }
  }

  await revokeSession(page, key);
  await ctx.close();
  return failures;
}

// Best effort; never affects the verdict.
async function revokeSession(page, key) {
  const url = process.env.SUPABASE_URL;
  const apikey = process.env.SUPABASE_ANON_KEY;
  if (!url || !apikey) return;
  try {
    const token = await page.evaluate(() => {
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        if (k && k.startsWith('sb-') && k.endsWith('-auth-token')) {
          try { return JSON.parse(localStorage.getItem(k))?.access_token ?? null; } catch { return null; }
        }
      }
      return null;
    });
    if (!token) return;
    const res = await fetch(`${url}/auth/v1/logout?scope=local`, {
      method: 'POST',
      headers: { apikey, Authorization: `Bearer ${token}` },
    });
    log(key, `session revoked: HTTP ${res.status}`);
  } catch (e) {
    log(key, 'session revoke skipped:', String(e).split('\n')[0].slice(0, 120));
  }
}

async function ping(ok, detail) {
  if (!HEARTBEAT) return;
  const target = ok ? HEARTBEAT : `${HEARTBEAT.replace(/\/+$/, '')}/fail`;
  try {
    const res = await fetch(target, { method: 'POST', body: detail.slice(0, 1000) });
    log(`heartbeat ${ok ? 'success' : 'FAIL'} ping: HTTP ${res.status}`);
  } catch (e) {
    // If the ping cannot get out, the heartbeat's grace period raises it.
    log('heartbeat ping failed to send:', String(e).split('\n')[0].slice(0, 120));
  }
}

const unknown = wanted.filter((k) => !PROFILES[k]);
if (!EMAIL || !PASSWORD || unknown.length) {
  // A misconfigured probe is a broken probe. Say so, rather than going quietly green.
  const why = unknown.length
    ? `unknown profile(s): ${unknown.join(', ')}`
    : 'RBS_EMAIL / RBS_PASSWORD not set, so it cannot log in';
  log('MISCONFIGURED:', why);
  await ping(false, `render probe misconfigured: ${why}`);
  process.exit(2);
}

const browser = await pw.chromium.launch();
const report = [];
for (const key of wanted) {
  log(key, `probing ${BASE}`);
  let failures = await probe(browser, key);
  if (failures.length) {
    log(key, 'first attempt failed, retrying once:');
    for (const f of failures) log(key, '  -', f);
    failures = await probe(browser, key);
  }
  if (failures.length) {
    log(key, 'BROKEN (after retry):');
    for (const f of failures) log(key, '  -', f);
    report.push(`${key}: ${failures.join('; ')}`);
  } else {
    log(key, 'OK: logged in and the shell rendered');
  }
}
await browser.close();

if (report.length) {
  await ping(false, `Admin does not render after login at ${BASE}\n${report.join('\n')}`);
  process.exit(1);
}
await ping(true, `ok: ${wanted.join(', ')}`);
