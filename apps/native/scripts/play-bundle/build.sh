#!/usr/bin/env bash
# Builds the Google Play app bundle (.aab), signed with the upload key.
#
# Input (environment variables, never arguments, so nothing lands in a process list):
#   UPLOAD_STORE_FILE      upload keystore, outside the repository
#   UPLOAD_STORE_PASSWORD  keystore password
#   UPLOAD_KEY_ALIAS       key alias
#   UPLOAD_KEY_PASSWORD    key password
#   ANDROID_VERSION_CODE   whole number, higher than any earlier upload
#   PLAY_BUNDLE_OUT        directory (outside the repository) for the bundle and its fingerprint
#
# Prints no password and never runs with `set -x`. Refuses the public development key.
set -euo pipefail

APP_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
REPO_DIR="$(cd "$APP_DIR/../.." && pwd)"
# The development key shipped with every Expo/React Native project. Anyone has it.
DEBUG_SHA256='FA:C6:17:45:DC:09:03:78:6F:B9:ED:E6:2A:96:2B:39:9F:73:48:F0:BB:6F:89:9B:83:32:66:75:91:03:3B:9C'

missing=()
for name in UPLOAD_STORE_FILE UPLOAD_STORE_PASSWORD UPLOAD_KEY_ALIAS UPLOAD_KEY_PASSWORD ANDROID_VERSION_CODE PLAY_BUNDLE_OUT; do
  [ -n "${!name:-}" ] || missing+=("$name")
done
if [ "${#missing[@]}" -gt 0 ]; then
  echo "Not set: ${missing[*]}" >&2
  exit 1
fi
if ! [[ "$ANDROID_VERSION_CODE" =~ ^[1-9][0-9]{0,9}$ ]]; then
  echo "ANDROID_VERSION_CODE must be a whole number (got a value that is not)." >&2
  exit 1
fi
if [ ! -s "$UPLOAD_STORE_FILE" ]; then
  echo "The upload keystore file is missing or empty." >&2
  exit 1
fi
store_real="$(realpath "$UPLOAD_STORE_FILE")"
out_real="$(mkdir -p "$PLAY_BUNDLE_OUT" && realpath "$PLAY_BUNDLE_OUT")"
for path in "$store_real" "$out_real"; do
  case "$path/" in "$REPO_DIR"/*) echo "The keystore and the output folder must be outside the repository." >&2; exit 1 ;; esac
done

# The certificate fingerprint is public; the password is read from the environment by keytool itself.
if ! listing="$(keytool -list -v -keystore "$store_real" -storepass:env UPLOAD_STORE_PASSWORD -alias "$UPLOAD_KEY_ALIAS" 2>&1)"; then
  echo "The upload keystore could not be opened with the given password and alias." >&2
  exit 1
fi
upload_sha256="$(printf '%s\n' "$listing" | sed -n 's/^[[:space:]]*SHA256:[[:space:]]*//p' | head -n 1)"
unset listing
if [ -z "$upload_sha256" ]; then
  echo "No SHA-256 certificate fingerprint found for that alias." >&2
  exit 1
fi
if [ "$upload_sha256" = "$DEBUG_SHA256" ]; then
  echo "This is the public development key. Use the private upload key." >&2
  exit 1
fi
echo "Upload certificate SHA-256: $upload_sha256"
printf '%s\n' "$upload_sha256" > "$out_real/expected-sha256.txt"

cd "$APP_DIR"
echo "Generating the Android project (version code $ANDROID_VERSION_CODE)"
CI=1 ANDROID_VERSION_CODE="$ANDROID_VERSION_CODE" npx expo prebuild --platform android --no-install

cd "$APP_DIR/android"
# Gradle reads ORG_GRADLE_PROJECT_* as project properties: nothing is written to gradle.properties.
ORG_GRADLE_PROJECT_ENHAKKORE_UPLOAD_STORE_FILE="$store_real" \
ORG_GRADLE_PROJECT_ENHAKKORE_UPLOAD_STORE_PASSWORD="$UPLOAD_STORE_PASSWORD" \
ORG_GRADLE_PROJECT_ENHAKKORE_UPLOAD_KEY_ALIAS="$UPLOAD_KEY_ALIAS" \
ORG_GRADLE_PROJECT_ENHAKKORE_UPLOAD_KEY_PASSWORD="$UPLOAD_KEY_PASSWORD" \
ORG_GRADLE_PROJECT_ENHAKKORE_REQUIRE_UPLOAD_SIGNING=true \
  ./gradlew bundleRelease --no-daemon

bundle="app/build/outputs/bundle/release/app-release.aab"
[ -s "$bundle" ] || { echo "The build finished without an app bundle." >&2; exit 1; }
cp "$bundle" "$out_real/enhakkore-$ANDROID_VERSION_CODE.aab"
echo "Bundle: $out_real/enhakkore-$ANDROID_VERSION_CODE.aab"
