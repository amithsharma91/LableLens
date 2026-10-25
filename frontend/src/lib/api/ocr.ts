/**
 * The OCR API: upload, read back, correct, analyse.
 *
 * Four operations over immutable OCR runs:
 *
 *   POST /ocr/runs/upload          an image in, a transcription out
 *   GET  /ocr/runs/{id}            the run, its correction and its
 *                                  derived observations
 *   POST /ocr/runs/{id}/correction one human revision of the text
 *   POST /ocr/runs/{id}/analyze    the corrected-or-raw text through
 *                                  the frozen pipeline
 *
 * The image is sent as base64 inside a JSON body because the API takes
 * JSON and the provider speaks base64. The bytes are validated by the
 * server, handed to the provider and dropped: they are never stored
 * and never logged.
 *
 * The correction is a REVISION, not an edit. The original extraction
 * stays exactly as the provider produced it, and the corrected text is
 * a separate, documented record.
 */

import { ApiError, apiGet, apiPost } from './client';
import { readEnvelopeObject } from './envelope';

/**
 * What kind of problem an OCR call hit.
 *
 * The kinds are kept apart because the user can act on them
 * differently: a provider that is not configured is a deployment state,
 * a file the server will not accept is the file's fault, and a missing
 * session is the user's.
 */
export type OcrProblem =
  | 'provider-unavailable'
  | 'unsupported-file'
  | 'too-large'
  | 'unauthorized'
  | 'generic';

/** A classified OCR failure. */
export interface OcrFailure {
  problem: OcrProblem;
  message: string;
  requestId: string | null;
}

/**
 * Classify an OCR failure into a message the user can act on.
 *
 * The API's own message is used when it is specific and safe (a
 * validation message names what was wrong with the file). Nothing else
 * from the server is passed through.
 */
export function classifyOcrError(error: unknown): OcrFailure {
  const requestId =
    error instanceof ApiError ? error.requestId : null;
  if (error instanceof ApiError) {
    if (error.code === 'OCR_PROVIDER_UNAVAILABLE') {
      // The API's detail is written to be client-safe: it distinguishes
      // "not configured" from "tesseract could not read this image"
      // without ever carrying image bytes or credentials.
      const detail = error.apiMessage?.trim();
      return {
        problem: 'provider-unavailable',
        message:
          detail && detail.length > 0
            ? `The label image could not be read: ${detail}.`
            : 'No OCR provider is available on this deployment, so the image ' +
              'could not be read. Nothing was extracted.',
        requestId,
      };
    }
    if (error.status === 413) {
      return {
        problem: 'too-large',
        message: 'That image is too large to be processed.',
        requestId,
      };
    }
    if (error.status === 401 || error.status === 403) {
      return {
        problem: 'unauthorized',
        message: 'You need to be signed in to review a label image.',
        requestId,
      };
    }
    if (error.code === 'VALIDATION_ERROR') {
      // The API's own validation message names what was wrong with the
      // file. It is written to be client-safe.
      const detail = error.apiMessage?.trim();
      return {
        problem: 'unsupported-file',
        message:
          detail && detail.length > 0
            ? `That file could not be accepted: ${detail}.`
            : 'That file could not be accepted.',
        requestId,
      };
    }
  }
  return {
    problem: 'generic',
    message:
      'The label image could not be processed. Nothing was extracted.',
    requestId,
  };
}

/** One OCR run, with the correction when there is one. */
export interface OcrRun {
  run_id: string;
  document_id: string | null;
  provider: string | null;
  provider_version: string | null;
  /** Transcription fidelity only. NEVER a chemical-identity confidence. */
  ocr_confidence: number | null;
  /** The text exactly as the provider produced it. Immutable. */
  raw_text: string | null;
  /** The human revision, when one has been recorded. */
  corrected_text: string | null;
  created_at: string | null;
  correction_reason?: string | null;
  observations?: unknown[];
}

/** The recorded revision. */
export interface OcrCorrection {
  run_id: string;
  corrected_text: string;
  reason: string;
  actor: string | null;
}

/** One analysed ingredient of an OCR run. */
export interface OcrAnalysisItem {
  observation_id: string;
  status: string | null;
  identity_confidence: string | null;
}

/** The outcome of analysing an OCR run. */
export interface OcrAnalysisResult {
  run_id: string;
  /** True when the analysed text was the CORRECTED revision. */
  corrected: boolean;
  warnings: string[];
  items: OcrAnalysisItem[];
}

/**
 * Upload a label image and extract its text.
 *
 * The server decides the real image type from the file's own bytes and
 * refuses a file whose bytes disagree with the declared type.
 */
export async function uploadOcrImage(
  input: {
    documentId: string;
    provider?: string;
    contentType: string;
    contentBase64: string;
  },
  signal?: AbortSignal,
): Promise<OcrRun> {
  const payload = await apiPost<unknown>(
    '/api/v1/ocr/runs/upload',
    {
      document_id: input.documentId,
      ...(input.provider ? { provider: input.provider } : {}),
      content_type: input.contentType,
      content_base64: input.contentBase64,
    },
    signal ? { signal } : {},
  );
  return readEnvelopeObject<OcrRun>(payload);
}

/** Read one run back, with its correction and derived observations. */
export async function getOcrRun(
  runId: string,
  signal?: AbortSignal,
): Promise<OcrRun> {
  const payload = await apiGet<unknown>(
    `/api/v1/ocr/runs/${encodeURIComponent(runId)}`,
    signal ? { signal } : {},
  );
  return readEnvelopeObject<OcrRun>(payload);
}

/**
 * Record the one human revision of a run's text.
 *
 * The original extraction is not touched. A second correction is
 * refused by the server.
 */
export async function correctOcrRun(
  runId: string,
  input: { correctedText: string; reason: string },
  signal?: AbortSignal,
): Promise<OcrCorrection> {
  const payload = await apiPost<unknown>(
    `/api/v1/ocr/runs/${encodeURIComponent(runId)}/correction`,
    { corrected_text: input.correctedText, reason: input.reason },
    signal ? { signal } : {},
  );
  return readEnvelopeObject<OcrCorrection>(payload);
}

/** Analyse the corrected-or-raw text of a run. */
export async function analyzeOcrRun(
  runId: string,
  signal?: AbortSignal,
): Promise<OcrAnalysisResult> {
  const payload = await apiPost<unknown>(
    `/api/v1/ocr/runs/${encodeURIComponent(runId)}/analyze`,
    {},
    signal ? { signal } : {},
  );
  return readEnvelopeObject<OcrAnalysisResult>(payload);
}
