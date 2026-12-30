# Runbook: IoT Wi-Fi radio, driver and kernel updates

The IoT access point is `iot0` (v1.93.0): a stable name that `/etc/systemd/network/10-iot0.link`
gives to the interface whose driver it lists (by MAC until v1.105.0). hostapd, systemd-networkd (`20-wlx.network`, 192.168.200.1/24),
nftables, node_exporter and the checks only know `iot0`.

| Since | Radio | Driver |
|---|---|---|
| 2026-12-10 | Raspberry Pi 5 built-in Wi-Fi | `brcmfmac`, in-tree |
| until 2026-12-10 | Realtek RTL88x2BU USB key (0bda:b812) | `88x2bu`, out-of-tree (DKMS) |

The USB key froze on 2026-12-10 and then stopped answering on USB
(`docs/incidents/2026-12-10-iot-ap-silent.md`). The built-in radio is a stopgap: its access point mode
accepts few clients. The planned radio is a USB key with an in-tree MediaTek driver (mt76: MT7612U or
MT7610U) and the Japanese radio certification (技適).

## Changing the radio

1. Read the new radio's driver: `ethtool -i <ifname> | grep ^driver`. No other interface may use it.
2. Change `Driver=` in `ansible/roles/network/files/10-iot0.link`, install the file on the
   Pi (`sudo install -m 0644 ... /etc/systemd/network/10-iot0.link`), reboot.
3. Check: `ip -br link show iot0`, `sudo hostapd_cli -i iot0 status` (state=ENABLED),
   `sudo iw dev iot0 station dump | grep -c ^Station` (the 7 devices within 5 minutes).
   With `MACAddressPolicy=random`, `cat /sys/class/net/iot0/addr_assign_type` is 3 (address set by udev),
   not 0 (permanent).
4. Release the repository change; the network role then finds no drift.

## Watchdog (v1.94.1)

Three outages had the same shape: hostapd active, stations listed, no telemetry
(docs/incidents/2026-12-14-iot-ap-silent.md). `homepi-iot-watchdog` runs every minute:

1. Power save off on `iot0`: `brcmfmac` turns it on at each boot, in AP mode too. For up to two minutes
   after a boot (the timer's first run) it is still on.
2. Three devices or more silent for 10 minutes (the same `last_seen` as DeviceSilent), mosquitto active,
   the Pi up for 15 minutes: step 1 restarts hostapd. Still silent 10 minutes later: step 2 reloads the
   radio's driver if it is in-tree (with its holder modules), then hostapd and mosquitto. Still silent
   10 minutes later: step 3, it gives up (`IotWatchdogGaveUp`, critical). It never reboots.
3. Fewer than three silent devices: back to idle (`recovered` in its log).

    journalctl -t homepi-iot-watchdog -n 20
    cat /var/lib/homepi/iot-watchdog.state
    cat /var/lib/node_exporter/textfile_collector/homepi_iot_watchdog.prom

After a give-up: read `dmesg | grep -iE 'brcmf|usb|mmc'` and `sudo hostapd_cli -i iot0 all_sta` first,
then a controlled reboot (docs/runbooks/reboot.md), or the spare access point below. Never a power cut.
Each watchdog action is an outage: record it in docs/incidents/.

## Spare access point (GL.iNet Opal, GL-SFT1200)

Bought on 2026-12-10, kept configured and powered off. It is used if the built-in radio fails again with
power save off (decision on 2026-12-29), or if range or the number of clients requires it. The switch
replaces hostapd by a wired access point: the Opal bridges `Pi-IoT` onto a USB Ethernet adapter (Buffalo
LUA4-U3-AGTE-BK) that becomes `iot0`; the Pi stays router, firewall and DHCP server. Since v1.95.0
the Pi runs either kind of access point without a release: hostapd starts only on a Wi-Fi `iot0`,
`20-iot0-wired.network` configures an Ethernet `iot0`, the checks and alerts follow the kind in use, and
the Opal has a reserved address (192.168.200.2) with no Internet and nothing but DHCP, DNS and NTP on
the Pi (nftables). The switch is the driver in `10-iot0.link` and a reboot (below).

Preparation, from the laptop on a LAN port of the Opal (192.168.8.1), never on the IoT network:

1. Admin password: long, in the password manager.
2. Firmware 4.3.19 or newer (GL.iNet advisory of 2024-10-14: 4.3.18 and earlier have remote code
   execution flaws), and the newest one on the official download page. Note the version here.
3. Off: GoodCloud, remote access, DDNS, AdGuard, VPN, guest Wi-Fi, 5 GHz Wi-Fi.
4. 2.4 GHz: SSID `Pi-IoT`, WPA2-PSK (AES), the current passphrase typed by hand, channel 6, 20 MHz,
   country JP, AP isolation on. Wi-Fi left on, the Opal stored **powered off**: two `Pi-IoT` access
   points at once would let the devices join an Opal that is not connected to the Pi.
5. SSH off if it is not used.
6. Network mode: Access Point, last. Its address then comes from the Pi's DHCP (reserved:
   192.168.200.2); admin through `ssh -L 8443:192.168.200.2:443 homepi`. A 4-second press on reset
   returns it to router mode.

