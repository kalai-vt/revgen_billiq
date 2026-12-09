// The dev and prod APKs differ only in the values app.config.js resolves; check each source of them.
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { resolveAppConfig } = require('../../../app.config.js') as {
  resolveAppConfig: (config: object, env: Record<string, string | undefined>) => {
    name: string;
    version: string;
    android: { package: string; versionCode: number };
    extra: { appEnv: string; apiBaseUrl: string };
  };
};
const environments = require('../../../environments.json') as Record<'development' | 'production', { appName: string; androidPackage: string; apiUrl: string }>;

const base = { name: 'x', version: '1.1.0', android: { versionCode: 2 }, extra: {} };

describe('app.config.js', () => {
  it('builds production unless APP_ENV says development', () => {
    for (const env of [{}, { APP_ENV: 'production' }, { APP_ENV: 'staging' }]) {
      const config = resolveAppConfig(base, env);
      expect(config.extra.appEnv).toBe('production');
      expect(config.android.package).toBe(environments.production.androidPackage);
      expect(config.extra.apiBaseUrl).toBe(environments.production.apiUrl);
      expect(config.name).toBe(environments.production.appName);
    }
  });

  it('takes the dev values from environments.json', () => {
    const config = resolveAppConfig(base, { APP_ENV: 'development' });
    expect(config.name).toBe('BillIQ Dev');
    expect(config.android.package).toBe('com.revgenai.billiq.dev');
    expect(config.extra.apiBaseUrl).toBe(environments.development.apiUrl);
    expect(config.android.versionCode).toBe(2);
    expect(config.version).toBe('1.1.0');
  });

  it('lets every value be passed in as a build parameter', () => {
    const config = resolveAppConfig(base, {
      APP_ENV: 'development',
      BILLIQ_APP_NAME: 'BillIQ QA',
      BILLIQ_ANDROID_PACKAGE: 'com.revgenai.billiq.qa',
      BILLIQ_API_URL: 'https://qa.example.com',
      BILLIQ_VERSION_NAME: '1.2.0-rc1',
      BILLIQ_VERSION_CODE: '5',
    });
    expect(config).toMatchObject({
      name: 'BillIQ QA',
      version: '1.2.0-rc1',
      android: { package: 'com.revgenai.billiq.qa', versionCode: 5 },
      extra: { appEnv: 'development', apiBaseUrl: 'https://qa.example.com' },
    });
  });

  it('ignores blank parameters', () => {
    const config = resolveAppConfig(base, { APP_ENV: 'development', BILLIQ_API_URL: '  ', BILLIQ_VERSION_CODE: '' });
    expect(config.extra.apiBaseUrl).toBe(environments.development.apiUrl);
    expect(config.android.versionCode).toBe(2);
  });

  it('refuses values that would make a broken APK', () => {
    expect(() => resolveAppConfig(base, { BILLIQ_API_URL: 'http://app.revgenai.in' })).toThrow(/https/);
    expect(() => resolveAppConfig(base, { BILLIQ_ANDROID_PACKAGE: 'BillIQ' })).toThrow(/package id/);
    expect(() => resolveAppConfig(base, { BILLIQ_VERSION_CODE: '1.5' })).toThrow(/versionCode/);
    expect(() => resolveAppConfig(base, { BILLIQ_VERSION_CODE: '0' })).toThrow(/versionCode/);
  });
});
