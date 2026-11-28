// Phase 88.6-39 (W52 / D-18) — the FIRST suite that RENDERS `QuickSuggestions`.
//
// WHY IT HAD TO BE NEW. Every create-event suite mocks this component to `null`
// (`createEvent.integration.test.tsx`, `createEvent.participants.test.tsx`), so none of them can
// assert anything about what it renders. The staleness guard, the real-failure report, the ruled
// one-slot design and the chip's accessible name all needed a suite that mounts it.
//
// TWO CONSTRAINTS, BOTH LOAD-BEARING:
//
// - **NO HEIGHT ASSERTION MAY BE WRITTEN HERE.** `vitest.config.mts` runs jsdom, which evaluates
//   no layout: every box is zero, so a "the slot did not change height" assertion at this level
//   would pass on zeroes and prove nothing. It would be VACUOUS, which is worse than absent. The
//   constant-height invariant is asserted here STRUCTURALLY — one container instance is the single
//   height source and the FOUR contents (chips, bar, empty hint, failed line — the failed line
//   since 88.6.1-14, D-28) swap inside it — and its geometry is asserted only in the phone
//   Playwright lane (`e2e/quick-suggestions-failed.spec.ts` for the failed line).
// - **The ruling is D4 (owner, 2026-09-14).** One slot for every member, hint inside the slot on
//   empty, no role gate. There is no role polarity left to assert; what replaces it is an
//   output-IDENTITY assertion across roles.
import * as React from 'react';
import { render, screen, cleanup, fireEvent, act, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const GROUP_ID = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';

const api = vi.hoisted(() => ({ getGroupSuggestions: vi.fn() }));
const log = vi.hoisted(() => ({ error: vi.fn(), warn: vi.fn(), info: vi.fn() }));
// Counts renders of the always-constructed modal tree — see the finger-up blast-radius pin.
const counts = vi.hoisted(() => ({ browseModal: 0 }));

vi.mock('@/lib/logger', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/logger')>();
  return { ...actual, logger: log };
});

vi.mock('@/lib/api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/api')>();
  return {
    ...actual,
    suggestionsAPI: { ...actual.suggestionsAPI, getGroupSuggestions: api.getGroupSuggestions },
  };
});

vi.mock('@/app/components/BrowseMoreModal', () => {
  const BrowseMoreModalRenderCounter = () => {
    counts.browseModal += 1;
    return null;
  };
  return { default: BrowseMoreModalRenderCounter };
});

import { ApiError } from '@/lib/api';
import { BUSY_HELD_CLASSES, BUSY_SPINNER_CLASSES } from '@/components/ui/Button';
import { SPINNER_DELAY_MS } from '@/components/ui/useDelayedSpinner';
import {
  __resetPaintGestureActiveStore,
  setPaintGestureActive,
} from './heatmap/paintGestureActiveStore';
import QuickSuggestionsDefault from './QuickSuggestions';

type QuickSuggestionsProps = {
  groupId?: string | null;
  playerCount?: number;
  duration?: number | null;
  onSelectGame?: (game: { id: string; name: string }) => void;
  eventId?: string | null;
  // The D4 ruling deleted the role gate; this prop is dead to the component and is passed by
  // ONE pin below purely to prove that passing it changes nothing.
  userRole?: string | null;
};
const QuickSuggestions = QuickSuggestionsDefault as unknown as React.ComponentType<QuickSuggestionsProps>;

const GAMES = [
  {
    id: 'g-1',
    name: 'Catan',
    thumbnail_url: 'https://cf.geekdo-images.example/catan.jpg',
    min_players: 3,
    max_players: 4,
  },
];

const slot = () => screen.getByTestId('quick-suggestions-slot');
const placeholder = () => screen.queryByTestId('quick-suggestions-placeholder');
const emptyBox = () => screen.queryByTestId('quick-suggestions-empty');
const failedBox = () => screen.queryByTestId('quick-suggestions-failed');

// Copy row H4 (D-30), shipped with the straight apostrophe (D-32 R8). The empty hint is the
// sentence D-28 retires from the failure path: it states something the app does not know.
const H4_FAILED_LINE = "We couldn't load suggestions.";
const EMPTY_HINT = 'Add games to your collection to enable suggestions';
const failure = () => new ApiError('boom', 'unknown', 500, {});

// A promise a test settles by hand — the only way to observe an in-flight fetch.
function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function renderSuggestions(props: QuickSuggestionsProps = {}) {
  return render(
    <QuickSuggestions
      groupId={GROUP_ID}
      playerCount={4}
      duration={120}
      onSelectGame={vi.fn()}
      {...props}
    />
  );
}

// Run out the component's 500ms debounce inside `act`, so the fetch actually starts.
async function runDebounce() {
  await act(async () => {
    vi.advanceTimersByTime(500);
  });
}

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  vi.clearAllMocks();
  counts.browseModal = 0;
  __resetPaintGestureActiveStore();
  // mockReset, not only clearAllMocks: clearing keeps any UNCONSUMED once-queue, so an arm that
  // fails before its second fetch would leak that queued value into the next arm (88.6.1-14).
  api.getGroupSuggestions.mockReset();
  api.getGroupSuggestions.mockResolvedValue({ suggestions: [] });
});

afterEach(() => {
  cleanup();
  __resetPaintGestureActiveStore();
  vi.useRealTimers();
});

// ---------------------------------------------------------------------------
// The ruled one-slot design (D4).
// ---------------------------------------------------------------------------
describe('QuickSuggestions — ONE slot, for every member (owner ruling D4, 2026-09-14)', () => {
  it('is present on the FIRST commit with `userRole` still null — the magic-link auto-open path', () => {
    // `userRole` is `useState(null)` in all three mounters and is only set from an async members
    // fetch, while `groupPlanning/page.js` AUTO-OPENS the modal at mount on the magic-link path.
    // A role-gated render was ABSENT at commit 1 there. The slot no longer needs the role.
    renderSuggestions({ groupId: null, playerCount: 0, userRole: null });
    expect(slot()).toBeInTheDocument();
  });

  it('never returns null — there is no branch that renders nothing while the modal is open', async () => {
    // Three commits walking all three contents; the component renders a slot at every one.
    const gate = deferred<{ suggestions: typeof GAMES }>();
    api.getGroupSuggestions.mockReturnValue(gate.promise);
    const { rerender } = renderSuggestions({ playerCount: 0 }); // invalid params: settled, empty
    expect(emptyBox()).toBeInTheDocument();

    rerender(
      <QuickSuggestions groupId={GROUP_ID} playerCount={4} duration={120} onSelectGame={vi.fn()} />
    );
    await runDebounce();
    expect(placeholder()).toBeInTheDocument(); // in flight

    await act(async () => {
      gate.resolve({ suggestions: GAMES });
    });
    expect(screen.getByRole('button', { name: /Catan/ })).toBeInTheDocument(); // chips
  });

  it('the SAME container instance carries all three contents, and nothing above it remounts', async () => {
    // THE CONSTANT-HEIGHT INVARIANT, ASSERTED STRUCTURALLY. jsdom evaluates no layout, so this is
    // the honest form of it: one element is the single height source and the contents swap
    // INSIDE it. If a future edit returns a different subtree per outcome, this identity check
    // reds — which is exactly the collapse the ruling removed.
    const gate = deferred<{ suggestions: typeof GAMES }>();
    api.getGroupSuggestions.mockReturnValue(gate.promise);
    const { rerender } = renderSuggestions({ playerCount: 0 });

    const container = slot();
    const heading = screen.getByText('Suggestions');
    expect(emptyBox()).toBeInTheDocument();

    rerender(
      <QuickSuggestions groupId={GROUP_ID} playerCount={4} duration={120} onSelectGame={vi.fn()} />
    );
    await runDebounce();
    expect(slot()).toBe(container);
    expect(placeholder()).toBeInTheDocument();

    await act(async () => {
      gate.resolve({ suggestions: GAMES });
    });
    expect(slot()).toBe(container);
    expect(screen.getByText('Suggestions')).toBe(heading);
  });

  it('renders IDENTICALLY for a member and for an owner/admin given the same data', async () => {
    // What replaces the deleted role gate. The two polarities the old gate had are now one.
    api.getGroupSuggestions.mockResolvedValue({ suggestions: [] });
    const asMember = renderSuggestions({ userRole: 'member' });
    await runDebounce();
    const memberHtml = asMember.container.innerHTML;
    cleanup();

    const asOwner = renderSuggestions({ userRole: 'owner' });
    await runDebounce();
    expect(asOwner.container.innerHTML).toBe(memberHtml);
  });

  it('the settled-empty content is the dotted hint box, carrying the ruled copy', async () => {
    renderSuggestions();
    await runDebounce();

    const box = emptyBox() as HTMLElement;
    expect(box).toBeInTheDocument();
    expect(box.className).toContain('border-dashed');
    expect(
      screen.getByText('Add games to your collection to enable suggestions')
    ).toBeInTheDocument();
  });
});

