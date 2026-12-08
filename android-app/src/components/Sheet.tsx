import type { ReactNode } from 'react';
import { KeyboardAvoidingView, Modal, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { Feather } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useLayout } from '~/lib/layout';
import { colors, radius, shadow, space } from '~/theme';
import { AppText, Row } from './ui';

/** Modal panel used for pickers and editors (tables, a cart line, customers, held bills): a bottom
 * sheet on phones, a centered card on tablets. */
export function Sheet({
  visible,
  title,
  onClose,
  children,
  footer,
  maxWidth = 520,
  scroll = true,
}: {
  visible: boolean;
  title: string;
  onClose: () => void;
  children: ReactNode;
  footer?: ReactNode;
  maxWidth?: number;
  scroll?: boolean;
}) {
  const { isTablet } = useLayout();
  const insets = useSafeAreaInsets();
  const bottomSheet = !isTablet;
  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose} statusBarTranslucent>
      <KeyboardAvoidingView behavior="padding" style={[styles.backdrop, bottomSheet && styles.backdropBottom]}>
        <Pressable style={StyleSheet.absoluteFill} onPress={onClose} accessibilityLabel="Close" />
        <View style={[styles.sheet, { maxWidth }, bottomSheet && [styles.sheetBottom, { paddingBottom: insets.bottom + space.xl }]]}>
          {bottomSheet ? <View style={styles.handle} /> : null}
          <Row style={{ justifyContent: 'space-between', marginBottom: space.lg, gap: space.md }}>
            <AppText variant="heading" style={{ flex: 1, fontSize: 19 }} numberOfLines={1}>
              {title}
            </AppText>
            <Pressable
              onPress={onClose}
              hitSlop={10}
              accessibilityRole="button"
              accessibilityLabel="Close"
              style={({ pressed }) => [styles.close, pressed && { backgroundColor: colors.border }]}
            >
              <Feather name="x" size={18} color={colors.foreground} />
            </Pressable>
          </Row>
          {scroll ? (
            <ScrollView style={{ flexGrow: 0 }} contentContainerStyle={{ gap: space.md }} keyboardShouldPersistTaps="handled">
              {children}
            </ScrollView>
          ) : (
            <View style={{ gap: space.md, flexShrink: 1 }}>{children}</View>
          )}
          {footer ? <View style={{ marginTop: space.lg, gap: space.sm }}>{footer}</View> : null}
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: { flex: 1, backgroundColor: colors.overlay, justifyContent: 'center', padding: space.lg },
  backdropBottom: { justifyContent: 'flex-end', padding: 0 },
  sheet: {
    alignSelf: 'center',
    width: '100%',
    maxHeight: '90%',
    backgroundColor: colors.card,
    borderRadius: radius.xxl,
    padding: space.xl,
    boxShadow: shadow.lg,
  },
  sheetBottom: { maxWidth: undefined, borderBottomLeftRadius: 0, borderBottomRightRadius: 0, borderTopLeftRadius: 28, borderTopRightRadius: 28, paddingTop: space.md },
  handle: { alignSelf: 'center', width: 40, height: 5, borderRadius: 3, backgroundColor: colors.border, marginBottom: space.md },
  close: { width: 34, height: 34, borderRadius: 17, backgroundColor: colors.muted, alignItems: 'center', justifyContent: 'center' },
});
