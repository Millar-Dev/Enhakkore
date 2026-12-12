# Enhakkore native app — audit and implementation plan

Status: **proposal, awaiting approval**. Nothing in this document has been
implemented. No production system (website, API, database, storage, admin,
Capacitor app) is changed by it.

Date of audit: 2026-12-09, against commit `76d3ba6`.

---

## 1. Ground rules (approved by the owner)

1. The website, API, database, sign-in, file storage and admin control centre
   are preserved. The API stays the **single source of truth** for data and
   business rules; the app never re-implements a rule the server enforces.
2. The Capacitor app in `apps/mobile` stays untouched until the React Native
   app is fully tested and approved.
3. The app uses the official Enhakkore **navy-and-gold** identity.
4. Security, offline sync, push notifications, location permissions and
   multiple languages are designed in from Phase 0.
5. Work is incremental; each phase is tested and approved before the next.
6. Nothing existing is deleted, overwritten or migrated without explicit
   approval. Every backend change below is additive and listed for approval.

---

## 2. What the audit found

### 2.1 Backend (`apps/api`) — reused as-is

| Area | Finding | Native-app impact |
|---|---|---|
| Stack | Node 22, Express, Prisma; deployed on Render (`srv-damonmijnfac73ai7s70`) | None |
| Size | ~840 route handlers in 41 route files; 130 database models | Reused unchanged |
| Database | PostgreSQL via `DATABASE_URL` (set in the Render dashboard; the owner reports it is hosted on Supabase). The code talks to it only through Prisma — no Supabase SDK, auth or realtime is used anywhere | App talks to the API only, never to the database |
| Sign-in | Own JWT sessions (`issueSession`), each tied to a revocable `Session` row; 2FA; reset by code; owner recovery. "Remember me" = 90 days for members, staff/admin never remembered | Same endpoints. **No token renewal endpoint** → see change A2 |
| Auth transport | `Authorization: Bearer` header; tokens invalidated when the password changes | Works for native unchanged |
| CORS | Origin allow-list. Native requests send no `Origin`, which `cors` allows | No change needed |
| Errors | Uniform `{ error: { code, message, fields? } }`; `ApiError` with machine codes | Client maps `code` → translated text |
| Validation | zod schemas, server-side | Server stays authoritative |
| Rate limit | 300 requests/min **per IP** | **Risk**: mobile carriers in Tanzania/Kenya put many users behind one IP (CGNAT) → see change A6 |
| Realtime | Socket.io, same bearer token in `handshake.auth.token`; rooms per user and per conversation; typing, new message, live scores | `socket.io-client` works in React Native unchanged |
| Chat sending | Messages accept an optional `clientId` and replay instead of duplicating (`conversations.ts`, `messages.ts`) | **Offline outbox is safe** for chats today |
| Uploads | `multer`, one file per request, size rules per kind; stored on Cloudinary (resize + `quality:auto`) | Native picker → same endpoint |
| Push | `sendPush` → web push + `sendAppPush` (APNs direct for iOS, FCM v1 for Android), `DeviceToken` table, `/me/devices` register/remove | **Reused directly** by the native app |
| Nearby | Server enforces consent, distance bands, blocks, privacy and the adult/minor policy (`services/nearby.ts`) | App only sends location; never decides eligibility |
| Account deletion | `POST /me/delete-account` (store requirement) | Reused |
| Pagination | Mostly `page`/`limit` with `hasMore`/`total`; no cursors | Works; cursor variants only where lists change fast (chat history) — change A5 |
| Health | `/api/health` | Used by the app's connectivity check |
| Locale | No UI-language field on the user. Push/email text is English | Change A3 |
| Tests | 40 API test files (368 tests passing at last run) | Extended for every additive endpoint |

### 2.2 Shared code (`packages/shared`)

~5,000 lines: domain types and DTOs (`dto.ts`, `domain.ts`, `platform.ts`),
countries/regions, money (integer minor units), time, experiences taxonomy,
bet markets, predictions, legal texts, settings, top clubs, resources.

