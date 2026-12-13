# Enhakkore Nearby — age safety policy

Status: **approved by the owner, 13 Dec 2026. Being built on the development branch. Not in production.**
It replaces decision D2 ("exclude under-18s") in `PHASE0_AUDIT_AND_PLAN.md`.

**Goal.** Young gamers, sports players and community members can use Enhakkore, including Nearby. Adults can never find minors, or start private contact with them, through any Enhakkore surface.

Every rule below is enforced in the API, inside its database queries. The website and the app only reflect the rules.

Enhakkore is **not a dating platform**. There are no dating features, romantic matching or dating intentions for anyone, at any age (see "Product direction" in the plan).

---

## 1. Owner decisions (final)

| # | Decision |
|---|---|
| 1 | **Existing adult–minor friendships are preserved.** The friendship records are never deleted, automatically or otherwise. Between such a pair, Enhakkore disables: private direct messages (old messages stay readable), location sharing, and new adult–minor connection requests. |
| 2 | **No date of birth = age unknown.** Unknown-age members are their own group, not minors and not adults. Until they add a date of birth they get no Nearby discovery. They also get no new connections or private interactions with minors. Today a date of birth is self-declared; real age verification is a later step (see 5). |
| 3 | **Minors are hidden from adult People Nearby searches and recommendations.** They keep full access to gaming groups, communities and other moderated group spaces, including mixed-age ones. Adult-to-minor private connections are not allowed. |
| 4 | **Age bands.** Ages 13–15 and 16–17 are separate groups. Under-13s get no Nearby social discovery and no private connection features. |

---

## 2. Age groups

The group is computed from the date of birth each time a query runs. It is never stored, so a member moves group on their birthday automatically.

| Group | Ages | Sees in Nearby | Can connect or DM privately with |
|---|---|---|---|
| `ADULT` | 18+ | adults only | adults; unknown age (existing rules) |
| `TEEN_OLDER` | 16–17 | 16–17 only | 16–17 only |
| `TEEN_YOUNG` | 13–15 | 13–15 only | 13–15 only |
| `UNDER13` | under 13 | no Nearby | none (group spaces only) |
| `UNKNOWN` | no date of birth | no Nearby | adults only (existing rules); never minors |

Sign-up already requires age 13+. The `UNDER13` group is a safety net, for example if an admin corrects a date of birth.

**Admin setting.** `minorPolicy` takes `AGE_GROUPS` (the default) or `DISABLED`. `DISABLED` is a kill switch that removes every under-18 from Nearby at once. It is stored in the existing `nearby.config.v1` setting.

---

## 3. Audit of relationships and messaging (done before implementation)

The goal of this audit was to make sure the rules do not break legitimate community and gaming participation.

### How age works today
| Area | Today | File |
|---|---|---|
| Age source | Date of birth, self-declared at sign-up (13+). Set once; afterwards only support can change it. Never shown to others. | `routes/auth.ts:53-56`, `routes/me.ts:105-109` |
| Age helpers | Only adult / minor. `isMinor(null)` is false, so unknown age counts as an adult. | `services/social.ts:38-45`, `shared/platform.ts:867` |
| Profile visibility | Under-18s start HIDDEN, but can switch to MEMBERS | `auth.ts:91`, `me.ts:32,129` |
| Nearby | Under-18s and unknown age excluded (`minorPolicy: DISABLED`) | `services/nearby.ts:99-108` |
| Starting a DM | Blocked → unavailable; friends → open; either side under 18 → friends only; mutual follow → request | `routes/messages.ts:103-117` |
| Sending in an existing DM | Checks blocks only | `routes/messages.ts:43, 334` |
| Gaming nearby | Adults only | `gaming.ts:1041`, `gamingHub.ts:924-939`, `social.ts:332` |
| Content age labels | `minAge`/`ageRestriction` on Trip, Event, Tournament, Gathering, VotingCampaign. None on Activity or Community. | `schema.prisma` |
| Group chats | Mixed ages. Sexual content is removed automatically with a warning; reporting and moderators. | `conversations.ts`, `groupChats.ts` |

### Gaps found
- **G1:** adult↔minor friend requests are allowed on `POST /social/friends` and `POST /community/connections`. Once accepted, the pair can send DMs, which gets around the "minors: friends only" rule.
- **G2:** minors can make their profile visible to members.
- **G3:** unknown age counts as an adult for messaging.
- **G4:** a date of birth is self-declared, with no verification.

### What changes and what stays
| Path | Change |
|---|---|
| `POST /messages/start` | Refuse adult↔minor and unknown↔minor, even when the pair are friends. |
| Sending in an existing DIRECT chat | Adult↔minor and unknown↔minor become read-only. History is kept and nothing is deleted. |
| `canMessage` (`social.ts:256`) | Applies the same age rule. |
| `POST /social/friends`, `POST /community/connections` | Refuse adult↔minor and unknown↔minor. Teens connect only within their own band. |
| Accepting an old pending adult↔minor request | Refused. The row is left as it is. |
| Friend location band (`social.ts:82-92`) | Not shown for adult↔minor or unknown↔minor pairs. |
| Gaming "invite friends" (`gaming.ts:1067`) | A friend invitation opens a small private chat, so it goes only to friends the inviter may message privately. Mixed-age play continues through gaming groups and communities. |
| Tournament invites to friends | **Kept.** A notification that points to a public, moderated tournament. |
| Community, group, gaming, tournament and trip group chats | **Kept, all ages.** Existing moderation stays. |
| Follows | **Kept.** Following gives no private channel and no location. |
| People search (`/social/players`, `/community/members`, gaming group invite search) | Adults and unknown age never see minors; teens see only their own band. |
| Existing Connection, Conversation and Message rows | **Untouched.** Tests check that row counts stay the same. |

