// Axe audit for BrowseMoreModal after its migration onto the shared <Modal>
// primitive at size="lg" (PRIM-02). BrowseMoreModal is the wide (max-w-4xl)
// modal with a sticky filter/sort toolbar pinned over a scrollable suggestion
// grid. This pins the migrated modal to the Radix a11y contract: role=dialog +
// zero axe violations rendered open.
//
// Line comments only in this file: a block comment holding a backtick or a closing token makes
// vitest collect ZERO tests here while reporting green (FE-TESTING-CONVENTIONS CF-9).
import * as React from 'react';
import { act, render, screen, cleanup, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { axe } from 'vitest-axe';
import * as Sentry from '@sentry/nextjs';
import BrowseMoreModal from './BrowseMoreModal';
import { ApiError } from '../../lib/api';
import { getFetchErrorMessage } from '../../components/ui/useFetchErrorState';
import { expectFocusRing, expectRingGround } from '@/test-utils/focusRingAssert';

// suggestionsAPI fires on open; by default it resolves to an empty result so the modal settles
// into its (library-empty) state without touching network. Plan 88.6.1-32: the two functions are
// HOISTED handles so each arm can hold, resolve or reject an individual request.
//
// Plan 88.6-32: `importOriginal` + spread, NOT the full-replacement factory this used to be.
// The component's error branch now calls `getFetchErrorMessage`, which derives its code via
// `error instanceof ApiError` (`useFetchErrorState.ts:116`) — and a full replacement DELETES
// `ApiError` from the module, so that check would throw or silently never match. The same
// idiom, and the same reason, as `friends/page.backendDown.test.tsx`.
const api = vi.hoisted(() => ({
  getGroupSuggestions: vi.fn(),
  getEventSuggestions: vi.fn(),
}));
vi.mock('../../lib/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../lib/api')>()),
  suggestionsAPI: api,
}));

// Plan 88.6.1-32 (W006): the failed-fetch capture, counted per failure episode (the
// FeedbackForm.test.tsx idiom).
vi.mock('@sentry/nextjs', () => ({ captureException: vi.fn() }));

beforeEach(() => {
  vi.mocked(Sentry.captureException).mockClear();
  api.getGroupSuggestions.mockReset();
  api.getEventSuggestions.mockReset();
  api.getGroupSuggestions.mockResolvedValue({ suggestions: [] });
  api.getEventSuggestions.mockResolvedValue({ suggestions: [] });
});

afterEach(cleanup);

const baseProps = {
  open: true,
  onClose: vi.fn(),
  groupId: 'group-1',
  defaultPlayerCount: 4,
  onSelectGame: vi.fn(),
};

