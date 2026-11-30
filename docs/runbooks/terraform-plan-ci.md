# Terraform plan in GitHub Actions (D1, ADR 0002)

What runs: `.github/workflows/terraform-plan.yml`, in two modes.

- Pull requests that touch `terraform/aws/homepi/` or the workflow: the job waits for approval in the
  environment `aws-plan`, assumes `homepi-ci-plan` through OIDC for one hour, and writes the changes
  (action and address only) to the job summary.
- Every day at 06:17 JST on main (or `workflow_dispatch` with `drift`): environment `aws-drift`
  (deployments from main only, no approval), role `homepi-ci-drift`, and the number of planned changes
  goes to CloudWatch (`HomePi/Terraform` `PlannedChanges`, `root=homepi`). Alarms on the alerts topic:
  `homepi-terraform-drift` (above 0) and `homepi-terraform-drift-check-silent` (no value for two days).

Apply stays on the laptop.

## Set up (once)

1. Apply `terraform/aws/homepi` from the laptop (`awsenv`, `tfinit`, `terraform plan`, `terraform apply`).
   Expected: the OIDC provider, the role, one policy attachment and one inline policy (4 to add).
2. Create the environment `aws-plan` with me as required reviewer, and `aws-drift` with deployments
   from the branch `main` only.
3. Secrets: `HOMEPI_ACCOUNT_ID` at repository level (the trust test needs it outside the environment);
   `ALERT_EMAIL`, `BACKUP_VAULT_ACCOUNT_ID`, `LOG_ARCHIVE_ACCOUNT_ID` in `aws-plan` and in `aws-drift`. Values come from the
   SSO session and from SOPS, through stdin, never argv.

## Use

- Open the pull request, read the diff (workflow files included), then approve the `aws-plan`
  deployment. The summary lists what would change; a destroy adds a warning.
- Apply from the laptop after the merge, as before.

## Proofs

- A pull request shows its plan; the job waits for approval before it gets any credential.
- `workflow_dispatch` with `trust_test`: the job without the environment is refused by AWS
  (`AccessDenied`).
- CloudTrail in log-archive shows `AssumeRoleWithWebIdentity` by `homepi-ci-plan` for each run.

## Limits

- The approval runs the pull request code with read access to the account configuration.
- The drift job runs whatever is on main without approval (read-only, plus one metric).
- GitHub disables the schedule after 60 days without activity in the repository; the silent alarm
  says so within two days.
- On drift: read the summary of the last run, then apply from the laptop or revert the change by hand.
- The GitHub OIDC token lives a few minutes: a very slow `init` can make the plan fail; re-run the job.
