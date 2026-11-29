// The whole-tree ring census, the walk (Phase 89.6-45, SPEC R8, AC-8).
//
// WHAT IT MEASURES. Every surface row of the large-text sweep (ALL_ROWS: e2e/support/largeTextSurfaces/index.ts ("export const ALL_ROWS"))
// is reached once per theme and walked in each census cell: the scope's tabbable elements are
// listed in the page and each is given the keyboard focus in turn (see the census-walk marker).
// Every focus stop inside the row's root (the dialog box for a dialog row) is measured against the one ring rule by
// measureRow (e2e/support/ringGeometry.ts ("export async function measureRow(")), with assert off:
// the record carries the failures, and scripts/ring-census.mjs joins the records to the tree's row
// list and prints what is red, missing or left over. One red stop therefore never hides the rest
// of its surface.
//
// READ-ONLY. Every test registers the sweep's write guard before it navigates
// (e2e/support/inFlight.ts ("export async function holdWrites(page: Page") holds every non-GET on
// every URL, the BFF included), moves focus only (a Shift press, then focus on the element; no
// Tab, Enter, Space or arrow key), and ends with expectNoApiWrites.
//
// CI ONLY, on the ring-census dispatch input, in its own step (the signed-in rows need the stored
// sign-in). Results: one JSON file per row under test-results/ring-census/results (or
// RING_CENSUS_RESULTS), which the step's join reads.
//
// PRIVACY. Screenshots, traces and video are off. An input's value is never read. Every string
// taken from the page (aria-label, id, name, text, each class token) is masked IN the page: a
// token holding an at sign and any run of seven or more digits become [masked]; the join masks
// every string again before it prints.
//
// DECISION Phase 89.6-45 (census-walk): one test per surface row Tabs through every census cell on one reached page and measures with the geometry spec's measureRow OVER a census spec with its own reader — two readers of one rule drift; Tab only, never Enter or Space, so the walk presses nothing. Changing this is a decision, not a cleanup.
// AMENDED Phase 89.6-45 (D62, method M-B): the walk enumerates the scope's tabbable elements and focuses each (pointer parked, then for each: blur if it holds focus, Shift, focus, follow where focus lands) OVER the Tab walk. The Tab walk misread five surfaces in CI run 46203088862: a Radix roving root first in the scope hands focus to its active tab, so the start check failed (R16-availability 0 of 17 stops, R16-specific 0 of 9); a time input keeps focus across its inner fields, so the next Tab read as a stop already seen (D25 3 of 14, D25-members 3 of 15, D26 3 of 15); a Tab press closed three panels (O03 to O05 ended closed); and the pointer the reach left over a Button restarted its 250 ms box-shadow transition mid-read (D07-leave Confirm Leave misread its band 6 in 20 local walks). Enumerate-and-focus matched the DOM's true count on 11 of 11 surfaces and gave identical red lists in 66 of 66 cells (planning:.planning/phases/89.6-large-text-200-method-test-ci-coverage-audit-inserted-2026-1/execute/89.6-45-census/RESEARCH-FINDINGS.md ("## Q4. The method")). What it cannot see: Tab ORDER defects, non-current items of a roving group, tabindex -1 focus targets. AMENDED Phase 89.6-48 (focus-targets): tabindex -1 targets a CENSUS_STATES entry names are measured; see that marker. Shift is the one key pressed: it sets keyboard modality so :focus-visible matches, and acts on nothing.
// AMENDED Phase 89.6-45 (plan review R1): census-only states in CENSUS_STATES open a menu, popover or panel in their reach, under the same write guard, as the sweep's reaches do; the walk itself presses no key that acts (Shift only, per the D62 amendment above; the plan's wording "still presses only Tab" predates D62).
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { test, expect, type Locator, type Page, type TestInfo } from '@playwright/test';

import { assertTheme, contrastRatio, forceLightMode, samplePaintedPixel, settleUntilQuiet } from './support/contrast';
import { expectNoApiWrites, settleAnimations } from './support/inFlight';
import { ALL_ROWS, FULL_CELLS, applySweepCell, sweepWriteGuard, type SurfaceRow, type SweepCell } from './support/largeTextSurfaces/index';
import { BROWSE_GAMES, isSuggestionsRead } from './support/largeTextSurfaces/browse';
import { groupPage } from './support/largeTextSurfaces/dialogs';
import { INVITE_LINK } from './support/largeTextSurfaces/friends';
import { groupId } from './support/largeTextSurfaces/group';
import { isGroupsRead } from './support/largeTextSurfaces/home';
import { isMagicValidate, isRsvpRespond, LINK_TOKEN, RSVP_PATH, signedOut } from './support/largeTextSurfaces/links';
import { openMembers, withLongMember } from './support/largeTextSurfaces/members';
import { eventPath, stageNight } from './support/largeTextSurfaces/night';
import { reachRecurring } from './support/largeTextSurfaces/profileA';
import { QR_FIXTURE_URL } from './support/largeTextSurfaces/qr';
import { routeMemberRoster } from './support/memberRoster';
import { measureRow, readRingClip, type CensusContext, type CensusRecord } from './support/ringGeometry';
import { scrubbedFetch } from './support/scrubbedFetch';

test.use({ screenshot: 'off', trace: 'off', video: 'off' });
test.describe.configure({ mode: 'parallel' });

const RESULTS_DIR = process.env.RING_CENSUS_RESULTS ?? join('test-results', 'ring-census', 'results');

// The census cells, phone first: 320 x 568 at 200% text in dark then light, 375 x 667 at normal
// text in dark then light, 768 x 1024 at 200% in dark, then the lighter page-zoom cell (SPEC A8).
const CENSUS_CELL_IDS = ['320x568-dark-200', '320x568-light-200', '375x667-dark-100', '375x667-light-100', '768x1024-dark-200', '215x466-dark-100-zoom'] as const;
const CENSUS_CELLS: readonly SweepCell[] = CENSUS_CELL_IDS.map((id) => {
  const found = FULL_CELLS.find((cell) => cell.id === id);
  if (!found) throw new Error(`the census cell ${id} is not a cell of the sweep's full lane`);
  return found;
});

// One reach per theme, as the sweep does it (the theme is an init script the next document reads:
// e2e/large-text-sweep.spec.ts ("One reached page per theme and kind of text mode")). Inside a
// theme the 200% cells are walked before the normal-text ones, 320 first: the window then never
// grows to 768 while the page is at normal text, where the phone menu closes itself
// (e2e/support/largeTextSurfaces/index.ts ("DECISION Phase 89.6 R15 (O03 flake)")).
const cellsOf = (theme: 'dark' | 'light', cells: readonly SweepCell[]): SweepCell[] => {
  const mine = cells.filter((cell) => cell.theme === theme);
  return [...mine.filter((cell) => cell.mode === '200'), ...mine.filter((cell) => cell.mode !== '200')];
};

// DECISION Phase 89.6-48 (desktop-cell): one desktop census cell, 1280 x 800 dark at normal text, walked only by the states whose controls are drawn only at a desktop width (the header's desktop list and bell, the floating feedback button) OVER walking it for every census row. Every row would add a seventh cell to 116 surfaces: about 1050 stops at 290 ms each, about 5 minutes of test time, or 2.5 minutes of a 15.5-minute dispatch with two workers (run 46222134171). It would also break the phone-only rows (the phone menu closes itself when the window grows at normal text: e2e/support/largeTextSurfaces/index.ts ("DECISION Phase 89.6 R15 (O03 flake)")), and it would add a desktop red list for controls the six phone-first cells already measure. Changing this is a decision, not a cleanup.
// It stays out of CENSUS_CELL_IDS, which takes the sweep's full-lane ids only; applySweepCell sizes it like every cell.
const DESKTOP_CELL: SweepCell = { id: '1280x800-dark-100', width: 1280, height: 800, theme: 'dark', mode: '100', zoom: false };

/** A census row: a sweep row, or a state with its own cells and focus targets (both absent on a sweep row). */
type CensusRow = SurfaceRow & {
  /** The cells this row is walked in; absent: the six census cells. */
  cells?: readonly SweepCell[];
  /** The tabindex -1 elements inside the root that the app moves focus to (see the focus-targets marker). */
  targets?: (page: Page) => Locator;
};

// Every surface row, each state its own row (a row id is unique among all rows, so it names the results file).
const ROWS: readonly CensusRow[] = ALL_ROWS;

// Census-only states (CENSUS_STATES). A state renders controls no sweep row reaches: a menu, a
// popover, a panel, a tab, or data staged by an answered read (a write the page sends on its own is
// answered IN the browser, never let through, D62 ruling 3). Each entry borrows the page, answers
// and write guard of one sweep row (surface) and opens the state in its own reach; it becomes one
// census test titled like a sweep row's, registered with sweepWriteGuard before navigating, walked
// by the same enumerate-and-focus walk, and ended with expectNoApiWrites. A reach that writes fails
// loudly and is replaced, never kept.
//
// THE FLOOR RULE. The census step's executed floor in .github/workflows/ci.yml equals the number of
// listed census tests (one per sweep row and one per state): an entry added here raises that floor
// in the same commit (zero margin, C-10).
//
// The states are filled by plans 89.6-48 and 89.6-49 (gap plans inside this phase, D62 ruling 2), one per ledger reason "89.6-4N: stage <state> for <row>".
interface CensusState {
  /** Unique among sweep rows and states: names the test and its results file. */
  id: string;
  /** The sweep row (ALL_ROWS) whose page, answers and write guard the state borrows. */
  surface: string;
  /** Opens the state under that guard and returns its scope, as a sweep row's reach does; never a write. */
  reach: NonNullable<SurfaceRow['reach']>;
  /** The cells the state is walked in; absent: the six census cells. */
  cells?: readonly SweepCell[];
  /** Reads answered in the browser, asked before the borrowed row's; undefined falls to the borrowed row's. */
  answers?: SurfaceRow['answers'];
  /** Elements inside the root that hold tabindex="-1" and that the app moves focus to. */
  targets?: (page: Page) => Locator;
}

// DECISION Phase 89.6-48 (answered-write): a write a state presses (D62 ruling 4) or a page sends by itself (ruling 3) is answered in the browser by the state's own route, registered after the write guard so it runs first, OVER leaving those rows unstaged. A request fulfilled in the browser never leaves it (the D09-error, D11 and R03 precedent and the 88.9-03 holdWrites lesson), and expectNoApiWrites still fails any write the route does not answer. Changing this is a decision, not a cleanup.
const writesRouted = new WeakMap<Page, Set<string>>();
/**
 * Answer ONE write in the browser: a request whose URL passes matches and whose method is method is
 * fulfilled with status and json (a function is asked at the moment of the request); every other
 * request falls back to the routes registered before it (the guard among them). Registered once
 * per page and key: the reach runs again for the light pass. Plan 89.6-49's link states also
 * answer a READ with a failure status through it (a preview answered 410 or 500, the RSVP respond
 * GET answered 410): answers always replies 200, and the mechanism is the same.
 */
async function routeWrite(page: Page, matches: (url: URL) => boolean, method: string, status: number, json: unknown | (() => unknown)): Promise<void> {
  const key = `${method} ${matches.toString()}`;
  const done = writesRouted.get(page) ?? new Set<string>();
  writesRouted.set(page, done);
  if (done.has(key)) return;
  done.add(key);
  await page.route(matches, async (route) => {
    if (route.request().method() !== method) {
      await route.fallback();
      return;
    }
    await route.fulfill({ status, json: typeof json === 'function' ? (json as () => unknown)() : json });
  });
}

/** A sweep row's reach, looked up by id when the state's reach runs; throws by name when the row or its reach is missing. */
function reachOf(id: string): NonNullable<SurfaceRow['reach']> {
  const row = ALL_ROWS.find((each) => each.id === id);
  if (!row?.reach) throw new Error(`census state: ${id} is not a sweep row with a reach`);
  return row.reach;
}