### Switching to the spare (about 30 minutes, physical access)

1. Buffalo adapter in a USB 3 port of the Pi. Its driver (the interface that appeared):
   `for d in /sys/class/net/*; do echo "${d##*/} $(ethtool -i "${d##*/}" 2>/dev/null | grep ^driver)"; done`
2. Keep a copy, then point `iot0` at the adapter (replace DRIVER with the value read in step 1):

       sudo cp /etc/systemd/network/10-iot0.link /root/10-iot0.link.wifi
       sudo sed -i 's/^Driver=.*/Driver=DRIVER/' /etc/systemd/network/10-iot0.link
       grep ^Driver= /etc/systemd/network/10-iot0.link

3. Opal: WAN port to the adapter, powered on.
4. Controlled reboot from the laptop: `scripts/homepi-controlled-reboot` (its checks expect no hostapd
   when `iot0` is wired). The built-in radio comes back as `wlan0`, unconfigured.
5. Checks on the Pi: `networkctl status iot0` names `20-iot0-wired.network` and 192.168.200.1;
   `journalctl -u dnsmasq -b | grep -i dhcp` shows the Opal's request (no request within a minute: move
   the cable to a LAN port of the Opal) and then the devices'; if the Opal asks with a MAC outside the
   GL.iNet prefix 94:83:c4, change `dhcp-host` in `dnsmasq.conf` (by hand, then in the release of step 8); `ping -c 3
   192.168.200.2`; `ss -tnH state established '( sport = :8883 )' | wc -l` back to the device count.
6. The Opal's admin, through the Pi only: `ssh -L 8443:192.168.200.2:443 homepi`, then
   https://127.0.0.1:8443 on the laptop. In Advanced settings (LuCI), the web admin and SSH accept
   192.168.200.1 only, so that a device on `Pi-IoT` cannot reach them. Test from the laptop on a LAN port
   of the Opal (a wired client of the same segment): the admin must not answer, and no device either.
7. The watchdog cannot restart a wired access point: it gives up at once (`IotWatchdogGaveUp`) and the
   fix is to power-cycle the Opal. `IotAccessPointDown` now watches the link and the Opal's answer.
8. Release the new `10-iot0.link` (driver and the comment listing the radios) the same day: until then the
   network role reports drift and the precheck refuses every tag.

Back to the built-in radio: `sudo cp /root/10-iot0.link.wifi /etc/systemd/network/10-iot0.link`, the
Opal powered off, a controlled reboot, then the release of the file.

Prepared on 2026-12-16 (firmware 4.8.5, OpenWrt 18.06 base, kernel 4.14.90). What the preparation
taught:
- The GL.iNet Wi-Fi page did not save (SSID, channel, bandwidth and key stayed at the factory values
  after Apply). Set the Wi-Fi over SSH instead, and check with `uci show wireless`:

      uci set wireless.default_radio0.ssid='Pi-IoT'
      uci set wireless.radio0.channel='6'
      uci set wireless.radio0.htmode='HT20'
      uci set wireless.default_radio0.isolate='1'
      uci set wireless.radio1.disabled='1'        # 5 GHz radio off (the devices are 2.4 GHz only)
      uci commit wireless && wifi reload
      # the key, typed without echo and never in a command line (uci batch reads stdin)
      stty -echo; printf 'Pi-IoT passphrase: '; read -r k; stty echo; echo
      printf "set wireless.default_radio0.key='%s'\ncommit wireless\n" "$k" | uci batch; unset k

