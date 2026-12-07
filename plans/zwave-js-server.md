# Plan: live SmartStart import from a Z-Wave JS server (`ws://host:3000`)

Status: ready to pick up. Nothing in this plan has been built yet.

## Goal

On **Settings → Integrations → Z-Wave JS UI (standalone)**, make a live connection to the Z-Wave JS
server the **recommended** way to bring in the SmartStart list. The `provisioningEntries.json` file
import stays on the page as the fallback.

No credentials are involved. The Z-Wave JS server has no login, and we decided not to store
usernames or passwords for now. If auth is ever needed, it gets its own plan.

When the WS server isn't switched on, the page says so and links to Z-Wave JS UI's documentation on
how to turn it on.

## Background (decisions already made)

- **Home Assistant users are already covered.** `readSmartStart` in
  `server/src/services/homeAssistant.ts` reads the SmartStart list through Home Assistant's
  `zwave_js/get_provisioning_entries`, whichever Z-Wave server is underneath. This plan is only for
  people who run Z-Wave JS UI (or a plain `zwave-js-server`) **without** Home Assistant.
- **Why port 3000 and not the alternatives:**
  - **Socket.IO on port 8091** (Z-Wave JS UI's own web UI) needs a username/password login when the
    user has turned login on. The login is limited to 5 attempts an hour and gives a token that lasts
    a day.
  - **MQTT** needs a broker address and usually the broker's login. Anyone with broker access can
    call write functions.
  - **The "trusted listener"** is meant to be reached only from the same machine.
  - **Port 3000** needs only a URL. The same protocol is served by Z-Wave JS UI's built-in server,
    Home Assistant's official Z-Wave JS add-on, and a plain `zwave-js-server` container, so one piece
    of code covers all of them.
- **The integration was renamed** to "Z-Wave JS UI (standalone)" in commit `feat(web): label Z-Wave
  JS UI integration as standalone...` on branch `ccr-c47f3df2-wefdun`. Build on top of that.

## What we know about the Z-Wave JS server

All of this comes from source on GitHub (`zwave-js/zwave-js-server` and `zwave-js/zwave-js-ui`,
`master`), read through raw.githubusercontent.com.

- **Commands** (`src/lib/controller/command.ts`): `controller.get_provisioning_entries` and
  `controller.get_provisioning_entry`. Both were added in **API schema 11**.
- **Handshake** (`README.md`):
  1. On connect, the server sends
     `{ type: "version", driverVersion, serverVersion, homeId, minSchemaVersion, maxSchemaVersion }`.
  2. If the driver isn't ready yet, the server closes the socket with code **1013** (Try Again
     Later) instead.
  3. The client sends `{ messageId, command: "initialize", schemaVersion }`, or on older servers
     `{ messageId, command: "set_api_schema", schemaVersion }`. Pick
     `min(maxSchemaVersion, OUR_MAX)`, and fail if that's below 11 or below `minSchemaVersion`.
  4. Commands are `{ messageId, command, ...args }`. Answers are
     `{ type: "result", messageId, success, result }`. Errors have `success: false`, an `errorCode`,
     and since schema 32 a `message` too.
  5. Ignore `{ type: "event", ... }` messages.
- **No authentication.** The server accepts every connection. This came from a model summary of the
  README, not a verbatim quote, but the code has no auth option.
- **In Z-Wave JS UI** it's the **WS Server** switch (Settings → Home Assistant section), stored as
  `serverEnabled`. The port defaults to 3000. It is **off unless the user turns it on**: nothing in
  the default config sets it.

### Not confirmed: check these against a real install first

1. **The exact shape of each entry** returned by `controller.get_provisioning_entries`. We expect
   `dsk`, `securityClasses`, `status`, and maybe `nodeId`, `manufacturerId`, `productType`,
   `productId`, `applicationVersion`. 
