# Incident 2026-12-10: IoT access point silent, sensor data lost for about 11 hours

## Summary

At 08:13 the seven ESP32 devices left the IoT access point within three seconds and never came back.
hostapd stayed active and the interface stayed `UP` in AP mode: the Realtek RTL88x2BU USB key (driver
`88x2bu`, out-of-tree, built by DKMS) had stopped transmitting without logging anything. During the
repair the key stopped answering on USB altogether (`can't set config #1, error -71`, then
`Protocol error` on re-authorization); after a replug on a USB 2 port it worked for about a minute,
then went silent again. The access point moved to the Raspberry Pi 5 built-in radio (v1.93.0).

Impact: no sensor or power data from about 08:13 to the switch to the built-in radio. The hourly
off-site deltas of the period are empty (10,636 bytes, 36 bytes of line protocol), so the loss is in the
backups too: the 1-hour sensor RPO was not met. Nothing else was affected; the LAN, NetBird, the
dashboard and the backups kept running.

The detection worked: `IotAccessPointDown`, `SloIngestBurnFast` (critical) and seven `DeviceSilent`
fired and reached the `#alerts-critical` Slack channel, repeated every hour. **Nobody read them for
about ten hours.** The data loss was found by chance, in the sizes of the off-site deltas printed by
the monthly key drill.

## Timeline (JST)

| Time | Event |
|---|---|
| 07:51 | Boot, after the Pi was moved and its power checked (suspected power problem) |
| 08:13:16-19 | Seven stations disassociated (hostapd journal); nothing in dmesg; no under-voltage since boot (`throttled=0x0`) |
| ~08:28 | `IotAccessPointDown` (critical, `for: 15m`) fires; `#alerts-critical` every hour from then on |
| ~18:45 | The key drill lists 13 of 15 hourly deltas at exactly 10,636 bytes; a delta opened: 36 bytes of data |
| 19:02 | Repair 1: `modprobe -r 88x2bu; modprobe 88x2bu`. The module reloads but never binds the key again (`Runtime PM usage count underflow`); `iot0` gone, hostapd restarts in a loop |
| 19:11 | Repair 2: USB re-authorization (`authorized` 0 then 1): `Protocol error`; the key no longer answers |
| 19:12:55 | Key replugged on a USB 2 port (it was on a USB 3 bus); interface back; hostapd, restarting on its own, takes it; stations reconnect at once |
| 19:13:54 | Repair 3: `systemctl restart hostapd` sent without reading the state first: every reconnected station is disconnected |
| 19:14-19:31 | No station comes back, even a sensor power-cycled by hand; hostapd says `AP-ENABLED` and logs nothing |
| evening | Key declared dead; v1.93.0: the access point moves to the built-in radio under the stable name `iot0` |

## Root cause

The RTL88x2BU key, under its out-of-tree driver, stops transmitting in AP mode without an error
from the driver, the kernel or hostapd, and later stops answering on USB. The exact trigger is not
proven: not power (no throttling bit since boot), not the kernel or DKMS (the module was built for the
running kernel and loaded). The in-tree `rtw88_8822bu` is not an alternative: it is reported to lose
AP mode after hours on 6.x kernels before 6.12, which is why it was blacklisted
(`docs/runbooks/wifi-driver.md`). The fix is a radio whose driver is in the kernel.

## Why it lasted ten hours

The alerts were right and on time, in their own channel, repeated every hour. Nothing made a phone
ring: `#alerts-critical` is a Slack channel like the others, and next to it warnings have been firing
for days (`SloIngestBudgetExhausted`, `SloApiBudgetExhausted`, `ThirdPartyUpgradesPending`) and taught
that HomePi alerts can wait. A critical alert that interrupts nobody is a log line. This is the gap to
close, more than the radio.

## What went wrong in the repair

- Each step was decided in advance instead of from the state just read. The module reload (19:02)
  assumed a driver hang and detached a key that was still present; the hostapd restart (19:13:54) was
  part of a prepared command and threw out stations that had just come back. Rule since: read the
  state, then act on that state only, one action at a time.
- `hostapd_cli` could not be used: hostapd had no control socket, so "AP enabled with zero clients"
  could only be inferred. v1.93.0 adds the socket.
- dmesg was full of `NFT-DROP-INPUT` lines for LAN broadcasts, and the USB errors had to be filtered
  out of it. v1.93.0 drops LAN broadcast and multicast without logging (same verdict as before).

## Actions

| # | Action | Status |
|---|---|---|
| 1 | Access point on the built-in radio, stable name `iot0` from the MAC (`10-iot0.link`): changing the radio is one line | v1.93.0 |
| 2 | hostapd control socket; runbook for changing the radio | v1.93.0 |
| 3 | LAN broadcast/multicast dropped without a log line | v1.93.0 |
| 4 | Prove `ap_isolate=1` on the new radio: a client on `Pi-IoT` must not reach a sensor | at the v1.93.0 apply |
| 5 | `#alerts-critical`: phone notifications for every message, sound on, outside do-not-disturb | operator |
| 6 | A second path for critical alerts that rings a phone, independent of Slack | open |
| 7 | Replace the radio: USB key with an in-tree MediaTek driver (MT7612U or MT7610U) and 技適 | open |
| 8 | Watchdog: access point up with zero stations for 10 minutes resets the radio once and alerts | v1.94.1, on the data instead of the stations: three devices silent together (docs/incidents/2026-12-14-iot-ap-silent.md) |
| 9 | The permanent warnings (two exhausted SLO budgets, pending third-party upgrades): resolve or accept them in writing, so that the warning channel means something again | open |
