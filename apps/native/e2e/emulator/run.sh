#!/usr/bin/env bash
# Runs inside the emulator step of .github/workflows/android-check.yml: installs
# the app, drives it with Maestro, and keeps the evidence in ./android-check.
set -u
OUT="$PWD/android-check"
FLOW="$PWD/apps/native/e2e/emulator/photo-check.yaml"
mkdir -p "$OUT"
adb install -r apps/native/android/app/build/outputs/apk/release/app-release.apk
adb logcat -c || true
# takeScreenshot writes where Maestro runs, so run it from the evidence folder.
(cd "$OUT" && maestro test "$FLOW")
status=$?
echo "$status" > "$OUT/maestro-exit.txt"
adb exec-out screencap -p > "$OUT/99-last-screen.png" || true
adb logcat -d > "$OUT/logcat.txt" || true
exit "$status"
