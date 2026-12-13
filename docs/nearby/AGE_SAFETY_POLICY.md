# Enhakkore — age safety policy

Status: **approved by the owner on 13 Dec 2026, revised the same day to two age categories and again with the final pre-release decisions (valid date of birth for discovery, private 13–17 defaults). Built on the development branch. Not in production.**
It replaces decision D2 ("exclude under-18s") in `PHASE0_AUDIT_AND_PLAN.md`.

**Goal.** Minors keep every feature, Nearby included, inside an environment made of their own age category. Members of one category can never find, privately contact or be matched with members of the other, through any Enhakkore surface.

Every rule is enforced in the API: in database queries, in the checks made when something is written, in notifications and in realtime events. The website and the app only show the result. The category always comes from the date of birth stored on the server. A category sent by a client is ignored.

Enhakkore is **not a dating platform**. There are no dating features, romantic matching or dating intentions for anyone, at any age.

---

## 1. The two categories

| Category | Age | Sees in Nearby, search and directories | Can send friend requests, DM, receive friend gaming invites |
|---|---|---|---|
| `UNDER16` | 13, 14, 15 | under-16s only | under-16s only |
| `SIXTEEN_PLUS` | **16** and older | 16+ only | 16+ and members with no date of birth |
| `UNKNOWN` | no valid date of birth | **nobody, and is never shown to anyone** | 16+ only; **never** under-16s |

- **Age 16 belongs to `SIXTEEN_PLUS`.** A member moves category on their 16th birthday. Tests check the day before and the day itself.
- The category is computed from the date of birth whenever it is needed and is never stored, so it cannot go stale.
- A date of birth is **valid** only if it gives an age from 0 to 120. Anything else (missing, in the future, over 120) counts as `UNKNOWN`. The 16+ date range in queries is bounded at 120 years for the same reason.
- Sign-up requires age 13+. An account under 13 (for example after an admin correction) can still use group spaces but cannot use Nearby.
- There are no other age groups. Age 18 remains only as a content label on items such as nightlife events (`minAge`), not as a social category.

## 2. Owner decisions (final)

1. **Existing friendships across the categories are preserved.** Nothing is deleted. Between such a pair Enhakkore turns off: new direct messages and reactions (history stays readable), typing signals, location sharing and friend gaming invitations.
2. **No date of birth = unknown.** No Nearby until a date of birth is added; never any private contact with under-16s.
3. **Minors are not removed from Nearby.** It works for them with mutual opt-in, approximate distance only ("within 2 km") and only with other under-16s. There is no global switch that turns Nearby off for all minors.
4. **Admins can suspend Nearby for one account** and restore it later. Every action is audited.
5. **Mixed-age community and group chats stay.** Sharing a group never opens private messaging.
6. **16–17-year-olds stay in `SIXTEEN_PLUS`**, with no separate group. New accounts aged 13–17 start with a **private (hidden) profile**; a 16–17-year-old can change it in their privacy settings. Under-16s stay hidden when they add a date of birth later.
7. **Existing members keep their profile visibility.** Nothing is made public. The only automatic change is the safety rule in 6 for under-16s.
8. **No valid date of birth = no discovery at all.** Such members do not appear in Nearby, people search, player directories, community member lists, the username picker or age-based recommendations for anyone. When they open one of those features the API answers `403 dob_required` ("Add your date of birth in your profile to use this.") and the website shows that message with a link to their profile. Everything works once they add a valid date of birth.
9. **One classification everywhere.** Discovery, messaging, invitations, notifications and realtime all use the same server-side two-category check (`services/ageSafety.ts` and `ageGroup` in `packages/shared`).

---

## 3. Rules, surface by surface

**Nearby**
- Mutual opt-in: a member appears only while their own Nearby is on, visible and not suspended.
- The candidate query itself filters by the viewer's category (a date-of-birth range in the `where` clause). Stored match rows are re-checked by category when the list is read.
- Under-16s see other under-16s only as "within 2 km". 16+ members see bands of 250 m / 500 m / 1 km / 2 km. No response ever contains coordinates or metres.
- Under-16s may choose friendship, gaming, sports and fitness, activities, shared interests, learning, exploring and communities. Networking and travel companions are 16+ only.
- Notifications ("someone is nearby", naming no one) and the realtime `nearby:changed` event are sent only for same-category matches.

