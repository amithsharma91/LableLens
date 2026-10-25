/**
 * The OCR API calls against a stubbed transport.
 *
 * These pin the requests each call makes and the shapes they expect.
 * The behaviour against a REAL server is proven separately in
 * `backend-integration.test.ts`.
 *
 * Every value here is synthetic.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { ApiError } from './client';
import {
  analyzeOcrRun,
  classifyOcrError,
  correctOcrRun,
  getOcrRun,
  uploadOcrImage,
} from './ocr';

const getSession = vi.hoisted(() => vi.fn());

vi.mock('../config', () => ({
  readPublicConfig: () => ({
    supabaseUrl: 'https://abcdefghijklmnop.supabase.co',
    supabaseAnonKey: 'sb_publishable_synthetic',
    apiBaseUrl: '',
  }),
}));

vi.mock('../supabase', () => ({
  getSupabase: () => ({
    auth: { getSession: () => getSession() },
  }),
}));

beforeEach(() => {
  getSession.mockReset();
  getSession.mockResolvedValue({
    data: { session: { access_token: 'synthetic-token' } },
    error: null,
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
});

function ok(body: unknown) {
  return { ok: true, status: 200, json: async () => body };
}

function call(fetchMock: ReturnType<typeof vi.fn>) {
  return fetchMock.mock.calls[0] as unknown as [
    string,
    { method: string; headers: Record<string, string>; body?: string },
  ];
}

const RUN = {
  run_id: 'run-1',
  document_id: 'label.png',
  provider: 'fake-test',
  provider_version: '1',
  ocr_confidence: 0.91,
  raw_text: 'Water, citric acid (E330)',
  corrected_text: null,
  created_at: null,
};

describe('uploadOcrImage', () => {
  it('posts the image and reads the run back', async () => {
    const fetchMock = vi.fn().mockResolvedValue(ok({ data: RUN, meta: {} }));
    vi.stubGlobal('fetch', fetchMock);

    const run = await uploadOcrImage({
      documentId: 'label.png',
      contentType: 'image/png',
      contentBase64: 'QUJD',
    });

    const [url, init] = call(fetchMock);
    expect(url).toBe('/api/v1/ocr/runs/upload');
    expect(init.method).toBe('POST');
    expect(JSON.parse(init.body as string)).toEqual({
      document_id: 'label.png',
      content_type: 'image/png',
      content_base64: 'QUJD',
    });
    expect(init.headers.Authorization).toBe('Bearer synthetic-token');
    expect(run.raw_text).toBe('Water, citric acid (E330)');
    expect(run.corrected_text).toBeNull();
  });
});

describe('getOcrRun', () => {
  it('reads the run with its correction', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      ok({
        data: { ...RUN, corrected_text: 'Water, citric acid' },
        meta: {},
      }),
    );
    vi.stubGlobal('fetch', fetchMock);

    const run = await getOcrRun('run-1');

    const [url, init] = call(fetchMock);
    expect(url).toBe('/api/v1/ocr/runs/run-1');
    expect(init.method).toBe('GET');
    expect(run.corrected_text).toBe('Water, citric acid');
  });
});

describe('correctOcrRun', () => {
  it('posts the correction and the reason', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      ok({
        data: {
          run_id: 'run-1',
          corrected_text: 'Water, citric acid',
          reason: 'the code was misread',
          actor: 'reader',
        },
        meta: {},
      }),
    );
    vi.stubGlobal('fetch', fetchMock);

    const correction = await correctOcrRun('run-1', {
      correctedText: 'Water, citric acid',
      reason: 'the code was misread',
    });

    const [url, init] = call(fetchMock);
    expect(url).toBe('/api/v1/ocr/runs/run-1/correction');
    expect(init.method).toBe('POST');
    expect(JSON.parse(init.body as string)).toEqual({
      corrected_text: 'Water, citric acid',
      reason: 'the code was misread',
    });
    expect(correction.actor).toBe('reader');
  });
});

describe('analyzeOcrRun', () => {
  it('reads the analysis outcome and its items', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      ok({
        data: {
          run_id: 'run-1',
          corrected: true,
          warnings: [],
          items: [
            {
              observation_id: 'obs-1',
              status: 'verified',
              identity_confidence: 'HIGH',
            },
          ],
        },
        meta: {},
      }),
    );
    vi.stubGlobal('fetch', fetchMock);

    const result = await analyzeOcrRun('run-1');

    const [url, init] = call(fetchMock);
    expect(url).toBe('/api/v1/ocr/runs/run-1/analyze');
    expect(init.method).toBe('POST');
    expect(result.corrected).toBe(true);
    expect(result.items[0]?.observation_id).toBe('obs-1');
  });
});

describe('classifyOcrError', () => {
  it('tells a missing provider from a refused file', () => {
    const provider = classifyOcrError(
      new ApiError('x', 503, 'http', 'OCR_PROVIDER_UNAVAILABLE', 'req-1'),
    );
    expect(provider.problem).toBe('provider-unavailable');
    expect(provider.message).toMatch(/no ocr provider/i);
    expect(provider.requestId).toBe('req-1');

    const file = classifyOcrError(
      new ApiError(
        'x',
        422,
        'http',
        'VALIDATION_ERROR',
        'req-2',
        'the file is not a supported image',
      ),
    );
    expect(file.problem).toBe('unsupported-file');
    expect(file.message).toMatch(/not a supported image/);
  });

  it('surfaces a safe provider failure detail without hiding it', () => {
    const failed = classifyOcrError(
      new ApiError(
        'x',
        503,
        'http',
        'OCR_PROVIDER_UNAVAILABLE',
        'req-3',
        'tesseract found no text in the image; try a clearer label photo',
      ),
    );
    expect(failed.problem).toBe('provider-unavailable');
    expect(failed.message).toMatch(/found no text/i);
    expect(failed.message).not.toMatch(/SENSITIVE|image bytes/i);
    expect(failed.requestId).toBe('req-3');
  });

  it('tells an oversized image and a missing session apart', () => {
    expect(
      classifyOcrError(new ApiError('x', 413, 'http')).problem,
    ).toBe('too-large');
    expect(
      classifyOcrError(new ApiError('x', 401, 'http')).problem,
    ).toBe('unauthorized');
    expect(classifyOcrError(new Error('boom')).problem).toBe('generic');
  });
});
