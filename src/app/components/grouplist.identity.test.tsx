// Phase 87.5 WR-03: GroupList must not hang forever when the self-identity query
// fails TERMINALLY. fetchGroups gates on `!selfUuid` and early-returns BEFORE its
// try/finally, so `loading` (init true) never clears on terminal failure — the
// "Loading groups..." spinner would spin forever and the in-list D-08 degrade
// banner (rendered below that loading return) is UNREACHABLE. These tests prove
// the new terminal-error branch surfaces the compact degrade banner in place of
// the stuck spinner, and that the normal pending-load path is untouched.
//
// Follows the established `<name>.identity.test.tsx` convention
// (groupHomePage.identity.test.tsx shows the useSelfIdentity mocking approach).
import * as React from 'react';
import { readFileSync } from 'node:fs';
import { join as joinPath } from 'node:path';
import { render, screen, cleanup, waitFor, act, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { expectFocusRingInset } from '@/test-utils/focusRingAssert';

const SELF_UUID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';

// Mutable identity the mocked hook reads: `selfUuid` (resolved?) + `isError`
// (terminal failure?). Each case flips these to present pending vs. errored.
const h = vi.hoisted(() => ({
  selfUuid: undefined as string | undefined,
  isError: false,
}));

vi.mock('@/lib/hooks/useSelfIdentity', () => ({
  SELF_IDENTITY_KEY: ['users', 'self'],
  useSelfIdentity: () => ({
    selfUuid: h.selfUuid,
    self: h.selfUuid ? { id: h.selfUuid, user_id: 'auth0|self' } : undefined,
    query: { isError: h.isError, error: null, refetch: vi.fn() },
    isPending: !h.selfUuid && !h.isError,
  }),
}));

// Keep the error-surface primitives light + deterministic: showError follows the
// mocked query.isError, and the banner renders a marker only when showError.
vi.mock('@/components/ui/useFetchErrorState', () => ({
  // 88.9-52 (A-19): the code follows the error object when it carries one (an ApiError), so a 401
  // reads as unauthorized; every older case passes no code and still reads unknown.
  useFetchErrorState: (q: { isError?: boolean; error?: unknown }) => ({
    showError: Boolean(q?.isError),
    message: '',
    code: (q?.error as { code?: string } | null | undefined)?.code ?? 'unknown',
    retry: vi.fn(),
  }),
}));
// 88-18: GroupList now mounts TWO of these — the D-08 identity degrade AND the
// groups-fetch failure (which used to be flattened into `setGroups([])` and shown
// as "No groups yet"). The stub renders the `title` so the two are tellable apart;
// the testid is kept for the pre-existing WR-03 assertions. BANNER-01 (88.9-49): the groups
// banner now passes `thing`, so the stub composes Couldn't load {thing} exactly as the real
// banner does (a passed title still wins).
// 88.6.1-70 contract C9: keep the real module so useRetainedContent and isAccessOrGoneError stay real; the notice itself is proven in grouplist.refresh.test.tsx against the real module.
vi.mock('@/components/ui/FetchErrorBanner', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/components/ui/FetchErrorBanner')>()),
  FetchErrorBanner: ({ state, title, thing }: { state: { showError: boolean }; title?: string; thing?: string }) =>
    state.showError ? (
      <div data-testid="identity-degrade-banner">{title ?? (thing ? `Couldn't load ${thing}` : 'degraded')}</div>
    ) : null,
  RefreshFailedNotice: () => null,
}));

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn() }),
}));

vi.mock('@auth0/nextjs-auth0/client', () => ({
  useUser: () => ({ user: { sub: 'auth0|self' }, isLoading: false }),
}));

vi.mock('@/app/components/TimezoneProvider', () => ({
  useTimezone: () => ({ timezone: 'America/New_York', setTimezone: vi.fn() }),
}));

// Stub children irrelevant to the identity gate.
vi.mock('@/app/components/GroupSettings', () => ({ default: () => null }));
vi.mock('@/app/components/SafeImage', () => ({ default: () => null }));
vi.mock('@/app/components/ClickableMemberName', () => ({ default: () => null }));

vi.mock('@/lib/api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/api')>();
  return {
    ...actual,
    groupsAPI: { getUserGroups: vi.fn().mockResolvedValue([]) },
  };
});

import GroupList from './grouplist';
import { groupsAPI, ApiError } from '@/lib/api';
import { installFakeImage, paintMarkup } from '@/test-utils/pictureProbe';
import { bgImageProbeForTests } from '@/lib/hooks/useBgImageFailed';

