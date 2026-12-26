#!/usr/bin/env bash
# switch-theme.sh <theme> <true|false>: an administrator's switch, on the throwaway API
# of .github/workflows/android-check.yml and ios-check.yml. No token or code is printed.
#
# Control-centre areas need two-step sign-in (Repair 4 Part C). The first run turns it on
# for the throwaway owner account (a fresh sign-in counts as recent, as the API asks) and
# keeps the authenticator secret in a job-local file, so a later run can sign in with a code.
set -eu
API="${CHECK_API:-http://localhost:4000/api}"
SECRET_FILE="${CHECK_TOTP_FILE:-${TMPDIR:-/tmp}/check-owner-totp}"
field() { python3 -c 'import json,sys; print(json.load(sys.stdin)[sys.argv[1]])' "$1"; }
# The current 6-digit code for a base32 secret (RFC 6238: SHA-1, 30-second steps).
code_for() {
  python3 -c '
import base64, hashlib, hmac, struct, sys, time
s = sys.argv[1].upper(); key = base64.b32decode(s + "=" * (-len(s) % 8))
h = hmac.new(key, struct.pack(">Q", int(time.time()) // 30), hashlib.sha1).digest()
o = h[-1] & 15
print("%06d" % ((struct.unpack(">I", h[o:o + 4])[0] & 0x7fffffff) % 1000000))' "$1"
}
login() {
  local reply
  reply=$(python3 -c 'import json,os,sys; d={"email": os.environ["OWNER_EMAIL"], "password": os.environ["OWNER_PASSWORD"]}
if len(sys.argv) > 1: d["code"] = sys.argv[1]
print(json.dumps(d))' "$@" | curl -sf -X POST "$API/auth/login" -H 'content-type: application/json' -d @-) || return 1
  printf '%s' "$reply" | field token
}

if [ -s "$SECRET_FILE" ]; then
  # Two-step sign-in is already on. A code is accepted once, so after a refusal wait for the next one.
  token=$(login "$(code_for "$(cat "$SECRET_FILE")")") \
    || { sleep 31; token=$(login "$(code_for "$(cat "$SECRET_FILE")")"); }
else
  token=$(login)
  secret=$(curl -sf -X POST "$API/auth/2fa/setup" -H "authorization: Bearer $token" | field secret)
  (umask 077; printf '%s' "$secret" > "$SECRET_FILE")
  curl -sf -X POST "$API/auth/2fa/enable" -H "authorization: Bearer $token" -H 'content-type: application/json' \
    -d "{\"code\":\"$(code_for "$secret")\"}" > /dev/null
  echo "Two-step sign-in turned on for the throwaway owner account"
fi

version=$(curl -sf "$API/cc/themes" -H "authorization: Bearer $token" | field version)
moved=$(curl -sf -X PUT "$API/cc/themes/$1" -H "authorization: Bearer $token" -H 'content-type: application/json' \
  -d "{\"enabled\":$2,\"version\":$version}" | field moved)
echo "Theme $1 enabled=$2, members moved: $moved"
echo "The API now offers: $(curl -sf "$API/public/themes")"
