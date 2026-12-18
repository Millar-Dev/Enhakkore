#!/usr/bin/env bash
# Checks a Google Play app bundle without any secret:
#   - the signature is intact and made by the expected upload certificate
#     (never the public development key)
#   - the package name and version code are the intended ones
#   - every phone processor type is included
#
# Usage: verify.sh <bundle.aab> <expected-sha256.txt> <version code>
set -euo pipefail

bundle="$1"; expected_file="$2"; version_code="$3"
PACKAGE='com.enhakkore.app'
DEBUG_SHA256='FA:C6:17:45:DC:09:03:78:6F:B9:ED:E6:2A:96:2B:39:9F:73:48:F0:BB:6F:89:9B:83:32:66:75:91:03:3B:9C'
BUNDLETOOL_VERSION='1.17.2'
expected="$(tr -d '[:space:]' < "$expected_file")"
fail() { echo "FAILED: $*" >&2; exit 1; }

[ -s "$bundle" ] || fail "no bundle at $bundle"

# 1. Signature intact (jarsigner checks every file against the signature).
jarsigner -verify "$bundle" > "${RUNNER_TEMP:-/tmp}/jarsigner.txt" 2>&1 || { cat "${RUNNER_TEMP:-/tmp}/jarsigner.txt"; fail "signature check"; }
grep -q '^jar verified' "${RUNNER_TEMP:-/tmp}/jarsigner.txt" || { cat "${RUNNER_TEMP:-/tmp}/jarsigner.txt"; fail "signature not verified"; }
echo "Signature: intact"

# 2. Signed by the upload certificate, not the development key.
signer="$(keytool -printcert -jarfile "$bundle" | sed -n 's/^[[:space:]]*SHA256:[[:space:]]*//p' | sort -u)"
[ "$(printf '%s\n' "$signer" | wc -l)" -eq 1 ] || fail "expected exactly one signing certificate"
[ "$signer" != "$DEBUG_SHA256" ] || fail "signed with the public development key"
[ "$signer" = "$expected" ] || fail "signed by $signer, expected $expected"
echo "Signed by upload certificate SHA-256: $signer"

# 3. Package name and version code, read by Google's bundletool.
tool="${RUNNER_TEMP:-/tmp}/bundletool-$BUNDLETOOL_VERSION.jar"
[ -s "$tool" ] || curl -fsSL -o "$tool" "https://github.com/google/bundletool/releases/download/$BUNDLETOOL_VERSION/bundletool-all-$BUNDLETOOL_VERSION.jar"
package="$(java -jar "$tool" dump manifest --bundle "$bundle" --xpath /manifest/@package)"
code="$(java -jar "$tool" dump manifest --bundle "$bundle" --xpath /manifest/@android:versionCode)"
[ "$package" = "$PACKAGE" ] || fail "package is $package, expected $PACKAGE"
[ "$code" = "$version_code" ] || fail "version code is $code, expected $version_code"
echo "Package: $package"
echo "Version code: $code"

# 4. All four processor types, so every Play device gets native code.
abis="$(unzip -Z1 "$bundle" | sed -n 's#^base/lib/\([^/]*\)/.*#\1#p' | sort -u | tr '\n' ' ')"
for abi in arm64-v8a armeabi-v7a x86 x86_64; do
  case " $abis" in *" $abi "*) ;; *) fail "processor type $abi missing (found: $abis)" ;; esac
done
echo "Processor types: $abis"
echo "Size: $(du -h "$bundle" | cut -f1)"
echo "Bundle checks passed."
