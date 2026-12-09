import { afterEach, describe, expect, it, vi } from 'vitest';
import { printInPlace } from '@/lib/printing/printInPlace';

function frames(): HTMLIFrameElement[] {
  return Array.from(document.querySelectorAll('iframe'));
}

describe('printInPlace', () => {
  afterEach(() => {
    document.body.innerHTML = '';
    vi.restoreAllMocks();
  });

  it('prints from a hidden frame on the same page instead of opening a tab', () => {
    const open = vi.spyOn(window, 'open').mockReturnValue(null);
    printInPlace('/invoices/abc/print');

    expect(open).not.toHaveBeenCalled();
    const [frame] = frames();
    expect(frame.getAttribute('src')).toMatch(/\/invoices\/abc\/print$/);
    expect(frame.getAttribute('aria-hidden')).toBe('true');
    // Off-screen but laid out: a display:none frame has nothing to print.
    expect(frame.style.display).not.toBe('none');
    expect(frame.style.left).toBe('-10000px');
  });

  it('keeps one print frame at a time', () => {
    vi.spyOn(window, 'open').mockReturnValue(null);
    printInPlace('/invoices/one/print');
    printInPlace('/returns/two/print');

    expect(frames()).toHaveLength(1);
    expect(frames()[0].getAttribute('src')).toMatch(/\/returns\/two\/print$/);
  });

  it('opens a tab on phones and tablets, where frame printing is unreliable', () => {
    vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue('Mozilla/5.0 (Linux; Android 14) Mobile Safari/537.36');
    const open = vi.spyOn(window, 'open').mockReturnValue(null);
    printInPlace('/pos/provisional-bill/print');

    expect(open).toHaveBeenCalledWith(expect.stringMatching(/\/pos\/provisional-bill\/print$/), '_blank', 'noopener,noreferrer');
    expect(frames()).toHaveLength(0);
  });
});
