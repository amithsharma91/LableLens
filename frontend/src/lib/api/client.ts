/**
 * HTTP access to the LabelLens API.
 *
 * ONE rule governs this module: it never invents a success. A request
 * that never reached the server, a request the server refused, and a
 * malformed answer are three different failures, and the caller is told
 * which one happened so it can show the truth.
 *
 * The API base URL comes from the public configuration (see
 * lib/config.ts). When it is unset, the client calls the same origin
 * that served the page.
 *
 * The bearer token is the caller's own Supabase session token. It is
 * read from the session, never stored here, never logged, and never
 * included in an error message.
 */

import {
  readApiBaseUrl,
  readPublicConfig,
  type PublicConfig,
} from '../config';
import { getSupabase } from '../supabase';

/**
 * The kinds of failure a request can end in.
 *
 * They are kept apart on purpose. A request that never reached the
 * server, a request the server refused, a response the app could not
 * read, and a deployment that is not configured at all are four
 * different problems, and the caller is told which one happened so it
 * can show the truth instead of a generic failure.
 */
export type ApiFailureKind =
  | 'transport'
  | 'http'
  | 'invalid-response'
  | 'configuration';

/** A failed API call. */
export class ApiError extends Error {
  /** The HTTP status, or 0 when no response was ever received. */
  readonly status: number;
  /** Which kind of failure this is. */
  readonly kind: ApiFailureKind;
  /**
   * The machine-readable code the API returned, when it sent one
   * (e.g. "NOT_FOUND"). It lets a caller tell one refusal from
   * another without parsing a message.
   */
  readonly code: string | null;
  /**
   * The API's request id, when it sent one. It is the correlation key
   * between a failure in the browser and a line in the server's log.
   */
  readonly requestId: string | null;
  /**
   * The message the API sent, when it sent one. The API's error
   * messages are written to be client-safe (no internals, no secrets),
   * so a caller MAY show this one — but most callers should still
   * prefer their own generic wording.
   */
  readonly apiMessage: string | null;

  constructor(
    message: string,
    status: number,
    kind: ApiFailureKind = status === 0 ? 'transport' : 'http',
    code: string | null = null,
    requestId: string | null = null,
    apiMessage: string | null = null,
  ) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.kind = kind;
    this.code = code;
    this.requestId = requestId;
    this.apiMessage = apiMessage;
  }
}

/** True when the request never reached the server (offline, DNS, CORS). */
export function isTransportFailure(error: unknown): boolean {
  return error instanceof ApiError && error.kind === 'transport';
}

/**
 * True when the server refused the request because the caller is not
 * (or no longer) signed in: a missing, malformed, or expired session.
 */
export function isAuthFailure(error: unknown): boolean {
  return (
    error instanceof ApiError &&
    error.kind === 'http' &&
    (error.status === 401 || error.status === 403)
  );
}

/** True when a response arrived but could not be read as the expected JSON. */
export function isInvalidResponse(error: unknown): boolean {
  return error instanceof ApiError && error.kind === 'invalid-response';
}

/** True when the call was aborted (a newer request superseded it). */
export function isAbortError(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    (error as { name?: string }).name === 'AbortError'
  );
}

/**
 * A safe, user-facing description of a failure.
 *
 * The message never contains a URL, a token, or anything the server
 * said. It distinguishes the cases a user can act on: not signed in,
 * the service is unreachable, the deployment is not configured, the
 * service answered with something unreadable, the service failed, and
 * everything else.
 */
export function describeApiError(error: unknown): string {
  if (error instanceof ApiError) {
    switch (error.kind) {
      case 'transport':
        return (
          'The ingredient service could not be reached. Check your ' +
          'connection and try again.'
        );
      case 'configuration':
        return (
          'This deployment is not configured for ingredient search, so it ' +
          'cannot be reached.'
        );
      case 'invalid-response':
        return (
          'The ingredient service sent a response this app could not read.'
        );
      case 'http':
        if (error.status === 401 || error.status === 403) {
          return 'You need to be signed in to view ingredient data.';
        }
        if (error.status >= 500) {
          return 'The ingredient service returned an error. Please try again.';
        }
        return 'The ingredient service could not complete that request.';
      default:
        break;
    }
  }
  return 'The ingredient service could not complete that request.';
}

