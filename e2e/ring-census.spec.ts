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
// AMENDED Phase 89.6-45 (D62, method M-B): the walk enumerates the scope's tabbable elements and focuses each (pointer parked, then for each: blur if it holds focus, Shift, focus, follow where focus lands) OVER the Tab walk. The Tab walk misread five surfaces in CI run 46203088862: a Radix roving root first in the scope hands focus to its active tab, so the start check failed (R16-availability 0 of 17 stops, R16-specific 0 of 9); a time input keeps focus across its inner fields, so the next Tab read as a stop already seen (D25 3 of 14, D25-members 3 of 15, D26 3 of 15); a Tab press closed three panels (O03 to O05 ended closed); and the pointer the reach left over a Button restarted its 250 ms box-shadow transition mid-read (D07-leave Confirm Leave misread its band 6 in 20 local walks). Enumerate-and-focus matched the DOM's true count on 11 of 11 surfaces and gave identical red lists in 66 of 66 cells (planning:.planning/phases/89.6-large-text-200-method-test-ci-coverage-audit-inserted-2026-1/execute/89.6-45-census/RESEARCH-FINDINGS.md ("## Q4. The method")). What it cannot see: Tab ORDER defects, non-current items of a roving group, tabindex -1 focus targets. Shift is the one key pressed: it sets keyboard modality so :focus-visible matches, and acts on nothing.
// AMENDED Phase 89.6-45 (plan review R1): census-only states in CENSUS_STATES open a menu, popover or panel in their reach, under the same write guard, as the sweep's reaches do; the walk itself presses no key that acts (Shift only, per the D62 amendment above; the plan's wording "still presses only Tab" predates D62).
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { test, expect, type Locator, type Page, type TestInfo } from '@playwright/test';

import { assertTheme, forceLightMode, settleUntilQuiet } from './support/contrast';
import { expectNoApiWrites, settleAnimations } from './support/inFlight';
import { ALL_ROWS, FULL_CELLS, applySweepCell, sweepWriteGuard, type SurfaceRow, type SweepCell } from './support/largeTextSurfaces/index';
import { measureRow, type CensusContext, type CensusRecord } from './support/ringGeometry';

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
const cellsOf = (theme: 'dark' | 'light'): SweepCell[] => {
  const mine = CENSUS_CELLS.filter((cell) => cell.theme === theme);
  return [...mine.filter((cell) => cell.mode === '200'), ...mine.filter((cell) => cell.mode !== '200')];
};

// Every surface row, each state its own row (a row id is unique among all rows, so it names the results file).
const ROWS: readonly SurfaceRow[] = ALL_ROWS;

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
// EMPTY ON PURPOSE: plan 89.6-48 (a gap plan inside this phase, D62 ruling 2) stages the states the
// join's missing rows need; the ledger's reasons name them as "89.6-48: stage <state> for <row>".
interface CensusState {
  /** Unique among sweep rows and states: names the test and its results file. */
  id: string;
  /** The sweep row (ALL_ROWS) whose page, answers and write guard the state borrows. */
  surface: string;
  /** Opens the state under that guard and returns its scope, as a sweep row's reach does; never a write. */
  reach: NonNullable<SurfaceRow['reach']>;
}

const CENSUS_STATES: readonly CensusState[] = [];

/** Each state as a row of its own: the borrowed sweep row with the state's id and reach. */
const STATE_ROWS: readonly SurfaceRow[] = CENSUS_STATES.map((state) => {
  const base = ALL_ROWS.find((row) => row.id === state.surface);
  if (!base) throw new Error(`census state ${state.id}: ${state.surface} is not a sweep row`);
  if (ALL_ROWS.some((row) => row.id === state.id) || CENSUS_STATES.filter((other) => other.id === state.id).length > 1) {
    throw new Error(`census state ${state.id}: the id is taken (a state id is unique among sweep rows and states)`);
  }
  return { ...base, id: state.id, state: state.id, reach: state.reach, status: 'enforced', extras: undefined };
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

/** Give every tabbable element of the scope the keyboard focus in turn and measure each stop. */
async function walkCell(page: Page, testInfo: TestInfo, row: SurfaceRow, reached: { root: Locator; dialog?: Locator }, cell: SweepCell): Promise<CellWalk> {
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

  const measureEach = async (keys: readonly string[]): Promise<void> => {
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
        .evaluate((el, w) => {
          el.setAttribute('data-ring-census-tried', w);
          if (document.activeElement === el) (el as HTMLElement).blur();
          (el as HTMLElement).focus();
          return `${el.tagName.toLowerCase()}${el.getAttribute('role') ? `[${el.getAttribute('role')}]` : ''}`;
        }, walk)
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
  return { cell: cell.id, walk: closed ? 'closed' : 'enumerated', listed: listed.length, late, skipped, stops };
}

function writeResult(name: string, body: unknown): string {
  mkdirSync(RESULTS_DIR, { recursive: true });
  const text = JSON.stringify(body, null, 1);
  writeFileSync(join(RESULTS_DIR, name), text);
  return text;
}

async function runRow(page: Page, row: SurfaceRow, testInfo: TestInfo): Promise<void> {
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
    const mine = cellsOf(theme);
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
  expect(cells.map((cell) => cell.cell).sort(), `${row.id}: not every census cell was walked`).toEqual(CENSUS_CELLS.map((cell) => cell.id).sort());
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
