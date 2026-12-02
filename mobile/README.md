<p align="center">
  <img src="../.github/assets/pairbasket-icon.svg" alt="" width="96">
</p>

# PairBasket mobile

The iPhone and Android app for PairBasket, built with Expo (React Native, TypeScript).
It talks to your PairBasket server with the API key from the web app, keeps a copy of
your devices on the phone so codes open offline, and queues devices added while offline.

## What it does

- **Connect:** scan the QR from the web app's Settings › Mobile app & API, or
  type the address and key. The key is kept in the Keychain (iOS) or Keystore (Android).
  Plain `http://` is only accepted for home-network addresses (private IPs, Tailscale,
  single-label names, `.local`); anything else needs `https://`.
  The QR carries the address the web app was opened with. If that was the self-signed
  HTTPS port, the phone can't trust it yet: open the web app over plain HTTP on your LAN
  (port 8484 by default) before showing the QR, or type the address.
- **Home and away:** add an away address (Tailscale: a 100.x IP or `*.ts.net` name) in
  Settings. Each sync tries home first (1.5 s), then away. Before the key is sent anywhere,
  the server has to prove it holds it: the app sends a random nonce to
  `POST /api/v1/auth/proof` and checks the HMAC-SHA256 reply with its own key. Another
  device answering at the same address on someone else's network never gets the key.
- **Devices:** the same cards, badges and sticker-style labels as the web app, with search,
  a Filters sheet (incomplete, retired, areas, categories, tags, protocols; options with no
  devices stay behind "Show all") and a Sort menu (Updated, Name, Newest, Group by area).
  Tap a device for its codes, Copy code / Copy PIN, Copy QR text, Technical details and
  Edit. The ⋯ menu downloads the label card or QR (Photos › PairBasket album on Android,
  the share sheet on iPhone) and deletes.
- **Select several:** Select in the toolbar, or press and hold a device. Then Edit (area,
  category, status, add tags), Merge (one device saved twice) or Delete (to Trash, with
  Undo), as in the web app. Needs the server; devices waiting to sync can't be selected.
- **Trash:** Settings › Trash lists deleted devices with Restore, Delete permanently and
  Empty, as in the web app. It needs the server; nothing in Trash is kept on the phone.
- **Settings** matches the web app's: General (theme, and the server-wide maker and model
  lookup), Areas, Categories and Tags (add, rename, delete; renaming a tag onto another
  merges them), Backups (Back up now, download a backup or a copy through the share sheet,
  and Restore from a backup .json with a preview first), Trash, and a link to the API docs.
  These need the server. Restore uses `expo-document-picker`, so it needs a build made
  after it was added (`npm run android:fresh`).
- **Scan:** the native camera with torch and, on iPhone, the close-up (ultra-wide) lens.
  Codes are decoded on the phone with `../shared`, so scanning works offline. **Choose
  photo** reads the QR from a photo already on the phone (a sticker photographed before the
  device went in, a screenshot); with several pairing codes in one photo it asks which.
  Only QR codes can be read from a photo; printed digits go in Type code.
- **Scan several devices:** choose **Several** at the top of the Scan tab for a box of new
  devices. Each sticker (camera or Choose photo) is saved as soon as it's read, without a
  name, into the area picked with **Put in …**; the maker and model come from the server's
  lookup when it can be reached. Codes already saved, or already waiting to sync, are
  skipped. **N saved · Review** opens Devices showing Incomplete, where they wait for names.
  Typed codes still go to the New device screen. Offline, each one joins the queue.
- **Offline:** the copy refreshes on launch, when the app returns to the front, when the
  network comes back and on pull to refresh (only changed devices are fetched). Offline,
  everything can be viewed and copied; editing needs the server. New devices saved
  offline wait in a queue and sync on their own. A code already saved is never
  saved twice: the item is marked "Already saved" to open or remove.
- **Flip through:** one code at a time, full screen, with Mark paired (this session only).
- **Lock:** optional Face ID / fingerprint at launch and after a minute in the background.

## Layout

- `src/app/`: screens (Expo Router). `(tabs)` holds Devices, Scan and Settings;
  `flip`, `new`, `edit/[id]` and `add-code/[id]` are modals; `connect` is first run;
  `lists/[kind]`, `backups` and `trash` open from Settings.
- `src/vault.tsx`: connection, offline copy, queue and every server call.
- `src/lib/`: the API client, sync logic (pure, unit-tested), storage and file downloads.
- `src/components/`: the sticker label, cards, scanner and form pieces.
- `metro.config.js`: bundles `../shared` straight from the repo.

This folder is not an npm workspace of the repo: it has its own `package.json` and
lockfile, so the server's Docker image and `npm audit` never include React Native.
Docker builds and CI ignore `mobile/` (see `.dockerignore` and the workflow's
`paths-ignore`).

## Developing

```bash
npm run build --workspace=shared   # from the repo root: the app bundles shared/dist
cd mobile
npm install
npm test            # sync and API logic (Vitest)
npm run typecheck
npx expo lint
npx expo run:ios    # or run:android; needs Xcode / Android Studio
```

The app includes `expo-dev-client`, so a development build has Expo's launcher and dev
menu: after one `npx expo run:android --device` (or `run:ios --device`), later sessions
only need `npx expo start` and the app on the phone, until a native module changes. Open
the dev menu by shaking the phone or pressing `m` in the bundler.

The camera, secure storage and biometrics need a development build (`expo run:*` or an
EAS development build), not Expo Go. The simulator has no camera: use Type a code there.

To reach a server on your Mac from the simulator, connect to `http://localhost:<port>`
(iOS) or `http://10.0.2.2:<port>` (Android emulator).
