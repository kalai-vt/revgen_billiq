import { forwardRef, useState, type ComponentProps, type ComponentRef, type ReactNode } from 'react';
import {
  ActivityIndicator,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
  type PressableProps,
  type StyleProp,
  type TextInputProps,
  type TextProps,
  type TextStyle,
  type ViewProps,
  type ViewStyle,
} from 'react-native';
import { Feather, MaterialCommunityIcons } from '@expo/vector-icons';
import { Image } from 'expo-image';
import { apiUrl } from '~/lib/serverConfig';
import { colors, fonts, gradient, radius, shadow, space } from '~/theme';

export type IconName = ComponentProps<typeof Feather>['name'];
export type GlyphName = ComponentProps<typeof MaterialCommunityIcons>['name'];

// ---------- Text ----------

type TextVariant = 'display' | 'title' | 'heading' | 'subheading' | 'body' | 'label' | 'caption' | 'overline' | 'mono';

const textStyles: Record<TextVariant, TextStyle> = {
  display: { fontFamily: fonts.bold, fontSize: 30, lineHeight: 36, letterSpacing: -0.8, fontVariant: ['tabular-nums'] },
  title: { fontFamily: fonts.bold, fontSize: 24, lineHeight: 30, letterSpacing: -0.5 },
  heading: { fontFamily: fonts.bold, fontSize: 18, lineHeight: 24, letterSpacing: -0.3 },
  subheading: { fontFamily: fonts.semibold, fontSize: 15, lineHeight: 20, letterSpacing: -0.1 },
  body: { fontFamily: fonts.regular, fontSize: 15, lineHeight: 21 },
  label: { fontFamily: fonts.medium, fontSize: 13, lineHeight: 18 },
  caption: { fontFamily: fonts.regular, fontSize: 12, lineHeight: 16, color: colors.mutedForeground },
  overline: {
    fontFamily: fonts.semibold,
    fontSize: 11,
    lineHeight: 14,
    letterSpacing: 0.8,
    textTransform: 'uppercase',
    color: colors.mutedForeground,
  },
  mono: { fontFamily: fonts.semibold, fontSize: 13, lineHeight: 18, fontVariant: ['tabular-nums'] },
};

export function AppText({
  variant = 'body',
  color,
  style,
  ...props
}: TextProps & { variant?: TextVariant; color?: string }) {
  return <Text {...props} style={[{ color: colors.foreground }, textStyles[variant], color ? { color } : null, style]} />;
}

/** An icon on a tinted rounded square — the list/KPI icon used across the app. */
export function IconTile({
  name,
  tint = colors.primary,
  size = 36,
  solid,
  style,
  glyph,
}: {
  name: IconName;
  tint?: string;
  size?: number;
  /** Filled with the tint (white icon) instead of a soft wash. */
  solid?: boolean;
  style?: StyleProp<ViewStyle>;
  /** A MaterialCommunityIcons glyph (₹, chef hat…) shown instead of the Feather `name`. */
  glyph?: GlyphName;
}) {
  return (
    <View
      style={[
        {
          width: size,
          height: size,
          borderRadius: Math.round(size * 0.32),
          backgroundColor: solid ? tint : `${tint}17`,
          alignItems: 'center',
          justifyContent: 'center',
        },
        style,
      ]}
    >
      {glyph ? (
        <MaterialCommunityIcons name={glyph} size={Math.round(size * 0.56)} color={solid ? '#FFFFFF' : tint} />
      ) : (
        <Feather name={name} size={Math.round(size * 0.48)} color={solid ? '#FFFFFF' : tint} />
      )}
    </View>
  );
}

/** The BillIQ app mark: the launcher icon's white bolt on the brand gradient. */
export function BrandMark({ size = 44, style }: { size?: number; style?: StyleProp<ViewStyle> }) {
  return (
    <View
      style={[
        {
          width: size,
          height: size,
          borderRadius: Math.round(size * 0.3),
          backgroundColor: colors.primary,
          backgroundImage: gradient.brand,
          boxShadow: shadow.primary,
          alignItems: 'center',
          justifyContent: 'center',
        },
        style,
      ]}
    >
      <Feather name="zap" size={Math.round(size * 0.5)} color="#FFFFFF" />
    </View>
  );
}

