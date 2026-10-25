/**
 * Public browser configuration.
 *
 * Vite inlines into the client bundle only the environment variables named in
 * `envPrefix` (see vite.config.ts), which is an explicit allow-list of the two
 * variables read here. That allow-list is the security boundary for this file:
 * a privileged key without the prefix is never bundled, and a privileged key
 * given the prefix is rejected below.
 *
 * The "is this key publishable?" decision is NOT reimplemented here. It is
 * imported from shared/public-key-rules.js, which the build-time bundle guard
 * (scripts/check-bundle-secrets.mjs) also uses. One predicate, two call sites,
 * so the runtime check and the build check cannot disagree — a disagreement
 * would either fail a legitimate build or let a privileged key through review.
 *
 * The same applies to the URL shape: it lives in shared/public-config-rules.js,
 * which the build-time public-configuration guard
 * (scripts/check-bundle-config.mjs) also uses.
 *
 * Source in this directory must NOT contain the literal name of any privileged
 * role or key type: those literals would be bundled and would trip the guard.
 */

import { isPublishableKey } from '../../shared/public-key-rules.js';
import {
  DEFAULT_API_BASE_URL,
  isValidApiBaseUrl,
  isValidSupabaseUrl,
} from '../../shared/public-config-rules.js';

export { isPublishableKey };

export interface PublicConfig {
  supabaseUrl: string;
  supabaseAnonKey: string;
  apiBaseUrl: string;
}

export class ConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ConfigError';
  }
}

const SUPABASE_URL_ERROR_MESSAGE =
  'VITE_SUPABASE_URL must be an https://<project-ref>.supabase.co origin.';

const API_BASE_URL_ERROR_MESSAGE =
  'VITE_API_BASE_URL must be an https:// origin, a loopback http:// origin, ' +
  'or a same-origin path.';

/**
 * Validate and normalise the optional API base URL.
 *
 * The API base is independent of Supabase: the local demo needs the
 * same-origin default without requiring Supabase credentials.
 */
export function readApiBaseUrl(
  env: Record<string, string | undefined>,
): string {
  const apiBaseUrl = (env.VITE_API_BASE_URL ?? '').trim();
  if (apiBaseUrl !== '' && !isValidApiBaseUrl(apiBaseUrl)) {
    throw new ConfigError(API_BASE_URL_ERROR_MESSAGE);
  }
  return apiBaseUrl === '' ? DEFAULT_API_BASE_URL : apiBaseUrl;
}

/**
 * Validate the public configuration, or throw ConfigError.
 *
 * Throwing (rather than defaulting) is deliberate: a misconfigured frontend
 * must fail loudly and visibly instead of silently attempting sign-in against
 * a wrong or privileged target.
 */
export function readPublicConfig(
  env: Record<string, string | undefined>,
): PublicConfig {
  const supabaseUrl = (env.VITE_SUPABASE_URL ?? '').trim();
  const supabaseAnonKey = (env.VITE_SUPABASE_ANON_KEY ?? '').trim();

  if (!supabaseUrl) {
    throw new ConfigError(
      'VITE_SUPABASE_URL is not set. Copy .env.example to .env.local and fill it in.',
    );
  }
  if (!supabaseAnonKey) {
    throw new ConfigError(
      'VITE_SUPABASE_ANON_KEY is not set. Copy .env.example to .env.local and fill it in.',
    );
  }
  if (!isValidSupabaseUrl(supabaseUrl)) {
    throw new ConfigError(SUPABASE_URL_ERROR_MESSAGE);
  }
  if (!isPublishableKey(supabaseAnonKey)) {
    // Never echo the value.
    throw new ConfigError(
      'VITE_SUPABASE_ANON_KEY is not a publishable browser key. The browser ' +
        'may only receive the anon key; a privileged key would bypass ' +
        'row-level security. Refusing to start.',
    );
  }

  // The API base URL is OPTIONAL: an unset value means "the same origin
  // that served this page", which is what a reverse proxy or a platform
  // rewrite expects. A value that IS set must still be well-formed, so a
  // typo cannot silently point the client at the wrong host.
  return {
    supabaseUrl,
    supabaseAnonKey,
    apiBaseUrl: readApiBaseUrl(env),
  };
}
