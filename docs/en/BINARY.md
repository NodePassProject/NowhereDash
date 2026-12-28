# Unified Binary Deployment

`scripts/install.sh` deploys components on Linux/macOS, while `scripts/install.ps1` is the native Windows installer. A target can be NowhereDash or a Nowhere node managed by OpenCtrl.

| Target | Installed components |
| --- | --- |
| `dash` | NowhereDash |
| `nowhere` / `openctrl` | OpenCtrl and the Nowhere runtime |
| `all` | All components above |

`nowhere` and `openctrl` are aliases for the same target. This target does not create one fixed Portal service. OpenCtrl uses Nowhere as its managed runtime, and NowhereDash creates and manages Portal or Vector instances through the OpenCtrl API.

## Requirements

- Linux: systemd and root access; node support for x86_64 and arm64.
- Linux nodes always use the statically linked `unknown-linux-musl` Nowhere asset and do not depend on the host glibc version.
- macOS: Apple Silicon (arm64) nodes only, using launchd with root access. NowhereDash does not currently publish a macOS release.
- Windows: x86_64 nodes and Dash, using an Administrator PowerShell session and Windows Task Scheduler.
- Outbound access to GitHub Releases.

On Linux, the installer installs missing base utilities and creates a separate non-login user for each service. The macOS node runs as the system `nobody` account, and Windows tasks run as `SYSTEM`.

## Download the Installer

Download and inspect the script before running it with an explicit target:

```bash
curl -fsSL https://raw.githubusercontent.com/NodePassProject/NowhereDash/main/scripts/install.sh \
  -o /tmp/nowheredash-install.sh
chmod +x /tmp/nowheredash-install.sh
sudo /tmp/nowheredash-install.sh --help
```

Running it without arguments opens the interactive menu:

```bash
sudo /tmp/nowheredash-install.sh
```

Use the native PowerShell installer on Windows:

```powershell
Invoke-WebRequest `
  https://raw.githubusercontent.com/NodePassProject/NowhereDash/main/scripts/install.ps1 `
  -OutFile $env:TEMP\nowheredash-install.ps1
Set-ExecutionPolicy -Scope Process Bypass
& $env:TEMP\nowheredash-install.ps1 status all
```

## Install Nowhere and OpenCtrl

These commands are equivalent and install both OpenCtrl and Nowhere:

```bash
sudo /tmp/nowheredash-install.sh install nowhere
sudo /tmp/nowheredash-install.sh install openctrl
sudo /tmp/nowheredash-install.sh nowhere
```

The defaults are:

- Listen on `0.0.0.0:10101`
- API path `/api/v2`
- OpenCtrl TLS mode `1` with an ephemeral self-signed certificate
- Latest stable OpenCtrl and Nowhere releases

Specify the public hostname or IP that Dash should use to reach the node:

```bash
sudo /tmp/nowheredash-install.sh install nowhere \
  --openctrl-public-host node.example.com \
  --openctrl-port 10101
```

Use existing PEM files for trusted TLS:

```bash
sudo /tmp/nowheredash-install.sh install nowhere \
  --openctrl-public-host node.example.com \
  --openctrl-port 443 \
  --openctrl-tls 2 \
  --openctrl-cert /etc/letsencrypt/live/node.example.com/fullchain.pem \
  --openctrl-key /etc/letsencrypt/live/node.example.com/privkey.pem
```

`--openctrl-tls 0` uses plaintext HTTP and should only be used on a trusted network or behind a TLS reverse proxy. The installer does not issue certificates or stop an existing web server.

### macOS Apple Silicon

macOS uses the same Bash installer. It selects `openctrl_*_darwin_arm64.tar.gz` and `nowhere-aarch64-apple-darwin.tar.gz`, then registers `/Library/LaunchDaemons/com.nodepass.openctrl.plist`:

```bash
sudo /tmp/nowheredash-install.sh install nowhere \
  --openctrl-public-host node.example.com
sudo nowhere-ctl status
```

The launchd job uses an unprivileged account, so the OpenCtrl port must be 1024 or higher on macOS. Intel Macs and the `dash` target on macOS produce an explicit unsupported-platform error because the corresponding Nowhere/NowhereDash release assets do not currently exist.

### Windows x86_64

Install a node from an Administrator PowerShell session. The installer selects `openctrl_*_windows_amd64.tar.gz` and `nowhere-x86_64-pc-windows-msvc.zip`, then creates an `OpenCtrl` startup task:

```powershell
& $env:TEMP\nowheredash-install.ps1 install nowhere `
  -OpenCtrlPublicHost node.example.com
& $env:TEMP\nowheredash-install.ps1 status nowhere
```