// ---------------------------------------------------------------------------
// The in-flight bar: an ACTUAL fetch, never `!loaded`.
// ---------------------------------------------------------------------------
describe('QuickSuggestions — the in-flight bar tracks a REAL fetch, in both polarities', () => {
  it('a commit with a fetch IN FLIGHT shows the bar', async () => {
    const gate = deferred<{ suggestions: never[] }>();
    api.getGroupSuggestions.mockReturnValue(gate.promise);
    renderSuggestions();
    await runDebounce();

    expect(placeholder()).toBeInTheDocument();
    expect(emptyBox()).not.toBeInTheDocument();

    await act(async () => {
      gate.resolve({ suggestions: [] });
    });
    expect(placeholder()).not.toBeInTheDocument();
  });

  it('a commit with NO fetch possible shows the hint box, not the bar', () => {
    // THE `!loaded` REGRESSION PIN. The gate this replaces latched `true` synchronously at the
    // production mount — `participantCount` is 0 at the modal's fresh mount — so a bar keyed on
    // it painted where no settle was pending. This fixture IS that mount: invalid params, no
    // fetch, no bar.
    renderSuggestions({ playerCount: 0 });
    expect(placeholder()).not.toBeInTheDocument();
    expect(emptyBox()).toBeInTheDocument();
    expect(api.getGroupSuggestions).not.toHaveBeenCalled();
  });

  it('the bar is aria-hidden and the hint box is NOT', async () => {
    const gate = deferred<{ suggestions: never[] }>();
    api.getGroupSuggestions.mockReturnValue(gate.promise);
    renderSuggestions();
    await runDebounce();
    expect(placeholder()).toHaveAttribute('aria-hidden', 'true');

    await act(async () => {
      gate.resolve({ suggestions: [] });
    });
    expect(emptyBox()).not.toHaveAttribute('aria-hidden');
  });
});

// ---------------------------------------------------------------------------
// The cancelled-generation staleness guard (D-18 (c)).
// ---------------------------------------------------------------------------
describe('QuickSuggestions — the cancelled-generation guard covers resolve, reject AND the bar', () => {
  it('a SUPERSEDED result is not applied; the current one is', async () => {
    const first = deferred<{ suggestions: typeof GAMES }>();
    const second = deferred<{ suggestions: typeof GAMES }>();
    api.getGroupSuggestions.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);

    const { rerender } = renderSuggestions({ playerCount: 4 });
    await runDebounce();

    // A dep change supersedes generation 1 and starts generation 2.
    rerender(
      <QuickSuggestions groupId={GROUP_ID} playerCount={5} duration={120} onSelectGame={vi.fn()} />
    );
    await runDebounce();

    // Generation 1 settles LAST — the arrival order that used to let it win.
    await act(async () => {
      first.resolve({ suggestions: [{ ...GAMES[0], id: 'stale', name: 'StaleGame' }] });
    });
    expect(screen.queryByText('StaleGame')).not.toBeInTheDocument();
    expect(placeholder()).toBeInTheDocument(); // the stale run did not clear the bar either

    await act(async () => {
      second.resolve({ suggestions: GAMES });
    });
    expect(screen.getByText('Catan')).toBeInTheDocument();
  });

  it('a SUPERSEDED failure neither empties the list nor reports', async () => {
    const first = deferred<never>();
    api.getGroupSuggestions
      .mockReturnValueOnce(first.promise)
      .mockResolvedValueOnce({ suggestions: GAMES });

    const { rerender } = renderSuggestions({ playerCount: 4 });
    await runDebounce();
    rerender(
      <QuickSuggestions groupId={GROUP_ID} playerCount={5} duration={120} onSelectGame={vi.fn()} />
    );
    await runDebounce();
    await waitFor(() => expect(screen.getByText('Catan')).toBeInTheDocument());

    await act(async () => {
      first.reject(new ApiError('gone', 'unknown', 500, { secret: 'group roster' }));
    });

    expect(screen.getByText('Catan')).toBeInTheDocument(); // not emptied by the stale rejection
    expect(log.error).not.toHaveBeenCalled(); // the guard is checked BEFORE the report
    // Q7 (88.6.1-14): a superseded failure does not show the failed line either.
    expect(screen.queryByTestId('quick-suggestions-failed')).toBeNull();
  });

  it('a SUPERSEDED failure never puts the failed line over a NEWER empty settle (88.6.1-14, Q7b)', async () => {
    // Q7 above cannot see a stale failed write on its own: the newer run there shows chips, and
    // chips outrank the failed kind. This arm is the one that can — the newer run settles EMPTY,
    // so a failed flag written by the stale run (outside the generation guard) would surface the
    // H4 line over a true empty settle.
    const first = deferred<never>();
    api.getGroupSuggestions
      .mockReturnValueOnce(first.promise)
      .mockResolvedValueOnce({ suggestions: [] });

    const { rerender } = renderSuggestions({ playerCount: 4 });
    await runDebounce();
    rerender(
      <QuickSuggestions groupId={GROUP_ID} playerCount={5} duration={120} onSelectGame={vi.fn()} />
    );
    await runDebounce();
    await waitFor(() => expect(emptyBox()).toBeInTheDocument());
    const settledEmpty = emptyBox();

    await act(async () => {
      first.reject(failure());
    });

    expect(emptyBox()).toBe(settledEmpty);
    expect(failedBox()).toBeNull();
    expect(log.error).not.toHaveBeenCalled();
  });
});