- Pure TypeScript, **no Node-only imports** — usable in React Native as-is.
- Compiled to CommonJS. The app will consume the TypeScript source through
  Metro (no change to the package or its build).
- `ageFrom` / `ADULT_AGE` already shared with the server.

### 2.3 Website (`apps/web`)

- Next.js 15.5, React 19.0, 188 pages (≈150 member-facing, 38 admin).
- `lib/api.ts` (154 lines) holds the request logic, but reads the token from
  `window.localStorage` — it will be **copied and adapted**, not imported, so the
  website is not touched.
- Brand tokens in `app/globals.css`: navy `#0a1a2e` / `#082b45` / `#0e4269` /
  `#04121e`, gold `#cb9a3c` / `#d4af53` / `#e6cb8c`, ink `#17212b`, sand `#f8f6f1`.
  Fonts: Plus Jakarta Sans (body), Cormorant Garamond (display), Rajdhani (gaming).
- Brand assets in `public/brand/refined` and `public/partners` (emblem,
  square 512/1080 icons, on-dark variants, WSC). Originals are never edited;
  app icons and splash screens are **generated copies**.
- No translation system exists (0 files use i18n libraries).
- `lib/native.ts` + `components/native/*` only activate inside the Capacitor
  shell and stay in place.

### 2.4 Capacitor app (`apps/mobile`)

Kept unchanged until the native app is approved. It shares the app ID
`com.enhakkore.app`; see risk R3 for how both coexist.

---

## 3. Target architecture

### 3.1 Repository layout

```
apps/
  api/            unchanged
  web/            unchanged
  mobile/         unchanged (Capacitor, retired only with approval)
  native/         NEW — Expo / React Native app
packages/
  shared/         unchanged; consumed from source by the app
  api-client/     NEW — typed client for the existing API (no browser APIs)
  design-tokens/  NEW — navy/gold colours, type scale, spacing, radii
docs/native-app/  this plan, ADRs, release checklists
```

`apps/native` and the two new packages stay **outside the root npm
workspaces** (like `apps/mobile`), with their own lockfiles. Reason: the website
pins React 19.0 and Next 15; Expo pins its own React/React Native versions.
Keeping them separate guarantees the Render and Vercel builds are byte-for-byte
unaffected. (They can be brought into the workspace later once versions align.)

### 3.2 Inside `apps/native`

```
app/                         Expo Router file-based routes
  (auth)/                    sign-in, sign-up, 2FA, reset, onboarding
  (tabs)/                    explore, experiences, chats, nearby, me
  ...feature stacks          listing/[id], community/[id], chat/[id], ...
src/
  core/
    api/                     client instance, auth header, retries, error→i18n
    auth/                    session store, SecureStore, biometric lock
    cache/                   TanStack Query + encrypted persistence
    outbox/                  offline mutation queue (idempotent ops only)
    realtime/                socket.io connection, room management, reconnect
    push/                    permission flow, token registration, tap routing
    location/                foreground/background Nearby, permission ladder
    i18n/                    i18next, locale detection, formatters
    links/                   web URL ⇄ app route mapping (push, deep links)
    config/                  /app/config, feature flags, forced update
    telemetry/               crash reporting, privacy-safe events
  ui/                        navy/gold component library (Button, Card, Sheet,
                             ListRow, Avatar, Badge, EmptyState, Skeleton, ...)
  features/
    explore/ experiences/ communities/ activities/ events/ travel/
    gaming/ predictions/ impact/ chats/ nearby/ account/ nia/ ...
      api.ts                 typed calls (via packages/api-client)
      hooks.ts               queries/mutations
      screens/ components/
      i18n/en.json sw.json
```

Rules that keep it scalable:

- A feature folder only imports from `core`, `ui`, `packages/*` and its own
  files — never from another feature. Cross-feature links go through routes.
- Every server call goes through `packages/api-client`, typed with
  `packages/shared` DTOs. No `fetch` in screens.
- Feature flags (from `/app/config`) gate unfinished sections, so features can
  ship dark and be switched on without a store release.
