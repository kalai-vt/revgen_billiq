import { bytesToBase64 } from '../base64';

it('matches standard base64 for every padding length', () => {
  const cases: [number[], string][] = [
    [[], ''],
    [[0x1b], 'Gw=='],
    [[0x1b, 0x40], 'G0A='],
    [[0x1b, 0x40, 0x0a], 'G0AK'],
    [[0xff, 0x00, 0x80, 0x7f], '/wCAfw=='],
  ];
  for (const [bytes, expected] of cases) {
    expect(bytesToBase64(Uint8Array.from(bytes))).toBe(expected);
  }
});
