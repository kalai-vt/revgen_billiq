import { Alert, Switch, View } from 'react-native';
import { useEditKotNotesConfiguration } from '@/features/restaurant/lib/useKotNotes';
import { Sheet } from '~/components/Sheet';
import { AppText, Button, Card, Field, Row } from '~/components/ui';
import { errorMessage } from '~/lib/format';
import { colors, space } from '~/theme';

export function KotNotesConfiguration() {
  const form = useEditKotNotesConfiguration();
  const { draft, setDraft, save, remove } = form;
  if (!form.query.data?.enabled) return null;

  return <Card style={{ gap: space.sm }}>
    <AppText variant="subheading">KOT Notes Configuration</AppText>
    <Button title="Add quick instruction" icon="plus" size="sm" variant="outline" onPress={() => form.edit()} />
    {form.query.data.items.length === 0 && <AppText variant="caption">No quick instructions configured.</AppText>}
    {form.query.data.items.map((item) => <Row key={item.id} style={{ minHeight: 44, gap: space.sm }}>
      <View style={{ flex: 1 }}>
        <AppText>{item.label}</AppText>
        {!item.enabled && <AppText variant="caption">Disabled</AppText>}
      </View>
      <Button icon="edit-2" size="sm" variant="outline" accessibilityLabel={`Edit ${item.label}`} onPress={() => form.edit(item)} />
      <Button icon="trash-2" size="sm" variant="ghost" accessibilityLabel={`Delete ${item.label}`} disabled={remove.isPending}
        onPress={() => Alert.alert(`Delete ${item.label}?`, 'Existing order items keep any notes already selected.', [
          { text: 'Cancel', style: 'cancel' },
          { text: 'Delete instruction', style: 'destructive', onPress: () => remove.mutate(item.id) },
        ])} />
    </Row>)}
    {remove.error && <AppText accessibilityRole="alert" color={colors.destructive}>{errorMessage(remove.error)}</AppText>}
    {draft && <Sheet visible title={draft.id ? 'Edit quick instruction' : 'Add quick instruction'}
      onClose={save.isPending ? () => undefined : () => setDraft(null)}>
      <Field label="Instruction" accessibilityLabel="Instruction" value={draft.label} maxLength={80}
        onChangeText={(label) => setDraft({ ...draft, label })} />
      <Row style={{ justifyContent: 'space-between' }}>
        <AppText>Enabled</AppText>
        <Switch accessibilityLabel="Enabled" value={draft.enabled}
          onValueChange={(enabled) => setDraft({ ...draft, enabled })} />
      </Row>
      {save.error && <AppText accessibilityRole="alert" color={colors.destructive}>{errorMessage(save.error)}</AppText>}
      <Button title="Save instruction" disabled={!draft.label.trim()} loading={save.isPending} onPress={() => save.mutate()} />
    </Sheet>}
  </Card>;
}
