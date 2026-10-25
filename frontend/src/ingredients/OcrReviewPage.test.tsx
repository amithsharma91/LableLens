/**
 * The OCR review page: the states, and the separation of the texts.
 *
 * The API modules are mocked at their module boundary, so this file
 * pins what the PAGE does: which states it shows, that the original
 * extraction stays visible next to the correction, and that the
 * analysis results are the shared components.
 *
 * Every value here is synthetic.
 */

import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { OcrReviewPage } from './OcrReviewPage';

const uploadOcrImage = vi.hoisted(() => vi.fn());
const correctOcrRun = vi.hoisted(() => vi.fn());
const analyzeOcrRun = vi.hoisted(() => vi.fn());
const getObservation = vi.hoisted(() => vi.fn());
const analyzeObservation = vi.hoisted(() => vi.fn());
const getVerification = vi.hoisted(() => vi.fn());

vi.mock('../lib/api/ocr', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../lib/api/ocr')>();
  return {
    ...actual,
    uploadOcrImage,
    correctOcrRun,
    analyzeOcrRun,
  };
});

vi.mock('../lib/api/observations', () => ({
  getObservation,
  analyzeObservation,
  getVerification,
}));

afterEach(() => {
  uploadOcrImage.mockReset();
  correctOcrRun.mockReset();
  analyzeOcrRun.mockReset();
  getObservation.mockReset();
  analyzeObservation.mockReset();
  getVerification.mockReset();
});

const RUN = {
  run_id: 'run-1',
  document_id: 'label.png',
  provider: 'fake-test',
  provider_version: '1',
  ocr_confidence: 0.91,
  raw_text: 'Water, citric acid (E33O)',
  corrected_text: null,
  created_at: null,
};

const OBSERVATION = {
  observation: {
    observation_id: 'obs-1',
    scan_id: 'scan-1',
    raw_text: 'Water, citric acid',
    normalized_text: 'water citric acid',
    status: 'complete',
    tree: [
      {
        node_id: 'node-1',
        raw_text: 'citric acid',
        name: 'citric acid',
        normalized_name: 'citric acid',
        depth: 0,
        position: 0,
        percentage: null,
        identifier: null,
        classification: 'ingredient',
        children: [],
      },
    ],
  },
  normalization_id: 'norm-1',
};

const ANALYSIS = {
  observation_id: 'obs-1',
  match_id: 'match-1',
  resolution: {
    raw_text: 'citric acid',
    normalized_text: 'citric acid',
    normalization_id: 'norm-1',
    match_status: 'exact_match',
    identity_confidence: 'HIGH',
    entity: {
      candidate_ref: 'CANON-1',
      display_name: 'citric acid',
      match_method: 'exact_normalized_name',
    },
    alternatives: [],
  },
  decision_id: 'decision-1',
  status: 'verified',
  identity_confidence: 'HIGH',
  review_id: null,
};

const VERIFICATION = {
  decision_id: 'decision-1',
  status: 'verified',
  identity_confidence: 'HIGH',
  rules_version: '1.0.0',
  snapshot_version: 'canonical_v1',
  gate_results: [],
  reason: null,
  warnings: [],
  claims: [
    {
      claim: {
        claim_id: 'claim-1',
        entity_id: 'entity-1',
        field: 'formula',
        value: 'C6H8O7',
        claim_type: 'formula',
        status: 'verified',
        confidence: 'HIGH',
      },
      evidence: [],
    },
  ],
  history: [],
};

/** A tiny valid PNG, as a File the input can be given. */
function pngFile(name = 'label.png', type = 'image/png') {
  const bytes = new Uint8Array([
    0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x01, 0x02,
  ]);
  return new File([bytes], name, { type });
}

async function selectFile(
  user: ReturnType<typeof userEvent.setup>,
  file: File,
) {
  await user.upload(screen.getByLabelText(/label image/i), file);
}

/**
 * Put a file into the input and fire the change event directly.
 *
 * `userEvent.upload` honours the input's `accept` attribute, so it
 * refuses a file the input was never meant to offer. The client-side
 * rejection path is still worth testing: a file can reach the input
 * by other means, and the server checks it again anyway.
 */
function chooseFile(file: File) {
  const input = screen.getByLabelText(/label image/i) as HTMLInputElement;
  Object.defineProperty(input, 'files', {
    configurable: true,
    value: [file],
  });
  fireEvent.change(input);
}

