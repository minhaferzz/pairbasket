# Store listing

Draft text for the App Store and Google Play. Each field's limit is noted beside it;
all are within it (subtitle 24, short description 79, keywords 94, promotional text 101,
description about 2,200).

## Name

**PairBasket** (App Store and Play: 30 max)

## Subtitle (App Store, 30 max)

Smart-home pairing codes

## Short description (Google Play, 80 max)

Keep every Matter, HomeKit and Z-Wave pairing code, ready for the next re-pair.

## Keywords (App Store, 100 max, comma-separated, no spaces)

matter,homekit,zwave,z-wave,pairing,setup code,qr,smart home,home assistant,self-hosted,backup

## Promotional text (App Store, 170 max)

Scan a box of new devices in one go: each sticker is saved the moment it's read, ready to name later.

## Description (App Store and Google Play, 4000 max)

PairBasket keeps the pairing codes from your smart-home devices, so they're there when you need them: after a factory reset, a move to a new hub, or long after the sticker and box are gone.

Everything works on your phone or tablet: no account, and no server needed. If you run PairBasket, the free, open-source server for your home (Docker or Unraid), you can connect it to use the same codes in the web app.

SCAN ONCE
• Scan the QR sticker with the camera, choose a photo of it, or type the code.
• Reads Matter, HomeKit and Z-Wave SmartStart codes, and checks each one.
• Scan several: for a box of new devices, each sticker is saved as soon as it’s read, straight into an area. Name them later.
• Matter and HomeKit on one device? Keep both codes together.

RE-PAIR IN SECONDS
• Each code is shown the way its sticker prints it, QR and digits, ready to scan from your hub's app.
• Copy the code, or the QR text for tools such as matter.js and chip-tool.
• Save a replacement label to print.
• Flip through every code full screen when re-pairing a batch of devices.

STAY ORGANIZED
• Areas (rooms, or any part of your home), categories, tags, and search by name or code.
• Filters for devices still missing a name, area or category.
• Edit, merge or delete several devices at once, with a Trash that keeps them for 30 days.
• Made for iPad and Android tablets too: devices in a grid, and settings and each device's codes side by side.

WORKS ON ITS OWN
• Your codes are saved on your phone or tablet, and open and copy with no connection at all.
• Optional: connect your own PairBasket server. Home and away addresses: it tries your home network first, then Tailscale or another address you add.

PRIVATE BY DESIGN
• No account, no ads, no analytics.
• Your codes never leave your phone or tablet, unless you connect your own server.
• To fill in a Matter device's maker and model, only its maker and product numbers are looked up in the CSA's public product list. You can turn this off.
• Your server key is kept in secure storage on your phone or tablet, and only sent to a server that first proves it already holds it.
• Optional lock with Face ID, Touch ID, a fingerprint or your passcode.
• Save a backup or a spreadsheet of your codes to Files or a cloud drive, and restore from a backup.

PairBasket is free and open source (Apache 2.0): github.com/minhaferzz/pairbasket

## Category

- App Store: Utilities (secondary: Productivity)
- Google Play: Tools

## Privacy

Nothing is collected by the developer: no analytics, crash reporting, ads or accounts.
The vault stays on the phone or tablet unless the user connects their own server. What leaves the
phone or tablet:

- **Maker and model lookup (both platforms, can be turned off):** for a Matter device, its
  vendor and product numbers (which say what model it is, not which device) go to the
  CSA's public DCL at `on.dcl.csa-iot.org`. No codes, no identifiers.
- **Google ML Kit (Android only):** `expo-camera` reads barcodes on Android with ML Kit
  (`com.google.mlkit:barcode-scanning`). Per Google's ML Kit data disclosure
  (developers.google.com/ml-kit/android-data-disclosure, checked December 2026), it sends
  Google diagnostics and usage analytics: device maker, model and OS version; the app's
  package name and version; a per-installation id "not intended to uniquely identify a user
  or physical device"; and performance, configuration (image format and size), events and
  error codes. Not camera images or what the codes say. Encrypted in transit (HTTPS), not
  transferred to third parties, and there's no switch to turn it off. iOS reads barcodes on
  the phone or tablet with Apple's frameworks and ZXing, with nothing sent.
- **The user's own server,** when they connect one.

- **App Store › App Privacy:** Data Not Collected. The DCL request carries product numbers
  only, nothing about the user.
- **Google Play › Data safety:** the app itself collects nothing; ML Kit does. Answers:
  - Does the app collect or share user data? **Yes** (ML Kit).
  - Is all data encrypted in transit? **Yes.**
  - Can users ask for their data to be deleted? **No** (none is held by the developer, and
    Google's page offers no way for ML Kit's).
  - **App info and performance › Diagnostics:** collected, not shared, processed
    ephemerally: no; required (not optional); purpose **Analytics**.
  - **Device or other IDs:** collected, not shared; required; purpose **Analytics**.
  - The maker and model lookup isn't declared: it sends product numbers (what model a
    device is), nothing about the user or their phone or tablet.
  - Data sent to a server the user runs themselves isn't collected by the developer. Check
    this, and the ML Kit page, against Google's current guidance before submitting.
- **Domains:** pairbasket.com is the public home, used for contact addresses, the privacy policy and support.
  pairbasket.app redirects to it, and could later be a short "get the app" link.
  - Contacts: `conduct@pairbasket.com` and `security@pairbasket.com`.
  - Store support email: `support@pairbasket.com`.
- **Privacy policy URL:** both stores require one, even for apps that collect nothing. Use `https://pairbasket.com/privacy`,
  for example served by GitHub Pages. It should say:
  - The developer collects nothing: no accounts, analytics, crash reports or ads. Codes stay on
    the phone or tablet, or on the user's own server if they connect one.
  - The maker and model lookup sends a Matter device's vendor and product numbers to the
    CSA's public product list; Settings turns it off.
  - On Android, Google's ML Kit barcode scanner sends anonymous diagnostics (device model,
    OS and app version, performance) to Google. Camera images and codes stay on the phone or tablet.

### Permissions, and why

| Permission | Why |
| --- | --- |
| Camera | Reads the QR code on a device's pairing sticker |
| Photos (read, chosen photo only) | Reads a QR code from a photo you choose |
| Photos (save) | Saves label and QR images you download |
| Face ID / biometrics | Optional app lock |
| Local network (iOS) | Connects to your PairBasket server at home, only if you add one |

## Notes for app review

The app works entirely on the phone or tablet, so reviewers need no account or server:

> PairBasket stores smart-home pairing codes on the device. To try it, tap Type a code on
> the first screen and enter the Matter test code 3497-011-2332, then Save. Every feature
> works without a server. Connecting a self-hosted PairBasket server (Settings › Connect a
> server) is optional, for people who run the free, open-source server at home.

## Before submitting

- **Trademarks:** "Matter" belongs to the Connectivity Standards Alliance and "HomeKit"
  to Apple. Saying the app works with them in the description is normal. Keep them out
  of the app name and icon, and avoid suggesting official certification.
- **Screenshots:** `screenshots/android/` and `screenshots/ios/` (6.9", 1320 × 2868);
  see `README.md`.
- **Version:** 1.0.0, from `app.json`.
- **Open-source notices:** Settings › About › Open source licenses comes from
  `src/generated/licenses.json`. Run `npm run licenses` after any dependency change (the
  app's tests fail until you do), and before each store build.
