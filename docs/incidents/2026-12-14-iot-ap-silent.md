# Incident 2026-12-14: IoT access point silent on the built-in radio

## Summary

Four days after the move to the Raspberry Pi 5 built-in radio (v1.93.0, 2026-12-10), the seven devices
stopped sending telemetry again. The operator noticed it, not an alert. The Pi lost power at about 19:12
(the journal ends without a shutdown sequence); after the boot at 19:17 all seven stations associated,
took a DHCP lease and connected to the broker within 40 seconds.

This is the third outage of the same shape (2026-12-06 and 2026-12-10 on the Realtek USB key, 2026-12-14
on the built-in radio): the access point looks up and nothing says it is not.

## What the previous boot shows

- hostapd logged no disassociation between 2026-12-10 21:00 and the power cut: the 25 drops of that boot
  are all in the first 13 minutes after the switch to the built-in radio. For hostapd the stations were
  still associated.
- The kernel logged nothing from `brcmfmac` after the interface came up, and no under-voltage
  (`throttled=0x0`, `max_current` 5000 since the official 27 W supply).
- The boot ended without a shutdown sequence (last line 19:12:04, next boot 19:17:01): a power cut. A
  power cut can corrupt InfluxDB or Loki writes in progress; `sudo reboot` is the safe recovery.
- `brcmfmac: brcmf_cfg80211_set_power_mgmt: power save enabled` at every boot: the driver turns power
  save on for the interface, in access point mode too. `iw dev iot0 get power_save` read `on` after the
  reboot.

## Root cause

Not proven. The main suspect is power save on the BCM4345 in access point mode: it was on during the
whole boot, and the outage fits a radio that stops receiving without an error. The start time of the
outage was not read before this report; it is in the broker log (`/var/log/mosquitto/mosquitto.log*`,
client timeouts) and in Prometheus (`homepi_device_last_seen_timestamp_seconds`).

## Why it was not detected

`IotAccessPointDown` fires on `homepi_wifi_hostapd_active == 0 or homepi_wifi_ap_stations == 0`. A frozen
radio keeps hostapd active and its station list full, so the critical alert cannot fire. Only the
`DeviceSilent` warnings could, one per device, in a channel where warnings had been firing for days
(action 9 of docs/incidents/2026-12-10-iot-ap-silent.md). The alerts watched the radio's state, not the
data it carries.

## Actions

| # | Action | Status |
|---|---|---|
| 1 | Power save off on `iot0` by hand (`iw dev iot0 set power_save off`) | 2026-12-14, until the next boot |
| 2 | `homepi-iot-watchdog`, every minute: power save off; three devices or more silent for 10 minutes, mosquitto active: restart hostapd, then reload the in-tree driver, then give up and alert | v1.94.1 |
| 3 | `IotNoTelemetry` (critical): three devices or more silent together for 5 minutes, whatever the radio says; inhibits the per-device `DeviceSilent` and the fast ingest burn | v1.94.1 |
| 4 | `IotWatchdogActed`, `IotWatchdogGaveUp` (critical), `IotWatchdogStale`, `IotPowerSaveOn` | v1.94.1 |
| 5 | Two weeks on the built-in radio with power save off, then decide: stay, or switch to the spare access point (GL.iNet Opal, prepared 2026-12-16; the Pi supports it since v1.95.0, ADR 0008) | until 2026-12-29 |
| 6 | Read the outage start time from the broker log and Prometheus, and add it here | open |
| 7 | A critical alert that rings a phone (action 6 of 2026-12-10) | open |
