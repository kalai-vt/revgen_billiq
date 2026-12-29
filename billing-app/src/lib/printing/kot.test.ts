import { describe, expect, it } from 'vitest';
import { buildKotCommands, type KotTicketData } from '@/lib/printing/escpos';

const base: KotTicketData = {
  kotNumber: 'KOT-000048',
  orderNumber: 'ORD-000012',
  tableName: '12',
  orderType: 'dine_in',
  createdAt: '2026-09-10T10:30:00.000Z',
  items: [
    { name: 'Chicken Biryani', quantity: 2 },
    { name: 'Butter Naan', quantity: 1, notes: 'no butter' },
  ],
};

function text(commands: string[]): string {
  return commands.join('');
}

/** The ticket's text with the ESC/POS control sequences (ESC @, ESC a n, ESC E n, GS ! n, GS V n)
 * taken out, so line lengths can be measured. */
function printable(out: string): string {
  let result = '';
  for (let i = 0; i < out.length; i += 1) {
    const code = out.charCodeAt(i);
    if (code === 0x1b || code === 0x1d) {
      i += out[i + 1] === '@' ? 1 : 2;
      continue;
    }
    result += out[i];
  }
  return result;
}

describe('buildKotCommands — the kitchen ticket', () => {
  it('leads with the KOT number and where the food is going', () => {
    const out = text(buildKotCommands(base, '80mm'));
    expect(out).toContain('KOT-000048');
    expect(out).toContain('TABLE 12');
    expect(out).toContain('ORD-000012');
  });

  it('does not say TABLE twice when the table is already named "Table 4"', () => {
    // Restaurants name tables both ways, and a cook reading TABLE TABLE 4 across the pass has to
    // stop and parse it.
    const out = text(buildKotCommands({ ...base, tableName: 'Table 4' }, '80mm'));
    expect(out).toContain('TABLE 4');
    expect(out).not.toContain('TABLE TABLE');
  });

  it('never prints money on a kitchen ticket', () => {
    // A KOT is a work order for the pass. Prices on it invite it being handed over as a bill.
    const out = text(buildKotCommands(base, '80mm'));
    expect(out).not.toMatch(/Rs\.|TOTAL|Subtotal|Tax/i);
  });

  it('prints every item with its quantity and any kitchen note', () => {
    const out = text(buildKotCommands(base, '80mm'));
    expect(out).toContain('2 x');
    expect(out).toContain('Chicken Biryani');
    expect(out).toContain('1 x');
    expect(out).toContain('Butter Naan');
    expect(out).toContain('no butter');
  });

  it.each(['58mm', '80mm'] as const)('prints quick instructions and a manual note on separate lines on %s', (paper) => {
    const out = printable(text(buildKotCommands({
      ...base,
      items: [
        { name: 'Iced Tea', quantity: 1, notes: 'No Sugar\nWithout Ice\nTall glass please' },
        { name: 'Rice', quantity: 1 },
      ],
    }, paper)));
    expect(out).toContain('1 x Iced Tea\n    >> No Sugar\n    >> Without Ice\n    >> Tall glass please\n1 x Rice\n');
  });

  it('marks a takeaway rather than showing a table that does not exist', () => {
    const out = text(buildKotCommands({ ...base, orderType: 'takeaway', tableName: null }, '80mm'));
    expect(out).toContain('TAKEAWAY');
    expect(out).not.toContain('TABLE');
  });

  it('makes a reprint obvious so the kitchen does not cook it twice', () => {
    expect(text(buildKotCommands({ ...base, reprint: true }, '80mm'))).toContain('*** REPRINT ***');
    expect(text(buildKotCommands(base, '80mm'))).not.toContain('REPRINT');
  });

  it('wraps a long dish name to the narrower 58mm ticket instead of truncating it', () => {
    const longName = 'Paneer Butter Masala with Extra Cheese and Garlic Naan';
    const out = text(buildKotCommands({ ...base, items: [{ name: longName, quantity: 1 }] }, '58mm'));
    // A cook needs the whole dish name, so every word has to survive the wrap — truncating the
    // line would silently drop what the dish actually is.
    for (const word of longName.split(' ')) {
      expect(out).toContain(word);
    }
    // And it must genuinely wrap rather than run past the 32-column ticket.
    expect(out).not.toContain(longName);
  });

  it('prints one line per dish, quantity first, so a 58mm ticket stays short', () => {
    const out = text(buildKotCommands(base, '58mm'));
    expect(out).toContain('2 x Chicken Biryani\n');
    expect(out).toContain('1 x Butter Naan\n');
    expect(out).toContain('    >> no butter\n');
  });

  it('keeps only the table line double size', () => {
    // A double-size "qty x" line above every dish made the ticket twice as long and looked
    // oversized on 58mm kitchen printers. The table line is the one a cook reads across the pass.
    const out = text(buildKotCommands(base, '58mm'));
    expect(out.split('\x1D!\x11').length - 1).toBe(1);
    expect(out).toContain('\x1D!\x11TABLE 12\n\x1D!\x00');
  });

  it('fits every line inside the 32 columns of a 58mm roll', () => {
    const longName = 'Paneer Butter Masala with Extra Cheese and Garlic Naan';
    const out = text(
      buildKotCommands({ ...base, tableName: 'Garden Area 12', items: [{ name: longName, quantity: 12, notes: 'less spicy and no onion please' }] }, '58mm'),
    );
    const lines = printable(out).split('\n');
    for (const line of lines) expect(line.length).toBeLessThanOrEqual(32);
    // The double-width table line wraps at half the width (16 columns).
    expect(printable(out)).toContain('TABLE GARDEN\nAREA 12\n');
    // Continuation lines sit under the dish name, not under the quantity.
    const dishLines = lines.filter((line) => /^(12 x | {5})[^\s>]/.test(line));
    expect(dishLines[0].startsWith('12 x Paneer')).toBe(true);
    expect(dishLines.length).toBeGreaterThan(1);
  });

  it('prints a loose quantity as typed', () => {
    const out = text(buildKotCommands({ ...base, items: [{ name: 'Urea', quantity: 2.5 }, { name: 'Salt', quantity: 0.1 + 0.2 }] }, '58mm'));
    expect(out).toContain('2.5 x Urea\n');
    expect(out).toContain('0.3 x Salt\n');
  });

  it('ends with a cut so the ticket separates itself at the pass', () => {
    const commands = buildKotCommands(base, '80mm');
    expect(commands[commands.length - 1]).toBe('\x1DV\x01');
  });
});
