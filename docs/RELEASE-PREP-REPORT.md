# Enhakkore: remaining work and final release preparation (report)

Branch `ccr-3ff5dbe8-0r4381`. Everything below is on the development branch only. Nothing was merged into `main`, deployed or run against production. No production data, settings, secrets, DNS or migrations were touched. The word filter stays OFF. The starter word list is not loaded, and automatic moderation is not on.

**Verdict: not ready to launch yet.** The development work is finished and the automated tests pass. Launch still needs the owner decisions, production steps and real-device checks listed below. Passing automated tests alone does not make the platform ready to launch.

## 1. Completed tasks

| # | Task | Commit | Evidence (all of it actually run) |
|---|------|--------|-----------------------------------|
| 1 | Moderation follow-ups: generic report alerts, held-message wording in Swahili, admin manual PDF | `db745c3` | New tests fail on the old code and pass now. API 2012/2012 on SQLite and on PostgreSQL. App 807/807. Moderation queue checked in a browser on phone and desktop, 10/10. |
| 2 | Account security: email confirmation at sign-up; authenticator code before deleting an account (when two-step sign-in is on) | `f85207e` | 14 new tests: 11 fail on the old code, all 14 pass now. API 2026/2026 on SQLite and on PostgreSQL (includes the new migration applied to an empty database). App 809/809. Website tests 10/10. Browser check 11/11 (sign-up, code email, card on phone and desktop, wrong code, right code, card gone after reload). |
| 3 | Dependencies: patched every warning that has a non-breaking fix | `260c74b` | Website and API: 8 warnings → 5. App: 30 → 28. API PostgreSQL 2026/2026. API SQLite 2025/2026: one timing failure, explained under Remaining defects. Website build ok. App 809/809. Details: `docs/DEPENDENCY-AUDIT.md`. |
| 4 | Plan to move private-message encryption to its own key ring | `48b5d4e` | Plan only: `docs/MESSAGE-ENCRYPTION-KEY-PLAN.md`. No code or data changed. |
| 5 | UI/UX audit and fixes | `e1c98b6` | Automated sweep below. Website tests 10/10, website build ok, app type check clean, app 809/809. |

| 6 | CI type-check fix for three test files | `bea4bef` | `npm run typecheck` clean. The affected files pass 71/71 on SQLite and on PostgreSQL. GitHub CI is green (section 7). |

## 2. UI/UX status

**Sweep that was run.** 44 website pages (public, signed-in member, owner admin), each at phone width (390) and desktop width (1280), with reduced motion turned on. The sweep checked:
- that each page loads;
- page errors;
- sideways scrolling;
- serious and critical accessibility problems (WCAG A/AA, using the axe checker).

In the app, a code scan looked for icon-only buttons with no screen-reader label.

**Found and fixed:**
- The globe's Impact > Stories item led to a "page not found". It now goes to the stories list on the Community page.
- The website's shared dropdown was marked up in a way screen readers ignore. It is fixed and still opens by tap and by keyboard.
- In the app, the gaming search box's clear button had no label. It now uses the existing "Clear / Futa" wording.

**Result after the fixes:** no page errors, no sideways scrolling, and no serious or critical accessibility problems on the pages checked. The redirects the sweep reported (old Explore and Experiences addresses going to the home page) are deliberate.

**Already in place:**
- reduced-motion handling on the website and in 25 app files;
- image alt text on the website;
- light and dark themes in the app.

The website is light-only, as in the approved design.

**Not covered by the sweep:**
- every app screen on a real phone;
- screen-reader use by a person;
- colour contrast in every state;
- the authenticator-code field on the delete-account screens (web and app), which is covered by API tests and type checks only.

No redesign was done.

## 3. Device testing status

- **Done:** headless Chromium at phone and desktop widths (website). App unit tests and type checks. The Android emulator check passed in CI on `b6d20ab`.
- **Not done:**
  - a real Android phone or a real iPhone for this round's changes;
  - TalkBack and VoiceOver.
- **iOS check:** the iPhone-simulator check failed on `b6d20ab` (22 December), at the step "Run the app on the iPhone simulator". It has not been looked into in this round, because the iOS check workflows are outside what I may change. It needs a look before an App Store build.

## 4. Remaining defects and risks

