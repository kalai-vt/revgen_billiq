import {
  ChefHat,
  LayoutDashboard,
  LayoutGrid,
  Settings2,
  Package,
  PackagePlus,
  PackageSearch,
  ShoppingBag,
  ShoppingCart,
  Store,
  UserCircle,
  UtensilsCrossed,
  Receipt,
  Tags,
  Truck,
  Users,
  BarChart3,
  Bot,
  Boxes,
  History,
  ClipboardList,
  UploadCloud,
  Undo2,
  ScrollText,
  Wallet,
  TrendingUp,
  GitCompareArrows,
  type LucideIcon,
} from 'lucide-react';
import type { PlanId, UserRole } from '@/features/auth/api';
import { hasFeature, type PlanFeatures } from '@/features/plans/lib/planConfig';

export interface NavLeaf {
  to: string;
  label: string;
  icon: LucideIcon;
  roles: UserRole[];
  feature?: keyof PlanFeatures;
  /** Module key the RevGenIQ Admin Portal can toggle off per-tenant (Feature Management).
   * Absent means the leaf is always visible regardless of admin-controlled flags. */
  moduleKey?: string;
}

export interface NavGroup {
  label: string;
  icon: LucideIcon;
  children: NavLeaf[];
}

type NavEntry = NavLeaf | NavGroup;

export function isGroup(entry: NavEntry): entry is NavGroup {
  return 'children' in entry;
}

export const NAV_ENTRIES: NavEntry[] = [
  { to: '/team-performance', label: 'Team Performance', icon: LayoutDashboard, roles: ['owner', 'manager'], moduleKey: 'waiter_web' },
  { to: '/dashboard', label: 'Overview', icon: LayoutDashboard, roles: ['owner', 'manager'], moduleKey: 'reports_analytics' },
  { to: '/ai-assist', label: 'AI Assist', icon: Bot, roles: ['owner', 'manager'], moduleKey: 'ai_assistance' },
  {
    label: 'Sales',
    icon: ShoppingCart,
    children: [
      { to: '/pos', label: 'Billing', icon: ShoppingCart, roles: ['owner', 'manager', 'staff'], moduleKey: 'pos_billing' },
      { to: '/invoices', label: 'Invoices', icon: Receipt, roles: ['owner', 'manager', 'staff'], moduleKey: 'pos_billing' },
      { to: '/returns', label: 'Returns & Refunds', icon: Undo2, roles: ['owner', 'manager', 'staff'], moduleKey: 'returns' },
      { to: '/outstanding', label: 'Outstanding', icon: Wallet, roles: ['owner', 'manager'], moduleKey: 'payments_credit' },
    ],
  },
  {
    // Dine-in table service. A separate section rather than a change to Billing: counter sales
    // keep working exactly as they do for every other business type, and only tenants with the
    // Restaurant module enabled ever see this.
    label: 'Restaurant',
    icon: UtensilsCrossed,
    children: [
      { to: '/restaurant/tables', label: 'Tables', icon: LayoutGrid, roles: ['owner', 'manager', 'staff'], moduleKey: 'restaurant' },
      { to: '/restaurant/takeaway', label: 'Takeaway', icon: ShoppingBag, roles: ['owner', 'manager', 'staff'], moduleKey: 'restaurant' },
      { to: '/restaurant/kitchen', label: 'Kitchen KOT', icon: ChefHat, roles: ['owner', 'manager', 'staff'], moduleKey: 'kot' },
      { to: '/restaurant/setup', label: 'Table Setup', icon: Settings2, roles: ['owner', 'manager'], moduleKey: 'table_management' },
    ],
  },
  {
    label: 'Catalog',
    icon: Package,
    children: [
      { to: '/categories', label: 'Categories', icon: Tags, roles: ['owner', 'manager', 'staff'], moduleKey: 'categories' },
      { to: '/products', label: 'Products', icon: Package, roles: ['owner', 'manager', 'staff'], moduleKey: 'products' },
    ],
  },
  {
    label: 'Inventory',
    icon: Boxes,
    children: [
      { to: '/inventory', label: 'Overview', icon: LayoutDashboard, roles: ['owner', 'manager', 'staff'], moduleKey: 'inventory' },
      { to: '/inventory/products', label: 'Inventory List', icon: Boxes, roles: ['owner', 'manager', 'staff'], moduleKey: 'inventory' },
      { to: '/inventory/history', label: 'Stock History', icon: History, roles: ['owner', 'manager', 'staff'], moduleKey: 'inventory' },
      { to: '/inventory/import', label: 'Import Inventory', icon: UploadCloud, roles: ['owner', 'manager'], moduleKey: 'inventory' },
      { to: '/inventory/import-history', label: 'Import History', icon: ClipboardList, roles: ['owner', 'manager'], moduleKey: 'inventory' },
    ],
  },
  { to: '/customers', label: 'Customers', icon: Users, roles: ['owner', 'manager', 'staff'], moduleKey: 'customers' },
  {
    label: 'Procurement',
    icon: Truck,
    children: [
      { to: '/procurement/dashboard', label: 'Dashboard', icon: LayoutDashboard, roles: ['owner', 'manager'], moduleKey: 'procurement' },
      { to: '/procurement/vendors', label: 'Vendors', icon: Truck, roles: ['owner', 'manager', 'staff'], moduleKey: 'vendors' },
      { to: '/procurement/purchases', label: 'Purchase Entry', icon: PackagePlus, roles: ['owner', 'manager', 'staff'], moduleKey: 'purchase_entries' },
      { to: '/procurement/returns', label: 'Purchase Returns', icon: Undo2, roles: ['owner', 'manager', 'staff'], moduleKey: 'purchase_returns' },
      { to: '/procurement/vendor-payments', label: 'Vendor Payments', icon: Wallet, roles: ['owner', 'manager', 'staff'], moduleKey: 'vendor_payments' },
      { to: '/procurement/analytics', label: 'Procurement Analytics', icon: TrendingUp, roles: ['owner', 'manager'], moduleKey: 'procurement_analytics' },
      { to: '/procurement/reports', label: 'Procurement Reports', icon: ClipboardList, roles: ['owner', 'manager'], moduleKey: 'procurement_reports' },
    ],
  },
  {
    label: 'Commerce',
    icon: ShoppingBag,
    children: [
      { to: '/commerce/dashboard', label: 'Dashboard', icon: LayoutDashboard, roles: ['owner', 'manager'], moduleKey: 'commerce_analytics' },
      { to: '/commerce/swiggy', label: 'Swiggy', icon: UtensilsCrossed, roles: ['owner', 'manager'], moduleKey: 'commerce_swiggy' },
      { to: '/commerce/zomato', label: 'Zomato', icon: Store, roles: ['owner', 'manager'], moduleKey: 'commerce_zomato' },
      { to: '/commerce/orders', label: 'Orders', icon: ShoppingBag, roles: ['owner', 'manager', 'staff'], moduleKey: 'commerce' },
      { to: '/commerce/product-mapping', label: 'Product Mapping', icon: PackageSearch, roles: ['owner', 'manager'], moduleKey: 'commerce' },
    ],
  },
  {
    label: 'Analytics',
    icon: BarChart3,
    children: [
      {
        to: '/analytics/advanced',
        label: 'Advanced Analytics',
        icon: TrendingUp,
        roles: ['owner', 'manager'],
        feature: 'advanced_analytics',
        moduleKey: 'advanced_analytics',
      },
      {
        to: '/analytics/trends',
        label: 'Trend Comparison',
        icon: GitCompareArrows,
        roles: ['owner', 'manager'],
        moduleKey: 'trend_comparison',
      },
    ],
  },
  { to: '/activity-log', label: 'Activity Log', icon: ScrollText, roles: ['owner', 'manager'], moduleKey: 'activity_log' },
  { to: '/settings', label: 'Settings', icon: UserCircle, roles: ['owner', 'manager', 'staff'] },
];

