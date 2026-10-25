/**
 * OCR review: image in, reviewed text out, then the normal analysis.
 *
 * The workflow is deliberately explicit about what each piece of text
 * is, because the whole point of a review step is that a reader can
 * see what changed:
 *
 *   1. THE EXTRACTION  the text exactly as the provider produced it.
 *      It is never overwritten and never edited in place.
 *   2. THE CORRECTION  the human revision, stored as its own record
 *      with a reason. The original stays visible next to it.
 *   3. THE ANALYSIS    the corrected (or raw) text through the frozen
 *      pipeline, shown with the SAME components the manual-text flow
 *      uses.
 *
 * The correction is a REVISION: the server keeps the original
 * extraction immutable and refuses a second correction, so nothing is
 * silently overwritten or discarded.
 *
 * Nothing here infers a functional role or invents chemistry: the
 * shared analysis components report the role as not established and
 * show only the facts that passed the verification rules.
 */

import { useCallback, useRef, useState, type FormEvent } from 'react';

import { isAbortError } from '../lib/api/client';
import {
  classifyOcrError,
  uploadOcrImage,
  correctOcrRun,
  analyzeOcrRun,
  type OcrCorrection,
  type OcrProblem,
  type OcrRun,
} from '../lib/api/ocr';
import {
  analyzeObservation,
  getObservation,
  getVerification,
} from '../lib/api/observations';
import {
  AnalysisResults,
  type IngredientOutcome,
} from './analysis/AnalysisResults';

/** The image formats the server accepts, and the size it will take. */
const ACCEPTED_TYPES = ['image/png', 'image/jpeg', 'image/webp'];
const MAX_IMAGE_BYTES = 5 * 1024 * 1024;

type Phase =
  | 'idle'
  | 'selected'
  | 'extracting'
  | 'review'
  | 'correcting'
  | 'analysing'
  | 'results'
  | 'error';

interface OcrState {
  phase: Phase;
  run: OcrRun | null;
  correction: OcrCorrection | null;
  outcomes: IngredientOutcome[];
  warnings: string[];
  message: string | null;
  problem: OcrProblem | null;
  requestId: string | null;
}

const INITIAL: OcrState = {
  phase: 'idle',
  run: null,
  correction: null,
  outcomes: [],
  warnings: [],
  message: null,
  problem: null,
  requestId: null,
};

function describeFileSize(bytes: number): string {
  if (bytes >= 1024 * 1024) {
    return `${Math.round(bytes / (1024 * 1024))} MiB`;
  }
  return `${Math.round(bytes / 1024)} KiB`;
}

/** Read a file as base64 (without the data-URL prefix). */
function readAsBase64(file: File): Promise<{ base64: string; type: string }> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('the file could not be read'));
    reader.onload = () => {
      const result = String(reader.result ?? '');
      const comma = result.indexOf(',');
      const base64 = comma === -1 ? result : result.slice(comma + 1);
      const header = comma === -1 ? '' : result.slice(0, comma);
      const typeMatch = /data:([^;]+)/i.exec(header);
      resolve({
        base64,
        type:
          typeMatch?.[1] ??
          file.type ??
          'application/octet-stream',
      });
    };
    reader.readAsDataURL(file);
  });
}

