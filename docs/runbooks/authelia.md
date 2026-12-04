# Authelia

Package `authelia` (4.39.19), unit from the package, listens on 127.0.0.1:9091 behind nginx
(`auth_request`). Default policy deny, one rule: `homepi.internal` two_factor.

## Secrets: which copy is real (measured 2026-11-08)

Three different values existed for each secret (JWT, session, storage encryption key):
`configuration.yml`, `/etc/authelia/secrets.txt` and `/var/lib/secrets/authelia.env`. Authelia
uses the environment (`AUTHELIA_*` variables override the file). `authelia storage encryption
check` returned SUCCESS with `authelia.env` and FAILURE with the `configuration.yml` value only:
restoring `/etc/authelia` without `authelia.env` would leave the database unreadable and force
every user to enroll 2FA again.

## Managed (v0.1.76, adoption without change)

- `/var/lib/secrets/authelia.env` (root 0600) and `/etc/authelia/users_database.yml`
  (authelia 0640) from `ansible/secrets/authelia.sops.yaml`, byte-identical to the adopted files.
- Drop-in `authelia.service.d/secrets.conf` (`EnvironmentFile=`).

## Managed (v0.1.77)

- `/etc/authelia/configuration.yml` from the repository, with no secret inside (generated on the
  Pi from the live file minus the three secret lines, checked equal after parsing). The three
  secrets come only from `authelia.env`, so a restored `/etc/authelia` can no longer bring back a
  wrong storage key.
- New random JWT and session secrets (64 characters); the storage key is unchanged (it sits next
  to the database and in the same backups, rotating it would not reduce exposure).
- A change restarts Authelia, then the role checks `/api/health` and `authelia storage encryption
  check`; on failure the previous files (`/var/backups/authelia`, root 0700) are restored.
- Retired to `/root/homepi-removed/authelia` and checked absent by `hardening`: `secrets.txt`,
  `docker-compose.yml`, `config/` (unused second users file), `configuration.yml.dpkg-old`,
  `/var/lib/authelia/db.sqlite3.bak`.

## Passkey login (v1.76.0)

`webauthn.enable_passkey_login: true`: on a device with a passkey the login page offers "Sign in with a passkey";
the Android fingerprint prompt replaces the username and the TOTP code, then the password is asked (the rule is
two_factor and a passkey is one factor). Password + TOTP still work everywhere.

Register a passkey (once per device, from that device): https://auth.homepi.internal/authelia/settings, Two-Factor
Authentication, WebAuthn credentials, Add. Authelia first asks for a one-time code to confirm the identity; the
notifier is the filesystem, so the code is on the Pi:

    sudo tail -n 20 /var/lib/authelia/notification.txt

Use Google Password Manager as the passkey provider on Android, not Bitwarden. Authelia marks a credential
discoverable only from the `credProps` extension the provider returns (`internal/webauthn/util.go`), and
`discoverability: 'required'` does not change that. Bitwarden on Android does not return `credProps`: its
passkey is stored with `discoverable 0` and the passkey login, which only loads discoverable credentials,
answers "Unable to find the credential for the returned credential ID" (2026-12-04, checked on v4.39.28).
Google Password Manager returns it (`discoverable 1`). The other way, `experimental_enable_passkey_upgrade`,
is unsupported and announced for removal: not used. A tablet without a fingerprint reader uses its screen
lock (pattern, PIN) through the same Google provider.

Check what Authelia registered (as the authelia user, secrets never printed):

    sudo systemd-run --quiet --wait --pipe --collect -p User=authelia -p Group=authelia \
      -p EnvironmentFile=/var/lib/secrets/authelia.env \
      /usr/bin/authelia storage user webauthn list --config /etc/authelia/configuration.yml

The passkey login has no username, so it only finds credentials stored as discoverable. Until v1.82.0
`discoverability` was `preferred`: a Bitwarden passkey registered on 2026-12-04 was stored with
`discoverable 0` and every login failed with "Unable to find the credential for the returned credential ID"
(journal of `authelia`). It is now `required`. A credential registered before must be deleted (in the
settings above, and in the password manager) and registered again. The AAGUID column of
`webauthn_credentials` tells which manager created a credential (Bitwarden `d548826e-79b4-db40-a3d8-11116f7e8349`,
Google Password Manager `ea9b8d66-4d01-1d21-3ce4-b6b48cb575d4`).

Not enabled on purpose: `experimental_enable_passkey_uv_two_factors` (the passkey alone satisfying two_factor);
Authelia announces it will refuse to start with it in a future version.

## Notes

- Notifier: filesystem, `/var/lib/authelia/notification.txt` (0600). 2FA enrollment and reset
  links are written there in clear.
