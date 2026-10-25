/**
 * The API envelope.
 *
 * Every response is `{"data": ..., "meta": {...}}`. What `data` holds
 * depends on the route: most routes answer with one document, but
 * `POST /observations` answers with a LIST of observations (one per
 * extracted ingredient).
 *
 * Both shapes are read here, in one place, so a route that changes
 * shape fails with a clear "not an API response" instead of handing a
 * page `undefined` to dereference.
 */

import { ApiError } from './client';

/** True for a plain object (not an array, not null). */
function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function notAnApiResponse(): ApiError {
  return new ApiError(
    'The response did not contain the expected document.',
    200,
    'invalid-response',
  );
}

/**
 * Read the `data` section when the route answers with ONE document.
 */
export function readEnvelopeObject<T>(payload: unknown): T {
  if (!isPlainObject(payload)) throw notAnApiResponse();
  const data = payload.data;
  if (!isPlainObject(data)) throw notAnApiResponse();
  return data as T;
}

/**
 * Read the `data` section when the route answers with a LIST.
 */
export function readEnvelopeList<T>(payload: unknown): T[] {
  if (!isPlainObject(payload)) throw notAnApiResponse();
  const data = payload.data;
  if (!Array.isArray(data)) throw notAnApiResponse();
  return data as T[];
}
