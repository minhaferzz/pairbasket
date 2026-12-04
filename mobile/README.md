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
- **Sticker photos:** take or choose one on a device, or keep the photo a code was read from.
  They sync with the server like everything else.
- **Trash** keeps deleted devices for 30 days, with Undo.
- **Backups:** save a `.json` backup or a `.csv` spreadsheet through the share sheet, and
  restore a backup with a preview first.
- **Maker and model** come from the CSA's public product list for Matter devices. Only the
  vendor and product numbers are sent. Settings has a switch to turn it off.
- **Lock:** optional Face ID, Touch ID, fingerprint or passcode. Whether or not it's on, the app switcher shows a
  blank PairBasket screen rather than codes, and the vault isn't included in Android cloud
  backups (`allowBackup: false`; on Android the Recents part is `plugins/withPrivateRecents.js`).

## Connecting a server

Settings › Connect a server: scan the QR from the web app's Settings › Mobile app ›
Connect the app, or type the address and the code shown under it. The code works once, for 10 minutes;
the phone checks the server with it, then trades it for a key of its own, which the web app
can disconnect. With the web app open on the phone itself, **Open in the PairBasket app** under
the QR opens the app with both filled in (`pairbasket://connect?server=…&code=…`). Any web page
can open such a link, so the app takes only a pairing code from one, names the server, and
waits for **Continue**.

A phone disconnected in the web app says so in Settings, with **Connect again**. With a new
QR from the same server (matched by the vault id in `/api/v1/meta`), only its key changes:
changes made while it was disconnected are kept and sync. Another server merges as usual. When the phone already has devices, it shows what merging the two
vaults will do before anything is sent (devices added, devices combined because they share
a code).

- The phone's vault stays the one the app uses. Each change is recorded with the fields it
  touched and synced on launch, on return to the app, when the network comes back, on pull
  to refresh, and a moment after the change. Everything works offline; changes wait on the
  phone. See `src/lib/syncEngine.ts` and the server's `/api/v1/sync/*`.
- The phone swaps the QR's main key for a key of its own (`POST /api/v1/auth/devices`), named
  after the phone's model (numbered if another phone has that name), so it can be renamed or
  disconnected on its own in the web app's Settings › Mobile app. The key is kept in the Keychain or Keystore, and is only sent to a server that first
  proves it holds it (`POST /api/v1/auth/proof`).
- Plain `http://` is only allowed for home-network addresses (private IPs, Tailscale,
  `.local`, single-label names). If the web app was opened on its self-signed HTTPS port,
  open it over plain HTTP on your LAN before showing the QR, or type the address.
- An **away address** (such as Tailscale) is tried when the home address can't be reached.
- **Stop syncing** removes the key; the devices stay on the phone.

## Layout

| Path | What's there |
|---|---|
| `src/app/` | Screens (Expo Router). `(tabs)` holds Devices, Scan and Settings. |
| `src/vault.tsx` | What the screens use: each change goes to the phone's vault and, with a server, syncs. |
| `src/lib/` | The phone's database (`localDb.ts`, `localVault.ts`), sync (`syncEngine.ts`), photos (`photos.ts`), API client, lookup and file sharing. |
| `src/components/` | Labels, cards, the scanner and form pieces. |
| `metro.config.js` | Bundles `../shared` straight from the repo. |

`mobile/` isn't an npm workspace: it has its own `package.json` and lockfile, and the Docker
image leaves it out. CI checks it on every pull request (typecheck, lint, tests).

## Developing

```bash
npm run build --workspace=shared   # from the repo root: the app bundles shared/dist
cd mobile
npm install
npm test                           # Vitest
npm run licenses                   # after changing dependencies: Settings › About's notices
npm run typecheck
npm run lint
npx expo run:ios                   # or run:android; needs Xcode / Android Studio
```

- The camera, secure storage and biometrics need a development build, not Expo Go. After
  one `npx expo run:android --device` (or `run:ios --device`), later sessions only need
  `npx expo start`, until a native module changes.
- Restart the bundler with `--clear` after rebuilding `shared`.
- The simulator has no camera: use Type a code.
- To reach a server on your Mac, use `http://localhost:<port>` from the iOS simulator or
  `http://10.0.2.2:<port>` from the Android emulator.

## Release builds

[`.github/workflows/mobile-build.yml`](../.github/workflows/mobile-build.yml) builds signed Android (`.apk`, `.aab`) and iOS (`.ipa`) binaries directly on GitHub Actions using `expo prebuild`, Gradle, and Xcode.

### Triggering a build

- **Release tag (`mobile-v*`):**
  ```bash
  git tag mobile-v1.0.0
  git push origin mobile-v1.0.0
  ```
  Signs Android with repository secrets (`pairbasket-<version>-android.apk` and `.aab`). If the three iOS signing secrets are configured, iOS exports a signed App Store `.ipa` to workflow artifacts; if all three are unset, iOS automatically falls back to an unsigned `pairbasket-<version>-ios-unsigned.ipa` attached to the GitHub Release for sideloading (AltStore / SideStore / TrollStore). Tags with a `-prerelease` suffix (e.g. `mobile-v1.0.0-rc.1`) mark the GitHub Release as a pre-release while keeping a valid `X.Y.Z` store version.
- **Manual dispatch:** In **Actions › Mobile Build › Run workflow**, choose `all`, `android`, or `ios`, optionally override the build number, and uncheck **Sign release builds with repository secrets** (`sign: false`) to run an unsigned verification build without secrets.

### Required GitHub Secrets

Encode binary files as single-line base64 before pasting into **Settings › Secrets and variables › Actions**:

```bash
base64 -i <file> | tr -d '\n'
```

| Secret | Platform | Description |
| --- | --- | --- |
| `ANDROID_KEYSTORE_BASE64` | Android | Base64-encoded release `.jks` / `.keystore` file |
| `ANDROID_KEYSTORE_PASSWORD` | Android | Keystore password |
| `ANDROID_KEY_ALIAS` | Android | Key alias inside the keystore |
| `ANDROID_KEY_PASSWORD` | Android | Key password (same as keystore password for PKCS12) |
| `IOS_CERTIFICATE_BASE64` | iOS (optional) | Base64-encoded `.p12` Apple Distribution certificate |
| `IOS_CERTIFICATE_PASSWORD` | iOS (optional) | Password protecting the `.p12` file |
| `IOS_PROVISIONING_PROFILE_BASE64` | iOS (optional) | Base64-encoded App Store `.mobileprovision` for `com.emptytea.pairbasket` |

The iOS secrets are optional until you enroll in the Apple Developer Program—adding all three automatically switches `mobile-v*` builds to signed App Store `.ipa` exports with no workflow changes. When set, the Team ID, profile UUID, and profile name are extracted automatically from the `.mobileprovision` file during the build.

### Outputs

- **GitHub Release (on `mobile-v*` tags):** `pairbasket-<version>-android.apk`, `SHA256SUMS.txt`, and `pairbasket-<version>-ios-unsigned.ipa` (when iOS signing secrets are unset).
- **Workflow artifacts:** `android-build` (`pairbasket-<version>-android.apk` and `.aab`) and `ios-build` (signed `pairbasket-<version>-ios.ipa` or unsigned `.ipa`).