/**
 * The local-demo bearer token, or null.
 *
 * Only the Vite DEV server can activate this: `import.meta.env.DEV` is
 * false in every `vite build` output, and `VITE_API_DEMO_TOKEN` is only
 * inlined when the dev server was started with `DEMO_MODE=true`. A
 * production bundle therefore cannot carry or use this path.
 */
function localDemoToken(
  env: Record<string, string | undefined>,
): string | null {
  if (!import.meta.env.DEV) return null;
  const token = env.VITE_API_DEMO_TOKEN;
  if (typeof token !== 'string') return null;
  const trimmed = token.trim();
  return trimmed === '' ? null : trimmed;
}

/** True when the page is running against the explicit local demo. */
export function isLocalDemo(): boolean {
  return localDemoToken(
    import.meta.env as unknown as Record<string, string | undefined>,
  ) !== null;
}

/** The caller's own access token, or null when there is no session. */
async function accessToken(): Promise<string | null> {
  // Local demo mode: when VITE_API_DEMO_TOKEN is inlined (only with
  // DEMO_MODE=true on the dev server), use it instead of a Supabase
  // session so the demo needs no real Supabase credentials.
  const demoToken = localDemoToken(
    import.meta.env as unknown as Record<string, string | undefined>,
  );
  if (demoToken) {
    return demoToken;
  }

  try {
    const supabase = getSupabase();
    const { data } = await supabase.auth.getSession();
    return data.session?.access_token ?? null;
  } catch {
    // The session could not be read. The request still goes out
    // WITHOUT an Authorization header, so the server answers 401 and
    // the caller learns that it is not signed in. That is a truthful
    // outcome.
    //
    // (A deployment with no usable public configuration never reaches
    // this point: readPublicConfig is called first and its failure is
    // reported as a configuration failure, not as a missing session.)
    return null;
  }
}

/**
 * Join the base URL and the path without doubling or dropping a slash.
 *
 * An EMPTY base means "the same origin that served this page": the path
 * is then used as-is, which is what the browser needs for a same-origin
 * request.
 */
export function joinUrl(baseUrl: string, path: string): string {
  const base = baseUrl.replace(/\/+$/, '');
  const suffix = path.startsWith('/') ? path : `/${path}`;
  return `${base}${suffix}`;
}

/**
 * True when the response declares a content type that is definitely not
 * JSON.
 *
 * A missing or empty content type is UNKNOWN and is not treated as a
 * failure here: the body parse is the authority in that case. A
 * declared `text/html` is different — that is what a hosting platform's
 * SPA fallback returns when a request was routed to the wrong place, and
 * it must be named as such rather than reported as an unreadable body.
 */
export function isNotJsonContentType(response: {
  headers?: unknown;
}): boolean {
  const headers = response.headers as
    | { get?: (name: string) => string | null }
    | undefined;
  if (!headers || typeof headers.get !== 'function') return false;
  const raw = headers.get('content-type');
  if (typeof raw !== 'string') return false;
  const value = raw.trim();
  if (value === '') return false;
  return !/^application\/(?:[\w.+-]+\+)?json\b/i.test(value);
}

/**
 * Read the error envelope the API returns on a refusal.
 *
 * The envelope is `{"error": {"code", "message"}, "meta":
 * {"request_id"}}`. The code lets a caller tell one refusal from
 * another, and the request id is the correlation key between a failure
 * in the browser and a line in the server's log. A body that is not
 * that shape yields nulls: the failure is still reported, just
 * without the extra detail.
 */
