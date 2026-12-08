# R40 — App reorganisation: audit and plan

Written before any page was removed. Nothing here deletes records; old
addresses keep working through redirects.

## What exists today (audit)

| Area | Where | Records |
| --- | --- | --- |
| Home | `/` — globe hero, shortcut tiles, many rows | reads everything |
| "Explore" | `/explore`, `/explore/[slug]` — Airbnb-style places (stays, food, venues, attractions), reservations, map/globe | `Place` |
| "Experiences" | `/experiences` hub + six category landings (`sports`, `entertainment`, `arts`, `learning`, `events`, `nightlife`), `discover`, `communities`, `clubs`, `study-groups`, `create`, `host`, `publish`, `plan`, `guided` | `Activity`, `Event`, `Gathering`, `Community` |
| Activities | `/activities/[slug]` detail, plus lists in each category landing | `Activity` |
| Events | `/events/[slug]` detail, `/experiences/events` landing | `Event` |
| Social & Nightlife | `/experiences/nightlife/*` | `Gathering` |
| Communities | `/experiences/communities` directory and `[slug]` | `Community` (one worldwide community per subject/game already) |
| Gaming Hub | `/experiences/gaming/*` | `Category(kind GAME)`, `GameConfig`, guilds… |
| Predictions | `/experiences/predictions/*` | `Prediction*` |
| Chats | `/chats` | `Conversation`, `Message` |
| Travel, Impact | `/travel`, `/impact` | `Trip`, `ImpactProject` |
| Notifications | `/account/notifications`, `Notification`, `PushSubscription`, `/sw.js`, VAPID keys kept server-side | — |
| Bottom bar | Home · Explore · Experiences · Travel · Chats · Impact | — |

### Duplication found
- Activities and events were listed in seven places: the home page, the
  Experiences hub, `/experiences/discover`, and each of the six category
  landings — all reading the same records through `/public/xp/*`.
- Communities had a directory per category (`/experiences/sports/communities`,
  entertainment `#communities`, …) plus the main directory.
- Two different things were called "Explore" (places) and "Experiences"
  (activities) — the opposite of the new brief.
- Gaming communities appeared in both the Gaming Hub and ordinary lists.

### Dead ends and unfinished parts
- Globe on the home page and the Explore map/globe (being dropped — no maps for now).
- Reservations, room booking and enquiry-to-book on place pages (Experiences is not a booking marketplace).
- Map previews and "directions" on place pages.

## New structure

Bottom bar (six): **Explore · Experiences · Chats · Travel · Impact · Predictions**.
Top bar: Enhakkore and WSC logos, notifications, My Account.

| Destination | Address | Built from |
| --- | --- | --- |
| Explore (opens first) | `/` | new `/public/xp/explore` over `Activity` + `Gathering`, `Community`, `Event` |
| Experiences | `/experiences` | `Place` (four categories) + new visit/video fields |
| Place profile | `/experiences/places/[slug]` | `Place` (Overview · Media · Our visit · Contact) |
| Chats | `/chats` | unchanged |
| Travel / Impact | `/travel`, `/impact` | unchanged |
| Predictions | `/experiences/predictions` | unchanged |
| Gaming Hub | My Account → Gaming Hub → `/experiences/gaming` | unchanged |
| Content Publisher | `/admin/publish` | one composer over the existing create endpoints |

Redirects keep every old address working: `/explore` → `/` (or `/experiences`
when it carried a place filter), `/explore/[slug]` → `/experiences/places/[slug]`,
`/experiences/discover` and the six category landings → `/` with the matching tab.
Detail pages (`/activities/*`, `/events/*`, `/experiences/communities/*`,
`/experiences/nightlife/*`) stay as they are.

## Phases
1. Audit (this file).
2. Navigation and Explore (with country, default Tanzania, and city).
3. Experiences as a media showcase; no booking or map on place pages.
4. Gaming Hub in My Account; Predictions tab.
5. Admin Content Publisher.
6. Notifications: categories for travel, predictions, activities/events; an
   explained opt-in for browser push; app manifest.
7. Redirects, clean-up, tests, deploy.

## Status (8 December 2026)
All seven phases are shipped (commits 57b08da, 4538dc4, 877f532 and this one).

Done and tested:
- Opens on Explore (Activities | Communities | Events), remembered country
  (Tanzania by default), six bottom tabs, both logos in the top bar.
- Experiences is a places showcase; place profiles have no booking or map.
  "Visited by Enhakkore" shows only when a visit date is stored.
- Gaming Hub is in My Account; Predictions is a main tab.
- `/admin/publish`: one composer for nine content types, permission-filtered,
  idempotent (publish receipts), refuses duplicate businesses in a city.
- Notifications: grouped per-category preferences, explained push prompt,
  subscription refresh, expired endpoints removed, web app manifest,
  dedupe keys so the same event is never notified twice.
- Old addresses redirect (temporary 307 redirects in `apps/web/next.config.ts`).
  Old page files are kept until the redirects have been live for a while.

Partial / by design:
- "Travel update" and "Impact update" in the publisher create a trip or an
  impact project record; there is no separate travel-news record.
- "Predictions" in the publisher opens the existing predictions admin.
- New-slip and travel notifications are sent by staff from Announcements
  (choosing an audience); they are not sent automatically to every member.
- Push on iPhone needs the app added to the Home Screen (Apple's rule).
