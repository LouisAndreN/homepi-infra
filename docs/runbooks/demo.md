# Public demo (ADR 0004)

`https://homepi.<domain>/`: the dashboard built with fictional data, static, in the `demo` account. Published
by `.github/workflows/demo-deploy.yml` on every v* tag.

| Piece | Where |
|---|---|
| Account | `demo`, OU Workloads (`terraform/aws/org`, `aws_organizations_account.demo`) |
| Zone, certificate, bucket, distribution, deploy role | `terraform/aws/demo` (state in the management bucket) |
| Records `homepi.<domain>` (CAA, certificate validation, A/AAAA) | parent zone, management account (same root) |
| Build | `apps/dashboard`: `npm run build:demo` -> `dist-demo/` |
| Gates | dashboard tests, `tests/demo-coverage.test.mjs`, `scripts/demo/leak-scan` |

## First setup (once, in this order)

1. **Domain.** Route 53 > Registered domains > Register, from the management account (profile
   `homepi-mgmt`): privacy protection on, auto-renew on. Route 53 creates the public hosted zone.
2. **SOPS.** `sops ansible/secrets/aws.sops.yaml`, add `demo_email` (an alias of the same mailbox as the
   other accounts) and `parent_zone_name` (the domain, without trailing dot). `awsmgmt` exports both, and
   the demo account ID once it exists (v1.90).
3. **Account and SCP:**
   ```bash
   awsmgmt && cd ~/homepi-infra/terraform/aws/org && tfinit_mgmt && terraform plan -out=/tmp/org.plan
   ```
   Expected: 1 creation (the account), 1 update (the SCP: ACM allowed in us-east-1, minified). Apply,
   then run `awsmgmt` again so that it finds the new account.
4. **Demo root:**
   ```bash
   awsmgmt && cd ~/homepi-infra/terraform/aws/demo && tfinit_mgmt && terraform plan -out=/tmp/demo.plan
   ```
   Expected creations: CAA, certificate + validation record + validation, bucket and its ownership, public
   access block, encryption, policy, OAC, headers policy, distribution, A/AAAA, OIDC provider, role and its
   policy; nothing changed or destroyed. The certificate validation takes a few minutes.
5. **GitHub.** Settings > Environments > New `demo`: deployment rule "Selected branches and tags", tag
   pattern `v*`. Environment secrets: `DEMO_ACCOUNT_ID`, `DEMO_DISTRIBUTION_ID` (output
   `distribution_id`), `DEMO_LEAK_PATTERNS` (one regex per line: words that must never be published, such as
   the home district or the first decimals of the home coordinates; not the name that the domain itself
   carries, or every build would fail). **Repository** variable (Settings > Secrets and variables > Actions >
   Variables, not the environment's): `DEMO_URL` = `https://homepi.<domain>/`. The job's `if:` is read before
   the job enters its environment, so an environment variable is invisible there and the job shows
   "skipped" (2026-12-10). The URL is public; the secrets stay in the environment.
6. **First publication:** Actions > demo-deploy > Run workflow, on the latest tag. The last step checks that
   the public page references the new script and carries a CSP header.

## Free plan without overage (once, v1.102.0)

Until step 3 the web ACL is charged at the usual WAF price: do the three steps in a row.

1. **SCP** (allows WAF and the flat-rate plans in us-east-1):
   ```bash
   awsmgmt && cd ~/homepi-infra/terraform/aws/org && tfinit_mgmt && terraform plan -out=/tmp/org.plan
   ```
   Expected: 1 change, `homepi-guardrails`, nothing created or destroyed. Then `terraform apply /tmp/org.plan`.
2. **Demo root:**
   ```bash
   cd ~/homepi-infra/terraform/aws/demo && tfinit_mgmt && terraform plan -out=/tmp/demo.plan
   ```
   Expected: 2 creations (function, web ACL), 1 change (distribution), nothing destroyed. Then
   `terraform apply /tmp/demo.plan`: a few minutes, the site stays up.
3. **Subscribe** (AWS CLI 2.36.12 or later):
   ```bash
   ~/homepi-infra/scripts/demo/flat-rate-plan subscribe
   ```
   `ok   Free plan active: no overage charge`. Then run the Checks below: the CSP header must still be there.

`flat-rate-plan status` tells where it stands. To leave the plan (needed before destroying the distribution):
CloudFront console > the distribution > manage plan > cancel; traffic is then billed by use again. If the plan is
refused and will not be used, revert this release's Terraform: the web ACL costs a few dollars a month on its own.

## Checks

```bash
curl -sI https://homepi.<domain>/ | grep -iE '^(HTTP|content-security-policy|strict-transport)'
curl -s https://homepi.<domain>/ | grep -c homepi.internal      # -> 0
dig +short CAA homepi.<domain>                                   # -> 0 issue "amazon.com"
```

The bucket itself must refuse a direct read: `curl -sI https://homepi-demo-<id>.s3.ap-northeast-1.amazonaws.com/index.html` -> 403.

## When the demo job fails

| Failure | Meaning | Fix |
|---|---|---|
| `demo answers /api/admin/...` BAD | the app calls an endpoint the demo does not know | add it to `demo/install.js` (and data in `demo/data.js`), or to `NOT_IN_DEMO` in the test if it is an action with nothing to show |
| `demo data generates <measurement>` BAD | a new InfluxDB measurement | generate it in `demo/data.js` |
| `LEAK ...` | the build would publish an internal name, an address, a key or an external host | remove it from the demo build (`import.meta.env.VITE_DEMO === '1'` at build time), never widen the scan to let it through |
| `LEAK ...: private pattern #n` | a word from the secret list | the same; the matched text is never printed |
| OIDC / AccessDenied | the job ran outside the `demo` environment, or the role changed | check the environment's tag rule and `terraform/aws/demo/deploy.tf` |

The release itself is not blocked by a failed demo job: the Pi deploys through GitOps. Fix and push the next
tag, or rerun the workflow on the same tag.