export function isLeafVisible(
  leaf: NavLeaf,
  role: UserRole | undefined,
  plan: PlanId | null,
  featureFlags?: Record<string, boolean>,
): boolean {
  if (role && !leaf.roles.includes(role)) return false;

  // No resolved flag map means we do not know what this tenant has, so nothing gated is shown.
  // The old code passed `undefined` straight through to the optional reads below, where "no
  // entry for this key" means "enabled" — so a feature-flags request that failed rendered the
  // customer every module in the product, including ones an admin had explicitly switched off.
  // Callers must show a skeleton (or a retry) until the map arrives rather than relying on this,
  // but the predicate fails closed so a missed caller can never open a module by accident.
  if (!featureFlags) return !leaf.feature && !leaf.moduleKey;
  if (leaf.moduleKey === 'ai_assistance') return featureFlags.ai_assistance === true;

  if (leaf.feature) {
    // The Admin Portal's Feature Management page can enable some plan-tier features per-tenant
    // (e.g. "advanced_analytics"), overriding the plan default — when we have a resolved flag
    // for this exact key, it's authoritative. Keys with no matching admin module (e.g. a plan
    // feature that isn't independently toggleable) aren't in this map, so they fall back to the
    // static plan check.
    const override = featureFlags[leaf.feature];
    const enabled = override !== undefined ? override : hasFeature(plan, leaf.feature);
    if (!enabled) return false;
  }
  if (leaf.moduleKey && featureFlags[leaf.moduleKey] === false) return false;
  return true;
}
