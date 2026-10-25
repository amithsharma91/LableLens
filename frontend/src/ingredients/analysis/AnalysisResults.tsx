/**
 * The reusable analysis result sections.
 *
 * Slice 1 (manual label text) and the OCR review flow show the SAME
 * three things about an ingredient once it has been analysed. They live
 * here so the two flows cannot drift apart in how they present
 * evidence.
 *
 * The separation is the point:
 *
 *   - NORMALIZED INGREDIENTS  what the parser produced. A normalized
 *     name is a syntactic form; it is not a verified identity.
 *   - CANDIDATE MATCHES       what the ingredient COULD be, with the
 *     matching method, the resolver's match confidence and any ambiguity.
 *   - VERIFICATION            the rules' decision. Only claims marked
 *     verified are facts; provisional and unknown claims are not.
 *
 * The resolver's match confidence and the verifier's identity
 * confidence are separate stages and are labelled separately: an exact
 * text match can still fail to be verified when sources do not
 * corroborate it. A candidate is never rendered as a fact, and an
 * ingredient that matched nothing stays visibly unresolved.
 */

import type {
  AnalysisResult,
  Observation,
  VerificationDetail,
} from '../../lib/api/observations';

/** One extracted ingredient and everything known about it. */
export interface IngredientOutcome {
  observation: Observation;
  analysis: AnalysisResult | null;
  verification: VerificationDetail | null;
  error: string | null;
}

const MATCH_STATUS_LABELS: Record<string, string> = {
  exact_match: 'Exact match',
  candidate: 'Possible match',
  ambiguous: 'Ambiguous — no single match selected',
  unresolved: 'Unresolved — no match',
};

const CONFIDENCE_LABELS: Record<string, string> = {
  HIGH: 'high',
  MEDIUM: 'medium',
  LOW: 'low',
  UNKNOWN: 'unknown',
};

const VERIFICATION_LABELS: Record<string, string> = {
  verified: 'Verified',
  provisional: 'Provisional',
  unverified: 'Unverified',
  conflicted: 'Conflicted',
  rejected: 'Rejected',
  unknown: 'Not determined',
};

/** The one statement about functional role this system can make. */
export const ROLE_NOT_ESTABLISHED = 'Role not established.';

function matchStatusLabel(status: string): string {
  return MATCH_STATUS_LABELS[status] ?? `Outcome: ${status}`;
}

function confidenceLabel(confidence: string): string {
  return CONFIDENCE_LABELS[confidence] ?? confidence;
}

/** What the verifier's status means for a reader. */
function verificationStatusMeaning(status: string): string {
  switch (status) {
    case 'verified':
      return 'Every verification rule passed. The claims marked verified are facts.';
    case 'provisional':
      return 'Verification was inconclusive. This identity is not a verified fact.';
    case 'unverified':
      return 'The available sources did not establish this identity. It is not a verified fact.';
    case 'conflicted':
      return 'The sources disagree about this identity. It is not a verified fact.';
    case 'unknown':
      return 'No identity was determined. This is not a verified fact.';
    default:
      return 'This outcome is not a verified fact.';
  }
}

function claimValue(value: unknown): string {
  if (value === null || value === undefined) return '—';
  if (typeof value === 'string') return value;
  return JSON.stringify(value);
}

/** The one parser node that belongs to this observation. */
function ownNode(observation: Observation) {
  return (
    observation.tree.find(
      (node) => node.raw_text === observation.raw_text,
    ) ??
    observation.tree[0] ??
    null
  );
}

