// Behavioral coverage for the account-deletion flow (Phase 87.2-07). The
// destructive path gets automated coverage of the pieces that must not regress:
//   (a) the fixed-phrase type-to-confirm gate (button disabled until exact),
//   (b) the blocked-state links read from the NESTED 409 envelope seam,
//   (c) the three-way DELETE outcome split — success + definitive-500 branches.
// usersAPI is mocked; ApiError + getEnvelopeDetails stay REAL so the nested
// err.details.details unwrap is exercised end-to-end, not stubbed.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import * as React from 'react';
import { act, fireEvent, render, screen, cleanup, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { withoutComments } from '../../test-utils/sourceScan';
import { expectFocusRing } from '@/test-utils/focusRingAssert';

import { ApiError } from '@/lib/api';
import DangerZoneDeleteAccount, {
  classifyDeleteError,
  DELETE_REQUEST_TIMEOUT_MS,
} from './DangerZoneDeleteAccount';

// Phase 88.6-30 (T-88.6-87): the pre-flight's swallowed `.catch` gains a diagnostic
// channel. `errCtx` stays REAL so the T-84-01 payload bound (name + message only) is
// exercised rather than stubbed; only the Sentry-bound sink is spied.
vi.mock('@/lib/logger', async () => {
  const actual = await vi.importActual<typeof import('@/lib/logger')>('@/lib/logger');
  return {
    ...actual,
    logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn() },
  };
});
import { logger } from '@/lib/logger';
const mockLoggerInfo = logger.info as ReturnType<typeof vi.fn>;

// Keep ApiError + getEnvelopeDetails REAL; mock only the network calls.
vi.mock('@/lib/api', async () => {
  const actual = await vi.importActual<typeof import('@/lib/api')>('@/lib/api');
  return {
    ...actual,
    usersAPI: {
      getDeletionBlockers: vi.fn(),
      deleteAccount: vi.fn(),
    },
  };
});

// Re-import the mocked object so tests can program per-case behavior.
import { usersAPI } from '@/lib/api';
const mockGetBlockers = usersAPI.getDeletionBlockers as ReturnType<typeof vi.fn>;
const mockDeleteAccount = usersAPI.deleteAccount as ReturnType<typeof vi.fn>;

// Deterministic navigation seam: replace window.location with a spy-able stub.
let assignSpy: ReturnType<typeof vi.fn>;

beforeEach(() => {
  vi.clearAllMocks();
  assignSpy = vi.fn();
  Object.defineProperty(window, 'location', {
    configurable: true,
    value: { assign: assignSpy, href: '' },
    writable: true,
  });
});

afterEach(cleanup);

/** Open the modal and wait for the pre-flight to settle (input enabled). */
async function openAndSettle(user: ReturnType<typeof userEvent.setup>) {
  await user.click(screen.getByRole('button', { name: /delete my account/i }));
  await waitFor(() =>
    expect(screen.getByPlaceholderText('delete my account')).not.toBeDisabled()
  );
}

describe('DangerZoneDeleteAccount — type-to-confirm gate', () => {
  it('keeps the confirm button disabled until the input exactly equals the phrase', async () => {
    mockGetBlockers.mockResolvedValue({ groups: [] });
    const user = userEvent.setup();
    render(<DangerZoneDeleteAccount />);
    await openAndSettle(user);

    const confirmBtn = screen.getByRole('button', { name: 'Delete my account' });
    expect(confirmBtn).toBeDisabled();

    const input = screen.getByPlaceholderText('delete my account');
    await user.type(input, 'delete my');
    expect(confirmBtn).toBeDisabled();

    await user.type(input, ' account');
    expect(confirmBtn).toBeEnabled();
  });

  it('does not issue the DELETE when the pre-flight returns non-empty groups', async () => {
    mockGetBlockers.mockResolvedValue({
      groups: [{ id: 'g1', name: 'Catan Crew', memberCount: 4 }],
    });
    const user = userEvent.setup();
    render(<DangerZoneDeleteAccount />);
    await user.click(
      screen.getByRole('button', { name: /delete my account/i })
    );

    const link = await screen.findByRole('link', { name: 'Catan Crew' });
    expect(link).toHaveAttribute('href', '/groupHomePage?id=g1');
    // Blocked state never enables the destructive action.
    expect(
      screen.queryByRole('button', { name: 'Delete my account' })
    ).not.toBeInTheDocument();
    expect(mockDeleteAccount).not.toHaveBeenCalled();
  });
});