- New sections = new folder + routes + flag. No restructuring.

### 3.3 Key libraries (versions pinned at Phase 0 to the then-current stable Expo SDK, never a pre-release)

| Concern | Choice |
|---|---|
| Framework / build | Expo (managed, with config plugins), Expo Router, EAS Build/Submit/Update |
| Data | TanStack Query; persistence in MMKV (encrypted) |
| Local DB (Phase 2+) | expo-sqlite for long chat histories |
| Secure storage | expo-secure-store (iOS Keychain / Android Keystore) |
| Biometrics | expo-local-authentication |
| Realtime | socket.io-client (same major as the server, 4.x) |
| Push | expo-notifications with **native device tokens** (APNs/FCM) → existing `/me/devices` and senders. Expo's own push service is not used, so no new third party sees message content |
| Location | expo-location + expo-task-manager |
| Maps | react-native-maps (Apple Maps on iOS, Google Maps on Android) |
| Images | expo-image (disk cache, Cloudinary sizes) |
| Lists | FlashList |
| i18n | i18next + react-i18next + expo-localization; ICU plurals; `Intl` formatting |
| Forms | react-hook-form + zod (client-side hints only; server validates) |
| Crash reporting | Sentry (owner to connect) |
| Tests | Jest + React Native Testing Library; Maestro end-to-end flows |

---

## 4. Cross-cutting design

### 4.1 Security

- Token only in SecureStore; never in AsyncStorage/MMKV plain text.
- App sign-in always uses the API's "remember" session (90 days) plus renewal
  (A2); staff/admin accounts keep their short sessions — admin work stays on
  the website.
- Optional Face ID / fingerprint lock (setting), re-asked on resume.
- Cached data encrypted at rest (MMKV key held in SecureStore) and **wiped on
  sign-out, account deletion and account switch**; cache keys scoped by user id.
- No secrets in the app bundle. The only embedded key is the Android Google
  Maps key, restricted to the app's package name and signing certificate.
- Over-the-air updates signed (EAS code signing) so only Enhakkore builds load.
- Deep links validated against the route table; external links open in the
  system browser.
- Logs and crash reports scrub tokens, emails, phone numbers and coordinates.
- iOS privacy manifest and Google Play Data Safety form prepared from the real
  data flows (location, contacts not collected, no tracking → no ATT prompt).
- Certificate pinning deliberately **not** used at first (certificate rotation
  on Render/Cloudflare could lock users out); revisit after launch.

### 4.2 Offline synchronisation

The server is the source of truth; the phone keeps a **read cache** and an
**outbox**.

- Read cache: every screen renders last-known data instantly, then refreshes.
  Each query has a stated freshness (e.g. Explore 10 min, chat list 0 s,
  legal texts 1 day). Offline banner when the API is unreachable.
- Outbox: only operations that are safe to replay are queued offline:
  - chat messages (server already de-duplicates by `clientId`),
  - read receipts, wishlist save/unsave (set-to-state, not toggle),
  - RSVP going/not going (set-to-state).

  Everything else (payments, bookings, joining private groups, publishing)
  needs a connection and says so clearly. Queue survives app restarts, retries
  with back-off, and shows "sending / failed — tap to retry".
- Reconnect: on socket reconnect or app foreground, refetch conversations
  and fill gaps since the last message seen.
- Conflicts: server wins; the app re-reads after every mutation.

### 4.3 Push notifications

- Permission asked in context (first chat, Nearby opt-in, booking), never on
  first launch. Android 13+ runtime permission handled.
- Device token → existing `POST /me/devices`; removed on sign-out
  (`/me/devices/remove`), deleted server-side on account deletion (already done).
- Android channels per type (Chats, Nearby, Bookings & trips, Communities,
  Predictions, Announcements) so users can mute categories in system settings;
  server-side notification preferences stay authoritative.
- Tap → `link` in the payload (today a website path) → `core/links` maps it
  to the native screen; unknown paths open in an in-app browser.
- Badge count from the existing unread counters.

### 4.4 Location (Nearby)

