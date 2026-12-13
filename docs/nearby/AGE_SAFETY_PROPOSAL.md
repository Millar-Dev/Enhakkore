# Enhakkore Nearby — age-aware safety: audit and proposal

Status: **proposal — not implemented.** Replaces decision D2 ("exclude under-18s") in `PHASE0_AUDIT_AND_PLAN.md`. Audited on the dev branch, 13 Dec 2026.

Goal: young gamers, sports players and community members can use Enhakkore **and** Nearby, while adults can never find or contact minors through Nearby. Every rule is enforced in the API and in its database queries; the apps only reflect it.

---

## 1. Audit — how age works today

| Area | Today | File |
|---|---|---|
| Age source | Date of birth, **self-declared**, at sign-up (13+ required). Set once; members cannot change it later (support only). Never shown to others. | `routes/auth.ts:53-56`, `routes/me.ts:105-109` |
| Age groups | Only adult (18+) / minor (<18): `isAdult`, `isMinor`, `ageFrom` | `services/social.ts:38-45`, `shared/platform.ts:867` |
| Profile visibility | Under-18s start **HIDDEN** | `auth.ts:91`, `me.ts:129` |
| Nearby | Under-18s excluded (`minorPolicy: DISABLED`); a `MINORS_ONLY` option exists (minors only match minors); unknown age excluded | `services/nearby.ts:99-108` |
| Direct messages | Block → unavailable; friends → open; **either under 18 → friends only**; mutual follow → request | `routes/messages.ts:103-117` |
| Gaming nearby / invites | Adults only | `gaming.ts:1041`, `gamingHub.ts:924-939`, `social.ts:332` |
| Tournaments | Optional `minAge` | `experiences.ts:610` |
| Content age labels | `minAge`/`ageRestriction` on Trip, Event, Tournament, Gathering (nightlife), VotingCampaign. **None** on Activity or Community. | `schema.prisma:319, 1329, 2073, 3097, 3737` |
| Group chats | Mixed ages; automatic removal of sexual content with a warning; reporting; moderators | R21-E, `conversations.ts`, `groupChats.ts` |

### Gaps found (these exist today, outside Nearby too)
- **G1 — Adult ↔ minor friend requests are allowed.** Neither `POST /social/friends` nor `POST /community/connections` checks age. Once accepted, the pair are "friends", and friends can send direct messages — so the minors-only-message-friends rule can be bypassed by an adult who sends a friend request.
- **G2 — Minors can make their profile visible.** They start HIDDEN but can switch to MEMBERS at any time (`me.ts:32`), which puts them in member lists and profile pages that adults can open.
- **G3 — Unknown age counts as adult for messaging.** Older accounts with no date of birth pass `isMinor()` as "not a minor". (Nearby already excludes unknown age.)
- **G4 — No age assurance.** A date of birth can be false. Not fixable in code alone; mitigations are below.

---

## 2. Proposed age groups

| Group | Ages | Nearby People shows |
|---|---|---|
| `TEEN_YOUNG` | 13–15 | only 13–15 |
| `TEEN_OLDER` | 16–17 | only 16–17 |
| `ADULT` | 18+ | only 18+ |
| `UNKNOWN` | no date of birth | Nearby unavailable until a date of birth is added |

Two teen bands (not one 13–17 band) so a 17-year-old and a 13-year-old are never paired. A member moves group automatically on their birthday (computed from date of birth at query time, never stored).

The admin setting `minorPolicy` becomes `AGE_GROUPS` (default) | `DISABLED` (kill switch: no under-18s in Nearby). Its value is stored in the existing `nearby.config.v1` setting.

---

## 3. Rules, surface by surface

Every list query filters by the viewer's group **in the database `where` clause** (date-of-birth ranges computed from today), not after fetching. Every action checks both members' groups again at write time.

**People Nearby**
- Only same-group members are candidates; adults never receive a minor row, and minors never receive an adult row.
- **Dating:** only adults can turn it on (server rejects it for anyone under 18); dating matches only adult ↔ adult, both opted in. Minors' intentions are limited to friendship, sports, activities, gaming, learning, exploring.
- **Minors' location:** shown to other teens only as **"within 2 km"** — no 250 m/500 m/1 km bands, no "just arrived nearby" alerts, slower refresh. Adults keep the normal bands. No member ever sees coordinates or metres (already true).
- Minors start with Nearby **off** and must turn it on themselves; their default card shows first name/username, avatar and interests only.

