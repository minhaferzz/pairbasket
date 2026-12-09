# Changelog

Notable changes to PairBasket. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and
versions follow [Semantic Versioning](https://semver.org/). Docker images are tagged with each release version: `latest` is the newest release, and `edge` follows `main`.

## [Unreleased]

## [1.1.0] - 2026-12-09

### Added

- **Find this device** (phone app): on **Scan**, **Find a device in pairing mode** listens over Bluetooth for Matter
  devices in pairing mode nearby and shows which saved code each one needs, nearest first. A code saved from its QR
  matches exactly (vendor, product and the 12-bit discriminator the device advertises); one saved by typing the
  11-digit code narrows it to the devices it could be. For a device whose sticker is gone, among several alike. Listens
  for a minute at a time, only while the screen is open. Needs Bluetooth permission (on Android 12 and later, not
  location).
- **Settings › Integrations** in the web app: a list of integrations, each with a page of its own, grouped into
  **Smart-home hubs** (Home Assistant first) and **Tools**.
  - **Z-Wave JS UI (standalone),** for setups without Home Assistant (with it, SmartStart codes already come through
    the Home Assistant integration, and the page links there). **Connect to Z-Wave JS UI** (recommended) reads the
    SmartStart list live from its WS Server (`ws://host:3000`, Z-Wave JS UI's, Home Assistant's add-on or a plain
    `zwave-js-server`): enter its address, and it's saved once a read works. Only read commands are sent, there's no
    login to store, and no connection is kept open. A failed read says how to turn the WS Server on. Dropping in the
    list it exports (`provisioningEntries.json`) still works as the fallback. Either way, tick the entries you want:
    each DSK becomes a device with its name, and its location becomes an area. DSKs already saved are left alone, and
    the list shows new entries first and those already saved last. ([#30](https://github.com/minhaferzz/pairbasket/issues/30))
  - **Matter device lookup:** the switch for looking up a Matter device's maker and model, moved here from General.
  - **Home Assistant:** whether PairBasket can be shown on a dashboard (`FRAME_ANCESTORS`), and how to set it up.
  - **Your own scripts:** how to send codes to PairBasket from a script, with copyable commands for your server.
- **Import from a script:** `POST /api/v1/import/devices` takes a list of devices in a short form (only `codes` is
  required; areas, categories and tags by name) and matches each to what's saved, so a script can send its whole
  list every time. A script's `id` is kept as the device's id in that system, apart from PairBasket's own and per
  `source`. `dryRun` reports what happens to each device, and `check` marks one PairBasket can't place rather than
  guessing. `overwrite` only changes the fields sent. A device deleted in PairBasket stays in Trash unless the import
  overwrites, so a script that sends its whole list doesn't undo deletes. `source` is matched in any case, and can also
  be given on each device, so one list can combine systems. A list can be up to 32 MB.
- **Link devices with Home Assistant:** link a device to its Home Assistant device when editing it, on the web and the
  phone, by pasting the address of its page in Home Assistant. A link such as
  `#device/homeassistant/<Home Assistant device id>` opens the device's codes, so a dashboard card can open them to
  pair it again; **Settings › Integrations › Home Assistant** has one to copy. An id from an import shows in the same
  place and can be forgotten there. ([#41](https://github.com/minhaferzz/pairbasket/issues/41))
- **Connect to Home Assistant and match devices:** **Settings › Integrations › Home Assistant** saves Home Assistant's
  address and a long-lived access token on the server (never sent back, and not in backups). **Match & sync** reads its
  device list into a 3-tab workspace (**Link**, **Not in PairBasket**, **Linked**) with a server-side 5-minute cache
  (migration v9, excluded from backups) and live refresh (`?refresh=1`) plus relative cache age (**Updated …**):
  - **Link:** groups devices into **Needs repair**, **Suggested matches** (matched by Z-Wave code, serial number, maker
    and model, name/acronym overlap, and area), and **Pick manually**, with a searchable picker filtered by area and
    code-capable protocols (Matter, Z-Wave, HomeKit).
  - **Not in PairBasket:** lists unlinked Home Assistant devices to **Add**, **Link**, or **Ignore** (kept on the
    server and in backups, with **Undo** and **Show ignored**), plus a dedicated **Ready to import · Z-Wave SmartStart**
    block that dry-run previews and imports devices with their DSKs in one step.
  - **Linked:** searchable list of linked devices with inline **Fill empty fields** (fills blank manufacturer, model,
    serial number, and area without overwriting existing values) and an opt-in **Review changes** panel for devices
    renamed or moved to another area in Home Assistant.
  - A device's Edit dialog uses the same searchable picker and inline **Fill blanks** action. Home Assistant is only
    asked when refreshing or when the 5-minute cache expires: there's no persistent connection kept open. ([#41](https://github.com/minhaferzz/pairbasket/issues/41))
- **Notifications bell & Linked filter (web and phone):**
  - A bell in the header shows only when an integration needs you: Home Assistant devices to link, suggested
    matches, pending Z-Wave SmartStart codes or links needing repair (**Match & sync**), and new Z-Wave JS UI
    SmartStart entries (**Import**) or a WS Server that can't be reached (**Check**, with an amber dot). On the phone
    it reads the counts-only `/summary` endpoints and opens the web app in the browser. Nothing is read on a timer:
    the counts come from the 5-minute integration cache.
  - **Settings › Integrations**, the Home Assistant hub and the Z-Wave JS UI page show the same live status and
    problems.
  - A **Linked** filter (`Home Assistant` / other sources / `Unlinked`) in both the web filter bar/sheet and the mobile
    filter sheet.
- **Links in a device's details (web and phone):** under **Linked to**, a card for each system the device is linked to,
  Home Assistant first, showing its Home Assistant device name (on web), shortened id (`HA · …`) with copy button, and a
  `⋯` menu with **Open in Home Assistant** and **Copy dashboard card**.
- **API:** `external` in `PATCH /api/v1/devices/{id}` is a list of changes to a device's ids in other systems, one per
  system: `{ source, id }` sets its id from that system, `{ source, id: null }` forgets it, and ids from systems not
  listed stay. An id another device has from that system is refused with `409 EXTERNAL_ID_TAKEN`.
- **API:** `/api/v1/integrations/home-assistant`: `PUT` and `DELETE` the connection, `POST …/test` it,
  `GET …/devices` (cached with `?refresh=1` for live fetch), `GET …/summary` (counts only, readable with a phone key),
  `POST …/links` to link many devices at once, and `POST …/ignored` to ignore Home Assistant devices or stop. The
  settings answer has `homeAssistant: { url, hasToken, ignored }`, and exports and JSON backups have
  `homeAssistantIgnored`, which an import adds to the list.
- The same list can be imported from a file in **Settings › Integrations › Your own scripts**, with the same
  per-device preview as the Z-Wave JS UI import, and a **Default source** for ids whose device doesn't give one.
- **A device can be in several systems at once:** it keeps one id per system (Home Assistant, Hubitat, a script's
  `source`), and each system's id belongs to one device. An import from a second system adds its id rather than
  passing over it, merging devices keeps every system's id (the kept device's wins where both have one), and a device
  in Trash keeps its ids. Devices carry them as `external: [{ source, id }]` in the API, backups and sync. The Edit
  dialog, on the web and the phone, lists every system's id, each of which can be forgotten. A link to Home Assistant
  made on the phone now reaches the server when it syncs. With a server too old to keep them, links changed on the
  phone stay there, the phone says so, and they're sent once the server is updated.
- **API:** `GET /api/v1/meta` has `features`, what the server can do (`externalIds`), so an app can check that
  rather than compare version numbers.
- **Docs:** [Importing from a script](IMPORT_FORMAT.md) describes the three ways in, with examples.
- **API:** `POST /api/v1/import/zwave-js-ui`, with `dryRun` reporting what happens to each entry; `frameAncestors`
  in `GET /api/v1/settings`.
- **API:** `/api/v1/integrations/zwave-js-server`: `PUT` and `DELETE` the WS Server's address, `POST …/entries` to
  read its SmartStart list in the shape the file import takes, and `GET …/summary` (counts only, readable with a
  phone key). Every address that isn't a Z-Wave JS server gets the same error, and connections out are limited. The
  settings answer has `zwaveJsServer`.

### Changed

- **Docker:** `latest` now updates only when a version is released, not on every change merged into `main`. Use
  the new `edge` tag to follow `main`.

### Fixed

- **SmartStart import:** an entry whose device is in Trash but can't come back, because another of its codes is on
  a live device, is reported under **Can't be imported** (`trashBlocked`) rather than as saved. When several devices
  in Trash hold the same code, the one deleted last comes back.
- Restoring a backup with **Overwrite** no longer replaces a device that only shares an id with one in the file, when
  none of their codes match. It's skipped, so its codes aren't lost.
- **Import from a script:** a device the vault refuses part way through is now undone whole, so it's no longer brought
  back from Trash while reported `invalid`. A device found by its id, with a code another device has, is reported as
  `check` rather than refused.
- A device can be linked to at most 20 systems, in edits and sync as well as imports, so its backup still restores.
- **Phone:** when its server starts keeping links, the phone now sends only the ones the server has no link for from
  that system, so a link set on the web meanwhile is kept. It also catches up after a reinstall or a new connection.
- **Add to PairBasket** (Home Assistant matching): a link that fails after the device is saved is reported in the page's
  message, and no longer looks like a failed save.
- **Home Assistant connection:** every address that doesn't answer as Home Assistant gets the same error, without the
  text it sent; connections out are limited to 2 at once and 20 a minute (`429 HA_BUSY`), and messages to 32 MB. The
  token is left out of the snapshot taken before a schema migration, and the form notes that `http://` sends it
  unencrypted.
- Linking the same device twice in one request is refused (`400`), rather than reported linked twice with only the last
  kept. Open in Home Assistant keeps an imported id to one path segment.
- **Import a list of devices** (web): saved devices with an id are sent too, so their ids are linked as when a script
  sends the file; Cancel waits while an import is under way, and a finishing import no longer clears the next file.
- **Security & reliability hardening:** tightened server API key rotation, sync merges, imports, and Home Assistant
  backend error handling; hardened web auth state, code capture, and Home Assistant sync UI; hardened mobile AppLock,
  sync engine, photo sync, and BLE scanning. ([#49](https://github.com/minhaferzz/pairbasket/pull/49))

## [1.0.0] - 2026-12-05

### Added

- **Server and web app:** a self-hosted vault for Matter, HomeKit and Z-Wave pairing codes. It has:
  - SQLite storage, with a readable `vault.json` mirror;
  - scheduled backups and Trash;
  - areas, categories and tags;
  - printing and label export;
  - a documented REST API (OpenAPI at `/api/docs`).
- **Mobile app (iPhone, iPad and Android):** works fully offline with a vault on the phone, and can optionally sync with a
  server. It includes:
  - scanning, including several stickers in a row;
  - Flip through;
  - sticker photos, shrunk to 1600 px before they're kept;
  - Trash, and backups through the share sheet;
  - an optional lock with Face ID, Touch ID, a fingerprint or the passcode.
  - tablet layouts on iPad and Android tablets: devices in a grid of two or three columns, Settings and each
    device's page in two columns, forms and lists at a readable width, sheets as a card in the middle of the
    screen, and on Android tablets a navigation rail down the side instead of the bottom tab bar. Phones keep their
    single column.
  - messages name what the app runs on: "this iPhone", "this iPad", "this phone" or "this tablet". The web app's
    Settings › Phones is now **Mobile app**.
- **Sync** between the phone and the server, with a merge preview when connecting a phone that already has devices.
- **Connect the app:** the web app shows a one-time QR code that a phone trades for a key of its own. The code works
  once, for 10 minutes. On the phone itself, an **Open in the PairBasket app** link does the same. Each phone can be
  disconnected on its own, and a disconnected phone can **Connect again** without losing changes made meanwhile.
  Phones and tablets can be renamed in Settings › Mobile app, and a second phone of the same model connects as, say,
  "iPhone 15 (2)".
- **Home and away addresses:** the app checks both at once and prefers home, so it needs no Wi-Fi name or location
  permission.
- Open-source notices in the web app, the Docker image and the mobile app.
- Contributor setup: CI for every pull request (mobile included), ESLint and Prettier, `CONTRIBUTING.md`,
  `SECURITY.md`, a Code of Conduct, issue templates and Dependabot.

### Security

- A pairing code given a phone key's `pbd.` prefix no longer works as a phone key.
- A phone's key can no longer rotate or clear the main API key, or download a backup's database copy, which holds it.
- Ids sent by an app or in a restored backup can no longer make a photo upload write outside the uploads folder.
- Settings PairBasket can't read now stop it from starting, instead of falling back. A misspelt `AUTH_MODE` used to
  leave the vault open.
- Request bodies have size limits, and photos are checked by their contents, not their claimed type.
- On phones, the app switcher shows no codes, Android cloud backup is off, and screen readers can't reach the content
  while the app is locked.
- Other websites can no longer make changes through a visitor's browser (a form, an upload, a bare POST), which
  mattered most with no key (`AUTH_MODE=none`) or behind a login proxy. A change must come from PairBasket's own page,
  or carry a key in the `Authorization` header.
- A `TRUSTED_PROXY_IPS` entry with a typo such as `10.0.0.1/` no longer trusts every address; the server refuses to
  start with one.
- An unlock attempt with a key in non-ASCII characters no longer gets round the wrong-key limit (it was a server
  error, which wasn't counted).
- A failed `vault.json` write no longer stops the server.
- An `API_KEY` shorter than 20 characters stops the server from starting. The phone app's server check answers with
  a proof keyed by it, and one answer is enough to try guesses offline, so a short key could be found. Keys made with
  Generate key in Settings are long enough.
- Wrong-key attempts from very many addresses at once can no longer grow the server's memory without limit or slow
  each check down: it counts at most 10,000 clients, dropping the oldest first.
