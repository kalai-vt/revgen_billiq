import { useState } from 'react';
import { StyleSheet, TextInput, View } from 'react-native';
import { RECEIPT_FIELDS, RECEIPT_LINE_FIELDS, type AssistTurn, type Receipt } from '@/features/ai-assist/api';
import { AppText, Button, Row } from '~/components/ui';
import { colors, radius, space } from '~/theme';

export function PurchaseReview({ turn, busy, onSave, onConfirm, onCancel }: {
  turn: AssistTurn; busy: boolean; onSave: (receipt: Receipt) => Promise<unknown>; onConfirm: () => void; onCancel: () => void;
}) {
  const [draft, setDraft] = useState<Receipt | null>(null);
  const [page, setPage] = useState(0);
  const preview = turn.purchase;
  if (!preview) return null;
  const receipt = draft ?? preview.receipt;
  const start = page * 3;
  return <View style={styles.panel}>
    <AppText variant="label">{preview.filename}</AppText>
    {turn.purchase_result && <AppText>Received {turn.purchase_result.purchase_number} · {turn.purchase_result.total.toFixed(2)}</AppText>}
    {Object.entries(RECEIPT_FIELDS).map(([field, label]) => {
      const key = field as keyof typeof RECEIPT_FIELDS;
      return draft ? <View key={key}><AppText variant="caption">{label}</AppText><TextInput accessibilityLabel={label}
        style={styles.input} value={draft[key]} onChangeText={(value) => setDraft({ ...draft, [key]: value })} /></View>
        : <AppText key={key}>{label} · {receipt[key] || 'Missing'}</AppText>;
    })}
    <AppText>Calculated total {preview.calculated.toFixed(2)}</AppText>
    {preview.issues.map((issue) => <AppText key={issue} variant="caption" style={styles.error}>{issue}</AppText>)}
    {receipt.lines.slice(start, start + 3).map((line, offset) => {
      const index = start + offset;
      const check = preview.rows[index];
      return <View key={index} style={styles.row}>
        <AppText variant="label">{line.product || 'Unknown product'} · {line.source || `Line ${index + 1}`}</AppText>
        {!draft && <AppText variant="caption">{line.quantity || 'Missing quantity'} {line.unit} · Unit cost {line.cost || 'missing'} · Tax {line.tax || 'missing'}% · Discount {line.discount || 'missing'} · Expiry {line.expiry || '—'}</AppText>}
        {check.before !== null && <AppText variant="caption">Stock {check.before} → {check.after ?? '—'}</AppText>}
        {check.issues.map((issue) => <AppText key={issue} variant="caption" style={styles.error}>{issue}</AppText>)}
        {draft && Object.entries(RECEIPT_LINE_FIELDS).map(([field, label]) => {
          const key = field as keyof typeof RECEIPT_LINE_FIELDS;
          return <View key={field}><AppText variant="caption">{label}</AppText><TextInput style={styles.input} accessibilityLabel={label}
            value={line[key]} onChangeText={(value) => setDraft({ ...draft, lines: draft.lines.map((item, position) => position === index ? { ...item, [key]: value } : item) })} /></View>;
        })}
      </View>;
    })}
    {receipt.lines.length > 3 && <Row style={styles.actions}>
      <Button size="sm" title="Previous" variant="outline" disabled={!page} onPress={() => setPage(page - 1)} />
      <AppText variant="caption">{page + 1} / {Math.ceil(receipt.lines.length / 3)}</AppText>
      <Button size="sm" title="Next" variant="outline" disabled={start + 3 >= receipt.lines.length} onPress={() => setPage(page + 1)} />
    </Row>}
    {turn.status === 'pending' && <>
      <AppText variant="caption">Confirmation receives stock, updates recorded cost, and records an unpaid purchase.</AppText>
      <Row style={styles.actions}>{draft ? <>
        <Button size="sm" title="Save review" disabled={busy} onPress={() => void onSave(draft).then(() => setDraft(null), () => undefined)} />
        <Button size="sm" title="Discard edits" variant="outline" disabled={busy} onPress={() => setDraft(null)} />
      </> : <>
        <Button size="sm" title="Confirm receipt" disabled={busy || !preview.ready} onPress={onConfirm} />
        <Button size="sm" title="Edit review" variant="outline" disabled={busy} onPress={() => setDraft(receipt)} />
        <Button size="sm" title="Cancel receipt" variant="outline" disabled={busy} onPress={onCancel} />
      </>}</Row>
    </>}
  </View>;
}

const styles = StyleSheet.create({
  panel: { backgroundColor: colors.muted, borderRadius: radius.lg, padding: space.md, gap: space.sm },
  row: { backgroundColor: colors.background, borderRadius: radius.md, padding: space.sm, gap: space.sm },
  input: { backgroundColor: colors.background, borderWidth: 1, borderColor: colors.border, borderRadius: radius.md, color: colors.foreground, padding: space.sm, minHeight: 44 },
  actions: { flexWrap: 'wrap', gap: space.sm },
  error: { color: colors.destructive },
});