2. **Whether `name` and `location` come back.** Z-Wave JS UI saves the names and locations of joined
   nodes in its own `nodes.json` (`setNodeName` / `setNodeLocation` in `api/lib/ZwaveClient.ts`),
   not on the SmartStart entry. The page's Export file does include `name` and `location`, but they
   may be added by the page rather than stored on the entry. **Assume we may only get the DSK** and
   design so that's fine.
3. **Whether `manufacturer` and `label`** (the device-database fields the file has) come back, or
   only numeric ids.
4. **The current `maxSchemaVersion`.**

The quickest way to settle all four: run `zwavejs/zwave-js-ui` in Docker, turn on the WS Server,
add a SmartStart entry by hand (no stick needed for the list itself, if the driver starts with a
mock or a real stick), and log the raw response.

If names and locations don't come back, see "Optional follow-up" below.

## Design

Reuse the existing import pipeline. The server reads the entries over the WebSocket and turns them
into the same `ZWaveJsUiEntry` shape the file import uses (`shared/src/zwaveJsUi.ts`). The web page
then shows them in the existing `ImportPreview` and imports the picked ones through the existing
`POST /api/v1/import/zwave-js-ui`. Matching, `dryRun`, "never change devices already saved", and
Trash handling stay exactly as they are.

### 1. Shared (`shared/src/zwaveJsServer.ts`, export it from `shared/src/index.ts`)

- `normalizeZWaveJsServerUrl(input: string): string | null`
  - Accept `ws://`, `wss://`, `http://` (turn into `ws://`), `https://` (turn into `wss://`), or a
    bare `host:port`, which becomes `ws://host:port`.
  - Default the port to 3000 when none is given.
  - Keep only the origin. Return null for anything else.
  - Model it on `normalizeHomeAssistantUrl` in `shared/src/homeAssistantApi.ts`.
- Zod schemas, with `.describe()` on fields, following `homeAssistantApi.ts`:
  - `ZWaveJsServerStatusSchema` = `{ url: string | null }`
  - `ZWaveJsServerConnectionSchema` = `{ url }` (refined with the normalizer)
  - `ZWaveJsServerEntriesRequestSchema` = `{ url?: string }`, to test an unsaved address
  - `ZWaveJsServerEntriesResponseSchema` =
    `{ url, serverVersion, driverVersion, entries: ZWaveJsUiEntry[] }`
- Add the new schemas to `shared/src/allSchemas.ts` if that file registers every API schema (check
  how the Home Assistant ones are listed).

### 2. Server service (`server/src/services/zwaveJsServer.ts`)

- `withZWaveJsServer(url, work, { webSocket?, timeoutMs? })`, modelled on `withHomeAssistant` in
  `services/homeAssistant.ts`:
  - **Reuse** `WebSocketLike` and `WebSocketFactory` from there; import them rather than copying.
  - **One time limit** (10 s) for everything, connecting included.
  - **Message size cap**, like `MAX_MESSAGE_CHARS`. The provisioning list is small, so 4 MB is
    plenty.
  - **Pending calls by `messageId`.** Use string ids.
  - **One error message for everything before the `version` message arrives**: refused, silent,
    closed, or something else answering. That way the URL field can't be used to probe what's
    listening on other hosts and ports. Once `version` has arrived, errors can be specific. This is
    the `isHomeAssistant` / `NOT_REACHED` pattern; copy it.
  - **Close code 1013** gives the specific message "Z-Wave JS is still starting. Try again in a
    minute."
  - **Error class** `ZWaveJsServerError` with codes `ZWJS_UNREACHABLE`, `ZWJS_TIMEOUT`,
    `ZWJS_NOT_READY`, `ZWJS_TOO_OLD` (schema below 11) and `ZWJS_ERROR`.
- `readZWaveJsServerEntries(url, options)`:
  1. Connect and handshake.
  2. Call `controller.get_provisioning_entries`.
  3. Map each raw entry to `ZWaveJsUiEntry`:
     - keep `dsk` only when it's a string, and drop the entry otherwise;
     - pass `name`, `location`, `manufacturer` and `label` through when they are strings;
     - ignore everything else.
  4. Return `{ serverVersion, driverVersion, entries }`.
  - **Send only read commands.** Never send `provision_smart_start_node`,
    `unprovision_smart_start_node`, or anything else that writes. Add a test that asserts which
    commands were sent.
