# Router exposure

`homepi-exposure-check` (hourly, ADR 0007). Run it now and read the result:

```bash
ssh homepi 'sudo systemctl start homepi-exposure-check.service; journalctl -u homepi-exposure-check.service -n 1 --no-pager -o cat'
```

Expected: `UPnP off, NAT-PMP off, 0 mapping(s), 0 global IPv6 address(es)`.

| Alert | Action |
|---|---|
| `RouterUpnpEnabled` | Router interface, Advanced, NAT Forwarding, UPnP: off. Reboot the router if mappings stay listed. Run the check again |
| `RouterPortMappings` | Same as above. Then find which device asked: `upnpc -u http://<gateway>:1900/<path>/rootDesc.xml -l` names the LAN address and the client |
| `PiGlobalIPv6` | `ip -6 addr show scope global`. Either keep it and check `table inet` in nftables covers it, or turn off router advertisements on eth0 (netplan `accept-ra: false`) |
| `ExposureCheckStale` | `systemctl list-timers homepi-exposure-check.timer`, `journalctl -u homepi-exposure-check.service` |

Drill (once, and after changing the check): turn UPnP on in the router for 20 minutes. The check must
report `UPnP on` and `RouterUpnpEnabled` must fire; turn it off again and both clear.