**Discovery** (every list that shows people): `discoverableWhere(group)` in the database query returns only the viewer's own category and never anyone with no valid date of birth. A viewer with no valid date of birth gets `403 dob_required` (`discoveryGroupOf`).

**Friend and connection requests** (`POST /social/friends`, `POST /community/connections`, and accepting either)
- Refused across categories and for unknown ↔ under-16, with the neutral message "You can't send a request to this member." An old pending cross-category request cannot be accepted and is left as it is.

**People search and player directories** (`/social/players`, `/community/members`, `/community/usernames`, community member lists `/community/xp/communities/:slug/people`, `/gaming/find-players`, Gaming Hub `/players`, Match Finder, gaming Nearby players)
- Filtered by category inside the query; members with no valid date of birth never appear. A Match Finder challenge to a player in the other category returns "That player is not available."

**Private messaging**
- Starting a chat, sending, accepting a message request and reacting are refused across categories and for unknown ↔ under-16, even between friends. An existing chat opens read-only with its history. Typing signals are not relayed in such a chat.

**Gaming invitations**
- "Invite friends" reaches only same-category friends; naming another friend is refused. Nearby invitations reach only the same category within 2 km. An outside invitation link cannot be accepted by someone in the other category.
- Gaming group invitations by username: a member of the other category gets the same "not found" answer as an unknown username. Tournament invitations, community/event invitations by username and co-host choices in the Host builder reach only the same category (others are skipped, or refused with a neutral message).
- A two-player gaming session is private contact, so it cannot be joined from the other category ("That session is not available."). Larger sessions are group spaces.

**Follows**: following a member of the other category is refused ("That member is not available."), so no follower notification crosses categories.

**Adding people to a community or group**: a community admin can add only members of their own category. Anyone else can still join through the group link themselves. Staff (Control Centre) are not limited.

**Mentions and replies in group chats**: a personal "@mention" or "replied to you" alert is sent only within the same category. Others still get the ordinary group notice.

**Realtime**: typing signals in a direct chat are re-checked on every event, so a chat that became restricted after the socket connected stops relaying them at once.

**Under-16 distance rule everywhere**: the under-16 Nearby radius is always 2 km (an older or forged smaller setting is ignored; the only choice offered is 2 km). Gaming Nearby players for under-16s are limited to 2 km, shown only as "Within 2 km" and listed by username, not by distance.

**Group spaces**: community, group, gaming group, tournament and trip chats stay open to all ages, with the existing moderation (automatic removal of sexual content, reports, moderators).

**Privacy defaults**: new accounts aged 13–17 start with a hidden profile; under-16s also start with gaming Nearby off. Existing settings are never changed except for the under-16 rule.

---

## 4. Admin controls (Control Centre → Nearby)

- **Find an account** by name, username or email, or list suspended accounts. Shows the category, whether a date of birth exists and the Nearby status (the date itself is shown to the owner/admin role only), with the note "Dates of birth are entered by members and are not verified."
- **Suspend Nearby** for one account, with a reason (permission `members.edit`). Their card disappears at once and their stored position is deleted. They cannot turn Nearby on again until restored.
- **Restore Nearby.** Nearby is left off; the member turns it on themselves.
- The list shows how many times a member has changed their date of birth into another age group.
- **Correct a date of birth** (owner/admin role only, reason required). Nearby is switched off for that member. The audit log records the category change, for example `UNDER16 → SIXTEEN_PLUS`, but not the dates.
- The earlier `minorPolicy` kill switch is removed. A value saved in production is ignored.

