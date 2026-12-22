#!/usr/bin/env bash
# Runs inside the emulator step of .github/workflows/android-check.yml: installs
# the app, drives it with Maestro, and keeps the evidence in ./android-check.
set -u
OUT="$PWD/android-check"
FLOW="$PWD/apps/native/e2e/emulator/photo-check.yaml"
mkdir -p "$OUT"
# A freshly booted emulator with software graphics can stall its own home screen
# and show "Pixel Launcher isn't responding" on top of the app. Turn those system
# dialogs off (Android then closes a stalled app instead of asking), close any
# dialog already showing, and give the system a moment to settle.
adb shell settings put global hide_error_dialogs 1 || true
adb shell am broadcast -a android.intent.action.CLOSE_SYSTEM_DIALOGS > /dev/null 2>&1 || true
sleep 20
adb install -r apps/native/android/app/build/outputs/apk/release/app-release.apk
adb logcat -G 16M || true
adb logcat -c || true
# Kept as it happens: the phone's own log holds only the last few seconds while Maestro works.
adb logcat -v time -s CLOCK:I > "$OUT/clock-log.txt" 2>&1 &
CLOCK_LOG=$!
# What Android says about the app's clock and signs, each time it changes:
# LIGHT_STATUS_BARS means dark signs, for a light page.
(
  last=""
  while true; do
    now=$(adb shell dumpsys window windows 2>/dev/null | tr -d '\r' | awk '/Window #/{app=/com.enhakkore.app\/.*MainActivity/ && !/Splash/} app' \
      | grep -oE "LIGHT_STATUS_BARS|LIGHT_NAVIGATION_BARS|LIGHT_STATUS_BAR|LIGHT_NAVIGATION_BAR" | sort -u | tr '\n' ' ')
    [ "$now" = "$last" ] || { echo "$(date +%T) ${now:-none}"; last=$now; }
    sleep 1
  done
) > "$OUT/clock.txt" 2>&1 &
WATCH=$!
# takeScreenshot writes where Maestro runs, so run it from the evidence folder.
(cd "$OUT" && maestro test "$FLOW")
status=$?
# The colour themes: chosen in the app, then switched off by an administrator.
# Run even if the photo check stopped, so one failure never hides the other.
HERE="$PWD/apps/native/e2e/emulator"
(cd "$OUT" && maestro test "$HERE/theme-check.yaml") \
  && bash "$HERE/switch-theme.sh" raspberry false \
  && (cd "$OUT" && maestro test "$HERE/theme-off-check.yaml")
theme=$?
echo "photo check: $status, theme check: $theme" | tee "$OUT/results.txt"
[ "$status" -ne 0 ] || status=$theme
kill "$WATCH" "$CLOCK_LOG" 2>/dev/null || true
adb shell dumpsys window windows > "$OUT/windows.txt" 2>&1 || true
echo "===== clock and signs ====="; cat "$OUT/clock.txt"
grep -A6 "Window #.*com.enhakkore.app" "$OUT/windows.txt" | cut -c1-600 | head -20
echo "===== end clock and signs ====="
echo "$status" > "$OUT/maestro-exit.txt"
adb exec-out screencap -p > "$OUT/99-last-screen.png" || true
adb logcat -d > "$OUT/logcat.txt" || true
head -300 "$OUT/clock-log.txt" || true
exit "$status"
