#!/usr/bin/env bash
# The test app must be another app to Android, and must not be able to reach the internet or anything private.
set -eu
apk="$1"
aapt=$(ls -d "$ANDROID_HOME"/build-tools/*/aapt2 | sort -V | tail -1)
info=$("$aapt" dump badging "$apk")
echo "$info" | grep -E "^package|^application-label:|native-code"
echo "$info" | grep -q "^package: name='com.enhakkore.designtest'" || { echo "Wrong package"; exit 1; }
echo "Permissions:"
"$aapt" dump permissions "$apk" | grep "uses-permission" | tee /tmp/permissions.txt
if grep -E "INTERNET|CAMERA|LOCATION|RECORD_AUDIO|STORAGE|READ_MEDIA|POST_NOTIFICATIONS|BIOMETRIC|SYSTEM_ALERT" /tmp/permissions.txt; then echo "It asks for something it must not have"; exit 1; fi
if "$aapt" dump xmltree --file AndroidManifest.xml "$apk" | grep -q "theenhakkore.com"; then echo "It would open website links"; exit 1; fi
echo "Kept apart."