describe('BrowseMoreModal (migrated onto <Modal size="lg">)', () => {
  it('renders as role=dialog when open', async () => {
    render(<BrowseMoreModal {...baseProps} />);
    expect(await screen.findByRole('dialog')).toBeInTheDocument();
  });

  it('passes an axe audit with no violations', async () => {
    render(<BrowseMoreModal {...baseProps} />);
    const dialog = await screen.findByRole('dialog');
    // Let the open-fetch resolve so the empty state (not the loading text) is
    // what axe audits.
    await waitFor(() =>
      expect(
        screen.getByText(/add games to your collection/i)
      ).toBeInTheDocument()
    );
    expect(await axe(dialog)).toHaveNoViolations();
  });

  // Plan 88.6-32 (R2). The library-empty CTA migrated from
  // `<Link className="btn btn-primary …">` to `<Button asChild variant="primary"><Link …>`.
  // WITHOUT `asChild` (`Button.tsx:113`) `Button` renders a real `<button>` and this CTA
  // silently stops navigating — and the two assertions that already existed here matched its
  // TEXT only, so both would have stayed green on exactly that regression. Role + href is the
  // pair that catches it: `role=link` dies if the element becomes a `<button>`, and `href`
  // dies if `asChild` is present but the `<Link>`'s props are dropped.
  it('keeps the library-empty CTA a real link to /userProfile (asChild, not a dead button)', async () => {
    render(<BrowseMoreModal {...baseProps} />);
    await screen.findByRole('dialog');
    const cta = await screen.findByRole('link', {
      name: /add games to your collection/i,
    });
    expect(cta).toHaveAttribute('href', '/userProfile');
    // The `.btn` class is gone and the primitive's own base is on the element — the migration
    // must not leave both expressions of the same styling behind.
    expect(cta).toHaveClass('btn');
    expect(cta.className).not.toMatch(/\binline-block\b/);
    // Nothing named this way is a <button>: queryByRole('button', …) must find nothing.
    expect(
      screen.queryByRole('button', { name: /add games to your collection/i })
    ).toBeNull();
  });

  // Plan 88.6-32 (D-10 / AC-10). The two 32x32 player-count steppers are the phase's ONLY
  // permanent `.btn` exemption: they stay raw `.btn btn-compact` rather than becoming
  // `<Button>`. Plan 88.9-44 (owner pick B7a, 88.9-PICKS-B1.json, 2026-11-04) moved their focus
  // ring from plan 05's ARM A INSET form to the house OFFSET form on the CARD halo
  // (ring-offset-2 + ring-offset-surface-card: the toolbar paints bg-card, so the halo is the
  // ground under the ring); the owner accepted the 4px reach into the row gap with the picture in
  // front of him. Pinned so a later "consistency" sweep cannot migrate them or swap the ring form
  // back without reading the markers at the site.
  // AMENDED Phase 88.9-52 (R4 C2, accessibility once-over A3, owner 2026-11-18): the SIZE half
  // is superseded. Both steppers are 44x44 squares (w-11 h-11) and no longer wear the
  // btn-compact opt-out, which is retired; they are still raw .btn (not a Button) and the ring
  // half above is unchanged. 32x32 was REJECTED (two small targets 4px apart).
  // AMENDED Phase 89.6-18 (O-M4 Fixed+): the 44x44 square is now the house held icon box (a
  // padding-0 44px minimum that does not double at 200% text), not a rem width and height pair;
  // the minus, the box and the plus share a keep-together unit inside the wrapping group.
  it('R4 C2: both player-count steppers are raw .btn 44x44 squares with no btn-compact opt-out, and keep the house OFFSET focus ring on the card halo (88.9 B7a)', async () => {
    render(<BrowseMoreModal {...baseProps} />);
    await screen.findByRole('dialog');
    for (const name of [/decrease player count/i, /increase player count/i]) {
      const stepper = screen.getByRole('button', { name });
      expect(stepper).toHaveClass('btn');
      expect(stepper).toHaveClass('btn-secondary');
      expect(stepper).not.toHaveClass('btn-compact');
      expectFocusRing(stepper, String(name));
      expectRingGround(stepper, 'card', String(name));
      expect(stepper.className).not.toMatch(/ring-inset/);
      // The house 44x44 floor, as a held square at every width and every text size.
      expect(stepper).toHaveClass('btn-icon-square');
      expect(stepper).not.toHaveClass('w-8');
      expect(stepper).not.toHaveClass('h-8');
    }
    // The minus, the box and the plus are one keep-together unit (44 + 8 + 128 + 8 + 44 = 232 of
    // the 264px toolbar at 320 / 200%), and the group around it wraps as whole items.
    const unit = screen.getByRole('button', { name: /decrease player count/i }).parentElement as HTMLElement;
    expect(unit).toHaveClass('bb-keep');
    expect(unit.parentElement).toHaveClass('bb-cluster');
  });

  // 89.6-18 (owner S1 "Fix", first look 2026-11-22; O-M4 Fixed+, owner pick 2026-11-22): the count
  // box meets the 44px floor on the house input edge (the card hairline reads 2.31 / 1.78 against
  // a 3.0 control-edge floor), the sort select beside it takes the same edge, and the steppers hold
  // a 44 by 44 box whose glyph follows the text up to 32px (the held icon box, no rem square).
  it('S1 and O-M4 (89.6-18): the count box carries the input edge and the 44px floor, the steppers the held icon box', async () => {
    render(<BrowseMoreModal {...baseProps} />);
    await screen.findByRole('dialog');
    const box = screen.getByRole('spinbutton', { name: 'Player count' });
    expect(box).toHaveClass('min-h-11');
    expect(box).toHaveClass('border-input');
    expect(box).not.toHaveClass('border-line');
    const sort = document.getElementById('bm-sort') as HTMLElement;
    expect(sort).toHaveClass('border-input');
    expect(sort).not.toHaveClass('border-line');
    for (const name of [/decrease player count/i, /increase player count/i]) {
      const stepper = screen.getByRole('button', { name });
      expect(stepper).toHaveClass('btn-icon-square');
      expect(stepper).not.toHaveClass('w-11');
      expect(stepper).not.toHaveClass('h-11');
    }
  });

  // Plan 88.9-44 (owner pick O12a, 88.9-PICKS-B8B.json, 2026-11-07): the sort direction is the
  // shared SegmentedToggle joined pill — raw non-.btn segments (so the joined radii paint), each
  // named Ascending / Descending by its own aria-label and showing its arrow glyph — in place of
  // the two separate pill Buttons on a gap-1 gutter that 88.6-32 shipped.
  it('O12a (88.9): the sort direction is one joined pill — two aria-pressed segments named Ascending and Descending, raw buttons with the joined radii', async () => {
    const user = userEvent.setup();
    await renderSettled([CATAN, AZUL]);
    const group = screen.getByRole('group', { name: 'Sort direction' });
    expect(group).not.toHaveClass('gap-1');
    const segments = within(group).getAllByRole('button');
    expect(segments).toHaveLength(2);
    const ascending = within(group).getByRole('button', { name: 'Ascending' });
    const descending = within(group).getByRole('button', { name: 'Descending' });
    expect(descending).toHaveAttribute('aria-pressed', 'true');
    expect(ascending).toHaveAttribute('aria-pressed', 'false');
    for (const segment of [ascending, descending]) {
      expect(segment).not.toHaveClass('btn');
    }
    expect(ascending).toHaveClass('rounded-l-full');
    expect(descending).toHaveClass('rounded-r-full');
    expect(descending).toHaveClass('-ml-px');
    expect(ascending.textContent).toBe('↑');
    expect(descending.textContent).toBe('↓');
    await user.click(ascending);
    expect(ascending).toHaveAttribute('aria-pressed', 'true');
    expect(descending).toHaveAttribute('aria-pressed', 'false');
  });
});