// The self read (a path ending in /users/<id>, never a sub-path), staged exactly as
// e2e/support/largeTextSurfaces/profileB.ts ("async function stageSelfRead(page: Page") does it: GET
// only, the exact path, timezone dropped, fetched through scrubbedFetch, the given fields merged
// into the JSON object, registered once per page. Register it before the reach navigates. The last
// body it served is kept per page for one answered write (CL2) and is never printed, attached or
// written to a results file.
const isSelfPath = (url: URL): boolean => /\/users\/[^/]+$/.test(url.pathname);
const selfStaged = new WeakSet<Page>();
const selfServed = new WeakMap<Page, Record<string, unknown>>();
async function stageSelf(page: Page, fields: Record<string, unknown>): Promise<void> {
  if (selfStaged.has(page)) return;
  selfStaged.add(page);
  await page.route(isSelfPath, async (route) => {
    if (route.request().method() !== 'GET') {
      await route.fallback();
      return;
    }
    const url = new URL(route.request().url());
    url.searchParams.delete('timezone');
    const response = await scrubbedFetch(route, { url: url.toString() });
    const body = (await response.json().catch(() => null)) as unknown;
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      await route.fulfill({ response });
      return;
    }
    const json = { ...(body as Record<string, unknown>), ...fields };
    selfServed.set(page, json);
    await route.fulfill({ response, json });
  });
}

/** Profile, loaded: goto /userProfile, then wait for the level-2 heading Timezone. */
async function openProfile(page: Page): Promise<void> {
  await page.goto('/userProfile');
  await page.getByRole('heading', { level: 2, name: 'Timezone', exact: true }).waitFor({ state: 'visible', timeout: 15_000 });
}

// Profile parts as R16-rest finds them (e2e/support/largeTextSurfaces/profileB.ts ("const cardWith = (page: Page, heading: string): Locator =>")
// and its extras' Google Calendar zone); none of them is the header card, which can draw the
// session's own name. The calendar status read's path, as profileA.ts matches it
// (e2e/support/largeTextSurfaces/profileA.ts ("const isCalendarStatus = (url: URL): boolean =>")).
const cardOf = (page: Page, heading: string): Locator => page.locator('.card').filter({ has: page.getByRole('heading', { level: 2, name: heading, exact: true }) });
const calendarZoneOf = (page: Page): Locator => page.getByRole('heading', { level: 2, name: 'Google Calendar Integration', exact: true }).locator('xpath=ancestor::div[3]');
const isCalendarStatus = (url: URL): boolean => /\/auth\/google\/status\/[^/]+$/.test(url.pathname);
// The collection card by its heading (with the BGG search open its toggle reads Hide Search):
// e2e/support/largeTextSurfaces/profileB.ts ("The card is found by its heading here").
const collectionCardByHeading = (page: Page): Locator => page.locator('.card').filter({ has: page.getByRole('heading', { level: 2, name: /^My Game Collection/ }) });
// The phone block, found from a control inside it: src/app/userProfile/page.js ("ref={phoneInputRef}>")
const phoneBlockOf = (inner: Locator): Locator => inner.locator('xpath=ancestor::div[@class="mt-2"][1]');
const STAGED_PHONE = '+12025550143';
const isSelfPhonePath = (url: URL): boolean => /\/users\/[^/]+\/phone$/.test(url.pathname);
const sessionDeadRouted = new WeakSet<Page>();
// Eight owned games in R16-rest's shape (id, name, year, picture), synthetic ids no seed owns.
const EIGHT_GAMES = ['Azul', 'Brass', 'Catan', 'Dune', 'Everdell', 'Fog', 'Gloomhaven', 'Hanabi'].map((name, i) => ({
  id: `89648000-0000-4000-8000-00000000000${i + 1}`,
  name,
  year_published: 2010 + i,
  image_url: null,
}));
/**
 * Profile with an unverified phone typed in: the self read staged with sms_enabled and no phone, a
 * valid number typed into Phone number (typing runs the validation), and Save & Verify enabled. The
 * root is the phone block. Returns Save & Verify, which only CL1 presses.
 */
async function openPhoneTyped(page: Page): Promise<{ root: Locator } & { click: () => Promise<void> }> {
  await stageSelf(page, { sms_enabled: true, phone: null, phone_verified: false });
  await openProfile(page);
  const field = page.getByRole('textbox', { name: 'Phone number', exact: true });
  await field.fill('+1 202 555 0143');
  const save = page.getByRole('button', { name: 'Save & Verify', exact: true });
  await expect(save).toBeEnabled({ timeout: 10_000 });
  await expect(save).not.toHaveAttribute('aria-disabled', 'true');
  return { root: phoneBlockOf(field), click: () => save.click() };
}
const createEventOf = (page: Page): Locator => page.getByRole('dialog', { name: 'Create Event', exact: true });
/** Create Event as D21-readonly opens it, then Manual Entry (pressed only when the visual calendar shows). */
async function openCreateEventManual(page: Page): Promise<Locator> {
  await reachOf('D21-readonly')(page);
  const dialog = createEventOf(page);
  const manual = dialog.getByRole('button', { name: 'Switch to Manual Entry', exact: true });
  if ((await manual.count()) > 0) await manual.click();
  await dialog.getByRole('button', { name: 'Next week', exact: true }).waitFor({ state: 'visible', timeout: 10_000 });
  return dialog;
}
/** A datetime-local value days from now, in the page's own time zone (negative: in the past). */
async function localDateTime(page: Page, days: number): Promise<string> {
  return page.evaluate((d) => {
    const at = new Date(Date.now() + d * 86_400_000);
    const pad = (n: number): string => String(n).padStart(2, '0');
    return `${at.getFullYear()}-${pad(at.getMonth() + 1)}-${pad(at.getDate())}T19:00`;
  }, days);
}
// The link pages' own writes, by path: src/lib/api.ts ("apiFetch('/invites/accept-by-token', {")
const isInviteAccept = (url: URL): boolean => url.pathname.endsWith('/invites/accept-by-token');
// src/lib/api.ts ("apiFetch('/events/join-game-by-token', {") and the take-over POST,
// src/lib/api.ts ("apiFetch<AcceptOwnershipResult>('/groups/accept-ownership', {")
const isJoinGame = (url: URL): boolean => url.pathname.endsWith('/events/join-game-by-token');
const isTakeOver = (url: URL): boolean => url.pathname.endsWith('/groups/accept-ownership');
// The two link previews a state answers with a failure status (links.ts answers them 200 by path).
const isGameInvitePreview = (url: URL): boolean => url.pathname.includes('/events/invite-preview/');
const isRestorePreview = (url: URL): boolean => url.pathname.includes('/groups/restore-preview/');
/** A link page opened, signed out or not as the caller left the cookies; waits for one text in main. */
async function openLink(page: Page, path: string, text: string): Promise<{ root: Locator }> {
  await page.goto(path);
  const root = page.locator('main');
  await root.getByText(text, { exact: true }).first().waitFor({ state: 'visible', timeout: 15_000 });
  await settleAnimations(root);
  return { root };
}
// A synthetic pending member for Manage Members (a placeholder name, no address), in members.ts's row shape.
const PENDING_MEMBER = { id: '89649000-0000-4000-8000-0000000000e1', user_id: 'auth0|e2e-census-pending', username: 'Census Pending Member', email: null, UserGroup: { role: 'pending' } };
// A player count Browse games is answered empty for (S20); no staged game takes nine players.
const CENSUS_PLAYER_COUNT = '9';
// S19's per-page order flag: the suggestions read answered with games until Browse more is pressed.
const browseOrder = new WeakMap<Page, { empty: boolean }>();
// S12's roster route, once per page (a page's routes outlive its navigations).
const pendingViewer = new WeakSet<Page>();
// S21: a closed ballot tied between two options (the fields BallotSection.js reads), once per page.
const tieRouted = new WeakSet<Page>();
const TIED_OPTIONS = [
  { id: '89649000-0000-4000-8000-0000000000b1', game_id: null, game_name: 'Census Tie Azul' },
  { id: '89649000-0000-4000-8000-0000000000b2', game_id: null, game_name: 'Census Tie Brass' },
];
const TIED_BALLOT = { ballot_status: 'closed', rsvp_deadline: null, winner: null, needs_tie_break: true, needs_fallback_pick: false, options: TIED_OPTIONS, tied_options: TIED_OPTIONS };
// Friends: the person a search finds (S23) and one received request (S24); placeholder names, no address.
const CENSUS_STRANGER = { id: '89649000-0000-4000-8000-0000000000f3', username: 'Census Stranger' };
const CENSUS_REQUEST = { id: 'e2e-census-request-1', Requester: { id: '89649000-0000-4000-8000-0000000000f4', username: 'Census Requester' } };
/**
 * Refuse the clipboard write on the current document, as the QR row's copy check does
 * (e2e/support/largeTextSurfaces/qr.ts ("const refuse = () => Promise.reject(new Error('e2e: the clipboard write is refused'));")):
 * never an init script, which runs only on documents loaded after it. That check is a whole cell
 * assertion, so the four lines are written here rather than imported.
 */
async function refuseClipboard(page: Page): Promise<void> {
  await page.evaluate(() => {
    const clipboard = navigator.clipboard;
    const refuse = (): Promise<void> => Promise.reject(new Error('e2e: the clipboard write is refused'));
    clipboard.writeText = refuse;
    if (clipboard.writeText !== refuse) Object.defineProperty(clipboard, 'writeText', { configurable: true, writable: true, value: refuse });
  });
}
/** A reach that opens Profile and returns one card, found by its level-2 heading. */
const profileCard =
  (heading: string): CensusState['reach'] =>
  async (page) => {
    await openProfile(page);
    const root = cardOf(page, heading);
    await root.waitFor({ state: 'visible', timeout: 15_000 });
    return { root };
  };

