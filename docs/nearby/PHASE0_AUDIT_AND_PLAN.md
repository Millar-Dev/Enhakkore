# Enhakkore Nearby — Phase 0: audit and implementation plan

Status: **plan — updated 13 Dec 2026 with the owner's decisions.** See *Product direction* below and `AGE_SAFETY_POLICY.md`. Audited at commit `9d754a2` (dev branch), 13 Dec 2026.

## Product direction (permanent)

Enhakkore Nearby is a **community and friendship** feature: making friends, gaming partners and teams, sports and fitness partners, people with shared interests, networking, nearby communities and activities, connecting through shared experiences. **Enhakkore is not a dating platform.** There are no dating features, romantic matching, dating intentions or categories, dating-style profiles or dating language anywhere in the product. This is not a setting. Nearby must feel safe and welcoming to young people, with the age protections in `AGE_SAFETY_POLICY.md`.

The headline: **a working Nearby already exists** (backend, website, Capacitor shell, Expo app; shipped in migration `20261208190558_nearby`, tested in `apps/api/tests/r43-nearby.test.ts`). The brief is therefore delivered by **extending** it, not by building a second system.

---

## 1. Architecture audit — what exists and is reused

### 1.1 Platform facts (corrections to the brief)
| Brief assumes | Reality |
|---|---|
| Supabase / RLS | **No Supabase.** Production DB is PostgreSQL (Neon) reached only through Prisma from the API. Clients never touch the DB, so RLS is not a layer here; authorization is server-side. (`docs/native-app/IMPLEMENTATION_PLAN.md:35` still says "Supabase" — to be corrected.) |
| Capacitor inside the website | Capacitor is a separate shell, `apps/mobile`, that loads www.theenhakkore.com. The primary native app is the **Expo app** `apps/native`. |
| PostGIS | Not installed. Distances: haversine in JS over a lat/lng bounding-box query (`services/nearby.ts:115, 224-230`). |
| Midnight navy | Current brand is Champagne Night: near-black night `#07090f`, champagne gold `#d4b07a`, ivory. Nearby will use it. |
| 2 km radius | Server caps at **1 km** (`NEARBY_DEFAULTS.maxRadiusM`, `services/nearby.ts:50-69`); admin-configurable. |

### 1.2 Existing reusable functionality
**Nearby (backend)** — `apps/api/src/routes/nearby.ts`, `services/nearby.ts`, admin `routes/cc/nearby.ts`
- `GET /nearby`, `PUT /nearby/settings` (consent + eligibility), `DELETE /nearby` (off + delete), `POST /nearby/location` (12/min), `GET /nearby/matches`, `POST /nearby/matches/:id/dismiss`, `POST /nearby/matches/:id/report` (+ optional block).
- Distance **bands only** to clients (LT250/LT500/LT1000), radius hysteresis, freshness 120 s, accuracy filter, speed sanity check, cooldown 30 min, 6 notifications/day, `minorPolicy` (DISABLED / MINORS_ONLY) at the time of this audit; since replaced by the two age categories in `AGE_SAFETY_POLICY.md`.
- Cleanup job every 60 s: expired locations deleted, matches closed, LEFT matches purged after 24 h, stats after 90 days. **One location row per member, no history.**
- Realtime `nearby:changed` over socket.io; push through the existing notification service.

**Prisma models** (`apps/api/prisma/schema.prisma`)
- `NearbyPreference` (status OFF/ACTIVE/PAUSED, invisible, autoDetect, radiusM, notify, sharedInterestAlerts, showPhoto/Username/Interests, consentVersion/At, locationPermission)
- `NearbyLocation` (lat, lng, accuracyM, updatedAt, expiresAt — one row per user)
- `NearbyMatch` (pair, NEAR/LEFT, band, enteredAt, lastSeenAt, lastNotifiedAt, dismissedByA/B)
- `NearbyStat` (daily counters)
- Social: `Connection` (friend requests: PENDING/ACCEPTED/DECLINED), `Follow`, `Block`, `Report`, `ModerationStrike`
- Messaging: `Conversation` (DIRECT with `directKey`, request status), `ConversationMember`, `Message`
- Notifications: `Notification` (with `dedupeKey`), `DeviceToken` (FCM/APNs), `PushSubscription` (web push)
- Content for Around You: `Activity`, `Community`/`CommunityMember`, `Event`, `Experience`, `Place`, `Trip`, `Gathering`, gaming models
- `User`: interests, activityPrefs, country/city, profileVisibility (forced HIDDEN for under-18s), profileFields privacy, dateOfBirth (never exposed)
- `PlatformSetting` (feature config, e.g. `nearby.config.v1`), `AuditLog`

