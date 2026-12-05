<p align="center">
  <img src="../.github/assets/pairbasket-icon.svg" alt="PairBasket" width="88">
</p>

<h1 align="center">PairBasket Mobile</h1>

<p align="center">
  The mobile app for PairBasket — keep every <b>Matter</b>, <b>HomeKit</b>, and <b>Z-Wave</b> pairing code in your pocket, with or without a server.
</p>

<p align="center">
  <b>Android:</b> coming soon to Google Play ·
  <b>iPhone &amp; iPad:</b> ready, and releases if there's interest: <a href="https://github.com/minhaferzz/pairbasket/issues/28">give it a 👍</a>
</p>

<p align="center">
  <a href="#features">Features</a> ·
  <a href="#connecting-a-server">Connecting a server</a> ·
  <a href="#developing">Developing</a> ·
  <a href="#release-builds">Release builds</a> ·
  <a href="../README.md">Main README</a>
</p>

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="../site/assets/08-devices-dark.webp">
    <img src="../site/assets/02-devices.webp" alt="PairBasket mobile app devices list" width="260">
  </picture>
  &nbsp;&nbsp;
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="../site/assets/09-device-dark.webp">
    <img src="../site/assets/03-device-matter.webp" alt="PairBasket mobile app Matter device detail" width="260">
  </picture>
</p>

PairBasket Mobile works completely **offline on its own** — no account or server required. Your vault lives in a local SQLite database on your phone or tablet, powered by the same shared rules as the server (`../shared/src/vault/`). If you also self-host a PairBasket server, connecting it is optional and keeps everything in sync with the web app.

---

## Features

- **Native camera scanning** — Scan QR stickers directly with your phone's camera (with torch and close-up lens support on iPhone), pick a saved photo, or type a code manually. Matter, HomeKit, and Z-Wave codes are decoded and validated right on your device.
- **Scan several** — Unboxing a batch of new devices? Each sticker is saved the moment it's read, ready to name later under **Incomplete**.
- **Built for re-pairing** — Search, filter, sort, and copy codes or raw QR text. Use **Flip through** to step through codes full-screen one by one, or select multiple devices to edit, merge, or delete together.
- **Sticker photos** — Attach photos to any device or keep the photo a code was scanned from; photos sync with your server too.
- **Safety & backups** — Deleted devices stay in **Trash** for 30 days with **Undo**. Export `.json` backups or `.csv` spreadsheets through the system share sheet, and restore backups with a preview first.
- **Optional CSA DCL lookup** — Automatically fills in Matter maker and model names from the CSA's public product list using only vendor and product IDs (can be turned off in **Settings**).
- **Private & locked** — Optional Face ID, Touch ID, fingerprint, or passcode lock. The app switcher always shows a blank PairBasket screen instead of your codes, and the vault is excluded from Android cloud backups (`allowBackup: false`, private Recents via `plugins/withPrivateRecents.js`).

---

## Connecting a server

1. In the PairBasket web app, open **Settings → Mobile app → Connect the app**.
2. On your phone, open **Settings → Connect a server** and scan the QR code (or type the server address and one-time code).
   - If you already have the web app open on your phone, tap **Open in the PairBasket app** under the QR code to launch the app with everything filled in (`pairbasket://connect?server=…&code=…`).
3. If your phone already has saved devices, PairBasket previews what will be merged (new devices added, matching codes combined) before anything is sent.

### How syncing works

- **Offline-first:** Every change is saved locally on your phone first and synced automatically on launch, when returning to the app, when the network reconnects, on pull-to-refresh, or shortly after an edit.
- **Home & away addresses:** Add a secondary **away address** (such as a Tailscale URL). The app checks both at once and prefers your home server when it responds — no Wi-Fi name or location permission needed.
- **Safe by default:** Plain `http://` is only allowed for home-network addresses (private IPs, Tailscale, `.local`, and single-label hostnames).
- **Independent device keys:** Each phone trades the 10-minute pairing QR for its own key stored in the Keychain / Keystore, and only sends it after the server proves it holds it. You can rename or disconnect individual phones in the web app's **Settings → Mobile app**, or tap **Stop syncing** on the phone (your local devices stay on the phone).

<details>
<summary>Sync &amp; auth implementation details</summary>

- Pairing swaps the one-time QR key for a per-device key via `POST /api/v1/auth/devices`, named after the phone's model (e.g. `iPhone 15 (2)` if another matches).
- Server identity is verified via `POST /api/v1/auth/proof` before sending the key.
- Incremental sync uses `src/lib/syncEngine.ts` and the server's `/api/v1/sync/*` endpoints.
- If a phone is disconnected from the web app, tapping **Connect again** with a new QR from the same server (matched by vault ID in `/api/v1/meta`) replaces only the key and preserves offline edits.

