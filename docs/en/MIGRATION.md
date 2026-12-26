# Migration and Upgrade Guide

English | [简体中文](../zh-CN/MIGRATION.md)

NowhereDash is a Portal-only dashboard for Nowhere managed through OpenCtrl. Legacy dashboard data that describes NodePass tunnels, client/server instances, or service assembly records is not compatible with the NowhereDash schema.

## Nowhere 3.6.2 / OpenCtrl 2.2.1

NowhereDash supports the latest 3.6.x release, **3.6.2**, with OpenCtrl **2.2.1**. Installation continues directly without compatibility prechecks, while retaining backup, API health checks, and rollback.

- Portal forms, entities, API requests, URL parsing, SSE synchronization, subscriptions, and Vector exports now include `grade=core|full` and `cipher=aes|chacha`. The defaults are `morph=1&grade=core&cipher=aes`. Explicit choices are preserved; disabled Morph emits only `morph=0`, without grade or cipher. Invalid grade/cipher values are rejected even when masking is disabled, matching the runtime.
- Generated share links explicitly include `net`, `morph`, and, when enabled, `grade` and `cipher`, following the 3.6.2 configuration specification. Client-import wrappers preserve these parameters.
- Portal backup format **6** includes grade/cipher. Formats 2–5 remain readable; absent fields use current runtime defaults. No keys or stored profiles are silently replaced.
- The 3.6 UDP Socket Extension carries destination/source addresses within each datagram, allowing one SOCKS5 UDP association to reach multiple destinations. The UDP format differs from 3.5.x, including Portal–Egress forwarding. Datagram traffic counters include address bytes as well as payload, so do not subtract address overhead from telemetry accounting.
- 3.6.1 restores per-flow Direct UDP endpoint caching; 3.6.2 fixes GRO tails, TLS UDP flushing, QUIC draining/flow cleanup, malformed addressed datagrams, Linux accept handling, and CLI shutdown. These require no extra dashboard parameters.
- OpenCtrl remains 2.2.1. Its API and cumulative IPC telemetry fields are unchanged; log parsing is not used for traffic accounting.

```bash
sudo nowhere-ctl update --openctrl-version v2.2.1 --nowhere-version v3.6.2
```

Windows: `install.ps1 update nowhere -OpenCtrlVersion v2.2.1 -NowhereVersion v3.6.2 -Yes`.

