# Enhakkore: consolidated owner decision review

Prepared on 26 December 2026, from branch `ccr-3ff5dbe8-0r4381` at `cedcdfa`, using `docs/RELEASE-PREP-REPORT.md`, `docs/DEPENDENCY-AUDIT.md`, `docs/MESSAGE-ENCRYPTION-KEY-PLAN.md` and the current code.

This is a decision document only. Preparing it changed no code, dependencies, settings or data. Nothing was merged, deployed or migrated.

How to read it: **Fact** means checked in the code, the tests or CI. **Recommendation** is my advice. **Unknown** is information still missing.

---

## Current situation

- **Development work:** the brief's development work is done, committed and pushed (`db745c3`, `48b5d4e`, `f85207e`, `260c74b`, `e1c98b6`, `bea4bef`, `cedcdfa`).
- **GitHub CI** (started by hand on `bea4bef`): all 4 jobs pass. They are Typecheck and build, Tests (sqlite), Tests (postgresql) and Phone app.
- **Local full API suite:**
  - PostgreSQL: 2026/2026 passed.
  - SQLite: 2025/2026, **not green**. One test failed: `tests/repair5-limits.test.ts`, "a gathering with 2 places has at most 2 going, and the rest wait". SQLite reported "Socket timeout" and "Transaction already closed… 5007 ms" under simultaneous writes. The same file then passed 6/6 three times when run alone, and the full SQLite suite passed in CI on `bea4bef`. That points to a timing problem under load, not a wrong result. It has not been fixed, and the full local SQLite run stays recorded as failed.
- **Production:** untouched. The `20261225205018_email_verification` migration is applied in development and test databases only.
- **Launch verdict:** not ready. The four decisions below, the production steps, and the device checks in section 6 are still open.

---

## Decision 1: Dependency upgrades

### The five remaining warnings (all "high")

| Package | Where it runs | Problem | Exposure today |
|---|---|---|---|
| zod 3.25.76 | **Inside the live API.** It checks every request body; 60 API files use it. | GHSA-mrhx-c7xc-m3w5: high memory use when validating oversized constrained collections. | Request bodies are capped at 1 MB (`express.json({ limit: '1mb' })`), which limits how large an attack input can be. **Unknown:** I have not measured how much memory a 1 MB crafted body can still use. |
| prisma 6.19.3 | Command-line tool: generate and migrate, at build and deploy time | Listed only because it pulls in effect and deepmerge-ts | None at runtime |
| @prisma/config 6.19.3 | Same tool | Same | None at runtime |
| effect 3.21.0 | Inside the Prisma tool | GHSA-7589-6fvf-x4pw: slow regular expression | Reads only the project's own config file, never member input |
| deepmerge-ts 7.1.5 | Inside the Prisma tool | GHSA-ggr8-5vv4-36mx: deep recursion on self-referencing objects | Same: local config only |

So in practice there is **one runtime issue (zod)**. The other four are **build-tool warnings** from one source, Prisma 6.

The app has 28 more warnings, all in Expo and Jest build and test tools; none of that code ships inside the app. Fixing them needs `npm audit fix --force`, which brings breaking downgrades and majors. They are not part of this decision.

### Options

| Option | What it means | Consequences |
|---|---|---|
| **A. Upgrade both now, before launch** | zod 3 → 4 and Prisma 6 → 7 on the development branch, then full regression | Clears all five warnings. But both are major rewrites, done just before launch. zod 4 changes how validation errors are built, and the API's error handler (`middleware/error.ts`) and every form's error messages depend on that. Prisma 7 changes its configuration file and the way the client is generated and connected. It also touches the migration process used in production deploys and the test script that switches between SQLite and PostgreSQL. Each is likely to take several days, plus a full re-test on web and app. A wrong error shape could break sign-up or booking forms in ways the API tests don't see. |
| **B. Upgrade after launch, as two separate planned tasks (zod first, then Prisma)** | Launch on the current, fully tested versions; schedule both upgrades with dates | Launch keeps the tested code. The zod risk stays limited by the 1 MB cap until the upgrade. Each upgrade then gets its own full regression and device check, without launch pressure. |
| **C. Accept with no plan** | Leave them | Simplest. The warnings stay, future security fixes for these packages may only come for the new majors, and the gap grows. |

