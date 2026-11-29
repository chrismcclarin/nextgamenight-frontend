// Phase 87.3-05 (Task 2): membership/removal gate must treat an unresolved
// self-identity query as LOADING, never as "removed". On a cold cache the
// members fetch races the identity query; if the removal redirect fired while
// selfUuid is still undefined, the find would miss and bounce an ACTIVE member
// off their own group page. This test mounts the page with a pending identity
// query and asserts no removed-redirect fires (loading is shown instead), plus
// the positive path where a resolved member passes the gate without redirect.
import fs from 'node:fs';
import path from 'node:path';
import * as React from 'react';
import { render, screen, waitFor, cleanup, within, act } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FOCUS_RING_CLASSES, expectFocusRing, expectFocusRingInset, expectRingGround } from '@/test-utils/focusRingAssert';

const SELF_UUID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';

// Mutable self-identity the mocked hook reads so each case can present a
// pending (undefined selfUuid) or resolved identity.
// `search` drives useSearchParams (GR-3 switches group); the four `*Props` fields are what the
// createEvent, GroupGamesList, EventCalendar and ManageMembers stubs last rendered with (the refresh
// and load-failure describes drive and read them).
const h = vi.hoisted(() => ({
  selfUuid: undefined as string | undefined,
  isPending: true,
  // PIX-6 (88.9-52): the identity query the mock returns; null is the healthy default.
  identityQuery: null as null | { isError: boolean; error: unknown; refetch: () => Promise<unknown> },
  search: 'id=GROUP1',
  createEventProps: null as null | { onEventCreated: (event: unknown) => Promise<void> },
  gamesListProps: null as null | {
    games: unknown[];
    groupId?: string;
    members?: unknown[] | null;
    errorState: { showError: boolean; retry: () => Promise<unknown> };
    retained?: boolean;
    focusRef?: { current: unknown } | null;
  },
  // Every GroupGamesList render, in order (88.6.1-56's GP describe reads the sequence; it clears
  // this in its own hooks).
  gamesListLog: [] as Array<{
    groupId?: string;
    errorState: { showError: boolean };
    retained?: boolean;
    focusRef?: { current: unknown } | null;
  }>,
  calendarProps: null as null | {
    events: unknown[];
    title?: string;
    headingRef?: React.RefObject<HTMLHeadingElement>;
  },
  manageMembersProps: null as null | {
    modal: boolean;
    modaltoggle: () => void;
    onMembersUpdated: () => Promise<unknown>;
    // 88.9-64 (X41): the role the page holds for the viewer, handed to the dialog for its first paint.
    viewerRole?: string | null;
  },
  // What the GroupSettings stub last rendered with (88.6.1-89: its `onUpdate` is a group refresh).
  groupSettingsProps: null as null | { onUpdate: () => void },
  // 88.9-40 (SESSION-01 / SESSION-03): what the useUser mock returns; the default is the signed-in
  // self, and the SESSION describe sets no user, an auth error, or a still-loading session.
  authUser: { sub: 'auth0|self' } as { sub: string } | undefined,
  authError: null as unknown,
  authLoading: false,
}));

vi.mock('@/lib/hooks/useSelfIdentity', () => ({
  SELF_IDENTITY_KEY: ['users', 'self'],
  useSelfIdentity: () => ({
    selfUuid: h.selfUuid,
    self: h.selfUuid ? { id: h.selfUuid, user_id: 'auth0|self' } : undefined,
    query: h.identityQuery ?? { isError: false, error: null, refetch: vi.fn() },
    isPending: h.isPending,
  }),
}));

const pushSpy = vi.fn();
vi.mock('next/navigation', () => ({
  useSearchParams: () => new URLSearchParams(h.search),
  useRouter: () => ({ push: pushSpy }),
}));

vi.mock('@auth0/nextjs-auth0/client', () => ({
  useUser: () => ({ user: h.authUser, error: h.authError, isLoading: h.authLoading }),
}));

// Stub the heavy children. Four of the stubs capture their props: createEvent and GroupGamesList for
// the games refresh describe, ManageMembers (its `onMembersUpdated` is a members refresh) and
// EventCalendar for the 88.6.1-71 load-failure describes. Every stub renders nothing EXCEPT the
// calendar's: it renders a `calendar-stub` div holding an h2 with the `title`, carrying
// `props.headingRef` — plan 88.6.1-73's `headingRef` contract in miniature (the real component is
// pinned by plan 73's HR-4), so the events focus target exists in jsdom.
vi.mock('@/app/components/createEvent', () => ({
  default: (props: NonNullable<typeof h.createEventProps>) => {
    h.createEventProps = props;
    return null;
  },
}));
// While its `modal` prop is true the ManageMembers stub renders a REAL `Modal` bound to the page's
// `modal` / `modaltoggle` (Radix hides the page from assistive tech while it is open — RF-8's
// premise); closed it renders nothing, as the real component does (`if (!modal) return null;`).
vi.mock('@/app/components/ManageMembers', async () => {
  const { Modal } = await import('@/app/components/Modal');
  return {
    default: (props: NonNullable<typeof h.manageMembersProps>) => {
      h.manageMembersProps = props;
      if (!props.modal) return null;
      return (
        <Modal open={props.modal} onClose={props.modaltoggle}>
          <Modal.Header>Manage Members</Modal.Header>
          <Modal.Body>
            <button type="button">Stub member</button>
          </Modal.Body>
        </Modal>
      );
    },
  };
});
vi.mock('@/app/components/GroupGamesList', () => ({
  default: (props: NonNullable<typeof h.gamesListProps>) => {
    h.gamesListProps = props;
    h.gamesListLog.push(props);
    // An empty marker (88.9-52 R4-A3): where the page mounts the list, so its wrapper can be read.
    return <div data-testid="games-list-stub" />;
  },
}));
vi.mock('@/app/components/EventCalendar', () => ({
  default: (props: NonNullable<typeof h.calendarProps>) => {
    h.calendarProps = props;
    return (
      <div data-testid="calendar-stub">
        <h2 ref={props.headingRef}>{props.title}</h2>
        <button type="button">Stub day</button>
      </div>
    );
  },
}));
vi.mock('@/app/components/PendingMemberBanner', () => ({ default: () => null }));
vi.mock('@/app/components/GroupLibrary', () => ({ default: () => null }));
vi.mock('@/app/components/GroupSettings', () => ({
  default: (props: NonNullable<typeof h.groupSettingsProps>) => {
    h.groupSettingsProps = props;
    return null;
  },
}));
vi.mock('@/app/components/SafeImage', () => ({ default: () => null }));

vi.mock('@/lib/api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/api')>();
  return {
    ...actual,
    groupsAPI: { getGroup: vi.fn(), getGroupMembers: vi.fn() },
    eventsAPI: { getGroupEvents: vi.fn() },
    listsAPI: { getGroupGames: vi.fn() },
  };
});

import GroupHomePage from './page';
import { groupsAPI, eventsAPI, listsAPI, ApiError } from '@/lib/api';
import { logger } from '@/lib/logger';
// AMENDED Phase 88.9-66 (X68, owner ruled 2026-11-14): a full banner shows Try again, so where a test
// below reads the line a forbidden, validation or unknown failure shows in one, it reads the
// beside-retry form (messageBesideRetry over the register line).
import { getFetchErrorMessage, messageBesideRetry } from '@/components/ui/useFetchErrorState';
import { signInLatchKey } from '@/lib/hooks/useSignInRedirect';
import { readOpeningTag, withoutComments } from '../../test-utils/sourceScan';

type Mock = ReturnType<typeof vi.fn>;

const ROSTER = [
  { id: SELF_UUID, user_id: 'auth0|self', username: 'Me', UserGroup: { role: 'member' } },
  { id: 'other-uuid', user_id: 'auth0|other', username: 'Other', UserGroup: { role: 'owner' } },
];

beforeEach(() => {
  vi.clearAllMocks();
  h.selfUuid = undefined;
  h.isPending = true;
  h.identityQuery = null;
  h.search = 'id=GROUP1';
  h.createEventProps = null;
  h.gamesListProps = null;
  h.calendarProps = null;
  h.manageMembersProps = null;
  h.groupSettingsProps = null;
  h.authUser = { sub: 'auth0|self' };
  h.authError = null;
  h.authLoading = false;
  (groupsAPI.getGroup as Mock).mockResolvedValue({ id: 'GROUP1', name: 'My Group' });
  (groupsAPI.getGroupMembers as Mock).mockResolvedValue(ROSTER);
  (eventsAPI.getGroupEvents as Mock).mockResolvedValue([]);
  (listsAPI.getGroupGames as Mock).mockResolvedValue([]);
});

afterEach(() => {
  cleanup();
  // 88.9-40: the sign-in latch is per path + search in sessionStorage; no test inherits another's.
  window.sessionStorage.clear();
});

/** A promise with its resolve and reject handed out, so a test decides when a request settles. */
function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

/** Render the page inside a `main` element — the focus floor's last stop (the app's layout wraps
 *  every page in one), so a test can tell "focus landed on the page" from "focus fell to body". */
function renderInMain() {
  return render(
    <main>
      <GroupHomePage />
    </main>
  );
}

/** The house idiom (`useFetchErrorState.test.tsx`, anchor `function fireVisibility(`): a tab return. */
function fireVisibility(state: 'visible' | 'hidden') {
  Object.defineProperty(document, 'visibilityState', { value: state, configurable: true });
  document.dispatchEvent(new Event('visibilitychange'));
}

// copy row RF1 / D-47 — the shared refresh notice's sentence (plan 88.6.1-70 owns the one constant;
// written once here, contract C7).
const RF1 = "Couldn't refresh. Showing what loaded earlier.";
// copy row P78c (close ruling P-78, owner 2026-10-17) — the members notice's spoken sentence: its
// section name, then RF1. Written once here; the region carries it, the visible line stays RF1.
const MEMBERS_SPOKEN = "Members: Couldn't refresh. Showing what loaded earlier.";
// copy row P78a (close ruling P-78, owner 2026-10-17) — the events notice's spoken sentence: the
// calendar's own title, then RF1. Written once here.
const CALENDAR_SPOKEN = "Calendar: Couldn't refresh. Showing what loaded earlier.";

const EV_A = { id: 'ev-a', start_date: '2026-11-02T19:00:00.000Z' };
const EV_B = { id: 'ev-b', start_date: '2026-11-09T19:00:00.000Z' };
const ROSTER3 = [
  { id: SELF_UUID, user_id: 'auth0|self', username: 'Me', UserGroup: { role: 'owner' } },
  { id: 'other-uuid', user_id: 'auth0|other', username: 'Other', UserGroup: { role: 'member' } },
  { id: 'third-uuid', user_id: 'auth0|third', username: 'Third', UserGroup: { role: 'member' } },
];

// 88.9-52 A-45: a loading or redirect frame is HEARD. Its words are spoken by a visually hidden
// polite region (StatusRegion with settleOnMount: mounted empty, filled after the house dwell),
// with one real ellipsis character where the visible line has three dots.
// 88.9-52 (GL-7 flake): the group page's loading frame holds its words TWICE once the hidden region
// has settled (the visible paragraph and the sr-only polite region both read Loading group…, the
// same characters), so a bare text query matched one node or two depending on whether the 100 ms
// dwell had run out. The visible line is read by its own element; the spoken line by its role
// (expectSpokenByHiddenRegion below).
function visibleLoadingLine(): HTMLElement {
  const line = screen.getByText('Loading group…', { selector: 'p' });
  expect(line).not.toHaveAttribute('role');
  expect(line).not.toHaveClass('sr-only');
  return line;
}

/** Neither the visible loading line nor a region speaking it (zero nodes, whatever the dwell). */
function expectNoLoadingLine() {
  expect(screen.queryAllByText('Loading group…')).toHaveLength(0);
}

async function expectSpokenByHiddenRegion(words: string) {
  await waitFor(() => {
    const region = screen.queryAllByRole('status').find((n) => n.textContent === words);
    expect(region, 'no polite region said "' + words + '"').toBeDefined();
    expect(region).toHaveAttribute('aria-live', 'polite');
    expect(region).toHaveClass('sr-only');
  });
}

