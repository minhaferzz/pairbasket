# MatterVault

Self-hosted vault for storing, decoding, organizing, and printing Matter pairing QR codes (`MT:...`) and manual setup codes (11-digit & 21-digit). Built for homelabs, Docker, and Unraid with SQLite persistence, an automatic human-readable `/data/vault.json` mirror, and a clean OpenAPI 3.1 REST API.

---

## Features

- **Matter Code Decoder**: Parses standard `MT:` QR payloads and 11/21-digit manual pairing codes directly in the browser and on the server — extracting Passcode, Discriminator, Vendor ID, Product ID, and Commissioning Flow.
- **CSA DCL Enrichment**: Optionally looks up public Vendor & Product names from the Connectivity Standards Alliance Distributed Compliance Ledger (`DCL_LOOKUP_ENABLED=true`) without ever transmitting your PINs or discriminators.
- **Add a device in two steps**: first get the code (**Camera**, **Photo**, or **Type code**), then fill in one **Details** form with the code pinned at the top (**Change** goes back). **Save & add another** saves and returns straight to step 1, keeping the room and category.
  - Live camera QR scanner (with built-in HTTPS support via `AUTO_TLS` for mobile browsers on LAN)
  - Multi-pass image QR decoding (PNG/JPG/HEIC label photos)
  - Typed codes are checked as you type (checksum locally, then the server after a short pause)
  - **Scan several devices**: a switch in the scanner that saves each code the moment it's read, then keeps scanning, optionally straight into a chosen room. Works with the live camera, Take photo, and uploads. A **N saved · Review** link jumps to **Incomplete** to add names and categories
- **Quick Re-pair Mode**: Click any device for a high-contrast QR modal, formatted `XXXX-XXX-XXXX` manual code, copyable QR payload (`MT:...`), and downloadable QR PNG.
- **Organize & Bulk Edit**:
  - Filter by **All**, **Incomplete**, **Rooms**, **Categories**, **Tags**, or **Retired** status
  - Pin favorites (`★`) and sort by Recently Updated, Name, Room, or Newest
  - Switch between **Grid**, **List**, and collapsible **By Room** views
  - Multi-select **Bulk Edit** to assign Rooms, Categories, Status, or append Tags across multiple devices at once
- **Trash with Undo**: Deleting a device (one or many) moves it to **Settings → Trash** with its photos, with an **Undo** right after. Trashed devices can be restored for `TRASH_RETENTION_DAYS` (30 by default) before they are removed for good. Deleting a room, category, or tag asks first and says how many devices it affects.
- **Printable Emergency Binder**: One-click **Print Sheet** view formatted for multi-device hardcopy backup.
- **Disaster-Safe Backups**:
  - SQLite WAL database (`/data/mattervault.db`)
  - Automatic atomic `/data/vault.json` mirror on every change
  - Scheduled WAL-safe SQLite + JSON snapshots (`/data/backups/`) with per-snapshot JSON/DB download links in **Settings → Backups**
  - Full JSON & ZIP (including uploaded box/label photos) export and dry-run preview import
- **API & Auth Ready**: Interactive OpenAPI 3.1 documentation at `/api/docs` (`/api/v1/openapi.json`), three auth modes (`none` for a trusted LAN, `apikey` for a key-protected vault with a one-time browser unlock, `proxy` for reverse-proxy header auth), and a Bearer `API_KEY` pairing QR for mobile clients.

---

## Quick Start (Docker Compose)

```yaml
services:
  mattervault:
    image: ghcr.io/emptytea/mattervault:latest # or build: .
    container_name: mattervault
    restart: unless-stopped
    ports:
      - "8484:3000" # HTTP Web UI & API
      - "8443:3443" # Self-signed HTTPS (for live mobile camera scanning on LAN)
    volumes:
      - ./data:/data
    environment:
      - PUID=99
      - PGID=100
      - TZ=America/Chicago
      # none = open on a trusted LAN | apikey = require the key | proxy = behind an authenticating proxy
      - AUTH_MODE=none
      # Required for AUTH_MODE=proxy — the address(es) your reverse proxy connects from:
      # - TRUSTED_PROXY_IPS=172.16.0.0/12
      - AUTO_TLS=true
      - PUBLIC_HTTPS_PORT=8443
      - AUTO_JSON_MIRROR=true
      - DCL_LOOKUP_ENABLED=true
      - AUTO_BACKUP_CRON=0 3 * * *
      - AUTO_BACKUP_RETENTION=14
      - TRASH_RETENTION_DAYS=30
      # - TLS_SANS=IP:192.168.1.50,DNS:mattervault.local
      # - API_KEY=your-mobile-bearer-token  # required when AUTH_MODE=apikey
```