describe('DangerZoneDeleteAccount — DELETE outcome split', () => {
  it('renders named blocked-state links from a NESTED owner_of_active_groups 409', async () => {
    mockGetBlockers.mockResolvedValue({ groups: [] });
    // The whole error body lands in ApiError.details, so the groups list is
    // nested at err.details.details.groups (getEnvelopeDetails unwraps it).
    mockDeleteAccount.mockRejectedValue(
      new ApiError('You still own active groups', 'owner_of_active_groups', 409, {
        code: 'owner_of_active_groups',
        message: 'You still own active groups',
        details: {
          groups: [
            { id: 'g7', name: 'Wingspan Wing', memberCount: 3 },
            { id: 'g9', name: 'Root Rulers', memberCount: 5 },
          ],
        },
        error: 'You still own active groups',
      })
    );

    const user = userEvent.setup();
    render(<DangerZoneDeleteAccount />);
    await openAndSettle(user);
    await user.type(
      screen.getByPlaceholderText('delete my account'),
      'delete my account'
    );
    await user.click(screen.getByRole('button', { name: 'Delete my account' }));

    const link1 = await screen.findByRole('link', { name: 'Wingspan Wing' });
    expect(link1).toHaveAttribute('href', '/groupHomePage?id=g7');
    expect(screen.getByRole('link', { name: 'Root Rulers' })).toHaveAttribute(
      'href',
      '/groupHomePage?id=g9'
    );
    // Blocked — the flow stays open, no logout navigation.
    expect(assignSpy).not.toHaveBeenCalled();
  });

  it('renders the Google Calendar reconnect note when the 409 carries google_access_revoked: true (WR-02)', async () => {
    mockGetBlockers.mockResolvedValue({ groups: [] });
    // Blocked at the in-transaction re-check — the BE has ALREADY revoked the
    // user's Google Calendar integration and flags it on the envelope details.
    mockDeleteAccount.mockRejectedValue(
      new ApiError('You still own active groups', 'owner_of_active_groups', 409, {
        code: 'owner_of_active_groups',
        message: 'You still own active groups',
        details: {
          groups: [{ id: 'g7', name: 'Wingspan Wing', memberCount: 3 }],
          google_access_revoked: true,
        },
        error: 'You still own active groups',
      })
    );

    const user = userEvent.setup();
    render(<DangerZoneDeleteAccount />);
    await openAndSettle(user);
    await user.type(
      screen.getByPlaceholderText('delete my account'),
      'delete my account'
    );
    await user.click(screen.getByRole('button', { name: 'Delete my account' }));

    await screen.findByRole('link', { name: 'Wingspan Wing' });
    expect(
      screen.getByText(/your Google Calendar connection was reset/i)
    ).toBeInTheDocument();
    expect(assignSpy).not.toHaveBeenCalled();
  });

  it('does NOT render the reconnect note on a blocked 409 without google_access_revoked (WR-02)', async () => {
    mockGetBlockers.mockResolvedValue({ groups: [] });
    mockDeleteAccount.mockRejectedValue(
      new ApiError('You still own active groups', 'owner_of_active_groups', 409, {
        code: 'owner_of_active_groups',
        message: 'You still own active groups',
        details: {
          groups: [{ id: 'g7', name: 'Wingspan Wing', memberCount: 3 }],
        },
        error: 'You still own active groups',
      })
    );

    const user = userEvent.setup();
    render(<DangerZoneDeleteAccount />);
    await openAndSettle(user);
    await user.type(
      screen.getByPlaceholderText('delete my account'),
      'delete my account'
    );
    await user.click(screen.getByRole('button', { name: 'Delete my account' }));

    await screen.findByRole('link', { name: 'Wingspan Wing' });
    expect(
      screen.queryByText(/your Google Calendar connection was reset/i)
    ).not.toBeInTheDocument();
  });

  it('shows a generic blocked failure message when the 409 envelope has no renderable groups (WR-05)', async () => {
    mockGetBlockers.mockResolvedValue({ groups: [] });
    // Contract drift / stripped body: blocked outcome with EMPTY details.groups.
    // Must NOT silently no-op — the failure-message slot gets a generic
    // blocked explanation, the session survives, and no navigation fires.
    mockDeleteAccount.mockRejectedValue(
      new ApiError('You still own active groups', 'owner_of_active_groups', 409, {
        code: 'owner_of_active_groups',
        message: 'You still own active groups',
        details: { groups: [] },
        error: 'You still own active groups',
      })
    );

    const user = userEvent.setup();
    render(<DangerZoneDeleteAccount />);
    await openAndSettle(user);
    await user.type(
      screen.getByPlaceholderText('delete my account'),
      'delete my account'
    );
    await user.click(screen.getByRole('button', { name: 'Delete my account' }));

    expect(
      await screen.findByText(
        'You still own groups with other members. Transfer ownership, then try again.'
      )
    ).toBeInTheDocument();
    expect(assignSpy).not.toHaveBeenCalled();
    // Modal stays in the confirm state (not the blocked-groups rendering).
    expect(screen.getByPlaceholderText('delete my account')).toBeInTheDocument();
  });

  it('shows the generic blocked failure message when details.groups is entirely absent (WR-05)', async () => {
    mockGetBlockers.mockResolvedValue({ groups: [] });
    mockDeleteAccount.mockRejectedValue(
      new ApiError('You still own active groups', 'owner_of_active_groups', 409, {
        code: 'owner_of_active_groups',
        message: 'You still own active groups',
        error: 'You still own active groups',
      })
    );

    const user = userEvent.setup();
    render(<DangerZoneDeleteAccount />);
    await openAndSettle(user);
    await user.type(
      screen.getByPlaceholderText('delete my account'),
      'delete my account'
    );
    await user.click(screen.getByRole('button', { name: 'Delete my account' }));

    expect(
      await screen.findByText(
        'You still own groups with other members. Transfer ownership, then try again.'
      )
    ).toBeInTheDocument();
    expect(assignSpy).not.toHaveBeenCalled();
  });

  it('navigates to logout->goodbye on DELETE success', async () => {
    mockGetBlockers.mockResolvedValue({ groups: [] });
    mockDeleteAccount.mockResolvedValue({ message: 'deleted' });

    const user = userEvent.setup();
    render(<DangerZoneDeleteAccount />);
    await openAndSettle(user);
    await user.type(
      screen.getByPlaceholderText('delete my account'),
      'delete my account'
    );
    await user.click(screen.getByRole('button', { name: 'Delete my account' }));

    await waitFor(() =>
      expect(assignSpy).toHaveBeenCalledWith('/api/auth/logout?returnTo=/goodbye')
    );
  });

  it('keeps the modal open with the retry message on a definitive 500 and does NOT navigate', async () => {
    mockGetBlockers.mockResolvedValue({ groups: [] });
    mockDeleteAccount.mockRejectedValue(
      new ApiError('Server error', 'internal', 500, {
        code: 'internal',
        message: 'Server error',
      })
    );

    const user = userEvent.setup();
    render(<DangerZoneDeleteAccount />);
    await openAndSettle(user);
    await user.type(
      screen.getByPlaceholderText('delete my account'),
      'delete my account'
    );
    await user.click(screen.getByRole('button', { name: 'Delete my account' }));

    expect(
      await screen.findByText(
        'Deletion failed — nothing was deleted. Please try again.'
      )
    ).toBeInTheDocument();
    expect(assignSpy).not.toHaveBeenCalled();
    // Modal stays open — the confirm input is still present.
    expect(screen.getByPlaceholderText('delete my account')).toBeInTheDocument();
  });

  // Phase 88.8 (BOPS-05, SPEC R7 / D-19) — THE distinguishing test for the new
  // arm. Asserting only "not the ambiguous lane" would be green against the
  // unmodified component (a not_provisioned@404 already falls through to
  // 'definitive'); what is red without the arm is the COPY: today the user gets
  // the generic "Deletion failed — nothing was deleted. Please try again.",
  // which invites a retry that will fail identically forever. The reload
  // instruction is the only thing that actually resolves their state, because a
  // reload runs the just-in-time provisioning fetch.
  it('shows the never-provisioned reload copy (NOT the generic retry copy) and keeps the session', async () => {
    mockGetBlockers.mockResolvedValue({ groups: [] });
    mockDeleteAccount.mockRejectedValue(
      new ApiError('This account has no stored data yet.', 'not_provisioned', 404, {
        code: 'not_provisioned',
        message: 'This account has no stored data yet.',
      })
    );

    const user = userEvent.setup();
    render(<DangerZoneDeleteAccount />);
    await openAndSettle(user);
    await user.type(
      screen.getByPlaceholderText('delete my account'),
      'delete my account'
    );
    await user.click(screen.getByRole('button', { name: 'Delete my account' }));

    expect(
      await screen.findByText(
        "There's no account data to delete yet. Reload the page and try again."
      )
    ).toBeInTheDocument();
    // NOT the generic definitive copy.
    expect(
      screen.queryByText(
        'Deletion failed — nothing was deleted. Please try again.'
      )
    ).not.toBeInTheDocument();
    // The session survives: no logout navigation, modal still open.
    expect(assignSpy).not.toHaveBeenCalled();
    expect(screen.getByPlaceholderText('delete my account')).toBeInTheDocument();
  });
});

describe('classifyDeleteError — outcome lanes', () => {
  it('classifies the owner gate as blocked', () => {
    expect(
      classifyDeleteError(
        new ApiError('x', 'owner_of_active_groups', 409, {})
      )
    ).toBe('blocked');
  });

  it('classifies network, 504/408 proxy abort, and already-deleted as ambiguous', () => {
    expect(classifyDeleteError(new ApiError('x', 'network', 0))).toBe(
      'ambiguous'
    );
    expect(classifyDeleteError(new ApiError('x', 'internal', 504))).toBe(
      'ambiguous'
    );
    expect(classifyDeleteError(new ApiError('x', 'unknown', 408))).toBe(
      'ambiguous'
    );
    expect(classifyDeleteError(new ApiError('x', 'not_found', 404))).toBe(
      'ambiguous'
    );
    expect(classifyDeleteError(new ApiError('x', 'account_deleted', 410))).toBe(
      'ambiguous'
    );
  });

  it('classifies a received-body 500 and other 4xx as definitive', () => {
    expect(classifyDeleteError(new ApiError('x', 'internal', 500))).toBe(
      'definitive'
    );
    expect(classifyDeleteError(new ApiError('x', 'validation', 400))).toBe(
      'definitive'
    );
    expect(classifyDeleteError(new ApiError('x', 'forbidden', 403))).toBe(
      'definitive'
    );
  });

  // Phase 88.8 (BOPS-05, SPEC R7 / D-19). The never-provisioned 404 registered
  // BE-side by plan 07. It is DEFINITIVE and NON-DESTRUCTIVE: nothing was
  // deleted, nothing was lost, and the session must survive — the opposite of
  // the ambiguous lane, which navigates to logout->goodbye.
  //
  // NOTE ON WHAT THIS BLOCK DOES AND DOES NOT PROVE. The value assertion below
  // is GREEN against the unmodified classifier by fall-through: the already-gone
  // lane matches only not_found / account_deleted / status 410, so a
  // not_provisioned@404 misses all three and reaches `return 'definitive'`. It
  // is here as a REGRESSION pin, not as proof of the arm. The two things that
  // are actually red without the arm are (a) the rendered-copy test in the
  // outcome-split block above and (b) the source-order assertion below.
  it('classifies the never-provisioned 404 as definitive — the session survives', () => {
    expect(
      classifyDeleteError(new ApiError('x', 'not_provisioned', 404, {}))
    ).toBe('definitive');
  });

  it('leaves the three pre-existing lanes exactly where they were', () => {
    // Re-asserted alongside the new arm so a future REORDERING is caught here
    // and not in production. Owner gate, both ambiguous sub-lanes, definitive.
    expect(
      classifyDeleteError(new ApiError('x', 'owner_of_active_groups', 409, {}))
    ).toBe('blocked');
    expect(classifyDeleteError(new ApiError('x', 'network', 0))).toBe(
      'ambiguous'
    );
    expect(classifyDeleteError(new ApiError('x', 'internal', 504))).toBe(
      'ambiguous'
    );
    expect(classifyDeleteError(new ApiError('x', 'unknown', 408))).toBe(
      'ambiguous'
    );
    expect(classifyDeleteError(new ApiError('x', 'not_found', 404))).toBe(
      'ambiguous'
    );
    expect(classifyDeleteError(new ApiError('x', 'account_deleted', 410))).toBe(
      'ambiguous'
    );
    // A bare 410 with no matching code still falls in the already-gone lane.
    expect(classifyDeleteError(new ApiError('x', 'unknown', 410))).toBe(
      'ambiguous'
    );
    expect(classifyDeleteError(new ApiError('x', 'internal', 500))).toBe(
      'definitive'
    );
  });
});

