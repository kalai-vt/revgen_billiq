import { createContext, useContext, useState, type ReactNode } from 'react';
import { Modal, Pressable, StyleSheet, View } from 'react-native';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useFeatureFlags } from '@/features/settings/hooks/useFeatureFlags';
import { useAuthStore } from '~/lib/session';
import { colors, radius, shadow, space } from '~/theme';
import { AiAssistPanel } from './AiAssistPanel';

const OpenAssistant = createContext<(() => void) | null>(null);

export function useOpenAssistant() {
  return useContext(OpenAssistant);
}

export function AiAssistLauncher({ children, hideIcon, pathname }: { children: ReactNode; hideIcon?: boolean; pathname?: string }) {
  const insets = useSafeAreaInsets();
  const role = useAuthStore((state) => state.user?.role);
  const { data: flags } = useFeatureFlags();
  const enabled = flags?.ai_assistance === true && !flags.multi_branch && (role === 'owner' || role === 'manager');
  const [open, setOpen] = useState(false);
  const openAssistant = enabled ? () => setOpen(true) : null;
  const close = () => setOpen(false);
  return <OpenAssistant.Provider value={openAssistant}>
    <View style={styles.stack}>
      {children}
      {openAssistant && !hideIcon && <Pressable accessibilityRole="button" accessibilityLabel="Open BillIQ AI Assist"
        style={[styles.launch, { bottom: insets.bottom + 134 }]} onPress={openAssistant}>
        <MaterialCommunityIcons name="robot" size={27} color={colors.primaryForeground} />
      </Pressable>}
      {open && enabled && <Modal visible animationType="fade" transparent onRequestClose={close}>
        <View style={[styles.overlay, { paddingBottom: insets.bottom + space.md, paddingTop: insets.top + space.md }]}>
          <Pressable style={StyleSheet.absoluteFill} onPress={close} accessibilityElementsHidden importantForAccessibility="no" />
          <View style={styles.panel} accessibilityViewIsModal>
            <AiAssistPanel onClose={close} pathname={pathname} />
          </View>
        </View>
      </Modal>}
    </View>
  </OpenAssistant.Provider>;
}

const styles = StyleSheet.create({
  stack: { flex: 1 },
  launch: { position: 'absolute', right: space.lg, width: 50, height: 50, borderRadius: radius.full,
    alignItems: 'center', justifyContent: 'center', backgroundColor: colors.primary, boxShadow: shadow.primary, elevation: 7 },
  overlay: { flex: 1, justifyContent: 'flex-end', alignItems: 'center', backgroundColor: colors.overlay, paddingHorizontal: space.md },
  panel: { height: '86%', width: '100%', maxWidth: 640, borderRadius: radius.xxl, overflow: 'hidden', backgroundColor: colors.canvas },
});
