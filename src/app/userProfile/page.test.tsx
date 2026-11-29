// Phase 88 plan 06 Task 1 — RENDER HARNESS for the userProfile surface.
//
// WHY THIS FILE EXISTS (read before extending):
// userProfile is the phase's ARIA-cluster surface, but until now it had no
// general render harness — only the two narrow `userProfile.identity*.test.tsx`
// sender nets. That made SPEC Req 5's acceptance unassertable BY CONSTRUCTION:
// there was no file in which to make the assertion. This harness supplies the
// mock stack + render helper so later plans add ASSERTIONS, not infrastructure,
// under time pressure.
//
// WHAT IS ASSERTED HERE: only what is true on THIS branch. A harness that
// asserts tomorrow's behaviour is red for every plan between now and then, so
// the not-yet-true pins live in the EXTENSION POINTS block below instead.
//
// `.tsx` is mandatory: vitest.config.mts only includes `.ts`/`.tsx`
// (`include: ['src/**/*.{test,spec}.{ts,tsx}']`), and the config's `jsx-in-js`
// pre-transform handles the `.js` page under test.
//
// ---------------------------------------------------------------------------
// EXTENSION POINTS — who adds what, and where
// ---------------------------------------------------------------------------
// * plan 88-10 (SPEC Req 5, ARIA cluster) — LANDED. Its pins live below: the
//   switch semantics on every notification toggle, the tab-strip roles +
//   keyboard, the composed axe audit, the Req 11 gate pins and the Req 12 /
//   OI-5 toast pins. The a11y matcher is registered globally in
//   `vitest.setup.ts` — do NOT add a per-file `expect.extend`.
// * plan 88-19 (SPEC Reqs 1/2/7) — LANDED. Its pins live at the bottom of this
//   file: the 16px control sweep over every control-bearing surface, the type
//   scale on the page's headings, the warm loading copy, and the keyed
//   per-row save status (DEF-88-10-02).
//
// DECISION Phase 88 plan 06 (now historical — kept as the record): the extension
// points above were originally written as PROSE, not as the literal
// attribute/matcher tokens they describe, because 88-06's acceptance gate
// grepped this file to prove those assertions were absent at the time (the same
// false-positive failure mode hit plans 88-01..05). That gate has run; 88-10
// then wrote the real assertions, which is why the literals now appear in the
// test bodies below. Do not "restore" the prose form over a live assertion.
import { readFileSync } from 'node:fs';
import { resolve as resolvePath } from 'node:path';
import * as React from 'react';
import { render, screen, cleanup, waitFor, fireEvent, within, act } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CONFIRM_DELAY_MS } from '@/components/ui/confirmDelay';
import { SPINNER_DELAY_MS } from '@/components/ui/useDelayedSpinner';
import { BUSY_HELD_CLASSES, BUSY_SPINNER_CLASSES } from '@/components/ui/Button';
import { REGION_EMPTY_DWELL_MS } from '@/components/ui/StatusRegion';
import { INLINE_RECEIPT_MS } from '@/components/ui/useInlineReceipt';
import { axe } from 'vitest-axe';
import { FOCUS_RING_CLASSES, FOCUS_RING_EDGE_CLASSES, expectFocusRing, expectFocusRingEdge, expectFocusRingInset, expectRingGround } from '@/test-utils/focusRingAssert';

// The edge ring as an exact token list: the edge form plus the colour token the offset form
// carries (today focus-visible:ring-2 focus-visible:ring-focus-ring), derived from the helper
// so plan 89.6-13's flip carries it (after the flip the colour drops out and the list is the
// one utility token, as the codemod writes the source).
const EDGE_RING = [
  ...FOCUS_RING_EDGE_CLASSES,
  ...FOCUS_RING_CLASSES.filter((t) => !FOCUS_RING_EDGE_CLASSES.includes(t) && !t.includes('ring-offset-')),
];

const SELF_UUID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';

const DEFAULT_PREFS = {
  event_created: { email: true, sms: false },
  reminder: { email: true, sms: false, window_hours: 1 },
  event_updated: { email: true, sms: false },
  event_cancelled: { email: true, sms: false },
};

/**
 * Mutable self row the mocked identity hook returns. Held in `vi.hoisted` so a
 * test can vary it (e.g. flip `sms_enabled`) BEFORE render without re-mocking.
 * The Notification Preferences card is gated on `preferences`, which the page's
 * init sets from the row (`notification_preferences`, or the app's defaults when
 * the row carries none) and, since 88.6.1-61, never sets when there is no row —
 * so with no row the card is absent.
 */
const h = vi.hoisted(() => ({
  self: undefined as undefined | Record<string, unknown>,
  // Plan 88.6.1-61: the identity query's error, read by the mocked `useSelfIdentity` (isError / error).
  selfError: null as null | Error,
  // Plan 88.6.1-61: ONE stable refetch for the identity query, so a case can supply the row on Retry.
  refetchSelf: vi.fn(),
  // Plan 88.9-56 (R-C2): the identity query's isFetching, so a case can model a tab-return refetch.
  selfFetching: false,
  /**
   * Availability rows the mocked `useQuery` returns. Held here (not baked into
   * the mock) so the two-tap delete pins can render real rows without a
   * QueryClientProvider. Plan 88-10 added this; the default stays `[]` so every
   * pre-existing test sees exactly what it saw before.
   */
  patterns: [] as undefined | Record<string, unknown>[],
  // Plan 88.6.1-59: the patterns query's error, read by the mocked `useQuery` (isError / error).
  patternsError: null as null | Error,
  // Wave 7 CI gate (88.6.1-21 / 59): the query's `isPending`, so a case can hold a never-loaded
  // query in flight the way TanStack reports it (pending, no error) and the page shows its loading line.
  patternsPending: false,
  // Plan 88.6.1-59: ONE stable refetch for the patterns query, so a case can assert on it.
  refetchPatterns: vi.fn(),
  // Plan 88.6.1-59 (P11): the one cache entry the fake QueryClientContext hands back for the
  // patterns key, standing in for a real cache's entry that outlives an unmount.
  patternsEntry: {} as object,
  /**
   * The Auth0 row, held as ONE object rather than rebuilt inside the mock factory.
   * Identity matters: the page's owned-games / calendar-status effect depends on
   * `user`, so a mock that returns a fresh object literal per render re-runs that
   * effect on EVERY render and refetches the collection each time (before plan
   * 88.6.1-67 each of those refetches also blanked the grid mid-interaction; it now
   * keeps the cards, but a refetch per render is still not what the page does in
   * a browser). The real `useUser` returns a stable
   * context value, so the loop is a mock artefact, not page behaviour. Making this
   * stable is a decision, not a tidy-up: reverting it makes any test that clicks a
   * row in the collection non-deterministic.
   */
  authUser: {
    sub: 'auth0|self',
    name: 'Self',
    email: 'self@example.com',
    picture: null,
    // 88.9-40 (SESSION-01): `undefined` is the signed-out shape; every reader tolerates it.
  } as Record<string, unknown> | undefined,
  /**
   * Auth0 session error. Plan 88-19 needs a NON-null value to reach the page's
   * error branch, which no earlier suite exercised — that branch used to render
   * the raw upstream message and nothing else.
   */
  authError: null as null | Error,
  setTimezone: vi.fn(),
  // Plan 88.6.1-18: the useTutorial mock used to build a fresh vi.fn() per call, so nothing
  // could assert on it. Hoisted so the Replay pins can.
  replayTutorial: vi.fn(),
  // Whether the tour is showing, read by the useTutorial mock at CALL time so a rerender sees a
  // changed value. Reset to false in the root beforeEach (clearAllMocks clears no plain values).
  showTutorial: false,
}));

vi.mock('@/lib/hooks/useSelfIdentity', () => ({
  SELF_IDENTITY_KEY: ['users', 'self'],
  useSelfIdentity: () => ({
    self: h.self,
    selfUuid: h.self?.id as string | undefined,
    query: { isError: Boolean(h.selfError), error: h.selfError, isPending: !h.self && !h.selfError, isFetching: h.selfFetching, refetch: h.refetchSelf },
    isPending: !h.self && !h.selfError,
    // Plan 88.6.1-79 (D-r3-10): the identity query's cache key, the same shape the real hook builds.
    queryKey: ['users', 'self', h.authUser?.sub],
  }),
}));

vi.mock('@/lib/hooks/selfIdentityCache', () => ({ patchSelfCache: vi.fn() }));

// AC-2 (plan 88.6-17): the page's 20 raw console calls became `logger.info` breadcrumbs.
// `errCtx` is kept REAL — it is a pure name+message reducer and mocking it would make the
// PII half of T-84-01 unassertable, which is the only half a test can actually see.
vi.mock('@/lib/logger', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/logger')>();
  return {
    ...actual,
    logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn() },
  };
});

vi.mock('@auth0/nextjs-auth0/client', () => ({
  useUser: () => ({
    user: h.authUser,
    error: h.authError,
    isLoading: false,
  }),
}));

vi.mock('next/navigation', () => ({
  useSearchParams: () => new URLSearchParams(''),
}));

// The page reads only `useQueryClient` + `useQuery`. Spread the real module so a
// REMOVED export still fails loudly (T-88-06-01) and only the two hooks that
// would otherwise need a QueryClientProvider are replaced. `useQuery` backs the
// availability-patterns fetch; an empty list keeps it off the network.
vi.mock('@tanstack/react-query', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@tanstack/react-query')>();
  return {
    ...actual,
    useQueryClient: () => ({ invalidateQueries: vi.fn(), setQueryData: vi.fn() }),
    useQuery: () => ({
      data: h.patterns,
      isPending: h.patternsPending,
      isError: Boolean(h.patternsError),
      error: h.patternsError,
      refetch: h.refetchPatterns,
    }),
  };
});

vi.mock('next-themes', () => ({
  useTheme: () => ({ setTheme: vi.fn(), resolvedTheme: 'light' }),
}));

// `toast` is callable AND carries .success/.error — the page uses both shapes.
vi.mock('sonner', () => {
  const toast = Object.assign(vi.fn(), { error: vi.fn(), success: vi.fn() });
  return { toast };
});

// Save-feedback rule 2 (88.9-24): a save whose result is in view fires no success toast and is
// spoken once by the root announcer instead. Automocked; the root beforeEach clears its calls.
vi.mock('@/components/ui/announcer');

// Provider hooks the page consumes; each has its own dedicated identity suite.
vi.mock('@/app/components/tutorial/TutorialProvider', () => ({
  useTutorial: () => ({ replayTutorial: h.replayTutorial, showTutorial: h.showTutorial }),
}));
// `setTimezone` is hoisted (not built per call) so the timezone-picker pins can
// assert what the Combobox committed.
vi.mock('@/app/components/TimezoneProvider', () => ({
  useTimezone: () => ({ timezone: 'America/New_York', setTimezone: h.setTimezone }),
}));

// Heavy / self-fetching children stubbed. NOTE the deliberate omissions:
// `useFetchErrorState` and `FetchErrorBanner` are kept REAL — the hook is a pure
// derivation over the query object supplied above and the banner renders null
// while `showError` is false, so stubbing them would only hide regressions.
// A spy, so the A-49 case below can count how often each collection card renders.
vi.mock('@/app/components/SafeImage', () => ({ default: vi.fn(() => null) }));
vi.mock('@/app/components/DangerZoneDeleteAccount', () => ({ default: () => null }));
vi.mock('next/link', () => ({
  default: ({ children }: { children: React.ReactNode }) => children,
}));

// Only the network-call surfaces are replaced; `importOriginal` spread keeps
// ApiError/ApiErrorCode (which the real useFetchErrorState reads) intact, and
// makes a removed export fail rather than silently resolve to a mock.
vi.mock('@/lib/api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/api')>();
  return {
    ...actual,
    userGamesAPI: {
      ...actual.userGamesAPI,
      getOwnedGames: vi.fn().mockResolvedValue([]),
      addOwnedGame: vi.fn().mockResolvedValue({}),
      removeOwnedGame: vi.fn().mockResolvedValue({}),
      importBGGCollection: vi.fn().mockResolvedValue({ imported: 0 }),
    },
    gamesAPI: {
      ...actual.gamesAPI,
      searchBGG: vi.fn().mockResolvedValue([]),
      importFromBGG: vi.fn().mockResolvedValue({ id: 'game-imported' }),
    },
    googleCalendarAPI: {
      ...actual.googleCalendarAPI,
      getStatus: vi.fn().mockResolvedValue({ connected: false }),
      getAuthUrl: vi.fn().mockResolvedValue({ url: 'https://example.test/oauth' }),
      disconnect: vi.fn().mockResolvedValue({}),
    },
    usersAPI: {
      ...actual.usersAPI,
      updateNotificationPreferences: vi.fn().mockResolvedValue({}),
      updateUsername: vi.fn().mockResolvedValue({ username: 'Self' }),
      savePhone: vi.fn().mockResolvedValue({}),
      verifyPhone: vi.fn().mockResolvedValue({}),
      removePhone: vi.fn().mockResolvedValue({}),
      resetTutorial: vi.fn().mockResolvedValue({}),
    },
    availabilityAPI: {
      ...actual.availabilityAPI,
      createRecurringPattern: vi.fn().mockResolvedValue({}),
      createOverride: vi.fn().mockResolvedValue({}),
      deleteAvailability: vi.fn().mockResolvedValue({}),
    },
  };
});

import Profile from './page';
import { toast } from 'sonner';
import { logger } from '@/lib/logger';
import { auditFormControls } from '../../test-utils/formControlAudit';
import { ApiError } from '@/lib/api';
// AMENDED Phase 88.9-66 (X68, owner ruled 2026-11-14): a full banner shows Try again, so where a test
// below reads the line a forbidden, validation or unknown failure shows in one, it reads the
// beside-retry form (messageBesideRetry over the register line).
import { getFetchErrorMessage, messageBesideRetry } from '@/components/ui/useFetchErrorState';
import { signInLatchKey } from '@/lib/hooks/useSignInRedirect';
import { PHONE_MEDIA_QUERY } from '@/lib/hooks/usePhoneViewport';
import { availabilityKeys } from '@/lib/queryKeys/availabilityKeys';
import { QueryClientContext, hashKey } from '@tanstack/react-query';
import { UNAVAILABLE_COPY } from '@/app/components/EmailAddressSection';
import { announceStatus } from '@/components/ui/announcer';

/** Accessor for the mocked house logger — AC-2's channel on this surface. */
export function loggerMock() {
  return logger as unknown as {
    error: ReturnType<typeof vi.fn>;
    warn: ReturnType<typeof vi.fn>;
    info: ReturnType<typeof vi.fn>;
  };
}

/** The four notification rows the page renders, in source order. */
export const NOTIFICATION_LABELS = [
  'New Event',
  'Event Reminders',
  'Event Updates',
  'Event Cancelled',
] as const;

/**
 * Accessor for the mocked sonner toast. Plan 88-10's Req 12 / OI-5 pins assert
 * on `toastMock().success` / `.error` rather than re-mocking the module.
 */
export function toastMock() {
  return toast as unknown as {
    (msg: string): void;
    success: ReturnType<typeof vi.fn>;
    error: ReturnType<typeof vi.fn>;
  };
}

/**
 * Render the profile with a resolved identity.
 *
 * @param selfOverrides merged into the self row — `sms_enabled` and
 *   `phone_verified` drive the entitlement-gated SMS column, and
 *   `notification_preferences` gates the whole Notification Preferences card.
 */
export function renderProfile(
  selfOverrides: Record<string, unknown> = {},
  // Plan 88.6.1-79: `container` too, so a case can render inside a `main` (focus-floor cases).
  options: { wrapper?: React.ComponentType<{ children: React.ReactNode }>; container?: HTMLElement } = {}
) {
  h.self = harnessSelfRow(selfOverrides);
  return render(<Profile />, options);
}

/**
 * The harness identity row with `overrides` merged over it — ONE builder, shared by
 * `renderProfile` and the 88.6.1-61 cases that hand the page a row only after it rendered
 * without one.
 */
function harnessSelfRow(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: SELF_UUID,
    user_id: 'auth0|self',
    username: 'Self',
    sms_enabled: false,
    phone_verified: false,
    notification_preferences: DEFAULT_PREFS,
    ...overrides,
  };
}

/** Plan 88.6.1-79: the profile header card (the calendar zone lives in it in every state). */
function headerCard(): HTMLElement {
  const card = screen.getByRole('heading', { name: 'Google Calendar Integration' }).closest('.card');
  if (!(card instanceof HTMLElement)) throw new Error('no header card around Google Calendar Integration');
  return card;
}

beforeEach(() => {
  vi.clearAllMocks();
  h.self = undefined;
  h.selfError = null;
  h.selfFetching = false;
  h.refetchSelf.mockReset();
  h.patterns = [];
  h.patternsError = null;
  h.patternsPending = false;
  h.patternsEntry = {};
  h.authError = null;
  h.showTutorial = false;
  window.sessionStorage.clear();
});

afterEach(cleanup);

describe('userProfile render harness', () => {
  it('renders the profile settings surface once identity resolves', async () => {
    renderProfile();
    expect(
      await screen.findByRole('heading', { name: 'Notification Preferences' })
    ).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Availability Settings' })).toBeInTheDocument();
  });
});

describe('userProfile notification preferences', () => {
  it('renders an email toggle control for every notification type', async () => {
    renderProfile();
    for (const label of NOTIFICATION_LABELS) {
      expect(
        await screen.findByRole('switch', { name: `${label} email notifications` })
      ).toBeInTheDocument();
    }
  });

  // Req 5 / F-353/357/362: the toggles announce as switches with an on/off state.
  // Queried BY ROLE, never by class — a regression to a styled <button> fails here
  // even if it renders pixel-identically.
  it('announces every notification toggle as a switch carrying its on/off state', async () => {
    renderProfile();
    await screen.findByRole('switch', { name: 'New Event email notifications' });

    const switches = screen.getAllByRole('switch');
    expect(switches).toHaveLength(NOTIFICATION_LABELS.length);
    for (const control of switches) {
      expect(control).toHaveAttribute('aria-checked', 'true');
    }
  });

  it('flips the checked state on the toggled switch and leaves its siblings alone', async () => {
    renderProfile();
    const target = await screen.findByRole('switch', {
      name: 'New Event email notifications',
    });
    expect(target).toHaveAttribute('aria-checked', 'true');

    fireEvent.click(target);

    await waitFor(() => expect(target).toHaveAttribute('aria-checked', 'false'));
    expect(
      screen.getByRole('switch', { name: 'Event Updates email notifications' })
    ).toHaveAttribute('aria-checked', 'true');
  });

  it('renders the reminder-window select and the reset affordance', async () => {
    renderProfile();
    await screen.findByRole('switch', { name: 'New Event email notifications' });
    expect(screen.getByRole('option', { name: '1 hour before' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Reset to defaults' })).toBeInTheDocument();
  });

  // The select shipped with no accessible name at all (axe select-name). Pinned by
  // role+name so the fix cannot be dropped silently.
  it('names the reminder-window select', async () => {
    renderProfile();
    expect(
      await screen.findByRole('combobox', { name: 'Remind me' })
    ).toBeInTheDocument();
  });

  // Folded todo 2026-05-09 / UI-SPEC §6.3: the helper text must name WHO is
  // reminded and WHEN, in one sentence.
  it('states who is reminded and when, under the reminder toggle', async () => {
    renderProfile();
    await screen.findByRole('switch', { name: 'Event Reminders email notifications' });

    const helper = screen.getByText(/You'll get a reminder before events/);
    expect(helper).toHaveTextContent(/still waiting on your availability/);
    // The jargon the todo was raised against is gone.
    expect(screen.queryByText(/poll deadline/i)).not.toBeInTheDocument();
  });

  it('hides the SMS column entirely for a non-entitled user', async () => {
    renderProfile({ sms_enabled: false });
    await screen.findByRole('switch', { name: 'New Event email notifications' });
    expect(
      screen.queryByRole('switch', { name: 'New Event SMS notifications' })
    ).not.toBeInTheDocument();
  });

  it('renders the SMS toggles for an entitled user', async () => {
    renderProfile({ sms_enabled: true, phone_verified: true });
    expect(
      await screen.findByRole('switch', { name: 'New Event SMS notifications' })
    ).toBeInTheDocument();
  });

  it('keeps the SMS switches disabled until the phone is verified', async () => {
    renderProfile({ sms_enabled: true, phone_verified: false });
    expect(
      await screen.findByRole('switch', { name: 'New Event SMS notifications' })
    ).toBeDisabled();
  });

  it('persists an email-toggle flip through the notification-preferences sender', async () => {
    const { usersAPI } = await import('@/lib/api');
    renderProfile();
    fireEvent.click(await screen.findByRole('switch', { name: 'New Event email notifications' }));
    await waitFor(() =>
      expect(usersAPI.updateNotificationPreferences).toHaveBeenCalledWith(
        SELF_UUID,
        expect.any(Object)
      )
    );
  });

  // D-14, asserted rather than merely written down: a switch that visibly flips is
  // its own receipt and deliberately fires NO toast. Without this pin, a later
  // "every mutation gets a receipt" sweep re-adds one and nothing objects.
  it('fires no toast when a self-stating toggle flips (D-14)', async () => {
    const { usersAPI } = await import('@/lib/api');
    renderProfile();
    fireEvent.click(await screen.findByRole('switch', { name: 'New Event email notifications' }));
    await waitFor(() => expect(usersAPI.updateNotificationPreferences).toHaveBeenCalled());
    expect(toastMock().success).not.toHaveBeenCalled();
  });
});

describe('userProfile availability settings', () => {
  it('renders both tabs of the availability tab strip', async () => {
    renderProfile();
    expect(await screen.findByRole('tab', { name: 'Schedules' })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'Specific Dates' })).toBeInTheDocument();
  });

  // Req 5: the strip announces as a tab strip with a named owner and a selected tab.
  it('exposes the strip as a named tab set with one selected tab and a panel', async () => {
    renderProfile();
    const strip = await screen.findByRole('tablist', { name: 'Availability settings' });
    const tabs = within(strip).getAllByRole('tab');

    expect(tabs).toHaveLength(2);
    expect(tabs[0]).toHaveAttribute('aria-selected', 'true');
    expect(tabs[1]).toHaveAttribute('aria-selected', 'false');
    expect(screen.getByRole('tabpanel')).toHaveTextContent('Availability Schedules');
  });

  // The hand-rolled strip had no roving tabindex at all: arrow keys did nothing.
  it('moves the selection with arrow keys', async () => {
    const user = userEvent.setup();
    renderProfile();
    const first = await screen.findByRole('tab', { name: 'Schedules' });
    const second = screen.getByRole('tab', { name: 'Specific Dates' });

    first.focus();
    await user.keyboard('{ArrowRight}');

    expect(second).toHaveFocus();
    expect(second).toHaveAttribute('aria-selected', 'true');
    expect(first).toHaveAttribute('aria-selected', 'false');
    expect(screen.getByRole('tabpanel')).toHaveTextContent('Specific Date Overrides');

    await user.keyboard('{ArrowLeft}');
    expect(first).toHaveAttribute('aria-selected', 'true');
  });

  // Driven with userEvent, NOT fireEvent.click: Radix selects a tab on pointer-down
  // and on focus, so a synthetic click alone never reaches it. That is a property of
  // the primitive, not of this page — see the same shape in `Tabs.test.tsx`.
  it('swaps the visible panel when the Specific Dates tab is activated', async () => {
    const user = userEvent.setup();
    renderProfile();
    // Recurring is the default tab.
    expect(
      await screen.findByRole('heading', { name: 'Availability Schedules' })
    ).toBeInTheDocument();
    expect(
      screen.queryByRole('heading', { name: 'Specific Date Overrides' })
    ).not.toBeInTheDocument();

    await user.click(screen.getByRole('tab', { name: 'Specific Dates' }));

    await waitFor(() =>
      expect(screen.getByRole('heading', { name: 'Specific Date Overrides' })).toBeInTheDocument()
    );
    expect(
      screen.queryByRole('heading', { name: 'Availability Schedules' })
    ).not.toBeInTheDocument();
  });

  // ── Phase 88.6-30 (W53 reopen, row alignment) ────────────────────────────
  //
  // THE DEFECT (owner's iPhone screenshot, 2026-09-21): "Available From (Start
  // Time)" wraps to two lines at phone width while "Available Until (End Time)"
  // does not, so the right-hand control starts a line higher than the left and
  // the left hint text collides with the right column. The fix is a subgrid:
  // the container declares three row tracks and each cell adopts them, so
  // label / control / hint line up across both columns whatever the labels do.
  //
  // WHAT THIS CAN AND CANNOT ASSERT. jsdom performs NO LAYOUT, so the alignment
  // itself is unobservable here — this pins the STRUCTURE that produces it and
  // nothing more. Two specific things it is written to catch: the row-span
  // silently reverting to 2 (measured: at span 2 the hint falls outside the
  // shared tracks and overlaps the control), and the container losing its
  // explicit row tracks, which makes `subgrid` on the cells inert.
  //
  // The three utilities are written as LITERALS, which is the whole difference
  // from the W53 class failure this plan reopened for — an interpolated class
  // is invisible to Tailwind's scanner. Emission verified by command at this
  // commit: compiling globals.css emits `.grid-rows-subgrid`,
  // `.grid-rows-[auto_auto_auto]` and `.row-span-3`.
  it('aligns the two-column availability rows as a subgrid, spanning all three tracks', async () => {
    const user = userEvent.setup();
    renderProfile();

    await user.click(await screen.findByRole('button', { name: '+ Add Schedule' }));

    const startTime = await screen.findByLabelText('Available From (Start Time)');
    const startDate = screen.getByLabelText('Start Date');

    for (const control of [startTime, startDate]) {
      const cell = control.parentElement as HTMLElement;
      const row = cell.parentElement as HTMLElement;

      // The container supplies the tracks the cells adopt. Without these,
      // `grid-rows-subgrid` below has nothing to inherit and does nothing.
      // AMENDED Phase 89.6-22 (form-columns): the column list is auto-fit tracks of at least 6rem
      // (two columns at every phone width with normal text, stacked at large text); it was grid-cols-2.
      expect(row.className).toContain('grid-cols-[repeat(auto-fit,minmax(min(100%,6rem),1fr))]');
      expect(
        row.className,
        'the row lost its explicit track list — subgrid on the cells is inert without it'
      ).toContain('grid-rows-[auto_auto_auto]');

      expect(cell.className).toContain('grid-rows-subgrid');
      expect(
        cell.className,
        'row-span must be 3: at 2 the hint paragraph falls outside the shared tracks and overlaps the control'
      ).toContain('row-span-3');
    }
  });

  // ── Phase 88.6-47 (todo 2026-09-21, "date range inputs allow end before start") ──
  //
  // The recurring DATE pair had NO client guard of any kind: the server rejects an
  // inverted range with a code-less 400 that renders the generic register copy and
  // discards the form (`routes/availability.js:137`). The TIME pair on the same form
  // already refuses it with a ratified toast (`userProfile/page.js:1760`,
  // 88-CODE-REVIEW MED#7) and is deliberately untouched.
  //
  // THIS ASSERTS THE DERIVATION, NOT A DATE. A test that pinned a literal would pass
  // just as happily on a hard-coded bound, which is the wrong fix wearing the right
  // assertion — so each bound is set from a variable and then CHANGED, and the sibling's
  // attribute has to follow. It also pins the empty case: an unset sibling must place
  // NO bound (attribute absent), never an empty string, because the End Date is optional
  // and `min=""` is a real bound of nothing.
  it('bounds each recurring date control by its sibling, and places no bound while the sibling is empty', async () => {
    const user = userEvent.setup();
    renderProfile();

    await user.click(await screen.findByRole('button', { name: '+ Add Schedule' }));

    const startDate = screen.getByLabelText('Start Date') as HTMLInputElement;
    const endDate = screen.getByLabelText('End Date (Optional)') as HTMLInputElement;

    // THE EMPTY-SIBLING CASE, on the control that actually has one. `start_date` seeds to
    // today (userProfile/page.js:222, HEAT-02 expansion 4) while `end_date` seeds to '', so
    // it is the START control whose bound must be ABSENT here — not an empty string, which
    // would be a real bound of nothing on a field the user is entitled to leave blank.
    expect(
      startDate.getAttribute('max'),
      'Start Date carries an upper bound while End Date is empty — an empty-string bound is a real bound of nothing, and the End Date is OPTIONAL'
    ).toBeNull();

    // And the seeded start already bounds the END control, derived from the rendered value
    // rather than from any date this test knows.
    expect(
      endDate.getAttribute('min'),
      'End Date lower bound does not track the seeded Start Date value'
    ).toBe(startDate.value);

    // A start value bounds the END control from below, and the value is the one set.
    const firstStart = '2026-03-10';
    fireEvent.change(startDate, { target: { value: firstStart } });
    expect(
      endDate.getAttribute('min'),
      'End Date lower bound does not track the Start Date value — the bound must be DERIVED from the sibling, never hard-coded'
    ).toBe(firstStart);

    // CHANGE it: a hard-coded bound would still read the first date here.
    const secondStart = '2026-07-04';
    fireEvent.change(startDate, { target: { value: secondStart } });
    expect(
      endDate.getAttribute('min'),
      'End Date lower bound did not follow a CHANGED Start Date — this is the assertion that separates a derived bound from a constant'
    ).toBe(secondStart);

    // And the reverse direction, so neither edit order can dead-end the user.
    const end = '2026-09-01';
    fireEvent.change(endDate, { target: { value: end } });
    expect(
      startDate.getAttribute('max'),
      'Start Date upper bound does not track the End Date value — the bounds are two-sided on purpose: a user who sets the end first must still be able to reach a valid start'
    ).toBe(end);
  });
});

// ---------------------------------------------------------------------------
// Req 11 — the four native prompts, retiered (plan 88-10 Task 2)
// ---------------------------------------------------------------------------
// Blocking semantics are the thing under test in every tier: the API is not
// reached until an explicit second act, and cancel aborts. These pins are what
// make a silent regression to a toast-and-proceed gate fail.

const OWNED_GAMES = [
  { id: 'game-catan', name: 'Catan', year_published: 1995, image_url: null },
  { id: 'game-brass', name: 'Brass', year_published: 2007, image_url: null },
];

const PATTERNS = [
  {
    id: 'pattern-mon',
    type: 'recurring_pattern',
    start_date: '2026-01-01',
    end_date: '2026-12-31',
    pattern_data: { dayOfWeek: 1, startTime: '18:00', endTime: '22:00' },
  },
  {
    id: 'pattern-tue',
    type: 'recurring_pattern',
    start_date: '2026-01-01',
    end_date: '2026-12-31',
    pattern_data: { dayOfWeek: 2, startTime: '18:00', endTime: '22:00' },
  },
];

/**
 * F9b (88.9-23): every two-tap and dialog-tier confirm is gated for CONFIRM_DELAY_MS after it
 * arms or opens. The describes that commit run on a fake clock that still advances with real
 * time (findBy and waitFor keep working), and step past the gate here before the commit.
 */
function passGate() {
  act(() => {
    vi.advanceTimersByTime(CONFIRM_DELAY_MS);
  });
}

function installGateClock() {
  beforeEach(() => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
  });
  afterEach(() => {
    vi.useRealTimers();
  });
}

/** The armed live-region text, as composed by the hook's default announcement. */
function armedAnnouncement() {
  return screen
    .getAllByRole('status')
    .map((node) => node.textContent ?? '')
    .join(' | ');
}

describe('userProfile destructive gates (Req 11)', () => {
  installGateClock();

  it('disconnect Google Calendar blocks in a dialog and does not call the API until confirmed', async () => {
    const { googleCalendarAPI } = await import('@/lib/api');
    (googleCalendarAPI.getStatus as ReturnType<typeof vi.fn>).mockResolvedValue({
      connected: true,
    });

    renderProfile();
    fireEvent.click(await screen.findByRole('button', { name: 'Disconnect Calendar' }));

    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText('Disconnect Google Calendar?')).toBeInTheDocument();
    expect(googleCalendarAPI.disconnect).not.toHaveBeenCalled();

    passGate();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Disconnect' }));
    await waitFor(() =>
      expect(googleCalendarAPI.disconnect).toHaveBeenCalledWith(SELF_UUID)
    );
  });

  // 88.6.1 code review CR-5 / A-75 (owner ratified 2026-10-19), re-shaped by rule 1 (88.9-45):
  // while the disconnect is in flight the pressed confirm keeps "Disconnect" with the house
  // spinner and is named "Disconnect, disconnecting" (ConfirmDialog's busySuffix).
  it('rule 1 (88.9): the pending disconnect confirm keeps its label + spinner until it settles (CR-5)', async () => {
    const { googleCalendarAPI } = await import('@/lib/api');
    (googleCalendarAPI.getStatus as ReturnType<typeof vi.fn>).mockResolvedValue({
      connected: true,
    });
    let settle!: () => void;
    (googleCalendarAPI.disconnect as ReturnType<typeof vi.fn>).mockImplementationOnce(
      () => new Promise<void>((resolve) => { settle = resolve; })
    );

    renderProfile();
    fireEvent.click(await screen.findByRole('button', { name: 'Disconnect Calendar' }));
    const dialog = await screen.findByRole('dialog');

    passGate();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Disconnect' }));
    const pendingConfirm = await within(dialog).findByRole('button', { name: 'Disconnect, disconnecting' });
    expect(pendingConfirm).toHaveTextContent('Disconnect');
    await waitFor(() => expect(pendingConfirm.querySelectorAll('[data-slot="spinner"]')).toHaveLength(1)); // AMENDED Phase 88.9-54 (R-C3b): waits for the 200 ms appear
    expect(pendingConfirm).toHaveAttribute('aria-disabled', 'true');
    expect(within(dialog).queryByRole('button', { name: 'Disconnect' })).not.toBeInTheDocument();

    settle();
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  });

  it('cancel on the disconnect dialog aborts — the API is never reached', async () => {
    const { googleCalendarAPI } = await import('@/lib/api');
    (googleCalendarAPI.getStatus as ReturnType<typeof vi.fn>).mockResolvedValue({
      connected: true,
    });

    renderProfile();
    fireEvent.click(await screen.findByRole('button', { name: 'Disconnect Calendar' }));

    const dialog = await screen.findByRole('dialog');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));

    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(googleCalendarAPI.disconnect).not.toHaveBeenCalled();
  });

  // UI-SPEC §11.2 copy, verbatim — and the banned generic permanence claim.
  it('ships the ratified disconnect body and no "cannot be undone"', async () => {
    const { googleCalendarAPI } = await import('@/lib/api');
    (googleCalendarAPI.getStatus as ReturnType<typeof vi.fn>).mockResolvedValue({
      connected: true,
    });

    renderProfile();
    fireEvent.click(await screen.findByRole('button', { name: 'Disconnect Calendar' }));

    const dialog = await screen.findByRole('dialog');
    expect(
      within(dialog).getByText(
        'Future events stop syncing. Events already on your calendar stay.'
      )
    ).toBeInTheDocument();
    expect(within(dialog).queryByText(/cannot be undone/i)).not.toBeInTheDocument();
  });

  it('remove-game needs two taps and names the action AND the game (F-369)', async () => {
    const { userGamesAPI } = await import('@/lib/api');
    (userGamesAPI.getOwnedGames as ReturnType<typeof vi.fn>).mockResolvedValue(OWNED_GAMES);

    renderProfile();
    const trigger = await screen.findByRole('button', { name: 'Remove Catan' });

    fireEvent.click(trigger);
    expect(userGamesAPI.removeOwnedGame).not.toHaveBeenCalled();
    // Armed: aria-pressed appears (F-357) and the live region names the target.
    // F9b: the live region names it at the live edge, past the gate.
    passGate();
        expect(armedAnnouncement()).toContain('Catan');

    // 88-33 Task 5 (fork 7, walk row 381): the GLYPH control arms into the
    // labeled verb 'Remove' — not the default instruction copy.
    fireEvent.click(screen.getByRole('button', { name: 'Tap again to remove' }));
    await waitFor(() =>
      expect(userGamesAPI.removeOwnedGame).toHaveBeenCalledWith(SELF_UUID, 'game-catan')
    );
  });

  // 88-33 Task 5 (fork 7): resting prominence + no-reflow reservation on the collection glyph
  // control. AMENDED Phase 88.9-52 (R4 D4, owner 2026-11-18): the glyph is gone. The control is a
  // worded Remove button that arms to the house Tap again; its width is held from the arm (the
  // phone Remove's form), not reserved at rest. The look is pinned in the R4 D4 test below.
  it('collection remove is a worded 44px Remove that counts down and then reads Tap again, in one armed width', async () => {
    const { userGamesAPI } = await import('@/lib/api');
    (userGamesAPI.getOwnedGames as ReturnType<typeof vi.fn>).mockResolvedValue(OWNED_GAMES);

    renderProfile();
    const trigger = await screen.findByRole('button', { name: 'Remove Catan' });
    expect(trigger.className.split(/\s+/)).toContain('min-h-11');
    expect(trigger.textContent).toBe('Remove');
    expect(trigger.querySelector('svg')).toBeNull();
    // Nothing is reserved at rest.
    expect(trigger.querySelectorAll('[data-reserve]')).toHaveLength(0);

    // Armed: the visible label counts Wait 3, 2, 1, then reads Tap again; the weight is the
    // only change of look (W38), and the width is held from the arm through every label.
    fireEvent.click(trigger);
    const gated = screen.getByRole('button', { name: 'Remove Catan, wait 3 seconds' });
    expect(gated.textContent).toBe('Wait (3)');
    expect(gated.className.split(/\s+/)).toContain('font-semibold');
    const reserves = Array.from(gated.querySelectorAll('[data-reserve]'));
    expect(reserves.map((span) => span.getAttribute('data-reserve'))).toEqual(['Wait (3)', 'Wait (2)', 'Wait (1)', 'Tap again']);
    for (const span of reserves) {
      expect(span.getAttribute('aria-hidden')).toBe('true');
      expect(span.className.split(/\s+/)).toContain('invisible');
      expect(span.textContent).toBe('');
    }
    passGate();
    const armed = screen.getByRole('button', { name: 'Tap again to remove' });
    expect(armed).toBe(gated);
    expect(armed.textContent).toBe('Tap again');
    expect(armed.className.split(/\s+/)).toContain('font-semibold');
    for (const cls of armed.className.split(/\s+/)) {
      expect(cls === 'border' || cls.startsWith('border-') || cls.startsWith('bg-'), cls).toBe(false);
    }
  });

  // AR DEC-2: the armed state is keyed by TARGET, not a boolean. Without that,
  // arming one row and single-tapping another destroys the second one.
  it('arming one game then tapping another re-arms instead of removing', async () => {
    const { userGamesAPI } = await import('@/lib/api');
    (userGamesAPI.getOwnedGames as ReturnType<typeof vi.fn>).mockResolvedValue(OWNED_GAMES);

    renderProfile();
    fireEvent.click(await screen.findByRole('button', { name: 'Remove Catan' }));
    fireEvent.click(screen.getByRole('button', { name: 'Remove Brass' }));

    expect(userGamesAPI.removeOwnedGame).not.toHaveBeenCalled();
    passGate();
    // The new target is armed (labeled 'Remove' — fork 7), the old one is back at rest.
    expect(screen.getByRole('button', { name: 'Tap again to remove' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Remove Catan' })).toBeInTheDocument();
    expect(armedAnnouncement()).toContain('Brass');
  });

  it('delete-pattern needs two taps, keyed per pattern', async () => {
    const { availabilityAPI } = await import('@/lib/api');
    h.patterns = PATTERNS;

    renderProfile();
    const trigger = await screen.findByRole('button', { name: 'Delete Monday schedule' });

    fireEvent.click(trigger);
    expect(availabilityAPI.deleteAvailability).not.toHaveBeenCalled();
    expect(trigger).toHaveAttribute('aria-pressed', 'true');

    // A different row must not commit the armed one.
    fireEvent.click(screen.getByRole('button', { name: 'Delete Tuesday schedule' }));
    expect(availabilityAPI.deleteAvailability).not.toHaveBeenCalled();

    passGate();
    fireEvent.click(screen.getByRole('button', { name: 'Tap again to confirm' }));
    await waitFor(() =>
      expect(availabilityAPI.deleteAvailability).toHaveBeenCalledWith('pattern-tue')
    );
  });

  // D-10: this one is a SLOW-OPERATION warning, so it is an ordinary informational
  // Modal and deliberately NOT on the destructive ladder. It still has to block, and
  // it still must not be a native browser prompt (88-29's census arms at zero).
  it('BGG import warns in an ordinary modal and imports only on Continue', async () => {
    const { userGamesAPI } = await import('@/lib/api');
    renderProfile();

    fireEvent.change(
      await screen.findByRole('textbox', { name: 'BoardGameGeek username' }),
      { target: { value: 'someone' } }
    );
    fireEvent.click(screen.getByRole('button', { name: 'Import Collection' }));

    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText(/may take a few minutes/)).toBeInTheDocument();
    expect(userGamesAPI.importBGGCollection).not.toHaveBeenCalled();

    // Neutral verb, not a destructive one — this is not a consequence gate.
    fireEvent.click(within(dialog).getByRole('button', { name: 'Continue' }));
    await waitFor(() =>
      expect(userGamesAPI.importBGGCollection).toHaveBeenCalledWith(SELF_UUID, 'someone')
    );
  });

  it('cancelling the BGG warning imports nothing', async () => {
    const { userGamesAPI } = await import('@/lib/api');
    renderProfile();

    fireEvent.change(
      await screen.findByRole('textbox', { name: 'BoardGameGeek username' }),
      { target: { value: 'someone' } }
    );
    fireEvent.click(screen.getByRole('button', { name: 'Import Collection' }));

    const dialog = await screen.findByRole('dialog');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));

    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(userGamesAPI.importBGGCollection).not.toHaveBeenCalled();
  });

  // The D-10 exclusion is only durable if the reason survives at the SITE. This pins
  // the marker itself, so a later "finish the migration" sweep cannot absorb the BGG
  // gate onto the ladder without first deleting an assertion.
  it('records the D-10 exclusion with a marker at the BGG site', async () => {
    const source = await import('node:fs/promises').then((fs) =>
      fs.readFile('src/app/userProfile/page.js', 'utf8')
    );
    expect(source).toContain('DECISION Phase 88-10 (D-10)');
  });

  // Req 11's real acceptance: ZERO native prompts survive in this file. The upstream
  // census gate grepped for the `window.`-qualified form and would have passed with
  // all four of these live (§11.1 / OI-8).
  it('leaves no native browser prompt in the file', async () => {
    const source = await import('node:fs/promises').then((fs) =>
      fs.readFile('src/app/userProfile/page.js', 'utf8')
    );
    // Built from fragments so this assertion cannot trip the phase's own grep gate.
    const bare = new RegExp(`(^|[^.a-zA-Z_$])${['con', 'firm'].join('')}\\(`, 'm');
    expect(source).not.toMatch(bare);
  });
});

// ---------------------------------------------------------------------------
// The G6 residue — F-359 / F-357 (plan 88-10 Task 4)
// ---------------------------------------------------------------------------
// The picker this replaces opened on click, closed only on a second click, and
// its options were plain <button>s unreachable by keyboard from the field. Every
// pin below is on behaviour the PRIMITIVE owns, so a regression to a hand-rolled
// panel fails here even if it looks identical.

describe('userProfile timezone picker (F-359)', () => {
  // The label is built from new Date(): pin a summer instant so America/New York reads EDT on any run date (the 2026-11-01 DST flip turned EDT into EST).
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-07-15T12:00:00Z'));
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('shows the current selection in the field and opens on focus', async () => {
    renderProfile();
    const field = await screen.findByRole('combobox', { name: 'Timezone' });

    expect(field).toHaveValue('America/New York (EDT)');
    expect(field).toHaveAttribute('aria-expanded', 'false');

    fireEvent.focus(field);
    expect(field).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByRole('listbox')).toBeInTheDocument();
  });

  it('closes on Escape and leaves focus on the field', async () => {
    const user = userEvent.setup();
    renderProfile();
    const field = await screen.findByRole('combobox', { name: 'Timezone' });

    // The query is set in ONE change event rather than typed character by
    // character: every keystroke re-filters the full IANA set and re-renders the
    // listbox, which is real work the assertion below does not care about.
    await user.click(field);
    fireEvent.change(field, { target: { value: 'Chicago' } });
    expect(screen.getByRole('listbox')).toBeInTheDocument();

    await user.keyboard('{Escape}');

    expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
    expect(field).toHaveFocus();
    expect(field).toHaveAttribute('aria-expanded', 'false');
    // The field falls back to the selection, not the abandoned query.
    expect(field).toHaveValue('America/New York (EDT)');
    expect(h.setTimezone).not.toHaveBeenCalled();
  });

  it('selects with arrow keys and Enter', async () => {
    const user = userEvent.setup();
    renderProfile();
    const field = await screen.findByRole('combobox', { name: 'Timezone' });

    await user.click(field);
    fireEvent.change(field, { target: { value: 'America/Chicago' } });

    await user.keyboard('{ArrowDown}');
    expect(field).toHaveAttribute('aria-activedescendant');

    await user.keyboard('{Enter}');
    expect(h.setTimezone).toHaveBeenCalledWith('America/Chicago', { onSaveFailed: expect.any(Function) });
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
  });

  it('groups the options by region', async () => {
    const user = userEvent.setup();
    renderProfile();

    const field = await screen.findByRole('combobox', { name: 'Timezone' });
    await user.click(field);
    fireEvent.change(field, { target: { value: 'America/Chicago' } });

    const listbox = screen.getByRole('listbox');
    expect(within(listbox).getByRole('group')).toHaveAccessibleName('America');
  });
});

describe('userProfile two-tap armed state (F-357)', () => {
  // The armed disposition must CLEAR when the control disarms, not just when the
  // action commits — an aria-pressed left true on a reverted trigger tells a screen
  // reader the control is still armed when it is not. OW-2 A (89.6-04): no window ends it; a
  // disarm does.
  it('OW-2 (89.6-04): an armed collection Remove stays pressed after 60 s; a press outside it drops aria-pressed and says Confirmation cancelled.', async () => {
    vi.useFakeTimers();
    try {
      const { userGamesAPI } = await import('@/lib/api');
      (userGamesAPI.getOwnedGames as ReturnType<typeof vi.fn>).mockResolvedValue(
        OWNED_GAMES
      );

      renderProfile();
      await vi.waitFor(() =>
        expect(screen.getByRole('button', { name: 'Remove Catan' })).toBeInTheDocument()
      );

      fireEvent.click(screen.getByRole('button', { name: 'Remove Catan' }));
      // F9b: armed first inside its gate, named for the game, then the wait (X69, 88.9-67).
      expect(screen.getByRole('button', { name: 'Remove Catan, wait 3 seconds' })).toHaveAttribute(
        'aria-pressed',
        'true'
      );

      // The wait, then a minute: still armed and live.
      await act(async () => {
        vi.advanceTimersByTime(CONFIRM_DELAY_MS + 60_000);
      });
      expect(screen.getByRole('button', { name: 'Tap again to remove' })).toHaveAttribute(
        'aria-pressed',
        'true'
      );

      fireEvent.mouseDown(document.body);

      const reverted = screen.getByRole('button', { name: 'Remove Catan' });
      expect(reverted).not.toHaveAttribute('aria-pressed');
      const said = screen
        .getAllByRole('status')
        .filter((region) => region.textContent === 'Confirmation cancelled.');
      expect(said).toHaveLength(1);
      expect(userGamesAPI.removeOwnedGame).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  // OW-2 (89.6-04 Task 3): the collection card is memoised and takes selected values, not the gate's
  // spread, so the gate's Escape and focus-leaving handlers have to be threaded onto its button.
  it('OW-2 (89.6-04): Escape on an armed collection Remove disarms it, keeps focus on it and says Confirmation cancelled.', async () => {
    vi.useFakeTimers();
    try {
      const { userGamesAPI } = await import('@/lib/api');
      (userGamesAPI.getOwnedGames as ReturnType<typeof vi.fn>).mockResolvedValue(
        OWNED_GAMES
      );

      renderProfile();
      await vi.waitFor(() =>
        expect(screen.getByRole('button', { name: 'Remove Catan' })).toBeInTheDocument()
      );

      const remove = screen.getByRole('button', { name: 'Remove Catan' });
      remove.focus();
      fireEvent.click(remove);
      await act(async () => {
        vi.advanceTimersByTime(CONFIRM_DELAY_MS);
      });
      const armed = screen.getByRole('button', { name: 'Tap again to remove' });
      expect(armed).toHaveAttribute('aria-pressed', 'true');

      // fireEvent returns false when the handler called preventDefault: the key is claimed.
      expect(fireEvent.keyDown(armed, { key: 'Escape' })).toBe(false);

      const resting = screen.getByRole('button', { name: 'Remove Catan' });
      expect(resting).not.toHaveAttribute('aria-pressed');
      expect(document.activeElement).toBe(resting);
      const said = screen
        .getAllByRole('status')
        .filter((region) => region.textContent === 'Confirmation cancelled.');
      expect(said).toHaveLength(1);
      expect(userGamesAPI.removeOwnedGame).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it('OW-2 (89.6-04): focus leaving an armed collection Remove disarms it; a null relatedTarget does not', async () => {
    vi.useFakeTimers();
    try {
      const { userGamesAPI } = await import('@/lib/api');
      (userGamesAPI.getOwnedGames as ReturnType<typeof vi.fn>).mockResolvedValue(
        OWNED_GAMES
      );

      renderProfile();
      await vi.waitFor(() =>
        expect(screen.getByRole('button', { name: 'Remove Catan' })).toBeInTheDocument()
      );

      const remove = screen.getByRole('button', { name: 'Remove Catan' });
      remove.focus();
      fireEvent.click(remove);
      await act(async () => {
        vi.advanceTimersByTime(CONFIRM_DELAY_MS);
      });
      const armed = screen.getByRole('button', { name: 'Tap again to remove' });

      // A null relatedTarget is ambiguous (a press over non-focusable chrome), so it never disarms.
      fireEvent.focusOut(armed, { relatedTarget: null });
      expect(screen.getByRole('button', { name: 'Tap again to remove' })).toHaveAttribute(
        'aria-pressed',
        'true'
      );

      // Focus moving to any other control on the page is the person leaving.
      const other = screen.getAllByRole('button').find((button) => button !== armed);
      expect(other).toBeDefined();
      fireEvent.focusOut(armed, { relatedTarget: other });

      expect(screen.getByRole('button', { name: 'Remove Catan' })).not.toHaveAttribute('aria-pressed');
      const said = screen
        .getAllByRole('status')
        .filter((region) => region.textContent === 'Confirmation cancelled.');
      expect(said).toHaveLength(1);
      expect(userGamesAPI.removeOwnedGame).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  // PIX-1 / A-49 (88.9-52, owner condition met: the picture pass measured a hitch with 120 games).
  // Each card renders its one SafeImage, so the stub's call count is the number of card renders.
  // Before the memoised card every mounted card rendered on every countdown tick (30 of 30).
  it('A-49 (88.9-52): a countdown tick re-renders the armed collection card only, not the other 29', async () => {
    vi.useFakeTimers();
    try {
      const { userGamesAPI } = await import('@/lib/api');
      const SafeImageStub = (await import('@/app/components/SafeImage')).default as unknown as ReturnType<typeof vi.fn>;
      const thirty = Array.from({ length: 30 }, (_, i) => ({ id: 'g' + i, name: 'Game ' + i, image_url: null }));
      (userGamesAPI.getOwnedGames as ReturnType<typeof vi.fn>).mockResolvedValue(thirty);

      renderProfile();
      await vi.waitFor(() => expect(screen.getByRole('button', { name: 'Show all 30 games' })).toBeInTheDocument());
      fireEvent.click(screen.getByRole('button', { name: 'Show all 30 games' }));
      expect(screen.getAllByRole('button', { name: /^Remove Game \d+$/ })).toHaveLength(30);

      const perStep: number[] = [];
      SafeImageStub.mockClear();
      fireEvent.click(screen.getByRole('button', { name: 'Remove Game 7' }));
      perStep.push(SafeImageStub.mock.calls.length);
      expect(screen.getByRole('button', { name: 'Remove Game 7, wait 3 seconds' })).toBeInTheDocument();
      // Three ticks: Wait (2), Wait (1), then the live label.
      for (let tick = 0; tick < 3; tick += 1) {
        SafeImageStub.mockClear();
        await act(async () => {
          vi.advanceTimersByTime(1000);
        });
        perStep.push(SafeImageStub.mock.calls.length);
      }
      // The control went live, so the ticks really ran.
      expect(screen.getByRole('button', { name: 'Tap again to remove' })).toHaveAttribute('aria-pressed', 'true');
      // On arm and on each tick: the armed card renders (at least once), the other 29 do not.
      for (const count of perStep) {
        expect(count, 'card renders per step: ' + perStep.join(', ')).toBeGreaterThanOrEqual(1);
        expect(count, 'card renders per step: ' + perStep.join(', ')).toBeLessThanOrEqual(2);
      }
    } finally {
      vi.useRealTimers();
    }
  });
});

// ---------------------------------------------------------------------------
// Req 12 / OI-5 — one register for this surface's receipts (plan 88-10 Task 3)
// ---------------------------------------------------------------------------
// §6.2's contract is `{Object} {past-tense verb}`: no "successfully", no
// exclamation mark, <=4 words. These pin the EXACT strings, because the failure
// mode OI-5 exists to close is drift back to a chattier voice one string at a
// time — which no shape-based assertion would catch.

describe('userProfile toast register (OI-5)', () => {
  installGateClock();

  // AMENDED Phase 88.9-24 (save-feedback rule 3): was 'converges the username receipt', which
  // asserted the success toast. The receipt is now an inline caption in a polite region that is
  // mounted empty BEFORE the editor opens; the node is captured first and compared after, never
  // picked by index or by its text after the save (either would pass an in-branch placement).
  it('save-feedback rule 3 (88.9): a username save shows Username updated under the username row in a polite status region that was mounted empty before the save, and no toast', async () => {
    const { usersAPI } = await import('@/lib/api');
    (usersAPI.updateUsername as ReturnType<typeof vi.fn>).mockResolvedValue({
      username: 'Renamed',
    });

    renderProfile();
    const pencil = await screen.findByRole('button', { name: 'Edit username' });
    const region = screen.getByTestId('username-receipt');
    expect(region).toHaveAttribute('role', 'status');
    expect(region.textContent).toBe('');
    fireEvent.click(pencil);
    fireEvent.change(screen.getByRole('textbox', { name: 'Username' }), {
      target: { value: 'Renamed' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(() => expect(screen.getByTestId('username-receipt')).toHaveTextContent('Username updated'));
    expect(screen.getByTestId('username-receipt')).toBe(region);
    expect(screen.getByText('Username updated').closest('[role="status"]')).toBe(region);
    // Visible: the region drops its sr-only class once it holds text, in the matrix's success ink.
    expect(region).not.toHaveClass('sr-only');
    expect(region).toHaveClass('text-content-status-success');
    expect(toastMock().success).not.toHaveBeenCalled();
    // Cross note 4: a rule-3 receipt is spoken by its own region, never also by the root announcer.
    expect(vi.mocked(announceStatus)).not.toHaveBeenCalled();

    // The lifetime of the toast it replaced, then gone.
    act(() => {
      vi.advanceTimersByTime(4000);
    });
    expect(region.textContent).toBe('');
  });

  it('converges the Google Calendar receipt', async () => {
    const { googleCalendarAPI } = await import('@/lib/api');
    (googleCalendarAPI.getStatus as ReturnType<typeof vi.fn>).mockResolvedValue({
      connected: true,
    });

    renderProfile();
    fireEvent.click(await screen.findByRole('button', { name: 'Disconnect Calendar' }));
    const dialog = await screen.findByRole('dialog');
    passGate();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Disconnect' }));

    // AMENDED Phase 88.9-24 (save-feedback rule 2): no success toast; the root announcer speaks it once.
    await waitFor(() =>
      expect(vi.mocked(announceStatus)).toHaveBeenCalledWith('Google Calendar disconnected')
    );
    expect(vi.mocked(announceStatus)).toHaveBeenCalledTimes(1);
    expect(toastMock().success).not.toHaveBeenCalled();
  });

  it('converges the pattern-deleted receipt', async () => {
    h.patterns = PATTERNS;
    renderProfile();

    const trigger = await screen.findByRole('button', { name: 'Delete Monday schedule' });
    fireEvent.click(trigger);
    passGate();
    fireEvent.click(screen.getByRole('button', { name: 'Tap again to confirm' }));

    // AMENDED Phase 88.9-24 (save-feedback rule 2): no success toast; the root announcer speaks it once.
    await waitFor(() => expect(vi.mocked(announceStatus)).toHaveBeenCalledWith('Pattern deleted'));
    expect(vi.mocked(announceStatus)).toHaveBeenCalledTimes(1);
    expect(toastMock().success).not.toHaveBeenCalled();
  });

  it('gives the collection mutations a receipt in the same register', async () => {
    const { userGamesAPI } = await import('@/lib/api');
    (userGamesAPI.getOwnedGames as ReturnType<typeof vi.fn>).mockResolvedValue(OWNED_GAMES);

    renderProfile();
    fireEvent.click(await screen.findByRole('button', { name: 'Remove Catan' }));
    passGate();
    fireEvent.click(screen.getByRole('button', { name: 'Tap again to remove' }));

    // AMENDED Phase 88.9-24 (save-feedback rule 2): no success toast; the root announcer speaks it once.
    await waitFor(() => expect(vi.mocked(announceStatus)).toHaveBeenCalledWith('Game removed'));
    expect(vi.mocked(announceStatus)).toHaveBeenCalledTimes(1);
    expect(toastMock().success).not.toHaveBeenCalled();
  });

  // The register is a contract, not four hand-checked strings: this reads every
  // success string the file emits and holds them ALL to §6.2, so a sixth added
  // later cannot quietly arrive in the old voice.
  // AMENDED Phase 88.9-24 (save-feedback rules 2/3): the success strings left the toaster — six are
  // spoken by the root announcer and Username updated is an inline receipt — so the scan reads all
  // three call shapes. The contract and the floor of 7 are unchanged.
  it('holds every success string on this surface to the §6.2 contract', async () => {
    const source = await import('node:fs/promises').then((fs) =>
      fs.readFile('src/app/userProfile/page.js', 'utf8')
    );
    const strings = [
      ...source.matchAll(/(?:toast\.success|announceStatus|showReceipt)\((['"`])([^'"`]*)\1\)/g),
    ].map((match) => match[2]);

    expect(strings.length).toBeGreaterThanOrEqual(7);
    for (const value of strings) {
      expect(value).not.toMatch(/successfully/i);
      expect(value).not.toContain('!');
      expect(value.split(' ').length).toBeLessThanOrEqual(4);
    }
  });

  it('records the D-14 self-stating-toggle exemption at the switch cluster', async () => {
    const source = await import('node:fs/promises').then((fs) =>
      fs.readFile('src/app/userProfile/page.js', 'utf8')
    );
    expect(source).toContain('DECISION Phase 88-10 (D-14)');
  });
});

// Req 5's acceptance criterion, and the composed audit DEF-88-12-04 asks for: the
// primitives' own suites audit them with trivial children and cannot see a
// violation living in a CONSUMER's composed content — which is where the three
// this run found (an unnamed select, two unnamed phone fields) all lived.
describe('userProfile a11y audit', () => {
  // 88-19: the 15s budget below is now on ALL THREE audits, not just the
  // listbox one. Its reason ("an axe pass over a ~2000-line page is seconds of
  // real work, and under the full suite it does not fit the 5s default")
  // applies identically to these two, and 88-19 both grew the page and added
  // 18 tests to this file. One full-suite run failed once and passed three
  // times on identical code; the failure was not attributable from the
  // captured output, and this is the file's own documented flake shape.
  it('passes an axe audit on the default surface', async () => {
    const { container } = renderProfile();
    await screen.findByRole('switch', { name: 'New Event email notifications' });
    expect(await axe(container)).toHaveNoViolations();
  }, 15000);

  // The closed picker is trivially clean and proves nothing; the open listbox is
  // where the combobox pattern's wiring can actually be wrong. Filtered first so
  // the audit runs over a handful of options, not the whole IANA set.
  // The 15s budget is deliberate: an axe pass over a ~2000-line page is seconds of
  // real work, and under the full suite it does not fit the 5s default. Dropping it
  // makes this test flaky under load, not faster.
  it('passes an axe audit with the timezone listbox open', async () => {
    const { container } = renderProfile();

    const field = await screen.findByRole('combobox', { name: 'Timezone' });
    fireEvent.focus(field);
    fireEvent.change(field, { target: { value: 'America/Chicago' } });
    expect(screen.getByRole('listbox')).toBeInTheDocument();

    expect(await axe(container)).toHaveNoViolations();
  }, 15000);

  it('passes an axe audit with the SMS-entitled surface composed in', async () => {
    const { container } = renderProfile({ sms_enabled: true, phone_verified: false });
    await screen.findByRole('switch', { name: 'New Event SMS notifications' });
    expect(await axe(container)).toHaveNoViolations();
  }, 15000);
});

// ===========================================================================
// Plan 88-19 — Req 1 (the 16px iOS focus-zoom floor)
// ===========================================================================
// Swept, not enumerated, for the reason 88-20 gives on the same pin in
// gameDetail: the failure this phase closes is not "control X is 12px", it is
// "nothing notices when a sub-16px control lands". A named-control pin goes
// green forever the moment an eighth availability field is added.
//
// jsdom compiles no Tailwind, so a computed font-size is meaningless here — the
// assertion is on the class contract the `Input`/`SelectControl` primitives
// supply (`text-base`, unconditional, no breakpoint variant).
//
// NOTE for whoever extends this: the plan's shell gate
// (`! grep -nE "<(input|select|textarea)[^>]*text-(xs|sm)"`) is line-based and
// every control in this file is written across multiple lines, so it can never
// match — it passed before any of this work was done. These pins are the real
// gate. Do not delete them in favour of the grep.
// ---------------------------------------------------------------------------

/** Every form control currently in the document, portal-included. */
function allControls(): HTMLElement[] {
  return Array.from(
    document.body.querySelectorAll<HTMLElement>('input, select, textarea')
  );
}

function sizeOffenders(): string[] {
  return allControls()
    .filter((c) => /\btext-(xs|sm)\b/.test(c.className))
    .map((c) => `${c.tagName.toLowerCase()}#${c.id || '(no id)'}: ${c.className}`);
}

function unsizedTextEntry(): string[] {
  // The availability "Mark as available" checkbox is excluded BY TYPE, not by
  // name: iOS focus-zoom is a text-entry behaviour and the primitive's
  // `block w-full p-2` would stretch the box across the form. See the marker at
  // its call site.
  return allControls()
    .filter((c) => !(c instanceof HTMLInputElement && c.type === 'checkbox'))
    .filter((c) => !/\btext-base\b/.test(c.className))
    .map((c) => `${c.tagName.toLowerCase()}#${c.id || '(no id)'}: ${c.className}`);
}

/**
 * Open every control-bearing surface reachable from the DEFAULT tab: the
 * username editor, the recurring-schedule form and the BGG search panel. The
 * phone controls come from `sms_enabled`, so the caller supplies that.
 *
 * The Specific Dates form is deliberately NOT here — Radix unmounts the
 * inactive tab panel, so the two forms cannot be open at once. It has its own
 * test below.
 */
async function openDefaultTabControls(user: ReturnType<typeof userEvent.setup>) {
  await user.click(await screen.findByRole('button', { name: 'Edit username' }));
  await user.click(screen.getByRole('button', { name: '+ Add Schedule' }));
  await user.click(screen.getByRole('button', { name: '+ Add from BGG' }));
}

describe('userProfile form controls (Req 1 — the 16px floor)', () => {
  // UI review 2026-09-30 (Top Fix 2, WINDOWS #33): the Edit-username pencil was a bare emoji
  // button (~20x24). It now carries the same negative-margin 44px idiom as the SMS banner
  // dismiss, so the tap target grows; the glyph shifts ~4px right because the -8px margin
  // consumes the row's gap-2 (page.js says the same). Pinned on the class idiom because jsdom
  // has no layout. 88.6.1-53 (V-1a / AC-23): the ring is INSET, so it can no longer paint over
  // the last letter of the name; the geometry half is measured in a real browser by
  // e2e/profile-pencil-ring.spec.ts, not left to the owner's device check. Review #215: the
  // title is the ONE name source; the glyph is hidden, so the name is not read twice.
  it('the Edit-username pencil carries the 44px tap-target idiom, ring inset, one name source (88.6.1-53, V-1a)', async () => {
    renderProfile();
    const pencil = await screen.findByRole('button', { name: 'Edit username' });
    // AMENDED Phase 89.6-27 (O-M4-pencil), owner pick O-M4 = Fixed+ (2026-11-22): The box stays 44px,
    // and the icon inside grows with the text up to 32px. The box classes are the px ones now; the
    // inset ring is asserted exactly as before.
    for (const cls of ['-m-2', 'inline-flex', 'min-h-[44px]', 'min-w-[44px]', 'items-center', 'justify-center', 'leading-none', 'focus:outline-hidden']) {
      expect(pencil.className.split(/\s+/)).toContain(cls);
    }
    expectFocusRingInset(pencil, 'Edit username');
    // One name source: no aria-label, the title names it, and every glyph is aria-hidden.
    expect(pencil).not.toHaveAttribute('aria-label');
    expect(pencil).toHaveAttribute('title', 'Edit username');
    const hidden = pencil.querySelector('span[aria-hidden="true"]');
    expect(hidden).not.toBeNull();
    expect((pencil.textContent ?? '').length).toBeGreaterThan(0);
    expect(hidden?.textContent).toBe(pencil.textContent);
  });

  it('carries no sub-16px size class on any control', async () => {
    const user = userEvent.setup();
    renderProfile({ sms_enabled: true, phone_verified: false });
    await openDefaultTabControls(user);

    // Guard against the sweep silently passing over an empty set.
    expect(allControls().length).toBeGreaterThanOrEqual(10);
    expect(sizeOffenders()).toEqual([]);
  });

  it('renders every text-entry control at text-base', async () => {
    const user = userEvent.setup();
    renderProfile({ sms_enabled: true, phone_verified: false });
    await openDefaultTabControls(user);

    expect(unsizedTextEntry()).toEqual([]);
  });

  it('holds the Specific Dates form to the same floor', async () => {
    const user = userEvent.setup();
    renderProfile();

    await user.click(await screen.findByRole('tab', { name: 'Specific Dates' }));
    await user.click(await screen.findByRole('button', { name: '+ Add Override' }));

    // 3 date/time controls + the excluded checkbox, plus the timezone combobox
    // and the reminder select that render on every tab.
    expect(allControls().length).toBeGreaterThanOrEqual(6);
    expect(sizeOffenders()).toEqual([]);
    expect(unsizedTextEntry()).toEqual([]);
  });

  it('holds the verify-code step to the same floor', async () => {
    renderProfile({ sms_enabled: true, phone_verified: false });

    const phone = await screen.findByRole('textbox', { name: 'Phone number' });
    // A real, parseable US number: libphonenumber rejects the 555-01xx
    // fictional range, so "Save & Verify" stays disabled with a 555 number and
    // the flow never advances.
    fireEvent.change(phone, { target: { value: '+1 415 555 2671' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save & Verify' }));

    await screen.findByRole('textbox', { name: 'Verification code' });
    expect(sizeOffenders()).toEqual([]);
    expect(unsizedTextEntry()).toEqual([]);
  });

  // The one fix that would satisfy a naive reading of Req 1 and still ship the
  // blocker: `md:` is the breakpoint phones sit BELOW, so a size variant applies
  // the un-zoomable size to desktop and the zooming size to the phone. Two
  // controls on this surface shipped exactly that.
  //
  // Asserted over the RENDERED controls rather than by grepping the source, on
  // purpose: a source grep for the offending utility also matches the comment
  // that explains why it is banned, and the surrounding prose in this file.
  // Two other elements on this surface legitimately carry a breakpoint size
  // (a body <p> and two `.btn` labels) and are Req 8 / the `.btn` census's, not
  // Req 1's — a file-wide grep could not tell them apart from a control.
  it('never promotes a control to 16px at a breakpoint', async () => {
    const user = userEvent.setup();
    renderProfile({ sms_enabled: true, phone_verified: false });
    await openDefaultTabControls(user);

    const variantSized = allControls()
      .filter((c) => /\b[a-z]+:text-[a-z0-9]+\b/.test(c.className))
      .map((c) => `${c.tagName.toLowerCase()}#${c.id || '(no id)'}: ${c.className}`);
    expect(variantSized).toEqual([]);
  });
});

// ===========================================================================
// Plan 88-19 — Req 2 (the type scale, UI-SPEC §4.1/§4.2)
// ===========================================================================
// Sizes and weights are asserted from the SOURCE rather than from rendered
// nodes: several of these headings live behind a tab or a toggle, and a pin
// that only sees the mounted half is a pin that goes green while the other half
// drifts.
// ---------------------------------------------------------------------------

async function pageSource() {
  return import('node:fs/promises').then((fs) =>
    fs.readFile('src/app/userProfile/page.js', 'utf8')
  );
}

describe('userProfile type scale (Req 2)', () => {
  it('renders exactly one h1, at the Display role', async () => {
    renderProfile();
    await screen.findByRole('heading', { name: 'Notification Preferences' });

    const h1s = Array.from(document.querySelectorAll('h1'));
    expect(h1s).toHaveLength(1);
    expect(h1s[0].className).toMatch(/\btext-3xl\b/);
    expect(h1s[0].className).toMatch(/\bfont-bold\b/);
  });

  // AMENDED Phase 88.6-17 (D-04 / D-05). The three pins below used to read RAW
  // `<hN className="…">` opening tags. All fourteen headings on this surface now
  // render through `<Heading>`, so a raw-tag scan matches ZERO — every one of them
  // would have gone green while asserting nothing about a single heading, which is
  // the "gate that stops measuring" failure this phase keeps finding. They are
  // RE-AIMED at the primitive rather than deleted: the tree-wide rule lives in
  // `typeScaleTouchedSurfaces.test.ts`, but this file is the per-surface guard and
  // a surface with no guard is how a fifth size creeps back into one page.
  //
  // The FOUND-COUNT floor is the anti-vacuity half and is load-bearing: without it
  // a scanner that matched nothing would satisfy every `for` loop below.
  const headingTags = (source: string) =>
    [...source.matchAll(/<Heading\s([^>]*)>/g)].map((m) => m[1]);

  it('renders every heading through the primitive, none raw', async () => {
    const source = await pageSource();
    // Raw heading TAGS survive only inside comment prose (the `DECISION Phase 88-19`
    // block and the inline-editor marker), which is why the count is taken on tags
    // that carry a className — prose does not.
    const raw = [...source.matchAll(/<h[1-6]\s[^>]*className="([^"]*)"/g)];
    expect(raw.map((m) => m[0])).toEqual([]);
    // 14 -> 15 (Phase 88.6.1-79): the withdrawn identity arm's page heading, a second `level={1}`
    // TAG in source; only one of the two arms is ever mounted, so the page renders one h1.
    // AMENDED Phase 88.9-68 (X58, owner R2: It has no title): 15 -> 16, the search panel's title
    // (Search BoardGameGeek, level 3 on the body rung, as the import box's title beside it).
    expect(headingTags(source).length).toBe(16);
  });

  // §4.2 states 600 as a PROHIBITION, not a preference, and D-01 gives it exactly
  // one home — the Button primitive. On the primitive the weight comes from the cva
  // base, so the way 600 could come back is a caller OVERRIDE.
  it('pairs no heading with an off-scale weight override', async () => {
    const source = await pageSource();
    const offenders = headingTags(source).filter((attrs) =>
      /\bfont-(?:medium|semibold|normal)\b/.test(attrs)
    );
    expect(offenders).toEqual([]);
  });

  // The whole point of a 4-size working set is that a fifth size cannot creep back
  // in. `text-lg` (18) and `text-2xl` (24) were both on this surface.
  it('keeps every heading inside the working set', async () => {
    const source = await pageSource();
    const tags = headingTags(source);
    expect(tags.length).toBe(16); // AMENDED Phase 88.9-68 (X58): 15 -> 16, the search panel's title
    const offenders = tags.filter((attrs) =>
      /\b(?:[a-z]+:)?text-(?:lg|2xl|4xl|5xl)\b/.test(attrs)
    );
    expect(offenders).toEqual([]);
  });

  it('gives every heading an explicit size and an explicit level', async () => {
    const source = await pageSource();
    const tags = headingTags(source);
    expect(tags.length).toBe(16); // AMENDED Phase 88.9-68 (X58): 15 -> 16, the search panel's title
    for (const attrs of tags) {
      // UI-SPEC §4.4: every migrated call site records its rung rather than
      // inheriting one from the level.
      expect(attrs, attrs).toMatch(/\bsize="(?:display|heading|body|label)"/);
      expect(attrs, attrs).toMatch(/\blevel=\{[1-6]\}/);
    }
  });

  // P4. The level distribution is the thing the migration must not move, and it is
  // asserted HERE per surface as well as tree-wide in `typeScaleTouchedSurfaces`.
  it('preserves the level distribution across the migration', async () => {
    const source = await pageSource();
    const counts: Record<string, number> = {};
    for (const attrs of headingTags(source)) {
      const lvl = /\blevel=\{([1-6])\}/.exec(attrs)?.[1] as string;
      counts[lvl] = (counts[lvl] ?? 0) + 1;
    }
    // '1': 1 -> 2 (Phase 88.6.1-79): the withdrawn identity arm's heading; the two arms are exclusive.
    // AMENDED Phase 88.9-68 (X58, owner R2: It has no title): '3': 4 -> 5, the search panel's title.
    expect(counts).toEqual({ '1': 2, '2': 7, '3': 5, '4': 2 });
  });

  // The two h4s at 16 are the one judgement D-04's table does not make for us.
  it('renders the two h4 sub-headings on the body rung', async () => {
    const source = await pageSource();
    const h4s = headingTags(source).filter((a) => /\blevel=\{4\}/.test(a));
    expect(h4s).toHaveLength(2);
    for (const attrs of h4s) expect(attrs).toMatch(/\bsize="body"/);
  });

  // A-1: the page title WRAPS. `Heading`'s base is `wrap-break-word` with `max-w-full`
  // (AMENDED Phase 89.6-06 (heading-wrap): it was `wrap-anywhere`), and a call-site
  // `truncate` would be a clip policy fighting it.
  it('leaves no clip utility on the page title', async () => {
    const source = await pageSource();
    const h1 = headingTags(source).filter((a) => /\blevel=\{1\}/.test(a));
    // 1 -> 2 (Phase 88.6.1-79): the healthy heading and the withdrawn arm's (exclusive arms); both wrap.
    expect(h1).toHaveLength(2);
    for (const attrs of h1) {
      expect(attrs).not.toMatch(/\b(?:truncate|line-clamp-\d|text-ellipsis|whitespace-nowrap)\b/);
    }
  });

  // Plan 08 re-pointed `ModalAction` at `Button` internally and left the call-site
  // API untouched, so a sweep that "helpfully" converted these to `<Button>` would
  // break the contract that plan preserved. Pinned so the non-change is visible.
  it('leaves the two `Modal.Action` call sites on their own API', async () => {
    const source = await pageSource();
    // Matched to end-of-line, not to the first `>`: an arrow function in the handler
    // carries a `>` of its own, and a `[^>]*` form truncates there and pins a prefix.
    const actions = [...source.matchAll(/<Modal\.Action\s.*$/gm)].map((m) => m[0]);
    expect(actions).toEqual([
      '<Modal.Action variant="secondary" onClick={() => setBggImportPromptOpen(false)}>',
      '<Modal.Action variant="primary" onClick={importBGGCollection}>',
    ]);
  });

  // §3.4 rule 3 / AC-3: on a `.btn` element `text-*`, `p*-`, `font-*`, `rounded-*`
  // and `gap-*` are DEAD, so carrying one is a lie about what paints.
  it('leaves no dead class on any `Button` in this file', async () => {
    const source = await pageSource();
    // 88.9-52 (CodeQL alert 6, js/redos): an attribute line is spaces or tabs, then a non-space, then
    // the rest of the line. The earlier form let the leading run and the rest of the line both take
    // the same spaces and newlines, which backtracks without bound on a hostile input. Same matches
    // on this file (18 of 18, compared when this was written).
    const buttons = [...source.matchAll(/<Button\n((?:[ \t]+\S[^\n]*\n)*?)[ \t]*>/g)].map((m) => m[1]);
    expect(buttons.length).toBeGreaterThanOrEqual(13);
    for (const attrs of buttons) {
      const cls = /className="([^"]*)"/.exec(attrs)?.[1] ?? '';
      for (const token of cls.split(/\s+/).filter(Boolean)) {
        expect(
          /^(?:[a-z0-9]+:)?(?:text-(?:xs|sm|base|lg|xl|2xl|3xl)|p[xytrbl]?-[\w.]+|font-(?:medium|semibold|bold)|rounded(?:-[\w.]+)?|gap-[\w.]+)$/.test(
            token
          ),
          `${token} is dead on a .btn element`
        ).toBe(false);
      }
    }
  });

  // Req 2's other half. The four survivors are the Google brand mark, which is
  // art rather than theme — each is tagged for 88-29's exemption list, and the
  // tag is what this pin proves is still there.
  it('leaves no untagged raw hex in the file', async () => {
    const source = await pageSource();
    const untagged = source
      .split('\n')
      .filter((line) => /#[0-9a-fA-F]{3,6}\b/.test(line))
      .filter((line) => !line.includes('TODO(88-29)'));
    expect(untagged).toEqual([]);
  });
});


// ===========================================================================
// Plan 88-19 — Req 7 (microcopy, UI-SPEC §6.1/§6.3)
// ===========================================================================

describe('userProfile microcopy (Req 7)', () => {
  it('names what is loading in every loading string', async () => {
    const source = await pageSource();
    // Anything that renders a bare progressive verb with no object.
    expect(source).not.toMatch(/>\s*(Loading|Checking)\.\.\.\s*</);
    expect(source).not.toMatch(/loading data/i);
  });

  // T-88-19-02 / ASVS V7: the page's error branch used to render the raw
  // upstream message as its entire body, with no action offered. Asserted at
  // RUNTIME rather than by grepping the source — a source grep for the
  // interpolation also matches the marker that explains why it was removed.
  //
  // AMENDED Phase 88.6-17 (AC-2 convert-on-touch): the developer half of this pin
  // moved CHANNEL. It used to assert `console.error` was called; the report is now a
  // Sentry breadcrumb via `logger.info`, emitted from a guarded top-level effect rather
  // than from the render body. The PROPERTY is unchanged and is what is asserted — the
  // upstream text reaches the developer and never the person — so this is a re-aim, not
  // a weakening. Asserting the new channel rather than deleting the half is deliberate:
  // an in-place swap here would have flooded the session's finite breadcrumb buffer, and
  // a pin that stopped watching would not have noticed the report disappearing entirely.
  it('renders designed copy, not the raw error, when the session errors', async () => {
    h.authError = new Error('ECONNREFUSED 10.0.0.4:5432 — pool exhausted');
    renderProfile();

    expect(
      await screen.findByText("We couldn't load your profile")
    ).toBeInTheDocument();
    // The upstream text reaches the developer, never the person.
    expect(screen.queryByText(/ECONNREFUSED/)).not.toBeInTheDocument();
    expect(screen.queryByText(/pool exhausted/)).not.toBeInTheDocument();
    await waitFor(() =>
      expect(loggerMock().info).toHaveBeenCalledWith(
        'Auth0 session error on /userProfile:',
        expect.objectContaining({ message: expect.stringContaining('ECONNREFUSED') })
      )
    );
    // And the raw console channel this file used to write to is gone.
    expect(loggerMock().error).not.toHaveBeenCalled();
  });

  // AC-2: the effect is GUARDED. Without the `if (!error) return;` it would fire on every
  // error-free load and evict the session's other breadcrumbs.
  it('files no session-error breadcrumb on an error-free load', async () => {
    renderProfile();
    await screen.findByRole('heading', { name: 'Notification Preferences' });
    expect(loggerMock().info).not.toHaveBeenCalledWith(
      'Auth0 session error on /userProfile:',
      expect.anything()
    );
  });

  // The branch was also a dead end — one red line and nothing to click.
  it('offers a way out of the session-error screen', async () => {
    h.authError = new Error('boom');
    renderProfile();
    expect(
      await screen.findByRole('button', { name: 'Reload page' })
    ).toBeInTheDocument();
  });

  // Errors state what failed AND what to do next (§6.1). Deliberately worded so
  // 88-25's negative "failed to load" gate on this file stays green.
  it('states the next step on the preference-reset failure', async () => {
    const source = await pageSource();
    expect(source).not.toContain('Failed to reset');
    expect(source).toContain("Couldn't reset — try again.");
  });
});


// ===========================================================================
// Plan 88-19 — DEF-88-10-02: the save-status slot is keyed, not single
// ===========================================================================
// D-14 exempts these toggles from a success toast precisely BECAUSE the row's
// own Saving/Saved indicator covers the round trip. A single-slot status made
// that indicator lie the moment a second toggle was flipped: the first row's
// "Saving…" vanished with no receipt, and its unkeyed 2s timer could clear the
// SECOND row's indicator early. Both halves are pinned here.
// ---------------------------------------------------------------------------

describe('userProfile save-status slots (DEF-88-10-02)', () => {
  // The first test below parks the sender on a promise it controls. The global
  // `vi.clearAllMocks()` clears CALLS, not IMPLEMENTATIONS, so without this the
  // parked promise leaks into every later test and nothing ever resolves.
  // Restored on both sides so a describe appended after this one is safe too.
  async function restoreSender() {
    const { usersAPI } = await import('@/lib/api');
    (usersAPI.updateNotificationPreferences as ReturnType<typeof vi.fn>).mockResolvedValue({});
  }
  beforeEach(restoreSender);
  afterEach(restoreSender);

  /** The status cell text for one notification row, or '' when at rest. */
  function rowStatusText(label: string) {
    const row = screen.getByText(label).closest('div.py-3') as HTMLElement;
    return row.textContent ?? '';
  }

  it('keeps a second row’s receipt from erasing the first', async () => {
    const { usersAPI } = await import('@/lib/api');
    // Both requests stay in flight so BOTH rows must show "Saving…" at once —
    // the exact state the single slot could not represent.
    const pending: Array<() => void> = [];
    (usersAPI.updateNotificationPreferences as ReturnType<typeof vi.fn>).mockImplementation(
      () => new Promise<void>((resolve) => pending.push(() => resolve()))
    );

    renderProfile();
    fireEvent.click(await screen.findByRole('switch', { name: 'New Event email notifications' }));
    fireEvent.click(screen.getByRole('switch', { name: 'Event Updates email notifications' }));

    await waitFor(() => expect(rowStatusText('New Event')).toContain('Saving'));
    expect(rowStatusText('Event Updates')).toContain('Saving');

    await act(async () => {
      pending.forEach((resolve) => resolve());
    });
    await waitFor(() => expect(rowStatusText('New Event')).toContain('Saved'));
    expect(rowStatusText('Event Updates')).toContain('Saved');
  });

  it('does not let one row’s clear timer wipe another row’s indicator', async () => {
    vi.useFakeTimers();
    try {
      renderProfile();
      await vi.waitFor(() =>
        expect(
          screen.getByRole('switch', { name: 'New Event email notifications' })
        ).toBeInTheDocument()
      );

      fireEvent.click(screen.getByRole('switch', { name: 'New Event email notifications' }));
      await act(async () => {
        await vi.advanceTimersByTimeAsync(1500);
      });
      // 1.5s into the first row's 2s window, flip a second row.
      fireEvent.click(screen.getByRole('switch', { name: 'Event Updates email notifications' }));
      await act(async () => {
        await vi.advanceTimersByTimeAsync(600);
      });

      // The first row's timer has now fired and cleared ONLY the first row.
      expect(rowStatusText('New Event')).not.toContain('Saved');
      expect(rowStatusText('Event Updates')).toContain('Saved');
    } finally {
      vi.useRealTimers();
    }
  });

  // Pre-existing double-render, fixed by the same keying: a reminder-window save
  // set `{type:'reminder'}`, and the ROW indicator never checked the channel, so
  // "Saving…" appeared twice on the reminder row.
  it('lights only the window indicator when the reminder window changes', async () => {
    renderProfile();
    const select = await screen.findByRole('combobox', { name: 'Remind me' });
    fireEvent.change(select, { target: { value: '24' } });

    await waitFor(() =>
      expect(rowStatusText('Event Reminders')).toContain('Saved')
    );
    expect(rowStatusText('Event Reminders').match(/Saved/g)).toHaveLength(1);
  });

  it('surfaces the guard message on the row that was blocked', async () => {
    renderProfile({
      notification_preferences: {
        event_created: { email: true, sms: false },
        reminder: { email: false, sms: false, window_hours: 1 },
        event_updated: { email: false, sms: false },
        event_cancelled: { email: false, sms: false },
      },
    });
    fireEvent.click(
      await screen.findByRole('switch', { name: 'New Event email notifications' })
    );

    await waitFor(() =>
      expect(rowStatusText('New Event')).toContain('At least one notification must stay enabled')
    );
    expect(rowStatusText('Event Updates')).not.toContain('At least one');
  });

  // 88-CODE-REVIEW MED#15: the Switch announces the optimistic flip, so outcomes
  // must be announced too — a failed save's rollback was visual-only. Outcomes
  // land in always-mounted sr-only StatusRegions: polite for saved, ASSERTIVE
  // (role=alert) for error and the guard, since they explain a reverted action.
  it('announces a failed save assertively — the rollback is no longer SR-silent', async () => {
    const { usersAPI } = await import('@/lib/api');
    (usersAPI.updateNotificationPreferences as ReturnType<typeof vi.fn>).mockRejectedValue(
      new Error('boom')
    );

    renderProfile();
    fireEvent.click(await screen.findByRole('switch', { name: 'New Event email notifications' }));

    await waitFor(() =>
      expect(
        screen.getByText('New Event email notifications: save failed — the switch was reset')
      ).toBeInTheDocument()
    );
    const region = screen
      .getByText('New Event email notifications: save failed — the switch was reset')
      .closest('[role="alert"]');
    expect(region).not.toBeNull();
  });

  it('announces a successful save politely through the status region', async () => {
    renderProfile();
    fireEvent.click(await screen.findByRole('switch', { name: 'New Event email notifications' }));

    await waitFor(() =>
      expect(screen.getByText('New Event email notifications: saved')).toBeInTheDocument()
    );
    const region = screen
      .getByText('New Event email notifications: saved')
      .closest('[role="status"]');
    expect(region).not.toBeNull();
  });
});

// ===========================================================================
// 88-CODE-REVIEW H1 — a wrong verification code is NOT success
// ===========================================================================
// The backend's wrong-code outcome is a 200 { verified: false }
// (routes/users.js:823-828 — only MALFORMED input 400s), so the handler must read the
// body. Before H1 it discarded it: a wrong code marked the phone verified in
// local state and the immortal self cache while the DB row stayed false — the
// SMS toggles enabled and SMS silently never sent. These pins hold the gate.
// ===========================================================================
// Plan 88.6-17 — the sms_enabled phone block and the theme toggles
// ===========================================================================
// Every arm below was run against the PRE-SWEEP component (or a deliberately
// planted wrong fix) before being accepted; the red-then-green ledger is in
// `88.6-17-SUMMARY.md`. jsdom performs no layout and loads no stylesheet, so no
// arm here asserts a width, a height or a computed style — the geometry half is
// the rendered 375px measurement recorded in the summary.
// ---------------------------------------------------------------------------

describe('userProfile phone block (plan 88.6-17)', () => {
  const VALID = '+1 415 555 2671';

  async function reachEditing() {
    renderProfile({ sms_enabled: true, phone_verified: false });
    const phone = await screen.findByRole('textbox', { name: 'Phone number' });
    fireEvent.change(phone, { target: { value: VALID } });
    return phone;
  }

  async function reachVerifying() {
    const { usersAPI } = await import('@/lib/api');
    (usersAPI.savePhone as ReturnType<typeof vi.fn>).mockResolvedValue({});
    await reachEditing();
    fireEvent.click(screen.getByRole('button', { name: 'Save & Verify' }));
    await screen.findByRole('textbox', { name: 'Verification code' });
  }

  // R3 #13 / T-88.6-147. The defect: `'input'` and `'saving'` were SIBLING branches, so
  // pressing Save & Verify destroyed the focused element and dropped focus to <body>
  // mid-submit. The property is a DOM fact and needs no layout.
  it('keeps the pressed Save & Verify control mounted and focused while the request is in flight', async () => {
    const { usersAPI } = await import('@/lib/api');
    let release: (value?: unknown) => void = () => {};
    (usersAPI.savePhone as ReturnType<typeof vi.fn>).mockImplementation(
      () => new Promise((resolve) => { release = resolve; })
    );

    await reachEditing();
    const save = screen.getByRole('button', { name: 'Save & Verify' });
    save.focus();
    expect(document.activeElement).toBe(save);

    fireEvent.click(save);

    // Settle on the POSITIVE signal — the busy name landing on the SAME node (rule 1, 88.9-46
    // B31: the label is kept, the suffix is heard) — rather than on an absence, which is
    // satisfied on the first tick.
    await waitFor(() => expect(save).toHaveAccessibleName('Save & Verify, sending code'));
    expect(save).toHaveTextContent(/^Save & Verify/);
    expect(save.isConnected).toBe(true);
    expect(document.activeElement).toBe(save);
    expect(save).toHaveAttribute('aria-disabled', 'true');
    expect(save).not.toBeDisabled();

    release({});
    await screen.findByRole('textbox', { name: 'Verification code' });
  });

  // Rule 1 (88.9-46 B31-B33, owner pick O16a + the Q3 ruling): each pressed control keeps its
  // resting label, shows the one house spinner (data-slot spinner, plan 88.9-24), is named label
  // plus its heard suffix, stays focused and refuses a second press through its own latch.
  it('rule 1 (88.9): Save & Verify, Verify and Replay Tutorial keep their labels and show the spinner while busy (B31-B33)', async () => {
    const { usersAPI } = await import('@/lib/api');

    // B31 — Save & Verify, held.
    let releaseSave: (value?: unknown) => void = () => {};
    (usersAPI.savePhone as ReturnType<typeof vi.fn>).mockImplementation(
      () => new Promise((resolve) => { releaseSave = resolve; })
    );
    await reachEditing();
    const save = screen.getByRole('button', { name: 'Save & Verify' });
    save.focus();
    fireEvent.click(save);
    await waitFor(() => expect(save).toHaveAccessibleName('Save & Verify, sending code'));
    expect(save).toHaveTextContent(/^Save & Verify/);
    await waitFor(() => expect(save.querySelectorAll('[data-slot="spinner"]')).toHaveLength(1)); // AMENDED Phase 88.9-54 (R-C3b): waits for the 200 ms appear
    expect(save).toHaveAttribute('aria-disabled', 'true');
    expect(save).not.toBeDisabled();
    expect(document.activeElement).toBe(save);
    fireEvent.click(save);
    expect(usersAPI.savePhone).toHaveBeenCalledTimes(1);
    releaseSave({});
    await screen.findByRole('textbox', { name: 'Verification code' });
    cleanup();

    // B32 — Verify, held (copy row P1's word is now the heard suffix).
    let releaseVerify: (value?: unknown) => void = () => {};
    (usersAPI.verifyPhone as ReturnType<typeof vi.fn>).mockImplementation(
      () => new Promise((resolve) => { releaseVerify = resolve; })
    );
    const verify = await reachArmedVerify();
    verify.focus();
    fireEvent.click(verify);
    await waitFor(() => expect(verify).toHaveAccessibleName('Verify, verifying'));
    expect(verify).toHaveTextContent(/^Verify/);
    await waitFor(() => expect(verify.querySelectorAll('[data-slot="spinner"]')).toHaveLength(1)); // AMENDED Phase 88.9-54 (R-C3b): waits for the 200 ms appear
    expect(verify).toHaveAttribute('aria-disabled', 'true');
    expect(verify).not.toBeDisabled();
    expect(document.activeElement).toBe(verify);
    fireEvent.click(verify);
    expect(usersAPI.verifyPhone).toHaveBeenCalledTimes(1);
    await act(async () => { releaseVerify({ verified: true }); });
    (usersAPI.verifyPhone as ReturnType<typeof vi.fn>).mockResolvedValue({});
    cleanup();

    // B33 — Replay Tutorial, held.
    let releaseReset: (value?: unknown) => void = () => {};
    (usersAPI.resetTutorial as ReturnType<typeof vi.fn>).mockImplementation(
      () => new Promise((resolve) => { releaseReset = resolve; })
    );
    renderProfile();
    const replay = await screen.findByRole('button', { name: 'Replay Tutorial' });
    replay.focus();
    fireEvent.click(replay);
    await waitFor(() => expect(replay).toHaveAccessibleName('Replay Tutorial, starting'));
    expect(replay).toHaveTextContent(/^Replay Tutorial/);
    await waitFor(() => expect(replay.querySelectorAll('[data-slot="spinner"]')).toHaveLength(1)); // AMENDED Phase 88.9-54 (R-C3b): waits for the 200 ms appear
    expect(replay).toHaveAttribute('aria-disabled', 'true');
    expect(replay).not.toBeDisabled();
    expect(document.activeElement).toBe(replay);
    fireEvent.click(replay);
    expect(usersAPI.resetTutorial).toHaveBeenCalledTimes(1);
    await act(async () => { releaseReset({ tutorial_version: 0 }); });
  });

  // The other half of the same pair. An `aria-disabled` control with no handler refusal is
  // a re-submittable button — and the shipped `resendCooldown > 0` guard shape cannot help
  // here at all, because nothing is set before the await.
  it('dispatches savePhone exactly once when Save & Verify is pressed three times in flight', async () => {
    const { usersAPI } = await import('@/lib/api');
    let release: (value?: unknown) => void = () => {};
    (usersAPI.savePhone as ReturnType<typeof vi.fn>).mockImplementation(
      () => new Promise((resolve) => { release = resolve; })
    );

    await reachEditing();
    const save = screen.getByRole('button', { name: 'Save & Verify' });
    fireEvent.click(save);
    await waitFor(() => expect(save).toHaveAttribute('aria-disabled', 'true'));
    fireEvent.click(save);
    fireEvent.click(save);

    expect(usersAPI.savePhone).toHaveBeenCalledTimes(1);
    release({});
    await screen.findByRole('textbox', { name: 'Verification code' });
  });

  // Rule of KIND: a precondition gate sits on a control nobody has activated, so it stays
  // native. Only the control the user is standing on moves to `aria-disabled`.
  it('leaves the invalid-input and incomplete-code precondition gates natively disabled', async () => {
    renderProfile({ sms_enabled: true, phone_verified: false });
    const save = await screen.findByRole('button', { name: 'Save & Verify' });
    expect(save).toBeDisabled();
    expect(save).not.toHaveAttribute('aria-disabled');

    cleanup();
    await reachVerifying();
    const code = screen.getByRole('textbox', { name: 'Verification code' });
    const verify = within(code.parentElement as HTMLElement).getByRole('button', { name: 'Verify' });
    expect(verify).toBeDisabled();
    expect(verify).not.toHaveAttribute('aria-disabled');
  });

  // D-11 / §3.4 rule 3 / §3.5: on the primitive, with the dead classes gone and the floor
  // supplied by the cva base rather than by a call-site utility.
  it('renders the migrated phone-block controls as `Button` with the primitive floor and no dead classes', async () => {
    await reachEditing();
    const save = screen.getByRole('button', { name: 'Save & Verify' });
    const classes = save.className.split(/\s+/);
    expect(classes).toContain('btn');
    expect(classes).toContain('btn-primary');
    expect(classes).toContain('min-h-11');
    expect(classes).not.toContain('bg-indigo-600');
    for (const dead of ['text-sm', 'px-4', 'py-2', 'rounded-lg', 'font-semibold', 'gap-2']) {
      expect(classes, `${dead} is dead on a .btn element and must not survive`).not.toContain(dead);
    }
  });

  // D-8. The countdown is a label the user has to READ, so it must not be washed out by
  // `.btn:disabled { opacity: .5 }` — which is exactly what keeping the native attribute
  // would have done, while ghost's gated ink (keyed on `aria-disabled:`) never fired.
  it('gates Resend with aria-disabled, never natively, and keeps the countdown ink readable', async () => {
    await reachVerifying();
    const resend = screen.getByRole('button', { name: 'Resend code' });
    expect(resend).not.toBeDisabled();

    fireEvent.click(resend);
    const cooling = await screen.findByRole('button', { name: /^Resend in \d+s$/ });
    expect(cooling).toHaveAttribute('aria-disabled', 'true');
    expect(cooling).not.toBeDisabled();
    const classes = cooling.className.split(/\s+/);
    expect(classes).toContain('aria-disabled:text-content-muted');
    expect(classes.some((c) => /^disabled:opacity-/.test(c))).toBe(false);
  });

  // R2 #29 / T-88.6-146. This control's per-press side effect is an outbound SMS — the one
  // control in this phase with a money cost per press. `setResendCooldown(60)` runs AFTER
  // the await, so the shipped cooldown guard passes for the whole in-flight window.
  it('dispatches one outbound SMS when Resend is pressed three times in flight', async () => {
    const { usersAPI } = await import('@/lib/api');
    await reachVerifying();

    let release: (value?: unknown) => void = () => {};
    (usersAPI.savePhone as ReturnType<typeof vi.fn>).mockClear();
    (usersAPI.savePhone as ReturnType<typeof vi.fn>).mockImplementation(
      () => new Promise((resolve) => { release = resolve; })
    );

    const resend = screen.getByRole('button', { name: 'Resend code' });
    fireEvent.click(resend);
    fireEvent.click(resend);
    fireEvent.click(resend);

    expect(usersAPI.savePhone).toHaveBeenCalledTimes(1);
    release({});
    await screen.findByRole('button', { name: /^Resend in \d+s$/ });
  });

  // R2 #29, second defect: the ticker was a LOCAL `const timer`, cleared only by its own
  // tick, so an unmount mid-countdown leaked it.
  it('clears the cooldown ticker on unmount', async () => {
    const setIntervalSpy = vi.spyOn(globalThis, 'setInterval');
    const clearIntervalSpy = vi.spyOn(globalThis, 'clearInterval');
    try {
      await reachVerifying();
      fireEvent.click(screen.getByRole('button', { name: 'Resend code' }));
      await screen.findByRole('button', { name: /^Resend in \d+s$/ });

      const timerId = setIntervalSpy.mock.results.at(-1)?.value;
      expect(timerId).toBeDefined();
      clearIntervalSpy.mockClear();
      cleanup();
      expect(clearIntervalSpy).toHaveBeenCalledWith(timerId);
    } finally {
      setIntervalSpy.mockRestore();
      clearIntervalSpy.mockRestore();
    }
  });

  // A10 / T-88.6-43 + T-88.6-41. These three stay RAW `<button>`s: `.btn`'s unlayered
  // `font-weight: 600` would render both arms of the Remove ternary at 600 and delete the
  // armed cue on the SOLE path to removing a verified phone number. This arm pins the
  // MECHANISM and the preserved ink; the 44px measurement is the rendered one.
  it('floors the token-inked block controls in place, keeps them off the primitive, and preserves the armed cue', async () => {
    const { usersAPI } = await import('@/lib/api');
    renderProfile({ sms_enabled: true, phone: VALID, phone_verified: true });
    const change = await screen.findByRole('button', { name: 'Change number' });
    const remove = screen.getByRole('button', { name: 'Remove' });

    for (const el of [change, remove]) {
      const classes = el.className.split(/\s+/);
      expect(classes).toContain('min-h-11');
      expect(classes, 'these are floored IN PLACE, not migrated').not.toContain('btn');
    }
    // AMENDED Phase 88.9-52 (W38 completion): Change number keeps its card-ground ring offset; Remove
    // now wears the schedule Delete's look, whose ring has none (the exact set is pinned in the
    // 88.9-52 W38 phone Remove test below).
    expectFocusRing(change, 'Change number');
    expectFocusRingEdge(remove, undefined, 'Remove');
    expect(remove.className).toMatch(/\btext-content-status-error\b/);

    // AMENDED Phase 88.9-68 (X36b): the arm is the shared gated two-tap, so the armed state is read
    // on the same node by aria-pressed and the 600 cue, not by a label that now counts down first.
    expect(remove.className).not.toMatch(/\bfont-semibold\b/);
    fireEvent.click(remove);
    expect(remove).toHaveAttribute('aria-pressed', 'true');
    expect(remove.className).toMatch(/\bfont-semibold\b/);
    expect(usersAPI.removePhone).not.toHaveBeenCalled();
  });

  it('floors the SMS-disabled banner dismiss in place and leaves its glyph sizing alone', async () => {
    const { usersAPI } = await import('@/lib/api');
    (usersAPI.removePhone as ReturnType<typeof vi.fn>).mockResolvedValue({
      sms_enabled: true,
      phone: null,
      notification_preferences: DEFAULT_PREFS,
    });
    // AMENDED Phase 88.9-68 (X36b): the commit is two LIVE taps, so this test runs on the gate
    // clock and steps past the wait between them.
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      renderProfile({ sms_enabled: true, phone: VALID, phone_verified: true });

      fireEvent.click(await screen.findByRole('button', { name: 'Remove' }));
      passGate();
      fireEvent.click(screen.getByRole('button', { name: 'Tap again to remove' }));

      const dismiss = await screen.findByRole('button', { name: 'Dismiss' });
      const classes = dismiss.className.split(/\s+/);
      // AMENDED Phase 89.6-27 (O-M4-pencil): the same Fixed+ hold as the pencil (owner pick O-M4,
      // 2026-11-22: The box stays 44px, and the icon inside grows with the text up to 32px).
      expect(classes).toContain('min-h-[44px]');
      expect(classes).toContain('min-w-[44px]');
      expectFocusRing(classes, 'Dismiss');
      // §4.3: a glyph-only control is ICON sizing, never a type rung — byte-unchanged.
      expect(classes).toContain('text-lg');
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('userProfile theme toggles + landmark + legal text (plan 88.6-17)', () => {
  // W19's precondition, asserted HERE as well as in `cascadeOrder.test.ts`, because this is
  // the file whose controls lose a visible border if the reset goes back to being unlayered
  // — and that failure is silent.
  it('W19: the `.btn` border reset is inside `@layer components`', async () => {
    const css = await import('node:fs/promises').then((fs) =>
      fs.readFile('src/app/globals.css', 'utf8')
    );
    expect(css).toMatch(/@layer components\s*\{\s*\.btn\s*\{\s*border:\s*none;\s*\}\s*\}/);
  });

  // D-11 outcome (a). The border survives (W19).
  // AMENDED Phase 88.9-32 (owner pick E4a): was 'renders both theme toggles as Button with their fills,
  // borders and pressed state intact'. The raw-fill asserts (amber-50 / amber-500, the dark arm's source
  // string, the amber hover pin) left with the raw fills; the pressed token arm is pinned by the E4a test below.
  it('renders both theme toggles as `Button` with their borders and pressed state intact', async () => {
    renderProfile();
    const light = await screen.findByRole('button', { name: 'Light' });
    const dark = screen.getByRole('button', { name: 'Dark' });
    const lightClasses = light.className.split(/\s+/);

    expect(lightClasses).toContain('btn');
    expect(lightClasses).toContain('min-h-11');
    expect(light).toHaveAttribute('aria-pressed', 'true');
    expect(dark).toHaveAttribute('aria-pressed', 'false');

    expect(lightClasses).toContain('border');
    // `resolvedTheme` is mocked 'light', so Dark renders its UNSELECTED arm here.
    expect(dark.className.split(/\s+/)).toContain('bg-surface-card');
    expect(dark.className.split(/\s+/)).toContain('border-line');

    // The selected fill is PINNED through hover: ghost's base carries
    // `enabled-hover:bg-surface-ghost-hover` (R8c, 88.9-52; it was `enabled-hover:bg-surface-hover`),
    // which would otherwise wash the pressed fill on hover. Neither wash is on the pressed arm.
    expect(lightClasses).not.toContain('enabled-hover:bg-surface-hover');
    expect(lightClasses).not.toContain('enabled-hover:bg-surface-ghost-hover');

    // The dead classes went with the migration.
    for (const dead of ['px-4', 'py-2', 'rounded-lg', 'font-semibold', 'gap-2']) {
      expect(lightClasses).not.toContain(dead);
    }
  });

  // Owner ruling 175 (2026-09-14). The property is the landmark's accessible NAME, so it is
  // asserted by a role-plus-name query and not by pinning the attribute.
  it('names the breadcrumb landmark', async () => {
    renderProfile();
    expect(
      await screen.findByRole('navigation', { name: 'Breadcrumb' })
    ).toBeInTheDocument();
  });

  // T-88.6-138: the state is exposed programmatically as well as visually.
  // AMENDED Phase 88.9-32 (owner pick C4a): was 'exposes the breadcrumb current page programmatically,
  // at 400'; the weight now reads 700 and is pinned by the C4a test below, so only the 400 assert left.
  it('exposes the breadcrumb current page programmatically', async () => {
    renderProfile();
    const nav = await screen.findByRole('navigation', { name: 'Breadcrumb' });
    const current = within(nav).getByText('Profile');
    expect(current).toHaveAttribute('aria-current', 'page');
    const classes = current.className.split(/\s+/);
    expect(classes).not.toContain('font-semibold');
    expect(classes).toContain('text-content-primary');
  });

  // C4a (owner pick, 88.9-PICKS-B2.json, 2026-11-05; UI-SPEC R2-19): all five breadcrumb current
  // crumbs read 700; the Profile one was the last at 400.
  it('C4a (88.9): the Profile crumb reads 700', async () => {
    renderProfile();
    const nav = await screen.findByRole('navigation', { name: 'Breadcrumb' });
    const current = within(nav).getByText('Profile');
    expect(current).toHaveAttribute('aria-current', 'page');
    const classes = current.className.split(/\s+/);
    expect(classes).toContain('font-bold');
    expect(classes).toContain('text-content-primary');
    expect(classes).not.toContain('font-normal');
    expect(classes).not.toContain('font-semibold');
  });

  // E3a (owner pick, 88.9-PICKS-B4.json, 2026-11-06; UI-SPEC R2-24): the owned-game card is not a
  // control, so it carries no hover lift; its border and padding are unchanged.
  it('E3a (88.9): an owned-game card carries no hover shadow', async () => {
    const { userGamesAPI } = await import('@/lib/api');
    const owned = userGamesAPI.getOwnedGames as ReturnType<typeof vi.fn>;
    owned.mockResolvedValue(OWNED_GAMES);
    try {
      renderProfile();
      const heading = await screen.findByRole('heading', { level: 3, name: 'Catan' });
      const grid = heading.closest('.grid');
      expect(grid).not.toBeNull();
      const card = Array.from((grid as HTMLElement).children).find((c) => c.contains(heading)) as HTMLElement;
      expect(card).toBeTruthy();
      const classes = card.className.split(/\s+/);
      expect(classes.filter((c) => c.startsWith('hover:shadow-'))).toEqual([]);
      expect(classes).not.toContain('transition-shadow');
      for (const kept of ['border', 'border-line', 'rounded-lg', 'p-edge-page']) expect(classes).toContain(kept);
    } finally {
      owned.mockReset().mockResolvedValue([]);
    }
  });

  // E4a (owner pick, 88.9-PICKS-B4.json, 2026-11-06; UI-SPEC R2-44 + R2-87) and MED-74
  // (88.9-RULINGS.md R-P3a, 2026-11-08): the pressed arm is ONE token string for both toggles, and
  // the pressed button leads with the aria-hidden check glyph so the state is not colour alone.
  it('E4a (88.9): pressed = border-line-accent bg-surface-muted text-content-accent', async () => {
    renderProfile();
    const light = await screen.findByRole('button', { name: 'Light' });
    const dark = screen.getByRole('button', { name: 'Dark' });
    expect(light).toHaveAttribute('aria-pressed', 'true');
    expect(dark).toHaveAttribute('aria-pressed', 'false');

    const lightClasses = light.className.split(/\s+/);
    for (const cls of ['border-line-accent', 'bg-surface-muted', 'enabled-hover:bg-surface-muted', 'text-content-accent']) {
      expect(lightClasses).toContain(cls);
    }
    for (const gone of ['bg-amber-50', 'border-amber-500', 'enabled-hover:bg-surface-hover']) {
      expect(lightClasses).not.toContain(gone);
    }
    // `resolvedTheme` is mocked 'light', so Dark renders its UNSELECTED arm.
    const darkClasses = dark.className.split(/\s+/);
    expect(darkClasses).toContain('border-line');
    expect(darkClasses).toContain('bg-surface-card');
    // R8c (88.9-52, owner pick Fill, 2026-11-17): the unpressed arm hovers on the ghost family's
    // visible fill. The arm restates the hover after its own card fill, so it has to name the
    // ghost key itself; the old shared wash left here would win over the variant's and keep the
    // near-invisible light hover (1.06 off the card) on these two buttons only.
    expect(darkClasses).toContain('enabled-hover:bg-surface-ghost-hover');
    expect(darkClasses).not.toContain('enabled-hover:bg-surface-hover');
    expect(lightClasses).not.toContain('enabled-hover:bg-surface-ghost-hover');

    // The pressed Dark arm is unreachable under this mock, so the ONE constant is held at the source.
    const source = await pageSource();
    expect(source.split("const THEME_TOGGLE_PRESSED = 'border-line-accent bg-surface-muted enabled-hover:bg-surface-muted text-content-accent';").length - 1).toBe(1);
    expect(source.split('? THEME_TOGGLE_PRESSED').length - 1).toBe(2);
    // Both unpressed arms (the Light one is unreachable under this mock) are the same string.
    expect(source.split(": 'border-line bg-surface-card enabled-hover:bg-surface-ghost-hover text-content-secondary'").length - 1).toBe(2);
    expect(source).not.toContain("bg-surface-card enabled-hover:bg-surface-hover");
    expect(source).not.toContain('bg-purple-900 enabled-hover:bg-purple-900');
    expect(source).not.toContain("'border-amber-500");

    // MED-74: the glyph leads the pressed button (the M5a shape).
    // AMENDED Phase 88.9-68 (X57, owner at N48: adding the checkmark makes the text move a little):
    // BOTH buttons lead with the aria-hidden glyph, and the unpressed one's is invisible, so its
    // space is held in both states and neither label moves at a switch.
    // AMENDED Phase 89.6-27 (N48, register H-09: the unpicked button sat right of centre): the glyph
    // is still the first child of both buttons and invisible on the unpressed one, but it is
    // positioned out of flow now, so it holds no space and the icon and word are centred in both
    // states (the new 89.6-27 N48 test holds the classes; the sweep's O07 row measures the gaps).
    const first = light.firstElementChild as HTMLElement | null;
    expect(first?.tagName).toBe('SPAN');
    expect(first).toHaveAttribute('aria-hidden', 'true');
    expect(first?.textContent).toBe('\u2713');
    expect(first?.className.split(/\s+/) ?? []).not.toContain('invisible');
    const unpressedFirst = dark.firstElementChild as HTMLElement | null;
    expect(unpressedFirst?.tagName).toBe('SPAN');
    expect(unpressedFirst).toHaveAttribute('aria-hidden', 'true');
    expect(unpressedFirst?.textContent).toBe('\u2713');
    expect(unpressedFirst?.className.split(/\s+/) ?? []).toContain('invisible');
    // The glyph is outside the accessible name, which is still exactly the label, on both.
    expect(screen.getByRole('button', { name: 'Light' })).toBe(light);
    expect(screen.getByRole('button', { name: 'Dark' })).toBe(dark);
    // One shared width floor, so the pair does not shift when the glyph moves.
    expect(lightClasses).toContain('min-w-32');
    expect(darkClasses).toContain('min-w-32');
  });

  // 88.9-68 (X55, owner at N37: a small "remind me" text next to a large drop down menu). The
  // select cannot shrink (16px so iOS does not zoom, 44px on phones, DECISION Phase 88-03), so the
  // label rises to the form-label rung: Label 14 in primary ink.
  it("X55 (88.9-68): Remind me: is a 14px label in primary ink, and the select keeps the primitive's size with w-auto its only override", async () => {
    renderProfile();
    const select = await screen.findByRole('combobox', { name: 'Remind me' });
    const row = select.parentElement as HTMLElement;
    const label = within(row).getByText('Remind me:');
    const labelClasses = label.className.split(/\s+/);
    expect(labelClasses).toContain('text-sm');
    expect(labelClasses).toContain('text-content-primary');
    expect(labelClasses).not.toContain('text-xs');
    expect(labelClasses).not.toContain('text-content-muted');
    expect(row.className.split(/\s+/)).toContain('items-center');

    // The select: the primitive's 16px and its 44px phone floor, with w-auto the one override.
    const selectClasses = select.className.split(/\s+/);
    expect(selectClasses).toContain('text-base');
    expect(selectClasses).toContain('max-md:min-h-11');
    expect(selectClasses).toContain('w-auto');
    expect(selectClasses.filter((c) => /^text-(xs|sm|lg|xl)$/.test(c))).toEqual([]);
    const source = await pageSource();
    expect(source).toMatch(/<SelectControl\s+id="reminder-window"[\s\S]{0,400}?className="w-auto"\s*>/);
  });

  // D-01 / T-88.6-42: legal text is never caption-sized.
  it('renders the TCPA disclosure at 14, with its three inner spans dispositioned', async () => {
    renderProfile({ sms_enabled: true });
    const label = await screen.findByText('SMS Notifications Disclosure');
    expect(label.className.split(/\s+/)).toContain('text-sm');
    expect(label.className.split(/\s+/)).toContain('font-bold');
    expect(label.className.split(/\s+/)).not.toContain('text-xs');

    const stop = screen.getByText('STOP');
    const body = stop.parentElement as HTMLElement;
    expect(body.className.split(/\s+/)).toContain('text-sm');
    expect(body.className.split(/\s+/)).not.toContain('text-xs');

    // STOP / HELP keep `font-mono`, a NON-COLOUR cue, so they drop to 400.
    for (const keyword of ['STOP', 'HELP']) {
      const span = screen.getByText(keyword);
      expect(span.className.split(/\s+/)).toContain('font-mono');
      expect(span.className.split(/\s+/)).toContain('font-normal');
    }
    // The brand span has no surviving non-colour cue, so it takes 700 rather than
    // 400-plus-colour, which would leave a colour-only distinction inside legal text.
    expect(screen.getByText('NextGameNight').className.split(/\s+/)).toContain('font-bold');

    // P1: the wording is byte-unchanged.
    expect(body.textContent).toContain(
      'Consent is not a condition of using the service.'
    );
  });
});

// ===========================================================================
// Plan 88.6-17 task 3 — the type/weight sweep and the muted-ground re-ink
// ===========================================================================

describe('userProfile type + weight sweep (plan 88.6-17)', () => {
  // D-16 / T-88.6-42's sibling: `text-content-link` on `bg-surface-muted` measures 3.9909,
  // below AA. It was never a LINK — zero of the 61 `text-content-link` sites on this ground
  // is — so the token was wrong, not the ground.
  it('re-inks the import-progress banner off the failing muted pairing', async () => {
    const { userGamesAPI } = await import('@/lib/api');
    let release: (value?: unknown) => void = () => {};
    (userGamesAPI.importBGGCollection as ReturnType<typeof vi.fn>).mockImplementation(
      () => new Promise((resolve) => { release = resolve; })
    );

    renderProfile();
    const field = await screen.findByRole('textbox', { name: 'BoardGameGeek username' });
    fireEvent.change(field, { target: { value: 'someone' } });
    fireEvent.click(screen.getByRole('button', { name: 'Import Collection' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Continue' }));

    const banner = (await screen.findByText('Fetching your BGG collection...')).parentElement as HTMLElement;
    const classes = banner.className.split(/\s+/);
    expect(classes).toContain('bg-surface-muted');
    expect(classes).toContain('text-content-secondary');
    expect(classes).not.toContain('text-content-link');
    release({ imported: 0 });
  });

  // D-03's floor for this file, held as an ENUMERATION rather than a count: the five 600s that
  // survive are named, so a sixth is a decision and not a rebase.
  // AMENDED Phase 88.9-67 (X69 width): the fifth 600 is no longer a sizer span's className; it is
  // the collection x's reserveClassName on ReservedLabel, the same measurement in the shared reserve.
  // AMENDED Phase 88.9-52 (R4 D4, owner 2026-11-18): FOUR. The collection x's sizer and its armed box
  // are gone with the x; the worded Remove that replaced it is one armed site, like the others.
  it('leaves exactly four 600 weights, all of them armed-state (five until the collection x and its sizer went, R4 D4)', async () => {
    const source = await pageSource();
    const stripped = source
      .replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' '))
      .replace(/\/\/[^\n]*/g, (m) => m.replace(/[^\n]/g, ' '));
    const sites = [...stripped.matchAll(/\bfont-(?:medium|semibold)\b/g)];
    expect(sites).toHaveLength(4);
    expect(sites.every((m) => m[0] === 'font-semibold')).toBe(true);

    // Each survivor sits within reach of the thing that justifies it.
    // AMENDED Phase 88.9-68 (X53, X36b): the sizer is the site whose 600 opens a reserveClassName
    // (the slot's reserve now WRAPS the x, so a window around the x's armed 600 also reaches back to
    // that tag); the other four are armed sites, and all four name a gate's isArmed call (the phone
    // Remove's hand-rolled flag is gone).
    const SIZER_OPEN = 'reserveClassName="';
    const isSizer = (m: RegExpMatchArray) => stripped.slice(m.index! - SIZER_OPEN.length, m.index!) === SIZER_OPEN;
    const sizer = sites.filter(isSizer);
    // AMENDED Phase 88.9-52 (PIX-1 / A-49): the collection x lives in the memoised CollectionCard, which
    // cannot take the gate (the gate object is new on every countdown tick), so its armed 600 hangs on the
    // card's own armed value, and that value has ONE writer, the gate's isArmed call in the page's map.
    const windows = sites
      .filter((m) => !isSizer(m))
      .map((m) => stripped.slice(Math.max(0, m.index! - 400), m.index! + 60));
    const armed = windows.filter((w) => /\.isArmed\(/.test(w));
    const cardArmed = windows.filter((w) => !/\.isArmed\(/.test(w) && /\barmed \? ' font-semibold' : ''/.test(w));
    expect(sizer).toHaveLength(0);
    expect(armed).toHaveLength(3);
    expect(cardArmed).toHaveLength(1);
    expect(stripped.match(/\barmed=\{/g)).toEqual(['armed={']);
    expect(stripped).toContain('armed={removeGameGate.isArmed(game.id)}');
    expect(stripped).not.toMatch(/removeArmed/);
  });

  // P1 / 88-UI-SPEC §6.2 OI-5 / D-12: the existing toasts are OUT OF CONTRACT by decision and
  // must survive the sweep untouched. Pinned as the exact SET, not as a count, because a count
  // survives a reworded string.
  it('leaves every existing toast string byte-unchanged', async () => {
    const source = await pageSource();
    // The quote class is `(?!\1)[^\\]` and not `[^'"]`: the Google Calendar error toast is a
    // DOUBLE-quoted string containing an apostrophe, and a naive class drops it silently — an
    // out-of-contract string escaping the pin that exists to protect it.
    const strings = [
      ...source.matchAll(/toast(?:\.(?:success|error))?\(\s*(['"])((?:\\.|(?!\1)[^\\])*)\1/g),
    ].map((m) => m[2]);
    expect(strings).toEqual([
      'Still loading your account — please try again in a moment.',
      'Please enter a username',
      'Username must be 50 characters or less',
      'Still loading your account — please try again in a moment.',
      // AMENDED Phase 88.9-24 (save-feedback rules 2/3): the seven success strings left the toaster
      // (Username updated is an inline receipt; the other six are spoken by the root announcer).
      // Every error string and the neutral No games found line stay, in order.
      // AMENDED Phase 88.9-68 (X58, owner R2: Line under the box.): the No games found sentence left
      // the toaster too; it is a visible polite line under the search box now, pinned by the X58 test
      // at the end of this file. Every error string stays, in order.
      "We couldn't connect Google Calendar. Please try again.",
      'Still loading your account — please try again in a moment.',
      'Still loading your account — please try again in a moment.',
      'Still loading your account — please try again in a moment.',
      // 88.6.1-61 (review 65): the two availability create guards reuse the page's existing
      // still-loading sentence instead of returning without a word — no new string.
      'Still loading your account — please try again in a moment.',
      'Please select at least one day.',
      'Start time must be before end time.',
      'Still loading your account — please try again in a moment.',
      'Start time must be before end time.',
      'Please enter your BGG username',
      'Still loading your account — please try again in a moment.',
    ]);
    // And none of them drifted into the chattier register OI-5 closed.
    for (const value of strings) expect(value).not.toMatch(/successfully/i);
  });

  // §4.3: a glyph-only control is ICON sizing. It leaves the type scale and is never converged.
  it('leaves the glyph-only dismiss on its icon size', async () => {
    const source = await pageSource();
    const dismiss = /className="(-m-2 inline-flex[^"]*)"/.exec(source)?.[1] ?? '';
    expect(dismiss.split(/\s+/)).toContain('text-lg');
  });

  // T-88.6-138's general half (R2 #171): the breadcrumb is the one site in this file where the
  // weight was carrying INFORMATION, and it gained a programmatic cue in the same edit. The
  // timezone picker's current-row highlight is the second; it is pinned here so the sweep cannot
  // net to a colour-only "this is your timezone".
  // REPLACED Phase 88.9-09 (M5a, owner pick, RULING A mini page): the test this one replaces
  // asserted only the aria-current attribute, which sits on a presentational child of the
  // role=option row, so nothing reached the option's own name (plan 88.9-16's false-coverage
  // record). M5a pins the option's accessible name and the aria-hidden check glyph, and carries
  // the old test's three span assertions forward so the O1b at-rest ink stays pinned.
  it('M5a (88.9): the current timezone option says current in its accessible name and leads with an aria-hidden check glyph, and no other option says current', async () => {
    renderProfile();
    const tz = await screen.findByRole('combobox', { name: 'Timezone' });
    fireEvent.focus(tz);
    await waitFor(() => expect(tz).toHaveAttribute('aria-expanded', 'true'));
    // Narrow the list to a handful of rows so the role-name queries stay cheap; New York stays in.
    fireEvent.change(tz, { target: { value: 'America/N' } });
    await waitFor(() => expect(screen.getAllByRole('option').length).toBeGreaterThan(1));
    // Anti-vacuity: more than one option is rendered, so "exactly one says current" discriminates.
    const options = await screen.findAllByRole('option');
    expect(options.length).toBeGreaterThan(1);
    const named = screen.getAllByRole('option', { name: /\bcurrent\b/ });
    expect(named).toHaveLength(1);
    const option = named[0];
    // WCAG 2.5.3 label-in-name: the name starts with the visible zone text.
    expect(option).toHaveAccessibleName(/^America\/New York\b.*, current$/);
    // getByText matches own text nodes, so the glyph's child span leaves this lookup intact.
    const current = within(option).getByText('America/New York');
    expect(current).toHaveAttribute('aria-current', 'true');
    expect(current.className).not.toMatch(/\bfont-medium\b/);
    expect(current.className).toMatch(/\btext-content-link\b/);
    const glyph = current.firstElementChild;
    expect(glyph).not.toBeNull();
    expect(glyph).toHaveAttribute('aria-hidden', 'true');
    expect(glyph?.textContent).toBe('\u2713');
  });
});

// Shared by the H1 describe below and plan 88.6.1-18's in-flight describe after it (moved to
// module scope by 88.6.1-18, not copied).
async function reachArmedVerify() {
  // An earlier test leaves a never-settling savePhone implementation behind, and
  // vi.clearAllMocks() clears calls, not implementations — so set it here first.
  const { usersAPI } = await import('@/lib/api');
  (usersAPI.savePhone as ReturnType<typeof vi.fn>).mockResolvedValue({});
  renderProfile({ sms_enabled: true, phone_verified: false });
  const phone = await screen.findByRole('textbox', { name: 'Phone number' });
  fireEvent.change(phone, { target: { value: '+1 415 555 2671' } });
  fireEvent.click(screen.getByRole('button', { name: 'Save & Verify' }));
  const code = await screen.findByRole('textbox', { name: 'Verification code' });
  fireEvent.change(code, { target: { value: '123456' } });
  // Two buttons on the page are named "Verify" (this one + a link-style one in
  // the SMS rows) — scope to the code-entry row.
  return within(code.parentElement as HTMLElement).getByRole('button', { name: 'Verify' });
}

describe('phone verification — wrong code shows error, never verifies (H1)', () => {
  it('200 { verified: false } → error copy, SMS toggles stay disabled, cache untouched', async () => {
    const { usersAPI } = await import('@/lib/api');
    const { patchSelfCache } = await import('@/lib/hooks/selfIdentityCache');
    (usersAPI.verifyPhone as ReturnType<typeof vi.fn>).mockResolvedValue({
      verified: false,
      error: 'Invalid or expired code',
    });

    fireEvent.click(await reachArmedVerify());

    expect(
      await screen.findByText("That code didn't match. Check it and try again.")
    ).toBeInTheDocument();
    expect(
      screen.getByRole('switch', { name: 'New Event SMS notifications' })
    ).toBeDisabled();
    expect(patchSelfCache).not.toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ phone_verified: true })
    );
  });

  it('200 { verified: true } still completes the verified path', async () => {
    const { usersAPI } = await import('@/lib/api');
    const { patchSelfCache } = await import('@/lib/hooks/selfIdentityCache');
    (usersAPI.verifyPhone as ReturnType<typeof vi.fn>).mockResolvedValue({ verified: true });

    fireEvent.click(await reachArmedVerify());

    await waitFor(() =>
      expect(patchSelfCache).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({ phone_verified: true })
      )
    );
    expect(
      screen.queryByText("That code didn't match. Check it and try again.")
    ).not.toBeInTheDocument();
  });
});

// ===========================================================================
// Plan 88.6.1-18 — the pressed Verify (W066 / WR-505, D-35) and focus after success (Req 5)
// ===========================================================================
// Rule of POSITION: while a check is in flight the pressed Verify is aria-disabled (never
// natively disabled), keeps its label with copy row P1's word heard as the busy suffix (rule 1,
// 88.9-46 B32), and a synchronous ref latch refuses a second press.
// jsdom never blurs a disabled element (C-11), so the RED half of each in-flight pin is the
// attributes and the request count; the focus lines are confirm-only here and proven in the
// phone e2e spec (e2e/profile-pressed-controls.spec.ts).
describe('phone Verify in flight (88.6.1-18: W066, D-35, Req 5)', () => {
  const WRONG_CODE_LINE = "That code didn't match. Check it and try again.";
  // Rule 1 (88.9-46 B32): copy row P1's word is heard as the busy suffix; the label stays Verify.
  const BUSY_VERIFY = 'Verify, verifying';

  // Each case sets its own verifyPhone implementation; restore the default afterwards so a
  // held or failing implementation never leaks into a later suite (clearAllMocks keeps impls).
  afterEach(async () => {
    const { usersAPI } = await import('@/lib/api');
    (usersAPI.verifyPhone as ReturnType<typeof vi.fn>).mockResolvedValue({});
  });

  it('V1: the pressed Verify keeps its label (rule 1), is aria-disabled (not native) and stays mounted while the check runs', async () => {
    const { usersAPI } = await import('@/lib/api');
    let release: (value?: unknown) => void = () => {};
    (usersAPI.verifyPhone as ReturnType<typeof vi.fn>).mockImplementation(
      () => new Promise((resolve) => { release = resolve; })
    );

    const verify = await reachArmedVerify();
    verify.focus();
    fireEvent.click(verify);

    // POSITIVE settle on the SAME node.
    await waitFor(() => expect(verify).toHaveAccessibleName(BUSY_VERIFY));
    expect(verify).toHaveTextContent(/^Verify/);
    expect(verify).toHaveAttribute('aria-disabled', 'true');
    expect(verify).not.toBeDisabled();
    expect(verify.isConnected).toBe(true);
    // CONFIRM-ONLY in jsdom (jsdom never blurs a disabled element, C-11); the real-browser
    // proof is the phone e2e spec.
    expect(document.activeElement).toBe(verify);

    await act(async () => { release({ verified: false }); });
    await screen.findByText(WRONG_CODE_LINE);
  });

  it('V2: three presses send ONE check, and a losing duplicate can never paint the wrong-code line over a verified number (WR-505)', async () => {
    const { usersAPI } = await import('@/lib/api');
    // The race, modelled for real: the FIRST check is held; every LATER check resolves at
    // once as a duplicate that loses ({ verified: false }).
    let releaseFirst: (value?: unknown) => void = () => {};
    let calls = 0;
    (usersAPI.verifyPhone as ReturnType<typeof vi.fn>).mockImplementation(() => {
      calls += 1;
      if (calls === 1) return new Promise((resolve) => { releaseFirst = resolve; });
      return Promise.resolve({ verified: false, error: 'Invalid or expired code' });
    });

    const verify = await reachArmedVerify();
    fireEvent.click(verify);
    fireEvent.click(verify);
    fireEvent.click(verify);

    await waitFor(() => expect(verify).toHaveAccessibleName(BUSY_VERIFY));
    expect(usersAPI.verifyPhone).toHaveBeenCalledTimes(1);
    // Still in flight after the second and third press, until the FIRST check settles.
    expect(verify).toHaveAttribute('aria-disabled', 'true');
    expect(verify).toHaveAccessibleName(BUSY_VERIFY);

    await act(async () => { releaseFirst({ verified: true }); });
    // POSITIVE settle first, then the absence (CF-26).
    await screen.findByText('Phone verified');
    expect(screen.queryByText(WRONG_CODE_LINE)).toBeNull();
  });

  it('V3: a failed check releases the latch — the button resets and a second press sends a second check', async () => {
    const { usersAPI } = await import('@/lib/api');
    (usersAPI.verifyPhone as ReturnType<typeof vi.fn>).mockResolvedValue({
      verified: false,
      error: 'Invalid or expired code',
    });

    const verify = await reachArmedVerify();
    fireEvent.click(verify);
    await screen.findByText(WRONG_CODE_LINE);
    expect(verify.textContent).toBe('Verify');
    expect(verify).not.toHaveAttribute('aria-disabled');
    expect(verify).not.toBeDisabled();

    fireEvent.click(verify);
    expect(usersAPI.verifyPhone).toHaveBeenCalledTimes(2);
    await screen.findByText(WRONG_CODE_LINE);
  });

  it('V4: after a successful check focus lands on "Phone verified" (not <body>), only once the button is gone; the checkmark is aria-hidden', async () => {
    const user = userEvent.setup();
    const { usersAPI } = await import('@/lib/api');
    let release: (value?: unknown) => void = () => {};
    (usersAPI.verifyPhone as ReturnType<typeof vi.fn>).mockImplementation(
      () => new Promise((resolve) => { release = resolve; })
    );

    const verify = await reachArmedVerify();
    await user.click(verify);
    // R5 ordering: while the check is held the pressed Verify still holds focus.
    expect(document.activeElement).toBe(verify);

    await act(async () => { release({ verified: true }); });

    await waitFor(() =>
      expect(document.activeElement).toBe(screen.getByText('Phone verified'))
    );
    expect(document.activeElement).not.toBe(document.body);
    expect(verify.isConnected).toBe(false);

    const row = screen.getByText('Phone verified').parentElement as HTMLElement;
    const checkmark = row.querySelector('svg');
    expect(checkmark).not.toBeNull();
    expect(checkmark).toHaveAttribute('aria-hidden', 'true');
  });

  it('V5: the recovery is wired with the profile h1 as its fallback (R5 empty; the primitive half is plan 04)', async () => {
    const source = await import('node:fs/promises').then((fs) =>
      fs.readFile('src/app/userProfile/page.js', 'utf8')
    );
    expect(source).toContain('useFocusRecovery({ fallback: profileHeadingRef })');
    expect(source).toContain('ref={profileHeadingRef}');
  });
});

// ===========================================================================
// Plan 88.6.1-18 — Replay Tutorial stays focusable while resetting (W016 / D-35, SPEC
// amendment row 11). The tutorial itself is not changed (D-49).
// ===========================================================================
// The single-request pin is green against the OLD page only because React drops clicks on a
// natively disabled button; the RED half of R1 is the attributes (C-11).
describe('Replay Tutorial in flight (88.6.1-18: W016, D-35)', () => {
  const RESET_FAILED = "We couldn't restart the tour. Please try again.";

  afterEach(async () => {
    const { usersAPI } = await import('@/lib/api');
    (usersAPI.resetTutorial as ReturnType<typeof vi.fn>).mockResolvedValue({});
  });

  it('R1: the pressed Replay keeps its label (rule 1), is aria-disabled (not native), and three presses send ONE reset', async () => {
    const { usersAPI } = await import('@/lib/api');
    let release: (value?: unknown) => void = () => {};
    (usersAPI.resetTutorial as ReturnType<typeof vi.fn>).mockImplementation(
      () => new Promise((resolve) => { release = resolve; })
    );

    renderProfile();
    const replay = await screen.findByRole('button', { name: 'Replay Tutorial' });
    replay.focus();
    fireEvent.click(replay);

    await waitFor(() => expect(replay).toHaveAccessibleName('Replay Tutorial, starting'));
    expect(replay).toHaveTextContent(/^Replay Tutorial/);
    expect(replay).toHaveAttribute('aria-disabled', 'true');
    expect(replay).not.toBeDisabled();

    fireEvent.click(replay);
    fireEvent.click(replay);
    expect(usersAPI.resetTutorial).toHaveBeenCalledTimes(1);
    expect(replay).toHaveAccessibleName('Replay Tutorial, starting');
    expect(replay).toHaveAttribute('aria-disabled', 'true');
    // CONFIRM-ONLY in jsdom (jsdom never blurs a disabled element, C-11); the real-browser
    // proof is the phone e2e spec.
    expect(document.activeElement).toBe(replay);

    await act(async () => { release({ tutorial_version: 0 }); });
    await waitFor(() => expect(replay.textContent).toBe('Replay Tutorial'));
  });

  it('R2: a successful reset opens the tour once and the button returns to rest', async () => {
    renderProfile();
    const replay = await screen.findByRole('button', { name: 'Replay Tutorial' });
    fireEvent.click(replay);

    await waitFor(() => expect(h.replayTutorial).toHaveBeenCalledTimes(1));
    expect(h.replayTutorial).toHaveBeenCalledWith();
    await waitFor(() => expect(replay.textContent).toBe('Replay Tutorial'));
    expect(replay).not.toHaveAttribute('aria-disabled');
    expect(replay).not.toBeDisabled();
  });

  it('R3: a failed reset toasts once, keeps the diagnostic shape, and releases the latch', async () => {
    const { usersAPI } = await import('@/lib/api');
    (usersAPI.resetTutorial as ReturnType<typeof vi.fn>).mockRejectedValue(new Error('boom'));

    renderProfile();
    const replay = await screen.findByRole('button', { name: 'Replay Tutorial' });
    fireEvent.click(replay);

    await waitFor(() => expect(toastMock().error).toHaveBeenCalledTimes(1));
    expect(toastMock().error).toHaveBeenCalledWith(RESET_FAILED);
    expect(loggerMock().info).toHaveBeenCalledWith('Error replaying tutorial:', expect.any(Object));
    await waitFor(() => expect(replay.textContent).toBe('Replay Tutorial'));
    expect(replay).not.toHaveAttribute('aria-disabled');

    fireEvent.click(replay);
    expect(usersAPI.resetTutorial).toHaveBeenCalledTimes(2);
    await waitFor(() => expect(toastMock().error).toHaveBeenCalledTimes(2));
  });

  it('R4: while the tour is open Replay is aria-disabled and a press sends no second reset', async () => {
    const { usersAPI } = await import('@/lib/api');
    const { rerender } = renderProfile();
    const replay = await screen.findByRole('button', { name: 'Replay Tutorial' });
    fireEvent.click(replay);
    await waitFor(() => expect(h.replayTutorial).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(replay.textContent).toBe('Replay Tutorial'));

    // The tour opened: Replay still holds focus under its scrim (no focus handling in the
    // overlay until the v2.1 rewrite, D-49).
    h.showTutorial = true;
    rerender(<Profile />);

    expect(replay).toHaveAttribute('aria-disabled', 'true');
    fireEvent.click(replay);
    expect(usersAPI.resetTutorial).toHaveBeenCalledTimes(1);
  });
});

// ===========================================================================
// Delta review 2026-08-06 — consumer-wiring pins (the mechanisms were tested,
// the wiring was not; removing one prop/gate silently restored the defects)
// ===========================================================================
describe('delta-review consumer pins', () => {
  it('bare Enter in the just-focused timezone picker commits NOTHING (selectFirstOnEnter wiring)', async () => {
    renderProfile();
    const tz = await screen.findByRole('combobox', { name: 'Timezone' });

    fireEvent.focus(tz); // opens the picker over the full IANA list, search cleared
    await waitFor(() => expect(tz).toHaveAttribute('aria-expanded', 'true'));
    fireEvent.keyDown(tz, { key: 'Enter' });

    // Without the opt-out prop this commits the alphabetized list's first zone
    // ("Africa/Abidjan") — MED#2's exact defect. The hoisted provider spy is the
    // commit observable; the picker also stays open because nothing selected.
    expect(h.setTimezone).not.toHaveBeenCalled();
    expect(tz).toHaveAttribute('aria-expanded', 'true');
  });

  it('recurring schedule: end-before-start is gated client-side with the actionable toast', async () => {
    const { availabilityAPI } = await import('@/lib/api');
    renderProfile();

    fireEvent.click(await screen.findByRole('button', { name: '+ Add Schedule' }));
    fireEvent.click(screen.getByRole('button', { name: 'Mon' }));
    fireEvent.change(screen.getByLabelText('Available From (Start Time)'), {
      target: { value: '17:00' },
    });
    fireEvent.change(screen.getByLabelText('Available Until (End Time)'), {
      target: { value: '09:00' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save Schedule' }));

    await waitFor(() =>
      expect(toastMock().error).toHaveBeenCalledWith('Start time must be before end time.')
    );
    expect(availabilityAPI.createRecurringPattern).not.toHaveBeenCalled();
  });

  it('specific override: end-before-start is gated client-side with the actionable toast', async () => {
    const user = userEvent.setup();
    const { availabilityAPI } = await import('@/lib/api');
    renderProfile();

    (await screen.findByRole('tab', { name: 'Specific Dates' })).focus();
    await user.keyboard('{Enter}');
    fireEvent.click(await screen.findByRole('button', { name: '+ Add Override' }));
    fireEvent.change(screen.getByLabelText('Available From (Start Time)'), {
      target: { value: '17:00' },
    });
    fireEvent.change(screen.getByLabelText('Available Until (End Time)'), {
      target: { value: '09:00' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save Override' }));

    await waitFor(() =>
      expect(toastMock().error).toHaveBeenCalledWith('Start time must be before end time.')
    );
    expect(availabilityAPI.createOverride).not.toHaveBeenCalled();
  });
});

// ---------------------------------------------------------------------------
// 88-33 Task 7 (WI-F7) — truthful loading/empty states on this page.
// ---------------------------------------------------------------------------

describe('userProfile collection loading/empty truthfulness (WI-F7)', () => {
  it('never renders "(0)" while the owned-games fetch is pending (UAT row 272)', async () => {
    const { userGamesAPI } = await import('@/lib/api');
    (userGamesAPI.getOwnedGames as ReturnType<typeof vi.fn>).mockReturnValue(
      new Promise(() => {}) // never resolves — pins the mid-fetch state
    );
    renderProfile();
    const heading = await screen.findByRole('heading', { name: /My Game Collection/ });
    expect(heading.textContent).toContain('—'); // the em-dash placeholder
    expect(heading.textContent).not.toContain('(0)');
  });

  it('collection + schedules empties ride the D2 mini-formula (muted + sm, no "!")', async () => {
    const { userGamesAPI } = await import('@/lib/api');
    // Re-set explicitly: the pending-promise implementation from the previous
    // test persists across vi.clearAllMocks() (it clears calls, not impls).
    (userGamesAPI.getOwnedGames as ReturnType<typeof vi.fn>).mockResolvedValue([]);
    renderProfile(); // no patterns

    const collectionEmpty = await screen.findByText(
      /You don't have any games in your collection yet/
    );
    expect(collectionEmpty.className).toContain('text-content-muted');
    expect(collectionEmpty.className).toContain('text-sm');
    expect(collectionEmpty.textContent).not.toContain('!');

    const schedulesEmpty = await screen.findByText('No schedules set. Add one to get started.');
    expect(schedulesEmpty.className).toContain('text-content-muted');
    expect(schedulesEmpty.className).toContain('text-sm');

    // ...and once the fetch has resolved, the REAL count renders.
    await waitFor(() =>
      expect(
        screen.getByRole('heading', { name: 'My Game Collection (0)' })
      ).toBeInTheDocument()
    );
  });
});

// 88-33 Task 9 (fork 1, UAT row 590): pattern times print 12-hour.
describe('pattern times print 12-hour (fork 1)', () => {
  it('renders an HH:MM pattern range as 12-hour, never raw 24h', async () => {
    h.patterns = PATTERNS;
    renderProfile();
    await screen.findByRole('button', { name: 'Delete Monday schedule' });
    expect(document.body.textContent).toContain('6:00 PM - 10:00 PM');
    expect(document.body.textContent).not.toContain('18:00');
  });
});

// 88.6.1-48 (D-21 / D-44, AC-19): the seven Days-of-Week buttons are PRESSED toggles; All / Clear
// beside them is an ACTION and carries no pressed state. The floor is pinned here on the class
// tokens (jsdom has no layout); the geometry is measured at 375px in e2e/touch-targets.spec.ts and
// the classes are also source-pinned in controlSizeFloor.test.tsx.
describe('Days of Week toggles (88.6.1-48: D-21 / D-44, AC-19)', () => {
  const DAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

  async function openDaysGroup() {
    renderProfile();
    fireEvent.click(await screen.findByRole('button', { name: '+ Add Schedule' }));
    return screen.getByRole('group', { name: 'Days of Week' });
  }

  it('D1: each day reports its pressed state, and a press flips it both ways', async () => {
    const group = await openDaysGroup();
    for (const name of DAY_NAMES) {
      expect(within(group).getByRole('button', { name })).toHaveAttribute('aria-pressed', 'false');
    }
    const mon = within(group).getByRole('button', { name: 'Mon' });
    fireEvent.click(mon);
    expect(within(group).getByRole('button', { name: 'Mon' })).toHaveAttribute('aria-pressed', 'true');
    expect(within(group).getByRole('button', { name: 'Tue' })).toHaveAttribute('aria-pressed', 'false');
    fireEvent.click(within(group).getByRole('button', { name: 'Mon' }));
    expect(within(group).getByRole('button', { name: 'Mon' })).toHaveAttribute('aria-pressed', 'false');
  });

  it('D2: All / Clear is an action with no pressed state, and it sets or clears all seven', async () => {
    const group = await openDaysGroup();
    const allButton = within(group).getByRole('button', { name: 'All' });
    expect(allButton).not.toHaveAttribute('aria-pressed');
    fireEvent.click(allButton);
    for (const name of DAY_NAMES) {
      expect(within(group).getByRole('button', { name })).toHaveAttribute('aria-pressed', 'true');
    }
    // The SAME node now reads Clear: the label carries what the next press will do.
    const clearButton = within(group).getByRole('button', { name: 'Clear' });
    expect(clearButton).toBe(allButton);
    expect(clearButton).not.toHaveAttribute('aria-pressed');
    fireEvent.click(clearButton);
    for (const name of DAY_NAMES) {
      expect(within(group).getByRole('button', { name })).toHaveAttribute('aria-pressed', 'false');
    }
  });

  it('D3: the phone floor sits in the static classes, so pressed, unpressed and All / Clear all carry it', async () => {
    const group = await openDaysGroup();
    fireEvent.click(within(group).getByRole('button', { name: 'Mon' }));
    const pressed = within(group).getByRole('button', { name: 'Mon' });
    const unpressed = within(group).getByRole('button', { name: 'Tue' });
    const allClear = within(group).getByRole('button', { name: 'All' });
    expect(pressed).toHaveAttribute('aria-pressed', 'true');
    for (const el of [pressed, unpressed, allClear]) {
      const tokens = el.className.split(/\s+/);
      for (const cls of ['min-h-11', 'md:min-h-0', 'min-w-11', 'md:min-w-0']) {
        expect(tokens, `${el.textContent} is missing ${cls}`).toContain(cls);
      }
    }
  });
});

// 88.6.1-53 (W065, AC-22, plus the seven controls ST-7 found): every Profile form control carries
// an id AND a name, because browser autofill reads id, name and autocomplete, never ARIA (the
// house rule, src/components/ui/Input.tsx HOUSE RULE). The SMS code field offers the texted code
// and the number pad; the phone field offers the saved number; the Username field is the public
// display name, so it is marked nickname, never username (review #216).
describe('form controls carry id + name (88.6.1-53: W065, AC-22)', () => {
  function expectIdEqualsName(id: string) {
    const el = document.getElementById(id);
    expect(el, `#${id} is not rendered`).not.toBeNull();
    expect(el?.getAttribute('name'), `#${id} has no matching name`).toBe(id);
  }

  it('A1: the default tab, with the username editor, the SMS phone field, the schedule form and the BGG search open, passes the audit', async () => {
    const user = userEvent.setup();
    renderProfile({ sms_enabled: true, phone_verified: false });
    await openDefaultTabControls(user);

    auditFormControls(document.body);
    for (const id of [
      'profile-username',
      'profile-phone',
      'recurring-start-time',
      'recurring-end-time',
      'recurring-start-date',
      'recurring-end-date',
      'bgg-search',
    ]) {
      expectIdEqualsName(id);
    }
    expect(document.getElementById('profile-phone')).toHaveAttribute('autocomplete', 'tel');
    expect(document.getElementById('profile-username')).toHaveAttribute('autocomplete', 'nickname');

    // No two rendered controls share an id.
    const ids = Array.from(document.body.querySelectorAll('input, select, textarea')).map((el) => el.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('A2: the code-entry step offers the texted code on a number pad and passes the audit', async () => {
    await reachArmedVerify();
    const code = screen.getByRole('textbox', { name: 'Verification code' });
    expect(code.id).toBe('profile-verification-code');
    expect(code).toHaveAttribute('name', 'profile-verification-code');
    expect(code).toHaveAttribute('autocomplete', 'one-time-code');
    expect(code).toHaveAttribute('inputmode', 'numeric');
    auditFormControls(document.body);
  });

  it('A3: the Specific Dates form passes the audit, and its checkbox stays native', async () => {
    const user = userEvent.setup();
    renderProfile();
    await user.click(await screen.findByRole('tab', { name: 'Specific Dates' }));
    await user.click(await screen.findByRole('button', { name: '+ Add Override' }));

    auditFormControls(document.body);
    for (const id of ['specific-date', 'specific-start-time', 'specific-end-time', 'specific-is-available']) {
      expectIdEqualsName(id);
    }
    const checkbox = document.getElementById('specific-is-available');
    expect(checkbox).toBeInstanceOf(HTMLInputElement);
    expect((checkbox as HTMLInputElement).type).toBe('checkbox');
  });
});

// 88.6.1-53 (D-46 / R7-M7, AC-23): the Profile breadcrumb reaches the house standard the other
// four breadcrumbs reached — the Home link carries the house focus ring, the separator is
// hidden from screen readers, and the nav carries min-w-0.
describe('breadcrumb ring and separator (88.6.1-53: D-46 / R7-M7)', () => {
  it('B1: the separator is aria-hidden and the nav carries min-w-0 beside its overflow tokens', async () => {
    renderProfile();
    const nav = await screen.findByRole('navigation', { name: 'Breadcrumb' });
    expect(within(nav).getByText('>')).toHaveAttribute('aria-hidden', 'true');
    const tokens = nav.className.split(/\s+/);
    for (const cls of ['min-w-0', 'inline-block', 'max-w-full', 'wrap-break-word']) {
      expect(tokens, `the nav is missing ${cls}`).toContain(cls);
    }
  });

  it('B2: the Home link carries the house outset focus ring', async () => {
    // Read from source: the next/link mock renders children only, so the Home link has no
    // element of its own in jsdom.
    const src = await pageSource();
    const start = src.indexOf('aria-label="Breadcrumb"');
    expect(start).toBeGreaterThan(-1);
    const slice = src.slice(start, src.indexOf('</nav>', start));
    expect(slice.length).toBeGreaterThan(0);
    expect(slice.split('<Link href="/"').length - 1).toBe(1);
    const linkAt = slice.indexOf('<Link href="/"');
    const tag = slice.slice(linkAt, slice.indexOf('>', linkAt));
    for (const cls of ['focus:outline-hidden', ...FOCUS_RING_CLASSES]) {
      expect(tag, `the Home link is missing ${cls}`).toContain(cls);
    }
  });
});

// 88.6.1-53 (Req 5, Req 4, D-42, D-22): the phone block. Change number (two rows), the second tap on
// Remove and the SMS banner's Dismiss each remove the control the person pressed, so focus used to
// fall to <body>; each now lands on a real target through plan 18's shared phoneVerifyRecovery.
// A verify answer that arrives after Change number no longer undoes it (review 61), and never
// writes an old number as verified over a newer save (review M-32). Remove refuses a tap while its
// removal is in flight. The polite format hint is the house always-mounted region.
// jsdom never blurs a disabled element (C-11): the RED half of the Remove latch is the attribute
// and the request count; the focus claims are proven again in e2e/profile-pressed-controls.spec.ts.
describe('phone block focus, Remove in flight, format region (88.6.1-53: Req 5, Req 4, D-42, D-22)', () => {
  const VALID = '+1 415 555 2671';
  const NEWER = '+1 415 555 0199';
  const BANNER = 'SMS disabled — add a phone number to re-enable.';
  const REMOVE_FAILED = "We couldn't remove your number. Please try again.";
  const REMOVED_USER = { sms_enabled: true, phone: null, phone_verified: false, notification_preferences: DEFAULT_PREFS };

  // AMENDED Phase 88.9-68 (X36b): the phone Remove is the shared gated two-tap, so every commit in
  // this describe is two LIVE taps with the wait stepped past between them (passGate).
  installGateClock();

  function deferred<T = unknown>() {
    let resolve: (value: T) => void = () => {};
    const promise = new Promise<T>((r) => { resolve = r; });
    return { promise, resolve };
  }

  // Each case sets its own implementations; restore the defaults so a held one never leaks into a
  // later suite (vi.clearAllMocks keeps implementations).
  afterEach(async () => {
    const { usersAPI } = await import('@/lib/api');
    (usersAPI.verifyPhone as ReturnType<typeof vi.fn>).mockResolvedValue({});
    (usersAPI.savePhone as ReturnType<typeof vi.fn>).mockResolvedValue({});
    (usersAPI.removePhone as ReturnType<typeof vi.fn>).mockResolvedValue({});
  });

  it('C1: Change number in the code-entry row lands focus on the Phone number field, never <body>', async () => {
    const user = userEvent.setup();
    await reachArmedVerify();
    await user.click(screen.getByRole('button', { name: 'Change number' }));
    await waitFor(() =>
      expect(document.activeElement).toBe(screen.getByRole('textbox', { name: 'Phone number' }))
    );
    expect(document.activeElement).not.toBe(document.body);
  });

  it('C2: Change number in the verified row lands focus on the Phone number field, which holds the number', async () => {
    const user = userEvent.setup();
    renderProfile({ sms_enabled: true, phone: VALID, phone_verified: true });
    await user.click(await screen.findByRole('button', { name: 'Change number' }));
    await waitFor(() =>
      expect(document.activeElement).toBe(screen.getByRole('textbox', { name: 'Phone number' }))
    );
    expect(document.activeElement).not.toBe(document.body);
    expect(screen.getByRole('textbox', { name: 'Phone number' })).toHaveValue(VALID);
  });

  it('C3: a verify answer that lands after Change number does not undo it, and the server truth still lands (review 61)', async () => {
    const user = userEvent.setup();
    const { usersAPI } = await import('@/lib/api');
    const check = deferred();
    (usersAPI.verifyPhone as ReturnType<typeof vi.fn>).mockImplementation(() => check.promise);

    const verify = await reachArmedVerify();
    await user.click(verify);
    await waitFor(() => expect(verify).toHaveAttribute('aria-disabled', 'true'));
    await user.click(screen.getByRole('button', { name: 'Change number' }));
    await waitFor(() =>
      expect(document.activeElement).toBe(screen.getByRole('textbox', { name: 'Phone number' }))
    );

    await act(async () => { check.resolve({ verified: true }); });

    // POSITIVE settle first: the server did verify that number, so the SMS toggles unlock.
    await waitFor(() =>
      expect(screen.getByRole('switch', { name: 'New Event SMS notifications' })).not.toBeDisabled()
    );
    const field = screen.getByRole('textbox', { name: 'Phone number' });
    expect(field.isConnected).toBe(true);
    expect(document.activeElement).toBe(field);
    expect(screen.queryByText('Phone verified')).toBeNull();
  });

  it('C4: a verify answer that lands after a NEWER number was saved writes nothing (review M-32, Edge R11 ordering)', async () => {
    const user = userEvent.setup();
    const { usersAPI } = await import('@/lib/api');
    const { patchSelfCache } = await import('@/lib/hooks/selfIdentityCache');
    const check = deferred();
    (usersAPI.verifyPhone as ReturnType<typeof vi.fn>).mockImplementation(() => check.promise);

    const verify = await reachArmedVerify();
    await user.click(verify);
    await waitFor(() => expect(verify).toHaveAttribute('aria-disabled', 'true'));
    await user.click(screen.getByRole('button', { name: 'Change number' }));
    const field = await screen.findByRole('textbox', { name: 'Phone number' });
    fireEvent.change(field, { target: { value: NEWER } });
    fireEvent.click(screen.getByRole('button', { name: 'Save & Verify' }));
    // POSITIVE: the page reached code entry for the NEW number.
    const code = await screen.findByRole('textbox', { name: 'Verification code' });
    expect(screen.getByText(/^Code sent to/)).toHaveTextContent('555 0199');

    await act(async () => { check.resolve({ verified: true }); });
    await act(async () => { await new Promise((r) => setTimeout(r, 0)); });

    expect(screen.getByRole('switch', { name: 'New Event SMS notifications' })).toBeDisabled();
    expect(screen.queryByText('Phone verified')).toBeNull();
    expect(code.isConnected).toBe(true);
    expect(patchSelfCache).not.toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ phone_verified: true })
    );
  });

  it('R1: four taps across one held removal send ONE removePhone; Remove stays aria-disabled and never re-arms', async () => {
    const { usersAPI } = await import('@/lib/api');
    const removal = deferred();
    (usersAPI.removePhone as ReturnType<typeof vi.fn>).mockImplementation(() => removal.promise);
    renderProfile({ sms_enabled: true, phone: VALID, phone_verified: true });

    const remove = await screen.findByRole('button', { name: 'Remove' });
    fireEvent.click(remove);
    // The SAME node is now armed, and live once the wait has passed.
    expect(remove).toHaveAttribute('aria-pressed', 'true');
    passGate();
    expect(remove).toHaveTextContent(/^Tap again$/);
    fireEvent.click(remove);
    // POSITIVE settle on the same node: the removal is running (no longer armed).
    await waitFor(() => expect(remove).not.toHaveAttribute('aria-pressed'));
    expect(remove).toHaveAttribute('aria-disabled', 'true');
    fireEvent.click(remove);
    fireEvent.click(remove);

    expect(usersAPI.removePhone).toHaveBeenCalledTimes(1);
    expect(remove).toHaveTextContent('Remove');
    expect(remove).not.toHaveTextContent('Tap again');
    expect(remove).not.toHaveAttribute('aria-pressed');
    expect(remove).toHaveAttribute('aria-disabled', 'true');

    await act(async () => { removal.resolve(REMOVED_USER); });
    await screen.findByText(BANNER);
    expect(usersAPI.removePhone).toHaveBeenCalledTimes(1);
  });

  it('R2: focus stays on Remove while the removal is held, then lands on the banner statement, never <body>', async () => {
    const user = userEvent.setup();
    const { usersAPI } = await import('@/lib/api');
    const removal = deferred();
    (usersAPI.removePhone as ReturnType<typeof vi.fn>).mockImplementation(() => removal.promise);
    renderProfile({ sms_enabled: true, phone: VALID, phone_verified: true });

    const remove = await screen.findByRole('button', { name: 'Remove' });
    await user.click(remove);
    passGate();
    await user.click(remove);
    // CONFIRM-ONLY in jsdom (C-11): the held removal leaves the pressed control focused. The R5
    // ordering is proven in the phone e2e spec in a real browser.
    expect(document.activeElement).toBe(remove);

    await act(async () => { removal.resolve(REMOVED_USER); });
    await waitFor(() => expect(document.activeElement).toBe(screen.getByText(BANNER)));
    expect(document.activeElement).not.toBe(document.body);
    expect(remove.isConnected).toBe(false);
  });

  it('R3: a failed removal releases the latch, keeps the diagnostic shape, and a second removal is sent', async () => {
    const { usersAPI } = await import('@/lib/api');
    (usersAPI.removePhone as ReturnType<typeof vi.fn>)
      .mockRejectedValueOnce(new Error('boom'))
      .mockResolvedValue(REMOVED_USER);
    renderProfile({ sms_enabled: true, phone: VALID, phone_verified: true });

    const remove = await screen.findByRole('button', { name: 'Remove' });
    fireEvent.click(remove);
    passGate();
    fireEvent.click(remove);
    await screen.findByText(REMOVE_FAILED);
    expect(loggerMock().info).toHaveBeenCalledWith('Error removing phone:', expect.any(Object));
    await waitFor(() => expect(remove).not.toHaveAttribute('aria-disabled'));

    fireEvent.click(remove);
    passGate();
    fireEvent.click(remove);
    expect(usersAPI.removePhone).toHaveBeenCalledTimes(2);
    await screen.findByText(BANNER);
  });

  it('R4: the banner Dismiss lands focus on the Phone number field it points at, never <body> (review 214)', async () => {
    const user = userEvent.setup();
    const { usersAPI } = await import('@/lib/api');
    (usersAPI.removePhone as ReturnType<typeof vi.fn>).mockResolvedValue(REMOVED_USER);
    renderProfile({ sms_enabled: true, phone: VALID, phone_verified: true });

    const remove = await screen.findByRole('button', { name: 'Remove' });
    await user.click(remove);
    passGate();
    await user.click(remove);
    await screen.findByText(BANNER);

    await user.click(screen.getByRole('button', { name: 'Dismiss' }));
    await waitFor(() =>
      expect(document.activeElement).toBe(screen.getByRole('textbox', { name: 'Phone number' }))
    );
    expect(document.activeElement).not.toBe(document.body);
    expect(screen.queryByText(BANNER)).toBeNull();
  });

  // R065 / B3a (owner pick, 88.9-PICKS-B1.json, 2026-11-04; UI-SPEC R2-69): the SMS-disabled box is the
  // OPAQUE status-warning family, and its Dismiss halo is that same declared key with no dark variant
  // (ring vs halo 6.65 / 6.37, band 1.00 in both themes). Only classes move; the R4 flow above is reused.
  it('R065 halo (88.9): the SMS-disabled box and its Dismiss sit on the status-warning family, halo the same token', async () => {
    const user = userEvent.setup();
    const { usersAPI } = await import('@/lib/api');
    (usersAPI.removePhone as ReturnType<typeof vi.fn>).mockResolvedValue(REMOVED_USER);
    renderProfile({ sms_enabled: true, phone: VALID, phone_verified: true });

    const remove = await screen.findByRole('button', { name: 'Remove' });
    await user.click(remove);
    passGate();
    await user.click(remove);
    const sentence = await screen.findByText(BANNER);
    const box = sentence.parentElement as HTMLElement;

    const boxClasses = box.className.split(/\s+/);
    for (const cls of ['bg-status-warning-subtle', 'border', 'border-status-warning']) expect(boxClasses).toContain(cls);
    expect(boxClasses.filter((c) => c.includes('amber'))).toEqual([]);

    const sentenceClasses = sentence.className.split(/\s+/);
    expect(sentenceClasses).toContain('text-sm');
    expect(sentenceClasses).toContain('text-content-status-warning');
    expect(sentenceClasses.filter((c) => c.includes('amber'))).toEqual([]);

    const dismissClasses = screen.getByRole('button', { name: 'Dismiss' }).className.split(/\s+/);
    // AMENDED Phase 89.6-27 (O-M4-pencil): the box is held in px now (owner pick O-M4, Fixed+).
    for (const cls of [
      'text-content-status-warning',
      'min-h-[44px]',
      'min-w-[44px]',
      '-m-2',
    ]) {
      expect(dismissClasses).toContain(cls);
    }
    expectFocusRing(dismissClasses, 'Dismiss');
    expectRingGround(dismissClasses, 'warning', 'Dismiss');
    expect(dismissClasses.filter((c) => c.startsWith('dark:focus-visible:ring-offset-'))).toEqual([]);
    expect(dismissClasses.filter((c) => c.includes('amber'))).toEqual([]);
  });

  it('F1: the format hint is one always-mounted polite region, empty and visually hidden until an error, and the same node after', async () => {
    renderProfile({ sms_enabled: true });
    const phone = await screen.findByRole('textbox', { name: 'Phone number' });
    const region = document.getElementById('phone-format-error');
    expect(region).not.toBeNull();
    expect(region).toHaveAttribute('role', 'status');
    expect(region?.textContent).toBe('');
    expect(region?.className.split(/\s+/)).toContain('sr-only');

    fireEvent.change(phone, { target: { value: '1234567' } });
    // C-6: node identity, not presence.
    expect(document.getElementById('phone-format-error')).toBe(region);
    expect(region?.textContent).toBe('Invalid phone number');
    const shown = region?.className.split(/\s+/) ?? [];
    expect(shown).not.toContain('sr-only');
    for (const cls of ['text-content-status-error', 'text-xs', 'mt-1']) expect(shown).toContain(cls);
    expect(phone.getAttribute('aria-describedby') ?? '').toContain('phone-format-error');

    fireEvent.change(phone, { target: { value: VALID } });
    expect(document.getElementById('phone-format-error')).toBe(region);
    expect(region?.textContent).toBe('');
    expect(region?.className.split(/\s+/)).toContain('sr-only');
    expect(phone.getAttribute('aria-describedby') ?? '').not.toContain('phone-format-error');

    // R8 idempotency: the same error a second time re-sets the SAME node's text.
    fireEvent.change(phone, { target: { value: '1234567' } });
    expect(document.getElementById('phone-format-error')).toBe(region);
    expect(region?.textContent).toBe('Invalid phone number');
  });

  it('D1: the phone error alert stays conditionally mounted, and its DECISION marker reads true under D-42', async () => {
    const src = await pageSource();
    expect(src).toContain('DECISION Phase 88-25 (DEF-88-19-04)');
    expect(src).toContain('AMENDED Phase 88.6.1-53 (D-42');
    expect(src).not.toContain('that would make it polite');

    renderProfile({ sms_enabled: true });
    await screen.findByRole('textbox', { name: 'Phone number' });
    expect(document.getElementById('phone-flow-error')).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// 88.6.1-59 Task 1 (D-35, Req 4, Req 5; D-44, Req 6): Save Schedule and Save Override are
// PRESSED controls. While a save runs each keeps its node and its label (88.9-24 rule 1), carries
// aria-disabled (never native disabled) and refuses every further press through one shared
// first-line latch; a success closes the form and focus lands on the form's own toggle. The two
// toggles are disclosures: aria-expanded always, aria-controls only while the form exists.
describe('availability Save in flight (88.6.1-59: D-35, Req 4, Req 5)', () => {
  type Mock = ReturnType<typeof vi.fn>;

  function deferred<T = unknown>() {
    let resolve: (value: T) => void = () => {};
    const promise = new Promise<T>((r) => { resolve = r; });
    return { promise, resolve };
  }

  // The Specific Dates tab, reached the way the end-before-start case reaches it.
  async function openSpecificDates(user: ReturnType<typeof userEvent.setup>) {
    (await screen.findByRole('tab', { name: 'Specific Dates' })).focus();
    await user.keyboard('{Enter}');
  }

  // Each case sets its own implementation; vi.clearAllMocks keeps implementations, so a held one
  // would leak into a later suite (the implementation-persistence trap).
  afterEach(async () => {
    const { availabilityAPI } = await import('@/lib/api');
    (availabilityAPI.createRecurringPattern as Mock).mockResolvedValue({});
    (availabilityAPI.createOverride as Mock).mockResolvedValue({});
  });

  // AMENDED Phase 88.9-24 (save-feedback rule 1): the label no longer swaps to the in-flight word.
  it('S1 rule 1 (88.9): Save Schedule keeps its label and shows the spinner while saving, under aria-disabled, and three presses send one request', async () => {
    const { availabilityAPI } = await import('@/lib/api');
    const pending = deferred();
    (availabilityAPI.createRecurringPattern as Mock).mockReturnValue(pending.promise);
    renderProfile();

    fireEvent.click(await screen.findByRole('button', { name: '+ Add Schedule' }));
    fireEvent.click(screen.getByRole('button', { name: 'Mon' }));
    const save = screen.getByRole('button', { name: 'Save Schedule' });
    fireEvent.click(save);

    // Positive signal on the SAME node.
    await waitFor(() => expect(save).toHaveAttribute('aria-disabled', 'true'));
    expect(save).not.toBeDisabled();
    expect(save.isConnected).toBe(true);
    expect(save.firstChild?.textContent).toBe('Save Schedule');
    expect(save).toHaveAccessibleName('Save Schedule, saving');
    await waitFor(() => expect(save.querySelectorAll('[data-slot="spinner"]')).toHaveLength(1)); // AMENDED Phase 88.9-54 (R-C3b): waits for the 200 ms appear

    fireEvent.click(save);
    fireEvent.click(save);
    expect(availabilityAPI.createRecurringPattern).toHaveBeenCalledTimes(1);
    expect(save).toHaveAttribute('aria-disabled', 'true');
    expect(save.firstChild?.textContent).toBe('Save Schedule');

    await act(async () => { pending.resolve({}); });
  });

  // AMENDED Phase 88.9-24 (save-feedback rule 1): the label no longer swaps to the in-flight word.
  it('S2 rule 1 (88.9): Save Override keeps its label and shows the spinner while saving, under aria-disabled, and three presses send one request', async () => {
    const user = userEvent.setup();
    const { availabilityAPI } = await import('@/lib/api');
    const pending = deferred();
    (availabilityAPI.createOverride as Mock).mockReturnValue(pending.promise);
    renderProfile();

    await openSpecificDates(user);
    fireEvent.click(await screen.findByRole('button', { name: '+ Add Override' }));
    const save = screen.getByRole('button', { name: 'Save Override' });
    fireEvent.click(save);

    await waitFor(() => expect(save).toHaveAttribute('aria-disabled', 'true'));
    expect(save).not.toBeDisabled();
    expect(save.isConnected).toBe(true);
    expect(save.firstChild?.textContent).toBe('Save Override');
    expect(save).toHaveAccessibleName('Save Override, saving');
    await waitFor(() => expect(save.querySelectorAll('[data-slot="spinner"]')).toHaveLength(1)); // AMENDED Phase 88.9-54 (R-C3b): waits for the 200 ms appear

    fireEvent.click(save);
    fireEvent.click(save);
    expect(availabilityAPI.createOverride).toHaveBeenCalledTimes(1);
    expect(save).toHaveAttribute('aria-disabled', 'true');
    expect(save.firstChild?.textContent).toBe('Save Override');

    await act(async () => { pending.resolve({}); });
  });

  it('S3: a successful Save Schedule closes the form and focus lands on + Add Schedule, after the removal', async () => {
    const user = userEvent.setup();
    const { availabilityAPI } = await import('@/lib/api');
    const pending = deferred();
    (availabilityAPI.createRecurringPattern as Mock).mockReturnValue(pending.promise);
    renderProfile();

    await user.click(await screen.findByRole('button', { name: '+ Add Schedule' }));
    await user.click(screen.getByRole('button', { name: 'Mon' }));
    const save = screen.getByRole('button', { name: 'Save Schedule' });
    await user.click(save);
    // CONFIRM-ONLY in jsdom (jsdom never blurs a disabled element, C-11): the pressed control
    // still holds focus while the create is held. The real-browser proof is the phone e2e arm.
    await waitFor(() => expect(save).toHaveAttribute('aria-disabled', 'true'));
    expect(document.activeElement).toBe(save);

    await act(async () => { pending.resolve({}); });

    await waitFor(() =>
      expect(document.activeElement).toBe(screen.getByRole('button', { name: '+ Add Schedule' }))
    );
    expect(document.activeElement).not.toBe(document.body);
    expect(save.isConnected).toBe(false);
  });

  it('S4: a successful Save Override closes the form and focus lands on + Add Override', async () => {
    const user = userEvent.setup();
    const { availabilityAPI } = await import('@/lib/api');
    const pending = deferred();
    (availabilityAPI.createOverride as Mock).mockReturnValue(pending.promise);
    renderProfile();

    await openSpecificDates(user);
    await user.click(await screen.findByRole('button', { name: '+ Add Override' }));
    const save = screen.getByRole('button', { name: 'Save Override' });
    await user.click(save);
    // CONFIRM-ONLY in jsdom (C-11), as in S3.
    await waitFor(() => expect(save).toHaveAttribute('aria-disabled', 'true'));
    expect(document.activeElement).toBe(save);

    await act(async () => { pending.resolve({}); });

    await waitFor(() =>
      expect(document.activeElement).toBe(screen.getByRole('button', { name: '+ Add Override' }))
    );
    expect(document.activeElement).not.toBe(document.body);
  });

  it('S5: a failed Save Schedule releases the latch, keeps the form, and logs the unchanged diagnostic', async () => {
    const { availabilityAPI } = await import('@/lib/api');
    (availabilityAPI.createRecurringPattern as Mock)
      .mockRejectedValueOnce(new Error('boom'))
      .mockResolvedValue({});
    renderProfile();

    fireEvent.click(await screen.findByRole('button', { name: '+ Add Schedule' }));
    fireEvent.click(screen.getByRole('button', { name: 'Mon' }));
    fireEvent.click(screen.getByRole('button', { name: 'Save Schedule' }));

    await waitFor(() =>
      expect(toastMock().error).toHaveBeenCalledWith("We couldn't save that schedule. Please try again.")
    );
    expect(loggerMock().info).toHaveBeenCalledWith('Error creating schedule:', expect.any(Object));
    const save = await screen.findByRole('button', { name: 'Save Schedule' });
    expect(save).not.toHaveAttribute('aria-disabled');
    expect(save).not.toBeDisabled();
    expect(screen.getByRole('heading', { name: 'New Schedule' })).toBeInTheDocument();

    fireEvent.click(save);
    await waitFor(() => expect(availabilityAPI.createRecurringPattern).toHaveBeenCalledTimes(2));
  });

  it('S6: the availability recovery is wired to the heading fallback and both toggles (R5 empty)', async () => {
    const source = await pageSource();
    expect(source).toContain('useFocusRecovery({ fallback: availabilityHeadingRef })');
    expect(source).toContain('ref={availabilityHeadingRef}');
    expect(source).toContain('ref={addScheduleToggleRef}');
    expect(source).toContain('ref={addOverrideToggleRef}');
  });

  it('S7: + Add Schedule is a disclosure, aria-controls only while its form exists (D-44)', async () => {
    renderProfile();
    const toggle = await screen.findByRole('button', { name: '+ Add Schedule' });
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    expect(toggle).not.toHaveAttribute('aria-controls');

    fireEvent.click(toggle);
    await waitFor(() => expect(toggle.textContent).toBe('Cancel'));
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    const panel = document.getElementById(toggle.getAttribute('aria-controls') ?? '');
    expect(panel).not.toBeNull();
    expect(within(panel as HTMLElement).getByRole('heading', { name: 'New Schedule' })).toBeInTheDocument();

    fireEvent.click(toggle);
    await waitFor(() => expect(toggle.textContent).toBe('+ Add Schedule'));
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    expect(toggle).not.toHaveAttribute('aria-controls');
  });

  it('S8: + Add Override is a disclosure, aria-controls only while its form exists (D-44)', async () => {
    const user = userEvent.setup();
    renderProfile();
    await openSpecificDates(user);
    const toggle = await screen.findByRole('button', { name: '+ Add Override' });
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    expect(toggle).not.toHaveAttribute('aria-controls');

    fireEvent.click(toggle);
    await waitFor(() => expect(toggle.textContent).toBe('Cancel'));
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    const panel = document.getElementById(toggle.getAttribute('aria-controls') ?? '');
    expect(panel).not.toBeNull();
    expect(
      within(panel as HTMLElement).getByRole('heading', { name: 'New Specific Override' })
    ).toBeInTheDocument();

    fireEvent.click(toggle);
    await waitFor(() => expect(toggle.textContent).toBe('+ Add Override'));
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    expect(toggle).not.toHaveAttribute('aria-controls');
  });
});

// ---------------------------------------------------------------------------
// 88.6.1-59 Task 2 (Req 11, AC-29 / RF1, Req 5): what the availability lists show after a
// write. A multi-day save that fails part-way drops the days it saved from the selection and
// re-reads the list; a failed refresh keeps the rows under plan 70's notice (the full banner only
// when nothing is retained, or on an access answer); focus never falls to the body when a row,
// the notice or the rows leave; a row Delete lands on the panel's toggle.
describe('availability lists after a write (88.6.1-59: Req 11, AC-29 / RF1, Req 5)', () => {
  installGateClock();

  type Mock = ReturnType<typeof vi.fn>;
  // Copy row RF1 (D-47), written ONCE here (contract C7). The notice renders it twice while it
  // shows (the visible line and its polite region), so every query is an All query. A notice
  // mounted mid-failure fills its region only after plan 70's dwell (quietOnMount), so the
  // two-carrier count is waited for, never read on the first find.
  const RF1 = "Couldn't refresh. Showing what loaded earlier.";
  const OVERRIDE = {
    id: 'override-1',
    type: 'specific_override',
    is_available: true,
    pattern_data: { date: '2026-11-03', startTime: '18:00', endTime: '22:00' },
  };

  function deferred<T = unknown>() {
    let resolve: (value: T) => void = () => {};
    const promise = new Promise<T>((r) => { resolve = r; });
    return { promise, resolve };
  }

  async function openSpecificDates(user: ReturnType<typeof userEvent.setup>) {
    (await screen.findByRole('tab', { name: 'Specific Dates' })).focus();
    await user.keyboard('{Enter}');
  }

  // The unpressed re-attempt: a tab return, the useFetchErrorState.test.tsx idiom.
  function fireVisible() {
    Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true });
    document.dispatchEvent(new Event('visibilitychange'));
  }

  // The mocked useQuery reads `h` on render, so a changed query state commits only on a render.
  async function rerenderPage(rerender: (ui: React.ReactElement) => void) {
    await act(async () => { rerender(<Profile />); });
  }

  const schedulesHeading = () => screen.getByRole('heading', { name: 'Availability Schedules' });

  afterEach(async () => {
    const { availabilityAPI } = await import('@/lib/api');
    h.refetchPatterns.mockReset();
    (availabilityAPI.createRecurringPattern as Mock).mockResolvedValue({});
    (availabilityAPI.deleteAvailability as Mock).mockResolvedValue({});
  });

  it('M1: a multi-day save that fails on Tuesday re-reads the list, drops Monday, and the retry never re-sends Monday', async () => {
    const { availabilityAPI } = await import('@/lib/api');
    let failedOnce = false;
    (availabilityAPI.createRecurringPattern as Mock).mockImplementation(
      async (_id: string, formData: { dayOfWeek: number }) => {
        if (formData.dayOfWeek === 2 && !failedOnce) {
          failedOnce = true;
          throw new Error('boom');
        }
        return {};
      }
    );
    renderProfile();

    fireEvent.click(await screen.findByRole('button', { name: '+ Add Schedule' }));
    const mon = screen.getByRole('button', { name: 'Mon' });
    fireEvent.click(mon);
    fireEvent.click(screen.getByRole('button', { name: 'Tue' }));
    fireEvent.click(screen.getByRole('button', { name: 'Wed' }));
    fireEvent.click(screen.getByRole('button', { name: 'Save Schedule' }));

    await waitFor(() =>
      expect(toastMock().error).toHaveBeenCalledWith("We couldn't save that schedule. Please try again.")
    );
    await waitFor(() => expect(mon).toHaveAttribute('aria-pressed', 'false'));
    expect(h.refetchPatterns).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('button', { name: 'Tue' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: 'Wed' })).toHaveAttribute('aria-pressed', 'true');
    const save = await screen.findByRole('button', { name: 'Save Schedule' });
    await waitFor(() => expect(save).not.toHaveAttribute('aria-disabled'));

    fireEvent.click(save);
    await waitFor(() => expect(availabilityAPI.createRecurringPattern).toHaveBeenCalledTimes(4));
    const sent = (availabilityAPI.createRecurringPattern as Mock).mock.calls.map(
      (call) => (call[1] as { dayOfWeek: number }).dayOfWeek
    );
    expect(sent).toEqual([1, 2, 2, 3]);
  });

  it('M2: a failure with nothing confirmed still re-reads the list and keeps the whole selection', async () => {
    const { availabilityAPI } = await import('@/lib/api');
    (availabilityAPI.createRecurringPattern as Mock).mockRejectedValueOnce(
      new ApiError('Gateway timeout', 'internal', 504)
    );
    renderProfile();

    fireEvent.click(await screen.findByRole('button', { name: '+ Add Schedule' }));
    fireEvent.click(screen.getByRole('button', { name: 'Mon' }));
    fireEvent.click(screen.getByRole('button', { name: 'Tue' }));
    fireEvent.click(screen.getByRole('button', { name: 'Save Schedule' }));

    await waitFor(() => expect(toastMock().error).toHaveBeenCalled());
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Save Schedule' })).not.toHaveAttribute('aria-disabled')
    );
    expect(h.refetchPatterns).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('button', { name: 'Mon' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: 'Tue' })).toHaveAttribute('aria-pressed', 'true');
  });

  it('P1: a failed refresh keeps the schedules under RF1, in a status region that was already there', async () => {
    h.patterns = PATTERNS;
    const { rerender } = renderProfile();
    await screen.findByRole('button', { name: 'Delete Monday schedule' });
    const before = screen.getAllByRole('status');

    h.patternsError = new Error('boom');
    rerender(<Profile />);

    await waitFor(() => expect(screen.getAllByText(RF1)).toHaveLength(2));
    expect(screen.getByRole('button', { name: 'Delete Monday schedule' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Delete Tuesday schedule' })).toBeInTheDocument();
    expect(screen.queryByText("Couldn't load your schedules")).toBeNull();
    expect(screen.getAllByRole('button', { name: 'Retry' })).toHaveLength(1);
    const region = screen.getAllByRole('status').find((node) => node.textContent === RF1);
    expect(region).toBeDefined();
    // Contract C8 b: the region pre-existed (node identity, C-6).
    expect(before).toContain(region);
  });

  it('P2: a list that loaded empty keeps its empty sentence, with RF1 above it (D-50)', async () => {
    h.patterns = [];
    h.patternsError = new Error('boom');
    renderProfile();

    await waitFor(() => expect(screen.getAllByText(RF1)).toHaveLength(2));
    const sentence = screen.getByText('No schedules set. Add one to get started.');
    const row = screen.getByRole('button', { name: 'Retry' }).parentElement as HTMLElement;
    expect(row.textContent).toContain(RF1);
    expect(row.compareDocumentPosition(sentence) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.queryByText("Couldn't load your schedules")).toBeNull();
  });

  it('P3: a failed load with nothing retained shows only the full banner, never an empty sentence or RF1', async () => {
    h.patterns = undefined;
    h.patternsError = new Error('boom');
    renderProfile();

    // CONFIRM-ONLY against the pre-task page: it pins that the nothing-retained arm survives.
    await screen.findByText("Couldn't load your schedules");
    expect(screen.queryByText('No schedules set. Add one to get started.')).toBeNull();
    expect(screen.queryAllByText(RF1)).toHaveLength(0);
  });

  it('P4: a failed refresh keeps the overrides under RF1 on the Specific Dates tab', async () => {
    const user = userEvent.setup();
    h.patterns = [OVERRIDE];
    h.patternsError = new Error('boom');
    renderProfile();
    await openSpecificDates(user);

    await waitFor(() => expect(screen.getAllByText(RF1)).toHaveLength(2));
    expect(screen.getByRole('button', { name: /^Delete .+ override$/ })).toBeInTheDocument();
    expect(screen.queryByText("Couldn't load your overrides")).toBeNull();
  });

  it('P5: a successful Retry removes the notice and lands focus on the Availability Schedules heading', async () => {
    const user = userEvent.setup();
    h.patterns = PATTERNS;
    h.patternsError = new Error('boom');
    h.refetchPatterns.mockImplementation(async () => {
      h.patternsError = null;
      return { isError: false };
    });
    const { rerender } = renderProfile();

    await user.click(await screen.findByRole('button', { name: 'Retry' }));
    await rerenderPage(rerender);

    await waitFor(() => expect(document.activeElement).toBe(schedulesHeading()));
    expect(document.activeElement).not.toBe(document.body);
    expect(screen.queryByRole('button', { name: 'Retry' })).toBeNull();
    expect(screen.queryAllByText(RF1)).toHaveLength(0);
    expect(screen.getByRole('button', { name: 'Delete Monday schedule' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Delete Tuesday schedule' })).toBeInTheDocument();
  });

  it('P6: a 401 or 403 over the kept schedules withdraws them for the full banner and its register line', async () => {
    // CONFIRM-ONLY against the pre-task page (its exclusive banner shows exactly this); RED
    // against a plant that hands the rows' presence to the notice without the retention hook.
    for (const error of [
      new ApiError('Unauthorized', 'unauthorized', 401),
      new ApiError('Forbidden', 'forbidden', 403),
    ]) {
      h.patterns = PATTERNS;
      h.patternsError = error;
      renderProfile();
      await screen.findByText("Couldn't load your schedules");
      expect(screen.getByText(messageBesideRetry(getFetchErrorMessage(error)))).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Delete Monday schedule' })).toBeNull();
      expect(screen.queryAllByText(RF1)).toHaveLength(0);
      cleanup();
    }
  });

  it('P7: a first-load Try again that succeeds lands focus on the Availability Schedules heading', async () => {
    const user = userEvent.setup();
    h.patterns = undefined;
    h.patternsError = new Error('boom');
    h.refetchPatterns.mockImplementation(async () => {
      h.patternsError = null;
      h.patterns = PATTERNS;
      return { isError: false };
    });
    const { rerender } = renderProfile();

    await user.click(await screen.findByRole('button', { name: 'Try again' }));
    await rerenderPage(rerender);

    await waitFor(() => expect(document.activeElement).toBe(schedulesHeading()));
    expect(document.activeElement).not.toBe(document.body);
  });

  // Wave 7 CI gate (2026-10-17, run 39020174955): the PRESS half of P7, where a real browser takes
  // it. A never-loaded TanStack query reports `pending` at the press, so the page swaps the full
  // banner for its loading line while Try again holds focus, and focus moves THEN (P7's success
  // rerender finds it already moved). DECISION Phase 88.6.1-59 (AC-29 / RF1, D-05) and DECISION
  // Phase 88.6.1-70 (Req 5, focusTarget) send it to the panel's level-3 heading before plan 21's
  // floor; e2e/error-recovery-floor.spec.ts test 1 and e2e/report-form-survives-recovery.spec.ts
  // follow this record.
  it('P7b: a first-load Try again lands focus on the Availability Schedules heading at the press, not the page h1', async () => {
    const user = userEvent.setup();
    h.patterns = undefined;
    h.patternsError = new Error('boom');
    let release: () => void = () => {};
    h.refetchPatterns.mockImplementation(
      () =>
        new Promise((resolve) => {
          h.patternsError = null;
          h.patternsPending = true;
          release = () => {
            h.patternsPending = false;
            h.patterns = [];
            resolve({ isError: false });
          };
        })
    );
    const { rerender } = renderProfile();

    await user.click(await screen.findByRole('button', { name: 'Try again' }));
    await rerenderPage(rerender);

    expect(screen.getByText('Loading schedules...')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull();
    await waitFor(() => expect(document.activeElement).toBe(schedulesHeading()));
    expect(document.activeElement).not.toBe(screen.getByRole('heading', { level: 1 }));

    await act(async () => { release(); });
    await rerenderPage(rerender);
    expect(screen.queryByText('Loading schedules...')).toBeNull();
    expect(document.activeElement).toBe(schedulesHeading());
  });

  it('P8: a 500 or a network failure over the kept schedules shows RF1 above them', async () => {
    for (const error of [
      new ApiError('Server error', 'internal', 500),
      new ApiError('Network error', 'network', 0),
    ]) {
      h.patterns = PATTERNS;
      h.patternsError = error;
      renderProfile();
      await waitFor(() => expect(screen.getAllByText(RF1)).toHaveLength(2));
      expect(screen.getByRole('button', { name: 'Delete Monday schedule' })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Delete Tuesday schedule' })).toBeInTheDocument();
      expect(screen.queryByText("Couldn't load your schedules")).toBeNull();
      cleanup();
    }
  });

  it('P9: an unpressed re-attempt answered 403 or 401 withdraws the rows while a Delete holds focus, and focus lands on the heading', async () => {
    for (const answer of [
      new ApiError('Forbidden', 'forbidden', 403),
      new ApiError('Unauthorized', 'unauthorized', 401),
    ]) {
      h.patterns = PATTERNS;
      h.patternsError = new Error('boom');
      const { rerender } = renderProfile();
      await waitFor(() => expect(screen.getAllByText(RF1)).toHaveLength(2));
      act(() => screen.getByRole('button', { name: 'Delete Monday schedule' }).focus());
      h.refetchPatterns.mockImplementation(async () => {
        h.patternsError = answer;
        return { isError: true };
      });

      await act(async () => { fireVisible(); });
      await rerenderPage(rerender);

      await screen.findByText("Couldn't load your schedules");
      expect(screen.queryByRole('button', { name: 'Delete Monday schedule' })).toBeNull();
      await waitFor(() => expect(document.activeElement).toBe(schedulesHeading()));
      expect(document.activeElement).not.toBe(document.body);
      cleanup();
      h.refetchPatterns.mockReset();
    }
  });

  it('P10: an unpressed re-attempt that succeeds while Retry holds focus lands on the heading', async () => {
    h.patterns = PATTERNS;
    h.patternsError = new Error('boom');
    const { rerender } = renderProfile();
    await waitFor(() => expect(screen.getAllByText(RF1)).toHaveLength(2));
    act(() => screen.getByRole('button', { name: 'Retry' }).focus());
    h.refetchPatterns.mockImplementation(async () => {
      h.patternsError = null;
      return { isError: false };
    });

    await act(async () => { fireVisible(); });
    await rerenderPage(rerender);

    await waitFor(() => expect(screen.queryByRole('button', { name: 'Retry' })).toBeNull());
    expect(screen.getByRole('button', { name: 'Delete Monday schedule' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Delete Tuesday schedule' })).toBeInTheDocument();
    await waitFor(() => expect(document.activeElement).toBe(schedulesHeading()));
    expect(document.activeElement).not.toBe(document.body);
  });

  it('P11: an access answer is remembered across a remount over the cached query (C10 memory with the cache entry)', async () => {
    // This suite mocks useQuery, so there is no real cache. A fake QueryClientContext stands in
    // for the one property a real cache gives: the SAME entry object for the patterns key on both
    // sides of an unmount. Every other key finds nothing (the hook's instance memory serves).
    const fakeClient = {
      getQueryCache: () => ({
        find: (filters: { queryKey?: unknown }) =>
          JSON.stringify(filters?.queryKey) ===
          JSON.stringify(availabilityKeys.patterns(h.self?.id as string | undefined))
            ? h.patternsEntry
            : undefined,
        // P5 A-79: useRetainedContent looks its query up by hash (`get`), so the fake answers both.
        get: (hash: string) =>
          hash === hashKey(availabilityKeys.patterns(h.self?.id as string | undefined))
            ? h.patternsEntry
            : undefined,
      }),
    };
    const wrapper = ({ children }: { children: React.ReactNode }) => (
      <QueryClientContext.Provider value={fakeClient as never}>{children}</QueryClientContext.Provider>
    );
    // CONFIRM-ONLY against Task 1's page (its exclusive banner shows on every error); RED against
    // the two-argument hook call.
    h.patterns = PATTERNS;
    const first = renderProfile({}, { wrapper });
    await screen.findByRole('button', { name: 'Delete Monday schedule' });

    h.patternsError = new ApiError('Forbidden', 'forbidden', 403);
    await rerenderPage(first.rerender);
    await screen.findByText("Couldn't load your schedules");

    h.patternsError = new ApiError('Server error', 'internal', 500);
    await rerenderPage(first.rerender);
    expect(screen.getByText("Couldn't load your schedules")).toBeInTheDocument();
    expect(screen.queryAllByText(RF1)).toHaveLength(0);

    first.unmount();
    const second = renderProfile({}, { wrapper });
    await screen.findByText("Couldn't load your schedules");
    expect(screen.queryByRole('button', { name: 'Delete Monday schedule' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Delete Tuesday schedule' })).toBeNull();
    expect(screen.queryAllByText(RF1)).toHaveLength(0);

    h.patternsError = null;
    await rerenderPage(second.rerender);
    expect(await screen.findByRole('button', { name: 'Delete Monday schedule' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Delete Tuesday schedule' })).toBeInTheDocument();
  });

  it('D1: deleting a schedule lands focus on + Add Schedule after the row leaves', async () => {
    const user = userEvent.setup();
    const { availabilityAPI } = await import('@/lib/api');
    h.patterns = PATTERNS;
    const pending = deferred();
    (availabilityAPI.deleteAvailability as Mock).mockReturnValue(pending.promise);
    h.refetchPatterns.mockImplementation(async () => {
      h.patterns = [PATTERNS[1]];
      return { isError: false };
    });
    renderProfile();

    const del = await screen.findByRole('button', { name: 'Delete Monday schedule' });
    await user.click(del);
    passGate();
    await user.click(del);
    // CONFIRM-ONLY in jsdom (C-11): the committed Delete still holds focus while it is held.
    await waitFor(() => expect(availabilityAPI.deleteAvailability).toHaveBeenCalledWith('pattern-mon'));
    expect(document.activeElement).toBe(del);

    await act(async () => { pending.resolve({}); });

    await waitFor(() =>
      expect(document.activeElement).toBe(screen.getByRole('button', { name: '+ Add Schedule' }))
    );
    expect(document.activeElement).not.toBe(document.body);
    expect(screen.queryByRole('button', { name: 'Delete Monday schedule' })).toBeNull();
  });

  it('D1b (A-74, Safari shape): a Delete tapped twice without ever taking focus still lands focus on + Add Schedule', async () => {
    const { availabilityAPI } = await import('@/lib/api');
    h.patterns = PATTERNS;
    const pending = deferred();
    (availabilityAPI.deleteAvailability as Mock).mockReturnValue(pending.promise);
    h.refetchPatterns.mockImplementation(async () => {
      h.patterns = [PATTERNS[1]];
      return { isError: false };
    });
    renderProfile();

    const del = await screen.findByRole('button', { name: 'Delete Monday schedule' });
    // iOS Safari does not focus a tapped button: nothing is focused for either tap.
    (document.activeElement as HTMLElement | null)?.blur();
    fireEvent.click(del);
    passGate();
    fireEvent.click(del);
    expect(document.activeElement).toBe(document.body);
    await waitFor(() => expect(availabilityAPI.deleteAvailability).toHaveBeenCalledWith('pattern-mon'));

    await act(async () => { pending.resolve({}); });
    await waitFor(() =>
      expect(document.activeElement).toBe(screen.getByRole('button', { name: '+ Add Schedule' }))
    );
    expect(screen.queryByRole('button', { name: 'Delete Monday schedule' })).toBeNull();
  });

  it('D2: deleting an override lands focus on + Add Override', async () => {
    const user = userEvent.setup();
    h.patterns = [OVERRIDE];
    h.refetchPatterns.mockImplementation(async () => {
      h.patterns = [];
      return { isError: false };
    });
    renderProfile();
    await openSpecificDates(user);

    const del = await screen.findByRole('button', { name: /^Delete .+ override$/ });
    await user.click(del);
    passGate();
    await user.click(del);

    await waitFor(() =>
      expect(document.activeElement).toBe(screen.getByRole('button', { name: '+ Add Override' }))
    );
    expect(document.activeElement).not.toBe(document.body);
  });
});

// ---------------------------------------------------------------------------
// 88.6.1-59 Task 3 (D-35, Req 4, Req 5): the username editor's Save is a PRESSED control (its
// in-flight half aria-disabled plus a first-line latch; its blank-name half stays native), its
// Cancel is a sibling that stays natively disabled while saving, and both exits land focus on the
// Edit-username pencil that opened the editor.
describe('username Save in flight (88.6.1-59: D-35, Req 4, Req 5)', () => {
  type Mock = ReturnType<typeof vi.fn>;

  function deferred<T = unknown>() {
    let resolve: (value: T) => void = () => {};
    const promise = new Promise<T>((r) => { resolve = r; });
    return { promise, resolve };
  }

  // Scoped to the editor's button row: the Email section renders its own Cancel while its editor
  // is open.
  function editorCancel(save: HTMLElement) {
    return within(save.parentElement as HTMLElement).getByRole('button', { name: 'Cancel' });
  }

  afterEach(async () => {
    const { usersAPI } = await import('@/lib/api');
    (usersAPI.updateUsername as Mock).mockResolvedValue({ username: 'Self' });
  });

  // AMENDED Phase 88.9-24 (save-feedback rule 1): the label no longer swaps to the in-flight word.
  it('U1 rule 1 (88.9): Save keeps its label and shows the spinner while saving, under aria-disabled, Cancel stays native, three presses send one request', async () => {
    const { usersAPI } = await import('@/lib/api');
    const pending = deferred();
    (usersAPI.updateUsername as Mock).mockReturnValue(pending.promise);
    renderProfile();

    fireEvent.click(await screen.findByRole('button', { name: 'Edit username' }));
    const save = screen.getByRole('button', { name: 'Save' });
    const cancel = editorCancel(save);
    fireEvent.click(save);

    await waitFor(() => expect(save).toHaveAttribute('aria-disabled', 'true'));
    expect(save).not.toBeDisabled();
    expect(save.firstChild?.textContent).toBe('Save');
    expect(save).toHaveAccessibleName('Save, saving');
    await waitFor(() => expect(save.querySelectorAll('[data-slot="spinner"]')).toHaveLength(1)); // AMENDED Phase 88.9-54 (R-C3b): waits for the 200 ms appear
    expect(cancel).toBeDisabled();

    fireEvent.click(save);
    fireEvent.click(save);
    expect(usersAPI.updateUsername).toHaveBeenCalledTimes(1);
    expect(save).toHaveAttribute('aria-disabled', 'true');
    expect(save.firstChild?.textContent).toBe('Save');

    await act(async () => { pending.resolve({ username: 'Self' }); });
  });

  it('U2: a blank username keeps Save natively disabled, with no aria-disabled (rule of KIND)', async () => {
    renderProfile();
    fireEvent.click(await screen.findByRole('button', { name: 'Edit username' }));
    fireEvent.change(screen.getByRole('textbox', { name: 'Username' }), { target: { value: '   ' } });
    const save = screen.getByRole('button', { name: 'Save' });
    expect(save).toBeDisabled();
    expect(save).not.toHaveAttribute('aria-disabled');
  });

  it('U3: a successful Save closes the editor and focus lands on the Edit-username pencil, after the removal', async () => {
    const user = userEvent.setup();
    const { usersAPI } = await import('@/lib/api');
    const pending = deferred();
    (usersAPI.updateUsername as Mock).mockReturnValue(pending.promise);
    renderProfile();

    await user.click(await screen.findByRole('button', { name: 'Edit username' }));
    const save = screen.getByRole('button', { name: 'Save' });
    await user.click(save);
    // CONFIRM-ONLY in jsdom (C-11): the pressed Save still holds focus while the save is held.
    await waitFor(() => expect(save).toHaveAttribute('aria-disabled', 'true'));
    expect(document.activeElement).toBe(save);

    await act(async () => { pending.resolve({ username: 'Self' }); });

    await waitFor(() =>
      expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Edit username' }))
    );
    expect(document.activeElement).not.toBe(document.body);
    expect(save.isConnected).toBe(false);
  });

  it('U4: Cancel closes the editor and focus lands on the Edit-username pencil', async () => {
    const user = userEvent.setup();
    renderProfile();

    await user.click(await screen.findByRole('button', { name: 'Edit username' }));
    const cancel = editorCancel(screen.getByRole('button', { name: 'Save' }));
    await user.click(cancel);

    await waitFor(() =>
      expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Edit username' }))
    );
    expect(document.activeElement).not.toBe(document.body);
  });

  it('U5: a failed Save releases the latch, keeps the editor, and logs the unchanged diagnostic', async () => {
    const { usersAPI } = await import('@/lib/api');
    (usersAPI.updateUsername as Mock)
      .mockRejectedValueOnce(new Error('boom'))
      .mockResolvedValue({ username: 'Self' });
    renderProfile();

    fireEvent.click(await screen.findByRole('button', { name: 'Edit username' }));
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(() =>
      expect(toastMock().error).toHaveBeenCalledWith("We couldn't save your username. Please try again.")
    );
    expect(loggerMock().info).toHaveBeenCalledWith('Error updating username:', expect.any(Object));
    const save = await screen.findByRole('button', { name: 'Save' });
    expect(save.textContent).toBe('Save');
    expect(save).not.toHaveAttribute('aria-disabled');
    expect(screen.getByRole('textbox', { name: 'Username' })).toBeInTheDocument();

    fireEvent.click(save);
    await waitFor(() => expect(usersAPI.updateUsername).toHaveBeenCalledTimes(2));
  });

  it('U6: the username recovery is wired to the pencil, the h1 fallback, and both exits (R5 empty)', async () => {
    const source = await pageSource();
    expect(source).toContain('const usernameRecovery = useFocusRecovery({ fallback: profileHeadingRef });');
    expect(source).toContain('ref={editUsernamePencilRef}');
    expect(source.split('usernameRecovery.arm({ preferred: () => editUsernamePencilRef.current').length - 1).toBe(2);
  });
});

describe('BGG import in flight (88.6.1-60: D-35, Req 4, Req 5)', () => {
  type Mock = ReturnType<typeof vi.fn>;

  function deferred<T = unknown>() {
    let resolve: (value: T) => void = () => {};
    const promise = new Promise<T>((r) => { resolve = r; });
    return { promise, resolve };
  }

  afterEach(async () => {
    const { userGamesAPI } = await import('@/lib/api');
    // The persistence trap: clearAllMocks keeps an implementation, so restore the default here.
    (userGamesAPI.importBGGCollection as Mock).mockResolvedValue({ imported: 0 });
  });

  it('I1: Import Collection keeps its node and its label (rule 1) under aria-disabled, and three presses neither reopen the dialog nor send a second import', async () => {
    const { userGamesAPI } = await import('@/lib/api');
    const pending = deferred();
    (userGamesAPI.importBGGCollection as Mock).mockReturnValue(pending.promise);
    renderProfile();

    fireEvent.change(
      await screen.findByRole('textbox', { name: 'BoardGameGeek username' }),
      { target: { value: 'someone' } }
    );
    const importBtn = screen.getByRole('button', { name: 'Import Collection' });
    fireEvent.click(importBtn);
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Continue' }));

    await waitFor(() => expect(importBtn).toHaveAttribute('aria-disabled', 'true'));
    expect(importBtn).not.toBeDisabled();
    expect(importBtn.isConnected).toBe(true);
    expect(importBtn).toHaveAccessibleName('Import Collection, importing');
    expect(importBtn).toHaveTextContent(/^Import Collection/);

    // The click handler commits inside act, so a reopened dialog would already be in the document.
    fireEvent.click(importBtn);
    expect(screen.queryByRole('dialog')).toBeNull();
    fireEvent.click(importBtn);
    expect(screen.queryByRole('dialog')).toBeNull();

    expect(userGamesAPI.importBGGCollection).toHaveBeenCalledTimes(1);
    expect(importBtn).toHaveAttribute('aria-disabled', 'true');
    expect(importBtn).toHaveAccessibleName('Import Collection, importing');

    await act(async () => { pending.resolve({ imported: 0 }); });
  });

  it('I2: a second Continue before the dialog has gone starts no second import', async () => {
    const { userGamesAPI } = await import('@/lib/api');
    const pending = deferred();
    (userGamesAPI.importBGGCollection as Mock).mockReturnValue(pending.promise);
    renderProfile();

    fireEvent.change(
      await screen.findByRole('textbox', { name: 'BoardGameGeek username' }),
      { target: { value: 'someone' } }
    );
    fireEvent.click(screen.getByRole('button', { name: 'Import Collection' }));
    const cont = within(await screen.findByRole('dialog')).getByRole('button', { name: 'Continue' });
    // Two native activations before React commits the close: the jsdom model of a double Enter
    // during the dialog's exit animation.
    act(() => {
      cont.click();
      cont.click();
    });

    expect(userGamesAPI.importBGGCollection).toHaveBeenCalledTimes(1);
    await act(async () => { pending.resolve({ imported: 0 }); });
  });

  it('I3: a failed import releases the latch, keeps its diagnostic, and a second import can start', async () => {
    const { userGamesAPI } = await import('@/lib/api');
    (userGamesAPI.importBGGCollection as Mock)
      .mockRejectedValueOnce(new Error('boom'))
      .mockResolvedValue({ imported: 0 });
    renderProfile();

    fireEvent.change(
      await screen.findByRole('textbox', { name: 'BoardGameGeek username' }),
      { target: { value: 'someone' } }
    );
    const importBtn = screen.getByRole('button', { name: 'Import Collection' });
    fireEvent.click(importBtn);
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Continue' }));

    await screen.findByText("We couldn't import that collection. Check the username and try again.");
    expect(loggerMock().info).toHaveBeenCalledWith('Error importing BGG collection:', expect.any(Object));
    await waitFor(() => expect(importBtn.textContent).toBe('Import Collection'));
    expect(importBtn).not.toHaveAttribute('aria-disabled');
    expect(importBtn).not.toBeDisabled();

    fireEvent.click(importBtn);
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Continue' }));
    await waitFor(() => expect(userGamesAPI.importBGGCollection).toHaveBeenCalledTimes(2));
  });

  it('I4: after Continue the dialog restores focus to Import Collection, which is still importing', async () => {
    const user = userEvent.setup();
    const { userGamesAPI } = await import('@/lib/api');
    const pending = deferred();
    (userGamesAPI.importBGGCollection as Mock).mockReturnValue(pending.promise);
    renderProfile();

    const field = await screen.findByRole('textbox', { name: 'BoardGameGeek username' });
    await user.type(field, 'someone');
    const importBtn = screen.getByRole('button', { name: 'Import Collection' });
    // Focuses the button and opens the dialog, so the dialog records it as the opener.
    await user.click(importBtn);
    await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Continue' }));

    await waitFor(() => expect(document.activeElement).toBe(importBtn));
    expect(document.activeElement).not.toBe(document.body);
    expect(importBtn).toHaveAttribute('aria-disabled', 'true');

    await act(async () => { pending.resolve({ imported: 0 }); });
    // R5 ordering backstop: still there after the held import settles.
    await waitFor(() => expect(importBtn.textContent).toBe('Import Collection'));
    expect(document.activeElement).toBe(importBtn);
  });
});

describe('BGG import outcome region (88.6.1-60: Req 8, D-22)', () => {
  type Mock = ReturnType<typeof vi.fn>;

  function deferred<T = unknown>() {
    let resolve: (value: T) => void = () => {};
    const promise = new Promise<T>((r) => { resolve = r; });
    return { promise, resolve };
  }

  async function startImport() {
    fireEvent.click(screen.getByRole('button', { name: 'Import Collection' }));
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Continue' }));
  }

  afterEach(async () => {
    const { userGamesAPI } = await import('@/lib/api');
    (userGamesAPI.importBGGCollection as Mock).mockResolvedValue({ imported: 0 });
  });

  it('R1: one always-mounted polite region, empty and sr-only first, carries the progress line and then the result on the same node', async () => {
    const { userGamesAPI } = await import('@/lib/api');
    const pending = deferred();
    (userGamesAPI.importBGGCollection as Mock).mockReturnValue(pending.promise);
    renderProfile();

    const field = await screen.findByRole('textbox', { name: 'BoardGameGeek username' });
    const region = document.getElementById('bgg-import-status') as HTMLElement;
    expect(region).not.toBeNull();
    expect(region).toHaveAttribute('role', 'status');
    expect(region).toHaveAttribute('aria-live', 'polite');
    expect(region.textContent).toBe('');
    expect(region.classList).toContain('sr-only');

    fireEvent.change(field, { target: { value: 'someone' } });
    await startImport();

    await waitFor(() => expect(region).toHaveTextContent('Fetching your BGG collection...'));
    expect(document.getElementById('bgg-import-status')).toBe(region);
    expect(region.classList).not.toContain('sr-only');
    for (const cls of ['mt-3', 'p-3', 'rounded-btn', 'bg-surface-muted', 'text-content-secondary', 'text-base']) {
      expect(region.classList).toContain(cls);
    }

    await act(async () => { pending.resolve({ imported: 3, skipped: 1, total: 4 }); });
    await waitFor(() => expect(region).toHaveTextContent('Imported 3 games'));
    expect(document.getElementById('bgg-import-status')).toBe(region);
    expect(region).toHaveTextContent('Total: 4');
    expect(region.classList).toContain('bg-status-success-subtle');
  });

  it('R2: a failed import writes the failure line on the same node', async () => {
    const { userGamesAPI } = await import('@/lib/api');
    (userGamesAPI.importBGGCollection as Mock).mockRejectedValueOnce(new Error('boom'));
    renderProfile();

    fireEvent.change(
      await screen.findByRole('textbox', { name: 'BoardGameGeek username' }),
      { target: { value: 'someone' } }
    );
    const region = document.getElementById('bgg-import-status') as HTMLElement;
    expect(region).not.toBeNull();
    await startImport();

    await waitFor(() =>
      expect(region).toHaveTextContent("We couldn't import that collection. Check the username and try again.")
    );
    expect(document.getElementById('bgg-import-status')).toBe(region);
    expect(region.classList).toContain('bg-status-error-subtle');
  });

  // Held-out backstop for the R8 idempotency edge: a second identical result is still a text
  // change on the node, because the region passes through the progress line between them.
  it('R3: two consecutive imports with the same result each mutate the same node', async () => {
    const { userGamesAPI } = await import('@/lib/api');
    renderProfile();

    fireEvent.change(
      await screen.findByRole('textbox', { name: 'BoardGameGeek username' }),
      { target: { value: 'someone' } }
    );
    await startImport();
    const region = document.getElementById('bgg-import-status') as HTMLElement;
    await waitFor(() => expect(region).toHaveTextContent('Imported 0 games'));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Import Collection' })).not.toHaveAttribute('aria-disabled'));

    const records: MutationRecord[] = [];
    const observer = new MutationObserver((list) => { records.push(...list); });
    observer.observe(region, { childList: true, characterData: true, subtree: true });

    await startImport();
    await waitFor(() => expect(userGamesAPI.importBGGCollection).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Import Collection' })).not.toHaveAttribute('aria-disabled'));
    await waitFor(() => expect(records.length).toBeGreaterThan(0));
    await waitFor(() => expect(region).toHaveTextContent('Imported 0 games'));
    observer.disconnect();
    expect(document.getElementById('bgg-import-status')).toBe(region);
  });
});

describe('BGG search in flight (88.6.1-60: D-35, Req 4)', () => {
  type Mock = ReturnType<typeof vi.fn>;

  function deferred<T = unknown>() {
    let resolve: (value: T) => void = () => {};
    const promise = new Promise<T>((r) => { resolve = r; });
    return { promise, resolve };
  }

  async function openSearch(query: string) {
    fireEvent.click(await screen.findByRole('button', { name: '+ Add from BGG' }));
    const field = screen.getByRole('textbox', { name: 'Search BoardGameGeek' });
    fireEvent.change(field, { target: { value: query } });
    return { field, search: screen.getByRole('button', { name: 'Search' }) };
  }

  afterEach(async () => {
    const { gamesAPI } = await import('@/lib/api');
    (gamesAPI.searchBGG as Mock).mockResolvedValue([]);
  });

  it('S1: Search keeps its node under aria-disabled and two presses plus a field Enter send one request', async () => {
    const { gamesAPI } = await import('@/lib/api');
    const pending = deferred();
    (gamesAPI.searchBGG as Mock).mockReturnValue(pending.promise);
    renderProfile();

    const { field, search } = await openSearch('catan');
    fireEvent.click(search);

    await waitFor(() => expect(search).toHaveAttribute('aria-disabled', 'true'));
    expect(search).not.toBeDisabled();
    expect(search.isConnected).toBe(true);
    expect(search).toHaveAccessibleName('Search, searching');
    expect(search).toHaveTextContent(/^Search/);

    fireEvent.click(search);
    fireEvent.click(search);
    fireEvent.keyPress(field, { key: 'Enter', code: 'Enter', charCode: 13 });
    expect(gamesAPI.searchBGG).toHaveBeenCalledTimes(1);
    expect(search).toHaveAttribute('aria-disabled', 'true');
    expect(search).toHaveAccessibleName('Search, searching');

    await act(async () => { pending.resolve([]); });
  });

  // CONFIRM-ONLY (green before this plan): the blank-query half stays a native disable.
  it('S2: a blank or whitespace query keeps Search natively disabled, with no aria-disabled (rule of KIND)', async () => {
    renderProfile();
    const { field, search } = await openSearch('');
    expect(search).toBeDisabled();
    expect(search).not.toHaveAttribute('aria-disabled');
    fireEvent.change(field, { target: { value: '   ' } });
    expect(search).toBeDisabled();
    expect(search).not.toHaveAttribute('aria-disabled');
  });

  it('S3: a failed search releases the latch; its toast and diagnostic are unchanged', async () => {
    const { gamesAPI } = await import('@/lib/api');
    (gamesAPI.searchBGG as Mock).mockRejectedValueOnce(new Error('boom')).mockResolvedValue([]);
    renderProfile();

    const { search } = await openSearch('catan');
    fireEvent.click(search);

    await waitFor(() =>
      expect(toastMock().error).toHaveBeenCalledWith(
        "We couldn't reach BoardGameGeek. Please try again in a few moments."
      )
    );
    expect(loggerMock().info).toHaveBeenCalledWith('Error searching BGG:', expect.any(Object));
    await waitFor(() => expect(search.textContent).toBe('Search'));
    expect(search).not.toHaveAttribute('aria-disabled');

    fireEvent.click(search);
    await waitFor(() => expect(gamesAPI.searchBGG).toHaveBeenCalledTimes(2));
  });

  // AMENDED Phase 88.9-68 (X58): a zero result shows the line under the search box; the toast is gone.
  it('S4: a search with results is announced once, screen-reader only; a zero result shows the line under the search box alone, with no toast', async () => {
    const { gamesAPI } = await import('@/lib/api');
    (gamesAPI.searchBGG as Mock).mockResolvedValueOnce([
      { bgg_id: 1, name: 'Azul', year_published: 2017 },
      { bgg_id: 2, name: 'Catan', year_published: 1995 },
    ]);
    renderProfile();

    const { search } = await openSearch('azul');
    fireEvent.click(search);

    const line = await screen.findByText('Found 2 games.');
    const region = line.closest('[role="status"]') as HTMLElement;
    expect(region).not.toBeNull();
    expect(region).toHaveAttribute('aria-live', 'polite');
    expect(region.classList).toContain('sr-only');
    expect(toastMock()).not.toHaveBeenCalled();
    expect(screen.getByTestId('bgg-no-results').textContent).toBe('');

    await waitFor(() => expect(search.textContent).toBe('Search'));
    (gamesAPI.searchBGG as Mock).mockResolvedValueOnce([{ bgg_id: 3, name: 'Azul: Summer', year_published: 2019 }]);
    fireEvent.click(search);
    await screen.findByText('Found 1 game.');
    expect(screen.queryByText('Found 2 games.')).toBeNull();

    await waitFor(() => expect(search.textContent).toBe('Search'));
    (gamesAPI.searchBGG as Mock).mockResolvedValueOnce([]);
    fireEvent.click(search);
    await waitFor(() =>
      expect(screen.getByTestId('bgg-no-results').textContent).toBe('No games found. Try a different search term.')
    );
    expect(toastMock()).not.toHaveBeenCalled();
    expect(screen.queryByText(/^Found \d+ games?\.$/)).toBeNull();
  });
});

describe('BGG search answer and result-count region (88.6.1 code review A-68 / A-76)', () => {
  type Mock = ReturnType<typeof vi.fn>;
  afterEach(async () => {
    const { gamesAPI } = await import('@/lib/api');
    (gamesAPI.searchBGG as Mock).mockReset().mockResolvedValue([]);
  });
  async function openAndSearch(query: string) {
    fireEvent.click(await screen.findByRole('button', { name: '+ Add from BGG' }));
    fireEvent.change(screen.getByRole('textbox', { name: 'Search BoardGameGeek' }), { target: { value: query } });
    fireEvent.click(screen.getByRole('button', { name: 'Search' }));
  }

  it('A-68: a search that answers with no body reads as zero results, never a search failure', async () => {
    const { gamesAPI } = await import('@/lib/api');
    (gamesAPI.searchBGG as Mock).mockResolvedValueOnce(null);
    renderProfile();
    await openAndSearch('nothing');
    // AMENDED Phase 88.9-68 (X58): the zero-result sentence is the line under the search box.
    await waitFor(() =>
      expect(screen.getByTestId('bgg-no-results').textContent).toBe('No games found. Try a different search term.')
    );
    expect(toastMock()).not.toHaveBeenCalled();
    expect(toastMock().error).not.toHaveBeenCalled();
  });

  it('A-76: Hide Search empties the screen-reader result count, so no stale count outlives the panel', async () => {
    const { gamesAPI } = await import('@/lib/api');
    (gamesAPI.searchBGG as Mock).mockResolvedValueOnce([{ bgg_id: 1, name: 'Azul', year_published: 2017 }]);
    renderProfile();
    await openAndSearch('azul');
    const line = await screen.findByText('Found 1 game.');
    const region = line.closest('[role="status"]') as HTMLElement;
    fireEvent.click(screen.getByRole('button', { name: 'Hide Search' }));
    await waitFor(() => expect(region.textContent).toBe(''));
    expect(screen.queryByText('Found 1 game.')).toBeNull();
  });
});

describe('BGG import result timer (88.6.1-60: Req 11)', () => {
  type Mock = ReturnType<typeof vi.fn>;
  let setSpy: ReturnType<typeof vi.spyOn> | undefined;
  let clearSpy: ReturnType<typeof vi.spyOn> | undefined;
  const resultTimers: unknown[] = [];

  function deferred<T = unknown>() {
    let resolve: (value: T) => void = () => {};
    const promise = new Promise<T>((r) => { resolve = r; });
    return { promise, resolve };
  }

  // The handle of the most recent 5-second timer the page scheduled.
  function lastResultTimer(): unknown {
    const spy = setSpy as unknown as Mock;
    for (let i = spy.mock.calls.length - 1; i >= 0; i -= 1) {
      if (spy.mock.calls[i][1] === 5000) {
        const handle = spy.mock.results[i].value;
        if (!resultTimers.includes(handle)) resultTimers.push(handle);
        return handle;
      }
    }
    return undefined;
  }

  async function importOnce() {
    fireEvent.click(screen.getByRole('button', { name: 'Import Collection' }));
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Continue' }));
  }

  afterEach(async () => {
    const { userGamesAPI } = await import('@/lib/api');
    (userGamesAPI.importBGGCollection as Mock).mockResolvedValue({ imported: 0 });
    setSpy?.mockRestore();
    clearSpy?.mockRestore();
    setSpy = undefined;
    clearSpy = undefined;
    // No stray result timer outlives a case.
    for (const handle of resultTimers.splice(0)) clearTimeout(handle as ReturnType<typeof setTimeout>);
  });

  it('T1: a second import inside the window clears the first import\'s result timer by its handle', async () => {
    setSpy = vi.spyOn(globalThis, 'setTimeout');
    clearSpy = vi.spyOn(globalThis, 'clearTimeout');
    const { userGamesAPI } = await import('@/lib/api');
    (userGamesAPI.importBGGCollection as Mock).mockResolvedValueOnce({ imported: 1 });
    renderProfile();

    fireEvent.change(
      await screen.findByRole('textbox', { name: 'BoardGameGeek username' }),
      { target: { value: 'someone' } }
    );
    await importOnce();
    const region = document.getElementById('bgg-import-status') as HTMLElement;
    await waitFor(() => expect(region).toHaveTextContent('Imported 1 games'));
    await waitFor(() => expect(lastResultTimer()).toBeDefined());
    const h1 = lastResultTimer();

    const pending = deferred();
    (userGamesAPI.importBGGCollection as Mock).mockReturnValue(pending.promise);
    await importOnce();
    await waitFor(() => expect(region).toHaveTextContent('Fetching your BGG collection...'));
    expect(clearSpy).toHaveBeenCalledWith(h1);

    await act(async () => { pending.resolve({ imported: 0 }); });
  });

  it('T2: unmounting the page cancels a pending result timer by its handle', async () => {
    setSpy = vi.spyOn(globalThis, 'setTimeout');
    clearSpy = vi.spyOn(globalThis, 'clearTimeout');
    const { userGamesAPI } = await import('@/lib/api');
    (userGamesAPI.importBGGCollection as Mock).mockResolvedValueOnce({ imported: 1 });
    const { unmount } = renderProfile();

    fireEvent.change(
      await screen.findByRole('textbox', { name: 'BoardGameGeek username' }),
      { target: { value: 'someone' } }
    );
    await importOnce();
    await waitFor(() => expect(document.getElementById('bgg-import-status')).toHaveTextContent('Imported 1 games'));
    await waitFor(() => expect(lastResultTimer()).toBeDefined());
    const h1 = lastResultTimer();

    unmount();
    expect(clearSpy).toHaveBeenCalledWith(h1);
  });
});

describe('BGG import result timer focus (88.6.1-60: Req 5, owner design 2026-10-05)', () => {
  type Mock = ReturnType<typeof vi.fn>;

  function deferred<T = unknown>() {
    let resolve: (value: T) => void = () => {};
    const promise = new Promise<T>((r) => { resolve = r; });
    return { promise, resolve };
  }

  // Fake timers are on: vi.waitFor only (RTL's findBy / waitFor poll on the faked clock).
  async function importAndWaitForTimer() {
    const { userGamesAPI } = await import('@/lib/api');
    const getOwnedGames = userGamesAPI.getOwnedGames as Mock;
    renderProfile();
    const field = await vi.waitFor(() => screen.getByRole('textbox', { name: 'BoardGameGeek username' }));
    fireEvent.change(field, { target: { value: 'someone' } });
    const importBtn = screen.getByRole('button', { name: 'Import Collection' });
    act(() => importBtn.focus());
    fireEvent.click(importBtn);
    const refreshesBefore = getOwnedGames.mock.calls.length;
    fireEvent.click(within(await vi.waitFor(() => screen.getByRole('dialog'))).getByRole('button', { name: 'Continue' }));
    await vi.waitFor(() =>
      expect(document.getElementById('bgg-import-status')).toHaveTextContent('Imported 1 games')
    );
    // A positive wait for the post-import refresh; the timer is scheduled right after it.
    await vi.waitFor(() => expect(getOwnedGames.mock.calls.length).toBeGreaterThan(refreshesBefore));
    await act(async () => {});
    return { field: field as HTMLInputElement, importBtn };
  }

  async function runResultTimer() {
    await act(async () => { await vi.advanceTimersByTimeAsync(5000); });
  }

  function expectRegionCleared() {
    const region = document.getElementById('bgg-import-status') as HTMLElement;
    expect(region.textContent).toBe('');
    expect(region.classList).toContain('sr-only');
  }

  afterEach(async () => {
    const { userGamesAPI } = await import('@/lib/api');
    (userGamesAPI.importBGGCollection as Mock).mockResolvedValue({ imported: 0 });
  });

  it('T3-A: focus still on Import Collection moves to + Add from BGG before the box empties', async () => {
    vi.useFakeTimers();
    try {
      const { userGamesAPI } = await import('@/lib/api');
      (userGamesAPI.importBGGCollection as Mock).mockResolvedValue({ imported: 1, skipped: 0, total: 1 });
      const { field, importBtn } = await importAndWaitForTimer();
      act(() => importBtn.focus());
      expect(document.activeElement).toBe(importBtn);

      await runResultTimer();

      expectRegionCleared();
      expect(document.activeElement).toBe(screen.getByRole('button', { name: '+ Add from BGG' }));
      expect(document.activeElement).not.toBe(document.body);
      expect(field.value).toBe('');
      // The state in which a real browser drops focus; jsdom does not, so the toggle line above
      // is the RED half.
      expect(importBtn).toBeDisabled();
    } finally {
      vi.useRealTimers();
    }
  });

  // CONFIRM-ONLY on the tree before this plan (nothing moved focus at all); its teeth are a
  // throwaway callback that moves focus without checking where it is.
  it('T3-B: focus the user moved elsewhere is left alone', async () => {
    vi.useFakeTimers();
    try {
      const { userGamesAPI } = await import('@/lib/api');
      (userGamesAPI.importBGGCollection as Mock).mockResolvedValue({ imported: 1, skipped: 0, total: 1 });
      const { field } = await importAndWaitForTimer();
      act(() => field.focus());
      const toggle = screen.getByRole('button', { name: '+ Add from BGG' });
      const toggleFocused = vi.fn();
      toggle.addEventListener('focus', toggleFocused);

      await runResultTimer();

      expectRegionCleared();
      expect(document.activeElement).toBe(field);
      expect(field.value).toBe('');
      expect(toggleFocused).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it('T3-W: the move is wired to the shared refs and plan 04 primitives, and written before the write that disables the button', async () => {
    const source = await pageSource();
    expect(source).toContain('ref={importButtonRef}');
    expect(source).toContain('ref={addFromBggToggleRef}');
    expect(source).toContain('ref={collectionHeadingRef}');
    expect(source).toContain('focusElement(addFromBggToggleRef.current)');
    expect(source).toContain('focusElement(collectionHeadingRef.current)');
    expect(source).toContain('focusPageFloor(');
    const move = source.indexOf('focusElement(addFromBggToggleRef.current)');
    expect(move).toBeGreaterThan(-1);
    expect(move).toBeLessThan(source.indexOf("setBggUsername('')"));
  });

  it('T3-N: a newly typed name is kept, the result line still goes, and focus stays on an enabled Import Collection', async () => {
    vi.useFakeTimers();
    try {
      const { userGamesAPI } = await import('@/lib/api');
      (userGamesAPI.importBGGCollection as Mock).mockResolvedValue({ imported: 1, skipped: 0, total: 1 });
      const { field, importBtn } = await importAndWaitForTimer();
      fireEvent.change(field, { target: { value: 'another' } });
      act(() => importBtn.focus());
      expect(document.activeElement).toBe(importBtn);

      await runResultTimer();

      expectRegionCleared();
      expect(field.value).toBe('another');
      expect(importBtn).not.toBeDisabled();
      expect(document.activeElement).toBe(importBtn);
    } finally {
      vi.useRealTimers();
    }
  });

  it('T3-D: with the import dialog open the name is kept, the result line goes behind it, and Continue re-imports', async () => {
    vi.useFakeTimers();
    try {
      const { userGamesAPI } = await import('@/lib/api');
      const held = deferred();
      (userGamesAPI.importBGGCollection as Mock)
        .mockResolvedValueOnce({ imported: 1, skipped: 0, total: 1 })
        .mockReturnValue(held.promise);
      const { field, importBtn } = await importAndWaitForTimer();
      act(() => importBtn.focus());
      fireEvent.click(importBtn);
      const dialog = await vi.waitFor(() => screen.getByRole('dialog'));

      await runResultTimer();

      expectRegionCleared();
      expect(within(dialog).getByText('someone')).toBeInTheDocument();
      expect(field.value).toBe('someone');

      fireEvent.click(within(dialog).getByRole('button', { name: 'Continue' }));
      await vi.waitFor(() => expect(userGamesAPI.importBGGCollection).toHaveBeenCalledTimes(2));
      expect((userGamesAPI.importBGGCollection as Mock).mock.calls[1]).toEqual([SELF_UUID, 'someone']);
      await act(async () => { held.resolve({ imported: 0 }); });
    } finally {
      vi.useRealTimers();
    }
  });

  it('T3-E: the + Add from BGG toggle is a disclosure: aria-expanded, and aria-controls only while the panel exists', async () => {
    renderProfile();
    const toggle = await screen.findByRole('button', { name: '+ Add from BGG' });
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    expect(toggle).not.toHaveAttribute('aria-controls');

    fireEvent.click(toggle);
    expect(toggle.textContent).toBe('Hide Search');
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    const panelId = toggle.getAttribute('aria-controls');
    expect(panelId).toBeTruthy();
    const panel = document.getElementById(panelId as string);
    expect(panel).not.toBeNull();
    expect(within(panel as HTMLElement).getByRole('textbox', { name: 'Search BoardGameGeek' })).toBeInTheDocument();

    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    expect(toggle).not.toHaveAttribute('aria-controls');
  });
});

describe('identity row kept or late (88.6.1-61: Req 11, AC-29)', () => {
  type Mock = ReturnType<typeof vi.fn>;

  // The user's own settings, deliberately unlike DEFAULT_PREFS (Event Updates email off, a
  // one-day reminder), so a page that shows or sends the defaults fails on sight.
  const REAL_PREFS = {
    event_created: { email: true, sms: false },
    reminder: { email: true, sms: false, window_hours: 24 },
    event_updated: { email: false, sms: false },
    event_cancelled: { email: true, sms: false },
  };
  const TOGGLED = { ...REAL_PREFS, event_created: { email: false, sms: false } };

  afterEach(async () => {
    const { userGamesAPI, googleCalendarAPI } = await import('@/lib/api');
    // The persistence trap: clearAllMocks keeps an implementation, so restore the defaults here.
    (userGamesAPI.getOwnedGames as Mock).mockResolvedValue([]);
    (googleCalendarAPI.getStatus as Mock).mockResolvedValue({ connected: false });
  });

  it('I1: a kept row whose refetch failed shows and saves the real settings, never the defaults', async () => {
    const { usersAPI } = await import('@/lib/api');
    h.selfError = new Error('boom');
    renderProfile({ notification_preferences: REAL_PREFS });

    const updates = await screen.findByRole('switch', { name: 'Event Updates email notifications' });
    expect(updates).toHaveAttribute('aria-checked', 'false');
    expect(screen.getByRole('combobox', { name: 'Remind me' })).toHaveValue('24');

    fireEvent.click(screen.getByRole('switch', { name: 'New Event email notifications' }));
    await waitFor(() => expect(usersAPI.updateNotificationPreferences).toHaveBeenCalledTimes(1));
    expect(usersAPI.updateNotificationPreferences).toHaveBeenCalledWith(SELF_UUID, TOGGLED);
  });

  it('I2: a kept row whose refetch failed names the user from the row', async () => {
    h.selfError = new Error('boom');
    renderProfile({ username: 'RealName' });
    expect(await screen.findByRole('heading', { level: 1, name: 'RealName' })).toBeInTheDocument();
  });

  it('I4: a row arriving after a failed first load initializes the page and the card appears with the real settings', async () => {
    const { usersAPI } = await import('@/lib/api');
    h.selfError = new Error('boom');
    const view = render(<Profile />);
    // Positive signal first: the no-row fallback ran (the identity notices are up).
    await screen.findAllByRole('button', { name: 'Retry' });
    expect(screen.queryByRole('heading', { name: 'Notification Preferences' })).toBeNull();

    h.selfError = null;
    h.self = harnessSelfRow({ username: 'RealName', notification_preferences: REAL_PREFS });
    view.rerender(<Profile />);

    await screen.findByRole('heading', { name: 'Notification Preferences' });
    expect(screen.getByRole('switch', { name: 'Event Updates email notifications' })).toHaveAttribute('aria-checked', 'false');
    expect(screen.getByRole('heading', { level: 1, name: 'RealName' })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('switch', { name: 'New Event email notifications' }));
    await waitFor(() => expect(usersAPI.updateNotificationPreferences).toHaveBeenCalledTimes(1));
    expect(usersAPI.updateNotificationPreferences).toHaveBeenCalledWith(SELF_UUID, TOGGLED);
  });

  it('I5: with no identity row the Notification Preferences card is hidden, not filled with defaults', async () => {
    const { usersAPI } = await import('@/lib/api');
    h.selfError = new Error('boom');
    render(<Profile />);
    // The calendar zone, the ACTIVE availability panel (Radix mounts only that one) and the
    // collection zone each show the identity notice (amended by 88.6.1-61 Task 2, review 65).
    expect(await screen.findAllByRole('button', { name: 'Retry' })).toHaveLength(3);
    expect(screen.queryByText('No schedules set. Add one to get started.')).toBeNull();

    expect(screen.queryByRole('heading', { name: 'Notification Preferences' })).toBeNull();
    expect(screen.queryAllByRole('switch')).toHaveLength(0);
    expect(screen.queryByText('Choose how you receive notifications')).toBeNull();
    expect(screen.getByRole('heading', { level: 2, name: 'Timezone' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 2, name: 'Availability Settings' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 1, name: 'Self' })).toBeInTheDocument();
    expect(usersAPI.updateNotificationPreferences).not.toHaveBeenCalled();
  });

  it('I6: a row arriving while the username editor is open keeps the typed name, and Cancel restores the row name', async () => {
    h.selfError = new Error('boom');
    const view = render(<Profile />);
    await screen.findAllByRole('button', { name: 'Retry' });
    fireEvent.click(screen.getByRole('button', { name: 'Edit username' }));
    fireEvent.change(screen.getByRole('textbox', { name: 'Username' }), { target: { value: 'Typed Name' } });

    h.selfError = null;
    h.self = harnessSelfRow({ username: 'RealName', notification_preferences: REAL_PREFS });
    view.rerender(<Profile />);
    // Positive signal: the row init ran (the card only mounts from it).
    await screen.findByRole('heading', { name: 'Notification Preferences' });

    expect(screen.getByRole('textbox', { name: 'Username' })).toHaveValue('Typed Name');
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(await screen.findByRole('heading', { level: 1, name: 'RealName' })).toBeInTheDocument();
  });

  // ---- 88.6.1-61 Task 2 (AC-29, review 65, review 222) ----

  const STILL_LOADING = 'Still loading your account — please try again in a moment.';

  // A Retry that supplies the row: the mocked refetch swaps the harness to a resolved identity,
  // and the retry's own state write re-renders the page over it.
  function retrySuppliesTheRow() {
    h.refetchSelf.mockImplementation(async () => {
      h.selfError = null;
      h.self = harnessSelfRow();
      return { isError: false, data: h.self };
    });
  }

  it('I3: a kept row whose refetch failed shows the calendar control and the collection, with no identity notice', async () => {
    const { userGamesAPI, googleCalendarAPI } = await import('@/lib/api');
    (userGamesAPI.getOwnedGames as Mock).mockResolvedValue(OWNED_GAMES);
    // Re-set explicitly: earlier describes leave `getStatus` answering connected.
    (googleCalendarAPI.getStatus as Mock).mockResolvedValue({ connected: false });
    h.selfError = new Error('boom');
    renderProfile();

    // Positive signal: the collection list renders under the kept row.
    await screen.findByRole('button', { name: 'Remove Catan' });
    expect(await screen.findByRole('button', { name: 'Connect Google Calendar' })).toBeInTheDocument();
    // AMENDED Phase 88.6.1-79 (D-51): the kept row now carries the header card's RF1 Retry; no compact notice replaces the calendar or collection zone
    await waitFor(() => expect(screen.getAllByRole('button', { name: 'Retry' })).toHaveLength(1));
    expect(within(headerCard()).getByRole('button', { name: 'Retry' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Notification Preferences' })).toBeInTheDocument();
  });

  it('I7: with no row a Save press says the account is still loading, and neither panel says the user has nothing', async () => {
    const { availabilityAPI } = await import('@/lib/api');
    const user = userEvent.setup();
    h.selfError = new Error('boom');
    render(<Profile />);
    await screen.findAllByRole('button', { name: 'Retry' });

    await user.click(screen.getByRole('button', { name: '+ Add Schedule' }));
    await user.click(screen.getByRole('button', { name: 'Save Schedule' }));
    await waitFor(() => expect(toastMock().error).toHaveBeenCalledWith(STILL_LOADING));
    expect(availabilityAPI.createRecurringPattern).not.toHaveBeenCalled();

    await user.click(screen.getByRole('tab', { name: 'Specific Dates' }));
    await screen.findByRole('heading', { name: 'Specific Date Overrides' });
    expect(screen.queryByText(/No specific overrides set\./)).toBeNull();
    expect(within(screen.getByRole('tabpanel')).getByRole('button', { name: 'Retry' })).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: '+ Add Override' }));
    await user.click(screen.getByRole('button', { name: 'Save Override' }));
    await waitFor(() =>
      expect(toastMock().error.mock.calls.filter((call) => call[0] === STILL_LOADING)).toHaveLength(2)
    );
    expect(availabilityAPI.createOverride).not.toHaveBeenCalled();
  });

  it('I8: a successful Retry in the collection card lands focus on the My Game Collection heading', async () => {
    const user = userEvent.setup();
    h.selfError = new Error('boom');
    retrySuppliesTheRow();
    render(<Profile />);
    await screen.findAllByRole('button', { name: 'Retry' });

    const card = screen.getByRole('heading', { name: /^My Game Collection/ }).closest('.card') as HTMLElement;
    await user.click(within(card).getByRole('button', { name: 'Retry' }));

    // The notice leaves once the row is in hand; focus lands on the section's own heading.
    await waitFor(() => expect(within(card).queryByRole('button', { name: 'Retry' })).toBeNull());
    await waitFor(() =>
      expect(document.activeElement).toBe(screen.getByRole('heading', { name: /^My Game Collection/ }))
    );
    expect(document.activeElement).not.toBe(document.body);
  });

  it('I9: a successful Retry in the Availability Settings card lands focus on the Availability Schedules heading', async () => {
    const user = userEvent.setup();
    h.selfError = new Error('boom');
    retrySuppliesTheRow();
    render(<Profile />);
    await screen.findAllByRole('button', { name: 'Retry' });

    const card = document.getElementById('availability-settings') as HTMLElement;
    await user.click(within(card).getByRole('button', { name: 'Retry' }));

    await waitFor(() => expect(within(card).queryByRole('button', { name: 'Retry' })).toBeNull());
    await waitFor(() =>
      expect(document.activeElement).toBe(screen.getByRole('heading', { name: 'Availability Schedules' }))
    );
    expect(document.activeElement).not.toBe(document.body);
  });

  it("I10: with no row the BGG search still announces its results (plan 60's region is outside the hidden card)", async () => {
    const { gamesAPI } = await import('@/lib/api');
    (gamesAPI.searchBGG as Mock).mockResolvedValueOnce([
      { bgg_id: 1, name: 'Azul', year_published: 2017 },
      { bgg_id: 2, name: 'Catan', year_published: 1995 },
    ]);
    h.selfError = new Error('boom');
    render(<Profile />);
    await screen.findAllByRole('button', { name: 'Retry' });

    fireEvent.click(screen.getByRole('button', { name: '+ Add from BGG' }));
    fireEvent.change(screen.getByRole('textbox', { name: 'Search BoardGameGeek' }), { target: { value: 'azul' } });
    fireEvent.click(screen.getByRole('button', { name: 'Search' }));
    expect(await screen.findByText('Found 2 games.')).toBeInTheDocument();
  });
});

describe('collection list and first-load failure (88.6.1-67: D-09a, D-37, Req 9)', () => {
  installGateClock();

  type Mock = ReturnType<typeof vi.fn>;
  // Copy row P8 (owner-ratified 2026-10-05), straight apostrophe.
  const P8 = "Couldn't load your collection";
  const AZUL_ROW = { id: 'game-azul', name: 'Azul', bgg_id: 230802, year_published: 2017, image_url: null };

  function deferred<T = unknown>() {
    let resolve: (value: T) => void = () => {};
    const promise = new Promise<T>((r) => { resolve = r; });
    return { promise, resolve };
  }

  function collectionHeading() {
    return screen.getByRole('heading', { name: /^My Game Collection/ });
  }

  // The collection Remove is a two-tap gate: the glyph arms into the labelled verb `Remove`.
  async function twoTapRemove(name: string) {
    fireEvent.click(await screen.findByRole('button', { name: `Remove ${name}` }));
    passGate();
    fireEvent.click(screen.getByRole('button', { name: 'Tap again to remove' }));
  }

  afterEach(async () => {
    const { userGamesAPI, gamesAPI } = await import('@/lib/api');
    // The persistence trap: clearAllMocks keeps implementations (and queued once-values), so reset.
    (userGamesAPI.getOwnedGames as Mock).mockReset().mockResolvedValue([]);
    (userGamesAPI.addOwnedGame as Mock).mockReset().mockResolvedValue({});
    (userGamesAPI.removeOwnedGame as Mock).mockReset().mockResolvedValue({});
    (gamesAPI.searchBGG as Mock).mockReset().mockResolvedValue([]);
    (gamesAPI.importFromBGG as Mock).mockReset().mockResolvedValue({ id: 'game-imported' });
  });

  it('R2: a refresh after a removal keeps the remaining cards on screen, the same nodes, marked busy', async () => {
    const { userGamesAPI } = await import('@/lib/api');
    const refresh = deferred<unknown>();
    (userGamesAPI.getOwnedGames as Mock)
      .mockResolvedValueOnce(OWNED_GAMES)
      .mockReturnValueOnce(refresh.promise);
    renderProfile();
    const brass = await screen.findByRole('button', { name: 'Remove Brass' });

    await twoTapRemove('Catan');
    // Positive signal: the refresh is in flight and the grid that holds Brass says so.
    await waitFor(() => expect(brass.closest('[aria-busy="true"]')).not.toBeNull());
    expect(brass.isConnected).toBe(true);
    expect(screen.getByRole('button', { name: 'Remove Brass' })).toBe(brass);
    expect(screen.queryByText('Loading your collection...')).toBeNull();
    // D-54: Catan left at the server's confirmation, before the held refresh answered.
    expect(screen.queryByRole('button', { name: 'Remove Catan' })).toBeNull();
    expect(screen.getByRole('heading', { name: 'My Game Collection (1)' })).toBeInTheDocument();

    await act(async () => { refresh.resolve([OWNED_GAMES[1]]); });
    await waitFor(() => expect(document.querySelector('[aria-busy]')).toBeNull());
    expect(screen.getByRole('button', { name: 'Remove Brass' })).toBe(brass);
    expect(screen.getByRole('heading', { name: 'My Game Collection (1)' })).toBeInTheDocument();
  });

  it('R3: a failed refresh after a removal keeps the remaining rows, never the empty sentence', async () => {
    const { userGamesAPI } = await import('@/lib/api');
    (userGamesAPI.getOwnedGames as Mock)
      .mockResolvedValueOnce(OWNED_GAMES)
      .mockRejectedValueOnce(new Error('boom'));
    renderProfile();
    await screen.findByRole('button', { name: 'Remove Brass' });

    await twoTapRemove('Catan');
    await waitFor(() =>
      expect(loggerMock().info).toHaveBeenCalledWith('Error fetching owned games:', expect.any(Object))
    );
    await act(async () => {});
    expect(screen.queryByRole('button', { name: 'Remove Catan' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Remove Brass' })).toBeInTheDocument();
    expect(screen.queryByText(/You don't have any games in your collection yet/)).toBeNull();
    expect(screen.queryByText(P8)).toBeNull();
    expect(screen.getByRole('heading', { name: 'My Game Collection (1)' })).toBeInTheDocument();
    expect(document.querySelector('[aria-busy]')).toBeNull();
  });

  it('R7: a Remove answered 404 drops the row and refreshes; a transient refresh failure keeps the rest', async () => {
    const { userGamesAPI } = await import('@/lib/api');
    (userGamesAPI.getOwnedGames as Mock)
      .mockResolvedValueOnce(OWNED_GAMES)
      .mockRejectedValueOnce(new ApiError('Server error', 'internal', 500));
    (userGamesAPI.removeOwnedGame as Mock).mockRejectedValueOnce(
      new ApiError('Game not found in your collection', 'not_found', 404)
    );
    renderProfile();
    await screen.findByRole('button', { name: 'Remove Brass' });

    await twoTapRemove('Catan');
    await waitFor(() => {
      expect(loggerMock().info).toHaveBeenCalledWith('Error removing game from collection:', expect.any(Object));
      expect(loggerMock().info).toHaveBeenCalledWith('Error fetching owned games:', expect.any(Object));
      expect(userGamesAPI.getOwnedGames).toHaveBeenCalledTimes(2);
    });
    await act(async () => {});
    expect(screen.queryByRole('button', { name: 'Remove Catan' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Remove Brass' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'My Game Collection (1)' })).toBeInTheDocument();
    expect(screen.queryByText(P8)).toBeNull();
    // A-67 / WR-11: a 404 is a confirmed removal, so no error toast beside the row leaving.
    expect(toastMock().error).not.toHaveBeenCalled();
  });

  it('R7b: a Remove answered 404 for a gone account withdraws the rest of the list behind the banner', async () => {
    const { userGamesAPI } = await import('@/lib/api');
    const err = new ApiError('User not found', 'not_found', 404);
    (userGamesAPI.getOwnedGames as Mock)
      .mockReset()
      .mockRejectedValue(err)
      .mockResolvedValueOnce(OWNED_GAMES);
    (userGamesAPI.removeOwnedGame as Mock).mockRejectedValueOnce(
      new ApiError('User not found', 'not_found', 404)
    );
    renderProfile();
    await screen.findByRole('button', { name: 'Remove Brass' });

    await twoTapRemove('Catan');
    // Positive signal first: the P8 banner replaced the list.
    await screen.findByText(P8);
    expect(screen.getByText(getFetchErrorMessage(err))).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Remove Brass' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Remove Catan' })).toBeNull();
    const text = collectionHeading().textContent ?? '';
    expect(text).toContain('—');
    expect(text).not.toContain('(1)');
    expect(text).not.toContain('(2)');
  });

  it('R4: an older collection answer never overwrites a newer one (latest wins)', async () => {
    const { userGamesAPI, gamesAPI } = await import('@/lib/api');
    const refreshA = deferred<unknown>();
    const refreshB = deferred<unknown>();
    (userGamesAPI.getOwnedGames as Mock)
      .mockResolvedValueOnce(OWNED_GAMES)
      .mockReturnValueOnce(refreshA.promise)
      .mockReturnValueOnce(refreshB.promise);
    (gamesAPI.searchBGG as Mock).mockResolvedValueOnce([{ bgg_id: 230802, name: 'Azul', year_published: 2017 }]);
    (gamesAPI.importFromBGG as Mock).mockResolvedValueOnce({ id: 'game-azul' });
    renderProfile();
    await screen.findByRole('button', { name: 'Remove Brass' });

    fireEvent.click(screen.getByRole('button', { name: '+ Add from BGG' }));
    fireEvent.change(screen.getByRole('textbox', { name: 'Search BoardGameGeek' }), { target: { value: 'azul' } });
    fireEvent.click(screen.getByRole('button', { name: 'Search' }));
    const add = await screen.findByRole('button', { name: /^(Add to Collection|Adding\.\.\.)$/ });
    fireEvent.click(add);
    await waitFor(() => expect(userGamesAPI.getOwnedGames).toHaveBeenCalledTimes(2)); // refresh A held

    await twoTapRemove('Catan');
    await waitFor(() => expect(userGamesAPI.getOwnedGames).toHaveBeenCalledTimes(3)); // refresh B held

    await act(async () => { refreshB.resolve([OWNED_GAMES[1], AZUL_ROW]); });
    await screen.findByRole('button', { name: 'Remove Azul' });
    await act(async () => { refreshA.resolve([...OWNED_GAMES, AZUL_ROW]); });
    await act(async () => {});
    expect(screen.queryByRole('button', { name: 'Remove Catan' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Remove Brass' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Remove Azul' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'My Game Collection (2)' })).toBeInTheDocument();
  });

  it('R5: a new identity never shows the previous identity\'s rows (CONFIRM-ONLY; pins the C3 key)', async () => {
    const { userGamesAPI } = await import('@/lib/api');
    (userGamesAPI.getOwnedGames as Mock)
      .mockResolvedValueOnce(OWNED_GAMES)
      .mockReturnValueOnce(new Promise(() => {}));
    const { rerender } = renderProfile();
    await screen.findByRole('button', { name: 'Remove Catan' });

    h.self = { ...(h.self as Record<string, unknown>), id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb' };
    rerender(<Profile />);
    await screen.findByText('Loading your collection...');
    expect(screen.queryByRole('button', { name: 'Remove Catan' })).toBeNull();
  });

  it('F1: a failed first load shows the P8 banner, never the empty sentence and never (0)', async () => {
    const { userGamesAPI } = await import('@/lib/api');
    (userGamesAPI.getOwnedGames as Mock).mockRejectedValueOnce(new Error('boom'));
    renderProfile();

    await screen.findByText(P8);
    expect(screen.queryByText(/You don't have any games in your collection yet/)).toBeNull();
    const text = collectionHeading().textContent ?? '';
    expect(text).toContain('—');
    expect(text).not.toContain('(0)');
    expect(screen.getAllByRole('button', { name: 'Try again' })).toHaveLength(1);
    expect(screen.queryByText('Loading your collection...')).toBeNull();
  });

  it('F2: Try again after a failed first load brings the games and lands focus on the collection heading', async () => {
    const user = userEvent.setup();
    const { userGamesAPI } = await import('@/lib/api');
    const retry = deferred<unknown>();
    (userGamesAPI.getOwnedGames as Mock)
      .mockRejectedValueOnce(new Error('boom'))
      .mockReturnValueOnce(retry.promise);
    renderProfile();

    await screen.findByText(P8);
    await user.click(screen.getByRole('button', { name: 'Try again' }));
    await waitFor(() => expect(userGamesAPI.getOwnedGames).toHaveBeenCalledTimes(2));
    // C2: the error is kept through the run, so the banner stays and the loader never swaps in.
    expect(screen.getByText(P8)).toBeInTheDocument();
    expect(screen.queryByText('Loading your collection...')).toBeNull();

    await act(async () => { retry.resolve(OWNED_GAMES); });
    await screen.findByRole('button', { name: 'Remove Catan' });
    await waitFor(() =>
      expect(document.activeElement).toBe(screen.getByRole('heading', { name: 'My Game Collection (2)' }))
    );
    expect(screen.queryByText(P8)).toBeNull();
  });

  it('F3: a failed Try again keeps the banner and its polite region says the title', async () => {
    const { userGamesAPI } = await import('@/lib/api');
    (userGamesAPI.getOwnedGames as Mock)
      .mockRejectedValueOnce(new Error('boom'))
      .mockRejectedValueOnce(new Error('boom again'));
    renderProfile();

    await screen.findByText(P8);
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await waitFor(() => expect(userGamesAPI.getOwnedGames).toHaveBeenCalledTimes(2));
    await act(async () => {});
    expect(screen.getAllByText(P8).length).toBeGreaterThan(0);
    expect(screen.queryByText(/You don't have any games in your collection yet/)).toBeNull();
    const card = collectionHeading().closest('.card') as HTMLElement;
    await waitFor(() =>
      expect(within(card).getAllByRole('status').some((node) => node.textContent === P8)).toBe(true)
    );
  });

  it('F4: with no identity row the collection count is an em-dash, never (0)', async () => {
    h.self = undefined;
    h.selfError = new Error('boom');
    render(<Profile />);
    await screen.findAllByRole('button', { name: 'Retry' });
    const text = collectionHeading().textContent ?? '';
    expect(text).toContain('—');
    expect(text).not.toContain('(0)');
  });
});

describe('collection refresh notice and Remove focus (88.6.1-67: RF1, Req 5)', () => {
  installGateClock();

  type Mock = ReturnType<typeof vi.fn>;
  // Copy row RF1 (D-47), written ONCE here (88.6.1-70 contract C7): plan 70's notice renders it
  // twice while it shows (the visible line and its polite region), so every lookup is an All query.
  const RF1 = "Couldn't refresh. Showing what loaded earlier.";
  const P8 = "Couldn't load your collection";

  function deferred<T = unknown>() {
    let resolve: (value: T) => void = () => {};
    const promise = new Promise<T>((r) => { resolve = r; });
    return { promise, resolve };
  }

  // The unpressed re-attempt: a tab return, the useFetchErrorState.test.tsx idiom.
  function fireVisible() {
    Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true });
    document.dispatchEvent(new Event('visibilitychange'));
  }

  // Both taps of the two-tap Remove with real focus (userEvent), so the focus hook has a seed.
  async function twoTapRemove(user: ReturnType<typeof userEvent.setup>, name: string) {
    await user.click(await screen.findByRole('button', { name: `Remove ${name}` }));
    passGate();
    await user.click(screen.getByRole('button', { name: 'Tap again to remove' }));
  }

  function addFromBgg() {
    return screen.getByRole('button', { name: '+ Add from BGG' });
  }

  afterEach(async () => {
    const { userGamesAPI, gamesAPI } = await import('@/lib/api');
    // clearAllMocks keeps implementations and queued once-values, so reset to the harness defaults.
    (userGamesAPI.getOwnedGames as Mock).mockReset().mockResolvedValue([]);
    (userGamesAPI.removeOwnedGame as Mock).mockReset().mockResolvedValue({});
    (userGamesAPI.addOwnedGame as Mock).mockReset().mockResolvedValue({});
    (gamesAPI.searchBGG as Mock).mockReset().mockResolvedValue([]);
    (gamesAPI.importFromBGG as Mock).mockReset().mockResolvedValue({ id: 'game-imported' });
  });

  it('N1: a failed refresh keeps the remaining rows under RF1, less the confirmed removal', async () => {
    const user = userEvent.setup();
    const { userGamesAPI } = await import('@/lib/api');
    (userGamesAPI.getOwnedGames as Mock)
      .mockResolvedValueOnce(OWNED_GAMES)
      .mockRejectedValueOnce(new ApiError('Server error', 'internal', 500));
    renderProfile();

    await twoTapRemove(user, 'Catan');
    await waitFor(() => expect(screen.getAllByText(RF1)).toHaveLength(2));
    expect(screen.queryByRole('button', { name: 'Remove Catan' })).toBeNull();
    const brass = screen.getByRole('button', { name: 'Remove Brass' });
    expect(screen.getByRole('heading', { name: 'My Game Collection (1)' })).toBeInTheDocument();
    expect(screen.queryByText(P8)).toBeNull();
    expect(screen.queryByText(/You don't have any games in your collection yet/)).toBeNull();
    const retry = screen.getByRole('button', { name: 'Retry' });
    expect(retry.compareDocumentPosition(brass) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('N2: the RF1 region is on the page before the refresh fails, and the failure fills that node', async () => {
    const user = userEvent.setup();
    const { userGamesAPI } = await import('@/lib/api');
    (userGamesAPI.getOwnedGames as Mock)
      .mockResolvedValueOnce(OWNED_GAMES)
      .mockRejectedValueOnce(new ApiError('Server error', 'internal', 500));
    renderProfile();
    await screen.findByRole('button', { name: 'Remove Brass' });
    const before = screen.getAllByRole('status');

    await twoTapRemove(user, 'Catan');
    let filled: HTMLElement | undefined;
    await waitFor(() => {
      filled = screen.getAllByRole('status').find((node) => node.textContent === RF1);
      expect(filled).toBeDefined();
    });
    expect(before).toContain(filled);
  });

  it('N3: a successful Retry removes the notice and lands focus on the collection heading', async () => {
    const user = userEvent.setup();
    const { userGamesAPI } = await import('@/lib/api');
    const again = deferred<unknown>();
    (userGamesAPI.getOwnedGames as Mock)
      .mockResolvedValueOnce(OWNED_GAMES)
      .mockRejectedValueOnce(new ApiError('Server error', 'internal', 500))
      .mockReturnValueOnce(again.promise);
    renderProfile();

    await twoTapRemove(user, 'Catan');
    await waitFor(() => expect(screen.getAllByText(RF1)).toHaveLength(2));
    await user.click(screen.getByRole('button', { name: 'Retry' }));
    await waitFor(() => expect(userGamesAPI.getOwnedGames).toHaveBeenCalledTimes(3));
    await act(async () => { again.resolve([OWNED_GAMES[1]]); });
    await waitFor(() => expect(screen.queryAllByText(RF1)).toHaveLength(0));
    expect(screen.queryByRole('button', { name: 'Remove Catan' })).toBeNull();
    await waitFor(() =>
      expect(document.activeElement).toBe(screen.getByRole('heading', { name: 'My Game Collection (1)' }))
    );
  });

  it('R1b (A-74, Safari shape): a Remove tapped twice without ever taking focus still lands focus on + Add from BGG', async () => {
    const { userGamesAPI } = await import('@/lib/api');
    const refresh = deferred<unknown>();
    (userGamesAPI.getOwnedGames as Mock)
      .mockResolvedValueOnce(OWNED_GAMES)
      .mockReturnValueOnce(refresh.promise);
    renderProfile();

    const remove = await screen.findByRole('button', { name: 'Remove Catan' });
    // iOS Safari does not focus a tapped button: nothing is focused for either tap.
    (document.activeElement as HTMLElement | null)?.blur();
    fireEvent.click(remove);
    passGate();
    fireEvent.click(screen.getByRole('button', { name: 'Tap again to remove' }));
    await waitFor(() => expect(document.activeElement).toBe(addFromBgg()));
    expect(screen.queryByRole('button', { name: 'Remove Catan' })).toBeNull();
    await act(async () => { refresh.resolve([OWNED_GAMES[1]]); });
  });

  it('R1: a confirmed Remove lands focus on + Add from BGG when the row leaves, before the refresh answers', async () => {
    const user = userEvent.setup();
    const { userGamesAPI } = await import('@/lib/api');
    const refresh = deferred<unknown>();
    const removal = deferred<unknown>();
    (userGamesAPI.getOwnedGames as Mock)
      .mockResolvedValueOnce(OWNED_GAMES)
      .mockReturnValueOnce(refresh.promise);
    (userGamesAPI.removeOwnedGame as Mock).mockReturnValueOnce(removal.promise);
    renderProfile();

    const remove = await screen.findByRole('button', { name: 'Remove Catan' });
    await user.click(remove);
    passGate();
    await user.click(screen.getByRole('button', { name: 'Tap again to remove' }));
    await waitFor(() => expect(userGamesAPI.removeOwnedGame).toHaveBeenCalledTimes(1));
    // CONFIRM-ONLY in jsdom: the pressed Remove keeps focus and its row stays while the call is held.
    expect(document.activeElement).toBe(remove);
    expect(remove.isConnected).toBe(true);

    await act(async () => { removal.resolve({}); });
    await waitFor(() => expect(document.activeElement).toBe(addFromBgg()));
    expect(screen.queryByRole('button', { name: 'Remove Catan' })).toBeNull();
    expect(userGamesAPI.getOwnedGames).toHaveBeenCalledTimes(2); // the refresh is still held
    expect(document.activeElement).not.toBe(document.body);

    await act(async () => { refresh.resolve([OWNED_GAMES[1]]); });
    await act(async () => {});
    expect(document.activeElement).toBe(addFromBgg());
  });

  it('N4: a collection that loaded EMPTY keeps its empty sentence under RF1 after a failed refresh (owner ruling Y)', async () => {
    const { userGamesAPI, gamesAPI } = await import('@/lib/api');
    (userGamesAPI.getOwnedGames as Mock)
      .mockResolvedValueOnce([])
      .mockRejectedValueOnce(new ApiError('Server error', 'internal', 500));
    (gamesAPI.searchBGG as Mock).mockResolvedValueOnce([{ bgg_id: 230802, name: 'Azul', year_published: 2017 }]);
    // `addOwnedGame` keeps the harness default: an answer with NO `game` row, so the add's
    // confirmation append (Task 3, finding #75) adds nothing and the list stays the empty one.
    renderProfile();
    await screen.findByText(/You don't have any games in your collection yet/);

    fireEvent.click(addFromBgg());
    fireEvent.change(screen.getByRole('textbox', { name: 'Search BoardGameGeek' }), { target: { value: 'azul' } });
    fireEvent.click(screen.getByRole('button', { name: 'Search' }));
    fireEvent.click(await screen.findByRole('button', { name: /^(Add to Collection|Adding\.\.\.)$/ }));

    await waitFor(() => expect(screen.getAllByText(RF1)).toHaveLength(2));
    const empty = screen.getByText(/You don't have any games in your collection yet/);
    expect(screen.queryByText(P8)).toBeNull();
    expect(screen.getByRole('heading', { name: 'My Game Collection (0)' })).toBeInTheDocument();
    const retry = screen.getByRole('button', { name: 'Retry' });
    expect(retry.compareDocumentPosition(empty) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('E1: a 401 or 403 refresh withdraws the rows for the P8 banner and its register line, never RF1', async () => {
    const { userGamesAPI } = await import('@/lib/api');
    for (const err of [
      new ApiError('Unauthorized', 'unauthorized', 401),
      new ApiError('Forbidden', 'forbidden', 403),
    ]) {
      const user = userEvent.setup();
      (userGamesAPI.getOwnedGames as Mock)
        .mockReset()
        .mockResolvedValueOnce(OWNED_GAMES)
        .mockRejectedValueOnce(err);
      renderProfile();

      await twoTapRemove(user, 'Catan');
      await screen.findByText(P8);
      expect(screen.getByText(messageBesideRetry(getFetchErrorMessage(err)))).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Remove Brass' })).toBeNull();
      expect(screen.queryAllByText(RF1)).toHaveLength(0);
      const text = screen.getByRole('heading', { name: /^My Game Collection/ }).textContent ?? '';
      expect(text).toContain('—');
      expect(text).not.toContain('(1)');
      expect(text).not.toContain('(2)');
      await waitFor(() => expect(document.activeElement).toBe(addFromBgg()));
      expect(document.activeElement).not.toBe(document.body);
      cleanup();
    }
  });

  it('E2: a 500 or a network failure on the refresh keeps the rows under RF1', async () => {
    const { userGamesAPI } = await import('@/lib/api');
    for (const err of [
      new ApiError('Server error', 'internal', 500),
      new ApiError('Network error', 'network', 0),
    ]) {
      const user = userEvent.setup();
      (userGamesAPI.getOwnedGames as Mock)
        .mockReset()
        .mockResolvedValueOnce(OWNED_GAMES)
        .mockRejectedValueOnce(err);
      renderProfile();

      await twoTapRemove(user, 'Catan');
      expect(await screen.findAllByText(RF1)).toHaveLength(2);
      expect(screen.getByRole('button', { name: 'Remove Brass' })).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Remove Catan' })).toBeNull();
      expect(screen.queryByText(P8)).toBeNull();
      expect(screen.getByRole('heading', { name: 'My Game Collection (1)' })).toBeInTheDocument();
      cleanup();
    }
  });

  it('R8: a Remove answered 404 lands focus on + Add from BGG and the failed refresh shows RF1 over the rest', async () => {
    const user = userEvent.setup();
    const { userGamesAPI } = await import('@/lib/api');
    (userGamesAPI.getOwnedGames as Mock)
      .mockResolvedValueOnce(OWNED_GAMES)
      .mockRejectedValueOnce(new ApiError('Server error', 'internal', 500));
    (userGamesAPI.removeOwnedGame as Mock).mockRejectedValueOnce(
      new ApiError('Game not found in your collection', 'not_found', 404)
    );
    renderProfile();

    await twoTapRemove(user, 'Catan');
    await waitFor(() => expect(document.activeElement).toBe(addFromBgg()));
    expect(screen.queryByRole('button', { name: 'Remove Catan' })).toBeNull();
    expect(document.activeElement).not.toBe(document.body);
    await waitFor(() => expect(screen.getAllByText(RF1)).toHaveLength(2));
  });

  it('R6: the notice, the guard and the focus instance are wired to plan 60\'s refs, which are declared and attached once', async () => {
    const src = await pageSource();
    const count = (needle: string) => src.split(needle).length - 1;
    expect(src).toContain('useFocusRecovery({ fallback: collectionHeadingRef })');
    // AMENDED (88.6.1 code review A-74): the Remove arm now also passes the gate's pressed control.
    expect(src).toContain('collectionRecovery.arm({ preferred: () => addFromBggToggleRef.current, from: opts?.from ?? null })');
    expect(src).toContain(
      '<RefreshFailedNotice state={collectionErrorState} retained={collectionRetained} focusTarget={collectionHeadingRef}'
    );
    expect(count('<RetainedContentFocusGuard retained={collectionRetained} focusTarget={collectionHeadingRef} />')).toBe(1);
    expect(count('ref={collectionHeadingRef}')).toBe(1);
    expect(count('ref={addFromBggToggleRef}')).toBe(1);
    expect(count('const addFromBggToggleRef = useRef(null);')).toBe(1);
    expect(count('const collectionHeadingRef = useRef(null);')).toBe(1);
    expect(src).not.toContain(RF1);
  });

  it('G1: an unpressed refresh that withdraws the rows while a row control holds focus lands on the heading', async () => {
    const user = userEvent.setup();
    const { userGamesAPI } = await import('@/lib/api');
    (userGamesAPI.getOwnedGames as Mock)
      .mockResolvedValueOnce(OWNED_GAMES)
      .mockRejectedValueOnce(new ApiError('Server error', 'internal', 500));
    renderProfile();

    await twoTapRemove(user, 'Catan');
    await waitFor(() => expect(screen.getAllByText(RF1)).toHaveLength(2));
    (userGamesAPI.getOwnedGames as Mock).mockRejectedValue(new ApiError('Forbidden', 'forbidden', 403));
    act(() => { screen.getByRole('button', { name: 'Remove Brass' }).focus(); });
    act(() => { fireVisible(); });

    await screen.findByText(P8);
    await waitFor(() =>
      expect(document.activeElement).toBe(screen.getByRole('heading', { name: /^My Game Collection/ }))
    );
    expect(document.activeElement).not.toBe(document.body);
    expect(screen.queryByRole('button', { name: 'Remove Brass' })).toBeNull();
    expect(screen.queryAllByText(RF1)).toHaveLength(0);
  });

  it("G2: an unpressed refresh that succeeds while the notice's Retry holds focus lands on the heading", async () => {
    const user = userEvent.setup();
    const { userGamesAPI } = await import('@/lib/api');
    (userGamesAPI.getOwnedGames as Mock)
      .mockResolvedValueOnce(OWNED_GAMES)
      .mockRejectedValueOnce(new ApiError('Server error', 'internal', 500));
    renderProfile();

    await twoTapRemove(user, 'Catan');
    await waitFor(() => expect(screen.getAllByText(RF1)).toHaveLength(2));
    act(() => { screen.getByRole('button', { name: 'Retry' }).focus(); });
    (userGamesAPI.getOwnedGames as Mock).mockResolvedValue([OWNED_GAMES[1]]);
    act(() => { fireVisible(); });

    await waitFor(() =>
      expect(document.activeElement).toBe(screen.getByRole('heading', { name: 'My Game Collection (1)' }))
    );
    expect(document.activeElement).not.toBe(document.body);
    expect(screen.queryAllByText(RF1)).toHaveLength(0);
    expect(screen.queryByRole('button', { name: 'Remove Catan' })).toBeNull();
  });
});

describe('Add to Collection in flight (88.6.1-67: D-35, Req 4, Req 5)', () => {
  type Mock = ReturnType<typeof vi.fn>;
  const AZUL_RESULT = { bgg_id: 230802, name: 'Azul', year_published: 2017 };
  const BRASS_RESULT = { bgg_id: 224517, name: 'Brass: Birmingham', year_published: 2018 };
  const AZUL_ROW = { id: 'game-azul', name: 'Azul', bgg_id: 230802, year_published: 2017, image_url: null };
  // The pressed Add keeps its label and gains the heard suffix (rule 1, 88.9-46 B36; copy row
  // P7's word is the suffix), so a lookup matches the idle name and the busy name.
  const ADD_NAME = /^Add to Collection(, adding)?$/;

  function deferred<T = unknown>() {
    let resolve: (value: T) => void = () => {};
    const promise = new Promise<T>((r) => { resolve = r; });
    return { promise, resolve };
  }

  function addFromBgg() {
    return screen.getByRole('button', { name: '+ Add from BGG' });
  }

  function searchFor(query: string) {
    fireEvent.click(addFromBgg());
    fireEvent.change(screen.getByRole('textbox', { name: 'Search BoardGameGeek' }), { target: { value: query } });
    fireEvent.click(screen.getByRole('button', { name: 'Search' }));
  }

  // The result row's one button, found through the row that names the game (with its year, so a
  // listed card's heading of the same name never matches).
  function rowButton(name: RegExp) {
    return within(screen.getByText(name).closest('div') as HTMLElement).getByRole('button');
  }

  afterEach(async () => {
    const { userGamesAPI, gamesAPI } = await import('@/lib/api');
    // clearAllMocks keeps implementations and queued once-values, so reset to the harness defaults.
    (gamesAPI.searchBGG as Mock).mockReset().mockResolvedValue([]);
    (gamesAPI.importFromBGG as Mock).mockReset().mockResolvedValue({ id: 'game-imported' });
    (userGamesAPI.addOwnedGame as Mock).mockReset().mockResolvedValue({});
    (userGamesAPI.getOwnedGames as Mock).mockReset().mockResolvedValue([]);
  });

  // Rule 1 (88.9-46 B34-B36): the three collection controls keep their labels, show the one house
  // spinner, are named label plus the heard suffix, stay focused and refuse a second press.
  it('rule 1 (88.9): Import Collection, Search and Add to Collection keep their labels and show the spinner while busy (B34-B36)', async () => {
    const { userGamesAPI, gamesAPI } = await import('@/lib/api');

    // B34 — Import Collection, held behind its Continue dialog.
    const importing = deferred<unknown>();
    (userGamesAPI.importBGGCollection as Mock).mockReturnValue(importing.promise);
    renderProfile();
    fireEvent.change(
      await screen.findByRole('textbox', { name: 'BoardGameGeek username' }),
      { target: { value: 'someone' } }
    );
    const importBtn = screen.getByRole('button', { name: 'Import Collection' });
    fireEvent.click(importBtn);
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Continue' }));
    await waitFor(() => expect(importBtn).toHaveAccessibleName('Import Collection, importing'));
    expect(importBtn).toHaveTextContent(/^Import Collection/);
    await waitFor(() => expect(importBtn.querySelectorAll('[data-slot="spinner"]')).toHaveLength(1)); // AMENDED Phase 88.9-54 (R-C3b): waits for the 200 ms appear
    expect(importBtn).toHaveAttribute('aria-disabled', 'true');
    expect(importBtn).not.toBeDisabled();
    fireEvent.click(importBtn);
    expect(userGamesAPI.importBGGCollection).toHaveBeenCalledTimes(1);
    await act(async () => { importing.resolve({ imported: 0 }); });
    (userGamesAPI.importBGGCollection as Mock).mockResolvedValue({ imported: 0 });
    cleanup();

    // B35 — Search, held.
    const searching = deferred<unknown>();
    (gamesAPI.searchBGG as Mock).mockReturnValueOnce(searching.promise);
    renderProfile();
    await screen.findByRole('heading', { name: /^My Game Collection/ });
    fireEvent.click(addFromBgg());
    fireEvent.change(screen.getByRole('textbox', { name: 'Search BoardGameGeek' }), { target: { value: 'azul' } });
    const search = screen.getByRole('button', { name: 'Search' });
    search.focus();
    fireEvent.click(search);
    await waitFor(() => expect(search).toHaveAccessibleName('Search, searching'));
    expect(search).toHaveTextContent(/^Search/);
    await waitFor(() => expect(search.querySelectorAll('[data-slot="spinner"]')).toHaveLength(1)); // AMENDED Phase 88.9-54 (R-C3b): waits for the 200 ms appear
    expect(search).toHaveAttribute('aria-disabled', 'true');
    expect(search).not.toBeDisabled();
    expect(document.activeElement).toBe(search);
    fireEvent.click(search);
    expect(gamesAPI.searchBGG).toHaveBeenCalledTimes(1);
    await act(async () => { searching.resolve([AZUL_RESULT]); });

    // B36 — Add to Collection on the result row, held.
    const imported = deferred<unknown>();
    (gamesAPI.importFromBGG as Mock).mockReturnValueOnce(imported.promise);
    const add = await screen.findByRole('button', { name: 'Add to Collection' });
    add.focus();
    fireEvent.click(add);
    await waitFor(() => expect(add).toHaveAccessibleName('Add to Collection, adding'));
    expect(add).toHaveTextContent(/^Add to Collection/);
    await waitFor(() => expect(add.querySelectorAll('[data-slot="spinner"]')).toHaveLength(1)); // AMENDED Phase 88.9-54 (R-C3b): waits for the 200 ms appear
    expect(add).toHaveAttribute('aria-disabled', 'true');
    expect(add).not.toBeDisabled();
    expect(document.activeElement).toBe(add);
    fireEvent.click(add);
    expect(gamesAPI.importFromBGG).toHaveBeenCalledTimes(1);
    await act(async () => { imported.resolve({ id: 'game-azul' }); });
    await waitFor(() => expect(userGamesAPI.addOwnedGame).toHaveBeenCalledWith(SELF_UUID, 'game-azul'));
  });

  it('A1: a burst of presses sends one import and one add; the pressed Add keeps its label (rule 1) and stays aria-disabled', async () => {
    const { userGamesAPI, gamesAPI } = await import('@/lib/api');
    const imported = deferred<unknown>();
    (gamesAPI.searchBGG as Mock).mockResolvedValue([AZUL_RESULT]);
    (gamesAPI.importFromBGG as Mock).mockReturnValueOnce(imported.promise);
    renderProfile();
    await screen.findByRole('heading', { name: /^My Game Collection/ });

    searchFor('azul');
    const add = await screen.findByRole('button', { name: 'Add to Collection' });
    fireEvent.click(add);
    await waitFor(() => expect(add).toHaveAttribute('aria-disabled', 'true'));
    expect(add).not.toBeDisabled();
    expect(add.isConnected).toBe(true);
    expect(add).toHaveAccessibleName('Add to Collection, adding');
    expect(add).toHaveTextContent(/^Add to Collection/);

    fireEvent.click(add);
    fireEvent.click(add);
    expect(gamesAPI.importFromBGG).toHaveBeenCalledTimes(1);
    expect(add).toHaveAttribute('aria-disabled', 'true');
    expect(add).toHaveAccessibleName('Add to Collection, adding');

    await act(async () => { imported.resolve({ id: 'game-azul' }); });
    await waitFor(() => expect(userGamesAPI.addOwnedGame).toHaveBeenCalledWith(SELF_UUID, 'game-azul'));
    await act(async () => {});
    expect(userGamesAPI.addOwnedGame).toHaveBeenCalledTimes(1);
  });

  it('A2: while an add is in flight its sibling Adds are natively disabled, and Already Owned stays native', async () => {
    const { userGamesAPI, gamesAPI } = await import('@/lib/api');
    (userGamesAPI.getOwnedGames as Mock).mockResolvedValue([
      { id: 'game-catan', name: 'Catan', bgg_id: 13, year_published: 1995, image_url: null },
    ]);
    (gamesAPI.searchBGG as Mock).mockResolvedValue([AZUL_RESULT, BRASS_RESULT, { bgg_id: 13, name: 'Catan', year_published: 1995 }]);
    (gamesAPI.importFromBGG as Mock).mockReturnValueOnce(new Promise(() => {}));
    renderProfile();
    await screen.findByRole('button', { name: 'Remove Catan' });

    searchFor('a');
    await screen.findByText(/^Brass: Birmingham/);
    fireEvent.click(rowButton(/^Azul \(2017\)/));
    await waitFor(() => expect(rowButton(/^Azul \(2017\)/)).toHaveAttribute('aria-disabled', 'true'));
    const brass = rowButton(/^Brass: Birmingham/);
    expect(brass).toHaveTextContent('Add to Collection');
    expect(brass).toBeDisabled();
    expect(brass).not.toHaveAttribute('aria-disabled');
    // CONFIRM-ONLY half: the owned game's gate is native today and stays so (rule of KIND).
    expect(screen.getByRole('button', { name: 'Already Owned' })).toBeDisabled();
  });

  it('A3b (A-73 / WR-09, Safari shape): an Add tap that never focused the button still lands focus on + Add from BGG, and the result count is emptied', async () => {
    const { userGamesAPI, gamesAPI } = await import('@/lib/api');
    const refresh = deferred<unknown>();
    (userGamesAPI.getOwnedGames as Mock)
      .mockResolvedValueOnce(OWNED_GAMES)
      .mockReturnValueOnce(refresh.promise);
    (gamesAPI.searchBGG as Mock).mockResolvedValue([AZUL_RESULT]);
    (gamesAPI.importFromBGG as Mock).mockResolvedValueOnce({ id: 'game-azul' });
    renderProfile();
    await screen.findByRole('button', { name: 'Remove Catan' });

    searchFor('azul');
    const region = (await screen.findByText('Found 1 game.')).closest('[role="status"]') as HTMLElement;
    const add = await screen.findByRole('button', { name: ADD_NAME });
    // iOS Safari does not focus a tapped button: nothing is focused when the press lands.
    (document.activeElement as HTMLElement | null)?.blur();
    expect(document.activeElement).toBe(document.body);
    fireEvent.click(add);

    await waitFor(() => expect(document.activeElement).toBe(addFromBgg()));
    expect(region.textContent).toBe('');
    await act(async () => { refresh.resolve([...OWNED_GAMES, AZUL_ROW]); });
  });

  it('A3: a successful add closes the panel before the refresh and lands focus on + Add from BGG', async () => {
    const user = userEvent.setup();
    const { userGamesAPI, gamesAPI } = await import('@/lib/api');
    const refresh = deferred<unknown>();
    (userGamesAPI.getOwnedGames as Mock)
      .mockResolvedValueOnce(OWNED_GAMES)
      .mockReturnValueOnce(refresh.promise);
    (gamesAPI.searchBGG as Mock).mockResolvedValue([AZUL_RESULT]);
    (gamesAPI.importFromBGG as Mock).mockResolvedValueOnce({ id: 'game-azul' });
    renderProfile();
    await screen.findByRole('button', { name: 'Remove Catan' });

    await user.click(addFromBgg());
    await user.type(screen.getByRole('textbox', { name: 'Search BoardGameGeek' }), 'azul');
    await user.click(screen.getByRole('button', { name: 'Search' }));
    await user.click(await screen.findByRole('button', { name: ADD_NAME }));

    await waitFor(() => expect(document.activeElement).toBe(addFromBgg()));
    expect(userGamesAPI.getOwnedGames).toHaveBeenCalledTimes(2); // the refresh is still held
    expect(toastMock().success).not.toHaveBeenCalledWith('Game added');
    expect(vi.mocked(announceStatus)).not.toHaveBeenCalled();

    await act(async () => { refresh.resolve([...OWNED_GAMES, AZUL_ROW]); });
    await screen.findByRole('button', { name: 'Remove Azul' });
    // AMENDED Phase 88.9-24 (save-feedback rule 2): no success toast; the root announcer speaks it once.
    await waitFor(() => expect(vi.mocked(announceStatus)).toHaveBeenCalledWith('Game added'));
    expect(vi.mocked(announceStatus)).toHaveBeenCalledTimes(1);
    expect(toastMock().success).not.toHaveBeenCalled();
  });

  it('A4: a failed add releases the latch and the label; toast and diagnostic unchanged', async () => {
    const { userGamesAPI, gamesAPI } = await import('@/lib/api');
    (gamesAPI.searchBGG as Mock).mockResolvedValue([AZUL_RESULT]);
    (userGamesAPI.addOwnedGame as Mock).mockRejectedValueOnce(new Error('boom'));
    renderProfile();
    await screen.findByRole('heading', { name: /^My Game Collection/ });

    searchFor('azul');
    fireEvent.click(await screen.findByRole('button', { name: ADD_NAME }));
    await waitFor(() =>
      expect(toastMock().error).toHaveBeenCalledWith("We couldn't add that game. Please try again.")
    );
    expect(loggerMock().info).toHaveBeenCalledWith('Error adding game to collection:', expect.any(Object));
    const add = screen.getByRole('button', { name: ADD_NAME });
    await waitFor(() => expect(add.textContent).toBe('Add to Collection'));
    expect(add).not.toHaveAttribute('aria-disabled');
    expect(screen.getByRole('textbox', { name: 'Search BoardGameGeek' })).toBeInTheDocument();

    fireEvent.click(add);
    await waitFor(() => expect(gamesAPI.importFromBGG).toHaveBeenCalledTimes(2));
  });

  it('A5: one focus instance serves Remove and Add, the latch exists, and P7 is heard as the busy suffix (rule 1)', async () => {
    const src = await pageSource();
    // CODE lines only: a comment that names the arm call is not a second call site.
    const code = src
      .split('\n')
      .filter((line) => !/^\s*(\/\/|\/\*|\*)/.test(line))
      .join('\n');
    const count = (text: string, needle: string) => text.split(needle).length - 1;
    // AMENDED (88.6.1 code review A-73): Remove arms with `preferred` alone; Add also passes the
    // pressed button as `from` (consumer contract (1)). Still ONE instance, two arm sites.
    // AMENDED again (A-74): Remove now passes the gate's pressed control as `from` too.
    expect(count(code, 'collectionRecovery.arm({ preferred: () => addFromBggToggleRef.current, from: opts?.from ?? null })')).toBe(1);
    expect(count(code, 'collectionRecovery.arm({ preferred: () => addFromBggToggleRef.current, from: pressed })')).toBe(1);
    expect(src).toContain('addGameInFlightRef');
    // Rule 1 (88.9-46 B36): copy row P7's word is the heard suffix, lower-cased, no trailing dots.
    expect(count(src, "const ADDING_TO_COLLECTION_BUSY_SUFFIX = ', adding';")).toBe(1);
    expect(src).not.toContain('Adding…');
  });

  it('A6: the latch is released at the add\'s confirmation and the added game reads as owned before the refresh lands', async () => {
    const { userGamesAPI, gamesAPI } = await import('@/lib/api');
    const refresh = deferred<unknown>();
    (userGamesAPI.getOwnedGames as Mock)
      .mockResolvedValueOnce(OWNED_GAMES)
      .mockReturnValueOnce(refresh.promise);
    (gamesAPI.searchBGG as Mock).mockResolvedValue([AZUL_RESULT, BRASS_RESULT]);
    (gamesAPI.importFromBGG as Mock).mockResolvedValueOnce({ id: 'game-azul' });
    (userGamesAPI.addOwnedGame as Mock).mockResolvedValueOnce({ message: 'Game added to your collection', game: AZUL_ROW });
    renderProfile();
    await screen.findByRole('button', { name: 'Remove Catan' });

    searchFor('azul');
    await screen.findByText(/^Brass: Birmingham/);
    const azulAdd = rowButton(/^Azul \(2017\)/);
    act(() => { azulAdd.focus(); });
    fireEvent.click(azulAdd);
    await waitFor(() => expect(document.activeElement).toBe(addFromBgg()));

    // The refresh is still held: reopen the search.
    searchFor('azul');
    await screen.findByText(/^Brass: Birmingham/);
    const brass = rowButton(/^Brass: Birmingham/);
    expect(brass).toHaveTextContent('Add to Collection');
    expect(brass).not.toBeDisabled();
    expect(brass).not.toHaveAttribute('aria-disabled');
    const azul = rowButton(/^Azul \(2017\)/);
    expect(azul).toHaveTextContent('Already Owned');
    expect(azul).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Remove Azul' })).toBeInTheDocument();
    expect(userGamesAPI.getOwnedGames).toHaveBeenCalledTimes(2);

    await act(async () => { refresh.resolve([...OWNED_GAMES, AZUL_ROW]); });
    expect(screen.getAllByRole('button', { name: 'Remove Azul' })).toHaveLength(1);
  });
});

describe('a failed identity refresh on Profile is labelled (88.6.1-79, D-51, RF1)', () => {
  type Mock = ReturnType<typeof vi.fn>;
  // Copy row RF1 (D-47, owner-ratified) — declared once here (88.6.1-70 contract C7); the page
  // itself never spells it (plan 70's one constant renders it).
  const RF1 = "Couldn't refresh. Showing what loaded earlier.";
  const ROW_ADDRESS = 'row-address@example.com';

  beforeEach(async () => {
    const { userGamesAPI, googleCalendarAPI } = await import('@/lib/api');
    (userGamesAPI.getOwnedGames as Mock).mockResolvedValue(OWNED_GAMES);
    // Re-set explicitly: earlier describes leave `getStatus` answering connected.
    (googleCalendarAPI.getStatus as Mock).mockResolvedValue({ connected: false });
  });
  afterEach(async () => {
    const { userGamesAPI, googleCalendarAPI } = await import('@/lib/api');
    // The persistence trap: clearAllMocks keeps an implementation, so restore the defaults here.
    (userGamesAPI.getOwnedGames as Mock).mockResolvedValue([]);
    (googleCalendarAPI.getStatus as Mock).mockResolvedValue({ connected: false });
    document.querySelectorAll('main[data-k-main]').forEach((m) => m.remove());
  });

  // The mocked identity hook reads `h` on render, so a changed query state commits only on a render.
  async function commit(rerender: (ui: React.ReactElement) => void) {
    await act(async () => { rerender(<Profile />); });
  }
  function mainContainer(): HTMLElement {
    const main = document.createElement('main');
    main.setAttribute('data-k-main', '');
    document.body.appendChild(main);
    return main;
  }
  // The unpressed re-attempt: a tab return, the useFetchErrorState.test.tsx idiom.
  function fireVisible() {
    Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true });
    document.dispatchEvent(new Event('visibilitychange'));
  }
  const visibleRf1 = (root: HTMLElement) => {
    const node = within(root).getAllByText(RF1).find((n) => !n.closest('.sr-only'));
    if (!node) throw new Error('no visible RF1 line');
    return node;
  };
  const collectionCard = () => {
    const card = screen.getByRole('heading', { name: /^My Game Collection/ }).closest('.card');
    if (!(card instanceof HTMLElement)) throw new Error('no collection card');
    return card;
  };

  async function healthy(container?: HTMLElement) {
    const view = renderProfile({ username: 'RealName' }, container ? { container } : {});
    await screen.findByRole('heading', { level: 1, name: 'RealName' });
    return view;
  }

  it('K1: a 500 refresh keeps the name under the header card RF1 notice, with no full banner', async () => {
    const view = await healthy();
    h.selfError = new ApiError('Server error', 'internal', 500);
    await commit(view.rerender);

    await waitFor(() => expect(within(headerCard()).getAllByText(RF1)).toHaveLength(2));
    const heading = screen.getByRole('heading', { level: 1, name: 'RealName' });
    expect(visibleRf1(headerCard()).compareDocumentPosition(heading) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(within(headerCard()).queryByText("Couldn't load your profile")).toBeNull();
  });

  it('K2: the RF1 region is one of the header card status nodes present before the failure', async () => {
    const view = await healthy();
    const before = within(headerCard()).queryAllByRole('status');
    h.selfError = new ApiError('Server error', 'internal', 500);
    await commit(view.rerender);

    await waitFor(() => expect(within(headerCard()).getAllByText(RF1)).toHaveLength(2));
    const region = within(headerCard()).getAllByRole('status').find((n) => n.textContent === RF1);
    expect(region).toBeDefined();
    expect(before).toContain(region);
  });

  it('K3: Retry recovers, the notice leaves and focus lands on the page h1, never body', async () => {
    const user = userEvent.setup();
    const view = await healthy(mainContainer());
    h.selfError = new ApiError('Server error', 'internal', 500);
    await commit(view.rerender);
    await waitFor(() => expect(within(headerCard()).getAllByText(RF1)).toHaveLength(2));

    h.refetchSelf.mockImplementation(async () => { h.selfError = null; return { isError: false }; });
    await user.click(within(headerCard()).getByRole('button', { name: 'Retry' }));
    await commit(view.rerender);

    await waitFor(() => expect(within(headerCard()).queryAllByText(RF1)).toHaveLength(0));
    await waitFor(() =>
      expect(document.activeElement).toBe(screen.getByRole('heading', { level: 1, name: 'RealName' }))
    );
    expect(document.activeElement).not.toBe(document.body);
  });

  async function withdrawnCase(err: ApiError) {
    // AMENDED Phase 88.9-40 (K4, SESSION-01): a 401 over the kept row now redirects once (the shared
    // guard); only a read made on THIS visit clears the latch (isFetchedAfterMount), which this
    // harness's identity query never reports, so a latch set before render holds and the 401 case
    // pins the DECLINED arm — the withdrawal it always held.
    if (err.code === 'unauthorized') window.sessionStorage.setItem(signInLatchKey(window.location), '1');
    const view = await healthy();
    // Positive signal: the collection list renders live over the healthy row.
    await screen.findByRole('button', { name: 'Remove Catan' });
    // A-65 positive signals: the preferences card and the availability lists are live over the row.
    expect(screen.getByRole('heading', { level: 2, name: 'Notification Preferences' })).toBeInTheDocument();
    expect(within(availabilityCard()).queryAllByRole('button', { name: 'Retry' })).toHaveLength(0);
    h.selfError = err;
    await commit(view.rerender);

    const line = (await within(headerCard()).findAllByText(messageBesideRetry(getFetchErrorMessage(err))))[0];
    // BANNER-01 (88.9-49, F26): the withdrawn header banner names what failed.
    expect(within(headerCard()).getByText("Couldn't load your profile")).toBeInTheDocument();
    expect(screen.queryAllByText(RF1)).toHaveLength(0);
    const headings = screen.getAllByRole('heading', { level: 1 });
    expect(headings).toHaveLength(1);
    expect(headings[0]).toHaveAccessibleName('Self');
    expect(screen.queryByRole('heading', { level: 1, name: 'RealName' })).toBeNull();
    expect(headings[0].compareDocumentPosition(line) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Google Calendar Integration' })).toBeInTheDocument();
    // Review #117: the collection card shows its existing compact notice, no live Remove control.
    const card = collectionCard();
    expect(within(card).getByRole('button', { name: 'Retry' })).toBeInTheDocument();
    expect(within(card).queryAllByRole('button', { name: /^Remove / })).toHaveLength(0);
    // A-65 (C10): no live control below the header acts on the withdrawn row — the Notification
    // Preferences card leaves, and the availability list shows its existing compact notice.
    expect(screen.queryByRole('heading', { name: 'Notification Preferences' })).toBeNull();
    expect(within(availabilityCard()).getByRole('button', { name: 'Retry' })).toBeInTheDocument();
  }
  const availabilityCard = () => {
    const card = screen.getByRole('heading', { level: 2, name: 'Availability Settings' }).closest('.card');
    if (!(card instanceof HTMLElement)) throw new Error('no availability card');
    return card;
  };

  it('K4: a 401 over the kept row withdraws it; the page keeps one h1 (the session name) above the register line', async () => {
    await withdrawnCase(new ApiError('Unauthorized', 'unauthorized', 401));
  });

  it('K5: a 403 over the kept row withdraws it; the page keeps one h1 (the session name) above the register line', async () => {
    await withdrawnCase(new ApiError('Forbidden', 'forbidden', 403));
  });

  it('K5b (IN-15): with no session name the withdrawn arm still renders the page h1, from the email', async () => {
    const original = h.authUser;
    h.authUser = { ...original, name: undefined };
    try {
      const view = renderProfile({ username: 'RealName' });
      await screen.findByRole('heading', { level: 1, name: 'RealName' });
      const forbidden = new ApiError('Forbidden', 'forbidden', 403);
      h.selfError = forbidden;
      await commit(view.rerender);
      await within(headerCard()).findAllByText(messageBesideRetry(getFetchErrorMessage(forbidden)));
      const headings = screen.getAllByRole('heading', { level: 1 });
      expect(headings).toHaveLength(1);
      expect(headings[0]).toHaveAccessibleName('self');
    } finally {
      h.authUser = original;
    }
  });

  it('K6: a network failure keeps the name under RF1', async () => {
    const view = await healthy();
    h.selfError = new ApiError('Network error', 'network', 0);
    await commit(view.rerender);

    await waitFor(() => expect(within(headerCard()).getAllByText(RF1)).toHaveLength(2));
    expect(screen.getByRole('heading', { level: 1, name: 'RealName' })).toBeInTheDocument();
  });

  it('K7: a 403 then a 500 stays withdrawn; the next success brings the row back (C10 memory)', async () => {
    const view = await healthy();
    const forbidden = new ApiError('Forbidden', 'forbidden', 403);
    h.selfError = forbidden;
    await commit(view.rerender);
    await within(headerCard()).findAllByText(messageBesideRetry(getFetchErrorMessage(forbidden)));

    h.selfError = new ApiError('Server error', 'internal', 500);
    await commit(view.rerender);
    expect(screen.queryAllByText(RF1)).toHaveLength(0);
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
    expect(screen.getByRole('heading', { level: 1 })).toHaveAccessibleName('Self');
    expect(screen.queryByRole('heading', { level: 1, name: 'RealName' })).toBeNull();

    h.selfError = null;
    await commit(view.rerender);
    expect(await screen.findByRole('heading', { level: 1, name: 'RealName' })).toBeInTheDocument();
    expect(screen.queryAllByText(RF1)).toHaveLength(0);
  });

  it('K8: an unpressed re-attempt answered 403, then 401, withdraws the focused pencil and focus lands on the h1, never body (C12 a)', async () => {
    for (const err of [
      new ApiError('Forbidden', 'forbidden', 403),
      new ApiError('Unauthorized', 'unauthorized', 401),
    ]) {
      // AMENDED Phase 88.9-40 (K8): the 401 arm pins the declined withdrawal (see withdrawnCase).
      window.sessionStorage.setItem(signInLatchKey(window.location), '1');
      const view = await healthy(mainContainer());
      h.selfError = new ApiError('Server error', 'internal', 500);
      await commit(view.rerender);
      await waitFor(() => expect(within(headerCard()).getAllByText(RF1)).toHaveLength(2));

      act(() => screen.getByRole('button', { name: 'Edit username' }).focus());
      h.refetchSelf.mockImplementation(async () => { h.selfError = err; return { isError: true }; });
      await act(async () => { fireVisible(); });
      await commit(view.rerender);

      expect(screen.queryByRole('button', { name: 'Edit username' })).toBeNull();
      await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('heading', { level: 1 })));
      expect(screen.getByRole('heading', { level: 1 })).toHaveAccessibleName('Self');
      expect(document.activeElement).not.toBe(document.body);

      cleanup();
      document.querySelectorAll('main[data-k-main]').forEach((m) => m.remove());
      h.selfError = null;
      h.refetchSelf.mockReset();
    }
  });

  it('K9: the notice Retry holds focus and an unpressed re-attempt succeeds; focus lands on the RealName h1 (C12 b)', async () => {
    const view = await healthy(mainContainer());
    h.selfError = new ApiError('Server error', 'internal', 500);
    await commit(view.rerender);
    await waitFor(() => expect(within(headerCard()).getAllByText(RF1)).toHaveLength(2));

    act(() => within(headerCard()).getByRole('button', { name: 'Retry' }).focus());
    h.refetchSelf.mockImplementation(async () => { h.selfError = null; return { isError: false }; });
    await act(async () => { fireVisible(); });
    await commit(view.rerender);

    await waitFor(() => expect(within(headerCard()).queryAllByText(RF1)).toHaveLength(0));
    await waitFor(() =>
      expect(document.activeElement).toBe(screen.getByRole('heading', { level: 1, name: 'RealName' }))
    );
  });

  it('K10: an access answer puts the Email card on its unavailable arm (said, not empty), and a success restores it (review #125)', async () => {
    const view = renderProfile({ username: 'RealName', email: ROW_ADDRESS });
    await screen.findByRole('heading', { level: 1, name: 'RealName' });
    const emailRegion = () => screen.getByRole('region', { name: 'Email' });
    expect(await within(emailRegion()).findByText(ROW_ADDRESS)).toBeInTheDocument();
    expect(within(emailRegion()).getByRole('button', { name: 'Change' })).toBeInTheDocument();

    const forbidden = new ApiError('Forbidden', 'forbidden', 403);
    h.selfError = forbidden;
    await commit(view.rerender);
    await within(headerCard()).findAllByText(messageBesideRetry(getFetchErrorMessage(forbidden)));

    expect(within(emailRegion()).queryByText(ROW_ADDRESS)).toBeNull();
    expect(within(emailRegion()).queryByRole('button', { name: 'Change' })).toBeNull();
    const said = await within(emailRegion()).findByText(UNAVAILABLE_COPY);
    expect(said).not.toHaveClass('sr-only');

    h.selfError = null;
    await commit(view.rerender);
    expect(await within(emailRegion()).findByText(ROW_ADDRESS)).toBeInTheDocument();
    expect(within(emailRegion()).getByRole('button', { name: 'Change' })).toBeInTheDocument();
    expect(within(emailRegion()).queryByText(UNAVAILABLE_COPY)).toBeNull();
  });

  it('K11: the access memory survives a remount over the cached identity entry (C10 TanStack source)', async () => {
    // This suite mocks the identity hook, so there is no real cache. A fake QueryClientContext
    // stands in for the one property a real cache gives: the SAME entry object for the identity
    // key on both sides of an unmount (plan 59's P11 shape). Every other key finds nothing.
    const selfEntry = {};
    const fakeClient = {
      getQueryCache: () => ({
        find: (filters: { queryKey?: unknown }) =>
          JSON.stringify(filters?.queryKey) === JSON.stringify(['users', 'self', h.authUser?.sub])
            ? selfEntry
            : undefined,
        // P5 A-79: useRetainedContent looks its query up by hash (`get`), so the fake answers both.
        get: (hash: string) => (hash === hashKey(['users', 'self', h.authUser?.sub]) ? selfEntry : undefined),
      }),
    };
    const wrapper = ({ children }: { children: React.ReactNode }) => (
      <QueryClientContext.Provider value={fakeClient as never}>{children}</QueryClientContext.Provider>
    );
    const first = renderProfile({ username: 'RealName' }, { wrapper });
    await screen.findByRole('heading', { level: 1, name: 'RealName' });

    const forbidden = new ApiError('Forbidden', 'forbidden', 403);
    h.selfError = forbidden;
    await commit(first.rerender);
    await within(headerCard()).findAllByText(messageBesideRetry(getFetchErrorMessage(forbidden)));
    h.selfError = new ApiError('Server error', 'internal', 500);
    await commit(first.rerender);
    expect(screen.getByRole('heading', { level: 1 })).toHaveAccessibleName('Self');
    expect(screen.queryAllByText(RF1)).toHaveLength(0);

    first.unmount();
    // `h` unchanged: the held row and the 500 a real cache would still hold.
    const second = renderProfile({ username: 'RealName' }, { wrapper });
    expect(await screen.findByRole('heading', { level: 1, name: 'Self' })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { level: 1, name: 'RealName' })).toBeNull();
    expect(screen.queryAllByText(RF1)).toHaveLength(0);

    h.selfError = null;
    await commit(second.rerender);
    expect(await screen.findByRole('heading', { level: 1, name: 'RealName' })).toBeInTheDocument();
  });
});

// Phase 88.9-40 (SESSION-01, owner ruling 2026-11-07, SPEC A8): a signed-out profile visit goes to
// sign-in and back here (the shared guard,
// src/lib/hooks/useSignInRedirect.ts ("DECISION Phase 88.9-40 (SESSION-01, owner ruling"))) instead
// of the shipped blank page; a return with the latch set is the profile banner with Sign in; a
// useUser() error with no user still reaches the DECISION Phase 88-19 fallback — that test, not the
// marker count, is the evidence 88-19 is honoured in behaviour.
describe('userProfile sign-in guard (88.9-40: SESSION-01)', () => {
  const REAL_LOCATION = window.location;
  let savedUser: typeof h.authUser;

  function stubLocation(pathname = '/userProfile') {
    const replace = vi.fn();
    Object.defineProperty(window, 'location', {
      configurable: true,
      writable: true,
      value: {
        origin: 'http://localhost',
        protocol: 'http:',
        host: 'localhost',
        hostname: 'localhost',
        port: '',
        pathname,
        search: '',
        hash: '',
        href: `http://localhost${pathname}`,
        replace,
        assign: vi.fn(),
      },
    });
    return replace;
  }

  beforeEach(() => {
    savedUser = h.authUser;
  });
  afterEach(() => {
    h.authUser = savedUser;
    Object.defineProperty(window, 'location', { configurable: true, writable: true, value: REAL_LOCATION });
  });

  it('SESSION-01 (88.9): a signed-out profile visit is sent to sign-in once, never a blank page; back with the latch set it shows the profile banner with Sign in', async () => {
    const replace = stubLocation();
    h.authUser = undefined;
    render(<Profile />);
    await waitFor(() => expect(replace).toHaveBeenCalledTimes(1));
    expect(replace).toHaveBeenCalledWith('/api/auth/login?returnTo=%2FuserProfile');
    // The redirect frame is the loading line, never a blank page.
    expect(screen.getByText('Loading your profile...')).toBeInTheDocument();
    expect(window.sessionStorage.getItem(signInLatchKey(window.location))).toBe('1');
    cleanup();

    // Back in the same tab without signing in: the profile banner with Sign in, no redirect.
    render(<Profile />);
    expect(await screen.findByText("Couldn't load your profile")).toBeInTheDocument();
    // 88.9-52 A-04: the page-replacing banner screen keeps ONE level-1 heading, for screen readers only.
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
    expect(screen.getByRole('heading', { level: 1, name: 'Profile' })).toHaveClass('sr-only');
    expect(screen.getByRole('link', { name: 'Sign in' })).toHaveAttribute(
      'href',
      '/api/auth/login?returnTo=%2FuserProfile'
    );
    expect(screen.queryByText('Loading your profile...')).toBeNull();
    expect(document.body.textContent).not.toBe('');
    expect(replace).toHaveBeenCalledTimes(1);
  });

  it('SESSION-01 (88.9): a useUser error with no user shows the 88-19 fallback, never a redirect', async () => {
    const replace = stubLocation();
    h.authUser = undefined;
    h.authError = Object.assign(new Error('me failed'), { status: 500 });
    render(<Profile />);
    expect(await screen.findByText("We couldn't load your profile")).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Reload page' })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Sign in' })).toBeNull();
    expect(replace).not.toHaveBeenCalled();
    expect(window.sessionStorage.getItem(signInLatchKey(window.location))).toBeNull();
  });

  // 88.9-52 S-C6: the R3 source read at the foot of this file counts substrings, so a comment
  // could satisfy it. This one reads the RENDERED names: the screen-reader-only heading on each
  // of the two banner-only screens (signed out; a live cookie whose identity read answers 401)
  // must read what the breadcrumb's current-page crumb reads on a normal render. It lives in this
  // describe for its location stub.
  it('S-C6 (88.9-52): rendered, the screen-reader-only heading on both banner-only screens reads what the breadcrumb current-page crumb reads', async () => {
    // The session-expired frame: signed in, the identity read answers 401, the latch is set.
    stubLocation();
    window.sessionStorage.setItem(signInLatchKey(window.location), '1');
    h.selfError = new ApiError('Unauthorized', 'unauthorized', 401);
    render(<Profile />);
    await screen.findByText("Couldn't load your profile");
    const expired = screen.getByRole('heading', { level: 1 });
    expect(expired).toHaveClass('sr-only');
    const expiredName = expired.textContent;
    cleanup();

    // The signed-out frame: no user, back with the latch set.
    h.selfError = null;
    h.authUser = undefined;
    window.sessionStorage.setItem(signInLatchKey(window.location), '1');
    render(<Profile />);
    await screen.findByText("Couldn't load your profile");
    const signedOut = screen.getByRole('heading', { level: 1 });
    expect(signedOut).toHaveClass('sr-only');
    const signedOutName = signedOut.textContent;
    cleanup();

    // A normal render: the page's static visible name is the breadcrumb's current-page crumb.
    h.authUser = savedUser;
    window.sessionStorage.clear();
    Object.defineProperty(window, 'location', { configurable: true, writable: true, value: REAL_LOCATION });
    renderProfile();
    const nav = await screen.findByRole('navigation', { name: 'Breadcrumb' });
    const crumb = nav.querySelector('[aria-current="page"]')?.textContent;
    expect(crumb).toBeTruthy();
    expect(expiredName, 'the session-expired frame').toBe(crumb);
    expect(signedOutName, 'the signed-out frame').toBe(crumb);
  });

  // R-C2 (88.9-56, owner ruling 2026-11-10 + 'profile'; closes plan 88.9-40 Deviations 8): a LIVE
  // cookie whose identity read still 401s, with no row held and the latch set, gets ONE page-level
  // banner with Sign in. The banner reads a latched state of its own, so a tab-return refetch (which
  // drops the raw identity error for the fetch's duration) never swaps it for the body.
  it('R-C2 (88.9): a live-cookie return whose identity read 401s with no row and the latch set shows ONE latched page-level banner with Sign in — no redirect, no Retry notices; a tab-return refetch keeps it and focus lands on it once', async () => {
    const replace = stubLocation();
    window.sessionStorage.setItem(signInLatchKey(window.location), '1');
    h.selfError = new ApiError('Unauthorized', 'unauthorized', 401);
    const { rerender } = render(<Profile />);

    const title = await screen.findByText("Couldn't load your profile");
    expect(screen.getAllByText("Couldn't load your profile")).toHaveLength(1);
    // 88.9-52 A-04: the page-replacing banner screen keeps ONE level-1 heading, for screen readers only.
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
    expect(screen.getByRole('heading', { level: 1, name: 'Profile' })).toHaveClass('sr-only');
    expect(screen.getByRole('link', { name: 'Sign in' })).toHaveAttribute(
      'href',
      '/api/auth/login?returnTo=%2FuserProfile'
    );
    expect(screen.queryByRole('button', { name: 'Retry' })).toBeNull();
    expect(screen.queryByRole('button', { name: /^Try again/ })).toBeNull();
    expect(screen.queryByText('Loading your profile...')).toBeNull();
    expect(replace).not.toHaveBeenCalled();
    expect(window.sessionStorage.getItem(signInLatchKey(window.location))).toBe('1');
    expect(document.body.textContent).not.toBe('');
    // First commit, focus on body: the banner wrapper takes focus once.
    // AMENDED Phase 88.9-66 (X70a): the wrapper is the shared centred frame's inner box.
    const wrapper = title.closest('[data-slot="page-frame"]') as HTMLElement | null;
    expect(wrapper).not.toBeNull();
    expect(wrapper).toHaveAttribute('tabindex', '-1');
    await waitFor(() => expect(document.activeElement).toBe(wrapper));
    const refocus = vi.spyOn(wrapper as HTMLElement, 'focus');

    // A tab return: the identity refetch runs (error flag down, fetching, no row), held in flight.
    let release!: (value: unknown) => void;
    h.refetchSelf.mockImplementation(() => new Promise((resolve) => { release = resolve; }));
    h.selfError = null;
    h.selfFetching = true;
    Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true });
    act(() => {
      document.dispatchEvent(new Event('visibilitychange'));
    });
    rerender(<Profile />);
    expect(screen.getAllByText("Couldn't load your profile")).toHaveLength(1);
    expect(screen.getByRole('link', { name: 'Sign in' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Retry' })).toBeNull();
    expect(document.activeElement).toBe(wrapper);
    expect(refocus).not.toHaveBeenCalled();

    // The refetch answers the same 401: still the one banner, focus untouched, no redirect.
    h.selfError = new ApiError('Unauthorized', 'unauthorized', 401);
    h.selfFetching = false;
    await act(async () => {
      release({ isError: true });
    });
    rerender(<Profile />);
    expect(screen.getAllByText("Couldn't load your profile")).toHaveLength(1);
    expect(screen.getByRole('link', { name: 'Sign in' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Retry' })).toBeNull();
    expect(document.activeElement).toBe(wrapper);
    expect(refocus).not.toHaveBeenCalled();
    expect(replace).not.toHaveBeenCalled();
  });
});

// R-C8 (88.9-55, owner pick A, 2026-11-10): on a fresh load an enabled Import Collection received a
// press while the identity read was still pending, toasted the still-loading sentence and opened no
// dialog (three CI flakes). The opener is now natively disabled while that read is PENDING only; a
// FAILED read keeps it enabled with the unchanged toast branch.
describe('Import Collection opener waits for identity (88.9-55: R-C8)', () => {
  const STILL_LOADING = 'Still loading your account — please try again in a moment.';

  it('R-C8 (88.9-55): Import Collection is natively disabled while the identity read is pending, enabled once it lands, and on a failed read stays enabled with the toast', async () => {
    const { toast } = await import('sonner');
    const toastError = toast.error as unknown as ReturnType<typeof vi.fn>;

    // Pending arm: no row, no error (the harness reports isPending).
    const view = render(<Profile />);
    fireEvent.change(
      await screen.findByRole('textbox', { name: 'BoardGameGeek username' }),
      { target: { value: 'someone' } }
    );
    const pendingBtn = screen.getByRole('button', { name: 'Import Collection' });
    expect(pendingBtn).toBeDisabled();
    fireEvent.click(pendingBtn);
    expect(toastError).not.toHaveBeenCalledWith(STILL_LOADING);
    expect(screen.queryByRole('dialog')).toBeNull();

    // The identity read lands: the same control enables and a press opens the dialog.
    h.self = harnessSelfRow();
    view.rerender(<Profile />);
    await waitFor(() => expect(screen.getByRole('button', { name: 'Import Collection' })).toBeEnabled());
    fireEvent.click(screen.getByRole('button', { name: 'Import Collection' }));
    expect(await screen.findByRole('dialog', { name: 'Import your BGG collection?' })).toBeInTheDocument();
    expect(toastError).not.toHaveBeenCalledWith(STILL_LOADING);
    view.unmount();

    // Failed arm: errored, not pending, no row. The control stays enabled and keeps the toast.
    h.self = undefined;
    h.selfError = new Error('boom');
    render(<Profile />);
    fireEvent.change(
      await screen.findByRole('textbox', { name: 'BoardGameGeek username' }),
      { target: { value: 'someone' } }
    );
    const failedBtn = screen.getByRole('button', { name: 'Import Collection' });
    expect(failedBtn).toBeEnabled();
    fireEvent.click(failedBtn);
    expect(toastError).toHaveBeenCalledWith(STILL_LOADING);
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});

// Plan 88.9-68 (52-X52 ruled X52d, 52-X56 ruled X56c; owner pick page 10c, 2026-11-14). A long
// collection starts closed every visit: three cards on a phone and six from md, the next row
// peeking inert under a fade, and one bar that opens and closes the rest. In dark every card takes
// the raised fill. jsdom applies no stylesheet, so these read the DOM contract (which cards mount,
// what is inert, where focus lands, the classes); the rendered geometry and colours are read in
// e2e/profile-look-fixes.spec.ts.
describe('collection bar and dark card fill (88.9-68: X52d, X56c)', () => {
  type Mock = ReturnType<typeof vi.fn>;
  const NAMES = ['Azul', 'Brass', 'Catan', 'Dominion', 'Everdell', 'Faiyum', 'Gloomhaven', 'Hanabi', 'Inis'];
  const gamesNamed = (count: number) =>
    NAMES.slice(0, count).map((name, index) => ({ id: `shelf-${index + 1}`, name, year_published: 2001 + index, image_url: null }));

  // The usePhoneViewport query answers true (a phone) or false; every other query answers false.
  // AMENDED Phase 89.6-06 (phone-query): matched on the hook's own constant, chosen OVER the
  // literal this stub re-typed, so the stub cannot drift from the hook again (it would have
  // answered false to the new rem query and rendered the desktop arm, silently).
  let restoreMedia: (() => void) | undefined;
  function stubPhoneViewport(isPhone: boolean) {
    const original = window.matchMedia;
    window.matchMedia = ((query: string) => ({
      matches: isPhone && query === PHONE_MEDIA_QUERY,
      media: query,
      onchange: null,
      addEventListener: () => {},
      removeEventListener: () => {},
      addListener: () => {},
      removeListener: () => {},
      dispatchEvent: () => false,
    })) as unknown as typeof window.matchMedia;
    restoreMedia = () => {
      window.matchMedia = original;
    };
  }

  // Role queries skip an aria-hidden subtree, so a peeked card's Remove is not in this list.
  const reachableRemoves = () => screen.queryAllByRole('button', { name: /^Remove / });
  const gameTitle = (name: string) => screen.getByRole('heading', { level: 3, name, hidden: true });
  function gameCard(name: string): HTMLElement {
    const card = gameTitle(name).closest('div.border.border-line');
    if (!(card instanceof HTMLElement)) throw new Error(`no collection card around ${name}`);
    return card;
  }
  const collectionBar = () => screen.getByRole('button', { name: /^(Show all \d+ games|Show fewer)$/ });

  async function ownGames(count: number) {
    const { userGamesAPI } = await import('@/lib/api');
    (userGamesAPI.getOwnedGames as Mock).mockResolvedValue(gamesNamed(count));
  }

  afterEach(async () => {
    restoreMedia?.();
    restoreMedia = undefined;
    vi.useRealTimers();
    const { userGamesAPI, gamesAPI } = await import('@/lib/api');
    (userGamesAPI.getOwnedGames as Mock).mockReset().mockResolvedValue([]);
    // The Q2 tests script the search, the import, the add and the remove; back to the harness defaults.
    (userGamesAPI.addOwnedGame as Mock).mockReset().mockResolvedValue({});
    (userGamesAPI.removeOwnedGame as Mock).mockReset().mockResolvedValue({});
    (gamesAPI.searchBGG as Mock).mockReset().mockResolvedValue([]);
    (gamesAPI.importFromBGG as Mock).mockReset().mockResolvedValue({ id: 'game-imported' });
  });

  it('X52d (88.9-68): on a phone with eight games the collection starts closed with three cards, the fourth peeks inert and hidden from assistive tech, and the Show all 8 games bar opens and closes the rest', async () => {
    stubPhoneViewport(true);
    await ownGames(8);
    const view = renderProfile();
    await screen.findByRole('button', { name: 'Remove Azul' });

    // Closed: three reachable cards, the fourth mounted as the peek, the rest not mounted.
    await waitFor(() => expect(reachableRemoves()).toHaveLength(3));
    const peek = gameCard('Dominion');
    expect(peek).toHaveAttribute('inert');
    expect(peek).toHaveAttribute('aria-hidden', 'true');
    expect(within(peek).getByRole('button', { hidden: true })).toHaveAttribute('tabindex', '-1');
    expect(screen.queryByText('Everdell')).toBeNull();
    expect(gameCard('Catan')).not.toHaveAttribute('inert');

    const bar = collectionBar();
    expect(bar).toHaveAccessibleName('Show all 8 games');
    expect(bar).toHaveAttribute('aria-expanded', 'false');
    const grid = document.getElementById(bar.getAttribute('aria-controls') ?? '');
    expect(grid).not.toBeNull();
    expect(grid).toContainElement(peek);

    // Open: every card, nothing inert, focus on the first revealed game's title.
    bar.focus();
    fireEvent.click(bar);
    await waitFor(() => expect(reachableRemoves()).toHaveLength(8));
    expect(collectionBar()).toBe(bar);
    expect(bar).toHaveAttribute('aria-expanded', 'true');
    expect(bar).toHaveAccessibleName('Show fewer');
    expect(document.querySelector('[inert]')).toBeNull();
    await waitFor(() => expect(document.activeElement).toBe(gameTitle('Dominion')));

    // Closed again: three cards, focus kept on the bar.
    bar.focus();
    fireEvent.click(bar);
    await waitFor(() => expect(reachableRemoves()).toHaveLength(3));
    expect(bar).toHaveAttribute('aria-expanded', 'false');
    expect(bar).toHaveAccessibleName('Show all 8 games');
    expect(document.activeElement).toBe(bar);

    // A fresh visit starts closed and moves no focus.
    fireEvent.click(bar);
    await waitFor(() => expect(reachableRemoves()).toHaveLength(8));
    view.unmount();
    renderProfile();
    await screen.findByRole('button', { name: 'Remove Azul' });
    await waitFor(() => expect(reachableRemoves()).toHaveLength(3));
    expect(collectionBar()).toHaveAttribute('aria-expanded', 'false');
    expect(document.activeElement).toBe(document.body);
  });

  it('X52d (88.9-68): off the phone six cards show before the bar, three peek, and with the visible count or fewer there is no bar', async () => {
    // Nine games off the phone: six reachable, the next three peek, the third only from lg.
    await ownGames(9);
    const view = renderProfile();
    await screen.findByRole('button', { name: 'Remove Azul' });
    await waitFor(() => expect(reachableRemoves()).toHaveLength(6));
    const peeks = Array.from(document.querySelectorAll('[inert]'));
    expect(peeks).toEqual([gameCard('Gloomhaven'), gameCard('Hanabi'), gameCard('Inis')]);
    peeks.forEach((card) => expect(card).toHaveAttribute('aria-hidden', 'true'));
    expect(gameCard('Inis').className.split(/\s+/)).toContain('max-lg:hidden');
    expect(gameCard('Hanabi').className.split(/\s+/)).not.toContain('max-lg:hidden');
    const bar = collectionBar();
    expect(bar).toHaveAccessibleName('Show all 9 games');

    bar.focus();
    fireEvent.click(bar);
    await waitFor(() => expect(reachableRemoves()).toHaveLength(9));
    await waitFor(() => expect(document.activeElement).toBe(gameTitle('Gloomhaven')));
    expect(gameCard('Inis').className.split(/\s+/)).not.toContain('max-lg:hidden');
    view.unmount();

    // Eight games off the phone: the two past the sixth peek.
    await ownGames(8);
    const eight = renderProfile();
    await screen.findByRole('button', { name: 'Remove Azul' });
    await waitFor(() => expect(reachableRemoves()).toHaveLength(6));
    expect(document.querySelectorAll('[inert]')).toHaveLength(2);
    expect(collectionBar()).toHaveAccessibleName('Show all 8 games');
    eight.unmount();

    // Six games off the phone: the whole list, no bar, nothing inert.
    await ownGames(6);
    const six = renderProfile();
    await screen.findByRole('button', { name: 'Remove Azul' });
    await waitFor(() => expect(reachableRemoves()).toHaveLength(6));
    expect(screen.queryByRole('button', { name: /^(Show all \d+ games|Show fewer)$/ })).toBeNull();
    expect(document.querySelector('[inert]')).toBeNull();
    six.unmount();

    // Three games on a phone: the whole list, no bar.
    stubPhoneViewport(true);
    await ownGames(3);
    renderProfile();
    await screen.findByRole('button', { name: 'Remove Azul' });
    await waitFor(() => expect(reachableRemoves()).toHaveLength(3));
    expect(screen.queryByRole('button', { name: /^(Show all \d+ games|Show fewer)$/ })).toBeNull();
    expect(document.querySelector('[inert]')).toBeNull();
  });

  it('X56c (88.9-68): every collection card carries the dark raised fill and keeps its border; light is unchanged', async () => {
    await ownGames(9);
    renderProfile();
    await screen.findByRole('button', { name: 'Remove Azul' });

    const expectCardFill = (name: string) => {
      const tokens = gameCard(name).className.split(/\s+/);
      expect(tokens, `${name}: the dark raised fill`).toContain('dark:bg-surface-elevated');
      expect(tokens, `${name}: the border`).toEqual(expect.arrayContaining(['border', 'border-line']));
      // Light is unchanged: no fill of its own outside the dark variant.
      expect(tokens.filter((token) => token.startsWith('bg-')), `${name}: no light fill`).toEqual([]);
    };
    // Ordinary cards and the peeked ones alike.
    NAMES.forEach(expectCardFill);

    fireEvent.click(collectionBar());
    await waitFor(() => expect(reachableRemoves()).toHaveLength(9));
    NAMES.forEach(expectCardFill);
  });

  // W45 (88.9-52, owner pick B, 2026-11-17): in DARK the bar is a lighter strip than the game cards
  // above it (purple-700 against their purple-800, 1.45), with a purple-500 top rule. Light keeps
  // the muted bar and the line rule. Exact colour sets on the wrapper, closed and open, so a dark
  // fill or rule dropped from one arm goes red here; the ratios are pinned at the token layer
  // (the X52d row of src/app/tokenContrast.test.ts) and in the browser (e2e/profile-look-fixes.spec.ts).
  it('W45 (88.9-52): the collection bar wrapper names the muted fill and line rule for light and the lighter dark fill and stronger dark rule, closed and open', async () => {
    stubPhoneViewport(true);
    await ownGames(8);
    renderProfile();
    await screen.findByRole('button', { name: 'Remove Azul' });
    const colours = () =>
      (collectionBar().parentElement as HTMLElement).className
        .split(/\s+/)
        .filter((token) => /^(dark:)?(bg|border)-/.test(token))
        .sort();
    const WANT = ['bg-surface-muted', 'border-line', 'border-t', 'dark:bg-btn-secondary-hover', 'dark:border-line-strong'];
    expect(colours()).toEqual(WANT);
    fireEvent.click(collectionBar());
    await waitFor(() => expect(collectionBar()).toHaveAttribute('aria-expanded', 'true'));
    expect(colours()).toEqual(WANT);
    // The words and the chevron keep the primary ink (7.35 on the dark bar, 11.94 on the light one).
    expect(collectionBar().className.split(/\s+/)).toContain('text-content-primary');
  });

  // Q2 (owner ruling 2026-11-14, "Q2-y-inline"): the bar never opens by itself; a plain visible
  // Game added line shows under + Add from BGG. The owned-games read answers whatever `rows` holds,
  // so a refresh after the add brings the new list.
  const addFromBgg = () => screen.getByRole('button', { name: /^(\+ Add from BGG|Hide Search)$/ });
  const addGameReceipt = () => screen.getByTestId('add-game-receipt');
  const settle = async () => {
    for (let i = 0; i < 3; i += 1) await act(async () => {});
  };
  async function serveRows(initial: ReturnType<typeof gamesNamed>) {
    const { userGamesAPI } = await import('@/lib/api');
    const shelf = { rows: initial };
    (userGamesAPI.getOwnedGames as Mock).mockImplementation(async () => shelf.rows);
    return shelf;
  }
  function searchAndPressAdd(query: string) {
    fireEvent.click(addFromBgg());
    fireEvent.change(screen.getByRole('textbox', { name: 'Search BoardGameGeek' }), { target: { value: query } });
    fireEvent.click(screen.getByRole('button', { name: 'Search' }));
  }

  it('Q2 (88.9-68): on a phone with eight games, adding a game that sorts last from an answer carrying its row shows Game added under + Add from BGG as plain text outside any status region, keeps the bar closed reading Show all 9 games, and the root announcer speaks Game added once', async () => {
    const { userGamesAPI, gamesAPI } = await import('@/lib/api');
    stubPhoneViewport(true);
    const shelf = await serveRows(gamesNamed(8));
    const inis = gamesNamed(9)[8];
    (gamesAPI.searchBGG as Mock).mockResolvedValue([{ bgg_id: 9009, name: 'Inis', year_published: 2009 }]);
    (gamesAPI.importFromBGG as Mock).mockResolvedValue({ id: inis.id });
    (userGamesAPI.addOwnedGame as Mock).mockImplementation(async () => {
      shelf.rows = gamesNamed(9);
      return { message: 'Game added to your collection', game: inis };
    });
    renderProfile();
    await screen.findByRole('button', { name: 'Remove Azul' });
    await waitFor(() => expect(reachableRemoves()).toHaveLength(3));

    // The line: a paragraph directly after the header row that holds + Add from BGG, mounted empty,
    // with its 16px always reserved in place of the header row's old bottom margin.
    const receipt = addGameReceipt();
    expect(receipt.tagName).toBe('P');
    expect(receipt.textContent).toBe('');
    expect(receipt.className.split(/\s+/)).toEqual(
      expect.arrayContaining(['min-h-4', 'text-xs', 'text-content-status-success', 'sm:text-right'])
    );
    // W41 (88.9-52): 4px of air under the button and 12px above the import box (the line touched both).
    expect(receipt.className.split(/\s+/)).toEqual(expect.arrayContaining(['mt-1', 'mb-3']));
    const headerRow = receipt.previousElementSibling as HTMLElement;
    expect(headerRow).toContainElement(addFromBgg());
    expect(headerRow.className.split(/\s+/)).not.toContain('mb-4');

    searchAndPressAdd('inis');
    fireEvent.click(await screen.findByRole('button', { name: /^Add to Collection(, adding)?$/ }));

    await waitFor(() => expect(receipt.textContent).toBe('Game added'));
    expect(addGameReceipt()).toBe(receipt);
    // Plain text: no role, not live, not hidden, and inside no status region.
    expect(receipt).not.toHaveAttribute('role');
    expect(receipt).not.toHaveAttribute('aria-live');
    expect(receipt).not.toHaveAttribute('aria-hidden');
    expect(receipt.closest('[role="status"]')).toBeNull();
    expect(receipt.closest('[aria-live]')).toBeNull();
    expect(receipt.closest('[aria-hidden="true"]')).toBeNull();
    // The bar stays closed and counts the new game; the new game is behind it.
    expect(collectionBar()).toHaveAttribute('aria-expanded', 'false');
    expect(collectionBar()).toHaveAccessibleName('Show all 9 games');
    expect(screen.getByRole('heading', { level: 2, name: 'My Game Collection (9)' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Remove Inis' })).toBeNull();
    expect(reachableRemoves()).toHaveLength(3);
    // Spoken once, by the root announcer; no toast of any kind.
    expect(vi.mocked(announceStatus)).toHaveBeenCalledTimes(1);
    expect(vi.mocked(announceStatus)).toHaveBeenCalledWith('Game added');
    expect(toastMock()).not.toHaveBeenCalled();
    expect(toastMock().success).not.toHaveBeenCalled();
  });

  it('Q2 (88.9-68): with the no-row answer the refresh brings the ninth game and the same line shows with the bar closed; the line clears after INLINE_RECEIPT_MS and at the next + Add from BGG press; a list opened at four games and cut to three by a Remove starts closed when a fourth is added back', async () => {
    const { userGamesAPI, gamesAPI } = await import('@/lib/api');
    vi.useFakeTimers();
    const advance = (ms: number) => act(() => { vi.advanceTimersByTime(ms); });
    stubPhoneViewport(true);
    const shelf = await serveRows(gamesNamed(8));
    const jaipur = { id: 'shelf-10', name: 'Jaipur', year_published: 2010, image_url: null };
    (gamesAPI.importFromBGG as Mock).mockResolvedValue({ id: 'game-imported' });
    // The harness default answer: no `game` row, so only the refresh can bring the new game.
    (userGamesAPI.addOwnedGame as Mock).mockImplementation(async () => {
      shelf.rows = shelf.rows.length === 8 ? gamesNamed(9) : [...gamesNamed(9), jaipur];
      return {};
    });
    const view = renderProfile();
    await settle();
    expect(reachableRemoves()).toHaveLength(3);
    const receipt = addGameReceipt();

    // The ninth game arrives with the refresh: the same line, the bar closed.
    (gamesAPI.searchBGG as Mock).mockResolvedValue([{ bgg_id: 9009, name: 'Inis', year_published: 2009 }]);
    searchAndPressAdd('inis');
    await settle();
    fireEvent.click(screen.getByRole('button', { name: /^Add to Collection(, adding)?$/ }));
    await settle();
    expect(receipt.textContent).toBe('Game added');
    expect(collectionBar()).toHaveAttribute('aria-expanded', 'false');
    expect(collectionBar()).toHaveAccessibleName('Show all 9 games');
    expect(screen.queryByRole('button', { name: 'Remove Inis' })).toBeNull();

    // The next press of + Add from BGG clears it early.
    fireEvent.click(addFromBgg());
    expect(receipt.textContent).toBe('');
    fireEvent.click(addFromBgg()); // Hide Search
    // AMENDED Phase 88.9-52 (A-59): the receipt hook holds a new line until the text has been empty
    // for the region dwell. A person cannot search and add inside that dwell; the fake clock is
    // moved past it here so the second line is read where it would really show.
    advance(REGION_EMPTY_DWELL_MS);

    // A second add: the line shows again and clears by itself after INLINE_RECEIPT_MS.
    (gamesAPI.searchBGG as Mock).mockResolvedValue([{ bgg_id: 9010, name: 'Jaipur', year_published: 2010 }]);
    searchAndPressAdd('jaipur');
    await settle();
    fireEvent.click(screen.getByRole('button', { name: /^Add to Collection(, adding)?$/ }));
    await settle();
    expect(receipt.textContent).toBe('Game added');
    expect(collectionBar()).toHaveAccessibleName('Show all 10 games');
    advance(INLINE_RECEIPT_MS - 1);
    expect(receipt.textContent).toBe('Game added');
    advance(1);
    expect(receipt.textContent).toBe('');
    view.unmount();

    // Four games, opened, cut to three by a Remove (no bar), then a fourth added back: closed.
    shelf.rows = gamesNamed(4);
    (userGamesAPI.removeOwnedGame as Mock).mockImplementation(async () => {
      shelf.rows = gamesNamed(3);
      return {};
    });
    (userGamesAPI.addOwnedGame as Mock).mockImplementation(async () => {
      shelf.rows = gamesNamed(4);
      return {};
    });
    renderProfile();
    await settle();
    expect(collectionBar()).toHaveAccessibleName('Show all 4 games');
    fireEvent.click(collectionBar());
    await settle();
    expect(collectionBar()).toHaveAttribute('aria-expanded', 'true');
    expect(reachableRemoves()).toHaveLength(4);
    const x = screen.getByRole('button', { name: 'Remove Dominion' });
    fireEvent.click(x);
    advance(CONFIRM_DELAY_MS);
    fireEvent.click(x);
    await settle();
    expect(userGamesAPI.removeOwnedGame).toHaveBeenCalledTimes(1);
    expect(reachableRemoves()).toHaveLength(3);
    expect(screen.queryByRole('button', { name: /^(Show all \d+ games|Show fewer)$/ })).toBeNull();

    (gamesAPI.searchBGG as Mock).mockResolvedValue([{ bgg_id: 9004, name: 'Dominion', year_published: 2004 }]);
    searchAndPressAdd('dominion');
    await settle();
    fireEvent.click(screen.getByRole('button', { name: /^Add to Collection(, adding)?$/ }));
    await settle();
    expect(collectionBar()).toHaveAttribute('aria-expanded', 'false');
    expect(collectionBar()).toHaveAccessibleName('Show all 4 games');
    expect(reachableRemoves()).toHaveLength(3);
    expect(addGameReceipt().textContent).toBe('Game added');
  });
});

// 88.9-68 Task 2 (X53, X36a, X36b). X53: the collection x is a 44px button holding one small
// bordered box with the dialog's X icon, and the armed width is reserved on a slot AROUND the
// button. X36a: a committing collection Remove and a committing schedule or override Delete show
// their flight like the Friends Remove (aria-disabled, the busy name, the delayed house spinner).
// X36b: the phone Remove is the shared gated two-tap. An armed control is found by aria-pressed
// and a refused tap by "nothing was sent", never by the countdown's words. Pure fake timers: the
// 200 ms appear and the 3 s wait are stepped exactly, so nothing here races the real clock.
describe('small x box, busy removes, phone Remove on the shared gate (88.9-68: X53, X36a, X36b)', () => {
  type Mock = ReturnType<typeof vi.fn>;
  const VALID = '+1 415 555 2671';
  const BANNER = 'SMS disabled — add a phone number to re-enable.';
  const REMOVED_USER = { sms_enabled: true, phone: null, phone_verified: false, notification_preferences: DEFAULT_PREFS };
  const OVERRIDE = {
    id: 'override-1',
    type: 'specific_override',
    is_available: true,
    pattern_data: { date: '2026-11-03', startTime: '18:00', endTime: '22:00' },
  };

  function deferred<T = unknown>() {
    let resolve: (value: T) => void = () => {};
    const promise = new Promise<T>((r) => { resolve = r; });
    return { promise, resolve };
  }
  const spinnersIn = (el: Element) => el.querySelectorAll('[data-slot="spinner"]');
  const advance = (ms: number) => act(() => { vi.advanceTimersByTime(ms); });
  const flush = () => act(async () => {});
  const statusTexts = () => screen.getAllByRole('status').map((node) => node.textContent ?? '');

  // The spinner is absent for the first SPINNER_DELAY_MS of a flight and present from then on.
  function expectSpinnerAppearsAfterTheDelay(control: Element) {
    expect(spinnersIn(control)).toHaveLength(0);
    advance(SPINNER_DELAY_MS - 1);
    expect(spinnersIn(control)).toHaveLength(0);
    advance(1);
    expect(spinnersIn(control)).toHaveLength(1);
  }

  // AMENDED Phase 89.6-27 (S4w-raw), owner pick S4w = S4-c (2026-11-23): I'll stay with S4-c then.
  // Once the spinner shows, a busy host holds its resting box: its children stay in place but are
  // not drawn, and the one spinner is centred over them through Button's exported classes. The
  // lead and trail placements these tests used to assert (W38) are retired.
  function expectHeldSpinner(control: Element) {
    const hostTokens = (control.getAttribute('class') ?? '').split(/\s+/);
    for (const token of BUSY_HELD_CLASSES.split(' ')) expect(hostTokens, `the busy host carries ${token}`).toContain(token);
    const spinners = spinnersIn(control);
    expect(spinners).toHaveLength(1);
    const spinnerTokens = (spinners[0].getAttribute('class') ?? '').split(/\s+/);
    for (const token of BUSY_SPINNER_CLASSES.split(' ')) expect(spinnerTokens, `the spinner carries ${token}`).toContain(token);
    for (const token of ['mr-2', 'ml-2']) expect(spinnerTokens, `the spinner no longer carries ${token}`).not.toContain(token);
  }

  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(async () => {
    vi.useRealTimers();
    const { userGamesAPI, availabilityAPI, usersAPI } = await import('@/lib/api');
    (userGamesAPI.getOwnedGames as Mock).mockReset().mockResolvedValue([]);
    (userGamesAPI.removeOwnedGame as Mock).mockReset().mockResolvedValue({});
    (availabilityAPI.deleteAvailability as Mock).mockReset().mockResolvedValue({});
    (usersAPI.removePhone as Mock).mockReset().mockResolvedValue({});
  });

  // R4 D4 (88.9-52, owner 2026-11-18: the x becomes a Remove button; his reason: "the x works better
  // for quick removal of things, but the fact that we aren't allowing quick removal, I'm not sure if
  // the x is warranted here."). This REPLACES the X53 test (the 32px bordered x in a 44px hit area)
  // and PIX-2's anchor pins: there is no x, no box and no slot around the button any more.
  // The marker is at src/app/userProfile/page.js ("DECISION Phase 88.9-52 (R4 D4, owner 2026-11-18): the collection remove is a worded Remove button").
  it('R4 D4 (88.9-52; X53 superseded): the collection remove is a worded Remove button in the look of the other list removes, with no x, no box and no slot, on a line that lets it drop under the title', async () => {
    const { userGamesAPI } = await import('@/lib/api');
    (userGamesAPI.getOwnedGames as Mock).mockResolvedValue(OWNED_GAMES);
    renderProfile();
    const remove = await vi.waitFor(() => screen.getByRole('button', { name: 'Remove Catan' }));

    // A word, not a glyph; the name still names the action and the object (F-369).
    expect(remove.textContent).toBe('Remove');
    expect(remove.querySelector('svg')).toBeNull();
    expect(remove).toHaveAccessibleName('Remove Catan');
    // The schedule Delete's class string plus ml-auto and shrink-0 (the Friends Remove's form):
    // 44px tall, no border and no fill in any state, error-subtle on hover.
    expect(remove.className.split(/\s+/).filter(Boolean)).toEqual([
      // AMENDED Phase 89.6-27 (FL-13): relative and the 0.625rem lift, so the word meets the title's first line.
      'ml-auto', 'relative', '-top-2.5', 'inline-flex', 'min-h-11', 'shrink-0', 'items-center', 'whitespace-nowrap', 'rounded-btn', 'px-2', 'text-sm',
      'text-content-status-error', 'hover:bg-status-error-subtle', 'focus:outline-hidden', ...EDGE_RING,
    ]);
    // The page's own phone Remove is the model: every look class it carries, this one carries.
    const source = await pageSource();
    const phone = new RegExp(
      'className=\\{`-mx-2 ml-3 (inline-flex min-h-11 items-center whitespace-nowrap rounded-btn px-2 text-sm text-content-status-error hover:bg-status-error-subtle focus:outline-hidden ' +
        EDGE_RING.join(' ') +
        ')\\$\\{',
    ).exec(source);
    expect(phone, 'LOCATOR: the phone Remove class string').not.toBeNull();
    for (const cls of phone![1].split(' ')) expect(remove.className.split(/\s+/), cls).toContain(cls);
    // No slot around the button and nothing reserved at rest.
    expect(remove.closest('span.inline-grid')).toBeNull();
    expect(remove.querySelectorAll('[data-reserve]')).toHaveLength(0);

    // ROOM (the D2 form): the line may wrap, the title column asks for 8rem before it shares the
    // line, and the button keeps to the right when it drops.
    const line = remove.parentElement as HTMLElement;
    expect(line.className.split(/\s+/)).toEqual(expect.arrayContaining(['flex', 'flex-wrap', 'justify-between', 'items-start', 'gap-x-2']));
    const title = line.firstElementChild as HTMLElement;
    expect(title.className.split(/\s+/).filter(Boolean)).toEqual(['flex-[1_1_8rem]', 'min-w-0']);
    expect(within(title).getByRole('heading', { name: 'Catan' })).toBeInTheDocument();
    expect(line.children).toHaveLength(2);

    // Armed: Wait (3), then the house Tap again, spoken as the sentence the other removes use.
    fireEvent.click(remove);
    expect(remove).toHaveAccessibleName('Remove Catan, wait 3 seconds');
    expect(remove.textContent).toBe('Wait (3)');
    expect(remove.className.split(/\s+/)).toContain('font-semibold');
    advance(CONFIRM_DELAY_MS);
    expect(remove).toHaveAccessibleName('Tap again to remove');
    expect(remove.textContent).toBe('Tap again');
    expect(remove).toHaveAttribute('aria-pressed', 'true');
    // The config: the fork 7 armedLabel is gone, the hook default applies.
    const stripped = source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');
    expect(stripped).not.toMatch(/armedLabel:/);
    expect(stripped.match(/armedName: 'Tap again to remove'/g)).toHaveLength(2);
  });

  it('X36a (88.9-68): a committing collection Remove is aria-disabled, named with the removing suffix, shows the house spinner after 200 ms, and two taps send one DELETE', async () => {
    const { userGamesAPI } = await import('@/lib/api');
    (userGamesAPI.getOwnedGames as Mock).mockResolvedValue(OWNED_GAMES);
    const removal = deferred();
    (userGamesAPI.removeOwnedGame as Mock).mockImplementation(() => removal.promise);
    renderProfile();
    const x = await vi.waitFor(() => screen.getByRole('button', { name: 'Remove Catan' }));

    fireEvent.click(x);
    expect(x).toHaveAttribute('aria-pressed', 'true');
    // A tap while it counts down sends nothing.
    fireEvent.click(x);
    expect(userGamesAPI.removeOwnedGame).not.toHaveBeenCalled();
    advance(CONFIRM_DELAY_MS);
    fireEvent.click(x);
    await flush();
    expect(userGamesAPI.removeOwnedGame).toHaveBeenCalledTimes(1);
    expect(userGamesAPI.removeOwnedGame).toHaveBeenCalledWith(SELF_UUID, 'game-catan');

    // In flight: no longer armed, aria-disabled, named with the suffix, the word Remove showing
    // (AMENDED Phase 88.9-52 R4 D4: a word now, where the X icon was).
    expect(x).not.toHaveAttribute('aria-pressed');
    expect(x).toHaveAttribute('aria-disabled', 'true');
    expect(x).toHaveAttribute('aria-label', 'Remove Catan, removing');
    expect(x.textContent).toBe('Remove');
    expectSpinnerAppearsAfterTheDelay(x);
    // W38 (88.9-52): the spinner LEADS the word, so the right-anchored word holds its place while the
    // button grows left. AMENDED Phase 88.9-52 (R4 D4): the bordered box and PIX-2's anchor classes
    // went with the x; the button keeps its resting class string while busy.
    const busyClasses = x.className.split(/\s+/);
    expect(busyClasses).toContain('ml-auto');
    expect(busyClasses).not.toContain('font-semibold');
    // AMENDED Phase 89.6-27 (S4w-raw): the held look, not the leading spinner (see expectHeldSpinner).
    expectHeldSpinner(x);
    expect(x.textContent).toBe('Remove');
    // The other card's x is untouched.
    const other = screen.getByRole('button', { name: 'Remove Brass' });
    expect(other).not.toHaveAttribute('aria-disabled');
    expect(spinnersIn(other)).toHaveLength(0);

    // Further taps send nothing and arm nothing.
    fireEvent.click(x);
    fireEvent.click(x);
    expect(userGamesAPI.removeOwnedGame).toHaveBeenCalledTimes(1);
    expect(x).not.toHaveAttribute('aria-pressed');

    // The refresh after the removal answers without the removed game.
    (userGamesAPI.getOwnedGames as Mock).mockResolvedValue([OWNED_GAMES[1]]);
    await act(async () => { removal.resolve({}); });
    await vi.waitFor(() => expect(screen.queryByRole('button', { name: /^Remove Catan/ })).toBeNull());
    expect(userGamesAPI.removeOwnedGame).toHaveBeenCalledTimes(1);
  });

  it('X36a (88.9-68): a committing schedule Delete is aria-disabled, named with the deleting suffix, shows the house spinner after 200 ms, and two taps send one DELETE', async () => {
    const { availabilityAPI } = await import('@/lib/api');
    h.patterns = [...PATTERNS, OVERRIDE];
    const first = deferred();
    (availabilityAPI.deleteAvailability as Mock).mockImplementation(() => first.promise);
    renderProfile();
    const del = await vi.waitFor(() => screen.getByRole('button', { name: 'Delete Monday schedule' }));

    fireEvent.click(del);
    expect(del).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(del);
    expect(availabilityAPI.deleteAvailability).not.toHaveBeenCalled();
    advance(CONFIRM_DELAY_MS);
    fireEvent.click(del);
    await flush();
    expect(availabilityAPI.deleteAvailability).toHaveBeenCalledTimes(1);
    expect(availabilityAPI.deleteAvailability).toHaveBeenCalledWith('pattern-mon');

    expect(del).not.toHaveAttribute('aria-pressed');
    expect(del).toHaveAttribute('aria-disabled', 'true');
    expect(del).toHaveAttribute('aria-label', 'Delete Monday schedule, deleting');
    expect(del).toHaveTextContent('Delete');
    expectSpinnerAppearsAfterTheDelay(del);
    // AMENDED Phase 89.6-27 (S4w-raw): the held look, not the leading spinner (see expectHeldSpinner).
    expectHeldSpinner(del);
    expect(del).toHaveTextContent('Delete');
    const tuesday = screen.getByRole('button', { name: 'Delete Tuesday schedule' });
    expect(tuesday).not.toHaveAttribute('aria-disabled');
    expect(spinnersIn(tuesday)).toHaveLength(0);

    fireEvent.click(del);
    fireEvent.click(del);
    expect(availabilityAPI.deleteAvailability).toHaveBeenCalledTimes(1);

    await act(async () => { first.resolve({}); });
    // The harness keeps the row (its query answers the same rows), so the same node settles.
    await vi.waitFor(() => expect(del).not.toHaveAttribute('aria-disabled'));
    expect(del).toHaveAttribute('aria-label', 'Delete Monday schedule');

    // The override Delete is the same gate with the same suffix.
    const second = deferred();
    (availabilityAPI.deleteAvailability as Mock).mockImplementation(() => second.promise);
    fireEvent.mouseDown(screen.getByRole('tab', { name: 'Specific Dates' }), { button: 0 });
    const overrideDelete = await vi.waitFor(() => screen.getByRole('button', { name: /^Delete .+ override$/ }));
    const overrideName = overrideDelete.getAttribute('aria-label');
    fireEvent.click(overrideDelete);
    expect(overrideDelete).toHaveAttribute('aria-pressed', 'true');
    advance(CONFIRM_DELAY_MS);
    fireEvent.click(overrideDelete);
    await flush();
    expect(availabilityAPI.deleteAvailability).toHaveBeenCalledTimes(2);
    expect(availabilityAPI.deleteAvailability).toHaveBeenLastCalledWith('override-1');
    expect(overrideDelete).toHaveAttribute('aria-disabled', 'true');
    expect(overrideDelete).toHaveAttribute('aria-label', `${overrideName}, deleting`);
    expectSpinnerAppearsAfterTheDelay(overrideDelete);
    expectHeldSpinner(overrideDelete);
    await act(async () => { second.resolve({}); });
    await vi.waitFor(() => expect(overrideDelete).not.toHaveAttribute('aria-disabled'));
  });

  it('X36b (88.9-68): the phone Remove is the shared gated two-tap: a tap while it counts down sends nothing, the live label is Tap again (named Tap again to remove), two live taps send one removePhone, and while it runs it is aria-disabled, named Remove, removing, with the house spinner', async () => {
    const { usersAPI } = await import('@/lib/api');
    const removal = deferred();
    (usersAPI.removePhone as Mock).mockImplementation(() => removal.promise);
    renderProfile({ sms_enabled: true, phone: VALID, phone_verified: true });
    // Found by its place: the last button in the Phone verified row.
    const row = (await vi.waitFor(() => screen.getByText('Phone verified'))).parentElement as HTMLElement;
    const remove = within(row).getAllByRole('button').at(-1) as HTMLElement;
    expect(remove).toHaveTextContent('Remove');
    expect(remove).not.toHaveAttribute('aria-label');
    expect(remove).not.toHaveAttribute('aria-pressed');
    expect(remove.className.split(/\s+/)).not.toContain('btn');
    expect(remove.className.split(/\s+/)).not.toContain('font-semibold');

    // First tap: armed and gated; nothing is said yet (the instruction would be false).
    fireEvent.click(remove);
    expect(remove).toHaveAttribute('aria-pressed', 'true');
    expect(remove).toHaveAttribute('aria-disabled', 'true');
    expect(remove.className.split(/\s+/)).toContain('font-semibold');
    expect(statusTexts().filter((text) => text.startsWith('Press again'))).toEqual([]);
    // A tap while it counts down sends nothing.
    fireEvent.click(remove);
    expect(usersAPI.removePhone).not.toHaveBeenCalled();
    advance(CONFIRM_DELAY_MS - 1);
    expect(remove).toHaveAttribute('aria-disabled', 'true');
    expect(statusTexts().filter((text) => text.startsWith('Press again'))).toEqual([]);

    // Live: the short words (R13, 88.9-52), named by the shipped sentence, and the gate's region says what to do, once.
    advance(1);
    expect(remove).toHaveTextContent(/^Tap again$/);
    expect(remove).toHaveAccessibleName('Tap again to remove');
    expect(remove).toHaveAttribute('aria-pressed', 'true');
    expect(remove).not.toHaveAttribute('aria-disabled');
    expect(statusTexts().filter((text) => text.startsWith('Press again'))).toEqual([
      'Press again to confirm: Remove your phone number',
    ]);

    // Second live tap commits: one removePhone.
    fireEvent.click(remove);
    await flush();
    expect(usersAPI.removePhone).toHaveBeenCalledTimes(1);
    expect(usersAPI.removePhone).toHaveBeenCalledWith(SELF_UUID);
    expect(remove).not.toHaveAttribute('aria-pressed');
    expect(remove).toHaveAttribute('aria-disabled', 'true');
    expect(remove).toHaveAttribute('aria-label', 'Remove, removing');
    expect(remove).toHaveTextContent('Remove');
    expect(remove).not.toHaveTextContent('Tap again');
    expectSpinnerAppearsAfterTheDelay(remove);
    // W38 (88.9-52): this control is LEFT-anchored, so its spinner trails the word (a leading one
    // would push the word 24px right); the right-anchored Delete and x lead with theirs.
    // AMENDED Phase 89.6-27 (S4w-raw): the held look, not the trailing spinner (see expectHeldSpinner).
    expectHeldSpinner(remove);

    // Taps while it runs send nothing and arm nothing.
    fireEvent.click(remove);
    fireEvent.click(remove);
    expect(usersAPI.removePhone).toHaveBeenCalledTimes(1);
    expect(remove).not.toHaveAttribute('aria-pressed');

    await act(async () => { removal.resolve(REMOVED_USER); });
    await vi.waitFor(() => expect(screen.getByText(BANNER)).toBeInTheDocument());
    expect(usersAPI.removePhone).toHaveBeenCalledTimes(1);
  });
});

// 88.9-68 Task 4 (X58, X33b). X58: a search with no results says so in a visible polite line under
// the search row (the toast is gone), and the search panel has a title and the import box's corners.
// X33b: the timezone picker shows Saved beside it once the save has landed. The provider is mocked
// in this file, so its save result is whatever `h.setTimezone` resolves.
describe('phone layout of the availability panels and the inline two-tap controls (88.9-52: W37, W38, W39, W43)', () => {
  it('W43 (88.9-52): + Add Schedule and + Add Override never wrap inside their buttons: each header stacks on a phone and the button keeps one line', async () => {
    renderProfile();
    const check = (toggle: HTMLElement) => {
      const classes = toggle.className.split(/\s+/);
      expect(classes).toEqual(expect.arrayContaining(['whitespace-nowrap', 'self-start', 'sm:self-auto']));
      const header = toggle.parentElement as HTMLElement;
      expect(header.className.split(/\s+/)).toEqual(
        expect.arrayContaining(['flex', 'flex-col', 'gap-3', 'sm:flex-row', 'sm:items-center', 'sm:justify-between'])
      );
      // The phone layout is the base: no unprefixed row alignment left behind.
      expect(header.className.split(/\s+/)).not.toContain('justify-between');
      expect(header.className.split(/\s+/)).not.toContain('items-center');
    };
    check(await screen.findByRole('button', { name: '+ Add Schedule' }));
    fireEvent.mouseDown(screen.getByRole('tab', { name: 'Specific Dates' }), { button: 0 });
    check(await screen.findByRole('button', { name: '+ Add Override' }));
  });

  it('W37 (88.9-52): a schedule row is a two-line grid on a phone, hours on the first line at full width and Delete beside the dates on the second, so arming Delete neither squeezes the hours nor grows the row; R17: no padding under the control line on a phone (82px)', async () => {
    const before = h.patterns;
    h.patterns = [
      ...PATTERNS,
      { id: 'override-w37', type: 'specific_override', is_available: true, pattern_data: { date: '2026-11-03', startTime: '18:00', endTime: '22:00' } },
    ];
    try {
      renderProfile();
      const check = (del: HTMLElement) => {
        const row = del.parentElement as HTMLElement;
        expect(row.className.split(/\s+/)).toEqual(
          expect.arrayContaining(['grid', 'grid-cols-[minmax(0,1fr)_auto]', 'items-center', 'gap-x-2'])
        );
        expect(row.className.split(/\s+/)).not.toContain('flex');
        // R17 (88.9-52, owner pick A, 2026-11-17): a phone row is 82px, not 94: 12px on top and at
        // the sides and NONE under the 44px control line (1 + 12 + 24 + 44 + 0 + 1). From sm the
        // bottom padding is back (the 70px one-line row is unchanged). Exact padding set, so a
        // returned all-round p-3 goes red here.
        expect(row.className.split(/\s+/).filter((token) => /^(sm:)?p[xytblr]?-/.test(token)).sort()).toEqual(
          ['pb-0', 'pt-3', 'px-edge-card', 'sm:pb-3']
        );
        // Three cells, in reading order: the hours, the dates, the control.
        expect(Array.from(row.children).map((child) => child.tagName)).toEqual(['P', 'P', 'BUTTON']);
        const [hours, dates] = Array.from(row.children) as HTMLElement[];
        // Phone base: the hours span both columns. From sm they take column one of row one again.
        expect(hours.className.split(/\s+/)).toEqual(
          expect.arrayContaining(['col-span-2', 'sm:col-span-1', 'sm:col-start-1', 'sm:row-start-1'])
        );
        expect(dates.className.split(/\s+/)).toEqual(expect.arrayContaining(['sm:col-start-1', 'sm:row-start-2']));
        expect(del.className.split(/\s+/)).toEqual(
          expect.arrayContaining(['justify-self-end', 'sm:col-start-2', 'sm:row-start-1', 'sm:row-span-2', 'min-h-11'])
        );
        // The label is right-anchored in its reserve, so Wait (3) ends where Delete ended.
        expect((del.querySelector('span.inline-grid') as HTMLElement).className.split(/\s+/)).toContain('justify-items-end');
      };
      check(await screen.findByRole('button', { name: 'Delete Monday schedule' }));
      fireEvent.mouseDown(screen.getByRole('tab', { name: 'Specific Dates' }), { button: 0 });
      check(await screen.findByRole('button', { name: /^Delete .+ override$/ }));
    } finally {
      h.patterns = before;
    }
  });

  it('R4-A2 (88.9-52): an override stored as 2026-11-27 reads Nov 27, and a schedule from 2026-01-01 to 2026-12-31 reads Jan 1 - Dec 31, with the browser in Pacific', async () => {
    // The round-3 capture: the override row read Nov 26, a day early. A date-only string is a
    // calendar day; new Date() read it as UTC midnight and the browser's zone moved it back. The
    // test sets the process zone itself, so it is red on the old code on any host (CI is UTC).
    // The year is optional in each pattern so the test still holds after 2026.
    const before = h.patterns;
    const hostTz = process.env.TZ;
    process.env.TZ = 'America/Los_Angeles';
    h.patterns = [
      PATTERNS[0],
      { id: 'override-a2', type: 'specific_override', is_available: true, pattern_data: { date: '2026-11-27', startTime: '18:00', endTime: '22:00' } },
    ];
    try {
      renderProfile();
      const scheduleDelete = await screen.findByRole('button', { name: 'Delete Monday schedule' });
      const dates = (scheduleDelete.parentElement as HTMLElement).children[1] as HTMLElement;
      expect(dates.textContent).toMatch(/^Jan 1(, 2026)? - Dec 31(, 2026)?$/);
      fireEvent.mouseDown(screen.getByRole('tab', { name: 'Specific Dates' }), { button: 0 });
      const overrideDelete = await screen.findByRole('button', { name: /^Delete Nov 27(, 2026)? override$/ });
      const line = (overrideDelete.parentElement as HTMLElement).children[0] as HTMLElement;
      expect(line.textContent).toMatch(/^Nov 27(, 2026)?: 6:00 PM - 10:00 PM$/);
    } finally {
      h.patterns = before;
      if (hostTz === undefined) delete process.env.TZ;
      else process.env.TZ = hostTz;
    }
  });

  it('W39 (88.9-52): on a phone Phone verified takes the first line, Change number and Remove share the second, and the Remove label is left-anchored in its reserve', async () => {
    renderProfile({ sms_enabled: true, phone: '+1 415 555 2671', phone_verified: true });
    const verified = await screen.findByText('Phone verified');
    const row = verified.parentElement as HTMLElement;
    expect(row.className.split(/\s+/)).toEqual(expect.arrayContaining(['flex', 'flex-wrap', 'items-center', 'gap-2']));
    // The status words fill the first line beside the 20px tick (40px left for it and the gap), so
    // nothing else fits there; from sm they are their own width again and the row is one line.
    expect(verified.className.split(/\s+/)).toEqual(
      expect.arrayContaining(['basis-[calc(100%-2.5rem)]', 'sm:basis-auto'])
    );
    const [change, remove] = within(row).getAllByRole('button');
    expect(change).toHaveTextContent('Change number');
    // On the second line Change number starts at the row's left edge: no base left margin.
    expect(change.className.split(/\s+/)).toContain('sm:ml-2');
    expect(change.className.split(/\s+/)).not.toContain('ml-2');
    expect(remove).toHaveTextContent('Remove');
    expect((remove.querySelector('span.inline-grid') as HTMLElement).className.split(/\s+/)).toContain('justify-items-start');
  });

  // W38 completion (88.9-52, owner: every inline two-tap control takes ONE look). The phone Remove
  // wears the schedule Delete's look: no underline, the error-subtle hover fill, one line, the house
  // ring with no offset. Only its place (-mx-2 ml-3) is its own. Armed adds the 600 weight and
  // nothing else. Exact class sets, so a class added to one arm only goes red here.
  it('W38 (88.9-52): the phone Remove wears the schedule Delete look at rest and armed; only its position classes are its own', async () => {
    const DELETE_LOOK = [
      'inline-flex', 'min-h-11', 'items-center', 'whitespace-nowrap', 'rounded-btn', 'px-2', 'text-sm',
      'text-content-status-error', 'hover:bg-status-error-subtle',
      'focus:outline-hidden', ...EDGE_RING,
    ];
    const PLACE = ['-mx-2', 'ml-3'];
    const sorted = (list: string[]) => [...list].sort();
    renderProfile({ sms_enabled: true, phone: '+1 415 555 2671', phone_verified: true });
    const row = (await vi.waitFor(() => screen.getByText('Phone verified'))).parentElement as HTMLElement;
    const remove = within(row).getAllByRole('button').at(-1) as HTMLElement;
    expect(remove).toHaveTextContent('Remove');
    const classes = () => remove.className.split(/\s+/).filter(Boolean);
    expect(sorted(classes())).toEqual(sorted([...DELETE_LOOK, ...PLACE]));

    // First tap arms it: the same set plus the 600 weight.
    fireEvent.click(remove);
    expect(remove).toHaveAttribute('aria-pressed', 'true');
    expect(sorted(classes())).toEqual(sorted([...DELETE_LOOK, ...PLACE, 'font-semibold']));
  });
});

describe('search no-results line and timezone Saved caption (88.9-68: X58, X33b)', () => {
  type Mock = ReturnType<typeof vi.fn>;
  const SENTENCE = 'No games found. Try a different search term.';

  function deferred<T = unknown>() {
    let resolve: (value: T) => void = () => {};
    const promise = new Promise<T>((r) => { resolve = r; });
    return { promise, resolve };
  }
  const flush = () => act(async () => {});
  const advance = (ms: number) => act(() => { vi.advanceTimersByTime(ms); });

  afterEach(async () => {
    vi.useRealTimers();
    h.setTimezone.mockReset();
    const { gamesAPI } = await import('@/lib/api');
    (gamesAPI.searchBGG as Mock).mockReset().mockResolvedValue([]);
  });

  it("X58 (88.9-68): a search with no results writes No games found. Try a different search term. into a polite line under the search box, never a toast; a new search empties it first and keeps it empty at least REGION_EMPTY_DWELL_MS; the search panel carries its title and the import box's corners", async () => {
    vi.useFakeTimers();
    const { gamesAPI } = await import('@/lib/api');
    (gamesAPI.searchBGG as Mock).mockResolvedValue([]);
    renderProfile();
    await flush();

    fireEvent.click(screen.getByRole('button', { name: '+ Add from BGG' }));
    const field = screen.getByRole('textbox', { name: 'Search BoardGameGeek' });
    const search = screen.getByRole('button', { name: 'Search' });

    // The line is mounted EMPTY with the panel: polite, hidden from sight while it says nothing.
    const line = screen.getByTestId('bgg-no-results');
    expect(line.textContent).toBe('');
    expect(line).toHaveAttribute('role', 'status');
    expect(line).toHaveAttribute('aria-live', 'polite');
    expect(line.classList).toContain('sr-only');

    // The panel: its title, the import box's corners, and no gap under the search row.
    const panel = line.parentElement as HTMLElement;
    expect(panel).toContainElement(field);
    expect(within(panel).getByRole('heading', { level: 3, name: 'Search BoardGameGeek' })).toBeInTheDocument();
    const importBox = screen.getByRole('heading', { level: 3, name: 'Import Your Entire BGG Collection' }).parentElement as HTMLElement;
    const corner = (el: HTMLElement) => el.className.split(/\s+/).filter((token) => token.startsWith('rounded'));
    expect(corner(panel)).toEqual(['rounded-lg']);
    expect(corner(panel)).toEqual(corner(importBox));
    expect(line.previousElementSibling).toContainElement(field);
    expect((line.previousElementSibling as HTMLElement).className.split(/\s+/).filter((token) => token.startsWith('mb-'))).toEqual([]);

    // A search that finds nothing: the sentence in the line, in muted small type, and no toast.
    fireEvent.change(field, { target: { value: 'nothing' } });
    fireEvent.click(search);
    await flush();
    advance(REGION_EMPTY_DWELL_MS);
    expect(line.textContent).toBe(SENTENCE);
    expect(screen.getByTestId('bgg-no-results')).toBe(line);
    expect(line.classList).not.toContain('sr-only');
    expect(line.className.split(/\s+/)).toEqual(expect.arrayContaining(['mt-3', 'text-sm', 'text-content-muted']));
    expect(toastMock()).not.toHaveBeenCalled();
    expect(toastMock().error).not.toHaveBeenCalled();
    // The found-count region stays empty on zero, so the outcome is announced once.
    expect(screen.queryByText(/^Found \d+ games?\.$/)).toBeNull();

    // The same search again, answered at once: the line empties at the press, is still empty one
    // millisecond before the dwell ends, and holds the sentence when it ends.
    fireEvent.click(search);
    expect(line.textContent).toBe('');
    await flush();
    expect(gamesAPI.searchBGG).toHaveBeenCalledTimes(2);
    advance(REGION_EMPTY_DWELL_MS - 1);
    expect(line.textContent).toBe('');
    advance(1);
    expect(line.textContent).toBe(SENTENCE);
    expect(toastMock()).not.toHaveBeenCalled();

    // A-48 (88.9-52): typing a new term takes the sentence away at the first character (it used
    // to stay under the box, beside a term it was not about, until the next Search press).
    fireEvent.change(field, { target: { value: 'nothing e' } });
    expect(line.textContent).toBe('');
    expect(line.classList).toContain('sr-only');
    // The next search puts it back, so the reopen check below still starts from a shown line.
    fireEvent.click(search);
    await flush();
    advance(REGION_EMPTY_DWELL_MS);
    expect(line.textContent).toBe(SENTENCE);

    // Hiding the search and opening it again starts from an empty line.
    fireEvent.click(screen.getByRole('button', { name: 'Hide Search' }));
    fireEvent.click(screen.getByRole('button', { name: '+ Add from BGG' }));
    expect(screen.getByTestId('bgg-no-results').textContent).toBe('');
  });

  it("X33b (88.9-68): picking a timezone shows Saved beside the picker in success ink once the save lands, from a polite region mounted empty; a failed save shows nothing; reopening the picker clears it; the list closes at the pick, before the save lands; of two overlapping picks only the later one's landed save shows Saved", async () => {
    renderProfile();
    const field = await screen.findByRole('combobox', { name: 'Timezone' });
    // Open the picker, narrow it to one zone and press that option.
    const pickZone = (zone: string) => {
      fireEvent.click(field);
      fireEvent.change(field, { target: { value: zone } });
      fireEvent.click(within(screen.getByRole('listbox')).getAllByRole('option')[0]);
    };

    // The caption's region: mounted empty, polite, in the success ink at the caption size.
    const receipt = screen.getByTestId('timezone-receipt');
    expect(receipt.textContent).toBe('');
    expect(receipt).toHaveAttribute('role', 'status');
    expect(receipt).toHaveAttribute('aria-live', 'polite');
    expect(receipt.classList).toContain('sr-only');
    expect(receipt.className.split(/\s+/)).toEqual(expect.arrayContaining(['text-xs', 'text-content-status-success']));

    // The list closes at the pick, before the save lands; Saved shows once it has landed.
    const save = deferred<boolean>();
    h.setTimezone.mockReturnValueOnce(save.promise);
    pickZone('America/Chicago');
    expect(h.setTimezone).toHaveBeenCalledWith('America/Chicago', { onSaveFailed: expect.any(Function) });
    expect(screen.queryByRole('listbox')).toBeNull();
    expect(receipt.textContent).toBe('');
    await act(async () => { save.resolve(true); });
    await waitFor(() => expect(receipt.textContent).toBe('Saved'));
    expect(screen.getByTestId('timezone-receipt')).toBe(receipt);
    expect(receipt.classList).not.toContain('sr-only');
    // The region is the caption's only speaker: no toast, nothing through the root announcer.
    expect(toastMock().success).not.toHaveBeenCalled();
    expect(vi.mocked(announceStatus)).not.toHaveBeenCalled();

    // Reopening the picker clears it.
    fireEvent.click(field);
    expect(screen.getByRole('listbox')).toBeInTheDocument();
    expect(receipt.textContent).toBe('');

    // A failed save shows nothing.
    h.setTimezone.mockResolvedValueOnce(false);
    fireEvent.change(field, { target: { value: 'America/Denver' } });
    fireEvent.click(within(screen.getByRole('listbox')).getAllByRole('option')[0]);
    await flush();
    await flush();
    expect(h.setTimezone).toHaveBeenLastCalledWith('America/Denver', { onSaveFailed: expect.any(Function) });
    expect(receipt.textContent).toBe('');

    // Two overlapping picks, the later one FAILS: the earlier one landing shows nothing, and
    // neither does the later one's failure.
    let earlier = deferred<boolean>();
    let later = deferred<boolean>();
    h.setTimezone.mockReturnValueOnce(earlier.promise).mockReturnValueOnce(later.promise);
    pickZone('Asia/Tokyo');
    pickZone('Europe/Berlin');
    await act(async () => { earlier.resolve(true); });
    await flush();
    expect(receipt.textContent).toBe('');
    await act(async () => { later.resolve(false); });
    await flush();
    expect(receipt.textContent).toBe('');

    // Two overlapping picks, the later one LANDS: Saved shows once, only after the later one.
    earlier = deferred<boolean>();
    later = deferred<boolean>();
    h.setTimezone.mockReturnValueOnce(earlier.promise).mockReturnValueOnce(later.promise);
    pickZone('Asia/Tokyo');
    pickZone('Europe/Berlin');
    await act(async () => { earlier.resolve(true); });
    await flush();
    expect(receipt.textContent).toBe('');
    await act(async () => { later.resolve(true); });
    await waitFor(() => expect(receipt.textContent).toBe('Saved'));
    expect(h.setTimezone).toHaveBeenLastCalledWith('Europe/Berlin', { onSaveFailed: expect.any(Function) });
  });

  // T1 (88.9-52, owner pick Field, 2026-11-17). The provider is mocked here: a failed save is the
  // mock calling the onSaveFailed it was handed (what the real provider does, pinned in
  // src/app/components/TimezoneProvider.identity.test.tsx) and resolving false.
  it('T1 (88.9-52): a failed timezone save shows its line under the Timezone field as an alert in the error ink, with no toast; the line stays while the picker is reopened, clears at the next pick, never shows beside Saved, ignores a result from an earlier pick, and becomes a toast when the field is no longer on screen', async () => {
    const SENTENCE = 'Failed to save your timezone — please try again.';
    const OFFLINE = "We couldn't reach the server. Check your connection and try again.";
    type Options = { onSaveFailed: (message: string) => void };
    const failWith = (message: string) =>
      h.setTimezone.mockImplementationOnce(async (_zone: string, options: Options) => {
        options.onSaveFailed(message);
        return false;
      });
    const { unmount } = renderProfile();
    const field = await screen.findByRole('combobox', { name: 'Timezone' });
    const pickZone = (zone: string) => {
      fireEvent.click(field);
      fireEvent.change(field, { target: { value: zone } });
      fireEvent.click(within(screen.getByRole('listbox')).getAllByRole('option')[0]);
    };
    const errorLine = () => screen.queryByTestId('timezone-save-error');
    const receipt = screen.getByTestId('timezone-receipt');

    // Nothing at rest: the line is not mounted (no standing empty alert, no footprint).
    expect(errorLine()).toBeNull();

    // A failed save: the sentence, in the page's inline error style, as an alert; no toast, and no
    // Saved.
    // AMENDED Phase 89.6-27 (O-9d), owner pick O-9d = B (2026-11-22): Good catch putting it on top.
    // The line sits between the hint and the field now (it was right after the Saved region, under
    // the field, where the open list covered it), with a bottom margin where it had a top one.
    failWith(SENTENCE);
    pickZone('America/Chicago');
    await waitFor(() => expect(errorLine()).not.toBeNull());
    const line = errorLine() as HTMLElement;
    expect(line.textContent).toBe(SENTENCE);
    expect(line).toHaveAttribute('role', 'alert');
    expect(line.className.split(/\s+/).sort()).toEqual(['mb-1', 'text-content-status-error', 'text-xs']);
    expect(line.previousElementSibling?.tagName).toBe('P');
    expect(line.previousElementSibling?.textContent).toBe('All event times and schedules use this timezone');
    expect(line.nextElementSibling?.contains(field)).toBe(true);
    expect(receipt.previousElementSibling?.contains(field)).toBe(true);
    expect(receipt.textContent).toBe('');
    expect(toastMock().error).not.toHaveBeenCalled();
    expect(vi.mocked(announceStatus)).not.toHaveBeenCalled();

    // Reopening the picker and typing keep the line (it says why the field went back).
    fireEvent.click(field);
    expect(screen.getByRole('listbox')).toBeInTheDocument();
    fireEvent.change(field, { target: { value: 'America/Den' } });
    expect(errorLine()?.textContent).toBe(SENTENCE);

    // The next pick clears it at the press, before its save answers; a landed save shows Saved alone.
    const save = deferred<boolean>();
    h.setTimezone.mockReturnValueOnce(save.promise);
    fireEvent.click(within(screen.getByRole('listbox')).getAllByRole('option')[0]);
    expect(errorLine()).toBeNull();
    await act(async () => { save.resolve(true); });
    await waitFor(() => expect(receipt.textContent).toBe('Saved'));
    expect(errorLine()).toBeNull();

    // A known cause shows its own register line in the same place, and Saved is gone at that pick.
    failWith(OFFLINE);
    pickZone('Asia/Tokyo');
    await waitFor(() => expect(errorLine()?.textContent).toBe(OFFLINE));
    expect(receipt.textContent).toBe('');

    // A result handed over by an EARLIER pick after a later pick was made changes nothing.
    const earlier = deferred<boolean>();
    const later = deferred<boolean>();
    let earlierOptions: Options | undefined;
    h.setTimezone
      .mockImplementationOnce((_zone: string, options: Options) => { earlierOptions = options; return earlier.promise; })
      .mockReturnValueOnce(later.promise);
    pickZone('Europe/Berlin');
    pickZone('Europe/Paris');
    expect(errorLine()).toBeNull();
    await act(async () => { earlierOptions?.onSaveFailed(SENTENCE); earlier.resolve(false); });
    await flush();
    expect(errorLine()).toBeNull();
    expect(toastMock().error).not.toHaveBeenCalled();
    await act(async () => { later.resolve(true); });
    await waitFor(() => expect(receipt.textContent).toBe('Saved'));

    // The person left the page before the save answered: no field to put the line beside, so the
    // failure is the top toast (it must not vanish).
    const leaving = deferred<boolean>();
    let leavingOptions: Options | undefined;
    h.setTimezone.mockImplementationOnce((_zone: string, options: Options) => { leavingOptions = options; return leaving.promise; });
    pickZone('America/Denver');
    unmount();
    await act(async () => { leavingOptions?.onSaveFailed(SENTENCE); leaving.resolve(false); });
    expect(toastMock().error).toHaveBeenCalledTimes(1);
    expect(toastMock().error).toHaveBeenCalledWith(SENTENCE);
  });
});

// 88.9-52 R3 (owner: "we have to remember to update the[m] if we modify the title"): the heading
// only screen readers get and the page's own visible name are ONE constant, so one cannot be
// changed without the other. Read off the page source: a hand-typed copy at either site fails here.
describe('profile page name, one source (88.9-52 R3)', () => {
  it('R3 (88.9-52): the screen-reader-only page heading and the visible page name come from one constant', () => {
    const src = readFileSync(resolvePath(__dirname, 'page.js'), 'utf8');
    const count = (hay: string, needle: string): number => hay.split(needle).length - 1;
    // The visible level-1 title here is the person's own name, so the page's static visible name is
    // the breadcrumb's current-page crumb; that crumb and both hidden headings share the constant.
    expect(count(src, "const PROFILE_PAGE_NAME = 'Profile';"), 'the one declaration').toBe(1);
    expect(count(src, 'srHeading="'), 'a hand-typed hidden heading').toBe(0);
    expect(count(src, 'srHeading={PROFILE_PAGE_NAME}'), 'the signed-out frame and the session-expired frame').toBe(2);
    expect(count(src, '>{PROFILE_PAGE_NAME}</span>'), 'the breadcrumb current-page crumb').toBe(1);
    expect(count(src, '>Profile</span>'), 'a hand-typed crumb').toBe(0);
  });
});

// Phase 89.6-46 batch 2 (the ring census fix batch): the Profile ring fixes, pinned at the class level
// off the page source (jsdom lays nothing out; the census reads the rings in CI). Markers:
// DECISION Phase 89.6-46 (ring-profile-1) to (ring-profile-5) in page.js.
describe('Phase 89.6-46 — the Profile ring fixes', () => {
  it('the breadcrumb, the username row, the day toggles, the BGG results list and the collection bar carry their ring fixes (89.6-46 ring pin)', () => {
    const src = readFileSync(resolvePath(__dirname, 'page.js'), 'utf8');
    const count = (hay: string, needle: string): number => hay.split(needle).length - 1;
    expect(count(src, 'focus:outline-hidden focus-visible:focus-ring rounded-sm px-1 -mx-1">Home</Link>'), 'ring-profile-1: the breadcrumb Home link').toBe(1);
    expect(count(src, '<div className="flex flex-wrap gap-2">\n                                            <Button\n                                                variant="primary"\n                                                onClick={handleSaveUsername}'), 'ring-profile-2: the Save and Cancel row wraps').toBe(1);
    expect(count(src, 'rounded-lg text-sm border transition-colors focus:outline-hidden focus-visible:focus-ring ${'), 'ring-profile-3: the day toggles').toBe(1);
    expect(count(src, 'hover:border-line-accent transition-colors focus:outline-hidden focus-visible:focus-ring"'), 'ring-profile-3: All / Clear').toBe(1);
    expect(count(src, 'className="mt-3 max-h-60 overflow-y-auto space-y-2 scroll-p-2"'), 'ring-profile-4: the BGG results list').toBe(1);
    expect(count(src, 'focus-visible:focus-ring-inset rounded-t-sm"'), 'ring-profile-5: the collection bar').toBe(1);
  });
});

// Phase 89.6-22 (Profile part 1 at large text, SPEC R4 / R10). The fixes the sweep rows of
// e2e/support/largeTextSurfaces/profileA.ts found, pinned at the class level: jsdom lays nothing
// out, so the widths themselves are read by those rows in CI.
describe('Phase 89.6-22 — Profile part 1 at large text', () => {
  const classesOf = (el: Element | null): string[] => (el?.getAttribute('class') ?? '').split(/\s+/).filter(Boolean);

  // O-M3 A+ (owner 2026-11-22: Keep the drop-downs. When one does not fit beside its label it drops
  // to its own row; 30 min before is accepted rewording).
  it('89.6-22 O-M3 A+: the reminder row is a bb-cluster that keeps items-center, the select keeps w-auto, and the first choice reads 30 min before', async () => {
    renderProfile();
    const select = await screen.findByRole('combobox', { name: 'Remind me' });
    const row = classesOf(select.parentElement);
    for (const kept of ['bb-cluster', 'items-center', 'gap-2']) expect(row).toContain(kept);
    expect(row).not.toContain('flex');
    expect(classesOf(select)).toContain('w-auto');
    const options = within(select).getAllByRole('option');
    expect(options[0].textContent).toBe('30 min before');
    expect(options[0]).toHaveAttribute('value', '0.5');
  });

  // GR (owner 2026-11-22: A row stays a row while everything in it fits whole. When it does not, items stack.)
  it('89.6-22 GR: the theme toggles sit in a bb-cluster row with gap-3 and keep min-w-32', async () => {
    renderProfile();
    const light = await screen.findByRole('button', { name: 'Light' });
    const dark = screen.getByRole('button', { name: 'Dark' });
    expect(light.parentElement).toBe(dark.parentElement);
    const row = classesOf(light.parentElement);
    expect(row).toContain('bb-cluster');
    expect(row).toContain('gap-3');
    expect(row).not.toContain('flex');
    expect(classesOf(light)).toContain('min-w-32');
    expect(classesOf(dark)).toContain('min-w-32');
  });

  it('89.6-22 GR: Connect Google Calendar carries no call-site whitespace-nowrap', async () => {
    renderProfile();
    const connect = await screen.findByRole('button', { name: /Connect Google Calendar/ });
    expect(classesOf(connect)).not.toContain('whitespace-nowrap');
    // The label still wraps inside the Button's own bb-label span (plan 89.6-06).
    expect(within(connect).getByText('Connect Google Calendar').className).toContain('bb-label');
  });

  // GR on the title row (CI run 45749612119: the pencil was the outermost element past the window in
  // every R16-availability cell). The marker is the AMENDED Phase 89.6-22 (profile-title) line on A-1.
  it('89.6-22 GR: the title and its pencil sit in a bb-cluster that keeps items-center and gap-2', async () => {
    renderProfile();
    const title = await screen.findByRole('heading', { level: 1, name: 'Self' });
    const row = classesOf(title.parentElement);
    for (const kept of ['bb-cluster', 'items-center', 'gap-2']) expect(row).toContain(kept);
    expect(row).not.toContain('flex');
    expect(within(title.parentElement as HTMLElement).getByRole('button', { name: /edit/i })).toBeInTheDocument();
  });

  // GR on the New Schedule and override forms: the two columns are auto-fit tracks (CI run 45749612119:
  // When you become unavailable spilled out of its 113px column at 320 / 200%).
  it('89.6-22 GR: the two-column form rows are auto-fit tracks of at least 6rem, subgrid kept', async () => {
    renderProfile();
    await userEvent.click(await screen.findByRole('button', { name: '+ Add Schedule' }));
    const label = await screen.findByText('Available From (Start Time)');
    const grid = label.parentElement?.parentElement ?? null;
    expect(classesOf(label.parentElement)).toContain('grid-rows-subgrid');
    expect(classesOf(grid)).toContain('grid-cols-[repeat(auto-fit,minmax(min(100%,6rem),1fr))]');
    expect(classesOf(grid)).not.toContain('grid-cols-2');
    const source = await pageSource();
    expect(source.split('grid grid-cols-[repeat(auto-fit,minmax(min(100%,6rem),1fr))] gap-3 grid-rows-[auto_auto_auto]').length - 1).toBe(3);
    expect(source).not.toContain('grid grid-cols-2 gap-3 grid-rows-[auto_auto_auto]');
  });

  // X-01, the strip half: at large text the availability strip scrolls (DECISION Phase 88-07 in
  // Tabs.tsx) and nothing said Specific Dates was hidden past its edge. An aria-hidden cue now fades
  // each end that hides a tab, and none renders when both tabs fit. jsdom lays nothing out, so the
  // strip's box is stubbed and ResizeObserver stood in. The marker is DECISION Phase 89.6-22 (strip-cue).
  it('89.6-22 X-01: the availability strip shows an edge cue only where a tab is hidden', async () => {
    class StubResizeObserver {
      observe() {}
      unobserve() {}
      disconnect() {}
    }
    vi.stubGlobal('ResizeObserver', StubResizeObserver);
    let stripWidth = 456;
    const isStrip = (el: Element) => el.getAttribute('role') === 'tablist';
    const scroll = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'scrollWidth');
    const client = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'clientWidth');
    Object.defineProperty(HTMLElement.prototype, 'scrollWidth', { configurable: true, get(this: HTMLElement) { return isStrip(this) ? stripWidth : 0; } });
    Object.defineProperty(HTMLElement.prototype, 'clientWidth', { configurable: true, get(this: HTMLElement) { return isStrip(this) ? 270 : 0; } });
    try {
      const first = renderProfile();
      await screen.findByRole('tablist', { name: 'Availability settings' });
      const cues = () => Array.from(document.querySelectorAll('[data-strip-cue]')) as HTMLElement[];
      await waitFor(() => expect(cues().map((cue) => cue.dataset.stripCue)).toEqual(['end']));
      expect(cues()[0]).toHaveAttribute('aria-hidden', 'true');
      expect(classesOf(cues()[0])).toEqual(expect.arrayContaining(['pointer-events-none', 'absolute', 'w-8', 'from-surface-card']));
      first.unmount();
      stripWidth = 270;
      renderProfile();
      await screen.findByRole('tablist', { name: 'Availability settings' });
      expect(cues()).toEqual([]);
    } finally {
      if (scroll) Object.defineProperty(HTMLElement.prototype, 'scrollWidth', scroll);
      if (client) Object.defineProperty(HTMLElement.prototype, 'clientWidth', client);
      vi.unstubAllGlobals();
    }
  });

  // Rule 10 and the 44px floor (final-pass correction 16): Reset to defaults was about 20px tall with no ring classes.
  it('89.6-22 rule 10: Reset to defaults carries the house ring, 4px side room paid back and the 44px floor', async () => {
    renderProfile();
    const reset = await screen.findByRole('button', { name: 'Reset to defaults' });
    expectFocusRing(reset, 'Reset to defaults');
    const classes = classesOf(reset);
    for (const kept of ['-mx-1', 'px-1', 'rounded-btn', 'inline-flex', 'min-h-11', 'items-center', 'focus:outline-hidden']) expect(classes).toContain(kept);
  });

  // GR (CI run 45755303102: D32 read the page 22px sideways at 320 / 200%, the nowrap Disconnect Calendar behind the dialog).
  it('89.6-22 GR: Disconnect Calendar carries no call-site whitespace-nowrap', async () => {
    const { googleCalendarAPI } = await import('@/lib/api');
    const status = googleCalendarAPI.getStatus as ReturnType<typeof vi.fn>;
    status.mockResolvedValue({ connected: true });
    try {
      renderProfile();
      const disconnect = await screen.findByRole('button', { name: 'Disconnect Calendar' });
      expect(classesOf(disconnect)).not.toContain('whitespace-nowrap');
    } finally {
      status.mockReset().mockResolvedValue({ connected: false });
    }
  });

  // GR on the pattern rows (CI run 45755303102: Available split beside the Delete reserve at 320 / 200%).
  // The marker is the AMENDED Phase 89.6-22 (pattern-rows) line on W37.
  it('89.6-22 GR: a pattern row is one column while its list is narrower than 14rem', async () => {
    h.patterns = [
      { id: 'p-1', type: 'recurring_pattern', pattern_data: { dayOfWeek: 3, startTime: '19:00', endTime: '23:00' }, start_date: '2026-01-07', end_date: '2026-12-30', is_available: null },
    ];
    renderProfile();
    const del = await screen.findByRole('button', { name: 'Delete Wednesday schedule' });
    const row = del.parentElement as HTMLElement;
    expect(classesOf(row.parentElement)).toContain('@container/pattern-list');
    expect(classesOf(row)).toContain('@max-[14rem]/pattern-list:grid-cols-1');
    expect(classesOf(row.firstElementChild)).toContain('@max-[14rem]/pattern-list:col-span-1');
    const source = await pageSource();
    expect(source.split('@max-[14rem]/pattern-list:grid-cols-1').length - 1, 'the schedule and override rows').toBe(2);
    expect(source.split('space-y-2 @container/pattern-list').length - 1, 'the two lists').toBe(2);
  });

  // HR-5 with GR (lead from plan 89.6-17): the picture beside the profile title is not drawn while the
  // identity row is narrower than the picture, the gaps, a 7.5rem title and the pencil. The marker is
  // DECISION Phase 89.6-22 (profile-title) above the identity row.
  it('89.6-22 HR-5: the avatar and its skeleton circle carry the profile-title drop variants; the identity row and the skeleton row are profile-title containers', async () => {
    const before = h.authUser;
    h.authUser = { ...(before ?? {}), picture: 'https://example.test/self.png' };
    try {
      renderProfile();
      const title = await screen.findByRole('heading', { level: 1, name: 'Self' });
      const identityRow = title.parentElement?.parentElement?.parentElement ?? null;
      expect(classesOf(identityRow)).toContain('@container/profile-title');
      const avatar = within(identityRow as HTMLElement).getByRole('img', { name: 'Self' });
      const drop = ['max-md:@max-[14.5rem]/profile-title:hidden', 'md:@max-[15.75rem]/profile-title:hidden'];
      for (const variant of drop) expect(classesOf(avatar)).toContain(variant);
      expect(classesOf(avatar)).toContain('shrink-0');
    } finally {
      h.authUser = before;
    }
    // The skeleton is gone once the row resolves, so its classes are held at the source.
    const source = await pageSource();
    expect(source).toContain('<div className="flex items-center gap-3 md:gap-4 w-full @container/profile-title">');
    expect(source).toContain('w-16 h-16 md:w-20 md:h-20 rounded-full bg-surface-muted animate-pulse shrink-0 max-md:@max-[14.5rem]/profile-title:hidden md:@max-[15.75rem]/profile-title:hidden');
    expect(source.split('/profile-title:hidden').length - 1, 'the avatar and the skeleton circle only').toBe(4);
  });

  it('89.6-22: the skeleton bars are capped at the row and their column is min-w-0', async () => {
    const source = await pageSource();
    expect(source).toContain('<div className="flex-1 min-w-0 space-y-2">');
    expect(source).toContain('h-7 w-40 max-w-full bg-surface-muted');
    expect(source).toContain('h-4 w-56 max-w-full bg-surface-muted');
  });
});

describe('Phase 89.6-27 — Profile part 2 at large text', () => {
  const classesOf = (el: Element | null): string[] => (el?.getAttribute('class') ?? '').split(/\s+/).filter(Boolean);
  const VALID = '+1 415 555 2671';

  // SPEC Edge R4: an address breaks anywhere instead of ending in an ellipsis. The rendered half
  // (a 50-character one-word address shown whole at 320 wide and 200%) is the sweep's R16-rest row.
  // DECISION Phase 89.6-27 (email-breaks) above the address line.
  it('89.6-27 R4: the header email line carries bb-breakable and no clip utility', async () => {
    renderProfile({ email: 'self@example.com' });
    await screen.findByRole('heading', { level: 1, name: 'Self' });
    const line = screen.getAllByText('self@example.com').find((el) => el.tagName === 'P' && classesOf(el).includes('text-content-secondary')) ?? null;
    expect(line, 'the header address line').not.toBeNull();
    expect(classesOf(line)).toContain('bb-breakable');
    for (const clip of ['truncate', 'text-ellipsis', 'whitespace-nowrap', 'overflow-hidden', 'line-clamp-1']) expect(classesOf(line)).not.toContain(clip);
  });

  // Decision D58 (89.6-47): the display-name line under the address takes the address line's break
  // treatment. For a password login the session's name is the account's address, one unbreakable
  // word; without the class it ran past the card at large text. The rendered half (a staged long
  // name, never the session's own) is the sweep's R16-rest row.
  // AMENDED Phase 89.6-46 (D59 item a): D58 is taken back. Plan 47 measured the line wrapping by the
  // base rule with and without the class (327 of 327px at 375 / 200%), and the class is for emails,
  // links and codes, never names (src/app/globals.css ("never names")). The pin now holds the line
  // OFF bb-breakable; the sweep's R16-rest guard read (a staged long name) still holds its width.
  // DECISION Phase 89.6-47 (D58, display-name-breaks) above the line.
  it('89.6-46 D59: the header display-name line does not carry bb-breakable (never names) and no clip utility', async () => {
    renderProfile({ username: 'Chosen name' });
    await screen.findByRole('heading', { level: 1, name: 'Chosen name' });
    const line = screen.getByText('Display name: Chosen name (from Google: Self)');
    expect(line.tagName).toBe('P');
    expect(classesOf(line)).not.toContain('bb-breakable');
    for (const clip of ['truncate', 'text-ellipsis', 'whitespace-nowrap', 'overflow-hidden', 'line-clamp-1']) expect(classesOf(line)).not.toContain(clip);
    // Its resting classes stand.
    for (const token of ['text-sm', 'text-content-muted', 'mt-1']) expect(classesOf(line)).toContain(token);
  });

  // Owner pick O-M4 = Fixed+ (2026-11-22): The box stays 44px, and the icon inside grows with the
  // text up to 32px. Class tokens only here: jsdom drops a min() font size set as a style, so the
  // glyph size is held by the page source (two iconTextSize calls) and read in a real browser by
  // the sweep's R16-rest row (the pencil's computed size at 200%).
  it('89.6-27 O-M4 Fixed+: the pencil and the banner Dismiss hold 44 CSS px and size their glyph by iconTextSize', async () => {
    const { usersAPI } = await import('@/lib/api');
    (usersAPI.removePhone as ReturnType<typeof vi.fn>).mockResolvedValue({
      sms_enabled: true,
      phone: null,
      notification_preferences: DEFAULT_PREFS,
    });
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      renderProfile({ sms_enabled: true, phone: VALID, phone_verified: true });
      const pencil = await screen.findByRole('button', { name: 'Edit username' });
      fireEvent.click(await screen.findByRole('button', { name: 'Remove' }));
      passGate();
      fireEvent.click(screen.getByRole('button', { name: 'Tap again to remove' }));
      const dismiss = await screen.findByRole('button', { name: 'Dismiss' });
      for (const [name, control] of [['the pencil', pencil], ['the Dismiss', dismiss]] as const) {
        const classes = classesOf(control);
        for (const token of ['min-h-[44px]', 'min-w-[44px]', 'leading-none']) expect(classes, `${name} carries ${token}`).toContain(token);
        for (const token of ['min-h-11', 'min-w-11']) expect(classes, `${name} no longer carries the rem box ${token}`).not.toContain(token);
      }
      expect(classesOf(pencil), 'the pencil takes its glyph size from iconTextSize, not a type rung').not.toContain('text-base');
    } finally {
      vi.useRealTimers();
    }
    const source = await pageSource();
    expect(source.split('fontSize: iconTextSize(').length - 1, 'the pencil and the Dismiss size their glyph through iconTextSize').toBe(2);
  });

  // Plan 89.6-06 moved Button text into its own label box, so a nowrap label wider than its button
  // runs out of it to the right at large text (measured by the sweep's R16-rest row: Import
  // Collection ran 24px past its button at 320 wide and 200%). Without the nowrap the label wraps
  // by whole words inside its button. Same rule as plan 89.6-22's two Google Calendar buttons.
  it('89.6-27 GR: + Add from BGG and Import Collection carry no call-site whitespace-nowrap', async () => {
    renderProfile();
    const add = await screen.findByRole('button', { name: '+ Add from BGG' });
    const importCollection = await screen.findByRole('button', { name: 'Import Collection' });
    expect(classesOf(add)).not.toContain('whitespace-nowrap');
    expect(classesOf(importCollection)).not.toContain('whitespace-nowrap');
  });

  // Owner pick S4w = S4-c (2026-11-23): I'll stay with S4-c then. A raw busy host keeps its resting
  // box and its word gives way to a centred spinner, through Button's exported classes, exactly
  // while the delayed spinner shows. DECISION Phase 89.6-27 (S4w-raw) at the phone Remove.
  it('89.6-27 S4w-raw: a busy phone Remove, schedule Delete, override Delete and collection Remove hold their look once the spinner shows', async () => {
    type Mock = ReturnType<typeof vi.fn>;
    const { userGamesAPI, availabilityAPI, usersAPI } = await import('@/lib/api');
    const never = new Promise(() => {});
    const advance = (ms: number) => act(() => { vi.advanceTimersByTime(ms); });
    const flush = () => act(async () => {});
    const held = (host: Element): boolean => BUSY_HELD_CLASSES.split(' ').every((token) => classesOf(host).includes(token));
    const spinnersOf = (host: Element) => Array.from(host.querySelectorAll('[data-slot="spinner"]'));
    const commit = async (host: HTMLElement) => {
      fireEvent.click(host);
      advance(CONFIRM_DELAY_MS);
      fireEvent.click(host);
      await flush();
    };
    const expectHold = (host: HTMLElement, name: string, word: string) => {
      // Busy, before the spinner shows: the resting look.
      expect(host).toHaveAttribute('aria-label', name);
      expect(held(host), `${name}: held before the spinner shows`).toBe(false);
      expect(spinnersOf(host)).toHaveLength(0);
      advance(SPINNER_DELAY_MS);
      for (const token of BUSY_HELD_CLASSES.split(' ')) expect(classesOf(host), `${name}: the host carries ${token}`).toContain(token);
      const spinners = spinnersOf(host);
      expect(spinners, `${name}: one spinner`).toHaveLength(1);
      for (const token of BUSY_SPINNER_CLASSES.split(' ')) expect(classesOf(spinners[0]), `${name}: the spinner carries ${token}`).toContain(token);
      expect(host).toHaveAttribute('aria-label', name);
      expect(host.textContent, `${name}: the word is still in the button`).toContain(word);
    };
    vi.useFakeTimers();
    try {
      // The phone Remove.
      (usersAPI.removePhone as Mock).mockImplementation(() => never);
      renderProfile({ sms_enabled: true, phone: VALID, phone_verified: true });
      const row = (await vi.waitFor(() => screen.getByText('Phone verified'))).parentElement as HTMLElement;
      const phoneRemove = within(row).getAllByRole('button').at(-1) as HTMLElement;
      await commit(phoneRemove);
      expectHold(phoneRemove, 'Remove, removing', 'Remove');
      cleanup();

      // The schedule Delete and the override Delete (one shared in-flight state, keyed by row).
      (availabilityAPI.deleteAvailability as Mock).mockImplementation(() => never);
      h.patterns = [...PATTERNS, { id: 'override-1', type: 'specific_override', is_available: true, pattern_data: { date: '2026-11-03', startTime: '18:00', endTime: '22:00' } }];
      renderProfile();
      const scheduleDelete = await vi.waitFor(() => screen.getByRole('button', { name: 'Delete Monday schedule' }));
      await commit(scheduleDelete);
      expectHold(scheduleDelete, 'Delete Monday schedule, deleting', 'Delete');
      // Only the row whose delete runs holds: its neighbour is at rest.
      const tuesday = screen.getByRole('button', { name: 'Delete Tuesday schedule' });
      expect(held(tuesday)).toBe(false);
      expect(spinnersOf(tuesday)).toHaveLength(0);
      cleanup();

      renderProfile();
      await vi.waitFor(() => screen.getByRole('button', { name: 'Delete Monday schedule' }));
      fireEvent.mouseDown(screen.getByRole('tab', { name: 'Specific Dates' }), { button: 0 });
      const overrideDelete = await vi.waitFor(() => screen.getByRole('button', { name: /^Delete .+ override$/ }));
      const overrideName = overrideDelete.getAttribute('aria-label');
      await commit(overrideDelete);
      expectHold(overrideDelete, `${overrideName}, deleting`, 'Delete');
      cleanup();

      // The collection Remove.
      (userGamesAPI.getOwnedGames as Mock).mockResolvedValue(OWNED_GAMES);
      (userGamesAPI.removeOwnedGame as Mock).mockImplementation(() => never);
      renderProfile();
      const gameRemove = await vi.waitFor(() => screen.getByRole('button', { name: 'Remove Catan' }));
      await commit(gameRemove);
      expectHold(gameRemove, 'Remove Catan, removing', 'Remove');
      const other = screen.getByRole('button', { name: 'Remove Brass' });
      expect(held(other)).toBe(false);
    } finally {
      vi.useRealTimers();
      (userGamesAPI.getOwnedGames as Mock).mockReset().mockResolvedValue([]);
      (userGamesAPI.removeOwnedGame as Mock).mockReset().mockResolvedValue({});
      (availabilityAPI.deleteAvailability as Mock).mockReset().mockResolvedValue({});
      (usersAPI.removePhone as Mock).mockReset().mockResolvedValue({});
    }
  });

  // FL-13: the Remove word sat about 10px under the title's line (centred in its 44px box beside a
  // 24px line). The button is lifted by a paint offset; the row keeps its top alignment, so the
  // title does not move. The rendered half is the sweep's R16-rest row (reach, 375, normal text).
  it('89.6-27 FL-13: the collection Remove is lifted to the title line', async () => {
    type Mock = ReturnType<typeof vi.fn>;
    const { userGamesAPI } = await import('@/lib/api');
    (userGamesAPI.getOwnedGames as Mock).mockResolvedValue(OWNED_GAMES);
    try {
      renderProfile();
      const remove = await screen.findByRole('button', { name: 'Remove Catan' });
      expect(classesOf(remove)).toContain('relative');
      expect(classesOf(remove)).toContain('-top-2.5');
      expect(classesOf(remove.parentElement)).toContain('items-start');
      expect(classesOf(remove.parentElement)).not.toContain('items-baseline');
    } finally {
      (userGamesAPI.getOwnedGames as Mock).mockReset().mockResolvedValue([]);
    }
  });

  // N48 / H-09 (register: the unpicked theme button sits right of centre). The check glyph used to
  // hold its space in flow in both states, which pushed the icon and the word right of centre. It
  // is positioned at the button's left inner edge now; the button is the positioned box.
  it('89.6-27 N48: each theme Button is relative and its check glyph is absolute (invisible on the unpressed one)', async () => {
    renderProfile();
    const light = await screen.findByRole('button', { name: 'Light' });
    const dark = screen.getByRole('button', { name: 'Dark' });
    const pressed = [light, dark].filter((button) => button.getAttribute('aria-pressed') === 'true');
    expect(pressed, 'exactly one theme button is pressed').toHaveLength(1);
    for (const button of [light, dark]) {
      expect(classesOf(button), `${button.textContent}: the button is the positioned box`).toContain('relative');
      const glyph = button.firstElementChild;
      expect(glyph?.getAttribute('aria-hidden')).toBe('true');
      for (const token of ['absolute', 'left-3', 'top-1/2', '-translate-y-1/2']) expect(classesOf(glyph), `${button.textContent}: the glyph carries ${token}`).toContain(token);
      expect(classesOf(glyph).includes('invisible'), `${button.textContent}: invisible exactly when not pressed`).toBe(button.getAttribute('aria-pressed') !== 'true');
    }
    const source = await pageSource();
    expect(source).toContain("const THEME_CHECK_CLASS = 'absolute left-3 top-1/2 -translate-y-1/2';");
  });

  // The BGG search result row (found by this plan: no sweep row reached it). Add to Collection was
  // a nowrap label with a shrink lock, so at 320 wide and 200% it ran past its row; the name could
  // be squeezed before the row wrapped (HR-2). The row wraps from sm, the name asks for 8rem first,
  // and the label wraps by whole words. DECISION Phase 89.6-27 (bgg-row) above the row.
  it('89.6-27 bgg-row: Add to Collection carries max-w-full and no nowrap or shrink lock; the name carries max-w-full and no min-w-0; the row wraps from sm', async () => {
    type Mock = ReturnType<typeof vi.fn>;
    const { gamesAPI } = await import('@/lib/api');
    (gamesAPI.searchBGG as Mock).mockResolvedValue([{ bgg_id: '13', name: 'Catan', year_published: 1995 }]);
    try {
      renderProfile();
      fireEvent.click(await screen.findByRole('button', { name: '+ Add from BGG' }));
      fireEvent.change(screen.getByRole('textbox', { name: 'Search BoardGameGeek' }), { target: { value: 'catan' } });
      fireEvent.click(screen.getByRole('button', { name: 'Search' }));
      const add = await screen.findByRole('button', { name: 'Add to Collection' });
      expect(classesOf(add)).toContain('max-w-full');
      for (const token of ['whitespace-nowrap', 'shrink-0']) expect(classesOf(add), `the Add button no longer carries ${token}`).not.toContain(token);
      const row = add.parentElement as HTMLElement;
      expect(classesOf(row)).toContain('sm:flex-wrap');
      const name = row.firstElementChild;
      expect(name?.textContent).toContain('Catan');
      for (const token of ['flex-1', 'sm:basis-32', 'max-w-full']) expect(classesOf(name), `the name carries ${token}`).toContain(token);
      expect(classesOf(name)).not.toContain('min-w-0');
    } finally {
      (gamesAPI.searchBGG as Mock).mockReset().mockResolvedValue([]);
    }
  });
});