type Mock = ReturnType<typeof vi.fn>;

// GroupList is untyped JS; its destructured props infer as required. Spread a
// typed-any props bag so the JSX doesn't demand the unrelated callback props.
const listProps: any = { user: { sub: 'auth0|self' } };

beforeEach(() => {
  vi.clearAllMocks();
  h.selfUuid = undefined;
  h.isError = false;
});

afterEach(cleanup);

describe('GroupList terminal identity failure (WR-03)', () => {
  it('renders the degrade banner (not a stuck "Loading groups...") when identity errors terminally', async () => {
    h.selfUuid = undefined;
    h.isError = true;

    render(<GroupList {...listProps} />);

    // Banner is now REACHABLE — it renders in place of the perpetual spinner.
    expect(await screen.findByTestId('identity-degrade-banner')).toBeInTheDocument();
    // The stuck loading text must be gone.
    expect(screen.queryByText('Loading groups...')).not.toBeInTheDocument();
    // The identity-gated groups fetch never fires (no selfUuid).
    await new Promise((r) => setTimeout(r, 20));
    expect(groupsAPI.getUserGroups as Mock).not.toHaveBeenCalled();
  });

  it('still shows "Loading groups..." (no banner) while identity is merely pending', async () => {
    h.selfUuid = undefined;
    h.isError = false;

    render(<GroupList {...listProps} />);

    // Normal pre-resolution loading path is untouched.
    expect(await screen.findByText('Loading groups...')).toBeInTheDocument();
    expect(screen.queryByTestId('identity-degrade-banner')).not.toBeInTheDocument();
  });
});

/**
 * Req 6 / UI-SPEC §9.2 + threat T-88-18-01 (plan 88-18).
 *
 * The groups fetch used to `setGroups([])` on catch, so a FAILED request rendered
 * "No groups yet!" — telling someone who may well own several groups that they had
 * none, on the app's landing surface. Identity failure (WR-03 above) and groups-fetch
 * failure are different causes and both must beat the empty copy.
 */
describe('GroupList empty vs failed groups fetch (Req 6 / T-88-18-01)', () => {
  it('renders the shared EmptyState with the §9.2 copy when the caller has no groups', async () => {
    h.selfUuid = SELF_UUID;
    (groupsAPI.getUserGroups as Mock).mockResolvedValue([]);

    render(<GroupList {...listProps} onCreateGroup={vi.fn()} />);

    expect(
      await screen.findByRole('heading', { name: 'No groups yet' })
    ).toBeInTheDocument();
    expect(
      screen.getByText(
        'A group is your people plus the games you play. Make one and invite them.'
      )
    ).toBeInTheDocument();
    // the hand-rolled two-line block is gone
    expect(screen.queryByText('No groups yet!')).toBeNull();
    expect(
      screen.queryByText('Create your first group to get started.')
    ).toBeNull();
  });

  it('keeps the header CTA AND offers one in the empty state (deliberate, unlike OpenPollsList)', async () => {
    h.selfUuid = SELF_UUID;
    (groupsAPI.getUserGroups as Mock).mockResolvedValue([]);

    render(<GroupList {...listProps} onCreateGroup={vi.fn()} />);
    await screen.findByRole('heading', { name: 'No groups yet' });

    // The header button is persistent panel chrome; the empty state's is the
    // in-body next step. Both, on purpose — see the DECISION marker in grouplist.js.
    expect(
      screen.getAllByRole('button', { name: 'Create new group' })
    ).toHaveLength(2);
    // ...but the tutorial hook must still resolve to exactly ONE element.
    expect(
      document.querySelectorAll('[data-tutorial="create-group-btn"]')
    ).toHaveLength(1);
  });

  it('renders the error treatment and NOT the empty copy when the groups fetch rejects', async () => {
    h.selfUuid = SELF_UUID;
    (groupsAPI.getUserGroups as Mock).mockRejectedValue(new Error('boom'));

    render(<GroupList {...listProps} onCreateGroup={vi.fn()} />);

    expect(
      await screen.findByText("Couldn't load your groups")
    ).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'No groups yet' })).toBeNull();
    expect(screen.queryByText('No groups yet!')).toBeNull();
  });
});

