# Migration and Upgrade Guide

English | [简体中文](../zh-CN/MIGRATION.md)

NowhereDash is a Portal-only dashboard for Nowhere managed through OpenCtrl. Legacy dashboard data that describes NodePass tunnels, client/server instances, or service assembly records is not compatible with the NowhereDash schema.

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

## Nowhere 2.0.x to 2.1.1 / OpenCtrl 2.1.0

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
