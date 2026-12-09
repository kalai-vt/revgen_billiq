import { useMemo, useState, type ReactNode } from 'react';
import { Modal, Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { Feather, MaterialCommunityIcons } from '@expo/vector-icons';
import { router } from 'expo-router';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import * as analyticsApi from '@/features/analytics/api';
import * as restaurantApi from '@/features/restaurant/api';
import { BrandBar, ConnectionBanner, Header } from '~/components/chrome';
import { AppText, Card, CardHeader, ErrorState, IconTile, LoadingState, Row, SectionHeader, formatQuantity, type GlyphName, type IconName } from '~/components/ui';
import { BarRow, ColumnChart, Donut, LineChart, Meter, Readout, SegmentBar, Swatch } from '~/features/overview/charts';
import {
  PAYMENT_STYLE,
  RANGES,
  compactCount,
  compactMoney,
  hourWindow,
  hourlyOrderPoints,
  hourlyRevenuePoints,
  isoDate,
  paymentParts,
  rangeDates,
  rangeLabel,
  trendPoints,
  type ChartPoint,
  type PaymentKey,
  type Range,
} from '~/features/overview/overviewData';
import { useTopProducts } from '~/features/overview/useTopProducts';
import { dateTime, errorMessage, money } from '~/lib/format';
import { columnsFor, useLayout } from '~/lib/layout';
import { useAndroidPart } from '~/lib/modules';
import { SYNC_INTERVAL_MS } from '~/lib/query';
import { colors, fonts, gradient, radius, shadow, space } from '~/theme';

function Kpi({ icon, label, value, tint = colors.primary }: { icon: IconName; label: string; value: string; tint?: string }) {
  return (
    <Card style={styles.kpi}>
      <IconTile name={icon} tint={tint} size={36} />
      <View style={{ gap: 2 }}>
        <AppText variant="caption">{label}</AppText>
        <Text style={styles.kpiValue} numberOfLines={1} adjustsFontSizeToFit>
          {value}
        </Text>
      </View>
    </Card>
  );
}

/** Today ▾ — the one date control; it scopes every card on the screen. */
function RangePicker({ value, onChange }: { value: Range; onChange: (range: Range) => void }) {
  const [open, setOpen] = useState(false);
  const insets = useSafeAreaInsets();
  const { isTablet } = useLayout();
  return (
    <>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`Date range: ${rangeLabel(value)}. Change`}
        onPress={() => setOpen(true)}
        style={({ pressed }) => [styles.rangePill, pressed && { backgroundColor: colors.accent }]}
      >
        <MaterialCommunityIcons name="calendar-range" size={16} color={colors.primary} />
        <Text style={styles.rangePillText}>{rangeLabel(value)}</Text>
        <MaterialCommunityIcons name="chevron-down" size={18} color={colors.foreground} />
      </Pressable>
      <Modal visible={open} transparent animationType="fade" onRequestClose={() => setOpen(false)} statusBarTranslucent>
        <Pressable style={[styles.menuOverlay, { paddingTop: insets.top + (isTablet ? 64 : 118) }]} onPress={() => setOpen(false)} accessibilityLabel="Close">
          <View style={styles.menu}>
            <Text style={styles.menuTitle}>Show sales for</Text>
            {RANGES.map((r) => {
              const active = r.value === value;
              return (
                <Pressable
                  key={r.value}
                  accessibilityRole="button"
                  accessibilityState={{ selected: active }}
                  onPress={() => {
                    setOpen(false);
                    onChange(r.value);
                  }}
                  style={({ pressed }) => [styles.menuRow, pressed && { backgroundColor: colors.muted }]}
                >
                  <Text style={[styles.menuRowText, active && { fontFamily: fonts.semibold }]}>{r.label}</Text>
                  {active ? <MaterialCommunityIcons name="check" size={18} color={colors.primary} /> : null}
                </Pressable>
              );
            })}
          </View>
        </Pressable>
      </Modal>
    </>
  );
}

