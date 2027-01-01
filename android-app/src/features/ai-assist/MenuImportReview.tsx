import { useState } from 'react';
import { StyleSheet, TextInput, View } from 'react-native';
import { MENU_FIELDS, type AssistTurn, type MenuRow } from '@/features/ai-assist/api';
import { AppText, Button, Row } from '~/components/ui';
import { colors, radius, space } from '~/theme';

export function MenuImportReview({ turn, busy, onSave, onConfirm, onCancel, onDownload }: {
  turn: AssistTurn; busy: boolean; onSave: (row: MenuRow) => Promise<unknown>; onConfirm: () => void;
  onCancel: () => void; onDownload: () => void;
}) {
  const [page, setPage] = useState(0);
  const [edit, setEdit] = useState<MenuRow | null>(null);
  const preview = turn.import;
  if (!preview) return null;
  const editable = turn.status === 'pending';
  const size = 4;
  const pages = Math.ceil(preview.rows.length / size);
  const outcomes = new Map(turn.import_result?.rows?.map(({ row, outcome }) => [row, outcome]));
  return <View style={styles.panel}>
    <AppText variant="label">{preview.filename}</AppText>
    <AppText variant="caption">{preview.ready} ready · {preview.blocked} included rows need review</AppText>
    <Button title="Download template" size="sm" variant="outline" onPress={onDownload} />
    {turn.import_result && <AppText>{turn.import_result.created} created · {turn.import_result.updated} updated</AppText>}
    {preview.rows.slice(page * size, (page + 1) * size).map((row) => <View key={row.row} style={styles.row}>
      <AppText variant="label">{row.values.name || 'Unnamed product'} · {row.source}</AppText>
      <AppText variant="caption">{row.values.identifier_value || 'Missing identifier'} · {row.values.selling_price || 'Missing price'} · {outcomes.get(row.row) ?? (row.include ? row.action : 'Skipped')}</AppText>
      {!!row.missing_fields?.length && <AppText variant="caption" color={colors.destructive}>
        Missing fields · {row.missing_fields.map((field) => MENU_FIELDS[field]).join(', ')}
      </AppText>}
      {row.messages.map((message) => <AppText key={message} variant="caption">{message}</AppText>)}
      {row.previous && <AppText variant="caption">{Object.entries(row.previous).map(([key, value]) => `Current ${key.toLowerCase()} ${value}`).join(' · ')}</AppText>}
      {editable && edit?.row !== row.row && <Button size="sm" variant="outline" title="Review row" disabled={busy || !!edit} onPress={() => setEdit(row)} />}
      {editable && edit?.row === row.row && <>
        {Object.entries(MENU_FIELDS).filter(([field]) => !preview.price_only || field === 'selling_price').map(([field, label]) => {
          const key = field as keyof typeof MENU_FIELDS;
          return <View key={field} style={styles.field}>
            <AppText variant="caption">{label}</AppText>
            <TextInput accessibilityLabel={label} value={edit.values[key]} style={styles.input}
              onChangeText={(value) => setEdit({ ...edit, values: { ...edit.values, [key]: value } })} />
          </View>;
        })}
        <Button size="sm" variant="outline" icon={edit.include ? 'check-square' : 'square'}
          title={row.action === 'update' ? 'Update this product' : 'Include this product'} onPress={() => setEdit({ ...edit, include: !edit.include })} />
        <Row style={styles.actions}>
          <Button size="sm" title="Save review" disabled={busy} onPress={() => void onSave(edit).then(() => setEdit(null), () => undefined)} />
          <Button size="sm" title="Discard edits" variant="outline" disabled={busy} onPress={() => setEdit(null)} />
        </Row>
      </>}
    </View>)}
    {pages > 1 && <Row style={styles.actions}>
      <Button size="sm" variant="outline" title="Previous" disabled={!page || !!edit} onPress={() => setPage(page - 1)} />
      <AppText variant="caption">Page {page + 1} of {pages}</AppText>
      <Button size="sm" variant="outline" title="Next" disabled={page + 1 >= pages || !!edit} onPress={() => setPage(page + 1)} />
    </Row>}
    {editable && <Row style={styles.actions}>
      <Button size="sm" title={preview.price_only ? 'Confirm price changes' : 'Confirm import'} disabled={busy || !!edit || !!preview.blocked || !preview.ready} onPress={onConfirm} />
      <Button size="sm" title="Cancel review" variant="outline" disabled={busy} onPress={onCancel} />
    </Row>}
  </View>;
}

const styles = StyleSheet.create({
  panel: { borderRadius: radius.lg, backgroundColor: colors.muted, gap: space.sm, padding: space.md },
  row: { backgroundColor: colors.background, borderRadius: radius.md, gap: space.sm, padding: space.md },
  field: { gap: space.xs },
  input: { borderWidth: 1, borderColor: colors.border, borderRadius: radius.md, color: colors.foreground, padding: space.sm, minHeight: 44 },
  actions: { gap: space.sm, flexWrap: 'wrap' },
});