// Phase 88.8: two SOURCE assertions. Neither can be expressed as a behavioural
// test, and both guard an invariant whose only other enforcement is the
// TypeScript compiler — which is not what runs in the drift-gate registry.
describe('Phase 88.8 — source-level invariants', () => {
  // Resolved from the vitest root (the frontend package dir), NOT from
  // import.meta.url — vite rewrites that to an http:// URL under the jsdom
  // environment and readFileSync rejects it.
  // COMMENTS BLANKED via the repo's shared scanner: both files below describe
  // these invariants in prose, so a raw text scan would match the comment about
  // the rule rather than the code obeying it.
  const fromRoot = (rel: string) =>
    withoutComments(readFileSync(resolve(process.cwd(), rel), 'utf8'));
  const componentSource = fromRoot('src/app/components/DangerZoneDeleteAccount.tsx');

  it('places the not_provisioned arm ABOVE the already-gone lane', () => {
    // The arm's VALUE is indistinguishable from the fall-through today, so
    // ordering is the only thing that can be asserted mechanically. It matters
    // because a future widening of the already-gone lane (say, to every 404)
    // would otherwise swallow not_provisioned into a false "your account was
    // deleted" — the user would be signed out on an account that still exists.
    const armIndex = componentSource.indexOf("err.code === 'not_provisioned'");
    const alreadyGoneIndex = componentSource.indexOf("err.code === 'not_found'");
    expect(armIndex).toBeGreaterThan(-1);
    expect(alreadyGoneIndex).toBeGreaterThan(-1);
    expect(armIndex).toBeLessThan(alreadyGoneIndex);
  });

  it('keeps MESSAGE_BY_CODE annotated as the FULL mapped type, never a Partial', () => {
    // useFetchErrorState.ts forbids a Partial widening in prose; the compiler
    // enforces it; nothing mechanical did until now. A `Partial<Record<...>>`
    // here would make every FUTURE code silently missing rather than a build
    // failure — the exhaustiveness guarantee is the whole value of the Record.
    const hookSource = fromRoot('src/components/ui/useFetchErrorState.ts');
    expect(hookSource).toContain(
      'const MESSAGE_BY_CODE: Record<FetchErrorCode, string> = {'
    );
    expect(hookSource).not.toMatch(
      /const MESSAGE_BY_CODE\s*:\s*Partial\s*</
    );
    // And the new code has an entry, so the Record really is exhaustive over
    // the widened union rather than exhaustive over a stale one.
    expect(hookSource).toContain('not_provisioned:');
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// Phase 88.6-30 — D-33 (staleness), T-88.6-87 (diagnostic), AC-21 as amended by
// D52 (in-flight dismissal), D1 (the client bound), D28 (the failure region),
// D24 (the outcome-split focus restore).
// ─────────────────────────────────────────────────────────────────────────────

interface Deferred<T> {
  promise: Promise<T>;
  resolve: (value: T) => void;
  reject: (reason?: unknown) => void;
}

function deferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  // A rejection that is settled LATE would otherwise be an unhandled rejection in
  // the window before the component's own `.catch` is attached.
  promise.catch(() => {});
  return { promise, resolve, reject };
}

type Blockers = { groups: Array<{ id: string; name: string; memberCount: number }> };

const CATAN: Blockers = {
  groups: [{ id: 'g1', name: 'Catan Crew', memberCount: 4 }],
};

const trigger = () => screen.getByRole('button', { name: /^delete my account$/i });
const confirmInput = () => screen.getByPlaceholderText('delete my account');
const cancelAction = () => screen.getByRole('button', { name: 'Cancel' });
/** The always-mounted polite progress region (D52 piece (i)). */
// AMENDED Phase 88.9-52 (A-47): was screen.getByRole('status'). Every house Modal now also
// carries the announcer's polite region as its last child
// (src/app/components/Modal.tsx ("DECISION Phase 88.9-52 (A-47): every house Modal carries its own announcer region")),
// so the progress region is the dialog's one polite region without data-announcer.
const progressRegion = () => {
  const own = screen.getAllByRole('status').filter((node) => !node.hasAttribute('data-announcer'));
  expect(own).toHaveLength(1);
  return own[0];
};

/** Open the modal and drive the DELETE to its in-flight state, holding it there. */
async function enterDeletingState(user: ReturnType<typeof userEvent.setup>) {
  mockGetBlockers.mockResolvedValue({ groups: [] });
  const inFlight = deferred<{ message: string }>();
  mockDeleteAccount.mockReturnValue(inFlight.promise);
  render(<DangerZoneDeleteAccount />);
  await user.click(trigger());
  await waitFor(() => expect(confirmInput()).not.toBeDisabled());
  await user.type(confirmInput(), 'delete my account');
  await user.click(screen.getByRole('button', { name: 'Delete my account' }));
  await waitFor(() =>
    expect(screen.getByRole('button', { name: 'Delete my account, deleting' })).toBeInTheDocument()
  );
  return inFlight;
}

describe('D-33 — the pre-flight generation guard (plan 29 idiom, folded todo IN-05)', () => {
  it('discards a SUPERSEDED pre-flight: neither its result NOR its pending-flag clear lands', async () => {
    // The todo's stated defect is the `.finally` half — a stale
    // `setPreflightPending(false)` re-enabling the confirm input under a pre-flight
    // that is still outstanding. A guard on `.then` alone leaves the reported bug.
    const first = deferred<Blockers>();
    const second = deferred<Blockers>();
    mockGetBlockers
      .mockReturnValueOnce(first.promise)
      .mockReturnValueOnce(second.promise);

    const user = userEvent.setup();
    render(<DangerZoneDeleteAccount />);

    await user.click(trigger());           // open  -> pre-flight #1 outstanding
    await user.click(cancelAction());      // close -> generation invalidated
    await user.click(trigger());           // reopen -> pre-flight #2 outstanding
    expect(confirmInput()).toBeDisabled();

    await act(async () => {
      first.resolve(CATAN);
      await Promise.resolve();
    });

    expect(
      screen.queryByRole('link', { name: 'Catan Crew' }),
      'a superseded pre-flight result was applied to a reopened modal'
    ).toBeNull();
    expect(
      confirmInput(),
      "a superseded pre-flight's `.finally` cleared the pending flag while pre-flight #2 was still outstanding — the todo's stated defect"
    ).toBeDisabled();

    // …and the CURRENT one still settles the flag, so the guard did not wedge it.
    await act(async () => {
      second.resolve({ groups: [] });
      await Promise.resolve();
    });
    await waitFor(() => expect(confirmInput()).not.toBeDisabled());
  });

  it('NEGATIVE CONTROL — a current pre-flight IS applied and DOES clear the pending flag', async () => {
    // A guard that discards everything is not a guard.
    mockGetBlockers.mockResolvedValue(CATAN);
    const user = userEvent.setup();
    render(<DangerZoneDeleteAccount />);
    await user.click(trigger());
    expect(await screen.findByRole('link', { name: 'Catan Crew' })).toBeInTheDocument();
  });

  it('invalidates on UNMOUNT — a pre-flight settling after the component is gone writes nothing and logs nothing', async () => {
    // React 18 removed the unmounted-setState warning, so a state write after
    // unmount is silent and unassertable. The OBSERVABLE consequence of the
    // unmount clause is the diagnostic: a rejection that lands after unmount must
    // produce no `logger.info`, exactly as a superseded one must not.
    const late = deferred<Blockers>();
    mockGetBlockers.mockReturnValueOnce(late.promise);
    const user = userEvent.setup();
    const view = render(<DangerZoneDeleteAccount />);
    await user.click(trigger());
    view.unmount();

    await act(async () => {
      late.reject(new Error('boom'));
      await Promise.resolve();
    });
    expect(
      mockLoggerInfo,
      'a pre-flight that settled after unmount still reached the diagnostic — the generation counter is not invalidated on unmount'
    ).not.toHaveBeenCalled();
  });
});

describe('T-88.6-87 — the pre-flight failure has a diagnostic channel and an honest comment', () => {
  it('logs a CURRENT rejection exactly once, carrying only the error name and message', async () => {
    mockGetBlockers.mockRejectedValue(
      new ApiError('upstream exploded', 'internal', 500, { secret: 'do-not-forward' })
    );
    const user = userEvent.setup();
    render(<DangerZoneDeleteAccount />);
    await user.click(trigger());
    await waitFor(() => expect(mockLoggerInfo).toHaveBeenCalledTimes(1));

    const [message, ctx] = mockLoggerInfo.mock.calls[0];
    expect(message).toBe('deletion pre-flight failed');
    // T-84-01: the payload is bounded to the caught error's NAME and MESSAGE —
    // never the blockers list, never the raw Error as ctx (logger.ts:31, the info
    // signature, types ctx as a plain record).
    expect(Object.keys(ctx as object).sort()).toEqual(['message', 'name']);
    expect(ctx).not.toBeInstanceOf(Error);
    expect(JSON.stringify(ctx)).not.toContain('do-not-forward');
  });

  it('logs a STALE rejection not at all — the diagnostic sits AFTER the generation check', async () => {
    const first = deferred<Blockers>();
    const second = deferred<Blockers>();
    mockGetBlockers
      .mockReturnValueOnce(first.promise)
      .mockReturnValueOnce(second.promise);
    const user = userEvent.setup();
    render(<DangerZoneDeleteAccount />);
    await user.click(trigger());
    await user.click(cancelAction());
    await user.click(trigger());

    await act(async () => {
      first.reject(new Error('stale'));
      await Promise.resolve();
    });
    expect(mockLoggerInfo).not.toHaveBeenCalled();
  });

  it('leaves the UX SWALLOW byte-unchanged — a failed pre-flight surfaces no error state and no new copy', async () => {
    mockGetBlockers.mockRejectedValue(new Error('transient'));
    const user = userEvent.setup();
    render(<DangerZoneDeleteAccount />);
    await user.click(trigger());
    // The flow proceeds: the authoritative gate re-checks on the DELETE.
    await waitFor(() => expect(confirmInput()).not.toBeDisabled());
    // Only the diagnostic channel changed. The failure region is mounted (D28) but
    // EMPTY, and no new user-facing copy appeared.
    expect(screen.getByRole('alert')).toHaveTextContent('');
    expect(screen.queryByText(/pre-?flight/i)).toBeNull();
    expect(
      screen.getByRole('button', { name: 'Delete my account' })
    ).toBeInTheDocument();
  });
});

describe('AC-21 as amended by D52 — an in-flight DELETE cannot be dismissed', () => {
  it('gates Cancel with aria-disabled while keeping it FOCUSABLE and in the tab order', async () => {
    const user = userEvent.setup();
    await enterDeletingState(user);

    const cancel = cancelAction();
    expect(cancel).toHaveAttribute('aria-disabled', 'true');
    // Focusable-but-inert: the native attribute would remove it from the focus
    // order. Since 88.6.1-22 the danger action is aria-disabled too (D-35 / D-39)
    // and the header Close always renders, so the dialog keeps tab-reachable
    // controls while deleting; Cancel stays aria-disabled on its own reason (it
    // says it is unavailable without leaving the focus order).
    expect(cancel).not.toHaveAttribute('disabled');
    expect(cancel).not.toHaveAttribute('aria-hidden');
    cancel.focus();
    expect(document.activeElement).toBe(cancel);

    // `aria-disabled` is advisory — the HANDLER guard is what enforces the ruling.
    await user.click(cancel);
    expect(screen.getByRole('button', { name: 'Delete my account, deleting' })).toBeInTheDocument();
    expect(confirmInput()).toHaveValue('delete my account');
  });

  it('carries NO aria-disabled attribute at all when not deleting, and still dismisses + resets', async () => {
    mockGetBlockers.mockResolvedValue({ groups: [] });
    const user = userEvent.setup();
    render(<DangerZoneDeleteAccount />);
    await user.click(trigger());
    await waitFor(() => expect(confirmInput()).not.toBeDisabled());
    await user.type(confirmInput(), 'delete');

    // `|| undefined` so the attribute is ABSENT rather than "false", matching
    // NextGameNightCard.tsx:489's shipped shape (`aria-disabled={isFlight || undefined}`).
    expect(cancelAction()).not.toHaveAttribute('aria-disabled');
    await user.click(cancelAction());
    await waitFor(() =>
      expect(screen.queryByPlaceholderText('delete my account')).toBeNull()
    );
    // resetState ran: reopening presents an empty confirmation phrase.
    await user.click(trigger());
    await waitFor(() => expect(confirmInput()).toHaveValue(''));
  });

  it('ignores Escape while deleting — `dismissable={false}` deliberately leaves that path enabled', async () => {
    const user = userEvent.setup();
    await enterDeletingState(user);
    await user.keyboard('{Escape}');
    expect(screen.getByRole('button', { name: 'Delete my account, deleting' })).toBeInTheDocument();
    expect(confirmInput()).toHaveValue('delete my account');
  });
});

describe('D52 — the announcements: a polite progress region and the converted failure region', () => {
  it('mounts the polite progress region EMPTY in the initial render, then puts the text in the SAME NODE', async () => {
    mockGetBlockers.mockResolvedValue({ groups: [] });
    const inFlight = deferred<{ message: string }>();
    mockDeleteAccount.mockReturnValue(inFlight.promise);
    const user = userEvent.setup();
    render(<DangerZoneDeleteAccount />);
    await user.click(trigger());
    await waitFor(() => expect(confirmInput()).not.toBeDisabled());

    // Empty-first: a polite region mounted WITH its content does not announce
    // (StatusRegion.tsx:9-17, the EMPTY-FIRST bullet).
    const region = progressRegion();
    expect(region).toHaveTextContent('');
    expect(region).toHaveAttribute('aria-live', 'polite');

    await user.type(confirmInput(), 'delete my account');
    await user.click(screen.getByRole('button', { name: 'Delete my account' }));
    await waitFor(() => expect(progressRegion()).toHaveTextContent('Deleting…'));
    // NODE IDENTITY, not presence.
    expect(progressRegion()).toBe(region);
    // VISIBLE, per the owner ruling of 2026-09-14: this is the only feedback a
    // SIGHTED phone user gets during an irreversible deletion.
    // AMENDED Phase 89.6-27 (K2), owner pick K = K2 (2026-11-22): I prefer the K2 option.
    // Deleting is spoken, not drawn: the region is sr-only while set too, and the busy danger
    // button's spinner is the sighted sign, so nothing in the box moves.
    expect(region.className).toMatch(/\bsr-only\b/);
    expect(region.parentElement?.className ?? '').not.toMatch(/\bsr-only\b/);
  });

  it('mounts the FAILURE region EMPTY too, and a definitive failure lands in the SAME NODE', async () => {
    mockGetBlockers.mockResolvedValue({ groups: [] });
    mockDeleteAccount.mockRejectedValue(
      new ApiError('boom', 'internal', 500, { code: 'internal' })
    );
    const user = userEvent.setup();
    render(<DangerZoneDeleteAccount />);
    await user.click(trigger());
    await waitFor(() => expect(confirmInput()).not.toBeDisabled());

    const failure = screen.getByRole('alert');
    expect(failure).toHaveTextContent('');
    expect(failure).toHaveAttribute('aria-live', 'assertive');

    await user.type(confirmInput(), 'delete my account');
    await user.click(screen.getByRole('button', { name: 'Delete my account' }));
    await waitFor(() =>
      expect(screen.getByRole('alert')).toHaveTextContent(
        'Deletion failed — nothing was deleted. Please try again.'
      )
    );
    expect(screen.getByRole('alert')).toBe(failure);
    // EXACTLY ONE region carries the failure — the progress region never does.
    expect(screen.getAllByRole('alert')).toHaveLength(1);
    expect(progressRegion()).toHaveTextContent('');
    expect(assignSpy).not.toHaveBeenCalled();
  });

  it('gives the converted region a COLOUR-ONLY className — no font-medium, and text-sm comes from the primitive', async () => {
    mockGetBlockers.mockResolvedValue({ groups: [] });
    const user = userEvent.setup();
    render(<DangerZoneDeleteAccount />);
    await user.click(trigger());
    await waitFor(() => expect(confirmInput()).not.toBeDisabled());
    const failure = screen.getByRole('alert');
    const classes = failure.className.split(/\s+/);
    expect(classes).toContain('text-content-status-error');
    expect(classes).toContain('text-sm'); // StatusRegion.tsx:103 (`'text-sm',` in its cn call), the primitive's own default
    expect(classes).not.toContain('font-medium');
    // NextGameNightCard.tsx:581-582 (`empty:hidden` stay rejected): do not add it either.
    expect(failure.className).not.toMatch(/empty:hidden/);
  });

  it('on the BLOCKED commit the failure region is ABSENT and no failure copy is announced', async () => {
    mockGetBlockers.mockResolvedValue({ groups: [] });
    mockDeleteAccount.mockRejectedValue(
      new ApiError('blocked', 'owner_of_active_groups', 409, {
        code: 'owner_of_active_groups',
        details: { groups: [{ id: 'g7', name: 'Wingspan Wing', memberCount: 3 }] },
      })
    );
    const user = userEvent.setup();
    render(<DangerZoneDeleteAccount />);
    await user.click(trigger());
    await waitFor(() => expect(confirmInput()).not.toBeDisabled());
    await user.type(confirmInput(), 'delete my account');
    await user.click(screen.getByRole('button', { name: 'Delete my account' }));

    const lead = await screen.findByText(/You still own a group with other members/i);
    // Its arm is unmounted, so the failure region is not in the tree at all.
    expect(screen.queryByRole('alert')).toBeNull();
    // D24: focus lands on the blocked arm's LEAD paragraph — never the unmounted
    // confirm input, and never the group link, which navigates OUT of the dialog.
    expect(document.activeElement).toBe(lead);
    expect(document.activeElement).not.toBe(
      screen.getByRole('link', { name: 'Wingspan Wing' })
    );
  });
});

// Owner pick K = K2 (2026-11-22): I prefer the K2 option. While deleting, the words are spoken
// from the always-mounted polite region and not drawn, so the title, the field and the two buttons
// do not move (the rendered half is the sweep's D34 row).
describe('K2 (89.6-27)', () => {
  it('K2 (89.6-27): while deleting, the progress region holds Deleting… and is sr-only; the same node, still polite', async () => {
    mockGetBlockers.mockResolvedValue({ groups: [] });
    const inFlight = deferred<{ message: string }>();
    mockDeleteAccount.mockReturnValue(inFlight.promise);
    const user = userEvent.setup();
    render(<DangerZoneDeleteAccount />);
    await user.click(trigger());
    await waitFor(() => expect(confirmInput()).not.toBeDisabled());
    const region = progressRegion();
    expect(region).toHaveTextContent('');
    expect(region.className).toMatch(/\bsr-only\b/);
    await user.type(confirmInput(), 'delete my account');
    await user.click(screen.getByRole('button', { name: 'Delete my account' }));
    await waitFor(() => expect(progressRegion()).toHaveTextContent('Deleting…'));
    expect(progressRegion()).toBe(region);
    expect(region).toHaveAttribute('aria-live', 'polite');
    expect(region.className.split(/\s+/)).toContain('sr-only');
    // Nothing visible was added for it: no margin and no ink class ride on the hidden line.
    expect(region.className.split(/\s+/)).not.toContain('mb-4');
    expect(region.className.split(/\s+/)).not.toContain('text-content-secondary');
  });
});

// The blocked list at large text (found by the sweep's D34-blocked row, 89.6-27): at 320 wide and
// 200% a long group name and its member count did not fit one line, the count ran 50px out of its
// row and the dialog scrolled sideways. The row wraps; the count keeps to the right on its own line.
describe('D34-blocked (89.6-27)', () => {
  it('D34-blocked (89.6-27): a blocked group row wraps, its name stays inside the row and its count keeps to the right', async () => {
    mockGetBlockers.mockResolvedValue({
      groups: [{ id: 'g-1', name: 'The Thursday Night Strategy and Deck-Building Society', memberCount: 6 }],
    });
    const user = userEvent.setup();
    render(<DangerZoneDeleteAccount />);
    await user.click(trigger());
    const link = await screen.findByRole('link', { name: 'The Thursday Night Strategy and Deck-Building Society' });
    const row = link.closest('li') as HTMLElement;
    const tokens = (el: Element | null): string[] => (el?.getAttribute('class') ?? '').split(/\s+/).filter(Boolean);
    expect(tokens(row)).toContain('flex-wrap');
    // AMENDED Phase 89.6-46 (ring-account-1): the cap is max-w-[calc(100%+0.5rem)] since the link takes G2 side room
    // (px-1 -mx-1): the border box is 0.5rem wider, so the name keeps the same room as under max-w-full.
    for (const token of ['max-w-[calc(100%+0.5rem)]', 'wrap-break-word']) expect(tokens(link), `the name carries ${token}`).toContain(token);
    const count = within(row).getByText('6 members');
    expect(tokens(count)).toContain('ml-auto');
    // No clip and no squeeze: the name is never cut and never narrowed before the row wraps.
    for (const token of ['truncate', 'min-w-0', 'whitespace-nowrap']) expect(tokens(link)).not.toContain(token);
  });
});

// DECISION Phase 89.6-46 (ring-account-1) in DangerZoneDeleteAccount.tsx: the blocked group link draws the house
// ring with a 4px corner and 4px of side room paid back by a negative margin.
describe('Phase 89.6-46 — the blocked group link ring', () => {
  it('the blocked group link draws the house ring, rounds it, and keeps side room paid back by a negative margin (89.6-46 ring pin)', async () => {
    mockGetBlockers.mockResolvedValue({ groups: [{ id: 'g-1', name: 'Board Game Club', memberCount: 3 }] });
    const user = userEvent.setup();
    render(<DangerZoneDeleteAccount />);
    await user.click(trigger());
    const link = await screen.findByRole('link', { name: 'Board Game Club' });
    const tokens = (link.getAttribute('class') ?? '').split(/\s+/).filter(Boolean);
    expectFocusRing(tokens, 'the blocked group link');
    for (const token of ['rounded-sm', 'px-1', '-mx-1']) expect(tokens, `the link carries ${token}`).toContain(token);
  });
});

describe('D52 / D24 — focus lands on a NAMED element on both `deleting` edges', () => {
  // K2 hides the progress line, so focus rests on the visible, still-focusable Delete my account
  // button while it works, not on the hidden line's wrapper (review M117): a keyboard ring would
  // vanish for the whole request and a screen reader would land on an unlabelled wrapper.
  it('false->true (89.6-27 K2 focus): focus is on the Delete my account button, from the button itself', async () => {
    const user = userEvent.setup();
    await enterDeletingState(user);
    const busy = screen.getByRole('button', { name: 'Delete my account, deleting' });
    expect(document.activeElement).toBe(busy);
    // aria-disabled while busy, never natively disabled: it stays focusable and keeps its ring.
    expect(busy).not.toBeDisabled();
    expect(busy).toHaveAttribute('aria-disabled', 'true');
    // No node in the box is focusable with its ring suppressed: the progress wrapper is a bare div.
    const wrapper = progressRegion().parentElement as HTMLElement;
    expect(wrapper).not.toHaveAttribute('tabindex');
    expect(wrapper.getAttribute('class') ?? '').toBe('');
  });

  // The touch path: a tap that does not focus the button leaves focus in the confirm field, which
  // is natively disabled while deleting. fireEvent.click moves no focus, standing in for that tap.
  it('false->true (89.6-27 K2 focus): focus is on the Delete my account button, from the confirm field (touch path)', async () => {
    mockGetBlockers.mockResolvedValue({ groups: [] });
    const inFlight = deferred<{ message: string }>();
    mockDeleteAccount.mockReturnValue(inFlight.promise);
    const user = userEvent.setup();
    render(<DangerZoneDeleteAccount />);
    await user.click(trigger());
    await waitFor(() => expect(confirmInput()).not.toBeDisabled());
    await user.type(confirmInput(), 'delete my account');
    expect(document.activeElement).toBe(confirmInput());
    fireEvent.click(screen.getByRole('button', { name: 'Delete my account' }));
    const busy = await screen.findByRole('button', { name: 'Delete my account, deleting' });
    expect(document.activeElement).toBe(busy);
    expect(busy).not.toBeDisabled();
  });

  it('true->false with the modal still open and NOT blocked: focus returns to the confirm input', async () => {
    mockGetBlockers.mockResolvedValue({ groups: [] });
    mockDeleteAccount.mockRejectedValue(
      new ApiError('boom', 'internal', 500, { code: 'internal' })
    );
    const user = userEvent.setup();
    render(<DangerZoneDeleteAccount />);
    await user.click(trigger());
    await waitFor(() => expect(confirmInput()).not.toBeDisabled());
    await user.type(confirmInput(), 'delete my account');
    await user.click(screen.getByRole('button', { name: 'Delete my account' }));
    await waitFor(() => expect(screen.getByRole('alert')).not.toHaveTextContent(''));
    expect(document.activeElement).toBe(confirmInput());
  });
});

describe('88.6.1-22 — the danger action stays focusable while deleting (D-35 / D-39), the D-22 regions, the header close', () => {
  // vi.clearAllMocks (the file's beforeEach) does not drop a queued mockReturnValueOnce /
  // mockRejectedValueOnce, so a test that fails before consuming its queue would hand its
  // deferreds to the NEXT test and red it for the wrong reason. Reset this describe's queue
  // after every test so a failure here stays a failure here.
  afterEach(() => {
    mockDeleteAccount.mockReset();
  });

  // 88.9-68 (X66): the Input primitive has no disabled styling, so the field's own half-opacity
  // wash greyed the typed phrase while the delete ran and the field looked emptied. The wash stays
  // for the pre-flight (an EMPTY field that cannot be typed in yet); while deleting the phrase
  // keeps its ink. The field stays natively disabled in both (DECISION Phase 88.6-30).
  it('X66 (88.9-68): while deleting, the confirm field stays natively disabled, drops the half-opacity wash and resets its text fill to currentColor; the pre-flight arm keeps the wash', async () => {
    const blockers = deferred<{ groups: never[] }>();
    mockGetBlockers.mockReturnValueOnce(blockers.promise);
    const inFlight = deferred<{ message: string }>();
    mockDeleteAccount.mockReturnValue(inFlight.promise);
    const user = userEvent.setup();
    render(<DangerZoneDeleteAccount />);
    await user.click(trigger());

    // Pre-flight: disabled, empty, washed.
    await waitFor(() => expect(confirmInput()).toBeDisabled());
    const preflight = confirmInput().className.split(/\s+/);
    expect(preflight).toContain('border-status-error');
    expect(preflight).toContain('disabled:opacity-50');
    expect(preflight).not.toContain('disabled:opacity-100');
    expect(confirmInput()).toHaveValue('');

    await act(async () => { blockers.resolve({ groups: [] }); });
    await waitFor(() => expect(confirmInput()).not.toBeDisabled());
    await user.type(confirmInput(), 'delete my account');
    await user.click(screen.getByRole('button', { name: 'Delete my account' }));
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Delete my account, deleting' })).toBeInTheDocument()
    );

    // Deleting: still natively disabled, still holding the phrase, no wash, text fill reset.
    const held = confirmInput();
    expect(held).toBeDisabled();
    expect(held).toHaveValue('delete my account');
    const deletingClasses = held.className.split(/\s+/);
    expect(deletingClasses).toContain('border-status-error');
    expect(deletingClasses).toContain('disabled:opacity-100');
    expect(deletingClasses).toContain('disabled:[-webkit-text-fill-color:currentColor]');
    expect(deletingClasses).not.toContain('disabled:opacity-50');
  });

  it('DZ1: the pressed danger action stays in the document with aria-disabled and NO native disabled', async () => {
    const user = userEvent.setup();
    await enterDeletingState(user);
    const action = screen.getByRole('button', { name: 'Delete my account, deleting' });
    expect(action).toHaveAttribute('aria-disabled', 'true');
    expect(action).not.toHaveAttribute('disabled');
    expect(action.isConnected).toBe(true);
  });

  it('DZ2 rule 1 (88.9): Delete my account keeps its label + spinner while busy; two presses send ONE DELETE', async () => {
    mockGetBlockers.mockResolvedValue({ groups: [] });
    const inFlight = deferred<{ message: string }>();
    mockDeleteAccount.mockReturnValue(inFlight.promise);
    const user = userEvent.setup();
    render(<DangerZoneDeleteAccount />);
    await user.click(trigger());
    await waitFor(() => expect(confirmInput()).not.toBeDisabled());
    await user.type(confirmInput(), 'delete my account');
    const action = screen.getByRole('button', { name: 'Delete my account' });

    // Both presses dispatch before React re-renders, so the second one is refused by the
    // first-line ref latch, not by any attribute.
    await act(async () => {
      fireEvent.click(action);
      fireEvent.click(action);
    });
    expect(mockDeleteAccount).toHaveBeenCalledTimes(1);

    // A later press while the DELETE is still in flight: still one request.
    await act(async () => {
      fireEvent.click(action);
    });
    expect(mockDeleteAccount).toHaveBeenCalledTimes(1);
    // Rule 1 (88.9-45): the label stays, the house spinner joins it, the suffix is heard; the
    // polite progress region still shows the in-flight line.
    expect(action).toHaveAccessibleName('Delete my account, deleting');
    expect(action).toHaveTextContent('Delete my account');
    await waitFor(() => expect(action.querySelectorAll('[data-slot="spinner"]')).toHaveLength(1)); // AMENDED Phase 88.9-54 (R-C3b): waits for the 200 ms appear
    expect(action).toHaveAttribute('aria-disabled', 'true');
    expect(progressRegion()).toHaveTextContent('Deleting…');
  });

  it('DZ3: idle with a partial phrase, the action is natively disabled with NO aria-disabled (rule of KIND)', async () => {
    mockGetBlockers.mockResolvedValue({ groups: [] });
    const user = userEvent.setup();
    render(<DangerZoneDeleteAccount />);
    await user.click(trigger());
    await waitFor(() => expect(confirmInput()).not.toBeDisabled());
    await user.type(confirmInput(), 'delete my');
    const action = screen.getByRole('button', { name: 'Delete my account' });
    expect(action).toBeDisabled();
    expect(action).not.toHaveAttribute('aria-disabled');
  });

  it('DZ4: a definitive failure RELEASES the latch — the next press sends a second DELETE', async () => {
    mockGetBlockers.mockResolvedValue({ groups: [] });
    mockDeleteAccount.mockRejectedValue(
      new ApiError('boom', 'internal', 500, { code: 'internal' })
    );
    const user = userEvent.setup();
    render(<DangerZoneDeleteAccount />);
    await user.click(trigger());
    await waitFor(() => expect(confirmInput()).not.toBeDisabled());
    await user.type(confirmInput(), 'delete my account');
    await user.click(screen.getByRole('button', { name: 'Delete my account' }));
    await waitFor(() =>
      expect(screen.getByRole('alert')).toHaveTextContent(
        'Deletion failed — nothing was deleted. Please try again.'
      )
    );
    expect(mockDeleteAccount).toHaveBeenCalledTimes(1);

    await user.click(screen.getByRole('button', { name: 'Delete my account' }));
    await waitFor(() => expect(mockDeleteAccount).toHaveBeenCalledTimes(2));
  });

  it('DZ5: a blocked 409 RELEASES the latch — after Cancel and reopen, a press sends a second DELETE', async () => {
    mockGetBlockers.mockResolvedValue({ groups: [] });
    mockDeleteAccount
      .mockRejectedValueOnce(
        new ApiError('blocked', 'owner_of_active_groups', 409, {
          code: 'owner_of_active_groups',
          details: { groups: [{ id: 'g7', name: 'Wingspan Wing', memberCount: 3 }] },
        })
      )
      .mockReturnValueOnce(deferred<{ message: string }>().promise);
    const user = userEvent.setup();
    render(<DangerZoneDeleteAccount />);
    await user.click(trigger());
    await waitFor(() => expect(confirmInput()).not.toBeDisabled());
    await user.type(confirmInput(), 'delete my account');
    await user.click(screen.getByRole('button', { name: 'Delete my account' }));
    await screen.findByText(/You still own a group with other members/i);
    expect(mockDeleteAccount).toHaveBeenCalledTimes(1);

    await user.click(cancelAction());
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await user.click(trigger());
    await waitFor(() => expect(confirmInput()).not.toBeDisabled());
    await user.type(confirmInput(), 'delete my account');
    await user.click(screen.getByRole('button', { name: 'Delete my account' }));
    await waitFor(() => expect(mockDeleteAccount).toHaveBeenCalledTimes(2));
  });

  it('DZ6: the header Close says it is unavailable while deleting, and pressing it changes nothing', async () => {
    const user = userEvent.setup();
    await enterDeletingState(user);
    const dialog = screen.getByRole('dialog', { name: 'Delete your account' });
    const close = within(dialog).getByRole('button', { name: 'Close' });
    expect(close).toHaveAttribute('aria-disabled', 'true');
    await user.click(close);
    expect(screen.getByRole('button', { name: 'Delete my account, deleting' })).toBeInTheDocument();
    expect(confirmInput()).toHaveValue('delete my account');
  });

  it('DZ8 (D-22, R8 empty + adjacency): both regions are EMPTY and sr-only before their outcome; the SAME node carries the text after, without sr-only', async () => {
    mockGetBlockers.mockResolvedValue({ groups: [] });
    const inFlight = deferred<{ message: string }>();
    mockDeleteAccount.mockReturnValueOnce(inFlight.promise);
    const user = userEvent.setup();
    render(<DangerZoneDeleteAccount />);
    await user.click(trigger());
    await waitFor(() => expect(confirmInput()).not.toBeDisabled());

    const polite = progressRegion();
    const failure = screen.getByRole('alert');
    expect(polite).toHaveTextContent('');
    expect(polite.className).toMatch(/\bsr-only\b/);
    expect(failure).toHaveTextContent('');
    expect(failure.className).toMatch(/\bsr-only\b/);
    // Adjacency: exactly ONE polite and ONE assertive region of this dialog's own, neither
    // inside the other. AMENDED Phase 88.9-52 (A-47): the polite count on the page was 1 and is
    // now 2, the progress region and then the Modal's announcer region (empty here, last in the
    // dialog); progressRegion() above already asserts exactly one of the dialog's own.
    const statuses = screen.getAllByRole('status');
    expect(statuses).toHaveLength(2);
    expect(statuses[0]).toBe(polite);
    expect(statuses[1]).toHaveAttribute('data-announcer', 'dialog');
    expect(statuses[1]).toBeEmptyDOMElement();
    expect(screen.getAllByRole('alert')).toHaveLength(1);
    expect(polite.contains(failure) || failure.contains(polite)).toBe(false);

    await user.type(confirmInput(), 'delete my account');
    await user.click(screen.getByRole('button', { name: 'Delete my account' }));
    await waitFor(() => expect(progressRegion()).toHaveTextContent('Deleting…'));
    expect(progressRegion()).toBe(polite);
    // AMENDED Phase 89.6-27 (K2), owner pick K = K2 (2026-11-22): I prefer the K2 option.
    // The polite region stays sr-only while it holds Deleting; the failure region below is
    // still drawn once it holds text.
    expect(polite.className).toMatch(/\bsr-only\b/);

    await act(async () => {
      inFlight.reject(new ApiError('boom', 'internal', 500, { code: 'internal' }));
      await Promise.resolve();
    });
    await waitFor(() =>
      expect(screen.getByRole('alert')).toHaveTextContent(
        'Deletion failed — nothing was deleted. Please try again.'
      )
    );
    expect(screen.getByRole('alert')).toBe(failure);
    expect(failure.className).not.toMatch(/\bsr-only\b/);
    // The progress region is empty, and hidden, again.
    expect(polite).toHaveTextContent('');
    expect(polite.className).toMatch(/\bsr-only\b/);
  });

  it('DZ9 (R8 idempotency backstop): two definitive failures in a row are announced twice — cleared during the second request, the same node after', async () => {
    mockGetBlockers.mockResolvedValue({ groups: [] });
    const first = deferred<{ message: string }>();
    const second = deferred<{ message: string }>();
    mockDeleteAccount.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
    const user = userEvent.setup();
    render(<DangerZoneDeleteAccount />);
    await user.click(trigger());
    await waitFor(() => expect(confirmInput()).not.toBeDisabled());
    await user.type(confirmInput(), 'delete my account');
    await user.click(screen.getByRole('button', { name: 'Delete my account' }));
    await act(async () => {
      first.reject(new ApiError('boom', 'internal', 500, { code: 'internal' }));
      await Promise.resolve();
    });
    await waitFor(() =>
      expect(screen.getByRole('alert')).toHaveTextContent(
        'Deletion failed — nothing was deleted. Please try again.'
      )
    );
    const failure = screen.getByRole('alert');

    await user.click(screen.getByRole('button', { name: 'Delete my account' }));
    // Wait for the POSITIVE signal first (the second request is in flight), then assert
    // the region was cleared (FE-TESTING-CONVENTIONS CF-26).
    await waitFor(() => expect(progressRegion()).toHaveTextContent('Deleting…'));
    expect(failure).toHaveTextContent('');
    expect(failure.className).toMatch(/\bsr-only\b/);
    expect(screen.getByRole('alert')).toBe(failure);

    await act(async () => {
      second.reject(new ApiError('boom', 'internal', 500, { code: 'internal' }));
      await Promise.resolve();
    });
    await waitFor(() =>
      expect(failure).toHaveTextContent(
        'Deletion failed — nothing was deleted. Please try again.'
      )
    );
    expect(screen.getByRole('alert')).toBe(failure);
    expect(failure.className).not.toMatch(/\bsr-only\b/);
  });
});

describe('D1 — the in-flight DELETE is BOUNDED', () => {
  it('threads a signal and lands a stall in the already-built ambiguous lane', async () => {
    mockGetBlockers.mockResolvedValue({ groups: [] });
    // A DELETE that never settles on its own — only the client bound can end it.
    mockDeleteAccount.mockImplementation(
      (signal?: AbortSignal) =>
        new Promise((_resolve, reject) => {
          signal?.addEventListener('abort', () =>
            reject(
              Object.assign(new Error('The operation was aborted.'), {
                name: 'AbortError',
              })
            )
          );
        })
    );
    // Fake timers ONLY, with fireEvent rather than userEvent: userEvent's own
    // internal delays plus `waitFor`'s polling do not compose with a frozen clock,
    // and this test is about the CLOCK, not about pointer fidelity.
    vi.useFakeTimers();
    try {
      render(<DangerZoneDeleteAccount />);
      fireEvent.click(trigger());
      await act(async () => {
        await Promise.resolve();
      });
      const input = confirmInput();
      expect(input).not.toBeDisabled();
      fireEvent.change(input, { target: { value: 'delete my account' } });
      fireEvent.click(screen.getByRole('button', { name: 'Delete my account' }));
      await act(async () => {
        await Promise.resolve();
      });

      expect(screen.getByRole('button', { name: 'Delete my account, deleting' })).toBeInTheDocument();
      expect(mockDeleteAccount).toHaveBeenCalledWith(expect.any(AbortSignal));
      // Nothing has happened yet — an unbounded request would stay here forever,
      // with Cancel guarded, Escape guarded and the overlay already closed.
      expect(assignSpy).not.toHaveBeenCalled();

      await act(async () => {
        vi.advanceTimersByTime(DELETE_REQUEST_TIMEOUT_MS + 1);
        await Promise.resolve();
        await Promise.resolve();
        await Promise.resolve();
      });
      expect(assignSpy).toHaveBeenCalledWith('/api/auth/logout?returnTo=/goodbye');
    } finally {
      vi.useRealTimers();
    }
  });

  it('pins the bound strictly ABOVE the BFF proxy timeout — a derived number, not a preference', () => {
    // A shorter value pre-empts the proxy's own 504 and converts the still-reachable
    // `blocked` (409) and `definitive` (500-rollback) outcomes into false
    // "your account has been deleted" logouts.
    const routeSource = readFileSync(
      resolve(process.cwd(), 'src/app/api/[...path]/route.ts'),
      'utf8'
    );
    const match = routeSource.match(/const PROXY_TIMEOUT_MS = ([\d_]+);/);
    expect(match, 'PROXY_TIMEOUT_MS not found in the BFF proxy route').not.toBeNull();
    const proxyTimeout = Number(match![1].replace(/_/g, ''));
    expect(DELETE_REQUEST_TIMEOUT_MS).toBeGreaterThan(proxyTimeout);
  });
});

describe('Phase 88.6-30 — source-level invariants', () => {
  const source = withoutComments(
    readFileSync(
      resolve(process.cwd(), 'src/app/components/DangerZoneDeleteAccount.tsx'),
      'utf8'
    )
  );
  const raw = readFileSync(
    resolve(process.cwd(), 'src/app/components/DangerZoneDeleteAccount.tsx'),
    'utf8'
  );

  it('the danger action takes arm A2 — aria-disabled while deleting, the validity half native (TAKEN by D-39, 88.6.1-22)', () => {
    // REWRITTEN in place by 88.6.1-22. Arm A2 was gated on minting a gated .btn-danger token
    // pair in BOTH themes (the gated-token marker in globals.css, at
    // --color-btn-primary-gated-bg); D-39 minted it and the owner approved pair R on
    // 2026-10-16, so the pressed action now follows the rule of POSITION.
    expect(source).toMatch(/variant="danger"[\s\S]{0,200}aria-disabled=\{deleting \|\| undefined\}/);
    expect(source).toContain('disabled={confirmInvalid}');
  });

  it('DZ7 (W008, rule 1 (88.9)): the in-flight literal appears ONCE in code and only the progress region reads DELETING_LABEL', () => {
    // Comment-stripped source: the hoisted constant is the one literal. Since rule 1 (88.9-45)
    // the danger action keeps its label, so the constant has ONE reader — the progress region.
    expect(source.match(/'Deleting…'/g) ?? []).toHaveLength(1);
    expect(source).not.toMatch(/DELETING_LABEL : 'Delete my account'/);
    expect(source).toMatch(/deleting \? DELETING_LABEL : null/);
    expect(source.match(/\bDELETING_LABEL\b/g) ?? []).toHaveLength(2);
  });

  it('stores the generation counter in a REF, never useState and never a closured local', () => {
    // Read inside `.then`/`.catch`/`.finally` AFTER an await, where a useState
    // value is the one captured at issue time — it would pass the very staleness
    // check it exists to fail. Same rule plan 29 states at 88.6-29-PLAN.md:379.
    expect(source).toMatch(/preflightGenerationRef\s*=\s*React\.useRef/);
    expect(source).not.toMatch(/useState[^\n]*[Gg]eneration/);
  });

  it('carries the DECISION marker at the Cancel action naming both rejected alternatives', () => {
    expect(raw).toContain('DECISION Phase 88.6-30 (AC-21, mechanism amended by D52');
    // The native `disabled` attribute — AC-21's own 2026-09-09 wording.
    expect(raw).toMatch(/native `disabled`/);
    // The gated A2 move of `:391`.
    expect(raw).toMatch(/btn-danger/);
    // Both cited markers, so this reads as a considered divergence, not drift. Matched
    // on file name plus anchor token (88.6.1-22), so a line drift cannot red a correct marker.
    expect(raw).toMatch(/NextGameNightCard\.tsx \("[^"]*"\)[\s\S]{0,80}aria-disabled=\{isFlight \|\| undefined\}/);
    expect(raw).toMatch(/ConfirmDialog\.tsx \("[^"]*"\)[\s\S]{0,80}prevPendingRef/);
    // The Escape reason.
    expect(raw).toMatch(/onEscapeKeyDown/);
  });

  it('carries the DECISION marker distinguishing BOUNDING A WAIT from discarding a stale response', () => {
    expect(raw).toMatch(/bounds a wait[\s\S]{0,400}discard/i);
    expect(raw).toMatch(/88\.6-29-PLAN\.md \("AbortController is rejected here, not deferred"\)/);
  });

  it('does not edit src/lib/api.ts from here — the widened signature is plan 42 to write', () => {
    const apiSource = readFileSync(resolve(process.cwd(), 'src/lib/api.ts'), 'utf8');
    expect(apiSource).toContain('deleteAccount: (signal?: AbortSignal)');
  });
});

describe('Phase 88.6-30 task 3 — the primitives sweep (D-30, one pass)', () => {
  it('renders the card title through the Heading primitive at level 2 / 20px / 700', async () => {
    // D-04 / UI-SPEC §4.4: h2 @ 18 -> Heading 20, LEVEL PRESERVED (P4). The only h2@18
    // in the tree, so this is a one-site row of D-04's table.
    mockGetBlockers.mockResolvedValue({ groups: [] });
    render(<DangerZoneDeleteAccount />);
    const title = screen.getByRole('heading', { level: 2, name: 'Danger Zone' });
    expect(title.tagName).toBe('H2');
    expect(title).toHaveClass('text-xl');
    expect(title).toHaveClass('font-bold');
    // The weight comes from the primitive's base; the colour rides on className.
    expect(title).toHaveClass('text-content-status-error');
    expect(title.className).not.toMatch(/\btext-lg\b/);
  });

  it('renders the Danger Zone trigger through the Button primitive with no dead utilities', async () => {
    mockGetBlockers.mockResolvedValue({ groups: [] });
    render(<DangerZoneDeleteAccount />);
    const btn = trigger();
    expect(btn).toHaveClass('btn');
    expect(btn).toHaveClass('btn-danger');
    // §3.4 rule 3 / AC-3: `px-4 py-2 text-sm` are dead under unlayered `.btn` and are
    // deleted, not carried. A text-size utility on a Button is a btnCensus finding.
    expect(btn.className).not.toMatch(/\btext-(xs|sm|base|lg)\b/);
    expect(btn.className).not.toMatch(/\bp[xy]-\d/);
  });

  it('E5b (88.9): the three consequence paragraphs render at Label 14, not Body 16', async () => {
    // AMENDED Phase 88.9-34 (owner pick E5b, 88.9-PICKS-B4.json, 2026-11-06): the owner chose
    // fit-on-one-screen at 375x667 over Body 16. At 16/24 the delete-state dialog scrolled 32px
    // and put the confirm field under the footer line; at 14/20 it fits. The rendered no-scroll
    // check is e2e/account-delete-pending.spec.ts (E5b). The blocked branch and the card lede
    // are not the picked state and stay Body 16.
    mockGetBlockers.mockResolvedValue({ groups: [] });
    const user = userEvent.setup();
    render(<DangerZoneDeleteAccount />);
    await user.click(trigger());
    await waitFor(() => expect(confirmInput()).not.toBeDisabled());

    const lead = screen.getByText(/This permanently deletes your account/i);
    expect(lead).toHaveClass('text-sm');
    expect(lead).not.toHaveClass('text-base');
    const consequences = screen.getByText(
      /The following are permanently destroyed/i
    ).parentElement as HTMLElement;
    expect(consequences).toHaveClass('text-sm');
    expect(consequences).not.toHaveClass('text-base');
    // The field label stays at Label 14 — a `<label>` is not running prose.
    expect(screen.getByText(/To confirm, type/i)).toHaveClass('text-sm');
  });

  it('leaves NO off-scale weight utility in the file (§4.5: 400 / 700 only outside Button)', () => {
    // All five sites resolved to the EMPHASIS outcome — 400 plus a colour token the site
    // already carried — so all five are deletions. The `font-bold` on the confirm-phrase
    // span is on-scale and is not in this population.
    const swept = withoutComments(
      readFileSync(
        resolve(process.cwd(), 'src/app/components/DangerZoneDeleteAccount.tsx'),
        'utf8'
      )
    );
    expect(swept).not.toMatch(/\bfont-medium\b/);
    expect(swept).not.toMatch(/\bfont-semibold\b/);
    expect(swept).toMatch(/\bfont-bold\b/);
  });

  it('keeps the counter at Caption 12 — a counter is on §4.2 closed role list', async () => {
    // Not swept UP to 14: "counters" is an enumerated Caption role, and this span is
    // metadata beside a link, not the row's primary string.
    mockGetBlockers.mockResolvedValue(CATAN);
    const user = userEvent.setup();
    render(<DangerZoneDeleteAccount />);
    await user.click(trigger());
    await screen.findByRole('link', { name: 'Catan Crew' });
    expect(screen.getByText(/4 members/)).toHaveClass('text-xs');
  });
});

// ---------------------------------------------------------------------------
// Phase 88.6-45 (R7 / AC-7, UI-SPEC §7.5) — the composed axe audit, after this surface's LAST
// migration commit. Ordering confirmed at execution (2026-09-22): `git log -1 --
// DangerZoneDeleteAccount.tsx` is `89a6651` (plan 88.6-30 task 3, the primitives sweep); plan 30's
// 2026-09-21 reopen touched `globals.css`, `Input.tsx` and `userProfile/page.js`, never this file.
// THIS SURFACE HAS NO `matchMedia` FORK: neither this file nor `Modal`, `StatusRegion`, `Button` or
// `Input` calls it (grep over the five, 2026-09-22). One tree, one run per rule set per BRANCH, no
// resize. This surface mounts ONE dialog (`Modal` only — `grep -n Confirm` here returns only the
// `confirmText` state), so it is a single-surface audit, not a stacked pair.
// ---------------------------------------------------------------------------
import { axe } from 'vitest-axe';
import { auditFormControls } from '../../test-utils/formControlAudit';

const WCAG_412 = { runOnly: { type: 'tag' as const, values: ['wcag412'] } };
const HEADING_ORDER = { runOnly: { type: 'rule' as const, values: ['heading-order'] } };

describe('DangerZoneDeleteAccount — R7 composed axe audit + focus contract (88.6-45)', () => {
  it('1. the IDLE branch (pre-flight clear, confirm input live) passes WCAG 4.1.2, heading-order and the house rule', async () => {
    mockGetBlockers.mockResolvedValue({ groups: [] });
    const user = userEvent.setup();
    render(<DangerZoneDeleteAccount />);
    await openAndSettle(user);
    // BY NAME: proves <Modal.Header> labels the dialog rather than merely sitting inside it.
    const dialog = screen.getByRole('dialog', { name: 'Delete your account' });
    expect(await axe(dialog, WCAG_412)).toHaveNoViolations();
    expect(await axe(dialog, HEADING_ORDER)).toHaveNoViolations();
    // The fork-5 house rule (id + name + label source) on the one form control this dialog owns.
    auditFormControls(dialog);
  });

  it('2. the BLOCKED branch (named group links, no confirm control) passes the same two rules', async () => {
    mockGetBlockers.mockResolvedValue({
      groups: [{ id: 'g1', name: 'Catan Crew', memberCount: 4 }],
    });
    const user = userEvent.setup();
    render(<DangerZoneDeleteAccount />);
    await user.click(trigger());
    await screen.findByRole('link', { name: 'Catan Crew' });
    const dialog = screen.getByRole('dialog', { name: 'Delete your account' });
    expect(await axe(dialog, WCAG_412)).toHaveNoViolations();
    expect(await axe(dialog, HEADING_ORDER)).toHaveNoViolations();
  });

  it('3. the IN-FLIGHT branch (aria-disabled Cancel, populated polite region, aria-disabled confirm) passes the same two rules', async () => {
    const user = userEvent.setup();
    await enterDeletingState(user);
    // Settle on the state under test, not on chrome: the region is populated and Cancel is gated.
    expect(progressRegion()).not.toHaveTextContent('');
    expect(cancelAction()).toHaveAttribute('aria-disabled', 'true');
    const dialog = screen.getByRole('dialog', { name: 'Delete your account' });
    expect(await axe(dialog, WCAG_412)).toHaveNoViolations();
    expect(await axe(dialog, HEADING_ORDER)).toHaveNoViolations();
  });

  it('4. focus: on OPEN the header Close control (no initialFocusRef is passed); on CLOSE the NAMED trigger', async () => {
    mockGetBlockers.mockResolvedValue({ groups: [] });
    const user = userEvent.setup();
    render(<DangerZoneDeleteAccount />);
    const opener = trigger();
    opener.focus();
    await user.click(opener);
    const dialog = await screen.findByRole('dialog', { name: 'Delete your account' });
    // DERIVED BEFORE WRITING: `DangerZoneDeleteAccount.tsx` mounts `<Modal open onClose
    // dismissable={false}>` with NO `initialFocusRef` (the confirm input is disabled during the
    // pre-flight, so it could not take opening focus anyway), so `Modal.tsx`'s documented default
    // stands — the first focusable node, `<Modal.Header>`'s `DialogClose aria-label="Close"`.
    // NAMED target; containment is the second check.
    const close = within(dialog).getByRole('button', { name: 'Close' });
    await waitFor(() => expect(document.activeElement).toBe(close));
    expect(dialog.contains(document.activeElement)).toBe(true);

    await waitFor(() => expect(confirmInput()).not.toBeDisabled());
    await user.click(cancelAction());
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    // NAMED identity (the `Modal.tsx` opener restore, plan 88.6-44) — never "not body".
    await waitFor(() => expect(document.activeElement).toBe(opener));
  });
});
