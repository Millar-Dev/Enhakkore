/**
 * Google Play upload signing for release builds.
 *
 * `expo prebuild` writes android/app/build.gradle fresh on every build, and the
 * template signs release builds with the public development key. This plugin
 * adds an "upload" signing setup that is used only when the build is given the
 * upload key through Gradle properties:
 *
 *   ENHAKKORE_UPLOAD_STORE_FILE      path to the upload keystore (outside the repository)
 *   ENHAKKORE_UPLOAD_STORE_PASSWORD  keystore password
 *   ENHAKKORE_UPLOAD_KEY_ALIAS       key alias
 *   ENHAKKORE_UPLOAD_KEY_PASSWORD    key password
 *
 * The Play workflow passes them as ORG_GRADLE_PROJECT_* environment variables,
 * so no password is ever written to a file. Without them the build is exactly
 * as before (development key), which keeps the preview APK and the emulator
 * check unchanged.
 *
 * ENHAKKORE_REQUIRE_UPLOAD_SIGNING=true makes a release build fail instead of
 * falling back to the development key, so a Play bundle can never be signed
 * with the public key by mistake.
 */
const { withAppBuildGradle } = require('expo/config-plugins');

const MARKER = '// enhakkore: play upload signing';

const SIGNING_BLOCK = `
        ${MARKER}
        if (project.hasProperty('ENHAKKORE_UPLOAD_STORE_FILE')) {
            upload {
                storeFile file(project.property('ENHAKKORE_UPLOAD_STORE_FILE'))
                storePassword project.property('ENHAKKORE_UPLOAD_STORE_PASSWORD')
                keyAlias project.property('ENHAKKORE_UPLOAD_KEY_ALIAS')
                keyPassword project.property('ENHAKKORE_UPLOAD_KEY_PASSWORD')
            }
        }`;

const RELEASE_SIGNING = `${MARKER}
            if (project.hasProperty('ENHAKKORE_UPLOAD_STORE_FILE')) {
                signingConfig signingConfigs.upload
            } else if ((findProperty('ENHAKKORE_REQUIRE_UPLOAD_SIGNING') ?: 'false').toBoolean()) {
                throw new GradleException('Play upload signing was required, but no upload key was given (ENHAKKORE_UPLOAD_STORE_FILE).')
            } else {
                signingConfig signingConfigs.debug
            }`;

/**
 * Adds upload signing to the text of android/app/build.gradle. Throws when the
 * template no longer looks as expected, so a template change can never quietly
 * produce a bundle signed with the development key.
 */
function applyUploadSigning(gradle) {
  if (gradle.includes(MARKER)) return gradle;

  const debugConfig = /(signingConfigs\s*\{\s*debug\s*\{[^{}]*\})/;
  if (!debugConfig.test(gradle)) throw new Error('withPlayUploadSigning: signingConfigs { debug { … } } not found in app/build.gradle');
  let out = gradle.replace(debugConfig, `$1${SIGNING_BLOCK}`);

  const releaseSigning = /(buildTypes\s*\{[\s\S]*?release\s*\{[\s\S]*?)signingConfig signingConfigs\.debug/;
  if (!releaseSigning.test(out)) throw new Error('withPlayUploadSigning: release { signingConfig signingConfigs.debug } not found in app/build.gradle');
  out = out.replace(releaseSigning, `$1${RELEASE_SIGNING}`);
  return out;
}

function withPlayUploadSigning(config) {
  return withAppBuildGradle(config, (mod) => {
    if (mod.modResults.language !== 'groovy') throw new Error('withPlayUploadSigning: expected a Groovy app/build.gradle');
    mod.modResults.contents = applyUploadSigning(mod.modResults.contents);
    return mod;
  });
}

module.exports = withPlayUploadSigning;
module.exports.applyUploadSigning = applyUploadSigning;
module.exports.MARKER = MARKER;
