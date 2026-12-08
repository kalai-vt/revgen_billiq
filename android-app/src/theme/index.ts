/** RevGen BillIQ design tokens — taken from the web app's `billing-app/src/index.css` (the
 * "Indigo Royal" theme) so the tablet and the web till look like one product. */
import type { TableStatus, KotStatus } from '@/features/restaurant/api';

export const colors = {
  background: '#FFFFFF',
  foreground: '#0A0A0A', // oklch(0.145 0 0)
  card: '#FFFFFF',
  primary: '#6C47FF',
  primaryForeground: '#FAFAFA',
  primaryPressed: '#5A36F0',
  muted: '#F5F4FB',
  mutedForeground: '#737373', // oklch(0.556 0 0)
  accent: '#F1EDFF',
  accentForeground: '#4E32B8',
  destructive: '#E7000B', // oklch(0.577 0.245 27.325)
  destructiveSoft: '#FEF2F2',
  border: '#E4E1F0',
  ring: '#6C47FF',
  sidebar: '#241B5E',
  sidebarForeground: '#EDEAFB',
  sidebarAccent: '#332766',
  sidebarPrimary: '#6C47FF',
  success: '#059669',
  successSoft: '#ECFDF5',
  warning: '#D97706',
  warningSoft: '#FFFBEB',
  info: '#2563EB',
  infoSoft: '#EFF6FF',
  overlay: 'rgba(16, 12, 40, 0.5)',
  /** Screen background behind cards — a faint lavender, so white cards stand out. */
  canvas: '#F5F4FA',
  /** Hairline edge for white cards on the canvas. */
  edge: 'rgba(36, 27, 94, 0.07)',
  /** Input fill. */
  field: '#FAF9FE',
  subtle: '#A3A1B5',
} as const;

export const radius = { sm: 8, md: 10, lg: 12, xl: 16, xxl: 22, full: 999 } as const;
export const space = { xs: 4, sm: 8, md: 12, lg: 16, xl: 24, xxl: 32 } as const;

/** Soft, tinted shadows (React Native's CSS `boxShadow`, New Architecture). */
export const shadow = {
  sm: '0px 1px 2px rgba(36, 27, 94, 0.06), 0px 1px 4px rgba(36, 27, 94, 0.04)',
  md: '0px 2px 6px rgba(36, 27, 94, 0.05), 0px 8px 24px rgba(36, 27, 94, 0.07)',
  lg: '0px 12px 32px rgba(36, 27, 94, 0.16), 0px 2px 8px rgba(36, 27, 94, 0.08)',
  primary: '0px 6px 16px rgba(108, 71, 255, 0.32)',
  bar: '0px -4px 20px rgba(36, 27, 94, 0.07)',
} as const;

/** Brand gradients (React Native's CSS `backgroundImage`). */
export const gradient = {
  brand: 'linear-gradient(135deg, #8463FF 0%, #6C47FF 48%, #5432E0 100%)',
  night: 'linear-gradient(160deg, #3A2C85 0%, #241B5E 60%, #1B1448 100%)',
  soft: 'linear-gradient(180deg, #F1EDFF 0%, #F5F4FA 100%)',
} as const;

export const fonts = {
  regular: 'Geist_400Regular',
  medium: 'Geist_500Medium',
  semibold: 'Geist_600SemiBold',
  bold: 'Geist_700Bold',
} as const;

/** Same mapping as the web Tables board (TablesPage.tsx): emerald/red/amber/blue/muted. */
export const tableStatusStyle: Record<TableStatus, { border: string; background: string; dot: string; label: string; foreground: string }> = {
  available: { border: '#6EE7B7', background: '#ECFDF5', dot: '#10B981', label: 'Available', foreground: '#047857' },
  occupied: { border: '#FCA5A5', background: '#FEF2F2', dot: '#EF4444', label: 'Occupied', foreground: '#B91C1C' },
  reserved: { border: '#FCD34D', background: '#FFFBEB', dot: '#F59E0B', label: 'Reserved', foreground: '#B45309' },
  billing: { border: '#93C5FD', background: '#EFF6FF', dot: '#3B82F6', label: 'Billing', foreground: '#1D4ED8' },
  cleaning: { border: colors.border, background: colors.muted, dot: '#A3A3A3', label: 'Cleaning', foreground: '#525252' },
};

export const kotStatusStyle: Record<KotStatus, { background: string; foreground: string; label: string }> = {
  pending: { background: colors.warningSoft, foreground: '#B45309', label: 'Pending' },
  preparing: { background: colors.infoSoft, foreground: '#1D4ED8', label: 'Preparing' },
  ready: { background: colors.successSoft, foreground: '#047857', label: 'Ready' },
  served: { background: colors.muted, foreground: colors.mutedForeground, label: 'Served' },
  cancelled: { background: colors.destructiveSoft, foreground: colors.destructive, label: 'Cancelled' },
};
