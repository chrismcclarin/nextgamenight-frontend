// Per-form proof for PRIM-06: on a failed submit, AvailabilityForm must (a) render
// its inline submit-error UI (role="alert") AND (b) re-throw so handleAppSubmit's
// catch logs to logger.error -> Sentry (the reachable, tested Sentry path).
//
// Phase 88-13 adds the second block below: the two pre-fill buttons overwrite a
// painted grid with no undo, and their gate moved off `window.confirm` onto the
// shared dialog tier. The gate was previously untested at this level.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { SPINNER_MIN_MS } from '@/components/ui/useDelayedSpinner'; // AMENDED Phase 88.9-54 (R-C3b): the hold budget
import { BUSY_HELD_CLASSES, BUSY_SPINNER_CLASSES } from '@/components/ui/Button';
import { render, screen, cleanup, waitFor, fireEvent, within, act } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { axe } from 'vitest-axe';

// WIDENED by plan 88.6-25 task 2 to the `importOriginal` form plan 88.6-15 shipped
// (PromptScheduleManager.test.tsx:67-73). The narrow factory replaced the WHOLE module, so once
// this component adopted `errCtx` for its AC-2 conversions the helper came back undefined and
// every render through a prefill catch threw. Spreading the real module keeps `errCtx` REAL,
// which is deliberate and not just convenient: the ctx assertion below then proves the shipped
// helper's output (T-84-01's name-and-message-only shape) rather than a re-implementation of it.
vi.mock('@/lib/logger', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/logger')>();
  return {
    ...actual,
    logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn() },
  };
});
// WIDENED by plan 88.6-25 task 2 to the `importOriginal` form FriendInvitePanel.test.tsx (its `vi.mock('@/lib/api', async (importOriginal)` factory)
// ships, and the reason is a REAL defect this suite would otherwise hide rather than a style
// preference. The narrow factory replaced the WHOLE module, so `ApiError` came back undefined —
// and `getFetchErrorMessage`'s `deriveCode` does `error instanceof ApiError`, which THROWS a
// TypeError on an undefined right-hand side. The component's catch then died before
// `setSubmitError`, the inline `role="alert"` never rendered, and the failure looked like a
// component bug. Spreading the real module keeps `ApiError` real, which is what makes the
// register assertion below mean anything.
vi.mock('@/lib/api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/api')>();
  return {
    ...actual,
    availabilityFormAPI: {
      ...actual.availabilityFormAPI,
      submitResponse: vi.fn().mockRejectedValue(new Error('Network down')),
      prefillFromGcal: vi.fn(),
      prefillFromSaved: vi.fn(),
    },
  };
});
vi.mock('./AvailabilityGrid', () => ({ default: () => <div data-testid="grid" /> }));

import type { ComponentType } from 'react';
import AvailabilityFormDefault from './AvailabilityForm';
import { logger } from '@/lib/logger';
import { CONFIRM_DELAY_MS } from '@/components/ui/confirmDelay';
import { ApiError, availabilityFormAPI } from '@/lib/api';

// AvailabilityForm is a JS component; its inferred prop type marks every prop
// required. Cast to a permissive type so the test can render with only the
// props it exercises.
const AvailabilityForm = AvailabilityFormDefault as unknown as ComponentType<{
  magicToken?: string;
  userName?: string;
  promptId?: string;
  gcalConnected?: boolean;
  hasSavedAvailability?: boolean;
  existingResponse?: {
    time_slots: Array<{ slotId: string; preference: string }>;
    is_unavailable: boolean;
  } | null;
}>;

type Mock = ReturnType<typeof vi.fn>;

afterEach(cleanup);