// Phase 88.6.1-41 (D-37, Req 9): the home list refreshes IN PLACE.
//
// Before this plan every refresh of the home list (a settings save, a bell invite accept, a
// member add, a retry) set the whole component back to its "Loading groups..." return and then
// redrew every card from scratch, and a failed refresh put the full groups banner where the
// cards had been. D-37 keeps "Loading groups..." for the FIRST load of the signed-in identity
// only (a has-loaded flag keyed on that identity, 88.6.1-70 contract C3), keeps the same card
// nodes mounted while a refresh is in flight with aria-busy on the cards wrapper only, never
// covers what loaded with the full banner (D-51; D-50 makes a list that loaded EMPTY retained
// content too), and lets the newest request win. The RF1 notice over retained content is plan
// 88.6.1-77's and is asserted in its real-module suite, not here.
//
// Every absence below is asserted SYNCHRONOUSLY after a positive signal or a deterministic flush,
// never inside a waitFor (FE-TESTING-CONVENTIONS CF-26).
const OTHER_UUID = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

// No members and no events: no chip stack, no role controls, so each card's only control is its
// title block, whose accessible name is the group name.
const crew = (id: string, name: string) => ({ id, name, Users: [], Events: [] });
const ALPHA = crew('g-alpha', 'Alpha Crew');
const BETA = crew('g-beta', 'Beta Crew');
const GAMMA = crew('g-gamma', 'Gamma Crew');
const ZETA = crew('g-zeta', 'Zeta Crew');

const BANNER_TEXT = "Couldn't load your groups";

