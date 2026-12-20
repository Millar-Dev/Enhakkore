# M18 — Proposed privacy wording (not live)

Status: **proposal only. Nothing in this file is published.**

- The live privacy policy and member terms come from Settings → Legal & policies. Their defaults are in `packages/shared/src/legal.ts`, and M18 **does not change** that file.
- The Google Play and App Store answers are entered by hand in the store consoles. M18 changes neither those answers nor `docs/native-app/STORE_SUBMISSION.md`.
- The account-deletion screens (web page and app, English and Swahili) were changed in code on the development branch. They state no retention period for security records.

Before any of this goes live:

1. **Legal review.** The 12-month period for security records is a proposal and **requires legal review**. The rest of the policy text also needs a lawyer's review.
2. **Swahili review.** All Swahili below, and the Swahili deletion-screen text in `apps/native/src/core/i18n/locales/sw.json`, is a draft. It needs review by a trusted Swahili speaker.
3. **Owner approval.** The owner approves and publishes the text in Settings → Legal & policies, bumping the policy version so members see the change. The owner then updates the store answers.

## What actually happens when a member deletes their account (checked in code)

| What | What happens | Where in code |
| --- | --- | --- |
| Profile | Removed at once: name, username, email (replaced by a placeholder), photo and cover links, phone, bio, birthday. Location, Nearby settings, friends, blocks and saved items go too, along with notifications, Nia history, devices, sessions and password-reset tokens. | `apps/api/src/routes/me.ts` |
| Published content | Messages, recaps, comments, reviews and other published posts stay, shown as "Deleted member". The photos and videos in them stay. | same |
| Posts waiting for review | Withdrawn at once and never published. | same (pending holds withdrawn) |
| Posts that were held | Kept for up to 90 days for safety checks. Then their text is removed, and moderator notes are cleaned of copied post text, emails, phone numbers and links (M18). Their own uploaded photos and videos are deleted only when nothing else uses them (M15/M17). | `apps/api/src/services/heldPostRetention.ts` |
| Profile photo and cover files | Unlinked from the account. The files themselves are **not yet deleted** from storage (open item; see the M18 report). | `me.ts` |
| Bookings and payments | Kept for accounting and tax law. | — |
| Security records | Sign-in records (email, IP address, device) and audit records of account changes are kept. **No automatic retention period exists today.** Security screens and CSV exports show a deleted member as "Deleted member", with no IP address (M18). | `LoginEvent`, `AuditLog`; `apps/api/src/services/auditPrivacy.ts` |

Because profile photo files are not yet deleted, the wording below does **not** promise that profile photos are erased from storage. It says only that they are removed from the account.

## 1. Privacy policy

### Item 5 — Keeping it

Current: "5. Keeping it: we keep records while your account is active and as long as needed for accounting and legal purposes."

Proposed EN:

> 5. Keeping it: we keep your details while your account is active. When you delete your account we remove your profile straight away. Messages, recaps, comments, reviews and other posts you already published stay, shown as "Deleted member", with the photos and videos in them. Posts still waiting for a moderator's review are withdrawn and never published. Posts that were held for a moderator's review are kept for up to 90 days after deletion for safety checks; then their content is removed, and their photos and videos are deleted when they are your own uploads and nothing else uses them. The moderation decision is kept without the content. Booking and payment records are kept as accounting and tax law requires. Security records of sign-ins and account changes, which can include your email and IP address, are kept for up to **12 months [proposed — requires legal review]** to protect accounts and investigate abuse.

Proposed SW (draft, for review):

> 5. Kuhifadhi: tunahifadhi taarifa zako wakati akaunti yako iko hai. Ukifuta akaunti yako, tunaondoa wasifu wako mara moja. Ujumbe, recaps, maoni, tathmini na machapisho mengine uliyokwisha chapisha yanabaki, yakionyeshwa kama "Mwanachama aliyefutwa", pamoja na picha na video zilizomo. Machapisho yanayosubiri ukaguzi wa msimamizi yanaondolewa na hayatachapishwa kamwe. Machapisho yaliyozuiliwa kwa ajili ya ukaguzi wa msimamizi yanahifadhiwa kwa hadi siku 90 baada ya kufuta akaunti kwa ukaguzi wa usalama; kisha maudhui yake yanaondolewa, na picha na video zake zinafutwa zikiwa ni zako mwenyewe na hazitumiki mahali pengine. Uamuzi wa msimamizi unahifadhiwa bila maudhui hayo. Kumbukumbu za uhifadhi na malipo zinahifadhiwa kwa muda unaotakiwa na sheria za hesabu na kodi. Kumbukumbu za usalama za kuingia na mabadiliko ya akaunti, ambazo zinaweza kuwa na barua pepe yako na anwani ya IP, zinahifadhiwa kwa hadi **miezi 12 [pendekezo — linahitaji ukaguzi wa kisheria]** ili kulinda akaunti na kuchunguza matumizi mabaya.