- `ZWaveJsServerSettings` class, like `HomeAssistantSettings`:
  - `zwjs_url` row in the `settings` table, with `read()`, `status()`, `save(url)` and `clear()`.
  - The URL is **not a secret**, so it doesn't need to be taken out of backups. Check whether the
    settings table is in the JSON backups at all; `ha_url` sets the precedent.
- **Connection limiter.** Reuse `ConnectionLimiter` from `services/homeAssistant.ts`, but with its
  **own instance**, so Home Assistant traffic and Z-Wave JS server traffic don't starve each other.
  Consider moving `ConnectionLimiter` and the WebSocket types into a small shared module such as
  `services/webSocketClient.ts`, if that keeps things clean.

### 3. Server routes (`server/src/routes/zwaveJsServer.ts`, registered in `server/src/app.ts`)

Base path: `/api/v1/integrations/zwave-js-server`. **Every route refuses phone keys**
(`fromPhoneKey`), like the Home Assistant routes.

| Method and path | What it does |
| --- | --- |
| `PUT` the base path | Saves the URL. Answers with the status. |
| `DELETE` the base path | Forgets the URL. |
| `POST /entries` | Connects to the URL sent, or the saved one, and returns the entries. Nothing is saved. 400 when there's no URL sent or saved. 429 `ZWJS_BUSY` from the limiter. 502 with the error's code and message on failure. |

- Add `ctx.zwaveJsServer: { settings, webSocket?, limiter? }` to `RouteContext`
  (`server/src/routes/context.ts`). Add an `options.zwaveJsServerWebSocket` test hook to `createApp`,
  like `homeAssistantWebSocket`.
- Add the saved URL to `GET /api/v1/settings` (`server/src/routes/settings.ts`, next to
  `homeAssistant: homeAssistant.settings.status()`) as `zwaveJsServer: { url }`. Update the settings
  response schema to match.
- **OpenAPI descriptions** should be written like the existing ones, and should say that no
  credentials are sent and that only read commands are used.
- **No cache.** The list is small and only read when the user asks. Don't use `integrationCache`.

### 4. Web

- **`web/src/lib/api.ts`**: add `saveZWaveJsServer(url)`, `clearZWaveJsServer()` and
  `readZWaveJsServerEntries({ url? })`.
- **`web/src/lib/queries.ts` and `web/src/lib/mutations.ts`**: add hooks following the
  `useZWaveJsUiPreview` and `useImportZWaveJsUi` patterns.
- **`web/src/components/settings/integrations/ZWaveJsUiPage.tsx`** becomes two groups, in this order:
  1. **"Connect to Z-Wave JS UI (recommended)"**:
     - A URL field with placeholder `ws://192.168.1.10:3000` and a **Connect** button that reads
       the entries and saves the URL once the read works. When a URL is saved, show **Read
       SmartStart list** and **Disconnect**.
     - Read entries go into the **same** `ImportPreview` the file uses: the same `SECTIONS`,
       `toRow`, preview through `POST /api/v1/import/zwave-js-ui?dryRun=true`, then import of the
       picked entries. Factor the shared preview state out of the file path rather than duplicating
       it. Treat a server read as one more "file" whose `name` is the server URL.
     - **Help text** saying the WS Server has to be on, that it has no password, and that it should
       stay on the home network and never be exposed to the internet.
     - **When the connection fails** (`ZWJS_UNREACHABLE` or `ZWJS_TIMEOUT`), show the server's
       message **plus** a short "Turn on the WS Server in Z-Wave JS UI: Settings → Home Assistant →
       WS Server" line with a link to Z-Wave JS UI's docs. Also show this line under the field
       before the first connect.
       - Docs link: `https://zwave-js.github.io/zwave-js-ui/#/usage/setup`. **Check that this page
         still has the "WS Server" section** (the source is `docs/usage/setup.md` in the
         zwave-js-ui repo) and that the anchor or section name is current before shipping.
       - Open external links with `target="_blank" rel="noreferrer"`. See the links in
         `SettingsPage.tsx`.
     - **If the entries come back without names**, add a hint that names can be filled in after
       import, or that the Export file includes them.
  2. **"Or import an exported file"**: today's file drop, unchanged.
  - **Keep the Home Assistant note at the top** of the page (added in the rename commit).
