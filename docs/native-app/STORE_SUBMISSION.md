# Store submission pack: Enhakkore native app (Phase 1)

This pack covers what the App Store and Google Play ask for. Everything here comes
from the app's real code and data flows as of 9 Dec 2026. Nothing was invented. If a
feature changes, update this file before you submit.

Some items only the owner can do: store accounts, signing, the reviewer account,
the questionnaires and screenshots of real content. They are marked **Owner**.

---

## 1. What is ready in the repository

| Item | Where |
| --- | --- |
| App icon (1024), Android adaptive icon, splash screen | `apps/native/assets/brand/` (made from copies of the official logo) |
| Google Play icon, 512 × 512 | `apps/native/store/google-play/play-icon-512.png` |
| Google Play feature graphic, 1024 × 500 | `apps/native/store/google-play/feature-graphic-1024x500.png` (the official logo on navy, no added claims) |
| iOS privacy manifest | `apps/native/app.config.ts` → `ios.privacyManifests` (see section 4) |
| Permission texts | `app.config.ts`: Face ID (app lock), location while the app is open (Nearby), camera (organisers' check-in scanner reads pass QR codes only). Background location, microphone and overlay are blocked. |
| Account deletion in the app | My Account → Delete account |
| Account deletion on the web (Google Play asks for this link) | https://theenhakkore.com/account/delete |
| Privacy policy link | https://theenhakkore.com/legal/privacy |
| Support link | https://theenhakkore.com/contact |
| Policies in the app | My Account → Policies (readable while signed out) |

---

## 2. Listing text (draft, English)

**App name:** Enhakkore

**Subtitle (App Store, max 30):** Explore · Connect · Impact (26)

**Short description (Google Play, max 80):**
Explore places, join experiences, chat with communities and back WSC projects. (78)

**Full description:**

> Enhakkore brings travel, community and impact together in one app.
>
> **Explore**: find activities, communities and events near you or in the
> country you choose.
>
> **Experiences**: browse places to eat, stay and visit, by category, with
> photos, details and directions.
>
> **Chats**: private messages, group and community chats in one inbox, with
> replies, reactions, reporting and blocking.
>
> **Travel**: see Enhakkore trips, what they include and when they run, and
> ask the team on WhatsApp.
>
> **Impact**: follow the projects of WSC, Enhakkore's community programme,
> see what has been completed, and volunteer from the app.
>
> **Predictions**: football match predictions from the Enhakkore team, with
> the analysis, live scores and our record. For fun and discussion only.
> Enhakkore does not take bets.
>
> **Nearby**: if you turn it on, see members close to you as an approximate
> distance while the app is open. Your exact location is never shown to
> anyone.
>
> Available in English and Swahili.

**Keywords (App Store, max 100):**
`enhakkore,travel,arusha,tanzania,experiences,communities,chat,events,places,impact,wsc,predictions` (98)

**Category:** Social Networking (App Store) / Social (Google Play). Secondary: Travel.

**Owner:** check the wording, and add a Swahili listing if you want one. The app's
Swahili text is in `apps/native/src/core/i18n/locales/sw.json`.

---

## 3. Screenshots (Owner)

Screenshots must show the real app with real content, so they are taken from
the installed app and not mocked up.

Suggested screens, in this order:
1. Explore (home)
2. Experiences: a place page
3. Chats: the inbox, then a group chat
4. Travel: a trip page
5. Impact: WSC and projects
6. Nearby (the consent screen, or distance bands)

Sizes:
- **App Store:** iPhone 6.9" (1320 × 2868) or 6.7" (1290 × 2796), 3 to 10 images.
  The app sets `supportsTablet: true`, so iPad 13" (2064 × 2752) is also
  required. Alternatively, set it to `false` before the first iOS build.
- **Google Play:** at least 2 phone screenshots, 9:16, each side between 320 and
  3840 px. A normal Android phone screenshot works as it is.

Hide personal details (other members' names, faces and messages) or use a
test account's own content.

---

## 4. Privacy answers

What the app sends to the server (checked in the code):

| Data | When | Required? | Kept |
| --- | --- | --- | --- |
| Name, email, password, date of birth, country/city, username, phone | Sign-up, edit profile | Phone, city and username are optional | Until the account is deleted |
| Messages | Chats | Only if you chat | Until the account is deleted, or the message is deleted |
| Precise location | Nearby, only after consent, only while the app is open | Optional | One row per member, rounded to about 11 m, deleted after a few minutes; no history. Other members see only a distance band. |
| Push token, app version, language | When notifications are allowed | Optional | Until sign-out or the token changes |
| Reports, blocks, follows, volunteer enquiries | When you use them | Optional | Until the account is deleted |
| Photos and videos | Posting an activity recap: only the files the member picks from their library (photos are resized and sent as JPEG) | Optional | Until the member removes the recap or deletes the account |
| Trip payment receipts | Reporting a payment for a trip booking: amount, how it was paid, the transaction ID, the phone it was paid from (optional) and a receipt photo the member picks (optional). Private: only the member and the team who verify payments can open the photo. The app takes no payment itself. | Only to report a payment | Kept with the booking's payment records |

Not collected by the app: contacts, other files, the photo library as a whole
(only the photos and videos a member picks for a recap or as a receipt), microphone, health, card or bank details, browsing history, advertising IDs,
crash or analytics SDKs. No tracking and no ads.

The camera is used only by the check-in scanner (organisers and staff at the
door): it reads a pass's QR code on the phone. No photo or video is taken, kept
or sent; only the code read is checked with the server, and each check is logged
against the pass as on the website. It is not "collected" camera data for the
Apple or Google forms, but say in the review notes what the camera is for.

### Apple: App Privacy ("nutrition label")

- **Data used to track you:** none.
- **Data linked to you** (purpose: App Functionality only):
  - Contact info: name, email address, phone number.
  - Location: precise location.
  - User content: emails or text messages (chats), photos or videos (recaps, payment receipts), other user content.
  - Purchases: purchase history (trip payment receipts the member reports).
  - Identifiers: user ID.
  - Other data: date of birth.
- **Data not linked to you:** none.

These match `ios.privacyManifests` in `app.config.ts` (including
`PhotosorVideos`, added with recap posting, and `PurchaseHistory`, added with trip receipts). Apple counts some
identifiers differently, so the owner may decide the push token is a device ID.
If so, add `DeviceID` to the manifest and to the label.

### Google Play: Data safety

- **Collected:** personal info (name, email, phone, user IDs, other info: date of
  birth); location (precise, optional); messages (other in-app messages); photos
  and videos (optional, only those picked for a recap or as a receipt); financial
  info: purchase history (trip payment receipts the member reports); app
  info (none); device or other IDs (the push token, for notifications).
- **Shared with third parties:** no. Push messages go through Apple and Google
  push services, which work as service providers, and Play does not count that as
  sharing.
- **Processed only on the device:** no. Everything above is sent to Enhakkore's
  server.
- **Encrypted in transit:** yes (HTTPS only).
- **Members can ask for deletion:** yes, in the app and at
  https://theenhakkore.com/account/delete.
- **Purpose:** app functionality and account management. Nothing is used for
  advertising or analytics.

---

## 5. Age rating and content (Owner fills in the questionnaires)

The facts to answer with:
- Accounts need age **13 or older**, checked at sign-up (`MINIMUM_AGE` in
  `packages/shared`). Under-18 accounts follow the stricter rules already on the
  server (for example, the age rules in Nearby).
- There is **user-generated content and chat between members**. Members can
  report messages and members, block, and the team moderates. The server
  auto-removes sexual content in community and group chats.
- **Location sharing:** Nearby shows other members only an approximate distance,
  and only to people who could also see you.
- **Predictions:** opinion and analysis about football matches. The app has no
  betting, odds, bookmakers, stakes or booking codes, and shows the notice
  "18+. Predictions are the team's opinion, never a guarantee. Enhakkore does
  not take bets." Answer "No" to real-money gambling and to simulated gambling.
  Mention the predictions honestly where the questionnaire asks about
  gambling-related themes.
- **No** violence, sexual content, drugs, horror or in-app purchases created by
  Enhakkore.

---

## 6. Notes for the reviewers (paste into App Store Connect / Play Console)

> Enhakkore is a community, travel and impact app. It shares accounts with
> https://theenhakkore.com.
>
> Sign in with the reviewer account given in the sign-in fields of this
> submission.
>
> - Nearby is off until the member agrees. It uses location only while the app
>   is open, and never in the background. Other members see only a distance
>   band, never a position.
> - Predictions are the team's football opinions with analysis and results.
>   There is no betting, no odds, no links to bookmakers, and nothing to buy.
> - Donations (Impact): on iPhone, Donate opens our website in Safari. On
>   Android, the app shows the bank and mobile-money accounts of WSC (our
>   community programme). Nothing is charged through the app.
> - Members can report and block from chats and Nearby. Account deletion is in
>   My Account → Delete account.

**Reviewer account (Owner):** create a normal member account on the website for
the reviewers. Type its email and password only into the sign-in fields of
App Store Connect and Play Console. Never put them in chat, in the repository or
in this file.

**Trip payments in the app:** the app never takes a payment. A traveller pays
for a trip outside the app (mobile money or bank, to the team's published
accounts) and then reports it with the amount, transaction ID and an optional
receipt photo, which the team verifies by hand. Trips are services used outside
the app, so Apple's in-app purchase rule (3.1.1) does not apply (3.1.3(e)
"Goods and services outside of the app"), and Google Play Billing is not
required for physical services. Mention this in the review notes.

**Camera (check-in scanner):** only members who organise an activity, event or
trip with check-in switched on (or are on its team) see anything to scan; the
camera opens only after they tap "Scan with camera". For the reviewer to see it
working, the reviewer account needs a listing with QR check-in and at least one
pass; otherwise the screen explains that there is nothing to scan.

**Owner check before iOS review:** Apple treats donations to non-profits under
guideline 3.2.1(vi) and 3.2.2. Confirm that WSC's registration status matches how
the app handles giving (the website on iPhone). If WSC is a registered non-profit,
Apple may allow more. On Google Play, confirm that showing donation accounts fits
the current Payments policy for your organisation.

---

## 7. Still needed before the first submission (Owner)

1. Apple Developer Program membership and a Google Play Console account in
   Enhakkore's name.
2. Signing: Android uses Play App Signing with an upload key kept in GitHub
   secrets; the "Android Play bundle" workflow builds the signed `.aab`. Setup:
   `PLAY_SIGNING.md`. The Android preview build from GitHub is for testing, not
   for the store. iOS signing is still to be set up.
3. Firebase file for Android push, and the Apple push key (see `PUSH_SETUP.md`).
4. Screenshots (section 3), the reviewer account (section 6) and the content
   rating questionnaires (section 5).
5. Decide how the native app replaces the Capacitor app, which uses the same
   app ID `com.enhakkore.app`. See risk R3 in `IMPLEMENTATION_PLAN.md`.

Universal links stay off until the owner sets `APPLE_TEAM_ID` and
`ANDROID_SHA256_CERT_FINGERPRINTS`.
