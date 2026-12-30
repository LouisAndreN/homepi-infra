# Known limits

What HomePi does not do, does badly, or has not proven. Open limits come first, by theme. Fixed ones
are at the end, kept as a record.

Reviewed against the repository on 2026-12-31. An entry with a date was measured on that date and not
since.

The ones that matter most:

- One Pi, no high availability: a dead disk is a full rebuild (48 min measured in C8).
- Whoever steals the Pi or its disk can read the data and the intermediate CA key.
- Whoever controls the Pi reads every secret, but cannot sign a release.
- No access to the Pi when SSH is down, except pulling the power.

## Security: the Pi and its secrets

- Disk encryption does not protect against theft. `cryptdata` is opened at boot with
  `/boot/luks-keyfile`, on the unencrypted root of the same NVMe. It protects a decommissioned disk,
  not a stolen Pi. Risk accepted on 2026-11-08 (`docs/runbooks/disk-encryption.md`). Alternatives: Clevis
  with a Tang server on another host, or a passphrase over SSH in the initramfs.
- The intermediate CA key is on that unencrypted partition. The key and its password file are under
  `/etc/step-ca`. The root CA key is no longer on the Pi (offline, with an escrow).
- The Pi can decrypt every secret in the repository. Its age key is in `/etc/homepi-gitops`,
  readable by root only.
- Passwordless sudo. `srvpi` runs sudo without a password, so whoever holds its SSH key is root on
  the Pi. The only barrier is the passphrase of the key.
- pironman5 runs as root. The SunFounder case controller (`/usr/local/bin/pironman5`, installed with
  pip, venv in `/opt/pironman5`) is third-party code with full privileges. The hardening role pins its
  files. Running it unprivileged (GPIO and I2C groups) is not done.
- The rescue microSD can impersonate the Pi. It was installed from production: it presents the
  production SSH host keys and may hold a copy of the LUKS keyfile (found in C6, 2026-11-24). Whoever
  holds it can impersonate the Pi on the LAN and may open the data volume of a production disk. The
  restore orchestrator uses these keys to find the card on the network, so giving it its own keys means
  recording them first. Until then the card is kept like the production disk.
- Old backups contain a compromised key. `/etc/homepi/master.key` was displayed in a session on
  2026-11-08 and is treated as compromised. No code has used it since v0.1.60, and it left the Pi in
  v0.1.83. Archives taken before v0.1.83 contain it until their S3 retention ends (Object Lock
  GOVERNANCE, 30 days). The copy archived in `/root/homepi-removed/provisioning_api/` is not destroyed
  yet.
- Tokens stay in the local journal. step-ca logs the one-time token of some requests. Alloy masks it
  before Loki since v0.1.119, but not in the journal. A token expires 5 minutes after issue.

## Security: secrets in the public history

- SOPS values are committed with their history. If an age key leaks, every secret in that history
  must be rotated.
