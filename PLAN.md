# MatterVault — Architecture & Implementation Plan

A self-hosted, Unraid-ready web application and API-first backend for capturing, decoding, organizing, displaying, printing, and backing up **Matter** pairing QR codes and manual setup codes (inspired by [Rematters-Docker](https://github.com/Rematters/Rematters-Docker)), with a native mobile app planned for Phase 2.

---

## 1. Overview

**MatterVault** solves the long-term smart-home problem of losing Matter setup stickers and manual pairing codes from device boxes and manuals. It is designed around two guiding principles:

1. **Zero-Friction Unraid Self-Hosting**: Runs as a single lightweight container with a single `/data` mount, SQLite primary storage, an automatic human-readable `/data/vault.json` mirror, and clean integration with existing Unraid Appdata Backup / Duplicacy off-site workflows.
2. **API-First for Native Mobile**: Every backend endpoint is documented with OpenAPI 3.1 from day one so Phase 2 native iOS/Android clients can generate typed SDKs, scan with native macro cameras without LAN HTTPS browser restrictions, and cache the vault offline.

---

## 2. Architecture & Tech Stack (Single-Container TypeScript Monolith)

| Layer | Technology | Rationale |
| :--- | :--- | :--- |
| **Backend & Static Server** | **Node.js 22 LTS** + **Hono** (`@hono/node-server`) | Lightweight, fast single HTTP server on port `3000` serving both `/api/v1/*` and the built React static bundle. |
| **API Docs & Validation** | **`@hono/zod-openapi`** + **`@scalar/hono-api-reference`** | Zod schemas serve as the single source of truth for runtime validation, TypeScript types, OpenAPI 3.1 (`/api/v1/openapi.json`), and interactive docs (`/api/docs`) with zero doc drift. |
| **Frontend UI** | **React 19** + **Vite** + **TypeScript** + **Tailwind CSS** | Snappy, responsive UI for rapid mobile scanning and desktop organization. |
| **QR Scanning** | **`zxing-wasm`** (sole unified decoder) | One consistent decoding pipeline across live camera and uploaded images on iOS Safari, Android Chrome, Firefox, and desktop (avoids uneven `BarcodeDetector` support). |
| **Image Resizing** | Browser-side Canvas resizing + EXIF orientation | Eliminates server-side `sharp` (which leaves out HEVC/HEIC prebuilds for licensing reasons and adds native `arm64` Alpine build overhead; iOS converts HEIC to JPEG on file input automatically). |
| **Storage (Primary)** | **SQLite** (WAL mode) via `better-sqlite3` + **Drizzle ORM** | ACID-safe single-file DB (`/data/mattervault.db`), zero separate DB container, safe snapshots via `.backup()` / `VACUUM INTO` (never raw file copies in WAL mode). |
| **Auto JSON Mirror** | Atomic `/data/vault.json` sync service | Automatically writes a clean, human-readable JSON mirror on every mutation (`vault.json.tmp` -> `fsync` -> `rename`, debounced; `AUTO_JSON_MIRROR=true`), ready for SMB inspection or Duplicacy backup. |
| **Matter Module (`shared/`)** | TypeScript Base38 + TLV + Verhoeff module | Decodes `MT:` Base38 payloads, reads optional TLV Tag `0` (`serial_number`), handles `*`-concatenated multi-payloads (`MT:...*MT:...`), validates 11/21-digit Verhoeff codes, and performs strictly **one-way** QR -> 11-digit manual code derivation. |
| **QR & Print Output** | `qrcode` (SVG/PNG) + `@media print` view | High-contrast scannable QR regeneration and a printable binder / electrical-panel reference sheet. |
| **Container** | Multi-stage `node:22-alpine` (`linux/amd64` + `linux/arm64`) | Unraid `PUID=99`/`PGID=100` support, single `/data` volume, built-in `GET /api/health`. |

> [!NOTE]
> **Why QR -> Manual Code is Strictly One-Way**
> An 11-digit manual code carries only **4 bits** of the 12-bit discriminator (short discriminator) plus the 27-bit passcode, and omits the Vendor ID (VID), Product ID (PID), and discovery flags entirely. Even a 21-digit manual code omits the full 12-bit discriminator and discovery bitmask. Reconstructing a QR code from a manual code would point Matter controllers at the wrong discriminator. Therefore, devices entered with only a manual code render a dedicated **"Manual Code Only"** re-pairing view rather than synthesizing an invalid QR.

### High-Level System Architecture

```mermaid
flowchart LR
    subgraph WebClient["Web Browser (Desktop & Mobile)"]
        UI["React + Tailwind UI"]
        Scanner["zxing-wasm Camera / Upload + Canvas Resize"]
        Print["Printable Reference Sheet (@media print)"]
    end

    subgraph MobileClient["Phase 2: Native Mobile App (iOS / Android)"]
        NativeCam["Native Camera (AVFoundation / CameraX)"]
        OfflineStore["Local Offline Cache (Delta Sync)"]
        GeneratedSDK["Typed Client (from /api/v1/openapi.json)"]
    end

    subgraph Container["MatterVault Container (Unraid, Port 3000)"]
        Hono["Hono + @hono/zod-openapi Server"]
        Docs["Scalar API Docs (/api/docs) & OpenAPI 3.1"]
        Core["Device, Parse, Export & Snapshot Services"]
        DCLCache["Local DCL VID/PID Cache"]
    end

    subgraph Storage["Unraid Volume (/mnt/user/appdata/mattervault -> /data)"]
        DB[("SQLite WAL (mattervault.db)")]
        Mirror["Auto JSON Mirror (/data/vault.json)"]
        Uploads["Sticker / Device Photos (/data/uploads)"]
        Backups["Safe Snapshots via .backup() (/data/backups)"]
    end

    subgraph External["Optional External Services"]
        DCL["CSA DCL REST API (VID/PID only)"]
        Duplicacy["Existing Unraid Backup (Appdata / Duplicacy)"]
    end

    UI <--> Hono
    Scanner --> UI
    UI --> Print
    NativeCam --> GeneratedSDK
    GeneratedSDK <--> OfflineStore
    GeneratedSDK <-- "Bearer API Key + /api/v1/*" --> Hono
    Hono --> Docs
    Hono --> Core
    Core <--> DB
    Core -- "Atomic tmp + fsync + rename" --> Mirror
    Core <--> Uploads
    Core -- "better-sqlite3 .backup()" --> Backups
    Core <--> DCLCache
    DCLCache -. "VID + PID only (never PINs)" .-> DCL
    Storage -. "Existing off-site sync" .-> Duplicacy
```

---

## 3. Data Model (SQLite)

Designed for **Matter first**, with `qr_payload` and/or `manual_code` as the single source of truth—volatile decoded values (`discriminator`, `passcode`, `commissioning_flow`, `discovery_capabilities`) are decoded on read rather than duplicated into columns that can drift apart or expose passcodes separately.

### Primary Tables

1. **`devices`**
   - `id` (`TEXT PRIMARY KEY`, UUIDv7)
   - `name` (`TEXT`, nullable — optional so **Scan several devices** can save each code straight away; unnamed devices show under **Incomplete**)
   - `protocol` (`TEXT NOT NULL DEFAULT 'matter'` — extensible for future protocols)
   - `qr_payload` (`TEXT`, nullable — e.g., `MT:Y.K9042C00KA0648G00` or `*`-joined multi-payload)
   - `manual_code` (`TEXT`, nullable — formatted 11- or 21-digit setup code, e.g., `3497-011-2332`)
   - `vendor_id` (`INTEGER`, nullable — cached on write for filtering and DCL lookups)
   - `product_id` (`INTEGER`, nullable — cached on write for filtering and DCL lookups)
   - `category_id` (`TEXT FK -> categories.id`, nullable)
   - `room_id` (`TEXT FK -> rooms.id`, nullable)
   - `location_detail` (`TEXT`, nullable — e.g., *"Behind TV console, top outlet"*)
   - `manufacturer` (`TEXT`, nullable — auto-filled from DCL or manual)
   - `model` (`TEXT`, nullable — auto-filled from DCL or manual)
   - `serial_number` (`TEXT`, nullable — auto-filled from optional Matter TLV Tag `0` when present)
   - `status` (`TEXT NOT NULL DEFAULT 'active'` — `'active' | 'storage' | 'retired'`)
   - `is_favorite` (`INTEGER NOT NULL DEFAULT 0`)
   - `notes` (`TEXT`, nullable — Markdown supported: factory reset steps, wiring notes, etc.)
   - `sticker_image_path` (`TEXT`, nullable)
   - `device_image_path` (`TEXT`, nullable)
   - `purchase_date` (`TEXT`, nullable)
   - `created_at` (`TEXT NOT NULL`, ISO-8601 UTC)
   - `updated_at` (`TEXT NOT NULL`, ISO-8601 UTC — also bumped on delete and restore, so delta sync sees both)
   - `deleted_at` (`TEXT`, nullable — set when the device is in **Trash**; see *Soft Delete* below)

2. **`rooms`** — `id`, `name`, `floor`, `icon`, `sort_order`
3. **`categories`** — `id`, `name` (pre-seeded: Lighting, Plugs, Switches, Sensors, Locks, Climate, Bridges/Hubs, Appliances, Other), `icon`, `color`
4. **`tags`** + **`device_tags`** — Single unified tagging system covering ecosystems (*Home Assistant*, *Apple Home*, *Google Home*), transports (*Thread*, *Wi-Fi*), and custom labels (*Outdoor*, *Critical*).
5. **`dcl_cache`** — `(vendor_id, product_id) -> vendor_name, product_name, device_type, fetched_at`. A row with neither name is a cached "not found". Hits expire after 30 days, misses after 24 hours.
6. **`backup_logs`** — `id`, `kind`, `status`, `file_path`, `size_bytes`, `created_at`, `error_message`
7. **`settings`** — key-value preferences (`auto_json_mirror`, `dcl_lookup_enabled`, `backup_cron`, `backup_retention`, `api_key_hash`, etc.)

### Schema Migrations

The schema version lives in SQLite's `PRAGMA user_version`. `server/src/db/migrations.ts` holds a numbered, forward-only list of migrations, and they run at boot:

- `1_baseline`: the original schema, all `IF NOT EXISTS`. It adopts databases created before migrations existed (version `0` with tables already present) without changing them.
- `2_device_soft_delete`: adds `devices.deleted_at` and `idx_devices_deleted_at`.
- `3_unique_live_pairing_codes`: partial `UNIQUE` indexes on `qr_payload` and on `manual_code`, both `WHERE deleted_at IS NULL`. The database itself now guarantees at most one live device per pairing code. Before building them, the migration resolves any existing live duplicates. In each group it keeps the favorite, or else the most recently edited device, and moves the rest to Trash, so they stay restorable and are also in the pre-migration copy.

Each migration runs in its own transaction together with its `user_version` bump, so a failure leaves the database at the previous version. Before migrating an existing vault, a full `VACUUM INTO` copy goes to `/data/backups/pre-migration-v<from>-to-v<to>-<timestamp>.db`. These copies aren't pruned by snapshot retention. A database at a *higher* version than the build supports is refused at startup instead of opened. Shipped migrations are never edited. Changes are always added as new migrations.

### Soft Delete (Trash)

Deleting a device sets `deleted_at` instead of removing the row, and keeps its photos. Trashed devices are excluded from every normal read, duplicate check, export, and the `vault.json` mirror. They're included in `?updatedSince=` delta responses as tombstones, and in `.db` snapshots. They're purged (row, tag links, and photo files) after `TRASH_RETENTION_DAYS` (default 30), at startup and every 6 hours, or straight away from the Trash UI.

Restoring is refused (`409 DUPLICATE_PAYLOAD`) if a live device has been added with the same pairing code since the delete. Importing a bundle that contains a trashed device restores it. For the same reason, the unique pairing-code indexes are partial on `deleted_at IS NULL`. Any number of trashed copies may share a code with one live device.

### Duplicate Pairing Codes

Create, edit, restore, and import all check for a live device holding the same QR payload or manual code. Create, edit, and restore answer `409 DUPLICATE_PAYLOAD` with `details.existingDeviceId`. Import counts the row as skipped. A file row that matches a device by `id` updates that device, even if another device shares its code. If the row's code belongs to a *different* live device, the row is skipped. The unique indexes back these checks up: a constraint error from a concurrent write is mapped to the same `409`, never a `500`.

### Portable JSON Mirror & Export Format (`vault.json` / `mattervault-export-v1.json`)

```json
{
  "schemaVersion": 1,
  "exportedAt": "2026-11-30T14:00:00.000Z",
  "appVersion": "1.0.0",
  "rooms": [
    { "id": "room_office", "name": "Home Office", "floor": "1st Floor" }
  ],
  "categories": [
    { "id": "cat_plugs", "name": "Plugs" }
  ],
  "tags": [
    { "id": "tag_thread", "name": "Thread" },
    { "id": "tag_ha", "name": "Home Assistant" }
  ],
  "devices": [
    {
      "id": "01937d10-0000-7000-8000-000000000001",
      "name": "Office Smart Plug",
      "protocol": "matter",
      "qrPayload": "MT:Y.K9042C00KA0648G00",
      "manualCode": "3497-011-2332",
      "vendorId": 65521,
      "productId": 32768,
      "categoryId": "cat_plugs",
      "roomId": "room_office",
      "locationDetail": "Under desk power strip",
      "tags": ["tag_thread", "tag_ha"],
      "status": "active",
      "notes": "Hold side button 5s to factory reset.",
      "createdAt": "2026-11-30T14:00:00.000Z",
      "updatedAt": "2026-11-30T14:00:00.000Z"
    }
  ]
}
```
*(Example uses the canonical CHIP SDK test vector: `MT:Y.K9042C00KA0648G00` / `3497-011-2332` -> VID `0xFFF1` (`65521`), PID `0x8000` (`32768`), Discriminator `3840`, Passcode `20202021`.)*

---

## 4. API Design (Mobile-First & OpenAPI 3.1)

All endpoints live under `/api/v1/*` and are declared with `@hono/zod-openapi`, automatically publishing the spec below. The three photo routes and `GET /api/v1/export` take multipart uploads or return file downloads, so they are plain Hono handlers, registered in the spec with `openAPIRegistry.registerPath` (binary bodies, the `ETag`/`If-None-Match` contract, `304`). The spec declares `BearerAuth` globally, and the public routes (`/api/health`, `POST /api/v1/auth/session`) override it with `security: []`. A test compares every route the server serves against the spec, so none can go undocumented.
- **OpenAPI 3.1 JSON Spec**: `GET /api/v1/openapi.json`
- **Interactive Scalar Reference**: `GET /api/docs`

### Core Endpoints
- `GET /api/health` — Container & SQLite healthcheck.
- `GET /api/v1/meta` — Lightweight `{ lastModified, deviceCount, trashCount, trashRetentionDays, appVersion, … }` check so mobile clients know in one small request whether their offline cache needs syncing. `lastModified` is the latest of any device's `updated_at` (which moves on deletes and restores too) and a `vault_modified_at` setting that every room, category, and tag write bumps. So any change a client would need to re-fetch moves it.
- `POST /api/v1/parse` — Stateless Matter parser: accepts `{ payload }` (`MT:...`, `*`-joined multi-payload, or 11/21-digit manual code), validates Base38/Verhoeff, extracts optional TLV serial number, derives 11-digit manual code if applicable, and returns cached DCL `vendorName`/`productName`. Keeps mobile clients thin on day one. DCL answers are cached in `dcl_cache`: a found product for 30 days, and a "not found" for 24 hours, so new listings are picked up. Network failures are never cached as "not found". They start a 5-minute backoff, so an offline server answers parses instantly instead of waiting for the timeout, and stale cached names are served meanwhile. Concurrent lookups of one VID/PID share a request. The web client checks the checksum locally on every keystroke and calls `/parse` only once typing pauses (300 ms), discarding responses for input that has since changed.
- `GET /api/v1/devices` — Live devices only, except with `?updatedSince=<iso>`, which also returns devices deleted since then (`deletedAt` set) so clients can drop them. A client offline for longer than `trashRetentionDays` should fully re-sync, because purged tombstones are gone. Also supports `?unsorted=true`, `?roomId=`, `?categoryId=`, `?tag=`, `?status=`, and `?q=`.
  - **One filter definition**: `?unsorted=true` (and `meta.unsortedCount`) mean the same as the web's **Incomplete** chip: missing a name, room, or category, and not retired. `?q=` is a case-insensitive phrase match over name, manufacturer, model, location, manual code, serial, notes, room name, category name, and tag names, with `%` and `_` matched literally. Both are defined once in `shared/src/deviceFilters.ts` (`isIncomplete`, `matchesSearch`). The web client filters locally with them for instant search. The server applies the same functions, and a parity test checks that the API and the shared predicates select the same devices.
  - **Delta sync completeness**: deleting a room or category bumps `updated_at` on the devices it unassigns, and deleting a tag bumps the devices that carried it, in the same transaction. Otherwise the foreign-key cascade would change those devices invisibly to `?updatedSince=`.
- `POST /api/v1/devices` / `PATCH /api/v1/devices/:id` / `DELETE /api/v1/devices/:id` (moves to Trash)
- `POST /api/v1/devices/bulk` / `POST /api/v1/devices/bulk-delete` (moves to Trash)
- `GET /api/v1/trash` (with `purgeAt`), `POST /api/v1/trash/:id/restore`, `POST /api/v1/trash/restore` (`{ ids }`, used for Undo), `DELETE /api/v1/trash/:id`, `DELETE /api/v1/trash` (empty)
- `POST /api/v1/devices/:id/images/:kind` (`sticker` | `device`, `multipart/form-data`)
- `GET /api/v1/devices/:id/images/:kind` (served with `ETag` + `Cache-Control` for mobile caching) / `DELETE`
- `GET/POST/PATCH/DELETE` for `/api/v1/rooms`, `/api/v1/categories`, and `/api/v1/tags`
- `GET /api/v1/export?format=json|zip` — Portable export download.
- `POST /api/v1/import?dryRun=true|false&strategy=skip|overwrite` — Import preview and deduplicated restore. Rooms and categories match by id first, then by name (case-insensitive), so a file from another instance reuses this vault's "Kitchen" instead of creating a second one. Newly added devices keep the file's `createdAt` but get the import time as `updatedAt`, so delta-sync clients see them.

### Consistent Error Envelope
All non-2xx API responses follow a uniform structure for clean client handling:
```json
{
  "error": {
    "code": "DUPLICATE_PAYLOAD",
    "message": "A device with this Matter QR payload already exists.",
    "details": { "existingDeviceId": "..." }
  }
}
```
Explicit status codes: `400` validation error, `401` unauthorized, `404` not found, `409` duplicate payload/manual code, `422` invalid Base38/Verhoeff checksum **or** a `roomId`/`categoryId` that no longer exists (`INVALID_REFERENCE`), `429` too many failed unlock attempts.

Every error response — including `404`s and unexpected `500`s — uses this same `{ error: { code, message, details? } }` envelope, so a generated client only has one shape to handle.

> [!IMPORTANT]
> **Unexpected `500`s never echo the underlying error.** `better-sqlite3` and Node messages carry absolute paths, SQL fragments, and table names, and under `AUTH_MODE=none` the caller may be unauthenticated. The response carries a generic message plus an opaque `details.errorId`; the full error is logged against that same id. Set `DEBUG_ERRORS=true` to opt back into the detail while troubleshooting.

### Authentication Strategy

A valid `Authorization: Bearer <key>` is always decisive in every mode: it either authenticates the caller or is rejected, and never falls through to a weaker check. What varies by mode is what happens when no Bearer token is presented.

| `AUTH_MODE` | No Bearer token presented | Intended for |
| :--- | :--- | :--- |
| `none` (default) | Allowed. The API is fully open to anything that can reach the port. | A trusted LAN or Tailscale network, where the network *is* the boundary. |
| `apikey` | Requires a browser session cookie, obtained by unlocking once with the key. | Direct exposure without a reverse proxy in front. |
| `proxy` | Requires `Remote-User` / `X-Forwarded-User` **and** a peer address inside `TRUSTED_PROXY_IPS`. | Authelia / Authentik / Cloudflare Access doing the authenticating. |

> [!WARNING]
> **An API key is not enforced under `AUTH_MODE=none`.** Generating a key in Settings does not lock the vault; the mode does. Settings says so inline, and the server logs a warning at boot when a key exists in `none` mode. This is deliberate — `none` exists so a trusted-LAN install needs no credentials at all — but it is the one place where the UI could otherwise imply protection that isn't there.

> [!WARNING]
> **`proxy` mode requires `TRUSTED_PROXY_IPS`.** An identity header is only meaningful if the request actually came through the proxy; anything that can reach the published HTTP port directly can set `Remote-User` itself. Without the allowlist the header is ignored entirely and the `401` explains what to set. Entries are exact IPs or IPv4 CIDRs, with `::ffff:` IPv4-mapped addresses normalized.

- **Browser sessions (`apikey` mode)**: `POST /api/v1/auth/session` exchanges the key for an `HttpOnly`, `SameSite=Strict` cookie (`Secure` over HTTPS), so the key is entered once per device rather than stored in the page. `DELETE` the same route to sign out. `Secure` is also set behind a TLS-terminating proxy in `TRUSTED_PROXY_IPS` that sends `X-Forwarded-Proto: https`.
- **Wrong-key limit**: one per-client counter (`FailureLimiter`) covers both the unlock endpoint and `Bearer` headers, so neither is a way around the other: 10 failures in 5 minutes returns `429`. Behind a trusted proxy the client is the rightmost `X-Forwarded-For` entry (the one the proxy appended), so one attacker can't lock out everyone sharing the proxy. The header is ignored from untrusted peers, so it can't be used to dodge the limit.
- **Sessions are derived, not stored**: the cookie is an HMAC of the active key and an expiry, so **rotating or clearing the key signs every browser out** with no session table to maintain or prune.
- **Native Mobile & API (`Authorization: Bearer <token>`)**: the Bearer key (`API_KEY` env var or generated in Settings) bypasses interactive reverse-proxy login redirects on `/api/v1/*`. Settings includes a **"Connect Mobile App"** QR code containing `{ serverUrl, apiKey }` for one-scan mobile setup.
- **DNS-rebinding guard (`AUTH_MODE=none`)**: a malicious site can point its own domain at the server's LAN IP and read an open API from a visitor's browser. Under `none`, `/api/*` answers only when `Host` is an IP, a single-label name, `localhost`, a private suffix (`.local`, `.lan`, `.home.arpa`, `.internal`, `.ts.net`) or an `ALLOWED_HOSTS` entry, and otherwise returns `421 HOST_NOT_ALLOWED` naming the value to add. The other modes skip it: a rebinding page holds neither the key nor the proxy login.
- **Browser headers (all responses)**: `X-Content-Type-Options: nosniff`, `Referrer-Policy: same-origin`, and `Content-Security-Policy: frame-ancestors 'self'` plus `FRAME_ANCESTORS` origins (validated as full `http(s)://host[:port]`, so a stray `*` or `;` can't widen or rewrite the header). A full script CSP is deliberately left out: the Scalar docs page and the wasm scanner would need careful allowances for little gain on a same-origin app.
- **The key is returned exactly once**, at the moment it is generated or rotated. Reads of `/api/v1/settings` report only `hasApiKey`, never the key or a recognizable slice of it — that endpoint answers unauthenticated callers under `AUTH_MODE=none`.

---

## 5. Key UX & Technical Safeguards

> [!IMPORTANT]
> **HTTPS Requirement for Camera Scanning (Webapp)**
> Mobile browsers (iOS Safari & Android Chrome) block `getUserMedia` live camera feeds on plain `http://192.168.x.x:3000` URLs.
> - **Expected Unraid Setup**: Access MatterVault over HTTPS via Tailscale Serve or your Unraid reverse proxy (Nginx Proxy Manager, SWAG, Caddy).
> - **Graceful Plain-HTTP Fallback**: Automatically detect insecure contexts and offer a native `<input type="file" accept="image/*" capture="environment">` button (which opens the phone camera over plain HTTP) plus a quick-dismiss HTTPS setup hint.
> - **Switching to the built-in HTTPS port** (`web/src/lib/secureScan.ts`): HTTP stays the default address, since a self-signed certificate on every device's first visit costs more than it gains. Instead, on a touch device over plain HTTP, the scanner offers **Take photo** and **Use live camera (HTTPS)** as equal choices. The HTTPS link carries `?scan=camera`, so the app reopens the scanner on arrival and removes the flag. At load, the HTTP page quietly checks whether the phone already trusts the HTTPS port: a `no-cors` request to `/api/health` resolves only if the TLS handshake succeeds. If it does, **Add** goes straight to the HTTPS scanner. Desktops are never probed or redirected, and nothing redirects on page load. Safari on iOS may not apply a certificate exception to that background request, and then simply keeps the manual button.
> - **No theme flash**: an inline script in `index.html` applies the saved theme (or the system setting) before first paint, so dark mode never shows a light frame while the app loads. Settings are stored per origin, so the HTTPS switch link carries an explicit `theme=dark|light`, which the script saves and removes from the address. Verified on Chrome for Android and Safari on iOS: the switch is seamless apart from the reload itself.
> - **One dropdown style**: every form picker (Room, Category, Status, Bulk Edit, Put them in, the import strategy) uses `web/src/components/Select.tsx`. It's still a native `<select>`, so phones show their own picker, but with the browser arrow and inner padding removed it lines up with the text fields and uses the filter bar's chevron, with matching hover and focus states.
> - **Scanner layout**: the reticle is sized from the video's height, so it keeps clear margins at any width. The torch and flip controls sit in a bar under the video, so they never cover the code.

- **Re-Pairing Modal**:
  - Displays a large, high-contrast regenerated QR code on a **pure-white quiet zone** (even in dark mode) when `qr_payload` is present.
  - Displays a clean **"Manual Code Only"** card when only `manual_code` exists (never fabricates a QR).
  - Includes explicit helper copy: *"This code is for initial setup or pairing after a factory reset. To share an already-paired device with another ecosystem (Matter Multi-Admin), generate a temporary pairing code inside your active smart-home controller."*
- **Camera stays running while you type**: the live scanner's stream restarts only when the tab or camera changes. Typing a manual code, a detection, or creating a room inline no longer tears down `getUserMedia`.
- **Add a device: two steps** (replaces the Live Camera / Upload Photo / Manual Entry tabs, where "Manual Entry" was also the details form every scan landed on). **Step 1 · Get the code**: tabs **Camera**, **Photo**, **Type code**; Type code is only the code field (checksum on every keystroke, server check after a 300 ms pause), and **Continue** or Enter goes on, checking at once if the pause hasn't run. A scan or photo goes straight on. **Step 2 · Details**: the confirmed code pinned at the top with **Change** (back to step 1, keeping what was typed; the code is forgotten so the same sticker can be rescanned), a duplicate warning that disables saving, the form, the sticker photo if there is one, and **Save & add another** / **Save to Vault**. Save & add another returns to step 1 with "Saved *name* to *room*. *Next prompt*." and keeps room and category for the next device. The camera only runs on step 1's Camera tab.
- **Scan several devices** (formerly "Batch Inbox Mode"): a switch shown below the scanner on the Live Camera and Upload tabs (it applies to the live camera, Take photo, and photos; Type code always goes to the Details step), with its hint always visible. Below the scanner, the camera stays high on a phone, and opening the room picker grows the card downward. On phones the scanner window is pinned to the top rather than centred, so the camera doesn't move at all. Each code is saved the moment it is read, duplicates are skipped, and scanning carries on. **Put them in** (a room picker with inline **New**) files a room's devices as you go. The header counts **N saved · Review**; Review closes the scanner and shows **Incomplete** with other filters cleared. Making `name` optional is what lets you scan 10–20 stickers in a row and name them later.
- **Nothing is lost to one click**: Device deletes (single or bulk) go to **Trash** with an immediate **Undo**. Room, category, and tag deletes ask first and say how many devices they affect. Every action that can fail shows its error in the UI instead of failing silently.
- **Printable Reference Sheet (`@media print`)**: Clean multi-card binder / electrical-panel printout so codes remain accessible even if your server or Wi-Fi is down.

---

## 6. Unraid Deployment Plan

- **Image**: `ghcr.io/<your-user>/mattervault:latest` (`linux/amd64` and `linux/arm64`, built via GitHub Actions).
- **Port**: `3000` (mapped e.g. `8484:3000` on Unraid).
- **Volume**: `/mnt/user/appdata/mattervault` -> `/data`
  - `/data/mattervault.db` (SQLite WAL primary DB)
  - `/data/vault.json` (auto-updated atomic JSON mirror)
  - `/data/uploads/` (browser-resized sticker/device photos)
  - `/data/backups/` (scheduled `.db` snapshots created via `better-sqlite3` `.backup()` / `VACUUM INTO` + JSON snapshots)
- **Environment Variables**:
  - `PUID=99`, `PGID=100` (Unraid `nobody:users`)
  - `TZ=America/Chicago`
  - `AUTH_MODE=none|apikey|proxy`
  - `TRUSTED_PROXY_IPS` (required for `AUTH_MODE=proxy`; IPs or IPv4 CIDRs of the reverse proxy)
  - `API_KEY` (Bearer token for `/api/v1/*`; required for `AUTH_MODE=apikey`)
  - `DEBUG_ERRORS=false` (troubleshooting only — returns raw messages on unexpected `500`s)
  - `AUTO_JSON_MIRROR=true`
  - `DCL_LOOKUP_ENABLED=true`
  - `AUTO_BACKUP_CRON="0 3 * * *"`
  - `AUTO_BACKUP_RETENTION=14`
  - `TRASH_RETENTION_DAYS=30`
  - `ALLOWED_HOSTS` (optional; extra hostnames for `AUTH_MODE=none`) and `FRAME_ANCESTORS` (optional; dashboards allowed to frame the app)
- **Deliverables**: Multi-stage `Dockerfile`, `docker-compose.yml`, and `unraid/mattervault.xml` Community Applications template.

---

## 7. Phased Roadmap

### Phase 1: Core Webapp, OpenAPI Server & Unraid MVP
1. **Scaffold & Shared Matter Module (`shared/`, `server/`, `web/`)**:
   - Implement Matter `MT:` Base38 decoder, optional TLV Tag `0` serial extraction, `*`-delimited multi-payload parsing, 11/21-digit Verhoeff validation, and one-way QR -> 11-digit derivation, unit-tested against official CSA/CHIP test vectors.
2. **Backend API & Storage (`server/`)**:
   - Hono + `@hono/zod-openapi` + Scalar (`/api/docs`, `/api/v1/openapi.json`).
   - Drizzle + SQLite (`better-sqlite3` WAL) + atomic `/data/vault.json` mirror.
   - `POST /api/v1/parse`, device/room/category/tag CRUD, image upload/serving (`ETag`), DCL VID/PID cache, JSON/ZIP export & import, `.backup()`/`VACUUM INTO` snapshots, bulk device update/delete, `none`/`apikey`/`proxy`/Bearer API Key auth, and `GET /api/health`.
3. **Frontend UI (`web/`)**:
   - Unified `zxing-wasm` live camera & image upload scanner with browser-side Canvas resize and plain-HTTP `<input capture="environment">` fallback.
   - Two-step **Add a device**: step 1 gets the code (Camera, Photo, Type code with live Verhoeff validation); step 2 is one Details form with the code pinned (Change), Save, and Save & add another.
   - Dashboard with instant search, filters (including **"Unsorted"** inbox), grid/list/room views, High-Contrast Re-Pairing Modal (including "Manual Code Only" state & Multi-Admin note), Printable Reference Sheet (`@media print`), and Settings (including "Connect Mobile App" QR generator).
4. **Docker & Unraid Packaging**:
   - `Dockerfile` (`amd64`/`arm64`, `PUID`/`PGID`), `docker-compose.yml`, `unraid/mattervault.xml`, and GitHub Actions CI (a `test` job runs `npm ci`, `npm run typecheck`, and `npm test` on every push and PR; the multi-arch image build/publish job runs only after it passes).

### Phase 2: Native Mobile App (iOS / Android)
- **Goal**: Eliminate self-hosted web friction (no LAN HTTPS camera restriction, native macro lens/torch control, true offline vault access).
- **Typed SDK Generation**: Generate the mobile API client directly from `GET /api/v1/openapi.json`.
- **One-Scan Onboarding**: Scan the Settings *"Connect Mobile App"* QR code (`{ serverUrl, apiKey }`) to configure server URL and Bearer token automatically.
- **Native Scanning & Batch Mode**: Native camera scanning (`AVFoundation` / `CameraX`) with torch, macro lens selection, and rapid batch-scan inbox queueing (calling `POST /api/v1/parse` when online or decoding locally when offline).
- **Offline Vault Cache**: Incremental delta sync via `GET /api/v1/meta` + `GET /api/v1/devices?updatedSince=<iso>` + `ETag`-cached sticker images so all setup codes and regenerated QR views work offline when Unraid or home Wi-Fi is unreachable.
- **Native Polish**: Optional biometric unlock (Face ID / Touch ID / Android Biometrics) and native share/print sheet integration.

### Phase 3: Ecosystem & Optional Enhancements
- **Home Assistant Integration**: Sync Areas/Rooms and Matter device names via a Long-Lived Access Token.
- **Multi-Protocol Support**: HomeKit (`X-HM://`), Z-Wave SmartStart, Zigbee install codes, and Rematters JSON import compatibility.
- **Optional Standalone Encrypted Exports / Cloud Adapters**: Only if needed beyond Duplicacy/Unraid Appdata Backup (using `age` or a versioned `scrypt`/`Argon2id` + salt + 96-bit nonce + AES-256-GCM header).

---

## 8. Verification Strategy

- **Unit Tests (`vitest`)**:
  - Matter `MT:` Base38 decoding, optional TLV Tag `0` extraction, `*` multi-payload splitting, and 11/21-digit Verhoeff checks against official CSA/CHIP test vectors (`MT:Y.K9042C00KA0648G00` -> `3497-011-2332`, VID `65521`, PID `32768`, Discriminator `3840`, Passcode `20202021`).
  - Atomic JSON mirror write consistency, JSON export/import round-trip fidelity, and duplicate payload detection.
- **API Integration Tests**:
  - Full CRUD lifecycle against temp SQLite DB, `POST /api/v1/parse`, OpenAPI 3.1 schema generation (`/api/v1/openapi.json`), Bearer API Key, browser-session and trusted-proxy auth, stale room/category rejection, internal-error redaction, and `.backup()`/`VACUUM INTO` snapshot integrity.
  - Schema migrations: fresh database, in-place upgrade of a pre-migration vault (data kept, safety copy written), rollback of a failing migration, and refusal of a newer schema. Unique codes: duplicate resolution during migration (newest or favorite kept, existing Trash untouched), database-level rejection of live duplicates, `409` when an edit takes another device's code, and import skipping a conflicting row instead of failing. Trash: hidden from reads, export and mirror; restore and duplicate conflicts; bulk undo; delta-sync tombstones; photo retention until purge; retention-window purge; import restoring trashed devices. Streamed snapshot download integrity.
  - Hardening: rebinding guard (allowed and refused hosts, the `421` text, `ALLOWED_HOSTS`, skipped when a key is required); the shared wrong-key limit across Bearer and unlock, per real client behind a proxy, not spoofable with `X-Forwarded-For`, and expiring; the `Secure` cookie via a trusted `X-Forwarded-Proto` only; security headers and `FRAME_ANCESTORS` validation.
  - OpenAPI completeness: every served `/api/v1` route appears in the spec, with auth declared.
  - DCL caching (miss cache and expiry, hit TTL with stale fallback, no caching of network failures plus backoff, shared in-flight requests), import room/category matching by name, `lastModified` on taxonomy edits, delta-sync visibility of cascade changes and imported devices, scoped vs. batch tag hydration, and server/web filter parity for `?q=` and `?unsorted=`.
- **Web Tests (`vitest` + jsdom + Testing Library, `web/test/`)**, aimed at the flows where a regression loses or deletes data:
  - **App**: delete asks first (with the server's retention period), moves to Trash, and offers Undo; Undo restores and reloads, explains a pairing-code conflict, and says where the devices are if it fails; failed deletes offer no Undo; the Undo toast lasts 10 s while errors stay until dismissed; a device hidden by search or filters drops out of the selection and is never bulk-deleted (MV-16); a `401` shows the unlock screen, not an empty vault.
  - **Settings**: Trash lists, restores (and explains conflicts), deletes permanently and empties, each destructive step behind a confirm; room deletes state how many devices become unassigned.
  - **Add a device (MV-10 and the two-step flow)**: step 1's three tabs; bad checksums never reach the server; the server check waits for a 300 ms pause, runs once, and drops a stale answer; Continue and Enter (checking at once when needed); the pinned code and Change (typed details kept, DCL never overwrites them); duplicate flagged while typing and blocked on Details; Save closes; Save & add another returns to step 1 keeping room and category; a `409` is explained.
  - **API client**: the error envelope (status, code, message, details), non-JSON error pages, `401`, network failures, and query strings.
  - **Theme before first paint**: the `index.html` script is run in tests against saved, system, and passed themes, and rejects anything but `light`/`dark`; the switch link carries only an explicit choice.
  - **Scan several devices**: the switch (off by default; on the camera and upload tabs, not manual entry); the room picker appears when it's on; each sticker is saved into the chosen room, or none, with its photo; the counter and Review; duplicates skipped; switched off, a scan goes to the Details step with the sticker photo.
  - **Getting to the live camera**: a trusting phone goes straight to the HTTPS scanner; an untrusting one gets photo first, then the HTTPS link; desktops and HTTPS pages are never probed or redirected; `?scan=camera` opens the scanner and is removed from the address; the probe sends no credentials.
  - **Components**: `TaxonomySelect`, `BulkEditModal` (only changed fields sent), and the download menu's Escape handling.
  - Several of these were checked by disabling the fix and confirming the test fails. The live camera and print layout stay manual checks: jsdom can't exercise `getUserMedia` or rendering meaningfully.
- **Container & UI Verification**:
  - Build and run the Docker image locally with a mounted `/data` volume, verify SQLite + `/data/vault.json` persistence across container restarts, verify `/api/health`, and validate mobile responsive scanning, re-pairing modal states, and print stylesheet in the browser.