describe('AvailabilityForm submit-error path', () => {
  beforeEach(() => vi.clearAllMocks());

  it('on a failed submit renders the inline error (role=alert) AND logs via logger.error', async () => {
    const user = userEvent.setup();
    render(<AvailabilityForm magicToken="tok" userName="Sam" promptId="p1" />);

    // is_unavailable=true satisfies the cross-field refine without painting slots.
    await user.click(screen.getByRole('checkbox', { name: /unavailable this week/i }));
    await user.click(screen.getByRole('button', { name: /submit availability/i }));

    // REWRITTEN by plan 88.6-25 task 2. The shipped form of this assertion was
    // `/network down|failed to submit/i` — it matched the RAW UPSTREAM message on one arm and
    // the hand-written 'Failed to submit availability…' literal on the other, so it passed
    // BEFORE the fix and would have passed after a fix that kept leaking upstream text. It
    // proved nothing. It now names the ratified register line this path resolves to, so the
    // suite reds if an upstream string ever renders here again.
    //
    // WHY THIS EXACT STRING: `submitResponse` performs no `res.ok` check (lib/api.ts `submitResponse: async`),
    // so what reaches the catch is a plain `Error` with no `code`; `getFetchErrorMessage` is
    // called with NO fallback, so it resolves `unknown` — MESSAGE_BY_CODE.unknown,
    // useFetchErrorState.ts. That genericness is the RULED RESIDUAL of D62 branch B
    // (owner, 2026-09-09), not a defect: until Phase 93 lands the backend `code`, an expired
    // magic link and a validation refusal render the same sentence here.
    //
    // AMENDED 2026-09-28 by plan 88.6-58 task 1 (review H2, D-35 amended): the paragraph above
    // is now true only of CODE-LESS failures — this case's transport rejection, and the raw
    // `{ error, action }` token/validation arms (pinned confirm-only below). The CODED arms
    // (`prompt_closed`, `prompt_deadline_expired`, `rate_limited`) now reach the catch as an
    // `ApiError` and render their own register lines — the `it.each` cases below. The
    // cite above names `submitResponse: async` in lib/api.ts (re-pointed by anchor, plan 88.6.1-26).
    //
    // CORRECTED 2026-09-29 by plan 88.6-62 task 3 (review round 2 #12): the mocked plain `Error`
    // this case rejects with models a NON-ApiError throw only. A REAL transport failure no longer
    // reaches the catch as a plain `Error` — `submitResponse` now rejects `ApiError('network')`
    // (lib/api.ts `timedPublicFetch`) and renders the `network` line; see the #12 case in the
    // 88.6-62 describe below, which runs the real helper over a stubbed `fetch`.
    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent(
        'Something went wrong. Refresh the page to try again.',
      );
    });
    // ...and the upstream text the mock threw is NOT anywhere in the rendered surface. Without
    // this half the assertion above still passes while a second element leaks the message.
    expect(document.body.textContent).not.toMatch(/network down/i);
    expect(logger.error).toHaveBeenCalledWith('form submit failed', expect.any(Error));
  });

  // ADDED by plan 88.6-58 task 1 (2026-09-28, /code-adversarial-review 88.6 H2, owner ruling
  // `H2-RULING` in 88.6-CODE-REVIEW-work/RULINGS.md). The backend ALREADY sends an envelope
  // `code` on the three lifecycle/limiter rejections of `POST /availability-responses`
  // (Sonnet/routes/availabilityResponse.js:99, :103 `prompt_closed`; :109
  // `prompt_deadline_expired`; middleware/rateLimiter.js:10 `rate_limited`), and
  // `submitResponse` returns the parsed body whatever the status — so these bodies reach the
  // component's `response.error` guard RESOLVED, not rejected. Before plan 58 the guard threw a
  // bare `Error` and every one of them rendered the `unknown` line ("Refresh the page…"), which
  // a refresh cannot fix. Each case below was RED on FE d03f728 and is GREEN after the coded
  // throw.
  async function submitWith(body: Record<string, unknown>) {
    (availabilityFormAPI.submitResponse as Mock).mockResolvedValueOnce(body);
    const user = userEvent.setup();
    render(<AvailabilityForm magicToken="tok" userName="Sam" promptId="p1" />);
    await user.click(screen.getByRole('checkbox', { name: /unavailable this week/i }));
    await user.click(screen.getByRole('button', { name: /submit availability/i }));
  }

  it.each([
    [
      'prompt_deadline_expired',
      'The deadline for this availability prompt has passed.',
      'The deadline for this availability poll has passed.',
    ],
    [
      'prompt_closed',
      'This availability prompt is closed.',
      'This availability poll is already closed.',
    ],
    [
      'rate_limited',
      'Too many attempts. Please try again later.',
      "You're going a little fast — give it a moment, then try again.",
    ],
  ])(
    'a resolved `%s` envelope renders its ratified register line, not the generic one',
    async (code, backendMessage, registerLine) => {
      await submitWith({ code, message: backendMessage, error: backendMessage });
      await waitFor(() => {
        expect(screen.getByRole('alert')).toHaveTextContent(registerLine);
      });
      // The backend's own sentence stays OFF the display path (R1): only the register renders.
      expect(document.body.textContent).not.toContain(backendMessage);
      expect(document.body.textContent).not.toMatch(/refresh the page/i);
    },
  );

  it('CONFIRM-ONLY: a code-less `{ error, action }` token arm still renders the `unknown` line (the true D-35 residual)', async () => {
    // GREEN before and after plan 58 by design. It pins D-35's REAL residual so a later "tidy"
    // onto `mapErrorToCode(response, 400)` — which resolves a code-less 400 to `validation` and
    // would tell someone with an expired link "Something looks off with that request" — reds.
    await submitWith({ error: 'This link is no longer valid.', action: 'request_new' });
    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent(
        'Something went wrong. Refresh the page to try again.',
      );
    });
    expect(document.body.textContent).not.toMatch(/no longer valid/i);
  });

  it('the value reaching handleAppSubmit is a coded ApiError carrying the backend string only as upstreamMessage', async () => {
    const backendMessage = 'The deadline for this availability prompt has passed.';
    await submitWith({
      code: 'prompt_deadline_expired',
      message: backendMessage,
      error: backendMessage,
    });
    await waitFor(() => expect(logger.error).toHaveBeenCalled());
    const [msg, thrown] = (logger.error as Mock).mock.calls[0];
    expect(msg).toBe('form submit failed');
    expect(thrown).toBeInstanceOf(ApiError);
    expect(thrown.code).toBe('prompt_deadline_expired');
    expect(thrown.upstreamMessage).toBe(backendMessage);
  });

  // 88.6.1-23 W063 (F1, r2 #158): the submit guard builds the one body-derived ApiError outside
  // lib/api.ts, so its message arm is capped there too, through the exported capErrorText. The
  // rendered line is chosen by code and does not change. RED before the fix (uncapped).
  it('F1: a 5000-character success:false message reaches handleAppSubmit capped at 200 plus the marker', async () => {
    await submitWith({ success: false, message: 's'.repeat(5000) });
    await waitFor(() => expect(logger.error).toHaveBeenCalled());
    const [msg, thrown] = (logger.error as Mock).mock.calls[0];
    expect(msg).toBe('form submit failed');
    expect(thrown).toBeInstanceOf(ApiError);
    expect(thrown.message).toBe('s'.repeat(200) + ' [truncated]');
    expect(screen.getByRole('alert')).toHaveTextContent('Something went wrong. Refresh the page to try again.');
  });

  // ADDED by plan 88.6-62 task 3 (2026-09-29, /code-adversarial-review 88.6 round 2 #11 / #12,
  // owner ruling `R2-FIXNOW-SET-RULING: yes`). #11: success is decided by the backend's POSITIVE
  // `success: true` (Sonnet/routes/availabilityResponse.js:190, the POST's only 2xx), never by
  // the ABSENCE of `error` — an infra JSON body with neither read as saved. #12: a real transport
  // failure must render the `network` line, never "Refresh the page" (a refresh wipes the grid
  // the person just painted). The `{}` case was RED on the pre-plan guard; the #12 case was RED
  // against the pre-plan api.ts (FE b654e42) and went GREEN with task 1's ApiError('network').
  describe('88.6-62 — success is `success: true`; a transport failure keeps the grid', () => {
    afterEach(() => {
      vi.unstubAllGlobals();
    });

    const WithSuccess = AvailabilityFormDefault as unknown as ComponentType<{
      magicToken?: string;
      userName?: string;
      promptId?: string;
      onSuccess?: (result: unknown) => void;
    }>;

    async function submitWithSpy(onSuccess: (result: unknown) => void) {
      const user = userEvent.setup();
      render(<WithSuccess magicToken="tok" userName="Sam" promptId="p1" onSuccess={onSuccess} />);
      await user.click(screen.getByRole('checkbox', { name: /unavailable this week/i }));
      await user.click(screen.getByRole('button', { name: /submit availability/i }));
    }

    it('#11: an infra JSON body with neither `error` nor `success` is NOT a saved submit', async () => {
      (availabilityFormAPI.submitResponse as Mock).mockResolvedValueOnce({});
      const onSuccess = vi.fn();
      await submitWithSpy(onSuccess);
      await waitFor(() => {
        expect(screen.getByRole('alert')).toHaveTextContent(
          'Something went wrong. Refresh the page to try again.',
        );
      });
      expect(onSuccess).not.toHaveBeenCalled();
    });

    it('CONFIRM-ONLY: the backend success body `{ success: true, … }` calls onSuccess once, no alert', async () => {
      (availabilityFormAPI.submitResponse as Mock).mockResolvedValueOnce({
        success: true,
        response_id: 'r1',
        updated: false,
      });
      const onSuccess = vi.fn();
      await submitWithSpy(onSuccess);
      await waitFor(() => expect(onSuccess).toHaveBeenCalledTimes(1));
      expect(onSuccess).toHaveBeenCalledWith(
        expect.objectContaining({ slotCount: 0, isUnavailable: true }),
      );
      expect(screen.queryByRole('alert')).toBeNull();
    });

    it('#12: the REAL submitResponse over a dropped connection renders the network line, not "Refresh the page"', async () => {
      const actual = await vi.importActual<typeof import('@/lib/api')>('@/lib/api');
      (availabilityFormAPI.submitResponse as Mock).mockImplementationOnce(
        (data: Record<string, unknown>) => actual.availabilityFormAPI.submitResponse(data),
      );
      vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('Failed to fetch')));
      const onSuccess = vi.fn();
      await submitWithSpy(onSuccess);
      await waitFor(() => {
        expect(screen.getByRole('alert')).toHaveTextContent(
          "We couldn't reach the server. Check your connection and try again.",
        );
      });
      expect(document.body.textContent).not.toMatch(/refresh the page/i);
      expect(onSuccess).not.toHaveBeenCalled();
    });
  });
});

