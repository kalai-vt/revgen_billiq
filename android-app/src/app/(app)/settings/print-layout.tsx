import { useMemo, useState, type ReactNode } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import { useMutation, useQuery } from '@tanstack/react-query';
import * as printerApi from '@/features/settings/printerApi';
import { buildTestKotTicket, kotPrintFailureMessage, testKotPrint } from '@/features/restaurant/lib/kotPrint';
import { Header, StackFrame } from '~/components/chrome';
import { toast } from '~/components/toast';
import { AppText, Button, Card, CardHeader, Chip, ErrorState, Field, LoadingState, Row, Segmented } from '~/components/ui';
import { PrintPreview } from '~/features/printers/PrintPreview';
import { errorMessage } from '~/lib/format';
import { useLayout } from '~/lib/layout';
import { useAndroidPart } from '~/lib/modules';
import { useDevicePrinters } from '~/lib/printing/devicePrinters';
import { buildKotDocument } from '~/lib/printing/kotDocument';
import { DEFAULT_KOT_LAYOUT, DEFAULT_RECEIPT_LAYOUT, type KotLayout, type ReceiptLayout } from '~/lib/printing/printLayout';
import { loadSampleReceipt, printSampleReceipt, sampleReceiptDocument } from '~/lib/printing/receipt';
import { useAuthStore } from '~/lib/session';
import { kotPaperWidth, resolveKitchenTarget } from '~/shims/printerManager';
import { colors, space } from '~/theme';

type BoolKey<T> = { [K in keyof T]: T[K] extends boolean ? K : never }[keyof T];

const RECEIPT_FIELDS: { key: BoolKey<ReceiptLayout>; label: string }[] = [
  { key: 'showLogo', label: 'Logo' },
  { key: 'showAddress', label: 'Address' },
  { key: 'showGstin', label: 'GSTIN' },
  { key: 'showPhone', label: 'Phone' },
  { key: 'showBillNumber', label: 'Bill number' },
  { key: 'showDateTime', label: 'Date & time' },
  { key: 'showCashier', label: 'Cashier' },
  { key: 'showCustomer', label: 'Customer' },
  { key: 'showSubtotal', label: 'Subtotal' },
  { key: 'showTax', label: 'Tax lines' },
  { key: 'showPayment', label: 'Payment details' },
  { key: 'showAmountInWords', label: 'Amount in words' },
  { key: 'showFooter', label: 'Footer' },
  { key: 'showQrCodes', label: 'QR codes' },
];

const KOT_FIELDS: { key: BoolKey<KotLayout>; label: string }[] = [
  { key: 'showRestaurantName', label: 'Restaurant name' },
  { key: 'showKotNumber', label: 'KOT number' },
  { key: 'showOrderNumber', label: 'Order number' },
  { key: 'showTime', label: 'Time' },
  { key: 'showItemNotes', label: 'Item notes' },
  { key: 'showOrderNotes', label: 'Order note' },
  { key: 'bigTable', label: 'Big table name' },
];

function Option({ label, children }: { label: string; children: ReactNode }) {
  return (
    <View style={{ gap: space.sm }}>
      <AppText variant="label" color={colors.mutedForeground}>
        {label}
      </AppText>
      {children}
    </View>
  );
}

function FieldChips<T extends object>({ fields, value, onToggle }: { fields: { key: BoolKey<T>; label: string }[]; value: T; onToggle: (key: BoolKey<T>) => void }) {
  return (
    <Row style={{ flexWrap: 'wrap', gap: 8 }}>
      {fields.map((f) => {
        const on = value[f.key] as unknown as boolean;
        return <Chip key={String(f.key)} label={f.label} icon={on ? 'check' : 'plus'} active={on} onPress={() => onToggle(f.key)} />;
      })}
    </Row>
  );
}

/** Settings › Printers › Print layout: how this device's receipts and kitchen tickets look, with a
 * live preview rendered from the same document the printer receives. */
