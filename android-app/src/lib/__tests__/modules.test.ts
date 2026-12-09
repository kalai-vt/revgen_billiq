import { BUSINESS_TYPES, businessKind, businessLabels } from '@/lib/businessType';
import { ANDROID_PARTS, catalogIcon, partEnabled } from '~/lib/modules';

describe('partEnabled', () => {
  it('is off until the flags have loaded', () => {
    expect(partEnabled(undefined, 'billing', 'retail')).toBe(false);
  });

  it('needs the web module and the Android switch', () => {
    expect(partEnabled({ pos_billing: true, android_billing: true }, 'billing', 'retail')).toBe(true);
    expect(partEnabled({ pos_billing: true, android_billing: false }, 'billing', 'retail')).toBe(false);
    expect(partEnabled({ pos_billing: false, android_billing: true }, 'billing', 'retail')).toBe(false);
  });

  it('treats a key an older server does not send as on, so the web module alone decides', () => {
    expect(partEnabled({ products: true }, 'products', 'retail')).toBe(true);
    expect(partEnabled({ products: false }, 'products', 'retail')).toBe(false);
  });

  it('keeps the kitchen behind the Restaurant module as well as KOT', () => {
    expect(partEnabled({ restaurant: true, kot: true }, 'kitchen', 'food')).toBe(true);
    expect(partEnabled({ restaurant: false, kot: true }, 'kitchen', 'food')).toBe(false);
  });

  it('never shows a restaurant part to a shop, whatever the flags say', () => {
    const allOn = Object.fromEntries(Object.values(ANDROID_PARTS).flatMap((p) => [...p.web, p.android].map((k) => [k, true])));
    for (const part of ['tables', 'kitchen', 'tableTransfer', 'parcelCharges'] as const) {
      expect(partEnabled(allOn, part, 'food')).toBe(true);
      expect(partEnabled(allOn, part, 'retail')).toBe(false);
    }
    expect(partEnabled(allOn, 'billing', 'retail')).toBe(true);
  });

  it('gates each part on its own android_* switch', () => {
    const keys = Object.values(ANDROID_PARTS).map((p) => p.android);
    expect(new Set(keys).size).toBe(keys.length);
    expect(keys.every((k) => k.startsWith('android_'))).toBe(true);
  });
});

describe('business kind and labels', () => {
  it('reads the kind the server sent, else works it out from the type', () => {
    expect(businessKind({ business_kind: 'retail', industry: 'restaurant' })).toBe('retail');
    expect(businessKind({ industry: 'retail' })).toBe('retail');
    expect(businessKind({ industry: 'restaurant' })).toBe('food');
  });

  it('keeps an account from an older server (no type) on the restaurant wording', () => {
    expect(businessKind(null)).toBe('food');
    expect(businessKind({ industry: null })).toBe('food');
  });

  it('calls the product list Menu for food and Products for a shop', () => {
    expect(businessLabels('food').catalog).toBe('Menu');
    expect(businessLabels('retail').catalog).toBe('Products');
    expect(businessLabels('retail').onCatalog).not.toMatch(/menu/i);
    expect(catalogIcon('retail')).toBe('package-variant-closed');
  });

  it('offers exactly two types: Restaurant / Café and Retail', () => {
    expect(BUSINESS_TYPES.map((t) => [t.value, t.label, t.kind])).toEqual([
      ['restaurant', 'Restaurant / Café', 'food'],
      ['retail', 'Retail', 'retail'],
    ]);
  });
});
