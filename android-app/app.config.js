// Dev and prod builds of the Android app from one codebase — nothing to edit by hand when moving
// a build from dev to prod. APP_ENV picks the variant at build time (the EAS profiles in eas.json
// set it; scripts/build-apks.ps1 sets it for a local build). Anything else, or nothing, means
// production.
//
//   production  → "RevGen BillIQ", com.revgenai.billiq,     talks to the production API
//   development → "BillIQ Dev",    com.revgenai.billiq.dev, talks to the dev API
//
// The two have different package ids, so both can be installed on the same phone, and a dev
// build can never be mistaken for (or overwrite) the shop's real app.
//
// Each environment's values live in environments.json. Every value can also be passed in as a
// build parameter (environment variable), which wins over the file — scripts/build-apks.ps1
// passes all of them explicitly, so a build log shows exactly what went into each APK:
//
//   BILLIQ_APP_NAME        app name on the phone
//   BILLIQ_ANDROID_PACKAGE Android package id
//   BILLIQ_API_URL         server the app talks to (must be https://)
//   BILLIQ_VERSION_NAME    version shown to users (default: app.json "version")
//   BILLIQ_VERSION_CODE    Android versionCode, a whole number that must go up with every release
//                          (default: app.json android.versionCode)
//
// BILLIQ_DEV_API_URL (older name) still overrides the dev server address.
const ENVIRONMENTS = require('./environments.json');

/** `config` is app.json's expo config; `env` is where the build parameters come from. */
function resolveAppConfig(config, env = process.env) {
  // A parameter that's missing or blank falls back to environments.json / app.json.
  const read = (name) => (typeof env[name] === 'string' && env[name].trim() !== '' ? env[name].trim() : undefined);
  const appEnv = read('APP_ENV') === 'development' ? 'development' : 'production';
  const defaults = ENVIRONMENTS[appEnv];

  const name = read('BILLIQ_APP_NAME') ?? defaults.appName;
  const androidPackage = read('BILLIQ_ANDROID_PACKAGE') ?? defaults.androidPackage;
  const apiBaseUrl =
    read('BILLIQ_API_URL') ?? (appEnv === 'development' ? read('BILLIQ_DEV_API_URL') : undefined) ?? defaults.apiUrl;
  const version = read('BILLIQ_VERSION_NAME') ?? config.version;
  const versionCodeText = read('BILLIQ_VERSION_CODE');
  const versionCode = versionCodeText === undefined ? config.android?.versionCode : Number(versionCodeText);

  if (!/^https:\/\/[^\s/]+/.test(apiBaseUrl)) {
    throw new Error(`app.config.js: the ${appEnv} server address must start with https:// (got "${apiBaseUrl}").`);
  }
  if (!/^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)+$/.test(androidPackage)) {
    throw new Error(`app.config.js: "${androidPackage}" is not a valid Android package id.`);
  }
  if (!Number.isInteger(versionCode) || versionCode < 1) {
    throw new Error(`app.config.js: versionCode must be a whole number of 1 or more (got "${versionCodeText ?? versionCode}").`);
  }

  return {
    ...config,
    name,
    version,
    android: { ...config.android, package: androidPackage, versionCode },
    extra: { ...config.extra, appEnv, apiBaseUrl },
  };
}

module.exports = ({ config }) => resolveAppConfig(config);
module.exports.resolveAppConfig = resolveAppConfig;
