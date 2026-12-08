/** Substitute for billing-app's `@/features/auth/store/authStore` — the shared web modules read
 * `useAuthStore.getState().tenant` (e.g. the company name on a printed receipt); on Android that
 * is the app's own session store. */
export { useAuthStore } from '~/lib/session';