describe('groupHomePage membership gate vs unresolved identity', () => {
  it('does NOT redirect-as-removed while the identity query is unresolved (shows loading)', async () => {
    // Pending identity: selfUuid undefined.
    render(<GroupHomePage />);

    // The page stays on the "Loading group…" gate...
    await waitFor(() => expect(visibleLoadingLine()).toBeInTheDocument());
    await expectSpokenByHiddenRegion('Loading group…');
    // Still there, and still one visible line, after the hidden region has spoken.
    expect(visibleLoadingLine()).toBeInTheDocument();

    // ...and the members fetch should not even fire the membership derive, so
    // the removed-redirect never happens. Give any stray async a tick.
    await new Promise((r) => setTimeout(r, 20));
    expect(pushSpy).not.toHaveBeenCalled();
  });

  it('passes the membership gate (no redirect) once identity resolves to a member', async () => {
    // Resolved identity matching an active member.
    h.selfUuid = SELF_UUID;
    h.isPending = false;

    render(<GroupHomePage />);

    // Membership confirmed → the games fetch fires (proves membershipChecked
    // flipped true without a redirect).
    await waitFor(() => expect(listsAPI.getGroupGames as Mock).toHaveBeenCalled());
    expect(pushSpy).not.toHaveBeenCalled();
  });

  // P1 (88.9-52, owner 2026-11-17: Banner): with the identity read failed and no row held, the whole
  // page is blocked (the membership check cannot run), so the page shows its full load-failed banner,
  // the one a failed group load shows, in place of the loading line plus the small notice that PIX-6
  // pinned here (that pin moved to these two tests). Try again is the identity read's own refetch.
  // The mock models TanStack for a query that holds no row: a refetch reports pending (no error)
  // until it answers, so the page shows its loading frame while the retry is out.
  const P1_TITLE = "Couldn't load this group";
  const P1_SMALL_NOTICE = 'Some personal controls are unavailable.';
  const identityFailure = () => new ApiError('Request failed', 'internal', 500);

  it('P1 (88.9-52): a failed identity read with no row shows the group banner with Try again, never the loading line with the small notice', async () => {
    const refetch = vi.fn(() => Promise.resolve({ isError: true }));
    const failure = identityFailure();
    h.isPending = false;
    h.identityQuery = { isError: true, error: failure, refetch };
    renderInMain();

    // The banner: the title, the register line for this failure, and ONE Try again.
    await screen.findAllByText(P1_TITLE);
    expect(screen.getAllByText(messageBesideRetry(getFetchErrorMessage(failure))).length).toBeGreaterThan(0);
    expect(screen.getAllByRole('button', { name: 'Try again' })).toHaveLength(1);
    // Said once, by the banner's own assertive region (an inserted alert holding its words).
    const alerts = screen.getAllByRole('alert').filter((n) => (n.textContent ?? '').includes(P1_TITLE));
    expect(alerts).toHaveLength(1);
    // The banner-only screen keeps the page's one level-1 heading, for screen readers only (A-04 / R3).
    expect(screen.getAllByRole('heading')).toHaveLength(1);
    expect(screen.getByRole('heading', { level: 1, name: 'Group' })).toHaveClass('sr-only');
    // Nothing of the old state: no loading line, visible or spoken, and no small notice or Retry.
    expectNoLoadingLine();
    expect(screen.queryByText(P1_SMALL_NOTICE)).toBeNull();
    expect(screen.queryByRole('button', { name: /^Retry/ })).toBeNull();
    // No report link before a retry has failed (the banner's own rule).
    expect(screen.queryByRole('button', { name: 'Report this' })).toBeNull();
    expect(groupsAPI.getGroupMembers as Mock).not.toHaveBeenCalled();
    expect(pushSpy).not.toHaveBeenCalled();
  });

  it('P1 (88.9-52): Try again re-reads the identity; the loading frame shows while it is out, a second failure returns to the banner, and a row opens the page', async () => {
    const first = deferred<{ isError: boolean }>();
    const second = deferred<{ isError: boolean }>();
    const refetch = vi.fn<() => Promise<unknown>>();
    refetch.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
    // A fresh element each time: React skips a re-render handed the very same element.
    const page = () => (
      <main>
        <GroupHomePage />
      </main>
    );
    h.isPending = false;
    h.identityQuery = { isError: true, error: identityFailure(), refetch };
    const { rerender } = render(page());
    await screen.findAllByText(P1_TITLE);
    const user = userEvent.setup();

    // Press: the identity read is asked again, once, and nothing else is.
    await user.click(screen.getByRole('button', { name: 'Try again' }));
    expect(refetch).toHaveBeenCalledTimes(1);
    expect(groupsAPI.getGroupMembers as Mock).not.toHaveBeenCalled();
    // In flight (TanStack: pending, no error): the normal loading frame, heard, and no banner.
    h.isPending = true;
    h.identityQuery = { isError: false, error: null, refetch };
    rerender(page());
    await waitFor(() => expect(visibleLoadingLine()).toBeInTheDocument());
    await expectSpokenByHiddenRegion('Loading group…');
    expect(screen.queryAllByText(P1_TITLE)).toHaveLength(0);
    expect(screen.queryByText(P1_SMALL_NOTICE)).toBeNull();
    // The pressed control left with the banner: focus is caught inside main, never the body.
    await waitFor(() => {
      expect(document.activeElement).not.toBe(document.body);
      expect(document.querySelector('main')!.contains(document.activeElement)).toBe(true);
    });

    // It fails again: back to the banner, with Try again, and now the report link (a retry failed).
    const again = identityFailure();
    h.isPending = false;
    h.identityQuery = { isError: true, error: again, refetch };
    await act(async () => {
      first.resolve({ isError: true });
    });
    rerender(page());
    await screen.findAllByText(P1_TITLE);
    expectNoLoadingLine();
    expect(screen.queryByText(P1_SMALL_NOTICE)).toBeNull();
    expect(screen.getAllByRole('button', { name: 'Try again' })).toHaveLength(1);
    expect(screen.getAllByRole('alert').filter((n) => (n.textContent ?? '').includes(P1_TITLE))).toHaveLength(1);
    expect(screen.getByRole('heading', { level: 1, name: 'Group' })).toHaveClass('sr-only');
    expect(document.activeElement).not.toBe(document.body);
    expect(document.querySelector('main')!.contains(document.activeElement)).toBe(true);
    expect(groupsAPI.getGroupMembers as Mock).not.toHaveBeenCalled();

    // Second press: the row lands, the membership check runs and the page opens.
    await user.click(screen.getByRole('button', { name: 'Try again' }));
    expect(refetch).toHaveBeenCalledTimes(2);
    h.selfUuid = SELF_UUID;
    h.identityQuery = null;
    await act(async () => {
      second.resolve({ isError: false });
    });
    rerender(page());
    await screen.findByRole('link', { name: 'Plan Game Session' });
    expect(groupsAPI.getGroupMembers as Mock).toHaveBeenCalledTimes(1);
    expect(screen.queryAllByText(P1_TITLE)).toHaveLength(0);
    expectNoLoadingLine();
    expect(screen.getByRole('heading', { level: 1, name: 'My Group' })).toBeInTheDocument();
    await waitFor(() => {
      expect(document.activeElement).not.toBe(document.body);
      expect(document.querySelector('main')!.contains(document.activeElement)).toBe(true);
    });
    expect(pushSpy).not.toHaveBeenCalled();
  });

  it('P1 (88.9-52): a held identity row whose re-read fails never raises the banner (the no-row rule)', async () => {
    // CONFIRM-ONLY: green before and after. TanStack keeps the row when a refetch fails, and the
    // page keys on the row, so a loaded page is never withdrawn for this.
    h.selfUuid = SELF_UUID;
    h.isPending = false;
    h.identityQuery = { isError: true, error: identityFailure(), refetch: vi.fn() };
    render(<GroupHomePage />);
    await screen.findByRole('link', { name: 'Plan Game Session' });
    expect(screen.queryAllByText(P1_TITLE)).toHaveLength(0);
    expect(screen.queryByText(P1_SMALL_NOTICE)).toBeNull();
  });
});

// PR2-L11 (SPEC Req 7): getGroup + fetchGroupEvents must NOT re-fire when
// selfUuid resolves. On a hard load identity resolves asynchronously AFTER the
// mount effect's first run; if getGroup/getGroupEvents shared the selfUuid-gated
// effect they would fetch a second, wasted time. Splitting them off the selfUuid
// dep makes each fire exactly once. getGroupMembers stays selfUuid-gated (it
// legitimately re-runs to recompute the membership derive once identity lands).
describe('groupHomePage double-fetch — single-fire per hard load', () => {
  it('fires getGroup + getGroupEvents exactly once across async identity resolution', async () => {
    // Hard load: mount with identity still pending (selfUuid undefined)...
    h.selfUuid = undefined;
    h.isPending = true;
    const { rerender } = render(<GroupHomePage />);

    // ...then identity resolves post-mount, triggering a re-render. In the
    // pre-split code this re-runs the combined effect and double-fetches
    // getGroup/getGroupEvents; after the split it must not.
    h.selfUuid = SELF_UUID;
    h.isPending = false;
    rerender(<GroupHomePage />);

    // getGroupMembers re-runs once identity resolves (still selfUuid-gated) and
    // confirms membership, so the games fetch fires — a clean anchor for "the
    // resolution re-render happened".
    await waitFor(() => expect(listsAPI.getGroupGames as Mock).toHaveBeenCalled());

    // The load-once fetches must have fired exactly once despite the resolution
    // re-render — proof the effect split removed the double-fetch.
    expect(groupsAPI.getGroup as Mock).toHaveBeenCalledTimes(1);
    expect(eventsAPI.getGroupEvents as Mock).toHaveBeenCalledTimes(1);
    expect(pushSpy).not.toHaveBeenCalled();
  });
});

/* ============================================================================================
 * Phase 88.6-21 task 2 — the three header CTAs on the primitive, and the kebab entry gate.
 *
 * These are RENDERED assertions, not source greps: `btnCensus.test.tsx` already pins that no
 * `.btn` class string survives in this file, and a second source scan would prove the same thing
 * twice while proving nothing about what the browser gets. What can only be seen by rendering is
 * which cva output each control actually receives — that `variant="ghost"` did not quietly become
 * the default `primary`, that the owner-ruled wash and ring survived `cn`'s tailwind-merge rather
 * than being dropped by it, and that the slotted anchor carries no `type`.
 * ========================================================================================== */

/** Mount the page with a resolved identity at `role`, settled on a branch-specific control. With
 *  `{ inMain: true }` the page renders inside a `main` (the focus floor's last stop, as in the app's
 *  layout), through `renderInMain`. */
async function renderHeaderAt(role: string, opts: { inMain?: boolean } = {}) {
  h.selfUuid = SELF_UUID;
  h.isPending = false;
  (groupsAPI.getGroupMembers as Mock).mockResolvedValue([
    { id: SELF_UUID, user_id: 'auth0|self', username: 'Me', UserGroup: { role } },
    { id: 'other-uuid', user_id: 'auth0|other', username: 'Other', UserGroup: { role: 'owner' } },
  ]);
  const utils = opts.inMain ? renderInMain() : render(<GroupHomePage />);
  // "Plan Game Session" renders for every role, so it is the settle signal that does not
  // presuppose the gate under test.
  await screen.findByRole('link', { name: 'Plan Game Session' });
  return utils;
}

describe('groupHomePage header CTAs on the Button primitive (88.6-21 D-09 / UI-SPEC §3.2)', () => {
  it('the Create-Event CTA is `variant="accent"` with its inline amber style DELETED', async () => {
    await renderHeaderAt('owner');
    const cta = screen.getByRole('button', { name: 'Create Event' });

    // The class is the whole point: `.btn-accent` paints the SAME `--amber-700` the inline pair
    // did, from the one place that owns it.
    expect(cta).toHaveClass('btn-accent');
    // The routed duplication is gone — no second expression of the amber at this call site.
    expect(cta.getAttribute('style') ?? '').not.toContain('amber-700');
    expect(cta.getAttribute('style') ?? '').not.toContain('background');
    // §3.4 rule 2: it rests at `lg` and must not SHRINK on hover under the base's `md`. The
    // spelling is load-bearing — a bare `hover:` pin would not de-dupe against the base token.
    expect(cta).toHaveClass('shadow-theme-lg', 'enabled-hover:shadow-theme-lg');
    expect(cta.className).not.toContain('hover:shadow-xl');
  });

  it('X32A (88.9): the amber header button reads Create Event, its words are its accessible name, and Plan Game Session is unchanged', async () => {
    // 88.9-64 (owner, 2026-11-13 1:44 PM Pacific: "Create event."). The button says what the dialog
    // it opens says in its title and on its submit; the shipped four-word label read too much like
    // Plan Game Session beside it (N14).
    await renderHeaderAt('owner');
    const cta = screen.getByRole('button', { name: 'Create Event' });
    expect(cta).toHaveClass('btn-accent');
    // The words ARE the name: no attribute renames the button for assistive technology.
    expect(cta.textContent).toBe('Create Event');
    for (const attr of ['aria-label', 'aria-labelledby', 'title']) {
      expect(cta, `the Create Event button carries ${attr}`).not.toHaveAttribute(attr);
    }
    // It is the only button in the header whose name holds the word Event, so the retired label is gone.
    expect(screen.getAllByRole('button', { name: /event/i })).toEqual([cta]);

    const plan = screen.getByRole('link', { name: 'Plan Game Session' });
    expect(plan.textContent).toBe('Plan Game Session');
    expect(plan).toHaveClass('btn-primary');
    // Reading order in the row is unchanged: Manage Members, Plan Game Session, then this button.
    const row = cta.parentElement!;
    expect(Array.from(row.children).map((el) => el.textContent)).toEqual(['Manage Members', 'Plan Game Session', 'Create Event']);
  });

  it('"Plan Game Session" is `asChild variant="primary"` — one anchor, no `type`', async () => {
    await renderHeaderAt('owner');
    const link = screen.getByRole('link', { name: 'Plan Game Session' });

    expect(link.tagName).toBe('A');
    // `asChild` renders the CHILD, so there must be no wrapping <button> of the same name.
    expect(screen.queryByRole('button', { name: 'Plan Game Session' })).toBeNull();
    // `type` is invalid on an anchor and `Button` omits it on the slotted path.
    expect(link).not.toHaveAttribute('type');
    expect(link).toHaveClass('btn', 'btn-primary');
    expect(link).toHaveClass('shadow-theme-lg', 'enabled-hover:shadow-theme-lg');
    // D-14b: the off-tier token is gone from the control, not merely from the file.
    expect(link.className).not.toContain('shadow-xl');
    // D-36/D-09: the per-CTA desktop floor moved onto the primitive's base in this same commit.
    expect(link).toHaveClass('min-h-11');
  });

  it('"Manage Members" is `variant="ghost"` and KEEPS its 88.3-16 wash, ring and dark arm', async () => {
    await renderHeaderAt('owner');
    const manage = screen.getByRole('button', { name: 'Manage Members' });

    // ghost, not secondary and not primary. `variant="secondary"` is the REJECTED arm of owner
    // ruling 2 (2026-08-27) — the marker prices the opaque fill at 1.1330 on the white header,
    // a WEAKER cue than the ring this control ships. `primary` is forbidden for a bare `.btn`.
    // AMENDED Phase 88.9-64 (X9): that 1.1330 is the price of the opaque fill on a header with NO
    // photo, which is this test's arm and still takes the wash and ring. On a PHOTO header the
    // opaque secondary fill is now taken (the X9 + X30 test below); the variant stays ghost there too.
    //
    // The identity is asserted on the ghost variant's SURVIVING tokens, not on `bg-transparent`:
    // measured here, tailwind-merge DELETES `bg-transparent` (and the base's `shadow-theme-sm`,
    // and ghost's `text-content-secondary`) because the call site supplies `bg-white/80`,
    // `shadow-theme-md` and `text-content-primary`. That deletion IS the mechanism by which the
    // owner-ruled wash survives the migration, so asserting the token it removes would have
    // asserted the opposite of the contract.
    // AMENDED Phase 88.9-64 (X30, owner 2026-11-12): the call site now names the hover itself (the
    // secondary button's hover step), and tailwind-merge deletes the ghost variant's hover the same
    // way; the ghost hover moved a light fill by 2.35 L* at most, which nobody could see.
    expect(manage).toHaveClass('enabled-hover:bg-btn-secondary-hover', 'aria-disabled:text-content-muted');
    // Read as whole class tokens: the hover class above holds the variant class's name inside it.
    const classTokens = manage.className.split(/\s+/);
    expect(classTokens, 'the ghost hover survived beside the call-site hover').not.toContain('enabled-hover:bg-surface-hover');
    expect(classTokens).not.toContain('btn-secondary');
    expect(classTokens).not.toContain('btn-primary');
    expect(classTokens).not.toContain('btn-accent');

    // The owner-ruled edge treatment SURVIVES the migration, byte for byte.
    expect(manage).toHaveClass('bg-white/80', 'ring-1', 'ring-line-control', 'dark:ring-0');
    expect(manage).toHaveClass('dark:bg-white/10', 'dark:backdrop-blur-xs');
    // The dark hover had to be RE-SPELLED, not kept: `enabled-hover` is (0,4,0) and the old
    // `dark:hover:` form is (0,2,0), so the ghost variant's light-theme surface token would have
    // won in dark mode. This arm is what stops that from being re-introduced as a "simplification".
    expect(manage).toHaveClass('dark:enabled-hover:bg-white/20');
    expect(manage.className).not.toContain('dark:hover:bg-white/20');

    // Measured-safe elevation: rests at `md`, and the base's hover is also `md`. No pin, by design.
    expect(manage).toHaveClass('shadow-theme-md');
    expect(manage.className).not.toContain('enabled-hover:shadow-theme-lg');
  });

  it('X9 + X30 (88.9): on a photo header Manage Members is the opaque secondary pair with its own edge; without a photo it keeps the wash and ring, and every arm carries a visible hover', async () => {
    // 88.9-64. Owner rulings: X9 (2026-11-11, solid over a photo), X30 (2026-11-12: "it doesn't
    // darken on hover on light mode") and the X31 direction ("let manage members darken or lighten
    // as needed"). jsdom paints nothing, so this reads the class tokens each arm ships after
    // tailwind-merge; the numbers those tokens resolve to are pinned in the token contrast suite
    // (its X30 test) and what a browser paints in the group header controls e2e spec.
    const classTokens = (el: Element) => el.className.toString().split(/\s+/);
    const HOVER = 'enabled-hover:bg-btn-secondary-hover';
    const GHOST_HOVER = 'enabled-hover:bg-surface-hover';
    const DARK_WASH = ['dark:text-white', 'dark:bg-white/10', 'dark:enabled-hover:bg-white/20', 'dark:backdrop-blur-xs'];

    // A photo header. jsdom never settles a real image, so the picture stays loading, which is the
    // photo arm (a picture that FAILS is the no-photo arm; the invalid-picture rendering suite pins that).
    (groupsAPI.getGroup as Mock).mockResolvedValue({
      id: 'GROUP1',
      name: 'My Group',
      background_image_url: 'https://e2e-x64.invalid/header-photo.png',
    });
    await renderHeaderAt('owner');
    const onPhoto = classTokens(screen.getByRole('button', { name: 'Manage Members' }));
    for (const t of ['bg-btn-secondary', HOVER, 'ring-1', 'ring-line-btn-secondary', 'dark:ring-0', 'text-content-primary', 'shadow-theme-md']) {
      expect(onPhoto, `on a photo header Manage Members lacks ${t}`).toContain(t);
    }
    for (const t of ['bg-white/80', 'ring-line-control', 'dark:bg-surface-elevated', GHOST_HOVER, ...DARK_WASH]) {
      expect(onPhoto, `on a photo header Manage Members still carries ${t}`).not.toContain(t);
    }

    // A tinted header with no photo: the resting look is unchanged, only the hover is new.
    cleanup();
    (groupsAPI.getGroup as Mock).mockResolvedValue({ id: 'GROUP1', name: 'My Group', background_color: '#722f37' });
    await renderHeaderAt('owner');
    const onTint = classTokens(screen.getByRole('button', { name: 'Manage Members' }));
    for (const t of ['bg-white/80', 'ring-1', 'ring-line-control', 'dark:ring-0', 'text-content-primary', HOVER, ...DARK_WASH]) {
      expect(onTint, `on a tinted header with no photo Manage Members lacks ${t}`).toContain(t);
    }
    for (const t of ['bg-btn-secondary', 'ring-line-btn-secondary', 'dark:bg-surface-elevated', GHOST_HOVER]) {
      expect(onTint, `on a tinted header with no photo Manage Members carries ${t}`).not.toContain(t);
    }
  });

  it('all three take the ring from the primitive, not from a per-site string (A-2 ARM A)', async () => {
    await renderHeaderAt('owner');
    for (const el of [
      screen.getByRole('button', { name: 'Manage Members' }),
      screen.getByRole('link', { name: 'Plan Game Session' }),
      screen.getByRole('button', { name: 'Create Event' }),
    ]) {
      // Present exactly ONCE. `cn`'s tailwind-merge would keep a duplicate call-site copy of a
      // ring token beside the base's, so "present" alone would not catch a second expression.
      for (const t of FOCUS_RING_CLASSES) {
        expect(el.className.split(/\s+/).filter((c) => c === t), t).toHaveLength(1);
      }
    }
  });
});