export function OcrReviewPage() {
  const [state, setState] = useState<OcrState>(INITIAL);
  const [file, setFile] = useState<File | null>(null);
  const [correctedText, setCorrectedText] = useState('');
  const [reason, setReason] = useState('');
  const fileInput = useRef<HTMLInputElement | null>(null);

  const fail = useCallback((error: unknown) => {
    if (isAbortError(error)) return;
    const failure = classifyOcrError(error);
    setState((previous) => ({
      ...previous,
      phase: 'error',
      message: failure.message,
      problem: failure.problem,
      requestId: failure.requestId,
    }));
  }, []);

  const extract = useCallback(
    async (chosen: File) => {
      setState((previous) => ({ ...previous, phase: 'extracting' }));
      try {
        const { base64, type } = await readAsBase64(chosen);
        const run = await uploadOcrImage({
          documentId: chosen.name || 'label-image',
          contentType: type,
          contentBase64: base64,
        });
        setState({
          ...INITIAL,
          phase: 'review',
          run,
        });
        setCorrectedText(run.raw_text ?? '');
        setReason('');
      } catch (error) {
        fail(error);
      }
    },
    [fail],
  );

  function onFileChange(event: React.ChangeEvent<HTMLInputElement>) {
    const chosen = event.target.files?.[0] ?? null;
    if (!chosen) {
      setFile(null);
      setState(INITIAL);
      return;
    }
    // The client checks the obvious cases so the user is told
    // immediately. The server checks them again, because the client is
    // not a security boundary.
    if (chosen.type && !ACCEPTED_TYPES.includes(chosen.type)) {
      setFile(chosen);
      setState({
        ...INITIAL,
        phase: 'error',
        problem: 'unsupported-file',
        message:
          'That file is not a supported image. Use a PNG, JPEG or WebP ' +
          'image.',
        requestId: null,
      });
      return;
    }
    if (chosen.size > MAX_IMAGE_BYTES) {
      setFile(chosen);
      setState({
        ...INITIAL,
        phase: 'error',
        problem: 'too-large',
        message:
          'That image is too large. The maximum is ' +
          `${describeFileSize(MAX_IMAGE_BYTES)}.`,
        requestId: null,
      });
      return;
    }
    setFile(chosen);
    setState((previous) => ({ ...previous, phase: 'selected' }));
  }

  async function submitCorrection(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const run = state.run;
    if (!run) return;
    if (!correctedText.trim()) {
      setState((previous) => ({
        ...previous,
        phase: 'error',
        problem: 'generic',
        message: 'The corrected text cannot be empty.',
        requestId: null,
      }));
      return;
    }
    if (!reason.trim()) {
      setState((previous) => ({
        ...previous,
        phase: 'error',
        problem: 'generic',
        message: 'Say why the text is being corrected.',
        requestId: null,
      }));
      return;
    }
    setState((previous) => ({ ...previous, phase: 'correcting' }));
    try {
      const correction = await correctOcrRun(run.run_id, {
        correctedText,
        reason: reason.trim(),
      });
      setState((previous) => ({
        ...previous,
        phase: 'review',
        correction,
        message: null,
        problem: null,
      }));
    } catch (error) {
      fail(error);
    }
  }

  async function analyse() {
    const run = state.run;
    if (!run) return;
    setState((previous) => ({ ...previous, phase: 'analysing' }));
    try {
      const result = await analyzeOcrRun(run.run_id);
      const outcomes: IngredientOutcome[] = [];
      for (const item of result.items) {
        const observation = await getObservation(item.observation_id);
        let analysis = null;
        try {
          analysis = await analyzeObservation(item.observation_id);
        } catch (error) {
          if (isAbortError(error)) throw error;
        }
        let verification = null;
        try {
          verification = await getVerification(item.observation_id);
        } catch (error) {
          if (isAbortError(error)) throw error;
        }
        outcomes.push({
          observation: observation.observation,
          analysis,
          verification,
          error: null,
        });
      }
      setState((previous) => ({
        ...previous,
        phase: 'results',
        outcomes,
        warnings: result.warnings,
        message: null,
        problem: null,
      }));
    } catch (error) {
      fail(error);
    }
  }

  const busy =
    state.phase === 'extracting' ||
    state.phase === 'correcting' ||
    state.phase === 'analysing';

  return (
    <main>
      <h1>Review a label image</h1>

      <p>
        Upload a photo of a product label. The extracted text is shown for
        review before anything is analysed, and your correction is kept
        as a separate record: the original extraction is never overwritten.
      </p>

      <form onSubmit={(event) => event.preventDefault()}>
        <label htmlFor="label-image">Label image</label>
        <input
          id="label-image"
          name="label-image"
          type="file"
          accept={ACCEPTED_TYPES.join(',')}
          ref={fileInput}
          onChange={onFileChange}
        />
        <p className="file-hint">
          PNG, JPEG or WebP, up to {describeFileSize(MAX_IMAGE_BYTES)}. The
          image is processed and then discarded; it is never stored.
        </p>
        <button
          type="button"
          onClick={() => file && void extract(file)}
          disabled={!file || busy}
        >
          {state.phase === 'extracting' ? 'Extracting…' : 'Extract text'}
        </button>
      </form>

      {state.phase === 'idle' && (
        <p role="status">Choose a label image to begin.</p>
      )}

      {state.phase === 'selected' && file && (
        <p role="status">
          {file.name} selected ({describeFileSize(file.size)}). Choose
          &ldquo;Extract text&rdquo; to read it.
        </p>
      )}

      {state.phase === 'extracting' && (
        <p role="status">Uploading the image and extracting its text…</p>
      )}

      {state.phase === 'correcting' && (
        <p role="status">Recording the correction…</p>
      )}

      {state.phase === 'analysing' && (
        <p role="status">Analysing the corrected text…</p>
      )}

      {state.phase === 'error' && (
        <section role="alert">
          <p>{state.message}</p>
          {state.requestId && (
            <p className="request-id">
              Request id: <code>{state.requestId}</code>
            </p>
          )}
          {state.problem === 'provider-unavailable' && (
            <p>
              An OCR provider is not available, or it could not read this
              image. The text can still be analysed directly on the{' '}
              <a href="/analyse">Analyse a label</a> page.
            </p>
          )}
          <button
            type="button"
            onClick={() => {
              setState(INITIAL);
              setFile(null);
              if (fileInput.current) fileInput.current.value = '';
            }}
          >
            Start over
          </button>
        </section>
      )}

      {state.run && state.phase !== 'error' && (
        <>
          {/* 1 — the extraction, exactly as the provider produced it */}
          <section aria-labelledby="section-extraction">
            <h2 id="section-extraction">1. Extracted text</h2>
            <p>
              This is the transcription as the provider produced it. It is
              never edited in place.
            </p>
            <pre className="original-text">{state.run.raw_text ?? ''}</pre>
            <p className="run-meta">
              Provider: {state.run.provider ?? 'unknown'}
              {state.run.ocr_confidence !== null
                ? ` · transcription confidence ${state.run.ocr_confidence}`
                : ''}
            </p>
          </section>

          {/* 2 — the correction, kept as its own record */}
          <section aria-labelledby="section-correction">
            <h2 id="section-correction">2. Your correction</h2>
            {state.correction ? (
              <>
                <p role="status">
                  Correction recorded. The analysis will use the corrected
                  text.
                </p>
                <p className="correction-reason">
                  Reason: {state.correction.reason}
                </p>
                <pre className="original-text">
                  {state.correction.corrected_text}
                </pre>
              </>
            ) : (
              <form onSubmit={submitCorrection} noValidate>
                <label htmlFor="corrected-text">
                  Corrected text (edit the extraction if it is wrong)
                </label>
                <textarea
                  id="corrected-text"
                  name="corrected-text"
                  rows={5}
                  value={correctedText}
                  onChange={(event) => setCorrectedText(event.target.value)}
                />
                <label htmlFor="correction-reason">
                  Why are you correcting it?
                </label>
                <input
                  id="correction-reason"
                  name="correction-reason"
                  type="text"
                  value={reason}
                  onChange={(event) => setReason(event.target.value)}
                />
                <button type="submit" disabled={busy}>
                  {state.phase === 'correcting'
                    ? 'Recording…'
                    : 'Record correction'}
                </button>
              </form>
            )}
          </section>

          <button
            type="button"
            onClick={() => void analyse()}
            disabled={busy}
          >
            {state.phase === 'analysing' ? 'Analysing…' : 'Analyse'}
          </button>
        </>
      )}

      {state.phase === 'results' && (
        <>
          {state.warnings.length > 0 && (
            <p className="withheld" role="status">
              The server reported: {state.warnings.join(', ')}.
            </p>
          )}
          {state.outcomes.length === 0 ? (
            <p role="status">
              No ingredients were found in that text. Check the extraction
              and the correction.
            </p>
          ) : (
            <AnalysisResults outcomes={state.outcomes} />
          )}
        </>
      )}
    </main>
  );
}