const CENSUS_STATES: readonly CensusState[] = [
  // Rows 1 and 3 (the logo and the phone menu button) and, at the desktop cell, rows 2 and 20 (the
  // desktop links and the desktop bell). O01's answers draw one pending invite, so the menu button
  // carries its dot. Nothing is pressed.
  {
    id: 'S01-header',
    surface: 'O01',
    cells: [...CENSUS_CELLS, DESKTOP_CELL],
    reach: async (page) => {
      await page.goto('/');
      await page.getByRole('button', { name: 'Toggle menu', exact: true, includeHidden: true }).waitFor({ state: 'attached', timeout: 15_000 });
      return { root: page.getByRole('navigation', { name: 'Main', exact: true }) };
    },
  },

  // ---- First wave: a scope only, or the desktop cell (plan 89.6-48 Task 3, commit A) ----
  // Row 12: the floating feedback button, drawn only at a desktop width; O09 reaches it at 1280.
  { id: 'S02-feedback-fab', surface: 'O09', cells: [DESKTOP_CELL], reach: async (page) => reachOf('O09')(page) },
  // Row 51: Profile's breadcrumb (Home, Profile; no name).
  {
    id: 'S35-breadcrumb',
    surface: 'R16-rest',
    reach: async (page) => {
      await openProfile(page);
      return { root: page.getByRole('navigation', { name: 'Breadcrumb', exact: true }) };
    },
  },
  // Row 59: the Google Calendar zone, not connected (Connect Google Calendar).
  {
    id: 'S39-calendar-zone',
    surface: 'R16-rest',
    answers: (url) => (isCalendarStatus(url) ? { connected: false } : undefined),
    reach: async (page) => {
      await openProfile(page);
      await page.getByRole('button', { name: 'Connect Google Calendar', exact: true }).waitFor({ state: 'visible', timeout: 15_000 });
      return { root: calendarZoneOf(page) };
    },
  },
  // Rows 60 and 71: the Notification Preferences card (its switches; Switch.tsx shares its key, step 4).
  { id: 'S41-notification-prefs', surface: 'R16-rest', reach: profileCard('Notification Preferences') },
  // Row 61: the Tutorial card (Replay Tutorial; never pressed).
  { id: 'S42-tutorial-card', surface: 'R16-rest', reach: profileCard('Tutorial') },
  // Row 10: the Danger Zone section (Delete My Account; never pressed).
  {
    id: 'S43-danger-zone',
    surface: 'R16-rest',
    reach: async (page) => {
      await openProfile(page);
      const root = page.locator('section.card').filter({ has: page.getByRole('heading', { level: 2, name: 'Danger Zone', exact: true }) });
      await root.waitFor({ state: 'visible', timeout: 15_000 });
      return { root };
    },
  },
  // Row 22: the whole Recurring Check-ins card with R08-schedules' two staged schedules (that row's
  // root is the inner list only), so + New Schedule is in scope. Nothing is pressed.
  {
    id: 'S15-recurring-card',
    surface: 'R08-schedules',
    reach: async (page) => {
      await reachRecurring(page);
      await page.getByRole('heading', { level: 3, name: 'Saturday Afternoon Campaign Session', exact: true }).waitFor({ state: 'visible', timeout: 15_000 });
      const root = page
        .locator('div')
        .filter({ has: page.getByRole('heading', { level: 3, name: 'Recurring Check-ins', exact: true }) })
        .filter({ has: page.getByRole('button', { name: '+ New Schedule', exact: true }) })
        .last();
      await settleAnimations(root);
      return { root };
    },
  },

  // ---- Profile, staged data (commit B). The phone states' root is the phone block alone; its number
  // is staged or typed (a 555-01xx number, reserved for fiction) and no input value is ever read. ----
  // Rows 52 and 53: the username editor open (Save and Cancel; Save is never pressed).
  {
    id: 'S36-username-editor',
    surface: 'R16-identity',
    reach: async (page) => {
      await reachOf('R16-identity')(page);
      await page.getByRole('button', { name: 'Edit username', exact: true }).click();
      const save = page.getByRole('button', { name: 'Save', exact: true });
      const cancel = page.getByRole('button', { name: 'Cancel', exact: true });
      await save.waitFor({ state: 'visible', timeout: 15_000 });
      const root = page.locator('div').filter({ has: save }).filter({ has: cancel }).last();
      await settleAnimations(root);
      return { root };
    },
  },
  // Row 54: an unverified phone typed in (Save & Verify enabled; never pressed).
  { id: 'S37-phone-unverified', surface: 'R16-availability', reach: async (page) => openPhoneTyped(page) },
  // Row 57: a verified phone (Change number in the verified row).
  {
    id: 'S38-phone-verified',
    surface: 'R16-availability',
    reach: async (page) => {
      await stageSelf(page, { sms_enabled: true, phone: STAGED_PHONE, phone_verified: true });
      await openProfile(page);
      const change = page.getByRole('button', { name: 'Change number', exact: true });
      await change.waitFor({ state: 'visible', timeout: 15_000 });
      return { root: phoneBlockOf(change) };
    },
  },
  // Rows 55 and 56 (D62 ruling 4, last attempt, answered write): the savePhone POST answered 200 in
  // the browser, so the block moves to code entry (Verify, Change number); six digits typed enable
  // Verify, which is never pressed.
  {
    id: 'CL1-phone-verifying',
    surface: 'R16-availability',
    reach: async (page) => {
      await routeWrite(page, isSelfPhonePath, 'POST', 200, {});
      const save = await openPhoneTyped(page);
      await save.click();
      const code = page.getByRole('textbox', { name: 'Verification code', exact: true });
      await code.waitFor({ state: 'visible', timeout: 15_000 });
      // The page draws a second control named Verify outside the block: Verify is found in the block.
      const block = phoneBlockOf(code);
      // Verify enables once six digits are typed (typing sends nothing; Verify is never pressed).
      await code.fill('123456');
      await expect(block.getByRole('button', { name: 'Verify', exact: true })).toBeEnabled({ timeout: 10_000 });
      return { root: block };
    },
  },
  // Row 50 (last attempt, answered write): the phone removal DELETE answered 200 in the browser with
  // the self body stageSelf last served, phone cleared and sms_enabled kept, so the SMS-disabled
  // banner shows. Remove is pressed twice (the two-tap gate); the banner is the root.
  {
    id: 'CL2-sms-banner',
    surface: 'R16-availability',
    reach: async (page) => {
      await routeWrite(page, isSelfPhonePath, 'DELETE', 200, () => ({ ...(selfServed.get(page) ?? {}), phone: null, phone_verified: false, sms_enabled: true }));
      await stageSelf(page, { sms_enabled: true, phone: STAGED_PHONE, phone_verified: true });
      await openProfile(page);
      const change = page.getByRole('button', { name: 'Change number', exact: true });
      await change.waitFor({ state: 'visible', timeout: 15_000 });
      const remove = phoneBlockOf(change).getByRole('button', { name: 'Remove', exact: true });
      await remove.click();
      await expect(phoneBlockOf(change).getByRole('button', { name: 'Tap again to remove', exact: true })).toBeVisible({ timeout: 10_000 });
      await phoneBlockOf(change).getByRole('button', { name: 'Tap again to remove', exact: true }).click();
      const banner = page.getByText('SMS disabled — add a phone number to re-enable.', { exact: true }).locator('xpath=..');
      await banner.waitFor({ state: 'visible', timeout: 15_000 });
      await settleAnimations(banner);
      return { root: banner };
    },
  },
  // Row 58: the Calendar zone with D32's answer (connected): Disconnect Calendar, never pressed.
  {
    id: 'S40-calendar-connected',
    surface: 'D32',
    reach: async (page) => {
      await openProfile(page);
      await page.getByRole('button', { name: 'Disconnect Calendar', exact: true }).waitFor({ state: 'visible', timeout: 15_000 });
      return { root: calendarZoneOf(page) };
    },
  },
  // Rows 62 and 63: a BGG username typed (Import Collection enables) and + Add from BGG open with a
  // query typed (Search enables). Neither is pressed. With the search open the toggle reads Hide
  // Search, so the card is found by its heading, as R16-bgg finds it.
  {
    id: 'S44-bgg-typed',
    surface: 'R16-rest',
    reach: async (page) => {
      await reachOf('R16-rest')(page);
      await page.getByRole('textbox', { name: 'BoardGameGeek username', exact: true }).fill('censusbggname');
      await page.getByRole('button', { name: '+ Add from BGG', exact: true }).click();
      await page.getByRole('textbox', { name: 'Search BoardGameGeek' }).fill('twilight');
      await expect(page.getByRole('button', { name: 'Import Collection', exact: true })).not.toHaveAttribute('aria-disabled', 'true');
      const root = collectionCardByHeading(page);
      await settleAnimations(root);
      return { root };
    },
  },
  // Rows 64 and 65: eight owned games (more than any width shows closed), the collection bar pressed;
  // the app then moves focus to the first revealed title (a tabindex -1 target).
  {
    id: 'S45-collection-open',
    surface: 'R16-rest',
    answers: (url) => (/\/user-games\/user\/[^/]+$/.test(url.pathname) ? EIGHT_GAMES : undefined),
    reach: async (page) => {
      await openProfile(page);
      const bar = page.getByRole('button', { name: `Show all ${EIGHT_GAMES.length} games`, exact: true });
      await bar.click();
      // Open, the bar reads Show fewer.
      await expect(page.getByRole('button', { name: 'Show fewer', exact: true })).toHaveAttribute('aria-expanded', 'true');
      const root = collectionCardByHeading(page);
      await settleAnimations(root);
      return { root };
    },
    targets: (page) => collectionCardByHeading(page).locator('[tabindex="-1"]'),
  },
  // Row 66 (and row 69 if the frame's banner draws Sign in): the self read answered 401, so Profile
  // shows its session-dead frame, which takes focus (a tabindex -1 target). The page's one sign-in
  // redirect has already happened (its latch is set before the page loads), as when a person comes
  // back from signing in and the token is still refused. The latch key's prefix:
  // src/lib/hooks/useSignInRedirect.ts ("const SIGN_IN_LATCH_PREFIX = 'ngauth:signinRedirect:';")
  // Without the latch the 401 sends the page to the sign-in route (first local attempt, plan 89.6-48).
  {
    id: 'S46-session-dead',
    surface: 'R16-availability',
    reach: async (page) => {
      if (!sessionDeadRouted.has(page)) {
        sessionDeadRouted.add(page);
        await page.route(isSelfPath, async (route) => {
          if (route.request().method() !== 'GET') {
            await route.fallback();
            return;
          }
          await route.fulfill({ status: 401, json: { error: 'unauthorized' } });
        });
        await page.addInitScript(() => window.sessionStorage.setItem('ngauth:signinRedirect:/userProfile', '1'));
      }
      await page.goto('/userProfile');
      const root = page.locator('[data-page-frame]');
      await root.waitFor({ state: 'visible', timeout: 20_000 });
      await settleAnimations(root);
      return { root };
    },
    targets: (page) => page.locator('[data-page-frame] [tabindex="-1"]'),
  },

  // ---- Home (commit C) ----
  // Row 49: the removed-from-group notice (it shows after a dwell); its Dismiss is never pressed.
  {
    id: 'S03-removed-notice',
    surface: 'R01',
    reach: async (page) => {
      await page.goto('/?removedFrom=e2e');
      const root = page.locator('[data-testid="removed-from-group-status"]').locator('xpath=..');
      await root.getByRole('button', { name: 'Dismiss', exact: true }).waitFor({ state: 'visible', timeout: 15_000 });
      await settleAnimations(root);
      return { root };
    },
  },
  // Row 30: the tutorial's Welcome slide (the self read staged with tutorial_version 0). Nothing is pressed.
  {
    id: 'S04-tutorial',
    surface: 'R01',
    reach: async (page) => {
      await stageSelf(page, { tutorial_version: 0 });
      await page.goto('/');
      const start = page.getByRole('button', { name: 'Show me how it works', exact: true });
      await start.waitFor({ state: 'visible', timeout: 15_000 });
      const root = start.locator('xpath=..');
      await settleAnimations(root);
      return { root };
    },
  },

  // ---- Create Event (commit C): D21-readonly's reach opens it with the staged roster; each state
  // then changes form state only. The root is the narrowest box holding the target controls. ----
  // Rows 25 and 26: Manual Entry, one week on, so Previous week and Today enable.
  {
    id: 'S05-week-nav',
    surface: 'D21-readonly',
    reach: async (page) => {
      const dialog = await openCreateEventManual(page);
      const previous = dialog.getByRole('button', { name: 'Previous week', exact: true });
      const next = dialog.getByRole('button', { name: 'Next week', exact: true });
      await next.click();
      await expect(previous).toBeEnabled({ timeout: 10_000 });
      // A has-locator is matched inside each candidate, so it starts at the page, not at the dialog.
      const root = dialog
        .locator('div')
        .filter({ has: page.getByRole('button', { name: 'Previous week', exact: true }) })
        .filter({ has: page.getByRole('button', { name: 'Next week', exact: true }) })
        .last();
      await settleAnimations(root);
      return { root };
    },
  },
  // Rows 27 and 28: the staged member Alice's Remove pressed (form state only), so the Undo bar
  // shows; it names whoever it removed, so it is the staged row, never the session's own.
  {
    id: 'S06-undo-bar',
    surface: 'D21-readonly',
    reach: async (page) => {
      await reachOf('D21-readonly')(page);
      const dialog = createEventOf(page);
      const participants = dialog.getByRole('group', { name: 'Participants (required)', exact: true });
      await participants.locator('div.border-b').filter({ has: page.getByText('Alice', { exact: true }) }).first().getByRole('button', { name: 'Remove', exact: true }).click();
      const undo = dialog.getByRole('button', { name: /^Undo/ });
      const dismiss = dialog.getByRole('button', { name: /^Dismiss undo for/ });
      await undo.waitFor({ state: 'visible', timeout: 10_000 });
      const root = dialog
        .locator('div')
        .filter({ has: page.getByRole('button', { name: /^Undo/ }) })
        .filter({ has: page.getByRole('button', { name: /^Dismiss undo for/ }) })
        .last();
      await settleAnimations(root);
      return { root };
    },
  },
  // Rows 5 and 6: Manual Entry, a start 14 days ahead (the RSVP field shows only for a future start)
  // and a deadline 7 days ahead (the ballot editor mounts), + Add game option pressed once.
  {
    id: 'S07-ballot-editor',
    surface: 'D21-readonly',
    reach: async (page) => {
      const dialog = await openCreateEventManual(page);
      await dialog.locator('#start_date').fill(await localDateTime(page, 14));
      await dialog.locator('#rsvp_deadline').fill(await localDateTime(page, 7));
      const add = dialog.getByRole('button', { name: '+ Add game option', exact: true });
      await add.click();
      const remove = dialog.getByRole('button', { name: /^Remove game option/ });
      await remove.first().waitFor({ state: 'visible', timeout: 10_000 });
      const root = dialog
        .locator('div')
        .filter({ has: page.getByRole('button', { name: '+ Add game option', exact: true }) })
        .filter({ has: page.getByRole('button', { name: /^Remove game option/ }) })
        .last();
      await settleAnimations(root);
      return { root };
    },
  },
  // Row 11: Manual Entry, a start 7 days back, so the result fields show (the group-win checkbox).
  {
    id: 'S08-result-fields',
    surface: 'D21-readonly',
    reach: async (page) => {
      const dialog = await openCreateEventManual(page);
      await dialog.locator('#start_date').fill(await localDateTime(page, -7));
      const checkbox = dialog.locator('#is_group_win');
      await checkbox.waitFor({ state: 'visible', timeout: 10_000 });
      const root = dialog.locator('div').filter({ has: page.locator('#is_group_win') }).last();
      await settleAnimations(root);
      return { root };
    },
  },
  // Row 24: the self read staged with no timezone (registered before the reach navigates), so the
  // nudge banner shows; the provider writes only on a pick, and expectNoApiWrites fails any write.
  {
    id: 'S09-timezone-nudge',
    surface: 'D21-readonly',
    reach: async (page) => {
      await stageSelf(page, { timezone: null });
      await reachOf('D21-readonly')(page);
      const root = createEventOf(page).getByRole('status').filter({ hasText: 'Your timezone isn' });
      await root.waitFor({ state: 'visible', timeout: 15_000 });
      await settleAnimations(root);
      return { root };
    },
  },

  // ---- Plan 89.6-49: the link pages a signed-in visitor acts on (D62 ruling 3) ----
  // Rows 36 and 37: the invite accept page, signed IN (cookies kept: the accept runs only for a
  // signed-in visitor). The page posts the accept on load; that POST is answered here with success
  // and a placeholder group id, which the accepted branch reads for Go to Group:
  // src/app/invite/accept/page.js ("setGroupId(result.group_id || null);")
  // Go to Group and Go Home are never pressed.
  {
    id: 'CS1-invite-accepted',
    surface: 'R09',
    reach: async (page) => {
      await routeWrite(page, isInviteAccept, 'POST', 200, { success: true, group_id: 'large-text-sweep-group' });
      await page.goto(`/invite/accept?token=${LINK_TOKEN}`);
      await page.getByRole('link', { name: 'Go to Group', exact: true }).waitFor({ state: 'visible', timeout: 15_000 });
      return { root: page.locator('main') };
    },
  },

  // ---- Plan 89.6-49 commit A: dialogs and panels. The root is the narrowest box holding the
  // controls the state renders (never the whole dialog, which its sweep row already walks). ----
  // Row 17: Customize Group's Leave arm, unpressed. D07-leave's reach presses Leave Group (its
  // roster makes the owner an admin beside a synthetic member); Cancel then only resets form state,
  // src/app/components/GroupSettings.js ("onClick={() => { setShowLeaveConfirm(false); setLeaveError(''); }}")
  // so Leave Group shows again. Confirm Leave and Leave Group are never pressed.
  {
    id: 'S10-leave-arm',
    surface: 'D07-leave',
    reach: async (page) => {
      const reached = await reachOf('D07-leave')(page);
      const dialog = reached.dialog ?? reached.root;
      const root = dialog.getByRole('heading', { level: 3, name: 'Leave Group', exact: true }).locator('xpath=..');
      await root.getByRole('button', { name: 'Cancel', exact: true }).click();
      await root.getByRole('button', { name: 'Leave Group', exact: true }).waitFor({ state: 'visible', timeout: 10_000 });
      await settleAnimations(root);
      return { root };
    },
  },
  // Rows 18 and 19: Manage Group Members with one synthetic pending member (a placeholder name, no
  // address) added to D12's own roster transform, registered before the dialog opens (members.ts
  // opens it with the transform it is given). Approve and Reject are never pressed. The root is the
  // Pending Members box: src/app/components/ManageMembers.js ("members.filter(m => m.UserGroup?.role === 'pending').length > 0 && (")
  {
    id: 'S11-pending-member',
    surface: 'D12',
    reach: async (page) => {
      const dialog = await openMembers(page, (rows) => [...withLongMember(rows), PENDING_MEMBER], 'Manage Group Members');
      const root = dialog.getByRole('heading', { level: 3, name: 'Pending Members', exact: true }).locator('xpath=../..');
      await root.getByText(PENDING_MEMBER.username, { exact: true }).first().waitFor({ state: 'visible', timeout: 15_000 });
      await settleAnimations(root);
      return { root };
    },
  },
  // Row 13: Report Bug with a subject and a description typed, so Submit enables:
  // src/app/components/FeedbackForm.js ("disabled={!subject.trim() || !description.trim()}")
  // Typing sends nothing; Submit is never pressed. The root is the row holding Cancel and Submit.
  {
    id: 'S16-report-typed',
    surface: 'D10',
    reach: async (page) => {
      const reached = await reachOf('D10')(page);
      const dialog = reached.dialog ?? reached.root;
      await dialog.locator('#feedback-form-subject').fill('Census subject');
      await dialog.locator('#feedback-form-description').fill('Census description of a problem.');
      await expect(dialog.getByRole('button', { name: 'Submit', exact: true })).toBeEnabled({ timeout: 10_000 });
      const root = dialog
        .locator('div')
        .filter({ has: page.getByRole('button', { name: 'Submit', exact: true }) })
        .filter({ has: page.getByRole('button', { name: 'Cancel', exact: true }) })
        .last();
      await settleAnimations(root);
      return { root };
    },
  },
  // Row 14: the invite panel's Copy Invite Link pressed with the clipboard refused, so the link is
  // shown to copy by hand: src/app/components/FriendInvitePanel.js ("{copyFailed ? (")
  // The link is D02's staged one, never a real token. The root is the box holding it.
  {
    id: 'S17-invite-copy-refused',
    surface: 'D02',
    reach: async (page) => {
      const reached = await reachOf('D02')(page);
      const dialog = reached.dialog ?? reached.root;
      await refuseClipboard(page);
      await dialog.getByRole('button', { name: 'Copy Invite Link', exact: true }).click();
      const link = dialog.getByRole('link', { name: INVITE_LINK.invite_url, exact: true });
      await link.waitFor({ state: 'visible', timeout: 10_000 });
      const root = link.locator('xpath=..');
      await settleAnimations(root);
      return { root };
    },
  },
  // Row 23: the QR box's Copy Invite Link pressed with the clipboard refused (the same stub), so
  // the fixture link is shown: src/app/components/QRCodeModal.js ("{copyFailed && url ? (")
  {
    id: 'S18-qr-copy-refused',
    surface: 'D06',
    reach: async (page) => {
      const reached = await reachOf('D06')(page);
      const dialog = reached.dialog ?? reached.root;
      await refuseClipboard(page);
      await dialog.getByRole('button', { name: 'Copy Invite Link', exact: true }).click();
      const link = dialog.getByRole('link', { name: QR_FIXTURE_URL, exact: true });
      await link.waitFor({ state: 'visible', timeout: 10_000 });
      const root = link.locator('xpath=..');
      await settleAnimations(root);
      return { root };
    },
  },
  // Row 8: Browse games with the library empty (no filters, never any result):
  // src/app/components/BrowseMoreModal.js ("const libraryEmpty = isEmpty && !settledFiltersActive && !hasEverHadResults;")
  // The suggestion slot (which must show games to offer Browse more) and the dialog send the same
  // group suggestions read, with the same query when no duration is set (the slot's query and the
  // dialog's first load), so the read cannot be told apart by its URL. The slot's query:
  // src/app/components/QuickSuggestions.js ("sort: 'rating',")
  // It is told apart by order: this state's own route answers it with D23's five games until
  // Browse more is pressed and empty after. Add games to your collection is never pressed.
  {
    id: 'S19-browse-library-empty',
    surface: 'D23',
    reach: async (page) => {
      const order = browseOrder.get(page) ?? { empty: false };
      if (!browseOrder.has(page)) {
        browseOrder.set(page, order);
        await page.route(isSuggestionsRead, async (route) => {
          if (route.request().method() !== 'GET') {
            await route.fallback();
            return;
          }
          await route.fulfill({ status: 200, json: { suggestions: order.empty ? [] : BROWSE_GAMES } });
        });
      }
      order.empty = false;
      await page.goto(groupPage());
      await page.getByRole('button', { name: 'Create Event', exact: true }).click();
      const browseMore = page.getByTestId('quick-suggestions-slot').getByRole('button', { name: 'Browse more' });
      await browseMore.waitFor({ state: 'visible', timeout: 15_000 });
      order.empty = true;
      await browseMore.click();
      const add = page.getByRole('dialog', { name: 'Browse games' }).getByRole('link', { name: 'Add games to your collection', exact: true });
      await add.waitFor({ state: 'visible', timeout: 15_000 });
      const root = add.locator('xpath=..');
      await settleAnimations(root);
      return { root };
    },
  },
  // Row 9: Browse games with a player count typed whose read comes back empty, after a first load
  // with results: src/app/components/BrowseMoreModal.js ("const filtersYieldNone = isEmpty && (settledFiltersActive || hasEverHadResults);")
  // Reset filters is never pressed.
  {
    id: 'S20-browse-filters-none',
    surface: 'D23',
    answers: (url) => (isSuggestionsRead(url) && url.searchParams.get('playerCount') === CENSUS_PLAYER_COUNT ? { suggestions: [] } : undefined),
    reach: async (page) => {
      const reached = await reachOf('D23')(page);
      const dialog = reached.dialog ?? reached.root;
      await dialog.getByRole('spinbutton', { name: 'Player count', exact: true }).fill(CENSUS_PLAYER_COUNT);
      const reset = dialog.getByRole('button', { name: 'Reset filters', exact: true });
      await reset.waitFor({ state: 'visible', timeout: 15_000 });
      const root = reset.locator('xpath=..');
      await settleAnimations(root);
      return { root };
    },
  },

  // ---- Plan 89.6-49 commit B: the group page and Friends ----
  // Row 21: the group page seen by a pending member. The roster read is answered with the viewer's
  // own row (the owner's) made pending, registered before the group page opens as R07-games opens
  // it (the page takes the viewer's role from the roster). Dismiss banner is never pressed:
  // src/app/groupHomePage/page.js ("{userRole === 'pending' && <PendingMemberBanner")
  {
    id: 'S12-viewer-pending',
    surface: 'R07-games',
    reach: async (page) => {
      if (!pendingViewer.has(page)) {
        pendingViewer.add(page);
        await routeMemberRoster(page, groupId(), (rows) =>
          rows.map((row) => {
            const member = row as { UserGroup?: { role?: string } };
            return member.UserGroup?.role === 'owner' ? { ...member, UserGroup: { ...member.UserGroup, role: 'pending' } } : row;
          }),
        );
      }
      await reachOf('R07-games')(page);
      const dismiss = page.getByRole('button', { name: 'Dismiss banner', exact: true });
      await dismiss.waitFor({ state: 'visible', timeout: 15_000 });
      const root = dismiss.locator('xpath=ancestor::div[contains(@class, "rounded-card")][1]');
      await settleAnimations(root);
      return { root };
    },
  },
  // Row 15: Play history filtered by a winner with no wins (members are offered with a count of 0),
  // so its no-match box shows: src/app/components/GroupGamesList.js ("{(filterWinner || filterPicker) && filteredGames.length === 0 && (")
  // Filtering is in the page; Clear filters is never pressed.
  {
    id: 'S13-history-no-match',
    surface: 'R07-history',
    reach: async (page) => {
      const { root: section } = await reachOf('R07-history')(page);
      await section.getByRole('button', { name: /^Filter/ }).click();
      const winner = section.locator('#group-games-filter-winner');
      await winner.waitFor({ state: 'visible', timeout: 10_000 });
      const first = await winner.evaluate((el) => Array.from((el as HTMLSelectElement).options).find((option) => option.value !== '')?.value ?? '');
      if (first === '') throw new Error('S13: the winner filter offers no member');
      await winner.selectOption(first);
      const root = section.locator('div').filter({ has: page.getByText('No games match these filters', { exact: true }) }).last();
      await root.waitFor({ state: 'visible', timeout: 10_000 });
      await settleAnimations(root);
      return { root };
    },
  },
  // Row 16: the Library tab searched for a word no game holds, so its no-results box shows:
  // src/app/components/GroupLibrary.js ("{filteredGames.length === 0 && hasActiveFilters && (")
  {
    id: 'S14-library-no-match',
    surface: 'R07-library',
    reach: async (page) => {
      const { root: main } = await reachOf('R07-library')(page);
      await main.getByRole('textbox', { name: 'Search games', exact: true }).fill('zzcensusnomatch');
      const root = main.locator('div').filter({ has: page.getByText('No games found', { exact: true }) }).last();
      await root.waitFor({ state: 'visible', timeout: 10_000 });
      await settleAnimations(root);
      return { root };
    },
  },
  // Row 70: Play history's banner after a retry that failed too (R07-history-error's route answers
  // every games read 500), so Report this shows: src/components/ui/FetchErrorBanner.tsx ("{state.retryFailed && openReport ? (")
  // Try again is pressed once (a GET); Report this is never pressed.
  {
    id: 'S34-history-retry-failed',
    surface: 'R07-history-error',
    reach: async (page) => {
      const { root: section } = await reachOf('R07-history-error')(page);
      await section.getByRole('button', { name: 'Try again', exact: true }).first().click();
      const report = section.getByText('Report this', { exact: true });
      await report.first().waitFor({ state: 'visible', timeout: 15_000 });
      const root = section
        .locator('div')
        .filter({ has: page.getByRole('button', { name: 'Try again', exact: true }) })
        .filter({ has: page.getByText('Report this', { exact: true }) })
        .last();
      await settleAnimations(root);
      return { root };
    },
  },
  // Rows 31 and 32: Friends, a placeholder address typed and Search pressed (a GET), the search
  // answered with one stranger (a placeholder name, no address), so Send Request shows. Send
  // Request is never pressed. The root is the Add Friend card.
  {
    id: 'S23-friends-search',
    surface: 'R04',
    answers: (url) => (url.pathname.endsWith('/friendships/search') ? CENSUS_STRANGER : undefined),
    reach: async (page) => {
      await reachOf('R04')(page);
      const root = page.locator('.card').filter({ has: page.getByRole('heading', { level: 2, name: 'Add Friend', exact: true }) });
      await root.getByRole('textbox', { name: "Friend's email address", exact: true }).fill('census-stranger@example.test');
      await root.getByRole('button', { name: 'Search', exact: true }).click();
      await root.getByRole('button', { name: 'Send Request', exact: true }).waitFor({ state: 'visible', timeout: 15_000 });
      await settleAnimations(root);
      return { root };
    },
  },
  // Rows 33 and 34: Friends, the Requests tab with one received request staged (a placeholder
  // name); Accept and Decline are never pressed. The root is the box holding the request rows.
  {
    id: 'S24-friends-requests',
    surface: 'R04',
    answers: (url) =>
      url.pathname.endsWith('/friendships') && url.searchParams.get('status') === 'pending' && url.searchParams.get('direction') === 'received' ? [CENSUS_REQUEST] : undefined,
    reach: async (page) => {
      await reachOf('R04')(page);
      await page.getByRole('main').getByRole('button', { name: /^Requests/ }).click();
      const row = page.locator(`[data-request-row="${CENSUS_REQUEST.id}"]`);
      await row.waitFor({ state: 'visible', timeout: 15_000 });
      const root = row.locator('xpath=..');
      await settleAnimations(root);
      return { root };
    },
  },

  // ---- Plan 89.6-49 commit C: the link pages. Signed out (cookies cleared, as links.ts does),
  // unless the page acts only for a signed-in visitor (CS2, CS3, S28, CL3, CL4 keep the cookies).
  // Each writes its own reach: the borrowed reaches clear cookies and wait for the success heading,
  // which these states never show. Every route is registered after the guard and before the
  // navigation; the token is links.ts's placeholder. The root is the page's main. ----
  // Row 4: the availability link whose validate POST fails (500), so the amber card offers Try again.
  {
    id: 'S25-availability-error',
    surface: 'R03',
    reach: async (page) => {
      await routeWrite(page, isMagicValidate, 'POST', 500, { error: 'large-text census: the link check failed' });
      await signedOut(page);
      return openLink(page, `/availability-form/${LINK_TOKEN}`, 'Try again');
    },
  },
  // Row 39: the game invite whose preview answers 410 (expired): src/app/invite/game/[token]/page.js ("if (err?.status === 410) {")
  {
    id: 'S26-game-expired',
    surface: 'R10',
    reach: async (page) => {
      await routeWrite(page, isGameInvitePreview, 'GET', 410, { error: 'large-text census: expired' });
      await signedOut(page);
      return openLink(page, `/invite/game/${LINK_TOKEN}`, 'Go Home');
    },
  },
  // Row 41: the game invite whose preview answers 500 (a transient failure), so it offers Retry.
  {
    id: 'S27-game-transient',
    surface: 'R10',
    reach: async (page) => {
      await routeWrite(page, isGameInvitePreview, 'GET', 500, { error: 'large-text census: the preview failed' });
      await signedOut(page);
      return openLink(page, `/invite/game/${LINK_TOKEN}`, 'Retry');
    },
  },
  // Row 38 (D62 ruling 3, signed in): the page posts the join on load; the POST is answered 200
  // with success: src/app/invite/game/[token]/page.js ("} else if (result?.success) {")
  // Go to event is never pressed.
  {
    id: 'CS2-game-joined',
    surface: 'R10',
    reach: async (page) => {
      await routeWrite(page, isJoinGame, 'POST', 200, { success: true });
      return openLink(page, `/invite/game/${LINK_TOKEN}`, 'Go to event');
    },
  },
  // Row 40 (ruling 3, signed in): the join POST answered 401, so the page offers the sign-in round
  // trip in place of Retry: src/app/invite/game/[token]/page.js ("const signIn = err?.status === 401;")
  {
    id: 'CS3-game-join-401',
    surface: 'R10',
    reach: async (page) => {
      await routeWrite(page, isJoinGame, 'POST', 401, { code: 'unauthorized', message: 'large-text census: signed out' });
      return openLink(page, `/invite/game/${LINK_TOKEN}`, 'Sign in to try again');
    },
  },
  // Row 42 (signed in): the restore link's live offer, Take over this group (never pressed; the
  // page sends nothing until it is pressed).
  {
    id: 'S28-restore-signed-in',
    surface: 'R13',
    reach: async (page) => openLink(page, `/restore/group/${LINK_TOKEN}`, 'Take over this group'),
  },
  // Row 44: the restore link already used by another member, signed out, so it offers sign-in:
  // src/app/restore/group/[token]/page.tsx ("if (data.status === 'already_restored') {")
  {
    id: 'S29-restore-already',
    surface: 'R13',
    answers: (url) => (isRestorePreview(url) ? { status: 'already_restored', group_id: 'large-text-sweep-group', group_name: 'Census Restored Group' } : undefined),
    reach: async (page) => {
      await signedOut(page);
      return openLink(page, `/restore/group/${LINK_TOKEN}`, 'Sign in to open it');
    },
  },
  // Rows 45 and 47: the restore preview fails (500), so the page offers Try again and Go Home.
  {
    id: 'S30-restore-preview-error',
    surface: 'R13',
    reach: async (page) => {
      await routeWrite(page, isRestorePreview, 'GET', 500, { error: 'large-text census: the preview failed' });
      await signedOut(page);
      return openLink(page, `/restore/group/${LINK_TOKEN}`, 'Try again');
    },
  },
  // Row 43 (D62 ruling 4, last attempt, signed in): Take over pressed, its POST answered 409 with no
  // group id, so no redirect is scheduled and a link is offered: src/app/restore/group/[token]/page.tsx ("setHandoff('link-only');")
  // Success is NEVER answered: it schedules a redirect.
  {
    id: 'CL3-restore-409',
    surface: 'R13',
    reach: async (page) => {
      await routeWrite(page, isTakeOver, 'POST', 409, { error: 'large-text census: already restored' });
      await openLink(page, `/restore/group/${LINK_TOKEN}`, 'Take over this group');
      await page.locator('main').getByRole('button', { name: 'Take over this group', exact: true }).click();
      const root = page.locator('main');
      await root.getByText('Open your groups', { exact: true }).first().waitFor({ state: 'visible', timeout: 15_000 });
      await settleAnimations(root);
      return { root };
    },
  },
  // Row 46 (last attempt, signed in): Take over pressed, its POST answered 401, so the page offers
  // signing in again: src/app/restore/group/[token]/page.tsx ("setRecovery('sign-in');")
  {
    id: 'CL4-restore-401',
    surface: 'R13',
    reach: async (page) => {
      await routeWrite(page, isTakeOver, 'POST', 401, { code: 'unauthorized', message: 'large-text census: signed out' });
      await openLink(page, `/restore/group/${LINK_TOKEN}`, 'Take over this group');
      await page.locator('main').getByRole('button', { name: 'Take over this group', exact: true }).click();
      const root = page.locator('main');
      await root.getByText('Sign in to try again', { exact: true }).first().waitFor({ state: 'visible', timeout: 15_000 });
      await settleAnimations(root);
      return { root };
    },
  },
  // Row 48: the RSVP link for a night that has passed. The respond GET (a GET that writes, answered
  // in the browser) is answered with the backend's own status and body, 410 with event_passed and a
  // placeholder group id (backend:Sonnet/routes/rsvp.js ("error: 'event_passed',")), so the page
  // offers Go to Group: src/app/rsvp/[token]/page.js ("} else if (result.error === 'event_passed') {")
  {
    id: 'S31-rsvp-passed',
    surface: 'R14',
    reach: async (page) => {
      await routeWrite(page, isRsvpRespond, 'GET', 410, { error: 'event_passed', event_name: 'Census Past Night', group_id: 'large-text-sweep-group' });
      await signedOut(page);
      return openLink(page, RSVP_PATH, 'Go to Group');
    },
  },

  // ---- Plan 89.6-49 commit D: errors and the rest ----
  // Row 7: the night page's ballot closed in a tie, seen by an organizer (stageNight makes every
  // member an owner): src/app/components/BallotSection.js ("if (needs_tie_break && isOrganizer) {")
  // stageNight is registered first, then this state's ballot route, so the newer route answers the
  // ballot read. No pick is pressed.
  {
    id: 'S21-ballot-tie',
    surface: 'R05-event',
    reach: async (page) => {
      if (!tieRouted.has(page)) {
        tieRouted.add(page);
        await stageNight(page);
        await page.route(
          (url) => /^\/api\/ballot\/[^/]+$/.test(url.pathname),
          async (route) => {
            if (route.request().method() !== 'GET') {
              await route.fallback();
              return;
            }
            const eventId = new URL(route.request().url()).pathname.split('/').pop();
            await route.fulfill({ json: { ...TIED_BALLOT, event_id: eventId } });
          },
        );
      }
      // The night is opened here, not by R05-event's reach: that reach waits for the open ballot's
      // Voted line, which a closed, tied ballot never shows (first CI pair, 46242326808 and 46242332180).
      await page.goto(eventPath());
      const main = page.getByRole('main');
      await main.getByRole('heading', { level: 1, name: 'Game Night' }).waitFor({ state: 'visible', timeout: 15_000 });
      await main.getByRole('button', { name: TIED_BALLOT.tied_options[0].game_name }).waitFor({ state: 'visible', timeout: 15_000 });
      const root = main.getByRole('heading', { level: 3, name: 'Game Vote', exact: true }).locator('xpath=../..');
      await settleAnimations(root);
      return { root };
    },
  },
  // Row 35: the game page with no ids: src/app/gameDetail/page.js ("if (!game_id && !event_id) {")
  {
    id: 'S22-no-game',
    surface: 'R05-game',
    reach: async (page) => {
      await page.goto('/gameDetail');
      const line = page.getByText('No game selected', { exact: true });
      await line.waitFor({ state: 'visible', timeout: 15_000 });
      const root = line.locator('xpath=..');
      await settleAnimations(root);
      return { root };
    },
  },
  // Row 68: Friends when the session read fails (500), so the page shows its session error with
  // Reload page (never pressed): src/app/friends/page.js ("if (signIn.sessionError) {")
  {
    id: 'S32-session-error',
    surface: 'R04',
    reach: async (page) => {
      await routeWrite(page, (url) => url.pathname === '/api/auth/me', 'GET', 500, { error: 'large-text census: the session read failed' });
      await page.goto('/friends');
      const root = page.getByRole('alert').filter({ has: page.getByRole('heading', { level: 1, name: "Couldn't load your friends", exact: true }) });
      await root.getByRole('button', { name: 'Reload page', exact: true }).waitFor({ state: 'visible', timeout: 15_000 });
      await settleAnimations(root);
      return { root };
    },
  },
  // Row 67 (D62 ruling 4, last attempt, one candidate): Home with the groups read answered as an
  // object instead of a list, so the group list throws while rendering and the app's error
  // boundary shows ErrorFallback with Try again (src/app/error.tsx passes onRetry; only the
  // boundaries do). Neither Try again nor Reload page is pressed.
  {
    id: 'CL5-render-error',
    surface: 'R01',
    reach: async (page) => {
      await routeWrite(page, isGroupsRead, 'GET', 200, { census: 'an object where a list belongs' });
      await page.goto('/');
      const root = page.getByRole('alert').filter({ has: page.getByRole('heading', { level: 1, name: 'Something went wrong', exact: true }) });
      await root.getByRole('button', { name: 'Try again', exact: true }).waitFor({ state: 'visible', timeout: 15_000 });
      await settleAnimations(root);
      return { root };
    },
  },
];

