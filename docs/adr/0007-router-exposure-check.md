# ADR 0007: ask the router what it exposes, every hour, instead of scanning from outside

Status: accepted, 2026-12-09.

## Context

The claim "nothing on this platform listens on the Internet" rested on configuration: no port
forwarding set by hand, nftables limiting every service to the LAN, NetBird or the IoT network. The
review of 2026-12-09 (`docs/security/2026-12-09-external-exposure.md`) showed why that is not enough:
the router had UPnP and NAT-PMP on, and clients had opened five mappings on their own, two of them
reachable from the Internet. An external scan of the 1000 usual ports had found nothing, because it
did not know which ports to try.

## Decision

1. UPnP and NAT-PMP are off on the router. NetBird and Syncthing work without them (hole punching,
   relays). Removing the mechanism beats watching it.
2. `homepi-exposure-check` runs hourly on the Pi and asks the router directly: unicast SSDP, the HTTP
   description, TCP 1900 (three independent signs of UPnP), a NAT-PMP request, the list of mappings
   when UPnP answers, and the Pi's global IPv6 addresses. Every probe is unicast to the gateway, so the
   replies are conntrack replies and no firewall rule is opened.
3. Alerts: `RouterUpnpEnabled` (UPnP or NAT-PMP back, after a reset or a firmware update),
   `RouterPortMappings` (critical), `PiGlobalIPv6` (the Pi reachable without the router),
   `ExposureCheckStale`. The offline test proves each sign against a fake router.

## Consequences

- A router reset or a new device asking for a port is seen within about an hour.
- A port forwarded by hand in the router's interface is not visible to UPnP. It is covered by the
  yearly external scan, and by the fact that only Louis administers the router.
- Rejected: a daily scan from AWS (needs the changing public address, scans the usual ports only:
  exactly what missed the mappings); opening the firewall to multicast discovery replies (a rule for a
  check, when unicast probes need none).
