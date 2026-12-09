import { appPath } from '@/lib/app-path';

const FRAME_ID = 'billiq-print-frame';

/** Printing from a hidden frame is unreliable in mobile browsers (several print the page around
 * the frame instead of the frame), so phones and tablets keep the print tab. */
function prefersNewTab(): boolean {
  return typeof navigator !== 'undefined' && /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent);
}

/** Prints one of the app's print pages (`/invoices/:id/print`, `/returns/:id/print`,
 * `/pos/provisional-bill/print`) without leaving the current screen.
 *
 * Those pages call `window.print()` themselves once their data has loaded. Loaded in a hidden
 * frame, that call prints the frame, so the browser's print dialog opens over the till. Opening
 * them in a new tab instead took the cashier away from the POS after every checkout whose silent
 * print didn't go through, which looked like checkout redirecting to another page.
 *
 * The frame is off-screen rather than `display: none`, because a frame with no layout has nothing
 * to print. It is removed after printing, and any earlier one is removed when the next print
 * starts.
 */
export function printInPlace(path: string): void {
  const url = appPath(path);
  if (prefersNewTab()) {
    window.open(url, '_blank', 'noopener,noreferrer');
    return;
  }

  document.getElementById(FRAME_ID)?.remove();
  const frame = document.createElement('iframe');
  frame.id = FRAME_ID;
  frame.title = 'Print';
  frame.tabIndex = -1;
  frame.setAttribute('aria-hidden', 'true');
  frame.style.cssText = 'position:fixed;left:-10000px;top:0;width:800px;height:600px;border:0;visibility:hidden;';
  frame.addEventListener('load', () => {
    frame.contentWindow?.addEventListener('afterprint', () => {
      window.setTimeout(() => frame.remove(), 1000);
    });
  });
  frame.src = url;
  document.body.appendChild(frame);
}