Start the container:

```bash
docker compose up -d
```

Then open `http://localhost:8484`. For scanning with a phone's live camera, see [Live camera over HTTPS](#live-camera-over-https).

---

## Live camera over HTTPS

Phone browsers only allow the **live** camera on HTTPS. Over plain HTTP, MatterVault still works: **Take photo** opens the phone's own camera app, and the sticker is read on the device. For live scanning, pick one of these, easiest first.

### 1. Tailscale Serve (about 10 minutes)

1. In the Tailscale admin console, turn on **MagicDNS** and **HTTPS Certificates**.
2. Serve MatterVault on your tailnet: Unraid 7's container settings have a Tailscale section with a Serve option, or run `tailscale serve --bg 8484` on the host.
3. Open `https://<machine>.<tailnet>.ts.net` on your phone. The certificate is trusted, so the camera just works.

MatterVault needs no settings for this (`.ts.net` names are always allowed). Each phone needs the Tailscale app connected.

### 2. Your reverse proxy (15 minutes if you already run one)

Add a proxy host such as `vault.example.com` → `http://<server>:8484` with a Let's Encrypt certificate. If the vault isn't reachable from the internet, use a **DNS challenge** (an API token from your DNS provider, such as Cloudflare). Then set:

- `ALLOWED_HOSTS=vault.example.com` (if you use `AUTH_MODE=none`)
- `TRUSTED_PROXY_IPS=<your proxy's IP>`, so the session cookie is `Secure` and wrong-key limits apply per real visitor

> [!TIP]
> **If the name works on your laptop but not your phone,** your router or DNS filter is probably blocking DNS answers that point to private IPs (rebinding protection on Fritz!Box, pfSense/OPNsense, OpenWrt, or Pi-hole). Add an exception for your domain, or create a local DNS record for it.

### 3. The built-in HTTPS port (no setup)

With `AUTO_TLS=true` (the default in the compose file and the Unraid template), MatterVault also serves HTTPS on `8443` with its own self-signed certificate.

- **On a phone over plain HTTP,** the scanner offers **Take photo** and **Use live camera (HTTPS)**. The first time you switch, the browser warns about the certificate. Accept it once and you land straight in the scanner, camera running.
- **After that, Add goes straight to the HTTPS scanner** on phones whose browser remembers the certificate. Tested on Chrome for Android and Safari on iOS. If a browser forgets the certificate (Safari may, after a restart), the scanner shows the HTTPS button again.
- **Your Light or Dark choice comes with you.** Browsers keep settings separately for the HTTP and HTTPS addresses, so the switch passes the theme along. The page reloads on the switch, but without a flash of the wrong theme.
- **Desktops are never redirected.** Upload and paste work over HTTP.

Set `TLS_SANS` (e.g. `IP:192.168.1.50,DNS:tower.local`) to include your server's address in the generated certificate.

---

## Unraid Deployment

An Unraid Community Applications template is included at [`unraid/mattervault.xml`](unraid/mattervault.xml).

1. In Unraid, go to **Docker → Add Container** (or import `unraid/mattervault.xml` into `/boot/config/plugins/dockerMan/templates-user/`).
2. Map `/data` to `/mnt/user/appdata/mattervault` (defaults to `PUID=99` / `PGID=100`).
3. Keep port `8484 -> 3000` (HTTP) and optionally `8443 -> 3443` (HTTPS) if you want built-in TLS for mobile camera scanning without a reverse proxy.
4. If accessing Unraid by LAN IP/hostname over HTTPS, optionally set `TLS_SANS` (for example `IP:192.168.1.50,DNS:tower.local`) so the auto-generated certificate includes your server's SANs.

---

## Environment Variables

