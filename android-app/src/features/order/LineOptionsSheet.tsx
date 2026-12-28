import { View } from 'react-native';
import type { OrderItem, RestaurantOrder } from '@/features/restaurant/api';
import { useLineOptions } from '@/features/restaurant/lib/useLineOptions';
import { Sheet } from '~/components/Sheet';
import { AppText, Button, Field, Row, Stepper } from '~/components/ui';
import { errorMessage, money } from '~/lib/format';
import { colors, space } from '~/theme';

export function LineOptionsSheet({ orderId, item, onClose, onSaved }: {
  orderId: string; item: OrderItem; onClose: () => void; onSaved: (order: RestaurantOrder) => void;
}) {
  const form = useLineOptions(orderId, item, onSaved);
  return <Sheet visible title={item.product_name} onClose={form.save.isPending ? () => undefined : onClose}>
    <Field label="Unsent quantity to edit" value={form.quantity} keyboardType="decimal-pad" onChangeText={form.setQuantity} />
    <AppText variant="subheading">Fulfillment</AppText>
    <Row style={{ gap: space.sm }}>
      <Button title="Dine-in" variant={form.mode === 'dine_in' ? 'primary' : 'outline'} onPress={() => form.setMode('dine_in')} />
      <Button title="Parcel" variant={form.mode === 'parcel' ? 'primary' : 'outline'} onPress={() => form.setMode('parcel')} />
    </Row>
    {form.options.data?.map((option) => {
      if (option.kind === 'addon') {
        const count = form.addons[option.id] ?? 0;
        return <Row key={option.id} style={{ justifyContent: 'space-between', gap: space.sm }}>
          <AppText style={{ flex: 1 }}>{option.name} · {money(Number(option.rate))}</AppText>
          <Stepper value={count} onDecrement={() => form.setAddon(option.id, Math.max(0, count - 1))} onIncrement={() => form.setAddon(option.id, Math.min(option.max_quantity, count + 1))} />
        </Row>;
      }
      return <View key={option.id} style={{ gap: space.xs }}>
        <AppText variant="subheading">{option.name}{option.required ? ' (required)' : ''}</AppText>
        <Row style={{ gap: space.xs, flexWrap: 'wrap' }}>
          {option.choices.map((choice) => <Button key={choice} title={choice} size="sm" variant={form.instructions[option.id]?.includes(choice) ? 'primary' : 'outline'} onPress={() => form.setInstruction(option.id, choice, option.allow_multiple)} />)}
        </Row>
      </View>;
    })}
    <Field label="Kitchen note" value={form.note} onChangeText={form.setNote} maxLength={500} />
    {form.options.error && <AppText accessibilityRole="alert" color={colors.destructive}>{errorMessage(form.options.error)}</AppText>}
    {form.save.error && <AppText accessibilityRole="alert" color={colors.destructive}>{errorMessage(form.save.error)}</AppText>}
    <Button title="Save options" loading={form.save.isPending} disabled={!(Number(form.quantity) > 0 && Number(form.quantity) <= form.remaining)} onPress={() => form.save.mutate()} />
  </Sheet>;
}