---

## 4. Rules, surface by surface

Every list query filters by the viewer's group **in the database `where` clause**, using date-of-birth ranges computed from today, not after fetching. Every action checks both members' groups again when it is written.

**People Nearby**
- Candidates come only from the viewer's own group. Adults never receive a minor's row, and minors never receive an adult's row.
- Unknown age and under-13s are not eligible to appear or to browse.
- Teens' intentions are limited to: friendship, gaming, sports and fitness, activities, shared interests, learning, exploring and communities. Networking and travel companions are for adults only.
- **Teens' location:** other teens see only "within 2 km". There are no 250 m, 500 m or 1 km bands and no "just arrived nearby" alerts.
- No member ever sees coordinates or metres.
- Teens start with Nearby off and must turn it on themselves. Their card shows display name or username, avatar and interests only.
- Invisible members can browse, but cannot send connection requests or start contact until they are visible.

**Connection requests (Nearby and everywhere)**
- These follow the table in section 3. The refusal message is neutral: "You can't send a request to this member."

**QR Handshake**
- Redeeming a code checks both members' groups. It works only within the same group, and adults with unknown age are treated as in section 2.
- Adult↔minor is refused before any profile data is returned.

**Around You**
- Minors see activities, communities, sports, gaming and events open to their age.
- Excluded for minors: nightlife invitations (`Gathering`), and any event, trip or tournament whose `minAge` is above their age.
- An optional `minAge` is added to `Activity` and `Community`. It is nullable, so nothing that exists today changes.

**Bumped Into (future, behind a feature flag)**
- Same group only, both members opted in, no location history. Built on the same group functions.

**Recommendations**
- Any "people you may know" or suggested-people list applies the same group filter as People Nearby.

**Profile visibility (G2)**
- Minors' profiles stay out of adult people search and recommendations. Inside shared communities and gaming groups they appear as members, as they do today.

---

## 5. Age assurance (G4)
- A new report reason: **"This member may be under 18."** A member reported for it is removed from adult discovery until an admin reviews the report.
- An admin can correct a date of birth. Every correction is written to the audit log.
- Real age verification is a future step, needed for "appropriately verified" age. Until then, a date of birth is self-declared and the rules above treat it as true.

---

## 6. Implementation (development branch)
- **`packages/shared`:**
  - `ageGroup(dob, now)` and `ageGroupDobRange(group, now)`
  - `canPrivatelyInteract(a, b)`
  - intention lists per group, with no dating
- **`apps/api/src/services/ageSafety.ts` (new):**
  - `dobWhere(group)` for Prisma `where` clauses
  - `assertCanConnect(a, b)` and `assertCanDirectMessage(a, b)`
  - These are used by Nearby, the friend and connection routes, the Handshake, Around You, messages, `canMessage`, friend location and gaming invites.
- **`services/nearby.ts`:**
  - `eligibility()` allows teens under `AGE_GROUPS`, and their Nearby visibility no longer requires a public profile
  - candidates are matched by group inside the query
  - teens get the coarse band
  - the radius goes to 2 km
- **Migration:** adds `minAge Int?` to `Activity` and `Community`. Additive only.
- **Admin:**
  - the `minorPolicy` switch
  - the new report reason
  - date-of-birth correction (audited)

## 7. Tests (automated, SQLite and PostgreSQL)
1. A 14-year-old sees only 13–15 nearby. A 16-year-old sees only 16–17. An adult sees only adults.
2. An adult's list never contains a minor, whatever the filters, cursor or radius, and the same holds in reverse.
3. A member moves group on their 16th and 18th birthdays (the test sets the clock).
4. Unknown age and under-13s get no Nearby (403) and appear in nobody's list.
5. A teen appears to other teens only as "within 2 km". No response anywhere contains lat/lng or metres.
6. Adult→minor and minor→adult friend requests are refused on both endpoints, and so is unknown↔minor. 15→14 is allowed. 17→14 is refused.
7. An existing adult↔minor friendship stays in the database. Starting a DM between them is refused. Sending in their existing chat is refused, and the history is still readable. No friend location is shown between them.
8. Community and gaming group chats still work for a mixed-age group, and a minor can post.
9. Gaming "invite friends" is not sent to adult↔minor pairs; same-band friends still receive it.
10. Adult↔minor Handshake redemption is refused before any profile data is returned.
11. Around You for a minor excludes nightlife and `minAge`-gated items.
12. A "may be under 18" report removes that member from adult discovery.
13. The `DISABLED` kill switch removes all under-18s from Nearby immediately.
14. Data is preserved: no user, connection, conversation or message row is deleted or changed by the migration or by the new rules (row counts are checked before and after).
15. Settings never accept a dating intention, at any age.

---

## 8. Build status (development branch, 13 Dec 2026)

**Built and tested:**
- shared age groups and the private-interaction rule
- Nearby: same-group matching inside the database query, 2 km radius and band, teens shown only as "within 2 km" with no arrival alerts, unknown age and under-13 excluded, the admin kill switch
- friend and connection requests on both routes, including accepting old pending requests
- people search: `/social/players`, `/community/members` and gaming group invite search
- direct messages: start, send, accept a request and reactions; existing adult–minor chats are read-only with history kept
- friend location band
- gaming friend invitations
- website and app chat screens explain a read-only age-restricted chat

**Not built yet (later phases):**
- People Nearby ranking and intentions settings
- invisible browsing
- QR Handshake
- Around You and the `minAge` column on Activity and Community (needs a migration)
- the "may be under 18" report reason
- admin date-of-birth correction
- Bumped Into

**Before production:** the owner confirms a verified Neon backup and approves the release. If production has a saved Nearby setting with `minorPolicy: DISABLED`, teens stay out of Nearby until the owner switches to age groups in the admin page.

