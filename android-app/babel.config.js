// Project-wide config so the shared billing-app/src TypeScript (imported via '@/…') is compiled
// with the same preset as this app's own code, by Metro and by Jest alike.
module.exports = function (api) {
  api.cache(true);
  return { presets: ['babel-preset-expo'] };
};
