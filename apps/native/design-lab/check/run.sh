#!/usr/bin/env bash
# Runs inside the emulator step of .github/workflows/android-test-app.yml.
# Changes the phone's own light/dark setting, chooses a theme in the app, closes
# and reopens it, and measures the colour really on the screen each time.
set -u
python3 -c "import PIL" 2>/dev/null || python3 -m pip install --quiet --user --break-system-packages pillow
HERE="$(cd "$(dirname "$0")" && pwd)"
OUT="$PWD/test-app-check"
APP=com.enhakkore.designtest
mkdir -p "$OUT"
adb shell settings put global hide_error_dialogs 1 || true
adb shell am broadcast -a android.intent.action.CLOSE_SYSTEM_DIALOGS > /dev/null 2>&1 || true
sleep 15
adb install -r "$1" || exit 1
adb logcat -c || true
failed=0
phone() { adb shell cmd uimode night "$([ "$1" = dark ] && echo yes || echo no)" > /dev/null; sleep 3; }
flow() { local f="$1"; shift; (cd "$OUT" && maestro test "$@" "$HERE/$f.yaml") || { echo "FAIL flow $f $*"; failed=1; }; }
restart() { adb shell am force-stop $APP; flow open; }
# shows <light|dark> <picture name> <what it proves>
shows() {
  adb exec-out screencap -p > "$OUT/$2.png"
  python3 "$HERE/ground.py" "$OUT/$2.png" "$1" "$3" | tee -a "$OUT/results.txt"
  [ "${PIPESTATUS[0]}" = 0 ] || failed=1
}

phone light; restart;            shows light 01-first-open-light-phone  "first open on a light phone: System, so light"
phone dark;                      shows dark  02-system-phone-turns-dark "the phone turns dark while the app is open: it follows"
flow pick -e WHICH=light;        shows light 03-light-on-dark-phone     "Light chosen on a dark phone: applies at once"
restart;                         shows light 04-light-after-restart     "closed and reopened: still Light"
flow pick -e WHICH=system;       shows dark  05-back-to-system          "System again: follows the dark phone"
restart;                         shows dark  06-system-after-restart    "closed and reopened: still System"
phone light; flow pick -e WHICH=dark; shows dark 07-dark-on-light-phone "Dark chosen on a light phone: applies at once"
restart;                         shows dark  08-dark-after-restart      "closed and reopened: still Dark"
flow parts -e NAME=dark; flow fields -e NAME=dark
restart; flow pick -e WHICH=light
flow parts -e NAME=light
python3 "$HERE/touch.py" "$OUT" sheet || failed=1
flow fields -e NAME=light
flow hold; python3 "$HERE/touch.py" "$OUT" hold || failed=1

adb shell pidof $APP > /dev/null && echo "ok    the app is still running at the end" | tee -a "$OUT/results.txt" || { echo "FAIL  the app is not running at the end" | tee -a "$OUT/results.txt"; failed=1; }
adb logcat -d > "$OUT/logcat.txt" || true
if grep -E "FATAL EXCEPTION|ReactNativeJS.*(Error|error)" "$OUT/logcat.txt" | grep -v "Maestro\|dev.mobile" | grep .; then echo "FAIL  errors in the phone log" | tee -a "$OUT/results.txt"; failed=1; else echo "ok    no crash or JavaScript error in the phone log" | tee -a "$OUT/results.txt"; fi
echo $failed > "$OUT/maestro-exit.txt"
echo "==== results ===="; cat "$OUT/results.txt"
exit $failed
