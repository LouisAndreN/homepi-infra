# ADR 0008: the Pi runs a Wi-Fi or a wired IoT access point, and switching is a MAC and a reboot

Status: accepted, 2026-12-16.

## Context

The IoT access point failed three times in eight days without saying so (2026-12-06 and 12-10 on a
Realtek USB key, 12-14 on the built-in radio; docs/incidents/). A GL.iNet Opal (GL-SFT1200) was bought as
a spare and prepared on 2026-12-16 (docs/runbooks/wifi-driver.md): in Access Point mode it bridges
`Pi-IoT` onto a cable, so the Pi would see an Ethernet `iot0` behind a USB adapter.

The Pi assumed a Wi-Fi `iot0` in several places: hostapd always started (and would fail on Ethernet),
dnsmasq requires hostapd, the network role required hostapd running, `homepi-wifi-check` and
`IotAccessPointDown` counted Wi-Fi stations (zero on Ethernet: a false critical alert), the kernel trial
waited for hostapd and stations (it would have rolled back every new kernel), the controlled reboot and
the restore expected hostapd active, and networkd set the address only on a carrier (an Opal slower to
boot than the Pi would have left mosquitto and dnsmasq without their address). Written as a switch
release, all of this would have been designed and tested the day the radio fails.

## Decision

1. The Pi supports both kinds now, chosen by the kernel: `/sys/class/net/iot0/phy80211` exists only on a
   Wi-Fi radio. hostapd has `ConditionPathExists` on it (a skipped unit is not a failed one, dnsmasq and
   mosquitto still start); the network role, the checks, the alerts, the kernel trial, the controlled
   reboot, the restore and the watchdog read the same path.
2. Two networkd files match `iot0` by type: `20-wlx.network` (wlan, unchanged) and
   `20-iot0-wired.network` (ether: address without carrier, kept on carrier loss).
3. The Opal is a bridge only: reserved at 192.168.200.2 (dhcp-host), no egress at all, and on the Pi
   nothing but DHCP, DNS and NTP (nftables). Its admin is reached through an SSH tunnel via the Pi and
   restricted to the Pi's address on the Opal.
4. The switch stays a manual, physical operation: the driver in `10-iot0.link` (its MAC until v1.105.0), a controlled reboot, the
   checks of the runbook, then the release of the file. It is not automated: it happens rarely, needs
   the Opal powered and cabled, and changes the path of every device.

## Consequences

- Switching takes about 30 minutes and no new code; switching back is the saved file and a reboot.
- On the wired access point the Pi cannot restart anything: the watchdog gives up at once and the
  operator power-cycles the Opal. `IotAccessPointDown` watches the link and the Opal's answer, and
  `IotNoTelemetry` still watches the data.
- The Opal shares the devices' segment, which the Pi does not filter: its management is protected by its
  own rule and firmware, not by nftables (known limit). Its base (OpenWrt 18.06, kernel 4.14) is kept
  only as a spare, powered off.
- Rejected: a switch release written on the day of the failure (untested code under pressure); hostapd
  masked by hand at the switch (a manual step the precheck would call drift); a second SSID on the Opal
  for testing (the devices' firmware knows one network).