Sources: [3.6.0](https://github.com/NodePassProject/Nowhere/releases/tag/v3.6.0), [3.6.1](https://github.com/NodePassProject/Nowhere/releases/tag/v3.6.1), [3.6.2](https://github.com/NodePassProject/Nowhere/releases/tag/v3.6.2), [configuration](https://github.com/NodePassProject/Nowhere/blob/v3.6.2/docs/configuration.md).

## Historical: Nowhere 3.3.0 / OpenCtrl 2.2.1

The latest verified pair is Nowhere **3.3.0** and OpenCtrl **2.2.1**. The installer upgrades both components directly to their latest stable releases by default, without legacy-instance or version-pair compatibility gates. Backups, API health checks, and failure rollback remain enabled. Existing 3.x Shared Keys and supported service URL parameters remain valid; no new database fields or backup version are required beyond the NW3 adaptation below. The telemetry IPC contract is unchanged.

- **TLS Egress:** `out=egress` now accepts Egress on any enabled TCP/TLS or UDP/QUIC listener. A TCP-only Portal is valid. Source bindings (`dial`, `dial4`, `dial6`, including explicit `auto`) remain forbidden in this mode. Upgrade both Portal and Egress to 3.3+ before using TLS Egress, and select the Egress carrier explicitly: `egress://KEY@relay.example/tcp:2000`. A compact Egress endpoint `HOST:PORT` still selects QUIC.
- **Multiple exits:** the runtime selects registered TLS/QUIC Egress connections through a unified FIFO registry. Hydra maintains a TLS standby pool; this is not a new Portal URL option. Missing exits wait within the Flow setup deadline. There is no carrier fallback, Flow migration, or automatic retry after selection.
- **Morph TCP compatibility:** upgrade native Vector to 3.1+ (or third-party clients with Authenticated Prelude support) **before** upgrading Portal to 3.2+. Portal 3.2+ rejects the old unauthenticated Prelude. Shared Keys, `morph=0|1`, ALPN `nw3`, and existing share links are unchanged.
- **Morph UDP Prelude:** 3.3 sends one additional 12-byte datagram per Morph-enabled client socket before QUIC traffic. `NOW_MORPH_UDP_PRELUDE=fade|full8|low7` defaults to `fade`. TCP Prelude remains separately configured by `NOW_MORPH_TCP_PRELUDE`.
- **Runtime settings:** the default handshake timeout is derived from the Shared Key (3–30 seconds); `NOW_HANDSHAKE_TIMEOUT` remains an explicit override. Invalid timeout, buffer, queue, and applicable Prelude settings can now stop startup. Remove obsolete `NOW_UDP_DATA_BUF_SIZE`. Optional local pool limits `NOW_EGRESS_TLS_POOL_MAX` and `NOW_PORTAL_TLS_IDLE_MAX` both default to 128. These are runtime environment settings, not URL/form fields.
- **SSE and accounting:** OpenCtrl remains at 2.2.1, with the same `/api/v2` interface and cumulative IPC counters. Traffic must continue to be accounted independently of logs, connection retries, and Prelude policy.

After upgrading compatible clients and backing up node state:

```bash
sudo nowhere-ctl update --openctrl-version v2.2.1 --nowhere-version v3.3.0
```

Windows: `install.ps1 update nowhere -OpenCtrlVersion v2.2.1 -NowhereVersion v3.3.0 -Yes`.

References: [3.1.0](https://github.com/NodePassProject/Nowhere/releases/tag/v3.1.0), [3.2.0](https://github.com/NodePassProject/Nowhere/releases/tag/v3.2.0), [3.3.0](https://github.com/NodePassProject/Nowhere/releases/tag/v3.3.0), [3.3 configuration](https://github.com/NodePassProject/Nowhere/blob/v3.3.0/docs/configuration.md).

## Historical: Nowhere 3.0.1 / OpenCtrl 2.2.1

Nowhere 3 is incompatible with every 2.x peer, including connections with Morph disabled. Upgrade all peers together. OpenCtrl 2.2+ requires Nowhere 3+; the installer rejects mismatched pairs before stopping the service.

- Shared keys must contain exactly 32 lowercase hexadecimal characters. Generate a new key deliberately and distribute the same key to all peers. Existing saved keys are never silently replaced.
- Portal uses `out=direct`, `out=egress`, or `out=[USER:PASS@]HOST:PORT`. Migrate old `next` routes to the new Egress topology; migrate outbound `socks` to `out`. Active legacy routes are rejected on import/export rather than silently becoming direct connections.
- `dial` is mutually exclusive with `dial4`/`dial6`. `out=egress` requires a QUIC listener and forbids explicit source bindings, including `auto`.
- Morph defaults to `1`; ALPN is fixed at `nw3`. Removed Portal options include `up`, `down`, `mux`, `sni`, `pin`, and `log`. Vector selects one TCP or QUIC endpoint and uses `in` for its local SOCKS listener.
- Subscriptions publish compact `nowhere://KEY@HOST:PORT?net=tcp|udp&morph=1` links with separate entries for each transport. Backup format 5 includes `out`, `dial4`, and `dial6`; older backups must still pass current runtime validation.
- TLS validates the CA and hostname unless an exact SHA-256 pin is provided. The Vector export dialog accepts a trusted fingerprint for self-signed certificates. Ephemeral certificates change when the Portal restarts; use a fixed `tls=2` certificate for stable pins.
- OpenCtrl continues to expose `/api/v2`. Its reserved `config` field is empty, so the command URL is authoritative. An explicitly empty config clears stale expanded settings; a missing config preserves saved data.
- OpenCtrl 2.2 publishes SSE metrics every **one second** by default and forwards raw child stdout/stderr, including certificate fingerprints. Traffic accounting remains based on cumulative IPC counters, independently of logs. Process startup does not imply IPC readiness.
- Nowhere 3.0.1 defaults `NOW_MORPH_TCP_PRELUDE` to `fade`; `full8` and `low7` remain local environment options.

The installer upgrades binaries directly without inspecting legacy instances for compatibility. It preserves saved configuration and keys, backs up controller state, checks the upgraded API, and restores the prior deployment if the upgrade fails its health check.

For compatible configurations:

```bash
sudo nowhere-ctl update --openctrl-version v2.2.1 --nowhere-version v3.0.1
```

Windows: `install.ps1 update nowhere -OpenCtrlVersion v2.2.1 -NowhereVersion v3.0.1 -Yes`.

Sources: [Nowhere v3.0.1](https://github.com/NodePassProject/Nowhere/releases/tag/v3.0.1), [OpenCtrl v2.2.1](https://github.com/NodePassProject/OpenCtrl/releases/tag/v2.2.1).

## Before Upgrading

1. Open NowhereDash and export Portal-only backups from the data/import-export page if available.
2. Stop the service and copy the persistent data directory.
3. If using SQLite, back up the full `db/` directory, not only `database.db`, because WAL mode may keep recent committed data in sidecar files.
4. If using PostgreSQL, create a database dump with your normal PostgreSQL backup tooling.
5. Save `.env` if it is managed outside the installer or container.
6. Record the OpenCtrl endpoint API URLs and API keys.

## Upgrade Docker Deployments

```bash
docker compose pull
docker compose up -d
docker compose logs --tail=100 nowheredash
```

Then open the UI and verify:

- Setup mode does not appear unexpectedly.
- Endpoints are online.
- Portal list, real-time status, and logs update correctly.
- Subscriptions still render through `/sub/portal?token=...`.

## Upgrade Binary/systemd Deployments

If installed with `scripts/install.sh`:

```bash
sudo nowheredash-ctl update
sudo nowheredash-ctl status
sudo nowheredash-ctl logs
```

Or call the installer directly:

```bash
sudo /tmp/nowheredash-install.sh update dash --non-interactive
```

For a manual binary deployment, stop the service, replace the `nowheredash` binary, then start it again. Keep the existing working directory, `.env`, `db/`, and `logs/`.

## Historical: Nowhere 2.0.x to 2.1.1 / OpenCtrl 2.1.0

`sudo nowhere-ctl update` and the endpoint page's upgrade command both invoke the node installer. The `openctrl` target is an alias for `nowhere`: both update the controller and runtime together, verify downloads, and retain the API key, instance configuration, metadata, and listener settings. Without version arguments, each component uses its latest stable release.

To select the verified pair:

```bash
sudo nowhere-ctl update --openctrl-version v2.1.0 --nowhere-version v2.1.1
```

On Windows, use `install.ps1 update nowhere -OpenCtrlVersion v2.1.0 -NowhereVersion v2.1.1 -Yes`. The Bash installer now uses `jq` for instance JSON; Linux installs it automatically, while macOS users can run `brew install jq`.

- OpenCtrl 2.1.0 requires the protected `nowhere.telemetry` IPC contract introduced in Nowhere 2.0.1. Nowhere 2.1.1 requires OpenCtrl 2.1.0 or newer because it no longer emits EVENT logs. The installer checks these constraints before stopping the old service.
- `log=event` is removed; supported levels are `none/debug/info/warn/error`. Forms, legacy backup imports, and Portal/Vector exports migrate the old value to `info`. The installer migrates saved Portal and Vector URLs through the instance API. URL updates restart the affected instance; instances stopped before migration are stopped again afterward. Failed updates restore the executable pair, service configuration, and saved instance state.
- The `morph=0|1` option is unchanged, but Morph in 2.1 is incompatible with 2.0.x. Upgrade every Morph-enabled Portal, Vector, native `next` hop, and alternate client together. Non-Morph connections retain their wire contract.
- `NOW_MORPH_TCP_PRELUDE=low7|full8` is a new environment variable, defaulting to `low7`, for the active TCP client. It is not a URL parameter.
- Remove `NOW_REPORT_INTERVAL` from custom service configuration. `NOW_TELEMETRY_INTERVAL` defaults to `1s`; OpenCtrl still publishes SSE metrics every five seconds, with immediate state and operation updates.
- Independent TCP/UDP ports, address families, TLS, rate/etar, SOCKS, next, up/down, mux, and sni/pin retain their 2.0 URL rules.

Accounting uses cumulative SSE `tcprx/tcptx/udprx/udptx` counters independently of operational logging and log storage. Coalesced updates and reconnects must be accounted as counter differences, never by summing snapshots. OpenCtrl retains cumulative bytes across instance process restarts; explicit reset starts them from zero again. `mode` and `pool` are always zero.

OpenCtrl and its Nowhere children must share the same user, temporary directory, and process namespace. The installer's parent and child processes meet this requirement, including under systemd `PrivateTmp=true`. Container deployments must put both processes in the same container. TUI collectors must enter the same environment; a host process or sidecar cannot directly collect this IPC.

Certificate SHA-256 fingerprints now use Nowhere's INFO log, but **OpenCtrl discards child stdout/stderr and does not forward fingerprints to SSE**. Dashboard logs contain IPC runtime events, completed accesses, and delivery-gap notices. For a fixed pin, calculate the fingerprint from the actual `tls=2` certificate. Starting a separate `tls=1` process generates a different certificate and cannot provide the existing instance's pin.

References: [Nowhere 2.1.0](https://github.com/NodePassProject/Nowhere/releases/tag/v2.1.0), [Nowhere 2.1.1](https://github.com/NodePassProject/Nowhere/releases/tag/v2.1.1), [OpenCtrl 2.1.0 documentation](https://github.com/NodePassProject/OpenCtrl/blob/v2.1.0/docs/master.md).

## Migrating From Legacy Dashboards

Legacy dashboard exports that contain old tunnel/client/server/service fields cannot be imported directly. Use this process instead:

1. Install or upgrade Nowhere and OpenCtrl on each node.
2. Add the OpenCtrl `/api/v2` endpoint to NowhereDash.
3. Recreate each required workload as a Nowhere `portal://` instance.
4. Verify each generated `nowhere://` URL and QR code.
5. Recreate subscriptions from the new Portal list.
6. Retire the old dashboard only after traffic and subscription pulls are confirmed.

## Migrating Between Databases

NowhereDash supports SQLite and PostgreSQL, selected during Setup. There is no automatic live database conversion command.

Recommended path:

1. Export Portal-only backups from the old installation.
2. Deploy a fresh NowhereDash instance.
3. Complete Setup with the target database driver.
4. Import the Portal-only backup.
5. Recreate or verify OpenCtrl endpoints and subscriptions.

For production moves, keep the old instance stopped but available until the new instance has passed endpoint, Portal, subscription, and login checks.

## Rollback

Rollback is only safe with a matching backup from before the upgrade.

- Docker: stop the container, restore `db/` and `.env`, pin the previous image tag, then start again.
- systemd/binary: stop the service, restore the previous binary and data backup, then start again.
- PostgreSQL: restore the pre-upgrade dump to a clean database.

Do not mix a newer database with an older binary unless the release notes explicitly say it is supported.

## Troubleshooting

- Setup appears after upgrade: check that `.env` is present and contains `DB_DRIVER`.
- SQLite data is missing: restore the complete `db/` directory, including `database.db-wal` and `database.db-shm` if they existed at backup time.
- Endpoints are offline: verify the OpenCtrl API URL, API key, TLS mode, and firewall rules.
- Subscriptions return no entries: confirm the linked Portals are running and not over expiry/traffic limits.

## Support

- NowhereDash Issues: https://github.com/NodePassProject/NowhereDash/issues
- Nowhere Issues: https://github.com/NodePassProject/Nowhere/issues
- OpenCtrl Issues: https://github.com/NodePassProject/OpenCtrl/issues