/** Each state as a row of its own: the borrowed sweep row with the state's id, reach, cells, answers and targets. */
const STATE_ROWS: readonly CensusRow[] = CENSUS_STATES.map((state) => {
  const base = ALL_ROWS.find((row) => row.id === state.surface);
  if (!base) throw new Error(`census state ${state.id}: ${state.surface} is not a sweep row`);
  if (ALL_ROWS.some((row) => row.id === state.id) || CENSUS_STATES.filter((other) => other.id === state.id).length > 1) {
    throw new Error(`census state ${state.id}: the id is taken (a state id is unique among sweep rows and states)`);
  }
  const own = state.answers;
  const borrowed = base.answers;
  const answers: SurfaceRow['answers'] = own ? (url) => own(url) ?? borrowed?.(url) : borrowed;
  return { ...base, id: state.id, state: state.id, reach: state.reach, status: 'enforced', extras: undefined, answers, cells: state.cells, targets: state.targets };
});

const firstLine = (error: unknown): string => String(error instanceof Error ? error.message : error).split('\n')[0];

// The Node-side twin of the in-page mask below, for the strings put together here from page reads
// (a failure sentence, the name of a clipping ancestor). The in-page one cannot be shared: a
// function passed to the page runs there alone.
const maskText = (value: string): string =>
  value
    .replace(/\+?\(?\d(?:[\s.\-()]*\d){6,}\)?/g, '[masked]')
    .split(/(\s+)/)
    .map((part) => (part.includes('@') ? '[masked]' : part))
    .join('');

