// Same module mapping as metro.config.js / tsconfig.json — see shims.config.json.
const shims = require('./shims.config.json');

const escape = (s) => s.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&');
const shimMapper = Object.fromEntries(
  Object.entries(shims).map(([spec, file]) => [`^${escape(spec)}$`, `<rootDir>/src/shims/${file}`]),
);

module.exports = {
  preset: 'jest-expo',
  setupFiles: ['<rootDir>/jest.setup.ts'],
  resolver: '<rootDir>/jest.resolver.js',
  testPathIgnorePatterns: ['/node_modules/', '/android/'],
  moduleNameMapper: {
    ...shimMapper,
    '^~/(.*)$': '<rootDir>/src/$1',
    '^@/(.*)$': '<rootDir>/../billing-app/src/$1',
  },
  // Shared web files (../billing-app/src) are outside node_modules, so jest-expo's default
  // transformIgnorePatterns already compiles them — deliberately not overridden here.
};
