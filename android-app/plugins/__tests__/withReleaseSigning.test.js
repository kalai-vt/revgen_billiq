const { addReleaseSigning } = require('../withReleaseSigning');

// The signing part of the app/build.gradle that `expo prebuild` generates (Expo SDK 58).
const TEMPLATE = `
android {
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
            signingConfig signingConfigs.debug
            minifyEnabled enableMinifyInReleaseBuilds
        }
    }
}
`;

it('signs release builds with the release key when one is passed in', () => {
  const out = addReleaseSigning(TEMPLATE);
  expect(out).toContain("storeFile file(findProperty('BILLIQ_RELEASE_STORE_FILE'))");
  expect(out).toMatch(
    /release \{[\s\S]*signingConfig findProperty\('BILLIQ_RELEASE_STORE_FILE'\) \? signingConfigs\.release : signingConfigs\.debug/,
  );
});

it('leaves debug builds on the debug key', () => {
  expect(addReleaseSigning(TEMPLATE)).toMatch(/debug \{\s*signingConfig signingConfigs\.debug\s*\}/);
});

it('is safe to apply twice', () => {
  const once = addReleaseSigning(TEMPLATE);
  expect(addReleaseSigning(once)).toBe(once);
});

it('fails loudly if the Expo template changes shape', () => {
  expect(() => addReleaseSigning('android { buildTypes { release { } } }')).toThrow(/expected signingConfigs/);
});
