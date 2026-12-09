# Phone notifications — owner setup

The phone app (apps/native) and the server are ready. Notifications start
working once the owner adds the settings below. Nothing here is typed into a
chat or committed to the repository: each value goes only into the place named.

The Capacitor app (apps/mobile) uses the same app ID, `com.enhakkore.app`, so
**if you already set these up for it, they work for the new app too**: only
step A3 below is new.

## A. Android (Firebase)

1. https://console.firebase.google.com → Add project (or open the existing
   Enhakkore project) → Add app → Android → package name `com.enhakkore.app`.
2. **Server key** — Project settings → Service accounts → *Generate new
   private key*. In Render → the API service → Environment, add
   `FIREBASE_SERVICE_ACCOUNT` = the whole JSON file's contents. Then delete the
   downloaded file from your computer.
3. **App file for the build** — Project settings → General → your Android app
   → download `google-services.json`. In GitHub → the repository → Settings →
   Secrets and variables → Actions → *New repository secret*:
   name `GOOGLE_SERVICES_JSON`, value = the whole file's contents.
   The Android preview build picks it up automatically from the next build.

## B. iPhone (Apple Push) — when the Apple developer account is ready

1. developer.apple.com → Certificates, IDs & Profiles → Identifiers →
   `com.enhakkore.app` → tick **Push Notifications**.
2. Keys → + → **Apple Push Notifications service (APNs)** → download the
   `.p8` file (it can only be downloaded once).
3. In Render → Environment add `APNS_KEY` (the .p8 file's contents),
   `APNS_KEY_ID`, `APNS_TEAM_ID`, `APNS_BUNDLE_ID` = `com.enhakkore.app`.

## What the app does

- Never asks at first launch. It asks only when the member turns
  notifications on: the card in Chats ("Get notified about new messages") or
  My Account → Notifications → *Notifications on this phone*.
- Registers the phone with `POST /me/devices`; removes it on sign-out and when
  switched off. Account deletion removes all of a member's phones.
- Tapping a notification opens the screen it is about (or the website page in
  the in-app browser until that screen exists) and marks it read.
- The app icon's number shows the real unread count.
- Without the Firebase file, the Android app works normally and says
  notifications are not available yet; nothing else changes.

## Checking it works

After A2 and A3: install the newest preview build, turn on notifications in
Chats, then send yourself a message from another account on the website. The
phone should show it within a few seconds, and tapping it opens the chat.