/** Profile photo with initials when the photo is absent or unavailable. */
export function Avatar({ name, imageUrl, size = 48 }: { name?: string | null; imageUrl?: string | null; size?: number }) {
  const uri = imageUrl ? apiUrl(imageUrl) : null;
  const [loadedUri, setLoadedUri] = useState<string | null>(null);
  const initials =
    (name ?? '')
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((part) => part[0]!.toUpperCase())
      .join('') || '?';
  return (
    <View
      style={{
        width: size,
        height: size,
        borderRadius: size / 2,
        backgroundColor: colors.primary,
        backgroundImage: gradient.brand,
        alignItems: 'center',
        justifyContent: 'center',
        overflow: 'hidden',
      }}
    >
      <Text style={{ color: '#FFFFFF', fontFamily: fonts.bold, fontSize: Math.round(size * 0.38) }}>{initials}</Text>
      {uri && (
        <Image
          key={uri}
          source={{ uri }}
          style={[StyleSheet.absoluteFill, { opacity: loadedUri === uri ? 1 : 0 }]}
          contentFit="cover"
          cachePolicy="memory-disk"
          onLoad={() => setLoadedUri(uri)}
          onError={() => setLoadedUri(null)}
          accessibilityLabel="Profile photo"
          accessible={loadedUri === uri}
        />
      )}
    </View>
  );
}

// ---------- Button ----------

type ButtonVariant = 'primary' | 'outline' | 'ghost' | 'destructive' | 'secondary';
type ButtonSize = 'sm' | 'md' | 'lg';

const buttonColors: Record<ButtonVariant, { bg: string; fg: string; border: string; pressed: string }> = {
  primary: { bg: colors.primary, fg: '#FFFFFF', border: 'transparent', pressed: colors.primaryPressed },
  secondary: { bg: colors.accent, fg: colors.accentForeground, border: 'transparent', pressed: '#E4DCFF' },
  outline: { bg: colors.card, fg: colors.foreground, border: colors.border, pressed: colors.muted },
  ghost: { bg: 'transparent', fg: colors.foreground, border: 'transparent', pressed: colors.muted },
  destructive: { bg: colors.destructive, fg: '#FFFFFF', border: 'transparent', pressed: '#C10007' },
};

const buttonSizes: Record<ButtonSize, { height: number; paddingX: number; font: number; icon: number }> = {
  sm: { height: 38, paddingX: 14, font: 13, icon: 15 },
  md: { height: 46, paddingX: 18, font: 15, icon: 17 },
  lg: { height: 54, paddingX: 22, font: 16, icon: 19 },
};

export interface ButtonProps extends Omit<PressableProps, 'style' | 'children'> {
  title?: string;
  icon?: IconName;
  /** Icon after the title (e.g. a chevron on a "View bill" button). */
  iconRight?: IconName;
  variant?: ButtonVariant;
  size?: ButtonSize;
  loading?: boolean;
  fullWidth?: boolean;
  style?: StyleProp<ViewStyle>;
}

export function Button({
  title,
  icon,
  iconRight,
  variant = 'primary',
  size = 'md',
  loading = false,
  disabled,
  fullWidth,
  accessibilityLabel,
  style,
  ...props
}: ButtonProps) {
  const palette = buttonColors[variant];
  const dims = buttonSizes[size];
  const isDisabled = disabled || loading;
  const raised = !isDisabled && (variant === 'primary' || variant === 'destructive');
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? title}
      accessibilityState={{ disabled: !!isDisabled, busy: loading }}
      disabled={isDisabled}
      {...props}
      style={({ pressed }) => [
        styles.button,
        {
          minHeight: dims.height,
          paddingHorizontal: title ? dims.paddingX : 0,
          width: title ? undefined : dims.height,
          backgroundColor: pressed ? palette.pressed : palette.bg,
          borderColor: palette.border,
          opacity: isDisabled ? 0.45 : 1,
        },
        variant === 'primary' && !pressed && !isDisabled ? { backgroundImage: gradient.brand } : null,
        raised && !pressed ? { boxShadow: variant === 'primary' ? shadow.primary : '0px 6px 16px rgba(231, 0, 11, 0.25)' } : null,
        variant === 'outline' && !isDisabled ? { boxShadow: shadow.sm } : null,
        pressed && { transform: [{ scale: 0.98 }] },
        fullWidth && { alignSelf: 'stretch' },
        style,
      ]}
    >
      {loading ? (
        <ActivityIndicator size="small" color={palette.fg} />
      ) : icon ? (
        <Feather name={icon} size={dims.icon} color={palette.fg} />
      ) : null}
      {title ? (
        <Text style={{ color: palette.fg, fontFamily: fonts.semibold, fontSize: dims.font, letterSpacing: -0.1 }} numberOfLines={1}>
          {title}
        </Text>
      ) : null}
      {iconRight && !loading ? <Feather name={iconRight} size={dims.icon} color={palette.fg} /> : null}
    </Pressable>
  );
}

