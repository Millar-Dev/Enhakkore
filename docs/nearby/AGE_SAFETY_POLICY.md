# Enhakkore — age safety policy

Status: **approved by the owner on 13 Dec 2026, revised the same day to two age categories. Built on the development branch. Not in production.**
It replaces decision D2 ("exclude under-18s") in `PHASE0_AUDIT_AND_PLAN.md`.

**Goal.** Minors keep every feature, Nearby included, inside an environment made of their own age category. Members of one category can never find, privately contact or be matched with members of the other, through any Enhakkore surface.

Every rule is enforced in the API: in database queries, in the checks made when something is written, in notifications and in realtime events. The website and the app only show the result. The category always comes from the date of birth stored on the server. A category sent by a client is ignored.

Enhakkore is **not a dating platform**. There are no dating features, romantic matching or dating intentions for anyone, at any age.

---

## 1. The two categories

| Category | Age | Sees in Nearby, search and directories | Can send friend requests, DM, receive friend gaming invites |
|---|---|---|---|
| `UNDER16` | 13, 14, 15 | under-16s only | under-16s only |
| `SIXTEEN_PLUS` | **16** and older | 16+ only (plus members with no date of birth in search) | 16+ and members with no date of birth |
| `UNKNOWN` | no date of birth stored | not in Nearby | 16+ only; **never** under-16s |

- **Age 16 belongs to `SIXTEEN_PLUS`.** A member moves category on their 16th birthday. Tests check the day before and the day itself.
- The category is computed from the date of birth whenever it is needed and is never stored, so it cannot go stale.
- Sign-up requires age 13+. An account under 13 (for example after an admin correction) can still use group spaces but cannot use Nearby.
- There are no other age groups. Age 18 remains only as a content label on items such as nightlife events (`minAge`), not as a social category.

## 2. Owner decisions (final)

1. **Existing friendships across the categories are preserved.** Nothing is deleted. Between such a pair Enhakkore turns off: new direct messages and reactions (history stays readable), typing signals, location sharing and friend gaming invitations.
2. **No date of birth = unknown.** No Nearby until a date of birth is added; never any private contact with under-16s.
3. **Minors are not removed from Nearby.** It works for them with mutual opt-in, approximate distance only ("within 2 km") and only with other under-16s. There is no global switch that turns Nearby off for all minors.
4. **Admins can suspend Nearby for one account** and restore it later. Every action is audited.
5. **Mixed-age community and group chats stay.** Sharing a group never opens private messaging.

---

## 3. Rules, surface by surface

**Nearby**
- Mutual opt-in: a member appears only while their own Nearby is on, visible and not suspended.
- The candidate query itself filters by the viewer's category (a date-of-birth range in the `where` clause). Stored match rows are re-checked by category when the list is read.
- Under-16s see other under-16s only as "within 2 km". 16+ members see bands of 250 m / 500 m / 1 km / 2 km. No response ever contains coordinates or metres.
- Under-16s may choose friendship, gaming, sports and fitness, activities, shared interests, learning, exploring and communities. Networking and travel companions are 16+ only.
- Notifications ("someone is nearby", naming no one) and the realtime `nearby:changed` event are sent only for same-category matches.

**Friend and connection requests** (`POST /social/friends`, `POST /community/connections`, and accepting either)
- Refused across categories and for unknown ↔ under-16, with the neutral message "You can't send a request to this member." An old pending cross-category request cannot be accepted and is left as it is.

**People search and player directories** (`/social/players`, `/community/members`, gaming group invite search, Gaming Hub `/players`, Match Finder, gaming Nearby players)
- Filtered by category inside the query. A Match Finder challenge to a player in the other category returns "That player is not available."

**Private messaging**
- Starting a chat, sending, accepting a message request and reacting are refused across categories and for unknown ↔ under-16, even between friends. An existing chat opens read-only with its history. Typing signals are not relayed in such a chat.

**Gaming invitations**
- "Invite friends" reaches only same-category friends; naming another friend is refused. Nearby invitations reach only the same category within 2 km. An outside invitation link cannot be accepted by someone in the other category.

**Group spaces**: community, group, gaming group, tournament and trip chats stay open to all ages, with the existing moderation (automatic removal of sexual content, reports, moderators).

**Privacy defaults**: new under-16 accounts start with a hidden profile and gaming Nearby off.

---

## 4. Admin controls (Control Centre → Nearby)

- **Find an account** by name, username or email, or list suspended accounts. Shows the category, whether a date of birth exists and the Nearby status, with the note "Dates of birth are entered by members and are not verified."
- **Suspend Nearby** for one account, with a reason (permission `members.edit`). Their card disappears at once and their stored position is deleted. They cannot turn Nearby on again until restored.
- **Restore Nearby.** Nearby is left off; the member turns it on themselves.
- **Correct a date of birth** (owner/admin role only, reason required). Nearby is switched off for that member. The audit log records the category change, for example `UNDER16 → SIXTEEN_PLUS`, but not the dates.
- The earlier `minorPolicy` kill switch is removed. A value saved in production is ignored.

## 5. Age assurance
- A date of birth is self-declared and set once by the member; afterwards only an admin can change it. The system never claims an age is verified (`ageVerified: false` in admin responses).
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
`apps/api/tests/r45-age-safety.test.ts` (16 tests) and `r43-nearby.test.ts`, run on SQLite and PostgreSQL:
- category boundaries (15 the day before the 16th birthday, 16+ on the day); who may interact; no dating intention
- Nearby: under-16 ↔ under-16 and 16 ↔ 30 discover each other; no cross-discovery; no cross-category match rows; under-16s see only "within 2 km"; no coordinates
- off, paused and invisible members are not discoverable
- request manipulation: extra `ageGroup`/`dateOfBirth` fields and query parameters are ignored; a member cannot change their date of birth; a forged match row reveals nothing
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

Older tests updated for the new split: `r8` (messaging and gaming Nearby now use a 15-year-old) and `r12` (Match Finder).

## 8. Not built yet
QR Handshake, Around You with `minAge` on Activity/Community, the "may be under 16" report reason, People Nearby ranking and intention settings screens, invisible browsing UI, Bumped Into, real age verification.