**Existing rules that Nearby inherits**
- Messaging `canStart()` (`routes/messages.ts:103`): blocked → unavailable; friends → chat open; **under-18 on either side → friends only**; mutual follow → pending request (max 3).
- Ages: 13+ to register, 18 = adult (`shared/platform.ts:867`); helpers `isAdult`, `isMinor`, `blockedEither`, `areFriends` (`services/social.ts`).
- Rate limiting: global per-member 300/min plus `actionLimiter` helpers; audit via `audit()`; permissions via `requireStaff`/`assertPermission`.

**Clients**
- Website: `/account/nearby` (consent, radius, privacy, off/delete), `NearbyAgent` (foreground location only when permission already granted + consent), floating match card, admin `/admin/nearby`.
- Expo app: `app/nearby.tsx` → `src/features/nearby/*` (foreground location only, while the screen is open), i18n `nearby.*` keys (en/sw), QR scanner (`expo-camera`), QR generator (`qrcode`), FCM/APNs push.
- Capacitor shell: **background location is already enabled** (`@capacitor-community/background-geolocation`, Android `ACCESS_BACKGROUND_LOCATION`, iOS `UIBackgroundModes: location`). See decision D1.
- Reusable UI: profile actions, report/confirm sheets, Chats inbox (incoming friend requests), Friends screen, member screens, settings/privacy.

### 1.3 Missing functionality (gap list)
1. **People list** (manual browsing with filters and pagination) — today Nearby only produces pairwise "matches" and a floating card.
2. **Intentions** (friendship, gaming, sports and fitness, activities, shared interests, networking, exploring places, learning, travel companions, communities) and compatibility rules. No dating.
3. **Ranking engine** with configurable weights and "why you're seeing this".
4. **2 km radius** and a `1–2 km` band.
5. **Connection request flow from Nearby** — today "Connect" on the Nearby card is a *follow*; the friend-request flow (`Connection`) exists but isn't wired into Nearby; no cooldown after decline; no "hide profile".
6. **Handshake** (QR contact exchange) — not present.
7. **Around You** filtered by proximity — recommendations exist (`discover.ts`, `xp.ts`, `experiences.ts`) but by interests/city, not distance.
8. **Nearby destination** in navigation (today it lives under My Account).
9. **Age-category safeguards**: two categories, under 16 and 16+ (see `AGE_SAFETY_POLICY.md`).
10. Admin: abuse metrics, QR failure monitoring, per-account Nearby suspension (no global minor switch).
11. Bumped Into — design only (flag off).

### 1.4 Duplication to avoid
- Two friend-request APIs already exist (`/social/friends*` and `/community/connections*`), both on the `Connection` model. Nearby will use **`/social/friends`** and not add a third.
- Two older location systems (gaming 2-hour grid `POST /social/location`; friend distance) stay as they are; Nearby does not touch them.

---

## 2. Security and privacy risks found
| # | Risk | Severity | Plan |
|---|---|---|---|
| R1 | Capacitor shell already asks for **background location** — conflicts with the brief's "no background permission in the first release" and Play Store policy scrutiny | High (policy) | Decision D1 |
| R2 | Trilateration: a stalker moving around could narrow down a person from band changes | Medium | Bands only (never metres), server-side jitter on band boundaries, minimum 250 m band, rate-limit location updates (exists: 12/min) and discovery queries, block on report |
| R3 | Invisible browsers seeing others without being seen | Medium | Decision D3 |
| R4 | Adult–minor contact | High | Age groups enforced in queries; no adult–minor connections, private chats or location sharing (`AGE_SAFETY_POLICY.md`) |
| R5 | QR replay / screenshot forwarding | Medium | 60 s single-use tokens, hash stored, redeemer must be signed in, both approve |
| R6 | Mass unsolicited requests | Medium | Per-day request cap, cooldown after decline, pending-request cap, report → auto-throttle |
| R7 | Admin access to coordinates | Medium | Admin sees aggregates only; no coordinate endpoints; reads audited |
| R8 | Doc says DB is on Supabase | Low | Correct the doc |

