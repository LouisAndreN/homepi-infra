# Runbook: IoT Wi-Fi radio, driver and kernel updates

The IoT access point is `iot0` (v1.93.0): a stable name that `/etc/systemd/network/10-iot0.link`
gives to the radio whose MAC it lists. hostapd, systemd-networkd (`20-wlx.network`, 192.168.200.1/24),
nftables, node_exporter and the checks only know `iot0`.

| Since | Radio | Driver |
|---|---|---|
| 2026-12-10 | Raspberry Pi 5 built-in Wi-Fi, 2c:cf:67:43:a0:2f | `brcmfmac`, in-tree |
| until 2026-12-10 | Realtek RTL88x2BU USB key (0bda:b812), 00:13:ef:f2:70:90 | `88x2bu`, out-of-tree (DKMS) |

The USB key froze on 2026-12-10 and then stopped answering on USB
(`docs/incidents/2026-12-10-iot-ap-silent.md`). The built-in radio is a stopgap: its access point mode
accepts few clients. The planned radio is a USB key with an in-tree MediaTek driver (mt76: MT7612U or
MT7610U) and the Japanese radio certification (技適).

## Changing the radio

1. Read the new radio's permanent MAC: `ethtool -P <ifname>` (or `ip link` before the rename).
2. Change `PermanentMACAddress=` in `ansible/roles/network/files/10-iot0.link`, install the file on the
   Pi (`sudo install -m 0644 ... /etc/systemd/network/10-iot0.link`), reboot.
3. Check: `ip -br link show iot0`, `sudo hostapd_cli -i iot0 status` (state=ENABLED),
   `sudo iw dev iot0 station dump | grep -c ^Station` (the 7 devices within 5 minutes).
4. Release the repository change; the network role then finds no drift.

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