interface StopRead {
  state: 'stop' | 'outside' | 'body' | 'returned';
  tag?: string;
  type?: string;
  role?: string;
  ariaLabel?: string;
  id?: string;
  name?: string;
  classes?: string[];
  text?: string;
  ringHostClasses?: string[];
  checkbox?: boolean;
  /** A standalone text control (see the text-control marker in readFocus): held to G2. */
  textControl?: boolean;
  /** The control draws words of its own (not only an icon, not only visually hidden text). */
  textInk?: boolean;
  /** The control sits inside a sentence: its parent has words of its own. */
  inProse?: boolean;
}

interface StopRecord extends Omit<StopRead, 'state' | 'checkbox'> {
  n: number;
  kind: 'house' | 'checkbox';
  failures: { rule: string; message: string }[];
  radius?: number;
  ringRadius?: number;
  ratio?: number;
  bandRatio?: number;
  inkToRing?: CensusRecord['inkToRing'];
  clippedBy?: { by: string; over: unknown } | null;
  notHouse?: string;
  outlineStyle?: string;
  boxShadow?: string;
  /** A checkbox stop's ring read in painted pixels (see the checkbox-ring-read marker). */
  checkboxRing?: CheckboxRing;
}

interface CellWalk {
  cell: string;
  /** How the walk ended: every listed element was focused (enumerated), or the scope left the page while it was walked (closed). */
  walk: 'enumerated' | 'closed';
  /** How many tabbable elements the scope listed when the cell began (a roving root counts here and hands its focus on). */
  listed: number;
  /** Elements that rendered after the first listing and were measured after the pass. */
  late: number;
  /** Listed elements that gave no stop of their own, and why: focus went to a stop already measured (a roving root), out of the scope, nowhere, or the element left the page. */
  skipped: string[];
  /** Focus targets (a state's targets) measured after the tab stops; present only on a row that names targets. */
  targets?: number;
  stops: StopRecord[];
}

