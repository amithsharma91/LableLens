/**
 * Analyse a piece of label text.
 *
 * This page is the first end-to-end use of the label pipeline, and it
 * is built around ONE rule: the four kinds of result stay apart.
 *
 *   1. Original label text — what the user entered, never corrected.
 *   2. Normalized ingredients — what the parser extracted and how it
 *      normalized it. A normalized name is a SYNTACTIC form; it does
 *      not say the ingredient IS what it normalizes to.
 *   3. Candidate matches — what the ingredient COULD be, with the
 *      matching method, the resolver's match confidence and any ambiguity.
 *   4. Verification and evidence — the verification decision. Only the
 *      claims marked verified are facts, each with the source that
 *      supports it; provisional claims are not facts.
 *
 * Sections 2-4 are the shared analysis components, so the OCR review
 * flow presents them identically.
 *
 * Functional ROLE is not established by anything in this system, so it
 * is reported as "Role not established" rather than inferred from the
 * name of the ingredient.
 */

import { useCallback, useState, type FormEvent } from 'react';

import { describeApiError, isAbortError } from '../lib/api/client';
import {
  analyzeObservation,
  createObservations,
  getVerification,
  type VerificationDetail,
} from '../lib/api/observations';
import {
  AnalysisResults,
  type IngredientOutcome,
} from './analysis/AnalysisResults';

type PageState =
  | { kind: 'idle' }
  | { kind: 'loading' }
  | { kind: 'done'; outcomes: IngredientOutcome[] }
  | { kind: 'error'; message: string; requestId: string | null };

export function AnalysisPage() {
  const [text, setText] = useState('');
  const [state, setState] = useState<PageState>({ kind: 'idle' });

  const run = useCallback(async (label: string) => {
    setState({ kind: 'loading' });
    try {
      const observations = await createObservations(label);
      const outcomes: IngredientOutcome[] = [];
      for (const observation of observations) {
        try {
          const analysis = await analyzeObservation(
            observation.observation_id,
          );
          let verification: VerificationDetail | null = null;
          try {
            verification = await getVerification(observation.observation_id);
          } catch (error) {
            // The analysis succeeded; only the evidence view failed.
            // The ingredient stays visible and the failure is reported
            // on that ingredient alone.
            if (isAbortError(error)) throw error;
          }
          outcomes.push({
            observation,
            analysis,
            verification,
            error: null,
          });
        } catch (error) {
          if (isAbortError(error)) throw error;
          outcomes.push({
            observation,
            analysis: null,
            verification: null,
            error: describeApiError(error),
          });
        }
      }
      setState({ kind: 'done', outcomes });
    } catch (error) {
      if (isAbortError(error)) return;
      const requestId =
        typeof error === 'object' && error !== null
          ? ((error as { requestId?: string | null }).requestId ?? null)
          : null;
      setState({
        kind: 'error',
        message: describeApiError(error),
        requestId,
      });
    }
  }, []);

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const label = text.trim();
    if (!label) {
      setState({
        kind: 'error',
        message: 'Enter the text of a label to analyse.',
        requestId: null,
      });
      return;
    }
    void run(label);
  }

  const outcomes = state.kind === 'done' ? state.outcomes : [];

  return (
    <main>
      <h1>Analyse a label</h1>
      <p>
        Paste the ingredient text from a product label. Nothing you type is
        corrected or completed: the extraction, the possible matches and the
        verified facts are reported separately.
      </p>

      <form onSubmit={onSubmit} noValidate>
        <label htmlFor="label-text">Label text</label>
        <textarea
          id="label-text"
          name="label-text"
          rows={5}
          value={text}
          onChange={(event) => setText(event.target.value)}
        />
        <button type="submit" disabled={state.kind === 'loading'}>
          {state.kind === 'loading' ? 'Analysing…' : 'Analyse'}
        </button>
      </form>

      {state.kind === 'idle' && (
        <p role="status">Enter label text to start the analysis.</p>
      )}

      {state.kind === 'loading' && (
        <p role="status">Analysing the label…</p>
      )}

      {state.kind === 'error' && (
        <section role="alert">
          <p>{state.message}</p>
          {state.requestId && (
            <p className="request-id">
              Request id: <code>{state.requestId}</code>
            </p>
          )}
          <button type="button" onClick={() => void run(text.trim())}>
            Try again
          </button>
        </section>
      )}

      {state.kind === 'done' && outcomes.length === 0 && (
        <p role="status">
          No ingredients were found in that text. Check the text and try
          again.
        </p>
      )}

      {state.kind === 'done' && outcomes.length > 0 && (
        <>
          {/* 1 — what the user entered */}
          <section aria-labelledby="section-original">
            <h2 id="section-original">1. Original label text</h2>
            <p className="original-text">
              {outcomes
                .map((outcome) => outcome.observation.raw_text)
                .join(', ')}
            </p>
          </section>

          <AnalysisResults outcomes={outcomes} />
        </>
      )}
    </main>
  );
}
