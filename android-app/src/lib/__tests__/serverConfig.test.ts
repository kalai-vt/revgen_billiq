import AsyncStorage from '@react-native-async-storage/async-storage';

function freshConfig(): typeof import('../serverConfig') {
  let mod!: typeof import('../serverConfig');
  jest.isolateModules(() => {
    // eslint-disable-next-line @typescript-eslint/no-require-imports -- a fresh module instance per test
    mod = require('../serverConfig');
  });
  return mod;
}

beforeEach(async () => {
  await AsyncStorage.clear();
});

it('a production build talks to the production API by default', async () => {
  const config = freshConfig();
  expect(config.getDefaultServerUrl()).toBe('https://app.revgenai.in');
  expect(await config.loadServerUrl()).toBe('https://app.revgenai.in');
  expect(config.APP_ENV).toBe('production');
});

it('drops a saved revgenai.in address (now the marketing site) in favour of the build default', async () => {
  await AsyncStorage.setItem('billiq.serverUrl', 'https://revgenai.in/');
  const config = freshConfig();
  expect(await config.loadServerUrl()).toBe('https://app.revgenai.in');
  expect(await AsyncStorage.getItem('billiq.serverUrl')).toBeNull();
});

it('keeps any other address someone set on the login screen', async () => {
  await AsyncStorage.setItem('billiq.serverUrl', 'http://192.168.1.20:8010');
  const config = freshConfig();
  expect(await config.loadServerUrl()).toBe('http://192.168.1.20:8010');
  expect(config.apiUrl('/api/health')).toBe('http://192.168.1.20:8010/api/health');
});
