# Enhakkore for iPhone and Android

The phone apps show the live website (www.theenhakkore.com) inside a native
shell made with Capacitor. Every change to the website appears in the apps at
once, with no store update. The shell adds what a website cannot do:

| Feature | How |
|---|---|
| Nearby with the app closed | Background location watcher (only while Nearby is on and agreed to); sends at most once a minute, after moving ~150 m |
| Notifications with the app closed | iPhone: Apple Push (APNs). Android: Firebase Cloud Messaging |
| Tap a notification → the right page | The notification carries the page link |
| Face ID / fingerprint lock | Optional, in Settings → This phone |
| Share sheet | Every Share button uses the phone's share sheet |
| Directions | Opens Apple Maps (iPhone) or Google Maps (Android) |
| Haptics | Light tap on the bottom tabs |
| Android back button | Goes back a page |
| Offline screen | Pink "No internet connection" page with Try again |

Nothing here runs in a normal browser: the website checks it is inside the app first.

## What you need (once)

1. **Apple Developer Program** ($99/year) and **Google Play Console** ($25 once).
2. **A Mac with Xcode**, or a cloud build service such as Codemagic or Ionic Appflow, for the iPhone build.
   Android Studio (any computer) for the Android build.
3. **App ID**: `com.enhakkore.app` (in `capacitor.config.json`). Change it before the first
   upload if you want a different one; it cannot change after publishing.

## Notifications setup

**iPhone (Apple Push):**
1. developer.apple.com → Certificates, IDs & Profiles → Identifiers → `com.enhakkore.app` → tick **Push Notifications**.
2. Keys → **+** → tick **Apple Push Notifications service (APNs)** → download the `.p8` file (only downloadable once).
3. In Render (the API) → Environment, add:
   - `APNS_KEY` = the contents of the .p8 file
   - `APNS_KEY_ID` = the key ID shown next to the key
   - `APNS_TEAM_ID` = your team ID (top right of the developer site)
   - `APNS_BUNDLE_ID` = `com.enhakkore.app`
   - `APNS_SANDBOX` = `true` only while testing builds run from Xcode; remove it for TestFlight / App Store.
4. In Xcode → App target → Signing & Capabilities → **+ Capability** → Push Notifications, and
   Background Modes (tick Location updates and Remote notifications).

**Android (Firebase):**
1. console.firebase.google.com → Add project → Add app → Android → package `com.enhakkore.app`.
2. Download `google-services.json` into `android/app/`.
3. Project settings → Service accounts → **Generate new private key**. In Render → Environment add
   `FIREBASE_SERVICE_ACCOUNT` = the whole JSON file's contents.

Never paste these keys into a chat or commit them to the repository.

## Building

```bash
cd apps/mobile
npm install
npm run sync            # copies settings into ios/ and android/, re-applies permissions
npm run open:ios        # on a Mac: opens Xcode → choose your team → Run / Archive
npm run open:android    # opens Android Studio → Run / Build → Generate Signed Bundle
```

App icons and splash screens: put a 1024×1024 icon and a 2732×2732 splash in
`resources/`, then run `npx @capacitor/assets generate`.

## Store review notes (copy into the review form)

- **Location "Always":** Enhakkore Nearby is off by default. A member turns it on, accepts the
  consent screen, and can pause or switch it off at any time (My Account → Nearby). With it on,
  the app tells the member when other members who also turned Nearby on and share interests are
  close. Exact locations are never shown to anyone, only a distance band. Members under 18 are
  never matched with adults.
- **Google Play background location declaration:** same text, plus a short screen recording of
  turning Nearby on in My Account → Nearby and the system permission prompt.
- **Account deletion:** My Account → Profile & settings → Delete my account.
- **Demo account for the reviewer:** create a normal member account for them; do not share an admin login.
- **Predictions:** shows football tips and results only. No money is taken, no bets are placed in
  the app. Expect a 17+ age rating.

## Privacy answers (App Store "App Privacy" / Play "Data safety")

Collected and linked to the account: name, email, username, photos the member uploads, messages,
approximate and precise location (Nearby only, when on; kept briefly to match, never shown),
date of birth (age protections), device push token. Used for app functionality only. Not sold,
not used for advertising or tracking across other companies' apps. Members can delete their
account and data in the app.
