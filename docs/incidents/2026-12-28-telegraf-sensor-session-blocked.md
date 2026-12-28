# Incident 2026-12-28: sensor data not stored, devices and NILM healthy

## Summary

From 00:45 JST on 2026-12-28, InfluxDB stored no reading of the five environment sensors. The devices were
connected and publishing, the NILM was stored, no alert fired. The owner saw it on the dashboard in the afternoon.
A corrected Telegraf filter, applied by hand the same day, brought the data back; v1.98.2 puts it in the repository.

Impact: readings published after about 02:33, when the broker's queue was full, until the fix are lost.
Those published between 00:45 and 02:33 were queued by the broker.

## Timeline (JST)

| Time | Event |
|---|---|
| 11-24 11:07 | `esp32-819ff7b8` boots and builds its last will, with the time of the boot in `ts` |
| 12-25 04:30 | First write refused by InfluxDB in the journal read (since 12-24): a `status` point past the 30-day retention |
| 12-28 00:45:33 | 24th refused write; last sensor point stored at 00:45:32 |
| 12-28 02:33:03 | Mosquitto: "Outgoing messages are being dropped for client telegraf-sensors" |
| 12-28, about 17:00 | Diagnosis: sensor points stop at 00:45, NILM points are current |

## Causes

1. **The last will carries the time of the boot.** The broker publishes it at every abrupt disconnection.
   After 30 days of uptime its `ts` is outside the retention of `iot-hot`.
2. **A refused write is never acknowledged.** The `telegraf-sensors` session is persistent, QoS 1: Telegraf
   acknowledges a message only once its write is accepted. At 100 unacknowledged messages
   (`max_inflight_messages`) the broker stops sending, then queues, then drops. The limit being reached is
   deduced from the configuration, the refused writes and the broker log, not read from a counter.
3. **The alerts saw nothing.** `DeviceSilent` reads the API's own subscription; `InfluxWritesStopped` counts
   every Telegraf write, and the NILM alone keeps it above zero. The refusals were too rare for
   `InfluxWritesRejected` (10 minutes in a row).

The behaviour of the broker (100 delivered, then dropped; the queue given back at the next connection) was
reproduced on mosquitto 2.0.18.

## Actions

| Action | State |
|---|---|
| Drop an `iot_sensors` point older than 29 days before the write | v1.98.2 |
| Device detail chart: points at their own time, gaps visible | v1.98.2 |
| Alert on the age of the last stored point, per sensor | open |
| Dashboard: say when the data shown is no longer refreshed | open |
| Firmware: last will without a fixed `ts` | open (homepi-firmware, staged OTA) |
| `esp32-819ff7b8`: 21 of the 24 refusals, so frequent disconnections: Wi-Fi or power | open |