describe('D-37 — the home list refreshes in place (Req 9)', () => {
  const getUserGroups = () => groupsAPI.getUserGroups as Mock;
  const titleBlock = (name: string) => screen.getByRole('button', { name });
  const cardOf = (name: string) => titleBlock(name).closest('[data-testid="group-card"]');
  const flush = async () => {
    await act(async () => {});
  };

  beforeEach(() => {
    // A mockResolvedValueOnce queue survives clearAllMocks; reset it so no case inherits one.
    getUserGroups().mockReset();
    h.selfUuid = SELF_UUID;
  });

  it('R1. a refresh keeps the SAME card nodes, marks only their wrapper busy, and applies the result in place', async () => {
    getUserGroups().mockResolvedValueOnce([ALPHA, BETA]);
    const { rerender } = render(<GroupList {...listProps} refreshTrigger={0} />);
    await screen.findByRole('button', { name: 'Alpha Crew' });
    const alphaCard = cardOf('Alpha Crew');
    expect(alphaCard).not.toBeNull();

    const refresh = deferred<unknown[]>();
    getUserGroups().mockReturnValueOnce(refresh.promise);
    rerender(<GroupList {...listProps} refreshTrigger={1} />);
    // POSITIVE signal first: the refresh request really started.
    await waitFor(() => expect(getUserGroups()).toHaveBeenCalledTimes(2));

    expect(screen.queryByText('Loading groups...')).toBeNull();
    expect(alphaCard!.isConnected).toBe(true);
    expect(cardOf('Alpha Crew')).toBe(alphaCard);
    expect(alphaCard!.parentElement).toHaveAttribute('aria-busy', 'true');

    await act(async () => {
      refresh.resolve([ALPHA, GAMMA]);
    });
    await waitFor(() => expect(titleBlock('Gamma Crew')).toBeInTheDocument());

    expect(screen.queryByRole('button', { name: 'Beta Crew' })).toBeNull();
    expect(cardOf('Alpha Crew')).toBe(alphaCard);
    expect(document.querySelector('[aria-busy]')).toBeNull();
  });

  it('R2. a FAILED refresh keeps the loaded cards and never puts the full groups banner over them (D-51)', async () => {
    getUserGroups().mockResolvedValueOnce([ALPHA]);
    const { rerender } = render(<GroupList {...listProps} refreshTrigger={0} />);
    await screen.findByRole('button', { name: 'Alpha Crew' });
    const alphaCard = cardOf('Alpha Crew');

    getUserGroups().mockRejectedValueOnce(new Error('boom'));
    rerender(<GroupList {...listProps} refreshTrigger={1} />);
    await waitFor(() => expect(getUserGroups()).toHaveBeenCalledTimes(2));
    await flush();
    await flush();

    expect(alphaCard!.isConnected).toBe(true);
    expect(cardOf('Alpha Crew')).toBe(alphaCard);
    expect(screen.queryByText(BANNER_TEXT)).toBeNull();
    expect(screen.queryByRole('heading', { name: 'No groups yet' })).toBeNull();
    expect(document.querySelector('[aria-busy]')).toBeNull();
  });

  it('R3. a list that loaded EMPTY is retained content: a failed refresh keeps "No groups yet" and shows no full banner (D-50)', async () => {
    getUserGroups().mockResolvedValueOnce([]);
    const { rerender } = render(<GroupList {...listProps} refreshTrigger={0} />);
    await screen.findByRole('heading', { name: 'No groups yet' });

    getUserGroups().mockRejectedValueOnce(new Error('boom'));
    rerender(<GroupList {...listProps} refreshTrigger={1} />);
    await waitFor(() => expect(getUserGroups()).toHaveBeenCalledTimes(2));
    await flush();
    await flush();

    // What loaded earlier stays; the failure is plan 88.6.1-77's RF1 notice above it (its RF-4).
    expect(screen.getByRole('heading', { name: 'No groups yet' })).toBeInTheDocument();
    expect(screen.queryByText(BANNER_TEXT)).toBeNull();
    expect(document.querySelector('[aria-busy]')).toBeNull();
  });

  it('R4. the LATEST request wins: an older refresh that settles last never overwrites a newer one (edge R9 ordering)', async () => {
    getUserGroups().mockResolvedValueOnce([ALPHA]);
    const { rerender } = render(<GroupList {...listProps} refreshTrigger={0} />);
    await screen.findByRole('button', { name: 'Alpha Crew' });

    const older = deferred<unknown[]>();
    const newer = deferred<unknown[]>();
    getUserGroups().mockReturnValueOnce(older.promise);
    rerender(<GroupList {...listProps} refreshTrigger={1} />);
    getUserGroups().mockReturnValueOnce(newer.promise);
    rerender(<GroupList {...listProps} refreshTrigger={2} />);
    await waitFor(() => expect(getUserGroups()).toHaveBeenCalledTimes(3));

    await act(async () => {
      newer.resolve([BETA]);
    });
    await waitFor(() => expect(titleBlock('Beta Crew')).toBeInTheDocument());

    await act(async () => {
      older.resolve([GAMMA]);
    });
    await flush();

    expect(screen.queryByRole('button', { name: 'Gamma Crew' })).toBeNull();
    expect(titleBlock('Beta Crew')).toBeInTheDocument();
    expect(document.querySelector('[aria-busy]')).toBeNull();
  });

  it('R5. while nothing is retained, the full banner stays up through its own in-flight retry (88.6.1-70 contract C2)', async () => {
    getUserGroups().mockRejectedValueOnce(new Error('boom'));
    const { rerender } = render(<GroupList {...listProps} refreshTrigger={0} />);
    await screen.findByText(BANNER_TEXT);

    const retry = deferred<unknown[]>();
    getUserGroups().mockReturnValueOnce(retry.promise);
    rerender(<GroupList {...listProps} refreshTrigger={1} />);
    await waitFor(() => expect(getUserGroups()).toHaveBeenCalledTimes(2));

    expect(screen.getByText(BANNER_TEXT)).toBeInTheDocument();
    expect(screen.queryByText('Loading groups...')).toBeNull();

    await act(async () => {
      retry.resolve([ALPHA]);
    });
    await waitFor(() => expect(titleBlock('Alpha Crew')).toBeInTheDocument());

    expect(screen.queryByText(BANNER_TEXT)).toBeNull();
  });

  // AMENDED Phase 88.6.1-63 (AC-29): the compact sentence is false with a held row (every control
  // works from it), so this case flips from one notice to none; an access answer is told by the
  // list's own request. The no-row rule lives in selfIdentityErrorSource.ts.
  it('R6. AC-29: a failed self-identity refetch with a RETAINED id keeps the working list, and no compact notice shows (88.6.1-63)', async () => {
    h.selfUuid = SELF_UUID;
    h.isError = true;
    getUserGroups().mockResolvedValueOnce([ALPHA]);
    render(<GroupList {...listProps} refreshTrigger={0} />);

    expect(await screen.findByRole('button', { name: 'Alpha Crew' })).toBeInTheDocument();
    // The file's banner stub renders this test id for every mounted banner whose state shows an
    // error: none here (the groups request succeeded, and a held row is not an identity failure).
    expect(screen.queryAllByTestId('identity-degrade-banner')).toHaveLength(0);
  });

  it('R7. a change of signed-in identity is a FIRST load again: the previous identity cards never paint (88.6.1-70 contract C3)', async () => {
    h.selfUuid = SELF_UUID;
    getUserGroups().mockResolvedValueOnce([ALPHA]);
    const { rerender } = render(<GroupList {...listProps} refreshTrigger={0} />);
    await screen.findByRole('button', { name: 'Alpha Crew' });

    h.selfUuid = OTHER_UUID;
    const firstForOther = deferred<unknown[]>();
    getUserGroups().mockReturnValueOnce(firstForOther.promise);
    rerender(<GroupList {...listProps} refreshTrigger={0} />);
    // POSITIVE signal: the request for the NEW identity really started.
    await waitFor(() => expect(getUserGroups()).toHaveBeenLastCalledWith(OTHER_UUID));

    expect(screen.getByText('Loading groups...')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Alpha Crew' })).toBeNull();
    expect(screen.queryByText(BANNER_TEXT)).toBeNull();

    await act(async () => {
      firstForOther.resolve([ZETA]);
    });
    await waitFor(() => expect(titleBlock('Zeta Crew')).toBeInTheDocument());

    expect(screen.queryByRole('button', { name: 'Alpha Crew' })).toBeNull();
  });
});

// Owner ruling 88.9-RULINGS.md R-P4 (2026-11-08, MED-66 option A): with the photo dim gone (O21b),
// every un-outlined word on a photo card needs a guaranteed treatment. On the image arm (coloured or
// not, both themes) the Last Game row, its date and its label take the title's O02d1 outline
// utilities; a plain card keeps the content tokens. The utilities resolve to the outline because the
// card root carries the image arm's --t-* values (src/lib/colorUtils.js ("const STROKE_OUTLINE =")).
// 88.9-52 (A-19, code review): the O22d hand-shake with the home page had no test. GroupList
// reports a groups 401 upward as a boolean and lowers it on unmount; while the page's session
// banner shows (sessionBannerShown) it draws neither its own banner, nor No groups yet, nor the
// compact identity notice. The home page's own suite stubs GroupList, so only this file can see
// these four lines. Absences are read synchronously after a positive signal (CF-26).
describe('O22d (88.9-42), pinned by 88.9-52 A-19: the groups 401 report and the yield to the page session banner', () => {
  const unauthorized = () => new ApiError('Unauthorized', 'unauthorized', 401);

  it('A-19a. a groups 401 reports true upward, a non-401 failure reports false, and unmount lowers the flag', async () => {
    h.selfUuid = SELF_UUID;
    (groupsAPI.getUserGroups as Mock).mockRejectedValue(unauthorized());
    const report = vi.fn();
    const view = render(<GroupList {...listProps} onGroupsUnauthorized={report} />);
    await screen.findByText(BANNER_TEXT);
    expect(report).toHaveBeenLastCalledWith(true);
    report.mockClear();
    view.unmount();
    expect(report.mock.calls, 'unmount did not lower the page flag').toEqual([[false]]);

    (groupsAPI.getUserGroups as Mock).mockRejectedValue(new Error('boom'));
    const other = vi.fn();
    render(<GroupList {...listProps} onGroupsUnauthorized={other} />);
    await screen.findByText(BANNER_TEXT);
    expect(other.mock.calls.every(([flag]) => flag === false), 'a non-401 failure raised the session flag').toBe(true);
    expect(other).toHaveBeenCalled();
  });

  it('A-19b. while the session banner shows, the groups banner yields and No groups yet is not claimed', async () => {
    h.selfUuid = SELF_UUID;
    (groupsAPI.getUserGroups as Mock).mockRejectedValue(unauthorized());
    const failed = render(<GroupList {...listProps} onCreateGroup={vi.fn()} />);
    await screen.findByText(BANNER_TEXT);
    failed.rerender(<GroupList {...listProps} onCreateGroup={vi.fn()} sessionBannerShown />);
    expect(screen.getByRole('heading', { name: 'Your Groups' })).toBeInTheDocument();
    expect(screen.queryByText(BANNER_TEXT), 'the groups banner doubles the page session banner').toBeNull();
    expect(screen.queryByRole('heading', { name: 'No groups yet' }), 'a failed list claims no groups').toBeNull();
    failed.unmount();

    // A list that LOADED empty, then the page raises its session banner for another request's 401.
    (groupsAPI.getUserGroups as Mock).mockResolvedValue([]);
    const empty = render(<GroupList {...listProps} onCreateGroup={vi.fn()} />);
    await screen.findByRole('heading', { name: 'No groups yet' });
    empty.rerender(<GroupList {...listProps} onCreateGroup={vi.fn()} sessionBannerShown />);
    expect(screen.getByRole('heading', { name: 'Your Groups' })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'No groups yet' }), 'No groups yet shows beside the session banner').toBeNull();
  });

  it('A-19c. while the session banner shows, the identity shell keeps its header and the compact notice yields', async () => {
    h.selfUuid = undefined;
    h.isError = true;
    const view = render(<GroupList {...listProps} />);
    expect(await screen.findByTestId('identity-degrade-banner')).toBeInTheDocument();
    view.rerender(<GroupList {...listProps} sessionBannerShown />);
    expect(screen.getByRole('heading', { name: 'Your Groups' })).toBeInTheDocument();
    expect(screen.queryByTestId('identity-degrade-banner'), 'the compact notice doubles the page session banner').toBeNull();
  });
});