### Recommendation: B

Launch on the tested versions. Do **zod 4 first**, within about the first month after launch, because it is the only one in the live request path. Do **Prisma 7 after it**, because its warnings never see member input.

Reasoning: the only runtime warning is already limited by the body cap. Upgrading both majors just before launch would replace code that has passed 2026 tests on two databases with untested code, for a small security gain.

**Information still missing:**
- a measurement of zod memory use at the 1 MB cap (it can be done on the development branch, if you want it);
- the exact Prisma 7 upgrade steps, which should be confirmed from Prisma's official upgrade guide when that task is planned.

**Needs your decision:** A, B or C. If B, which upgrade goes first.

---

## Decision 2: Email verification

### Facts about how it works today

- New sign-ups get a 6-digit code by email. The code is valid for 30 minutes, with 5 attempts, a 60-second wait between sends and at most 5 sends per hour.
- Members who haven't confirmed see a reminder card on the Account page, on the web and in the app. **Nothing is blocked.**
- Members **cannot change their email** after sign-up; no route allows it. So there is no "change email" action to protect.
- Every account that existed before the migration will show as **unconfirmed** (`emailVerifiedAt` is empty). That includes accounts that have already paid for trips. Any gate would hit them too, unless they are handled separately (see below).
- Password reset already works by an emailed code, whether or not the email was confirmed.
- **Production email is not set up yet.** No `RESEND_API_KEY`/`EMAIL_FROM` on a verified domain has been confirmed, and DNS has no Resend key for `send.theenhakkore.com`. **Until email delivery works in production, any gate would lock members out.**

### Actions that could require a confirmed email

| Group | Actions in the product | Why it matters |
|---|---|---|
| Money | Applying for a trip, uploading a deposit receipt or a mobile-money reference, reserving a hotel, restaurant or venue | Receipts, refunds and booking notices go to that email. A wrong address means lost payment messages and harder refunds. |
| Hosting | Organiser application, publishing from the hosting builder, creating trips and departures, esports-organiser application, creating tournaments | Hosts deal with other people's plans and money, so the team must be able to reach them. |
| Voting | Casting a vote in a voting campaign | Makes throwaway accounts slightly harder. This is weak, because email addresses are free. |
| Contact with strangers | Starting a private message, friend requests, invites, creating public communities, groups and study groups | Limits spam and harassment from throwaway accounts. |
| Public posts | Stories, place reviews, recaps, comments | Same as above. Moderation already covers these. |
| Account security | Turning on two-step sign-in | Ensures the account can be recovered by email before extra locks are added. |

**Not recommended for gating: deleting an account.** It already needs the password, plus an authenticator code when two-step sign-in is on. Adding an email check would trap people whose old email no longer works, which works against the right to delete.

### Options

| Option | Security | Usability |
|---|---|---|
| **A. No gates** (today) | Throwaway and mistyped addresses can still book, pay and host. Payment and refund messages may go nowhere. | Easiest. Nothing is blocked. |
| **B. Gate money, hosting and voting** | Covers the places where an unreachable or fake address does real harm: payments, refunds, hosting, votes. | One extra step, asked only at the moment it matters. Browsing, chatting and joining stay open. |
| **C. B plus contact with strangers and public posts** | Also slows down spam and harassment accounts. | Much more friction for new members in the social parts, which are the core of the product. Some members, especially new ones in Tanzania, may not check email often. |
| **D. Confirm before using anything** | Strongest | The biggest drop-off at sign-up. Every member depends on email delivery working perfectly. |

### Recommendation: B, in this order

