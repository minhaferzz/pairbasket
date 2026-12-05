# Importing into PairBasket from a script

PairBasket takes codes from your own scripts in three ways. Pick the simplest one that fits. (This guide is also in the app, under **Settings → Integrations → Your own scripts**.)

| You have | Use | Notes |
| --- | --- | --- |
| One device at a time | [`POST /api/v1/devices`](#one-device-at-a-time) | The shortest request. A code that's already saved is refused. |
| A list of Z-Wave DSKs | [`POST /api/v1/import/zwave-js-ui`](#a-list-of-z-wave-dsks) | Only `dsk` is required. Matches what's already saved. |
| Many devices, any protocol | [`POST /api/v1/import`](#many-devices-the-import-file) | The backup file format. Matches what's already saved, with a preview. |

Every request needs `Authorization: Bearer <key>` (the key from **Settings → API key**) unless the server runs with `AUTH_MODE=none`. The full API, with every field, is at `/api/docs` on your server.

## Pairing codes

Anywhere a code goes in, PairBasket reads it and checks it, the same as when you type or scan one. These all work:

| Protocol | QR text | Typed code |
| --- | --- | --- |
| `matter` | `MT:Y.K9042C00KA0648G00` | 11 or 21 digits, with or without dashes: `3497-011-2332` |
| `homekit` | `X-HM://…` | 8 digits: `482-91-357` |
| `zwave` | `90…` (all digits) | The 40-digit DSK, with or without dashes: `18234-50219-33781-04456-29903-61127-08845-52390` |

A code that can't be read is refused, or skipped in an import. A sticker scanned once and typed once is the same code: PairBasket matches typed digits against a saved QR.

## One device at a time

```bash
curl -X POST "http://<your-server>:8484/api/v1/devices" \
  -H "Content-Type: application/json" -H "Authorization: Bearer <key>" \
  -d '{ "name": "Desk lamp", "codes": [{ "payload": "MT:Y.K9042C00KA0648G00" }] }'
```

`codes` holds one to a few codes for the same device, such as its Matter and HomeKit codes. PairBasket tells the protocol from the code itself (a typed code by its number of digits), so `"protocol"` is optional. Other optional fields: `areaId`, `categoryId`, `locationDetail`, `manufacturer`, `model`, `serialNumber`, `notes`, `purchaseDate`, `isFavorite`, `status` (`active`, `storage` or `retired`) and `tagNames`.

If one of the codes is already saved, the request fails with `409 DUPLICATE_PAYLOAD` and nothing is added.

## A list of Z-Wave DSKs

```bash
curl -X POST "http://<your-server>:8484/api/v1/import/zwave-js-ui?dryRun=true" \
  -H "Content-Type: application/json" -H "Authorization: Bearer <key>" \
  -d '[
        { "dsk": "18234-50219-33781-04456-29903-61127-08845-52390", "name": "Front door lock", "location": "Entry" },
        { "dsk": "00042-65535-00000-12345-54321-09876-11223-34455", "manufacturer": "Aeotec", "label": "ZWA011" }
      ]'
```

This is the format of Z-Wave JS UI's SmartStart export, and any other source can use it. Each entry needs a `dsk`. These are optional:

- `name`: the device's name. Without one, `label` is used.
- `location`: an area, matched by name (any case), or created.
- `manufacturer` and `label`: the device's maker and model.

With `dryRun=true`, nothing is saved, and the answer says what would happen to each entry: `new`, `saved` (the DSK is already in PairBasket), `inTrash` (it comes back from Trash), `invalid` or `repeat` (listed twice). Leave `dryRun` out to import. Devices already saved are never changed.

## Many devices: the import file

`POST /api/v1/import` takes the same file as **Settings → Backups → Download a copy → Backup (.json)**, so the easiest start is to download one and look at it. A file with one device:

```json
{
  "schemaVersion": 2,
  "exportedAt": "2026-12-05T12:00:00.000Z",
  "appVersion": "my-script",
  "areas": [{ "id": "kitchen", "name": "Kitchen", "floor": null, "icon": null, "sortOrder": 0 }],
  "categories": [{ "id": "lighting", "name": "Lighting", "icon": null, "color": null }],
  "tags": [],
  "devices": [
    {
      "id": "pantry-light",
      "name": "Pantry light",
      "codes": [
        { "protocol": "matter", "qrPayload": null, "manualCode": "1003-040-6858" },
        { "protocol": "homekit", "qrPayload": null, "manualCode": "482-91-357" }
      ],
      "vendorId": null,
      "productId": null,
      "categoryId": "lighting",
      "areaId": "kitchen",
      "locationDetail": "Above the shelf",
      "manufacturer": "Leviton",
      "model": "D26HD",
      "serialNumber": null,
      "status": "active",
      "isFavorite": false,
      "notes": null,
      "purchaseDate": null,
      "tags": ["Thread"],
      "createdAt": "2026-12-05T12:00:00.000Z",
      "updatedAt": "2026-12-05T12:00:00.000Z"
    }
  ]
}
```

**Every field shown must be there.** Use `null` for anything you don't have, `[]` for no tags, and `"active"` and `false` for `status` and `isFavorite`.

### The parts

- **`schemaVersion`** is `2`. `exportedAt` and `appVersion` can be anything; they aren't used.
- **`areas` and `categories`** list the ones your devices refer to. An `id` is up to 100 letters, digits, `-` or `_`, and only has to be unique within the file. On import, each one matches an area or category PairBasket already has by `id`, then by `name` (any case). Only if neither matches is it created. A file's "Kitchen" lands in your Kitchen.
- **`tags`** can stay `[]`. A device's `tags` are names, and tags that don't exist yet are created.
- **`devices`**, one per device:
  - `id`: up to 100 letters, digits, `-` or `_`. Keep the same id for the same device on every run, and a second import finds it.
  - `codes`: at least one. `protocol` is `matter`, `homekit` or `zwave`. Put QR text in `qrPayload`, or set `qrPayload` to `null` and put the typed code in `manualCode`. When `qrPayload` is set, `manualCode` can be `""`.
  - `areaId` and `categoryId`: an `id` from the file's `areas` and `categories`, or `null`.
  - `vendorId` and `productId`: Matter's vendor and product ids. Leave them `null`; they're read from the code.
  - `createdAt` and `updatedAt`: any date (ISO 8601).

### Preview first

```bash
curl -X POST "http://<your-server>:8484/api/v1/import?dryRun=true&strategy=skip" \
  -H "Content-Type: application/json" -H "Authorization: Bearer <key>" \
  --data-binary @my-devices.json
```

The answer counts what would happen: `added`, `updated`, `skipped`, `restored` (back from Trash), `invalid` (no readable code), plus `areasCreated` and `categoriesCreated`. Run it again without `dryRun=true` to import.

### Devices already saved

A device in the file matches a saved one by `id`, then by any of its codes. `strategy` decides what happens to a match:

- `skip` (the default) leaves the saved device as it is.
- `overwrite` replaces it with the file's version: name, area, codes and everything else.

A match in Trash comes back either way. A device whose code belongs to a different saved device is skipped, so an import never takes a code from one device and gives it to another.
