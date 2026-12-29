import { View } from 'react-native';
import { useLineOptions, type LineOptionsTarget } from '@/features/restaurant/lib/useLineOptions';
import { KitchenNoteFields } from './ItemNotesSheet';
import { Sheet } from '~/components/Sheet';
import { AppText, Button, Field, Row, Stepper } from '~/components/ui';
import { errorMessage, money } from '~/lib/format';
import { colors, space } from '~/theme';

export function LineOptionsSheet({ onClose, ...target }: LineOptionsTarget & { onClose: () => void }) {
  const orderLine = 'orderId' in target;
  const name = orderLine ? target.item.product_name : target.productName;
  const form = useLineOptions(target);
  return <Sheet visible title={name} onClose={form.save.isPending ? () => undefined : onClose}>
    {orderLine && <>
    <Field label="Unsent quantity to edit" value={form.quantity} keyboardType="decimal-pad" onChangeText={form.setQuantity} />
    <AppText variant="subheading">Fulfillment</AppText>
    <Row style={{ gap: space.sm }}>
      <Button title="Dine-in" variant={form.mode === 'dine_in' ? 'primary' : 'outline'} onPress={() => form.setMode('dine_in')} />
      <Button title="Parcel" variant={form.mode === 'parcel' ? 'primary' : 'outline'} onPress={() => form.setMode('parcel')} />
    </Row>
    </>}
    {form.options.data?.map((option) => {
      if (option.kind === 'addon') {
        const count = form.addons[option.id] ?? 0;
        return <Row key={option.id} style={{ justifyContent: 'space-between', gap: space.sm }}>
          <AppText style={{ flex: 1 }}>{option.name} · {money(Number(option.rate))}</AppText>
          <Stepper noun={option.name} value={count} onDecrement={() => form.setAddon(option.id, Math.max(0, count - 1))} onIncrement={() => form.setAddon(option.id, Math.min(option.max_quantity, count + 1))} />
        </Row>;
      }
      return <View key={option.id} style={{ gap: space.xs }}>
        <AppText variant="subheading">{option.name}{option.required ? ' (required)' : ''}</AppText>
        <Row style={{ gap: space.xs, flexWrap: 'wrap' }}>
          {option.choices.map((choice) => <Button key={choice} title={choice} size="sm" variant={form.instructions[option.id]?.includes(choice) ? 'primary' : 'outline'} onPress={() => form.setInstruction(option.id, choice, option.allow_multiple)} />)}
        </Row>
      </View>;
    })}
    {orderLine && <KitchenNoteFields form={form.kitchenNote} />}
    {form.options.data?.length === 0 && <AppText variant="caption">No add-ons or instructions assigned to this product.</AppText>}
    {form.options.error && <AppText accessibilityRole="alert" color={colors.destructive}>{errorMessage(form.options.error)}</AppText>}
    {form.save.error && <AppText accessibilityRole="alert" color={colors.destructive}>{errorMessage(form.save.error)}</AppText>}
    <Button title="Save options" loading={form.save.isPending} disabled={!form.valid} onPress={() => form.save.mutate()} />
  </Sheet>;
}
