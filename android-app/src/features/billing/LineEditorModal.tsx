import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { Feather } from '@expo/vector-icons';
import type { CartLine } from '@/features/pos/hooks/useCart';
import { effectivePrice } from '@/features/pos/lib/pricing';
import { Sheet } from '~/components/Sheet';
import { ProductThumb } from '~/components/ProductThumb';
import { AppText, Button, Field, Row, formatQuantity } from '~/components/ui';
import { money } from '~/lib/format';
import { unitSuffix } from '@/lib/units';
import { colors, radius, space } from '~/theme';

/** Edit one cart line — the web Billing screen's CartLineItem controls: quantity (decimals allowed,
 * for items sold by weight or volume) and, on a counter sale for a user allowed to, the unit price.
 * A table order prices from the order itself — the web makes price edits a no-op there too, and a
 * reduction on a tab goes through the bill's discount. */
interface LineEditorProps {
  line: CartLine | null;
  imageUrl?: string | null;
  priceEditable: boolean;
  priceLockedReason: string;
  onClose: () => void;
  onQuantity: (quantity: number) => void;
  onPrice: (price: number | null) => void;
  onRemove: () => void;
}

export function LineEditorModal(props: LineEditorProps) {
  if (!props.line) return null;
  // Keyed by product: the fields start from the line when the sheet opens for it, and a cart
  // refresh while it's open (a web edit syncing in, a re-render) never wipes what's being typed.
  return <LineEditor key={props.line.product.id} {...props} line={props.line} />;
}

function LineEditor({ line, imageUrl, priceEditable, priceLockedReason, onClose, onQuantity, onPrice, onRemove }: LineEditorProps & { line: CartLine }) {
  const [quantity, setQuantity] = useState(() => formatQuantity(line.quantity));
  const basePrice = line.overridePrice ?? line.product.selling_price;
  const [price, setPrice] = useState(() => String(basePrice));
  const addonPrice = effectivePrice(line) - basePrice;

  const qty = Number(quantity);
  const unitPrice = Number(price);
  const qtyValid = Number.isFinite(qty) && qty > 0;
  const priceValid = !priceEditable || (Number.isFinite(unitPrice) && unitPrice >= 0 && price.trim() !== '');
  const catalogPrice = line.product.selling_price;
  // Units & Loose Items: "per kg" on the price, "(kg)" on the quantity. Pieces show neither.
  const unit = unitSuffix(line.product.unit);
  const perUnit = unit ? `/${unit}` : '';

  function save() {
    if (qtyValid && qty !== line.quantity) onQuantity(qty);
    if (priceEditable && priceValid) {
      // Back to the catalogue price clears the override, as the web cart does.
      onPrice(unitPrice === catalogPrice ? null : unitPrice);
    }
    onClose();
  }

  return (
    <Sheet
      visible
      title="Edit item"
      onClose={onClose}
      footer={
        <>
          <Button title="Save" size="lg" disabled={!qtyValid || !priceValid} onPress={save} fullWidth />
          <Button
            title="Remove from bill"
            icon="trash-2"
            variant="ghost"
            onPress={() => {
              onRemove();
              onClose();
            }}
            fullWidth
          />
        </>
      }
    >
      <Row style={styles.product}>
        <ProductThumb name={line.product.name} imageUrl={imageUrl} size={60} radius={14} />
        <View style={{ flex: 1, gap: 2 }}>
          <AppText variant="subheading" numberOfLines={2}>
            {line.product.name}
          </AppText>
          <AppText variant="caption">
            Catalogue {money(catalogPrice)}
            {perUnit} · Tax {line.product.tax_rate_percent}%
          </AppText>
        </View>
      </Row>

      <Row style={{ gap: space.sm, alignItems: 'flex-end' }}>
        <Button icon="minus" variant="outline" accessibilityLabel="Decrease" onPress={() => setQuantity(formatQuantity(Math.max(0, (Number(quantity) || 0) - 1)))} />
        <Field
          containerStyle={{ flex: 1 }}
          label={unit ? `Quantity (${unit})` : 'Quantity / units'}
          value={quantity}
          onChangeText={setQuantity}
          keyboardType="decimal-pad"
          selectTextOnFocus
          style={{ textAlign: 'center', fontSize: 18 }}
          error={qtyValid ? null : 'Enter a quantity above 0 (decimals like 0.5 are fine).'}
        />
        <Button icon="plus" variant="secondary" accessibilityLabel="Increase" onPress={() => setQuantity(formatQuantity((Number(quantity) || 0) + 1))} />
      </Row>

      {priceEditable ? (
        <Field
          icon="tag"
          label={`${unit ? `Price per ${unit}` : 'Unit price'} (catalogue ${money(catalogPrice)})`}
          value={price}
          onChangeText={setPrice}
          keyboardType="decimal-pad"
          selectTextOnFocus
          error={priceValid ? null : 'Enter a price of 0 or more.'}
          hint="Price changes are recorded for audit, as on the web."
        />
      ) : (
        <Row style={styles.locked}>
          <Feather name="lock" size={14} color={colors.mutedForeground} />
          <AppText variant="caption" style={{ flex: 1 }}>
            Unit price {money(effectivePrice(line))}. {priceLockedReason}
          </AppText>
        </Row>
      )}

      <Row style={styles.total}>
        <AppText variant="label" color={colors.accentForeground}>
          Line total
        </AppText>
        <AppText variant="heading" color={colors.accentForeground}>
          {money((qtyValid ? qty : 0) * (priceEditable && priceValid ? unitPrice + addonPrice : effectivePrice(line)))}
        </AppText>
      </Row>
    </Sheet>
  );
}

const styles = StyleSheet.create({
  product: { gap: space.md, padding: space.md, borderRadius: radius.xl, backgroundColor: colors.canvas },
  locked: { gap: 8, alignItems: 'flex-start', padding: space.md, borderRadius: radius.lg, backgroundColor: colors.muted },
  total: { justifyContent: 'space-between', padding: space.md, borderRadius: radius.lg, backgroundColor: colors.accent },
});