- Ladder: explain → "While using" → only if the member turns on automatic
  Nearby, explain → "Always" (iOS) / background permission screen (Android 10+).
- Background updates: significant movement (~150 m), at most once a minute,
  to the existing `POST /nearby/location`; stops when Nearby is off, the member
  is invisible, consent is withdrawn or the server returns not-authorised.
- Android 14 foreground-service type `location` with a visible notification.
- All matching, distance bands and minor protections stay server-side.
- Google Play background-location declaration (with a demo video) and Apple
  review notes are part of Phase 1 release work.

### 4.5 Multiple languages

- All UI text in translation files from day one; English first, Swahili next,
  then French/Arabic as markets require. Layout uses start/end (RTL-ready).
- Dates, times, numbers and money via `Intl` + `packages/shared` money/time
  (prices stay in their own currency — never silently converted).
- Server errors translated by `code`; the English server `message` is the
  fallback.
- User-generated and listing content is shown as written (not machine-
  translated) unless a later approved feature adds translation.
- Push text language: needs A3.

**Decided (owner, 9 Dec 2026): English is the default everywhere.** Other
languages are optional, chosen in account settings (app *Me → Language*,
website *Settings → Language*) and saved on the account (`User.locale`, A3).
The list of languages lives in one place, `packages/shared/src/languages.ts`
(`APP_LANGUAGES`): each entry has a code, English and native names, text
direction and a status (`ready` or `review` — shown as "Beta"). To add a
language: add an entry there, add `apps/native/src/core/i18n/locales/<code>.json`
and register it in `RESOURCES`. Missing keys fall back to English, unknown or
unset codes resolve to English, and the app never follows the phone language
on its own. Kiswahili is live as Beta; a native-speaker review comes later and
does not block Phase 1. The website text itself stays English for now.

### 4.6 Design system (navy and gold)

- `packages/design-tokens` generated from the website's `globals.css` values
  above, so both stay in step.
- Light theme: sand/white surfaces, navy text and headers, gold accents and
  primary actions. Dark theme: navy-900 surfaces, gold accents. Gaming keeps its
  existing zone colours inside its own section.
- Plus Jakarta Sans / Cormorant Garamond / Rajdhani bundled with the app.
- Accessibility: Dynamic Type / font scaling, 44 pt touch targets, contrast
  checked for every token pair, screen-reader labels on all controls.

### 4.7 Performance and scale

- FlashList for every long list; images sized via Cloudinary transformations.
- Startup: cached session + cached first screen, no blocking network call.
- Server load: app traffic is the same API traffic the website makes. Two
  existing limits matter as users grow (R5, R6).

---

## 5. Reuse map

| Item | Reuse |
|---|---|
| API routes, rules, database, sessions, 2FA, uploads, Cloudinary, Socket.io, push senders, device tokens, Nearby rules, moderation, predictions settlement, payments logic, assistants, admin | **Unchanged** |
| `packages/shared` types, countries, money, time, taxonomies, legal texts | **Unchanged**, imported from source |
| `apps/web/src/lib/api.ts` request/error logic | **Copied** into `packages/api-client`, storage made pluggable |
| Brand colours, fonts, logo files | **Copied/generated**; originals untouched |
| Website copy (labels, explanations) | Moved into translation files |
| Capacitor push/Nearby design | Patterns reused; code not shared |
| All member screens (~150 pages), navigation, forms, chat UI, maps, galleries | **Rebuilt natively** |
| 3D MapLibre globe | Replaced by a native map; a globe view can be a later feature |
| Admin control centre, Explore Editor | **Stay on the website**; app links out |

---

## 6. Proposed backend/website changes (all additive — each needs approval)

