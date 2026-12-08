import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import { Feather } from '@expo/vector-icons';
import { colors, fonts, gradient, radius } from '~/theme';
import { formatQuantity } from './ui';

/** Phone: the floating "View bill" bar over the menu, like food-ordering and POS apps. Place it as
 * the last child of a `flex: 1` container; it pins itself to the bottom. */
export function CartBar({
  count,
  title,
  detail,
  total,
  syncing = false,
  actionLabel = 'View bill',
  onPress,
}: {
  count: number;
  title: string;
  detail: string;
  total: string;
  syncing?: boolean;
  actionLabel?: string;
  onPress: () => void;
}) {
  return (
    <View style={styles.wrap} pointerEvents="box-none">
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${actionLabel}: ${title}, ${total}`}
        onPress={onPress}
        style={({ pressed }) => [styles.bar, pressed && { transform: [{ scale: 0.98 }] }]}
      >
        <View style={styles.icon}>
          <Feather name="shopping-bag" size={20} color="#FFFFFF" />
          <View style={styles.count}>
            <Text style={styles.countText}>{count > 99 ? '99+' : formatQuantity(count)}</Text>
          </View>
        </View>
        <View style={{ flex: 1 }}>
          <Text style={styles.title} numberOfLines={1}>
            {title} · {total}
          </Text>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
            {syncing ? <ActivityIndicator size={10} color="#FFFFFF" /> : null}
            <Text style={styles.detail} numberOfLines={1}>
              {detail}
            </Text>
          </View>
        </View>
        <Text style={styles.action}>{actionLabel}</Text>
        <Feather name="chevron-right" size={18} color="#FFFFFF" />
      </Pressable>
    </View>
  );
}

/** Space to leave under a list so its last row clears the bar. */
export const CART_BAR_SPACE = 80;

const styles = StyleSheet.create({
  wrap: { position: 'absolute', left: 0, right: 0, bottom: 0, paddingHorizontal: 12, paddingBottom: 12 },
  bar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    minHeight: 62,
    paddingHorizontal: 14,
    borderRadius: radius.xl,
    backgroundColor: colors.primary,
    backgroundImage: gradient.brand,
    boxShadow: '0px 10px 28px rgba(108, 71, 255, 0.42)',
  },
  icon: {
    width: 40,
    height: 40,
    borderRadius: 12,
    backgroundColor: 'rgba(255, 255, 255, 0.18)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  count: {
    position: 'absolute',
    top: -6,
    right: -6,
    minWidth: 20,
    height: 20,
    paddingHorizontal: 4,
    borderRadius: 10,
    backgroundColor: '#FFFFFF',
    alignItems: 'center',
    justifyContent: 'center',
  },
  countText: { fontFamily: fonts.bold, fontSize: 11, color: colors.primary },
  title: { fontFamily: fonts.bold, fontSize: 15, color: '#FFFFFF', fontVariant: ['tabular-nums'] },
  detail: { fontFamily: fonts.regular, fontSize: 12, color: 'rgba(255, 255, 255, 0.8)' },
  action: { fontFamily: fonts.semibold, fontSize: 14, color: '#FFFFFF' },
});