| Variable | Default | Description |
| --- | --- | --- |
| `PORT` | `3000` | Internal HTTP server port |
| `DATA_DIR` | `./data` (`/data` in Docker) | Root directory for SQLite DB, mirror JSON, certs, uploads, and backups |
| `PUID` / `PGID` | `99` / `100` (Docker) | File ownership UID/GID applied by `docker-entrypoint.sh` |
| `TZ` | `America/Chicago` | Container timezone for snapshot schedules and timestamps |
| `AUTO_TLS` | `false` (`true` in compose/Unraid) | Generates self-signed TLS certs in `/data/certs` and starts an HTTPS listener |
| `HTTPS_PORT` | `3443` | Internal HTTPS listener port when `AUTO_TLS=true` |
| `PUBLIC_HTTPS_PORT` | `8443` | Host HTTPS port the scanner's **Use live camera (HTTPS)** button and the automatic switch on phones go to |
| `TLS_SANS` | _(empty)_ | Extra SubjectAltNames for generated certs (e.g. `IP:192.168.1.50,DNS:mattervault.local`) |
| `TLS_CERT_PATH` / `TLS_KEY_PATH` | `/data/certs/cert.pem`, `key.pem` | Custom TLS certificate/key paths |
| `AUTH_MODE` | `none` | `none` = open on a trusted LAN, `apikey` = require the API key (Bearer or browser unlock), `proxy` = require a `Remote-User` / `X-Forwarded-User` header from `TRUSTED_PROXY_IPS` |
| `TRUSTED_PROXY_IPS` | _(empty)_ | **Required for `AUTH_MODE=proxy`.** Comma-separated IPs or IPv4 CIDRs your reverse proxy connects from (e.g. `172.16.0.0/12`). Identity headers from any other address are rejected, because any client that can reach the port directly can set them. |
| `API_KEY` | _(empty)_ | Optional static Bearer token for `/api/v1/*` (can also be generated/rotated in Settings) |
| `AUTO_JSON_MIRROR` | `true` | Atomically syncs `/data/vault.json` after every database write |
| `DCL_LOOKUP_ENABLED` | `true` | Queries public CSA DCL (`on.dcl.csa-iot.org`) for Vendor/Product metadata. Results are cached: found products for 30 days, unknown ones for 24 hours. If the DCL is unreachable, lookups pause for 5 minutes instead of slowing every scan. |
| `AUTO_BACKUP_CRON` | `0 3 * * *` | Cron schedule for automatic WAL-safe `.db` + `.json` snapshots |
| `AUTO_BACKUP_RETENTION` | `14` | Maximum number of scheduled `.db` and `.json` snapshots kept in `/data/backups` |
| `ALLOWED_HOSTS` | _(empty)_ | Only for `AUTH_MODE=none`. Extra hostnames the API answers to, comma-separated (`vault.example.com`, `*.example.com`). IP addresses, plain machine names (`tower`), `localhost`, and `.local` / `.lan` / `.home.arpa` / `.internal` / `.ts.net` names always work. Anything else gets a `421` naming the value to add. This blocks DNS-rebinding attacks from websites you visit. |
| `FRAME_ANCESTORS` | _(empty)_ | Sites allowed to show MatterVault inside a frame, such as a Home Assistant iframe panel or a Homarr dashboard (`http://homeassistant.local:8123`). By default only MatterVault itself may frame it. Only full `http(s)://host[:port]` origins are accepted. |
| `TRASH_RETENTION_DAYS` | `30` | Days a deleted device stays in **Settings → Trash** (restorable, photos kept) before it is purged for good. Purging runs at startup and every 6 hours. |
| `DEBUG_ERRORS` | `false` | Returns the underlying message on unexpected `500`s instead of a generic one. Troubleshooting only — the detail can include filesystem paths and SQL. Unexpected errors are always logged in full with an `errorId` that matches the one in the response. |

---

## Data Storage & Backups

Everything lives under `/data` (mapped to `./data` or `/mnt/user/appdata/mattervault`):