describe('groupHomePage group-settings entry is owner/admin (88.6-21 D-31, owner 2026-08-27)', () => {
  // AMENDED Phase 88.9-31 (owner pick F5b, 88.9-PICKS-B5.json): the entry is the header gear named
  // Group settings, no longer a one-item kebab, so the role tests read the gear and the absence of
  // any Group actions menu. The gate under test is unchanged: the owner/admin wrapper.
  it('an OWNER sees the Group settings gear and no Group actions menu', async () => {
    await renderHeaderAt('owner');
    expect(await screen.findByRole('button', { name: 'Group settings' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Group actions' })).toBeNull();
  });

  it('an ADMIN sees the gear too, and no menu', async () => {
    await renderHeaderAt('admin');
    expect(await screen.findByRole('button', { name: 'Group settings' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Group actions' })).toBeNull();
  });

  it('X41 (88.9): the group page hands the Members dialog the role it holds', async () => {
    // 88.9-64 (owner at N32, 2026-11-13: "I see 'Members' as the title for half a second"). The
    // dialog used to learn the viewer's role only from its own members read, so an owner's first
    // frame was the plain member view. The page already holds that role and now passes it on.
    for (const role of ['owner', 'admin', 'member']) {
      await renderHeaderAt(role);
      await waitFor(() => expect(h.manageMembersProps).not.toBeNull());
      expect(h.manageMembersProps!.viewerRole, `the dialog was not handed the ${role} role`).toBe(role);
      cleanup();
      h.manageMembersProps = null;
    }
  });

  it('a plain MEMBER sees NEITHER the gear nor a menu — and still reaches Manage Members', async () => {
    await renderHeaderAt('member');

    // The POSITIVE half first, so the two absences below are not absence-by-nothing-rendered:
    // an active member still gets the Manage Members opener, which is where Leave Group lives
    // (ManageMembers.js, anchor `{isCurrentUser && !isOwner && (`). This gate strands nobody.
    expect(screen.getByRole('button', { name: 'Manage Members' })).toBeInTheDocument();

    expect(screen.queryByRole('button', { name: 'Group actions' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Group settings' })).toBeNull();
  });
});

// Phase 88.9-31 — the round-2 look rows on this page (owner picks T1, F5b, B2a, GH-01 / NAV-01 /
// CS-01; 88.9-PICKS-B7B.json, B5, B1, B7A). Token pins: jsdom paints nothing, so each test reads the
// class tokens the picked variant ships and the ones it must not.
describe('groupHomePage round-2 look (88.9-31: T1, F5b, B2a G halos, GH-01 / NAV-01 / CS-01)', () => {
  const tokens = (el: Element) => el.className.toString().split(/\s+/);
  /** The identity header host: the h1's nearest ancestor carrying the host's own rounded-lg + overflow-visible pair. */
  const headerHost = (): HTMLElement => {
    let el: HTMLElement | null = screen.getByRole('heading', { level: 1 });
    while (el && !(el.classList.contains('rounded-lg') && el.classList.contains('overflow-visible'))) {
      el = el.parentElement;
    }
    expect(el, 'the header host was not found above the h1').not.toBeNull();
    return el!;
  };
  const headerControls = () => [
    screen.getByRole('button', { name: 'Manage Members' }),
    screen.getByRole('link', { name: 'Plan Game Session' }),
    screen.getByRole('button', { name: 'Create Event' }),
    screen.getByRole('button', { name: 'Group settings' }),
  ];

  // AMENDED Phase 88.9-64 (X37, owner at N18, 2026-11-13: "a brief flash of dark corners on the
  // tabs"): the top radius is on BOTH tabs now, so the tab being left keeps its corners while its
  // fill fades. Until this plan the test forbade the radius on the inactive tab. The fill, the
  // underline and the no-bottom-radius rule still tell the two apart.
  it('T1 + X37 (88.9): both group tabs carry the top radius; only the active one is filled and underlined, and neither has a bottom radius', async () => {
    await renderHeaderAt('owner');
    const overview = screen.getByRole('button', { name: 'Overview' });
    const library = screen.getByRole('button', { name: 'Library' });
    const expectTopRadiusOnly = (el: HTMLElement, which: string) => {
      expect(tokens(el), `the ${which} tab has no top radius`).toContain('rounded-t-btn');
      expect(tokens(el), `the ${which} tab kept a four-corner radius`).not.toContain('rounded-btn');
      expect(tokens(el).filter((t) => /^rounded-b/.test(t)), `the ${which} tab has a bottom radius`).toEqual([]);
    };
    // AMENDED Phase 89.6-17 (tab-edge, tab-strip): the selected tab's underline is the tab-indicator
    // token (owner pick O-3 = U1; purple-600 measured 2.9867 on the dark page ground, floor 3.0), the
    // fill and ink unchanged; and the two tabs sit in a scroll box (overflow-x-auto) inside the strip
    // line (border-b on its relative parent), with plan 89.6-21's edge fade rendered only while a tab
    // is hidden: jsdom has no ResizeObserver, so nothing overflows here and no fade renders.
    const expectActive = (el: HTMLElement) => {
      expectTopRadiusOnly(el, 'active');
      expect(el).toHaveClass('bg-btn-primary', 'border-b-2', 'border-tab-indicator');
      expect(tokens(el), 'the active tab still underlines on border-btn-primary').not.toContain('border-btn-primary');
    };
    const expectInactive = (el: HTMLElement) => {
      expectTopRadiusOnly(el, 'inactive');
      for (const t of ['bg-btn-primary', 'rounded-btn', 'border-b-2', 'border-btn-primary', 'border-tab-indicator']) {
        expect(tokens(el), `the inactive tab carries ${t}`).not.toContain(t);
      }
    };
    const strip = overview.parentElement as HTMLElement;
    expect(library.parentElement, 'the two tabs do not share one box').toBe(strip);
    expect(strip, 'the tab box does not scroll inside itself').toHaveClass('overflow-x-auto');
    expect(strip.parentElement, 'the strip line is not on the scroll box parent').toHaveClass('relative', 'border-b');
    expect(strip.parentElement!.querySelectorAll('[aria-hidden="true"][data-strip-cue]'), 'an edge fade renders while nothing overflows').toHaveLength(0);
    // Each tab keeps its one-word label whole (shrink-0): min-w-11 replaces the automatic minimum, so
    // without it flex squeezed Overview to two lines at 320 / 200% (CI run 45739112935).
    for (const tab of [overview, library]) expect(tab, 'a tab can be squeezed below its word').toHaveClass('shrink-0');
    expectActive(overview);
    expectInactive(library);
    await userEvent.setup().click(library);
    expectActive(library);
    expectInactive(overview);
  });

  it('F5b (88.9): a 44px Group settings gear with the lucide SVG replaces the one-item kebab', async () => {
    await renderHeaderAt('owner');
    expect(screen.queryByRole('button', { name: 'Group actions' })).toBeNull();
    const gears = screen.getAllByRole('button', { name: 'Group settings' });
    expect(gears).toHaveLength(1);
    const gear = gears[0];
    // AMENDED Phase 89.6-17 (O-9b): owner pick O-9b = B ('The Home gear's look: blue box, white cog')
    // and O-M4 = Fixed+ ('The box stays 44px, and the icon inside grows with the text up to 32px'):
    // the gear wears the Home gear's fill, hover, ink and edge tokens, its box is held at 44px in px,
    // and the cog follows the text (Icon followText, read by its data-follow-text marker; jsdom drops
    // the inline min() size). The 88.9-69 hover pair and the neutral elevated box are gone.
    const HOME_GEAR = ['bg-btn-gear', 'hover:bg-btn-gear-hover', 'text-btn-primary-text', 'border-transparent', 'dark:border-btn-primary'] as const;
    const OLD_GEAR = ['bg-surface-elevated', 'border-line-control', 'hover:bg-btn-secondary-hover', 'min-h-11', 'min-w-11'] as const;
    expect(gear).toHaveClass(...HOME_GEAR, 'border', 'min-h-[44px]', 'min-w-[44px]');
    for (const old of OLD_GEAR) expect(gear, `the gear still carries ${old}`).not.toHaveClass(old);
    expect(gear).not.toHaveClass('hover:bg-surface-hover');
    expect(gear.querySelector('svg[aria-hidden="true"]'), 'the gear has no hidden svg glyph').not.toBeNull();
    expect(gear.querySelector('svg[data-follow-text]'), 'the gear cog does not follow the text (Icon followText)').not.toBeNull();
    expect(gear.textContent ?? '', 'the gear carries a text glyph').not.toMatch(/[⋮⚙]/);
    expect(h.groupSettingsProps).toBeNull();
    await userEvent.setup().click(gear);
    await waitFor(() => expect(h.groupSettingsProps).not.toBeNull());

    // The tinted header's gear is a second whole literal: the same hover on it.
    cleanup();
    (groupsAPI.getGroup as Mock).mockResolvedValue({ id: 'GROUP1', name: 'My Group', background_color: '#722f37' });
    await renderHeaderAt('owner');
    const tintedGear = screen.getByRole('button', { name: 'Group settings' });
    expectRingGround(tintedGear, 'group', 'the tinted gear');
    expect(tintedGear, 'the tinted gear does not wear the Home gear look').toHaveClass(...HOME_GEAR);
    for (const old of OLD_GEAR) expect(tintedGear, `the tinted gear still carries ${old}`).not.toHaveClass(old);
    expect(tintedGear).not.toHaveClass('hover:bg-surface-hover');
    (groupsAPI.getGroup as Mock).mockResolvedValue({ id: 'GROUP1', name: 'My Group' });
  });

  it('G halo (88.9): on a tinted header the four header controls take the group halo; untinted keep the elevated halo', async () => {
    (groupsAPI.getGroup as Mock).mockResolvedValue({ id: 'GROUP1', name: 'My Group', background_color: '#722f37' });
    await renderHeaderAt('owner');
    const host = headerHost();
    // Anti-vacuity: this is the tinted arm, not the themed surface.
    expect(host).toHaveClass('bg-[var(--group-ground-light)]');
    expect(host).toHaveClass('[--group-halo:var(--group-ground-light)]', 'dark:[--group-halo:var(--group-ground)]');
    for (const el of headerControls()) {
      expectRingGround(el, 'group', el.getAttribute('aria-label') ?? el.textContent ?? '');
    }

    cleanup();
    (groupsAPI.getGroup as Mock).mockResolvedValue({ id: 'GROUP1', name: 'My Group' });
    await renderHeaderAt('owner');
    const plain = headerHost();
    expect(plain).toHaveClass('bg-surface-elevated');
    expect(plain.className).not.toContain('--group-halo');
    for (const el of headerControls()) {
      expectRingGround(el, 'elevated', el.getAttribute('aria-label') ?? el.textContent ?? '');
    }
  });

  it('GH-01 seam (88.9): the CTA row right-aligns from sm, the body is capped at max-w-7xl, the first-load Calendar heading is sr-only and the failure-arm one visible', async () => {
    const held = deferred<unknown>();
    (eventsAPI.getGroupEvents as Mock).mockReturnValueOnce(held.promise);
    await renderHeaderAt('owner');
    const row = screen.getByRole('button', { name: 'Manage Members' }).parentElement!;
    expect(tokens(row)).toContain('sm:justify-end');
    expect(tokens(row).filter((t) => /^md:justify-/.test(t)), 'an md-prefixed justify token is left').toEqual([]);
    expect(screen.getByRole('heading', { level: 1 }).closest('.max-w-7xl.mx-auto'), 'the body is not capped').not.toBeNull();
    const loading = screen.getByRole('heading', { level: 2, name: 'Calendar' });
    expect(loading).toHaveClass('sr-only', 'focus-visible:not-sr-only');

    // R-W5 (88.9-RULINGS.md, 2026-11-08): the events-failure arm's heading stays VISIBLE over its banner.
    cleanup();
    (eventsAPI.getGroupEvents as Mock).mockRejectedValue(new ApiError('Request failed', 'internal', 500));
    await renderHeaderAt('owner');
    await screen.findAllByText("Couldn't load this group's events");
    const failed = screen.getByRole('heading', { level: 2, name: 'Calendar' });
    expect(tokens(failed), 'the failure-arm Calendar heading went sr-only').not.toContain('sr-only');
    expect(failed).toHaveClass('text-content-primary');
  });
});

// 88.6.1-55 Task 1 (D-46 / AC-23, R7-M7). The separator is read by TEXT, not by accessible
// name: an aria-hidden separator is still in the DOM, so a role-based "no > in the name" check
// would pass whether or not the attribute exists (the groupPlanning page test's reasoning).
describe('groupHomePage breadcrumb — hidden separator, min-w-0, ring (88.6.1-55: D-46 / R7-M7)', () => {
  it('BH-1. the separator is aria-hidden, the nav carries min-w-0 beside its overflow tokens, and the Home link keeps the house ring', async () => {
    await renderHeaderAt('member');
    const nav = screen.getByRole('navigation', { name: 'Breadcrumb' });

    expect(within(nav).getByText('>')).toHaveAttribute('aria-hidden', 'true');

    const navTokens = nav.className.split(/\s+/);
    for (const token of ['inline-block', 'max-w-full', 'wrap-break-word', 'min-w-0']) {
      expect(navTokens).toContain(token);
    }

    // The preservation half: the Home link already carried the ring (DECISION Phase 88.3-17).
    const homeTokens = within(nav).getByRole('link', { name: 'Home' }).className.split(/\s+/);
    expect(homeTokens).toContain('focus:outline-hidden');
    expectFocusRing(homeTokens, 'Home');
  });

  // 89.6-17 R17 (2026-11-26). jsdom lays nothing out, so this pins the STRUCTURE the rule needs; the
  // rendered proof is the sweep row R07-long in its 320 x 568 normal-text cell.
  // The marker is at src/app/groupHomePage/page.js ("DECISION Phase 89.6-17 (group-crumbs, R17)").
  it('BH-2 (89.6-17 R17): the crumbs are whole items, the separator ends the Home item, and nothing stands before the name in its own item', async () => {
    await renderHeaderAt('member');
    const nav = screen.getByRole('navigation', { name: 'Breadcrumb' });

    const box = nav.firstElementChild as HTMLElement | null;
    expect(box, 'the nav has no crumb box').not.toBeNull();
    expect(nav.children, 'the nav holds something beside the crumb box').toHaveLength(1);
    expect(box!.className.split(/\s+/), 'the crumb box is not the house crumbs block').toContain('bb-crumbs');

    const items = Array.from(box!.children);
    expect(items, 'the crumb box does not hold exactly two items (Home with its separator, the group name)').toHaveLength(2);
    const [homeItem, nameItem] = items;

    const separator = within(nav).getByText('>');
    expect(homeItem.contains(within(nav).getByRole('link', { name: 'Home' })), 'the Home link is not in the first item').toBe(true);
    expect(homeItem.contains(separator), 'the separator is not in the Home item: it would take room on the name\'s line').toBe(true);
    expect(separator.previousElementSibling, 'the separator does not follow the Home link').toBe(within(nav).getByRole('link', { name: 'Home' }));
    // The gap before the separator is its own margin; the gap after it is the block's column gap.
    const separatorTokens = separator.className.split(/\s+/);
    expect(separatorTokens, 'the separator lost its left margin').toContain('ml-2');
    for (const token of ['mx-2', 'mr-2']) expect(separatorTokens, `the separator carries ${token}: 8px more before the name`).not.toContain(token);

    const current = nameItem.querySelector('[aria-current="page"]');
    expect(current, 'the group name is not in the second item').not.toBeNull();
    expect(nameItem.textContent, 'the second item holds more than the group name').toBe(current!.textContent);
    expect(nameItem.firstElementChild, 'something stands before the group name in its item').toBe(current);
  });
});

// 88.6.1-55 Task 3 (Req 9; D-09a / D-37 precedent). Every absence below is asserted synchronously
// after act returns, never inside waitFor (CF-26): a waitFor around an absence passes on its
// first tick.
describe('groupHomePage games refresh keeps the page (88.6.1-55: Req 9, D-09a / D-37 precedent)', () => {
  const gamesFailure = () => new ApiError('Request failed', 'internal', 500);

  it('GR-1. an event created from the page refreshes the games without replacing the page', async () => {
    await renderHeaderAt('owner');
    const before = screen.getByRole('link', { name: 'Plan Game Session' });
    const refresh = deferred<unknown[]>();
    (listsAPI.getGroupGames as Mock).mockReturnValueOnce(refresh.promise);

    await act(async () => {
      void h.createEventProps!.onEventCreated({ id: 'e-new' });
    });

    expect(screen.queryByText('Loading games...')).toBeNull();
    expect(screen.getByRole('link', { name: 'Plan Game Session' })).toBe(before);
    expect(listsAPI.getGroupGames as Mock).toHaveBeenCalledTimes(2);

    const game = { id: 'game-1', name: 'Azul' };
    await act(async () => {
      refresh.resolve([game]);
    });
    expect(h.gamesListProps!.games).toEqual([game]);
  });

  it('GR-2. Try again keeps the page AND the banner until the answer, and resolves the outcome', async () => {
    (listsAPI.getGroupGames as Mock).mockRejectedValueOnce(gamesFailure());
    await renderHeaderAt('owner');
    expect(h.gamesListProps!.errorState.showError).toBe(true);
    expect(h.gamesListProps!.games).toEqual([]);
    const before = screen.getByRole('link', { name: 'Plan Game Session' });

    const firstRetry = deferred<unknown[]>();
    (listsAPI.getGroupGames as Mock).mockReturnValueOnce(firstRetry.promise);
    let p1!: Promise<unknown>;
    await act(async () => {
      p1 = h.gamesListProps!.errorState.retry();
    });

    // In flight: the page stays mounted and the banner stays (its label and focus live there).
    expect(screen.queryByText('Loading games...')).toBeNull();
    expect(screen.getByRole('link', { name: 'Plan Game Session' })).toBe(before);
    expect(h.gamesListProps!.errorState.showError).toBe(true);

    await act(async () => {
      firstRetry.reject(gamesFailure());
    });
    await expect(p1).resolves.toMatchObject({ isError: true });
    expect(h.gamesListProps!.errorState.showError).toBe(true);

    const game = { id: 'game-1', name: 'Azul' };
    (listsAPI.getGroupGames as Mock).mockResolvedValueOnce([game]);
    let p2!: Promise<unknown>;
    await act(async () => {
      p2 = h.gamesListProps!.errorState.retry();
      await p2;
    });
    await expect(p2).resolves.toMatchObject({ isError: false });
    expect(h.gamesListProps!.errorState.showError).toBe(false);
    expect(h.gamesListProps!.games).toEqual([game]);
  });

  it('GR-3. a switch to another group still names what is loading until that group settles', async () => {
    const { rerender } = await renderHeaderAt('owner');
    const otherGroup = deferred<unknown[]>();
    (listsAPI.getGroupGames as Mock).mockReturnValueOnce(otherGroup.promise);

    h.search = 'id=GROUP2';
    rerender(<GroupHomePage />);

    expect(await screen.findByText('Loading games...')).toBeInTheDocument();
    await expectSpokenByHiddenRegion('Loading games…');
    await act(async () => {
      otherGroup.resolve([]);
    });
  });

  it('GR-4. only the newest request writes: an older answer, or an older failure, lands nowhere but the log', async () => {
    const gameA = { id: 'game-a', name: 'Older' };
    const gameB = { id: 'game-b', name: 'Newer' };

    // Arm 1: an older SUCCESS that settles last is dropped.
    await renderHeaderAt('owner');
    const a1 = deferred<unknown[]>();
    const b1 = deferred<unknown[]>();
    (listsAPI.getGroupGames as Mock).mockReturnValueOnce(a1.promise).mockReturnValueOnce(b1.promise);
    await act(async () => {
      void h.createEventProps!.onEventCreated({ id: 'e-1' });
    });
    await act(async () => {
      void h.createEventProps!.onEventCreated({ id: 'e-2' });
    });
    await act(async () => {
      b1.resolve([gameB]);
    });
    await act(async () => {
      a1.resolve([gameA]);
    });
    expect(h.gamesListProps!.games).toEqual([gameB]);
    expect(screen.queryByText('Loading games...')).toBeNull();

    cleanup();

    // Arm 2 (seam pass S7-1): an older FAILURE that settles last writes no error, but is LOGGED
    // first (the house log-first order).
    const infoSpy = vi.spyOn(logger, 'info');
    await renderHeaderAt('owner');
    const a2 = deferred<unknown[]>();
    const b2 = deferred<unknown[]>();
    (listsAPI.getGroupGames as Mock).mockReturnValueOnce(a2.promise).mockReturnValueOnce(b2.promise);
    await act(async () => {
      void h.createEventProps!.onEventCreated({ id: 'e-3' });
    });
    await act(async () => {
      void h.createEventProps!.onEventCreated({ id: 'e-4' });
    });
    await act(async () => {
      b2.resolve([gameB]);
    });
    await act(async () => {
      a2.reject(gamesFailure());
    });
    expect(h.gamesListProps!.games).toEqual([gameB]);
    expect(h.gamesListProps!.errorState.showError).toBe(false);
    expect(infoSpy.mock.calls.some(([msg]) => msg === 'Error fetching games:')).toBe(true);
    infoSpy.mockRestore();
  });
});

// 88.6.1-55 Task 4 (W051 / AC-35, LATENT-AND-DEAD-RULING item 1, owner 2026-10-03: TIDY). The
// kebab asks the owner/admin question ONCE: the wrapper. The role variable's name is read from the
// page's own declaration rather than spelled here, so no suite names it (AC-35: it occurs in no
// file but the page). The three role tests above stay the behaviour pins.
// AMENDED Phase 88.9-31 (owner pick F5b, 88.9-PICKS-B5.json): the kebab became the Group settings
// gear, so KB-1 reads the gear's opening tag inside the same wrapper; the page mounts no KebabMenu.
describe('groupHomePage kebab — one role check (88.6.1-55: W051 / AC-35)', () => {
  it('KB-1. the Group settings gear sits inside the one owner/admin wrapper with no inner role check', () => {
    const src = withoutComments(fs.readFileSync(path.join(__dirname, 'page.js'), 'utf8'));
    const decl = /const\s+([A-Za-z_$][\w$]*)\s*=\s*userRole === 'owner' \|\| userRole === 'admin';/.exec(src);
    expect(decl).not.toBeNull();
    const roleVar = decl![1];

    expect([...src.matchAll(/<KebabMenu(?=[\s>/])/g)], 'the page still mounts a KebabMenu').toHaveLength(0);
    const named = src.indexOf('aria-label="Group settings"');
    expect(named, 'no element is named Group settings').toBeGreaterThan(-1);
    expect(src.indexOf('aria-label="Group settings"', named + 1), 'two elements are named Group settings').toBe(-1);
    const tag = readOpeningTag(src, src.lastIndexOf('<button', named));
    expect(tag).not.toBeNull();
    expect(tag!).toContain('aria-label="Group settings"');
    expect(tag!).not.toContain(roleVar);

    // The wrapper still encloses the gear's div: the role variable, then the div, then the gear.
    // AMENDED Phase 89.6-17 (title-icon): the gear's div is the title row's bb-row-end slot (it was
    // shrink-0), so the gear moves under the title when the two do not fit; the wrapper is unchanged.
    expect(src).toMatch(
      new RegExp(`\\{\\s*${roleVar}\\s*&&\\s*\\(\\s*<div className="bb-row-end relative z-20">\\s*<button\\b`),
    );
  });
});

/* ============================================================================================
 * 88.6.1-71 Task 1 — the page's two first-load failures (Req 9, owner rulings 2026-10-05, D-47).
 * A failed members load used to leave "Loading group…" up forever; a failed events load rendered
 * an empty calendar. Both are now tracked through `useFetchErrorState`, newest run wins, the
 * error clears only on the newest success, and `retained` comes from plan 88.6.1-70's
 * `useRetainedContent` (contract C10: an access or gone answer is never kept on screen). The two
 * titles are copy rows G7 / G8 (D-47), written here as literals.
 * ========================================================================================== */
describe('groupHomePage load failures (88.6.1-71: Req 9, owner rulings 2026-10-05)', () => {
  const G7 = "Couldn't load this group";
  const G8 = "Couldn't load this group's events";
  const internal = () => new ApiError('Request failed', 'internal', 500);
  const membersCalls = () => (groupsAPI.getGroupMembers as Mock).mock.calls.length;
  const eventsCalls = () => (eventsAPI.getGroupEvents as Mock).mock.calls.length;
  const statusHolds = (text: string) => screen.getAllByRole('status').some((r) => r.textContent === text);
  const resolveIdentity = () => {
    h.selfUuid = SELF_UUID;
    h.isPending = false;
  };

  it('MB-1. a failed first members load shows the group banner instead of an endless loading line', async () => {
    resolveIdentity();
    (groupsAPI.getGroupMembers as Mock).mockRejectedValue(internal());
    render(<GroupHomePage />);
    await screen.findAllByText(G7);
    expectNoLoadingLine();
    expect(screen.getAllByRole('button', { name: 'Try again' })).toHaveLength(1);
    expect(pushSpy).not.toHaveBeenCalled();
    expect(listsAPI.getGroupGames as Mock).not.toHaveBeenCalled();
  });

  it('MB-2. a failed Try again keeps focus and speaks the title again; a good one loads the page, focus inside main', async () => {
    resolveIdentity();
    (groupsAPI.getGroupMembers as Mock)
      .mockRejectedValueOnce(internal())
      .mockRejectedValueOnce(internal())
      .mockResolvedValue(ROSTER);
    renderInMain();
    await screen.findAllByText(G7);
    const user = userEvent.setup();
    const button = screen.getByRole('button', { name: 'Try again' });

    await user.click(button);
    await waitFor(() => expect(membersCalls()).toBe(2));
    await waitFor(() => expect(button).toHaveTextContent('Try again'));
    await waitFor(() => expect(statusHolds(G7)).toBe(true));
    expect(button.isConnected).toBe(true);
    expect(document.activeElement).toBe(button);

    await user.click(button);
    await screen.findByRole('link', { name: 'Plan Game Session' });
    expect(screen.queryAllByText(G7)).toHaveLength(0);
    await waitFor(() => {
      expect(document.activeElement).not.toBe(document.body);
      expect(document.querySelector('main')!.contains(document.activeElement)).toBe(true);
    });
  });

  it('MB-3. a members answer that is not a list shows the group banner', async () => {
    resolveIdentity();
    (groupsAPI.getGroupMembers as Mock).mockResolvedValue({ unexpected: true });
    render(<GroupHomePage />);
    await screen.findAllByText(G7);
    expectNoLoadingLine();
  });

  it('MB-4. a removal (403) still redirects first and never shows the group banner', async () => {
    resolveIdentity();
    (groupsAPI.getGroupMembers as Mock).mockRejectedValue(new ApiError('Forbidden', 'forbidden', 403));
    render(<GroupHomePage />);
    await waitFor(() =>
      expect(pushSpy.mock.calls.some(([url]) => String(url).startsWith('/?removedFrom='))).toBe(true)
    );
    expect(screen.queryAllByText(G7)).toHaveLength(0);
  });

  it('MB-5. a failed members refresh keeps the member list (C1)', async () => {
    await renderHeaderAt('owner');
    expect(screen.getByText(/2 members/)).toBeInTheDocument();
    const before = screen.getByRole('link', { name: 'Plan Game Session' });
    (groupsAPI.getGroupMembers as Mock).mockRejectedValueOnce(internal());
    await act(async () => {
      await h.manageMembersProps!.onMembersUpdated();
    });
    expect(screen.getByText(/2 members/)).toBeInTheDocument();
    expect(h.gamesListProps!.members).toHaveLength(2);
    expect(screen.queryAllByText(G7)).toHaveLength(0);
    expect(screen.getByRole('link', { name: 'Plan Game Session' })).toBe(before);
  });

  it('MB-6. only the newest members run writes; an overtaken failure is still logged', async () => {
    const infoSpy = vi.spyOn(logger, 'info');
    await renderHeaderAt('owner');
    const a = deferred<unknown>();
    const b = deferred<unknown>();
    const callsBefore = membersCalls();
    (groupsAPI.getGroupMembers as Mock).mockReturnValueOnce(a.promise).mockReturnValueOnce(b.promise);
    await act(async () => {
      void h.manageMembersProps!.onMembersUpdated();
    });
    await act(async () => {
      void h.manageMembersProps!.onMembersUpdated();
    });
    // A direct caller never joins a pending run (IF-1's other half): both reached the request.
    expect(membersCalls()).toBe(callsBefore + 2);
    await act(async () => {
      b.resolve(ROSTER3);
    });
    await act(async () => {
      a.reject(internal());
    });
    expect(screen.getByText(/3 members/)).toBeInTheDocument();
    expect(h.gamesListProps!.members).toHaveLength(3);
    expect(screen.queryAllByText(G7)).toHaveLength(0);
    expect(infoSpy.mock.calls.some(([msg]) => msg === 'Error fetching group members:')).toBe(true);
    expect(screen.queryAllByText(RF1)).toHaveLength(0);
    infoSpy.mockRestore();
  });

  // AMENDED Phase 88.9-26 (O22d): a 401 banner shows Sign in in place of Try again, so this test
  // now pins the Sign in link and no Try again, and drives the recovery by tab returns (the real
  // trigger while the banner replaces the page) instead of Try again presses.
  it('MB-7. a 401 members refresh replaces the loaded page with the group banner until a load succeeds (C10)', async () => {
    window.history.pushState({}, '', '/groupHomePage?id=GROUP1');
    try {
      await renderHeaderAt('owner', { inMain: true });
      expect(screen.getByText(/2 members/)).toBeInTheDocument();
      // AMENDED Phase 88.9-40 (SESSION-01): a 401 refresh now redirects once (the shared guard), so this
      // test sets the latch AFTER the page has loaded (a load that succeeds clears a latch set before
      // it) and pins the DECLINED arm — the banner property it always held.
      window.sessionStorage.setItem(signInLatchKey(window.location), '1');
      const err = new ApiError('Unauthorized', 'unauthorized', 401);
      (groupsAPI.getGroupMembers as Mock).mockRejectedValueOnce(err);
      await act(async () => {
        await h.manageMembersProps!.onMembersUpdated();
      });
      await screen.findAllByText(G7);
      expect(screen.getAllByText(getFetchErrorMessage(err)).length).toBeGreaterThan(0);
      expect(screen.getByRole('link', { name: 'Sign in' })).toHaveAttribute(
        'href',
        '/api/auth/login?returnTo=%2FgroupHomePage%3Fid%3DGROUP1'
      );
      expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull();
      expect(screen.queryByText(/2 members/)).toBeNull();
      expect(screen.queryByRole('link', { name: 'Plan Game Session' })).toBeNull();
      expect(pushSpy).not.toHaveBeenCalled();
      expect(screen.queryAllByText(RF1)).toHaveLength(0);

      // A tab return whose load fails keeps the banner (C10); that failure is not a 401, so the
      // banner's control is Try again again.
      const callsBefore = membersCalls();
      (groupsAPI.getGroupMembers as Mock).mockRejectedValueOnce(internal());
      await act(async () => {
        fireVisibility('visible');
      });
      await waitFor(() => expect(membersCalls()).toBe(callsBefore + 1));
      await waitFor(() => expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument());
      expect(screen.queryByRole('link', { name: 'Sign in' })).toBeNull();
      expect(screen.getAllByText(G7).length).toBeGreaterThan(0);
      expect(screen.queryByText(/2 members/)).toBeNull();

      // A second tab return whose load succeeds brings the page back.
      (groupsAPI.getGroupMembers as Mock).mockResolvedValueOnce(ROSTER);
      await act(async () => {
        fireVisibility('visible');
      });
      await screen.findByRole('link', { name: 'Plan Game Session' });
      expect(screen.getByText(/2 members/)).toBeInTheDocument();
      expect(membersCalls()).toBe(callsBefore + 2);
    } finally {
      window.history.pushState({}, '', '/');
    }
  });

  // A-57 (88.6.1 code review): each slot's error and the membership check belong to the group they
  // were read for, so a same-mount switch to another group (history back/forward) never shows
  // group A's failure as group B's banner, nor paints B with A's member data.
  it("MB-8. a switch to another group while A's members refresh is failing shows B's loading line, not A's banner", async () => {
    const { rerender } = await renderHeaderAt('owner');
    (groupsAPI.getGroupMembers as Mock).mockRejectedValueOnce(internal());
    await act(async () => {
      await h.manageMembersProps!.onMembersUpdated();
    });
    // A's refresh failed over a loaded list: the list is kept, no banner.
    expect(screen.getByText(/2 members/)).toBeInTheDocument();
    expect(screen.queryAllByText(G7)).toHaveLength(0);

    const bMembers = deferred<unknown>();
    (groupsAPI.getGroupMembers as Mock).mockReturnValueOnce(bMembers.promise);
    (groupsAPI.getGroup as Mock).mockResolvedValue({ id: 'GROUP2', name: 'Other Group' });
    h.search = 'id=GROUP2';
    rerender(<GroupHomePage />);

    // B's group record lands while B's members are still open: B is LOADING, never A's banner,
    // and never B's header over A's member list.
    await waitFor(() => expect(groupsAPI.getGroup).toHaveBeenCalledWith('GROUP2'));
    await act(async () => {});
    expect(screen.queryAllByText(G7)).toHaveLength(0);
    expect(visibleLoadingLine()).toBeInTheDocument();
    expect(screen.queryByText(/2 members/)).toBeNull();

    await act(async () => {
      bMembers.resolve(ROSTER3);
    });
    await screen.findByText(/3 members/);
    expect(screen.queryAllByText(G7)).toHaveLength(0);
  });

  it('EV-1. a failed first events load shows the Calendar heading and the events banner, never an empty calendar', async () => {
    (eventsAPI.getGroupEvents as Mock).mockRejectedValue(internal());
    await renderHeaderAt('owner');
    const [title] = await screen.findAllByText(G8);
    const heading = screen.getByRole('heading', { level: 2, name: 'Calendar' });
    expect(heading.compareDocumentPosition(title) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.queryByTestId('calendar-stub')).toBeNull();
  });

  it('EV-2. a failed Try again keeps focus and speaks the title again; a good one brings the calendar back, focus on its heading', async () => {
    resolveIdentity();
    (eventsAPI.getGroupEvents as Mock)
      .mockRejectedValueOnce(internal())
      .mockRejectedValueOnce(internal())
      .mockResolvedValue([EV_A]);
    renderInMain();
    await screen.findByRole('link', { name: 'Plan Game Session' });
    await screen.findAllByText(G8);
    const user = userEvent.setup();
    const button = screen.getByRole('button', { name: 'Try again' });

    await user.click(button);
    await waitFor(() => expect(eventsCalls()).toBe(2));
    await waitFor(() => expect(button).toHaveTextContent('Try again'));
    await waitFor(() => expect(statusHolds(G8)).toBe(true));
    expect(button.isConnected).toBe(true);
    expect(document.activeElement).toBe(button);

    await user.click(button);
    await screen.findByTestId('calendar-stub');
    expect(h.calendarProps!.events).toEqual([EV_A]);
    expect(screen.queryAllByText(G8)).toHaveLength(0);
    await waitFor(() => expect(document.activeElement).toBe(h.calendarProps!.headingRef!.current));
    expect(document.activeElement).not.toBe(document.body);
  });

  it('EV-3. a failed events refresh keeps the calendar and its events (C1)', async () => {
    (eventsAPI.getGroupEvents as Mock).mockResolvedValueOnce([EV_A]);
    await renderHeaderAt('owner');
    await waitFor(() => expect(h.calendarProps!.events).toEqual([EV_A]));
    const first = h.calendarProps!.events;
    (eventsAPI.getGroupEvents as Mock).mockRejectedValueOnce(internal());
    await act(async () => {
      await h.createEventProps!.onEventCreated({ id: 'e-new' });
    });
    expect(screen.getByTestId('calendar-stub')).toBeInTheDocument();
    expect(h.calendarProps!.events).toBe(first);
    expect(screen.queryAllByText(G8)).toHaveLength(0);
  });

  it('EV-4. only the newest events run writes; an overtaken failure is still logged', async () => {
    const infoSpy = vi.spyOn(logger, 'info');
    (eventsAPI.getGroupEvents as Mock).mockResolvedValueOnce([EV_A]);
    await renderHeaderAt('owner');
    await waitFor(() => expect(h.calendarProps!.events).toEqual([EV_A]));
    const a = deferred<unknown>();
    const b = deferred<unknown>();
    (eventsAPI.getGroupEvents as Mock).mockReturnValueOnce(a.promise).mockReturnValueOnce(b.promise);
    await act(async () => {
      void h.createEventProps!.onEventCreated({ id: 'e-1' });
    });
    await act(async () => {
      void h.createEventProps!.onEventCreated({ id: 'e-2' });
    });
    await act(async () => {
      b.resolve([EV_B]);
    });
    await act(async () => {
      a.reject(internal());
    });
    expect(h.calendarProps!.events).toEqual([EV_B]);
    expect(screen.queryAllByText(G8)).toHaveLength(0);
    expect(infoSpy.mock.calls.some(([msg]) => msg === 'Error fetching group events:')).toBe(true);
    expect(screen.queryAllByText(RF1)).toHaveLength(0);
    infoSpy.mockRestore();
  });

  it('EV-5. a 401 or a 403 events refresh replaces the loaded calendar with the events banner (C10)', async () => {
    for (const err of [
      new ApiError('Unauthorized', 'unauthorized', 401),
      new ApiError('Forbidden', 'forbidden', 403),
    ]) {
      (eventsAPI.getGroupEvents as Mock).mockResolvedValueOnce([EV_A]);
      await renderHeaderAt('owner');
      await waitFor(() => expect(h.calendarProps!.events).toEqual([EV_A]));
      (eventsAPI.getGroupEvents as Mock).mockRejectedValueOnce(err);
      await act(async () => {
        await h.createEventProps!.onEventCreated({ id: 'e-new' });
      });
      await screen.findAllByText(G8);
      expect(screen.getAllByText(messageBesideRetry(getFetchErrorMessage(err))).length).toBeGreaterThan(0);
      expect(screen.queryByTestId('calendar-stub')).toBeNull();
      // The events fetch has no removal arm: a 403 here is the banner, never a redirect.
      expect(pushSpy).not.toHaveBeenCalled();
      expect(screen.queryAllByText(RF1)).toHaveLength(0);
      cleanup();
    }
  });

  it('IF-1. a Try again pressed while a tab-return run is held joins that run instead of sending another', async () => {
    const user = userEvent.setup();

    // Members arm.
    resolveIdentity();
    (groupsAPI.getGroupMembers as Mock).mockRejectedValueOnce(internal());
    render(<GroupHomePage />);
    await screen.findAllByText(G7);
    const membersBefore = membersCalls();
    const heldMembers = deferred<unknown>();
    (groupsAPI.getGroupMembers as Mock).mockReturnValueOnce(heldMembers.promise);
    await act(async () => {
      fireVisibility('visible');
    });
    expect(membersCalls()).toBe(membersBefore + 1);
    await user.click(screen.getByRole('button', { name: 'Try again' }));
    expect(membersCalls()).toBe(membersBefore + 1);
    await act(async () => {
      heldMembers.resolve(ROSTER);
    });
    await screen.findByRole('link', { name: 'Plan Game Session' });
    expect(screen.queryAllByText(G7)).toHaveLength(0);

    cleanup();

    // Events arm.
    (eventsAPI.getGroupEvents as Mock).mockRejectedValueOnce(internal());
    render(<GroupHomePage />);
    await screen.findByRole('link', { name: 'Plan Game Session' });
    await screen.findAllByText(G8);
    const eventsBefore = eventsCalls();
    const heldEvents = deferred<unknown>();
    (eventsAPI.getGroupEvents as Mock).mockReturnValueOnce(heldEvents.promise);
    await act(async () => {
      fireVisibility('visible');
    });
    expect(eventsCalls()).toBe(eventsBefore + 1);
    await user.click(screen.getByRole('button', { name: 'Try again' }));
    expect(eventsCalls()).toBe(eventsBefore + 1);
    await act(async () => {
      heldEvents.resolve([EV_A]);
    });
    await screen.findByTestId('calendar-stub');
    expect(screen.queryAllByText(G8)).toHaveLength(0);
  });
});

/* ============================================================================================
 * 88.6.1-71 Task 2 — a failed REFRESH keeps what was on screen under plan 88.6.1-70's shared notice
 * (AC-29, RF1, owner ruling 2026-10-05; ruling Y: an events list that loaded empty is retained),
 * removal first (C10), focus never falls to the page body when the app's own retry withdraws
 * content (C12, two guards), and the members notice is re-presented when the Manage Members
 * dialog closes over it (review r2 #236).
 * ========================================================================================== */
describe('groupHomePage refresh notice (88.6.1-71: AC-29, RF1, ruling Y, 88.6.1-70 contract C8 / C10 / C12)', () => {
  const internal = () => new ApiError('Request failed', 'internal', 500);
  /** The visible RF1 line: the RF1 text outside the `role="status"` node. */
  const visibleRf1 = () => screen.getAllByText(RF1).find((el) => !el.closest('[role="status"]'))!;
  // Re-pointed by plan 88.6.1-88 (close ruling P-78): a notice's region now says its section name
  // first, so the region is the innermost `role="status"` node whose text ENDS with RF1.
  const rf1Region = () =>
    Array.from(document.querySelectorAll('[role="status"]')).find(
      (el) => (el.textContent ?? '').endsWith(RF1) && !el.querySelector('[role="status"]')
    )!;
  const follows = (a: Node, b: Node) => Boolean(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);
  const overview = () => screen.getByRole('button', { name: 'Overview' });
  const loadEvents = async (events: unknown[]) => {
    (eventsAPI.getGroupEvents as Mock).mockResolvedValueOnce(events);
    await renderHeaderAt('owner', { inMain: true });
    await waitFor(() => expect(h.calendarProps!.events).toEqual(events));
  };
  const failMembersRefresh = async (err: unknown = internal()) => {
    (groupsAPI.getGroupMembers as Mock).mockRejectedValueOnce(err);
    await act(async () => {
      await h.manageMembersProps!.onMembersUpdated();
    });
  };
  const failEventsRefresh = async (err: unknown = internal()) => {
    (eventsAPI.getGroupEvents as Mock).mockRejectedValueOnce(err);
    await act(async () => {
      await h.createEventProps!.onEventCreated({ id: 'e-new' });
    });
  };

  it('RF-1. a failed members refresh keeps the page and shows RF1 between the header and the tabs; Retry lands on the h1', async () => {
    await renderHeaderAt('owner', { inMain: true });
    const regionsBefore = screen.getAllByRole('status');
    await failMembersRefresh();
    expect(screen.getAllByText(RF1).length).toBeGreaterThan(0);
    await waitFor(() => expect(regionsBefore).toContain(rf1Region()));
    expect(screen.getByText(/2 members/)).toBeInTheDocument();
    expect(follows(screen.getByRole('link', { name: 'Plan Game Session' }), visibleRf1())).toBe(true);
    expect(follows(visibleRf1(), overview())).toBe(true);
    expect(screen.queryAllByText("Couldn't load this group")).toHaveLength(0);

    (groupsAPI.getGroupMembers as Mock).mockResolvedValueOnce(ROSTER);
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Retry' }));
    await waitFor(() => expect(screen.queryAllByText(RF1)).toHaveLength(0));
    expect(screen.getByText(/2 members/)).toBeInTheDocument();
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('heading', { level: 1 })));
  });

  it('RF-2. a failed events refresh keeps the calendar and shows RF1 above it; Retry lands on the Calendar heading', async () => {
    await loadEvents([EV_A]);
    const first = h.calendarProps!.events;
    const regionsBefore = screen.getAllByRole('status');
    await failEventsRefresh();
    expect(screen.getAllByText(RF1).length).toBeGreaterThan(0);
    await waitFor(() => expect(regionsBefore).toContain(rf1Region()));
    expect(h.calendarProps!.events).toBe(first);
    expect(follows(overview(), visibleRf1())).toBe(true);
    expect(follows(visibleRf1(), screen.getByTestId('calendar-stub'))).toBe(true);
    expect(screen.queryAllByText("Couldn't load this group's events")).toHaveLength(0);

    (eventsAPI.getGroupEvents as Mock).mockResolvedValueOnce([EV_A, EV_B]);
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Retry' }));
    await waitFor(() => expect(screen.queryAllByText(RF1)).toHaveLength(0));
    expect(h.calendarProps!.events).toHaveLength(2);
    await waitFor(() => expect(document.activeElement).toBe(h.calendarProps!.headingRef!.current));
  });

  it('RF-3. a removal (403) on a members refresh still redirects and never shows RF1 (C10)', async () => {
    await renderHeaderAt('owner');
    await failMembersRefresh(new ApiError('Forbidden', 'forbidden', 403));
    // 88.6.1 code review CR-4 / A-69: the redirect carries the group's ID, never its name — the
    // home page treats the param as presence only and shows a fixed sentence.
    expect(pushSpy).toHaveBeenCalledWith('/?removedFrom=GROUP1');
    expect(screen.queryAllByText(RF1)).toHaveLength(0);
    expect(screen.getByText(/2 members/)).toBeInTheDocument();
  });

  it('RF-4. an events list that loaded EMPTY is kept under RF1, never the events banner (ruling Y)', async () => {
    await loadEvents([]);
    expect(h.calendarProps!.events).toHaveLength(0);
    const first = h.calendarProps!.events;
    const regionsBefore = screen.getAllByRole('status');
    await failEventsRefresh();
    expect(screen.getAllByText(RF1).length).toBeGreaterThan(0);
    await waitFor(() => expect(regionsBefore).toContain(rf1Region()));
    expect(screen.getByTestId('calendar-stub')).toBeInTheDocument();
    expect(h.calendarProps!.events).toBe(first);
    expect(screen.queryAllByText("Couldn't load this group's events")).toHaveLength(0);
    expect(follows(visibleRf1(), screen.getByTestId('calendar-stub'))).toBe(true);
  });

  it('RF-5. a network failure on either refresh is RF1 over the kept content (C8 e, the transient half)', async () => {
    await renderHeaderAt('owner');
    await failMembersRefresh(new ApiError('offline', 'network', 0));
    expect(screen.getAllByText(RF1).length).toBeGreaterThan(0);
    expect(screen.getByText(/2 members/)).toBeInTheDocument();
    expect(screen.queryAllByText("Couldn't load this group")).toHaveLength(0);
    expect(pushSpy).not.toHaveBeenCalled();
    cleanup();

    await loadEvents([EV_A]);
    await failEventsRefresh(new ApiError('offline', 'network', 0));
    expect(screen.getAllByText(RF1).length).toBeGreaterThan(0);
    expect(screen.getByTestId('calendar-stub')).toBeInTheDocument();
    expect(h.calendarProps!.events).toEqual([EV_A]);
    expect(screen.queryAllByText("Couldn't load this group's events")).toHaveLength(0);
  });

  it('RF-6. a members refresh nobody pressed never drops focus to the body (C8 f / C12)', async () => {
    // (f1) an unpressed 401 withdraws the page while a control inside it holds focus.
    await renderHeaderAt('owner', { inMain: true });
    await failMembersRefresh();
    expect(screen.getAllByText(RF1).length).toBeGreaterThan(0);
    const link = screen.getByRole('link', { name: 'Plan Game Session' });
    act(() => link.focus());
    expect(document.activeElement).toBe(link);
    // AMENDED Phase 88.9-40 (SESSION-01): a 401 refresh now redirects once (the shared guard), so this
    // test sets the latch AFTER the page has loaded (a load that succeeds clears a latch set before
    // it) and pins the DECLINED arm — the banner property it always held.
    window.sessionStorage.setItem(signInLatchKey(window.location), '1');
    (groupsAPI.getGroupMembers as Mock).mockRejectedValueOnce(new ApiError('Unauthorized', 'unauthorized', 401));
    await act(async () => {
      fireVisibility('visible');
    });
    await screen.findAllByText("Couldn't load this group");
    expect(screen.queryByRole('link', { name: 'Plan Game Session' })).toBeNull();
    expect(screen.queryByText(/2 members/)).toBeNull();
    await act(async () => {});
    // AMENDED Phase 88.9-52 (A-04): the banner frame now carries the page's one level-1 heading
    // (screen readers only), so the page floor's own order (main h1, then main) lands on it.
    await waitFor(() => expect(document.activeElement).toBe(document.querySelector('main h1')));
    expect(document.activeElement).toHaveTextContent('Group');
    expect(document.activeElement).not.toBe(document.body);
    cleanup();

    // (f2) an unpressed success removes the focused Retry.
    await renderHeaderAt('owner', { inMain: true });
    await failMembersRefresh();
    const retry = screen.getByRole('button', { name: 'Retry' });
    act(() => retry.focus());
    (groupsAPI.getGroupMembers as Mock).mockResolvedValueOnce(ROSTER);
    await act(async () => {
      fireVisibility('visible');
    });
    await waitFor(() => expect(screen.queryAllByText(RF1)).toHaveLength(0));
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('heading', { level: 1 })));
  });

  it('RF-7. an events refresh nobody pressed never drops focus to the body (C8 f / C12)', async () => {
    // (f1) an unpressed 403 withdraws the calendar while a control inside it holds focus.
    await loadEvents([EV_A]);
    await failEventsRefresh();
    expect(screen.getAllByText(RF1).length).toBeGreaterThan(0);
    const stubDay = screen.getByRole('button', { name: 'Stub day' });
    act(() => stubDay.focus());
    (eventsAPI.getGroupEvents as Mock).mockRejectedValueOnce(new ApiError('Forbidden', 'forbidden', 403));
    await act(async () => {
      fireVisibility('visible');
    });
    await screen.findAllByText("Couldn't load this group's events");
    expect(screen.queryByTestId('calendar-stub')).toBeNull();
    await act(async () => {});
    await waitFor(() =>
      expect(document.activeElement).toBe(screen.getByRole('heading', { level: 2, name: 'Calendar' }))
    );
    expect(document.activeElement).not.toBe(screen.getByRole('heading', { level: 1 }));
    cleanup();

    // (f2) an unpressed success removes the focused Retry.
    await loadEvents([EV_A]);
    await failEventsRefresh();
    const retry = screen.getByRole('button', { name: 'Retry' });
    act(() => retry.focus());
    (eventsAPI.getGroupEvents as Mock).mockResolvedValueOnce([EV_A, EV_B]);
    await act(async () => {
      fireVisibility('visible');
    });
    await waitFor(() => expect(screen.queryAllByText(RF1)).toHaveLength(0));
    await waitFor(() => expect(document.activeElement).toBe(h.calendarProps!.headingRef!.current));
  });

  it('RF-8. a members refresh that fails behind the open Manage Members dialog fills a region the dialog does not hide; the close re-presents nothing', async () => {
    await renderHeaderAt('owner', { inMain: true });
    const regionsBefore = screen.getAllByRole('status');
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Manage Members' }));
    await screen.findByRole('dialog');
    // Measured premise: the dialog hides the page around it (Radix -> aria-hidden's hideOthers)...
    const link = screen.getByRole('link', { name: 'Plan Game Session', hidden: true });
    expect(link.closest('[aria-hidden="true"]')).not.toBeNull();

    await failMembersRefresh();
    // ...but not the notice's live region (the package exempts aria-live elements): the fill is heard.
    // Re-pointed by plan 88.6.1-88: RF1 once by exact text (the visible line), the region the prefixed sentence.
    expect(screen.getAllByText(RF1)).toHaveLength(1);
    expect(rf1Region().textContent).toBe(MEMBERS_SPOKEN);
    const region = rf1Region();
    expect(regionsBefore).toContain(region);
    expect(region.closest('[aria-hidden]')).toBeNull();

    act(() => {
      h.manageMembersProps!.modaltoggle();
    });
    // The close re-presents nothing: the same region keeps its text, so the sentence is not spoken twice.
    expect(screen.getAllByText(RF1)).toHaveLength(1);
    expect(rf1Region().textContent).toBe(MEMBERS_SPOKEN);
    expect(rf1Region()).toBe(region);
    await act(async () => {
      await new Promise((r) => setTimeout(r, 150));
    });
    expect(rf1Region()).toBe(region);
    expect(screen.getByText(/2 members/)).toBeInTheDocument();
  });

  // Close ruling P-78 (owner 2026-10-17, plan 88.6.1-88): each group-page refresh notice says its
  // section first, to a screen reader only.
  it('SN-1. a failed members refresh says "Members:" first in its region and in its Retry description; the visible line stays RF1', async () => {
    await renderHeaderAt('owner', { inMain: true });
    const regionsBefore = screen.getAllByRole('status');
    await failMembersRefresh();
    await waitFor(() => expect(rf1Region().textContent).toBe(MEMBERS_SPOKEN));
    expect(regionsBefore, 'the SAME region node').toContain(rf1Region());
    expect(screen.getAllByText(RF1), 'RF1 by exact text once: the visible line').toHaveLength(1);
    expect(visibleRf1().closest('.sr-only')).toBeNull();
    expect(screen.getByRole('button', { name: 'Retry' })).toHaveAccessibleDescription(MEMBERS_SPOKEN);
  });

  it('SN-2. a failed events refresh says "Calendar:" first in its region and in its Retry description; the visible line stays RF1', async () => {
    await loadEvents([EV_A]);
    const regionsBefore = screen.getAllByRole('status');
    await failEventsRefresh();
    await waitFor(() => expect(rf1Region().textContent).toBe(CALENDAR_SPOKEN));
    expect(regionsBefore, 'the SAME region node').toContain(rf1Region());
    expect(screen.getAllByText(RF1), 'RF1 by exact text once: the visible line').toHaveLength(1);
    expect(visibleRf1().closest('.sr-only')).toBeNull();
    expect(follows(visibleRf1(), screen.getByTestId('calendar-stub'))).toBe(true);
    expect(screen.getByRole('button', { name: 'Retry' })).toHaveAccessibleDescription(CALENDAR_SPOKEN);
  });
});

describe('groupHomePage games retention (88.6.1-56: C3 + C10)', () => {
  const GAME = { id: 'game-1', name: 'Wingspan' };
  const err = (code: 'internal' | 'network' | 'unauthorized' | 'forbidden', status: number) =>
    new ApiError('Request failed', code, status);
  const refreshVia = async () => {
    await act(async () => {
      await h.createEventProps!.onEventCreated({ id: 'e-new' });
    });
  };

  beforeEach(() => {
    h.gamesListLog = [];
  });
  afterEach(() => {
    h.gamesListLog = [];
    h.search = 'id=GROUP1';
  });

  it('GP-1. a first load sets retained, one page-owned focusRef; a 500 or network refresh keeps the games retained', async () => {
    (listsAPI.getGroupGames as Mock).mockResolvedValue([GAME]);
    await renderHeaderAt('owner');
    await waitFor(() => expect(h.gamesListProps!.retained).toBe(true));
    const ref = h.gamesListProps!.focusRef;
    expect(ref).toBeTruthy();
    expect(ref).toHaveProperty('current');
    for (const props of h.gamesListLog) expect(props.focusRef).toBe(ref);

    for (const error of [err('internal', 500), err('network', 0)]) {
      (listsAPI.getGroupGames as Mock).mockRejectedValueOnce(error);
      await refreshVia();
      expect(h.gamesListProps!.retained).toBe(true);
      expect(h.gamesListProps!.errorState.showError).toBe(true);
      expect(h.gamesListProps!.games).toEqual([GAME]);
    }
    for (const props of h.gamesListLog) expect(props.focusRef).toBe(ref);
  });

  it('GP-2. a 401 withdraws until the next success; a 403 is still the removal redirect', async () => {
    (listsAPI.getGroupGames as Mock).mockResolvedValue([GAME]);
    await renderHeaderAt('owner');
    await waitFor(() => expect(h.gamesListProps!.retained).toBe(true));

    (listsAPI.getGroupGames as Mock).mockRejectedValueOnce(err('unauthorized', 401));
    await refreshVia();
    expect(pushSpy).not.toHaveBeenCalled();
    expect(h.gamesListProps!.retained).toBe(false);
    expect(h.gamesListProps!.errorState.showError).toBe(true);

    (listsAPI.getGroupGames as Mock).mockRejectedValueOnce(err('internal', 500));
    await act(async () => {
      await h.gamesListProps!.errorState.retry();
    });
    expect(h.gamesListProps!.errorState.showError).toBe(true);
    expect(h.gamesListProps!.retained).toBe(false);

    (listsAPI.getGroupGames as Mock).mockResolvedValueOnce([GAME]);
    await act(async () => {
      await h.gamesListProps!.errorState.retry();
    });
    expect(h.gamesListProps!.retained).toBe(true);
    expect(h.gamesListProps!.errorState.showError).toBe(false);

    (listsAPI.getGroupGames as Mock).mockRejectedValueOnce(err('forbidden', 403));
    await refreshVia();
    expect(pushSpy).toHaveBeenCalledWith(expect.stringMatching(/^\/\?removedFrom=/));
    expect(h.gamesListProps!.errorState.showError).toBe(false);
  });

  it('GP-3. a group switch never renders the previous group’s kept error under the new id, and never retains its list', async () => {
    (listsAPI.getGroupGames as Mock).mockResolvedValue([GAME]);
    const { rerender } = await renderHeaderAt('owner');
    await waitFor(() => expect(h.gamesListProps!.retained).toBe(true));
    (listsAPI.getGroupGames as Mock).mockRejectedValueOnce(err('internal', 500));
    await refreshVia();
    expect(h.gamesListProps!.errorState.showError).toBe(true);
    expect(h.gamesListProps!.retained).toBe(true);

    const second = deferred<unknown[]>();
    (listsAPI.getGroupGames as Mock).mockReturnValueOnce(second.promise);
    const mark = h.gamesListLog.length;
    h.search = 'id=GROUP2';
    rerender(<GroupHomePage />);
    expect(await screen.findByText('Loading games...')).toBeInTheDocument();
    const duringSwitch = h.gamesListLog.slice(mark);
    expect(
      duringSwitch.filter((p) => p.groupId === 'GROUP2' && p.errorState.showError === true)
    ).toHaveLength(0);

    await act(async () => {
      second.reject(err('internal', 500));
    });
    await waitFor(() => expect(screen.queryByText('Loading games...')).toBeNull());
    expect(h.gamesListProps!.groupId).toBe('GROUP2');
    expect(h.gamesListProps!.errorState.showError).toBe(true);
    expect(h.gamesListProps!.retained).toBe(false);
  });

  it('GP-4. a games retry joins the pending tab-return run instead of starting another', async () => {
    (listsAPI.getGroupGames as Mock).mockRejectedValueOnce(err('internal', 500));
    await renderHeaderAt('owner');
    await waitFor(() => expect(h.gamesListProps!.errorState.showError).toBe(true));
    const calls = (listsAPI.getGroupGames as Mock).mock.calls.length;

    const held = deferred<unknown[]>();
    (listsAPI.getGroupGames as Mock).mockReturnValueOnce(held.promise);
    act(() => fireVisibility('visible'));
    expect((listsAPI.getGroupGames as Mock).mock.calls.length).toBe(calls + 1);

    act(() => {
      void h.gamesListProps!.errorState.retry();
    });
    expect((listsAPI.getGroupGames as Mock).mock.calls.length).toBe(calls + 1);

    await act(async () => {
      held.resolve([GAME]);
    });
    await waitFor(() => expect(h.gamesListProps!.games).toEqual([GAME]));
    expect(h.gamesListProps!.errorState.showError).toBe(false);
  });
});

// ============================================================================================
// 88.6.1-89 Task 1 — the group record's own load (close ruling P-79, owner 2026-10-17 "reuse"):
// a failed group load (not a removal) shows the group banner with Try again instead of a page
// headed by the fallback name; one page-load banner for the members and group loads; the first
// paint waits for the group's first load; the group focus guard keeps focus off the body (C12).
// ============================================================================================
describe("groupHomePage — the group record's own load (88.6.1-89, close ruling P-79)", () => {
  // copy row G7 — written once here.
  const G7 = "Couldn't load this group";
  const internal = () => new ApiError('Request failed', 'internal', 500);
  const groupCalls = () => (groupsAPI.getGroup as Mock).mock.calls.length;
  const membersCalls = () => (groupsAPI.getGroupMembers as Mock).mock.calls.length;
  const gamesCalls = () => (listsAPI.getGroupGames as Mock).mock.calls.length;
  const resolveIdentity = () => {
    h.selfUuid = SELF_UUID;
    h.isPending = false;
  };
  /** Open Group settings through the gear, so the GroupSettings stub records its props. */
  const openSettings = async () => {
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Group settings' }));
    await waitFor(() => expect(h.groupSettingsProps).not.toBeNull());
  };

  it('GL-1. a failed first group load shows the group banner and its line, with Try again, and no page', async () => {
    resolveIdentity();
    const err = internal();
    (groupsAPI.getGroup as Mock).mockRejectedValue(err);
    render(<GroupHomePage />);
    await screen.findAllByText(G7);
    expect(screen.getAllByText(getFetchErrorMessage(err)).length).toBeGreaterThan(0);
    expect(screen.getAllByRole('button', { name: 'Try again' })).toHaveLength(1);
    expect(screen.queryByRole('link', { name: 'Plan Game Session' })).toBeNull();
    // AMENDED Phase 88.9-52 (A-04): no page means no heading but the banner frame's own
    // screen-reader-only level-1 heading.
    expect(screen.getAllByRole('heading')).toHaveLength(1);
    expect(screen.getByRole('heading', { level: 1, name: 'Group' })).toHaveClass('sr-only');
    expect(pushSpy).not.toHaveBeenCalled();
  });

  it('GL-2. Try again re-runs the group load and the page appears, focus inside main', async () => {
    resolveIdentity();
    (groupsAPI.getGroup as Mock)
      .mockRejectedValueOnce(internal())
      .mockResolvedValue({ id: 'GROUP1', name: 'My Group' });
    renderInMain();
    await screen.findAllByText(G7);
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Try again' }));
    await screen.findByRole('link', { name: 'Plan Game Session' });
    expect(groupCalls()).toBe(2);
    expect(screen.queryAllByText(G7)).toHaveLength(0);
    expect(screen.getByRole('heading', { level: 1, name: 'My Group' })).toBeInTheDocument();
    await waitFor(() => {
      expect(document.activeElement).not.toBe(document.body);
      expect(document.querySelector('main')!.contains(document.activeElement)).toBe(true);
    });
  });

  it('GL-3. a removal (403) on the group load still redirects and never shows the group banner', async () => {
    // CONFIRM-ONLY: green before and after — the removal stays the newest run's first decision.
    resolveIdentity();
    (groupsAPI.getGroup as Mock).mockRejectedValue({ status: 403 });
    render(<GroupHomePage />);
    await waitFor(() =>
      expect(pushSpy.mock.calls.some(([url]) => String(url).startsWith('/?removedFrom='))).toBe(true)
    );
    expect(screen.queryAllByText(G7)).toHaveLength(0);
  });

  it('GL-4. both loads failed: ONE banner, and one press re-runs both and brings the page', async () => {
    resolveIdentity();
    (groupsAPI.getGroup as Mock).mockRejectedValue(internal());
    (groupsAPI.getGroupMembers as Mock).mockRejectedValue(internal());
    render(<GroupHomePage />);
    await screen.findAllByText(G7);
    await waitFor(() => expect(groupCalls()).toBe(1));
    expect(screen.getAllByRole('button', { name: 'Try again' })).toHaveLength(1);

    (groupsAPI.getGroup as Mock).mockResolvedValue({ id: 'GROUP1', name: 'My Group' });
    (groupsAPI.getGroupMembers as Mock).mockResolvedValue(ROSTER);
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Try again' }));
    await screen.findByRole('link', { name: 'Plan Game Session' });
    expect(groupCalls()).toBe(2);
    expect(membersCalls()).toBe(2);
    expect(screen.queryAllByText(G7)).toHaveLength(0);
  });

  it('GL-5. a 401 on a group refresh replaces the loaded page with the group banner; focus lands in main, never the body (C12)', async () => {
    await renderHeaderAt('owner', { inMain: true });
    await openSettings();
    const manage = screen.getByRole('button', { name: 'Manage Members' });
    act(() => manage.focus());
    expect(document.activeElement).toBe(manage);
    // AMENDED Phase 88.9-40 (SESSION-01): a 401 refresh now redirects once (the shared guard), so this
    // test sets the latch AFTER the page has loaded (a load that succeeds clears a latch set before
    // it) and pins the DECLINED arm — the banner property it always held.
    window.sessionStorage.setItem(signInLatchKey(window.location), '1');

    const err = new ApiError('x', 'unauthorized', 401);
    (groupsAPI.getGroup as Mock).mockRejectedValueOnce(err);
    await act(async () => {
      h.groupSettingsProps!.onUpdate();
    });
    await screen.findAllByText(G7);
    expect(screen.getAllByText(getFetchErrorMessage(err)).length).toBeGreaterThan(0);
    expect(screen.queryByRole('link', { name: 'Plan Game Session' })).toBeNull();
    expect(manage.isConnected).toBe(false);
    expect(document.activeElement).not.toBe(document.body);
    expect(document.querySelector('main')!.contains(document.activeElement)).toBe(true);
    // C-5, the named node: nothing of the group survives under G7, so the floor is the page floor.
    // AMENDED Phase 88.9-52 (A-04): the banner frame carries a screen-reader-only level-1 heading,
    // and the floor's order is main h1 before main, so focus lands on that heading (it was main
    // while the frame had no heading).
    expect(document.activeElement).toBe(document.querySelector('main h1'));
    expect(document.activeElement).toHaveClass('sr-only');
    expect(pushSpy).not.toHaveBeenCalled();
  });

  it('GL-6. a 500 on a group refresh keeps the page and shows no group banner', async () => {
    // pins today's behaviour; routed to Phase 92 (P-127)
    // CONFIRM-ONLY: green before and after.
    const infoSpy = vi.spyOn(logger, 'info');
    await renderHeaderAt('owner');
    await openSettings();
    (groupsAPI.getGroup as Mock).mockRejectedValueOnce(internal());
    await act(async () => {
      h.groupSettingsProps!.onUpdate();
    });
    await waitFor(() =>
      expect(infoSpy.mock.calls.some(([msg]) => msg === 'Error fetching group:')).toBe(true)
    );
    expect(screen.getByRole('link', { name: 'Plan Game Session' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 1, name: 'My Group' })).toBeInTheDocument();
    expect(screen.queryAllByText(G7)).toHaveLength(0);
    infoSpy.mockRestore();
  });

  it('GL-7. while the group first load is held the page has not painted; a late failure shows the banner, an answer shows the name', async () => {
    for (const outcome of ['reject', 'resolve'] as const) {
      resolveIdentity();
      const held = deferred<unknown>();
      (groupsAPI.getGroup as Mock).mockReturnValueOnce(held.promise);
      const gamesBefore = gamesCalls();
      renderInMain();
      // Members confirmed (the games request goes only after that), and the games answered.
      await waitFor(() => expect(gamesCalls()).toBeGreaterThan(gamesBefore));
      await act(async () => {
        await new Promise((r) => setTimeout(r, 20));
      });
      expect(visibleLoadingLine()).toBeInTheDocument();
      // Read again once the hidden region has spoken: the ordering that matched two nodes.
      await expectSpokenByHiddenRegion('Loading group…');
      expect(visibleLoadingLine()).toBeInTheDocument();
      expect(screen.queryByRole('link', { name: 'Plan Game Session' })).toBeNull();
      expect(screen.queryByRole('heading', { name: 'Group' })).toBeNull();
      // C12 while held: nothing inside main can take focus, so the late answer has no focused
      // node to withdraw (jsdom's resting active element IS the body, so a bare "not the body"
      // check cannot be the proof here).
      const main = document.querySelector('main')!;
      expect(within(main as HTMLElement).queryAllByRole('button')).toHaveLength(0);
      expect(within(main as HTMLElement).queryAllByRole('link')).toHaveLength(0);

      if (outcome === 'reject') {
        await act(async () => {
          held.reject(new ApiError('x', 'internal', 500));
        });
        await screen.findAllByText(G7);
        expect(screen.queryByRole('link', { name: 'Plan Game Session' })).toBeNull();
      } else {
        await act(async () => {
          held.resolve({ id: 'GROUP1', name: 'My Group' });
        });
        await screen.findByRole('link', { name: 'Plan Game Session' });
        expect(screen.getByRole('heading', { level: 1, name: 'My Group' })).toBeInTheDocument();
      }
      cleanup();
    }
  });

  it('GL-8. one tab return over a failed group load sends one group request, and a Try again during it joins it', async () => {
    const user = userEvent.setup();
    resolveIdentity();
    (groupsAPI.getGroup as Mock).mockRejectedValueOnce(internal());
    render(<GroupHomePage />);
    await screen.findAllByText(G7);
    const before = groupCalls();
    const held = deferred<unknown>();
    (groupsAPI.getGroup as Mock).mockReturnValueOnce(held.promise);
    // Two listeners are active here (the group's own state and the page-load state's); the
    // second call JOINS the first.
    await act(async () => {
      fireVisibility('visible');
    });
    expect(groupCalls()).toBe(before + 1);
    await user.click(screen.getByRole('button', { name: 'Try again' }));
    expect(groupCalls()).toBe(before + 1);
    await act(async () => {
      held.resolve({ id: 'GROUP1', name: 'My Group' });
    });
    await screen.findByRole('link', { name: 'Plan Game Session' });
    expect(screen.queryAllByText(G7)).toHaveLength(0);
    expect(groupCalls()).toBe(before + 1);
  });
});

// ============================================================================================
// 88.6.1-89 Task 2 — the calendar names its first load (close ruling P-80, owner 2026-10-17
// "reuse"): until the group's first events answer, the calendar's place shows its section
// heading and the calendar's own loading line, never an empty month.
// ============================================================================================
describe('groupHomePage — the calendar names its first load (88.6.1-89, close ruling P-80)', () => {
  // copy row P80 — written once here.
  const CALENDAR_LOADING = 'Loading calendar...';
  const G8 = "Couldn't load this group's events";
  const calendarHeading = () => screen.getByRole('heading', { level: 2, name: 'Calendar' });

  it('CL-1. while the first events load is held, the Calendar heading and the loading line hold its place; the answer brings the calendar', async () => {
    const held = deferred<unknown>();
    (eventsAPI.getGroupEvents as Mock).mockReturnValueOnce(held.promise);
    await renderHeaderAt('owner');
    const line = screen.getByText(CALENDAR_LOADING);
    const heading = calendarHeading();
    expect(heading.compareDocumentPosition(line) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.queryByTestId('calendar-stub')).toBeNull();

    await act(async () => {
      held.resolve([EV_A]);
    });
    await screen.findByTestId('calendar-stub');
    expect(h.calendarProps!.events).toEqual([EV_A]);
    expect(screen.queryByText(CALENDAR_LOADING)).toBeNull();
  });

  it('CL-2. a held first load that then fails shows the events banner under the same Calendar heading, never an empty calendar', async () => {
    const held = deferred<unknown>();
    (eventsAPI.getGroupEvents as Mock).mockReturnValueOnce(held.promise);
    await renderHeaderAt('owner');
    expect(screen.getByText(CALENDAR_LOADING)).toBeInTheDocument();
    const heading = calendarHeading();
    expect(screen.queryByTestId('calendar-stub')).toBeNull();

    await act(async () => {
      held.reject(new ApiError('Request failed', 'internal', 500));
    });
    const [title] = await screen.findAllByText(G8);
    expect(calendarHeading()).toBe(heading);
    expect(heading.compareDocumentPosition(title) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.queryByText(CALENDAR_LOADING)).toBeNull();
    expect(screen.queryByTestId('calendar-stub')).toBeNull();
  });

  it('CL-3. a held refresh after a load keeps the calendar and shows no loading line', async () => {
    // CONFIRM-ONLY: green before and after — the line is keyed on the first load (C3), never a
    // refresh.
    (eventsAPI.getGroupEvents as Mock).mockResolvedValueOnce([EV_A]);
    await renderHeaderAt('owner');
    await waitFor(() => expect(h.calendarProps!.events).toEqual([EV_A]));
    const held = deferred<unknown>();
    (eventsAPI.getGroupEvents as Mock).mockReturnValueOnce(held.promise);
    let pending: Promise<void> | undefined;
    await act(async () => {
      pending = h.createEventProps!.onEventCreated({ id: 'e-new' });
    });
    expect(screen.getByTestId('calendar-stub')).toBeInTheDocument();
    expect(screen.queryByText(CALENDAR_LOADING)).toBeNull();
    await act(async () => {
      held.resolve([EV_A, EV_B]);
      await pending;
    });
    expect(h.calendarProps!.events).toEqual([EV_A, EV_B]);
    expect(screen.queryByText(CALENDAR_LOADING)).toBeNull();
  });
});

// Phase 88.9-40 (SESSION-01 / SESSION-03, K10; owner ruling 2026-11-07, SPEC A8): a dead or rejected
// session on the group page goes to sign-in ONCE, by a latched window.location.replace with this
// group as returnTo (src/lib/hooks/useSignInRedirect.ts ("DECISION Phase 88.9-40 (SESSION-01, owner ruling")),
// and a return with the latch set is the page-load banner with Sign in — never a second redirect,
// never the "Loading group…" hang the shipped page sat on (its fetches waited on user?.sub). A
// useUser() error is neither: it is the Reload fallback. The CI phone e2e
// (e2e/event-link-signed-out.spec.ts, the SESSION-01/03 title) measures the same round trip in Chromium.
describe('groupHomePage sign-in guard (88.9-40: SESSION-01 / SESSION-03, K10)', () => {
  const G7 = "Couldn't load this group";
  const GROUP_PATH = { pathname: '/groupHomePage', search: '?id=GROUP1' };
  const originalLocation = Object.getOwnPropertyDescriptor(window, 'location');

  // The gameDetail suite's stub (src/app/gameDetail/page.test.tsx ("function stubLocation(")): the hook
  // reads pathname + search + hash and calls replace; the banner's Sign in link reads the same.
  function stubLocation({ pathname, search }: { pathname: string; search: string }) {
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
        search,
        hash: '',
        href: `http://localhost${pathname}${search}`,
        replace,
        assign: vi.fn(),
      },
    });
    return replace;
  }

  beforeEach(() => {
    window.sessionStorage.clear();
  });

  afterEach(() => {
    if (originalLocation) Object.defineProperty(window, 'location', originalLocation);
  });

  it('SESSION-01/03 (88.9): a signed-out visitor is sent to sign-in once with this group as returnTo, before any Loading group… hang; back with the latch set the page-load banner offers Sign in', async () => {
    const replace = stubLocation(GROUP_PATH);
    h.authUser = undefined;
    renderInMain();
    await waitFor(() => expect(replace).toHaveBeenCalledTimes(1));
    expect(replace).toHaveBeenCalledWith('/api/auth/login?returnTo=%2FgroupHomePage%3Fid%3DGROUP1');
    expect(groupsAPI.getGroup as Mock).not.toHaveBeenCalled();
    // The redirect frame is the hold (the K10 hang was this same screen with replace never called).
    expect(visibleLoadingLine()).toBeInTheDocument();
    await expectSpokenByHiddenRegion('Loading group…');
    expect(visibleLoadingLine()).toBeInTheDocument();
    expect(screen.queryAllByText(G7)).toHaveLength(0);
    expect(window.sessionStorage.getItem(signInLatchKey(window.location))).toBe('1');
    cleanup();

    // Back in the same tab without signing in: the latch is set, so the banner, with Sign in.
    renderInMain();
    await screen.findAllByText(G7);
    expect(screen.getByRole('link', { name: 'Sign in' })).toHaveAttribute(
      'href',
      '/api/auth/login?returnTo=%2FgroupHomePage%3Fid%3DGROUP1'
    );
    expectNoLoadingLine();
    expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull();
    // 88.9-52 A-04: the page-replacing banner screen keeps ONE level-1 heading, for screen readers only.
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
    expect(screen.getByRole('heading', { level: 1, name: 'Group' })).toHaveClass('sr-only');
    expect(replace).toHaveBeenCalledTimes(1);
    expect(pushSpy).not.toHaveBeenCalled();
  });

  // 88.9-52 S-C6: the R3 source read at the foot of this file counts substrings, so a comment
  // could satisfy it. This one reads the RENDERED names: with a group that has no name, the
  // visible level-1 title and the breadcrumb crumb show the page's fallback word, and the
  // screen-reader-only heading on the signed-out banner screen must read the same word. It lives
  // in this describe for its location stub.
  it('S-C6 (88.9-52): rendered, the banner screen screen-reader-only heading reads what a nameless group title and crumb read', async () => {
    (groupsAPI.getGroup as Mock).mockResolvedValue({ id: 'GROUP1' });
    await renderHeaderAt('owner');
    const visible = screen.getByRole('heading', { level: 1 });
    expect(visible).not.toHaveClass('sr-only');
    const visibleName = visible.textContent?.trim();
    const crumb = document.querySelector('[aria-current="page"]')?.textContent;
    expect(visibleName).toBeTruthy();
    expect(crumb).toBe(visibleName);
    cleanup();

    stubLocation(GROUP_PATH);
    window.sessionStorage.setItem(signInLatchKey(window.location), '1');
    h.authUser = undefined;
    renderInMain();
    await screen.findAllByText(G7);
    const hidden = screen.getByRole('heading', { level: 1 });
    expect(hidden).toHaveClass('sr-only');
    expect(hidden.textContent).toBe(visibleName);
  });

  it("SESSION-01 (88.9): a 401 on the group's first load redirects once; with the latch set it is the page-load banner, never a second redirect", async () => {
    const replace = stubLocation(GROUP_PATH);
    h.selfUuid = SELF_UUID;
    h.isPending = false;
    const err = new ApiError('Unauthorized', 'unauthorized', 401);
    (groupsAPI.getGroup as Mock).mockRejectedValue(err);
    renderInMain();
    await waitFor(() => expect(replace).toHaveBeenCalledTimes(1));
    expect(replace).toHaveBeenCalledWith('/api/auth/login?returnTo=%2FgroupHomePage%3Fid%3DGROUP1');
    // The hold, not the page and not the banner, while the browser navigates.
    expect(visibleLoadingLine()).toBeInTheDocument();
    expect(screen.queryByRole('navigation', { name: 'Breadcrumb' })).toBeNull();
    expect(screen.queryAllByText(G7)).toHaveLength(0);
    cleanup();

    // Back with the latch set: the page-load banner for the 401, Sign in in place of Try again.
    expect(window.sessionStorage.getItem(signInLatchKey(window.location))).toBe('1');
    renderInMain();
    await screen.findAllByText(G7);
    expect(screen.getAllByText(getFetchErrorMessage(err)).length).toBeGreaterThan(0);
    expect(screen.getByRole('link', { name: 'Sign in' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull();
    expectNoLoadingLine();
    expect(replace).toHaveBeenCalledTimes(1);
  });

  it('SESSION-01 (88.9): a useUser error on the group page shows Reload, never a redirect or Loading group…', async () => {
    const replace = stubLocation(GROUP_PATH);
    h.authUser = undefined;
    h.authError = Object.assign(new Error('me failed'), { status: 500 });
    renderInMain();
    expect(await screen.findByRole('button', { name: 'Reload page' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: G7 })).toBeInTheDocument();
    expectNoLoadingLine();
    expect(replace).not.toHaveBeenCalled();
    expect(window.sessionStorage.getItem(signInLatchKey(window.location))).toBeNull();
    expect(groupsAPI.getGroup as Mock).not.toHaveBeenCalled();
  });
});

// 88.9-52 R3 (owner: "we have to remember to update the[m] if we modify the title"): the heading
// only screen readers get and the page's own visible name are ONE constant, so one cannot be
// changed without the other. Read off the page source: a hand-typed copy at either site fails here.
describe('group page name, one source (88.9-52 R3)', () => {
  it('R3 (88.9-52): the screen-reader-only page heading and the visible page name come from one constant', () => {
    const src = fs.readFileSync(path.join(__dirname, 'page.js'), 'utf8');
    const count = (hay: string, needle: string): number => hay.split(needle).length - 1;
    // The visible level-1 title here is the group's own name; the word Group is what the title and
    // the breadcrumb crumb show when no name has arrived. Those two and the hidden heading share it.
    expect(count(src, "const GROUP_PAGE_NAME = 'Group';"), 'the one declaration').toBe(1);
    expect(count(src, 'srHeading="'), 'a hand-typed hidden heading').toBe(0);
    expect(count(src, 'srHeading={GROUP_PAGE_NAME}'), 'the could-not-load frame').toBe(1);
    expect(count(src, '{Group?.name || GROUP_PAGE_NAME}'), 'the visible level-1 title and the breadcrumb crumb').toBe(2);
    expect(count(src, "Group?.name || 'Group'"), 'a hand-typed fallback').toBe(0);
  });
});

// 88.9-52 round 4 (R4-A3): at 320px with text at 200% the group page scrolled sideways by 14px.
// The play-history card's words column is about 46px wide there (the 4rem picture and the rem gaps
// double with the text), and a word such as reviews) is wider than that, so it ran past the card and
// the page edge. overflow-wrap inherits, so the page wraps the list in one wrap-break-word box (the
// breadcrumb's recorded pattern). jsdom has no layout: the rendered proof is
// e2e/group-home-games-refresh.spec.ts ("R4-A3 (88.9-52): at 320px with text at 200%").
describe('groupHomePage — play history never widens the page (88.9-52 R4-A3)', () => {
  it('R4-A3: the play-history list is mounted alone inside a wrap-break-word box', async () => {
    await renderHeaderAt('member');
    const stub = await screen.findByTestId('games-list-stub');
    const box = stub.parentElement as HTMLElement;
    expect(box.className.split(/\s+/)).toEqual(['wrap-break-word']);
    // The box holds the list alone, so nothing else on the page changes how it wraps.
    expect(box.children).toHaveLength(1);
  });
});

describe('the group tabs ring (89.6-46)', () => {
  it('both tabs draw the inset house ring and round their bottom corners only while focused (89.6-46 ring pin)', () => {
    // Source read: both tab buttons carry one class string in page.js (ring-group-1).
    const src = fs.readFileSync(path.join(__dirname, 'page.js'), 'utf8');
    const strings = src.match(/className=\{`shrink-0 px-4 py-2 text-sm [^$]*\$\{/g) ?? [];
    expect(strings, 'the two tab class strings').toHaveLength(2);
    for (const s of strings) {
      const tokens = s.split(/[\s`{$]+/);
      expectFocusRingInset(tokens, 'a group tab');
      expect(tokens).toContain('rounded-t-btn');
      expect(tokens).toContain('focus-visible:rounded-b-sm');
      expect(tokens.filter((t) => /^rounded-b/.test(t)), 'a resting bottom radius').toEqual([]);
    }
  });
});
