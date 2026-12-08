/** Shared helper for the stand-ins of the web-only print transports (QZ Tray, the Windows Print
 * Agent, Web USB, Web Bluetooth). The shared web receipt module imports them at the top of the
 * file; Android never routes through them — it prints via the native module in
 * src/lib/printing — so reaching one is a programming error, reported loudly. */
export function notOnAndroid(transport: string): never {
  throw new Error(`${transport} is a web-browser print path and is not used on Android.`);
}
