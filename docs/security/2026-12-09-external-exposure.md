# External exposure review, 2026-12-09

What the Internet can reach, checked from outside and from the router's own table. Addresses and the
reverse name of the line are omitted on purpose.

## Method and results

| Check | From | Result |
|---|---|---|
| Global IPv6 on the Pi (`ip -6 addr show scope global`) | Pi | none: reachable only through the router |
| Listening sockets on all interfaces (`ss -tuln`) | Pi | 22, 80, 443 TCP; 51820, 67, 123 UDP: all limited by nftables to the LAN, NetBird or the IoT network, except WireGuard |
| TCP, 1000 usual ports (`nmap -Pn --top-ports 1000`) | phone on 4G | all filtered |
| UDP 53, 123, 1900, 5351, 51820 (`nmap -sU`) | laptop on the phone's hotspot | no answer to DNS or SSDP probes |
| Router port mappings (`upnpc -u <description> -l`) | Pi | **5 mappings**: UDP 48962 to the Pi's WireGuard (NetBird, NAT-PMP); TCP and UDP 11117 and 54291 to Syncthing on a LAN PC |
| The two TCP mappings (`nmap -Pn -p 11117,54291`) | phone on 4G | **open** |

## What went wrong in the method

- **Two scans first ran from home** (latency 2 and 5 ms). The router answered its own public address
  from the LAN side (hairpin NAT) and showed DNS and UPnP "open". A scan proves nothing until its
  vantage point is proven: check the latency, and that `curl ifconfig.me` differs from the target.
- **The clean external scan was wrong.** It tried the 1000 usual ports; the mappings were on 11117 and
  54291. Only the router's table told which ports to try.
- **The first UPnP query was blind.** `upnpc -l` discovers the router by multicast; the Pi's firewall
  (input policy drop) dropped the unicast replies, and it reported "No IGD found". tcpdump showed the
  replies arriving and the firewall log counted the drops.

## Actions

1. UPnP (and with it NAT-PMP) turned off on the router. The router then lists no mapping and NetBird
   still connects (hole punching or relay). Syncthing keeps syncing through its relays.
2. `homepi-exposure-check`, hourly (ADR 0007): UPnP and NAT-PMP presence, mappings, global IPv6.
   Alerts `RouterUpnpEnabled`, `RouterPortMappings`, `PiGlobalIPv6`, `ExposureCheckStale`.
3. To redo once a year and after any router change: the TCP scan from 4G, and a scan of any port the
   check ever reported.

## Drill (2026-12-09)

The alert path was proven, not assumed: UPnP turned back on at the router, `RouterUpnpEnabled` reached
Slack at the next hourly check (19:15), then UPnP turned off again and the check back to off.