1. **First** set up and test email delivery in production (Resend plus DNS), with your approval.
2. **Then** build the B gates on the development branch, as a new task. The gate asks for the code inside the same screen ("Enter the code we sent to …"), so it never dead-ends.
3. **Existing accounts:** ask them to confirm the first time they reach a gated action, the same as new members. Don't mark them as confirmed automatically: that would be a production data change, and it would trust addresses that were never checked. Their existing bookings and payments stay exactly as they are; only *new* gated actions ask for the code.

Add contact-with-strangers gates (option C) later only if spam appears. The moderation tools already in place cover the first stage.

**Needs your decision:**
- the option (A–D);
- the treatment of existing accounts (ask when needed, or mark as confirmed);
- approval of the production email setup.

This is an account-restriction policy, so I will not build any gate without your approval.

---

## Decision 3: Swahili wording

Facts that apply to all the phrases below:
- They are in the **phone app only**; the website shows English.
- They are written exactly as in the report and in `apps/native/src/core/i18n/locales/sw.json`.
- Nothing has been rewritten, and no alternative wording exists or is turned on.
- The held-message phrases only appear when a post is held for review. That only happens when the word filter is on, and **the word filter is OFF**, so members will not see those phrases until you switch it on.

### From `db745c3`: held posts and messages

| Key | Swahili, exactly | English shown today | Where it appears |
|---|---|---|---|
| errors.held_for_review | "Ujumbe wako unasubiri msimamizi aukague. Utaonekana pindi utakapoidhinishwa." | "Your message is waiting for a moderator to review it. It will appear once it is approved." | Chat: the notice a member sees when their chat message is held |
| heldPosts.withdrawn | "Limeondolewa. Halitachapishwa." | (withdrawn confirmation) | Account > held posts: the short message after the member withdraws a held post |
| heldPosts.status.PENDING | "Linasubiri ukaguzi" | (waiting for review) | Account > held posts: the status label on each post |
| heldPosts.status.APPROVED | "Limechapishwa" | (published) | Same |
| heldPosts.status.REJECTED | "Halikuchapishwa" | (not published) | Same |
| heldPosts.status.WITHDRAWN | "Limeondolewa" | (withdrawn) | Same |
| heldPosts.line.PENDING | "Chapisho lako linasubiri msimamizi alikague. Litaonekana pindi litakapoidhinishwa." | (explanation line) | Account > held posts: the line under each post, shown when the app is in Swahili |
| heldPosts.line.APPROVED | "Msimamizi amekagua chapisho lako na sasa linaonekana." | | Same |
| heldPosts.line.REJECTED | "Chapisho lako halikuchapishwa kwa sababu linakiuka kanuni za jumuiya. Unaweza kuliandika upya bila maneno hayo." | | Same |
| heldPosts.line.WITHDRAWN | "Uliondoa chapisho hili. Halikuchapishwa." | | Same |

### From `f85207e`: email confirmation

