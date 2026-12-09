# Enhakkore app (iOS and Android)

React Native with Expo. It uses the same API, database and accounts as the
website; the server stays the source of truth. Plan: `docs/native-app/IMPLEMENTATION_PLAN.md`.

This folder sits outside the root npm workspaces on purpose, so the website and
API builds are unaffected. Shared code comes from `packages/shared`,
`packages/api-client` and `packages/design-tokens` (navy and beige).

## Run

```bash
cd apps/native
npm install
npx expo start            # scan with a development build or Expo Go
EXPO_PUBLIC_API_URL=http://<your-computer>:4000/api npx expo start   # against a local API
```

## Check

```bash
npm run typecheck         # app and tests
npm test                  # unit and screen tests
npm run bundle:check      # builds the iOS and Android JavaScript bundles
```

## What Phase 0 contains

- Sign in (with two-step code), create account, reset password by code, interests onboarding.
- Session token in the Keychain/Keystore; renewed before it expires; removed on sign-out.
- Offline cache encrypted on the phone (AES-256, key in the Keychain/Keystore), wiped on sign-out.
- English and Kiswahili (Kiswahili text still needs review by a native speaker).
- Light and dark navy-and-beige themes from the design tokens.
- Tabs: Explore, Experiences, Chats and Nearby say honestly that they are coming
  and open the same section on the website; Me has language, sign-out and version.
- Forced-update and maintenance notice controlled from the API (`GET /app/config`).