function ChartCard({
  icon,
  glyph,
  tint,
  title,
  subtitle,
  right,
  children,
  style,
}: {
  icon: IconName;
  glyph: GlyphName;
  tint?: string;
  title: string;
  subtitle?: string;
  right?: ReactNode;
  children: ReactNode;
  style?: object;
}) {
  return (
    <Card style={[{ gap: space.md, flexGrow: 1 }, style]}>
      <CardHeader icon={icon} glyph={glyph} tint={tint} title={title} subtitle={subtitle} right={right} />
      {children}
    </Card>
  );
}

function Empty({ text }: { text: string }) {
  return (
    <View style={styles.empty}>
      <AppText variant="caption" style={{ textAlign: 'center' }}>
        {text}
      </AppText>
    </View>
  );
}

function peakOf(points: ChartPoint[]): ChartPoint | null {
  return points.reduce<ChartPoint | null>((best, p) => (p.value > 0 && (!best || p.value > best.value) ? p : best), null);
}

function shortDate(iso: string): string {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(y, m - 1, d).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' });
}

export default function DashboardScreen() {
  const { width, isTablet, gutter } = useLayout();
  const [range, setRange] = useState<Range>('today');
  // Recomputed when the calendar day changes, so "Today" left open overnight moves on.
  const day = isoDate(new Date());
  const dates = useMemo(() => rangeDates(range, new Date(`${day}T12:00:00`)), [range, day]);
  const [trendSel, setTrendSel] = useState<number | null>(null);
  const [ordersSel, setOrdersSel] = useState<number | null>(null);
  const [paySel, setPaySel] = useState<PaymentKey | null>(null);

  const changeRange = (next: Range) => {
    setRange(next);
    setTrendSel(null);
    setOrdersSel(null);
    setPaySel(null);
  };

  const dashboard = useQuery({
    queryKey: ['analytics', 'dashboard', dates.from, dates.to],
    queryFn: () => analyticsApi.getDashboard(dates.from, dates.to),
    refetchInterval: 60_000,
    // Switching range keeps the last numbers on screen (dimmed) instead of flashing a spinner.
    placeholderData: keepPreviousData,
  });
  const top = useTopProducts(dates.from, dates.to);
  // Live table and kitchen numbers only where those parts are on — a shop has neither, and asking
  // anyway just collects 402s every few seconds.
  const tablesOn = useAndroidPart('tables');
  const kitchenOn = useAndroidPart('kitchen');
  const layout = useQuery({ queryKey: ['restaurant', 'layout'], queryFn: restaurantApi.getLayout, refetchInterval: SYNC_INTERVAL_MS, enabled: tablesOn });
  const kots = useQuery({ queryKey: ['restaurant', 'kots'], queryFn: () => restaurantApi.listKots(), refetchInterval: SYNC_INTERVAL_MS, enabled: kitchenOn });

  const tables = (layout.data ?? []).flatMap((f) => f.tables).filter((t) => t.is_active);
  const occupied = tables.filter((t) => t.status === 'occupied' || t.status === 'billing').length;
  const runningTotal = tables.reduce((sum, t) => sum + (t.active_order_total ?? 0), 0);
  const liveKots = (kots.data ?? []).filter((k) => k.status !== 'served' && k.status !== 'cancelled').length;

  const data = dashboard.data;
  const k = data?.kpis;
  const available = width - (isTablet ? 100 : 0) - gutter * 2;
  const kpiColumns = columnsFor(available, isTablet ? 210 : 150, 4);
  const cell = { width: `${100 / kpiColumns}%` as const, padding: 5 };
  const twoUp = available >= 760;
  const half = twoUp ? { width: '50%' as const, padding: space.sm } : { width: '100%' as const, paddingVertical: space.sm };

  // ---- Series for the two time charts: by hour for one day, by day (or week) otherwise. ----
  const isToday = range === 'today' || (range === 'month' && dates.singleDay);
  const hours = data && dates.singleDay ? hourWindow(data.hourly_sales, isToday ? new Date().getHours() : null) : [];
  const revenuePoints: ChartPoint[] = data ? (dates.singleDay ? hourlyRevenuePoints(hours) : trendPoints(data.sales_trend, 'revenue')) : [];
  const orderPoints: ChartPoint[] = data ? (dates.singleDay ? hourlyOrderPoints(hours) : trendPoints(data.sales_trend, 'orders')) : [];
  const hasSales = revenuePoints.some((p) => p.value !== 0) || orderPoints.some((p) => p.value > 0);
  const bucketWord = dates.singleDay ? 'hour' : data?.meta.granularity === 'week' ? 'week' : data?.meta.granularity === 'month' ? 'month' : 'day';
  const revenuePeak = peakOf(revenuePoints);
  const ordersPeak = peakOf(orderPoints);
  const totalOrders = orderPoints.reduce((sum, p) => sum + p.value, 0);

  // ---- Payments ----
  let payments = data ? paymentParts(data.payment_methods) : [];
  if (data && payments.length === 0 && k) {
    payments = paymentParts([
      { method: 'upi', amount: k.upi_payments, count: 0 },
      { method: 'card', amount: k.card_payments, count: 0 },
      { method: 'cash', amount: k.cash_sales, count: 0 },
    ]);
  }
  const paymentsTotal = payments.reduce((sum, p) => sum + p.amount, 0);

  // ---- Best sellers: the top 10 ranked from bills, or the server's exact top 5 on huge ranges. ----
  // (If the bills and the summary disagree about there being any sales at all, trust the summary.)
  const ranked = top.data?.complete && (top.data.products.length > 0 || (data?.top_products.length ?? 0) === 0) ? top.data.products : null;
  const bestSellers = ranked ?? data?.top_products ?? [];
  const bestTitle = ranked ? 'Top 10 products' : 'Top products';
  const bestMax = Math.max(0, ...bestSellers.map((p) => p.qty_sold));

  const categories = data?.top_categories ?? [];
  const categoriesMax = Math.max(0, ...categories.map((c) => c.revenue));
  const staff = data?.sales_by_employee ?? [];
  const staffMax = Math.max(0, ...staff.map((s) => s.revenue));
  const retention = data?.customer_retention;
  const discounts = data?.discount_analysis;
  const taxRows = (data?.tax_breakdown ?? []).filter((t) => t.taxable_amount !== 0 || t.tax_amount !== 0);
  const taxTotal = taxRows.reduce((sum, t) => sum + t.tax_amount, 0);
  const recent = data?.recent_invoices ?? [];

  const subtitle = dates.from === dates.to ? `${rangeLabel(range)} · ${shortDate(dates.from)}` : `${shortDate(dates.from)} – ${shortDate(dates.to)}`;

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: colors.canvas }} edges={['top', 'left', 'right']}>
      <ConnectionBanner />
      <BrandBar />
      <Header title="Overview" icon="chart-bar" subtitle={subtitle} right={<RangePicker value={range} onChange={changeRange} />} />
      <ScrollView
        contentContainerStyle={{ padding: gutter, paddingTop: space.xs, gap: space.lg, paddingBottom: space.xxl }}
        refreshControl={
          <RefreshControl
            refreshing={dashboard.isRefetching && !dashboard.isPlaceholderData}
            onRefresh={() => {
              void dashboard.refetch();
              void top.refetch();
              void layout.refetch();
              void kots.refetch();
            }}
            colors={[colors.primary]}
          />
        }
      >
        <View style={styles.hero}>
          <View style={[styles.heroRing, { right: -40, top: -50 }]} />
          <View style={[styles.heroRing, { right: 60, bottom: -80, width: 160, height: 160, borderRadius: 80 }]} />
          <Row style={{ gap: 8 }}>
            <View style={styles.heroIcon}>
              <Feather name="trending-up" size={16} color="#FFFFFF" />
            </View>
            <Text style={styles.heroLabel}>Total sales · {rangeLabel(range).toLowerCase()}</Text>
          </Row>
          <Text style={[styles.heroValue, dashboard.isPlaceholderData && { opacity: 0.6 }]} numberOfLines={1} adjustsFontSizeToFit>
            {k ? money(k.total_sales) : '—'}
          </Text>
          <Row style={{ gap: space.lg, flexWrap: 'wrap' }}>
            <View>
              <Text style={styles.heroStatValue}>{k ? String(k.total_orders) : '—'}</Text>
              <Text style={styles.heroStatLabel}>Orders</Text>
            </View>
            <View style={styles.heroDivider} />
            <View>
              <Text style={styles.heroStatValue}>{k ? money(k.average_order_value) : '—'}</Text>
              <Text style={styles.heroStatLabel}>Avg. order</Text>
            </View>
            <View style={styles.heroDivider} />
            <View>
              <Text style={styles.heroStatValue}>{k ? money(k.tax_collected) : '—'}</Text>
              <Text style={styles.heroStatLabel}>Tax</Text>
            </View>
          </Row>
        </View>

        <View style={{ gap: space.sm }}>
          {/* Restaurants see the floor as it is now; a shop sees the period's counter numbers. */}
          <SectionHeader title={tablesOn || kitchenOn ? 'Right now' : 'At a glance'} />
          <View style={styles.grid}>
            {tablesOn ? (
              <>
                <View style={cell}>
                  <Kpi icon="grid" label="Tables in use" value={`${occupied} / ${tables.length}`} tint={colors.warning} />
                </View>
                <View style={cell}>
                  <Kpi icon="clock" label="Running tabs" value={money(runningTotal)} tint={colors.info} />
                </View>
              </>
            ) : null}
            {kitchenOn ? (
              <View style={cell}>
                <Kpi icon="clipboard" label="Open kitchen tickets" value={String(liveKots)} tint={colors.success} />
              </View>
            ) : null}
            {k && !tablesOn ? (
              <>
                <View style={cell}>
                  <Kpi icon="package" label="Items sold" value={formatQuantity(k.total_units_sold)} tint={colors.warning} />
                </View>
                <View style={cell}>
                  <Kpi icon="user-plus" label="New customers" value={String(k.new_customers)} tint={colors.info} />
                </View>
                {!kitchenOn ? (
                  <View style={cell}>
                    <Kpi icon="rotate-ccw" label="Returns" value={money(k.returned_amount)} tint={colors.success} />
                  </View>
                ) : null}
              </>
            ) : null}
            {k ? (
              <View style={cell}>
                <Kpi icon="tag" label="Discounts given" value={money(k.discount_amount)} tint="#DB2777" />
              </View>
            ) : null}
          </View>
        </View>

        {dashboard.isPending ? (
          <LoadingState label="Loading sales…" />
        ) : dashboard.error && !data ? (
          <ErrorState message={errorMessage(dashboard.error)} onRetry={() => dashboard.refetch()} />
        ) : data && k ? (
          <View style={{ gap: space.sm }}>
            <SectionHeader title="Insights" />
            <View style={[styles.cards, dashboard.isPlaceholderData && { opacity: 0.55 }]}>
              {/* 1 · Line: sales over time */}
              <View style={half}>
                <ChartCard icon="trending-up" glyph="chart-line" title="Sales trend" subtitle={`Sales per ${bucketWord}`}>
                  {hasSales ? (
                    <>
                      {trendSel != null && revenuePoints[trendSel] ? (
                        <Readout
                          value={money(revenuePoints[trendSel].value)}
                          label={`${revenuePoints[trendSel].label} · ${orderPoints[trendSel]?.value ?? 0} orders`}
                        />
                      ) : (
                        <Readout value={revenuePeak ? money(revenuePeak.value) : money(0)} label={revenuePeak ? `best ${bucketWord} · ${revenuePeak.label}` : undefined} />
                      )}
                      <LineChart
                        points={revenuePoints}
                        selected={trendSel}
                        onSelect={setTrendSel}
                        formatTick={compactMoney}
                        describe={(p) => `${p.label}: ${money(p.value)}`}
                      />
                    </>
                  ) : (
                    <Empty text="No sales in this period yet." />
                  )}
                </ChartCard>
              </View>

              {/* 2 · Bars: orders per hour/day */}
              <View style={half}>
                <ChartCard icon="bar-chart-2" glyph="chart-bar" tint={colors.info} title={dates.singleDay ? 'Orders by hour' : `Orders per ${bucketWord}`} subtitle={`${totalOrders} orders`}>
                  {hasSales ? (
                    <>
                      {ordersSel != null && orderPoints[ordersSel] ? (
                        <Readout value={`${orderPoints[ordersSel].value} orders`} label={orderPoints[ordersSel].label} />
                      ) : (
                        <Readout value={ordersPeak ? `${ordersPeak.value} orders` : '0 orders'} label={ordersPeak ? `busiest ${bucketWord} · ${ordersPeak.label}` : undefined} />
                      )}
                      <ColumnChart
                        points={orderPoints}
                        selected={ordersSel}
                        onSelect={setOrdersSel}
                        formatTick={compactCount}
                        describe={(p) => `${p.label}: ${p.value} orders`}
                      />
                    </>
                  ) : (
                    <Empty text="No orders in this period yet." />
                  )}
                </ChartCard>
              </View>

              {/* 3 · Donut: how customers paid */}
              <View style={half}>
                <ChartCard icon="credit-card" glyph="chart-donut" tint={colors.success} title="Payment methods" subtitle="Share of money collected">
                  {payments.length === 0 ? (
                    <Empty text="No payments in this period yet." />
                  ) : (
                    <View style={[styles.donutRow, !twoUp && width < 420 && { flexDirection: 'column' }]}>
                      <Donut
                        parts={payments.map((p) => ({ key: p.key, label: p.label, value: p.amount, color: p.color }))}
                        selected={paySel}
                        center={
                          <>
                            <Text style={styles.donutValue} numberOfLines={1} adjustsFontSizeToFit>
                              {compactMoney(paySel ? (payments.find((p) => p.key === paySel)?.amount ?? 0) : paymentsTotal)}
                            </Text>
                            <Text style={styles.donutLabel}>{paySel ? PAYMENT_STYLE[paySel].label : 'collected'}</Text>
                          </>
                        }
                      />
                      <View style={{ flex: 1, alignSelf: 'stretch', gap: 2 }}>
                        {payments.map((p) => {
                          const share = paymentsTotal > 0 ? Math.round((p.amount / paymentsTotal) * 100) : 0;
                          const active = paySel === p.key;
                          return (
                            <Pressable
                              key={p.key}
                              accessibilityRole="button"
                              accessibilityLabel={`${p.label}: ${money(p.amount)}, ${share}%`}
                              onPress={() => setPaySel(active ? null : p.key)}
                              style={({ pressed }) => [styles.legendRow, (pressed || active) && { backgroundColor: colors.muted }]}
                            >
                              <Swatch color={p.color} />
                              <View style={{ flex: 1 }}>
                                <Text style={styles.legendName}>{p.label}</Text>
                                {p.count > 0 ? <Text style={styles.legendSub}>{p.count} bills</Text> : null}
                              </View>
                              <Text style={styles.legendShare}>{share}%</Text>
                              <Text style={styles.legendAmount}>{money(p.amount)}</Text>
                            </Pressable>
                          );
                        })}
                      </View>
                    </View>
                  )}
                </ChartCard>
              </View>

              {/* 4 · Ranked bars: best sellers */}
              <View style={half}>
                <ChartCard
                  icon="award"
                  glyph="trophy-outline"
                  tint={colors.warning}
                  title={bestTitle}
                  subtitle={ranked ? 'By quantity sold' : top.isPending ? 'By quantity sold · loading top 10…' : 'By quantity sold (top 5 for long ranges)'}
                >
                  {bestSellers.length === 0 ? (
                    <Empty text="No items sold in this period yet." />
                  ) : (
                    <View>
                      {bestSellers.map((p, i) => (
                        <BarRow
                          key={p.product_id}
                          rank={i + 1}
                          label={p.name}
                          figure={`${compactCount(p.qty_sold)} sold`}
                          detail={money(p.revenue)}
                          value={p.qty_sold}
                          max={bestMax}
                        />
                      ))}
                    </View>
                  )}
                </ChartCard>
              </View>

              {/* 5 · Ranked bars: categories */}
              <View style={half}>
                <ChartCard icon="layers" glyph="shape-outline" tint="#7C3AED" title="Top categories" subtitle="By sales">
                  {categories.length === 0 ? (
                    <Empty text="No category sales in this period yet." />
                  ) : (
                    <View>
                      {categories.map((c) => (
                        <BarRow
                          key={c.category_id ?? c.name}
                          label={c.name || 'Uncategorised'}
                          figure={money(c.revenue)}
                          detail={`${compactCount(c.qty_sold)} items`}
                          value={c.revenue}
                          max={categoriesMax}
                        />
                      ))}
                    </View>
                  )}
                </ChartCard>
              </View>

              {/* 6 · Ranked bars: staff */}
              <View style={half}>
                <ChartCard icon="users" glyph="account-tie-outline" tint={colors.info} title="Sales by staff" subtitle="Who billed what">
                  {staff.length === 0 ? (
                    <Empty text="No bills in this period yet." />
                  ) : (
                    <View>
                      {staff.map((s) => (
                        <BarRow
                          key={s.user_id}
                          label={s.name || 'Staff'}
                          figure={money(s.revenue)}
                          detail={`${s.order_count} bills`}
                          value={s.revenue}
                          max={staffMax}
                        />
                      ))}
                    </View>
                  )}
                </ChartCard>
              </View>

              {/* 7 · Segmented bar: new vs returning customers */}
              <View style={half}>
                <ChartCard icon="heart" glyph="account-heart-outline" tint="#DB2777" title="Customers" subtitle="New and returning">
                  {retention && retention.new_customers + retention.returning_customers > 0 ? (
                    <View style={{ gap: space.md }}>
                      <Readout value={`${Math.round(retention.retention_rate_percent)}%`} label="came back" />
                      <SegmentBar
                        parts={[
                          { key: 'returning', label: 'Returning', value: retention.returning_customers, color: '#6C47FF' },
                          { key: 'new', label: 'New', value: retention.new_customers, color: '#F47230' },
                        ]}
                      />
                    </View>
                  ) : (
                    <Empty text="No customer names or phone numbers on bills in this period." />
                  )}
                </ChartCard>
              </View>

              {/* 8 · Meter: discounts */}
              <View style={half}>
                <ChartCard icon="percent" glyph="sale-outline" tint="#DB2777" title="Discounts" subtitle="Bills that got a discount">
                  {discounts && discounts.total_invoice_count > 0 ? (
                    <View style={{ gap: space.md }}>
                      <Readout value={money(discounts.total_discount)} label="given away" />
                      <Meter share={discounts.discounted_invoice_count / discounts.total_invoice_count} />
                      <Row style={{ justifyContent: 'space-between', gap: space.sm, flexWrap: 'wrap' }}>
                        <AppText variant="caption">
                          {discounts.discounted_invoice_count} of {discounts.total_invoice_count} bills (
                          {Math.round((discounts.discounted_invoice_count / discounts.total_invoice_count) * 100)}%)
                        </AppText>
                        <AppText variant="caption">Avg. {discounts.avg_discount_percent.toFixed(1)}% off</AppText>
                      </Row>
                    </View>
                  ) : (
                    <Empty text="No bills in this period yet." />
                  )}
                </ChartCard>
              </View>

              {/* 9 · Table: tax by rate */}
              <View style={half}>
                <ChartCard icon="file-text" glyph="bank-outline" tint={colors.success} title="Tax summary" subtitle="GST collected by rate">
                  {taxRows.length === 0 ? (
                    <Empty text="No tax collected in this period." />
                  ) : (
                    <View>
                      <Row style={styles.taxHead}>
                        <Text style={[styles.taxHeadText, { flex: 1 }]}>Rate</Text>
                        <Text style={[styles.taxHeadText, styles.taxNum]}>Taxable</Text>
                        <Text style={[styles.taxHeadText, styles.taxNum]}>Tax</Text>
                      </Row>
                      {taxRows.map((t) => (
                        <Row key={t.tax_rate_percent} style={styles.taxRow}>
                          <Text style={[styles.taxCell, { flex: 1 }]}>{t.tax_rate_percent}% GST</Text>
                          <Text style={[styles.taxCell, styles.taxNum]}>{money(t.taxable_amount)}</Text>
                          <Text style={[styles.taxCell, styles.taxNum, { fontFamily: fonts.semibold }]}>{money(t.tax_amount)}</Text>
                        </Row>
                      ))}
                      <Row style={[styles.taxRow, { borderTopColor: colors.foreground }]}>
                        <Text style={[styles.taxCell, { flex: 1, fontFamily: fonts.semibold }]}>Total</Text>
                        <Text style={[styles.taxCell, styles.taxNum, { fontFamily: fonts.bold }]}>{money(taxTotal)}</Text>
                      </Row>
                    </View>
                  )}
                </ChartCard>
              </View>

              {/* 10 · List: latest bills */}
              <View style={half}>
                <ChartCard
                  icon="file-text"
                  glyph="receipt-text-clock-outline"
                  title="Latest bills"
                  subtitle="Most recent first"
                  right={
                    <Pressable accessibilityRole="link" hitSlop={8} onPress={() => router.push('/invoices')}>
                      <Text style={styles.link}>See all</Text>
                    </Pressable>
                  }
                >
                  {recent.length === 0 ? (
                    <Empty text="No bills yet." />
                  ) : (
                    <View>
                      {recent.map((bill) => {
                        const method = (['upi', 'card', 'cash'] as const).find((m) => m === bill.payment_method) ?? 'other';
                        return (
                          <Pressable
                            key={bill.id}
                            accessibilityRole="button"
                            accessibilityLabel={`Bill ${bill.invoice_number}, ${money(bill.total_amount)}`}
                            onPress={() => router.push(`/invoice/${bill.id}`)}
                            style={({ pressed }) => [styles.billRow, pressed && { backgroundColor: colors.muted }]}
                          >
                            <View style={{ flex: 1, gap: 2 }}>
                              <Text style={styles.billNo} numberOfLines={1}>
                                {bill.invoice_number}
                              </Text>
                              <Text style={styles.billSub} numberOfLines={1}>
                                {dateTime(bill.created_at)} · {bill.customer_name || 'Walk-in'}
                              </Text>
                            </View>
                            <View style={styles.methodTag}>
                              <Swatch color={PAYMENT_STYLE[method].color} />
                              <Text style={styles.methodText}>{method === 'other' ? bill.payment_method || 'Other' : PAYMENT_STYLE[method].label}</Text>
                            </View>
                            <Text style={[styles.billAmount, bill.status === 'cancelled' && styles.billCancelled]}>{money(bill.total_amount)}</Text>
                          </Pressable>
                        );
                      })}
                    </View>
                  )}
                </ChartCard>
              </View>
            </View>
          </View>
        ) : null}
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  grid: { flexDirection: 'row', flexWrap: 'wrap', marginHorizontal: -5 },
  cards: { flexDirection: 'row', flexWrap: 'wrap', marginHorizontal: -space.sm, marginVertical: -space.sm },
  kpi: { gap: space.md, padding: space.md, minHeight: 112, justifyContent: 'space-between' },
  kpiValue: { fontFamily: fonts.bold, fontSize: 20, letterSpacing: -0.4, color: colors.foreground },
  hero: {
    borderRadius: radius.xxl,
    padding: space.xl,
    gap: space.md,
    backgroundColor: colors.primary,
    backgroundImage: gradient.brand,
    boxShadow: '0px 14px 32px rgba(108, 71, 255, 0.35)',
    overflow: 'hidden',
  },
  heroRing: { position: 'absolute', width: 200, height: 200, borderRadius: 100, borderWidth: 28, borderColor: 'rgba(255, 255, 255, 0.07)' },
  heroIcon: { width: 28, height: 28, borderRadius: 9, backgroundColor: 'rgba(255, 255, 255, 0.18)', alignItems: 'center', justifyContent: 'center' },
  heroLabel: { fontFamily: fonts.medium, fontSize: 13, color: 'rgba(255, 255, 255, 0.85)' },
  heroValue: { fontFamily: fonts.bold, fontSize: 40, lineHeight: 48, letterSpacing: -1, color: '#FFFFFF' },
  heroStatValue: { fontFamily: fonts.bold, fontSize: 16, color: '#FFFFFF' },
  heroStatLabel: { fontFamily: fonts.regular, fontSize: 12, color: 'rgba(255, 255, 255, 0.75)' },
  heroDivider: { width: 1, alignSelf: 'stretch', backgroundColor: 'rgba(255, 255, 255, 0.2)' },
  rangePill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    height: 40,
    paddingHorizontal: 12,
    borderRadius: radius.full,
    backgroundColor: colors.card,
    borderWidth: 1,
    borderColor: colors.border,
    boxShadow: shadow.sm,
  },
  rangePillText: { fontFamily: fonts.semibold, fontSize: 14, color: colors.foreground },
  menuOverlay: { flex: 1, backgroundColor: 'rgba(16, 12, 40, 0.25)', alignItems: 'flex-end', paddingHorizontal: 14 },
  menu: { width: 230, borderRadius: radius.xl, backgroundColor: colors.card, paddingVertical: 8, boxShadow: shadow.lg },
  menuTitle: { fontFamily: fonts.semibold, fontSize: 11, letterSpacing: 0.8, textTransform: 'uppercase', color: colors.mutedForeground, paddingHorizontal: 16, paddingVertical: 8 },
  menuRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', minHeight: 46, paddingHorizontal: 16 },
  menuRowText: { fontFamily: fonts.regular, fontSize: 15, color: colors.foreground },
  empty: { minHeight: 90, alignItems: 'center', justifyContent: 'center', paddingHorizontal: space.lg },
  donutRow: { flexDirection: 'row', alignItems: 'center', gap: space.lg },
  donutValue: { fontFamily: fonts.bold, fontSize: 19, letterSpacing: -0.4, color: colors.foreground, maxWidth: 100 },
  donutLabel: { fontFamily: fonts.regular, fontSize: 11.5, color: colors.mutedForeground },
  legendRow: { flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 44, paddingHorizontal: 8, borderRadius: radius.md },
  legendName: { fontFamily: fonts.medium, fontSize: 14, color: colors.foreground },
  legendSub: { fontFamily: fonts.regular, fontSize: 11.5, color: colors.mutedForeground },
  legendShare: { fontFamily: fonts.regular, fontSize: 12.5, color: colors.mutedForeground, minWidth: 34, textAlign: 'right', fontVariant: ['tabular-nums'] },
  legendAmount: { fontFamily: fonts.semibold, fontSize: 14, color: colors.foreground, minWidth: 84, textAlign: 'right', fontVariant: ['tabular-nums'] },
  taxHead: { paddingBottom: 6, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.border },
  taxHeadText: { fontFamily: fonts.semibold, fontSize: 11, letterSpacing: 0.6, textTransform: 'uppercase', color: colors.mutedForeground },
  taxRow: { paddingVertical: 9, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border },
  taxCell: { fontFamily: fonts.regular, fontSize: 13.5, color: colors.foreground },
  taxNum: { width: 104, textAlign: 'right', fontVariant: ['tabular-nums'] },
  link: { fontFamily: fonts.semibold, fontSize: 13.5, color: colors.primary },
  billRow: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 10, paddingHorizontal: 4, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border },
  billNo: { fontFamily: fonts.semibold, fontSize: 14, color: colors.foreground },
  billSub: { fontFamily: fonts.regular, fontSize: 12, color: colors.mutedForeground },
  methodTag: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  methodText: { fontFamily: fonts.medium, fontSize: 12, color: colors.mutedForeground, textTransform: 'capitalize' },
  billAmount: { fontFamily: fonts.semibold, fontSize: 14, color: colors.foreground, minWidth: 78, textAlign: 'right', fontVariant: ['tabular-nums'] },
  billCancelled: { textDecorationLine: 'line-through', color: colors.mutedForeground },
});
