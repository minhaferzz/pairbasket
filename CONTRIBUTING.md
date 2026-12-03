# Contributing to PairBasket

Thanks for helping. PairBasket keeps smart-home pairing codes (Matter, HomeKit, Z-Wave) safe in a self-hosted server, a
web app and an iPhone/Android app. This guide covers setting up, the checks a pull request has to pass, and how the
code is organized.

Found a security problem? Please don't open an issue: see [SECURITY.md](SECURITY.md). Everyone taking part is
expected to follow the [Code of Conduct](CODE_OF_CONDUCT.md).

## The repo

| Folder    | What it is                                                                                                                          |
| --------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| `shared/` | Code every part uses: the pairing-code decoders, the zod schemas, and the vault (`VaultStore`, `SyncService`) over a small `SqlDb`. |
| `server/` | The Hono API over SQLite, and the Docker image.                                                                                     |
| `web/`    | The React web app (Vite, Tailwind).                                                                                                 |
| `mobile/` | The Expo app. Not an npm workspace: it has its own `package.json` and lockfile.                                                     |
| `scripts/` | Open-source notice tooling shared by the web and mobile builds.                                                                    |

The vault's rules live once, in `shared/src/vault/`. The server and the phone both run them, so a rule changed there
changes everywhere. Prefer putting logic there over duplicating it in an app.

In the server, `src/app.ts` builds the services and middleware, and the routes live one file per area in `src/routes/`
(auth, devices, sync, trash, images, areas/categories/tags, backups, settings). Describe a route's answers with the
helpers in `src/http/openapi.ts`; the OpenAPI document at `/api/docs` is built from them. A route doesn't need to update
`vault.json`: `src/http/middleware.ts` does that after any request that changed the vault.

## Setting up

You need Node.js 24 (the version is in `.nvmrc`; `nvm use` picks it up).

```bash
npm install
npm run build --workspace=shared   # the server and web app use shared's build
npm run dev                        # the server on :3000 and the web app with hot reload
```

Rebuild `shared` after changing it (`npm run build --workspace=shared`).

### The mobile app

The app needs a development build (not Expo Go), so you'll need Xcode for iOS or Android Studio for Android.

```bash
npm run build --workspace=shared   # from the repo root
cd mobile
npm install
npx expo run:ios                   # or run:android
```

After the first build, `npx expo start` is enough until a native dependency changes. More in
[mobile/README.md](mobile/README.md#developing).

## Before opening a pull request

CI runs these on every pull request, so it saves a round trip to run them first.

```bash
npm run typecheck
npm run lint           # ESLint, and Tailwind classes in their canonical form; npm run lint:fix fixes most
npm run format:check   # npm run format fixes it
npm test
```

And if you changed `mobile/` or `shared/`:

```bash
cd mobile
npm run typecheck
npm run lint
npm test
```

If you add, remove or upgrade a mobile dependency, run `npm run licenses` in `mobile/` so the app's open-source notices
match (a test fails until you do). Use `npx expo install <package>` there, which picks versions that match the Expo SDK.

## How the code is written

- **Formatting** is Prettier's, from `.prettierrc.json`. Don't hand-format; run `npm run format`.
- **Comments explain why**, not what: the reason for a rule, a workaround, a decision. The code says what it does.
- **Tests run against real SQLite**, not mocks of the store. Server tests make a server in a temp folder
  (`server/test/*.test.ts`); mobile tests drive the phone's sync engine against a real in-memory server
  (`mobile/test/harness.ts`). Add a test with each fix.
- **Words people read** (buttons, errors, settings) say what happens in plain language. An error says what went wrong
  and what to do about it.
- **Accessibility:** controls need labels, dialogs need to work from the keyboard, and the mobile app is checked with
  VoiceOver and TalkBack in mind. The linter catches some of this.
- **The web app's controls are shared components**, not class strings written out each time: `Button`, `IconButton`,
  `TextButton`, `Field` and `TextInput`, `Select`, `Chip`, `Card`, `Notice`, `Segmented`, `Switch`, `Modal` and
  `ModalHeader`, in `web/src/components/`. Colours that change in dark mode are tokens (`border-line`, `bg-surface`,
  `text-muted`, and others, listed in `web/src/index.css`), so `border-line` rather than
  `border-slate-200 dark:border-night-700`. If something new is needed in more than one place, add it there.
- **Code the server, web app and phone app all need** goes in `shared/`: see `shared/README.md`.

## Pull requests

- Branch from `main`, and keep a pull request to one change.
- Describe what changed and why, and how you checked it. For UI changes, a screenshot helps.
- CI has to pass. A maintainer reviews and merges.

## License

PairBasket is licensed under the [Apache License 2.0](LICENSE). By contributing, you agree that your contributions are
licensed under it too.