- `/data/mattervault.db` — Primary SQLite database (WAL mode)
- `/data/vault.json` — Human-readable atomic JSON mirror kept in sync on edits
- `/data/backups/` — Timestamped `mattervault-<timestamp>.db` and `.json` snapshots, plus any `pre-migration-v<from>-to-v<to>-<timestamp>.db` safety copies (see below)
- `/data/uploads/` — Device label photos attached to records
- `/data/certs/` — Auto-generated self-signed TLS certificate & key (when `AUTO_TLS=true`)

From **Settings → Backups** in the web UI, you can export JSON or full ZIP archives, preview-import a JSON export (`skip` or `overwrite`), trigger an immediate snapshot, and download individual historical `.json` or `.db` snapshots.

Exports, the `vault.json` mirror, and JSON snapshots contain only live devices, not ones in Trash. The `.db` snapshots contain everything, Trash included. Importing a file that contains a device currently in Trash restores it, under either strategy. Rooms and categories in the file are matched to yours by name, so importing from another MatterVault doesn't create a second "Kitchen".

### Schema upgrades

The database schema is versioned with SQLite's `PRAGMA user_version`, and new versions of MatterVault upgrade it automatically at startup. Before changing an existing vault, MatterVault writes a full copy to `/data/backups/pre-migration-v<from>-to-v<to>-<timestamp>.db` and logs the path. These copies are never pruned automatically, so delete old ones yourself once you're happy with an upgrade. To roll back, stop the container, replace `/data/mattervault.db` with the copy (and remove `mattervault.db-wal` / `-shm`), and run the previous image.

Upgrading to schema v3 enforces one live device per pairing code. If your vault already has duplicates (for example from an import before this check existed), the upgrade keeps the favorite, or else the most recently edited copy, moves the others to **Settings → Trash**, and logs how many it moved.

MatterVault refuses to start on a database written by a **newer** version, rather than risk damaging it. Upgrade instead, or restore a backup taken with your version.

---

## API & Authentication

