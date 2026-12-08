import { StyleSheet, View } from 'react-native';
import { Feather } from '@expo/vector-icons';
import type { Invoice } from '@/features/pos/api';
import { Sheet } from '~/components/Sheet';
import { AppText, Badge, Button, Row } from '~/components/ui';
import { money } from '~/lib/format';
import { colors, radius, space } from '~/theme';

/** After checkout — the web's InvoiceSuccessDialog: the invoice, change to hand back, reprint. */
export function SaleDoneModal({
  invoice,
  printing,
  onPrint,
  onView,
  onNewSale,
}: {
  invoice: Invoice | null;
  printing: boolean;
  onPrint: () => void;
  onView: () => void;
  onNewSale: () => void;
}) {
  if (!invoice) return null;
  return (
    <Sheet
      visible
      title="Sale complete"
      onClose={onNewSale}
      maxWidth={440}
      footer={
        <>
          <Button title="New sale" icon="plus" size="lg" onPress={onNewSale} fullWidth />
          <Row style={{ gap: space.sm }}>
            <Button title="Print receipt" icon="printer" variant="outline" loading={printing} onPress={onPrint} style={{ flex: 1 }} />
            <Button title="View invoice" icon="file-text" variant="outline" onPress={onView} style={{ flex: 1 }} />
          </Row>
        </>
      }
    >
      <View style={{ alignItems: 'center', gap: space.sm }}>
        <View style={styles.check}>
          <Feather name="check" size={32} color="#FFFFFF" />
        </View>
        <AppText variant="caption" style={{ marginTop: space.xs }}>
          Amount billed
        </AppText>
        <AppText variant="display">{money(invoice.total_amount)}</AppText>
        <Row style={{ gap: 6, flexWrap: 'wrap', justifyContent: 'center' }}>
          <Badge label={invoice.invoice_number} icon="file-text" background={colors.muted} foreground={colors.foreground} />
          <Badge label={invoice.payment_method.toUpperCase()} background={colors.accent} foreground={colors.accentForeground} />
          <Badge label={invoice.status} background={colors.successSoft} foreground="#047857" />
        </Row>
        {invoice.change_due ? (
          <Row style={styles.change}>
            <AppText variant="label" color="#047857">
              Change due
            </AppText>
            <AppText variant="heading" color="#047857">
              {money(invoice.change_due)}
            </AppText>
          </Row>
        ) : null}
        {invoice.outstanding_amount > 0 ? (
          <Row style={styles.outstanding}>
            <Feather name="clock" size={14} color="#B45309" />
            <AppText variant="label" color="#B45309" style={{ flex: 1 }}>
              Outstanding {money(invoice.outstanding_amount)}
              {invoice.due_date ? ` · due ${invoice.due_date}` : ''}
            </AppText>
          </Row>
        ) : null}
      </View>
    </Sheet>
  );
}

const styles = StyleSheet.create({
  check: {
    width: 68,
    height: 68,
    borderRadius: 34,
    backgroundColor: colors.success,
    alignItems: 'center',
    justifyContent: 'center',
    boxShadow: '0px 0px 0px 10px rgba(5, 150, 105, 0.12), 0px 8px 20px rgba(5, 150, 105, 0.3)',
    marginTop: space.sm,
    marginBottom: space.sm,
  },
  change: { alignSelf: 'stretch', justifyContent: 'space-between', marginTop: space.sm, padding: space.md, borderRadius: radius.lg, backgroundColor: colors.successSoft },
  outstanding: { alignSelf: 'stretch', gap: 8, padding: space.md, borderRadius: radius.lg, backgroundColor: colors.warningSoft },
});