1. **SQLite timing flake.** One run of the full SQLite suite had one failure in `tests/repair5-limits.test.ts` ("a gathering with 2 places…"): the database timed out under simultaneous writes. The file then passed 6/6 three times alone, and the test passed in the other full runs today. The live site uses PostgreSQL, where all 2026 tests passed. I am reporting this run as failed, not green.
2. **5 dependency warnings remain in the website and API.** All of them need major upgrades (owner decision 1).
3. **28 dependency warnings remain in the app.** They are in Expo and Jest build tooling, not in code that runs on phones. Fixing them needs `--force`, which brings breaking changes.
4. **iOS simulator check failing**, as described in section 3.

## 5. Owner decisions needed

1. **Major upgrades after launch, or accept the risk:**
   - zod 3 → 4. Request bodies are already capped at 1 MB.
   - Prisma 6 → 7. The warnings are only in Prisma's command-line tool.
2. **Which actions should need a confirmed email.** Today none do: unconfirmed members see a reminder card only.
3. **New Swahili wording to review** (list below).
4. **The encryption key plan:** approve or change it (`docs/MESSAGE-ENCRYPTION-KEY-PLAN.md`).

### New Swahili for review

From `db745c3` (app):
- errors.held_for_review: "Ujumbe wako unasubiri msimamizi aukague. Utaonekana pindi utakapoidhinishwa."
- heldPosts.withdrawn: "Limeondolewa. Halitachapishwa."
- heldPosts.status:
  - PENDING: "Linasubiri ukaguzi"
  - APPROVED: "Limechapishwa"
  - REJECTED: "Halikuchapishwa"
  - WITHDRAWN: "Limeondolewa"
- heldPosts.line:
  - PENDING: "Chapisho lako linasubiri msimamizi alikague. Litaonekana pindi litakapoidhinishwa."
  - APPROVED: "Msimamizi amekagua chapisho lako na sasa linaonekana."
  - REJECTED: "Chapisho lako halikuchapishwa kwa sababu linakiuka kanuni za jumuiya. Unaweza kuliandika upya bila maneno hayo."
  - WITHDRAWN: "Uliondoa chapisho hili. Halikuchapishwa."

From `f85207e` (app):
- verifyEmail:
  - title: "Thibitisha barua pepe yako"
  - body: "Andika msimbo wa tarakimu 6 tuliotuma kwa {{email}}."
  - confirm: "Thibitisha"
  - resend: "Tuma msimbo mpya"
  - sent: "Tumetuma msimbo mpya kwa {{email}}."
- errors:
  - verify_invalid: "Msimbo huo si sahihi. Angalia barua pepe ya karibuni kutoka Enhakkore."
  - verify_expired: "Muda wa msimbo huu umeisha. Omba mpya."
  - verify_locked: "Misimbo mingi isiyo sahihi. Omba barua pepe mpya."
  - verify_cooldown: "Subiri dakika moja kabla ya kuomba msimbo mwingine."
  - verify_hourly_limit: "Umeomba misimbo mingi ndani ya saa moja iliyopita. Jaribu tena baadaye."

`e1c98b6` adds no new wording.

## 6. Production steps (each one needs the owner's approval first)

1. Back up the production database.
2. Apply migration `20261225205018_email_verification`. It adds one column, one table, one index and one foreign key; it is additive only.
3. Email sending: set `RESEND_API_KEY` and `EMAIL_FROM` on the API host, using a sending domain that Resend has verified. Read-only DNS checks found:
   - `send.theenhakkore.com` points at Hostinger Reach;
   - `resend._domainkey.send.theenhakkore.com` does not exist;
   - DMARC is `p=none`.

   Check the Resend dashboard before relying on sign-up codes. Without email, codes are not delivered. Sign-up still works, and the reminder card stays.
4. Merge into `main` and deploy, only after the release approval.
5. The encryption key plan, if approved, has its own staged steps in its document.

Full deployment notes: `docs/DEPLOYMENT.md`.

## 7. CI

The GitHub "Tests" workflow only runs on its own for `main` and pull requests, so I started it by hand on this branch.

- **On `e1c98b6`:** the test jobs passed, but "Typecheck and build" failed on type errors in three test files:
  - one in my new test from `f85207e`;
  - two left over from Repairs 1–2.

  The tests themselves ran and passed. These errors are fixed in `bea4bef` (typing only, no assertion changed).
- **On `bea4bef`:** all 4 jobs pass: Typecheck and build, Tests (sqlite), Tests (postgresql), Phone app.
