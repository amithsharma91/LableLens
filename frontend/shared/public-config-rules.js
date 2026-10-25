/**
 * Canonical rules for the PUBLIC (browser-visible) configuration.
 *
 * Single source of truth for "what shape must the public configuration have?".
 * It is imported by BOTH:
 *
 *   - src/lib/config.ts                 (runtime validator; runs in the browser)
 *   - scripts/check-bundle-config.mjs   (build-time guard; runs in Node)
 *
 * Sharing the rules is deliberate for the same reason as public-key-rules.js:
 * the build check and the runtime check must not be able to disagree. If they
 * did, a legitimate build would fail, or — far worse — a bundle that the
 * runtime would reject would ship.
 *
 * DESIGN RULE: this module is bundled into the client. It therefore must NOT
 * contain the literal name of any privileged role or key type: those literals
 * would land in dist/ and trip the secret guard that reads the bundle.
 *
 * This module is plain ESM with a sibling .d.ts so it can be shared by
 * TypeScript and by a plain-Node build script without a build step.
 */

/**
 * The only environment variables the client bundle may ever receive.
 *
 * Every one of them is public by construction (it is inlined into a public
 * browser bundle), so this list is a public-allowlist, not a secret.
 */
export const PUBLIC_CONFIG_VARS = [
  'VITE_SUPABASE_URL',
  'VITE_SUPABASE_ANON_KEY',
];

/**
 * Public environment variables that MAY be set but are not required.
 *
 * A variable in this list is only checked when it is actually set: an
 * unset variable falls back to a documented default and is not a build
 * failure. A variable that IS set must still satisfy the same rules as
 * a required one — well-formed, not a placeholder, and present in the
 * built bundle.
 *
 * `VITE_API_BASE_URL` is optional because the backend is not deployed
 * everywhere the frontend is: when it is absent the client talks to
 * the same origin it was served from.
 *
 * `VITE_API_DEMO_TOKEN` is optional and ONLY inlined when DEMO_MODE=true
 * at build time (local demo only). It is a short-lived development token
 * for the Vite dev server to authenticate against the local backend.
 */
export const OPTIONAL_PUBLIC_CONFIG_VARS = [
  'VITE_API_BASE_URL',
  'VITE_API_DEMO_TOKEN',
];

/**
 * The default API base URL when none is configured.
 *
 * EMPTY means "the same origin that served this page". The client then
 * requests `/api/v1/...` on that origin, which is the shape a reverse
 * proxy or a platform rewrite expects: the browser never needs a
 * second origin, so there is no second CORS decision to get right.
 *
 * The base is WHERE the backend is served from. It is NOT a path
 * prefix for the API version: the client always appends `/api/v1/...`
 * itself, so a base of `http://localhost:8000` yields
 * `http://localhost:8000/api/v1/...`. Writing `/api` into the base
 * would produce `/api/api/v1/...` and a 404.
 */
export const DEFAULT_API_BASE_URL = '';

/**
 * An absolute API origin: https://host[:port][/path]
 *
 * The optional path is a PROXY PREFIX (a backend mounted under a
 * sub-path), never the API version: the client appends `/api/v1/...`
 * itself.
 *
 * Plain HTTP is refused EXCEPT for loopback hosts, which is the local
 * development case (the backend serves http://localhost:8000). Every
 * other host must be HTTPS, so a deployment cannot silently ship a
 * browser bundle that talks to the backend in clear text.
 */
const API_BASE_URL_PATTERN =
  /^(?:https:\/\/[a-z0-9.-]+(?::\d{1,5})?(?:\/[^\s]*)?|\/(?!\/)[^\s]*)$/i;
const LOOPBACK_API_BASE_URL_PATTERN =
  /^http:\/\/(?:localhost|127\.0\.0\.1|\[::1\])(?::\d{1,5})?(?:\/[^\s]*)?$/i;

/**
 * True when the value is a usable API base URL.
 *
 * Accepts an absolute HTTPS origin, a loopback HTTP origin (local
 * development only), or a same-origin absolute path.
 */
export function isValidApiBaseUrl(value) {
  if (typeof value !== 'string') return false;
  const trimmed = value.trim();
  if (trimmed === '') return false;
  if (LOOPBACK_API_BASE_URL_PATTERN.test(trimmed)) return true;
  return API_BASE_URL_PATTERN.test(trimmed);
}

/**
 * A Supabase project origin: https://<project-ref>.supabase.co
 *
 * The project ref is the opaque, per-project host label. It is NOT validated
 * for existence here: that would require a network request, and this module
 * runs in the browser. Existence is a runtime concern; SHAPE is a build-time
 * concern, and shape is all this pattern promises.
 */
export const SUPABASE_URL_PATTERN = /^https:\/\/[a-z0-9-]+\.supabase\.co$/i;

/**
 * True when the value is a syntactically valid Supabase project origin.
 *
 * Rejects a non-HTTPS scheme, a non-Supabase host, and a host that merely
 * starts with a Supabase origin (`...supabase.co.evil.test`).
 */
export function isValidSupabaseUrl(value) {
  if (typeof value !== 'string') return false;
  return SUPABASE_URL_PATTERN.test(value.trim());
}
