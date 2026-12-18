# Google Play signing and the Play bundle build

How the phone app (`apps/native`, package `com.enhakkore.app`) is built as a
signed Android App Bundle (`.aab`) for Google Play, and what the owner sets up
once. Nothing here uploads to Google Play: you upload the bundle yourself in
Play Console.

## How it works

```
GitHub secrets (play-upload environment)
   │  upload keystore (base64) + alias + passwords
   ▼
Android Play bundle workflow (run by hand, from main)
   1. app typecheck and tests
   2. keystore written to the runner's temp folder (outside the checkout)
   3. expo prebuild + ./gradlew bundleRelease
      (passwords reach Gradle only as environment variables)
   4. keystore deleted
   5. bundle checked: signature, signer = upload key (never the public
      development key), package name, version code, all processor types
   6. bundle attached as "enhakkore-play-bundle-<version code>" (7 days)
   ▼
You upload the .aab in Play Console
   ▼
Google re-signs it with the app signing key (Play App Signing)
   → that key's SHA-256 is the one the website publishes for app links
```

Two keys, two different jobs:

| Key | Who holds it | Used for |
|---|---|---|
| **Upload key** | You (backup) + GitHub secrets | Signing bundles you upload. Play checks it, then strips it. |
| **App signing key** | Google (Play App Signing) | Signing what phones install. Its SHA-256 goes into the website's `ANDROID_SHA256_CERT_FINGERPRINTS`. |

If the upload key is ever lost or leaked, Google can replace it (Play Console →
App integrity → request upload key reset). The app signing key stays with Google.

### Why GitHub Actions and not EAS Build

- The repository already builds the app on GitHub Actions (preview APK,
  emulator check) with `expo prebuild` + Gradle. The Play bundle uses the same
  proven steps, so there is one build path to keep working.
- The upload key stays in GitHub's encrypted secrets, limited to an environment
  that only `main` can use. EAS would need an Expo account and would hold the
  key on Expo's servers.
- No extra account, no build queue, no paid tier.

The preview APK and the emulator check are unchanged: without the upload key,
release builds still use the development key.

## 1. Make the upload key (once, on a computer you trust)

Do this on your own computer, not on a shared or public one, and not in a chat
or AI session. You need `keytool`, which comes with Java or Android Studio
(Android Studio: `<Android Studio>/jbr/bin/keytool`).

```bash
keytool -genkeypair -v \
  -storetype PKCS12 \
  -keystore enhakkore-upload.p12 \
  -alias enhakkore-upload \
  -keyalg RSA -keysize 4096 -validity 10000 \
  -dname "CN=Enhakkore, O=Enhakkore, C=TZ"
```

- It asks for a password. Use a long random one (24+ characters) from a
  password manager. Type it when asked, never on the command line.
- With PKCS12 the key password is the same as the keystore password.

Write down the upload certificate's SHA-256 (it is public, you will compare it
with Play Console later):

```bash
keytool -list -v -keystore enhakkore-upload.p12 -alias enhakkore-upload
```

Turn the keystore into one line of text for GitHub:

| Computer | Command |
|---|---|
| macOS | `base64 -i enhakkore-upload.p12 \| pbcopy` (copies it) |
| Linux | `base64 -w0 enhakkore-upload.p12` |
| Windows (PowerShell) | `[Convert]::ToBase64String([IO.File]::ReadAllBytes("enhakkore-upload.p12")) \| Set-Clipboard` |

Keep the `.p12` file and the password in your password manager (and one offline
copy). Never email it, put it in chat, cloud notes or the repository. The
repository ignores `*.p12`, `*.jks`, `*.keystore`, `*.aab` and `*.apk`.

## 2. Add the secrets to GitHub (once)

1. GitHub → the Enhakkore repository → **Settings → Environments → New
   environment**, name it exactly `play-upload`.
2. **Deployment branches and tags**: choose **Selected branches and tags** and
   add `main`. (Optional: **Required reviewers** → yourself, so each run waits
   for your click.)
3. In that environment, **Add environment secret** four times:

| Secret | Exact format |
|---|---|
| `ANDROID_UPLOAD_KEYSTORE_BASE64` | The one line of base64 text from step 1 (the whole `.p12` file). Line breaks are tolerated. |
| `ANDROID_UPLOAD_STORE_PASSWORD` | The keystore password, as typed. |
| `ANDROID_UPLOAD_KEY_ALIAS` | `enhakkore-upload` (the `-alias` you used). |
| `ANDROID_UPLOAD_KEY_PASSWORD` | The key password. With PKCS12 it is the same as the keystore password. |

Optional, already used by the preview build: `GOOGLE_SERVICES_JSON` (repository
secret) turns on push notifications. See `PUSH_SETUP.md`.

## 3. Build a bundle

1. GitHub → **Actions → Android Play bundle → Run workflow**, branch `main`.
2. **Version code**: a whole number higher than any bundle uploaded before.
   Leave it empty to use the run number (always increases).
3. When it finishes, the log of **Build the signed bundle** shows
   `Upload certificate SHA-256: …` and **Check the bundle** shows the package,
   version code and processor types. Download the artifact
   `enhakkore-play-bundle-<version code>` (a zip with the `.aab`).

The run stops, without building, if a secret is missing, the password or alias
is wrong, the key is the public development key, or it is not run from `main`.

## 4. Google Play Console (when you are ready)

1. **Create app**: app name *Enhakkore*, default language, App, Free, and the
   declarations. The package name is not typed here: it is fixed by the first
   bundle you upload (`com.enhakkore.app`) and can never change.
2. **Test and release → Testing → Internal testing** (or Closed testing) →
   **Create new release**. When asked about app signing, keep **Google-generated
   key** (Play App Signing). Upload the `.aab`.
3. **Test and release → Setup → App integrity → App signing**:
   - **Upload key certificate** SHA-256 must equal the
     `Upload certificate SHA-256` from the workflow log.
   - **App signing key certificate** SHA-256 is the value for the website's
     `ANDROID_SHA256_CERT_FINGERPRINTS` (app links). Not the upload key.

New personal developer accounts must run a closed test (currently at least 12
testers for 14 days) before production access; check Play Console for the
current rule.

## Security notes

- Secrets are only given to the two steps that need them; GitHub masks their
  values in logs. The scripts never print passwords and never use `set -x`.
- The keystore is written to the runner's temp folder, outside the checkout,
  and deleted after the build (`if: always()`); the runner itself is destroyed
  after the job.
- Passwords reach Gradle as `ORG_GRADLE_PROJECT_*` environment variables, so
  nothing is written to `gradle.properties` or any file.
- The build refuses the public development key and, with
  `ENHAKKORE_REQUIRE_UPLOAD_SIGNING=true`, fails rather than fall back to it.
- The artifact contains only the `.aab`. This repository is public, so signed-in
  GitHub users can download artifacts; the bundle contains the same app code as
  the repository and no secrets, and only your Play account can publish it.
- When the workflow, the signing plugin or the scripts change, the workflow runs
  a self-test with a throwaway key made on the runner (never stored), so the
  signing path is proven without any real secret.

## Files

- `apps/native/plugins/withPlayUploadSigning.js`: adds the upload signing setup
  to the generated `android/app/build.gradle` (tested in
  `apps/native/test/playUploadSigning.test.ts`).
- `apps/native/app.config.ts`: reads `ANDROID_VERSION_CODE`.
- `apps/native/scripts/play-bundle/build.sh` and `verify.sh`.
- `.github/workflows/android-play-bundle.yml`.
