# Private-message encryption key: migration plan

Status: **section 2 is built and tested on the development branch only** (owner decision 3B). Nothing here has been done to production: no production key, setting, database value or deployment has been touched. Each production step in section 4 needs the owner's separate, explicit approval.

**Release warning.** Once this code is deployed, the production API **refuses to start** unless `MESSAGE_KEYS` is set, and (when old values exist) `MESSAGE_KEY_LEGACY_V1` and `TOTP_KEY_LEGACY` too. A merge or deployment without those settings would stop the API. `render.yaml` needs entries for these three variables (`sync: false`, values set by the owner); this session did not edit it.

### Development status (what was built and how it was checked)

| Item (section 2) | Where | Checked by |
|---|---|---|
| 1. Key ring `MESSAGE_KEYS`, first key encrypts, all decrypt | `apps/api/src/lib/crypto.ts` (`loadKeyRing`, `keyRing`) | `tests/message-keys.test.ts` |
| 2. Labelled values `v2:<id>:…`, label authenticated (AES-GCM AAD) | `crypto.ts` | same; a relabelled value is refused |
| 3. Fail closed at start-up in production | `crypto.ts` (ring check) and `apps/api/src/server.ts` (`missingLegacyKeys`) | same; errors name the problem, never a key |
| 4. Explicit legacy keys `MESSAGE_KEY_LEGACY_V1`, `TOTP_KEY_LEGACY`; production never derives from `JWT_SECRET` | `crypto.ts` | same |
| 5. Authenticator secrets on the ring (`t2:<id>:…`) | `crypto.ts`, `apps/api/src/lib/totp.ts` delegates | sign-in with a code before and after re-encryption |
| 6. Restartable re-encryption job with `--dry-run` | `apps/api/src/services/messageKeys.ts`, `apps/api/scripts/reencrypt-messages.ts` | tests (idempotent, a row changed mid-run is skipped, unreadable values counted and never rewritten); and a run of the command on a scratch development database seeded with old-format values: 7 values (6 message, 1 authenticator) moved onto the new key, same text before and after, second run changed nothing |
| 7. Tests | `apps/api/tests/message-keys.test.ts` (15 tests) | fail 15/15 on the old code, pass 15/15 on the new |

Two choices made while building, for the owner to know:
- Outside production, when `MESSAGE_KEYS` is not set, new values are still written the old way, so local and test setups keep working without new settings.
- In production, if the database cannot be asked at start-up (it may be waking up), the legacy-key check is logged and start-up continues. The key-ring check itself always runs. A value whose key is missing reads as "[This message could not be decrypted]"; nothing is rewritten at start-up.

## 1. What the code does today

`apps/api/src/lib/crypto.ts` encrypts private-message text and attachment lists (`Message.body` and `Message.attachments` on rows with `encrypted = true`) and the sealed evidence block appended to message reports (`Report.details`, the `[evidence:…]` part) with AES-256-GCM. A stored value looks like `v1:<iv>:<tag>:<ciphertext>`.

- **Key source.** It uses `MESSAGE_ENCRYPTION_KEY` (32 bytes, base64) when that is set and valid. Otherwise it derives the key from the sign-in secret: `SHA-256(JWT_SECRET + ":private-messages:v1")`.
- **Authenticator secrets** (`User.totpSecret`, in `apps/api/src/lib/totp.ts`) are encrypted with a second key that is always derived from `JWT_SECRET`.

### Risks this plan removes

1. **One secret holds three jobs.** If `JWT_SECRET` leaks, the right response is to rotate it. Today that would (a) make every stored private message and report evidence read "[This message could not be decrypted]", and (b) make every authenticator secret unreadable, so everyone with two-step sign-in is locked out.
2. **Silent fallback.** A `MESSAGE_ENCRYPTION_KEY` with a typing mistake, or one that is not 32 bytes, is ignored without a warning, and the derived key is used instead. New messages then depend on `JWT_SECRET` while the team believes they do not.
3. **No key label.** `v1:` does not say which key encrypted a value, so two keys cannot be in use at once. Without that, rotation is all-or-nothing.
4. **No backup or recovery procedure** is written down for the key. Losing it loses every private message.

## 2. Target design (code changes, development branch first)

1. **Key ring.** `MESSAGE_KEYS` holds a comma-separated list of `id:base64key` pairs, for example `k2:...,k1:...`.
   - The **first** key encrypts.
   - **Every** listed key can decrypt.
   - Ids are short labels, never secrets.
2. **Labelled values.** New values are written as `v2:<keyId>:<iv>:<tag>:<ciphertext>`. `v1:` values keep decrypting with the legacy key until they are re-encrypted (step 4).
3. **Fail closed at start-up.** In production, the API refuses to start if:
   - the key ring is missing;
   - a key is not exactly 32 bytes;
   - two keys share an id;
   - or a `v1` legacy key is needed but not configured.

   The error names the problem, never the key.