// ---------------------------------------------------------------------------
// The real-failure report (AC-16 (a), as amended by D7 arm A).
// ---------------------------------------------------------------------------
describe('QuickSuggestions — a REAL failure reports, and the slot says so (D-28)', () => {
  it('reports through logger.error and shows the H4 line, with no live region', async () => {
    // Q1 (88.6.1-14, D-28, copy row H4). Until this plan the slot rendered the empty-collection
    // hint on a failure — a sentence the app does not know to be true. The failed line reuses the
    // hint's box and stays SILENT to assistive technology: no role, no aria-live (the 88.6-39
    // rejected live region still holds — the deps re-fire on every form edit).
    api.getGroupSuggestions.mockRejectedValue(failure());
    renderSuggestions();
    await runDebounce();

    await waitFor(() => expect(log.error).toHaveBeenCalledTimes(1));
    const box = failedBox();
    expect(box).not.toBeNull();
    // 88.9 D13c: the box also holds the Try again link now, so the H4 line is read from its <p>.
    expect(box!.querySelector('p')!.textContent).toBe(H4_FAILED_LINE);
    expect(emptyBox()).toBeNull();
    expect(screen.queryByText(EMPTY_HINT)).toBeNull();
    expect(slot().querySelectorAll('[role="alert"], [role="status"], [aria-live]')).toHaveLength(0);
    expect(box).not.toHaveAttribute('aria-hidden');
  });

  it('the failed line reuses the hint box: same slot container, same element classes (Q2)', async () => {
    // D-28: no new look ships (the section-failure LOOK stays with Phase 88.9). Only the words and
    // the test id change, so the classes of the box and of its paragraph are captured from the
    // empty hint and compared exactly.
    const gate = deferred<never>();
    api.getGroupSuggestions.mockReturnValue(gate.promise);
    const { rerender } = renderSuggestions({ playerCount: 0 });
    const container = slot();
    const emptyClass = (emptyBox() as HTMLElement).className;
    const emptyParagraphClass = (emptyBox() as HTMLElement).querySelector('p')!.className;

    rerender(
      <QuickSuggestions groupId={GROUP_ID} playerCount={4} duration={120} onSelectGame={vi.fn()} />
    );
    await runDebounce();
    expect(placeholder()).toBeInTheDocument();

    await act(async () => {
      gate.reject(failure());
    });
    const box = failedBox();
    expect(box).not.toBeNull();
    expect(slot()).toBe(container);
    expect(box!.className).toBe(emptyClass);
    expect(box!.querySelector('p')!.className).toBe(emptyParagraphClass);
  });

  it('a later SUCCESS replaces the failed line with chips (Q3)', async () => {
    api.getGroupSuggestions
      .mockRejectedValueOnce(failure())
      .mockResolvedValueOnce({ suggestions: GAMES });
    const { rerender } = renderSuggestions();
    await runDebounce();
    await waitFor(() => expect(log.error).toHaveBeenCalledTimes(1));
    expect(failedBox()).not.toBeNull();

    rerender(
      <QuickSuggestions groupId={GROUP_ID} playerCount={4} duration={90} onSelectGame={vi.fn()} />
    );
    await runDebounce();
    await waitFor(() => expect(screen.getByText('Catan')).toBeInTheDocument());
    expect(failedBox()).toBeNull();
  });

  it('invalid params after a failure show the empty hint, not the failed line, and fetch nothing (Q4)', async () => {
    api.getGroupSuggestions.mockRejectedValue(failure());
    const { rerender } = renderSuggestions();
    await runDebounce();
    await waitFor(() => expect(log.error).toHaveBeenCalledTimes(1));
    expect(failedBox()).not.toBeNull();

    rerender(
      <QuickSuggestions groupId={GROUP_ID} playerCount={0} duration={120} onSelectGame={vi.fn()} />
    );
    expect(emptyBox()).toBeInTheDocument();
    expect(failedBox()).toBeNull();
    expect(api.getGroupSuggestions).toHaveBeenCalledTimes(1);
  });

  it('the PAYLOAD is a wrapped error carrying only the code and the status', async () => {
    // `logger.error(msg, err)` forwards whatever it is given, WHOLE, and `ApiError`'s fourth
    // constructor argument is the entire parsed response body. This pin is what keeps that body
    // out of Sentry — `sentry.scrub.js` is the second layer, not the first.
    const body = { details: { groupName: 'The Thursday Crew', members: ['alice@example.com'] } };
    api.getGroupSuggestions.mockRejectedValue(new ApiError('boom', 'rate_limited', 429, body));
    renderSuggestions();
    await runDebounce();

    await waitFor(() => expect(log.error).toHaveBeenCalledTimes(1));
    const [msg, reported] = log.error.mock.calls[0] as [string, Error & { details?: unknown }];
    expect(msg).toBe('QuickSuggestions: group suggestions fetch failed');
    expect(reported).toBeInstanceOf(Error);
    expect(reported).not.toBeInstanceOf(ApiError);
    expect(reported.name).toBe('QuickSuggestionsFetchError');
    expect(reported.message).toBe('group suggestions fetch failed (code=rate_limited, status=429)');
    expect(reported.details).toBeUndefined();
    // The body cannot be reconstructed from anything that was forwarded.
    expect(JSON.stringify(log.error.mock.calls)).not.toContain('Thursday Crew');
    expect(JSON.stringify(log.error.mock.calls)).not.toContain('alice@example.com');
  });

  it('is LATCHED — a failure across THREE consecutive dep changes reports exactly ONCE per key', async () => {
    // Without the latch a persistent failure files one Sentry event per debounced cycle, and the
    // effect deps re-fire on every create-event form edit — the first of which flushes a full
    // Session Replay.
    api.getGroupSuggestions.mockRejectedValue(new ApiError('boom', 'unknown', 500, {}));
    const { rerender } = renderSuggestions({ duration: 60 });
    await runDebounce();
    await waitFor(() => expect(log.error).toHaveBeenCalledTimes(1));

    for (const duration of [60, 60, 60]) {
      rerender(
        <QuickSuggestions
          groupId={GROUP_ID}
          playerCount={4}
          duration={duration}
          onSelectGame={vi.fn()}
        />
      );
      await runDebounce();
    }

    expect(log.error).toHaveBeenCalledTimes(1);
  });

  it('D13c (88.9): Try again re-runs the fetch', async () => {
    // 88.9 D13c (owner pick, 88.9-PICKS-B3.json item D13, 2026-11-06): the failed box carries a
    // Try again link right of the H4 line. Pressing it bumps retryKey and re-runs the fetch in
    // place: the line and the link stay until the retry settles, the report latch still files
    // nothing new for the same key, and the slot stays free of live regions. A PRESSED retry that
    // fails again is announced ONCE through a press-only polite region OUTSIDE the slot (the H4
    // sentence); automatic dep-change re-fires never write it. When a retry succeeds under focus,
    // focus moves to the slot's first control (the first chip).
    const sameParams = () => api.getGroupSuggestions.mock.calls.map((c) => JSON.stringify(c));
    api.getGroupSuggestions.mockRejectedValue(failure());
    const { rerender } = renderSuggestions();
    await runDebounce();
    await waitFor(() => expect(log.error).toHaveBeenCalledTimes(1));

    const box = failedBox() as HTMLElement;
    expect(box).not.toBeNull();
    expect(box.querySelector('p')!.textContent).toBe(H4_FAILED_LINE);
    expect(screen.queryByRole('button', { name: 'Try again' }), 'the Try again link renders').not.toBeNull();
    const retry = () => screen.getByRole('button', { name: 'Try again' });
    expect(box.contains(retry())).toBe(true);
    for (const cls of ['text-xs', 'font-bold', 'text-content-accent', 'underline', 'min-h-11']) {
      expect(retry().classList.contains(cls), `Try again carries ${cls}`).toBe(true);
    }
    // The press-only region sits OUTSIDE the slot, polite, and starts empty.
    const region = screen.getByRole('status');
    expect(slot().contains(region)).toBe(false);
    expect(region.textContent).toBe('');

    // (1) An automatic re-fire that rejects, with NO press: silent.
    rerender(
      <QuickSuggestions groupId={GROUP_ID} playerCount={4} duration={90} onSelectGame={vi.fn()} />
    );
    await runDebounce();
    await waitFor(() => expect(api.getGroupSuggestions).toHaveBeenCalledTimes(2));
    await act(async () => {
      await Promise.resolve();
    });
    expect(region.textContent).toBe('');
    // The latch files one report per distinct key: a second key, a second report; it stays there.
    await waitFor(() => expect(log.error).toHaveBeenCalledTimes(2));

    // (2) A PRESSED retry that rejects again: same params, no new report, line + link stay,
    //     announced once.
    fireEvent.click(retry());
    await runDebounce();
    await waitFor(() => expect(api.getGroupSuggestions).toHaveBeenCalledTimes(3));
    expect(sameParams()[2]).toBe(sameParams()[1]);
    await waitFor(() => expect(region.textContent).toBe(H4_FAILED_LINE));
    expect(log.error).toHaveBeenCalledTimes(2);
    expect(failedBox()).toBe(box);
    expect(box.querySelector('p')!.textContent).toBe(H4_FAILED_LINE);
    expect(box.contains(retry())).toBe(true);
    expect(slot().querySelectorAll('[role="alert"], [role="status"], [aria-live]')).toHaveLength(0);

    // (3) A press superseded by a dep change before its fetch runs: the press clears the region
    //     and the superseding (automatic) run's failure does not re-fill it.
    fireEvent.click(retry());
    expect(region.textContent).toBe('');
    rerender(
      <QuickSuggestions groupId={GROUP_ID} playerCount={4} duration={60} onSelectGame={vi.fn()} />
    );
    await runDebounce();
    await waitFor(() => expect(api.getGroupSuggestions).toHaveBeenCalledTimes(4));
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(region.textContent).toBe('');

    // (4) A pressed retry that RESOLVES, with the link focused: chips render and the first chip
    //     takes focus (the link it replaced had it).
    api.getGroupSuggestions.mockResolvedValue({ suggestions: GAMES });
    retry().focus();
    expect(document.activeElement).toBe(retry());
    fireEvent.click(retry());
    await runDebounce();
    await waitFor(() => expect(screen.getByText('Catan')).toBeInTheDocument());
    expect(failedBox()).toBeNull();
    const firstChip = slot().querySelector('button') as HTMLElement;
    expect(firstChip.textContent).toContain('Catan');
    expect(document.activeElement).toBe(firstChip);
  });

  it('A-20 (88.9-52): a pressed Try again shows busy and refuses a second press until the retry settles', async () => {
    // Review 88.9-52 A-20 (+A-29): the press used to change nothing on screen, and each further
    // press restarted the 500ms debounce. Rule 1 (88.9-46): the link keeps its label, takes
    // aria-disabled, the heard suffix and the delayed house Spinner; a press in flight is refused.
    api.getGroupSuggestions.mockRejectedValueOnce(failure());
    renderSuggestions();
    await runDebounce();
    await waitFor(() => expect(log.error).toHaveBeenCalledTimes(1));
    const link = () => failedBox()!.querySelector('button') as HTMLElement;
    expect(link()).toHaveAccessibleName('Try again');
    expect(link()).not.toHaveAttribute('aria-disabled');

    const gate = deferred<never>();
    api.getGroupSuggestions.mockReturnValue(gate.promise);
    fireEvent.click(link());
    expect(link()).toHaveAttribute('aria-disabled', 'true');
    expect(link()).toHaveAccessibleName('Try again, retrying');
    expect(link()).not.toHaveAttribute('disabled');

    // A second press 300ms in must NOT restart the debounce: the fetch starts 500ms after the FIRST.
    await act(async () => {
      vi.advanceTimersByTime(300);
    });
    fireEvent.click(link());
    await act(async () => {
      vi.advanceTimersByTime(200);
    });
    expect(api.getGroupSuggestions).toHaveBeenCalledTimes(2);
    // The delayed house Spinner is up by now (appear delay 200ms), inside the link.
    expect(link().querySelector('[data-slot="spinner"]')).not.toBeNull();

    // A press while the fetch is in the air starts no second fetch.
    fireEvent.click(link());
    await runDebounce();
    await runDebounce();
    expect(api.getGroupSuggestions).toHaveBeenCalledTimes(2);
    expect(link()).toHaveAttribute('aria-disabled', 'true');

    // The retry fails again: the link is live again, and the next press runs.
    await act(async () => {
      gate.reject(failure());
    });
    expect(link()).not.toHaveAttribute('aria-disabled');
    expect(link()).toHaveAccessibleName('Try again');
    api.getGroupSuggestions.mockResolvedValue({ suggestions: GAMES });
    fireEvent.click(link());
    await runDebounce();
    await waitFor(() => expect(screen.getByText('Catan')).toBeInTheDocument());
    expect(api.getGroupSuggestions).toHaveBeenCalledTimes(3);
  });

  it('A-20 (88.9-52, CI): the busy name is exactly Try again, retrying where the visually hidden suffix is its own box, before and after the Spinner shows', async () => {
    // CI on e2e2331: Chromium named the busy link "Try again , retrying" (a space before the
    // comma), so the exact-name locator in e2e/quick-suggestions-failed.spec.ts found nothing. The
    // suffix used to be a visually hidden span; that class is position: absolute, which makes the
    // span a block box, and the accessible-name computation puts a space round a non-inline child.
    // jsdom does not blockify an absolutely positioned box, so the stylesheet below states the
    // resulting display outright. The name is now an aria-label on the busy link, which no child
    // box (the suffix, the Spinner) can change.
    const style = document.createElement('style');
    style.textContent = '.sr-only { display: block; }';
    document.head.appendChild(style);
    try {
      api.getGroupSuggestions.mockRejectedValueOnce(failure());
      renderSuggestions();
      await runDebounce();
      await waitFor(() => expect(log.error).toHaveBeenCalledTimes(1));
      const link = () => failedBox()!.querySelector('button') as HTMLElement;
      const gate = deferred<never>();
      api.getGroupSuggestions.mockReturnValue(gate.promise);
      fireEvent.click(link());
      expect(link()).toHaveAccessibleName('Try again, retrying');
      // The visible label is unchanged (WCAG 2.5.3: the name starts with it).
      expect(link()).toHaveTextContent(/^Try again$/);
      await act(async () => {
        vi.advanceTimersByTime(500);
      });
      expect(link().querySelector('[data-slot="spinner"]')).not.toBeNull();
      expect(link()).toHaveAccessibleName('Try again, retrying');
      await act(async () => {
        gate.reject(failure());
      });
      expect(link()).toHaveAccessibleName('Try again');
      expect(link()).not.toHaveAttribute('aria-label');
    } finally {
      style.remove();
    }
  });

  it('A-20 (88.9-52): a dep change that supersedes a pressed retry still ends the busy state', async () => {
    api.getGroupSuggestions.mockRejectedValue(failure());
    const { rerender } = renderSuggestions();
    await runDebounce();
    await waitFor(() => expect(log.error).toHaveBeenCalledTimes(1));
    const link = () => failedBox()!.querySelector('button') as HTMLElement;
    fireEvent.click(link());
    expect(link()).toHaveAttribute('aria-disabled', 'true');
    // Invalid params: no fetch can settle, so the branch itself must end the busy state.
    rerender(
      <QuickSuggestions groupId={GROUP_ID} playerCount={0} duration={120} onSelectGame={vi.fn()} />
    );
    expect(emptyBox()).toBeInTheDocument();
    rerender(
      <QuickSuggestions groupId={GROUP_ID} playerCount={4} duration={120} onSelectGame={vi.fn()} />
    );
    await runDebounce();
    await waitFor(() => expect(failedBox()).not.toBeNull());
    expect(link()).not.toHaveAttribute('aria-disabled');
    fireEvent.click(link());
    expect(link()).toHaveAttribute('aria-disabled', 'true');
    // A valid dep change: the superseding run's own settle ends it.
    rerender(
      <QuickSuggestions groupId={GROUP_ID} playerCount={4} duration={60} onSelectGame={vi.fn()} />
    );
    await runDebounce();
    await waitFor(() => expect(link()).not.toHaveAttribute('aria-disabled'));
  });

  it('A-23 (88.9-52): a pressed retry that returns NOTHING says the empty hint once; an automatic one stays silent', async () => {
    // Review 88.9-52 A-23: the link unmounts, focus goes to the D13c floor (the dialog title), and
    // nothing said what happened. The existing empty hint is spoken through the press-only region.
    api.getGroupSuggestions.mockRejectedValueOnce(failure());
    renderSuggestions();
    await runDebounce();
    await waitFor(() => expect(log.error).toHaveBeenCalledTimes(1));
    const region = screen.getByRole('status');
    api.getGroupSuggestions.mockResolvedValue({ suggestions: [] });
    const link = failedBox()!.querySelector('button') as HTMLElement;
    link.focus();
    fireEvent.click(link);
    await runDebounce();
    await waitFor(() => expect(emptyBox()).not.toBeNull());
    expect(region.textContent).toBe(EMPTY_HINT);
    expect(emptyBox()!.querySelector('p')!.textContent).toBe(EMPTY_HINT);
    // Focus is where the D13c marker put it: no control in the slot, so the shared floor, never the box.
    expect(emptyBox()!.contains(document.activeElement)).toBe(false);
    expect(slot().querySelectorAll('[role="alert"], [role="status"], [aria-live]')).toHaveLength(0);

    // An automatic empty settle (a dep change after a failure) writes nothing.
    cleanup();
    api.getGroupSuggestions.mockReset();
    api.getGroupSuggestions.mockRejectedValueOnce(failure()).mockResolvedValue({ suggestions: [] });
    const second = renderSuggestions();
    await runDebounce();
    await waitFor(() => expect(failedBox()).not.toBeNull());
    second.rerender(
      <QuickSuggestions groupId={GROUP_ID} playerCount={4} duration={90} onSelectGame={vi.fn()} />
    );
    await runDebounce();
    await waitFor(() => expect(emptyBox()).not.toBeNull());
    expect(screen.getByRole('status').textContent).toBe('');
  });
});

