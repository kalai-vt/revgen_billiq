import { ScrollView, StyleSheet, Switch, View } from 'react-native';
import { router } from 'expo-router';
import { useMutation, useQuery } from '@tanstack/react-query';
import * as printerApi from '@/features/settings/printerApi';
import { testKotPrint, kotPrintFailureMessage } from '@/features/restaurant/lib/kotPrint';
import { Header, StackFrame } from '~/components/chrome';
import { toast } from '~/components/toast';
import { AppText, Badge, Button, Card, CardHeader, Divider, ListItem, Row, Segmented } from '~/components/ui';
import { PrinterPicker } from '~/features/printers/PrinterPicker';
import { errorMessage } from '~/lib/format';
import { useLayout } from '~/lib/layout';
import { useAndroidPart } from '~/lib/modules';
import { describeTarget, useDevicePrinters, type PrinterTarget } from '~/lib/printing/devicePrinters';
import { printTestPage } from '~/lib/printing/receipt';
import { resolveKitchenTarget } from '~/shims/printerManager';
import { isManagerOrOwner, useAuthStore } from '~/lib/session';
import { colors, fonts, radius, space } from '~/theme';

function Toggle({ label, detail, value, onChange }: { label: string; detail: string; value: boolean; onChange: (v: boolean) => void }) {
  return (
    <Row style={{ justifyContent: 'space-between', gap: space.md, padding: space.md, borderRadius: radius.lg, backgroundColor: colors.canvas }}>
      <View style={{ flex: 1 }}>
        <AppText variant="label" style={{ fontFamily: fonts.semibold }}>
          {label}
        </AppText>
        <AppText variant="caption">{detail}</AppText>
      </View>
      <Switch value={value} onValueChange={onChange} trackColor={{ true: colors.primary, false: colors.border }} thumbColor="#FFFFFF" />
    </Row>
  );
}