describe('Phase 88-13 — replacing painted selections is gated by a styled dialog', () => {
  // One painted slot is enough: the gate's condition is "anything to lose".
  const PAINTED = {
    time_slots: [{ slotId: '2026-08-10T18:00:00.000Z', preference: 'preferred' }],
    is_unavailable: false,
  };

  beforeEach(() => {
    // F9b (88.9-23): a fake clock that still advances with real time, so the confirms
    // below can step past the dialog tier's gate.
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.clearAllMocks();
    (availabilityFormAPI.prefillFromGcal as Mock).mockResolvedValue({ slot_ids: [], count: 0 });
    (availabilityFormAPI.prefillFromSaved as Mock).mockResolvedValue({ slot_ids: [], count: 0 });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  /** The replace gate, addressed by its accessible name (UI-SPEC §11.2 copy). */
  function replaceDialog(): HTMLElement {
    return screen.getByRole('dialog', { name: 'Replace your current selections?' });
  }

  it('gates the GCal import, states what is lost, and runs it only on confirm', async () => {
    render(
      <AvailabilityForm
        magicToken="tok"
        userName="Sam"
        promptId="p1"
        gcalConnected
        existingResponse={PAINTED}
      />
    );

    fireEvent.click(screen.getByRole('button', { name: /import from google calendar/i }));
    const dialog = await screen.findByRole('dialog', { name: 'Replace your current selections?' });
    expect(dialog).toHaveTextContent("What you've painted so far will be overwritten.");
    // Blocking, not advisory: nothing has been fetched or painted yet.
    expect(availabilityFormAPI.prefillFromGcal).not.toHaveBeenCalled();

    // F9b (88.9-23): the dialog-tier confirm is gated for CONFIRM_DELAY_MS from open.
    act(() => {
      vi.advanceTimersByTime(CONFIRM_DELAY_MS);
    });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Replace' }));
    await waitFor(() => expect(availabilityFormAPI.prefillFromGcal).toHaveBeenCalledTimes(1));
  });

  it('cancel aborts the saved-availability replace — the grid is untouched', async () => {
    render(
      <AvailabilityForm
        magicToken="tok"
        userName="Sam"
        promptId="p1"
        hasSavedAvailability
        existingResponse={PAINTED}
      />
    );

    fireEvent.click(screen.getByRole('button', { name: /use my saved availability/i }));
    const dialog = await screen.findByRole('dialog', { name: 'Replace your current selections?' });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));

    await waitFor(() =>
      expect(
        screen.queryByRole('dialog', { name: 'Replace your current selections?' })
      ).toBeNull()
    );
    expect(availabilityFormAPI.prefillFromSaved).not.toHaveBeenCalled();
  });

  it('asks nothing when there is nothing to lose (unchanged behaviour)', async () => {
    render(
      <AvailabilityForm magicToken="tok" userName="Sam" promptId="p1" gcalConnected />
    );

    fireEvent.click(screen.getByRole('button', { name: /import from google calendar/i }));
    await waitFor(() => expect(availabilityFormAPI.prefillFromGcal).toHaveBeenCalledTimes(1));
    expect(
      screen.queryByRole('dialog', { name: 'Replace your current selections?' })
    ).toBeNull();
    expect(replaceDialog).toThrow();
  });

  it('both buttons share ONE gate — the copy cannot drift between them', async () => {
    const { unmount } = render(
      <AvailabilityForm
        magicToken="tok"
        userName="Sam"
        promptId="p1"
        gcalConnected
        hasSavedAvailability
        existingResponse={PAINTED}
      />
    );

    fireEvent.click(screen.getByRole('button', { name: /import from google calendar/i }));
    const fromGcal = (await screen.findByRole('dialog', {
      name: 'Replace your current selections?',
    })).textContent;
    fireEvent.click(within(replaceDialog()).getByRole('button', { name: 'Cancel' }));
    await waitFor(() =>
      expect(
        screen.queryByRole('dialog', { name: 'Replace your current selections?' })
      ).toBeNull()
    );

    fireEvent.click(screen.getByRole('button', { name: /use my saved availability/i }));
    const fromSaved = (await screen.findByRole('dialog', {
      name: 'Replace your current selections?',
    })).textContent;

    expect(fromSaved).toBe(fromGcal);

    // ...and confirming the SECOND trigger runs the SECOND action, not the
    // first: one shared config must not mean one shared target.
    // F9b (88.9-23): the dialog-tier confirm is gated for CONFIRM_DELAY_MS from open.
    act(() => {
      vi.advanceTimersByTime(CONFIRM_DELAY_MS);
    });
    fireEvent.click(within(replaceDialog()).getByRole('button', { name: 'Replace' }));
    await waitFor(() => expect(availabilityFormAPI.prefillFromSaved).toHaveBeenCalledTimes(1));
    expect(availabilityFormAPI.prefillFromGcal).not.toHaveBeenCalled();

    unmount();
  });

  // R-C3a (88.9-56, owner ruling 2026-11-10, 'hear'): the Replace confirm keeps its verb beside the
  // house spinner while the pre-fill runs, heard as 'Replace, replacing'.
  it("R-C3a (88.9): the pending Replace confirm keeps its verb with the spinner and is named 'Replace, replacing'", async () => {
    const visibleText = (el: HTMLElement): string | null => {
      const clone = el.cloneNode(true) as HTMLElement;
      clone.querySelectorAll('.sr-only').forEach((node) => node.remove());
      return clone.textContent;
    };
    let settle!: (value: unknown) => void;
    (availabilityFormAPI.prefillFromGcal as Mock).mockImplementationOnce(
      () => new Promise((resolve) => { settle = resolve; })
    );
    render(
      <AvailabilityForm
        magicToken="tok"
        userName="Sam"
        promptId="p1"
        gcalConnected
        existingResponse={PAINTED}
      />
    );
    fireEvent.click(screen.getByRole('button', { name: /import from google calendar/i }));
    const dialog = await screen.findByRole('dialog', { name: 'Replace your current selections?' });
    act(() => {
      vi.advanceTimersByTime(CONFIRM_DELAY_MS);
    });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Replace' }));

    const pending = within(dialog).getByRole('button', { name: 'Replace, replacing' });
    expect(pending).toHaveTextContent('Replace');
    expect(visibleText(pending)).toBe('Replace');
    await waitFor(() => expect(pending.querySelectorAll('[data-slot="spinner"]')).toHaveLength(1));
    expect(pending).toHaveAttribute('aria-disabled', 'true');
    expect(pending).not.toHaveAttribute('disabled');
    await waitFor(() => expect(availabilityFormAPI.prefillFromGcal).toHaveBeenCalledTimes(1));
    fireEvent.click(pending);
    await act(async () => {});
    expect(availabilityFormAPI.prefillFromGcal).toHaveBeenCalledTimes(1);

    settle({ slot_ids: [], count: 0 });
    await waitFor(() =>
      expect(screen.queryByRole('dialog', { name: 'Replace your current selections?' })).not.toBeInTheDocument()
    );
  });
});

