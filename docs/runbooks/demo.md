# Public demo (ADR 0004)

`https://demo.<domain>/`: the dashboard built with fictional data, static, in the `demo` account. Published
by `.github/workflows/demo-deploy.yml` on every v* tag.

| Piece | Where |
|---|---|
| Account | `demo`, OU Workloads (`terraform/aws/org`, `aws_organizations_account.demo`) |
| Zone, certificate, bucket, distribution, deploy role | `terraform/aws/demo` (state in the management bucket) |
| Delegation `demo.<domain>` NS | parent zone, management account (same root) |
| Build | `apps/dashboard`: `npm run build:demo` -> `dist-demo/` |
| Gates | dashboard tests, `tests/demo-coverage.test.mjs`, `scripts/demo/leak-scan` |

## First setup (once, in this order)

1. **Domain.** Route 53 > Registered domains > Register, from the management account (profile
   `homepi-mgmt`): privacy protection on, auto-renew on. Route 53 creates the public hosted zone.
2. **Root e-mail of the account.** Add `demo_email` to `ansible/secrets/aws.sops.yaml` (an alias of the
   same mailbox as the other accounts) and make `awsmgmt` export `TF_VAR_demo_email` like the two others.
3. **Account and SCP** (`terraform/aws/org`, `apply_gated`): expected 1 creation (the account) and 1 update
   (the SCP: ACM allowed in us-east-1, minified). Then:
   `aws organizations list-accounts --query "Accounts[?Name=='demo'].Id" --output text --profile homepi-mgmt`
4. **Demo root** (`terraform/aws/demo`), from the laptop:
   ```bash
   export TF_VAR_demo_account_id=<the id above> TF_VAR_parent_zone_name=<domain>
   terraform -chdir=terraform/aws/demo init -backend-config="bucket=homepi-tfstate-${TF_VAR_management_account_id}"
   terraform -chdir=terraform/aws/demo plan -out=/tmp/demo.plan
   ```
   Expected creations: zone, NS delegation, CAA, certificate + validation record + validation, bucket and its
   ownership, public access block, encryption, policy, OAC, headers policy, distribution, A/AAAA, OIDC
   provider, role and its policy. The certificate validation waits for the delegation (a few minutes).
5. **GitHub.** Settings > Environments > New `demo`: deployment rule "Selected branches and tags", tag
   pattern `v*`. Environment secrets: `DEMO_ACCOUNT_ID`, `DEMO_DISTRIBUTION_ID` (output
   `distribution_id`), `DEMO_LEAK_PATTERNS` (one regex per line: words that must never be published, such as
   the home district, the real name, the first decimals of the home coordinates). Environment variable:
   `DEMO_URL` = `https://demo.<domain>/`.
6. **First publication:** Actions > demo-deploy > Run workflow, on the latest tag. The last step checks that
   the public page references the new script and carries a CSP header.

## Checks

```bash
curl -sI https://demo.<domain>/ | grep -iE '^(HTTP|content-security-policy|strict-transport)'
curl -s https://demo.<domain>/ | grep -c homepi.internal      # -> 0
dig +short NS demo.<domain>                                    # -> the demo zone's name servers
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
