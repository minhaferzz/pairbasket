# Store listing

Draft text for the App Store and Google Play. Each field's limit is noted beside it;
all are within it (subtitle 24, short description 79, keywords 94, promotional text 101,
description about 1,960).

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

It's the app for PairBasket, the free, open-source server you run at home (Docker or Unraid). Your codes live on your own server, and a copy stays on your phone so they open even offline.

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

WORKS OFFLINE
• Codes open and copy without the server.
• Devices added offline wait on the phone and sync when you're back.
• Home and away addresses: it tries your home network first, then Tailscale or another address you add.

PRIVATE BY DESIGN
• No account, no ads, no analytics. The app only talks to your own server.
• Your server key is kept in the phone's secure storage, and only sent to a server that first proves it already holds it.
• Optional Face ID or fingerprint lock.
• Backups, restore and export (JSON, ZIP, CSV) from Settings.

You'll need a PairBasket server to connect to. Setup takes a few minutes: see github.com/minhaferzz/pairbasket.

## Category

- App Store: Utilities (secondary: Productivity)
- Google Play: Tools

## Privacy

Nothing is collected by the developer. The app has no analytics, crash reporting, ads or
third-party services. It only connects to the server address the user enters.

- **App Store › App Privacy:** Data Not Collected.
- **Google Play › Data safety:** no data collected or shared. Check this answer against
  Google's current guidance before submitting: data sent to a server the user runs
  themselves may still need declaring as "collected", marked as encrypted in transit
  (https) and not shared.
- **Privacy policy URL:** both stores require one, even for apps that collect nothing.
  A short page saying the above is enough; it could live in the repo or on GitHub Pages.

### Permissions, and why

| Permission | Why |
| --- | --- |
| Camera | Reads the QR code on a device's pairing sticker |
| Photos (read, chosen photo only) | Reads a QR code from a photo you choose |
| Photos (save) | Saves label and QR images you download |
| Face ID / biometrics | Optional app lock |
| Local network (iOS) | Connects to your PairBasket server at home |

## Notes for app review

The app does nothing without a PairBasket server. Reviewers need one to reach, with
sample devices in it:

- Run a demo server reachable over https, filled with sample devices (the screenshots
  were taken against one), and give its address and API key in the review notes.
- Explain that PairBasket is self-hosted and the server is free and open source.

## Before submitting

- **Trademarks:** "Matter" belongs to the Connectivity Standards Alliance and "HomeKit"
  to Apple. Saying the app works with them in the description is normal. Keep them out
  of the app name and icon, and avoid suggesting official certification.
- **Screenshots:** see `screenshots/android/` and the list in `README.md`. Apple needs
  iPhone sizes (6.9", 1320 × 2868, or 6.5", 1284 × 2778), taken on an iOS simulator.
- **Version:** 1.0.0, from `app.json`.
