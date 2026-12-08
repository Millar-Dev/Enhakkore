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
