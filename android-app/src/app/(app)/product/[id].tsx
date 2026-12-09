import { useState } from 'react';
import { Alert, KeyboardAvoidingView, ScrollView, Switch, View } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import * as productsApi from '@/features/products/api';
import type { IdentifierType, ProductPayload } from '@/features/products/api';
import * as settingsApi from '@/features/settings/api';
import { useFeatureFlag } from '@/features/settings/hooks/useFeatureFlags';
import { DEFAULT_UNIT, UNITS, unitAllowsDecimal, type Unit } from '@/lib/units';
import { Header, StackFrame } from '~/components/chrome';
import { ProductThumb } from '~/components/ProductThumb';
import { pickProductPhoto, removeProductImage, uploadProductImage } from '~/lib/productImages';
import { toast } from '~/components/toast';
import { AppText, Button, Card, CardHeader, Chip, ErrorState, Field, LoadingState, Row } from '~/components/ui';
import { errorMessage } from '~/lib/format';
import { useLayout } from '~/lib/layout';
import { useBusinessLabels } from '~/lib/modules';
import { hasRole, useAuthStore } from '~/lib/session';
import { useCategories } from '~/features/order/useMenu';
import { colors, fonts, radius, space } from '~/theme';

const IDENTIFIER_LABELS: Record<IdentifierType, string> = {
  pid: 'PID',
  sku: 'SKU',
  barcode: 'Barcode',
  qr_code: 'QR code',
  model_number: 'Model no.',
  item_code: 'Item code',
  custom: 'Custom',
};

interface FormState {
  name: string;
  identifier_type: IdentifierType;
  identifier_value: string;
  category_id: string | null;
  selling_price: string;
  cost_price: string;
  tax_rate_percent: string;
  description: string;
  is_active: boolean;
  /** Units & Loose Items. */
  unit: Unit;
  pack_label: string;
  pack_size: string;
  /** Batch & Expiry. */
  track_expiry: boolean;
}

/** Short chip labels for the units (the web select shows the long ones). */
const UNIT_CHIP: Record<Unit, string> = {
  pcs: 'Pieces',
  kg: 'kg',
  g: 'g',
  l: 'Litre',
  ml: 'ml',
  m: 'Metre',
  box: 'Box',
  pack: 'Packet',
  bottle: 'Bottle',
  bag: 'Bag',
};

/** The form before any edit: a new item starts from the shop's defaults, an existing one from its
 * saved values. null while those are still loading. */
function initialForm(
  isNew: boolean,
  config: Awaited<ReturnType<typeof settingsApi.getProductConfig>> | undefined,
  preferences: Awaited<ReturnType<typeof settingsApi.getBusinessPreferences>> | undefined,
  p: productsApi.Product | undefined,
): FormState | null {
  if (isNew) {
    if (!config || !preferences) return null;
    return {
      name: '',
      identifier_type: config.default_identifier_type,
      identifier_value: '',
      category_id: null,
      selling_price: '',
      cost_price: '',
      tax_rate_percent: String(preferences.default_tax_percent ?? 0),
      description: '',
      is_active: true,
      unit: DEFAULT_UNIT,
      pack_label: '',
      pack_size: '',
      track_expiry: false,
    };
  }
  if (!p) return null;
  return {
    name: p.name,
    identifier_type: p.identifier_type,
    identifier_value: p.identifier_value,
    category_id: p.category_id,
    selling_price: String(p.selling_price),
    cost_price: String(p.cost_price),
    tax_rate_percent: String(p.tax_rate_percent),
    description: p.description ?? '',
    is_active: p.is_active,
    unit: p.unit ?? DEFAULT_UNIT,
    pack_label: p.pack_label ?? '',
    pack_size: p.pack_size ? String(p.pack_size) : '',
    track_expiry: p.track_expiry ?? false,
  };
}

