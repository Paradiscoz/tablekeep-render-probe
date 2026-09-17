# tablekeep-render-probe

Every hour, signs in to the live Tablekeep admin in a real browser and checks that it actually renders.

## Why this exists

An uptime check that requests a URL and gets `200` can't see an app that crashes the moment someone signs in: the page, its scripts and the API all answer normally. The only way to catch that is to sign in for real. This probe does, and alerts if the logged-in screen doesn't appear.

It reports to a heartbeat monitor:

| Result | Heartbeat |
|---|---|
| Admin renders | success ping |
| Admin broken | `/fail` ping: an incident opens immediately |
| Probe didn't run | no ping: the monitor alerts after its grace period |

## Why the repository is public

GitHub Actions minutes on standard runners are [free and unlimited for public repositories](https://docs.github.com/en/billing/concepts/product-billing/github-actions). A job that runs 24 times a day shouldn't come out of a private repository's monthly allowance.

Nothing sensitive is in the code. The login, the heartbeat URL and the API settings are **repository secrets**, masked in logs. The workflow has **no pull-request trigger**, so no one outside the repository can run it with those secrets.

## Maintenance

- **Every 60 days:** GitHub switches off scheduled workflows in a public repository that has had no activity for that long. When it happens, the heartbeat alerts. Re-enable the workflow under **Actions → Render probe**.
- **Changing the schedule:** update the heartbeat's period to match, or the gaps between runs will look like outages.

## Secrets

`RBS_EMAIL`, `RBS_PASSWORD` (a demo login, never a real venue), `HEARTBEAT_URL`, `SUPABASE_URL`, `SUPABASE_ANON_KEY`.