describe('ocr review page', () => {
  it('prompts for an image before anything is requested', () => {
    render(<OcrReviewPage />);
    expect(screen.getByRole('status')).toHaveTextContent(
      /choose a label image/i,
    );
    expect(uploadOcrImage).not.toHaveBeenCalled();
  });

  it('refuses an unsupported file type before uploading it', async () => {
    render(<OcrReviewPage />);
    chooseFile(new File(['x'], 'notes.txt', { type: 'text/plain' }));

    expect(await screen.findByRole('alert')).toHaveTextContent(
      /not a supported image/i,
    );
    expect(uploadOcrImage).not.toHaveBeenCalled();
  });

  it('refuses an oversized image before uploading it', async () => {
    render(<OcrReviewPage />);
    const big = new File(
      [new Uint8Array(5 * 1024 * 1024 + 1)],
      'big.png',
      { type: 'image/png' },
    );
    chooseFile(big);

    expect(await screen.findByRole('alert')).toHaveTextContent(
      /too large/i,
    );
    expect(await screen.findByRole('alert')).toHaveTextContent(/5 MiB/i);
    expect(uploadOcrImage).not.toHaveBeenCalled();
  });

  it('extracts the text and shows it for review', async () => {
    const user = userEvent.setup();
    uploadOcrImage.mockResolvedValue(RUN);
    render(<OcrReviewPage />);
    await selectFile(user, pngFile());
    await user.click(screen.getByRole('button', { name: /extract text/i }));

    expect(
      await screen.findByRole('heading', { name: /1\. extracted text/i }),
    ).toBeInTheDocument();
    // The extraction is shown exactly as the provider produced it.
    expect(
      screen.getByText('Water, citric acid (E33O)', { selector: 'pre' }),
    ).toBeInTheDocument();
    // It is offered for correction, in an editable field.
    expect(screen.getByLabelText(/corrected text/i)).toHaveValue(
      'Water, citric acid (E33O)',
    );
  });

  it('shows the provider as unavailable without extracting anything', async () => {
    const user = userEvent.setup();
    const { ApiError } = await import('../lib/api/client');
    uploadOcrImage.mockRejectedValue(
      new ApiError('x', 503, 'http', 'OCR_PROVIDER_UNAVAILABLE', 'req-9'),
    );
    render(<OcrReviewPage />);
    await selectFile(user, pngFile());
    await user.click(screen.getByRole('button', { name: /extract text/i }));

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent(/no ocr provider is available/i);
    expect(alert).toHaveTextContent(/req-9/);
    // The user is offered the text route instead.
    expect(
      screen.getByRole('link', { name: /analyse a label/i }),
    ).toBeInTheDocument();
  });

  it('records a correction and keeps the original visible', async () => {
    const user = userEvent.setup();
    uploadOcrImage.mockResolvedValue(RUN);
    correctOcrRun.mockResolvedValue({
      run_id: 'run-1',
      corrected_text: 'Water, citric acid (E330)',
      reason: 'the code was misread',
      actor: 'reader',
    });
    render(<OcrReviewPage />);
    await selectFile(user, pngFile());
    await user.click(screen.getByRole('button', { name: /extract text/i }));
    await screen.findByLabelText(/corrected text/i);

    await user.clear(screen.getByLabelText(/corrected text/i));
    await user.type(
      screen.getByLabelText(/corrected text/i),
      'Water, citric acid (E330)',
    );
    await user.type(screen.getByLabelText(/why are you correcting/i), 'misread');
    await user.click(screen.getByRole('button', { name: /record correction/i }));

    await waitFor(() => {
      expect(correctOcrRun).toHaveBeenCalledWith('run-1', {
        correctedText: 'Water, citric acid (E330)',
        reason: 'misread',
      });
    });
    expect(await screen.findByText(/correction recorded/i)).toBeInTheDocument();
    // The original extraction is still on screen, untouched.
    expect(
      screen.getByText('Water, citric acid (E33O)', { selector: 'pre' }),
    ).toBeInTheDocument();
  });

  it('refuses a correction with no reason', async () => {
    const user = userEvent.setup();
    uploadOcrImage.mockResolvedValue(RUN);
    render(<OcrReviewPage />);
    await selectFile(user, pngFile());
    await user.click(screen.getByRole('button', { name: /extract text/i }));
    await screen.findByLabelText(/corrected text/i);

    await user.click(screen.getByRole('button', { name: /record correction/i }));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      /why the text is being corrected/i,
    );
    expect(correctOcrRun).not.toHaveBeenCalled();
  });

  it('analyses the corrected text and shows the shared result sections', async () => {
    const user = userEvent.setup();
    uploadOcrImage.mockResolvedValue(RUN);
    correctOcrRun.mockResolvedValue({
      run_id: 'run-1',
      corrected_text: 'Water, citric acid (E330)',
      reason: 'the code was misread',
      actor: 'reader',
    });
    analyzeOcrRun.mockResolvedValue({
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
    });
    getObservation.mockResolvedValue(OBSERVATION);
    analyzeObservation.mockResolvedValue(ANALYSIS);
    getVerification.mockResolvedValue(VERIFICATION);

    render(<OcrReviewPage />);
    await selectFile(user, pngFile());
    await user.click(screen.getByRole('button', { name: /extract text/i }));
    await screen.findByLabelText(/corrected text/i);
    await user.type(screen.getByLabelText(/why are you correcting/i), 'misread');
    await user.click(screen.getByRole('button', { name: /record correction/i }));
    await screen.findByText(/correction recorded/i);

    await user.click(screen.getByRole('button', { name: /^analyse$/i }));

    expect(
      await screen.findByRole('heading', { name: /2\. normalized ingredients/i }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('heading', { name: /3\. candidate matches/i }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('heading', { name: /4\. verification and evidence/i }),
    ).toBeInTheDocument();
    expect(screen.getByText('C6H8O7')).toBeInTheDocument();
    // The role is not established, and never inferred.
    expect(
      screen.getAllByText('Role not established.').length,
    ).toBeGreaterThan(0);
  });

  it('shows an empty analysis outcome without inventing a result', async () => {
    const user = userEvent.setup();
    uploadOcrImage.mockResolvedValue(RUN);
    analyzeOcrRun.mockResolvedValue({
      run_id: 'run-1',
      corrected: false,
      warnings: ['no_ingredients_extracted'],
      items: [],
    });

    render(<OcrReviewPage />);
    await selectFile(user, pngFile());
    await user.click(screen.getByRole('button', { name: /extract text/i }));
    await screen.findByLabelText(/corrected text/i);
    await user.click(screen.getByRole('button', { name: /^analyse$/i }));

    expect(await screen.findByText(/no ingredients were found/i)).toBeInTheDocument();
    expect(screen.getByText(/no_ingredients_extracted/)).toBeInTheDocument();
  });
});