export default function PrintLayoutScreen() {
  const { gutter, isTablet } = useLayout();
  const printers = useDevicePrinters();
  const tenantName = useAuthStore((s) => s.tenant?.company_name);
  const [chosenTab, setTab] = useState<'receipt' | 'kot'>('receipt');
  // The KOT layout only exists where kitchen tickets do (restaurants with the kitchen part on).
  const kitchenOn = useAndroidPart('kitchen');
  const tab = kitchenOn ? chosenTab : 'receipt';

  const receipt = printers.receiptLayout;
  const kot = printers.kotLayout;
  const setReceipt = (patch: Partial<ReceiptLayout>) => void printers.update({ receiptLayout: { ...receipt, ...patch } });
  const setKot = (patch: Partial<KotLayout>) => void printers.update({ kotLayout: { ...kot, ...patch } });

  const sample = useQuery({ queryKey: ['printing', 'sample-receipt'], queryFn: loadSampleReceipt, enabled: tab === 'receipt', staleTime: 5 * 60_000 });
  const kitchenConfig = useQuery({ queryKey: ['printing', 'config', 'kot'], queryFn: () => printerApi.getPrinterConfig('kot'), enabled: kitchenOn });
  const serverKotWidth = kitchenConfig.data?.paper_width === '58mm' ? '58mm' : '80mm';

  const receiptDoc = useMemo(
    () => (sample.data ? sampleReceiptDocument(sample.data, receipt, printers.billingPaperWidth) : null),
    [sample.data, receipt, printers.billingPaperWidth],
  );
  const kotDoc = useMemo(
    () =>
      buildKotDocument({ ...buildTestKotTicket(), kotNumber: 'KOT-000018', orderNumber: 'ORD-000029', tableName: 'Table 3', notes: 'Less spicy please', items: SAMPLE_KOT_ITEMS }, kot, kotPaperWidth(serverKotWidth), {
        restaurantName: tenantName,
        fields: kitchenConfig.data?.ticket_fields,
      }),
    // kotPaperWidth reads the store; `kot` covers its input.
    [kot, serverKotWidth, tenantName, kitchenConfig.data?.ticket_fields],
  );

  const printReceipt = useMutation({
    mutationFn: () => printSampleReceipt(printers.billing!, printers.billingPaperWidth),
    onSuccess: (r) => (r.ok ? toast.success('Sample bill sent to the receipt printer') : toast.warning(r.message)),
    onError: (err) => toast.error(errorMessage(err, 'Could not print the sample bill')),
  });
  const kitchenTarget = resolveKitchenTarget(kitchenConfig.data);
  const printKot = useMutation({
    mutationFn: async () => {
      if (!kitchenConfig.data) throw new Error('Kitchen printer settings could not be loaded from the server.');
      return testKotPrint(kitchenConfig.data);
    },
    onSuccess: (r) => (r.ok ? toast.success('Test KOT sent to the kitchen printer') : toast.warning(kotPrintFailureMessage(r))),
    onError: (err) => toast.error(errorMessage(err, 'Could not print the test KOT')),
  });

  const settings =
    tab === 'receipt' ? (
      <View style={{ gap: space.lg }}>
        <Card style={{ gap: space.lg }}>
          <CardHeader icon="file-text" title="Bill layout" subtitle="Customer bills and receipts from this device." />
          <Option label="Paper size">
            <Segmented
              options={[
                { value: '58mm', label: '58 mm' },
                { value: '80mm', label: '80 mm' },
              ]}
              value={printers.billingPaperWidth}
              onChange={(billingPaperWidth) => void printers.update({ billingPaperWidth })}
            />
          </Option>
          <Option label="Text size">
            <Segmented
              options={[
                { value: 'normal', label: 'Normal' },
                { value: 'small', label: 'Small (more per line)' },
              ]}
              value={receipt.textSize}
              onChange={(textSize) => setReceipt({ textSize })}
            />
          </Option>
          <Option label="Shop name">
            <Segmented
              options={[
                { value: 'template', label: 'As template' },
                { value: 'normal', label: 'Normal' },
                { value: 'large', label: 'Large' },
              ]}
              value={receipt.businessNameSize}
              onChange={(businessNameSize) => setReceipt({ businessNameSize })}
            />
          </Option>
          <Option label="Header placement">
            <Segmented
              options={[
                { value: 'center', label: 'Centered', icon: 'align-center' },
                { value: 'left', label: 'Left', icon: 'align-left' },
              ]}
              value={receipt.headerAlign}
              onChange={(headerAlign) => setReceipt({ headerAlign })}
            />
          </Option>
          <Option label="Item lines">
            <Segmented
              options={[
                { value: 'compact', label: 'One line' },
                { value: 'detailed', label: 'Name + qty × rate' },
              ]}
              value={receipt.itemStyle}
              onChange={(itemStyle) => setReceipt({ itemStyle })}
            />
          </Option>
        </Card>
        <Card style={{ gap: space.md }}>
          <CardHeader icon="check-square" tint={colors.info} title="Printed fields" subtitle="Tap to show or hide. Fields switched off in the BillIQ invoice template stay off." />
          <FieldChips fields={RECEIPT_FIELDS} value={receipt} onToggle={(key) => setReceipt({ [key]: !receipt[key] } as Partial<ReceiptLayout>)} />
          <Field
            label="Footer message (optional)"
            placeholder="Uses the footer from BillIQ settings"
            value={receipt.footerOverride}
            onChangeText={(footerOverride) => setReceipt({ footerOverride })}
            maxLength={160}
          />
        </Card>
        <Row style={{ gap: space.sm }}>
          <Button
            title="Print sample bill"
            icon="printer"
            style={{ flex: 1 }}
            disabled={!printers.billing}
            loading={printReceipt.isPending}
            onPress={() => printReceipt.mutate()}
          />
          <Button title="Reset" icon="rotate-ccw" variant="outline" onPress={() => void printers.update({ receiptLayout: DEFAULT_RECEIPT_LAYOUT })} />
        </Row>
        {!printers.billing ? <AppText variant="caption">Pick a receipt printer in Settings › Printers to print a sample.</AppText> : null}
      </View>
    ) : (
      <View style={{ gap: space.lg }}>
        <Card style={{ gap: space.lg }}>
          <CardHeader icon="clipboard" tint={colors.warning} title="KOT layout" subtitle="Kitchen order tickets: one line per dish." />
          <Option label="Paper size">
            <Segmented
              options={[
                { value: 'auto', label: `Restaurant (${serverKotWidth === '58mm' ? '58' : '80'})` },
                { value: '58mm', label: '58 mm' },
                { value: '80mm', label: '80 mm' },
              ]}
              value={kot.paperWidth}
              onChange={(paperWidth) => setKot({ paperWidth })}
            />
          </Option>
          <Option label="Item text size">
            <Segmented
              options={[
                { value: 'small', label: 'Small' },
                { value: 'normal', label: 'Normal' },
                { value: 'large', label: 'Large' },
              ]}
              value={kot.itemSize}
              onChange={(itemSize) => setKot({ itemSize })}
            />
          </Option>
        </Card>
        <Card style={{ gap: space.md }}>
          <CardHeader icon="check-square" tint={colors.info} title="Printed fields" subtitle="Tap to show or hide. The table name always prints." />
          <FieldChips fields={KOT_FIELDS} value={kot} onToggle={(key) => setKot({ [key]: !kot[key] } as Partial<KotLayout>)} />
        </Card>
        <Row style={{ gap: space.sm }}>
          <Button title="Print test KOT" icon="printer" style={{ flex: 1 }} disabled={!kitchenTarget} loading={printKot.isPending} onPress={() => printKot.mutate()} />
          <Button title="Reset" icon="rotate-ccw" variant="outline" onPress={() => void printers.update({ kotLayout: DEFAULT_KOT_LAYOUT })} />
        </Row>
        {!kitchenTarget ? <AppText variant="caption">Pick a kitchen printer in Settings › Printers to print a test ticket.</AppText> : null}
      </View>
    );

  const preview = (
    <Card style={{ gap: space.md, alignItems: 'stretch' }}>
      <CardHeader icon="eye" tint={colors.success} title="Preview" subtitle={tab === 'receipt' ? 'A sample bill with your shop details.' : 'A sample kitchen ticket.'} />
      {tab === 'kot' ? (
        <PrintPreview doc={kotDoc} />
      ) : receiptDoc ? (
        <PrintPreview doc={receiptDoc} />
      ) : sample.isPending ? (
        <LoadingState label="Building preview…" />
      ) : (
        <ErrorState title="Couldn't build the preview" message={errorMessage(sample.error)} onRetry={() => sample.refetch()} />
      )}
    </Card>
  );

  return (
    <StackFrame>
      <Header title="Print layout" subtitle="Saved on this device" back />
      {kitchenOn ? (
        <View style={{ paddingHorizontal: gutter, paddingBottom: space.sm }}>
          <Segmented
            options={[
              { value: 'receipt', label: 'Bill / receipt', icon: 'file-text' },
              { value: 'kot', label: 'Kitchen (KOT)', icon: 'clipboard' },
            ]}
            value={tab}
            onChange={setTab}
          />
        </View>
      ) : null}
      {isTablet ? (
        <View style={styles.split}>
          <ScrollView style={{ flex: 1 }} contentContainerStyle={{ padding: gutter, paddingTop: space.xs, paddingBottom: space.xxl }}>
            {settings}
          </ScrollView>
          <ScrollView style={{ flex: 1 }} contentContainerStyle={{ padding: gutter, paddingTop: space.xs, paddingBottom: space.xxl }}>
            {preview}
          </ScrollView>
        </View>
      ) : (
        <ScrollView contentContainerStyle={{ padding: gutter, paddingTop: space.xs, gap: space.lg, paddingBottom: space.xxl }} keyboardShouldPersistTaps="handled">
          {preview}
          {settings}
        </ScrollView>
      )}
    </StackFrame>
  );
}

const SAMPLE_KOT_ITEMS = [
  { name: 'ABC Juice', quantity: 1 },
  { name: 'Apple Milk Shake', quantity: 3 },
  { name: 'Chicken Biryani (Family Pack)', quantity: 2, notes: 'Extra raita' },
  { name: 'Black Filter Coffee', quantity: 1 },
];

const styles = StyleSheet.create({
  split: { flex: 1, flexDirection: 'row' },
});
