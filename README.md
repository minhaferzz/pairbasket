<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset=".github/assets/pairbasket-logo-dark.svg">
    <img src=".github/assets/pairbasket-logo.svg" alt="PairBasket" width="360">
  </picture>
</p>

<p align="center">
  <b>Never lose a smart-home pairing code again.</b><br>
  A self-hosted vault for your <b>Matter</b>, <b>HomeKit</b>, and <b>Z-Wave</b> codes.
</p>

<p align="center">
  <a href="https://pairbasket.com"><img src="https://img.shields.io/badge/website-pairbasket.com-16a34a" alt="Website" height="20"></a>
  <a href="https://github.com/minhaferzz/pairbasket/actions/workflows/docker.yml"><img src="https://github.com/minhaferzz/pairbasket/actions/workflows/docker.yml/badge.svg" alt="Build" height="20"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-Apache%202.0-blue" alt="License: Apache 2.0" height="20"></a>
</p>

<p align="center">
  <a href="#quick-start">Quick start</a> ·
  <a href="#scanning-with-a-phone">Phone scanning</a> ·
  <a href="#mobile-app">Mobile app</a> ·
  <a href="#access-and-security">Security</a> ·
  <a href="#data-and-backups">Backups</a> ·
  <a href="#configuration">Configuration</a> ·
  <a href="#api">API</a>
</p>

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="site/assets/web-devices-dark.webp">
    <img src="site/assets/web-devices.webp" alt="PairBasket web app showing smart-home devices and their pairing codes" width="760">
  </picture>
</p>

Scan a device's QR sticker or type its setup code once, and you'll still have it whenever you factory-reset a device or move to a new hub — long after the sticker or box is gone.

PairBasket runs as a single Docker container (also available in the **Unraid Apps** store), stores everything in SQLite with a human-readable `vault.json` mirror, and has a documented REST API. A [mobile app](mobile/README.md) is on the way: Android is coming soon to Google Play, and iPhone/iPad is ready and releases if there's interest ([vote here](https://github.com/minhaferzz/pairbasket/issues/28)).

---

## Features