/** The parsed and normalized ingredients. */
export function NormalizedIngredients({
  outcomes,
}: {
  outcomes: IngredientOutcome[];
}) {
  return (
    <section aria-labelledby="section-normalized">
      <h2 id="section-normalized">2. Normalized ingredients</h2>
      <p>
        How the text was split and normalized. A normalized name is not a
        verified identity.
      </p>
      <table className="facts">
        <caption>Extracted ingredients</caption>
        <thead>
          <tr>
            <th scope="col">As written</th>
            <th scope="col">Normalized</th>
            <th scope="col">Code</th>
            <th scope="col">Amount</th>
            <th scope="col">Label classification</th>
            <th scope="col">Functional role</th>
          </tr>
        </thead>
        <tbody>
          {outcomes.map((outcome) => {
            const node = ownNode(outcome.observation);
            return (
              <tr key={outcome.observation.observation_id}>
                <th scope="row">{outcome.observation.raw_text}</th>
                <td>
                  {node?.normalized_name ||
                    outcome.observation.normalized_text ||
                    '—'}
                </td>
                <td>{node?.identifier || '—'}</td>
                <td>
                  {node?.percentage !== null &&
                  node?.percentage !== undefined
                    ? `${node.percentage}%`
                    : '—'}
                </td>
                <td>{node?.classification || '—'}</td>
                <td>{ROLE_NOT_ESTABLISHED}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </section>
  );
}

/** What each ingredient could be. */
export function CandidateMatches({
  outcomes,
}: {
  outcomes: IngredientOutcome[];
}) {
  return (
    <section aria-labelledby="section-candidates">
      <h2 id="section-candidates">3. Candidate matches</h2>
      <p>
        What each ingredient <em>could</em> be. A match here is a
        possibility, not a confirmed identity.
      </p>
      <p className="stage-note">
        Match confidence describes how exactly the text matched a registry
        entry. It is not identity verification; see section 4.
      </p>
      <ul className="matches">
        {outcomes.map((outcome) => {
          const resolution = outcome.analysis?.resolution;
          const alternatives = resolution?.alternatives ?? [];
          const selected = resolution?.entity ?? null;
          return (
            <li key={outcome.observation.observation_id}>
              <h3>
                {outcome.observation.raw_text ||
                  outcome.observation.normalized_text}
              </h3>
              {outcome.error ? (
                <p role="alert">{outcome.error}</p>
              ) : !resolution ? (
                <p>Not analysed.</p>
              ) : (
                <>
                  <p>
                    {matchStatusLabel(resolution.match_status)}{' '}
                    (match confidence:{' '}
                    {confidenceLabel(resolution.identity_confidence)})
                  </p>
                  {selected ? (
                    <p>
                      Selected candidate:{' '}
                      <strong>
                        {selected.display_name ?? selected.candidate_ref}
                      </strong>{' '}
                      — matched by {selected.match_method ?? 'an unknown method'}
                    </p>
                  ) : (
                    <p>
                      No candidate was selected. This ingredient is
                      unresolved.
                    </p>
                  )}
                  {alternatives.length > 0 && (
                    <p>
                      {alternatives.length} other possibility
                      {alternatives.length === 1 ? '' : 'ies'} — the match is
                      ambiguous:
                    </p>
                  )}
                  {alternatives.length > 0 && (
                    <ul>
                      {alternatives.map((alternative, index) => (
                        <li
                          key={`${alternative.candidate_ref}-${index}`}
                        >
                          {alternative.display_name ??
                            alternative.candidate_ref}{' '}
                          — {alternative.match_method ?? 'unknown method'}
                          {alternative.reason
                            ? ` (${alternative.reason})`
                            : ''}
                        </li>
                      ))}
                    </ul>
                  )}
                </>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/** The verification decision and the claims/evidence it recorded. */
export function VerifiedFacts({
  outcomes,
}: {
  outcomes: IngredientOutcome[];
}) {
  return (
    <section aria-labelledby="section-verified">
      <h2 id="section-verified">4. Verification and evidence</h2>
      <p>
        The verification decision for each ingredient. Only claims marked
        verified are facts; provisional and unknown claims are not
        established. Evidence is shown as recorded, not inferred.
      </p>
      {outcomes.map((outcome) => {
        const verification = outcome.verification;
        const claims = verification?.claims ?? [];
        const hasUnverifiedClaims = claims.some(
          (detail) => detail.claim.status !== 'verified',
        );
        return (
          <div key={outcome.observation.observation_id}>
            <h3>
              {outcome.observation.raw_text ||
                outcome.observation.normalized_text}
            </h3>
            {!verification ? (
              <p>No verification result for this ingredient.</p>
            ) : (
              <>
                <p>
                  Verification status:{' '}
                  <strong>
                    {VERIFICATION_LABELS[verification.status] ??
                      verification.status}
                  </strong>{' '}
                  (verification confidence:{' '}
                  {confidenceLabel(verification.identity_confidence)})
                </p>
                <p className="verification-meaning">
                  {verificationStatusMeaning(verification.status)}
                </p>
                {verification.reason && (
                  <p className="verification-reason">{verification.reason}</p>
                )}
                {claims.length === 0 ? (
                  <p className="unverified">
                    No fact was verified for this ingredient. Its properties
                    are unknown, not zero and not calculated.
                  </p>
                ) : (
                  <>
                    {hasUnverifiedClaims && (
                      <p className="unverified">
                        These claims did not pass every verification rule and
                        are not verified facts.
                      </p>
                    )}
                    <table className="facts">
                      <caption>Claims recorded for this ingredient</caption>
                      <thead>
                        <tr>
                          <th scope="col">Field</th>
                          <th scope="col">Value</th>
                          <th scope="col">Claim status</th>
                          <th scope="col">Claim confidence</th>
                          <th scope="col">Evidence</th>
                        </tr>
                      </thead>
                      <tbody>
                        {claims.map((detail) => (
                          <tr key={detail.claim.claim_id}>
                            <th scope="row">{detail.claim.field}</th>
                            <td>{claimValue(detail.claim.value)}</td>
                            <td>
                              {detail.claim.status}
                              {detail.claim.status !== 'verified'
                                ? ' — not verified'
                                : ''}
                            </td>
                            <td>{confidenceLabel(detail.claim.confidence)}</td>
                            <td>
                              {detail.evidence.length === 0 ? (
                                'No evidence recorded'
                              ) : (
                                detail.evidence.map((evidence, index) => (
                                  <span
                                    key={`${detail.claim.claim_id}-${index}`}
                                  >
                                    {evidence.source_name ??
                                      evidence.source_id ??
                                      'Unnamed source'}
                                    {evidence.retrieved_at
                                      ? `, retrieved ${evidence.retrieved_at}`
                                      : ''}
                                    {evidence.support_type
                                      ? `, ${evidence.support_type} support`
                                      : ''}
                                    {evidence.source_value
                                      ? ` — recorded as "${evidence.source_value}"`
                                      : ''}
                                  </span>
                                ))
                              )}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </>
                )}
                {verification.gate_results.length > 0 && (
                  <details className="gate-results">
                    <summary>
                      Verification rules ({verification.gate_results.length})
                    </summary>
                    <ul>
                      {verification.gate_results.map((gate) => (
                        <li key={gate.rule_id}>
                          <strong>{gate.rule_id}</strong>: {gate.result} —{' '}
                          {gate.detail}
                        </li>
                      ))}
                    </ul>
                  </details>
                )}
              </>
            )}
          </div>
        );
      })}
    </section>
  );
}

/** The three result sections, in order. */
export function AnalysisResults({
  outcomes,
}: {
  outcomes: IngredientOutcome[];
}) {
  return (
    <>
      <NormalizedIngredients outcomes={outcomes} />
      <CandidateMatches outcomes={outcomes} />
      <VerifiedFacts outcomes={outcomes} />
    </>
  );
}
