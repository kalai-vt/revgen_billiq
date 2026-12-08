import { memo } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { Image } from 'expo-image';
import { productAvatarClasses, productInitial } from '@/features/pos/lib/productAvatar';
import { productImageUri } from '~/lib/productImages';
import { fonts } from '~/theme';

/** The web's colored-initial swatches (productAvatar.ts, Tailwind 100/700 pairs) as colors, so a
 * product without a photo gets the same color on the tablet as on the web Billing screen. */
const SWATCHES: Record<string, { bg: string; fg: string }> = {
  'bg-orange-100 text-orange-700': { bg: '#FFEDD5', fg: '#C2410C' },
  'bg-blue-100 text-blue-700': { bg: '#DBEAFE', fg: '#1D4ED8' },
  'bg-emerald-100 text-emerald-700': { bg: '#D1FAE5', fg: '#047857' },
  'bg-purple-100 text-purple-700': { bg: '#F3E8FF', fg: '#7E22CE' },
  'bg-rose-100 text-rose-700': { bg: '#FFE4E6', fg: '#BE123C' },
  'bg-amber-100 text-amber-700': { bg: '#FEF3C7', fg: '#B45309' },
  'bg-cyan-100 text-cyan-700': { bg: '#CFFAFE', fg: '#0E7490' },
  'bg-lime-100 text-lime-700': { bg: '#ECFCCB', fg: '#4D7C0F' },
};

/** A product's photo, or the web's colored initial when it has none. */
export const ProductThumb = memo(function ProductThumb({
  name,
  imageUrl,
  size = 40,
  radius = 10,
}: {
  name: string;
  imageUrl?: string | null;
  size?: number;
  radius?: number;
}) {
  const uri = productImageUri({ image_url: imageUrl });
  if (uri) {
    return (
      <Image
        source={{ uri }}
        style={{ width: size, height: size, borderRadius: radius }}
        contentFit="cover"
        cachePolicy="memory-disk"
        transition={120}
        accessibilityLabel={`Photo of ${name}`}
      />
    );
  }
  const swatch = SWATCHES[productAvatarClasses(name)] ?? SWATCHES['bg-blue-100 text-blue-700'];
  return (
    <View style={[styles.swatch, { width: size, height: size, borderRadius: radius, backgroundColor: swatch.bg }]}>
      <Text style={{ color: swatch.fg, fontFamily: fonts.semibold, fontSize: Math.round(size * 0.38) }}>{productInitial(name)}</Text>
    </View>
  );
});

/** Full-width product photo for the menu grid, or the web's colored initial on a large swatch. */
export const ProductCover = memo(function ProductCover({
  name,
  imageUrl,
  aspectRatio = 4 / 3,
  radius = 12,
}: {
  name: string;
  imageUrl?: string | null;
  aspectRatio?: number;
  radius?: number;
}) {
  const uri = productImageUri({ image_url: imageUrl });
  if (uri) {
    return (
      <Image
        source={{ uri }}
        style={{ width: '100%', aspectRatio, borderRadius: radius, backgroundColor: '#EFEDF7' }}
        contentFit="cover"
        cachePolicy="memory-disk"
        transition={150}
        recyclingKey={uri}
        accessibilityLabel={`Photo of ${name}`}
      />
    );
  }
  const swatch = SWATCHES[productAvatarClasses(name)] ?? SWATCHES['bg-blue-100 text-blue-700'];
  return (
    <View style={[styles.swatch, { width: '100%', aspectRatio, borderRadius: radius, backgroundColor: swatch.bg, overflow: 'hidden' }]}>
      <View style={[styles.swatchRing, { borderColor: `${swatch.fg}14` }]} />
      <Text style={{ color: swatch.fg, fontFamily: fonts.bold, fontSize: 34, letterSpacing: -0.5 }}>{productInitial(name)}</Text>
    </View>
  );
});

const styles = StyleSheet.create({
  swatch: { alignItems: 'center', justifyContent: 'center' },
  swatchRing: { position: 'absolute', width: 140, height: 140, borderRadius: 70, borderWidth: 18, right: -50, top: -60 },
});
