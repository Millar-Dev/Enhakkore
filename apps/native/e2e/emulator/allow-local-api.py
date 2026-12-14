#!/usr/bin/env python3
"""Lets the emulator-only build reach the throwaway test API over plain HTTP.

Used by .github/workflows/android-check.yml on the generated Android project.
Phone builds (android-preview.yml) never run this and stay HTTPS-only.
"""
import re
import sys

path = sys.argv[1]
text = open(path, encoding="utf-8").read()
if "usesCleartextTraffic" in text:
    text = re.sub(r'android:usesCleartextTraffic="[^"]*"', 'android:usesCleartextTraffic="true"', text)
else:
    text = text.replace("<application ", '<application android:usesCleartextTraffic="true" ', 1)
if 'android:usesCleartextTraffic="true"' not in text:
    sys.exit("Could not allow plain HTTP in " + path)
if "networkSecurityConfig" in text:
    sys.exit("A network security config is set; it would override this. Update this script.")
open(path, "w", encoding="utf-8").write(text)
print("Plain HTTP allowed for the emulator build:", path)
