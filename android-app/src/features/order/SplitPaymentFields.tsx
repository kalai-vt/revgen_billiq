import { View } from 'react-native';
import type { PaymentMethod } from '@/features/pos/api';
import { type useSplitPayment } from '@/features/restaurant/lib/splitPayment';
import { AppText, Button, Field } from '~/components/ui';
import { PaymentMethodTiles } from '~/features/billing/CheckoutForm';
import { money } from '~/lib/format';
import { space } from '~/theme';

export function SplitPaymentFields({ split, methods }: { split: ReturnType<typeof useSplitPayment>; methods: PaymentMethod[] }) {
  return <View style={{ gap: space.md }}>
    {split.rows.map((row, i) => <View key={i} style={{ gap: space.xs }}>
      <AppText variant="label">Payment {i + 1}</AppText>
      <PaymentMethodTiles methods={methods} value={row.method} onChange={(method) => split.edit(i, { method })} />
      <Field label={`Payment amount ${i + 1}`} accessibilityLabel={`Payment amount ${i + 1}`} value={row.amount} keyboardType="decimal-pad" onChangeText={(amount) => split.edit(i, { amount })} />
      <Field label={`Reference ${i + 1} (optional)`} value={row.reference} maxLength={80} onChangeText={(reference) => split.edit(i, { reference })} />
      {split.rows.length > 2 && <Button title={`Remove payment ${i + 1}`} variant="ghost" onPress={() => split.remove(i)} />}
    </View>)}
    <Button title="Add payment method" variant="outline" disabled={split.rows.length >= 10} onPress={split.add} />
    <AppText variant="caption" accessibilityLiveRegion="polite">Entered {money(split.entered)} · {split.remaining < 0 ? 'Excess' : 'Remaining'} {money(Math.abs(split.remaining))}</AppText>
    <AppText variant="caption">Enter only payments you have confirmed receiving.</AppText>
  </View>;
}
