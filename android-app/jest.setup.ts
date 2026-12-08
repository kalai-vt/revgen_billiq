/* Native modules don't exist under Jest — replace each with an in-memory stand-in. */

jest.mock('expo-secure-store', () => {
  const store = new Map<string, string>();
  return {
    getItemAsync: jest.fn(async (key: string) => store.get(key) ?? null),
    setItemAsync: jest.fn(async (key: string, value: string) => void store.set(key, value)),
    deleteItemAsync: jest.fn(async (key: string) => void store.delete(key)),
    __store: store,
  };
});

jest.mock('@react-native-async-storage/async-storage', () => {
  const store = new Map<string, string>();
  return {
    __esModule: true,
    default: {
      getItem: jest.fn(async (key: string) => store.get(key) ?? null),
      setItem: jest.fn(async (key: string, value: string) => void store.set(key, value)),
      removeItem: jest.fn(async (key: string) => void store.delete(key)),
      clear: jest.fn(async () => store.clear()),
    },
  };
});

jest.mock('@react-native-community/netinfo', () => ({
  __esModule: true,
  default: {
    addEventListener: jest.fn(() => () => undefined),
    fetch: jest.fn(async () => ({ isConnected: true, isInternetReachable: true })),
  },
}));

jest.mock('./modules/escpos-printer', () => ({
  __esModule: true,
  default: {
    listBondedBluetoothDevices: jest.fn(async () => []),
    printBluetooth: jest.fn(async () => undefined),
    printTcp: jest.fn(async () => undefined),
    listUsbDevices: jest.fn(async () => []),
    requestUsbPermission: jest.fn(async () => true),
    printUsb: jest.fn(async () => undefined),
  },
}));
