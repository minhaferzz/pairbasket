# Store artwork

Not bundled into the app. Upload these when publishing.

| File | Where it goes |
| --- | --- |
| `app-store-icon-1024.png` | App Store Connect (1024 × 1024, no transparency). EAS builds also take the iOS icon from `assets/expo.icon` |
| `play-icon-512.png` | Google Play Console › Store listing › App icon |
| `play-feature-graphic.png` | Google Play Console › Store listing › Feature graphic (1024 × 500) |

`source/` holds the white mark and wordmark, made from the brand kit's
`pairbasket-icon-color.svg` and `pairbasket-wordmark-color.svg`. The green is
`#22a85a` → `#15803d`, the same as the app icon.

`listing.md` has the store text: name, subtitle, descriptions, keywords, privacy
answers and review notes.

## Screenshots

All four sets come from release builds connected to a demo server with made-up devices
and brands (no real codes), then disconnected with **Stop syncing**, so Settings shows
"On this phone". The status bar is clean (9:41, full battery). Front Door Lock's sticker
photo is a rendered mock-up of a box label, not a photo of a real product.

| Folder | Size | Device | Store slot |
| --- | --- | --- | --- |
| `screenshots/ios/` | 1320 × 2868 | iPhone 17 Pro Max simulator (iOS 26) | App Store, iPhone 6.9" (scaled down for smaller iPhones) |
| `screenshots/ipad/` | 2752 × 2064 | iPad Pro 13" simulator, landscape | App Store, iPad 13" (required, as the app supports iPad) |
| `screenshots/android/` | 1080 × 2160 | Android emulator | Google Play, phone |
| `screenshots/android-tablet/` | 2560 × 1600 | Pixel Tablet emulator | Google Play, 10" tablet (7" too) |

Play refuses a screenshot whose long side is more than twice its short side, so the
Android phone set is exactly 2:1 rather than a modern phone's 20:9. The files have no
alpha channel, which App Store Connect requires.

Every folder uses the same file names:

| File | Shows |
| --- | --- |
| `01-welcome.png` | First run: save your first pairing code |
| `02-devices.png` | Devices (a grid of three on tablets) |
| `03-device-matter.png` | Front Door Lock's Matter code, with its sticker photo |
| `04-device-homekit.png` | The same lock's HomeKit code |
| `05-device-zwave.png` | A Z-Wave code with its S2 PIN and DSK |
| `06-flip-through.png` | Flip through, one code marked paired |
| `07-settings.png` | Settings: "On this iPhone" (or iPad, phone, tablet) |
| `08-devices-dark.png` | Devices in dark mode |
| `09-device-dark.png` | A device in dark mode |

Still to take:

- **Scan:** simulators and emulators have no real camera, so take this on a phone
  pointed at a real sticker.

Play takes 2 to 8 screenshots per device type and the App Store up to 10; 02, 03, 05,
06 and 08 make a good set for either.
