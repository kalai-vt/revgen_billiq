// Dev and prod builds of the Android app from one codebase — nothing to edit by hand when moving
// a build from dev to prod. APP_ENV picks the variant at build time (the EAS profiles in eas.json
// set it; a local Gradle build gets it from the environment, see README › Dev and prod builds).
// Anything else, or nothing, means production.
//
//   production  → "RevGen BillIQ", com.revgenai.billiq,     talks to the production API
//   development → "BillIQ Dev",    com.revgenai.billiq.dev, talks to the dev API
//
// The two have different package ids, so both can be installed on the same phone, and a dev
// build can never be mistaken for (or overwrite) the shop's real app.
const ENVIRONMENTS = {
  production: {
    name: 'RevGen BillIQ',
    package: 'com.revgenai.billiq',
    apiBaseUrl: 'https://app.revgenai.in',
  },
  development: {
    name: 'BillIQ Dev',
    package: 'com.revgenai.billiq.dev',
    // The dev Vercel project's address. BILLIQ_DEV_API_URL overrides it for a one-off build.
    apiBaseUrl: process.env.BILLIQ_DEV_API_URL || 'https://revgen-billiq-dev.vercel.app',
  },
};

module.exports = ({ config }) => {
  const appEnv = process.env.APP_ENV === 'development' ? 'development' : 'production';
  const env = ENVIRONMENTS[appEnv];
  return {
    ...config,
    name: env.name,
    android: { ...config.android, package: env.package },
    extra: { ...config.extra, appEnv, apiBaseUrl: env.apiBaseUrl },
  };
};
