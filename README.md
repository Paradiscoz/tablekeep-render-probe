# tablekeep-render-probe

Every hour, signs in to the live Tablekeep admin in a real browser and checks that it actually renders.

## Why this exists

An uptime check that requests a URL and gets `200` can't see an app that crashes the moment someone signs in: the page, its scripts and the API all answer normally. The only way to catch that is to sign in for real. This probe does, and alerts if the logged-in screen doesn't appear.

It reports to a heartbeat monitor:

| Result | Heartbeat |
|---|---|
| Admin renders | success ping |
| Admin broken (fails twice in a row) | `/fail` ping: an incident opens immediately |
| Probe didn't run | no ping: the monitor alerts after its grace period |

A profile that fails gets one immediate retry in a fresh browser context before it's
reported broken. This filters one-off network blips (a single `page.goto` timeout)
without costing a real outage any time: a genuine crash fails the retry too and still
reports at once.

## Why the repository is public

GitHub Actions minutes on standard runners are [free and unlimited for public repositories](https://docs.github.com/en/billing/concepts/product-billing/github-actions). A job that runs 24 times a day shouldn't come out of a private repository's monthly allowance.

Nothing sensitive is in the code. The login, the heartbeat URL and the API settings are **repository secrets**, masked in logs. The workflow has **no pull-request trigger**, so no one outside the repository can run it with those secrets.

## What starts it

GitHub's own schedule proved unreliable (it started about 8 of 48 runs a day), so a Cloudflare Worker in [`dispatcher/`](dispatcher/) triggers the workflow at :17 and :47 through `workflow_dispatch`. The workflow's schedule stays as a backup. The Worker needs one secret, `GH_TOKEN`: a fine-grained token for this repository only, with **Actions: read and write**. Deploy with `cd dispatcher && npx wrangler deploy`. When the token expires, dispatches fail, the heartbeat alerts, and `npx wrangler secret put GH_TOKEN` fixes it.

## Maintenance

- **Every 60 days:** GitHub switches off scheduled workflows in a public repository that has had no activity for that long. When it happens, the heartbeat alerts. Re-enable the workflow under **Actions → Render probe**. Any commit to the repository before then resets the count.
- **Changing the schedule:** update the heartbeat's period to match, or the gaps between runs will look like outages.

## Secrets

`RBS_EMAIL`, `RBS_PASSWORD` (a demo login, never a real venue), `HEARTBEAT_URL`, `SUPABASE_URL`, `SUPABASE_ANON_KEY`.
