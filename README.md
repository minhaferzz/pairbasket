# PairBasket

A self-hosted vault for your smart-home pairing codes: Matter, HomeKit and Z-Wave. Scan the QR sticker or type the code once, and you'll have it when a device needs re-pairing after a factory reset, long after the sticker or box is gone.

It runs as one Docker container (Unraid template included), stores everything in SQLite with a readable `vault.json` copy beside it, and has a documented REST API, used by the iPhone and Android app in [`mobile/`](mobile/README.md).

## Features

- **Add devices quickly.** Scan the QR sticker with your phone's camera, upload a photo, or type the code. PairBasket recognizes Matter (`MT:` QR codes and 11- or 21-digit codes), HomeKit (`X-HM://` QR codes and 8-digit setup codes) and Z-Wave (SmartStart QR codes and 40-digit DSKs), and checks each one. For Matter devices it fills in the manufacturer and model from the public [CSA DCL](https://on.dcl.csa-iot.org) when known. Your pairing codes are never sent anywhere.
- **One device, several codes.** Many devices ship with both a Matter and a HomeKit sticker. Use **Add another code** when adding or editing a device, so both live on one entry. (When scanning several devices at once, scan one sticker per device and add the other afterwards. If a device did end up saved twice, select both and choose **Merge**.)
- **Scan several at once.** Turn on **Scan several devices** to save each sticker the moment it's read, optionally straight into an area, and add names later.
- **Re-pair in seconds.** Open any device to see each code the way its sticker prints it: Matter's QR with the manual code under it, HomeKit's 8 digits in two rows of four above its QR, Z-Wave's QR with the S2 PIN and DSK. A device with several codes has a switch to pick the one your controller wants. **Copy code** and **Copy QR text** (for tools such as matter.js or chip-tool that take the QR's text) sit right under it. You can also download the QR code or a printable replacement label in the same style.
- **Organize.** Areas (rooms, or any part of your home), categories, tags and search (by name or any code). Once your vault holds more than one kind of code, a **Protocols** filter appears. The **Incomplete** filter shows devices still missing a name, area or category, and bulk edit changes many devices at once.
- **Nothing lost to one click.** Deletes go to a Trash with **Undo**, kept for 30 days. Deleting an area or category tells you how many devices it affects.
- **Print a paper backup** of every code with the **Print sheet** view, or **Flip through** them on screen one at a time to re-pair a batch of devices in a row (for example after moving to a new hub).
- **Backups built in.** Scheduled database snapshots, a live JSON mirror, and full export and import (JSON, or ZIP with photos).

## Quick start

With Docker Compose, from a copy of this repository:

```bash
docker compose up -d --build
```

Then open `http://<your-server>:8484`. Your data is stored in `./data`.

The included [`docker-compose.yml`](docker-compose.yml) uses sensible defaults. To use the prebuilt image instead of building, replace `build: .` with:

```yaml
image: ghcr.io/minhaferzz/pairbasket:latest
```

To scan with a phone's live camera, see [Live camera over HTTPS](#live-camera-over-https). Before exposing PairBasket beyond devices you trust, read [Access and security](#access-and-security).

### Unraid

A template is included at [`unraid/pairbasket.xml`](unraid/pairbasket.xml).

1. Copy it to `/boot/config/plugins/dockerMan/templates-user/`, then add the container from **Docker → Add Container**.
2. Keep `/data` mapped to `/mnt/user/appdata/pairbasket`. Files are owned by `PUID=99` / `PGID=100`.
3. Keep port `8484 → 3000` (web UI), and `8443 → 3443` if you want the built-in HTTPS port for phone cameras.

## Live camera over HTTPS

Phone browsers only allow the **live** camera on HTTPS. Over plain HTTP everything still works: **Take photo** opens the phone's own camera app instead. For live scanning, pick one of these, easiest first.

### 1. Tailscale Serve

