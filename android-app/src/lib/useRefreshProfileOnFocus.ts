import { useCallback } from 'react';
import { useFocusEffect } from 'expo-router';
import { useAuthStore } from './session';

export function useRefreshProfileOnFocus() {
  useFocusEffect(useCallback(() => {
    void useAuthStore.getState().refreshProfile();
  }, []));
}
