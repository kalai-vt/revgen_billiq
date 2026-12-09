// https://docs.expo.dev/guides/using-eslint/
const { defineConfig } = require('eslint/config');
const expoConfig = require('eslint-config-expo/flat');

module.exports = defineConfig([
  expoConfig,
  {
    ignores: ['dist/*'],
  },
  {
    // Plain-JS tests (the config plugins in plugins/ are CommonJS). TypeScript tests already get
    // Jest's globals from @types/jest.
    files: ['**/__tests__/**/*.js'],
    languageOptions: {
      globals: { describe: 'readonly', it: 'readonly', test: 'readonly', expect: 'readonly', jest: 'readonly' },
    },
  },
]);
