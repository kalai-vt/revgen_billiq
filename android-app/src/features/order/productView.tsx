import AsyncStorage from '@react-native-async-storage/async-storage';
import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';
import { Segmented, type IconName } from '~/components/ui';
import { useAuthStore } from '~/lib/session';

export type ProductView = 'list' | 'grid';

const useProductViewStore = create<{
  views: Record<string, ProductView>;
  save: (userId: string, view: ProductView) => void;
}>()(persist((set) => ({
  views: {},
  save: (userId, view) => set((state) => ({ views: { ...state.views, [userId]: view } })),
}), {
  name: 'billiq.productView',
  storage: createJSONStorage(() => AsyncStorage),
}));

export function useProductView(defaultView: ProductView) {
  const userId = useAuthStore((state) => state.user?.id);
  const view = useProductViewStore((state) => userId ? state.views[userId] ?? defaultView : defaultView);
  const save = useProductViewStore((state) => state.save);
  return { view, setView: (value: ProductView) => { if (userId) save(userId, value); } };
}

const options: { value: ProductView; label: string; icon: IconName }[] = [
  { value: 'list', label: 'List', icon: 'list' },
  { value: 'grid', label: 'Grid', icon: 'grid' },
];

export function ProductViewPicker({ view, setView }: ReturnType<typeof useProductView>) {
  return <Segmented options={options} value={view} onChange={setView} style={{ width: 164 }} />;
}