| ID | Change | Why | Risk |
|---|---|---|---|
| A1 | `GET /api/app/config` → minimum supported app version, feature flags, maintenance notice | Force-update old apps, ship features dark | None; new read-only route |
| A2 | `POST /api/auth/session/renew` → issues a fresh token on the same session row and retires the old one | 90-day sessions would otherwise sign app users out | Low; reuses `issueSession` rules; tested |
| A3 | Nullable `User.locale` (+ optional `DeviceToken.locale`, `appVersion`) via an additive migration | Send push/email in the member's language; support diagnostics | Low; new nullable columns only |
| A4 | Push payload gains optional structured `data` (`type`, `id`) next to the existing `link` | Reliable routing to native screens | None; web push ignores extra fields |
| A5 | Cursor (`before`/`after` id) variants for chat history and inbox lists | Gap-free sync after offline periods | Low; existing params keep working |
| A6 | Rate limit keyed by signed-in user id (IP for visitors) | Carrier-grade NAT would rate-limit many app users at once | Changes existing behaviour → explicit approval |
| A7 | `/.well-known/apple-app-site-association` and `assetlinks.json` on the website | Links to theenhakkore.com open in the app | None; static files |

No change touches existing data, existing columns or existing behaviour
except A6, which is flagged.

**Status (9 Dec 2026):** A1–A6 built, tested and live on production (Neon
backup and restore-test confirmed by the owner before deploying). A7 is built
but switched off: the website serves no app-link files until the owner sets
`APPLE_TEAM_ID` / `ANDROID_SHA256_CERT_FINGERPRINTS` at store release.
Phase 1 progress: Explore, Chats, Experiences, Travel (trip list and trip page; joining and payment open the website trip page), Impact (WSC, current and completed projects, project page; volunteer form in the app; Donate shows the donation accounts and WhatsApp confirmation in the app on Android, and opens the website donate page on iPhone, per Apple rules on charity giving), Predictions (store-safe, chosen by the owner on 9 Dec 2026 after the R8 review: match predictions with pick, analysis and result, live score, record, predictions chat; no odds, bookmakers, stakes or booking codes in the app, and bet-slip links open the Predictions tab; the website is unchanged), My Account (Account Centre menu, notifications, edit profile, settings with privacy switches, blocked members and signed-in devices, delete account; password changes open the website), Policy Centre (readable signed in or out, from the website's published policies), and the store submission pack (docs/native-app/STORE_SUBMISSION.md: privacy manifest, Data Safety and App Privacy answers, listing text, reviewer notes, Play icon and feature graphic; screenshots, store accounts and signing are for the owner) and Nearby (foreground only: checks while the app is open, never in the background; distance bands only) are built in the app. Account items without a phone screen yet open the website in the in-app browser. Push notifications are built in the app (asked in context, registered with /me/devices, tap opens the screen); they start working when the owner adds the Firebase/Apple settings (docs/native-app/PUSH_SETUP.md).

Phase 2 progress (started 10 Dec 2026 after Phase 1): community and group pages are in the app (cover, details, join or request, leave, open chat, notifications, invite; Overview, Groups with join, Posts, Events and Members). Activity pages (join or request, waiting list, leave, activity chat, organiser, directions, save, report) and event pages (details, tickets list, event chat, WhatsApp, save, report) are in the app; event registration and tickets open the website or the organiser's page. Private groups and activity sessions still open the website. Member profiles are in the app (card, follow or follow back, add or accept friend, message when allowed, block or unblock, report); names in community members, activity organisers and private chat headers open them. Friends & followers is in My Account (friends with Message, requests in and out with accept, decline or cancel, following with unfollow, followers with follow back); follower notifications (/members/:id) open the profile in the app. Activity recaps are in the app (feed under Explore → Activities → Recaps, recaps on activity pages and member profiles, swipeable photos, videos open to play, ✓ Attended when verified, reactions, comments, share, remove your own); posting a recap is in the app too: "Share a recap" on an activity opens a composer where people who took part pick up to 10 photos and short videos from their library (up to 3 videos, 50 MB each), add a caption and choose whether it also shows in the activity's community. Photos (HEIC included) are converted to JPEG and resized to at most 2048 px before upload; each file uploads straight to the same storage as the website (ticket → upload → confirm) with a progress figure and a retry; posting uses a retry key so a repeat never makes two recaps. The app asks only for photo-library access: no camera or microphone permission, and on Android no broad media permission. Study groups are in the app (My Account → Study groups: my groups with last message and unread count, opening the group chat; Discover with search; study group page with subject, institution, mode, schedule, announcements, rules and organisers; join, request with a message, or join a private group with its password; members get the chat, upcoming sessions with Going / Maybe / Can't go, and notes & links they can share or remove; leave; report). Starting a study group, sharing files, invitation links and admin tools (members, requests, sessions, announcements) stay on the website. Nia is in the app (My Account → Ask Nia, and the ✨ button in Chats): ask in your own words, results as cards that open in the app, links to the right account page, save to wishlist or join a group after confirming, daily question count, retry when a question fails; history lets you reopen, rename or delete chats, delete all, and switch history off (optionally deleting what is stored). Voice (listen and speak) stays on the website for now. Chat history is kept on the phone in its own encrypted SQLite database (expo-sqlite with SQLCipher; a 256-bit key made on the phone and kept in the Keychain/Keystore), one row per message, instead of inside the general cache file: a chat opens with its newest 300 messages straight from the phone (also offline), "load earlier" reads older messages from the phone before asking the server, only new or changed messages are written, up to 5,000 messages are kept per chat, and messages deleted on the server are removed from the phone at the next sync. Chats saved by the previous version move into the database the first time they are opened. Sign-out, a different member signing in, and account deletion delete the database. Managing a community is in the app for its owner, admins and moderators (and staff): a Manage button on the community page opens join requests with accept or decline, the member list with search and role changes (make admin, moderator or regular member, remove after confirming; the choices follow the server's rules, so admins cannot touch other admins and moderators can only remove regular members), adding someone by username, posting an announcement to the community chat, and switching member chat on or off. Pictures and other settings stay on the website. The join-requests endpoint (and the other group-manager endpoints) now also let the community's owner act, as admins could already; the app still hides the requests section if the server refuses.
Uploads: Cloudinary connected on 9 Dec 2026; files stored before then stay
served by the API (nothing migrated). Android preview APKs are built by
`.github/workflows/android-preview.yml`.
A6 as built: a per-address backstop of 3,000 requests/min (public GETs exempt),
then 300/min per signed-in member (per address for visitors); sign-in and
reset routes 20 per 15 min per account (per address + email when signed out)
under a 300 per 15 min per-address ceiling; group create/join per member.

---

## 7. Phases

Every phase ends with: automated tests green, Maestro flows on iOS and
Android, a TestFlight + Play internal build, a written test report with
screenshots, and owner approval before the next phase starts.

### Phase 0 — Foundation (≈2–3 weeks)

- `apps/native` scaffold, `packages/api-client`, `packages/design-tokens`.
- Core: API client, SecureStore session, sign-in / sign-up (username,
  country, date of birth as the website requires) / 2FA / reset by code /
  sign-out, interests onboarding.
- UI kit in navy/gold, light + dark, typography, icons, app icon + splash
  generated from the official emblem.
- i18n framework with English + Swahili scaffolding.
- Cache + encrypted persistence, connectivity banner, error mapping.
- Telemetry/crash reporting (if Sentry is connected), A1 + A2 (if approved).
- EAS project, dev/preview/production channels, internal test builds.

**Exit test:** sign up, sign in with/without 2FA, reset password, renew
session, sign out wipes cache; runs on iPhone and Android; website and API
test suites unchanged and green.

### Phase 1 — Core sections → first store release (≈6–8 weeks)

- Tabs: **Explore, Experiences, Chats, Nearby, Me** (others reachable inside).
- Explore: rows, search, categories/sub-categories, listing detail with photos
  and native map, wishlists, directions (Apple/Google Maps), share.
- Experiences: landing, categories, detail.
- Chats: unified inbox, private chats, group/community chats, realtime,
  typing, media, reactions, report/block, **offline outbox**.
- Nearby: consent, visibility, foreground + background, permission ladder.
- Me: profile, settings, privacy, notification preferences + centre,
  Face ID lock, language, delete account, legal pages.
- Push: registration, channels, tap routing (A4 if approved).
- Universal links (A7 if approved).
- Store assets, privacy manifest, Data Safety, review notes, background-
  location declaration.

**Exit test:** full Maestro suite incl. offline send → reconnect delivery,
push tap → correct screen, Nearby background on both platforms, account
deletion; accessibility pass; store submission approved.

### Phase 2 — Communities, Activities, Events (≈5–7 weeks)

Communities and groups (join rules, roles, announcements, members), friends
and follows, profiles, activities and RSVP, events, recaps, study groups,
Nia assistant, SQLite chat history, community management, recap posting.

### Phase 3 — Travel and bookings (≈5–7 weeks)

Trips, reservations, booking requests, deposits and receipt upload, payment
statuses, passes with Apple Wallet / Google Wallet, organiser scanner (camera).

Progress:

- **Step 1 — My bookings (done).** My trips, Reservations, My requests and
  My passes open in the app from the Account menu and from shared links
  (`/account/trips`, `/account/reservations`, `/account/requests`,
  `/account/passes[/:reference]`). They read the same Account Centre and
  `/passes/mine` endpoints as the website; no API change. A valid QR pass is
  drawn on the phone (pure-JS `qrcode` core + `react-native-svg`, no new
  native module) and opens offline from the saved list. Payments stay on the
  website (`/account/payments` is still web-only).
- **Step 2 — Trip booking and receipts (done).** `/account/applications/:reference`
  opens in the app (from My trips, notifications and shared links): progress,
  travellers, what is paid and owed, the team's payment details with copy
  buttons, sending a receipt (amount, method, transaction ID, optional photo
  uploaded privately as `PAYMENT_RECEIPT`), receipts sent with their review
  state, and withdrawing an application. Same API and rules as the website; no
  API change. The app takes no payment. `/account/payments` (the overview) is
  still web-only. Store answers now include purchase history.
- **Step 3 — Join Trip in the app (done).** The trip page's Join Trip button
  opens `/travel/:slug/apply`: date (bookable departures only), price tier,
  travellers (up to ten, never more than the places left), phone, notes, the
  total with the deposit split, and the terms. It posts to the same
  `/community/trips/apply` as the website (places held at once, nothing
  charged) and then opens the booking page to pay and send the receipt. If the
  member already applied for that date, the form offers that application. No
  API change.
- **Step 4 — Check-in scanner (done).** `/account/scanner` opens in the app
  from the Account menu and from shared links: the listings the member may
  check people in for (`/passes/scannable`), then camera scanning of pass QR
  codes (`expo-camera`, QR only, no photo kept), typed references with the
  identity check for a typed QR pass, a search of the attendee list with manual
  check-in, live counts, and offline mode — the signed 12-hour list is kept on
  the phone (MMKV), QR codes are matched by the same salted SHA-256 hash the
  server uses (`expo-crypto`), valid check-ins wait on the phone and are
  synced to `/passes/offline-sync`. Same endpoints and rules as the website;
  no API change. Haptic feedback per result. The camera permission text names
  the scanner; the microphone stays blocked.
- Next: Wallet passes. They need owner accounts first: Apple Wallet needs a
  Pass Type ID and its signing certificate from the Apple Developer account;
  Google Wallet needs a Google Wallet issuer account and a service account.
  Until then the QR pass in My passes works offline and is what the scanner
  reads.

### Phase 4 — Gaming and Sports Predictions (≈4–6 weeks)

Gaming Hub, guilds, tournaments, match finder, leaderboards; predictions,
tips, bet-slip codes, history, live scores. **Gate:** store-policy review
(R8) before build starts.

Progress:

- **Gate (passed).** The R8 review was done on 9 Dec 2026 and the owner chose
  store-safe Predictions (built in Phase 1: picks, analysis, results, live
  score, record, chat; no odds, bookmakers, stakes or booking codes in the
  app). Gaming has no entry fees or betting; tournaments are free to enter.
- **Step 1 — Gaming Hub (done).** `/gaming` (from My Account → Gaming Hub and
  from `/experiences/gaming` links): communities first, the three tiles with
  Tournaments and Leaderboard locked until the server's member threshold (the
  same `unlock` as the website), more links, game communities with genres,
  popular games, verified guilds, guild challenges, sessions, and tournaments
  and the leaderboard once unlocked. `/gaming/communities` (search, genre,
  per game) and `/gaming/games/:slug` (one game's communities, guilds,
  challenges, sessions, tournaments, leaderboard). Communities open the app's
  community screen. Same public endpoints as the website; no API change.
  Guilds, tournaments, match finder, sessions, leaderboards and the gaming
  profile open the website for now.