---

## 3. Database design (additive migration only)

No existing table is replaced or dropped. One migration via `npm run migration:new -- nearby_v2`.

**Extend `NearbyPreference`** (new nullable/defaulted columns)
- `mode` String default `MANUAL` — `MANUAL` (browse only) | `DISCOVERABLE` | `AUTO` (discoverable + suggestions); existing `status` keeps OFF/ACTIVE/PAUSED, `invisible` keeps invisible browsing
- `intentions` String (JSON array) default `["FRIENDSHIP"]`

**Extend `Connection`**
- `source` String? — `NEARBY` | `HANDSHAKE` | `PROFILE` | `COMMUNITY`
- `message` String? (short note, ≤ 140 chars, moderated)
- `declinedAt`/reuse `respondedAt` for the re-request cooldown

**Extend `NearbyMatch`** — `band` gains `LT2000`.

**New tables**
- `NearbyHidden` (userId, hiddenUserId, createdAt; unique pair) — "hide this profile" without blocking
- `HandshakeToken` (id, userId, tokenHash unique, expiresAt, usedAt?, createdAt; index expiresAt)
- `HandshakeSession` (id, tokenId unique, initiatorId, redeemerId, status PENDING/APPROVED/DECLINED/EXPIRED, initiatorShare JSON?, redeemerShare JSON?, initiatorApprovedAt?, redeemerApprovedAt?, completedAt?, expiresAt) — what each person chose to share
- `NearbyEncounter` — **schema only, unused**, for Bumped Into later (pair, day bucket, both-opted-in flag; no coordinates)

Notification dedupe reuses `Notification.dedupeKey`; rate counters reuse `NearbyStat`.

**PostGIS decision:** not now. The test suite runs on SQLite as well as Postgres, and current volumes are small; a bounding box on the indexed `[lat,lng]` plus haversine is fast enough and keeps one code path. Revisit when active Nearby users in one city exceed ~20k (then add a PostGIS `geography` column on Postgres behind the same service function).

---

## 4. API design (follows existing conventions: zod, `route()`, `ApiError`, `requireAuth`, `actionLimiter`, `audit()`)

| Method | Path | Notes |
|---|---|---|
| GET | `/nearby` | existing; adds `mode`, `intentions`, `discoveryStatus` (active / paused / limited by permission) |
| PUT | `/nearby/settings` | existing; adds mode, intentions (no dating; intentions limited for under-18s) |
| POST | `/nearby/pause`, `/nearby/resume` | thin wrappers over status |
| DELETE | `/nearby` | existing — off + delete location |
| POST | `/nearby/location` | existing (12/min) |
| GET | `/nearby/people?intent=&interest=&cursor=` | **new** — ranked, paginated, bands only, explanation chips |
| POST | `/nearby/people/:id/hide` · DELETE `.../hide` | **new** |
| POST | `/social/friends` (with `source:'NEARBY'`, `message`) | existing endpoint, extended: cooldown, daily cap |
| GET/POST | `/social/friends`, `/social/friends/:id/respond`, `DELETE /social/friends/:id` | existing — incoming, outgoing, accept, decline, cancel, revoke |
| POST | `/community/blocks`, `/community/reports` | existing |
| POST | `/nearby/handshake/token` | **new** — returns `{token, expiresAt}` (60 s) |
| POST | `/nearby/handshake/redeem` | **new** — `{token}` → session + both public profiles |
| POST | `/nearby/handshake/:sessionId/approve` | **new** — `{share:[…fields]}`; when both approve → Connection ACCEPTED (source HANDSHAKE) + chosen fields exchanged |
| POST | `/nearby/handshake/:sessionId/decline` | **new** |
| GET | `/nearby/around?kind=` | **new** — activities/communities/events/experiences/places/trips/gaming near the member, linking to existing detail pages |
| GET/PUT | `/cc/nearby` | existing admin config, extended |
| GET | `/cc/nearby/metrics` | **new** — aggregates only |