/**
 * Read the element that holds focus, in the page, and tag it so it can be found again: seen (this
 * walk has measured it) and, inside the scope, stop (the element whose ring is measured: the focused
 * element, or for the peer form the sibling that paints the ring). Both attributes are set on the
 * live DOM by this test only; no product code carries them.
 */
async function readFocus(scope: Locator, walk: string, n: number): Promise<StopRead> {
  return scope.evaluate(
    (scopeEl, args) => {
      const mask = (value: string): string =>
        value
          .replace(/\+?\(?\d(?:[\s.\-()]*\d){6,}\)?/g, '[masked]')
          .split(/(\s+)/)
          .map((part) => (part.includes('@') ? '[masked]' : part))
          .join('');
      const el = document.activeElement;
      if (!el || el === document.body || el === document.documentElement) return { state: 'body' as const };
      if (el.getAttribute('data-ring-census-seen') === args.walk) return { state: 'returned' as const };
      el.setAttribute('data-ring-census-seen', args.walk);
      if (!scopeEl.contains(el)) return { state: 'outside' as const };

      const classesOf = (target: Element): string[] =>
        String(target.getAttribute('class') ?? '')
          .split(/\s+/)
          .filter(Boolean)
          .map(mask);
      // The peer form: the focused element is a peer and a later sibling paints the ring.
      let host: Element | null = null;
      if (el.classList.contains('peer')) {
        for (let sibling = el.nextElementSibling; sibling; sibling = sibling.nextElementSibling) {
          if (Array.from(sibling.classList).some((token) => token.includes('peer-focus-visible:'))) {
            host = sibling;
            break;
          }
        }
      }
      (host ?? el).setAttribute('data-ring-census-stop', `${args.walk}-${args.n}`);
      const input = el instanceof HTMLInputElement ? el : null;

      // DECISION Phase 89.6-45 (text-control): a stop with no fill, no border, visible text ink and no sentence text around it is a text control held to G2 OVER a typed list of text controls (and OVER holding icon-only buttons and in-prose links to G2, which rule 10 does not cover) — rule 10 names standalone text controls by look, and a census over every control cannot carry a hand list. Changing this is a decision, not a cleanup.
      const painted = host ?? el;
      const style = getComputedStyle(painted);
      const transparent = (colour: string): boolean => colour === 'transparent' || /^rgba\([^)]*,\s*0(\.0+)?\s*\)$/.test(colour) || /\/\s*0(\.0+)?%?\s*\)$/.test(colour);
      const noFill = transparent(style.backgroundColor) && style.backgroundImage === 'none';
      const noBorder = [style.borderTopWidth, style.borderRightWidth, style.borderBottomWidth, style.borderLeftWidth].every((width) => (Number.parseFloat(width) || 0) === 0);
      const roleName = el.getAttribute('role') ?? '';
      const pressable = el.tagName === 'A' || el.tagName === 'BUTTON' || roleName === 'button' || roleName === 'link' || roleName === 'tab';
      // Visible text ink: a text node with words that is not inside a visually hidden (clipped 1px) box.
      const hiddenBox = (node: Element | null): boolean => {
        for (let up = node; up && up !== el.parentElement; up = up.parentElement) {
          const cs = getComputedStyle(up);
          if (cs.display === 'none' || cs.visibility !== 'visible') return true;
          const box = up.getBoundingClientRect();
          if (up !== el && (cs.overflowX !== 'visible' || cs.overflowY !== 'visible' || cs.position === 'absolute') && (box.width <= 1 || box.height <= 1)) return true;
        }
        return false;
      };
      let textInk = false;
      const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
      for (let node = walker.nextNode(); node && !textInk; node = walker.nextNode()) {
        if ((node.textContent ?? '').trim() !== '' && !hiddenBox(node.parentElement)) textInk = true;
      }
      // Inline in prose: the parent element has words of its own beside the control.
      const inProse = Array.from(el.parentElement?.childNodes ?? []).some((node) => node.nodeType === Node.TEXT_NODE && (node.textContent ?? '').trim() !== '');
      // The words on the control, never an input's value.
      const text = el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement || el instanceof HTMLSelectElement ? '' : (el.textContent ?? '').replace(/\s+/g, ' ').trim().slice(0, 80);
      return {
        state: 'stop' as const,
        tag: el.tagName.toLowerCase(),
        type: mask(el.getAttribute('type') ?? ''),
        role: mask(el.getAttribute('role') ?? ''),
        ariaLabel: mask(el.getAttribute('aria-label') ?? ''),
        id: mask(el.id ?? ''),
        name: mask(el.getAttribute('name') ?? ''),
        classes: classesOf(el),
        text: mask(text),
        ...(host ? { ringHostClasses: classesOf(host) } : {}),
        checkbox: input !== null && input.type === 'checkbox' && host === null,
        textControl: noFill && noBorder && pressable && textInk && !inProse,
        textInk,
        inProse,
      };
    },
    { walk, n },
  );
}

