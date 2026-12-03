This is an Expo/React Native mobile application. Prioritize mobile-first patterns, performance, and cross-platform compatibility.

## This project

- **The vault runs on the phone.** It's the shared `VaultStore` from `../shared/src/vault/`, over expo-sqlite
  (`src/lib/localDb.ts`, `src/lib/localVault.ts`). A server is optional and only syncs (`src/lib/syncEngine.ts`).
  Change vault rules in `shared/`, not here.
- **`src/vault.tsx` only wires things up** for React. The server link (connecting, keys, addresses) is
  `src/lib/serverSession.ts`, sync runs are `src/lib/syncController.ts`, and what screens can do is
  `src/lib/vaultActions.ts`, all plain TypeScript. `test/vaultSession.test.ts` drives them against a server in memory.
  Screens read the vault and actions with `useVault()`, and sync status with `useSyncStatus()`, so only screens that
  show sync status re-render on each sync.
- **Build `shared` first** (`npm run build --workspace=shared` from the repo root): the app bundles its `dist/`.
- **Metro** (`metro.config.js`) turns off hierarchical lookup on purpose and falls back to a package's own
  nested `node_modules`. Read the comments there before changing it.
- **Tests** are Vitest in `test/`; `test/harness.ts` runs the phone's vault and sync engine against a real in-memory
  server on better-sqlite3. Add a test with each fix.
- **After changing dependencies**, run `npm run licenses` (a test checks the notices are current).
- **Format from the repo root** (`npm run format`): Prettier's ignore file is there.
- **CI** (`.github/workflows/ci.yml`) runs `npm run typecheck`, `npm run lint` and `npm test` here on every pull
  request.

## Expo has changed — do not trust your training data

Expo ships breaking changes every SDK release. APIs you remember are likely renamed, moved, or removed. Before writing any code that touches an Expo, EAS, or React Native API:

1. Read the major version of the `expo` package in `package.json`.
2. Fetch the matching versioned docs: `https://docs.expo.dev/versions/v<major>.0.0/`
3. For anything else, fetch https://docs.expo.dev/llms.txt — an index of all Expo docs with corrections to common LLM misconceptions. Follow its links to the specific page you need; never answer from memory.

## Commands

Use `bunx` instead of `npx` if the project uses bun (`bun.lock` present).

```bash
npx expo install <package>  # ALWAYS use instead of npm/yarn/pnpm/bun add — resolves SDK-compatible versions
npx expo start              # start the dev server
npx expo lint               # lint
npx tsc --noEmit            # typecheck
npx expo-doctor             # diagnose dependency and config issues
npx expo install --fix      # fix incompatible package versions
```

Run lint and typecheck before declaring any task done.

## Navigation & Routing

- Use **Expo Router** for all navigation. Routes live in `src/app/` — every file there is a screen, `_layout.tsx` files define navigators. Keep non-route code (components, hooks, utils) outside `src/app/`.
- Import `Link`, `router`, and `useLocalSearchParams` from `expo-router`.
- Docs: https://docs.expo.dev/router/introduction.md

## Building with EAS

Use EAS to build, sign, and submit the app in the cloud (`eas build`, `eas submit`) and to ship over-the-air updates (`eas update`) — no local Xcode or Android Studio required. Run EAS CLI as `bunx eas-cli <command>` in Bun projects, or `npx eas-cli@latest <command>` otherwise; substitute that for bare `eas` in docs examples.
Docs: https://docs.expo.dev/eas/index.md

## Rules

- If `ios/` and `android/` directories do not exist, they are generated (Continuous Native Generation). Never create or edit them by hand — configure native behavior in `app.json` and config plugins.
- Expo Go only includes its bundled native modules. After adding a library with native code, the app needs a development build: `npx expo run:ios|android` locally, or `eas build --profile development`.
- Prefer recommended Expo modules over third-party libraries, and check your available skills before adding dependencies. Docs: https://docs.expo.dev/versions/latest/index.md