// ---------------------------------------------------------------------------------------------
// Plan 88.6.1-32 (D-09, D-41, AC-27, copy row E8). After the FIRST SUCCESSFUL load a refresh
// never returns to the loading branch: the previous cards (or the settled empty state) stay as
// the same DOM nodes, the results wrapper is aria-busy, and the always-mounted polite region in
// the reserved toolbar slot says copy row E8. A failed refresh over kept cards keeps them and
// puts the register's failure line in the slot's assertive region; a failed first load (and a
// failed refresh over an EMPTY result, owner ruling D11 (b)) shows it in the body as a keyed,
// inserted alert paragraph, never doubled. The real GameSuggestionCard renders (plan 88.6.1-03:
// a native button named by the game's name); no card mock.
// ---------------------------------------------------------------------------------------------

// Copy row E8, byte-equal to the copy table (the single U+2026 glyph, not three dots).
const UPDATING = 'Updating suggestions…';
const FIRST_LOAD_LINE = 'Loading suggestions...';
const LIBRARY_EMPTY = "Your group hasn't added any games to its collections yet.";
const FILTERS_EMPTY = 'No games match these filters. Try widening your selection.';

type SuggestionGame = {
  id: string;
  name: string;
  thumbnail_url?: string | null;
  min_players?: number | null;
  max_players?: number | null;
  playing_time?: number | null;
  weight?: number | null;
  owners?: string[];
  avg_group_rating?: number | null;
  review_count?: number | null;
};
type SuggestionsResponse = { suggestions: SuggestionGame[] };

function game(id: string, name: string, weight: number): SuggestionGame {
  return {
    id,
    name,
    thumbnail_url: null,
    min_players: 2,
    max_players: 4,
    playing_time: 45,
    weight,
    owners: [],
    avg_group_rating: null,
  };
}
const CATAN = game('00000000-0000-4000-8000-000000000001', 'Catan', 2.3);
const AZUL = game('00000000-0000-4000-8000-000000000002', 'Azul', 1.8);
const CARCASSONNE = game('00000000-0000-4000-8000-000000000003', 'Carcassonne', 1.9);
const ROOT = game('00000000-0000-4000-8000-000000000004', 'Root', 3.7);
const WINGSPAN = game('00000000-0000-4000-8000-000000000005', 'Wingspan', 2.4);

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function networkError() {
  return new ApiError('SECRET-UPSTREAM-TEXT', 'network', 0);
}

function slotRegions() {
  const slot = screen.getByTestId('browse-more-status');
  return {
    polite: within(slot).getByRole('status'),
    assertive: within(slot).getByRole('alert'),
  };
}

// Renders the dialog and lets its first load settle with the given games.
async function renderSettled(games: SuggestionGame[]) {
  api.getGroupSuggestions.mockResolvedValueOnce({ suggestions: games });
  const utils = render(<BrowseMoreModal {...baseProps} />);
  if (games.length > 0) {
    await screen.findByRole('button', { name: games[0].name });
  } else {
    await screen.findByRole('link', { name: /add games to your collection/i });
  }
  return utils;
}

function holdNext() {
  const d = deferred<SuggestionsResponse>();
  api.getGroupSuggestions.mockReturnValueOnce(d.promise);
  return d;
}