- **`web/src/components/settings/integrations/catalog.tsx`**: update the summary and intro to
  mention connecting live. Keep "Home Assistant" out of the **summary**: tests find the Home
  Assistant row with `name: /Home Assistant/`, and a second match breaks about 10 tests in
  `web/test/SettingsPage.test.tsx`.
- **Integrations list status.** The `status()` function in `IntegrationsSection.tsx` can show
  On/Off for this row, based on whether a URL is saved.
- **Mobile is out of scope.** The phone app has no Z-Wave JS UI screen, and the routes refuse phone
  keys anyway.

### 5. Docs

- **`README.md`**, in the "Z-Wave JS UI (standalone)" section: lead with connecting live, then the
  file. Include the "turn on WS Server" step and the "keep port 3000 on your home network" warning.
- **`IMPORT_FORMAT.md`**: a short note that the same entries can be read live, pointing at
  `/api/docs`. The new routes are integration routes, not import routes, so they don't need a full
  section there.
- **`CHANGELOG.md`**: add an `Unreleased` entry, following the existing style.
- **`site/index.html`** (optional): its feature card says "Import from Z-Wave JS UI or scripts".

## Tests

Run commands from the repo root. Install dependencies with `npm ci`, and build shared first with
`npm run build --workspace=shared`.

- **`server/test/`**: a new `zwaveJsServer.test.ts`, modelled on `server/test/homeAssistant.test.ts`,
  using a fake `WebSocketFactory`. Cover:
  - the happy path: version, then initialize, then entries mapped, with extra fields dropped and
    entries without a DSK dropped;
  - schema negotiation: picks `min(max, OUR_MAX)`, and a server whose max is below 11 gives
    `ZWJS_TOO_OLD`;
  - close code 1013 gives `ZWJS_NOT_READY`;
  - anything before `version` gives the single unreachable message, and a non-JSON answer before
    `version` also gives the unreachable message;
  - timeout;
  - oversized message;
  - `success: false` result gives `ZWJS_ERROR` with the message cut to 200 characters;
  - **only `initialize`/`set_api_schema` and `controller.get_provisioning_entries` were sent**;
  - routes: phone key gives 403, no URL gives 400, the limiter gives 429, PUT/DELETE round-trip, and
    `GET /api/v1/settings` includes `zwaveJsServer`.
- **`shared/test`** (or wherever shared tests live): `normalizeZWaveJsServerUrl` cases.
- **`web/test/SettingsPage.test.tsx`**: mock the new `api` functions (see `web/test/apiMock.ts`).
  Cover:
  - connect, then entries show in the preview, then import of the picked ones calls
    `api.importZWaveJsUi` with them;
  - a failed connect shows the WS Server help with its docs link;
  - Disconnect;
  - the file import still works. The existing tests should pass unchanged.
- **Before pushing:** `npm run typecheck`, `npm run lint`, `npm run format:check`, and
  `npm test` (or each workspace's tests).

## Optional follow-up (only if names and locations don't come back)

The server's `start_listening` command returns the full driver state, including nodes. If zwave-js
nodes carry `name` and `location` (it has `node.name` / `node.location`, and Z-Wave JS UI may set
them on the driver node as well as in `nodes.json`), entries that have a `nodeId` could take their
name and location from the matching node. Check this against a real install before building it. It
also costs a bigger response.

## Out of scope

- Usernames, passwords, or tokens of any kind.
- Socket.IO (port 8091), MQTT, and the trusted listener.
- Writing anything to the Z-Wave network.
- Keeping a connection open, or syncing in the background.
- The mobile app.