// ---------------------------------------------------------------------------
// The first-settle rule (W030 / WR-302, D-09b).
// ---------------------------------------------------------------------------
// The effect sets the in-flight flag synchronously on every valid dep change, so before 88.6.1-14
// a settled slot flipped to the grey bar on every participant or duration change — the new-user
// empty case worst of all. After the FIRST settle the slot keeps its settled content until the
// next settle. Each arm asserts the settled node is the SAME node (not merely present) at the
// rerender, after the debounce, and after the re-fire settles.
describe('QuickSuggestions — the first-settle rule (W030, D-09b)', () => {
  it('a settled EMPTY slot keeps its hint box through a re-fire — no bar (Q5)', async () => {
    const { rerender } = renderSuggestions();
    await runDebounce();
    await waitFor(() => expect(emptyBox()).toBeInTheDocument());
    const settled = emptyBox();

    const refire = deferred<{ suggestions: never[] }>();
    api.getGroupSuggestions.mockReturnValue(refire.promise);
    rerender(
      <QuickSuggestions groupId={GROUP_ID} playerCount={4} duration={90} onSelectGame={vi.fn()} />
    );

    expect(placeholder()).toBeNull();
    expect(emptyBox()).toBe(settled);

    await runDebounce();
    expect(api.getGroupSuggestions).toHaveBeenCalledTimes(2);
    expect(placeholder()).toBeNull();
    expect(emptyBox()).toBe(settled);

    await act(async () => {
      refire.resolve({ suggestions: [] });
    });
    expect(emptyBox()).toBe(settled);
  });

  it('a settled FAILED slot keeps its failed line through a re-fire, then shows the new chips (Q6)', async () => {
    api.getGroupSuggestions.mockRejectedValueOnce(failure());
    const { rerender } = renderSuggestions();
    await runDebounce();
    await waitFor(() => expect(log.error).toHaveBeenCalledTimes(1));
    const settled = failedBox();
    expect(settled).not.toBeNull();

    const refire = deferred<{ suggestions: typeof GAMES }>();
    api.getGroupSuggestions.mockReturnValue(refire.promise);
    rerender(
      <QuickSuggestions groupId={GROUP_ID} playerCount={4} duration={90} onSelectGame={vi.fn()} />
    );

    expect(placeholder()).toBeNull();
    expect(failedBox()).toBe(settled);

    await runDebounce();
    expect(api.getGroupSuggestions).toHaveBeenCalledTimes(2);
    expect(placeholder()).toBeNull();
    expect(failedBox()).toBe(settled);

    await act(async () => {
      refire.resolve({ suggestions: GAMES });
    });
    expect(screen.getByText('Catan')).toBeInTheDocument();
    expect(failedBox()).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// The finger-up hold, and its blast radius.
// ---------------------------------------------------------------------------
describe('QuickSuggestions — the finger-up hold, asserted over RENDERED OUTPUT per commit', () => {
  it('a settle landing MID-GESTURE does not change the rendered content until finger-up', async () => {
    const gate = deferred<{ suggestions: typeof GAMES }>();
    api.getGroupSuggestions.mockReturnValue(gate.promise);
    renderSuggestions();
    await runDebounce();
    expect(placeholder()).toBeInTheDocument();

    act(() => setPaintGestureActive(true));
    await act(async () => {
      gate.resolve({ suggestions: GAMES });
    });

    // HELD: the grid must not move under the finger.
    expect(placeholder()).toBeInTheDocument();
    expect(screen.queryByText('Catan')).not.toBeInTheDocument();

    act(() => setPaintGestureActive(false));
    expect(screen.getByText('Catan')).toBeInTheDocument();
    expect(placeholder()).not.toBeInTheDocument();
  });

  it('a RE-FIRE landing mid-gesture is held too, not just the first settle', async () => {
    api.getGroupSuggestions.mockResolvedValueOnce({ suggestions: GAMES });
    const { rerender } = renderSuggestions({ duration: 60 });
    await runDebounce();
    await waitFor(() => expect(screen.getByText('Catan')).toBeInTheDocument());

    const refire = deferred<{ suggestions: typeof GAMES }>();
    api.getGroupSuggestions.mockReturnValue(refire.promise);
    act(() => setPaintGestureActive(true));
    rerender(
      <QuickSuggestions groupId={GROUP_ID} playerCount={4} duration={90} onSelectGame={vi.fn()} />
    );
    await runDebounce();
    await act(async () => {
      refire.resolve({ suggestions: [{ ...GAMES[0], id: 'g-2', name: 'Wingspan' }] });
    });

    expect(screen.getByText('Catan')).toBeInTheDocument();
    expect(screen.queryByText('Wingspan')).not.toBeInTheDocument();

    act(() => setPaintGestureActive(false));
    expect(screen.getByText('Wingspan')).toBeInTheDocument();
  });

  it('the closed BrowseMoreModal tree is NOT rebuilt across a full engage→exit cycle', async () => {
    // THE BLAST-RADIUS PIN. `BrowseMoreModal` has no closed-state short-circuit, so a render of
    // the OUTER component rebuilds its whole element tree — at finger-up, the frame the hold
    // exists to protect. Keeping the subscription in the inner slot-only component is what
    // contains it. The slot's OWN re-render on the exit edge is intended: that is the held
    // change landing.
    const gate = deferred<{ suggestions: typeof GAMES }>();
    api.getGroupSuggestions.mockReturnValue(gate.promise);
    renderSuggestions();
    await runDebounce();

    act(() => setPaintGestureActive(true));
    await act(async () => {
      gate.resolve({ suggestions: GAMES });
    });
    const modalRendersBeforeExit = counts.browseModal;

    act(() => setPaintGestureActive(false));

    expect(screen.getByText('Catan')).toBeInTheDocument(); // the held change DID land
    expect(counts.browseModal).toBe(modalRendersBeforeExit); // …and the modal tree did not rebuild
  });

  it('gesture ENGAGE re-renders nothing at all', async () => {
    api.getGroupSuggestions.mockResolvedValue({ suggestions: GAMES });
    renderSuggestions();
    await runDebounce();
    await waitFor(() => expect(screen.getByText('Catan')).toBeInTheDocument());
    const before = counts.browseModal;

    act(() => setPaintGestureActive(true));

    expect(counts.browseModal).toBe(before);
  });
});

// ---------------------------------------------------------------------------
// The thumbnail sink (T-88.6-111).
// ---------------------------------------------------------------------------
describe('QuickSuggestions — the BGG thumbnail is on SafeImage', () => {
  it('renders NO <img> for a `javascript:` or `data:` thumbnail', async () => {
    api.getGroupSuggestions.mockResolvedValue({
      suggestions: [
        { ...GAMES[0], id: 'js', name: 'JsGame', thumbnail_url: 'javascript:alert(1)' },
        { ...GAMES[0], id: 'data', name: 'DataGame', thumbnail_url: 'data:image/png;base64,AAAA' },
      ],
    });
    const { container } = renderSuggestions();
    await runDebounce();
    await waitFor(() => expect(screen.getByText('JsGame')).toBeInTheDocument());

    expect(container.querySelectorAll('img')).toHaveLength(0);
  });

  it('renders an <img> for an allowed https thumbnail', async () => {
    api.getGroupSuggestions.mockResolvedValue({ suggestions: GAMES });
    const { container } = renderSuggestions();
    await runDebounce();
    await waitFor(() => expect(screen.getByText('Catan')).toBeInTheDocument());

    expect(container.querySelectorAll('img')).toHaveLength(1);
  });

  it("the chip's accessible name is EXACTLY the game name plus the player count, in BOTH polarities", async () => {
    // EXACT-STRING, never `toContain`: a substring assertion passes on
    // "Image placeholder Catan3-4p", which is precisely the regression the `aria-hidden` wrapper
    // exists to prevent — `SafeImage`'s fallback labels itself "Image placeholder" when `alt` is
    // falsy, and `aria-hidden` passed as a PROP never reaches that branch.
    api.getGroupSuggestions.mockResolvedValue({ suggestions: GAMES });
    const withThumb = renderSuggestions();
    await runDebounce();
    await waitFor(() => expect(screen.getByText('Catan')).toBeInTheDocument());
    expect(withThumb.container.querySelector('button')).toHaveAccessibleName('Catan3-4p');
    cleanup();

    api.getGroupSuggestions.mockResolvedValue({
      suggestions: [{ ...GAMES[0], thumbnail_url: null }],
    });
    const withoutThumb = renderSuggestions();
    await runDebounce();
    await waitFor(() => expect(screen.getByText('Catan')).toBeInTheDocument());
    expect(withoutThumb.container.querySelector('button')).toHaveAccessibleName('Catan3-4p');
  });
});

// ---------------------------------------------------------------------------
// The 44px floor on both controls (round-3 #179).
// ---------------------------------------------------------------------------
describe('QuickSuggestions — both controls carry the 44px floor (UI-SPEC §3.5)', () => {
  it('the chip and "Browse more" both take min-h-11 with inline-flex', async () => {
    // SOURCE-LEVEL, not rendered geometry — jsdom has no layout. The rendered measurement at
    // 375px lives in the phone Playwright lane.
    api.getGroupSuggestions.mockResolvedValue({ suggestions: GAMES });
    renderSuggestions();
    await runDebounce();
    await waitFor(() => expect(screen.getByText('Catan')).toBeInTheDocument());

    const chip = screen.getByRole('button', { name: 'Catan3-4p' });
    expect(chip.className).toContain('min-h-11');
    expect(chip.className).toContain('inline-flex');

    const browse = screen.getByRole('button', { name: 'Browse more' });
    expect(browse.className).toContain('min-h-11');
    expect(browse.className).toContain('inline-flex');
    expect(browse.className).toContain('px-1');
    expect(browse.className).toContain('text-content-link');
  });

  it('a chip tap still reaches onSelectGame with the id and name', async () => {
    const onSelectGame = vi.fn();
    api.getGroupSuggestions.mockResolvedValue({ suggestions: GAMES });
    renderSuggestions({ onSelectGame });
    await runDebounce();
    await waitFor(() => expect(screen.getByText('Catan')).toBeInTheDocument());

    fireEvent.click(screen.getByRole('button', { name: 'Catan3-4p' }));

    expect(onSelectGame).toHaveBeenCalledWith({ id: 'g-1', name: 'Catan' });
  });
});

// ---------------------------------------------------------------------------
// Reduced motion (D-18 (d)).
// ---------------------------------------------------------------------------
describe('QuickSuggestions — the slot introduces NO animation', () => {
  it('neither the placeholder bar nor the hint box carries a transition or animation class', async () => {
    // `globals.css`'s reduced-motion contract CAPS transitions at 100ms rather than removing them,
    // so the only safe design is one that adds none. This pin is what keeps it that way.
    const gate = deferred<{ suggestions: never[] }>();
    api.getGroupSuggestions.mockReturnValue(gate.promise);
    renderSuggestions();
    await runDebounce();
    expect(placeholder()!.className).not.toMatch(/transition|animate|duration-/);

    await act(async () => {
      gate.resolve({ suggestions: [] });
    });
    expect(emptyBox()!.className).not.toMatch(/transition|animate|duration-/);
    expect(slot().className).not.toMatch(/transition|animate|duration-/);
  });
});

// Plan 88.6-63 (review round 2 #5 — REFUTED at planning, 2026-09-29). The review claimed the 500ms
// debounce is not cleared on unmount, having read the debounced effect's cleanup (which only bumps
// the generation) in isolation. A dedicated unmount-only effect DOES `clearTimeout(debounceRef…)`.
// Nothing was broken, so nothing is fixed here: this CONFIRM-ONLY pin guards the existing cleanup,
// and its red was demonstrated by MUTATION (that effect deleted -> red -> restored -> green).
describe('QuickSuggestions — the debounce is cancelled on unmount (review round 2 #5, confirm-only)', () => {
  it('unmount before the 500ms debounce fires cancels the fetch (review round 2 #5 — refuted; pinned)', async () => {
    // POSITIVE CONTROL FIRST, in the same test, so the negative below cannot pass vacuously: a
    // mounted component whose debounce runs out DOES fetch, exactly once.
    const mounted = renderSuggestions();
    await act(async () => {
      vi.advanceTimersByTime(600);
    });
    expect(api.getGroupSuggestions).toHaveBeenCalledTimes(1);
    mounted.unmount();

    api.getGroupSuggestions.mockClear();
    const early = renderSuggestions();
    await act(async () => {
      vi.advanceTimersByTime(100);
    });
    early.unmount();
    await act(async () => {
      vi.advanceTimersByTime(600);
    });
    expect(api.getGroupSuggestions).not.toHaveBeenCalled();
  });
});

// 88.9-52 R4 D1 (owner 2026-11-18: keep the chips, remove the cap). The chip's game name was cut at
// 120px with an ellipsis. It now shows in full on one line inside its chip (the chip row already
// scrolls sideways inside itself); only a name wider than the row itself wraps, inside its chip,
// by whole words. The chip keeps its 44px floor, and the slot's floor is still that one token, so a
// wrapped name makes the row taller rather than being cut. jsdom lays nothing out: class pins.
// The marker is at src/app/components/QuickSuggestions.js ("DECISION Phase 88.9-52 (R4 D1, owner 2026-11-18)").
describe('R4 D1 (88.9-52) — a quick-suggestion chip shows the whole game name', () => {
  it('R4 D1 (88.9-52): the name carries no width cap and no cut; the chip is capped at the row so only a name wider than the row wraps, and the 44px floor and the scrolling row are kept', async () => {
    const LONG = 'Twilight Imperium: Fourth Edition Prophecy of Kings';
    api.getGroupSuggestions.mockResolvedValue({ suggestions: [{ ...GAMES[0], id: 'g-long', name: LONG }, ...GAMES] });
    renderSuggestions();
    await runDebounce();
    const name = await waitFor(() => screen.getByText(LONG));
    const tokens = (el: Element) => (el.getAttribute('class') ?? '').split(/\s+/).filter(Boolean);
    // The whole name is in the page, uncut: no truncate, no max width, no clamp of any kind.
    expect(name.textContent).toBe(LONG);
    // AMENDED 89.6-18 (chips): max-w-full is allowed, the chip's own width (the name wraps inside it), never a fixed cap.
    expect(tokens(name).filter((t) => t === 'truncate' || (t.startsWith('max-w-') && t !== 'max-w-full') || t.startsWith('line-clamp') || t === 'overflow-hidden' || t === 'text-ellipsis')).toEqual([]);
    // AMENDED 89.6-18 (chips): the name's floor is its longest word (min-w-0 gone), capped at the
    // chip by max-w-full; still no cut of any kind (no truncate, no clamp, no overflow clip).
    expect(tokens(name)).toEqual(['text-sm', 'text-content-primary', 'flex-1', 'max-w-full', 'wrap-break-word']);
    // The chip: its 44px floor, never shrunk by the row, never wider than the row.
    const chip = name.closest('button') as HTMLElement;
    expect(tokens(chip)).toEqual(expect.arrayContaining(['inline-flex', 'items-center', 'min-h-11', 'shrink-0', 'max-w-full']));
    expect(tokens(chip)).not.toContain('whitespace-nowrap');
    // The row still scrolls sideways inside itself and does not wrap its chips.
    const row = chip.parentElement as HTMLElement;
    expect(tokens(row)).toEqual(expect.arrayContaining(['flex', 'overflow-x-auto', 'flex-nowrap', 'flex-1', 'min-w-0']));
    // The slot's floor is still the chip's own token, with no height cap that would cut a wrapped name.
    // AMENDED 89.6-18 (A-held): the floor is two rows of that token plus the row gap and the foot (a
    // calc on the spacing token, pinned whole in the A-held block below); still a floor, never a cap.
    const slot = screen.getByTestId('quick-suggestions-slot');
    expect(tokens(slot).filter((t) => t.startsWith('min-h-'))).toEqual(['min-h-[calc(--spacing(11)*2+--spacing(2)+--spacing(1))]']);
    expect(tokens(slot).filter((t) => /^(h|max-h)-/.test(t))).toEqual([]);
    expect(tokens(row).filter((t) => /^(h|max-h)-/.test(t) || t === 'overflow-y-hidden' || t === 'overflow-hidden')).toEqual([]);
    // Every chip, not just the long one.
    for (const game of GAMES) {
      const other = screen.getByText(game.name);
      expect(tokens(other)).not.toContain('truncate');
      expect(tokens(other).some((t) => t.startsWith('max-w-') && t !== 'max-w-full')).toBe(false);
    }
  });
});

// 89.6-18 (register R5-03, the D1 ruling "the game name shows IN FULL", GR and HR-5): below the
// 12rem dialog switch the slot and the strip wrap, the strip takes the whole row, each chip wraps
// as a whole item and drops its picture (the name is its text twin), and the name's longest word is
// its floor, capped at the chip. Every variant is dialog-named, so the normal-text classes are
// unchanged and the strip still scrolls inside itself at ordinary sizes. jsdom lays nothing out:
// class pins. The marker is at src/app/components/QuickSuggestions.js ("DECISION Phase 89.6-18 (chips)").
// AMENDED 89.6-18 (A-held, owner ruling 2026-11-26): the slot's wrap and the strip's full row are
// no longer dialog-named, they hold at every size (Browse more always has a line of its own); the
// strip's own wrap, its visible overflow, the chip's wrap and the picture drop are as described.
describe('R5-03 (89.6-18) — the chips wrap whole below the dialog switch', () => {
  it('R5-03 (89.6-18): below the 12rem dialog switch the slot and strip wrap, the strip takes the row, the chip wraps and drops its picture; normal-text classes unchanged', async () => {
    api.getGroupSuggestions.mockResolvedValue({ suggestions: GAMES.map((game) => ({ ...game, thumbnail_url: 'https://example.test/pic.png' })) });
    renderSuggestions();
    await runDebounce();
    const name = await waitFor(() => screen.getByText(GAMES[0].name));
    const tokens = (el: Element) => (el.getAttribute('class') ?? '').split(/\s+/).filter(Boolean);
    const slot = screen.getByTestId('quick-suggestions-slot');
    const chip = name.closest('button') as HTMLElement;
    const strip = chip.parentElement as HTMLElement;
    const picture = chip.firstElementChild as HTMLElement;
    // AMENDED 89.6-18 (A-held): the slot's wrap and the strip's full row are at every size now (owner
    // ruling 2026-11-26, the A-held block below); the strip's own wrap and its visible overflow stay
    // dialog-named.
    expect(tokens(slot)).toContain('flex-wrap');
    expect(tokens(strip)).toEqual(expect.arrayContaining(['basis-full', '@max-[12rem]/dialog:flex-wrap', '@max-[12rem]/dialog:overflow-visible']));
    // The chip wraps its parts at every size (CI run 45778715095: 768 / 200%, above the switch).
    expect(tokens(chip)).toContain('flex-wrap');
    expect(picture).toHaveAttribute('aria-hidden', 'true');
    expect(tokens(picture)).toContain('@max-[12rem]/dialog:hidden');
    expect(picture.querySelector('img')).toHaveAttribute('loading', 'lazy');
    // The name's floor is its longest word (no min-w-0), capped at the chip, grown from a zero basis.
    expect(tokens(name)).toEqual(expect.arrayContaining(['flex-1', 'max-w-full']));
    expect(tokens(name)).not.toContain('min-w-0');
    // Normal text unchanged: the strip still scrolls inside itself, and Browse more keeps its classes.
    expect(tokens(strip)).toEqual(expect.arrayContaining(['overflow-x-auto', 'flex-nowrap', 'flex-1', 'min-w-0']));
    const browseMore = screen.getByRole('button', { name: 'Browse more' });
    expect(tokens(browseMore)).toEqual(expect.arrayContaining(['whitespace-nowrap', 'shrink-0', 'px-1', 'min-h-11']));
  });
});

// 89.6-18 A-held (owner ruling 2026-11-26, shown the trade against his own D-18 first): Browse more
// sits on a line of its own at EVERY size, and the row is the same two-line height in every state
// (chips, the in-flight bar, the empty hint, the failed line), so nothing moves when suggestions
// load. The slot's floor is DERIVED from the chip's own floor token: two min-h-11 rows, the row
// gap (gap-2) and the foot (pb-1); no px height is written down. In the three states without chips
// the content sits on a first row of that same token and the second line is empty. jsdom lays
// nothing out: class pins. The rendered heights (identical in the four states at 375 and 320) are
// read in e2e/quick-suggestions-failed.spec.ts.
// The marker is at src/app/components/QuickSuggestions.js ("AMENDED Phase 89.6-18 (A-held)").
describe('A-held (89.6-18) — the suggestions row is two lines tall in every state', () => {
  const tokens = (el: Element) => (el.getAttribute('class') ?? '').split(/\s+/).filter(Boolean);
  // Two rows of the chip's floor token (11), the row gap (2), the foot (1): the terms the slot carries.
  const SLOT_FLOOR = 'min-h-[calc(--spacing(11)*2+--spacing(2)+--spacing(1))]';
  type SlotState = 'pending' | 'chips' | 'empty' | 'failed';

  async function reach(state: SlotState) {
    if (state === 'pending') api.getGroupSuggestions.mockReturnValue(deferred<never>().promise);
    if (state === 'chips') api.getGroupSuggestions.mockResolvedValue({ suggestions: GAMES });
    if (state === 'empty') api.getGroupSuggestions.mockResolvedValue({ suggestions: [] });
    if (state === 'failed') api.getGroupSuggestions.mockRejectedValue(failure());
    renderSuggestions();
    await runDebounce();
    if (state === 'pending') await waitFor(() => expect(placeholder()).toBeInTheDocument());
    if (state === 'chips') await waitFor(() => expect(screen.getByText('Catan')).toBeInTheDocument());
    if (state === 'empty') await waitFor(() => expect(emptyBox()).toBeInTheDocument());
    if (state === 'failed') await waitFor(() => expect(failedBox()).not.toBeNull());
  }

  it('A-held (89.6-18): the slot holds its two-row minimum in all four states, and the content without chips sits on a first row of the chip floor', async () => {
    for (const state of ['pending', 'chips', 'empty', 'failed'] as const) {
      await reach(state);
      const held = tokens(slot());
      // The held height: the derived floor, with the two terms it is derived from on the same element.
      expect(held, state).toEqual(expect.arrayContaining(['flex', 'flex-wrap', 'content-start', 'gap-2', 'pb-1', SLOT_FLOOR]));
      // The one-row floor is gone from the slot itself, and nothing caps or fixes its height.
      expect(held, state).not.toContain('min-h-11');
      expect(held.filter((t) => /^(h|max-h)-/.test(t)), state).toEqual([]);
      // At every size: the wrap is no longer dialog-named.
      expect(held, state).not.toContain('@max-[12rem]/dialog:flex-wrap');

      // The first row is one row of the chip's floor token in every state.
      if (state === 'pending') {
        const row = placeholder()!.parentElement as HTMLElement;
        expect(row.parentElement).toBe(slot());
        expect(row).toHaveAttribute('aria-hidden', 'true');
        expect(tokens(row)).toEqual(expect.arrayContaining(['flex', 'items-center', 'flex-1', 'min-w-0', 'min-h-11']));
        expect(tokens(placeholder()!)).toEqual(expect.arrayContaining(['flex-1', 'min-w-0', 'h-6']));
      }
      if (state === 'chips') {
        const chip = screen.getByRole('button', { name: 'Catan3-4p' });
        expect(chip.parentElement!.parentElement).toBe(slot());
        expect(tokens(chip)).toContain('min-h-11');
      }
      if (state === 'empty' || state === 'failed') {
        const box = (state === 'empty' ? emptyBox() : failedBox()) as HTMLElement;
        expect(box.parentElement).toBe(slot());
        expect(tokens(box), state).toEqual(expect.arrayContaining(['flex-1', 'min-w-0', 'min-h-11']));
      }
      cleanup();
    }
  });

  it('A-held (89.6-18): with chips, Browse more is on its own line at every size and the strip takes the full row', async () => {
    await reach('chips');
    const chip = screen.getByRole('button', { name: 'Catan3-4p' });
    const strip = chip.parentElement as HTMLElement;
    const browseMore = screen.getByRole('button', { name: 'Browse more' });
    // The slot wraps and the strip's basis is the whole row, so the next item starts a new line.
    expect(tokens(slot())).toContain('flex-wrap');
    expect(strip.parentElement).toBe(slot());
    expect(tokens(strip)).toContain('basis-full');
    expect(tokens(strip)).not.toContain('@max-[12rem]/dialog:basis-full');
    // Browse more is the strip's next sibling in the slot, never inside the strip.
    expect(browseMore.parentElement).toBe(slot());
    expect(strip.nextElementSibling).toBe(browseMore);
    expect(strip.contains(browseMore)).toBe(false);
    expect(tokens(browseMore)).toEqual(expect.arrayContaining(['shrink-0', 'min-h-11', 'inline-flex', 'items-center']));
    // The strip is otherwise as the D1 ruling built it: it scrolls inside itself at ordinary sizes
    // and wraps its chips below the 12rem dialog switch.
    expect(tokens(strip)).toEqual(expect.arrayContaining(['flex-1', 'min-w-0', 'overflow-x-auto', 'flex-nowrap', '@max-[12rem]/dialog:flex-wrap', '@max-[12rem]/dialog:overflow-visible']));
  });
});

// Phase 89.6-47, S4w-raw (owner pick S4-c, 2026-11-23: Same width, spinner only). The Try again link
// is a raw button that reads the delay hook at its component top and adopts the shared Button's held
// classes while its spinner shows. jsdom has no layout: classes, DOM shape and name are pinned here.
describe('S4w-raw (89.6-47): Try again holds its size while retrying', () => {
  it('S4w-raw (89.6-47): Try again keeps its resting class before the delay; once the spinner shows it carries the held classes, the spinner is a direct child and the name still says retrying', async () => {
    const tokens = (el: Element) => (el.getAttribute('class') ?? '').split(/\s+/).filter(Boolean);
    api.getGroupSuggestions.mockRejectedValueOnce(failure());
    renderSuggestions();
    await runDebounce();
    await waitFor(() => expect(log.error).toHaveBeenCalledTimes(1));
    const link = failedBox()!.querySelector('button') as HTMLElement;
    const restClass = link.className;
    for (const token of BUSY_HELD_CLASSES.split(' ')) expect(tokens(link), `at rest the link carries ${token}`).not.toContain(token);
    const word = Array.from(link.children).find((child) => child.textContent === 'Try again');
    expect(word, 'the words sit in an element child (a bare text node cannot be made transparent)').toBeTruthy();

    const gate = deferred<never>();
    api.getGroupSuggestions.mockReturnValue(gate.promise);
    fireEvent.click(link);
    expect(link).toHaveAccessibleName('Try again, retrying');
    await act(async () => {
      vi.advanceTimersByTime(SPINNER_DELAY_MS - 50);
    });
    if (link.querySelectorAll('[data-slot="spinner"]').length === 0) {
      expect(link.className, 'before the spinner shows the class string is the resting one').toBe(restClass);
    }

    await act(async () => {
      vi.advanceTimersByTime(100);
    });
    await waitFor(() => expect(link.querySelectorAll('[data-slot="spinner"]')).toHaveLength(1));
    for (const token of BUSY_HELD_CLASSES.split(' ')) expect(tokens(link), `while the spinner shows the link carries ${token}`).toContain(token);
    for (const token of restClass.split(/\s+/).filter(Boolean)) expect(tokens(link), `the resting token ${token} stays`).toContain(token);
    const spinners = Array.from(link.children).filter((child) => child.getAttribute('data-slot') === 'spinner');
    expect(spinners, 'one spinner, a direct child of the link').toHaveLength(1);
    for (const token of BUSY_SPINNER_CLASSES.split(' ')) expect(tokens(spinners[0]), `the spinner carries ${token}`).toContain(token);
    expect(link).toHaveAccessibleName('Try again, retrying');
    expect(failedBox()!.querySelector('button'), 'the same DOM node as at rest').toBe(link);
    expect(Array.from(link.children).find((child) => child.textContent === 'Try again'), 'the words are still in the DOM').toBe(word);

    // The retry's own fetch starts after the 500ms debounce; then it fails again and the link is live.
    await runDebounce();
    expect(api.getGroupSuggestions).toHaveBeenCalledTimes(2);
    await act(async () => {
      gate.reject(failure());
    });
    expect(link).toHaveAccessibleName('Try again');
  });
});