// ---------------------------------------------------------------------------------------
// Phase 88.6-54 (R7 / SC-4, UI-SPEC §7.5) — the composed axe audit of the OPEN replace gate.
// ---------------------------------------------------------------------------------------
// WHY THIS SURFACE, AND WHY NOW: RESEARCH §Q1 lists AvailabilityForm.js as a `ui/ConfirmDialog`
// importer (88.6-RESEARCH.md:919) but in NEITHER of its two derived lists — not among the files
// whose tests already run axe (:922-926), not among the nine unaudited surfaces (:928-940). The
// enumeration dropped it, so SC-4 ("composed axe audits on EVERY modal surface this phase
// migrates") had a hole exactly here. Measured 2026-09-24 and re-measured 2026-09-28: this file and
// availability-form/[token]/page.test.tsx held ZERO `axe` occurrences.
//
// ORDERING (SPEC R7 Edge Coverage), confirmed at execution 2026-09-28 — this audit lands after the
// last commit of every file in the audited tree:
//   AvailabilityForm.js  1a220e8 (plan 88.6-42, 2026-09-16)
//   ConfirmDialog.tsx    861cee4 (plan 88-33,   2026-08-21)
//   useConfirmAction.ts  8ac83ee (plan 88-05,   2026-08-05)
// AvailabilityGrid.js moved later (plan 88.6-57, CR-102) but is MOCKED in this suite (the vi.mock
// at the top of the file) and renders inside the form, not inside the dialog under audit.
//
// NO `matchMedia` FORK — one tree, one run per rule set. AvailabilityForm.js, ConfirmDialog.tsx,
// useConfirmAction.ts and dialog.tsx call none (grep over the four, 2026-09-28, exit 1).
//
// SINGLE SURFACE — the gate opens over the magic-link PAGE, not over a `Modal`, so the SPEC's
// stacked-pair ("adjacency") clause does not apply here (the DangerZoneDeleteAccount audit records
// the same shape for its own single dialog).
//
// THE POSITIVE CONTROL is not optional. A ConfirmDialog's only heading is its Radix DialogTitle, so
// heading-order CANNOT fail on this dialog by itself; and a green WCAG 4.1.2 run proves nothing
// unless the same run is shown able to red on this dialog's DOM. Case 2 plants one defect per rule
// set inside the open dialog and requires each run to report it (gap-lap ML-12 / ML-33).
describe('Phase 88.6-54 (R7 / SC-4, UI-SPEC §7.5) — composed axe audit of the OPEN replace-gate ConfirmDialog', () => {
  const WCAG_412 = { runOnly: { type: 'tag' as const, values: ['wcag412'] } };
  const HEADING_ORDER = { runOnly: { type: 'rule' as const, values: ['heading-order'] } };
  const DIALOG_NAME = 'Replace your current selections?';

  // F9b (88.9-23): the audit runs on the LIVE gate (its confirm past CONFIRM_DELAY_MS).
  beforeEach(() => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  // Its own fixture, same shape as the replace-gate describe's: one painted slot is "anything to lose".
  const PAINTED = {
    time_slots: [{ slotId: '2026-08-10T18:00:00.000Z', preference: 'preferred' }],
    is_unavailable: false,
  };

  beforeEach(() => {
    vi.clearAllMocks();
    (availabilityFormAPI.prefillFromGcal as Mock).mockResolvedValue({ slot_ids: [], count: 0 });
  });

  /** Opens the gate and settles on the OPEN dialog itself (by its accessible name), never on chrome. */
  async function openReplaceGate(): Promise<HTMLElement> {
    render(
      <AvailabilityForm
        magicToken="tok"
        userName="Sam"
        promptId="p1"
        gcalConnected
        existingResponse={PAINTED}
      />
    );
    fireEvent.click(screen.getByRole('button', { name: /import from google calendar/i }));
    const dialog = await screen.findByRole('dialog', { name: DIALOG_NAME });
    // A branch-specific control of the open dialog: the audit runs on the settled gate, not a frame.
    // F9b (88.9-23): the dialog-tier confirm is gated for CONFIRM_DELAY_MS from open.
    act(() => {
      vi.advanceTimersByTime(CONFIRM_DELAY_MS);
    });
    expect(within(dialog).getByRole('button', { name: 'Replace' })).toBeInTheDocument();
    return dialog;
  }

  it('1. the open gate passes WCAG 4.1.2 and heading-order', async () => {
    const dialog = await openReplaceGate();
    expect(await axe(dialog, WCAG_412)).toHaveNoViolations();
    expect(await axe(dialog, HEADING_ORDER)).toHaveNoViolations();
  });

  it('2. positive control — the SAME two runs red on a defect planted inside this dialog', async () => {
    const dialog = await openReplaceGate();

    // WCAG 4.1.2: a button with no text and no label.
    const nameless = document.createElement('button');
    nameless.type = 'button';
    dialog.appendChild(nameless);
    const wcag = await axe(dialog, WCAG_412);
    expect(wcag.violations.map((v) => v.id)).toContain('button-name');
    nameless.remove();

    // heading-order: an h4 after the dialog's title (Radix DialogTitle renders an h2), so h2 -> h4.
    const title = within(dialog).getByRole('heading', { name: DIALOG_NAME });
    expect(title.tagName).toBe('H2');
    const skipped = document.createElement('h4');
    skipped.textContent = 'Planted skipped level';
    title.after(skipped);
    const order = await axe(dialog, HEADING_ORDER);
    expect(order.violations.map((v) => v.id)).toContain('heading-order');
    skipped.remove();

    // With both plants removed the dialog is back to the case-1 tree, and both runs are clean again.
    expect(await axe(dialog, WCAG_412)).toHaveNoViolations();
    expect(await axe(dialog, HEADING_ORDER)).toHaveNoViolations();
  });
});

// ---------------------------------------------------------------------------------------
// Plan 88.6-25 task 2 — the prefill status line: a FAILURE stays distinguishable from an
// EMPTY SUCCESS, and neither carries backend text.
// ---------------------------------------------------------------------------------------
// BOTH STATES for BOTH ARMS, and one case alone would not do. The failure arm alone can be
// made to pass by relabelling a legitimate zero-result as a failure; the empty-success arm
// alone can be made to pass by dropping the failure branch entirely. Together they pin the
// discriminant: `prefillStatus.failed`, which the success path never sets. `count: 0` CANNOT
// be the signal — the backend filters `source:'default'`, so a user with no saved patterns
// legitimately resolves with zero (AvailabilityForm.js's own comment on performSavedPrefill).
// A collapse here would be T-88.6-79 (the empty-vs-failed defect plan 27 closes on
// EventCalendar.js) newly created on the ANONYMOUS magic-link surface.
describe('Phase 88.6-25 — prefill failure vs empty success, and no upstream text either way', () => {
  // The literal a rejected prefill used to interpolate. lib/api.ts `prefillFromGcal: async` / `prefillFromSaved: async` throw
  // `new Error(err.error || …)`, i.e. the backend body's own field, so this stands in for
  // real upstream text on an unauthenticated page.
  const UPSTREAM = 'Calendar sync token revoked by upstream';

  const ARMS = [
    {
      arm: 'gcal',
      props: { gcalConnected: true },
      trigger: /import from google calendar/i,
      api: 'prefillFromGcal',
      logMessage: '[AvailabilityForm] GCal prefill failed:',
      failureSentence: "Couldn't import from Google Calendar.",
      emptySentence: 'No free slots found in Google Calendar for this week — paint manually below.',
    },
    {
      arm: 'saved',
      props: { hasSavedAvailability: true },
      trigger: /use my saved availability/i,
      api: 'prefillFromSaved',
      logMessage: '[AvailabilityForm] Saved prefill failed:',
      failureSentence: "Couldn't use saved availability.",
      emptySentence: 'No saved availability matches this week — paint manually below.',
    },
  ] as const;

  beforeEach(() => vi.clearAllMocks());

  for (const a of ARMS) {
    it(`${a.arm}: a REJECTED prefill renders the complete failure sentence, with no backend text`, async () => {
      (availabilityFormAPI[a.api] as Mock).mockRejectedValue(new Error(UPSTREAM));
      render(<AvailabilityForm magicToken="tok" userName="Sam" promptId="p1" {...a.props} />);

      // Nothing painted, so no replace gate — the perform* callback runs directly.
      fireEvent.click(screen.getByRole('button', { name: a.trigger }));

      // Settle on the FAILURE SENTENCE itself, never on the absence of something: an absence
      // assertion is satisfied on the first tick, before the catch has even run.
      // AMENDED Phase 88.6.1-26: the sentence now renders TWICE by design — the visible line and
      // the always-mounted sr-only outcome region (data-testid prefill-status) — so the single-
      // match queries became `All` queries with exact counts. The assertions are otherwise
      // unchanged, and the count of 2 also proves the region speaks the same failed-keyed words.
      expect(await screen.findAllByText(a.failureSentence)).toHaveLength(2);
      // The upstream message reaches NOTHING the user can read.
      expect(document.body.textContent).not.toMatch(/revoked by upstream/i);
      // ...and it is NOT relabelled as the empty-success outcome.
      expect(screen.queryAllByText(a.emptySentence)).toHaveLength(0);
      // AC-2 channel: the raw console call is gone and the house logger carries it, with the
      // error's name and message in the CTX object rather than the raw Error.
      expect(logger.info).toHaveBeenCalledWith(a.logMessage, {
        name: 'Error',
        message: UPSTREAM,
      });
    });

    it(`${a.arm}: a RESOLVED prefill that returns ZERO slots still reads as an empty success`, async () => {
      (availabilityFormAPI[a.api] as Mock).mockResolvedValue({ slot_ids: [], count: 0 });
      render(<AvailabilityForm magicToken="tok" userName="Sam" promptId="p1" {...a.props} />);

      fireEvent.click(screen.getByRole('button', { name: a.trigger }));

      // Two nodes by design since plan 88.6.1-26 (the visible line + the sr-only region).
      expect(await screen.findAllByText(a.emptySentence)).toHaveLength(2);
      // This is the half that catches a discriminant keyed on `count === 0`: with one, the
      // legitimate zero-result would paint the failure sentence at an anonymous visitor.
      expect(screen.queryAllByText(a.failureSentence)).toHaveLength(0);
      expect(logger.info).not.toHaveBeenCalled();
    });
  }
});

describe('AvailabilityForm submit CTA — D-8 aria-disabled + latch (88.6-42)', () => {
  beforeEach(() => vi.clearAllMocks());
  // Added by plan 88.6-42 (owner-authorized addition, 2026-09-16), converting the one control
  // plan 25 deliberately left on native `disabled` because `tokenContrast` test 53(b2) flagged
  // the spinner arcs beside it. Plan 42 re-spelled those arcs as SVG presentation attributes
  // FIRST, then converted — so the gate's subject is gone rather than its rule bent.
  it('gates with aria-disabled and KEEPS the control focusable mid-submit', async () => {
    const user = userEvent.setup();
    let release: () => void = () => {};
    (availabilityFormAPI.submitResponse as Mock).mockImplementation(
      () => new Promise<void>((resolve) => {
        release = () => resolve();
      })
    );
    render(<AvailabilityForm magicToken="tok" userName="Sam" promptId="p1" />);
    await user.click(screen.getByRole("checkbox", { name: /unavailable this week/i }));

    const cta = screen.getByRole('button', { name: /submit availability/i });
    await user.click(cta);

    await waitFor(() => expect(cta).toHaveAttribute('aria-disabled', 'true'));
    // THE POINT OF THE CONVERSION: a natively-disabled button leaves the tab order the instant
    // it disables and drops a keyboard user to <body> mid-submit. This one does not.
    expect(cta).not.toBeDisabled();
    expect(cta).not.toHaveAttribute('disabled');

    release();
  });

  it('AMENDED Phase 88.9-45 (rule 1): the busy CTA shows the house spinner — no SVG arc, no bare opacity utility', async () => {
    // Pinned by 88.6-42 as "the spinner arcs carry SVG opacity attributes, never the bare
    // utility": the blocker that conversion had to clear, so re-introducing the utility spelling
    // reds HERE as well as in tokenContrast test 53(b2) — two independent layers, because the
    // gate's 400-character window is a heuristic and this one is exact. Rule 1 (88.9-45) deletes
    // the white SVG arc for the house Spinner (src/components/ui/Spinner.tsx ("export const SPINNER_CLASS")), whose class string
    // carries no opacity at all, so the pin now reads: one [data-slot="spinner"], no svg arc, and
    // no bare opacity-<n> utility anywhere inside the busy CTA.
    const user = userEvent.setup();
    (availabilityFormAPI.submitResponse as Mock).mockImplementation(
      () => new Promise(() => {})
    );
    const { container } = render(<AvailabilityForm magicToken="tok" userName="Sam" promptId="p1" />);
    await user.click(screen.getByRole("checkbox", { name: /unavailable this week/i }));
    const cta = screen.getByRole("button", { name: /submit availability/i });
    await user.click(cta);

    await waitFor(() => expect(cta.querySelectorAll('[data-slot="spinner"]')).toHaveLength(1));
    expect(container.querySelector('svg.animate-spin')).toBeNull();
    expect(cta.innerHTML).not.toMatch(/(^|[\s"])opacity-\d/);
  });

  // Plan 88.6.1-26 (W001 / R3-M19, AC-12, Edge R4). The latch kept the request count at one, but
  // a second click re-ran react-hook-form, whose settle dropped `isSubmitting` mid-request: the
  // CTA read `Submit Availability` again with `aria-disabled="false"`. `useAppForm` now refuses
  // the second submit before react-hook-form runs.
  it('A1 rule 1 (88.9): Submit keeps its label + spinner while busy; a second press sends nothing', async () => {
    const user = userEvent.setup();
    let release: () => void = () => {};
    (availabilityFormAPI.submitResponse as Mock).mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          release = () => resolve({ success: true });
        })
    );
    render(<AvailabilityForm magicToken="tok" userName="Sam" promptId="p1" />);
    await user.click(screen.getByRole('checkbox', { name: /unavailable this week/i }));

    const cta = screen.getByRole('button', { name: /submit availability/i });
    const form = cta.closest('form') as HTMLFormElement;
    await user.click(cta);
    await waitFor(() => expect(availabilityFormAPI.submitResponse).toHaveBeenCalledTimes(1));
    // Rule 1 (88.9-45): the label stays, the house spinner joins it and the sr-only suffix is heard.
    expect(cta).toHaveAccessibleName('Submit Availability, submitting');
    expect(cta).toHaveTextContent('Submit Availability');
    await waitFor(() => expect(cta.querySelectorAll('[data-slot="spinner"]')).toHaveLength(1)); // AMENDED Phase 88.9-54 (R-C3b): waits for the 200 ms appear

    await user.click(cta);
    await new Promise((r) => setTimeout(r, 50));
    expect(availabilityFormAPI.submitResponse).toHaveBeenCalledTimes(1);
    expect(cta).toHaveAccessibleName('Submit Availability, submitting');
    expect(cta).toHaveAttribute('aria-disabled', 'true');
    expect(cta).not.toHaveAttribute('disabled');

    // A refused submit is default-prevented (no native post) and sends nothing.
    expect(fireEvent.submit(form)).toBe(false);
    await new Promise((r) => setTimeout(r, 50));
    expect(availabilityFormAPI.submitResponse).toHaveBeenCalledTimes(1);
    expect(cta).toHaveAccessibleName('Submit Availability, submitting');

    release();
    await waitFor(() => expect(cta).toHaveAccessibleName('Submit Availability'));
    await waitFor(() => expect(cta.querySelectorAll('[data-slot="spinner"]')).toHaveLength(0), { timeout: SPINNER_MIN_MS + 1500 }); // AMENDED Phase 88.9-54 (R-C3b): waits for the 500 ms hold
  });
});

describe('AvailabilityForm "unavailable this week" toggle — exposes its state (88.6-59, review MEDLOW-26)', () => {
  // WCAG 4.1.2 (A). Before plan 88.6-59 the on/off state lived ONLY in the class ternary and a
  // conditionally-rendered check glyph: a screen-reader user on the magic-link form heard
  // "I'm unavailable this week, button" whether it was on or off. Same idiom as the Bring-a-game
  // rows (DECISION Phase 88.6-44, `BringGamePicker.js` `role="checkbox"`): checkbox + aria-checked.
  afterEach(cleanup);

  it('is a checkbox whose aria-checked FLIPS on click, and back', async () => {
    const user = userEvent.setup();
    render(<AvailabilityForm magicToken="tok" userName="Sam" promptId="p1" />);

    const toggle = screen.getByRole('checkbox', { name: /unavailable this week/i });
    expect(toggle).toHaveAttribute('aria-checked', 'false');

    await user.click(toggle);
    expect(toggle).toHaveAttribute('aria-checked', 'true');

    await user.click(toggle);
    expect(toggle).toHaveAttribute('aria-checked', 'false');
  });

  it('the check glyph is decorative: aria-hidden + focusable=false whenever it renders', async () => {
    const user = userEvent.setup();
    render(<AvailabilityForm magicToken="tok" userName="Sam" promptId="p1" />);

    const toggle = screen.getByRole('checkbox', { name: /unavailable this week/i });
    // Off: no glyph at all (the state is carried by aria-checked, not by the svg's presence).
    expect(toggle.querySelector('svg')).toBeNull();

    await user.click(toggle);
    const glyph = toggle.querySelector('svg');
    expect(glyph).not.toBeNull();
    expect(glyph).toHaveAttribute('aria-hidden', 'true');
    expect(glyph).toHaveAttribute('focusable', 'false');
  });
});

// Plan 88.6.1-26 (D-35 rule of POSITION, copy row A5 — retired by rule 1, 88.9-45, Requirement 8). The pre-fill button the
// person pressed stays in the focus order (`aria-disabled` + a first-line ref latch) and names
// what it is loading; the OTHER button keeps native `disabled`. Before this plan both buttons were
// natively disabled during either pre-fill (a pressed button dropped a keyboard user to <body>)
// and BOTH switched to their loading words, because their labels read `prefillStatus`, which is
// null until the fetch settles. The outcome sentence is now also spoken through an always-mounted
// sr-only polite region, and one ref-held timer clears it (two timers used to collide).
describe('88.6.1-26 — the pressed pre-fill button, its outcome region and its timer (D-35; A5 retired by rule 1, 88.9-45)', () => {
  const SAVED = 'Use my saved availability';
  const GCAL = 'Import from Google Calendar';
  // Rule 1 (88.9-45): the pressed button keeps its label; the busy suffix joins its NAME.
  const SAVED_BUSY = 'Use my saved availability, loading';
  const GCAL_BUSY = 'Import from Google Calendar, importing';

  // mockReset, not only clearAllMocks: earlier describes leave persistent and once-only
  // implementations on the two pre-fill mocks, and an unconsumed once-value would leak across arms.
  beforeEach(() => {
    vi.clearAllMocks();
    (availabilityFormAPI.prefillFromSaved as Mock).mockReset();
    (availabilityFormAPI.prefillFromGcal as Mock).mockReset();
  });

  function hold<T>(api: 'prefillFromSaved' | 'prefillFromGcal') {
    let release: (v: T) => void = () => {};
    (availabilityFormAPI[api] as Mock).mockImplementationOnce(
      () =>
        new Promise<T>((resolve) => {
          release = resolve;
        })
    );
    return (v: T) => release(v);
  }

  it('P1 rule 1 (88.9): Saved pressed — it keeps Use my saved availability + spinner (named with ", loading"), stays aria-disabled (never disabled) at 44px; GCal is natively disabled; one call', async () => {
    const release = hold<{ slot_ids: string[]; count: number }>('prefillFromSaved');
    render(<AvailabilityForm magicToken="tok" userName="Sam" promptId="p1" hasSavedAvailability gcalConnected />);
    const saved = screen.getByRole('button', { name: SAVED });
    const gcal = screen.getByRole('button', { name: GCAL });

    fireEvent.click(saved);
    await waitFor(() => expect(saved).toHaveAccessibleName(SAVED_BUSY));
    expect(saved).toHaveTextContent(SAVED);
    await waitFor(() => expect(saved.querySelectorAll('[data-slot="spinner"]')).toHaveLength(1)); // AMENDED Phase 88.9-56 (R-C3b reach): waits for the 200 ms appear
    expect(saved).toHaveAttribute('aria-disabled', 'true');
    expect(saved).not.toHaveAttribute('disabled');
    expect(saved).toHaveClass('min-h-11');
    expect(gcal).toHaveAccessibleName(GCAL);
    expect(gcal).toBeDisabled();

    fireEvent.click(saved);
    await new Promise((r) => setTimeout(r, 30));
    expect(availabilityFormAPI.prefillFromSaved).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('dialog')).toBeNull();

    release({ slot_ids: [], count: 0 });
    await waitFor(() => expect(saved).toHaveAccessibleName(SAVED));
    expect(saved).not.toHaveAttribute('aria-disabled');
    expect(gcal).toBeEnabled();
    expect(saved.querySelectorAll('[data-slot="spinner"]')).toHaveLength(1); // AMENDED Phase 88.9-56 (R-C3b reach): the 500 ms hold
    await waitFor(() => expect(saved.querySelectorAll('[data-slot="spinner"]')).toHaveLength(0), { timeout: SPINNER_MIN_MS + 1500 }); // AMENDED Phase 88.9-56 (R-C3b reach): the 500 ms hold
  });

  it('P2 rule 1 (88.9): Import from Google Calendar keeps its label + spinner while busy; Saved stays natively disabled', async () => {
    const release = hold<{ slot_ids: string[]; count: number }>('prefillFromGcal');
    render(<AvailabilityForm magicToken="tok" userName="Sam" promptId="p1" hasSavedAvailability gcalConnected />);
    const saved = screen.getByRole('button', { name: SAVED });
    const gcal = screen.getByRole('button', { name: GCAL });

    fireEvent.click(gcal);
    await waitFor(() => expect(gcal).toHaveAccessibleName(GCAL_BUSY));
    expect(gcal).toHaveTextContent(GCAL);
    await waitFor(() => expect(gcal.querySelectorAll('[data-slot="spinner"]')).toHaveLength(1)); // AMENDED Phase 88.9-56 (R-C3b reach): waits for the 200 ms appear
    expect(gcal).toHaveAttribute('aria-disabled', 'true');
    expect(gcal).not.toHaveAttribute('disabled');
    expect(gcal).toHaveClass('min-h-11');
    expect(saved).toHaveAccessibleName(SAVED);
    expect(saved).toBeDisabled();

    fireEvent.click(gcal);
    await new Promise((r) => setTimeout(r, 30));
    expect(availabilityFormAPI.prefillFromGcal).toHaveBeenCalledTimes(1);

    release({ slot_ids: [], count: 0 });
    await waitFor(() => expect(gcal).toHaveAccessibleName(GCAL));
    expect(gcal).not.toHaveAttribute('aria-disabled');
    expect(saved).toBeEnabled();
  });

  describe('one timer (fake timers, this arm only)', () => {
    afterEach(() => {
      vi.useRealTimers();
    });

    it('P4: a second pre-fill inside the first one’s 2500 ms keeps its own outcome for its full 4000 ms, in the line AND the region', async () => {
      vi.useFakeTimers();
      const EMPTY = 'No saved availability matches this week — paint manually below.';
      const FAILED = "Couldn't use saved availability.";
      (availabilityFormAPI.prefillFromSaved as Mock)
        .mockResolvedValueOnce({ slot_ids: [], count: 0 })
        .mockRejectedValueOnce(new Error('boom'));
      render(<AvailabilityForm magicToken="tok" userName="Sam" promptId="p1" hasSavedAvailability />);
      const saved = screen.getByRole('button', { name: SAVED });
      const flush = async (ms: number) => {
        await act(async () => {
          await vi.advanceTimersByTimeAsync(ms);
        });
      };

      fireEvent.click(saved);
      await flush(0);
      // Two nodes by design: the visible line and the sr-only region.
      expect(screen.getAllByText(EMPTY)).toHaveLength(2);

      await flush(2000);
      fireEvent.click(saved);
      await flush(0);
      const region = screen.getByTestId('prefill-status');
      expect(region).toHaveTextContent(FAILED);
      expect(screen.getAllByText(FAILED)).toHaveLength(2);

      // Past the FIRST pre-fill's 2500 ms: its timer must not wipe the second outcome.
      await flush(600);
      expect(region).toHaveTextContent(FAILED);
      expect(screen.getAllByText(FAILED)).toHaveLength(2);

      await flush(4000);
      expect(region).toHaveTextContent('');
      expect(screen.queryByText(FAILED)).toBeNull();
    });
  });

  it('P5: the outcome region is mounted, EMPTY and sr-only at first render, and the SAME node speaks the sentence (Edge R8 empty)', async () => {
    (availabilityFormAPI.prefillFromSaved as Mock).mockResolvedValueOnce({
      slot_ids: ['2026-08-10T18:00:00.000Z', '2026-08-10T18:30:00.000Z', '2026-08-10T19:00:00.000Z'],
      count: 3,
    });
    render(<AvailabilityForm magicToken="tok" userName="Sam" promptId="p1" hasSavedAvailability />);
    const before = screen.getByTestId('prefill-status');
    expect(before).toHaveAttribute('role', 'status');
    expect(before).toHaveClass('sr-only');
    expect(before.textContent).toBe('');

    fireEvent.click(screen.getByRole('button', { name: SAVED }));
    const SENTENCE = 'Filled 3 slots from your saved availability.';
    await waitFor(() => expect(screen.getByTestId('prefill-status')).toHaveTextContent(SENTENCE));
    // Node identity (C-6): a screen reader announces a CHANGE to a live region, not a new mount.
    expect(screen.getByTestId('prefill-status')).toBe(before);
    expect(screen.getAllByText(SENTENCE)).toHaveLength(2);
  });
});