export default function ProductScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const isNew = id === 'new';
  const queryClient = useQueryClient();
  const { gutter } = useLayout();
  const canDelete = hasRole(useAuthStore((s) => s.user?.role), 'owner');
  const labels = useBusinessLabels();
  // Off unless the admin turns them on for this account; restaurants never see these fields.
  const unitsModule = useFeatureFlag('units_of_measure');
  const batchExpiryModule = useFeatureFlag('batch_expiry');

  const productConfig = useQuery({ queryKey: ['settings', 'product-config'], queryFn: settingsApi.getProductConfig, enabled: isNew });
  const preferences = useQuery({ queryKey: ['settings', 'business-preferences'], queryFn: settingsApi.getBusinessPreferences, enabled: isNew });
  const categories = useCategories();
  // The list endpoint is the only product read the API offers; find this one by id across pages.
  const product = useQuery({
    queryKey: ['products', 'detail', id],
    enabled: !isNew,
    queryFn: async () => {
      for (let page = 1; page <= 30; page += 1) {
        const result = await productsApi.listProducts({ page, page_size: 100 });
        const found = result.items.find((p) => p.id === id);
        if (found) return found;
        if (page * 100 >= result.total) break;
      }
      throw new Error('This item no longer exists.');
    },
  });

  /** null until the first edit: until then the form shows the loaded item (or the new-item
   * defaults), so it's filled the moment the data arrives without copying it via an effect. */
  const [edited, setForm] = useState<FormState | null>(null);
  const form = edited ?? initialForm(isNew, productConfig.data, preferences.data, product.data);
  const [errors, setErrors] = useState<Partial<Record<keyof FormState, string>>>({});
  /** The photo just uploaded or removed here (undefined: show the item's saved photo). For a new
   * item, a local file waiting to upload once the product exists. */
  const [photoChange, setPhoto] = useState<string | null | undefined>(undefined);
  const photo = photoChange !== undefined ? photoChange : (product.data?.image_url ?? null);
  const [pendingPhoto, setPendingPhoto] = useState<string | null>(null);

  const uploadPhoto = useMutation({
    mutationFn: (fileUri: string) => uploadProductImage(id!, fileUri),
    onSuccess: (p) => {
      setPhoto(p.image_url ?? null);
      toast.success('Photo updated');
      void queryClient.invalidateQueries({ queryKey: ['products'] });
    },
    onError: (err) => toast.error(errorMessage(err, 'Could not upload the photo')),
  });

  const deletePhoto = useMutation({
    mutationFn: () => removeProductImage(id!),
    onSuccess: () => {
      setPhoto(null);
      toast.success('Photo removed');
      void queryClient.invalidateQueries({ queryKey: ['products'] });
    },
    onError: (err) => toast.error(errorMessage(err, 'Could not remove the photo')),
  });

  async function choosePhoto(source: 'camera' | 'library') {
    try {
      const fileUri = await pickProductPhoto(source);
      if (!fileUri) return;
      if (isNew) setPendingPhoto(fileUri);
      else uploadPhoto.mutate(fileUri);
    } catch (err) {
      toast.error(errorMessage(err, 'Could not open the camera or photos'));
    }
  }

  const save = useMutation({
    mutationFn: async (f: FormState) => {
      const payload: ProductPayload = {
        name: f.name.trim(),
        identifier_type: f.identifier_type,
        identifier_value: f.identifier_value.trim(),
        category_id: f.category_id,
        description: f.description.trim() || null,
        cost_price: Number(f.cost_price) || 0,
        selling_price: Number(f.selling_price) || 0,
        tax_rate_percent: Number(f.tax_rate_percent) || 0,
      };
      // A module that is off leaves its fields out, so saving here never clears them.
      if (unitsModule) {
        const label = f.pack_label.trim();
        const size = Number(f.pack_size);
        const hasPack = !!label && size > 0;
        payload.unit = f.unit;
        payload.pack_label = hasPack ? label : null;
        payload.pack_size = hasPack ? size : null;
      }
      if (batchExpiryModule) payload.track_expiry = f.track_expiry;
      if (!isNew) return productsApi.updateProduct(id!, { ...payload, is_active: f.is_active });
      const created = await productsApi.createProduct(payload);
      if (pendingPhoto) {
        // The product is saved either way; a photo that fails to upload is reported, and can be
        // added again from the item's edit screen.
        await uploadProductImage(created.id, pendingPhoto).catch((err: unknown) =>
          toast.warning(`${created.name} was saved, but its photo didn't upload (${errorMessage(err)}).`),
        );
      }
      return created;
    },
    onSuccess: (p) => {
      toast.success(`Saved ${p.name}`);
      void queryClient.invalidateQueries({ queryKey: ['products'] });
      router.back();
    },
    onError: (err) => toast.error(errorMessage(err, 'Could not save this item')),
  });

  const remove = useMutation({
    mutationFn: () => productsApi.deleteProduct(id!),
    onSuccess: () => {
      toast.success('Item deleted');
      void queryClient.invalidateQueries({ queryKey: ['products'] });
      router.back();
    },
    onError: (err) => toast.error(errorMessage(err, 'Could not delete this item')),
  });

  function submit() {
    if (!form) return;
    const next: typeof errors = {};
    if (!form.name.trim()) next.name = 'Name is required.';
    if (!form.identifier_value.trim()) next.identifier_value = `${IDENTIFIER_LABELS[form.identifier_type]} is required.`;
    if (!(Number(form.selling_price) >= 0) || form.selling_price.trim() === '') next.selling_price = 'Enter a price.';
    const tax = Number(form.tax_rate_percent);
    if (!(tax >= 0 && tax <= 100)) next.tax_rate_percent = 'Tax must be between 0 and 100.';
    if (unitsModule) {
      const hasLabel = !!form.pack_label.trim();
      const hasSize = form.pack_size.trim() !== '';
      if (hasSize && !(Number(form.pack_size) > 0)) next.pack_size = 'Enter a size above 0.';
      else if (hasLabel !== hasSize) next.pack_size = 'Give the pack both a name and a size, or leave both empty.';
    }
    setErrors(next);
    if (Object.keys(next).length === 0) save.mutate(form);
  }

  const loading = isNew ? productConfig.isPending || preferences.isPending : product.isPending;
  const loadError = isNew ? productConfig.error || preferences.error : product.error;

  return (
    <StackFrame>
      <Header
        title={isNew ? 'New item' : 'Edit item'}
        back
        right={
          !isNew && canDelete ? (
            <Button
              icon="trash-2"
              variant="outline"
              size="sm"
              accessibilityLabel="Delete item"
              loading={remove.isPending}
              onPress={() =>
                Alert.alert('Delete this item?', `It is removed from ${labels.theCatalog} and everywhere else. Bills it was already sold on keep it.`, [
                  { text: 'Keep', style: 'cancel' },
                  { text: 'Delete', style: 'destructive', onPress: () => remove.mutate() },
                ])
              }
            />
          ) : undefined
        }
      />
      {loading && !form ? (
        <LoadingState />
      ) : loadError && !form ? (
        <ErrorState message={errorMessage(loadError)} />
      ) : form ? (
        <KeyboardAvoidingView behavior="height" style={{ flex: 1 }}>
          <ScrollView
            contentContainerStyle={{ padding: gutter, paddingTop: space.xs, gap: space.lg, maxWidth: 720, width: '100%', alignSelf: 'center', paddingBottom: space.xxl }}
            keyboardShouldPersistTaps="handled"
          >
            <Card style={{ gap: space.md }}>
              <CardHeader icon="camera" title="Product Photo" subtitle={`Shown ${labels.onCatalog} while billing`} />
              <Row style={{ gap: space.lg, alignItems: 'center' }}>
                <ProductThumb name={form.name || 'Item'} imageUrl={isNew ? pendingPhoto : photo} size={104} radius={18} />
                <View style={{ flex: 1, gap: space.sm }}>
                  <Row style={{ gap: space.sm, flexWrap: 'wrap' }}>
                    <Button title="Take photo" icon="camera" size="sm" variant="secondary" loading={uploadPhoto.isPending} onPress={() => void choosePhoto('camera')} />
                    <Button title="Choose" icon="image" size="sm" variant="outline" disabled={uploadPhoto.isPending} onPress={() => void choosePhoto('library')} />
                  </Row>
                  {(isNew ? pendingPhoto : photo) ? (
                    <Button
                      title="Remove photo"
                      icon="x"
                      size="sm"
                      variant="ghost"
                      loading={deletePhoto.isPending}
                      onPress={() => (isNew ? setPendingPhoto(null) : deletePhoto.mutate())}
                      style={{ alignSelf: 'flex-start' }}
                    />
                  ) : (
                    <AppText variant="caption">Shown {labels.onCatalog} while billing. JPEG/PNG, resized automatically.</AppText>
                  )}
                </View>
              </Row>
            </Card>

            <Card style={{ gap: space.lg }}>
              <CardHeader icon="tag" tint={colors.info} title="Product Details" />
              <Field label="Name *" value={form.name} onChangeText={(name) => setForm({ ...form, name })} error={errors.name} placeholder="e.g. Paneer Tikka" />
              <View style={{ gap: 6 }}>
                <AppText variant="label" color={colors.mutedForeground}>
                  Identifier type
                </AppText>
                <Row style={{ flexWrap: 'wrap', gap: 8 }}>
                  {(Object.keys(IDENTIFIER_LABELS) as IdentifierType[]).map((t) => (
                    <Chip key={t} label={IDENTIFIER_LABELS[t]} active={form.identifier_type === t} onPress={() => setForm({ ...form, identifier_type: t })} />
                  ))}
                </Row>
              </View>
              <Field
                label={`${IDENTIFIER_LABELS[form.identifier_type]} *`}
                value={form.identifier_value}
                onChangeText={(identifier_value) => setForm({ ...form, identifier_value })}
                autoCapitalize="characters"
                error={errors.identifier_value}
              />
            </Card>

            <Card style={{ gap: space.lg }}>
              <CardHeader icon="tag" glyph="currency-inr" tint={colors.success} title="Pricing" subtitle="What the customer pays, and what it costs you" />
              <Row style={{ gap: space.md }}>
                <Field
                  containerStyle={{ flex: 1 }}
                  label={unitsModule && form.unit !== DEFAULT_UNIT ? `Selling price (₹ per ${form.unit}) *` : 'Selling price (₹) *'}
                  value={form.selling_price}
                  onChangeText={(selling_price) => setForm({ ...form, selling_price })}
                  keyboardType="decimal-pad"
                  error={errors.selling_price}
                />
                <Field
                  containerStyle={{ flex: 1 }}
                  label="Cost price (₹)"
                  value={form.cost_price}
                  onChangeText={(cost_price) => setForm({ ...form, cost_price })}
                  keyboardType="decimal-pad"
                />
              </Row>
              <Field
                label="Tax %"
                icon="percent"
                value={form.tax_rate_percent}
                onChangeText={(tax_rate_percent) => setForm({ ...form, tax_rate_percent })}
                keyboardType="decimal-pad"
                error={errors.tax_rate_percent}
              />
            </Card>

            {unitsModule ? (
              <Card style={{ gap: space.lg }}>
                <CardHeader
                  icon="box"
                  tint={colors.info}
                  title="Sold In"
                  subtitle={unitAllowsDecimal(form.unit) ? `Bill loose quantities like 2.5 ${form.unit}` : 'Price and stock are per unit'}
                />
                <Row style={{ flexWrap: 'wrap', gap: 8 }}>
                  {UNITS.map((u) => (
                    <Chip key={u.value} label={UNIT_CHIP[u.value]} active={form.unit === u.value} onPress={() => setForm({ ...form, unit: u.value })} />
                  ))}
                </Row>
                <Row style={{ gap: space.md }}>
                  <Field
                    containerStyle={{ flex: 1 }}
                    label="Pack name"
                    value={form.pack_label}
                    onChangeText={(pack_label) => setForm({ ...form, pack_label })}
                    placeholder="e.g. Bag"
                    maxLength={30}
                  />
                  <Field
                    containerStyle={{ flex: 1 }}
                    label={form.unit === DEFAULT_UNIT ? 'Pack size' : `Pack size (${form.unit})`}
                    value={form.pack_size}
                    onChangeText={(pack_size) => setForm({ ...form, pack_size })}
                    keyboardType="decimal-pad"
                    placeholder="e.g. 45"
                    error={errors.pack_size}
                  />
                </Row>
                <AppText variant="caption">Optional. Adds a one-tap button while billing — e.g. a 45 kg bag of an item sold loose by the kg.</AppText>
              </Card>
            ) : null}

            {batchExpiryModule ? (
              <Card style={{ gap: space.md }}>
                <Row style={{ justifyContent: 'space-between', gap: space.md }}>
                  <View style={{ flex: 1 }}>
                    <AppText variant="label" style={{ fontFamily: fonts.semibold }}>
                      Track expiry
                    </AppText>
                    <AppText variant="caption">Every stock-in asks for an expiry date; you are alerted before stock expires.</AppText>
                  </View>
                  <Switch
                    accessibilityLabel="Track expiry"
                    value={form.track_expiry}
                    onValueChange={(track_expiry) => setForm({ ...form, track_expiry })}
                    trackColor={{ true: colors.primary, false: colors.border }}
                    thumbColor="#FFFFFF"
                  />
                </Row>
              </Card>
            ) : null}

            <Card style={{ gap: space.md }}>
              <CardHeader icon="folder" tint={colors.warning} title="Category" />
              <Row style={{ flexWrap: 'wrap', gap: 8 }}>
                <Chip label="None" active={!form.category_id} onPress={() => setForm({ ...form, category_id: null })} />
                {(categories.data ?? []).map((c) => (
                  <Chip key={c.id} label={c.name} active={form.category_id === c.id} onPress={() => setForm({ ...form, category_id: c.id })} />
                ))}
              </Row>
              <Field
                label="Description (optional)"
                value={form.description}
                onChangeText={(description) => setForm({ ...form, description })}
                multiline
                style={{ minHeight: 70, textAlignVertical: 'top' }}
              />
              {!isNew ? (
                <Row style={{ justifyContent: 'space-between', gap: space.md, padding: space.md, borderRadius: radius.lg, backgroundColor: colors.canvas }}>
                  <View style={{ flex: 1 }}>
                    <AppText variant="label" style={{ fontFamily: fonts.semibold }}>
                      Available {labels.onCatalog}
                    </AppText>
                    <AppText variant="caption">Inactive items are hidden from new orders.</AppText>
                  </View>
                  <Switch
                    value={form.is_active}
                    onValueChange={(is_active) => setForm({ ...form, is_active })}
                    trackColor={{ true: colors.primary, false: colors.border }}
                    thumbColor="#FFFFFF"
                  />
                </Row>
              ) : null}
            </Card>
            <Button title={isNew ? 'Add item' : 'Save changes'} icon={isNew ? 'plus' : 'check'} size="lg" loading={save.isPending} onPress={submit} fullWidth />
          </ScrollView>
        </KeyboardAvoidingView>
      ) : null}
    </StackFrame>
  );
}