Note: the policy must not promise the 12-month period until (a) legal review confirms it and (b) an automatic clean-up of security records exists. Today, none runs. If it goes live first, the policy would be inaccurate.

### Item 6 — Your rights

Current: "6. Your rights: you can ask to see, correct or delete your details by messaging us on WhatsApp."

Proposed EN:

> 6. Your rights: you can see and correct most of your details in My Account. You can delete your account yourself in My Account → Delete account, or at theenhakkore.com/account/delete. For anything else, including a copy of your details, message us on WhatsApp.

Proposed SW (draft):

> 6. Haki zako: unaweza kuona na kusahihisha taarifa zako nyingi katika Akaunti Yangu. Unaweza kufuta akaunti yako mwenyewe kupitia Akaunti Yangu → Futa akaunti, au kwenye theenhakkore.com/account/delete. Kwa jambo jingine lolote, ikiwemo nakala ya taarifa zako, tutumie ujumbe kwa WhatsApp.

## 2. Member account terms

### Item 4

Current: "4. You may close your account at any time by asking us on WhatsApp."

Proposed EN:

> 4. You can delete your account at any time in My Account → Delete account, or at theenhakkore.com/account/delete. What is removed and what is kept is explained on that screen and in the privacy policy.

Proposed SW (draft):

> 4. Unaweza kufuta akaunti yako wakati wowote kupitia Akaunti Yangu → Futa akaunti, au kwenye theenhakkore.com/account/delete. Kinachoondolewa na kinachobaki kimeelezwa kwenye ukurasa huo na katika sera ya faragha.

## 3. Store privacy disclosures

### `docs/native-app/STORE_SUBMISSION.md` §4, "Kept" column — corrections

| Row | Current | Proposed |
| --- | --- | --- |
| Name, email, … phone | Until the account is deleted | Until the account is deleted. Sign-in records holding the email are kept as security records for up to 12 months [proposed — requires legal review]. |
| Messages | Until the account is deleted, or the message is deleted | Until the member deletes the message. After account deletion, messages already sent stay, shown as "Deleted member". |
| Photos and videos | Until the member removes the recap or deletes the account | Until the member removes the recap. After account deletion, published recaps and their files stay, shown as "Deleted member". Files in posts held for review are deleted after up to 90 days when nothing else uses them. |
| Reports, blocks, follows, volunteer enquiries | Until the account is deleted | Blocks and follows: removed at deletion. Reports and volunteer enquiries: kept for safety and records [confirm with owner]. |

Add a new row: **IP address and device (user agent)**. When: sign-in and account changes. Required: yes, automatically. Kept: up to 12 months [proposed — requires legal review]; shown as "Deleted member" with no IP after account deletion.

### Google Play — Data safety form

- **Data deletion.** Keep "Members can ask for deletion: yes, in the app and at https://theenhakkore.com/account/delete". Also tick that **some data is kept after deletion for legitimate reasons**, and list:
  - published content, shown as "Deleted member";
  - posts held for review, kept up to 90 days;
  - booking and payment records, kept for the law;
  - security records, kept for up to 12 months [proposed — requires legal review].
- **Collected.** Add **app activity/other or device IDs → IP address**, collected for security and fraud prevention, if the owner and legal counsel agree that sign-in IP logging must be declared. Google asks for IP addresses to be declared when they are collected.
- **Purpose.** Add "Fraud prevention, security and compliance" to personal info and to IP/device data.

### Apple — App Privacy

- Data linked to you: add **Identifiers → Device ID** only if the owner decides the push token counts as one; this was already noted. For IP addresses used only for security, Apple's guidance generally does not require a separate category. **Confirm with legal review.**
- Under **Account deletion**, the App Store review notes should say that deletion is in-app (My Account → Delete account) and that some records are kept as above.

## 4. Deletion screens changed in code (development branch only)

- Web: `apps/web/src/app/account/delete/page.tsx`. Four sections: removed straight away, what stays, posts held for review, security records.
- App: `apps/native/src/core/i18n/locales/en.json` and `sw.json`. The keys `deleteAccount.what` and `deleteAccount.kept` were updated, and new keys `deleteAccount.held` and `deleteAccount.records` are shown in `apps/native/src/features/account/DeleteAccountScreen.tsx`.
- Neither screen states a retention period for security records. Once legal review settles one, add it to `deleteAccount.records` and to the web page.