// Plan 88.6.1-26 (D-42, Edge R8 idempotency backstop). The time-slot validation box had no role,
// so the one validation failure on this page was announced by nothing. It is now a conditional
// `role="alert"` keyed on react-hook-form's `submitCount`, so an identical second failure inserts
// a NEW node. Whether VoiceOver speaks an identical re-inserted alert is not measured here.
describe('88.6.1-26 — the time-slot validation error is an alert (D-42)', () => {
  beforeEach(() => vi.clearAllMocks());

  it('V1: each failed submit inserts a fresh alert carrying the time-slot message', async () => {
    const MESSAGE = 'Please select at least one time slot, or mark yourself as unavailable';
    render(<AvailabilityForm magicToken="tok" userName="Sam" promptId="p1" />);
    const cta = screen.getByRole('button', { name: /submit availability/i });

    fireEvent.click(cta);
    const first = await screen.findByRole('alert');
    expect(first).toHaveTextContent(MESSAGE);

    fireEvent.click(cta);
    await waitFor(() => expect(screen.getByRole('alert')).not.toBe(first));
    expect(screen.getByRole('alert')).toHaveTextContent(MESSAGE);
    expect(screen.getAllByRole('alert')).toHaveLength(1);
    expect(availabilityFormAPI.submitResponse).not.toHaveBeenCalled();
  });
});

