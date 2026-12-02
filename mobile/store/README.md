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

Both sets come from release builds connected to a demo server with made-up devices
(no real codes), with a clean status bar (9:41, full battery).

- `screenshots/android/`: 1080 × 2400, Android emulator.
- `screenshots/ios/`: 1320 × 2868, iPhone 17 Pro Max simulator (iOS 26). This is the
  App Store's 6.9" size, which it scales down for smaller iPhones.

Both folders use the same file names:

| File | Shows |
| --- | --- |
| `01-connect.png` | First run: link to your server |
| `02-devices.png` | Devices grouped by area |
| `03-device-matter.png` | A device's Matter code, sticker style |
| `04-device-homekit.png` | The same device's HomeKit code |
| `05-device-zwave.png` | A Z-Wave code with its S2 PIN and DSK |
| `06-flip-through.png` | Flip through, one code at a time (iOS: taken in dark mode) |
| `07-settings.png` | Settings |
| `08-devices-dark.png` | Devices in dark mode |
| `09-device-dark.png` | A device in dark mode |

Still to take:

- **Scan:** the emulator's camera shows a fake 3D room, so take this on a phone
  pointed at a real sticker.
- **Android Settings:** retake if you want, since it shows the emulator's address
  (`10.0.2.2:3100`) as the home address. The iPhone one shows a normal home address.

Play takes 2 to 8 phone screenshots and the App Store up to 10; 02, 03, 05, 06 and 08
make a good set for either.
