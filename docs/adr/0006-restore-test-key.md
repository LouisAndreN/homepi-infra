# ADR 0006: a weekly restore test on the Pi with its own key, and a monthly drill of the real key

Status: accepted, 2026-12-09.

## Context

A backup is only proven by restoring it. The nine Game Days (C1 to C9, November 2026) proved the
restore once, by hand. Since then, nothing checks that tonight's archives still restore: a new
service whose state is missing from the archive, a change in the InfluxDB backup format, a corrupted
database, or a key that no longer decrypts would stay invisible until the day of a disaster.

The plan in the interview sheet was "every week the Pi downloads the off-site copy and restores it".
It does not hold as written. The archives are encrypted for two age keys, the laptop key (which is
also the SOPS key) and the paper key; the Pi holds neither, by design, and its AWS role can write to
S3 but not read. And even a Pi able to decrypt with a key of its own proves nothing about the keys a
disaster would use: an age header does not say which recipients it was made for.

## Decision

1. **Weekly, on the Pi, automatic.** A third recipient, generated on the Pi by Ansible
   (`/etc/homepi-backup/restore-test.key`, root, 0400), is added to every new archive.
   `homepi-restore-test` (Sunday 05:30) takes the newest native InfluxDB backup and the newest state
   archive that carry an `.offsite` marker, verifies their SHA-256, and restores them: the InfluxDB
   backup in full into a throwaway `influxd` (own files under `/mnt/data/backups`, port 18086,
   stopped and removed on exit), checking buckets, the downsampling task, the original operator token,
   and the temperature points of the 24 hours before the backup against production (at least 99.5 %);
   the state archive against the R3 allowlist (the same check as a rebuild) and the four SQLite
   databases with `PRAGMA integrity_check`. Alerts: `RestoreTestFailing`, `RestoreTestTooOld`.
2. **Local archives, not a download.** The archive tested is the local file whose upload succeeded:
   S3 accepted it only with the same SHA-256, and the vault freshness check (ADR 0005) covers the
   cloud copies. Reading S3 would add a read permission to the Pi and prove nothing more.
3. **Monthly, on the laptop, with the real key.** `scripts/restore/homepi-key-drill` runs
   `homepi-r0-fetch` (download, checksum against S3, streamed decryption with the laptop key) and
   records the success on the Pi. `KeyDrillTooOld` warns after 35 days. The paper key is typed in and
   tested by hand once a year.

## Consequences

- One detector per failure: content drift (weekly test), wrong or lost key (monthly drill),
  missing cloud copy (ADR 0005), stopped backups (existing alerts).
- An attacker with root on the Pi can now decrypt the backup history kept on the Pi and those it
  could fetch. It already holds the live data and every secret in it; the off-site copies stay
  encrypted for everyone else, and the laptop and paper keys never touch the Pi or the cloud.
- A rebuilt Pi gets a new restore-test key: archives made before it fail the test until the next
  nightly backups. The failure is expected, visible, and clears by itself.
- The weekly test costs one throwaway InfluxDB at night (limited to 2 GB of memory and two cores).
- Rejected: a read-only S3 role for the Pi (see 2); putting the laptop or paper key on the Pi (it is
  the SOPS key: the Pi would hold every secret of the repository); testing only by hand (the Game Days
  showed it works once, not that it keeps working).
