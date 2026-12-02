<p align="center">
  <img src="../.github/assets/pairbasket-icon.svg" alt="" width="96">
</p>

# PairBasket mobile

The iPhone and Android app for PairBasket, built with Expo (React Native, TypeScript).

It works on its own. With no server connected, the vault is a SQLite database on the
phone, run by the same rules as the server (the shared `VaultStore` in
`../shared/src/vault/`). Connecting your PairBasket server is optional, to share one vault
with the web app.

## Features

- **Scan** a sticker with the camera (torch, close-up lens on iPhone), read one from a saved
  photo, or type the code. Matter, HomeKit and Z-Wave are decoded on the phone.
- **Scan several** saves each sticker as it's read, for a box of new devices. Name them
  later from **Incomplete**.
- **Devices:** search, filters, sort, and copy a code or its QR text. Select several to
  edit, merge or delete them together.
- **Flip through** shows one code at a time, full screen, for re-pairing a batch.
- **Trash** keeps deleted devices for 30 days, with Undo.
- **Backups:** save a `.json` backup or a `.csv` spreadsheet through the share sheet, and
  restore a backup with a preview first.
- **Maker and model** come from the CSA's public product list for Matter devices. Only the
  vendor and product numbers are sent. Settings has a switch to turn it off.
- **Lock:** optional Face ID or fingerprint.

## Connecting a server

Settings › Connect a server: scan the QR from the web app's Settings › Mobile app & API, or
type the address and key.

- The key is kept in the Keychain or Keystore, and is only sent to a server that first
  proves it holds the key (`POST /api/v1/auth/proof`).
- Plain `http://` is only allowed for home-network addresses (private IPs, Tailscale,
  `.local`, single-label names). If the web app was opened on its self-signed HTTPS port,
  open it over plain HTTP on your LAN before showing the QR, or type the address.
- An **away address** (such as Tailscale) is tried when the home address can't be reached.
- While connected, the app shows the server's vault with an offline copy, and queues new
  devices saved offline. Edits need the server.

**Not yet:** two-way sync. Devices saved on the phone stay hidden while a server is
connected, and show again after Disconnect.

## Layout

| Path | What's there |
|---|---|
| `src/app/` | Screens (Expo Router). `(tabs)` holds Devices, Scan and Settings. |
| `src/vault.tsx` | What the screens use. Sends each change to the phone's vault, or to the server when one is connected. |
| `src/lib/` | The phone's database (`localDb.ts`, `localVault.ts`), API client, sync, lookup and file sharing. |
| `src/components/` | Labels, cards, the scanner and form pieces. |
| `metro.config.js` | Bundles `../shared` straight from the repo. |

`mobile/` isn't an npm workspace: it has its own `package.json` and lockfile, and Docker
builds and CI ignore it.

## Developing

```bash
npm run build --workspace=shared   # from the repo root: the app bundles shared/dist
cd mobile
npm install
npm test                           # Vitest
npm run licenses                   # after changing dependencies: Settings › About's notices
npm run typecheck
npx expo lint
npx expo run:ios                   # or run:android; needs Xcode / Android Studio
```

- The camera, secure storage and biometrics need a development build, not Expo Go. After
  one `npx expo run:android --device` (or `run:ios --device`), later sessions only need
  `npx expo start`, until a native module changes.
- Restart the bundler with `--clear` after rebuilding `shared`.
- The simulator has no camera: use Type a code.
- To reach a server on your Mac, use `http://localhost:<port>` from the iOS simulator or
  `http://10.0.2.2:<port>` from the Android emulator.
