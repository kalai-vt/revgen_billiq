/** Tiny pub/sub so the HTTP layer can tell the app "the session is gone" or "the subscription is
 * blocked" without importing UI or store code (which would create an import cycle with the shared
 * web API modules that sit between them). */

export interface SubscriptionBlock {
  message: string;
  subscriptionStatus: string;
  suspensionReason: string | null;
}

type Listener<T> = (value: T) => void;

function channel<T>() {
  const listeners = new Set<Listener<T>>();
  return {
    emit(value: T) {
      listeners.forEach((listener) => listener(value));
    },
    subscribe(listener: Listener<T>): () => void {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}

/** Refresh token rejected — the user must sign in again. */
export const sessionExpired = channel<void>();
/** A 402 SUBSCRIPTION_REQUIRED came back — show the blocked screen. */
export const subscriptionBlocked = channel<SubscriptionBlock>();
