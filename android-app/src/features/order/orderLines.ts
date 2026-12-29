import type { OrderItem, RestaurantOrder } from '@/features/restaurant/api';

/** One row on the order ticket: every live line for the same product at the same price with the
 * same kitchen note. Tapping a menu card three times used to leave three identical "× 1" rows;
 * they now read as one "× 3" row. Orders that already hold duplicate lines (from before, or from
 * the web) are folded the same way. Lines with different notes stay separate — "less spicy" is a
 * different instruction to the kitchen. */
export interface OrderLineGroup {
  key: string;
  productId: string;
  name: string;
  unitPrice: number;
  notes: string | null;
  quantity: number;
  sent: number;
  unsent: number;
  lineTotal: number;
  /** The server lines behind this row, oldest first. */
  items: OrderItem[];
}

function noteOf(item: Pick<OrderItem, 'notes'>): string {
  return (item.notes ?? '').trim();
}

function groupKey(item: OrderItem): string {
  return JSON.stringify([item.product_id, item.unit_price, noteOf(item), item.fulfillment_mode, item.modifier_snapshot]);
}

function unsentOf(item: OrderItem): number {
  return Math.max(0, item.quantity - item.sent_quantity);
}

export function groupOrderItems(items: OrderItem[]): OrderLineGroup[] {
  const groups = new Map<string, OrderLineGroup>();
  for (const item of items) {
    if (item.is_cancelled) continue;
    const key = groupKey(item);
    let group = groups.get(key);
    if (!group) {
      group = {
        key,
        productId: item.product_id,
        name: item.product_name,
        unitPrice: item.effective_unit_price ?? item.unit_price,
        notes: noteOf(item) || null,
        quantity: 0,
        sent: 0,
        unsent: 0,
        lineTotal: 0,
        items: [],
      };
      groups.set(key, group);
    }
    group.quantity += item.quantity;
    group.sent += Math.min(item.sent_quantity, item.quantity);
    group.unsent += unsentOf(item);
    group.lineTotal += item.line_total ?? item.quantity * item.unit_price;
    group.items.push(item);
  }
  return [...groups.values()];
}

/** What one tap turns into on the server. */
export type LineChange =
  | { kind: 'add'; productId: string }
  | { kind: 'set'; itemId: string; quantity: number }
  | { kind: 'remove'; itemId: string }
  | { kind: 'cancel-sent'; itemId: string }
  | { kind: 'blocked'; message: string };

/** The line a +1 should grow: the newest one that still has units waiting for the kitchen (so the
 * next KOT carries the extra unit on the same row), else the newest line. */
function lineToGrow(items: OrderItem[]): OrderItem | undefined {
  const live = items.filter((i) => !i.is_cancelled);
  return [...live].reverse().find((i) => unsentOf(i) > 0) ?? live[live.length - 1];
}

/** +1 of a product from the menu: grow the plain line already on the order (no note, today's
 * price) instead of adding a duplicate row. The backend sends only `quantity - sent_quantity` to
 * the kitchen, so growing a line that was already sent still puts just the new unit on the next
 * KOT. */
export function planAddProduct(order: RestaurantOrder, product: { id: string; selling_price: number }): LineChange {
  const plain = order.items.filter(
    (i) => !i.is_cancelled && i.product_id === product.id && !noteOf(i)
      && !i.modifier_snapshot && (!i.fulfillment_mode || i.fulfillment_mode === (order.order_type === 'takeaway' ? 'parcel' : 'dine_in'))
      && i.unit_price === Number(product.selling_price),
  );
  const target = lineToGrow(plain);
  return target ? { kind: 'set', itemId: target.id, quantity: target.quantity + 1 } : { kind: 'add', productId: product.id };
}

/** +1 on a ticket row. */
export function planIncrementGroup(group: OrderLineGroup): LineChange {
  const target = lineToGrow(group.items);
  return target ? { kind: 'set', itemId: target.id, quantity: target.quantity + 1 } : { kind: 'add', productId: group.productId };
}

/** −1 of a set of lines: take it off the newest line that hasn't gone to the kitchen yet. Units
 * the kitchen already has can only come off by cancelling their KOT — the backend refuses
 * otherwise — so that case is explained instead of attempted. */
function planDecrement(items: OrderItem[], name: string): LineChange {
  const target = [...items].reverse().find((i) => !i.is_cancelled && unsentOf(i) > 0);
  if (!target) {
    const sent = items.find((item) => !item.is_cancelled && item.sent_quantity > 0);
    return sent ? { kind: 'cancel-sent', itemId: sent.id } : { kind: 'blocked', message: `${name} isn't on this order.` };
  }
  const next = Math.max(target.sent_quantity, target.quantity - 1);
  return next <= 0 ? { kind: 'remove', itemId: target.id } : { kind: 'set', itemId: target.id, quantity: next };
}

/** −1 of a product from the menu card. */
export function planRemoveProduct(order: RestaurantOrder, productId: string, name: string): LineChange {
  return planDecrement(
    order.items.filter((i) => i.product_id === productId),
    name,
  );
}

/** −1 on a ticket row. */
export function planDecrementGroup(group: OrderLineGroup): LineChange {
  return planDecrement(group.items, group.name);
}

/** Live quantity of each product on the order (menu card badges). */
export function productQuantities(order: RestaurantOrder | undefined): Map<string, number> {
  const map = new Map<string, number>();
  for (const item of order?.items ?? []) {
    if (!item.is_cancelled) map.set(item.product_id, (map.get(item.product_id) ?? 0) + item.quantity);
  }
  return map;
}

/** ±1 on a ticket row, planned against the order as it is when the tap's turn comes (the row
 * the cashier tapped is found again by its key, so queued taps never edit a stale line). */
export function planGroupStep(order: RestaurantOrder, groupKey: string, direction: 1 | -1): LineChange {
  const group = groupOrderItems(order.items).find((g) => g.key === groupKey);
  if (!group) return { kind: 'blocked', message: 'That item is no longer on this order.' };
  return direction === 1 ? planIncrementGroup(group) : planDecrementGroup(group);
}
