# @pairbasket/shared

The code that the PairBasket server, web app and phone app have in common. It isn't published to npm.

## Entry points

| Import | What it has | Needs at runtime |
| --- | --- | --- |
| `@pairbasket/shared/codes` | Decoders and encoders for Matter, HomeKit and Z-Wave pairing codes: `parsePairingInput`, `detectProtocol`, `parseMatterInput`, `parseHomeKitQr`, `parseZWaveQr`, and others | nothing |
| `@pairbasket/shared/schemas` | zod schemas for the vault's records (`DeviceSchema`, `ExportBundleSchema`, and others) and the API's answers (`SettingsResponseSchema`, `ImportSummarySchema`, and others), with their types; `ApiClientError` and `readApiResponse()` | zod |
| `@pairbasket/shared/vault` | `VaultStore`, the vault's rules over any synchronous SQLite through `SqlDb`; `SyncService`; the schema SQL; `betterSqliteDb()` | zod |
| `@pairbasket/shared` | All of the above, plus the device list's filters and sorts, the CSV export, `imageType()`, and the wording both apps use (`deviceTitle`, `plural`, `describeImport`, and others) | zod |

zod is a peer dependency: an app that uses `/schemas`, `/vault` or the main entry needs zod installed. The package has no side effects (`sideEffects: false`), so bundlers drop whatever an app doesn't import.

The Matter encodings (base38, TLV, the Verhoeff check digit) and the SHA-1 used by Z-Wave are internal. The package's own tests import them from `src/` directly.

## Working on it

```sh
npm run build --workspace=shared   # the server, web app and phone app use dist/
npm test --workspace=shared
```

The phone app is not an npm workspace: it links this folder (`file:../shared`), and Metro bundles it from `dist/`. Rebuild after changing anything here.

`VaultStore` (`src/vault/store.ts`) is built in layers, one file per area, each adding to the one before:
`storeBase` (the database, ids and clock), `lists` (areas, categories, tags), `deviceReads`, `deviceWrites`,
`trashAndMerge`, and `store` itself (export and import). Its types are in `storeTypes.ts`. A new rule goes in the file
for its area.

When you add something the server's API answers with, put its schema in `src/api.ts`. The server builds its OpenAPI document from these schemas, and both apps take their types from them.