// ---------- Surfaces ----------

/** White card with a soft tinted shadow. `flat` drops the shadow (for cards inside cards/sheets). */
export function Card({ style, flat, ...props }: ViewProps & { flat?: boolean }) {
  return <View {...props} style={[styles.card, !flat && { boxShadow: shadow.md }, style]} />;
}

export function Divider({ style }: { style?: StyleProp<ViewStyle> }) {
  return <View style={[{ height: StyleSheet.hairlineWidth, backgroundColor: colors.border }, style]} />;
}

export function Row({ style, ...props }: ViewProps) {
  return <View {...props} style={[{ flexDirection: 'row', alignItems: 'center' }, style]} />;
}

/** Card title row: icon tile, title, optional subtitle and right-side content. */
export function CardHeader({
  icon,
  glyph,
  tint,
  title,
  subtitle,
  right,
}: {
  icon: IconName;
  glyph?: GlyphName;
  tint?: string;
  title: string;
  subtitle?: string;
  right?: ReactNode;
}) {
  return (
    <Row style={{ gap: space.md, alignItems: subtitle ? 'flex-start' : 'center' }}>
      <IconTile name={icon} glyph={glyph} tint={tint} size={38} />
      <View style={{ flex: 1, gap: 2 }}>
        <AppText variant="subheading" style={{ fontSize: 16 }}>
          {title}
        </AppText>
        {subtitle ? <AppText variant="caption">{subtitle}</AppText> : null}
      </View>
      {right}
    </Row>
  );
}

/** Small uppercase section label with an optional right-side action. */
export function SectionHeader({ title, action, style }: { title: string; action?: ReactNode; style?: StyleProp<ViewStyle> }) {
  return (
    <Row style={[{ justifyContent: 'space-between', gap: space.md, paddingHorizontal: 2 }, style]}>
      <AppText variant="overline">{title}</AppText>
      {action}
    </Row>
  );
}

/** Tappable settings-style row: icon tile, label, detail, chevron. */
export function ListItem({
  icon,
  tint,
  label,
  detail,
  onPress,
  danger,
  right,
}: {
  icon: IconName;
  tint?: string;
  label: string;
  detail?: string;
  onPress?: () => void;
  danger?: boolean;
  right?: ReactNode;
}) {
  return (
    <Pressable
      onPress={onPress}
      disabled={!onPress}
      accessibilityRole="button"
      style={({ pressed }) => [styles.listItem, pressed && { backgroundColor: colors.muted }]}
    >
      <IconTile name={icon} tint={danger ? colors.destructive : tint} size={38} />
      <View style={{ flex: 1, gap: 1 }}>
        <AppText variant="subheading" color={danger ? colors.destructive : undefined}>
          {label}
        </AppText>
        {detail ? (
          <AppText variant="caption" numberOfLines={1}>
            {detail}
          </AppText>
        ) : null}
      </View>
      {right ?? (!danger && onPress ? <Feather name="chevron-right" size={18} color={colors.subtle} /> : null)}
    </Pressable>
  );
}

// ---------- Input ----------

export interface FieldProps extends TextInputProps {
  label?: string;
  error?: string | null;
  hint?: string;
  containerStyle?: StyleProp<ViewStyle>;
  right?: ReactNode;
  /** Leading icon inside the box (e.g. "search"). */
  icon?: IconName;
}

export const Field = forwardRef<ComponentRef<typeof TextInput>, FieldProps>(function Field(
  { label, error, hint, containerStyle, right, icon, style, onFocus, onBlur, ...props },
  ref,
) {
  const [focused, setFocused] = useState(false);
  return (
    <View style={[{ gap: 6 }, containerStyle]}>
      {label ? (
        <AppText variant="label" color="#3B3950">
          {label}
        </AppText>
      ) : null}
      <View style={[styles.inputWrap, focused && styles.inputFocused, error ? { borderColor: colors.destructive } : null]}>
        {icon ? <Feather name={icon} size={17} color={focused ? colors.primary : colors.mutedForeground} /> : null}
        <TextInput
          ref={ref}
          placeholderTextColor={colors.subtle}
          selectionColor={colors.primary}
          cursorColor={colors.primary}
          {...props}
          onFocus={(event) => {
            setFocused(true);
            onFocus?.(event);
          }}
          onBlur={(event) => {
            setFocused(false);
            onBlur?.(event);
          }}
          style={[styles.input, style]}
        />
        {right}
      </View>
      {error ? (
        <AppText variant="caption" color={colors.destructive}>
          {error}
        </AppText>
      ) : hint ? (
        <AppText variant="caption">{hint}</AppText>
      ) : null}
    </View>
  );
});