// 88.9-52 (W2, W18, W22; after-build look page): at 200% text the Your Groups heading broke two
// letters per line beside the Create button, and so did a card's title beside its players pill; at
// 768 the heading sat 2px from the button; on a narrow window a hovered card's lifted top edge was
// cut by the scroll area. Class pins: jsdom lays nothing out, so the wrap itself is read in the
// after-build pictures.
// AMENDED 89.6-16: the title row is a bb-row; one wrapper added (the title's parent, which grows
// beside the icon), so the block is now the title's grandparent.
describe('W2 / W18 / W22 (88.9-52): the Your Groups header and the card title row give way by wrapping, not by breaking words', () => {
  const tokens = (el: Element) => el.className.split(/\s+/).filter(Boolean);

  it('W2 / W18. the header row wraps with a gap and the heading never shrinks below its words, in the main list and in the identity shell', async () => {
    const check = (where: string) => {
      const heading = screen.getByRole('heading', { name: 'Your Groups' });
      const row = heading.parentElement as HTMLElement;
      for (const t of ['flex', 'flex-wrap', 'items-center', 'justify-between', 'gap-x-3', 'gap-y-2']) {
        expect(tokens(row), `${where}: the header row lacks ${t}`).toContain(t);
      }
      for (const t of ['shrink-0', 'max-w-full']) {
        expect(tokens(heading), `${where}: the heading lacks ${t}`).toContain(t);
      }
      // AMENDED 89.6-16 (home-columns): the Create label wraps inside its button (the bb-label span) instead of being cut.
      expect(tokens(screen.getByRole('button', { name: 'Create new group' })), `${where}: the Create label is cut instead of wrapping (89.6-16)`).not.toContain('whitespace-nowrap');
    };
    h.selfUuid = SELF_UUID;
    (groupsAPI.getUserGroups as Mock).mockResolvedValue([ALPHA]);
    const main = render(<GroupList {...listProps} onCreateGroup={vi.fn()} />);
    await screen.findByRole('button', { name: 'Alpha Crew' });
    check('main list');
    main.unmount();

    h.selfUuid = undefined;
    h.isError = true;
    render(<GroupList {...listProps} onCreateGroup={vi.fn()} />);
    await screen.findByTestId('identity-degrade-banner');
    check('identity shell');
  });

  it('W2. the card title row wraps: the title block keeps a 6rem basis and the players pill drops under it when there is no room', async () => {
    h.selfUuid = SELF_UUID;
    (groupsAPI.getUserGroups as Mock).mockResolvedValue([ALPHA]);
    render(<GroupList {...listProps} />);
    const title = await screen.findByRole('button', { name: 'Alpha Crew' });
    const wrapper = title.parentElement as HTMLElement;
    const block = wrapper.parentElement as HTMLElement;
    const row = block.parentElement as HTMLElement;
    for (const t of ['bb-row', 'items-center', 'gap-2']) {
      expect(tokens(row), `the title row lacks ${t}`).toContain(t);
    }
    for (const t of ['bb-row-text', 'flex-wrap']) {
      expect(tokens(block), `the title block lacks ${t} (its 6rem basis comes from bb-row-text)`).toContain(t);
    }
    expect(tokens(block), 'the title block keeps a zero minimum, so the title can narrow past its longest word').not.toContain('min-w-0');
    expect(tokens(block), 'the title block keeps its own 6rem flex token beside bb-row-text').not.toContain('flex-[1_1_6rem]');
    for (const t of ['flex-1', 'max-w-full']) {
      expect(tokens(wrapper), `the wrapper around the title lacks ${t}, so the title cannot move under the icon`).toContain(t);
    }
    for (const t of ['w-fit', 'max-w-full']) {
      expect(tokens(title), `the title lacks ${t}, so its focus box does not hug the words (G3)`).toContain(t);
    }
    expect(tokens(title), 'the title still grows, so its focus box spans the empty row (G3)').not.toContain('flex-1');
    const pill = within(row).getByText('0 players');
    for (const t of ['bb-row-end', 'ml-0', 'shrink-0']) {
      expect(tokens(pill), `the pill lacks ${t}`).toContain(t);
    }
    expect(tokens(pill), 'the pill keeps a margin that would indent it on its own line').not.toContain('ml-2');
  });

  it('W22. the scroll area leaves 2px above the first card on a narrow window, so the hover lift is not cut', async () => {
    h.selfUuid = SELF_UUID;
    (groupsAPI.getUserGroups as Mock).mockResolvedValue([ALPHA]);
    render(<GroupList {...listProps} />);
    const card = (await screen.findAllByTestId('group-card'))[0];
    expect(tokens(card), 'the card no longer lifts 2px on hover; re-measure the pad').toContain('hover:-translate-y-0.5');
    const scroller = card.closest('.overflow-y-auto') as HTMLElement;
    expect(scroller, 'no scroll area above the card').not.toBeNull();
    expect(tokens(scroller), 'the scroll area has no top pad below md').toContain('max-md:pt-0.5');
  });
});

