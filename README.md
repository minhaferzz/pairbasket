<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset=".github/assets/pairbasket-logo-dark.svg">
    <img src=".github/assets/pairbasket-logo.svg" alt="PairBasket" width="360">
  </picture>
</p>

<p align="center">
  A self-hosted home for your smart-home pairing codes: <b>Matter</b>, <b>HomeKit</b> and <b>Z-Wave</b>.
</p>

<p align="center">
  <a href="https://github.com/minhaferzz/pairbasket/actions/workflows/docker.yml"><img src="https://github.com/minhaferzz/pairbasket/actions/workflows/docker.yml/badge.svg" alt="Build"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-Apache%202.0-16a34a" alt="License: Apache 2.0"></a>
</p>

Scan the QR sticker or type the code once, and you'll still have it when a device needs re-pairing after a factory reset, long after the sticker or box is gone.

PairBasket runs as one Docker container (Unraid template included) and stores everything in SQLite, with a readable `vault.json` copy beside it. It has a documented REST API and an [iPhone and Android app](mobile/README.md).

## Features

- **Add devices quickly.** Scan the sticker with your phone's camera, upload a photo, or type the code. PairBasket recognizes and checks:
  - Matter: `MT:` QR codes and 11- or 21-digit codes.
  - HomeKit: `X-HM://` QR codes and 8-digit setup codes.
  - Z-Wave: SmartStart QR codes and 40-digit DSKs.

  For Matter devices it can fill in the maker and model from the public [CSA DCL](https://on.dcl.csa-iot.org). Only the vendor and product IDs are sent, never your codes.
- **Scan several at once.** For a box of new devices, each sticker is saved the moment it's read, optionally straight into an area, and you name them later.
- **One device, several codes.** Many devices ship with both a Matter and a HomeKit sticker. **Add another code** keeps both on one device. If a device ended up saved twice, select both and choose **Merge**.
- **Re-pair in seconds.** Each code is shown the way its sticker prints it, with **Copy code** and **Copy QR text** (for tools such as matter.js or chip-tool). You can download the QR or a printable replacement label.
- **Organize.** Areas, categories, tags, search by name or code, and filters by protocol or for devices still missing details. Bulk edit changes many devices at once.
- **Nothing lost to one click.** Deleted devices go to Trash for 30 days, with **Undo**.
- **Paper and screen.** **Print sheet** prints every code as a backup. **Flip through** shows them one at a time, for re-pairing a batch after moving to a new hub.
- **Backups built in.** Scheduled snapshots, a live JSON mirror, and export and import as JSON, ZIP with photos, or CSV.

## Quick start

Save [`docker-compose.yml`](docker-compose.yml) and run:

```bash
docker compose up -d
```

Then open `http://<your-server>:8484`. Your data is stored in `./data`. The compose file uses the published image (`ghcr.io/minhaferzz/pairbasket:latest`); to build from a copy of this repository instead, swap `image:` for `build: .` as its comment says, and run `docker compose up -d --build`.

Before exposing PairBasket beyond devices you trust, read [Access and security](#access-and-security).

### Unraid

1. Copy [`unraid/pairbasket.xml`](unraid/pairbasket.xml) to `/boot/config/plugins/dockerMan/templates-user/`, then add the container from **Docker → Add Container**.
2. Keep `/data` mapped to `/mnt/user/appdata/pairbasket`. Files are owned by `PUID=99` / `PGID=100`.
3. Keep port `8484 → 3000` for the web UI, and `8443 → 3443` if you want the built-in HTTPS port.

## Live camera over HTTPS

Phone browsers only allow the live camera over HTTPS. Over plain HTTP everything else still works, and **Take photo** opens the phone's own camera app instead.

> [!TIP]
> **The easiest way to scan live is the [mobile app](mobile/README.md).** It uses the phone's camera directly, so it scans over plain HTTP on your home network with no certificates to set up.

To scan live in the browser instead, pick one of these, easiest first.

1. **Tailscale Serve.** Turn on MagicDNS and HTTPS Certificates in the Tailscale admin console. Then serve PairBasket on your tailnet, using Unraid 7's Tailscale container option or `tailscale serve --bg 8484` on the host. Open `https://<machine>.<tailnet>.ts.net` on a phone with Tailscale connected. No PairBasket settings are needed.
2. **Your reverse proxy.** Add a proxy host such as `pairbasket.example.com` → `http://<server>:8484` with a Let's Encrypt certificate (use a DNS challenge if it isn't reachable from the internet). Set `TRUSTED_PROXY_IPS` to your proxy's IP, and with `AUTH_MODE=none` also set `ALLOWED_HOSTS=pairbasket.example.com`.
3. **The built-in HTTPS port.** With `AUTO_TLS=true` (the default in the compose file and the Unraid template), PairBasket also serves HTTPS on port `8443` with its own certificate. On a phone, the scanner offers **Use live camera (HTTPS)**. Accept the certificate warning once, then bookmark the `https://…:8443` address so every scanner has the live camera. To add your server's address to the certificate, set `TLS_SANS`, for example `IP:192.168.1.50,DNS:tower.local`.

> [!TIP]
> **If the name works on your laptop but not your phone,** your router or DNS filter is probably blocking DNS answers that point to private IPs. Fritz!Box, pfSense, OPNsense, OpenWrt and Pi-hole all can. Add an exception for your domain, or a local DNS record for it.

## Access and security

Choose how PairBasket is protected with `AUTH_MODE`:

| Mode | Who can use it | Use it when |
| --- | --- | --- |
| `none` (default) | Anyone who can reach the port | It's only reachable from your home network or tailnet |
| `apikey` | Browsers unlock once with the API key; apps send `Authorization: Bearer <key>` | You expose it without an authenticating proxy |
| `proxy` | Users your reverse proxy has logged in (Authelia, Authentik and similar), plus apps with the API key | A proxy already handles logins. Requires `TRUSTED_PROXY_IPS` |

To set up an API key, generate one under **Settings → API key** and save it, because it's shown only once. Or set `API_KEY` on the container, which also lets you recover a lost key. Changing the key signs out every browser and breaks scripts that use it. Phones aren't affected, because they don't use it.

> [!IMPORTANT]
> In `none` mode the key isn't enforced, and anyone on the network can generate a new one. Generate yours just before switching to `apikey`, so nobody else has seen it.

Always on:

- 10 wrong keys within 5 minutes block that address for the rest of the 5 minutes. Behind a trusted proxy, this applies per visitor.
- The login cookie is `HttpOnly`, `SameSite=Strict`, and `Secure` over HTTPS, including behind a TLS-terminating proxy in `TRUSTED_PROXY_IPS`.
- Other websites can't frame PairBasket. Allow your own dashboards with `FRAME_ANCESTORS`.
- Other websites can't make changes through your browser: a change has to come from PairBasket's own page (the browser says where a request came from), or carry a key in the `Authorization` header, as the mobile app and scripts do.
- In `none` mode, the API only answers to IP addresses, local names (`tower`, `*.local`, `*.lan`, `*.home.arpa`, `*.internal`, `*.ts.net`) and `ALLOWED_HOSTS`. This blocks DNS rebinding attacks from other websites.

`.db` backups contain your pairing codes and the stored API key, so keep them as private as PairBasket itself.

## Data and backups

Everything lives in `/data`:

| Path | Contents |
| --- | --- |
| `pairbasket.db` | The database (SQLite) |
| `vault.json` | A readable copy of your vault, updated after every change. Turn it off with `AUTO_JSON_MIRROR=false` |
| `backups/` | Snapshots (`.db` and `.json`), scheduled or from **Back up now**, and a safety copy taken before each upgrade |
| `uploads/` | Sticker and device photos |
| `certs/` | The built-in HTTPS certificate |

**Settings → Backups** shows the schedule, backs up now, downloads any kept backup, and restores from one, with a preview first. Download a copy as:

- **JSON**, which restores.
- **ZIP** with photos. Restore the `vault.json` inside it; photos aren't restored.
- **CSV**, one row per code, for a spreadsheet or password manager. It's export-only.

Areas and categories are matched by name on import, so importing from another PairBasket doesn't create a second "Kitchen". Devices in Trash are left out of exports and `vault.json`, but are kept in `.db` snapshots.

**Upgrades** are applied when a new version starts. PairBasket first saves `backups/pre-migration-…db`, which isn't deleted automatically. To roll back, stop the container, replace `pairbasket.db` with that copy (and delete `pairbasket.db-wal` and `pairbasket.db-shm`), then run the previous version. PairBasket won't start on a database from a newer version.

## Configuration

All settings are environment variables, and the defaults suit most installs. If a value can't be read (a misspelt `AUTH_MODE`, a port that isn't a number, a `false` written `flase`), PairBasket won't start, and the container log lists each one to fix. It never guesses, because a misspelt `AUTH_MODE` treated as `none` would leave the vault open.

