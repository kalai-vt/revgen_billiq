/** Android implementation of billing-app's `@/lib/api-client` — same exports, same envelope and
 * error semantics, so every shared web API module (restaurant, products, categories, settings,
 * POS/invoices, auth) runs unchanged on Android. Differences are only what a phone needs:
 *   - absolute URLs (the web app relies on same-origin relative paths);
 *   - tokens in SecureStore instead of localStorage;
 *   - a request timeout, and offline failures reported as "no connection" rather than a raw
 *     TypeError — tills live on flaky shop Wi-Fi;
 *   - one shared token refresh: several polling queries can hit 401 at the same moment, and
 *     refreshing once per request would rotate the refresh token out from under the others.
 */
import { onlineManager } from '@tanstack/react-query';
import { apiUrl } from '~/lib/serverConfig';
import { clearTokens, getAccessToken, getRefreshToken, storeTokens } from '~/lib/tokenStore';
import { sessionExpired, subscriptionBlocked } from '~/lib/sessionEvents';

const REQUEST_TIMEOUT_MS = 20_000;

interface ApiEnvelope<T> {
  success: boolean;
  message: string;
  data?: T;
  errors?: string[];
}

export interface SubscriptionRequiredDetail {
  code: 'SUBSCRIPTION_REQUIRED';
  message: string;
  subscription_status: string;
  suspension_reason: string | null;
}

export class ApiError extends Error {
  status: number;
  /** Present only for the structured-`detail` 402 case; every other error path leaves this undefined. */
  detail?: SubscriptionRequiredDetail;
  constructor(status: number, message: string, detail?: SubscriptionRequiredDetail) {
    super(message);
    this.status = status;
    this.detail = detail;
  }
}

/** Status 0 = the request never got an HTTP answer (offline, DNS, timeout). */
export function isNetworkError(err: unknown): boolean {
  return err instanceof ApiError && err.status === 0;
}

function isSubscriptionRequiredDetail(value: unknown): value is SubscriptionRequiredDetail {
  return typeof value === 'object' && value !== null && (value as { code?: unknown }).code === 'SUBSCRIPTION_REQUIRED';
}

/** Why a request got no HTTP answer, in words a cashier can act on. "No internet" is only said
 * when the phone really is offline — a request that fails while online (server unreachable, TLS,
 * a body the networking layer rejected) used to be reported as "no internet" too, which hid the
 * real cause. */
export function requestFailureMessage(err: unknown, timedOut: boolean): string {
  if (timedOut) return 'The server took too long to respond. Check your internet connection and try again.';
  if (!onlineManager.isOnline()) return 'No internet connection. Check Wi-Fi or mobile data and try again.';
  const detail = err instanceof Error ? err.message : String(err ?? '');
  const generic = !detail || /network request failed|failed to fetch|network ?error/i.test(detail);
  return generic
    ? "Couldn't reach the BillIQ server. Check the internet connection and the server address, then try again."
    : `Couldn't complete the request: ${detail}`;
}

async function fetchWithTimeout(path: string, init: RequestInit): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    return await fetch(apiUrl(path), { ...init, signal: init.signal ?? controller.signal });
  } catch (err) {
    throw new ApiError(0, requestFailureMessage(err, controller.signal.aborted));
  } finally {
    clearTimeout(timer);
  }
}

let refreshInFlight: Promise<boolean> | null = null;

/** Single-flight: concurrent 401s share one refresh. */
function tryRefresh(): Promise<boolean> {
  if (!refreshInFlight) {
    refreshInFlight = doRefresh().finally(() => {
      refreshInFlight = null;
    });
  }
  return refreshInFlight;
}

async function doRefresh(): Promise<boolean> {
  const refreshToken = getRefreshToken();
  if (!refreshToken) return false;
  let response: Response;
  try {
    response = await fetchWithTimeout('/api/auth/refresh', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ refresh_token: refreshToken }),
    });
  } catch {
    // Offline is not a rejected session — keep the tokens and let the caller surface "no connection".
    return false;
  }
  if (!response.ok) {
    await clearTokens();
    sessionExpired.emit();
    return false;
  }
  const body = (await response.json().catch(() => ({}))) as ApiEnvelope<{ access_token: string; refresh_token: string }>;
  if (!body.success || !body.data) {
    await clearTokens();
    sessionExpired.emit();
    return false;
  }
  await storeTokens(body.data.access_token, body.data.refresh_token);
  return true;
}

function buildHeaders(options: RequestInit, json: boolean): Headers {
  const headers = new Headers(options.headers);
  if (json && !(options.body instanceof FormData)) headers.set('Content-Type', 'application/json');
  headers.set('Accept', 'application/json');
  const token = getAccessToken();
  if (token) headers.set('Authorization', `Bearer ${token}`);
  return headers;
}

export async function request<T>(path: string, options: RequestInit = {}, retry = true): Promise<T> {
  const response = await fetchWithTimeout(path, { ...options, headers: buildHeaders(options, true) });

  if (response.status === 401 && retry && getRefreshToken()) {
    if (await tryRefresh()) return request<T>(path, options, false);
  }

  const body = (await response.json().catch(() => ({}))) as ApiEnvelope<T> & { detail?: unknown };
  if (!response.ok || body.success === false) {
    if (isSubscriptionRequiredDetail(body.detail)) {
      subscriptionBlocked.emit({
        message: body.detail.message,
        subscriptionStatus: body.detail.subscription_status,
        suspensionReason: body.detail.suspension_reason,
      });
      throw new ApiError(response.status, body.detail.message, body.detail);
    }
    if (response.status === 401) sessionExpired.emit();
    const detailMessage = typeof body.detail === 'string' ? body.detail : undefined;
    const validationMessage = Array.isArray(body.detail)
      ? (body.detail as { msg?: string }[]).map((d) => d.msg).filter(Boolean).join('; ')
      : undefined;
    const message = detailMessage || validationMessage || body.message || fallbackMessage(response.status);
    throw new ApiError(response.status, message);
  }
  return body.data as T;
}

/** What a person sees when the server answered with an error but no message of its own (a crash,
 * a proxy page). The status stays in the text, so support can tell what happened. */
export function fallbackMessage(status: number): string {
  if (status >= 500) return `The server ran into a problem (error ${status}). Try again in a moment; if it keeps happening, contact BillIQ support.`;
  if (status === 404) return `Not found (error 404). It may have been deleted on another device.`;
  if (status === 403) return `Your account isn't allowed to do this (error 403).`;
  return `The request didn't go through (error ${status}).`;
}

export async function requestBlob(path: string, options: RequestInit = {}, retry = true): Promise<Blob> {
  const response = await fetchWithTimeout(path, { ...options, headers: buildHeaders(options, false) });
  if (response.status === 401 && retry && getRefreshToken()) {
    if (await tryRefresh()) return requestBlob(path, options, false);
  }
  if (!response.ok) throw new ApiError(response.status, fallbackMessage(response.status));
  return response.blob();
}
