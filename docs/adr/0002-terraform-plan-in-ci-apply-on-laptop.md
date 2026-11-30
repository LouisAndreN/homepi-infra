# ADR 0002: GitHub Actions plans the AWS changes, the laptop applies them

Status: accepted, 2026-11-30. Revisit when a second person changes AWS, or when AWS changes become
frequent enough that applying by hand delays them.

## Context

The AWS roots (org, logging, vault, homepi, bootstrap, mgmt-bootstrap) are applied by hand from the
laptop with an SSO session (`awsenv`, `tfinit`). Nothing showed the effect of a change before it was
merged: the plan was seen only by whoever ran it, after the review.

Roadmap D1 first planned both steps in GitHub Actions: plan on pull requests, apply on `main` through a
protected environment. Two facts of this repository weigh against the apply half:

- GitOps on the Pi treats GitHub as a transport, not as a trust anchor (article 19): the Pi applies
  only tags signed by my key. A role that GitHub can assume to change AWS would make my GitHub
  account and the workflows a path to IAM and to the backup bucket policies, the opposite rule.
- The repository is public: every job log is public. A plan or apply log must not print values.

## Decision

1. Pull requests that touch `terraform/aws/homepi` are planned by GitHub Actions
   (`.github/workflows/terraform-plan.yml`). The job runs in the environment `aws-plan`, which waits
   for my approval, and gets one hour of the role `homepi-ci-plan` through OIDC: no AWS key in GitHub.
2. `homepi-ci-plan` trusts one subject, `repo:LouisAndreN@98156736/homepi-infra@1436961429:environment:aws-plan` (GitHub puts the immutable owner and repository IDs in the subject). It reads
   configuration (`ReadOnlyAccess`) and the state of this root, and is denied data: objects of any
   other bucket or key, log events, parameters, secrets, decryption. It cannot write the state lock
   (`-lock=false`).
3. The log and the job summary show the number of changes and destroys and, for each change, the
   action and the resource address. No value is printed; the plan file stays on the runner.
4. Apply stays on the laptop, after the review, with the same SSO session as today.
5. Only the workload account (homepi) is planned. The management account trusts nothing in GitHub.

## Consequences

- A reviewer sees what a change does to AWS before it is merged, without an AWS key anywhere in
  GitHub.
- Approving an `aws-plan` job runs the code of that pull request with read access to the account
  configuration. I approve only after reading the diff, workflow files included.
- Merged code and AWS can differ until I apply. Since v1.51.0 a daily plan of main (environment
  `aws-drift`, main only, no approval, role `homepi-ci-drift`) publishes the number of planned changes
  to CloudWatch; the alarm `homepi-terraform-drift` mails me when it is above 0, and
  `homepi-terraform-drift-check-silent` when no check ran for two days. The drift role may write that
  one metric and nothing else.
- Accepted: applying stays a manual step and the AWS changes are as fast as I am. That is a few changes
  a month.
