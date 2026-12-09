// Signs local release builds with the real release key instead of Android's public debug key.
//
// `expo prebuild` regenerates android/ from scratch, and its template signs release builds with
// android/app/debug.keystore — a key anyone can have. Phones only accept an update signed with the
// same key as the installed app, so a customer build must never go out debug-signed.
//
// The key itself never enters the repo. The build passes it in as Gradle project properties —
// best as environment variables, so the password isn't on a command line or in a log:
//
//   ORG_GRADLE_PROJECT_BILLIQ_RELEASE_STORE_FILE      absolute path to the .jks
//   ORG_GRADLE_PROJECT_BILLIQ_RELEASE_STORE_PASSWORD
//   ORG_GRADLE_PROJECT_BILLIQ_RELEASE_KEY_ALIAS
//   ORG_GRADLE_PROJECT_BILLIQ_RELEASE_KEY_PASSWORD
//
// Without them the build still works (debug-signed, with a warning) for local testing. EAS Build
// replaces signing with its own managed credentials, so this has no effect there.
const { withAppBuildGradle } = require('expo/config-plugins');

const MARKER = '// @billiq release-signing';

function addReleaseSigning(gradle) {
  if (gradle.includes(MARKER)) return gradle;

  const debugConfig = /(signingConfigs\s*\{\s*debug\s*\{[^}]*\})/;
  const releaseBuildType = /(buildTypes\s*\{[\s\S]*?release\s*\{[\s\S]*?)signingConfig signingConfigs\.debug/;
  if (!debugConfig.test(gradle) || !releaseBuildType.test(gradle)) {
    throw new Error(
      'withReleaseSigning: app/build.gradle no longer has the expected signingConfigs/buildTypes blocks. ' +
        'Update plugins/withReleaseSigning.js for the new Expo template.',
    );
  }

  return gradle
    .replace(
      debugConfig,
      `$1
        ${MARKER}
        if (findProperty('BILLIQ_RELEASE_STORE_FILE')) {
            release {
                storeFile file(findProperty('BILLIQ_RELEASE_STORE_FILE'))
                storePassword findProperty('BILLIQ_RELEASE_STORE_PASSWORD')
                keyAlias findProperty('BILLIQ_RELEASE_KEY_ALIAS')
                keyPassword findProperty('BILLIQ_RELEASE_KEY_PASSWORD')
            }
        } else {
            logger.warn('BillIQ: no BILLIQ_RELEASE_STORE_FILE, so release builds are signed with the public DEBUG key. Never give such a build to customers.')
        }`,
    )
    .replace(
      releaseBuildType,
      `$1signingConfig findProperty('BILLIQ_RELEASE_STORE_FILE') ? signingConfigs.release : signingConfigs.debug`,
    );
}

module.exports = function withReleaseSigning(config) {
  return withAppBuildGradle(config, (mod) => {
    if (mod.modResults.language !== 'groovy') {
      throw new Error('withReleaseSigning: expected a Groovy app/build.gradle');
    }
    mod.modResults.contents = addReleaseSigning(mod.modResults.contents);
    return mod;
  });
};

module.exports.addReleaseSigning = addReleaseSigning;