/**
 * Park the mouse pointer where it rests over no control. The reach's last click leaves the pointer
 * where it pressed, and a stop that lands under it changes its hover look while it is measured
 * (a Button's hover shadow restarts its 250 ms box-shadow transition mid-read). The corners and edge
 * midpoints of the window are tried in turn; the first one over no control is used.
 */
async function parkPointer(page: Page): Promise<void> {
  const spot = await page.evaluate(() => {
    const w = window.innerWidth;
    const h = window.innerHeight;
    const control = 'a[href], button, input, select, textarea, summary, label, [tabindex]:not([tabindex="-1"]), [role="button"], [role="link"], [role="tab"], [contenteditable="true"]';
    const spots: Array<[number, number]> = [
      [0, 0],
      [w - 1, 0],
      [0, h - 1],
      [w - 1, h - 1],
      [Math.floor(w / 2), h - 1],
      [0, Math.floor(h / 2)],
      [w - 1, Math.floor(h / 2)],
    ];
    for (const [x, y] of spots) {
      const el = document.elementFromPoint(x, y);
      if (!el || el.closest(control) === null) return { x, y };
    }
    return { x: 0, y: 0 };
  });
  await page.mouse.move(spot.x, spot.y);
}

/**
 * The scope's tabbable elements in document order, each tagged with a key the walk finds it by
 * (data-ring-census-k, set on the live DOM by this test only): every element whose tabIndex is 0
 * or more, plus a scroll box with nothing focusable inside (Chromium makes it a Tab stop); not
 * disabled, not a hidden input, not inert, and drawn (checkVisibility). A Radix roving root is
 * listed too: focusing it hands the focus to its active item, which the walk follows.
 */
async function listTabbable(scope: Locator): Promise<string[]> {
  return scope.evaluate((scopeEl) => {
    const store = window as unknown as { ringCensusK?: number };
    const keyOf = (el: Element): string => {
      let k = el.getAttribute('data-ring-census-k');
      if (!k) {
        store.ringCensusK = (store.ringCensusK ?? 0) + 1;
        k = String(store.ringCensusK);
        el.setAttribute('data-ring-census-k', k);
      }
      return k;
    };
    const usable = (el: HTMLElement): boolean =>
      !el.matches(':disabled') && !(el instanceof HTMLInputElement && el.type === 'hidden') && el.closest('[inert]') === null && el.checkVisibility({ visibilityProperty: true });
    const keys: string[] = [];
    for (const el of [scopeEl, ...Array.from(scopeEl.querySelectorAll('*'))]) {
      if (!(el instanceof HTMLElement) && !(el instanceof SVGElement)) continue;
      const box = el as HTMLElement;
      if (box.tabIndex >= 0) {
        if (usable(box)) keys.push(keyOf(el));
        continue;
      }
      const cs = getComputedStyle(el);
      const scrolls =
        (['auto', 'scroll'].includes(cs.overflowY) && box.scrollHeight > box.clientHeight + 1) || (['auto', 'scroll'].includes(cs.overflowX) && box.scrollWidth > box.clientWidth + 1);
      if (!scrolls || !usable(box)) continue;
      const focusableInside = Array.from(el.querySelectorAll<HTMLElement>('*')).some((inner) => inner.tabIndex >= 0 && usable(inner));
      if (!focusableInside) keys.push(keyOf(el));
    }
    return keys;
  });
}

/** List until two lists 250 ms apart agree (at most about 3 s): a surface still loading lists fewer controls. */
async function quietList(page: Page, scope: Locator): Promise<string[]> {
  let keys = await listTabbable(scope);
  for (let tries = 0; tries < 12; tries += 1) {
    await page.waitForTimeout(250);
    const again = await listTabbable(scope);
    const same = again.length === keys.length && again.every((k, i) => k === keys[i]);
    keys = again;
    if (same) break;
  }
  return keys;
}

interface CheckboxRing {
  /** The highest ratio of a ring pixel's focused colour against its own blurred colour; null when no pixel changed. */
  best: number | null;
  /** The blurred colour at the best pixel. */
  ground: string | null;
  /** The focused colours of every ring pixel. */
  tones: string[];
  /** The side of the box the ray that read the ring lies on (left only when the right ray changed nothing). */
  side: 'right' | 'left';
}

const hexOf = ([r, g, b]: [number, number, number]): string => `#${[r, g, b].map((v) => v.toString(16).padStart(2, '0')).join('')}`;
const sameBox = (a: { x: number; y: number; width: number; height: number } | null, b: { x: number; y: number; width: number; height: number } | null): boolean =>
  a !== null && b !== null && a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height;

// DECISION Phase 89.6-49 (checkbox-ring-read): the browser checkbox focus ring is read in painted pixels on one ray beside the box, counting as ring only the pixels that change between the blurred and the focused capture at the same spot, each against the blurred pixel there, OVER its computed outline colour and OVER a fixed ground pixel. outline-style auto paints a two-tone ring that no computed value shows (plan 31 recorded only the colour), and a fixed ground pixel can land on a label letter, which would pass as ring or ground and give a false pass (P4). Checkboxes keep the browser ring by owner pick O-1b c, so its contrast can be known only as painted. Changing this is a decision, not a cleanup.
// AMENDED Phase 89.6-49 (left ray): when the ray right of the box changes nothing, a second ray LEFT of it is read, OVER failing on the right ray alone. Focus scrolls a checkbox in a sideways-scrolling grid flush against the scroll box's right edge, which clips the ring on that side only: locally on R03 at 375 and at the 215 zoom cell, three day checkboxes read no change on the right ray while their neighbours read 13.85 (dark) and 19.03 (light). A ring clipped at an edge is the cut rule's business, not a contrast floor's.
/**
 * Read a focused checkbox's ring on one horizontal ray at its vertical centre, 1 to 10 CSS px
 * outside its right edge (then its left edge, see the left-ray amendment): first the focused
 * capture, then the checkbox is blurred, the page settles and the same coordinates are captured
 * again. The box is read again after each capture, as
 * e2e/support/contrast.ts ("export async function sampleBottomCentrePixel(") does; if it moved,
 * the checkbox is focused again and both captures are taken again. A pixel whose colour changes by
 * more than 2 in any channel is ring; each ring pixel's ground is its own blurred pixel. Focus is
 * not put back: the walk moves on to its next element.
 */
async function readCheckboxRing(page: Page, control: Locator, settle: (anchor: Locator) => Promise<void>): Promise<CheckboxRing> {
  const refocus = async (): Promise<void> => {
    // Focus it again as the walk does (Shift, then focus).
    await page.keyboard.press('Shift');
    await control.evaluate((el) => (el as HTMLElement).focus());
    await settle(control);
  };
  const right = await readCheckboxRay(page, control, settle, 'right', refocus);
  if (right.best !== null) return right;
  await refocus();
  return readCheckboxRay(page, control, settle, 'left', refocus);
}

async function readCheckboxRay(page: Page, control: Locator, settle: (anchor: Locator) => Promise<void>, side: 'right' | 'left', refocus: () => Promise<void>): Promise<CheckboxRing> {
  const seen: string[] = [];
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const box = await control.boundingBox();
    if (!box) throw new Error('the checkbox has no box');
    const view = await page.evaluate(() => ({ w: window.innerWidth, h: window.innerHeight }));
    const y = Math.floor(box.y + box.height / 2);
    const xs = (side === 'right' ? Array.from({ length: 10 }, (_, i) => Math.ceil(box.x + box.width) + i) : Array.from({ length: 10 }, (_, i) => Math.floor(box.x) - 1 - i)).filter((x) => x >= 0 && x < view.w);
    seen.push(`${side} box ${Math.round(box.x)},${Math.round(box.y)} ${Math.round(box.width)}x${Math.round(box.height)} in ${view.w}x${view.h}`);
    if (y < 0 || y >= view.h || xs.length === 0) throw new Error(`the ray beside the checkbox is outside the window (${seen.join('; ')})`);
    const focused: Array<[number, number, number]> = [];
    for (const x of xs) focused.push(await samplePaintedPixel(page, x, y));
    const mid = await control.boundingBox();
    await control.evaluate((el) => (el as HTMLElement).blur());
    await settle(control);
    const blurred: Array<[number, number, number]> = [];
    for (const x of xs) blurred.push(await samplePaintedPixel(page, x, y));
    const after = await control.boundingBox();
    if (sameBox(box, mid) && sameBox(box, after)) {
      let best: number | null = null;
      let ground: string | null = null;
      const tones = new Set<string>();
      xs.forEach((_, i) => {
        const on = focused[i];
        const off = blurred[i];
        if (!on.some((v, c) => Math.abs(v - off[c]) > 2)) return;
        const tone = hexOf(on);
        const under = hexOf(off);
        tones.add(tone);
        const ratio = contrastRatio(tone, under);
        if (ratio !== null && (best === null || ratio > best)) {
          best = ratio;
          ground = under;
        }
      });
      return { best: best === null ? null : Math.round((best as number) * 100) / 100, ground, tones: [...tones], side };
    }
    // The box moved: focus it again and take both captures again.
    await refocus();
  }
  throw new Error(`the checkbox kept moving, so no ray could be tied to it (${seen.join('; ')})`);
}

