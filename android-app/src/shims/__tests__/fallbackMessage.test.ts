import { fallbackMessage } from '../api-client';

it('explains a server crash in plain words, keeping the code for support', () => {
  const message = fallbackMessage(500);
  expect(message).toContain('server ran into a problem');
  expect(message).toContain('500');
  expect(message).not.toMatch(/Request failed with status/);
});

it('names the common client-side cases', () => {
  expect(fallbackMessage(404)).toMatch(/deleted on another device/);
  expect(fallbackMessage(403)).toMatch(/isn't allowed/);
  expect(fallbackMessage(409)).toContain('409');
});