// Carry-in to plan 88.6.1-39 (deferred-items "AvailabilityForm stale server alert", found by plan
// 88.6.1-26). A server failure followed by an invalid resubmit used to leave the OLD server
// failure line on screen beside the NEW time-slot line: the server line was cleared only inside
// the accepted submit, and react-hook-form never runs that on invalid values. A new submit attempt
// now clears it before validation runs, so at most one failure line is on screen at a time.
describe('88.6.1-39 carry-in — a new submit attempt clears the previous server failure line', () => {
  beforeEach(() => vi.clearAllMocks());

  it('S1: server failure, then an invalid resubmit: only the time-slot alert is on screen', async () => {
    const SERVER_LINE = 'Something went wrong. Refresh the page to try again.';
    const SLOT_LINE = 'Please select at least one time slot, or mark yourself as unavailable';
    // Arrange the server failure here: an earlier describe leaves this mock resolving, and
    // clearAllMocks keeps implementations.
    (availabilityFormAPI.submitResponse as unknown as Mock).mockRejectedValueOnce(new Error('Network down'));
    const user = userEvent.setup();
    render(<AvailabilityForm magicToken="tok" userName="Sam" promptId="p1" />);
    const unavailable = screen.getByRole('checkbox', { name: /unavailable this week/i });

    // A valid submit (unavailable this week) that the server refuses.
    await user.click(unavailable);
    await user.click(screen.getByRole('button', { name: /submit availability/i }));
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent(SERVER_LINE));

    // Now invalid (no slots, not unavailable), and pressed again.
    await user.click(unavailable);
    await user.click(screen.getByRole('button', { name: /submit availability/i }));

    // Positive signal first: the time-slot alert has arrived (CF-26).
    await screen.findByText(SLOT_LINE);
    const alerts = screen.getAllByRole('alert');
    expect(alerts, 'two failure lines from two different attempts are on screen').toHaveLength(1);
    expect(alerts[0]).toHaveTextContent(SLOT_LINE);
    expect(screen.queryByText(SERVER_LINE), 'the previous attempt\'s server failure is still shown').toBeNull();
    expect(availabilityFormAPI.submitResponse).toHaveBeenCalledTimes(1);
  });
});