- Next: gaming profile and cards, guilds, match finder and challenges.

### Phase 5 — Impact, organiser tools, platform extras (≈4–6 weeks)

Impact and donations (store rules for donations checked first), Host &
Organise, home-screen widgets, Live Activities, tablet layouts, further
languages.

Estimated total to website parity: **~6–9 months** of focused work. These are
estimates, not commitments; each phase report re-estimates the rest.

---

## 8. Dependencies the owner must provide

| Item | Needed by | Notes |
|---|---|---|
| Expo account (organisation) | Phase 0 | Free plan to start (owner decision) |
| Apple Developer Program ($99/yr) | iOS publishing | Owner arranges when iOS publishing is ready |
| Google Play Console ($25 once) | Phase 0 (internal testing) | **Use the owner's existing account — never create another or pay again** |
| APNs key → Render env (`APNS_*`) | Phase 1 | Dashboard only, never in chat |
| Firebase project + service account → Render env (`FIREBASE_SERVICE_ACCOUNT`) | Phase 1 | Dashboard only |
| Google Maps Android SDK key (restricted) | Phase 1 | |
| Sentry (optional) | Before the first store release | Recommended then, not now; connector needs the owner to sign in |
| Decision on app ID | Phase 0 | `com.enhakkore.app` is used by the Capacitor project; see R3 |

