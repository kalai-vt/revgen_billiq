// Shares the web app's business logic (billing-app/src) with this Android app instead of copying
// it: restaurant/products/settings API modules, ESC/POS receipt + KOT rendering, KOT ticket
// building, checkout visibility rules, feature-flag hooks.
//
// Three rules, mirrored in tsconfig.json "paths" and jest "moduleNameMapper" so Metro, TypeScript
// and Jest all resolve the same file for the same import:
//   1. A handful of web modules are browser-bound (localStorage, Web USB/Bluetooth, QZ Tray,
//      <canvas>). Imports of those resolve to Android implementations of the same contract in
//      src/shims/ — e.g. '@/lib/api-client' gets an absolute base URL and SecureStore tokens.
//   2. Any other '@/…' import resolves into ../billing-app/src, exactly as it does on the web.
//   3. Packages imported *from* shared web files (react, @tanstack/react-query, zustand) resolve
//      from THIS app's node_modules, never billing-app's — a second copy of React would crash.
const path = require('path');
const { getDefaultConfig } = require('expo/metro-config');

// Networking: use React Native's XHR-based fetch, not the `expo/fetch` that Expo SDK 58 installs
// globally by default. expo/fetch can't send React Native's `{ uri, name, type }` FormData file
// parts (product photo uploads throw before any request is made) and its failures surfaced on
// the Edit item screen as a bogus "No internet connection" while saving. This is Expo's own
// documented switch; babel-preset-expo inlines it into node_modules at bundle time, so it is set
// here — before Metro forks its transform workers — rather than in a .env file (git-ignored).
process.env.EXPO_PUBLIC_USE_RN_FETCH = process.env.EXPO_PUBLIC_USE_RN_FETCH || '1';

const projectRoot = __dirname;
const webRoot = path.resolve(projectRoot, '../billing-app');
const webSrc = path.join(webRoot, 'src');
const shimsDir = path.join(projectRoot, 'src', 'shims');

const SHIMS = require('./shims.config.json');

const config = getDefaultConfig(projectRoot);
// The fetch switch above is baked into transformed files; key Metro's transform cache on it so a
// cached bundle from before the switch can't keep expo/fetch alive.
config.cacheVersion = `${config.cacheVersion ?? ''}|rn-fetch=${process.env.EXPO_PUBLIC_USE_RN_FETCH}`;
config.watchFolders = [...(config.watchFolders ?? []), webSrc];

const upstreamResolve = config.resolver.resolveRequest;
const resolveDefault = (context, moduleName, platform) =>
  (upstreamResolve ?? context.resolveRequest)(context, moduleName, platform);

config.resolver.resolveRequest = (context, moduleName, platform) => {
  const shim = SHIMS[moduleName];
  if (shim) return { type: 'sourceFile', filePath: path.join(shimsDir, shim) };

  if (moduleName.startsWith('~/')) {
    return resolveDefault(context, path.join(projectRoot, 'src', moduleName.slice(2)), platform);
  }
  if (moduleName.startsWith('@/')) {
    return resolveDefault(context, path.join(webSrc, moduleName.slice(2)), platform);
  }
  const fromWebSource = context.originModulePath.startsWith(webSrc + path.sep);
  const isPackage = !moduleName.startsWith('.') && !path.isAbsolute(moduleName);
  if (fromWebSource && isPackage) {
    return resolveDefault({ ...context, originModulePath: path.join(projectRoot, 'index.ts') }, moduleName, platform);
  }
  return resolveDefault(context, moduleName, platform);
};

module.exports = config;
