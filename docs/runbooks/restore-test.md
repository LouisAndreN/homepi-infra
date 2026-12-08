# Restore test and key drill

ADR 0006. Two checks, each with its alert.

## Weekly: homepi-restore-test (Pi, automatic)

Sunday 05:30. Restores the newest uploaded native InfluxDB backup into a throwaway server and checks
the newest uploaded state archive. Run it by hand:

```bash
ssh homepi 'sudo systemctl start homepi-restore-test.service; sudo journalctl -u homepi-restore-test.service -n 15 --no-pager'
```

The last line is `PASS in N s: ...` or `FAILED: <check>`.

| FAILED line | Cause | Action |
|---|---|---|
| `cannot decrypt` / allowlist check failed right after a rebuild | Archives made before the new restore-test key | Expected until the next nightly backups are uploaded; or run `homepi-backup@state`, `homepi-backup@influx-native`, then `homepi-offsite.service` |
| `required path absent from the archive: X` | A path the rebuild needs is no longer backed up | Fix `homepi-backup-state` or `scripts/restore/r3-paths.txt` in the same release |
| `integrity check failed for X` | A database copy in the archive is corrupt | Check the next archive; if it persists, the backup method of that database |
| `restored data incomplete` | The native backup misses data | Compare `influx backup` logs; run the export by hand |
| `throwaway influxd did not start` / `not enough space` | Resources | `df -h /mnt/data/backups`; `journalctl -u homepi-restore-test.service` |

## Monthly: homepi-key-drill (laptop, about 5 minutes)

```bash
cd ~/homepi-infra && scripts/restore/homepi-key-drill
```

Downloads the newest archives, checks them against S3, decrypts them in a stream with the laptop key,
then records the success on the Pi (`KeyDrillTooOld` after 35 days). The archives stay encrypted in
`~/homepi-restore/<date>/`: delete the folder afterwards.

## Yearly: the paper key

Type the paper key into a file in RAM, decrypt one archive in a stream, delete the file:

```bash
f=$(mktemp -p /dev/shm) && nano "$f" && age -d -i "$f" ~/homepi-restore/<date>/homepi-state-*.tar.age | tar -t | head -3; shred -u "$f"
```

Three member names printed: the paper key works.