</details>

---

## Developing

Built with **Expo** (React Native, TypeScript). `mobile/` has its own `package.json` and lockfile (it is not an npm workspace and is excluded from the Docker image), and CI runs typecheck, lint, and tests on every pull request.

```bash
npm run build --workspace=shared   # from repo root: mobile bundles shared/dist
cd mobile
npm install
npm test                           # Vitest
npm run typecheck
npm run lint
npm run licenses                   # regenerate Settings › About open-source notices
npx expo run:ios                   # or npx expo run:android (requires Xcode / Android Studio)
```

> [!NOTE]
> Camera, secure storage, and biometrics require a **development build** (not Expo Go). After an initial `npx expo run:ios --device` or `npx expo run:android --device`, you can use `npx expo start` until a native dependency changes.

<details>
<summary>Simulator tips &amp; folder layout</summary>

- **After rebuilding `shared/`:** Restart the Metro bundler with `npx expo start --clear`.
- **No camera in simulators:** Use **Type a code** to add devices.
- **Reaching a local server:** Use `http://localhost:<port>` from the iOS simulator, or `http://10.0.2.2:<port>` from the Android emulator.

| Path | Contents |
| --- | --- |
| `src/app/` | Screens (Expo Router). `(tabs)` holds Devices, Scan, and Settings. |
| `src/vault.tsx` | Vault hook used by screens: writes locally first and syncs when connected. |
| `src/lib/` | Local SQLite (`localDb.ts`, `localVault.ts`), sync (`syncEngine.ts`), photos (`photos.ts`), API client, DCL lookup, and file sharing. |
| `src/components/` | Labels, cards, scanner, and form components. |
| `metro.config.js` | Bundles `../shared` directly from the repository. |

</details>

---

## Release builds

[`.github/workflows/mobile-build.yml`](../.github/workflows/mobile-build.yml) builds signed Android (`.apk`, `.aab`) and iOS (`.ipa`) binaries on GitHub Actions using `expo prebuild`, Gradle, and Xcode.

### Triggering a build

- **Release tag (`mobile-v*`):**
  ```bash
  git tag mobile-v1.0.0
  git push origin mobile-v1.0.0
  ```
  - **Android:** Signed with repository secrets (`pairbasket-<version>-android.apk` and `.aab`).
  - **iOS:** Exports a signed App Store `.ipa` when all three iOS signing secrets are set; otherwise falls back to an unsigned `pairbasket-<version>-ios-unsigned.ipa` attached to the GitHub Release for sideloading (AltStore / SideStore / TrollStore).
  - Tags with a `-prerelease` suffix (e.g. `mobile-v1.0.0-rc.1`) mark the GitHub Release as a pre-release while keeping a valid `X.Y.Z` store version.
- **Manual dispatch:** In **Actions → Mobile Build → Run workflow**, choose `all`, `android`, or `ios`, optionally override the build number, and uncheck **Sign release builds with repository secrets** (`sign: false`) for an unsigned verification build.

### Outputs

- **GitHub Release (on `mobile-v*` tags):** `pairbasket-<version>-android.apk`, `SHA256SUMS.txt`, and `pairbasket-<version>-ios-unsigned.ipa` (when iOS signing secrets are unset).
- **Workflow artifacts:** `android-build` (`pairbasket-<version>-android.apk` and `.aab`) and `ios-build` (signed `pairbasket-<version>-ios.ipa` or unsigned `.ipa`).

<details>
<summary>Required GitHub Secrets</summary>

Encode binary files as single-line base64 before adding them under **Settings → Secrets and variables → Actions**:

```bash
base64 -i <file> | tr -d '\n'
```

| Secret | Platform | Description |
| --- | --- | --- |
| `ANDROID_KEYSTORE_BASE64` | Android | Base64-encoded release `.jks` / `.keystore` file |
| `ANDROID_KEYSTORE_PASSWORD` | Android | Keystore password |
| `ANDROID_KEY_ALIAS` | Android | Key alias inside the keystore |
| `ANDROID_KEY_PASSWORD` | Android | Key password (same as keystore password for PKCS12) |
| `IOS_CERTIFICATE_BASE64` | iOS *(optional)* | Base64-encoded `.p12` Apple Distribution certificate |
| `IOS_CERTIFICATE_PASSWORD` | iOS *(optional)* | Password protecting the `.p12` file |
| `IOS_PROVISIONING_PROFILE_BASE64` | iOS *(optional)* | Base64-encoded App Store `.mobileprovision` for `com.emptytea.pairbasket` |

The iOS secrets are optional until you enroll in the Apple Developer Program — adding all three automatically switches `mobile-v*` builds to signed App Store `.ipa` exports with no workflow changes (Team ID, profile UUID, and profile name are extracted from the `.mobileprovision` file).

</details>