- **Interactive API Docs**: `/api/docs` (Scalar UI)
- **OpenAPI 3.1 Spec**: `/api/v1/openapi.json`. It covers every `/api/v1` route, including photo upload and download (`/api/v1/devices/{id}/images/{kind}`) and `GET /api/v1/export`, and declares Bearer auth, so a generated client sends the key. A test fails if a route is ever left out.
- **Health Check**: `GET /api/health`
- **Trash**: `DELETE /api/v1/devices/{id}` and `POST /api/v1/devices/bulk-delete` move devices to Trash rather than deleting them. `GET /api/v1/trash` lists them with a `purgeAt` date. `POST /api/v1/trash/{id}/restore` (or `POST /api/v1/trash/restore` with `{ "ids": [...] }`) brings them back, and returns `409 DUPLICATE_PAYLOAD` if a live device now has the same pairing code. `DELETE /api/v1/trash/{id}` and `DELETE /api/v1/trash` delete permanently.
- **Filters**: `GET /api/v1/devices` accepts `?q=` (the same search as the web app, including room, category, and tag names), `?unsorted=true` (the web's **Incomplete**: missing a name, room, or category, and not retired), `?roomId=`, `?categoryId=`, `?tag=`, and `?status=`.
- **Delta sync**: `GET /api/v1/meta`'s `lastModified` moves on any device, room, category, or tag change. `GET /api/v1/devices?updatedSince=<iso>` also returns devices deleted since then, with `deletedAt` set, so a client knows to drop them. A device leaves Trash for good after `TRASH_RETENTION_DAYS`. A client that hasn't synced for longer than that (see `trashRetentionDays` in `GET /api/v1/meta`) should do a full re-sync.
- **Authentication**:
  - `AUTH_MODE=none`: Open on trusted LAN/VPN. An API key generated in Settings is **not** enforced in this mode — anyone who can reach the port has full access. Use it only where the network is the boundary.
  - `AUTH_MODE=apikey`: `/api/v1/*` requires `Authorization: Bearer <key>` or a browser session. Browsers are prompted to unlock once per device and receive an `HttpOnly`, `SameSite=Strict` cookie; rotating the key signs every browser out. Set `API_KEY`, or generate one in Settings before switching.
  - `AUTH_MODE=proxy`: Requires `Remote-User` or `X-Forwarded-User` from a reverse proxy (Authelia, Authentik, Caddy, Nginx, Tailscale Serve), **or** `Authorization: Bearer <API_KEY>` for `/api/v1/*`. You must also set `TRUSTED_PROXY_IPS`; without it the identity header is ignored, since the published HTTP port is reachable without going through the proxy.
  - Generate or rotate a mobile Bearer key under **Settings → API** to display a pairing QR code.
- **Hardening, in every mode**:
  - **Wrong keys are limited per client.** 10 wrong keys in 5 minutes, through the unlock screen or a `Bearer` header, gets `429` until the window passes. Behind a proxy listed in `TRUSTED_PROXY_IPS`, the client is identified from `X-Forwarded-For`, so one attacker can't lock everyone out. That header is ignored from anyone else.
  - **The session cookie is `Secure` whenever the browser used HTTPS**, including behind a TLS-terminating proxy in `TRUSTED_PROXY_IPS` that sends `X-Forwarded-Proto: https`.
  - **Responses carry `X-Content-Type-Options: nosniff`, `Referrer-Policy: same-origin`, and `Content-Security-Policy: frame-ancestors 'self'`** (plus `FRAME_ANCESTORS`), so other sites can't frame the app to trick clicks.
  - **DNS-rebinding guard (`AUTH_MODE=none` only).** The API answers only to IPs, local names, and `ALLOWED_HOSTS`. In `apikey` and `proxy` modes a rebinding page has no key or login, so any hostname works there.

> [!NOTE]
> **Generate Key is open in `AUTH_MODE=none`**, like everything else in that mode. Before switching to `apikey`, generate a fresh key (or set `API_KEY`) yourself, so nobody else on the network can have seen it. Snapshot backups (`.db`) contain the stored key, as they contain every pairing code. Keep them as private as the vault. The JSON export and `vault.json` do not contain it.

> [!IMPORTANT]
> **Generate the key before switching to `AUTH_MODE=apikey`.** Create it under **Settings → API & Mobile Pairing** while still in `none` or `proxy` mode and save it somewhere — it is shown only once. If you switch first there is no way to generate one through the UI, and the server will log an error saying so. To recover, set `API_KEY` on the container to a new value and restart: it overrides whatever is stored.

### Error Responses

Every error — validation, auth, not-found, and unexpected failures alike — uses one envelope:

```json
{ "error": { "code": "INVALID_REFERENCE", "message": "That room no longer exists. …", "details": { "field": "roomId", "id": "…" } } }
```

| Status | Typical `code` | Meaning |
| --- | --- | --- |
| `400` | `VALIDATION_ERROR`, `HTTP_ERROR` | Request body or query failed schema validation, or was malformed |
| `401` | `UNAUTHORIZED` | Missing or invalid credentials for the current `AUTH_MODE` |
| `404` | `NOT_FOUND` | No such device, snapshot, or image (a device in Trash counts as not found everywhere except the `/trash` routes) |
| `409` | `DUPLICATE_PAYLOAD`, `DUPLICATE_ROOM` | That pairing code or name is already in the vault. Returned on create, on editing a device's code to one another device holds, and on restoring from Trash. `details.existingDeviceId` names the device that has it. The database enforces one live device per code, so this holds even for concurrent requests. |
| `422` | `INVALID_MATTER_PAYLOAD`, `INVALID_REFERENCE` | Bad Base38/Verhoeff code, or a `roomId`/`categoryId` that no longer exists |
| `429` | `TOO_MANY_ATTEMPTS` | Too many failed unlock attempts from one address |
| `500` | `INTERNAL_ERROR` | Unexpected failure — see below |

Unexpected `500`s deliberately **do not** include the underlying error message, which can carry filesystem paths and SQL. They return an opaque `details.errorId` that matches a fully-logged line in the container output:

```
[MatterVault] Unhandled error 3f2a…  on GET /api/v1/devices: <full error>
```

Set `DEBUG_ERRORS=true` to return the real message instead while troubleshooting.

---

## Local Development

Requires Node.js 20+.

```bash
npm install
npm run build --workspace=shared   # required once: server and web import shared from dist/
npm run dev        # Runs server (:3000) and Vite web dev server
npm run typecheck  # Builds shared and typechecks shared, server, web
npm test           # Runs the shared, server, and web test suites
npm run build      # Builds all workspaces for production
```
