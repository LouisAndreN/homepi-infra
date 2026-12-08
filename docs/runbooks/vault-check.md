# Vault freshness check

`homepi-vault-freshness` (backup-vault account, `terraform/aws/vault/check.tf`, ADR 0005) checks every
hour at :40 that each backup kind has a recent replica in the vault. Alarm: `homepi-vault-stale`, by
e-mail from the topic `homepi-vault-alerts`.

## Apply (laptop)

```bash
awsmgmt
cd terraform/aws/vault && tfinit_mgmt && terraform plan -out=/tmp/vault.plan
```

Expected: 11 creations (role and its policy, log group, function, schedule rule and target, permission,
topic, topic policy, subscription, alarm), nothing changed or destroyed. Then
`terraform apply /tmp/vault.plan` and click the link in the SNS confirmation e-mail: the subscription stays
pending until then, and a pending subscription delivers nothing.

## A session in backup-vault (for the commands below)

```bash
awsmgmt
eval "$(aws sts assume-role --role-arn "arn:aws:iam::${TF_VAR_backup_vault_account_id}:role/OrganizationAccountAccessRole" \
  --role-session-name vault-check --query 'Credentials.[AccessKeyId,SecretAccessKey,SessionToken]' --output text \
  | awk '{print "export AWS_ACCESS_KEY_ID="$1" AWS_SECRET_ACCESS_KEY="$2" AWS_SESSION_TOKEN="$3}')"
aws sts get-caller-identity --query Account --output text   # must print the backup-vault ID
```

## Checks after apply

1. **Real run:** `aws lambda invoke --function-name homepi-vault-freshness /tmp/vf.json && cat /tmp/vf.json`
   prints `{"stale_kinds": 0, ...}`. `aws logs tail /aws/lambda/homepi-vault-freshness --since 10m` shows
   the newest replica and its age for each of the four kinds: the check reads the real bucket.
2. **Drill (the alarm must be seen failing):**
   `aws lambda invoke --function-name homepi-vault-freshness --cli-binary-format raw-in-base64-out --payload '{"drill":true}' /tmp/vf.json`.
   Within a few minutes: `aws cloudwatch describe-alarms --alarm-names homepi-vault-stale --query 'MetricAlarms[0].StateValue'`
   gives `ALARM`, and the e-mail arrives. It returns to `OK` (second e-mail) after about two hourly runs.
3. **Schedule:** after the next :40, `aws logs tail ... --since 1h` shows a run without `"drill": true`.

## When the alarm fires

| Log of the last run | Cause | Action |
|---|---|---|
| `influx-delta` STALE, the others OK | Replication stopped recently, or the Pi stopped uploading | Pi side first: are `Offsite*` alerts firing? If not, the replication: `aws s3api get-bucket-replication --bucket homepi-backups-<id>` from homepi (`awsenv`) |
| Every kind STALE or EMPTY | Replication rule gone or the vault policy changed | Check the rule (above), then CloudTrail in log-archive for `PutBucketReplication`, `DeleteBucketReplication`, `PutBucketPolicy` |
| No log in the last hours | Function not scheduled or failing before logging | `aws events describe-rule --name homepi-vault-freshness`, then `aws lambda get-function --function-name homepi-vault-freshness` |
| `AccessDenied` in the log | Role or bucket policy changed | Compare with `terraform plan` in `terraform/aws/vault` |