## 5. Age assurance
- A date of birth is self-declared. **Members can change their own date of birth at any time, with no admin approval** (owner decision, 13 Dec 2026). The system never claims an age is verified (`ageVerified: false` in admin responses).
- Each change must still be a real date and age 13+. Every change is written to the audit log with the category before and after, never the dates.
- A change that moves a member to the other group takes effect at once everywhere. Their Nearby and gaming Nearby are switched off and their Nearby cards removed, so they rejoin in the right group. A member who moves into the under-16 group gets a hidden profile again. A fix within the same group changes nothing else.
- **Risk accepted by the owner:** an adult could change their date of birth to appear under 16, or a minor to appear 16+. The audit log and the change count in Control Centre → Nearby help staff spot this, but nothing blocks it.
- Real age verification and a "this member may be under 16" report reason are future steps.

---

## 6. Database migration

One migration, additive only: `20261213153546_nearby_account_suspension`

```sql
ALTER TABLE "NearbyPreference" ADD COLUMN "suspendedAt" TIMESTAMP(3),
  ADD COLUMN "suspendedById" TEXT, ADD COLUMN "suspendedReason" TEXT;
```

Three nullable columns with no default on the existing `NearbyPreference` table. Existing rows get NULL (= not suspended); no row is changed or deleted. In PostgreSQL, adding nullable columns without a default is a metadata-only change with no table rewrite. Rollback: the columns can stay; the current production code ignores them.

## 7. Automated tests
`apps/api/tests/r45-age-safety.test.ts` (31 tests) and `r43-nearby.test.ts`, run on SQLite and PostgreSQL:
- category boundaries (15 the day before the 16th birthday, 16+ on the day); who may interact; no dating intention
- Nearby: under-16 ↔ under-16 and 16 ↔ 30 discover each other; no cross-discovery; no cross-category match rows; under-16s see only "within 2 km"; no coordinates
- off, paused and invisible members are not discoverable
- request manipulation: extra `ageGroup`/`dateOfBirth` fields and query parameters are ignored; a forged match row reveals nothing
- notifications: none across categories, still sent within the under-16 category, naming no one
- realtime: `nearby:changed` never crosses categories; typing is not relayed in a restricted chat
- unknown age and under-13 cannot use Nearby
- admin: suspend/restore (members refused, card disappears, position deleted, cannot re-enable, audited); date-of-birth correction (category follows, Nearby off, audit without dates, members refused)
- friend requests on both routes in all combinations, including an old pending request
- people search both ways; relationship flags
- existing cross-category friendship: rows unchanged, read-only chat with history, no reactions, no location
- unknown age cannot start a chat with an under-16
- mixed-age community chat works and does not open DMs
- gaming friend invites, their notifications and outside links stay within one category
- no valid date of birth: never appears in search, the username picker or directories for any category; gets `dob_required` on discovery features; works after adding a date of birth
- privacy defaults: 13/15/16/17 start hidden, 18 unchanged, a hidden 16-year-old is still 16+, a 17-year-old can make their profile visible, existing settings are kept
- invitations by username, community admin adds, community member lists, gaming group invitations, follows and two-player sessions stay within one category
- members changing their own date of birth: same-group fix, change of group (Nearby off, cards removed, new group applies at once, change counted for staff), moving back under 16 hides the profile, invalid and under-13 dates refused, the audit never contains the date
- under-16 Nearby radius is always 2 km; gaming Nearby shows under-16s only "Within 2 km"

Older tests updated for the new split: `r8` (messaging and gaming Nearby now use a 15-year-old) and `r12` (Match Finder).

## 8. Known limitations
- Dates of birth are self-declared, not verified.
- A member with no date of birth and a 16+ member who already know each other can still send friend requests and messages (this is not discovery; under-16s are never reachable this way).
- Different refusal wording for messages and friend requests can hint that a member is in the other category. Directories and invitations give neutral answers.
- Members can change their date of birth freely, so the two groups depend on members telling the truth. Changes are logged and counted for staff but not blocked.

## 9. Not built yet
QR Handshake, Around You with `minAge` on Activity/Community, the "may be under 16" report reason, People Nearby ranking and intention settings screens, invisible browsing UI, Bumped Into, real age verification.
