// Starts the render probe on a clock that keeps time.
//
// GitHub's own schedule for probe.yml started only about 8 of its 48 daily runs
// (2026-09-17..19), leaving gaps of 2 to 5 hours that the heartbeat correctly
// reported as outages. Every run that did start succeeded. So the probe stays on
// GitHub (free minutes, real browser) and only the clock moves here.
//
// GH_TOKEN is a fine-grained token for this one repository with
// "Actions: read and write" and nothing else. Set it with
// `npx wrangler secret put GH_TOKEN`.
//
// If a dispatch fails, nothing else is needed: no run means no ping, and the
// heartbeat raises it.

const DISPATCH_URL =
  "https://api.github.com/repos/Paradiscoz/tablekeep-render-probe/actions/workflows/probe.yml/dispatches";

export default {
  async scheduled(_event, env) {
    const res = await fetch(DISPATCH_URL, {
      method: "POST",
      headers: {
        Accept: "application/vnd.github+json",
        Authorization: `Bearer ${env.GH_TOKEN}`,
        "X-GitHub-Api-Version": "2022-11-28",
        "User-Agent": "tablekeep-render-probe-dispatcher",
      },
      body: JSON.stringify({ ref: "main" }),
    });
    if (res.status !== 204) {
      // Throwing marks the invocation failed in the Worker's logs.
      throw new Error(`dispatch failed: ${res.status} ${await res.text()}`);
    }
  },
};
