# ADR 0003: an exhausted error budget freezes the paths of its SLO, enforced by a script

Status: accepted, 2026-12-04.

## Context

The policy of `docs/slo.md` said: while a 28-day error budget is spent, no release that is not a fix for
that SLO. On 2026-12-04 both budgets (device API, ingestion) were spent and their `...BudgetExhausted`
warnings fired all day, yet nine releases (v1.74.0 to v1.82.0) went out that day without anyone
looking at them (v1.81.0 changed site.yml and the firewall, a security fix the policy allows, but
nobody checked that it did): the policy was written, never checked. The same warnings, repeated
every 4 hours, buried the one warning that mattered that morning
(`docs/incidents/2026-12-04-nftables-flush.md`).

Two things were wrong. A rule that is never enforced is not a policy. And a freeze of every release
is the wrong scope for this platform: most releases change the dashboard, Grafana, the docs or AWS,
none of which is on the path of a device's telemetry or of the device API. Freezing them protects no
SLI and only teaches that the policy can be ignored.

## Decision

1. The freeze applies per SLO, to the paths that SLO depends on, listed in `docs/slo-frozen-paths`
   (one regex per line). Shared layers (the broker and its PKI, the IoT network, DNS, the firewall
   guard, storage, `site.yml`) belong to both.
2. `scripts/slo-gate BASE --staged` runs in every release block before the commit. It reads
   `homepi:slo_*_budget_remaining:28d` from Prometheus on the Pi, refuses a change to a frozen path,
   and fails closed when it cannot read the budgets. `SLO_EXCEPTION="reason"` lets a fix for that SLO
   or a security fix through; the reason goes in the tag message.
3. `...BudgetExhausted` and `ThirdPartyUpgradesPending` carry `notify: once`: Alertmanager sends them
   when they start, when they end and once a week, instead of every 4 hours. They describe a state
   that lasts days; the gate, not Slack, is where the policy acts.

## Consequences

- Dashboard, Grafana, docs and AWS work continues while a budget is spent; changes to the API,
  Telegraf, InfluxDB, the broker or the network wait, or say why they cannot.
- The list of frozen paths must follow the architecture: a new role on a device path is added to it
  in the same release (reviewed when a role is added to `site.yml`).
- An exception is visible forever in the signed tag message.
- Rejected: freezing every release (protects nothing outside the SLI path, so it would be bypassed
  again); silencing the budget alerts (the state must stay visible in Alertmanager and Grafana).