**Connection requests (Nearby and everywhere — fixes G1)**
- New friend/connection requests between an adult and a minor are refused by the server on both `/social/friends` and `/community/connections`, with a neutral message ("You can't send a request to this member").
- Existing accepted adult ↔ minor friendships: **decision A** below.

**Direct messages**
- Keep today's rule (minors: friends only). With G1 fixed, a minor's friends are other minors, plus anything allowed under decision A.
- Unknown age (G3) is treated like a minor for starting new chats until a date of birth is added: **decision B**.

**QR Handshake**
- Redeeming a code checks both groups: allowed within the same group only. Adult ↔ minor is refused before any profile is shown.

**Around You**
- Minors see activities, communities, sports, gaming and events open to their age; excluded are nightlife invitations (`Gathering`), events/trips/tournaments with `minAge` above their age, and dating content.
- To make this reliable, add an optional **`minAge`** to `Activity` and `Community` (nullable, so nothing existing changes). Organisers and admins can set it.

**Bumped Into (future)**
- Same-group only, both opted in, no location history. Built on the same group function.

**Mixed-age gaming and communities (kept)**
- Group chats in gaming and communities stay open to all ages, with existing protections: sexual content auto-removed, report and block, moderators. Not added in this phase: a moderator flag showing "this chat has under-18 members". Proposed for later.

**Profile visibility (G2)**
- **Decision C** below.

**Age assurance (G4)**
- Add a report reason **"This member may be under 18"**. When a member is reported for it, they are removed from adult discovery (Nearby and dating) until an admin reviews.
- The admin can correct a date of birth. Every correction is audit-logged.

---

## 4. Implementation (after approval)
- `packages/shared`: `ageGroup(dob)` + `ageGroupRange(group, today)` → date-of-birth bounds; intention lists per group.
- `apps/api/src/services/ageSafety.ts` (new): `sameAgeGroup(a,b)`, `assertCanConnect(a,b)`, `dobWhere(group)` for Prisma `where` clauses. Used by:
  - Nearby candidates;
  - connection/friend requests;
  - the Handshake;
  - Around You;
  - message start (decision B).
- `services/nearby.ts`:
  - change `eligibility()` (minors allowed under `AGE_GROUPS`; Nearby visibility for minors no longer requires a public profile);
  - match candidates by group in the query;
  - use the coarse band for minors.
- `routes/social.ts`, `routes/community.ts`: refuse adult ↔ minor requests.
- Migration: add the optional `minAge Int?` column to `Activity` and `Community`. Additive only; no existing data changes.
- Admin: the `minorPolicy` switch, the new report reason, and the date-of-birth correction (audited).

## 5. Tests (automated, SQLite + PostgreSQL)
1. A 14-year-old sees only 13–15 members nearby. A 16-year-old sees only 16–17. An adult sees only adults.
2. An adult's people list never contains a minor, whatever filters, cursor or radius are used. The same holds the other way round.
3. A member gains a new group on their 16th and 18th birthdays (clock set in the test).
4. An adult turning on dating works. A 17-year-old turning on dating is rejected (422). Dating never pairs an adult with a minor.
5. A minor's card shows only "within 2 km", never a finer band. No response anywhere contains lat/lng or metres.
6. An adult → minor friend request is refused on both endpoints, and so is minor → adult. 15 → 14 is allowed.
7. An adult redeeming a minor's Handshake code is refused before any profile data is returned, and so is the reverse.
8. Around You for a minor excludes nightlife, events with a `minAge` above their age, and `minAge`-gated activities or communities.
9. A member with no date of birth cannot use Nearby, and cannot start a chat with a minor (decision B).
10. An "may be under 18" report removes that member from adult discovery.
11. The admin kill switch `DISABLED` removes all under-18s from Nearby immediately.
12. Existing records are untouched: no user, friendship or message row is modified by the migration (row counts checked before and after).

---

## 6. Decisions needed
- **A — Existing adult ↔ minor friendships** (made before this fix). Options:
  - (1) keep them as they are;
  - (2) keep the friendship record but stop new direct messages between them (**recommended**: preserves the data and closes the gap; family members can still meet in groups);
  - (3) end them.
- **B — Members with no date of birth:** treat them as minors for starting new chats with minors until they add one (**recommended**), or leave as now.
- **C — Minors' profile visibility (G2):** keep their profiles hidden from adults outside shared communities and gaming groups (**recommended**), or leave as now.
- **Age bands:** 13–15 and 16–17 as above (**recommended**), or one 13–17 band.
