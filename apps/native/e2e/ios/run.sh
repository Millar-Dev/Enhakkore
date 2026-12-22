#!/usr/bin/env bash
# Runs on the Mac of .github/workflows/ios-check.yml, with an iPhone simulator started and
# the app built: installs it, drives it with Maestro, keeps the evidence in ./ios-check.
# Usage: run.sh <simulator id> <Enhakkore.app>
set -u
PHONE=$1 APP=$2
OUT="$PWD/ios-check"
HERE="$PWD/apps/native/e2e"
mkdir -p "$OUT"
appearance() { xcrun simctl ui "$PHONE" appearance "$1"; sleep 3; }
# takeScreenshot writes where Maestro runs, so run it from the evidence folder.
flow() { (cd "$OUT" && maestro --device "$PHONE" test "$HERE/ios/$1.yaml"); }

appearance light
xcrun simctl status_bar "$PHONE" override --time 9:41 --batteryState charged --batteryLevel 100 --cellularBars 4 --wifiBars 3
# Links like enhakkore://… open the app without iPhone asking first.
xcrun simctl spawn "$PHONE" defaults write com.apple.launchservices.schemeapproval \
  "com.apple.CoreSimulator.CoreSimulatorBridge-->enhakkore" -string com.enhakkore.app
xcrun simctl install "$PHONE" "$APP"
xcrun simctl spawn "$PHONE" log stream --level error --style compact --predicate 'process == "Enhakkore"' > "$OUT/phone.log" 2>&1 &
LOG=$!

results=""
step() { local name=$1; shift; if "$@"; then results+="ok   $name"$'\n'; else results+="FAIL $name"$'\n'; return 1; fi; }
status=0
if step "sign in" flow sign-in; then
  step "six tabs" flow tabs || status=1
  if step "default, light, dark, restart" flow theme-check; then
    step "System, phone in light" flow system-light || status=1
    appearance dark
    step "System, phone in dark" flow system-dark || status=1
    appearance light
  else status=1; fi
  step "administrator switches Raspberry Pink off" bash "$HERE/emulator/switch-theme.sh" raspberry false \
    && step "app moves to Monochrome" flow theme-off || status=1
else status=1; fi
xcrun simctl io "$PHONE" screenshot "$OUT/99-last-screen.png" > /dev/null 2>&1 || true
kill "$LOG" 2> /dev/null || true

# This Maestro keeps its pictures in its own folder; older ones wrote them here.
find "$HOME/.maestro/tests" -path "*takeScreenshot*" -name "*.png" -exec cp {} "$OUT/" \; 2>/dev/null
echo "===== clock ====="
(cd "$OUT" && python3 "$HERE/clock-readable.py" 20-theme-default.png light 21-monochrome-dark.png dark \
  22-raspberry-light.png light 23-raspberry-dark.png dark 25-system-light.png light 26-system-dark.png dark 28-theme-gone.png light) \
  && results+="ok   clock can be read"$'\n' || { results+="FAIL clock can be read"$'\n'; status=1; }
echo "===== results ====="; printf '%s' "$results" | tee "$OUT/results.txt"
echo "===== end results ====="
echo "$status" > "$OUT/maestro-exit.txt"
grep -viE "nw_|CFNetwork|boringssl" "$OUT/phone.log" | tail -40 | cut -c1-300
exit "$status"
