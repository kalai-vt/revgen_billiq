import { useSyncExternalStore } from 'react';
import { onlineManager } from '@tanstack/react-query';

/** Live connectivity, from the same source React Query uses to pause and resume requests. */
export function useOnline(): boolean {
  return useSyncExternalStore(
    (onChange) => onlineManager.subscribe(onChange),
    () => onlineManager.isOnline(),
    () => true,
  );
}
