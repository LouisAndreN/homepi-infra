# Incident 2026-12-04: firewall tables wiped by a package upgrade, about 14 hours

## Summary

At 06:41 unattended-upgrades updated `nftables` (1.0.9-1ubuntu0.1 to 0.2). The package restarted
`nftables.service`, and Ubuntu's unit stops with `nft flush ruleset`: every table was deleted, then
only `/etc/nftables.conf` was loaded again, which holds `inet filter` alone. The tables owned by other
services stayed gone until they were restarted by hand around 20:35: CrowdSec (`ip crowdsec`,
`ip6 crowdsec6`), NetBird (`ip netbird`) and iptables-nft (`ip filter`, `ip nat`, `ip6 filter`,
`ip6 nat`).

Impact: no CrowdSec decision was enforced for about 14 hours (the bouncer kept pulling decisions every
few seconds and had nowhere to put them), and the IoT masquerade was gone. The static policy held
(input policy drop, SSH from the LAN and NetBird only), so no service was exposed that was not
already. No data was lost.

The flush itself had been removed from `nftables.conf` in v0.1.49 (`docs/runbooks/network.md`); the
same flush in the unit's `ExecStop` had not been noticed.

## Timeline (JST, from dpkg.log, the journal and Prometheus)

| Time | Event |
|---|---|
| 11-29 17:03 | Last boot; the bouncer starts and creates its tables |
| 12-04 06:41:10 | unattended-upgrades: `nftables` and `libnftables1` upgraded; `nftables.service` restarted; ruleset flushed |
| 07:13 | `GitopsCheckFailing` (warning) fires: the hourly check-mode run fails on `homepi-crowdsec-check` (`FAIL nftables sets: missing`) |
| 07:23 | `SystemdUnitFailed` (warning) fires, until 20:03: the unit is `homepi-gitops@check.service`, the same failing check (Prometheus `node_systemd_unit_state`, read 2026-12-07) |
| 19:58 | v1.74.0 to v1.80.0 pushed in one go; the apply of v1.74.0 fails on the same check |
| 20:15, 20:26 | The apply of v1.80.0 fails twice on the same check; `GitopsApplyFailing` (critical) from 20:21 |
| 20:28 | `GitopsTagHeld`: v1.80.0 is no longer retried |
| about 20:35 | Evidence collected (`nft list tables` showed `inet filter` only; dpkg.log), then `netfilter-persistent`, the bouncer, `netbird` and, wrongly, `docker` restarted; the check passes; hold lifted |
| 20:44 | v1.80.0 applied; the next apply stops and disables `docker` again |

Alertmanager delivered 46 Slack notifications over the day, none failed.

## Causes

1. **The unit flushes on stop.** Debian and Ubuntu's `nftables.service` has
   `ExecStop=/usr/sbin/nft flush ruleset`. Any stop or restart, including the one a package upgrade
   runs, deletes the tables of every other owner; nothing recreates them until each owner restarts.
2. **No signal said "the firewall lost a table".** The only rule that saw it was
   `GitopsCheckFailing`, a warning with a generic text ("the hourly GitOps check failed"). Nothing
   measured the tables themselves.
3. **The warning arrived among warnings that never stop.** `SloApiBudgetExhausted`,
   `SloIngestBudgetExhausted` and `ThirdPartyUpgradesPending` were firing the whole day. One more
   warning in that channel did not get read: detection worked at 07:13, response came at 20:35, and only
   because a release failed.
4. **The repair runbook started `docker`**, which the `packages` role keeps stopped and disabled.

## What went well

- The default-drop policy is loaded from its own file and survived: the flush removed protections,
  not the perimeter.
- GitOps refused to deploy on a host whose security check failed, and held the tag after two attempts
  instead of retrying all night.
- The evidence was collected before the repair, so the cause was found (dpkg.log) instead of guessed.

## Actions

| Action | State |
|---|---|
| Drop-in `nftables.service.d/homepi-no-flush.conf` clears `ExecStop`; the role asserts `systemctl show` has no `flush` (role `firewall_guard`) | done, v1.81.0 |
| `homepi-firewall-metrics` every minute: one gauge per table and owner, the CrowdSec sets, whether a stop would flush | done, v1.81.0 |
| `FirewallTableMissing` (critical, 5 min), `FirewallCrowdsecSetsMissing` (critical), `FirewallStopFlushes`, `FirewallMetricsStale`; promtool test `firewall_test.yml` replays this morning | done, v1.81.0 |
| Runbook `network.md`: repair without `docker`, the drop-in explained | done, v1.81.0 |
| Identify the unit behind `SystemdUnitFailed` from 07:23 to 20:03: `homepi-gitops@check.service` (and `homepi-gitops@apply.service` from 20:20), no other unit failed; a consequence, and the same cause reported twice | done, 2026-12-07 |
| Inhibit `SystemdUnitFailed` for `homepi-gitops@*` while `GitopsCheckFailing` or `GitopsApplyFailing` fires, so one cause gives one alert (Alertmanager inhibit rule, four scenarios in `inhibit-test`) | done, v1.85.0 |
| Stop the permanent warnings: `notify: once` on `...BudgetExhausted` and `ThirdPartyUpgradesPending` (Slack when they start, end, and weekly); the budget policy enforced by `scripts/slo-gate` before each release commit instead of by repeated warnings (`docs/adr/0003-error-budget-freeze-scope.md`) | done, v1.83.0 |
| Apply the pending third-party upgrades (`apt list --upgradable`, `docs/runbooks/apt.md`) so `ThirdPartyUpgradesPending` resolves | open |
