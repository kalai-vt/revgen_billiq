import { useState } from 'react';
import { KeyboardAvoidingView, Modal, Pressable, StyleSheet, View } from 'react-native';
import { colors, radius, shadow, space } from '~/theme';
import { AppText, Button, Field, Row } from './ui';

/** A small modal text input — Android has no Alert.prompt. Used for item notes and the required
 * reason when cancelling a KOT. */
export function TextPrompt({
  visible,
  title,
  message,
  error,
  initialValue = '',
  placeholder,
  confirmLabel = 'Save',
  required = false,
  destructive = false,
  multiline = false,
  busy = false,
  onCancel,
  onSubmit,
}: {
  visible: boolean;
  title: string;
  message?: string;
  error?: string;
  initialValue?: string;
  placeholder?: string;
  confirmLabel?: string;
  required?: boolean;
  destructive?: boolean;
  multiline?: boolean;
  busy?: boolean;
  onCancel: () => void;
  onSubmit: (value: string) => void;
}) {
  const [value, setValue] = useState(initialValue);
  // Start from initialValue each time the prompt opens (React's "adjust state when a prop
  // changes" pattern — no effect, so no extra render with the stale value).
  const [wasVisible, setWasVisible] = useState(visible);
  if (visible !== wasVisible) {
    setWasVisible(visible);
    if (visible) setValue(initialValue);
  }
  const blocked = required && !value.trim();
  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onCancel} statusBarTranslucent>
      <KeyboardAvoidingView behavior="padding" style={styles.backdrop}>
        <Pressable style={StyleSheet.absoluteFill} onPress={onCancel} accessibilityLabel="Close" />
        <View style={styles.sheet}>
          <AppText variant="heading" style={{ fontSize: 19 }}>
            {title}
          </AppText>
          {message ? <AppText color={colors.mutedForeground}>{message}</AppText> : null}
          <Field
            value={value}
            onChangeText={setValue}
            placeholder={placeholder}
            autoFocus
            multiline={multiline}
            style={multiline ? { minHeight: 80, textAlignVertical: 'top' } : undefined}
            onSubmitEditing={() => !busy && !blocked && !multiline && onSubmit(value.trim())}
          />
          {error && <AppText accessibilityRole="alert" color={colors.destructive}>{error}</AppText>}
          <Row style={{ justifyContent: 'flex-end', gap: space.sm, marginTop: space.xs }}>
            <Button title="Cancel" variant="outline" onPress={onCancel} />
            <Button
              title={confirmLabel}
              variant={destructive ? 'destructive' : 'primary'}
              disabled={blocked}
              loading={busy}
              onPress={() => onSubmit(value.trim())}
            />
          </Row>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: { flex: 1, backgroundColor: colors.overlay, justifyContent: 'center', padding: space.xl },
  sheet: {
    alignSelf: 'center',
    width: '100%',
    maxWidth: 460,
    backgroundColor: colors.card,
    borderRadius: radius.xxl,
    padding: space.xl,
    gap: space.md,
    boxShadow: shadow.lg,
  },
});
