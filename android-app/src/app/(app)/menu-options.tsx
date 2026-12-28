import { ScrollView, Switch, View } from 'react-native';
import { useModifierCatalog } from '@/features/restaurant/lib/useModifierCatalog';
import { Header, StackFrame } from '~/components/chrome';
import { Sheet } from '~/components/Sheet';
import { AppText, Button, Card, EmptyState, ErrorState, Field, LoadingState, Row } from '~/components/ui';
import { errorMessage, money } from '~/lib/format';
import { isManagerOrOwner, useAuthStore } from '~/lib/session';
import { colors, space } from '~/theme';

function Toggle({ label, value, onChange }: { label: string; value: boolean; onChange: (enabled: boolean) => void }) {
  return <Row style={{ justifyContent: 'space-between', gap: space.sm }}>
    <AppText style={{ flex: 1 }}>{label}</AppText>
    <Switch accessibilityLabel={label} value={value} onValueChange={onChange} trackColor={{ true: colors.primary }} />
  </Row>;
}

export default function MenuOptionsScreen() {
  const role = useAuthStore((state) => state.user?.role);
  const form = useModifierCatalog(isManagerOrOwner(role));
  const draft = form.draft;
  const products = form.products.data;
  const error = form.save.error ?? form.categories.error ?? form.products.error;
  return <StackFrame>
    <Header title="Menu options" back />
    {!form.enabled ? <EmptyState title="Menu options are unavailable" /> : <ScrollView contentContainerStyle={{ padding: space.lg, gap: space.sm }}>
      <Row style={{ gap: space.sm, flexWrap: 'wrap' }}>
        {form.addons && <Button title="New add-on" onPress={() => form.edit('addon')} />}
        {form.instructions && <Button title="New instruction group" onPress={() => form.edit('instruction')} />}
      </Row>
      {form.catalog.isPending && <LoadingState />}
      {form.catalog.error && <ErrorState message={errorMessage(form.catalog.error)} onRetry={() => void form.catalog.refetch()} />}
      {form.catalog.data?.length === 0 && <EmptyState title="No menu options yet" />}
      {form.catalog.data?.map((option) => <Card key={option.id}>
        <Row style={{ justifyContent: 'space-between', gap: space.sm }}>
          <View style={{ flex: 1 }}>
            <AppText variant="subheading">{option.name}</AppText>
            <AppText variant="caption">{option.kind === 'addon' ? `Add-on · ${money(Number(option.rate))}` : 'Preparation instructions'} · {option.active ? 'Active' : 'Inactive'}</AppText>
          </View>
          <Button title="Edit" size="sm" variant="outline" onPress={() => form.edit(option)} />
        </Row>
      </Card>)}
    </ScrollView>}
    {draft && <Sheet visible title={draft.kind === 'addon' ? 'Add-on' : 'Preparation instruction group'} onClose={form.save.isPending ? () => undefined : form.close}>
      <Field label="Name" value={draft.name} maxLength={120} onChangeText={(name) => form.update({ name })} />
      {draft.kind === 'addon' ? <>
        <Field label="Price per add-on (₹)" value={String(draft.rate)} keyboardType="decimal-pad" onChangeText={(rate) => form.update({ rate })} />
        <Field label="Maximum quantity" value={String(draft.max_quantity || '')} keyboardType="number-pad" onChangeText={(text) => form.update({ max_quantity: Number(text) })} />
      </> : <>
        <Field label="Choices (one per line)" multiline value={form.choices} onChangeText={form.setChoices} />
        <Toggle label="Require a choice" value={draft.required} onChange={(required) => form.update({ required })} />
        <Toggle label="Allow multiple choices" value={draft.allow_multiple} onChange={(allow_multiple) => form.update({ allow_multiple })} />
      </>}
      <Toggle label="Active" value={draft.active} onChange={(active) => form.update({ active })} />
      <AppText variant="subheading">Categories ({draft.category_ids.length} selected)</AppText>
      {form.categories.data?.map((category) => <Toggle key={category.id} label={category.name} value={draft.category_ids.includes(category.id)} onChange={() => form.toggleMapping('category_ids', category.id)} />)}
      <AppText variant="subheading">Products ({draft.product_ids.length} selected)</AppText>
      <Field accessibilityLabel="Search products" placeholder="Search products" value={form.search} onChangeText={form.setSearch} />
      {products?.items.map((product) => <Toggle key={product.id} label={product.name} value={draft.product_ids.includes(product.id)} onChange={() => form.toggleMapping('product_ids', product.id)} />)}
      <Row style={{ gap: space.sm }}>
        <Button title="Previous" variant="outline" size="sm" disabled={form.page === 1} onPress={() => form.setPage(form.page - 1)} />
        <Button title="Next" variant="outline" size="sm" disabled={!products || products.page * products.page_size >= products.total} onPress={() => form.setPage(form.page + 1)} />
      </Row>
      {error && <AppText accessibilityRole="alert" color={colors.destructive}>{errorMessage(error)}</AppText>}
      <Button title="Save option" loading={form.save.isPending} disabled={!form.valid} onPress={() => form.save.mutate()} />
    </Sheet>}
  </StackFrame>;
}