- Three secrets readable with a lost key are still in use. Until v0.1.74 every `*.sops.yaml` was also
  encrypted to `age1f0lez…`, a recovery key whose private part cannot be located. v0.1.75 replaced it
  with the paper key without changing any value, and the older versions stay in the public history (10
  commits). On 2026-12-13 every value in those commits was compared with the current one by SHA-256
  digest, never printed: six were still in use, and three have been rotated since (see "Fixed").

  | Still in use | What an attacker also needs |
  |---|---|
  | `step_admin_password`, `aws_edge_provisioner_password` (they decrypt the JWK provisioners' keys) | Access to step-ca: LAN or NetBird only |
  | `hostapd_wpa_passphrase` | Radio range of the IoT network |

  The seven devices hold the Wi-Fi passphrase in NVS: it will be rotated with the dedicated access point.
  The other values of that history (ARNs, the InfluxDB URL and organization, the alert address) are
  identifiers, not secrets.
- The Slack webhooks are not under SOPS. On the Pi they are in
  `/var/lib/secrets/alertmanager.env`, and in the `alertmanager.yml` rendered from it at start.

## Security: devices and PKI

- Physical access defeats a device. There is no secure boot: an attacker with the device in hand can
  flash anything over USB. This is a decision, to avoid irreversible eFuses.
- A revocation is slow and does not close an open session. It reaches the broker within about 75
  minutes unless step-ca is restarted (`docs/runbooks/pki.md`).
- nginx does not check the CRL. Its check needs a CRL signed by the root. The registration API checks
  the leaf certificate itself.
- `pre_announced` devices have MQTT rights before they register. This is on purpose: the ACL is
  rendered every 60 s, and a new device that registers then connects would lose its first subscription.
- Losing the OTA signing key is expensive. A lost or leaked key needs a new image signed by the old
  key, or a USB reflash of every device.
- Both API instances share one MQTT account. They run as the same user. Since v0.1.112 the account
  can only write commands and alerts, and read telemetry.

## Security: laptop, GitHub and AWS

- Laptop disk encryption is not verified. The Manufacturer CA key and `master.key` are unencrypted in
  WSL, and the BitLocker status was not checked.
- The release signing key is on the laptop, protected by a passphrase only. The Pi pulls from GitHub
  and from a bare repository on itself, fed from the laptop. The signature is the trust, not the storage.
- Pushing to `main` gives read access to the AWS configuration. The daily drift plan needs no
  approval and runs whatever is on `main`. For a pull request, approving the `aws-plan` job runs its code
  with the same access: the configuration of the homepi account, with data, logs and secrets denied (ADR
  0002).
- Merged Terraform code and AWS can differ. Apply stays manual on the laptop. The drift plan (v1.51.0)
  mails within a day.
- The Grafana Terraform token never expires. It has the Admin role in the main organisation and is
  kept SOPS-encrypted. Rotating it is a manual step.
- Terraform is checked by checksum, not by signature. The checksum comes from the same site as the
  archive, and its PGP signature is not verified. The Grafana provider lock file has hashes for
  linux_arm64 and linux_amd64 only.
- The reconciler virtualenv is only partly pinned. ansible-core, some of its libraries and the
  collections are pinned; there is no requirements file with hashes yet.

## Devices and OTA

- An abort only spares the later phases of a rollout. The devices of one phase get their command in
  the same minute.
- The soak (15 min) cannot see a slow leak.
- Firmware before v2.4.2 does not acknowledge an OTA command.
- The stack used by the OTA download on `homepi_main` is not measured.
- A sensor lost at run time is noticed only at the next boot.
- No alert on the device heap margin. The fields are in InfluxDB, not in Prometheus.
- The NILM application is in development.

## Network and access point

- The watchdog sees a frozen access point only through the device API (`homepi-iot-watchdog`, v1.94.1).
  If the API or nginx is down it does nothing; their own alerts fire. It needs three silent devices, so
  with fewer than three on the network it never acts.
- The watchdog never reboots the Pi. It restarts hostapd and reloads the in-tree driver. A radio that
  needs a power cycle waits for a human (`IotWatchdogGaveUp`).
- Wi-Fi power save stays on for up to two minutes after each boot.
- The Git history shows two old MAC addresses of the access point (until v1.105.0). Rewriting the history
  would break every signed tag. The access point uses a new random address at each boot since then.
- The spare access point is weak (GL.iNet Opal, v1.95.0). A compromised device can reach its management
  page, because the Pi does not filter traffic inside that segment: only the Opal's own access rule and
  firmware protect it. Its base is OpenWrt 18.06 with kernel 4.14, end of life and maintained for its chip
  by GL.iNet alone. So it stays a spare: powered off, with no egress. The watchdog can restart nothing on
  it; the operator power-cycles it.
- The IoT NAT rule lives outside nftables, in the iptables file loaded by `netfilter-persistent`. It
  moves only when a device can prove that egress still works.
- `NFT-DROP-INPUT` is logged without a rate limit: about 81,000 kernel lines in 6.5 days (November
  2026).
- The short name `homepi` works only over HTTP, which redirects to `homepi.internal`. Over HTTPS nginx
  accepts it, but neither the certificate nor Authelia's cookie domain covers it.

## Monitoring and logs

- The dead man's switch depends on one AWS region. If it is down, that alarm is too.
- Alert links in Slack do not open. They point to `http://homepi:9093`: a short name without DNS, a
  closed port and plain HTTP. To fix: Alertmanager behind `https://homepi.internal`, with its external URL
  set.
- Drift is detected, not repaired. The hourly check measures it, so it can stay unseen for about an
  hour, and `GitopsDrift` fires after two hours. The apply run replays the playbook only when the tag
  changes.
- On a failed GitOps run the metric file keeps only the success flag and a timestamp.
- Loki never removes empty stream directories. `homepi-loki-housekeeping` does it daily. Since Loki has
  its own XFS volume, they can no longer fill `/var`.
- Logs are written three times: journal (1.2 GB), rsyslog (about 500 MB, rotated weekly) and Loki. Loki
  itself writes 56% of the syslog lines, including every query it serves (November 2026).
- auditd writes about 39 lines per second, mostly socket records to `/dev/log`. The daily volume of the
  journal is not measured.
- The off-site metric can stay at 0 after a manual run. `homepi_offsite_upload_success` is not rewritten
  when the newest archive is already uploaded. In normal operation the next hourly run retries. To clear
  it: remove the newest `.offsite` marker and start `homepi-offsite.service`.

## Releases and recovery

- The signature is the only approval. The Pi applies the newest tag signed by a key in
  `allowed_signers` within about ten minutes. The way out of a bad release is a newer signed tag.
- A signature proves who released, not that it was intended. On 2026-10-28, v0.1.13 was signed and
  pushed by mistake: a rollback command written for a failed test was run although the test had passed.
  v0.1.14 replaced it three minutes later, before a timer run reached it.
- The destroy guard counts, it does not judge. Without `[allow-destroy]` in the signed tag message, it
  refuses a plan that deletes or replaces anything. With it, every deletion of the plan passes. Tested on
  real objects: v0.1.7 refused twice (by hand and by the timer), v0.1.8 applied (same commit, with the
  marker), v0.1.9 restored the objects.
- The laptop and the Pi run different Python versions (3.14 and 3.12). `homepi-precheck` runs every
  release in the Pi's own runtime before signing.
- A rebuild from Git gives the configuration, not the data. Restoring the state is a separate step
  (`docs/runbooks/restore.md`).
- No access without SSH (decided 2026-11-24: not a 1.0.0 blocker). There is no console and no remote power
  control. Without SSH the only shutdown is pulling the power once the disk activity stops. The case
  button would shut down cleanly but needs pironman5, which no role installs. Next: a pironman5 role
  (pinned version, unprivileged where possible), then a way to reach the Pi when SSH is down.
- The reboot after a boot chain change is manual. unattended-upgrades can rewrite the boot chain
  (2026-11-06: initramfs rebuilt by a firmware package). `BootChainUntested` reports it within about 1.5
  hours; the reboot is `scripts/homepi-controlled-reboot` (`docs/runbooks/reboot.md`).
- Grafana's Terraform state is local (`/var/lib/homepi-terraform` on the Pi, where it is applied). The
  AWS state is in an encrypted, versioned S3 bucket with native locking.
- Grafana dashboards edited in the UI are lost. The edit raises the drift alert and the next release
  reverts it. The history of the three dashboards made by hand (83, 311 and 240 UI versions) exists only
  in the state backups.
- Data source credentials are not in the Terraform code. Terraform manages the settings of the Grafana
  data sources; Grafana stores the InfluxDB token, encrypted with `secret_key`.
- A Terraform update resets the version counter of a data source to 1. Read the `updated` column, not
  `version`, to know when it was written.
- The expiry thresholds of Roles Anywhere are set by hand. With provider aws 6.71.0 and a 1-day
  threshold in the code, the plan showed no change while AWS kept 45 days, so the block was removed. They
  were set on 2026-11-07 with `aws rolesanywhere put-notification-settings`:

  | Certificate | Threshold | Why |
  |---|---|---|
  | End entity | 1 day | The 7-day aws-edge certificate is renewed at 72 h: it fires only if renewal failed |
  | CA | 45 days | AWS default |

  A recreated trust anchor gets 45 days for both until the command is run again.

## Data

- 39 hours of sensor data are missing, around 2026-09-26, for every device. The services were active and
  the Wi-Fi interface carried traffic. The journals were already purged: the cause is unknown.
- Old timestamps are 9 hours early. Before commit 76a1469, `datetime('now','utc')` stored UTC minus 9
  hours on a JST host. The existing rows are not migrated.
- Btrfs compresses every subvolume the same way. `compress` applies to the whole filesystem: the
  archives get zstd:3 like the others.
- No GeoIP on nftables drops (removed in v0.1.109). In 24 h behind the home router, none of the dropped
  inbound packets came from a public IPv4 address. It comes back only if a port is exposed to the
  Internet.

## Fixed, kept as a record

| Limit | Fixed by |
|---|---|
| The Pi could not report its own failure: Alertmanager, DNS and Slack all depended on it (`docs/incidents/2026-11-01-var-inode-exhaustion.md`) | Heartbeat to CloudWatch, e-mail when it stops. Second game day PASS, detection in 14 minutes |
| nginx, Authelia, CrowdSec, Loki, Unbound and the NetBird DNS settings were outside the repository | A role for each (nginx is verify-only). Full rebuild from Git and the backups, without an error, in C8 (48 min, `docs/game-days/2026-11-24-c8.md`) |
| Loki filled the inodes of `/var` | Its own XFS volume, `lv-loki` (`docs/runbooks/storage.md`) |
| Loki listened on `*:7946` for a cluster of one node | v0.1.42, `inmemory` kvstore. Ready 18 s after a restart, instead of 3 to 4 minutes after boot |
| Three MQTT disconnects re-enrolled a device (92 enrollments for 7 devices on 2026-10-14; 291 certificates issued from 2026-10-28 to 2026-11-15) | Firmware v2.4.0. `DeviceEnrollmentBurst` stays |
| 264 automatic OTA commands, 252 of them to devices already up to date | Version comparison, e07dde1. Automatic OTA after enrollment removed in v0.1.114 |
| OTA images were not signed; v2.4.0 checked only the hash | Signed manifest from firmware v2.4.1 (v0.1.120), `docs/runbooks/ota.md`. The unsigned v2.1.0 and v2.3.2 images and `scripts/deploy_firmware.sh` were removed on 2026-11-23 |
| Firmware images were built from a dirty tree | Since v2.4.0, `tools/usb-flash.sh` builds from a signed tag in a clean worktree |
| The API held CA secrets | v0.1.60 (`test_no_ca_secret.py`). `ca_password` and `master.key` left the Pi in v0.1.83 |
| Registration trusted what the device declared | v0.1.114: the LDevID is required as TLS client certificate. Unknown devices stay `pending` (`DevicePendingApproval`), without MQTT rights. v0.1.118: revoked or older certificates are refused |
| Certificates left by the v2.3.x re-enrollments stayed valid | 242 revoked on 2026-11-15, then those of the NILM bridge (`esp32-690be854`, about 50) |
| The broker did not check revocation | v0.1.117: CRL re-signed without the step-ca IDP |
| A silent device raised no alert | `DeviceSilent` after 10 minutes without telemetry (v0.1.113), without retained messages (v0.1.116), for every device (v0.1.119) |
| Three secrets readable with the lost key | Rotated, old value refused (HTTP 401): `grafana_scrape_password` (v1.93.2), `grafana_terraform_token` (v1.93.3), `influx_admin_token`, also used as `influx_backup_token` (v1.93.4 and v1.93.5). The old service account token and the old `cli-admin` authorization were deleted |
| The Grafana scrape password was kept in two places; `grafana.ini` and `secret_key` were not managed | Grafana role: one value in SOPS for both sides |
| Reloading or stopping nftables wiped the tables of CrowdSec, NetBird and the NAT | The configuration replaces only its own table since v0.1.49, and stopping the service no longer flushes since v1.81.0 (`docs/incidents/2026-12-04-nftables-flush.md`) |
| Under-voltage under load: 7 events in 16 hours, then 9 in 20 minutes after the cable was touched and the Pi reset (2026-11-15) | Power supply replaced. Still measured and alerted since v0.1.122 (`docs/runbooks/power.md`) |
| The journal was volatile: about 22 hours of logs, lost at each reboot | `common` role: persistent, 2 GB, one month |
| Prometheus restarted on a rule change, which reset the `for:` delays | Reload with SIGHUP, v0.1.43 |
| A failed drift check raised no alert | `GitopsCheckFailing`, v0.1.43 |
| v0.1.35 passed the laptop checks and failed on the Pi | v0.1.46: both runtimes install `ansible/requirements.*`. Then `homepi-precheck` before signing |
| Mosquitto loaded `conf.d/99-debug.conf` in production | File removed; the hardening role checks that it stays absent |
| The InfluxDB downsampling task was not in the repository | `ansible/roles/influxdb/files/tasks/downsample_iot_hot_to_archives.flux`, compared with InfluxDB on every apply and check, in the nightly backup since v0.1.94. `/etc/influxdb/tasks/downsample_iot.flux` on the Pi is stale and unused |
| The icons of the dashboard manifest were fixed by hand on the Pi | Fixed in `apps/dashboard/public/site.webmanifest` |