1. In the Tailscale admin console, turn on **MagicDNS** and **HTTPS Certificates**.
2. Serve PairBasket on your tailnet: use the Tailscale option in Unraid 7's container settings, or run `tailscale serve --bg 8484` on the host.
3. Open `https://<machine>.<tailnet>.ts.net` on your phone.

The certificate is trusted, and PairBasket needs no extra settings. Each phone needs the Tailscale app connected.

### 2. Your reverse proxy

Add a proxy host such as `vault.example.com` → `http://<server>:8484` with a Let's Encrypt certificate. If the vault isn't reachable from the internet, use a DNS challenge (an API token from your DNS provider, such as Cloudflare). Then set:

- `ALLOWED_HOSTS=vault.example.com`, if you use `AUTH_MODE=none`
- `TRUSTED_PROXY_IPS=<your proxy's IP>`

> [!TIP]
> **If the name works on your laptop but not your phone,** your router or DNS filter is probably blocking DNS answers that point to private IPs. Fritz!Box, pfSense, OPNsense, OpenWrt and Pi-hole all can. Add an exception for your domain, or create a local DNS record for it.

### 3. The built-in HTTPS port

With `AUTO_TLS=true` (the default in the compose file and Unraid template), PairBasket also serves HTTPS on port `8443` with its own certificate. On a phone, the scanner offers **Use live camera (HTTPS)**. The first time, your browser warns about the certificate; accept it once and you land in the scanner with the camera running. After that, **Add** takes you straight there. Adding a second code from Edit offers the same switch and reopens Edit afterwards. From Edit, save your other changes first, since the page reloads. For a device you haven't saved yet, the button reads **Save and use live camera**: it saves the device, then continues in its Edit dialog over HTTPS. Simplest of all, bookmark the `https://…:8443` address once your phone trusts it, and every scanner has the live camera without switching. Desktops are never redirected.

To include your server's address in the generated certificate, set `TLS_SANS`, for example `IP:192.168.1.50,DNS:tower.local`.

## Access and security

Choose how PairBasket is protected with `AUTH_MODE`:

| Mode | Who can use it | Use it when |
| --- | --- | --- |
| `none` (default) | Anyone who can reach the port | It's only reachable from your home network or tailnet |
| `apikey` | Browsers unlock once with the API key; apps send it as `Authorization: Bearer <key>` | You expose it without an authenticating proxy |
| `proxy` | Users your reverse proxy has logged in (Authelia, Authentik and similar), plus apps with the API key | A proxy already handles logins. Requires `TRUSTED_PROXY_IPS` |

**Setting up an API key:** generate one under **Settings → API** while still in `none` or `proxy` mode, and save it, because it's shown only once. Or set `API_KEY` on the container, which also lets you recover if you lose the key. Changing the key signs out every browser.

> [!IMPORTANT]
> In `none` mode, a key is **not** enforced, and anyone on the network can open Settings and generate a new one. Generate yours just before switching to `apikey`, so nobody else has seen it.

Protections that are always on:

- 10 wrong keys within 5 minutes block that address until the 5 minutes are up. Behind a trusted proxy, this applies per visitor rather than to the proxy.
- The login cookie is `HttpOnly`, `SameSite=Strict`, and `Secure` over HTTPS, including behind a TLS-terminating proxy listed in `TRUSTED_PROXY_IPS`.
- Other websites can't frame PairBasket. Allow your own dashboards with `FRAME_ANCESTORS`.
- In `none` mode, the API only answers to IP addresses, local names (`tower`, `*.local`, `*.lan`, `*.home.arpa`, `*.internal`, `*.ts.net`) and `ALLOWED_HOSTS`. This stops malicious websites from reaching your vault through your browser (DNS rebinding).

Backups (`.db` snapshots) contain your pairing codes and the stored API key, so keep them as private as the vault itself.

## Data and backups

Everything lives in `/data`:

| Path | Contents |
| --- | --- |
| `mattervault.db` | The database (SQLite) |
| `vault.json` | A readable copy of your vault, updated after every change, for tools that back up this folder. Turn it off with `AUTO_JSON_MIRROR=false` |
| `backups/` | Scheduled snapshots (`.db` and `.json`), and a safety copy taken before each upgrade |
| `uploads/` | Sticker and device photos |
| `certs/` | The built-in HTTPS certificate |

**Settings → Backups** says when automatic backups run and how many are kept, lets you back up now and download any backup that's still kept, download a copy, and restore from one. Copies come as JSON (restores back), ZIP with photos (restore the `vault.json` inside it; photos aren't restored) and **CSV (codes)**: every code as a spreadsheet, one row per code (device, area, category, protocol, code, Z-Wave PIN, QR text and details), for Excel, Numbers, a password manager or scripts. CSV is export-only: use JSON or ZIP to back up. Imports show a preview first, and exports from earlier versions of PairBasket still import. Areas and categories are matched by name, so importing from another PairBasket doesn't create a second "Kitchen". Devices in Trash are left out of exports and `vault.json`, but are included in `.db` snapshots.

**Upgrades** are applied automatically when a new version starts. Before changing your database, PairBasket saves a copy to `backups/pre-migration-…db`. These copies aren't deleted automatically. To roll back: stop the container, replace `mattervault.db` with the copy (and delete `mattervault.db-wal` and `mattervault.db-shm`), then run the previous version. PairBasket won't start on a database from a newer version.

**Coming from MatterVault?** PairBasket is the same app under a new name. Change the image to `ghcr.io/minhaferzz/pairbasket:latest` and keep your existing `/data` folder (for example `/mnt/user/appdata/mattervault`): the database is still called `mattervault.db`, so nothing needs to move. Older `mattervault-…` backups are counted and pruned along with new ones. The mobile app installs as a new app, so connect it again from **Settings → Mobile app & API**.

## Configuration

All settings are environment variables. The defaults suit most installs.