- The key is checked against SOPS by its SHA-256, never displayed: on the Opal
  `printf '%s' "$(uci -q get wireless.default_radio0.key)" | sha256sum`, on the laptop (after `agekey`)
  `printf '%s' "$(sops -d --extract '["hostapd_wpa_passphrase"]' ansible/secrets/network.sops.yaml)" | sha256sum`.
  The two must match. Do not keep or share the digest: it allows offline guessing.
- Country JP was already set on both radios; guest networks were off by default.
- Its SSH server (dropbear) offers only ssh-rsa: `ssh -o HostKeyAlgorithms=+ssh-rsa -o
  PubkeyAcceptedAlgorithms=+ssh-rsa root@<address>`, for that connection only. SSH is turned off again
  in SECURITY -> Management Control -> Local Access Control before storage.
- The Opal had no Internet through the home router ("connected, but the Internet can't be accessed"):
  not needed, the firmware was current. A firmware update is a local upgrade (SYSTEM -> Upgrade ->
  Local Upgrade) from a file downloaded on the laptop and checked against its published SHA-256.
- MAC addresses: on the labels of the two devices, not here (public repository). At the switch, the
  dnsmasq log shows the address the Opal asks a lease with.
- Upstream port: the GL.iNet documentation does not name it for Access Point mode. At the switch, cable
  the Opal's WAN port to the adapter; if no DHCP request from the Opal shows in
  `journalctl -u dnsmasq -f` within a minute, move the cable to a LAN port.
- The base (OpenWrt 18.06, kernel 4.14, an end-of-life branch) is GL.iNet's alone for this chip: one
  more reason to keep the Opal a spare, powered off, with no Internet access.

Known limit: a device on `Pi-IoT` shares the Opal's segment, which the Pi does not filter; the LuCI rule and the
firmware are what protect the Opal's management. GL.iNet alone maintains its firmware for this chip
(Siflower): check its advisories every quarter, and plan a replacement when updates stop.

The rest of this page is about the Realtek key and its DKMS driver, kept for history.

## Incident 2026-11-09..11

Ubuntu backported a cfg80211 API change (set_monitor_channel takes a net_device) into 6.8.0-1068.
The driver at fecac34 chose its signature from the kernel version and failed to build; the kernel
postinst failed, dpkg stayed half-configured and unattended upgrades failed every day (5 security
updates blocked). flash-kernel never copied 1068, so a reboot was still safe, by accident.
Fixed by moving the source to 418d71c, building for 1068, `dpkg --configure -a`, then a tryboot trial.

## Checks and alerts

`homepi-wifi-check` (every 15 min) and `boot_chain.yml`: WifiDriverMissingForNextBoot,
IotAccessPointDown, WifiDriverMissingForInstalledKernel, AptUpgradesFailing,
AptUpgradesNotRunning, WifiCheckStale.
`homepi-iot-watchdog` (every minute) and `iot_watchdog.yml`: IotNoTelemetry (critical: three devices
or more silent together), IotWatchdogActed, IotWatchdogGaveUp (critical), IotWatchdogStale, IotPowerSaveOn.

## Trying a new kernel

    sudo homepi-kernel-trial stage 6.8.0-NNNN-raspi   # refuses a kernel without the 88x2bu module
    sudo homepi-kernel-trial reboot                   # waits for apt and dpkg, reboots once with tryboot
    sudo homepi-kernel-trial status

Pass (hostapd active, stations back within 10 minutes): the kernel becomes the default. Fail: plain
reboot into the previous kernel. No SSH after 15 minutes: power-cycle the Pi, the normal boot returns.

## Driver build fails for a new kernel

    sudo dkms status rtl88x2bu
    grep -E 'error:' /var/lib/dkms/rtl88x2bu/5.13.1/build/make.log
    # move the source to a newer upstream commit, then:
    sudo dkms build -m rtl88x2bu -v 5.13.1 -k <kernel> --force && sudo dkms install -m rtl88x2bu -v 5.13.1 -k <kernel> --force
    sudo dpkg --configure -a
