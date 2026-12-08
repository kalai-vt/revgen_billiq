import { useEffect } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Feather } from '@expo/vector-icons';
import { create } from 'zustand';
import { colors, fonts, radius, shadow } from '~/theme';

/** Same four kinds as the web app's sonner toasts (success / error / warning / info). Warnings
 * matter here: a KOT that didn't print is a warning that must be read, so they stay longer. */
type ToastKind = 'success' | 'error' | 'warning' | 'info';

interface ToastItem {
  id: number;
  kind: ToastKind;
  message: string;
}

interface ToastState {
  items: ToastItem[];
  push: (kind: ToastKind, message: string) => void;
  dismiss: (id: number) => void;
}

let nextId = 1;

const useToastStore = create<ToastState>((set) => ({
  items: [],
  push: (kind, message) => set((s) => ({ items: [...s.items.slice(-2), { id: nextId++, kind, message }] })),
  dismiss: (id) => set((s) => ({ items: s.items.filter((t) => t.id !== id) })),
}));

export const toast = {
  success: (message: string) => useToastStore.getState().push('success', message),
  error: (message: string) => useToastStore.getState().push('error', message),
  warning: (message: string) => useToastStore.getState().push('warning', message),
  info: (message: string) => useToastStore.getState().push('info', message),
};

const KIND_STYLE: Record<ToastKind, { icon: 'check-circle' | 'x-circle' | 'alert-triangle' | 'info'; color: string; ttl: number }> = {
  success: { icon: 'check-circle', color: colors.success, ttl: 3000 },
  error: { icon: 'x-circle', color: colors.destructive, ttl: 6000 },
  warning: { icon: 'alert-triangle', color: colors.warning, ttl: 8000 },
  info: { icon: 'info', color: colors.primary, ttl: 4000 },
};

function ToastRow({ item }: { item: ToastItem }) {
  const dismiss = useToastStore((s) => s.dismiss);
  const style = KIND_STYLE[item.kind];
  useEffect(() => {
    const timer = setTimeout(() => dismiss(item.id), style.ttl);
    return () => clearTimeout(timer);
  }, [dismiss, item.id, style.ttl]);
  return (
    <Pressable accessibilityRole="alert" onPress={() => dismiss(item.id)} style={styles.toast}>
      <View style={[styles.icon, { backgroundColor: `${style.color}1A` }]}>
        <Feather name={style.icon} size={17} color={style.color} />
      </View>
      <Text style={styles.text}>{item.message}</Text>
      <Feather name="x" size={14} color={colors.subtle} />
    </Pressable>
  );
}

export function ToastHost() {
  const items = useToastStore((s) => s.items);
  const insets = useSafeAreaInsets();
  if (items.length === 0) return null;
  return (
    <View pointerEvents="box-none" style={[styles.host, { top: insets.top + 8 }]}>
      {items.map((item) => (
        <ToastRow key={item.id} item={item} />
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  host: { position: 'absolute', left: 12, right: 12, alignItems: 'center', gap: 8, zIndex: 1000 },
  toast: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    maxWidth: 520,
    width: '100%',
    paddingLeft: 10,
    paddingRight: 14,
    paddingVertical: 10,
    backgroundColor: colors.card,
    borderRadius: radius.xl,
    borderWidth: 1,
    borderColor: colors.edge,
    boxShadow: shadow.lg,
  },
  icon: { width: 34, height: 34, borderRadius: 17, alignItems: 'center', justifyContent: 'center' },
  text: { flex: 1, fontFamily: fonts.medium, fontSize: 14, color: colors.foreground },
});
