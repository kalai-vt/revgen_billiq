import type { OrderItem, RestaurantOrder } from '@/features/restaurant/api';
import {
  groupOrderItems,
  planAddProduct,
  planGroupStep,
  planRemoveProduct,
  productQuantities,
} from '../orderLines';

let seq = 0;
function item(partial: Partial<OrderItem> & { product_id: string }): OrderItem {
  seq += 1;
  return {
    id: `item-${seq}`,
    product_name: partial.product_id === 'shake' ? 'Apple Milk Shake' : 'Juice',
    identifier_value: null,
    quantity: 1,
    unit_price: 120,
    tax_rate_percent: 0,
    notes: null,
    sent_quantity: 0,
    is_cancelled: false,
    line_total: (partial.quantity ?? 1) * (partial.unit_price ?? 120),
    ...partial,
  };
}

function order(items: OrderItem[]): RestaurantOrder {
  return { id: 'o1', items, kots: [], status: 'open' } as unknown as RestaurantOrder;
}

const shake = { id: 'shake', name: 'Apple Milk Shake', selling_price: 120 };

describe('groupOrderItems', () => {
  it('folds duplicate lines of one item into a single × qty row', () => {
    const groups = groupOrderItems([
      item({ product_id: 'shake' }),
      item({ product_id: 'shake' }),
      item({ product_id: 'shake' }),
      item({ product_id: 'juice', unit_price: 110 }),
    ]);
    expect(groups).toHaveLength(2);
    expect(groups[0]).toMatchObject({ productId: 'shake', quantity: 3, unsent: 3, sent: 0, lineTotal: 360 });
    expect(groups[0].items).toHaveLength(3);
    expect(groups[1]).toMatchObject({ productId: 'juice', quantity: 1 });
  });

  it('keeps lines with a different note or price apart, and drops cancelled ones', () => {
    const groups = groupOrderItems([
      item({ product_id: 'shake' }),
      item({ product_id: 'shake', notes: 'less sugar' }),
      item({ product_id: 'shake', unit_price: 100 }),
      item({ product_id: 'shake', is_cancelled: true }),
    ]);
    expect(groups.map((g) => [g.notes, g.unitPrice, g.quantity])).toEqual([
      [null, 120, 1],
      ['less sugar', 120, 1],
      [null, 100, 1],
    ]);
  });

  it('adds up what the kitchen already has and what is new', () => {
    const [group] = groupOrderItems([
      item({ product_id: 'shake', quantity: 2, sent_quantity: 2 }),
      item({ product_id: 'shake', quantity: 1 }),
    ]);
    expect(group).toMatchObject({ quantity: 3, sent: 2, unsent: 1 });
  });
});

describe('planAddProduct (+ on a menu card)', () => {
  it('adds a new line for an item not on the order', () => {
    expect(planAddProduct(order([]), shake)).toEqual({ kind: 'add', productId: 'shake' });
  });

  it('grows the existing line instead of adding a duplicate row', () => {
    const line = item({ product_id: 'shake', quantity: 2 });
    expect(planAddProduct(order([line]), shake)).toEqual({ kind: 'set', itemId: line.id, quantity: 3 });
  });

  it('prefers the line still waiting for the kitchen over one already sent', () => {
    const sent = item({ product_id: 'shake', quantity: 1, sent_quantity: 1 });
    const fresh = item({ product_id: 'shake', quantity: 1 });
    expect(planAddProduct(order([fresh, sent]), shake)).toEqual({ kind: 'set', itemId: fresh.id, quantity: 2 });
  });

  it('grows a sent line too (the next KOT carries only the new unit)', () => {
    const sent = item({ product_id: 'shake', quantity: 2, sent_quantity: 2 });
    expect(planAddProduct(order([sent]), shake)).toEqual({ kind: 'set', itemId: sent.id, quantity: 3 });
  });

  it("doesn't merge into a line with a kitchen note or an old price", () => {
    const noted = item({ product_id: 'shake', notes: 'no ice' });
    const oldPrice = item({ product_id: 'shake', unit_price: 100 });
    expect(planAddProduct(order([noted, oldPrice]), shake)).toEqual({ kind: 'add', productId: 'shake' });
  });
});

describe('planRemoveProduct (− on a menu card)', () => {
  it('reduces the newest unsent line', () => {
    const older = item({ product_id: 'shake', quantity: 2 });
    const newer = item({ product_id: 'shake', quantity: 3 });
    expect(planRemoveProduct(order([older, newer]), 'shake', 'Apple Milk Shake')).toEqual({ kind: 'set', itemId: newer.id, quantity: 2 });
  });

  it('removes a line that reaches zero', () => {
    const line = item({ product_id: 'shake', quantity: 1 });
    expect(planRemoveProduct(order([line]), 'shake', 'Apple Milk Shake')).toEqual({ kind: 'remove', itemId: line.id });
  });

  it('takes only unsent units off a partly sent line', () => {
    const line = item({ product_id: 'shake', quantity: 3, sent_quantity: 1 });
    expect(planRemoveProduct(order([line]), 'shake', 'Apple Milk Shake')).toEqual({ kind: 'set', itemId: line.id, quantity: 2 });
  });

  it('explains instead of trying when everything is already with the kitchen', () => {
    const line = item({ product_id: 'shake', quantity: 2, sent_quantity: 2 });
    const change = planRemoveProduct(order([line]), 'shake', 'Apple Milk Shake');
    expect(change.kind).toBe('blocked');
    expect(change.kind === 'blocked' && change.message).toMatch(/Cancel its KOT/);
  });
});

describe('planGroupStep (± on a ticket row)', () => {
  it('re-finds the row in the latest order, so queued taps build on each other', () => {
    const line = item({ product_id: 'shake', quantity: 1 });
    const [group] = groupOrderItems([line]);
    // The first tap landed: the server now says 2. The second tap must ask for 3, not 2 again.
    const after = order([{ ...line, quantity: 2 }]);
    expect(planGroupStep(after, group.key, 1)).toEqual({ kind: 'set', itemId: line.id, quantity: 3 });
    expect(planGroupStep(after, group.key, -1)).toEqual({ kind: 'set', itemId: line.id, quantity: 1 });
  });

  it('reports a row that disappeared meanwhile', () => {
    expect(planGroupStep(order([]), 'shake|120|', 1).kind).toBe('blocked');
  });
});

describe('productQuantities', () => {
  it('sums live lines per product for the menu badges', () => {
    const q = productQuantities(
      order([
        item({ product_id: 'shake', quantity: 2 }),
        item({ product_id: 'shake', quantity: 1 }),
        item({ product_id: 'shake', quantity: 5, is_cancelled: true }),
      ]),
    );
    expect(q.get('shake')).toBe(3);
  });
});