/** Give every tabbable element of the scope the keyboard focus in turn and measure each stop. */
async function walkCell(page: Page, testInfo: TestInfo, row: CensusRow, reached: { root: Locator; dialog?: Locator }, cell: SweepCell): Promise<CellWalk> {
  const scope = reached.dialog ?? reached.root;
  const walk = cell.id;
  const census: CensusRecord[] = [];
  const ctx: CensusContext = { page, testInfo, theme: cell.theme, cell: { width: cell.width, height: cell.height, mode: cell.mode }, census };
  const stops: StopRecord[] = [];
  const skipped: string[] = [];
  let closed = false;

  await parkPointer(page);
  let listed: string[];
  try {
    listed = await quietList(page, scope);
  } catch {
    return { cell: cell.id, walk: 'closed', listed: 0, late: 0, skipped, stops };
  }

  const measureEach = async (keys: readonly string[], focusVisible = false): Promise<void> => {
    for (const k of keys) {
      if (closed) return;
      const target = page.locator(`[data-ring-census-k="${k}"]`);
      if ((await target.count()) === 0) {
        skipped.push(`k${k} left the page`);
        continue;
      }
      // Shift sets keyboard modality (so :focus-visible matches on the focus that follows) and acts
      // on nothing. An element that already holds focus is blurred first, so the browser's own
      // focus scroll runs for it as for every other element.
      await page.keyboard.press('Shift');
      const what = await target
        .evaluate(
          (el, args) => {
            el.setAttribute('data-ring-census-tried', args.walk);
            if (document.activeElement === el) (el as HTMLElement).blur();
            // A focus target is focused as the app moves focus after a key press (focusVisible).
            (el as HTMLElement).focus(args.focusVisible ? ({ focusVisible: true } as FocusOptions) : undefined);
            return `${el.tagName.toLowerCase()}${el.getAttribute('role') ? `[${el.getAttribute('role')}]` : ''}`;
          },
          { walk, focusVisible },
        )
        .catch(() => null);
      if (what === null) {
        skipped.push(`k${k} left the page`);
        continue;
      }
      let read: StopRead;
      try {
        // Where focus LANDED is the stop: a Radix roving root hands it to its active item.
        read = await readFocus(scope, walk, stops.length + 1);
      } catch {
        // The scope left the page (a menu or popover closes when the focus leaves it).
        closed = true;
        return;
      }
      if (read.state !== 'stop') {
        // returned: focus went to a stop already measured; outside: out of the scope; body: nowhere.
        skipped.push(`${what} ${read.state}`);
        continue;
      }
      const n = stops.length + 1;
      const { state: _state, checkbox, textControl, ...fields } = read;
      void _state;
      const kind: StopRecord['kind'] = checkbox ? 'checkbox' : 'house';
      const control = page.locator(`[data-ring-census-stop="${walk}-${n}"]`);
      const stop: StopRecord = { n, ...fields, kind, textControl: textControl === true, failures: [] };
      try {
        // Wait until the stop and its ancestors run no animation for two frames, then measure
        // WITHOUT measureRow's own keyboard focusing (focused): the control already holds the
        // keyboard focus this walk gave it. noInk: an empty input or a transparent hit zone draws
        // nothing; its box stands in for its ink.
        // A row whose reach leaves the page clock paused (clock: held) never fires an animation
        // frame, so its stops take the frame-free single-shot settle instead.
        if (row.clock === 'held') await settleAnimations(control);
        else await settleUntilQuiet(control);
        const record = await measureRow(ctx, { id: `${row.id}#${n}`, kind, noInk: true, textControl: textControl === true }, control, '', { assert: false, focused: true });
        stop.failures = record.failures.map((failure) => ({ rule: failure.rule, message: maskText(failure.message).slice(0, 600) }));
        stop.radius = record.radius;
        stop.ringRadius = record.ringRadius;
        stop.ratio = record.ratio;
        stop.bandRatio = record.bandRatio;
        stop.inkToRing = record.inkToRing;
        stop.clippedBy = record.clippedBy ? { by: maskText(record.clippedBy.by), over: record.clippedBy.over } : record.clippedBy;
        if (record.notHouse) stop.notHouse = maskText(record.notHouse).slice(0, 600);
        if (record.outlineStyle) stop.outlineStyle = record.outlineStyle;
        if (record.boxShadow) stop.boxShadow = record.boxShadow;
      } catch (error) {
        // The stop could not be read (it left the page while it was measured): kept as a failure, never dropped.
        const message = maskText(`could not be read: ${firstLine(error)}`).slice(0, 600);
        stop.failures = [{ rule: 'not-house', message }];
        stop.notHouse = message;
      }
      if (kind === 'checkbox') {
        // DECISION Phase 89.6-46 (checkbox-cut): a checkbox stop's ring is held to the cut rule here, with the one ring-clip read (readRingClip) at the outline's own reach (its computed width plus offset), OVER adding the read to the checkbox branch of measureRow, which plan 46 may not edit (P4, D69). The read comes before the pixel read, which blurs and refocuses the checkbox. Without it a checkbox the browser left partly past a scroll edge passed the census (R03's day checkboxes, D68: seven stops cut 3 to 14px). Changing this is a decision, not a cleanup.
        try {
          const reach = await control.evaluate((el) => {
            const cs = getComputedStyle(el);
            return (parseFloat(cs.outlineWidth) || 0) + (parseFloat(cs.outlineOffset) || 0);
          });
          const clip = await readRingClip(control, reach);
          if (clip !== null) {
            stop.clippedBy = { by: maskText(clip.by), over: clip.over };
            stop.failures.push({ rule: 'cut', message: maskText(`${row.id}#${n} (${cell.theme}, ${cell.width} x ${cell.height}, ${cell.mode}% text): the checkbox ring is cut off by ${clip.by} (per side: ${JSON.stringify(clip.over)})`).slice(0, 600) });
          }
        } catch (error) {
          stop.failures.push({ rule: 'cut', message: maskText(`checkbox ring, cut read: could not be read: ${firstLine(error)}`).slice(0, 600) });
        }
        // After measureRow, while the checkbox still holds focus (see the checkbox-ring-read marker).
        // A reading under measureRow's own ring floor (3:1), or no pixel that changes, is a ratio
        // failure: the contrast-floor route form, never an owner look item (P4).
        try {
          const ring = await readCheckboxRing(page, control, row.clock === 'held' ? settleAnimations : settleUntilQuiet);
          stop.checkboxRing = ring;
          if (ring.best === null) stop.failures.push({ rule: 'ratio', message: 'checkbox ring, pixel read: best none against none (no pixel changed within 10 px)' });
          else if (ring.best < 3) stop.failures.push({ rule: 'ratio', message: `checkbox ring, pixel read: best ${ring.best} against ${ring.ground}` });
        } catch (error) {
          stop.failures.push({ rule: 'ratio', message: maskText(`checkbox ring, pixel read: could not be read: ${firstLine(error)}`).slice(0, 600) });
        }
      }
      stops.push(stop);
    }
  };

  await measureEach(listed);
  // Late arrivals: list again and measure what rendered after the first listing.
  let late = 0;
  if (!closed) {
    const again = await listTabbable(scope).catch(() => null);
    if (again === null) closed = true;
    else {
      const fresh = await scope.evaluate(
        (_scopeEl, args) => args.keys.filter((k) => document.querySelector(`[data-ring-census-k="${k}"]`)?.getAttribute('data-ring-census-tried') !== args.walk),
        { keys: again, walk },
      );
      late = fresh.length;
      await measureEach(fresh);
    }
  }
  // DECISION Phase 89.6-48 (focus-targets): a state may name the tabindex -1 elements the app moves focus to, and the walk focuses them after its tab stops with focusVisible OVER widening the walk to every tabindex -1 element. D62 accepted that the walk cannot see such targets; two rows render only as one (Profile's first revealed collection title, the session-dead frame), and a page-wide sweep of tabindex -1 would measure containers no keyboard user ever lands on. focusVisible matches what a keyboard user sees when the app moves focus after a key press (research Q4, T2). Changing this is a decision, not a cleanup.
  let targets: number | undefined;
  if (row.targets) {
    targets = 0;
    if (!closed) {
      // Tagged with the key listTabbable uses; a target this cell already tried (a tab stop) is skipped.
      const keys = await row
        .targets(page)
        .evaluateAll(
          (els, w) => {
            const store = window as unknown as { ringCensusK?: number };
            const out: string[] = [];
            for (const el of els) {
              if (el.getAttribute('data-ring-census-tried') === w) continue;
              let k = el.getAttribute('data-ring-census-k');
              if (!k) {
                store.ringCensusK = (store.ringCensusK ?? 0) + 1;
                k = String(store.ringCensusK);
                el.setAttribute('data-ring-census-k', k);
              }
              out.push(k);
            }
            return out;
          },
          walk,
        )
        .catch(() => [] as string[]);
      const before = stops.length;
      await measureEach(keys, true);
      targets = stops.length - before;
    }
  }
  return { cell: cell.id, walk: closed ? 'closed' : 'enumerated', listed: listed.length, late, skipped, ...(targets === undefined ? {} : { targets }), stops };
}

function writeResult(name: string, body: unknown): string {
  mkdirSync(RESULTS_DIR, { recursive: true });
  const text = JSON.stringify(body, null, 1);
  writeFileSync(join(RESULTS_DIR, name), text);
  return text;
}

async function runRow(page: Page, row: CensusRow, testInfo: TestInfo): Promise<void> {
  const started = Date.now();
  const reach = row.reach;
  if (!reach || row.status !== 'enforced') {
    // Recorded, never skipped: the join prints it and the close check asks for a reason.
    const text = writeResult(`${row.id}.json`, { id: row.id, census: row.census, unreached: reach ? 'pending row' : 'no reach' });
    await testInfo.attach(`${row.id}-ring-census`, { body: text, contentType: 'application/json' });
    return;
  }

  const opened: Page[] = [];
  page.context().on('page', (other) => opened.push(other));
  // The same guard the sweep gives every page, before the first navigation.
  const hold = await sweepWriteGuard(page, row);
  // The test timeout is long (a surface with many stops takes minutes), so every action is bounded
  // here: a reach whose click can never land must fail in half a minute, not hold its worker.
  page.setDefaultTimeout(30_000);
  page.setDefaultNavigationTimeout(60_000);

  const cells: CellWalk[] = [];
  let broke: unknown;
  const reachAndWalk = async (theme: 'dark' | 'light'): Promise<void> => {
    const mine = cellsOf(theme, row.cells ?? CENSUS_CELLS);
    if (mine.length === 0) return;
    await page.emulateMedia({ colorScheme: theme });
    const open = async (): Promise<{ root: Locator; dialog?: Locator }> => {
      await page.setViewportSize(row.reachAt ?? { width: mine[0].width, height: mine[0].height });
      return reach(page);
    };
    let reached = await open();
    await assertTheme(page, theme);
    let closed = false;
    for (const cell of mine) {
      // A surface the last walk closed (a menu or panel closes when the focus leaves it) is opened
      // again by its reach, on the same page under the same guard.
      const scope = reached.dialog ?? reached.root;
      if (closed || !(await scope.isVisible().catch(() => false))) {
        // Opened as the first reach opened it (at the first cell's window, where a phone-only
        // surface exists), then brought to the first cell's text size before the window changes:
        // the order every cell after the first was reached in.
        reached = await open();
        if (cell !== mine[0]) await applySweepCell(page, mine[0], `${row.id} ${mine[0].id} (reopened)`);
      }
      await applySweepCell(page, cell, `${row.id} ${cell.id}`);
      await page.evaluate(() => document.fonts.ready.then(() => undefined));
      await settleAnimations(reached.root);
      if (reached.dialog) await settleAnimations(reached.dialog);
      await page.waitForTimeout(150);
      // A stop that leaves the page while it is measured must not hold the walk for long; the
      // reach keeps Playwright's own default.
      page.setDefaultTimeout(10_000);
      try {
        const walked = await walkCell(page, testInfo, row, reached, cell);
        closed = walked.walk === 'closed';
        cells.push(walked);
      } finally {
        page.setDefaultTimeout(30_000);
      }
    }
  };

  try {
    // Dark first, then light on the same page under the same guard, as the sweep orders them.
    const darkWriter = await page.addInitScript(() => window.localStorage.setItem('theme', 'dark'));
    await reachAndWalk('dark');
    await darkWriter.dispose();
    await forceLightMode(page);
    await reachAndWalk('light');
  } catch (error) {
    broke = error;
  }

  // Written BEFORE anything is asserted: the join needs every cell that was walked.
  const text = writeResult(`${row.id}.json`, {
    id: row.id,
    census: row.census,
    ms: Date.now() - started,
    cells,
    ...(broke === undefined ? {} : { broke: maskText(firstLine(broke)).slice(0, 300) }),
  });
  await testInfo.attach(`${row.id}-ring-census`, { body: text, contentType: 'application/json' });

  if (broke !== undefined) throw broke;
  expect(cells.map((cell) => cell.cell).sort(), `${row.id}: not every census cell was walked`).toEqual((row.cells ?? CENSUS_CELLS).map((cell) => cell.id).sort());
  expectNoApiWrites(hold);
  expect(hold.writeGets, `${row.id}: a GET that writes was held with no answer`).toEqual([]);
  expect(
    opened.map((other) => other.url()),
    `${row.id}: the census opened a second page, which has no write guard`,
  ).toEqual([]);
}

for (const row of [...ROWS, ...STATE_ROWS]) {
  test(`${row.id} (ring census, 89.6-45): every focus stop measured in every census cell`, async ({ page }, testInfo) => {
    test.setTimeout(900_000);
    await runRow(page, row, testInfo);
  });
}
