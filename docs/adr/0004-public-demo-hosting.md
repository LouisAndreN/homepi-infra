# ADR 0004: the public demo is a static build in its own account, published on release tags

Status: accepted, 2026-12-08; cost and WAF revised 2026-12-28.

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
   touch the Pi's accounts; the account holds nothing worth stealing. Its name, `homepi.<domain>`, is a
   set of records in the parent zone of the management account (revised 2026-12-09, see below).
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

## Revision 2026-12-09: records in the parent zone, no delegated zone

The first version delegated `demo.<domain>` to a zone of its own in the demo account. Working out what it
protected: the deploy role has no Route 53 right in either design, so the delegation only guarded against
an administrator of the demo account, the same person and SSO session as every other account. It bought
autonomy of the demo account's Terraform, for 6 USD a year per project. The records (CAA, certificate
validation, A/AAAA alias) now live in the parent zone, written by this root with the management session.
The label is `homepi`: the domain will carry one subdomain per public project and a portfolio at its root.
Moving to a delegated zone later, when a project gets its own account and changes its DNS often, is a
cut-over of a few minutes (create the zone, copy the records, add the NS delegation, remove them here).

## Revision 2026-12-28: a bill that cannot follow traffic

Point 5 held for visitors, not for someone downloading the site in a loop: past the free tier, Japan costs
0.114 USD a GB, about 1,000 USD for 10 TB. The budget alarm warns hours later and stops nothing.

- **The distribution goes on CloudFront's flat-rate Free plan:** 0 USD, no overage charge, attacks included. Past
  1 million requests or 100 GB a month, AWS may slow the site down; it does not charge.
- **What it asks for:** a WAF web ACL (one rule: 2,000 requests in five minutes from one address, then blocked;
  blocked requests do not count), and no response headers policy of our own. A CloudFront Function writes the same
  security headers instead.
- **SCP:** WAF and the flat-rate plans are allowed in us-east-1 too, like ACM, because CloudFront takes them there.
- **Rejected:** a Lambda that disables the distribution on a budget alarm. Billing data comes hours late, so the bill
  runs meanwhile, and anyone could then switch the demo off on purpose.
- **Limits:** the plan covers CloudFront, WAF and an S3 credit, not the whole account; the budget alarm stays. Error
  answers (403) no longer carry the headers: they hold no page.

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