| Key | Swahili, exactly | Where it appears |
|---|---|---|
| verifyEmail.title | "Thibitisha barua pepe yako" | Account screen: heading of the reminder card (unconfirmed members only) |
| verifyEmail.body | "Andika msimbo wa tarakimu 6 tuliotuma kwa {{email}}." | Same card: the instruction (`{{email}}` is replaced by the member's address) |
| verifyEmail.confirm | "Thibitisha" | Same card: confirm button |
| verifyEmail.resend | "Tuma msimbo mpya" | Same card: "send a new code" button |
| verifyEmail.sent | "Tumetuma msimbo mpya kwa {{email}}." | Same card: message after a new code is sent |
| errors.verify_invalid | "Msimbo huo si sahihi. Angalia barua pepe ya karibuni kutoka Enhakkore." | Same card: wrong code |
| errors.verify_expired | "Muda wa msimbo huu umeisha. Omba mpya." | Same card: code older than 30 minutes |
| errors.verify_locked | "Misimbo mingi isiyo sahihi. Omba barua pepe mpya." | Same card: after 5 wrong tries |
| errors.verify_cooldown | "Subiri dakika moja kabla ya kuomba msimbo mwingine." | Same card: asked again within 60 seconds |
| errors.verify_hourly_limit | "Umeomba misimbo mingi ndani ya saa moja iliyopita. Jaribu tena baadaye." | Same card: more than 5 codes in an hour |

`e1c98b6` added no wording. The app's clear button reuses the existing "Futa".

### Options

- **A.** Approve all as written.
- **B.** Approve some, and send corrections for the others. I would apply your exact text, nothing else.
- **C.** Have a native-speaker reviewer check them first.

**Recommendation:** C if a reviewer is available before launch, otherwise A. The held-post phrases can wait for review, because members won't see them while the word filter is off. The email-confirmation phrases are seen by every unconfirmed member in Swahili.

**Needs your decision:** A, B (with your corrected wording) or C.

---

## Decision 4: Message encryption

### What happens today (fact, from the code)

- Private messages, their attachment lists, and the sealed evidence in message reports are encrypted with AES-256-GCM.
- The key is `MESSAGE_ENCRYPTION_KEY` if it is set and valid. **If it is not**, the key is quietly derived from `JWT_SECRET`, the sign-in secret.
- Authenticator (two-step) secrets always use a key derived from `JWT_SECRET`.
- **Unknown:** whether `MESSAGE_ENCRYPTION_KEY` is set, and valid, in production. I did not look at production settings. Only you can check this (plan, section 4, step 1).

### The risk today

One secret, `JWT_SECRET`, protects sign-ins, messages and authenticator secrets.
- If it ever leaks and is changed, every stored private message becomes unreadable ("[This message could not be decrypted]").
- Everyone with two-step sign-in would also be locked out.
- A mistyped `MESSAGE_ENCRYPTION_KEY` would be ignored without any warning.

### The proposed plan (`docs/MESSAGE-ENCRYPTION-KEY-PLAN.md`)

1. **A key ring.** The first key encrypts, and every listed key can still decrypt. New values say which key wrote them (`v2:k1:…`).
2. **Start-up check.** In production, the API refuses to start with a missing, wrong-length or duplicate key. The error never shows the key.
3. **Authenticator secrets** move to the same key ring with their own label. After that, `JWT_SECRET` only protects sign-in tokens.
4. **A re-encryption job.** It runs in batches, can be stopped and restarted, and has a dry run that only counts. It never prints message text, keys or member ids.

### Key storage, backup, rotation and recovery

- **Generation:** you generate the key yourself on your own computer (`openssl rand -base64 32`). It never goes through an AI session, chat, email, WhatsApp, a ticket or the repository.
- **Storage:** a secret environment variable on the API service. Only you, plus at most one named deputy, can see it.
- **Backup:**
  - two offline copies in different places (for example a password manager and a sealed paper copy), each labelled with the key id and date;
  - **a database backup is useless without the keys that were current when it was taken**, so retired keys are kept for as long as any backup that needs them.
- **Rotation:** suggested every 12 months (your decision), and at once if a key may have been exposed. Old keys stay for decryption until the job has moved everything to the new key.
- **Recovery:** if every copy of a key is lost, every message encrypted with it is **permanently unreadable**. There is no recovery route; that is why the two offline copies matter. Losing the authenticator key locks out two-step users until they are reset.

### What happens to existing encrypted messages

- They are **not deleted, not changed in meaning, and readable the whole time.**
- Old `v1:` values keep decrypting with the legacy key, which you fix as `MESSAGE_KEY_LEGACY_V1`.
- The job then re-encrypts the same text under the new key.
- The dry run must show **zero** values that fail to decrypt before the real run. Any failure stops the migration until it is explained.
- After one full backup cycle, the legacy key is removed from the service, but its offline copies are kept.

### Migration risks

| Risk | How the plan handles it |
|---|---|
| Wrong legacy key typed in | The dry run counts undecryptable values and stops the migration. Nothing is rewritten. |
| Job interrupted midway | It restarts safely. Each row is updated only if it hasn't changed meanwhile. |
| Need to roll back after re-encryption | Old code cannot read `v2` values, so the rollback is a prepared version of the new code. It must be ready **before** the job runs. |
| Key lost | Permanent loss of messages (see Recovery). Two offline copies are needed before the switch. |
| Key exposed | Rotate at once. Someone with the key **and** database access could read messages written with that key. |
| Downtime | A short maintenance window is needed for the backup-and-restore check before the switch. |

It remains server-side encryption, not end-to-end. That is the same as today.

### Development planning compared with production

| | Development branch (code) | Production (live) |
|---|---|---|
| What | Key ring, start-up check, labelled values, the re-encryption job and its tests (plan, section 2) | Check the current key, fix the legacy key, back up and test a restore, create and store `k1`, deploy, dry run, run, spot-check, retire the legacy key (plan, section 4) |
| Touches live data? | No | Yes: it re-encrypts every private message, report evidence block and authenticator secret |
| Approval | One approval to build and test it on the development branch | Separate approval for each production step, plus a date |
| Status now | **Not started.** Plan only. | **Not started.** |

### Options

- **A.** Build it now and migrate production before launch.
- **B.** Build and test it on the development branch now. You check step 1 (is the key set?) now. Migrate production in a planned window soon after launch, or at once if `JWT_SECRET` may have been exposed.
- **C.** Defer everything until after launch.

### Recommendation: B

Delaying the production switch does not trap any data: everything written before it is re-encrypted later. Avoiding a deploy plus a data job in launch week lowers risk. Building the code now means the start-up check is ready and tested.

The one thing worth doing now is step 1: you confirm whether `MESSAGE_ENCRYPTION_KEY` is set. If it is missing, messages written at launch depend on `JWT_SECRET` until the migration, and `JWT_SECRET` must not be changed before then.

**Needs your decision:**
- A, B or C;
- who besides you may hold the keys, and where the two offline copies will be kept;
- the rotation interval (12 months suggested);
- a date for the production steps.

---

## 6. Checks still to do (none of these has been done)

| Check | What exactly | Status |
|---|---|---|
| Real Android phone | This round's changes: the email-confirmation card, the authenticator field on Delete account, the held-posts screen, the gaming search clear button | Not done. The Android emulator check passed in CI on `b6d20ab`; this round's changes were not part of that check. |
| Real iPhone | Same screens | Not done |
| TalkBack (Android screen reader) | Navigation and labels on the screens above, including the clear button's "Clear / Futa" label | Not done |
| VoiceOver (iPhone screen reader) | Same | Not done |
| Browsers | The authenticator field on the website's Delete account page, in a real browser. Safari and Firefox: the sweep used Chromium only. | Not done. API tests and type checks cover the delete logic. |
| iOS simulator check (CI) | Failed on `b6d20ab` (22 December) at "Run the app on the iPhone simulator" | Not investigated: I may not change the iOS workflows. It needs your permission to investigate before an App Store build. |
| Email in production | A real sign-up code arriving in a real inbox from the production sender | Not possible until Resend and DNS are set up (Decision 2) |
| SQLite timeout | `repair5-limits` gathering-limit test under full-suite load | Open; recorded as failed. The live site uses PostgreSQL, where all tests pass. |

---

## 7. What needs your approval

1. **Dependencies:** option A, B or C. If B, the order.
2. **Email verification:**
   - option A, B, C or D;
   - how existing accounts are treated;
   - approval to set up production email (Resend key and sender on the API host, plus the DNS records Resend asks for).
3. **Swahili:** A (approve all as written), B (your corrections), or C (native-speaker review first).
4. **Message encryption:**
   - option A, B or C;
   - the key holders and where backups are kept;
   - the rotation interval;
   - a date for the production steps.
5. **Device and CI checks:** permission to investigate the iOS simulator failure, and who will do the real-phone and screen-reader checks.
6. **Production release:** applying the email-verification migration, merging into `main` and deploying. Each needs your separate, explicit approval. None of these will happen until you give it.