describe('BrowseMoreModal refresh keeps the list (88.6.1-32, D-09, D-41, AC-27, E8)', () => {
  it('A: the first load shows the first-load line, the list is busy, both slot regions are empty', async () => {
    const d1 = holdNext();
    render(<BrowseMoreModal {...baseProps} />);
    expect(await screen.findByText(FIRST_LOAD_LINE)).toBeInTheDocument();
    expect(screen.getByTestId('browse-more-results')).toHaveAttribute('aria-busy', 'true');
    const { polite, assertive } = slotRegions();
    expect(polite.textContent).toBe('');
    expect(assertive.textContent).toBe('');
    await act(async () => {
      d1.resolve({ suggestions: [CATAN, AZUL] });
    });
    expect(await screen.findByRole('button', { name: 'Catan' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Azul' })).toBeInTheDocument();
    expect(screen.getByTestId('browse-more-results')).not.toHaveAttribute('aria-busy');
  });

  it('B: a refresh keeps the same card nodes, marks the list busy and says copy row E8 in the slot', async () => {
    const user = userEvent.setup();
    await renderSettled([CATAN, AZUL]);
    const catan = screen.getByRole('button', { name: 'Catan' });
    const { polite, assertive } = slotRegions();
    const callsBefore = api.getGroupSuggestions.mock.calls.length;
    const d2 = holdNext();
    await user.click(screen.getByRole('button', { name: 'Increase player count' }));
    // Positive signal first (CF-26), then the absences.
    await waitFor(() => expect(polite.textContent).toBe(UPDATING));
    expect(screen.queryByText(FIRST_LOAD_LINE)).toBeNull();
    expect(screen.getByRole('button', { name: 'Catan' })).toBe(catan);
    const results = screen.getByTestId('browse-more-results');
    expect(results).toHaveAttribute('aria-busy', 'true');
    // aria-busy sits on the list only, never on (or above) a live region.
    expect(polite.closest('[aria-busy]')).toBeNull();
    expect(assertive.closest('[aria-busy]')).toBeNull();
    expect(api.getGroupSuggestions.mock.calls.length).toBe(callsBefore + 1);
    await act(async () => {
      d2.resolve({ suggestions: [CATAN, CARCASSONNE] });
    });
    expect(await screen.findByRole('button', { name: 'Carcassonne' })).toBeInTheDocument();
    expect(slotRegions().polite).toBe(polite);
    expect(polite.textContent).toBe('');
    expect(screen.getByTestId('browse-more-results')).not.toHaveAttribute('aria-busy');
  });

  it('C1: latest wins when the OLDER refresh resolves first', async () => {
    const user = userEvent.setup();
    await renderSettled([CATAN, AZUL]);
    const { polite } = slotRegions();
    const d1 = holdNext();
    const d2 = holdNext();
    const inc = screen.getByRole('button', { name: 'Increase player count' });
    await user.click(inc);
    await user.click(inc);
    await waitFor(() => expect(polite.textContent).toBe(UPDATING));
    await act(async () => {
      d1.resolve({ suggestions: [ROOT] });
    });
    expect(polite.textContent).toBe(UPDATING);
    expect(screen.getByRole('button', { name: 'Catan' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Root' })).toBeNull();
    await act(async () => {
      d2.resolve({ suggestions: [WINGSPAN] });
    });
    expect(await screen.findByRole('button', { name: 'Wingspan' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Root' })).toBeNull();
    expect(polite.textContent).toBe('');
  });

  it('C2: latest wins when the NEWER refresh resolves first', async () => {
    const user = userEvent.setup();
    await renderSettled([CATAN, AZUL]);
    const { polite } = slotRegions();
    const d1 = holdNext();
    const d2 = holdNext();
    const inc = screen.getByRole('button', { name: 'Increase player count' });
    await user.click(inc);
    await user.click(inc);
    await waitFor(() => expect(polite.textContent).toBe(UPDATING));
    await act(async () => {
      d2.resolve({ suggestions: [WINGSPAN] });
    });
    expect(await screen.findByRole('button', { name: 'Wingspan' })).toBeInTheDocument();
    expect(polite.textContent).toBe('');
    await act(async () => {
      d1.resolve({ suggestions: [ROOT] });
    });
    expect(screen.getByRole('button', { name: 'Wingspan' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Root' })).toBeNull();
  });

  it('D: a failed refresh keeps the cards and puts the register line in the slot alert, on the same node', async () => {
    const user = userEvent.setup();
    await renderSettled([CATAN, AZUL]);
    const catan = screen.getByRole('button', { name: 'Catan' });
    const { polite, assertive } = slotRegions();
    const err = networkError();
    const line = getFetchErrorMessage(err);
    api.getGroupSuggestions.mockRejectedValueOnce(err);
    await user.click(screen.getByRole('button', { name: 'Increase player count' }));
    await waitFor(() => expect(assertive.textContent).toBe(line));
    expect(slotRegions().assertive).toBe(assertive);
    expect(screen.getByRole('button', { name: 'Catan' })).toBe(catan);
    expect(polite.textContent).toBe('');
    expect(screen.queryByText(LIBRARY_EMPTY)).toBeNull();
    expect(screen.queryByText(FILTERS_EMPTY)).toBeNull();
    expect(document.body.textContent).not.toContain('SECRET-UPSTREAM-TEXT');
    // The next refresh empties the alert on the same node and shows E8.
    const d3 = holdNext();
    await user.click(screen.getByRole('button', { name: 'Increase player count' }));
    await waitFor(() => expect(polite.textContent).toBe(UPDATING));
    expect(slotRegions().assertive).toBe(assertive);
    expect(assertive.textContent).toBe('');
    // A second identical failure sets the line again on the same node.
    await act(async () => {
      d3.reject(networkError());
    });
    await waitFor(() => expect(assertive.textContent).toBe(line));
    expect(slotRegions().assertive).toBe(assertive);
    expect(screen.getByRole('button', { name: 'Catan' })).toBe(catan);
  });

  it('M: both slot regions are sr-only while empty and visible once they hold a line (D-22, routed by plan 64)', async () => {
    // The reserved line is the wrapper's min-h-5, so an empty region costs nothing by
    // being sr-only; the node, role and live attributes stay the same in both states.
    const user = userEvent.setup();
    await renderSettled([CATAN, AZUL]);
    const { polite, assertive } = slotRegions();
    expect(polite).toHaveClass('sr-only');
    expect(assertive).toHaveClass('sr-only');
    expect(screen.getByTestId('browse-more-status')).toHaveClass('min-h-5');
    // E8 in flight: the polite region shows, the empty alert stays hidden.
    const d2 = holdNext();
    await user.click(screen.getByRole('button', { name: 'Increase player count' }));
    await waitFor(() => expect(polite.textContent).toBe(UPDATING));
    expect(polite).not.toHaveClass('sr-only');
    expect(assertive).toHaveClass('sr-only');
    // A failed refresh: the alert shows its line, the emptied polite region hides again.
    const err = networkError();
    await act(async () => {
      d2.reject(err);
    });
    await waitFor(() => expect(assertive.textContent).toBe(getFetchErrorMessage(err)));
    expect(assertive).not.toHaveClass('sr-only');
    expect(polite).toHaveClass('sr-only');
    expect(slotRegions().polite).toBe(polite);
    expect(slotRegions().assertive).toBe(assertive);
  });

  it('D2: a failed refresh over an EMPTY result shows the body alert only, no empty state (owner ruling D11 (b))', async () => {
    const user = userEvent.setup();
    await renderSettled([]);
    const link = screen.getByRole('link', { name: /add games to your collection/i });
    const err = networkError();
    const line = getFetchErrorMessage(err);
    api.getGroupSuggestions.mockRejectedValueOnce(err);
    await user.click(screen.getByRole('button', { name: 'Increase player count' }));
    // Positive first: the failure text is on screen.
    await waitFor(() => expect(screen.getAllByText(line).length).toBeGreaterThan(0));
    const results = screen.getByTestId('browse-more-results');
    // Found by its TEXT inside the results; never a bare alert-role query (the empty slot
    // region is also an alert, and an alert takes no name from its content).
    expect(within(results).getByText(line)).toHaveAttribute('role', 'alert');
    expect(slotRegions().assertive.textContent).toBe('');
    expect(screen.queryByText(LIBRARY_EMPTY)).toBeNull();
    expect(screen.queryByText(FILTERS_EMPTY)).toBeNull();
    expect(screen.queryByRole('link', { name: /add games to your collection/i })).toBeNull();
    expect(screen.queryByRole('button', { name: /reset filters/i })).toBeNull();
    expect(link.isConnected).toBe(false);
    // Single-alert invariant: exactly one element carries the line as its own text.
    expect(screen.getAllByText(line)).toHaveLength(1);
  });

  it('E: a failed FIRST load inserts a new keyed alert paragraph in the body, never doubled in the slot', async () => {
    const user = userEvent.setup();
    const d1 = holdNext();
    render(<BrowseMoreModal {...baseProps} />);
    const loading1 = await screen.findByText(FIRST_LOAD_LINE);
    const err = networkError();
    const line = getFetchErrorMessage(err);
    await act(async () => {
      d1.reject(err);
    });
    const results = screen.getByTestId('browse-more-results');
    const failure1 = await within(results).findByText(line);
    expect(failure1).toHaveAttribute('role', 'alert');
    expect(failure1).not.toBe(loading1);
    expect(loading1.isConnected).toBe(false);
    expect(screen.queryByRole('button', { name: 'Catan' })).toBeNull();
    expect(screen.queryByText(LIBRARY_EMPTY)).toBeNull();
    expect(screen.queryByText(FILTERS_EMPTY)).toBeNull();
    expect(slotRegions().assertive.textContent).toBe('');
    // A filter change after a failed first load is a first load again, not a refresh.
    const d2 = holdNext();
    await user.click(screen.getByRole('button', { name: 'Increase player count' }));
    const loading2 = await screen.findByText(FIRST_LOAD_LINE);
    expect(slotRegions().polite.textContent).toBe('');
    await act(async () => {
      d2.reject(networkError());
    });
    const failure2 = await within(screen.getByTestId('browse-more-results')).findByText(line);
    expect(failure2).toHaveAttribute('role', 'alert');
    expect(failure2).not.toBe(loading2);
    expect(loading2.isConnected).toBe(false);
    expect(slotRegions().assertive.textContent).toBe('');
  });

  it('F: a settled empty state stays as the same node while a refresh is in flight', async () => {
    const user = userEvent.setup();
    await renderSettled([]);
    const link = screen.getByRole('link', { name: /add games to your collection/i });
    const { polite } = slotRegions();
    holdNext();
    await user.click(screen.getByRole('button', { name: 'Increase player count' }));
    await waitFor(() => expect(polite.textContent).toBe(UPDATING));
    expect(screen.getByRole('link', { name: /add games to your collection/i })).toBe(link);
    expect(screen.queryByText(FIRST_LOAD_LINE)).toBeNull();
  });

  it('D3: a tier tap does not flip the empty-state variant before the server answers (D11 (a))', async () => {
    const user = userEvent.setup();
    await renderSettled([]);
    const link = screen.getByRole('link', { name: /add games to your collection/i });
    const { polite } = slotRegions();
    const d2 = holdNext();
    await user.click(screen.getByRole('button', { name: 'Light' }));
    await waitFor(() => expect(polite.textContent).toBe(UPDATING));
    expect(screen.getByRole('link', { name: /add games to your collection/i })).toBe(link);
    expect(screen.queryByText(FILTERS_EMPTY)).toBeNull();
    await act(async () => {
      d2.resolve({ suggestions: [] });
    });
    expect(await screen.findByText(FILTERS_EMPTY)).toBeInTheDocument();
  });

  it('G: closing and reopening shows the last cards with copy row E8, never the first-load line', async () => {
    const { rerender } = await renderSettled([CATAN, AZUL]);
    rerender(<BrowseMoreModal {...baseProps} open={false} />);
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    holdNext();
    rerender(<BrowseMoreModal {...baseProps} open />);
    // A new card node is fine here: Radix remounts the dialog content on reopen.
    expect(await screen.findByRole('button', { name: 'Catan' })).toBeInTheDocument();
    await waitFor(() => expect(slotRegions().polite.textContent).toBe(UPDATING));
    expect(screen.queryByText(FIRST_LOAD_LINE)).toBeNull();
  });

  // Plan 88.9-44 (owner pick D15b, 88.9-PICKS-B3.json, 2026-11-05; Q7 85% and its ADDENDUM / R-P2,
  // 88.9-RULINGS.md): the previous results dim during a refresh, keyed on the same value as the
  // E8 busy line AND a non-empty settled result — never on the first load (no previous rows; the
  // first-load caption would drop under 4.5), never over an empty result (its Reset filters
  // label would read 4.07 light through the dim). The class is the whole Tailwind literal.
  it('D15b (88.9): the results dim class rides the aria-busy list only during a refresh over previous cards — never on the first load, never over an empty result', async () => {
    const user = userEvent.setup();
    const DIM = '[&>*]:opacity-85';
    const increase = () => screen.getByRole('button', { name: 'Increase player count' });

    // First load: busy, never dimmed.
    const d1 = holdNext();
    render(<BrowseMoreModal {...baseProps} />);
    expect(await screen.findByText(FIRST_LOAD_LINE)).toBeInTheDocument();
    const results = screen.getByTestId('browse-more-results');
    expect(results).toHaveAttribute('aria-busy', 'true');
    expect(results).not.toHaveClass(DIM);
    await act(async () => {
      d1.resolve({ suggestions: [CATAN, AZUL] });
    });
    expect(await screen.findByRole('button', { name: 'Catan' })).toBeInTheDocument();
    expect(results).not.toHaveAttribute('aria-busy');
    expect(results).not.toHaveClass(DIM);

    // Refresh over previous cards: positive signal first (busy), then the dim rides it.
    const d2 = holdNext();
    await user.click(increase());
    await waitFor(() => expect(results).toHaveAttribute('aria-busy', 'true'));
    expect(results).toHaveClass(DIM);
    await act(async () => {
      d2.resolve({ suggestions: [CATAN, CARCASSONNE] });
    });
    expect(await screen.findByRole('button', { name: 'Carcassonne' })).toBeInTheDocument();
    expect(results).not.toHaveAttribute('aria-busy');
    expect(results).not.toHaveClass(DIM);

    // Empty-state arm (R-P2): settle on the filters-yield-none variant, then refresh over it.
    const d3 = holdNext();
    await user.click(increase());
    await waitFor(() => expect(results).toHaveAttribute('aria-busy', 'true'));
    await act(async () => {
      d3.resolve({ suggestions: [] });
    });
    expect(await screen.findByText(FILTERS_EMPTY)).toBeInTheDocument();
    expect(results).not.toHaveAttribute('aria-busy');
    const d4 = holdNext();
    await user.click(increase());
    await waitFor(() => expect(results).toHaveAttribute('aria-busy', 'true'));
    expect(results).not.toHaveClass(DIM);
    expect(screen.getByText(FILTERS_EMPTY)).toBeInTheDocument();
    await act(async () => {
      d4.resolve({ suggestions: [] });
    });
    await waitFor(() => expect(results).not.toHaveAttribute('aria-busy'));
    expect(results).not.toHaveClass(DIM);
  });
});

// ---------------------------------------------------------------------------------------------
// Plan 88.6.1-32 (AC-13, D-35, CT-3 row 22): at a player count of 1 the decrement is
// aria-disabled with NO native disabled attribute, and its handler's first line refuses, so a
// press at 1 (or with an EMPTY box, which the clamp alone would turn into 1) writes nothing and
// sends no request. (W006, D-26): the failed-fetch Sentry capture is kept, class-only, and
// latched to one event per failure episode, re-armed on open and on a successful response.
// ---------------------------------------------------------------------------------------------

function decrement() {
  return screen.getByRole('button', { name: 'Decrease player count' });
}
function playerBox() {
  return screen.getByRole('spinbutton', { name: 'Player count' });
}
async function renderSettledWith(props: Partial<typeof baseProps>, games: SuggestionGame[] = []) {
  api.getGroupSuggestions.mockResolvedValueOnce({ suggestions: games });
  const utils = render(<BrowseMoreModal {...baseProps} {...props} />);
  if (games.length > 0) {
    await screen.findByRole('button', { name: games[0].name });
  } else {
    await screen.findByRole('link', { name: /add games to your collection/i });
  }
  return utils;
}
// One held refresh, driven by the increase button and settled by the caller's outcome.
async function refreshWith(
  user: ReturnType<typeof userEvent.setup>,
  outcome: { reject: unknown } | { resolve: SuggestionGame[] }
) {
  const d = holdNext();
  await user.click(screen.getByRole('button', { name: 'Increase player count' }));
  await waitFor(() => expect(slotRegions().polite.textContent).toBe(UPDATING));
  await act(async () => {
    if ('reject' in outcome) d.reject(outcome.reject);
    else d.resolve({ suggestions: outcome.resolve });
  });
  await waitFor(() => expect(slotRegions().polite.textContent).toBe(''));
}

describe('BrowseMoreModal decrement at 1 and the capture latch (88.6.1-32, AC-13, W006)', () => {
  // AMENDED 88.9-52 R4 C2 (owner 2026-11-18): the square it keeps is 44x44 (w-11 h-11) with no
  // opt-out class; the title is unchanged. AMENDED 89.6-18 (O-M4 Fixed+): the 44x44 square is the
  // house held icon box.
  it('H: at 1 the decrement is aria-disabled, not natively disabled, and keeps its compact square', async () => {
    const user = userEvent.setup();
    await renderSettledWith({ defaultPlayerCount: 2 });
    await user.click(decrement());
    expect(playerBox()).toHaveValue(1);
    const dec = decrement();
    expect(dec).toHaveAttribute('aria-disabled', 'true');
    expect(dec).not.toHaveAttribute('disabled');
    expect(dec.className).not.toMatch(/(^|\s)disabled:/);
    expect(dec).not.toHaveClass('btn-compact');
    expectFocusRing(dec, 'the disabled decrement');
    expect(dec).toHaveClass('btn-icon-square');
  });

  it('I: a press at 1 writes nothing and sends no request', async () => {
    const user = userEvent.setup();
    await renderSettledWith({ defaultPlayerCount: 1 });
    expect(playerBox()).toHaveValue(1);
    const callsBefore = api.getGroupSuggestions.mock.calls.length;
    await user.click(decrement());
    await user.click(decrement());
    await act(async () => {});
    expect(playerBox()).toHaveValue(1);
    expect(api.getGroupSuggestions.mock.calls.length).toBe(callsBefore);
  });

  it('J: with an EMPTY box the decrement refuses instead of writing 1 (Edge R4 boundary)', async () => {
    const user = userEvent.setup();
    await renderSettledWith({});
    await user.clear(playerBox());
    expect(playerBox()).toHaveValue(null);
    await act(async () => {});
    const callsBefore = api.getGroupSuggestions.mock.calls.length;
    await user.click(decrement());
    await act(async () => {});
    expect(playerBox()).toHaveValue(null);
    expect(decrement()).toHaveAttribute('aria-disabled', 'true');
    expect(api.getGroupSuggestions.mock.calls.length).toBe(callsBefore);
  });

  it('K1: two failing refreshes in one episode file exactly one class-only event', async () => {
    const user = userEvent.setup();
    await renderSettled([CATAN, AZUL]);
    await refreshWith(user, { reject: networkError() });
    await refreshWith(user, { reject: networkError() });
    expect(slotRegions().assertive.textContent).toBe(getFetchErrorMessage(networkError()));
    const capture = vi.mocked(Sentry.captureException);
    expect(capture).toHaveBeenCalledTimes(1);
    const args = capture.mock.calls[0];
    expect(args).toHaveLength(2);
    expect(args[0]).toBeInstanceOf(Error);
    expect((args[0] as Error).message).toBe('browse-more suggestions fetch failed: ApiError network');
    expect((args[0] as Error).message).not.toContain('SECRET-UPSTREAM-TEXT');
    expect(args[1]).toEqual({ tags: { feature: 'suggestions', op: 'browse-more-fetch' } });
  });

  it('K2: a success re-arms the latch, and a different failure code is a new episode', async () => {
    const user = userEvent.setup();
    await renderSettled([CATAN, AZUL]);
    const capture = vi.mocked(Sentry.captureException);
    await refreshWith(user, { reject: networkError() });
    await refreshWith(user, { reject: networkError() });
    expect(capture).toHaveBeenCalledTimes(1);
    await refreshWith(user, { resolve: [CATAN] });
    await refreshWith(user, { reject: networkError() });
    expect(capture).toHaveBeenCalledTimes(2);
    await refreshWith(user, { reject: new ApiError('SECRET-UPSTREAM-TEXT', 'internal', 500) });
    expect(capture).toHaveBeenCalledTimes(3);
    expect((capture.mock.calls[2][0] as Error).message).toBe(
      'browse-more suggestions fetch failed: ApiError internal'
    );
  });

  it('K3: a reopen is a new episode', async () => {
    const user = userEvent.setup();
    const { rerender } = await renderSettled([CATAN, AZUL]);
    const capture = vi.mocked(Sentry.captureException);
    await refreshWith(user, { reject: networkError() });
    await refreshWith(user, { reject: networkError() });
    expect(capture).toHaveBeenCalledTimes(1);
    rerender(<BrowseMoreModal {...baseProps} open={false} />);
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    api.getGroupSuggestions.mockRejectedValueOnce(networkError());
    rerender(<BrowseMoreModal {...baseProps} open />);
    await waitFor(() => expect(capture).toHaveBeenCalledTimes(2));
  });

  it('L: Enter from 2 to 1 leaves focus on the decrement (CONFIRM-ONLY in jsdom)', async () => {
    // CONFIRM-ONLY in jsdom (jsdom never blurs a disabled element, FE-TESTING-CONVENTIONS C-11):
    // this arm passes against a native disabled gate too. The real proof is the phone e2e test
    // in e2e/browse-games-modal.spec.ts.
    const user = userEvent.setup();
    await renderSettledWith({ defaultPlayerCount: 2 });
    const dec = decrement();
    dec.focus();
    await user.keyboard('{Enter}');
    expect(playerBox()).toHaveValue(1);
    expect(document.activeElement).toBe(decrement());
  });
});

describe('the player count box and the sort drop-down ring (89.6-46)', () => {
  it('both draw the house ring through the shared utility, and keep the house input edge at rest (89.6-46 ring pin)', async () => {
    render(<BrowseMoreModal {...baseProps} />);
    await screen.findByRole('dialog');
    const box = screen.getByRole('spinbutton', { name: 'Player count' });
    const sort = document.getElementById('bm-sort') as HTMLElement;
    for (const [el, label] of [[box, 'the player count box'], [sort, 'the sort drop-down']] as const) {
      expectFocusRing(el, label);
      expect(el, label).toHaveClass('focus:outline-hidden');
      expect(el, label).toHaveClass('border-input');
    }
  });
});
