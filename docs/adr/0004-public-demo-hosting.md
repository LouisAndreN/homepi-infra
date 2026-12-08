# ADR 0004: the public demo is a static build in its own account, published on release tags

Status: accepted, 2026-12-08.

## Context

Recruiters and interviewers must be able to open the dashboard without the VPN, without the Pi and
without any real data. The real dashboard is private by design (Authelia, NetBird, no 0.0.0.0) and holds
consumption and spending data that reveal presence at home and finances (interview sheet Q0.3). The demo
must therefore show the real application, never a real value, cost close to nothing, and stay presentable
while the dashboard keeps changing.

## Decision

1. **Same code, separate build.** `npm run build:demo` (`VITE_DEMO=1`) builds the dashboard with
   `demo/install.js`, which answers every data request in the browser from `demo/data.js` (fictional,
   deterministic). Internal names are removed at build time (v1.86.0: the Authelia logout URL and button).
   No API, no backend, no data store: a static site.
2. **A dedicated `demo` account** (OU Workloads, under the `homepi-guardrails` SCP). A mistake there cannot
   touch the Pi's accounts; the account holds nothing worth stealing. Its subdomain is delegated from the
   parent zone in the management account to a zone in the demo account (interview sheet Q11.2).
3. **S3 + CloudFront with Origin Access Control.** The bucket is private and readable by one distribution
   only; TLS-only bucket policy; ACM certificate in us-east-1 (the only region CloudFront accepts: the SCP
   now allows ACM in Tokyo and us-east-1, nowhere else); strict security headers (CSP `script-src 'self'`,
   HSTS, frame-ancestors none, no referrer); CAA limited to Amazon. No visitor logs, no WAF: nothing to
   protect but availability, and both would add cost and personal data.
4. **Published on signed release tags only** by GitHub Actions (`demo-deploy.yml`) in the `demo` environment,
   which v* tags alone may use. The job runs the dashboard tests, the demo coverage test (every admin path
   and InfluxDB measurement the app uses has demo data), builds, runs `scripts/demo/leak-scan` (internal
   names, private IPs, e-mails, keys, source maps, external hosts, plus private patterns from a secret that
   never enters this public repository), then gets one hour of `homepi-demo-deploy` through OIDC. That role
   can replace the bucket's files and invalidate the distribution, nothing else.
5. **Cost:** the CloudFront always-free tier (1 TB and 10 million requests a month) and a few megabytes of
   S3 cover a portfolio demo; the organization budget alarm (10 USD) watches every account.

## Alternatives rejected

- **A public Grafana or an EC2 woken on click:** a server to patch, a cost, and an attack surface for a
  page recruiters open a few times.
- **Amplify Hosting:** fine, but S3 + CloudFront is the same thing with every piece visible in Terraform,
  which is what the demo is meant to show.
- **Deploy on every commit:** a half-finished branch would reach the public page.
- **Deploy from the laptop:** forgotten after a release; the demo would drift from the application.
- **Verifying the tag signature in CI:** the allowed signers live on the Pi, edited by hand, on purpose. A
  forged tag could at worst deface a page with fictional data; redeploying a real tag repairs it.

## Consequences

- A feature added to the dashboard needs demo data, or the coverage test fails the release's demo job
  (the release itself is not blocked: the Pi deploys through GitOps, independently).
- The leak scan must stay strict; a new external dependency (a font, an analytics script) fails it, which
  is the intent.
- Known limit: the leak scan finds patterns, not meaning. A real value typed into `demo/data.js` by mistake
  would pass; the private patterns secret (home coordinates, names) is the guard for the worst cases.