Install Dash on Windows with:

```powershell
& $env:TEMP\nowheredash-install.ps1 install dash -DashPort 4000
& $env:TEMP\nowheredash-install.ps1 update all
```

On success, it prints npsh-style connection details:

```text
API URL: https://node.example.com:10101/api/v2
API KEY: 0123456789abcdef0123456789abcdef
URI: np://master?url=...&key=...
```

The `API URL:` and `API KEY:` lines can be pasted directly into the NowhereDash endpoint import dialog. If `qrencode` is already installed, the installer also prints a QR code for the URI.

Non-interactive example:

```bash
sudo /tmp/nowheredash-install.sh install nowhere \
  --non-interactive \
  --openctrl-public-host 203.0.113.10
```

Use a prefix URL when GitHub downloads require a proxy. The trailing `/` is optional. The setting applies to the GitHub API, release assets, checksum files, and future `nowhere-ctl update` runs:

```bash
sudo /tmp/nowheredash-install.sh install nowhere \
  --non-interactive \
  --github-proxy https://ghproxy.com/
```

For example, this converts a `https://github.com/...` request to `https://ghproxy.com/https://github.com/...`.

On the NowhereDash `/endpoints` page, open **Guided Add** from the **Copy Install Script** dropdown. The page issues a one-time token that expires after 10 minutes or immediately after successful registration, then generates a complete command with these arguments:

```text
--register-url https://dash.example.com/api/endpoints/register
--register-token <one-time-token>
```

After OpenCtrl starts, the installer submits its API URL and API key to NowhereDash automatically. The registration token is never written to `/etc/openctrl` or another persistent configuration file.

Exact versions may include or omit the `v` prefix:

```bash
sudo /tmp/nowheredash-install.sh install nowhere \
  --openctrl-version v2.0.1 \
  --nowhere-version v1.7.0
```

## Install NowhereDash

```bash
sudo /tmp/nowheredash-install.sh install dash --port 4000
```

Open the displayed URL and use the web setup wizard to configure the database and administrator.

### Automatic HTTPS and renewal

Point `dash.example.com` A/AAAA records at the panel server; remove any stale AAAA pointing elsewhere. HTTP-01 needs public port 80 reachable and free. Cloudflare DNS-only records work. After accepting the Let's Encrypt terms:

```bash
sudo bash /tmp/nowheredash-install.sh install dash --yes \
  --dash-domain dash.example.com \
  --dash-acme-email ops@example.com \
  --agree-acme-tos
```

For an existing HTTP panel, replace `install` with `update`. Native HTTPS defaults to port 443; override with `--port`. The installer provisions Certbot, a public certificate, restricted key permissions, and a dedicated systemd renewal timer. No configuration edits are needed. Subsequent plain `nowheredash-ctl update` commands retain the saved domain, email, and HTTPS settings.

The `nowheredash-certbot.timer` checks twice daily and after boot. A successful renewal validates hostname, expiry, and key pairing before deploying and restarting Dash. Failed validation retains the old certificate. Test renewal with:

```bash
sudo certbot renew --cert-name nowheredash-panel-dash.example.com --dry-run --no-random-sleep-on-renew
```

Dry runs use the test CA and do not rotate the production certificate. Avoid repeatedly forcing live renewals, which can hit CA rate limits.

### Panel-generated Agent onboarding

In the HTTPS panel, open **Nodes → Node scripts → Guided add**, choose active Agent and Certbot, enter the **node's own** domain and ACME email, and accept the terms. The generated command pins the current Release and includes a single-use registration token. An HTTP panel also offers a command to provision panel HTTPS first.

The node script installs OpenCtrl, the standalone Agent and Certbot, registers automatically, reports its actual public address and obtains its certificate during installation. OpenCtrl stays on `127.0.0.1`; Agent connects outbound to the public HTTPS panel without SSH forwarding. Each issuing node needs DNS pointing to itself and reachable, free public port 80.

Agent survives reboot, checks renewal on startup and every 12 hours, and retries failures after 5 minutes. Private keys remain on the node; only certificate paths, expiry and readiness are reported. Select its deployed certificate when creating a `tls=2` Portal. On rotation, Agent atomically deploys the new pair and restarts running Portals using it. Use CA/hostname verification with the correct SNI instead of pinning an old fingerprint across renewal.

