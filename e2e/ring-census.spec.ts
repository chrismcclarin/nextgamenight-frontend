// The whole-tree ring census, the walk (Phase 89.6-45, SPEC R8, AC-8).
//
// WHAT IT MEASURES. Every surface row of the large-text sweep (ALL_ROWS: e2e/support/largeTextSurfaces/index.ts ("export const ALL_ROWS"))
// is reached once per theme and walked by the Tab key in each census cell. Every focus stop inside
// the row's root (the dialog box for a dialog row) is measured against the one ring rule by
// measureRow (e2e/support/ringGeometry.ts ("export async function measureRow(")), with assert off:
// the record carries the failures, and scripts/ring-census.mjs joins the records to the tree's row
// list and prints what is red, missing or left over. One red stop therefore never hides the rest
// of its surface.
//
// READ-ONLY. Every test registers the sweep's write guard before it navigates
// (e2e/support/inFlight.ts ("export async function holdWrites(page: Page") holds every non-GET on
// every URL, the BFF included), moves focus with the Tab key only, never presses Enter or Space,
// and ends with expectNoApiWrites.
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
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { test, expect, type Locator, type Page, type TestInfo } from '@playwright/test';

import { assertTheme, forceLightMode } from './support/contrast';
import { expectNoApiWrites, settleAnimations } from './support/inFlight';
import { ALL_ROWS, FULL_CELLS, applySweepCell, sweepWriteGuard, type SurfaceRow, type SweepCell } from './support/largeTextSurfaces/index';
import { measureRow, type CensusContext, type CensusRecord } from './support/ringGeometry';

test.use({ screenshot: 'off', trace: 'off', video: 'off' });
test.describe.configure({ mode: 'parallel' });

const RESULTS_DIR = process.env.RING_CENSUS_RESULTS ?? join('test-results', 'ring-census', 'results');
const TAB_CAP = 150;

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
  /** How the walk ended: back at a stop it had seen, out of the document, out of the scope, the scope closed, no control to start at, or the Tab cap. */
  walk: 'returned' | 'body' | 'left-scope' | 'closed' | 'no-stops' | 'walk-cap';
  tabs: number;
  stops: StopRecord[];
}

/**
 * Read the element that holds focus, in the page, and tag it so it can be found again: seen (this
 * walk has been here) and, inside the scope, stop (the element whose ring is measured: the focused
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

/** Tab through one cell and measure every stop inside the scope. */
async function walkCell(page: Page, testInfo: TestInfo, row: SurfaceRow, reached: { root: Locator; dialog?: Locator }, cell: SweepCell): Promise<CellWalk> {
  const scope = reached.dialog ?? reached.root;
  const walk = cell.id;
  const census: CensusRecord[] = [];
  const ctx: CensusContext = { page, testInfo, theme: cell.theme, cell: { width: cell.width, height: cell.height, mode: cell.mode }, census };
  const stops: StopRecord[] = [];
  let ended: CellWalk['walk'] = 'walk-cap';
  let tabs = 0;

  // Where the walk begins: at the first control of the scope that Tab can reach, found in the page
  // and given the focus there (measureRow focuses each control the same way). Starting inside the
  // scope keeps a menu or popover open (a blur would close it), does not fight a dialog's focus
  // trap, and makes the stop numbers the same in every cell; a blur alone would leave the next Tab
  // starting where the last cell's walk ended. A scope with no such control has no stops.
  const begun = await scope
    .evaluate((scopeEl) => {
      const selector = 'a[href], button, input, select, textarea, summary, [tabindex], [contenteditable="true"]';
      const candidates = [...(scopeEl.matches(selector) ? [scopeEl as HTMLElement] : []), ...Array.from(scopeEl.querySelectorAll<HTMLElement>(selector))];
      const first = candidates.find(
        (el) =>
          el.tabIndex >= 0 &&
          !(el as HTMLButtonElement).disabled &&
          !(el instanceof HTMLInputElement && el.type === 'hidden') &&
          el.closest('[inert]') === null &&
          el.checkVisibility({ visibilityProperty: true }),
      );
      if (!first) return false;
      first.focus();
      return document.activeElement === first;
    })
    .catch(() => false);
  if (!begun) return { cell: cell.id, walk: 'no-stops', tabs: 0, stops };
  for (let first = true; tabs < TAB_CAP; first = false) {
    if (!first) {
      await page.keyboard.press('Tab');
      tabs += 1;
    }
    let read: StopRead;
    try {
      read = await readFocus(scope, walk, stops.length + 1);
    } catch {
      // The scope left the page (a menu or popover closes when the focus leaves it).
      ended = 'closed';
      break;
    }
    if (read.state === 'body') {
      // Focus left the document (or nothing takes focus): the walk is over once it has begun.
      ended = 'body';
      break;
    }
    if (read.state === 'returned') {
      ended = 'returned';
      break;
    }
    if (read.state === 'outside') {
      // Tab follows the document order, so the stops of one scope are consecutive: once the walk
      // steps out, nothing of the scope is left (and a page may hold hundreds of stops after it:
      // the Create Event week grid at 320 wide and 200% text).
      ended = 'left-scope';
      break;
    }
    const n = stops.length + 1;
    const { state: _state, checkbox, textControl, ...fields } = read;
    void _state;
    const kind: StopRecord['kind'] = checkbox ? 'checkbox' : 'house';
    const control = page.locator(`[data-ring-census-stop="${walk}-${n}"]`);
    const stop: StopRecord = { n, ...fields, kind, textControl: textControl === true, failures: [] };
    try {
      // noInk: an empty input or a transparent hit zone draws nothing; its box stands in for its ink.
      const record = await measureRow(ctx, { id: `${row.id}#${n}`, kind, noInk: true, textControl: textControl === true }, control, '', { assert: false });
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
  return { cell: cell.id, walk: ended, tabs, stops };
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

for (const row of ROWS) {
  test(`${row.id} (ring census, 89.6-45): every focus stop measured in every census cell`, async ({ page }, testInfo) => {
    test.setTimeout(900_000);
    await runRow(page, row, testInfo);
  });
}
