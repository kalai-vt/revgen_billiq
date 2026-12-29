import { useState } from 'react';
import { Pressable, View } from 'react-native';
import { Feather } from '@expo/vector-icons';
import type { ItemNotesInput, OrderItem } from '@/features/restaurant/api';
import { useKotNoteDraft } from '@/features/restaurant/lib/useKotNotes';
import { Sheet } from '~/components/Sheet';
import { AppText, Button, Field, Row } from '~/components/ui';
import { colors, radius, space } from '~/theme';

export function KitchenNoteFields({ form }: { form: ReturnType<typeof useKotNoteDraft> }) {
  const [expanded, setExpanded] = useState(false);
  return <View style={{ gap: space.sm }}>
    {form.enabled && <>
      <Button title={`Quick Instructions${form.ids.length ? ` (${form.ids.length} selected)` : ''}`}
        iconRight={expanded ? 'chevron-up' : 'chevron-down'} variant="outline"
        accessibilityState={{ expanded }} onPress={() => setExpanded(!expanded)} />
      {expanded && <View style={{ borderWidth: 1, borderColor: colors.border, borderRadius: radius.lg, padding: space.sm }}>
        {!form.choices.length && !form.retained.length && <AppText variant="caption">No quick instructions configured.</AppText>}
        {[...form.choices, ...form.retained].map((choice) => {
          const checked = form.ids.includes(choice.id);
          const disabled = !checked && form.ids.length >= 20;
          return <Pressable key={choice.id} accessibilityRole="checkbox" accessibilityLabel={choice.label}
            accessibilityState={{ checked, disabled }} disabled={disabled} onPress={() => form.toggle(choice.id)}>
            <Row style={{ minHeight: 44, gap: space.sm, opacity: disabled ? 0.5 : 1 }}>
              <Feather name={checked ? 'check-square' : 'square'} size={18} color={colors.primary} />
              <AppText style={{ flex: 1 }}>{choice.label}</AppText>
            </Row>
          </Pressable>;
        })}
      </View>}
    </>}
    <Field label={form.enabled ? 'Custom Note' : 'Kitchen note'} accessibilityLabel={form.enabled ? 'Custom Note' : 'Kitchen note'}
      value={form.note} onChangeText={form.setNote} maxLength={500} multiline style={{ minHeight: 80, textAlignVertical: 'top' }} />
  </View>;
}

export function ItemNotesSheet({ item, busy, error, onClose, onSave }: {
  item: OrderItem; busy: boolean; error?: string; onClose: () => void; onSave: (payload: ItemNotesInput) => void;
}) {
  const form = useKotNoteDraft(item);
  return <Sheet visible title={`Notes for ${item.product_name}`} onClose={busy ? () => undefined : onClose}>
    <AppText variant="caption">These notes appear below the item on the next kitchen ticket.</AppText>
    <KitchenNoteFields form={form} />
    {error && <AppText accessibilityRole="alert" color={colors.destructive}>{error}</AppText>}
    <Button title="Save notes" loading={busy} onPress={() => onSave(form.payload)} />
  </Sheet>;
}