export default function PrinterSettingsScreen() {
  const { gutter, isTablet } = useLayout();
  const printers = useDevicePrinters();
  const role = useAuthStore((s) => s.user?.role);
  // Kitchen tickets are a restaurant part; a shop only ever prints receipts.
  const kitchenOn = useAndroidPart('kitchen');
  const tablesOn = useAndroidPart('tables');

  const kitchenConfig = useQuery({ queryKey: ['printing', 'config', 'kot'], queryFn: () => printerApi.getPrinterConfig('kot'), enabled: kitchenOn });

  const testReceipt = useMutation({
    mutationFn: (target: PrinterTarget) => printTestPage(target, printers.billingPaperWidth),
    onSuccess: (r) => (r.ok ? toast.success('Test page sent — check the printer.') : toast.warning(r.message)),
    onError: (err) => toast.error(errorMessage(err)),
  });

  const testKitchen = useMutation({
    mutationFn: async () => {
      const config = kitchenConfig.data ?? null;
      if (!config) throw new Error('Kitchen printer settings could not be loaded from the server.');
      const result = await testKotPrint(config);
      // The server's connection status describes the tenant's kitchen printer, so only record a
      // test that actually went to it (not one sent to a printer paired to just this tablet).
      if (!printers.kot && isManagerOrOwner(role)) {
        await printerApi
          .recordConnectionTest('kot', result.ok ? { ok: true } : { ok: false, error: kotPrintFailureMessage(result) })
          .catch(() => undefined);
      }
      return result;
    },
    onSuccess: (r) => (r.ok ? toast.success('Test KOT sent — check the kitchen printer.') : toast.warning(kotPrintFailureMessage(r))),
    onError: (err) => toast.error(errorMessage(err)),
  });

  const kitchenTarget = resolveKitchenTarget(kitchenConfig.data);
  const config = kitchenConfig.data;

  return (
    <StackFrame>
      <Header title="Printers" subtitle="Saved on this device" back />
      <ScrollView contentContainerStyle={{ padding: gutter, paddingTop: space.xs, gap: space.lg, paddingBottom: space.xxl }}>
        <Card style={{ paddingVertical: space.xs }}>
          <ListItem
            icon="layout"
            tint={colors.primary}
            label="Print layout & preview"
            detail={`Paper size, text size, which fields print and where — for bills${kitchenOn ? ' and KOTs' : ''}`}
            onPress={() => router.push('/settings/print-layout')}
          />
        </Card>
        <View style={[{ gap: space.lg }, isTablet && { flexDirection: 'row', alignItems: 'flex-start' }]}>
          <Card style={[{ gap: space.lg }, isTablet && { flex: 1 }]}>
            <CardHeader icon="file-text" title="Receipt printer" subtitle="Customer bills and receipts." />
            <Row style={styles.target}>
              <View style={[styles.dot, { backgroundColor: printers.billing ? colors.success : colors.subtle }]} />
              <AppText variant="label" style={{ flex: 1, fontFamily: fonts.semibold }}>
                {describeTarget(printers.billing)}
              </AppText>
              {printers.billing ? (
                <Button title="Test" icon="printer" size="sm" variant="outline" loading={testReceipt.isPending} onPress={() => testReceipt.mutate(printers.billing!)} />
              ) : null}
            </Row>
            <PrinterPicker current={printers.billing} onSelect={(billing) => void printers.update({ billing }).then(() => toast.success(`Receipt printer: ${billing.name}`))} />
            <Divider />
            <View style={{ gap: space.sm }}>
              <AppText variant="label" color={colors.mutedForeground}>
                Paper width
              </AppText>
              <Segmented
                options={[
                  { value: '58mm', label: '58 mm' },
                  { value: '80mm', label: '80 mm' },
                ]}
                value={printers.billingPaperWidth}
                onChange={(billingPaperWidth) => void printers.update({ billingPaperWidth })}
              />
            </View>
            <Toggle
              label="Print receipt after checkout"
              detail={tablesOn ? 'Prints automatically after each sale and when a table is billed.' : 'Prints automatically after each sale.'}
              value={printers.autoPrintReceipt}
              onChange={(autoPrintReceipt) => void printers.update({ autoPrintReceipt })}
            />
            {printers.billing ? <Button title="Remove receipt printer" variant="ghost" size="sm" onPress={() => void printers.update({ billing: null })} /> : null}
          </Card>

          {kitchenOn ? (
            <Card style={[{ gap: space.lg }, isTablet && { flex: 1 }]}>
              <CardHeader
                icon="clipboard"
                tint={colors.warning}
                title="Kitchen (KOT) printer"
                subtitle="Kitchen order tickets. Uses the printer below for this device, otherwise the restaurant's network kitchen printer."
              />
              {config ? (
                <View style={{ gap: 6, padding: space.md, borderRadius: radius.lg, backgroundColor: colors.canvas }}>
                  <Row style={{ gap: space.sm }}>
                    <AppText variant="label">Restaurant setting</AppText>
                    <Badge
                      label={config.enabled ? 'On' : 'Off'}
                      background={config.enabled ? colors.successSoft : colors.destructiveSoft}
                      foreground={config.enabled ? colors.success : colors.destructive}
                    />
                  </Row>
                  <AppText variant="caption">
                    {config.printer_name || 'Kitchen printer'} · {config.connection_type.toUpperCase()}
                    {config.ip_address ? ` · ${config.ip_address}:${config.port ?? 9100}` : ''} · {config.paper_width} · {config.copies} cop{config.copies === 1 ? 'y' : 'ies'}
                  </AppText>
                  {!config.enabled ? <AppText variant="caption" color={colors.destructive}>KOT printing is switched off for the restaurant in BillIQ settings.</AppText> : null}
                </View>
              ) : null}
              <Row style={styles.target}>
                <View style={[styles.dot, { backgroundColor: kitchenTarget ? colors.success : colors.subtle }]} />
                <AppText variant="label" style={{ flex: 1, fontFamily: fonts.semibold }}>
                  Printing to: {describeTarget(kitchenTarget)}
                </AppText>
                <Button title="Test KOT" icon="printer" size="sm" variant="outline" loading={testKitchen.isPending} disabled={!kitchenTarget} onPress={() => testKitchen.mutate()} />
              </Row>
              <PrinterPicker current={printers.kot} onSelect={(kot) => void printers.update({ kot }).then(() => toast.success(`Kitchen printer: ${kot.name}`))} />
              <Toggle
                label="Print KOT when sending to kitchen"
                detail="Off if the kitchen reads tickets on a screen instead."
                value={printers.autoPrintKot}
                onChange={(autoPrintKot) => void printers.update({ autoPrintKot })}
              />
              {printers.kot ? (
                <Button title="Use the restaurant's kitchen printer instead" variant="ghost" size="sm" onPress={() => void printers.update({ kot: null })} />
              ) : null}
            </Card>
          ) : null}
        </View>
      </ScrollView>
    </StackFrame>
  );
}

const styles = StyleSheet.create({
  target: { gap: space.sm, padding: space.md, borderRadius: radius.lg, borderWidth: 1, borderColor: colors.border },
  dot: { width: 8, height: 8, borderRadius: 4 },
});