- **Recognizes and validates codes automatically** — scan with your camera, upload a photo, or type the digits:
  - **Matter:** `MT:` QR codes and 11- or 21-digit setup codes (optionally looks up maker & model from the public [CSA DCL](https://on.dcl.csa-iot.org) using only vendor/product IDs — your codes are never sent).
  - **HomeKit:** `X-HM://` QR codes and 8-digit setup codes.
  - **Z-Wave:** SmartStart QR codes and 40-digit DSKs.
- **Batch scanning** — unboxing a pile of devices? Scan several stickers in a row into an area and name them later.
- **Find this device** — in the phone app, put a Matter device in pairing mode and hold your phone near it: PairBasket hears its Bluetooth signal and shows its saved code, even when the sticker is gone and you have a dozen alike. Nothing secret is sent over the air; the device only says its maker, model and a short id that's also in its QR code.
- **Multiple codes per device** — keep both Matter and HomeKit codes on one device, or **Merge** duplicates.
- **Fast re-pairing** — view each code just like its sticker, copy the code or raw QR text (for `matter.js` or `chip-tool`), download a QR or printable replacement label, or use **Flip through** to re-pair a whole room.
- **Easy to organize** — areas, categories, tags, instant search, missing-details filters, bulk edit, and a **Print sheet** backup of every code.
- **Imports from a standalone Z-Wave JS UI** — connect directly to its WS Server or drop its exported file to bring in your SmartStart list (DSKs, names and locations), picking the entries you want.
- **Works with Home Assistant** — connect to Home Assistant to match your devices with its devices, and open a device's codes from a dashboard card when it needs pairing again.
- **Safe by default** — deleted devices stay in Trash for 30 days with **Undo**, alongside scheduled snapshots, a live `vault.json` mirror, and JSON / ZIP / CSV exports.

---

## Quick start

### Option 1: Unraid (Apps store)

1. Open the **Apps** tab (Community Applications), search for **PairBasket**, and click **Install**.
2. Keep `/data` mapped to `/mnt/user/appdata/pairbasket` (`PUID=99`, `PGID=100`).
3. Keep port `8484 → 3000` for the web UI, and `8443 → 3443` if you want the built-in HTTPS port.
4. Open `http://<your-server>:8484`.

<details>
<summary>Manual Unraid template install (without Community Applications)</summary>

Copy [`unraid/pairbasket.xml`](unraid/pairbasket.xml) to `/boot/config/plugins/dockerMan/templates-user/`, then add the container from **Docker → Add Container**.

</details>

### Option 2: Docker Compose

Download [`docker-compose.yml`](docker-compose.yml) and start the container:

```bash
curl -O https://raw.githubusercontent.com/minhaferzz/pairbasket/main/docker-compose.yml
docker compose up -d
```

Then open `http://<your-server>:8484`. All your data is stored in `./data`.

<details>
<summary>Building from source instead of pulling the image</summary>

In `docker-compose.yml`, swap `image: ghcr.io/minhaferzz/pairbasket:latest` for `build: .` and run:

```bash
docker compose up -d --build
```

</details>

> [!NOTE]
> By default, PairBasket is open to anyone on your local network (`AUTH_MODE=none`). Before exposing it beyond devices you trust, see [Access and security](#access-and-security).

---

## Scanning with a phone

Phone browsers only allow live camera access over **HTTPS**. Over plain HTTP, everything else still works and **Take photo** opens your phone's camera app instead.

> [!TIP]
> **Once it's released, the [mobile app](mobile/README.md) is the easiest option.** It uses your phone's camera directly, so live scanning works over plain HTTP on your home network with no certificates required.

To use the live camera in a **mobile browser**, pick one of these (easiest first):

1. **Tailscale Serve** *(recommended)* — Enable MagicDNS and HTTPS Certificates in the Tailscale admin console, then serve PairBasket on your tailnet using Unraid 7's Tailscale container option or `tailscale serve --bg 8484` on the host. Open `https://<machine>.<tailnet>.ts.net` on your phone. No PairBasket settings needed.
2. **Your reverse proxy** — Point a host like `pairbasket.example.com` → `http://<server>:8484` with a Let's Encrypt certificate (use a DNS challenge if it isn't public). Set `TRUSTED_PROXY_IPS` to your proxy's IP, and if using `AUTH_MODE=none`, also set `ALLOWED_HOSTS=pairbasket.example.com`.
3. **Built-in HTTPS port** — With `AUTO_TLS=true` (enabled by default in Docker Compose and Unraid), PairBasket also listens on HTTPS port `8443` with a self-signed certificate. Tap **Use live camera (HTTPS)** in the scanner, accept the certificate warning once, and bookmark `https://<your-server>:8443`. To include your server's IP or hostname in the certificate, set `TLS_SANS` (for example, `IP:192.168.1.50,DNS:tower.local`).

> [!TIP]
> **Hostname works on your laptop but not your phone?** Your router or DNS filter (Fritz!Box, pfSense, OPNsense, OpenWrt, Pi-hole, etc.) may be blocking DNS answers that point to private IPs. Add a DNS rebinding exception or local DNS record for your domain.

---

## Mobile app

| Platform | Status |
| --- | --- |
| Android | Coming soon to Google Play (in review) |
| iPhone & iPad | Built and ready. It goes on the App Store once enough people want it: **[give it a 👍](https://github.com/minhaferzz/pairbasket/issues/28)** to vote and get notified |

The app works on its own, or connects to your server to stay in sync with the web app. Details and screenshots are in [mobile/README.md](mobile/README.md).

- **Quick pairing:** Go to **Settings → Mobile app → Connect the app** and scan the one-time QR code (valid for 10 minutes), or tap **Open in the PairBasket app** right from your phone's browser. You can disconnect individual devices from the same page.
- **Works offline:** The app keeps a local copy of your vault so you can open and copy codes without the server. Devices added offline sync automatically later.
- **Home & away switching:** Add an away address (such as Tailscale) and the app checks both at once, using your home server when it responds — no Wi-Fi name or location permission needed. Plain `http://` is only accepted for local-network and Tailscale addresses, and your key is only sent after the server proves it holds it.

---

## Access and security

Choose how PairBasket is protected using the `AUTH_MODE` environment variable:

| Mode | Who can access | Best for |
| --- | --- | --- |
| `none` *(default)* | Anyone who can reach the port | Home networks or private tailnets |
| `apikey` | Browsers unlock once with the API key; apps send `Authorization: Bearer <key>` | Exposing PairBasket without an auth proxy |
| `proxy` | Users authenticated by your reverse proxy (Authelia, Authentik, etc.), plus apps with an API key | Setups where a proxy already handles login (requires `TRUSTED_PROXY_IPS`) |

### Setting up an API key

Generate a key in **Settings → API key** (shown once — save it), or set `API_KEY` on the container (which also lets you recover a lost key). Changing the key signs out browsers and invalidates scripts, while paired phones keep working because they use their own keys.

> [!IMPORTANT]
> In `none` mode the key isn't enforced, and anyone on the network can generate a new one. Generate your key right before switching to `apikey` mode.

<details>
<summary>Built-in security protections (always on)</summary>

- **Brute-force protection:** 10 wrong keys within 5 minutes blocks that address for the rest of the 5-minute window (per visitor behind a trusted proxy).
- **Hardened cookies:** Login cookies are `HttpOnly`, `SameSite=Strict`, and `Secure` over HTTPS (including behind a TLS-terminating proxy in `TRUSTED_PROXY_IPS`).
- **Clickjacking & CSRF protection:** Other sites cannot frame PairBasket (allow your own dashboards via `FRAME_ANCESTORS`) or make state-changing requests without matching the origin or sending an `Authorization` header.
- **DNS rebinding protection:** In `none` mode, the API only answers to IP addresses, local names (`tower`, `*.local`, `*.lan`, `*.home.arpa`, `*.internal`, `*.ts.net`), and `ALLOWED_HOSTS`.
- **Backup privacy:** `.db` backups contain your pairing codes and stored API key — keep them as private as PairBasket itself.

</details>

---

## Data and backups

Everything is stored inside `/data`:

| Path | What's inside |
| --- | --- |
| `pairbasket.db` | SQLite database |
| `vault.json` | Human-readable mirror updated after every change (`AUTO_JSON_MIRROR=false` to disable) |
| `backups/` | Scheduled & manual snapshots (`.db` and `.json`), plus automatic pre-upgrade safety copies |
| `uploads/` | Sticker and device photos |
| `certs/` | Built-in HTTPS certificate |

Manage backups under **Settings → Backups** (schedule, **Back up now**, download, and preview-before-restore). Export formats:

- **JSON** — full vault data; can be re-imported (areas and categories match by name, so importing won't create duplicate rooms).
- **ZIP** — includes `vault.json` and photos (restore the `vault.json` inside; photos are not restored automatically).
- **CSV** — one row per code, for spreadsheets or password managers (export-only).

Devices in Trash are excluded from exports and `vault.json`, but preserved in `.db` snapshots.

<details>
<summary>Updates, image tags and rolling back</summary>

The image tags to pull:

| Tag | What it is |
| --- | --- |
| `latest` | The newest release. The Unraid template and `docker-compose.yml` use it, so you update when a release comes out. What changed is in the [changelog](CHANGELOG.md) and on [Releases](https://github.com/minhaferzz/pairbasket/releases). |
| `1.2` / `1.2.3` | A release line, or one exact release, to stay on it. |
| `edge` | Every change merged into `main`, as soon as it's merged. Newer, but may change daily and isn't released yet. |

Database migrations run automatically when a new version starts, right after saving a permanent `backups/pre-migration-…db` safety copy.

To roll back:
1. Stop the container.
2. Replace `pairbasket.db` with the `pre-migration-…db` copy, and delete `pairbasket.db-wal` and `pairbasket.db-shm`.
3. Start the previous container version.

PairBasket refuses to start against a database created by a newer version.

</details>

### Importing from other tools

**Z-Wave JS UI (standalone).** This is for Z-Wave JS UI running without Home Assistant. If you use Home Assistant, its SmartStart codes come through the Home Assistant integration, even when Z-Wave JS UI is the Z-Wave server underneath. In PairBasket, go to **Settings → Integrations → Z-Wave JS UI (standalone)** to either connect directly to Z-Wave JS UI's WS Server (turned on in Z-Wave JS UI under **Settings → Home Assistant → WS Server**, port `3000`, read-only with no login) or drop an exported `provisioningEntries.json` file (from **SmartStart → Export**). Either way, you preview and tick the entries you want before importing them. Each entry becomes a device with its DSK as a Z-Wave code; its name comes from the entry (or the product label in an exported file), and its location becomes an area (matched by name, so an existing "Kitchen" is reused). When connected to the WS Server, the dashboard also flags new SmartStart entries or connection problems. If a DSK is already saved, whether scanned from the sticker or typed, that device is left as it is. If it's in Trash, it comes back (unless another of its codes is on a live device). Z-Wave JS UI keeps only the DSK, not the QR text, so scanning the sticker later still matches the imported code. Devices added with only an S2 PIN aren't on the SmartStart list.

**Home Assistant.** In **Settings → Integrations → Home Assistant**, connect with Home Assistant's address and a long-lived access token (made in Home Assistant under your profile → Security). **Match devices** then reads Home Assistant's device list and suggests which device is which, by serial number, maker and model, or name and area; you check them and link them all at once, and find the rest with a search. It also lists Home Assistant's Matter, Z-Wave and HomeKit devices you haven't saved codes for yet, to add or link, or to **Ignore** if you don't want codes for them (the ignore list is kept on the server and in backups). Without a connection, link a device by hand: edit it, choose **Link to Home Assistant** under **Linked to**, and paste the address of the device's page in Home Assistant (with one, pick it from a list). A linked device's empty manufacturer, model, serial number and area can be filled in from its Home Assistant device: one at a time with **Fill blanks from Home Assistant** in its Edit dialog, or all at once with **Fill blanks** on the Home Assistant page. **Match devices** fills them as it links, unless you untick **Fill blanks from Home Assistant**. Only empty fields are filled, and an area PairBasket doesn't have is added only when you say so. Once linked, a dashboard card can open its codes with a link such as `https://<pairbasket>/#device/homeassistant/{{ device_id('light.pantry') }}`. **Settings → Integrations → Home Assistant** has a card to copy, with your server's address in it.

**Scripts.** To bring codes in from your own scripts, see **[Importing from a script](IMPORT_FORMAT.md)**. It covers adding one device (`POST /api/v1/devices`), sending a whole list of devices that's matched to what you already have (`POST /api/v1/import/devices`), and importing a list of Z-Wave DSKs (`POST /api/v1/import/zwave-js-ui`), with examples you can copy. The same guide is in the app under **Settings → Integrations → Your own scripts**, with your server's address already in the commands.

---

## Configuration

All settings are environment variables, and the defaults work for most setups. If a value is invalid (such as a misspelled `AUTH_MODE` or a non-numeric port), PairBasket refuses to start and logs each error rather than guessing.

### Common settings

| Variable | Default | Description |
| --- | --- | --- |
| `AUTH_MODE` | `none` | `none`, `apikey`, or `proxy` ([details](#access-and-security)) |
| `API_KEY` | | Fixed API key (at least 20 random chars, e.g. `openssl rand -base64 32`). Can also be generated in Settings |
| `TRUSTED_PROXY_IPS` | | Reverse proxy IPs or IPv4 CIDRs, comma- or space-separated (e.g. `172.16.0.0/12`). List IPv6 addresses singly. Required for `proxy` mode |
| `ALLOWED_HOSTS` | | `none` mode only: extra hostnames used to access PairBasket (`pairbasket.example.com`, `*.example.com`) |
| `TZ` | `America/Chicago` | Time zone for backup schedules and timestamps |
| `PUID` / `PGID` | `99` / `100` | Owner of files in `/data` |

<details>
<summary>All other environment variables (HTTPS, backups, dashboards, advanced)</summary>

| Variable | Default | Description |
| --- | --- | --- |
| `AUTO_TLS` | `false` (`true` in compose & Unraid) | Serve built-in HTTPS with a generated certificate |
| `PUBLIC_HTTPS_PORT` | `8443` | HTTPS port advertised to phones for live camera scanning |
| `TLS_SANS` | | Extra names for the generated certificate, e.g. `IP:192.168.1.50,DNS:tower.local` |
| `TLS_CERT_PATH` / `TLS_KEY_PATH` | `/data/certs/cert.pem` / `key.pem` | Paths to your own TLS certificate and key |
| `FRAME_ANCESTORS` | | Sites allowed to embed PairBasket in a frame (e.g. `http://homeassistant.local:8123`) |
| `DCL_LOOKUP_ENABLED` | `true` | Look up Matter maker and model names from the public CSA DCL (the default; once it's switched in **Settings → Integrations → Matter device lookup**, that choice wins) |
| `AUTO_JSON_MIRROR` | `true` | Keep `/data/vault.json` updated after every change |
| `AUTO_BACKUP_CRON` | `0 3 * * *` | Cron schedule for automatic snapshots |
| `AUTO_BACKUP_RETENTION` | `14` | Number of snapshots to keep (scheduled and manual; pre-upgrade copies aren't counted) |
| `TRASH_RETENTION_DAYS` | `30` | Days deleted devices stay in Trash |
| `SYNC_TOMBSTONE_MAX` | `50000` | Deletions remembered for mobile sync; apps behind the oldest tombstone do a full refresh |
| `PORT` / `HTTPS_PORT` | `3000` / `3443` | Ports inside the container |
| `DATA_DIR` | `/data` | Data directory inside the container |
| `DEBUG_ERRORS` | `false` | Include full error messages in API responses (troubleshooting only — may expose file paths) |

</details>

---

## API

PairBasket includes interactive docs at `/api/docs` and an OpenAPI 3.1 spec at `/api/v1/openapi.json` for generating typed clients. Authenticate scripts with `Authorization: Bearer <key>` using the key from **Settings → API key** (paired phones use scoped keys that can sync and manage the vault without changing server settings or downloading `.db` backups).

<details>
<summary>API overview & key endpoints</summary>

- **Codes:** Every device has a non-empty `codes` array (primary first). Create a device with `codes: [{ "payload": "MT:…" }]` (QR payload or digits). `PATCH /api/v1/devices/{id}` replaces the set (keep existing with `{ "id" }`, add with `{ "payload" }`); `POST` / `DELETE /api/v1/devices/{id}/codes` modify a single code. `POST /api/v1/parse` validates without saving, and `POST /api/v1/devices/merge` combines devices.
- **Sync:** `GET /api/v1/sync/pull?since=<seq>` paginates changes and permanent deletions; `POST /api/v1/sync/push` applies client mutations idempotently (`applied`, `merged`, `gone`, or `invalid`); `GET /api/v1/meta` returns `syncSeq`. `GET /api/v1/devices?updatedSince=<time>` is also supported.
- **Search & Trash:** `GET /api/v1/devices` supports `q`, `unsorted=true`, `areaId`, `categoryId`, `tag`, `status`, and `protocol`. Deleting moves a device to Trash; `POST /api/v1/trash/{id}/restore` restores it.
- **Errors:** Returned as `{ "error": { "code", "message", "details" } }` (e.g. `409 DUPLICATE_PAYLOAD`, `422 INVALID_PAIRING_CODE`, `422 LAST_CODE`, `401 UNAUTHORIZED`, `429 TOO_MANY_ATTEMPTS`). Unexpected errors include an `errorId` matching the container log.

</details>

---

## Development

Requires **Node.js 24** (see [`.nvmrc`](.nvmrc)).

```bash
npm install
npm run build --workspace=shared   # once: server and web use the built package
npm run dev                        # server on :3000 + web app with hot reload
```

Useful scripts:

```bash
npm test
npm run typecheck
npm run lint
npm run format                     # Prettier (checked by CI)
npm run build
```

The repo has three workspaces: `shared` (code parsing & types), `server` (Hono API & SQLite), and `web` (React UI). The mobile app in [`mobile/`](mobile/README.md) has its own lockfile and is excluded from the Docker image.

See [CONTRIBUTING.md](CONTRIBUTING.md) for guidelines and [SECURITY.md](SECURITY.md) for reporting vulnerabilities.

## License

PairBasket is open source under the [Apache License 2.0](LICENSE). See [NOTICE](NOTICE).