| Variable | Default | What it does |
| --- | --- | --- |
| `AUTH_MODE` | `none` | `none`, `apikey` or `proxy`. See [Access and security](#access-and-security) |
| `API_KEY` | | A fixed API key, at least 20 random characters (`openssl rand -base64 32`). You can also generate one in Settings |
| `TRUSTED_PROXY_IPS` | | Your reverse proxy's IPs or IPv4 ranges, separated by commas or spaces (e.g. `172.16.0.0/12`). IPv6 ranges aren't supported; list IPv6 addresses singly. Required for `proxy` mode |
| `ALLOWED_HOSTS` | | `none` mode only: extra hostnames you open PairBasket by (`pairbasket.example.com`, `*.example.com`) |
| `FRAME_ANCESTORS` | | Sites allowed to show PairBasket in a frame, such as `http://homeassistant.local:8123` |
| `AUTO_TLS` | `false` (`true` in compose and Unraid) | Serves HTTPS with a generated certificate |
| `PUBLIC_HTTPS_PORT` | `8443` | The HTTPS port phones are sent to for the live camera |
| `TLS_SANS` | | Extra names for the generated certificate, e.g. `IP:192.168.1.50,DNS:tower.local` |
| `TLS_CERT_PATH` / `TLS_KEY_PATH` | `/data/certs/cert.pem` / `key.pem` | Use your own certificate |
| `DCL_LOOKUP_ENABLED` | `true` | Look up maker and model names in the public CSA DCL |
| `AUTO_JSON_MIRROR` | `true` | Keep `/data/vault.json` up to date |
| `AUTO_BACKUP_CRON` | `0 3 * * *` | When to take scheduled snapshots |
| `AUTO_BACKUP_RETENTION` | `14` | How many snapshots to keep, scheduled and **Back up now** alike (the oldest go first). The safety copy taken before an upgrade isn't counted |
| `TRASH_RETENTION_DAYS` | `30` | How long deleted devices stay in Trash |
| `SYNC_TOMBSTONE_MAX` | `50000` | How many deletions are remembered for the mobile app's sync; an app behind the oldest one downloads everything again |
| `PUID` / `PGID` | `99` / `100` | Owner of the files in `/data` |
| `TZ` | `America/Chicago` | Time zone for schedules and timestamps |
| `PORT` / `HTTPS_PORT` | `3000` / `3443` | Ports inside the container |
| `DATA_DIR` | `/data` | Where data is stored |
| `DEBUG_ERRORS` | `false` | Full error messages in API responses. For troubleshooting only, since they can include file paths |

## Mobile app

The iPhone, iPad and Android app lives in [`mobile/`](mobile/README.md). Link it under **Settings → Phones and tablets → Connect a phone or tablet**: scan the QR in the app. The QR works once, for 10 minutes, and the app trades it for a key of its own. With the web app open on the phone or tablet itself, **Open in the PairBasket app** does the same without a second screen. Disconnect any one of them from the same page without touching the others.

The app keeps a copy of your devices, so codes open and copy without the server. Devices added offline wait on the phone and sync on their own. You can add an away address, such as Tailscale: the app checks both at once and uses home when it answers, so it switches without a wait and needs no Wi-Fi name or location permission. It only sends the key to a server that first proves it holds it. Plain `http://` is accepted only for home-network and Tailscale addresses.

## API

Interactive docs are at `/api/docs`, and the OpenAPI 3.1 spec at `/api/v1/openapi.json`, so you can generate a typed client from it. Scripts authenticate with `Authorization: Bearer <key>`, using the key from Settings → API key. Phones use keys of their own (see above): they sync and manage the vault, but can't change server settings, see or make other keys, or download a backup's database copy, which holds the main key.

- **Codes.** Each device has a `codes` array, primary first and never empty. Create a device with `codes: [{ "payload": "MT:…" }]`, where `payload` is a scanned QR payload or typed digits (read by length unless you add `"protocol"`). `PATCH /api/v1/devices/{id}` with `codes` replaces the set: keep a code with `{ "id" }`, add one with `{ "payload" }`. `POST` and `DELETE /api/v1/devices/{id}/codes` add or remove a single code. `POST /api/v1/parse` checks a code without saving it, and `POST /api/v1/devices/merge` folds devices into one.
- **Sync.** For an app that keeps its own copy: `GET /api/v1/sync/pull?since=<seq>` returns every device, area, category and tag changed after that number, and the ones deleted for good, a page at a time. `POST /api/v1/sync/push` applies the app's changes in order and answers each (`applied`, `merged` into an existing record, `gone`, or `invalid`); a retried push is answered the same way, never applied twice. `GET /api/v1/meta` returns `syncSeq`. The older `GET /api/v1/devices?updatedSince=<time>` still works. `SYNC_TOMBSTONE_MAX` (default 50,000) caps how many deletions are remembered for apps.
- **Search.** `GET /api/v1/devices` accepts `q`, `unsorted=true`, `areaId`, `categoryId`, `tag`, `status` and `protocol`.
- **Deleting** moves devices to Trash. `POST /api/v1/trash/{id}/restore` brings one back.
- **Errors** look like `{ "error": { "code", "message", "details" } }`, for example `409 DUPLICATE_PAYLOAD`, `422 INVALID_PAIRING_CODE`, `422 LAST_CODE`, `401 UNAUTHORIZED` or `429 TOO_MANY_ATTEMPTS`. Unexpected errors include an `errorId` that matches a line in the container log.

## Development

Requires Node.js 24 (see `.nvmrc`).

```bash
npm install
npm run build --workspace=shared   # once: the server and web app use the built package
npm run dev                        # server on :3000 and the web app with hot reload
npm test
npm run typecheck
npm run lint
npm run format                     # Prettier; CI checks it
npm run build
```

There are three workspaces: `shared` (code parsing and types), `server` (the Hono API and SQLite) and `web` (the React app). The mobile app is not a workspace: it has its own lockfile and is left out of the Docker image (see [mobile/README.md](mobile/README.md)). CI checks every pull request: typecheck, lint, formatting and tests, for the mobile app too. See [CONTRIBUTING.md](CONTRIBUTING.md) for setting up and sending changes, and [SECURITY.md](SECURITY.md) for reporting a security problem.

## License

PairBasket is open source under the [Apache License 2.0](LICENSE). See [NOTICE](NOTICE).