// ---------- Badge / chips ----------

export function Badge({
  label,
  background = colors.accent,
  foreground = colors.accentForeground,
  dot,
  icon,
  style,
}: {
  label: string;
  background?: string;
  foreground?: string;
  /** Status dot colour, shown before the label. */
  dot?: string;
  icon?: IconName;
  style?: StyleProp<ViewStyle>;
}) {
  return (
    <View style={[styles.badge, { backgroundColor: background }, style]}>
      {dot ? <View style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: dot }} /> : null}
      {icon ? <Feather name={icon} size={11} color={foreground} /> : null}
      <Text style={{ color: foreground, fontFamily: fonts.semibold, fontSize: 11.5, letterSpacing: 0.1 }} numberOfLines={1}>
        {label}
      </Text>
    </View>
  );
}

export function Segmented<T extends string>({
  options,
  value,
  onChange,
  style,
}: {
  options: { value: T; label: string; icon?: IconName }[];
  value: T;
  onChange: (value: T) => void;
  style?: StyleProp<ViewStyle>;
}) {
  return (
    <View style={[styles.segmented, style]}>
      {options.map((option) => {
        const active = option.value === value;
        const color = active ? colors.accentForeground : colors.mutedForeground;
        return (
          <Pressable
            key={option.value}
            accessibilityRole="button"
            accessibilityLabel={option.label}
            accessibilityState={{ selected: active }}
            onPress={() => onChange(option.value)}
            style={[styles.segment, active && styles.segmentActive]}
          >
            {option.icon ? <Feather name={option.icon} size={14} color={color} /> : null}
            <Text numberOfLines={1} style={{ fontFamily: active ? fonts.semibold : fonts.medium, fontSize: 13, color }}>
              {option.label}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

export function Chip({
  label,
  active,
  onPress,
  count,
  icon,
}: {
  label: string;
  active?: boolean;
  onPress?: () => void;
  /** Small counter after the label (e.g. items in the category). */
  count?: number;
  icon?: IconName;
}) {
  const fg = active ? '#FFFFFF' : colors.foreground;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected: !!active }}
      onPress={onPress}
      style={({ pressed }) => [styles.chip, active && styles.chipActive, pressed && { transform: [{ scale: 0.97 }] }]}
    >
      {icon ? <Feather name={icon} size={14} color={active ? '#FFFFFF' : colors.mutedForeground} /> : null}
      <Text style={{ fontFamily: active ? fonts.semibold : fonts.medium, fontSize: 13, color: fg }} numberOfLines={1}>
        {label}
      </Text>
      {count !== undefined ? (
        <View style={[styles.chipCount, active && { backgroundColor: 'rgba(255,255,255,0.22)' }]}>
          <Text style={{ fontFamily: fonts.semibold, fontSize: 11, color: active ? '#FFFFFF' : colors.mutedForeground }}>{count}</Text>
        </View>
      ) : null}
    </Pressable>
  );
}

// ---------- Quantity stepper ----------

export function Stepper({
  value,
  onDecrement,
  onIncrement,
  disabled,
  size = 'md',
  noun = 'quantity',
}: {
  value: number;
  onDecrement: () => void;
  onIncrement: () => void;
  disabled?: boolean;
  size?: 'sm' | 'md';
  /** What the buttons change, for screen readers: "Decrease <noun>". */
  noun?: string;
}) {
  const button = size === 'sm' ? 28 : 34;
  return (
    <Row style={[styles.stepper, disabled && { opacity: 0.5 }]}>
      <Pressable
        accessibilityLabel={`Decrease ${noun}`}
        disabled={disabled}
        onPress={onDecrement}
        style={({ pressed }) => [styles.stepperButton, { width: button, height: button }, pressed && { backgroundColor: colors.muted }]}
        hitSlop={6}
      >
        <Feather name="minus" size={size === 'sm' ? 14 : 16} color={colors.primary} />
      </Pressable>
      <Text style={[styles.stepperValue, size === 'sm' && { minWidth: 28, fontSize: 14 }]}>{formatQuantity(value)}</Text>
      <Pressable
        accessibilityLabel={`Increase ${noun}`}
        disabled={disabled}
        onPress={onIncrement}
        style={({ pressed }) => [
          styles.stepperButton,
          { width: button, height: button, backgroundColor: pressed ? colors.primaryPressed : colors.primary },
        ]}
        hitSlop={6}
      >
        <Feather name="plus" size={size === 'sm' ? 14 : 16} color="#FFFFFF" />
      </Pressable>
    </Row>
  );
}

export function formatQuantity(value: number): string {
  return Number.isInteger(value) ? String(value) : value.toFixed(2).replace(/0+$/, '').replace(/\.$/, '');
}

// ---------- States ----------

export function LoadingState({ label = 'Loading…' }: { label?: string }) {
  return (
    <View style={styles.state}>
      <ActivityIndicator color={colors.primary} size="large" />
      <AppText variant="caption">{label}</AppText>
    </View>
  );
}

export function ErrorState({ title = "Couldn't load this", message, onRetry }: { title?: string; message?: string; onRetry?: () => void }) {
  return (
    <View style={styles.state}>
      <View style={[styles.stateIcon, { backgroundColor: colors.destructiveSoft, boxShadow: '0px 0px 0px 8px rgba(231, 0, 11, 0.05)' }]}>
        <Feather name="alert-triangle" size={26} color={colors.destructive} />
      </View>
      <AppText variant="heading" style={{ textAlign: 'center' }}>
        {title}
      </AppText>
      {message ? (
        <AppText variant="caption" style={{ textAlign: 'center', maxWidth: 360, fontSize: 13, lineHeight: 18 }}>
          {message}
        </AppText>
      ) : null}
      {onRetry ? <Button title="Try again" variant="outline" size="sm" icon="refresh-cw" onPress={onRetry} style={{ marginTop: 4 }} /> : null}
    </View>
  );
}

export function EmptyState({ icon = 'inbox', title, message, action }: { icon?: IconName; title: string; message?: string; action?: ReactNode }) {
  return (
    <View style={styles.state}>
      <View style={styles.stateIcon}>
        <Feather name={icon} size={26} color={colors.primary} />
      </View>
      <AppText variant="heading" style={{ textAlign: 'center' }}>
        {title}
      </AppText>
      {message ? (
        <AppText variant="caption" style={{ textAlign: 'center', maxWidth: 360, fontSize: 13, lineHeight: 18 }}>
          {message}
        </AppText>
      ) : null}
      {action ? <View style={{ marginTop: 4 }}>{action}</View> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  button: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    borderRadius: radius.lg,
    borderWidth: 1,
  },
  card: {
    backgroundColor: colors.card,
    borderRadius: radius.xl,
    borderWidth: 1,
    borderColor: colors.edge,
    padding: space.lg,
  },
  listItem: { flexDirection: 'row', alignItems: 'center', gap: space.md, paddingHorizontal: space.lg, paddingVertical: space.md, minHeight: 64 },
  inputWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.lg,
    backgroundColor: colors.field,
    paddingHorizontal: 14,
    minHeight: 48,
  },
  inputFocused: {
    borderColor: colors.primary,
    backgroundColor: colors.card,
    boxShadow: '0px 0px 0px 3px rgba(108, 71, 255, 0.14)',
  },
  input: { flex: 1, fontFamily: fonts.regular, fontSize: 15, color: colors.foreground, paddingVertical: 11 },
  badge: {
    alignSelf: 'flex-start',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 9,
    paddingVertical: 3,
    borderRadius: radius.full,
  },
  segmented: { flexDirection: 'row', backgroundColor: '#ECEAF5', borderRadius: radius.lg, padding: 4, gap: 4 },
  segment: {
    flex: 1,
    flexDirection: 'row',
    gap: 6,
    alignItems: 'center',
    justifyContent: 'center',
    minHeight: 36,
    paddingHorizontal: 10,
    borderRadius: radius.md,
  },
  segmentActive: { backgroundColor: colors.card, boxShadow: shadow.sm },
  chip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    minHeight: 38,
    paddingHorizontal: 16,
    borderRadius: radius.full,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.card,
  },
  chipActive: { backgroundColor: colors.primary, borderColor: colors.primary, boxShadow: shadow.primary },
  chipCount: { minWidth: 20, paddingHorizontal: 5, height: 18, borderRadius: 9, backgroundColor: colors.muted, alignItems: 'center', justifyContent: 'center' },
  stepper: { backgroundColor: colors.accent, borderRadius: radius.full, padding: 3, gap: 2 },
  stepperButton: {
    borderRadius: radius.full,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.card,
  },
  stepperValue: { minWidth: 34, textAlign: 'center', fontFamily: fonts.bold, fontSize: 15, color: colors.accentForeground, fontVariant: ['tabular-nums'] },
  state: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 10, padding: space.xl },
  stateIcon: {
    width: 64,
    height: 64,
    borderRadius: radius.full,
    backgroundColor: colors.accent,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 6,
    boxShadow: '0px 0px 0px 8px rgba(108, 71, 255, 0.06)',
  },
});
