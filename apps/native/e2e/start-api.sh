#!/usr/bin/env bash
# Starts the throwaway API the phone checks talk to, with one test-only member. Linux and Mac.
# SQLite, the same starter content as a fresh install; the database lives only in the job.
# Run from the repository root. Needs OWNER_EMAIL and OWNER_PASSWORD. No token is printed.
set -euo pipefail
LOG="${API_LOG:-/tmp/android-check-api.log}"
export DATABASE_URL="${DATABASE_URL:-file:/tmp/app-check.db}" NODE_ENV=development SEED_DEMO_DATA=true PAYMENT_PROVIDER=mock PORT=4000
API=http://localhost:4000/api
cd apps/api
npm run db:generate
npx prisma db push --skip-generate --accept-data-loss
npx tsx prisma/seed.ts
npx tsx prisma/bootstrap.ts
# The starter trip has a fixed date (December 2026). Move it ahead, so Travel always has a trip to show.
npx prisma db execute --stdin --schema prisma/schema.prisma <<'SQL'
WITH move AS (SELECT CAST(strftime('%s', 'now', '+30 days') AS INTEGER) * 1000 - MIN(startDate) AS ms FROM TripDate)
UPDATE TripDate SET startDate = startDate + (SELECT ms FROM move), endDate = endDate + (SELECT ms FROM move);
SQL
detach=""; command -v setsid > /dev/null && detach=setsid
$detach nohup npx tsx src/server.ts > "$LOG" 2>&1 < /dev/null &
for _ in $(seq 1 90); do curl -sf "$API/health" > /dev/null && break; sleep 1; done
curl -sf -o /dev/null -w 'API health %{http_code}\n' "$API/health"
# The test-only member, with interests set so sign-in skips onboarding.
reply=$(mktemp)
code=$(curl -s -o "$reply" -w '%{http_code}' -X POST "$API/auth/register" -H 'content-type: application/json' \
  -d '{"name":"Photo Check","email":"photo.check@example.com","password":"photo-check-123","acceptedTerms":true,"dateOfBirth":"1995-05-05","country":"Tanzania","city":"Dar es Salaam","username":"photocheck"}')
echo "register $code"
test "$code" = 201
token=$(python3 -c 'import json,sys; print(json.load(open(sys.argv[1]))["token"])' "$reply")
rm -f "$reply"
code=$(curl -s -o /dev/null -w '%{http_code}' -X PATCH "$API/me" \
  -H "authorization: Bearer $token" -H 'content-type: application/json' -d '{"interests":["Travel","Hiking","Culture"]}')
echo "interests $code"
case "$code" in 2??) ;; *) echo "Setting the test account's interests failed"; exit 1 ;; esac
echo "Trips the app will list (title | stored photo):"
curl -s "$API/public/trips" | python3 -c 'import json,sys; d=json.load(sys.stdin); items=d if isinstance(d,list) else next((v for v in d.values() if isinstance(v,list)),[]); [print(t.get("title"),"|",t.get("heroImage")) for t in items]'