4. **Legacy key, stated explicitly.** `MESSAGE_KEY_LEGACY_V1` takes the exact key that `v1:` values were written with. That is either the old `MESSAGE_ENCRYPTION_KEY`, or the value derived from the current `JWT_SECRET`, computed once offline by the owner (section 4, step 2). After this, `JWT_SECRET` is no longer read by the encryption code.
5. **Authenticator secrets** move to the same key ring with their own label (`t2:<keyId>:...`), re-encrypted the same way. After that, `JWT_SECRET` protects sign-in tokens only.
6. **Re-encryption job.** A script (`apps/api/scripts/reencrypt-messages.ts`):
   - walks the encrypted columns in batches of 500, ordered by id;
   - re-encrypts only values not already on the current key;
   - writes each row with a conditional update (`WHERE id = ? AND body = <old value>`), so a row that changes meanwhile is skipped and picked up on the next pass.

   It can be stopped and restarted at any time. It has a `--dry-run` mode that only counts: by key id, plus any value that does not decrypt. It never prints message text, keys or ids of members.
7. **Tests.**
   - round-trip on each key;
   - old `v1` values still read;
   - a value on a removed key reads as the "could not be decrypted" placeholder, not a crash;
   - start-up refuses a bad key ring;
   - the job is idempotent and skips rows changed mid-run;
   - authenticator sign-in works before and after its re-encryption.

## 3. Key generation, storage, backup

- **Generation.** `openssl rand -base64 32` on the owner's own computer. Never generated by an AI session, never pasted into chat, email, WhatsApp, a ticket or the repository.
- **Storage.** As a secret environment variable on the API service (Render). Only the owner, plus at most one named deputy, can see or change it.
- **Backup.**
  - Two offline copies, held in different places: for example a password manager with a separate vault, and a sealed paper copy.
  - Each copy is labelled with the key id and the date.
  - A database backup is useless without the keys that were current when it was taken. Keep every retired key for as long as any backup that needs it is kept, and record which backup needs which key ids.
- **Access log.** A short written note of who saw or changed a key, and when.

## 4. Production migration steps (each needs approval)

1. **Check the current state.** The owner confirms whether `MESSAGE_ENCRYPTION_KEY` is set on the production API, and whether it is valid (32 bytes after base64 decoding).
2. **Fix the legacy key.**
   - If `MESSAGE_ENCRYPTION_KEY` was valid, its value becomes `MESSAGE_KEY_LEGACY_V1`.
   - If it was not set or not valid, the owner computes the derived key offline: `printf '%s' "$JWT_SECRET:private-messages:v1" | openssl dgst -sha256 -binary | base64`. That result becomes `MESSAGE_KEY_LEGACY_V1`.
   - Do the same for the authenticator key, with `:totp` in place of `:private-messages:v1`, as `TOTP_KEY_LEGACY`.
3. **Back up the database** (provider snapshot), and confirm it restores to a scratch database.
4. **Generate the new key** `k1`. Store it and back it up (section 3).
5. **Deploy** the key-ring code with `MESSAGE_KEYS=k1:...` and the legacy variables set. New messages are written with `k1`; old ones still read.
6. **Dry run** the re-encryption job. Expect every value to decrypt. Any count of undecryptable values stops the migration until it is explained.
7. **Run** the job, then run the dry run again and expect 0 values on the legacy key.
8. **Spot-check** in the app: an old conversation reads, and a new message sends and reads. Check a reported message as well, and sign in with an authenticator code.
9. **Retire the legacy key.** After one full backup cycle, remove `MESSAGE_KEY_LEGACY_V1` and `TOTP_KEY_LEGACY` from the service, but keep their offline copies for as long as older backups are kept.
10. **Optional, now safe:** rotate `JWT_SECRET`. This signs everyone out once and touches no stored data.

**Rollback** for steps 5–7: redeploy the previous release. Values already re-encrypted to `v2:k1` need the new code to read. So the rollback release is the key-ring code with `k1` removed from encryption but kept for decryption, not the old code. Prepare that before step 7.

## 5. Routine rotation (after the migration)

- Rotate every 12 months, or at once if a key may have been exposed. The interval is a suggestion for the owner to confirm.
- To rotate: generate `k2`, set `MESSAGE_KEYS=k2:...,k1:...`, deploy, run the job, check the dry run shows 0 values on `k1`, then remove `k1` from the service after one backup cycle. Keep its offline copy while backups need it.
- **If a key is exposed:**
  1. Rotate at once.
  2. Treat messages encrypted with the exposed key as readable by whoever has it plus database access. A key alone reveals nothing without the database.
  3. Follow the incident steps in the privacy policy.

## 6. What this does not change

- It is server-side encryption, not end-to-end. The API can still read messages for the two members, and for audited review of a reported message.
- No message, report or account is deleted or rewritten except for re-encryption of the same text.

## 7. Owner decisions needed

1. ~~Approve the code change on the development branch (section 2).~~ Approved (decision 3B) and built on the development branch; see the status table above.
2. Who, besides the owner, may hold the keys, and where the two offline copies are kept.
3. Confirm the rotation interval (12 months suggested).
4. A date for the production steps in section 4, which require a deployment and a short maintenance window for the backup check.
