#!/usr/bin/env bash
# switch-theme.sh <theme> <true|false>: an administrator's switch, on the throwaway API
# of .github/workflows/android-check.yml. The token is never printed.
set -eu
API="${CHECK_API:-http://localhost:4000/api}"
field() { python3 -c 'import json,sys; print(json.load(sys.stdin)[sys.argv[1]])' "$1"; }
login=$(python3 -c 'import json,os; print(json.dumps({"email": os.environ["OWNER_EMAIL"], "password": os.environ["OWNER_PASSWORD"]}))')
token=$(curl -sf -X POST "$API/auth/login" -H 'content-type: application/json' -d "$login" | field token)
version=$(curl -sf "$API/cc/themes" -H "authorization: Bearer $token" | field version)
moved=$(curl -sf -X PUT "$API/cc/themes/$1" -H "authorization: Bearer $token" -H 'content-type: application/json' \
  -d "{\"enabled\":$2,\"version\":$version}" | field moved)
echo "Theme $1 enabled=$2, members moved: $moved"
echo "The API now offers: $(curl -sf "$API/public/themes")"