---

## 9. Risks

| # | Risk | Likelihood / impact | Mitigation |
|---|---|---|---|
| R1 | Building screens twice (web + app) slows feature delivery | Certain / medium | Shared types and API client; features designed once, built per platform; flags |
| R2 | Installed apps lag behind the API; a breaking API change crashes old apps | Medium / high | API changes additive only; contract tests from the app against the API; A1 minimum version |
| R3 | App ID clash with the Capacitor project | Low / high | Capacitor was never uploaded to a store. Recommend the native app takes `com.enhakkore.app`; Capacitor builds, if still needed for testing, use a test ID. Decision required |
| R4 | No token renewal → app users signed out every 90 days | Certain without A2 / medium | A2 |
| R5 | Per-IP rate limit + mobile carrier NAT → "Slow down" errors for many users at once | Likely at scale / high | A6 |
| R6 | Single Render instance: Socket.io rooms live in one process; adding instances needs a Redis adapter and sticky sessions | Later / high | Already true for the website; plan the Redis adapter before scaling out (separate approval) |
| R7 | Background location review (Google Play declaration, Apple justification) can delay release | Medium / medium | Prepare declaration + video; Nearby works foreground-only if background is rejected |
| R8 | Predictions/bet-slip content counts as gambling-related in some store regions | Medium / high | Policy review before Phase 4; region availability or feature flag per country |
| R9 | No existing translation layer; English strings spread across ~150 web pages | Certain / medium | App is i18n-first; website unaffected |
| R10 | Expo/React Native version churn | Ongoing / low | Pin to stable SDK; upgrade once per SDK cycle in a dedicated, tested step |
| R11 | Third-party store and tooling costs (EAS paid tiers at higher build volume) | Low / low | Start on free tier; review before launch |

---

## 10. What happens on approval

1. Phase 0 starts in new folders only (`apps/native`, `packages/api-client`,
   `packages/design-tokens`, `docs/native-app`).
2. Backend items A1–A7 are implemented only after each is approved, each with
   tests, deployed through the normal pipeline.
3. Nothing in `apps/web`, `apps/api` behaviour, the database or `apps/mobile`
   changes otherwise.