describe("R-P4 (88.9-27): a photo card's secondary row takes the title's outline treatment", () => {
  const R_P4 =
    '[color:var(--t-color-l)] [text-shadow:var(--t-shadow-l)] [-webkit-text-stroke:var(--t-stroke-l)] ' +
    '[paint-order:var(--t-paint-l,normal)] dark:[color:var(--t-color)] dark:[-webkit-text-stroke:var(--t-stroke)] ' +
    'dark:[text-shadow:var(--t-shadow)] dark:[paint-order:var(--t-paint,normal)]';
  const PHOTO = 'https://example.test/photo.png';
  const getUserGroups = () => groupsAPI.getUserGroups as Mock;

  beforeEach(() => {
    getUserGroups().mockReset();
    h.selfUuid = SELF_UUID;
  });

  const partsOf = (name: string) => {
    const card = screen.getByRole('button', { name }).closest('[data-testid="group-card"]') as HTMLElement | null;
    expect(card, `${name}: no group card found`).not.toBeNull();
    const label = within(card!).getByText('Last Game:', { exact: true });
    const row = label.closest('div') as HTMLElement;
    const date = row.lastElementChild as HTMLElement;
    return { card: card!, label, row, date };
  };

  it('R-P4. on a photo card the Last Game row, date and label take the O02d1 outline utilities in both themes; a plain card keeps the content tokens', async () => {
    getUserGroups().mockResolvedValueOnce([
      { ...crew('g-photo', 'Photo Crew'), background_image_url: PHOTO },
      { ...crew('g-tint', 'Tint Crew'), color_preset: 'blue', background_image_url: PHOTO },
      crew('g-plain', 'Plain Crew'),
    ]);
    render(<GroupList {...listProps} />);
    await screen.findByRole('button', { name: 'Plain Crew' });

    // Anti-vacuity: the coloured photo card really is on the tinted arm, so "the image wins over a
    // stored colour" is exercised, not assumed.
    expect(partsOf('Tint Crew').card.className, 'Tint Crew did not resolve a tinted ground').toContain(
      'bg-[var(--group-ground-light)]',
    );

    for (const name of ['Photo Crew', 'Tint Crew']) {
      const { card, label, row, date } = partsOf(name);
      for (const [part, el] of [['row', row], ['date', date]] as const) {
        expect(el.className, `${name}: the ${part} lost the O02d1 outline utilities`).toContain(R_P4);
        for (const old of ['text-content-secondary', 'text-content-muted', 'var(--group-ink']) {
          expect(el.className, `${name}: the ${part} still carries ${old}`).not.toContain(old);
        }
      }
      expect(label.hasAttribute('class'), `${name}: the label kept a class and will not inherit the outline`).toBe(false);
      expect(card.outerHTML, `${name}: the card root does not carry the O02d1 paint-order value`).toContain(
        '--t-paint-l: stroke fill',
      );
      // AMENDED Phase 88.9-60 (X7, owner T11): the photo set spaces its letters, so the row and the
      // date read the tracking pair and the card root hands them its value.
      for (const [part, el] of [['row', row], ['date', date]] as const) {
        for (const track of ['[letter-spacing:var(--t-track-l,normal)]', 'dark:[letter-spacing:var(--t-track,normal)]']) {
          expect(el.className, `${name}: the ${part} lost the ${track} utility`).toContain(track);
        }
      }
      expect(card.outerHTML, `${name}: the card root does not carry the photo set's letter-spacing`).toContain(
        '--t-track-l: 0.03em',
      );
    }

    const plain = partsOf('Plain Crew');
    expect(plain.row.className).toContain('text-content-secondary');
    expect(plain.date.className).toContain('text-content-muted');
    expect(plain.label.className).toContain('text-content-primary');
    for (const el of [plain.row, plain.date, plain.label]) {
      expect(el.className, 'Plain Crew picked up the photo-arm outline utilities').not.toContain(R_P4);
    }
  });
});