// Phase 89.6-47, S4w-raw (owner pick S4-c, 2026-11-23: Same width, spinner only). The two pre-fill
// buttons are raw buttons; each is wrapped in its own BusyHold, so the spinner's two timer flips
// re-render that button only, and adopts the shared Button's held classes while its spinner shows.
// jsdom has no layout: classes, DOM shape and name are pinned here; the size hold follows from the
// shared mechanism (only opacity changes on the in-flow children; the spinner is absolutely placed).
describe('S4w-raw (89.6-47): the two pre-fill buttons hold their size while busy', () => {
  const tokens = (el: Element) => (el.getAttribute('class') ?? '').split(/\s+/).filter(Boolean);
  const HELD = BUSY_HELD_CLASSES.split(' ');
  const SPINNER = BUSY_SPINNER_CLASSES.split(' ');

  beforeEach(() => {
    vi.clearAllMocks();
    (availabilityFormAPI.prefillFromSaved as Mock).mockReset();
    (availabilityFormAPI.prefillFromGcal as Mock).mockReset();
  });

  async function expectHeld(label: string, busyName: string, api: 'prefillFromSaved' | 'prefillFromGcal') {
    let release: (v: { slot_ids: string[]; count: number }) => void = () => {};
    (availabilityFormAPI[api] as Mock).mockImplementationOnce(
      () =>
        new Promise<{ slot_ids: string[]; count: number }>((resolve) => {
          release = resolve;
        })
    );
    render(<AvailabilityForm magicToken="tok" userName="Sam" promptId="p1" hasSavedAvailability gcalConnected />);
    const button = screen.getByRole('button', { name: label });
    const restClass = button.className;
    for (const token of HELD) expect(tokens(button), `at rest the button carries ${token}`).not.toContain(token);
    const word = Array.from(button.children).find((child) => child.textContent === label);
    expect(word, 'the label sits in an element child (a bare text node cannot be made transparent)').toBeTruthy();

    fireEvent.click(button);
    await waitFor(() => expect(button).toHaveAccessibleName(busyName));
    if (button.querySelectorAll('[data-slot="spinner"]').length === 0) {
      expect(button.className, 'before the spinner shows the class string is the resting one').toBe(restClass);
    }
    await waitFor(() => expect(button.querySelectorAll('[data-slot="spinner"]')).toHaveLength(1));
    for (const token of HELD) expect(tokens(button), `while the spinner shows the button carries ${token}`).toContain(token);
    for (const token of restClass.split(/\s+/).filter(Boolean)) expect(tokens(button), `the resting token ${token} stays`).toContain(token);
    const spinners = Array.from(button.children).filter((child) => child.getAttribute('data-slot') === 'spinner');
    expect(spinners, 'one spinner, a direct child of the button').toHaveLength(1);
    for (const token of SPINNER) expect(tokens(spinners[0]), `the spinner carries ${token}`).toContain(token);
    expect(screen.getByRole('button', { name: busyName }), 'the same DOM node as at rest').toBe(button);
    expect(Array.from(button.children).find((child) => child.textContent === label), 'the label is still in the DOM').toBe(word);

    release({ slot_ids: [], count: 0 });
    await waitFor(() => expect(button).toHaveAccessibleName(label));
    await waitFor(() => expect(button.querySelectorAll('[data-slot="spinner"]')).toHaveLength(0), { timeout: SPINNER_MIN_MS + 1500 });
    expect(button.className, 'after the hold the class string is the resting one again').toBe(restClass);
  }

  it('S4w-raw (89.6-47): Use my saved availability keeps its resting class before the delay; once the spinner shows it carries the held classes, the spinner is a direct child and the name still says loading', async () => {
    await expectHeld('Use my saved availability', 'Use my saved availability, loading', 'prefillFromSaved');
  });

  it('S4w-raw (89.6-47): Import from Google Calendar, the same, and the name still says importing', async () => {
    await expectHeld('Import from Google Calendar', 'Import from Google Calendar, importing', 'prefillFromGcal');
  });
});
