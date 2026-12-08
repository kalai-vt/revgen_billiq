/** How often live restaurant data — the floor layout, an open order, kitchen tickets — is re-read.
 *
 * The backend runs on serverless functions that cannot hold WebSocket connections, so every client
 * (this web app and the Android POS app, which imports this same constant) polls the same
 * endpoints. A table opened, an item added or a KOT bumped on one device appears on the others
 * within one interval. React Query pauses the polling while a tab/app is in the background. */
export const RESTAURANT_SYNC_INTERVAL_MS = 3_000;