// X6 (88.9-60, owner F1): a picture whose URL is valid but whose load fails. The card first paints
// its photo arm (the picture is pending); once the probe records the failure the card must be the
// card this group shows with no picture at all: its tint, its preset ink, no outline. The fake
// image constructor errors any URL holding the word fail
// (src/test-utils/pictureProbe.ts ("export function installFakeImage(")).
describe('X6 (88.9-60): a home card whose picture fails to load', () => {
  const FAILING = 'https://example.test/fail-photo.png';
  const NAME = 'Dead Photo Crew';
  const getUserGroups = () => groupsAPI.getUserGroups as Mock;

  beforeEach(() => {
    getUserGroups().mockReset();
    h.selfUuid = SELF_UUID;
    bgImageProbeForTests.reset();
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    bgImageProbeForTests.reset();
  });

  const mountCard = async (image: string | null) => {
    getUserGroups().mockResolvedValueOnce([{ ...crew('g-x6', NAME), color_preset: 'blue', background_image_url: image }]);
    // DECISION Phase 89.6-46 (D59 item c, X6 flake): mount inside an async act, chosen OVER waiting
    // with findByRole (and OVER a retry, a longer timeout or a waitFor on the probe list). The probe
    // starts in a passive effect (src/lib/hooks/useBgImageFailed.ts ("drain();")). findByRole ran
    // the fetch-driven update outside act, so that effect went to the real scheduler, which yields
    // after a long commit, and findByRole could return first: the probe list read empty (CI run
    // 46182406526). Inside act the update and its effects flush before act returns, every time.
    let view!: ReturnType<typeof render>;
    await act(async () => {
      view = render(<GroupList {...listProps} />);
    });
    screen.getByRole('button', { name: NAME });
    return view;
  };
  const cardHtml = () => {
    const card = screen.getByRole('button', { name: NAME }).closest('[data-testid="group-card"]') as HTMLElement | null;
    expect(card, 'no group card found').not.toBeNull();
    return paintMarkup(card!.outerHTML);
  };

  it('X6 (88.9): a home card whose picture fails to load takes the no-picture arm', async () => {
    const images = installFakeImage();

    const reference = await mountCard(null);
    const none = cardHtml();
    reference.unmount();

    await mountCard(FAILING);
    // Pending: the photo arm, from the first paint.
    expect(images.srcs(), 'the card picture was never probed').toEqual([FAILING]);
    const pending = cardHtml();
    expect(pending, 'the pending picture is not set as the card background').toContain('background-image');
    expect(pending, 'the pending picture did not take the photo text treatment').toContain('--t-paint-l: stroke fill');

    act(() => images.settleAll());
    const failed = cardHtml();
    expect(failed, 'a picture that failed to load is still set as the card background').not.toContain('background-image');
    // The inline DECLARATION form: the title's class names the property in every arm.
    expect(failed, 'a picture that failed to load kept the photo text treatment').not.toContain('--t-paint-l: ');
    expect(failed, 'a card whose picture failed to load is not the card this group shows with no picture').toBe(none);
  });
});

describe('the home list rings (89.6-46)', () => {
  it('the list scroll area keeps 8px of scroll padding and the empty state Create button draws the inset ring (89.6-46 ring pin)', () => {
    const source = readFileSync(joinPath(process.cwd(), 'src/app/components/grouplist.js'), 'utf8');
    const classOf = (anchor: string) => {
      const at = source.indexOf(anchor);
      expect(at, anchor).toBeGreaterThan(-1);
      const open = source.lastIndexOf('className="', at) + 'className="'.length;
      return source.slice(open, source.indexOf('"', open)).split(/\s+/);
    };
    // BP-5: see the ring-home-1 marker in grouplist.js.
    expect(classOf('flex-1 overflow-y-auto surface-flat-phone')).toContain('scroll-p-2');
    // G4: see the ring-home-2 marker in grouplist.js (the empty state's Button; the header's keeps the outset ring).
    const empty = source.slice(source.indexOf('ring-home-2'));
    const open = empty.indexOf('className="') + 'className="'.length;
    expectFocusRingInset(empty.slice(open, empty.indexOf('"', open)).split(/\s+/), 'the empty state Create button');
  });
});
