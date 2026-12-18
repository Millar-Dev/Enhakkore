/**
 * The Play upload-signing plugin edits the build.gradle that `expo prebuild`
 * writes. These checks run it on the signing section of the Expo SDK 58
 * template and make sure a template change makes it fail loudly.
 */
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { applyUploadSigning, MARKER } = require('../plugins/withPlayUploadSigning');

// The signing part of expo-template-bare-minimum (SDK 58) android/app/build.gradle, unchanged.
const TEMPLATE = `
    signingConfigs {
        debug {
            storeFile file('debug.keystore')
            storePassword 'android'
            keyAlias 'androiddebugkey'
            keyPassword 'android'
        }
    }
    buildTypes {
        debug {
            signingConfig signingConfigs.debug
        }
        release {
            // Caution! In production, you need to generate your own keystore file.
            // see https://reactnative.dev/docs/signed-apk-android.
            signingConfig signingConfigs.debug
            def enableShrinkResources = findProperty('android.enableShrinkResourcesInReleaseBuilds') ?: 'false'
            shrinkResources enableShrinkResources.toBoolean()
            minifyEnabled enableMinifyInReleaseBuilds
        }
    }
`;

describe('Play upload signing plugin', () => {
  const out: string = applyUploadSigning(TEMPLATE);
  const release = out.slice(out.indexOf('release {'));
  const debugType = out.slice(out.indexOf('buildTypes {'), out.indexOf('release {'));

  it('adds an upload signing setup read from Gradle properties, with no password in the file', () => {
    expect(out).toContain("if (project.hasProperty('ENHAKKORE_UPLOAD_STORE_FILE')) {\n            upload {");
    expect(out).toContain("storePassword project.property('ENHAKKORE_UPLOAD_STORE_PASSWORD')");
    expect(out).toContain("keyPassword project.property('ENHAKKORE_UPLOAD_KEY_PASSWORD')");
    expect(out.match(/upload \{/g)).toHaveLength(1);
  });

  it('keeps the development key setup and debug builds as they were', () => {
    expect(out).toContain("storeFile file('debug.keystore')");
    expect(debugType).toContain('signingConfig signingConfigs.debug');
    expect(debugType).not.toContain('signingConfigs.upload');
  });

  it('signs release builds with the upload key when given, the development key otherwise', () => {
    expect(release).toContain('signingConfig signingConfigs.upload');
    expect(release).toContain('} else {\n                signingConfig signingConfigs.debug');
    expect(release.indexOf('signingConfigs.upload')).toBeLessThan(release.indexOf('signingConfig signingConfigs.debug'));
  });

  it('can be told to fail instead of falling back to the development key', () => {
    expect(release).toContain("findProperty('ENHAKKORE_REQUIRE_UPLOAD_SIGNING')");
    expect(release).toContain('throw new GradleException(');
  });

  it('runs once: a second pass changes nothing', () => {
    expect(applyUploadSigning(out)).toBe(out);
    expect(out.split(MARKER)).toHaveLength(3);
  });

  it('fails loudly when the template no longer matches', () => {
    expect(() => applyUploadSigning('android { }')).toThrow(/signingConfigs/);
    expect(() => applyUploadSigning(TEMPLATE.replace(/release \{[\s\S]*?signingConfigs\.debug/, 'release {'))).toThrow(/release/);
  });
});