export async function readErrorDetail(
  response: Response,
): Promise<{
  code: string | null;
  requestId: string | null;
  apiMessage: string | null;
}> {
  try {
    const payload = await response.json();
    if (typeof payload !== 'object' || payload === null) {
      return { code: null, requestId: null, apiMessage: null };
    }
    const error = (payload as { error?: { code?: unknown; message?: unknown } })
      .error;
    const meta = (payload as { meta?: { request_id?: unknown } }).meta;
    const code = typeof error?.code === 'string' ? error.code : null;
    const apiMessage =
      typeof error?.message === 'string' ? error.message : null;
    const requestId =
      typeof meta?.request_id === 'string' ? meta.request_id : null;
    return { code, requestId, apiMessage };
  } catch {
    return { code: null, requestId: null, apiMessage: null };
  }
}

/**
 * Perform one API request and return the parsed `data` section.
 *
 * GET and POST share every rule that matters: the same headers, the
 * same bearer token, the same four failure kinds. Only the method and
 * the body differ, so a second implementation could drift from the
 * first — this is the one place a request is built.
 */
async function request<T>(
  path: string,
  method: 'GET' | 'POST',
  body: unknown,
  options: { signal?: AbortSignal },
): Promise<T> {
  let config: PublicConfig;
  try {
    const env = import.meta.env as unknown as Record<
      string,
      string | undefined
    >;
    // The local demo talks to the local backend with a development
    // token, so it must not require Supabase public configuration.
    config = localDemoToken(env)
      ? { supabaseUrl: '', supabaseAnonKey: '', apiBaseUrl: readApiBaseUrl(env) }
      : readPublicConfig(env);
  } catch {
    // The deployment has no usable public configuration. No request is
    // made, so this is NOT a transport failure and NOT a server error.
    throw new ApiError(
      'The deployment is not configured.',
      0,
      'configuration',
    );
  }
  const token = await accessToken();

  let response: Response;
  try {
    response = await fetch(joinUrl(config.apiBaseUrl, path), {
      method,
      headers: {
        Accept: 'application/json',
        ...(method === 'POST' ? { 'Content-Type': 'application/json' } : {}),
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      ...(method === 'POST' ? { body: JSON.stringify(body ?? {}) } : {}),
      ...(options.signal ? { signal: options.signal } : {}),
    });
  } catch (error) {
    if (isAbortError(error)) throw error;
    // The request never arrived: DNS, TLS, CORS, or offline.
    throw new ApiError('The request could not be delivered.', 0, 'transport');
  }

  if (!response.ok) {
    const { code, requestId, apiMessage } = await readErrorDetail(response);
    throw new ApiError(
      'The request was refused.',
      response.status,
      'http',
      code,
      requestId,
      apiMessage,
    );
  }

  if (isNotJsonContentType(response)) {
    // The server answered, but not with the API. The usual cause is a
    // request that was routed to the single-page app instead of the
    // API. It is NOT a success, whatever the status code says.
    throw new ApiError(
      'The response was not an API response.',
      response.status,
      'invalid-response',
    );
  }

  try {
    return (await response.json()) as T;
  } catch (error) {
    if (isAbortError(error)) throw error;
    // A response arrived but was not the document we expected. This is
    // neither a transport failure nor a server refusal: the server DID
    // answer, and the answer was not readable.
    throw new ApiError(
      'The response could not be read.',
      response.status,
      'invalid-response',
    );
  }
}

/**
 * GET a JSON document from the API.
 *
 * Throws `ApiError` on any failure. The message is generic on purpose:
 * the caller renders `describeApiError`, not the raw error.
 */
export async function apiGet<T>(
  path: string,
  options: { signal?: AbortSignal } = {},
): Promise<T> {
  return request<T>(path, 'GET', undefined, options);
}

/**
 * POST a JSON document to the API and return the parsed `data` section.
 *
 * The same headers, the same bearer token and the same failure kinds
 * as `apiGet`: only the method and the body differ.
 */
export async function apiPost<T>(
  path: string,
  body: unknown,
  options: { signal?: AbortSignal } = {},
): Promise<T> {
  return request<T>(path, 'POST', body, options);
}
