# Enhakkore Nearby

Members who have both turned Nearby on can discover each other when they are close by. They do not need to follow each other. Nearby is **off by default**.

## For members

- **Where:** My Account → Enhakkore Nearby (`/account/nearby`). The menu entry shows the status: Off, Active, Paused, Invisible or Location needed. Settings → Enhakkore Nearby links to the same page. There is no new bottom-bar item.
- **Two separate steps:**
  1. "Turn on Nearby" records consent, with the consent version and time.
  2. "Share my location" is the only button that makes the browser ask for location.
  If the browser already blocks location, the page shows how to allow it on Android, iPhone and computer, and never asks again by itself.
- **What others see:** first name and last initial; and, if the member allows it, their photo, @username and interests. Interests also follow the member's profile privacy. Distance is shown only as a band: *Within 250 m*, *Within 500 m*, *Within 1 km*, or plain *Nearby* when readings are too imprecise. Coordinates, routes and history are never shown.
- **Card actions:** View profile, Connect (follow), Dismiss, Block, Report. The reported member is not told who reported them, and the reporter can also block.
- **Settings:**
  - Status: On, Paused or Off.
  - Distance (from the choices the admin allows; when two members chose differently, the smaller distance is used).
  - Automatic detection, notifications, shared-interest alerts.
  - Show photo, username and interests.
  - Invisible Mode.
  - "Turn off Nearby and delete my location", which also clears consent.
- **Automatic mode (website):** only while Enhakkore is open on screen *and* the browser already allows location. The position is sent about every 60 s while moving, every 180 s when still, and again when the page comes back to the screen. **There is no background tracking**: browsers do not let a website read location when it is closed, and push notifications cannot do it either.
- **Floating card:** appears at the top of the screen, one member or "N Enhakkore members are nearby". It can be closed, and a closed card stays closed. It is hidden on chats, messages, sign-in, admin, profile, settings and edit or new forms.
- **Notifications:** in-app, plus web push where the member has subscribed. The lock-screen text never names anyone: "An Enhakkore member is nearby. Open Enhakkore to discover who's around." or "Someone with shared interests is nearby.…". Limits:
  - a 30-minute cooldown per pair;
  - several arrivals grouped into one notification within a 10-minute window;
  - a daily limit (6 by default).

## Safety rules (enforced on the server)

- Both members must be On, not invisible, and have accepted the current consent version.
- Blocks in either direction hide both members from each other.
- A member with an unknown date of birth cannot use Nearby. Members under 18 cannot use it either (the default policy). With the policy `MINORS_ONLY`, minors see only other minors. Adults and minors are never matched.
- A hidden profile cannot use Nearby.
- Readings at (0, 0) and readings that imply a speed over 900 km/h are rejected. Updates sent too fast are ignored, and the API also has a rate limit (12 per minute).
- A new match needs both accuracies to be ≤ 150 m. A match ends only once the pair is more than 30 % beyond the distance, so it does not flicker.
- **Positions are temporary:** each expires 120 s after its last update and is deleted by a cleanup job that runs every minute. Pausing, Invisible Mode, Off, an ineligible account, or the admin switching Nearby off deletes the position at once and ends the member's matches.

## Admin

Admin → People & settings → Enhakkore Nearby (`/admin/nearby`). Anyone with `settings.view` can open the page; only the Super Admin can save. Every change is audited.

- **Settings:** master switch, automatic detection, manual discovery, cards, push, shared-interest wording, distance choices and limits, freshness, update interval, accuracy, leave margin, cooldown, daily limit, the movement check and the age policy.
- **Metrics are totals only:** members on, paused and invisible; fresh positions; pairs near now; and daily counts of updates, matches, notifications (sent, grouped, held back), push accepted or not, permission denied, rejected movement and reports.
- There is no member list, no map and no coordinates.

## API

| Method | Path | Notes |
|---|---|---|
| GET | `/api/nearby` | State plus matches. |
| PUT | `/api/nearby/settings` | Change settings. |
| DELETE | `/api/nearby` | Turn off, delete the position and clear consent. |
| POST | `/api/nearby/location` | `{lat, lng, accuracy}`. |
| GET | `/api/nearby/matches` | Current matches. |
| POST | `/api/nearby/matches/:id/dismiss` | Dismiss a card. |
| POST | `/api/nearby/matches/:id/report` | `{reason, details?, block}`. |
| GET, PUT | `/api/cc/nearby` | Admin. |

Realtime: the `nearby:changed` event goes to the member's own room.

**Tables:**
- `NearbyPreference`
- `NearbyLocation` (temporary)
- `NearbyMatch` (pair, band, state; no coordinates)
- `NearbyStat` (daily counts, kept 90 days)

The migration is `20261208190558_nearby`; it only adds tables.

## Tested

- **API:** `tests/r43-nearby.test.ts`, 16 tests covering consent, age, blocks, radius, accuracy, staleness, hysteresis, cooldown, grouping, invisible, delete, report, the admin view and kill switch, and confirming no coordinates in any reply.
- **Browser:** headless Chromium only, with emulated positions and three accounts. Covered: consent, sharing, the empty state, a live card on both sides, the floating card, the denied-permission instructions, Invisible Mode, and turn off and delete.

**Not tested:** real phones, real GPS, or real push delivery to a device. The old "M4/M10" Nearby preference (`User.nearbyMode`) is left untouched and is not used.