**Ranking (server, `services/nearbyRank.ts`)**
Eligibility first: Nearby ACTIVE + not paused + fresh location + not blocked/hidden either way + account ACTIVE + age rules + visibility rules + same age group (`AGE_SAFETY_POLICY.md`) + intention compatibility.
Score (weights in `nearby.config`): shared interests 25 · compatible intentions 25 · community/activity overlap 20 · proximity band 15 · profile completeness 10 · freshness 5. No sensitive attributes, looks or popularity. Each card gets up to two reasons ("3 shared interests", "Both in Dar Runners"). Cursor pagination, dismissed/hidden suppression.

---

## 5. Mobile and web design
- **Navigation:** keep the six-item bottom bar. Add a **Nearby** entry on Explore and in Chats (people you can meet), keep the My Account link. Website route moves to `/nearby` (old `/account/nearby` redirects).
- **Nearby home:** status strip (Discoverable · 2 km · Paused/Invisible switch), sections **People · Connections · Handshake · Around you** (Bumped Into hidden behind flag). Champagne Night cards, bands as chips, reasons as chips.
- **Expo app:** extend `src/features/nearby/*`; Handshake uses existing `qrcode` (show) and `expo-camera` `CameraView` (scan); foreground location only (already the case); camera asked only when opening the scanner; clear fallback when denied (manual browsing by city, show-my-code still works).
- **Website/Capacitor:** extend `/nearby` pages; scanner reuses the existing `account/scanner` `BarcodeDetector` approach, with "enter code" fallback.
- en/sw strings for every new label.

## 6. Threat model checklist (tests will cover)
Opt-out deletes location · pause hides immediately · invisible not returned · stale location excluded · 2 km boundary · block both ways · hidden profiles · duplicate/concurrent requests (unique pair + transaction) · decline cooldown · QR expiry (61 s) · QR replay (second redeem fails) · self-redeem rejected · one-sided approval shares nothing · age-group isolation (13–15 / 16–17 / 18+) · no adult↔minor or unknown↔minor connection, DM or location share · existing adult↔minor friendships preserved (row counts unchanged) · under-13 and unknown age get no Nearby · no coordinates or metres in any response · admin metrics contain no coordinates · rate limits · notification dedupe.

## 7. Release plan
| Phase | Scope | Ships to |
|---|---|---|
| 0 | This audit + plan | — |
| 1 | Migration, intentions, 2 km, People list + ranking + reasons, hide, safety rules, admin config, web + app screens | dev → CI → your approval → main |
| 2 | Connection requests from Nearby (existing friends flow + cooldown + caps), accepted → existing DMs | same |
| 3 | Handshake (QR) | same |
| 4 | Best-effort automatic suggestions (existing push, cooldown, dedupe, status of permission) | same |
| 5 | BLE + Bumped Into — separate privacy review first | later |

Each phase: API tests on SQLite + Postgres, website build, app typecheck/bundle, screenshots, then your approval before main. **Production database:** migrations are additive only; before the first Nearby migration reaches production, take and verify a Neon backup/branch (needs you, as I have no Neon access). No env var changes are needed.

## 8. Files expected to change
- `apps/api/prisma/schema.prisma`, new migration folder, `schema.snapshot.prisma`
- `apps/api/src/services/nearby.ts`, new `services/nearbyRank.ts`, new `services/handshake.ts`
- `apps/api/src/routes/nearby.ts`, `routes/social.ts` (source/message/cooldown), `routes/cc/nearby.ts`
- `apps/api/tests/r43-nearby.test.ts` (extend) + new `nearby-people`, `nearby-handshake` tests
- `packages/shared` (intentions list, bands, config types), `packages/api-client/src/endpoints.ts`
- `apps/web/src/app/nearby/**` (new destination), `components/nearby/**`, `app/account/nearby` (redirect), `app/admin/nearby`
- `apps/native/src/features/nearby/**`, `app/nearby.tsx`, i18n `en.json`/`sw.json`
- `docs/native-app/IMPLEMENTATION_PLAN.md` (Supabase correction)

## 9. Owner decisions (recorded)
- **D1 — Background location:** OFF for the first release (done on dev: `33086f6`).
- **D2 — Minors:** age-group Nearby per `AGE_SAFETY_POLICY.md` (replaces exclusion).
- **D3 — Invisible browsing:** allowed; invisible members cannot send connection requests or start contact until visible.
- **D4 — Production backup:** a verified Neon backup/branch before any database change reaches production (owner takes it; Claude has no Neon access).
