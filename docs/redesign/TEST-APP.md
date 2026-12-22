# Enhakkore Test: the parts on a real Android phone

A separate, private Android app with only the redesign's shared parts and the
theme choice. It is for the team. It is not Enhakkore and never replaces it.

| | Enhakkore | Enhakkore Test |
|---|---|---|
| Android package | `com.enhakkore.app` | `com.enhakkore.designtest` |
| Starts from | expo-router | `apps/native/design-lab/index.tsx` |
| Icon | the current one | a raspberry square with the word "Test" (not a logo) |
| Internet | yes | **no permission for it at all** |
| Camera, location, notifications, photos | asks when needed | none |
| Opens website links | yes | no |
| Accounts, real content | yes | none; samples only |
| Saves | as today | the theme choice, on the phone |

Both can be installed together. Removing one does not touch the other.

## Getting it

`.github/workflows/android-test-app.yml` builds it on a branch, never on `main`,
whenever its own files change. It uses no secrets and sends nothing to a store.

1. Open the run in GitHub, Actions, "Android test app", and download `enhakkore-test-app`.
2. Open the `.apk` inside on the phone and allow installing from that source once.

It is signed with the public debug key that every new Android project has, so
Android shows an "unknown app" notice. That key is not Enhakkore's and cannot
update the real app.

The same run then tries the same file on an Android emulator (`design-lab/check/`):
it changes the phone's light and dark setting, chooses each theme, closes and
reopens the app, measures the colour on the screen each time, and uses the parts.
An emulator is not a phone: it cannot judge vibration, smoothness or how it feels in the hand.

## Checking it on a phone

Theme:

1. First open: it matches the phone's own light or dark setting.
2. Choose Dark, close the app fully, open it: still dark. The same with Light.
3. Choose System, then change the phone's setting while the app is open: it follows.
4. The clock and battery at the top can be read in both.

Parts:

5. Like, tapped quickly many times, never gets stuck and never lags.
6. Hold to delete: letting go early runs the bar back; one second deletes, with a vibration.
7. Short sheet: drag it halfway and let go; flick it away; catch it while it moves; use the phone's back button and back gesture.
8. Long list: scrolling inside does not close it.
9. Fields: the keyboard does not cover the box being typed in.
10. Scrolling from top to bottom is smooth.
11. With large text (Settings, Display) nothing is cut off.
12. With TalkBack, every control says what it is.
13. With animations removed (Settings, Accessibility), nothing slides.

Write down the phone, its Android version and anything that felt wrong.

## Building it by hand

From `apps/native`, on a computer with the Android tools, in a copy of the
repository used only for this, because it writes the `android` folder:

```
ENHAKKORE_TEST_APP=1 npx expo prebuild --platform android --no-install
cd android && ENHAKKORE_TEST_APP=1 ENTRY_FILE=design-lab/index.tsx ./gradlew assembleRelease
```

Without `ENHAKKORE_TEST_APP=1` the configuration is exactly the real app's.
