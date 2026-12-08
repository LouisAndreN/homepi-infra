# ADR 0005: an hourly freshness check inside backup-vault, not a signed manifest

Status: accepted, 2026-12-08.

## Context

Every backup archive is encrypted on the Pi with age, uploaded to `homepi-backups-<id>` by the
write-only `edge-writer` role with its SHA-256 (S3 rejects a corrupted upload), and replicated to
`homepi-backup-vault-<id>` in the backup-vault account. The Pi-side alerts (`rules/offsite.yml`) see
when an upload stops. Nothing saw the next hop: when the replication rule is removed, misconfigured or
failing, the Pi keeps uploading, its alerts stay green, and the copy that survives a compromised homepi
account silently stops growing. The Pi cannot detect it by design: it can neither read nor list the
vault.

The first design (the interview sheet, 2026-12-07) was a daily task that compared the replicas with a
manifest signed by the Pi. Working it through showed what the signature would protect against: nothing
that the rest does not already cover. A manifest signed by the Pi proves only what the Pi says; an
attacker on the Pi signs whatever it uploads. Corruption in transit is already rejected by the
checksum on upload, and S3 keeps that checksum on the replica. What is actually missing is a single
question asked from the right place: is the newest replica of each kind recent?

## Decision

1. `homepi-vault-freshness`, a Lambda in backup-vault, runs every hour at :40 (EventBridge). For each
   kind it lists the keys under the prefix and compares the newest `LastModified` with a limit: the
   same as the Pi-side alerts (state and native InfluxDB 36 h, weekly export 8 days, hourly delta 3 h).
2. It publishes one metric, `HomePi/Vault StaleKinds` (kinds too old or empty). One alarm,
   `homepi-vault-stale`, fires on 2 of the last 3 hours above 0 **or missing**: a function that
   fails, times out or is no longer scheduled alerts through the same alarm. It e-mails through a topic
   of the vault account.
3. The role can list the bucket and publish to its namespace, nothing else: no `GetObject`. Checking
   freshness needs no content, and the check must not become a way to read the archives.
4. `{"drill": true}` reports every kind stale for this hour and the previous one, so the whole chain
   (metric, alarm, topic, e-mail) is proven in minutes without touching the bucket.
5. Hourly rather than daily: the deltas are hourly, and the cost is the same (about 60 yen a month:
   one custom metric and one alarm; the 720 invocations stay in the free tier).

## Consequences

- One detector per failure: Pi dead (heartbeat), upload stopped (Pi-side Offsite* alerts), replication
  stopped (this alarm), backup that does not restore (the weekly restore on the Pi, next in the backlog).
- A replication stop is seen within about 5 hours for the deltas, 1.5 days for the daily archives.
  Local copies and the source bucket still exist during that time.
- The limits live in two places (Pi rules and the Lambda). A change of backup schedule changes both.
- Rejected: a manifest signed by the Pi (see Context). S3 Replication metrics and their failure events
  (4 custom metrics per rule, about 180 yen a month): they report failed operations within minutes but
  emit nothing once the rule is gone, which is the failure that matters here; the freshness check sees
  both. ECS Fargate: a container, a network and an image to maintain for a job of a few seconds. Fargate
  stays planned for the NILM training, which exceeds the 15-minute limit of a Lambda.
