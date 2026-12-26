# Real-device checklist

**Purpose:** these are checks that automated tests in this repository cannot prove: real phones, real screen readers and real browsers. Each line is a pass or fail that a person ticks on a real device. Nothing here has been run yet. Every box is empty until someone does it.

**Where to test:** the development build only (Android test APK / iOS development build, and the development website). **Do not use production accounts or production data.** Make fresh test accounts with an inbox you can read.

**Record for each run:** the device and model, OS version, browser and version, app build number, tester, date, and pass/fail per line. Attach a screenshot or screen recording for every fail.

## Devices to cover

| Device | Minimum | Screen reader | Browser |
|--------|---------|---------------|---------|
| Android phone (a mid-range model common in Tanzania, e.g. Samsung A-series or Tecno) | Android 12+ | TalkBack | Chrome, Firefox |
| iPhone | iOS 17+ | VoiceOver | Safari, Firefox |
| Desktop or laptop | — | — | Safari (Mac), Firefox, Chrome |

Also try at least one run on a slow or unreliable connection (for example 3G, or switching data off and on).

---

## 1. Email confirmation (owner decision 2B)

Use a **new** account that has not confirmed its email.

- [ ] Browsing Explore, trips, events and communities works without confirming.
- [ ] Ordinary chat (send a direct message and a group message) works without confirming.
- [ ] A **free** event ticket can be booked without confirming.
- [ ] Applying for a trip opens the "Confirm your email" sheet **over the same screen**. The screen does not navigate away, and the trip form keeps what was typed.
- [ ] The sheet shows the account's email address, and a 6-digit code arrives in that inbox.
- [ ] Typing a wrong code shows a clear message, and the field stays ready for another try.
- [ ] Typing the right code closes the sheet and the original action goes ahead by itself (no second tap needed).
- [ ] After confirming, a second gated action (for example a vote) does **not** ask again.
- [ ] "Send a new code" works, and a second press straight away explains the one-minute wait.
- [ ] Closing the sheet without a code leaves the member on the same screen with nothing submitted.
- [ ] Each gated action asks for confirmation on an unconfirmed account. Tick each one:
  - [ ] trip application
  - [ ] booking
  - [ ] receipt upload / mobile-money payment
  - [ ] paid event ticket
  - [ ] room, table, venue or place reservation
  - [ ] organiser application
  - [ ] publishing from Host & Organise
  - [ ] creating a tournament
  - [ ] esports organiser application
  - [ ] voting
- [ ] An **existing** account created before this change is asked only when it first tries one of the actions above, and not at sign-in.
- [ ] With **TalkBack** and **VoiceOver**, the sheet is announced as a dialog, the code field has a spoken label, and focus moves into the sheet when it opens and back to the screen when it closes.

## 2. Account deletion

- [ ] Account deletion works for an **unconfirmed** account (it is not gated).
- [ ] With two-step sign-in on, deletion asks for the authenticator code. A wrong code is refused; the right code deletes.
- [ ] After deletion, signing in again with the same email and password fails.
- [ ] Payment and booking records are still visible to staff in the admin area after the member's deletion (records are kept, personal details removed).
- [ ] With **TalkBack** and **VoiceOver**, the password field, the confirmation step and the final button are read clearly, and the irreversible warning is read before the button.

## 3. Moderation and held posts

The word filter stays **OFF**, per the owner's decision. These checks use only the review flows that already exist. Do not switch the filter on in any shared environment.

- [ ] A held post shows the sender the "waiting for a moderator" notice in English and in Swahili (switch the app language).
- [ ] Account → Held posts lists each held post with the right status label: Waiting for review, Published, Not published, Withdrawn.
- [ ] Withdrawing a held post shows the confirmation, and the post never appears publicly.
- [ ] A moderator approving a post makes it appear in place, and the author's status changes to Published.
- [ ] A moderator rejecting a post shows the author the "not published" explanation.
- [ ] Reporting a message or member from the chat action sheet reaches the admin safety queue.
- [ ] With **TalkBack** and **VoiceOver**, each held post is read as one item with its status, and the Withdraw button has a spoken label.

## 4. Gaming: search and navigation

- [ ] Gaming search finds a game, community and tournament by part of its name.
- [ ] The clear (×) button in the gaming search box empties the search. With TalkBack and VoiceOver it is read as "Clear".
- [ ] Opening a game hub, then a community, then pressing Back returns step by step to the previous screen, not to Home.
- [ ] The Android system Back button and the iPhone swipe-back gesture behave the same way.
- [ ] Tournament creation is reachable and gated by email confirmation (see section 1).
- [ ] Results still show after switching to Swahili, and long names do not overflow on a small phone.

## 5. Screen readers across the app (quick pass)

- [ ] **TalkBack (Android):** every tab in the bottom bar is announced with its name and selected state.
- [ ] **VoiceOver (iPhone):** the same for every tab.
- [ ] All icon-only buttons (close, back, share, heart/wishlist, clear) have spoken labels.
- [ ] With the largest system text size, no button text is cut off on the six main tabs.

## 6. Browsers (website)

Run these on **Safari (iPhone and Mac)** and **Firefox (Android and desktop)**:

- [ ] Sign in, sign out and "stay signed in" work.
- [ ] The email confirmation sheet opens over the action screen, takes the code (iPhone Safari offers the code from Mail/Messages autofill), and the action completes.
- [ ] The "Confirm it's you" password sheet still works for sensitive team changes.
- [ ] The Stories link on the home page goes to Community → Stories, and an old `/stories` link redirects there.
- [ ] Dropdowns (the modern Select) open, can be used with the keyboard on desktop, and are read as a combo box by VoiceOver on Mac.
- [ ] Account deletion completes.
- [ ] Nothing scrolls sideways on a phone-width window.

## 7. iPhone status bar (follow-up from the iOS simulator check)

The iOS simulator check on 22 December 2026 found the phone's clock **dark on a dark page** when the app's own theme is dark and the phone itself is in light mode (see the final handover report).

- [ ] On an iPhone set to **Light** mode, choose the app's **Dark** theme: the clock, battery and signal must be **light** and readable.
- [ ] Same with the Raspberry theme, in dark.
- [ ] On an iPhone set to **Dark** mode with the app's **Light** theme: the clock must be **dark** and readable.
- [ ] The same three checks on an Android phone (expected to pass already; the Android emulator check covers it).

---

## Sign-off

| Section | Android | iPhone | Safari | Firefox | Tester / date |
|---------|---------|--------|--------|---------|---------------|
| 1. Email confirmation | | | | | |
| 2. Account deletion | | | | | |
| 3. Moderation and held posts | | | — | — | |
| 4. Gaming search and navigation | | | — | — | |
| 5. Screen readers | | | — | — | |
| 6. Browsers | — | — | | | |
| 7. iPhone status bar | | | — | — | |

A release obligation is complete only when its row is ticked on a real device, with the evidence attached.
