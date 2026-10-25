/**
 * The observation API: label text in, analysis out.
 *
 * These calls drive the pipeline that already exists on the server:
 *
 *   POST /observations                     label text -> extracted
 *                                           ingredients (the raw text is
 *                                           never corrected)
 *   POST /observations/{id}/analyze        parse -> normalize -> match
 *                                           -> verify
 *   GET  /observations/{id}/candidates     the resolver's view: what the
 *                                           ingredient COULD be
 *   GET  /observations/{id}/verification   the verifier's view: what is
 *                                           actually SUPPORTED
 *
 * The two views are deliberately separate. A candidate is a possibility;
 * a verified claim is a fact with evidence. Nothing here merges them.
 *
 * The types mirror the backend response models field for field.
 */

import { apiGet, apiPost } from './client';
import { readEnvelopeList, readEnvelopeObject } from './envelope';

/** One extracted ingredient, as the parser found it. */
export interface IngredientNode {
  node_id: string;
  /** The text the user entered for this item. Never corrected. */
  raw_text: string;
  name: string;
  /** The normalized form. This is a SYNTACTIC form, not a verified
   * identity: it does not say the ingredient IS what it normalizes to. */
  normalized_name: string;
  depth: number;
  position: number;
  percentage: number | null;
  identifier: string | null;
  /**
   * How the LABEL presented the item: "ingredient" or "additive". It
   * is NOT a functional role.
   */
  classification: string;
  children: IngredientNode[];
}

/** One observation: the raw text of one extracted ingredient. */
export interface Observation {
  observation_id: string;
  scan_id: string;
  raw_text: string;
  normalized_text: string;
  status: string;
  tree: IngredientNode[];
}

/** A possible match. NOT a verified identity. */
export interface CandidateView {
  candidate_ref: string | null;
  display_name: string | null;
  match_method: string | null;
  reason?: string | null;
}

/** The resolver's view of one ingredient. */
export interface ResolutionView {
  raw_text: string;
  normalized_text: string;
  normalization_id: string | null;
  /** "exact_match" | "candidate" | "ambiguous" | "unresolved" */
  match_status: string;
  /**
   * The resolver's match confidence: how exactly the text matched a
   * registry entry. NOT verification confidence; an exact match can
   * still yield a provisional verification decision.
   */
  identity_confidence: string;
  /** The selected candidate, when the resolver selected one. */
  entity: CandidateView | null;
  /** The other possibilities. A non-empty list means it is ambiguous. */
  alternatives: CandidateView[];
}

/** The outcome of analysing one observation. */
export interface AnalysisResult {
  observation_id: string;
  match_id: string;
  resolution: ResolutionView;
  decision_id: string;
  /** The verification decision's status, not the resolver's match_status. */
  status: string;
  /**
   * The verification decision's confidence, not the resolver's match
   * confidence in `resolution.identity_confidence`.
   */
  identity_confidence: string;
  review_id: string | null;
}

/** One verification rule and its verdict. */
export interface GateResult {
  rule_id: string;
  /** "PASS" | "FAIL" | "UNKNOWN" */
  result: string;
  detail: string;
}

/** One verified claim about an entity. */
export interface Claim {
  claim_id: string;
  entity_id: string | null;
  field: string;
  value: unknown;
  claim_type: string | null;
  status: string;
  confidence: string;
}

/** The evidence supporting a claim. */
export interface Evidence {
  source_id: string | null;
  source_name: string | null;
  provider: string | null;
  field: string | null;
  source_value: string | null;
  support_type: string | null;
  support_strength: string | null;
  locator: string | null;
  retrieved_at: string | null;
  source_version: string | null;
  response_hash: string | null;
}

/** A claim together with the evidence that supports it. */
export interface ClaimDetail {
  claim: Claim;
  evidence: Evidence[];
}

/** One entry of the decision history. */
export interface HistoryItem {
  id: string;
  status: string;
  identity_confidence: string;
}

/** The verifier's view of one observation. */
export interface VerificationDetail {
  decision_id: string;
  status: string;
  /**
   * The verification confidence. Distinct from the resolver's match
   * confidence in `ResolutionView.identity_confidence`.
   */
  identity_confidence: string;
  rules_version: string;
  snapshot_version: string;
  gate_results: GateResult[];
  reason: string | null;
  warnings: string[];
  claims: ClaimDetail[];
  history: HistoryItem[];
}

/**
 * Create the observations for a piece of label text.
 *
 * The API answers with a LIST: one observation per extracted
 * ingredient, each carrying the text of that ingredient as the user
 * entered it.
 */
export async function createObservations(
  rawText: string,
  signal?: AbortSignal,
): Promise<Observation[]> {
  const payload = await apiPost<unknown>(
    '/api/v1/observations',
    { raw_text: rawText },
    signal ? { signal } : {},
  );
  return readEnvelopeList<Observation>(payload);
}

/** Run the analysis pipeline over one observation. */
export async function analyzeObservation(
  observationId: string,
  signal?: AbortSignal,
): Promise<AnalysisResult> {
  const payload = await apiPost<unknown>(
    `/api/v1/observations/${encodeURIComponent(observationId)}/analyze`,
    {},
    signal ? { signal } : {},
  );
  return readEnvelopeObject<AnalysisResult>(payload);
}

/** One observation, with the observation itself. */
export interface ObservationDetail {
  observation: Observation;
  normalization_id: string | null;
}

/**
 * Read one observation back.
 *
 * The observation carries the tree: what was extracted, as it was
 * written and as it was normalized.
 */
export async function getObservation(
  observationId: string,
  signal?: AbortSignal,
): Promise<ObservationDetail> {
  const payload = await apiGet<unknown>(
    `/api/v1/observations/${encodeURIComponent(observationId)}`,
    signal ? { signal } : {},
  );
  return readEnvelopeObject<ObservationDetail>(payload);
}

/** The resolver's view: what this ingredient could be. */
export async function getCandidates(
  observationId: string,
  signal?: AbortSignal,
): Promise<ResolutionView> {
  const payload = await apiGet<unknown>(
    `/api/v1/observations/${encodeURIComponent(observationId)}/candidates`,
    signal ? { signal } : {},
  );
  return readEnvelopeObject<ResolutionView>(payload);
}

/** The verifier's view: what is actually supported, with evidence. */
export async function getVerification(
  observationId: string,
  signal?: AbortSignal,
): Promise<VerificationDetail> {
  const payload = await apiGet<unknown>(
    `/api/v1/observations/${encodeURIComponent(observationId)}/verification`,
    signal ? { signal } : {},
  );
  return readEnvelopeObject<VerificationDetail>(payload);
}
