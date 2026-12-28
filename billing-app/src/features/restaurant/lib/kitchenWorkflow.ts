import type { KotStatus } from '@/features/restaurant/api';

const STANDARD_ACTIONS = {
  pending: { next: 'preparing', label: 'Start preparing' },
  preparing: { next: 'ready', label: 'Mark ready' },
  ready: { next: 'served', label: 'Mark served' },
} satisfies Partial<Record<KotStatus, { next: KotStatus; label: string }>>;

export function kitchenTicketAction(status: KotStatus, simplified: boolean, cancellation = false) {
  if (cancellation && status !== 'served' && status !== 'cancelled') return { label: 'Acknowledge cancellation', next: 'served' as const };
  if (status === 'served' || status === 'cancelled') return null;
  return simplified ? { next: 'served' as const, label: 'Complete ticket' } : STANDARD_ACTIONS[status];
}

export const KITCHEN_WORKFLOW_LABEL = 'Simplified kitchen workflow';
export const KITCHEN_WORKFLOW_DESCRIPTION = 'Close kitchen tickets in one tap. This setting applies to web and Android for this cafe.';
