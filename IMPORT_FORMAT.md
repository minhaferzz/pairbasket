# Importing into PairBasket from a script

A reference for sending pairing codes to PairBasket from your own scripts. It's also in the app, under **Settings → Integrations → Your own scripts**, where you can import a list of devices from a file by hand.

| Endpoint | Use it for |
| --- | --- |
| [`POST /api/v1/import/devices`](#post-apiv1importdevices) | A list of devices, any protocol. Matched to what you have: send the whole list every time, and only what's new goes in. |
| [`POST /api/v1/devices`](#post-apiv1devices) | One device. Refused if one of its codes is already saved. |
| [`POST /api/v1/import/zwave-js-ui`](#post-apiv1importzwave-js-ui) | Z-Wave JS UI's SmartStart export (`provisioningEntries.json`). |

## Basics

- **Base URL.** Your server, such as `http://<your-server>:8484`.
- **Authentication.** `Authorization: Bearer <key>`, with the key from **Settings → API key**. Not needed when the server runs with `AUTH_MODE=none`.
- **Requests.** JSON bodies, with `Content-Type: application/json`. Query parameters are strings.
- **Errors.** A 4xx answer is `{ "error": { "code": "…", "message": "…" } }`. A body that doesn't fit is a `400`. A list import can be up to 32 MB; anything else, 1 MB.
- **Full reference.** Every endpoint and field is at `/api/docs` on your server, with the OpenAPI spec at `/api/v1/openapi.json`.

## A script that keeps PairBasket up to date

1. Give each device an `id` from your own system, and pick a `source` name for it, such as `homeassistant`: once in the query, or on each device for a list that combines systems.
2. Send the whole list to [`/api/v1/import/devices`](#post-apiv1importdevices) with `dryRun=true`. Nothing is saved.
3. Read the answer. Entries marked `check` or `invalid` say why in `reason`: fix those in your list.
4. Send the list again without `dryRun` to import it.
5. Run it whenever your list changes, or on a schedule, with the same `source`. Devices already saved are left as they are, or updated with `strategy=overwrite`.

## Pairing codes

Wherever a code goes in, PairBasket reads and checks it, the same as when you type or scan one. A sticker scanned once and typed once is the same code.

| Protocol | QR text | Typed code |
| --- | --- | --- |
| `matter` | `MT:Y.K9042C00KA0648G00` | 11 or 21 digits: `3497-011-2332` |
| `homekit` | `X-HM://…` | 8 digits: `482-91-357`. Several devices can share one (a default code). |
| `zwave` | `90…` (all digits) | The 40-digit DSK, in 8 groups of 5 |

A code is an object:

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `payload` | string | yes | QR text or a typed code. Dashes and spaces are ignored. |
| `protocol` | `"matter"` \| `"homekit"` \| `"zwave"` | | Told from the code itself (a typed code by its number of digits). |

## `POST /api/v1/import/devices`

Imports a list of devices. Each is matched to a saved one by its id, then by its codes, so sending the same list again adds nothing.

```bash
curl -X POST "http://<your-server>:8484/api/v1/import/devices?source=my-sheet&dryRun=true" \
  -H "Content-Type: application/json" -H "Authorization: Bearer <key>" \
  -d '[
        { "id": "pantry-light", "codes": [{ "payload": "1003-040-6858" }, { "payload": "482-91-357" }],
          "name": "Pantry light", "area": "Kitchen", "category": "Lighting", "tags": ["Thread"] },
        { "codes": [{ "payload": "MT:Y.K9042C00KA0648G00" }], "name": "Desk lamp" }
      ]'
```

### Query parameters

| Name | Type | Default | Description |
| --- | --- | --- | --- |
| `dryRun` | `"true"` \| `"false"` | `"false"` | With `true`, nothing is saved, and the answer says exactly what the import would do. |
| `strategy` | `"skip"` \| `"overwrite"` | `"skip"` | For devices already saved. `skip` leaves them as they are, and one deleted in PairBasket stays in Trash. `overwrite` writes the fields sent: one left out keeps its value, `null` clears it, codes are only added, `tags` replace the device's tags, and a device in Trash comes back. |
| `source` | string, up to 100: letters, digits, `.`, `-`, `_` | one shared space | The system your ids come from, such as `homeassistant`, for devices that don't give their own. Each source's ids are kept apart, so two scripts can both use `kitchen-1`. Any case: `HomeAssistant` is `homeassistant`. |

### Body: an array of devices, up to 5000

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `id` | string, up to 200 | | Your id for the device, such as `light.pantry`. See [Ids](#ids). |
| `source` | string, up to 100 | | The system this device's id comes from. Overrides the `source` query parameter, so one list can combine systems. |
| `codes` | array of [codes](#pairing-codes), 1 to 10 | yes | The device's codes, such as its Matter and HomeKit codes. |
| `area` | string, up to 100 | | An area name, matched (any case) or created. |
| `category` | string, up to 100 | | A category name, matched (any case) or created. |
| `tags` | array of strings, up to 50 | | Tag names, created if new. |
| `name` | string, up to 150 | | The device's name. |
| `locationDetail` | string, up to 250 | | Where it is within its area. |
| `manufacturer` | string, up to 120 | | Its maker. |
| `model` | string, up to 120 | | Its model. |
| `serialNumber` | string, up to 120 | | Its serial number. |
| `notes` | string, up to 4000 | | Anything else. |
| `purchaseDate` | string, up to 32 | | Any date format. |
| `status` | `"active"` \| `"storage"` \| `"retired"` | | Defaults to `"active"`. |
| `isFavorite` | boolean | | Defaults to `false`. |

Any other field is refused, so a misspelled one isn't quietly dropped.

### Response: `200`

| Field | Type | Description |
| --- | --- | --- |
| `entries` | array | One per device sent, in order. |
| `entries[].index` | number | Its place in the list. |
| `entries[].id` | string \| null | The id sent. |
| `entries[].source` | string | The source the id is from. |
| `entries[].name` | string \| null | The name sent. |
| `entries[].outcome` | string | What happened: see [Outcomes](#outcomes). |
| `entries[].reason` | string \| null | Why, for `invalid` and `check`. |
| `entries[].deviceId` | string \| null | PairBasket's id for the device matched or added. Null for a new device in a dry run. |
| `counts` | object | How many of each outcome. |
| `areasCreated`, `categoriesCreated` | number | Areas and categories made for the list. |
| `dryRun`, `strategy`, `source`, `totalInFile` | | As sent. `source` is the query parameter. |

### Example response

The answer to the command above, when the desk lamp is already saved. The pantry light would be new, so it has no `deviceId` yet.

```json
{
  "dryRun": true,
  "strategy": "skip",
  "source": "my-sheet",
  "totalInFile": 2,
  "counts": { "new": 1, "saved": 1, "updated": 0, "inTrash": 0, "restored": 0, "invalid": 0, "repeat": 0, "check": 0 },
  "areasCreated": 0,
  "categoriesCreated": 0,
  "entries": [
    { "index": 0, "id": "pantry-light", "source": "my-sheet", "name": "Pantry light", "outcome": "new", "reason": null, "deviceId": null },
    { "index": 1, "id": null, "source": "my-sheet", "name": "Desk lamp", "outcome": "saved", "reason": null, "deviceId": "0193c2a4-5f1e-7b3a-9c2d-4e8f6a1b2c3d" }
  ]
}
```

### Outcomes

| `outcome` | Means |
| --- | --- |
| `new` | Added. |
| `saved` | Already saved, and left as it is. |
| `updated` | Already saved, and given the fields sent (`strategy=overwrite`). |
| `inTrash` | Deleted in PairBasket, so left in Trash. With `strategy=overwrite`, it comes back instead. |
| `restored` | Was in Trash, and comes back with the fields sent (`strategy=overwrite`). |
| `invalid` | A code can't be read, or the device can't be saved. |
| `repeat` | The same `id` or code as an earlier device in the list. |
| `check` | PairBasket can't tell which saved device this is, so nothing changed. See [below](#when-it-asks-you-to-check). |

### Ids

An `id` is kept with the device as its id in your system. It isn't PairBasket's own id, so it can never match a device you added in the app. Ids are optional: without one, a device is found again by its codes, which don't change. An `id` helps when a code does change (a sticker that was misread), and to tell apart devices that share a HomeKit code.

A device matched by its codes, which has no id from your `source` yet, takes the one sent. After that, the id finds it.

A device holds one id per source, so it can be in several systems at once: Home Assistant and Hubitat each send the same device under their own id, and both ids stay with it. Within one source, a device's id stays: a different id from the same source with the same code [needs checking](#when-it-asks-you-to-check). Merging two devices in PairBasket keeps every source's id; where both have one from the same source, the kept device's stays. A device in Trash keeps its ids.

To forget a device's id, open it in PairBasket, choose **Edit**, and **Forget** it under **Linked to**. Do that when a device is replaced but your system keeps its id: the next import adds the new one, rather than asking you to check. A script can do the same with `PATCH /api/v1/devices/{id}` and `{ "external": [{ "source": "my-sheet", "id": null }] }`.

Devices carry their ids as `external`, a list of `{ "source", "id" }`, in `GET /api/v1/devices` and in backups.

### Good to know

- **Leaving a device out of the list doesn't remove it.** An import only adds and updates.
- **A device deleted in PairBasket stays deleted**, unless you send `strategy=overwrite`. A device deleted for good (Trash emptied) is added again if it's still in the list.
- **`overwrite` writes every run.** An edit made in the app to a field the list sends is undone at the next run. Leave a field out of the list to keep editing it in the app.

### When it asks you to check

Rather than guess, PairBasket changes nothing and reports `check` when:

- **An id belongs to a saved device with none of the same codes.** It's most likely the wrong id, and taking it would put this device's details on another one. This holds with `overwrite` too.
- **Several saved devices have the same typed HomeKit code.** Some devices ship with the same default setup code, so a typed HomeKit code only identifies a device when one device has it. Give each device an `id` to add it.
- **A code is saved under another id from the same source**, or **the codes are on different saved devices.**

QR text, and typed Matter and Z-Wave codes, are unique, so they always identify a device.

## `POST /api/v1/devices`

Adds one device. Refused if one of its codes is already saved.

```bash
curl -X POST "http://<your-server>:8484/api/v1/devices" \
  -H "Content-Type: application/json" -H "Authorization: Bearer <key>" \
  -d '{ "name": "Desk lamp", "codes": [{ "payload": "MT:Y.K9042C00KA0648G00" }] }'
```

### Body

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `codes` | array of [codes](#pairing-codes), 1 to 10 | yes | The device's codes. |
| `areaId` | string | | An area's id (`GET /api/v1/areas`). |
| `categoryId` | string | | A category's id (`GET /api/v1/categories`). |
| `tagNames` | array of strings | | Tag names, created if new. |
| `name`, `locationDetail`, `manufacturer`, `model`, `serialNumber`, `notes`, `purchaseDate`, `status`, `isFavorite` | | | As in [`/import/devices`](#body-an-array-of-devices-up-to-5000). |

### Responses

| Status | Body | Means |
| --- | --- | --- |
| `201` | device | The device, with its id. |
| `409` | `DUPLICATE_PAYLOAD` | One of its codes is already saved. Nothing is added. |
| `422` | `INVALID_PAIRING_CODE` | A code can't be read. |
| `422` | `INVALID_REFERENCE` | The area or category doesn't exist. |

## `POST /api/v1/import/zwave-js-ui`

Imports Z-Wave JS UI's SmartStart export. Devices already saved are never changed.

```bash
curl -X POST "http://<your-server>:8484/api/v1/import/zwave-js-ui?dryRun=true" \
  -H "Content-Type: application/json" -H "Authorization: Bearer <key>" \
  -d '[
        { "dsk": "18234-50219-33781-04456-29903-61127-08845-52390", "name": "Front door lock", "location": "Entry" },
        { "dsk": "00042-65535-00000-12345-54321-09876-11223-34455", "manufacturer": "Aeotec", "label": "ZWA011" }
      ]'
```

### Query parameters

| Name | Type | Default | Description |
| --- | --- | --- | --- |
| `dryRun` | `"true"` \| `"false"` | `"false"` | With `true`, nothing is saved, and the answer says what would happen to each entry. |

### Body: an array of entries, up to 5000

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `dsk` | string | yes | The 40-digit DSK. |
| `name` | string | | The device's name. Without one, `label` is used. |
| `location` | string | | An area name, matched (any case) or created. |
| `manufacturer` | string | | Its maker. |
| `label` | string | | Its model. |

Other fields in the export are ignored. Each entry's `outcome` is `new`, `saved`, `inTrash`, `invalid` or `repeat`.

## Restoring a backup

`POST /api/v1/import` takes a backup made by **Settings → Backups → Download a copy → Backup (.json)**, in its full format. It's how the apps restore one. To bring in devices from a script, use [`POST /api/v1/import/devices`](#post-apiv1importdevices).
