/** Types for shared/public-config-rules.js (plain ESM, shared by TS and Node). */

/** The only environment variables the client bundle may ever receive. */
export declare const PUBLIC_CONFIG_VARS: string[];

/** Public environment variables that may be set but are not required. */
export declare const OPTIONAL_PUBLIC_CONFIG_VARS: string[];

/** The default API base URL when none is configured. */
export declare const DEFAULT_API_BASE_URL: string;

/** A Supabase project origin: https://<project-ref>.supabase.co */
export declare const SUPABASE_URL_PATTERN: RegExp;

/** True when the value is a syntactically valid Supabase project origin. */
export declare function isValidSupabaseUrl(value: unknown): boolean;

/** True when the value is a usable API base URL. */
export declare function isValidApiBaseUrl(value: unknown): boolean;