| Variable | Default | What it does |
| --- | --- | --- |
| `AUTH_MODE` | `none` | `none`, `apikey` or `proxy`. See [Access and security](#access-and-security) |
| `API_KEY` | | A fixed API key. You can also generate one in **Settings → API** |
| `TRUSTED_PROXY_IPS` | | Your reverse proxy's IPs or IPv4 ranges, comma-separated (e.g. `172.16.0.0/12`). Required for `proxy` mode |
| `ALLOWED_HOSTS` | | `none` mode only: extra hostnames you open PairBasket by (`vault.example.com`, `*.example.com`) |
| `FRAME_ANCESTORS` | | Sites allowed to show PairBasket in a frame, such as `http://homeassistant.local:8123` |
| `AUTO_TLS` | `false` (`true` in compose and Unraid) | Serves HTTPS with a generated certificate |
| `PUBLIC_HTTPS_PORT` | `8443` | The HTTPS port phones are sent to for the live camera |
| `TLS_SANS` | | Extra names for the generated certificate, e.g. `IP:192.168.1.50,DNS:tower.local` |
| `TLS_CERT_PATH` / `TLS_KEY_PATH` | `/data/certs/cert.pem` / `key.pem` | Use your own certificate |
| `DCL_LOOKUP_ENABLED` | `true` | Look up manufacturer and model names in the public CSA DCL. Only the vendor and product IDs are sent |
| `AUTO_JSON_MIRROR` | `true` | Keep `/data/vault.json` up to date (set here only; Settings has no switch for it) |
| `AUTO_BACKUP_CRON` | `0 3 * * *` | When to take scheduled snapshots |
| `AUTO_BACKUP_RETENTION` | `14` | How many scheduled snapshots to keep |
| `TRASH_RETENTION_DAYS` | `30` | How long deleted devices stay in Trash |
| `PUID` / `PGID` | `99` / `100` | Owner of the files in `/data` |
| `TZ` | `America/Chicago` | Time zone for schedules and timestamps |
| `PORT` / `HTTPS_PORT` | `3000` / `3443` | Ports inside the container |
| `DATA_DIR` | `/data` | Where data is stored |
| `DEBUG_ERRORS` | `false` | Show full error messages in API responses. For troubleshooting only, since they can include file paths |

## API

Interactive documentation is at `/api/docs`, and the OpenAPI 3.1 spec at `/api/v1/openapi.json`. The spec covers every route, including photos and export, so you can generate a typed client from it.

- **Authentication** follows `AUTH_MODE`. Apps send `Authorization: Bearer <key>`.
- **Codes:** each device has a `codes` array (`protocol`, `qrPayload`, `manualCode` and the decoded fields), primary first and never empty. Create a device with `codes: [{ "payload": "MT:…" }]`, where `payload` is a scanned QR payload or typed digits. Typed digits are read by their length (8 HomeKit, 11 or 21 Matter, 40 Z-Wave) unless you add `"protocol"`. `PATCH /api/v1/devices/{id}` with `codes` replaces the set: keep a code with `{ "id" }`, add one with `{ "payload" }`. `POST /api/v1/devices/{id}/codes` and `DELETE /api/v1/devices/{id}/codes/{codeId}` add or remove one. `POST /api/v1/parse` checks a code without saving it. `POST /api/v1/devices/merge` (`targetId`, `sourceIds`) folds devices into one, moving the others to Trash.
- **Sync:** `GET /api/v1/meta` returns `lastModified`, which changes on any edit. `GET /api/v1/devices?updatedSince=<time>` returns what changed since then, including deleted devices (with `deletedAt` set) so apps can remove them. An app offline for longer than the Trash retention period should do a full sync.
- **Search and filters:** `GET /api/v1/devices` accepts `q`, `unsorted=true` (the web app's Incomplete filter), `areaId`, `categoryId`, `tag`, `status` and `protocol`.
- **Deleting** moves devices to Trash. Restore them with `POST /api/v1/trash/{id}/restore`.
- **Errors** always look like `{ "error": { "code", "message", "details" } }`. Common codes: `409 DUPLICATE_PAYLOAD` (that pairing code is already in the vault), `422 INVALID_PAIRING_CODE` (not a valid code), `422 LAST_CODE` (removing a device's only code), `401 UNAUTHORIZED` and `429 TOO_MANY_ATTEMPTS`. Unexpected errors return a generic message with an `errorId` that matches a line in the container log.

## Mobile app

The iPhone and Android app lives in [`mobile/`](mobile/README.md) (Expo, React Native). Link it by scanning the QR under Settings › API › Connect a mobile app. It keeps a copy of your vault on the phone, so codes open and copy without the server; editing needs the server, and devices you add while offline wait on the phone and sync on their own. It only accepts plain `http://` for home-network and Tailscale addresses; anything else needs `https://`. You can add an away address (such as Tailscale) in the app's Settings: it tries home first, then away, and only sends the key to a server that first proves it holds it (`POST /api/v1/auth/proof`).

## Development

Requires Node.js 24 (see `.nvmrc`).

```bash
npm install
npm run build --workspace=shared   # once: the server and web app use the built shared package
npm run dev                        # server on :3000 and the web app with hot reload
npm test                           # shared, server and web tests
npm run typecheck
npm run build
```

The project has three workspaces: `shared` (code parsing and shared types), `server` (the Hono API and SQLite) and `web` (the React app). The mobile app in `mobile/` is deliberately not a workspace: it has its own lockfile, uses `shared` directly, and is left out of the Docker image and its CI build (see [mobile/README.md](mobile/README.md)). CI runs the typecheck and tests on every push before building the Docker image.

## License

PairBasket is open source under the [Apache License 2.0](LICENSE). See [NOTICE](NOTICE) for the copyright notice.
