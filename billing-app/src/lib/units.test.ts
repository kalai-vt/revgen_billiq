import { describe, expect, it } from 'vitest';
import { formatQuantityWithUnit, packLabel, unitAllowsDecimal, unitLabelForDocuments, unitSuffix } from '@/lib/units';

describe('units', () => {
  it('lets weighed and measured units take decimals, counted ones whole numbers', () => {
    expect(unitAllowsDecimal('kg')).toBe(true);
    expect(unitAllowsDecimal('l')).toBe(true);
    expect(unitAllowsDecimal('m')).toBe(true);
    expect(unitAllowsDecimal('pcs')).toBe(false);
    expect(unitAllowsDecimal('bag')).toBe(false);
    // Products from before units existed have none: whole numbers, as they always were.
    expect(unitAllowsDecimal(undefined)).toBe(false);
    expect(unitAllowsDecimal(null)).toBe(false);
  });

  it('never prints pieces, so bills look as they did before units', () => {
    expect(unitSuffix('pcs')).toBe('');
    expect(unitSuffix(undefined)).toBe('');
    expect(formatQuantityWithUnit(3, 'pcs')).toBe('3');
    expect(formatQuantityWithUnit(3, undefined)).toBe('3');
  });

  it('prints loose quantities with their unit and no float noise', () => {
    expect(formatQuantityWithUnit(2.5, 'kg')).toBe('2.5 kg');
    expect(formatQuantityWithUnit(0.1 + 0.2, 'kg')).toBe('0.3 kg');
    expect(formatQuantityWithUnit(45, 'kg')).toBe('45 kg');
    expect(formatQuantityWithUnit(1.25, 'l')).toBe('1.25 l');
  });

  it('labels the invoice Unit column "pc" for pieces, like the backend', () => {
    expect(unitLabelForDocuments('pcs')).toBe('pc');
    expect(unitLabelForDocuments(null)).toBe('pc');
    expect(unitLabelForDocuments('kg')).toBe('kg');
  });

  it('describes a pack only when it has both a name and a size', () => {
    expect(packLabel({ pack_label: 'Bag', pack_size: 45, unit: 'kg' })).toBe('Bag (45 kg)');
    expect(packLabel({ pack_label: 'Box', pack_size: 10, unit: 'pcs' })).toBe('Box (10)');
    expect(packLabel({ pack_label: 'Bag', pack_size: null, unit: 'kg' })).toBeNull();
    expect(packLabel({ pack_label: null, pack_size: 45, unit: 'kg' })).toBeNull();
  });
});