Dash uses lineage `nowheredash-panel-DOMAIN`; Agent uses `nowheredash-DOMAIN`. The panel's dedicated timer neither disables the system Certbot timer nor changes unrelated services' certificates.

Enable Dash's built-in HTTPS with existing PEM files:

```bash
sudo /tmp/nowheredash-install.sh install dash \
  --port 443 \
  --https \
  --cert /path/fullchain.pem \
  --key /path/privkey.pem
```

Providing both `--cert` and `--key` also enables HTTPS. Use `--http` to switch an existing installation back to HTTP. In production, Dash may instead listen on HTTP behind an Nginx or Caddy TLS reverse proxy.

Release selection:

```bash
sudo /tmp/nowheredash-install.sh install dash --stable
sudo /tmp/nowheredash-install.sh install dash --beta
sudo /tmp/nowheredash-install.sh install dash --version v1.1.5
```

## Install Everything on One Host

```bash
sudo /tmp/nowheredash-install.sh install all \
  --dash-port 4000 \
  --openctrl-port 10101 \
  --openctrl-public-host node.example.com
```

Dash and OpenCtrl must use different ports. The installer completes both configuration flows and checks the ports before downloading either component.

## Manage and Update

```bash
# OpenCtrl and Nowhere
sudo nowhere-ctl status
sudo nowhere-ctl logs
sudo nowhere-ctl info
sudo nowhere-ctl tui
sudo nowhere-ctl update

# NowhereDash
sudo nowheredash-ctl status
sudo nowheredash-ctl logs
sudo nowheredash-ctl reset-password
sudo nowheredash-ctl update
sudo nowheredash-ctl switch-version
```

The installer can also be called directly:

```bash
sudo /tmp/nowheredash-install.sh update nowhere --non-interactive
sudo /tmp/nowheredash-install.sh update dash --non-interactive
sudo /tmp/nowheredash-install.sh status all
```

Updates preserve configuration and data. If the new service fails its startup or API checks, the installer attempts to restore the previous binary.

Windows uses the same `update`, `status`, and `uninstall` actions, for example:

```powershell
& $env:TEMP\nowheredash-install.ps1 update nowhere
& $env:TEMP\nowheredash-install.ps1 uninstall nowhere -Yes
```

## Uninstall

Uninstalling a Nowhere node completely removes OpenCtrl, node state, the API key, configuration, and installer-generated certificates:

```bash
sudo /tmp/nowheredash-install.sh uninstall nowhere --yes
```

Uninstalling Dash preserves its data by default:

```bash
sudo /tmp/nowheredash-install.sh uninstall dash --yes
sudo /tmp/nowheredash-install.sh uninstall all --yes
```

Add `--purge` to remove Dash data as well:

```bash
sudo /tmp/nowheredash-install.sh uninstall all --purge --yes
```

## File Locations

| Content | Path |
| --- | --- |
| Dash program and data | `/opt/nowheredash` |
| Dash service | `/etc/systemd/system/nowheredash.service` |
| OpenCtrl/Nowhere binaries and state | `/opt/openctrl` |
| OpenCtrl configuration and connection details | `/etc/openctrl` |
| Nowhere Portal certificate directory | `/etc/nowhere/certs` |
| OpenCtrl service | `/etc/systemd/system/openctrl.service` |

The API key and OpenCtrl state contain sensitive information. Do not expose `/etc/openctrl` or `/opt/openctrl/bin/gob` to untrusted users.

The macOS node uses `/opt/openctrl`, `/etc/openctrl`, and `/etc/nowhere/certs`, with its service definition at `/Library/LaunchDaemons/com.nodepass.openctrl.plist`. Windows uses `%ProgramData%\OpenCtrl`, `%ProgramData%\OpenCtrlConfig`, and `%ProgramData%\NowhereDash`; sensitive directory ACLs permit only `SYSTEM` and administrators.

## Run NowhereDash Manually

After extracting `nowheredash` from GitHub Releases, it can be started directly:

```bash
mkdir -p /opt/nowheredash/bin
cd /opt/nowheredash
./bin/nowheredash --port 4000
```

Common flags include `--port`, `--cert`, `--key`, `--resetpwd`, `--disable-login`, `--sse-debug-log`, and `--disable-sse-log`. The main matching environment variables are `PORT`, `TLS_CERT`, `TLS_KEY`, `DISABLE_LOGIN`, `SSE_DEBUG_LOG`, and `DISABLE_SSE_LOG`.
