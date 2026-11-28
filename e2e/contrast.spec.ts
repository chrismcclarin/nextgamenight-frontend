import { test, expect, type Locator, type Page } from '@playwright/test';

import {
  assertTheme,
  C40_BAND,
  compositeGround,
  contrastRatio,
  deltaLStar,
  describeDelta,
  describeGround,
  describeRatio,
  describeRing,
  focusRingMeasurement,
  forceLightMode,
  inkRatioThroughOpacity,
  groundResolutionOf,
  lStarOfGround,
  parseHex,
  probeElement,
  ratioAgainstGround,
  sampleBottomCentrePixel,
  vacuityGround,
  type Measurement,
} from './support/contrast';
import { openCreateEventDialog, switchToManualEntry } from './support/createEvent';
import { expectNoApiWrites, holdWrites, settleAnimations } from './support/inFlight';
import { sweepWriteGuard, type SweepHold } from './support/largeTextSurfaces';
import { injectViewerYesRsvp } from './support/viewerRsvp';
import { scrubbedFetch } from './support/scrubbedFetch';
import { advanceMonths, monthWithTrailingDays } from './support/calendarGrid';
import { answerPendingInvites, pendingInvite } from './support/pendingInvite';
// Phase 88.3.1-W. The PALETTE, imported rather than transcribed — the AMENDMENT W tests below
// pin the preset-only group's rendered ground to the `blue` preset's own stored values, and
// this import is what stops that from being a hex literal (see the AMENDED block in
// `support/contrast.ts`, which carves this out of the "never a hex" decision and explains why
// the carve-out costs nothing: a palette re-tune moves the assertion with the palette).
//
// RELATIVE path, not the tsconfig alias — the same D-OQ-2 reasoning `support/contrast.ts`
// records for its own `src/lib/wcag` import: Playwright's RUNTIME resolution of tsconfig
// `paths` has no precedent in this repo and could only be disproved in CI. That module is
// deliberately import-free, so the transpiler pulls nothing transitive behind it — verified
// 2026-08-30: `groupColourPresets.ts` has zero `import` statements.
import { presetByName } from '../src/lib/groupColourPresets';

/**
 * Phase 88.3 SPEC Req 11 — GATE C, the RENDERED contrast pins.
 *
 * WHAT THIS FILE IS FOR, and why Gate A is not enough. `tokenContrast.test.ts` (Gate A,
 * plan 05) pins the DECLARED value of every token. It is fast, exhaustive and blind to
 * four things that only exist in a browser: a cascade order that makes a utility dead, an
 * inline `style` that outranks the class it was supposed to fork, a COMPOSITED ground
 * (a translucent wash over something else), and a class string Tailwind never emitted
 * because `@source` did not see it. Req 11 asks for measured pins at 375x667 — the width
 * the phone-forward tenet says a value is actually verified at.
 *
 * ---------------------------------------------------------------------------------------
 * THIS SPEC CANNOT BE RUN ON A LAPTOP, BY DESIGN.
 * ---------------------------------------------------------------------------------------
 * `.auth/user.json` is produced by the `setup` project against real Auth0, and the
 * credentials are deliberately absent locally (playwright.config.ts ("They are intentionally absent locally")). The local
 * proofs for this file are `npx playwright test --list` (it is collected, and the case
 * count grew by exactly the number of `test(` blocks here) and
 * `npx tsc --noEmit -p tsconfig.e2e.json` (it compiles and the relative helper import
 * resolves). CI is the only place it REPORTS. Do not read a green local command as a green
 * gate.
 *
 * ---------------------------------------------------------------------------------------
 * ASSERTION SHAPE: ratios and delta-L* only. No hex is ever asserted.
 * ---------------------------------------------------------------------------------------
 * The reasoning lives with the helper (e2e/support/contrast.ts ("DECISION Phase 88.3 (Req 11)"),
 * so it sits next to the code that computes the numbers. In short: a floor can
 * only fail when the requirement fails; a pinned colour fails whenever anyone changes a
 * colour, including improvements. 87.7 D-12 ruled out screenshot baselines for the same
 * reason, and Req 12's owner phone UAT owns "does it look right".
 *
 * ---------------------------------------------------------------------------------------
 * WHAT THIS SPEC DELIBERATELY DOES NOT ASSERT, and it is not an oversight.
 * ---------------------------------------------------------------------------------------
 * THE 42 `hover:` SITES. Tailwind v4 emits every `hover:` utility inside
 * `@media (hover: hover)`, and the `phone` project (iPhone SE 3rd gen, `isMobile: true`,
 * `hasTouch: true`) reports `matchMedia('(hover: hover)')` as FALSE — all of them are
 * INERT here. A rendered hover pin in this file could therefore never fail. A gate that
 * cannot red is worse than no gate, because it reads as coverage (threat T-88.3-54). The
 * hover sweep's acceptance is Gate A (the declared value) plus Gate B (the class token),
 * which is a token-and-source assertion, not a rendered one. Adding a hover assertion here
 * is a decision, not a cleanup — and it would be the wrong one until this project reports
 * hover as available.
 *
 * ---------------------------------------------------------------------------------------
 * SELECTOR POLICY (e2e/padding-budget.spec.ts ("SELECTOR POLICY")), and it matters MORE here than anywhere.
 * ---------------------------------------------------------------------------------------
 * Role, label, text and ARIA STATE only — never a Tailwind class. This phase RENAMES class
 * tokens (`text-status-*` -> `text-content-status-*`, `text-accent` ->
 * `text-content-accent`), so a class-based locator would break for a reason that has
 * nothing to do with contrast. The helper READS class strings for the diagnostic
 * breakdown; no locator SELECTS by one. Where structure is unavoidable this file uses an
 * ARIA attribute (`[aria-current="date"]`) or an XPath step over tags/roles — both are
 * semantic, neither is a class or an id.
 */

// Runs ONLY in the `phone` project — the same runtime skip shape as
// e2e/padding-budget.spec.ts ("SPEC R2: the 75px budget is 20% of a PHONE viewport"). Both `journeys` (playwright.config.ts ("name: 'journeys'")) and `phone`
// (playwright.config.ts ("name: 'phone'")) collect every `e2e/*.spec.ts`, so phone-only scoping is a
// RUNTIME skip, not a collection filter. D-07 pins one project for this gate: the ratios
// are a phone-forward gate and re-measuring them at 1280px would double the runtime to
// re-prove numbers that do not depend on width.
test.skip(
  ({ isMobile }) => !isMobile,
  'SPEC Req 11: the rendered contrast pins are a phone-forward gate (375x667, D-07), so this spec runs only in the phone project'
);

// Seeded fixtures minted by the backend's scripts/e2e-fixtures.js in CI. Same
// obviously-fake fallback idiom as e2e/padding-budget.spec.ts ("const E2E_GROUP_ID = process.env.E2E_GROUP_ID ??") and
// e2e/touch-targets.spec.ts ("const E2E_GROUP_ID = process.env.E2E_GROUP_ID ??"), and DELIBERATELY THE SAME VARIABLE NAMES as those
// siblings, so a fixture rename moves every spec together.
//
// `Group.id` is a UUID string (backend:Sonnet/models/Group.js ("defaultValue: DataTypes.UUIDV4,")), not an integer PK, so the literal
// '1' below is an invalid value on purpose: a route guarded by `validateUUID` 400s loudly
// on it rather than silently resolving to some other row. That is the whole point of an
// obviously-fake fallback.
const E2E_GROUP_ID = process.env.E2E_GROUP_ID ?? '1';
const E2E_COLOURED_GROUP_ID = process.env.E2E_COLOURED_GROUP_ID ?? '1';
// Phase 88.3.1-W. A SECOND coloured fixture group — `color_preset:'blue'` with
// `background_color` NULL. See the two AMENDMENT W tests (one in each theme describe) for why
// `E2E_COLOURED_GROUP_ID` cannot do this job: it dual-writes a usable hex, on purpose.
const E2E_PRESET_ONLY_GROUP_ID = process.env.E2E_PRESET_ONLY_GROUP_ID ?? '1';
const E2E_INVITE_GROUP_NAME = process.env.E2E_INVITE_GROUP_NAME ?? 'E2E Invite Group';
const E2E_EVENT_DETAIL_PATH =
  process.env.E2E_EVENT_DETAIL_PATH ?? `/gameDetail?event_id=1&group_id=${E2E_GROUP_ID}`;

/** SPEC floors, named once so a failure message and the assertion cannot drift apart. */
const AA_TEXT = 4.5;
const NON_TEXT = 3.0; // WCAG 1.4.11 — focus indicators and other non-text contrast
const CARD_BORDER_MIN = 1.4; // a hairline, not a wireframe
// AMENDED Phase 88.3-14 (owner ruling 1a, 2026-08-27): ceiling 1.8 -> 2.4, in step with Gate A
// test 7. The band, not the token, was the defect — the Req 12 phone UAT failed test 2 at
// warm-300, and `LIGHT-MODE-CARD-DEPTH-PHONE-SURVEY-2026-08-27.md` §4 measured the shipped
// resting-card ceiling at 1.9-2.2 (M3 outlined 1.62-1.70, Radix sand-8 1.92, Airbnb
// border-muted 2.17). `--color-border` ships warm-400 at 2.31 vs the white card. NOT 3.0:
// >= 3:1 is `--color-border-strong`'s control-edge tier, not a card edge.
//
// AMENDED Phase 88.3-18 (owner rulings 1c + 1a-bis, 2026-08-28): BOTH BOUNDS ARE UNCHANGED, and so
// is the token — owner ruling 1a-bis was "A, keep", so `--color-border` stays warm-400. Only the
// page-side ground moved: warm-400 now reads 2.3096 vs the white card (unchanged) and 1.7690 vs the
// new warm-200 page (was 2.0384). Both inside 1.4-2.4. Had 1a-bis picked warm-300 these constants
// would have needed amending — warm-300 measures 1.2220 vs the page, below CARD_BORDER_MIN.
const CARD_BORDER_MAX = 2.4;
// AMENDED Phase 88.3-18 (owner ruling 1c, 2026-08-28): the FLOOR stays 4.0 and the ladder now
// ships at a raw ΔL* 10.4083 / published 10.40 (was raw 4.9768 / published 5.00), because the page
// moved warm-100 -> warm-200. Both forms are given deliberately: §5.11 publishes ΔL* as
// `100 − L*(1dp)`, and a floor written at the published figure would red a correct tree.
const PAGE_CARD_DELTA = 4.0; // Req 1, archetype A (ships at raw 10.4083 / published 10.40)
const NESTED_DELTA_LIGHT = 1.5;
const NESTED_DELTA_DARK = 3.0;
const TINT_LSTAR_FLOOR = 75; // Req 9, SPEC amended 2026-08-25 to a t = 0.70 tint (was 85)
// AMENDED Phase 88.3-18 (owner ruling 1c, 2026-08-28): the VALUE 97 is unchanged and still
// separates them — it just has far more room now. The page is warm-200 at L* 89.5917 (was warm-100
// at 95.02) against the white card's 100. Note that the NEW secondary-button fill is warm-100
// (L* 95.0232), which also sits below this floor, so a walk that terminates on a `.btn-secondary`
// fill still reads as "not a card" rather than passing by accident.
const CARD_LSTAR_FLOOR = 97; // distinguishes the white card (100) from the warm-200 page (89.59)

/**
 * The fixture group's CARD on the home page, anchored BY NAME.
 *
 * Never "the first card". Plan 02 mints a SECOND fixture group that carries a preset
 * colour, and it renders on this same page as a TINTED card whose border and muted text
 * read different ratios; `routes/groups.js`'s group-list query has no `ORDER BY`, so an
 * unnamed first-card locator is not a stable anchor and would silently measure whichever
 * row Postgres returned first. e2e/padding-budget.spec.ts ("page.getByRole('heading', { name: E2E_INVITE_GROUP_NAME })") already anchors this same
 * fixture group by name — this reuses that idiom rather than inventing one.
 *
 * ---------------------------------------------------------------------------------------
 * DECISION Phase 88.6-47 (row 4 of the 2026-09-17 CI e2e red, run 35581508198): this helper is
 * anchored on a CONTRACT ATTRIBUTE, not on structure.
 *
 * WHAT IT USED TO DO AND WHY THAT BROKE. The second step used to walk the heading UP to the
 * nearest ancestor div carrying a button role, on the understanding that the ancestor was the
 * CARD. FE `f696732` ("fix(88.6-21): move the group card's keyboard target onto its title block
 * (W42/W62b)") deleted `role`/`tabIndex`/`onKeyDown` from the card div and put them on the TITLE
 * BLOCK (src/app/components/grouplist.js). From that commit on, the step resolved the title block — whose own
 * className (src/app/components/grouplist.js) carries NO shadow utility, so `box-shadow: none` is its CORRECT
 * computed value — while the card kept the shadow (src/app/components/grouplist.js). Gate C's resting-shadow
 * pin then reported the bare keyword and its message accused `--shadow-sm` of a revert. The token
 * was intact in BOTH themes throughout (src/app/globals.css, light and dark) and the compiled
 * `.shadow-theme-sm` rule is a valid composite. The LOCATOR was the defect; nothing about the
 * focus ring was ever broken.
 *
 * REJECTED — an XPath scoped on the `rounded-card` CLASS. It has exactly the property that
 * produced this failure: it survives only until someone renames or moves the class, and then it
 * re-points silently onto a different element and blames a token again. The file's own selector
 * policy (see `groupHeader` below) also avoids class and id selectors.
 * REJECTED — keeping the structural ancestor step and merely re-spelling it. ANY structural step
 * is re-pointed by the next restructure, which is the failure being fixed, not a variation of it.
 * A `data-testid` is neither a class nor an id, and it is the one shape whose whole purpose is to
 * be stable across restructures. The production side is pinned by
 * src/app/groupColourRendering.test.ts ("32. the home card carries the") (exactly once, on the tag carrying
 * `shadow-theme-sm`), so the two cannot drift apart again in silence.
 * The `filter({ has: … })` is not decoration: plan 02 mints a SECOND, tinted fixture group that
 * also renders a `group-card`, so the heading filter is what still proves this is the FIXTURE
 * group's card. Owner ruling 2026-09-21, decision (1): the `data-testid` arm stands.
 */
function fixtureCard(page: Page): Locator {
  return page
    .getByTestId('group-card')
    .filter({ has: page.getByRole('heading', { name: E2E_INVITE_GROUP_NAME }) });
}

/**
 * The fixture card's KEYBOARD TARGET — the title block, not the card.
 *
 * DECISION Phase 88.6-47: two different subjects live on this card and they are no longer the
 * same element. Surfaces whose subject is the card's GROUND (delta-L*, border, muted text) take
 * `fixtureCard`. The ONE surface whose subject is a CONTROL — Req 7's card-hosted focus ring —
 * takes this helper, because `f696732` moved `role`/`tabIndex`/`onKeyDown` off the card and the
 * card can no longer match `:focus-visible` at all. Handing the card to `focusRingMeasurement`
 * does not fail softly: it focuses the anchor (e2e/support/contrast.ts ("await focusByKeyboard(page, anchor);")) and then
 * reads the outline, which THROWS when the element never matched (e2e/support/contrast.ts ("no outline: the element did not match :focus-visible")):
 * an element that never matched has no outline at all. Re-basing
 * `fixtureCard` without minting this second helper would have traded one red for another.
 * AMENDED Phase 89.6-14: the reader reads the two-tone outline ring now, not the old ring colour variable.
 */
function fixtureCardKeyboardTarget(page: Page): Locator {
  return fixtureCard(page)
    .getByRole('button')
    .filter({ has: page.getByRole('heading', { name: E2E_INVITE_GROUP_NAME }) });
}

/**
 * The groupHomePage identity header, and its dim overlay.
 *
 * The header is reached from the `<h1>` (the group name) via its inline `min-height`, and
 * the overlay is the header's FIRST element child — that ordering is the shipped source's,
 * not a guess (`groupHomePage/page.js`: overlay div, then the title row, then the CTA row).
 * The overlay carries no role and no text, so there is no semantic locator for it; an
 * XPath step over structure is the narrowest available handle and is still not a class or
 * an id selector.
 */
function groupHeader(page: Page): Locator {
  return page
    .getByRole('heading', { level: 1 })
    .locator('xpath=ancestor::div[contains(@style,"min-height")][1]');
}
function groupHeaderDim(page: Page): Locator {
  return groupHeader(page).locator('xpath=./*[1]');
}

/** The three header controls Req 9 names, in the order the SPEC lists them. */
function headerControls(page: Page): { label: string; locator: Locator }[] {
  return [
    { label: 'Manage Members', locator: page.getByRole('button', { name: 'Manage Members' }) },
    { label: 'Plan Game Session', locator: page.getByRole('link', { name: 'Plan Game Session' }) },
    { label: 'Create Event', locator: page.getByRole('button', { name: 'Create Event', exact: true }) },
  ];
}

/**
 * Vacuity guard, in the e2e/padding-budget.spec.ts ("vacuityMessage('home / group list', chain)") spirit but NOT its literal rule.
 *
 * ---------------------------------------------------------------------------------------
 * DECISION Phase 88.3 (Req 11): the guard is "landed on a real element AND found an opaque
 * ground", NOT `levels.length >= 2`.
 * ---------------------------------------------------------------------------------------
 * CHOSEN: reject a probe that landed on `<body>`/`<html>` (the locator missed), or that
 * walked the whole chain without reaching anything opaque (nothing to measure against).
 *
 * REJECTED: copying `padding-budget.spec.ts`'s `>= 2` rung floor verbatim.
 *
 * WHY, and it is the difference between the two quantities rather than a relaxation. A
 * PADDING chain of one rung really is broken — padding accumulates over ancestors, so a
 * single rung means the walk never walked. A GROUND chain of one rung is often the correct
 * answer: an element that paints its own background IS its own ground, and several of the
 * elements this gate measures do exactly that (the group card, `.btn-primary`, the inline
 * amber CTA, the today tint span, the `Input` primitive). Importing the `>= 2` floor here
 * would red five correct reads and invite the next reader to "fix" it by loosening a
 * contrast floor instead.
 *
 * Restoring the rung count is a decision, not a cleanup.
 */
function guardGround(label: string, m: Measurement): void {
  const resolution = groundResolutionOf(m.probe);
  const innermost = m.probe.levels[0]?.tagName ?? '(none)';
  expect(
    innermost,
    `${label}: the probe's innermost element is <${innermost}> — the locator did not find the ` +
      `intended element and landed on the document root instead, so every ratio below would be ` +
      `vacuous. Fix the ANCHOR, do not touch the tokens.\n${vacuityGround(label, resolution)}`
  ).not.toMatch(/^(body|html)$/);
  expect(m.probe.opaqueAt, describeGround(label, resolution)).toBeGreaterThanOrEqual(0);
}

/**
 * Split a computed `box-shadow` into its LAYERS on TOP-LEVEL commas only.
 *
 * Stated at plan altitude in `88.6-05-PLAN.md` because it is load-bearing: a naive
 * `value.split(',')` shatters `rgba(0, 0, 0, 0)` into four fragments, and the per-layer loop
 * below then either throws on the fragments or — worse — passes vacuously on them. Split at
 * depth zero, outside parentheses.
 */
function shadowLayers(value: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let current = '';
  for (const ch of value) {
    if (ch === '(') depth += 1;
    else if (ch === ')') depth -= 1;
    if (ch === ',' && depth === 0) {
      out.push(current.trim());
      current = '';
      continue;
    }
    current += ch;
  }
  if (current.trim().length > 0) out.push(current.trim());
  return out;
}

/**
 * N1 (Phase 88.6-05) — the RENDERED `--shadow-sm` revert detector, asserted TWO-SIDEDLY.
 *
 * These two pins used to read `.toBe('none')`, and that held ONLY because of a defect: the bare
 * `none` keyword is invalid-at-computed-value-time inside Tailwind's composite `box-shadow` list,
 * so it poisoned the whole list — including the layer `focus-visible:ring-2` writes into, which is
 * why every default `<Button>` shipped with no visible focus ring at rest (Chromium-verified
 * 2026-09-09). `--shadow-sm` now holds `0 0 #0000`, so the composite is valid and computes an
 * all-transparent layer list; the one-sided equality would red on a CORRECT implementation.
 *
 * RE-EXPRESSED, NOT WIDENED, AND STRICTLY TIGHTER THAN WHAT IT REPLACES. Each pin now reds on BOTH
 * failure modes:
 *   - the computed value IS the bare keyword `none` — the exact signature of a `--shadow-sm`
 *     revert, which silently re-annihilates every default `<Button>`'s focus ring;
 *   - any parsed layer actually PAINTS — Req 3, archetype A: nothing renders at rest.
 * The obvious repair, "accept the keyword OR an all-transparent list", is explicitly NOT taken: it
 * whitelists the exact broken state the pin exists to catch, and plan 12's proof 2 is the RING
 * proof and carries no bare-keyword comparison — so these two pins are the tree's ONLY rendered
 * guard against that revert. Loosening either half is a decision, not a cleanup.
 */
function expectRestingShadowIsInvisibleButValid(raw: string, label: string): void {
  const value = raw.trim();

  expect(
    value,
    `${label}: the computed \`box-shadow\` is the bare keyword \`none\`. That is the signature of ` +
      'a `--shadow-sm` revert (globals.css declares it in light and in the `.dark` block), and ' +
      "the keyword is INVALID inside Tailwind's composite `box-shadow` list — it annihilates every " +
      "default `<Button>`'s focus-visible ring. Archetype A wants a shadow that PAINTS nothing, " +
      'not the absence of a shadow property. Re-expressed under N1 (Chromium-verified 2026-09-09); ' +
      'loosening this half is a decision, not a cleanup. ' +
      'SECOND READING, added Phase 88.6-47 after row 4 of the 2026-09-17 CI red resolved to a ' +
      'stale LOCATOR rather than a token: a resting-card element that never carried a shadow ' +
      'utility at all ALSO computes exactly this value, so before suspecting `--shadow-sm`, ' +
      'check that the locator still resolves the element carrying `shadow-theme-sm` ' +
      '(src/app/components/grouplist.js ("rounded-card p-edge-card pl-edge-page md:p-edge-wide"), handle `data-testid="group-card"`). A structural ancestor step ' +
      're-pointed itself onto a nested block once already, and this message accused the token ' +
      'for ~25 plans.'
  ).not.toBe('none');

  for (const layer of shadowLayers(value)) {
    const alpha = /rgba?\(([^)]*)\)/i.exec(layer);
    const parts = alpha ? alpha[1].replace(/\//g, ' ').split(/[\s,]+/).filter(Boolean) : [];
    const opacity = parts.length >= 4 ? Number(parts[3]) : 1;
    expect(
      opacity,
      `${label}: the resting shadow layer \`${layer}\` is not transparent (alpha ${opacity}). ` +
        'Req 3 / archetype A puts the depth in the PAGE tone; a resting card paints no shadow.'
    ).toBe(0);

    const lengths = layer.replace(/rgba?\([^)]*\)/gi, '').match(/-?\d*\.?\d+px/g) ?? [];
    for (const length of lengths) {
      expect(
        parseFloat(length),
        `${label}: the resting shadow layer \`${layer}\` has a non-zero length (${length}) — ` +
          'offset, blur and spread must all be zero so nothing paints at rest (Req 3).'
      ).toBe(0);
    }
  }
}

/** Assert one ratio against a floor, with the ground chain in the failure message. */
function expectRatio(label: string, m: Measurement, floor: number): void {
  guardGround(label, m);
  expect(m.ratio, describeRatio(label, floor, m)).toBeGreaterThanOrEqual(floor);
}

/** The journey to the create-event scheduler: the page, then the same open step as e2e/support/createEvent.ts ("export async function openCreateEventDialog("). */
async function openCreateEvent(page: Page): Promise<void> {
  await page.goto(`/groupHomePage?id=${E2E_GROUP_ID}`);
  await page.getByRole('button', { name: 'Create Event', exact: true }).click();
  await expect(page.getByRole('heading', { name: /create event/i })).toBeVisible({ timeout: 15_000 });
  // Deliberately NOT followed by "Switch to Manual Entry": the scheduler assertions below
  // are VISUAL-mode assertions (Req 5's today tint only exists there). The toggle is
  // exercised later in the light run, and only after those reads.
}

/** The scheduler's today cell in the phone week strip, located by its ARIA state. */
function todayStripCell(page: Page): Locator {
  // src/app/components/SchedulerWeekStrip.tsx ("aria-current={today ? 'date' : undefined}") puts `aria-current="date"` on today's tab EXACTLY so that
  // today is exposed to assistive tech rather than by tint alone. That makes it the honest
  // semantic handle here too. Playwright's `getByRole` has no `current` option, so this is
  // an ARIA ATTRIBUTE selector — not a class and not an id.
  return page.locator('[role="tab"][aria-current="date"]');
}

/* =========================================================================================
 * NOTE ON WHICH TODAY SITE THIS SPEC MEASURES (a correction to the plan's citation).
 * =========================================================================================
 * The plan names `EventScheduler.tsx`'s `renderDayHeader` span as Req 5/Req 7's today
 * target. VERIFIED 2026-08-26: that span is rendered by the DESKTOP day header only —
 * src/app/components/EventScheduler.tsx ("{isPhoneViewport && (") gates the week strip on `isPhoneViewport` and the plain-column
 * header on `!isPhoneViewport`, so at 375x667 the desktop day header DOES NOT EXIST. The
 * phone's today site is src/app/components/SchedulerWeekStrip.tsx ("className={today ? 'bg-surface-accent-subtle rounded-t-xs' : 'bg-surface-card rounded-t-xs'}"), the OTHER half of the same paired
 * ternary, and it resolves the SAME `--color-bg-accent-subtle` token because
 * `TODAY_TINT_SCOPE` (src/app/components/EventScheduler.tsx ("const TODAY_TINT_SCOPE = {")) re-points it for the whole subtree.
 * Same token, same tint, same requirement — the reachable half. Substituting the desktop
 * span here would be an unreachable locator, not a stricter test.
 * ======================================================================================= */

/* =========================================================================================
 * AMENDMENT W (Phase 88.3.1) — the gate that can actually RED on the broken path.
 * =========================================================================================
 * THE DEFECT THIS CLOSES (88.3.1-PLAN-REVIEW Defect 5, folding M14/M15; owner-ruled "fix it"
 * 2026-08-30). `E2E_COLOURED_GROUP_ID` is seeded with `color_preset:'blue'` AND
 * `background_color:'#172554'`. Both columns are populated, so THIS SPEC RECEIVES A USABLE
 * HEX WHETHER OR NOT THE FRONTEND EVER READS `color_preset` — every Req 9(ii) assertion above
 * passes identically on the correct path and on the broken one. SPEC Req 4's cross-repo proof
 * was, until these two tests, vacuous with respect to the thing this phase exists to do: six
 * `background_color`-only read sites could have shipped green underneath it.
 *
 * WHY THE FIXTURE ABOVE IS NOT SIMPLY FIXED. The dual-write is CORRECT and must stay. Frontend
 * `main` has never heard of `color_preset`; the Req 9(ii) vacuity guard reds if the coloured
 * group's ground equals the unset group's, so deleting the hex breaks `main`'s e2e run before
 * the frontend PR opens (88.3.1-RESEARCH Pitfall 3). Hence a SECOND fixture group rather than
 * a change to the first — see the `DECISION Phase 88.3.1-W` marker at
 * `periodictabletopbackend_v2/Sonnet/scripts/e2e-fixtures.js`, which owns that reasoning.
 *
 * WHAT MAKES THESE TWO TESTS RED WHERE THE OTHERS CANNOT. `e2e-preset-only-group` carries the
 * preset with `background_color` NULL. A build whose accessor reads `background_color` only
 * renders it UNCOLOURED — so the ground stops matching the preset's value AND collapses onto
 * the unset group's. Both halves are asserted, and they fail with different messages on
 * purpose: identity says "the resolver is wrong", vacuity says "the fixture is missing".
 *
 * WHY AN EQUALITY IS ALLOWED HERE AT ALL — this file's governing decision is "RATIOS and
 * DELTA-L*, never a hex" (`support/contrast.ts`). It is AMENDED in place there for exactly
 * this carve-out, with the boundary written down; read it before adding a second equality.
 * The short version: no floor can distinguish "resolved the preset" from "fell back to a
 * legacy hex", because both clear every floor. The value IS the requirement here.
 * ======================================================================================= */

/**
 * The `blue` preset row — the one backend:Sonnet/scripts/e2e-fixtures.js seeds on both coloured groups.
 *
 * Resolved at module load and asserted present at module load. If the id ever leaves the
 * palette, this throws while Playwright is COLLECTING, which reds the run loudly; a lazy
 * `undefined` would instead surface as an inscrutable "expected undefined" inside one test.
 */
const PRESET_ONLY_ID = 'blue';
const PRESET_ONLY = presetByName(PRESET_ONLY_ID);
if (!PRESET_ONLY) {
  throw new Error(
    `AMENDMENT W: preset '${PRESET_ONLY_ID}' is no longer in src/lib/groupColourPresets.ts. ` +
      `scripts/e2e-fixtures.js seeds that exact id on e2e-preset-only-group, so the palette and ` +
      `the backend fixture have drifted — fix them together, do not repoint this spec alone.`
  );
}

/**
 * A palette hex as the string `compositeGround` returns.
 *
 * `probeElement` normalises every computed colour through a canvas round-trip and emits
 * `rgb(r, g, b)` (`support/contrast.ts`), so a raw `#c4e1ff` would never compare equal. The
 * conversion runs through the SAME `parseHex` the ratio maths uses rather than a local
 * regex — one parser, so a malformed palette value cannot mean two different things in one
 * file.
 */
function groundStringOf(hex: string, label: string): string {
  const rgb = parseHex(hex);
  if (rgb === null) {
    throw new Error(
      `AMENDMENT W: the ${label} value '${hex}' in src/lib/groupColourPresets.ts did not parse ` +
        `as a colour. The palette is malformed — this is not a test-side failure.`
    );
  }
  return `rgb(${rgb[0]}, ${rgb[1]}, ${rgb[2]})`;
}

/**
 * SPEC Req 4, both themes — the preset-only group renders the PRESET's own values.
 *
 * Shared by the light and dark tests rather than written twice (project tenet: repeating a
 * function is tech debt). The two callers differ ONLY in which theme mechanism their describe
 * already established, which is why each still does its own `assertTheme` inside.
 *
 * The UNSET group is read FIRST, from its own load, for the same reason the Req 9(ii) block
 * gives: the vacuity guard needs both grounds and this order costs two navigations, not three.
 */
async function assertPresetGroundLanded(page: Page, theme: 'light' | 'dark'): Promise<void> {
  const expected = groundStringOf(
    theme === 'light' ? PRESET_ONLY!.light : PRESET_ONLY!.dark,
    theme === 'light' ? `'${PRESET_ONLY_ID}' light surface` : `'${PRESET_ONLY_ID}' dark band`
  );

  await page.goto(`/groupHomePage?id=${E2E_GROUP_ID}`);
  await assertTheme(page, theme);
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible({ timeout: 15_000 });
  const unset = await lStarOfGround(page.getByRole('heading', { level: 1 }), `unset header ground (${theme})`);

  await page.goto(`/groupHomePage?id=${E2E_PRESET_ONLY_GROUP_ID}`);
  await assertTheme(page, theme);
  const title = page.getByRole('heading', { level: 1 });
  await expect(title).toBeVisible({ timeout: 15_000 });
  const presetOnly = await lStarOfGround(title, `preset-only header ground (${theme})`);

  await test.step(`AMENDMENT W — the fixture is carrying a colour at all (${theme})`, async () => {
    // THE VACUITY GUARD, same shape as Req 9(ii)'s. It exists to separate two failures that
    // an equality alone reports identically: a MISSING/uncoloured fixture and a WRONG
    // resolver. ci.yml's `jq -e` on `preset_only_group_id` is the other half — it stops a
    // missing key becoming the string "null" and driving this probe at `/groupHomePage?id=null`.
    // Neither layer alone closes the hole.
    expect(
      presetOnly.ground,
      `AMENDMENT W VACUITY GUARD (${theme}): the preset-only group's header ground ` +
        `(${presetOnly.ground}) is IDENTICAL to the unset group's (${unset.ground}). Either the ` +
        `E2E_PRESET_ONLY_GROUP_ID fixture is not carrying color_preset, or the frontend rendered ` +
        `it uncoloured — which is exactly the broken path this test exists to catch, because ` +
        `e2e-preset-only-group has background_color NULL. Check the fixture FIRST ` +
        `(scripts/e2e-fixtures.js, e2e-preset-only-group), then storedGroupColour().`
    ).not.toBe(unset.ground);
  });

  await test.step(`AMENDMENT W — SPEC Req 4: the PRESET's own value is what rendered (${theme})`, async () => {
    // THE IDENTITY ASSERTION. `e2e-preset-only-group` has NO legacy hex, so this can only pass
    // if `storedGroupColour` read `color_preset` and `resolveGroupGround` resolved it through
    // src/lib/groupColourPresets.ts. `expected` is derived FROM that table, so a palette
    // re-tune moves this assertion with it and churns nothing.
    expect(
      presetOnly.ground,
      `SPEC Req 4 (${theme}): the preset-only group's header ground measured ` +
        `${presetOnly.ground}, expected ${expected} — the '${PRESET_ONLY_ID}' preset's ` +
        `${theme === 'light' ? 'light surface' : 'dark band'} from src/lib/groupColourPresets.ts. ` +
        `That group stores color_preset='${PRESET_ONLY_ID}' with background_color NULL, so this ` +
        `fails when a render site went back to reading background_color, when the resolver stopped ` +
        `consulting the palette, or when the frontend and backend preset tables have drifted. ` +
        `Do NOT "fix" this by re-adding a hex to the fixture — that re-opens PLAN-REVIEW Defect 5.`
    ).toBe(expected);
  });
}

// Phase 88.9-01 — the house focus ring pins (A3d, A10c and the halo contract), Gate C at 375.
//
// The halo contract: planning:.planning/phases/88.9-fe-look-decisions-design-phase-mockup-gated-split-from-88-6/88.9-UI-SPEC.md ("## Contract item — the house offset ring takes the surface colour").
// Each ring test asserts the ring clears 3:1 against its halo AND that the halo is the surface under
// the control (the halo read at <= 1.01, i.e. the halo reads as no band at all). Red by design until
// the fixes land: the bell Accept ring and the halo on card ground with 88.9-05, the brand link ring
// with its plan, the page ground with 88.9-11 and the elevated ground with 88.9-12.
// AMENDED Phase 89.6-14 (O-1 B, owner pick 2026-11-22, 89.6-PICKS-READ O-1 = B): the halo is now a
// fixed inner band, so 'equals the surface' is replaced by 'C40-apart from the outer ring' plus lane
// R's O-1 rule on the real ground and fill. Each ring test asserts m.bandRatio >= C40_BAND (9:1)
// and m.ratio >= 3 (one band clears 3:1 on the ground outside AND one on the control's own fill).
const RING_INVITE = pendingInvite('e2e-contrast-ring-invite', 'E2E Contrast Ring');

/** A3d: the bell panel's Accept action, inside the region on the card ground. */
async function bellAcceptRing(page: Page, theme: 'light' | 'dark'): Promise<void> {
  // Registered BEFORE the first navigation (e2e/support/inFlight.ts: a route added after goto misses
  // the load); it answers /invites/pending with one synthetic invite and holds every write.
  await holdWrites(page, { answerGet: answerPendingInvites([RING_INVITE]) });
  try {
    await page.goto('/');
    await assertTheme(page, theme);
    await page.getByRole('button', { name: 'Toggle menu' }).click();
    await page.getByRole('button', { name: 'Invites notifications', exact: true }).click();
    const region = page.getByRole('region', { name: 'Notifications', exact: true });
    await expect(region, `A3d (${theme}): the Notifications region did not open.`).toBeVisible({ timeout: 15_000 });
    const accept = region.getByRole('button', { name: 'Accept invite to E2E Contrast Ring', exact: true });
    await expect(accept, `A3d (${theme}): the synthetic invite's Accept action is not visible.`).toBeVisible();
    // Focus INSIDE the panel first: focusRingMeasurement presses Tab to set keyboard modality, and
    // from the trigger that Tab could leave the bell and close the panel (88.9-RESEARCH L-5).
    await accept.focus();
    const label = `bell panel Accept focus ring (A3d, ${theme})`;
    const m = await focusRingMeasurement(page, accept, label);
    expectRatio(label, m, NON_TEXT);
    expect(m.bandRatio, describeRing(label, m)).toBeGreaterThanOrEqual(C40_BAND);
  } finally {
    await page.unrouteAll({ behavior: 'ignoreErrors' });
  }
}

/** A10c: the header brand link. Pre-fix it wears the UA outline, so focusRingMeasurement throws. */
async function brandLinkRing(page: Page, theme: 'light' | 'dark'): Promise<void> {
  await page.goto('/');
  await assertTheme(page, theme);
  // Matched by a regex from when the logo carried a label of its own (decoration since 88.9-52; the pattern still holds).
  const link = page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: /Next Game Night/ });
  await expect(link, `A10c (${theme}): the header brand link is not visible.`).toBeVisible({ timeout: 15_000 });
  const label = `header brand link focus ring (A10c, ${theme})`;
  const m = await focusRingMeasurement(page, link, label);
  expectRatio(label, m, NON_TEXT);
  expect(m.bandRatio, describeRing(label, m)).toBeGreaterThanOrEqual(C40_BAND);
}

/** The page-ground halo step: the phone Calendar button on the home page ground. */
async function haloPageGround(page: Page, theme: 'light' | 'dark'): Promise<void> {
  await page.goto('/');
  await assertTheme(page, theme);
  const button = page.getByRole('button', { name: /^Calendar\b/ });
  await expect(button, `halo page (${theme}): the phone Calendar button is not visible.`).toBeVisible({ timeout: 15_000 });
  const label = `halo on the PAGE ground — phone Calendar button (${theme})`;
  const m = await focusRingMeasurement(page, button, label);
  expect.soft(m.ratio, describeRatio(label, NON_TEXT, m)).toBeGreaterThanOrEqual(NON_TEXT);
  expect.soft(m.bandRatio, describeRing(label, m)).toBeGreaterThanOrEqual(C40_BAND);
}

/* =========================================================================================
 * Phase 88.9-03 — the three ink picks (A4b, A5a, A6e + O1b), pinned RED by design.
 * Greened by the plans that land each pick; every read below pre-asserts the thing it
 * measures is on screen and non-empty, and every message names the measured value and floor.
 * ======================================================================================= */

const MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December'];

interface InkRead { ratio: number; opacity: number; fg: string; effectiveFg: string; ground: string }

function expectInk(label: string, r: InkRead, floor: number, assertOpacity: boolean): void {
  if (assertOpacity) {
    expect(r.opacity, `${label}: ancestor opacity product ${r.opacity} — the day number must not sit under a dimmed ancestor (A4b takes the whole-cell opacity-60 off it)`).toBe(1);
  }
  expect(r.ratio, `${label}: ${r.ratio.toFixed(2)}:1 through ancestor opacity ${r.opacity} (ink ${r.effectiveFg} on ${r.ground}), floor ${floor}:1`).toBeGreaterThanOrEqual(floor);
}

/** A4b: adjacent-month day numbers, an adjacent-month tile and its '+N' count label on the group compact grid. */
async function adjacentMonthInk(page: Page, theme: 'light' | 'dark'): Promise<void> {
  // Since CS-05 the grid is whole weeks (28, 35 or 42 cells) and a month ending on a Saturday has
  // no trailing day, so the read happens in the first month from now whose grid ends with at least
  // 4 next-month days, its geometry taken from the app's own getDaysInMonth:
  // e2e/support/calendarGrid.ts ("export function monthWithTrailingDays")
  const now = new Date();
  const target = monthWithTrailingDays(now, 4);
  const { nextYear, nextMonth, trailing } = target;
  let syntheticDay = 0;

  await page.route((url) => /\/events\/group\/[^/]+$/.test(url.pathname), async (route) => {
    if (route.request().method() !== 'GET') return route.fallback();
    // scrubbedFetch, never a raw Playwright route fetch — the house rule (DECISION Phase 88.6.2-20
    // (scrub)): a failing raw fetch prints the session cookie into the public Actions log.
    const response = await scrubbedFetch(route);
    const real: unknown = await response.json();
    if (!Array.isArray(real)) throw new Error('A4b: the group events GET did not answer an array — the route matcher found the wrong request');
    // Bucket the REAL events by LOCAL date, the way the grid does (getEventsForDate reads
    // new Date(start_date)); the runner and the browser share the host timezone because the
    // Playwright config sets no timezoneId.
    const occupied = new Set<number>();
    for (const e of real as { start_date?: string }[]) {
      if (!e.start_date) continue;
      const d = new Date(e.start_date);
      if (d.getFullYear() === nextYear && d.getMonth() === nextMonth) occupied.add(d.getDate());
    }
    // DATE-PROOF: the target month has at least 4 trailing days. The CI seed puts the E2E group's
    // events at +3 and +4 days, so they occupy at most 2 of them (none when the target is a later
    // month) — so at least 2 empty trailing days always exist: one for the synthetic events, one
    // for the EMPTY-cell read. The synthetic
    // day is the FIRST trailing day the real response leaves empty (never trailing day 1
    // unconditionally, which the seed lands on during the last four days of every month), and
    // a second empty trailing day is always left for the EMPTY-cell read.
    syntheticDay = 0;
    for (let d = 1; d <= trailing; d++) {
      if (!occupied.has(d)) { syntheticDay = d; break; }
    }
    if (syntheticDay === 0) throw new Error('A4b: no empty trailing next-month day — the date-proof argument no longer holds');
    // Shape copied from a real element when one exists; otherwise a minimal object with the
    // fields the compact tile reads. No runtime schema checks this response (the events schema
    // is typing only, z.infer), so a minimal object renders.
    const template = (real[0] ?? {}) as Record<string, unknown>;
    const start = new Date(nextYear, nextMonth, syntheticDay, 12);
    const synthetic = ['A', 'B', 'C'].map((letter) => ({
      ...template,
      id: crypto.randomUUID(),
      group_id: template.group_id ?? E2E_GROUP_ID,
      start_date: start.toISOString(),
      ...('end_date' in template ? { end_date: new Date(start.getTime() + 2 * 3600_000).toISOString() } : {}),
      Game: { ...((template.Game as object | undefined) ?? {}), name: `E2E adjacent ${letter}` },
    }));
    await route.fulfill({ response, json: [...real, ...synthetic] });
  });

  try {
    await page.goto(`/groupHomePage?id=${E2E_GROUP_ID}`);
    await assertTheme(page, theme);
    const heading = page.getByRole('heading', { name: `${MONTH_NAMES[now.getMonth()]} ${now.getFullYear()}`, exact: true }).first();
    await expect(heading, `A4b (${theme}): the compact grid did not open on the current month`).toBeVisible({ timeout: 15_000 });
    await advanceMonths(page, { year: now.getFullYear(), month: now.getMonth() }, target.steps);
    const next = MONTH_NAMES[target.nextMonth];
    expect(syntheticDay, `A4b (${theme}): the route handler never answered the group events GET`).toBeGreaterThan(0);

    // AMENDED Phase 88.9-52 (A-11): the day target's name starts with the weekday now (the label built at
    // src/app/components/CalendarMonthView.js ("const dayNumberLabel = dayTargetActive")), so it is matched by a whole-name
    // pattern with any weekday first; the month, the day and the count stay exact.
    const populated = page.getByRole('button', { name: new RegExp(`^[A-Z][a-z]+day, ${next} ${syntheticDay}, 3 games\\. Open this day\\.$`) });
    await expect(populated, `A4b (${theme}): the populated adjacent-month day number is absent — the synthetic events did not reach the grid`).toBeVisible({ timeout: 15_000 });
    await expect(populated).toHaveText(/\d/);
    // EMPTY cell: a different trailing day the real response also leaves empty, by its accessible
    // name. The CI user is a member who can create events, so empty days carry the add-event name.
    // (88.9-52 A-11: weekday first here too, the same label builder.)
    const empty = page.getByRole('button', { name: new RegExp(`^[A-Z][a-z]+day, ${next} \\d+\\. Add an event on this day\\.$`) }).first();
    await expect(empty, `A4b (${theme}): no empty adjacent-month day number on the grid`).toBeVisible();
    await expect(empty).toHaveText(/\d/);

    for (const [el, which] of [[populated, 'populated'], [empty, 'empty']] as const) {
      const label = `A4b (${theme}) ${which} adjacent-month day number`;
      expectInk(label, await inkRatioThroughOpacity(el, label), AA_TEXT, true);
    }

    // UI-SPEC E4 populated (amended C11): the tiles and the more-events label at full opacity too.
    // AMENDED Phase 88.9-52 (Q62, owner ruling A): the compact grid (this page) prints the count alone,
    // +N; the word more is printed by the full grid only. The printed text sits in an aria-hidden span
    // inside the labelled leaf; a text locator still finds it, and that span is the element whose ink is read.
    const cell = populated.locator('xpath=ancestor::*[.//*[starts-with(normalize-space(.), "E2E adjacent ")]][1]');
    const tile = cell.getByText(/^E2E adjacent [ABC]$/).first();
    await expect(tile, `A4b (${theme}): no synthetic tile inside the populated cell`).toBeVisible();
    const tileLabel = `A4b (${theme}) adjacent-month event tile text through ancestor opacity`;
    const tileRead = await inkRatioThroughOpacity(tile, tileLabel);
    // eslint-disable-next-line no-console -- the tile opacity product is recorded from the CI log, never asserted (plan 88.9-03)
    console.log(`${tileLabel}: opacity product ${tileRead.opacity} (diagnostic, not asserted)`);
    expectInk(tileLabel, tileRead, AA_TEXT, false);

    const more = cell.getByText(/^\+\d+$/);
    await expect(more, `A4b (${theme}): the '+N' count label is absent — the three synthetic events did not reach the cell; fix the route, never delete this guard`).toBeVisible();
    const moreLabel = `A4b (${theme}) adjacent-month '+N' count label through ancestor opacity`;
    expectInk(moreLabel, await inkRatioThroughOpacity(more, moreLabel), AA_TEXT, false);
  } finally {
    await page.unrouteAll({ behavior: 'ignoreErrors' });
  }
}

const NO_WASH = 'no availability wash on screen — the CI fixture week shows no availability; fix the navigation, never delete this guard';

/** A5a: the week-strip aggregate and the scheduler count badge on their availability wash. */
async function washInk(page: Page, theme: 'light' | 'dark'): Promise<void> {
  // The LIGHT arm is a confirm: the on-screen wash (0.29 step) passes before and after the pick.
  // The red arms are the dark badge (3.56 at the 0.29 step) and Gate A test 55 (plan 88.9-08).
  await openCreateEvent(page);
  await assertTheme(page, theme);
  const strip = page.locator('[role="tab"] > span[aria-hidden="true"]').filter({ hasText: /^[1-9]\d*$/ }).first();
  await expect(strip, `A5a (${theme}): ${NO_WASH}`).toBeVisible({ timeout: 15_000 });
  const badge = page.locator('[role="gridcell"] span[aria-hidden="true"]').filter({ hasText: /^\s*\d+(\s*\/\s*\d+)?\s*$/ }).first();
  await expect(badge, `A5a (${theme}): ${NO_WASH}`).toBeVisible({ timeout: 15_000 });

  const stripLabel = `A5a (${theme}) week-strip aggregate on its wash`;
  const s = await ratioAgainstGround(strip, stripLabel);
  expect(s.probe.levels[0]?.transparent === false, `A5a (${theme}): the strip aggregate's own background-color is ${s.probe.levels[0]?.backgroundColor} — ${NO_WASH}`).toBe(true);
  expectRatio(stripLabel, s, AA_TEXT);

  const badgeLabel = `A5a (${theme}) scheduler count badge on its cell wash`;
  const b = await ratioAgainstGround(badge, badgeLabel);
  const washed = b.probe.levels.slice(0, Math.max(b.probe.opaqueAt, 0)).some((l) => !l.transparent);
  expect(washed, `A5a (${theme}): no translucent wash between the badge and its opaque ground (${b.ground}) — ${NO_WASH}`).toBe(true);
  expectRatio(badgeLabel, b, AA_TEXT);
}

/** A6e + O1b: the highlighted timezone row's inset cue, its abbr ink and the current-zone ink. */
async function timezoneRowCue(page: Page, theme: 'light' | 'dark'): Promise<void> {
  // Every selection write is held: nothing reaches the CI database.
  await holdWrites(page, {});
  // DECISION Phase 88.9-03 (tz-answer): the timezone PATCH is ANSWERED here, never left to the hold.
  // A held write is released when interception is disabled at unrouteAll: Chromium resumes the
  // paused request, so the PATCH reached the CI database, changed the e2e user's timezone and shifted
  // the seeded availability out of every later scheduler read (CI 41396760316). Registered AFTER
  // holdWrites on purpose: Playwright runs matching routes in reverse registration order, so a route
  // registered before the catch-all hold never sees the request. Do not remove or reorder this route.
  // Body mirrors the backend's success shape, backend:Sonnet/routes/users.js ("res.json({ timezone: user.timezone });");
  // setTimezone ignores the response body, src/app/components/TimezoneProvider.js ("await usersAPI.updateTimezone(selfUuid, newTimezone);").
  await page.route(
    (url) => /\/users\/[^/]+\/timezone$/.test(url.pathname),
    async (route) => {
      const request = route.request();
      if (request.method() === 'GET' || request.method() === 'HEAD') {
        await route.fallback();
        return;
      }
      const sent = (request.postDataJSON() ?? {}) as { timezone?: unknown };
      await route.fulfill({ status: 200, json: { timezone: sent.timezone ?? null } });
    },
  );
  try {
    await page.goto('/userProfile');
    await assertTheme(page, theme);
    const field = page.getByRole('combobox', { name: 'Timezone' });
    await expect(field, `A6e (${theme}): the Timezone field is not visible`).toBeVisible({ timeout: 15_000 });
    const list = page.getByRole('listbox', { name: 'Timezones' });
    const active = list.locator('[role="option"][aria-selected="true"]');

    // ALWAYS select a fixed zone first, whatever the account has stored: the stored zone may be
    // UTC or an alias outside the supported list (no aria-current row), and a zone read off the
    // page must never reach a message in the public log. Constants only, never page text.
    // The picker passes selectFirstOnEnter false, so Enter needs an ACTIVE option: ArrowDown first.
    await field.click();
    await field.fill('Los Angeles');
    await expect(list.getByRole('option'), `A6e (${theme}): the fixed query did not filter to one option`).toHaveCount(1);
    await field.press('ArrowDown');
    await expect(active, `A6e (${theme}): ArrowDown did not activate the filtered option`).toHaveCount(1);
    await field.press('Enter');

    // Reopen on a fixed query with many rows, so another row can be active for the at-rest read.
    await field.click();
    await field.fill('America');
    const options = list.getByRole('option');
    await expect(options.nth(1), `A6e (${theme}): the America query shows fewer than two options`).toBeVisible();
    const current = list.locator('[aria-current="true"]');
    await expect(current, `A6e (${theme}): no filtered option carries aria-current`).toHaveCount(1);

    // O1b AT REST: a DIFFERENT row active, the current zone keeps its link ink (plan 88.9-09).
    await field.press('ArrowDown');
    await expect(active, `A6e (${theme}): no row became active`).toHaveCount(1);
    await expect(active.locator('[aria-current="true"]'), `O1b (${theme}): no other row can be active — the at-rest read needs one`).toHaveCount(0);
    const restLabel = `O1b (${theme}) current zone at rest on the listbox ground`;
    const rest = await ratioAgainstGround(current, restLabel);
    expect(rest.ratio, `${describeRatio(restLabel, AA_TEXT, rest)} (at rest)`).toBeGreaterThanOrEqual(AA_TEXT);

    // Bounded: the list wraps (loop true), so an unbounded loop would never end.
    const n = await options.count();
    for (let i = 0; i < n; i++) {
      if ((await active.locator('[aria-current="true"]').count()) > 0) break;
      await field.press('ArrowDown');
    }
    expect(await active.locator('[aria-current="true"]').count(), 'no filtered option carries aria-current').toBe(1);
    const row = active;
    await expect(row).toHaveText(/\S/);

    // The cue: an inset box-shadow layer with a real spread, and ITS colour against the row's
    // ground. AMENDED Phase 89.6-14: this is the listbox's active-option highlight, a selection
    // ring with no focus-visible prefix (src/components/ui/Combobox.tsx ("activeIndex === index && !item.disabled && 'ring-2 ring-inset")),
    // which the ring codemod (plan 89.6-13) did not touch, so it is NOT the two-tone keyboard ring and
    // focusRingMeasurement does not apply. It used to read Tailwind's ring colour and inset
    // variables; it now reads the painted inset layer itself (the colour the variables produced),
    // so it still fails when the highlight ships no ring width, no inset, or a colour under 3:1.
    const cueLabel = `A6e (${theme}) highlighted timezone row inset cue`;
    const p = await probeElement(row, ['box-shadow']);
    const cueLayer = (p.shadowLayers ?? []).find((layer) => layer.inset && (layer.lengths[3] ?? 0) !== 0 && (layer.colour.alpha ?? 0) > 0);
    const cueGround = compositeGround(p, 0);
    const cueColour = cueLayer?.colour.css ?? null;
    const cueRatio = cueColour && cueGround ? contrastRatio(cueColour, cueGround) : null;
    expect(
      cueRatio ?? 0,
      `${cueLabel}: the inset cue layer ${cueColour ?? '(none)'} on the row ground ${cueGround ?? '(none)'} measures ` +
        `${cueRatio === null ? 'nothing' : cueRatio.toFixed(3)}:1, floor ${NON_TEXT}:1 (box-shadow ${p.computed['box-shadow']?.raw ?? ''})`
    ).toBeGreaterThanOrEqual(NON_TEXT);
    const shadow = p.computed['box-shadow']?.raw ?? '';
    const insetSpread = shadowLayers(shadow).some((layer) => {
      if (!/\binset\b/.test(layer)) return false;
      const lengths = [...layer.matchAll(/(-?[\d.]+)px/g)].map((m) => Number(m[1]));
      return lengths.length >= 4 && lengths[3] !== 0;
    });
    expect(insetSpread, `${cueLabel}: computed box-shadow is ${shadow} — no inset layer with a non-zero spread`).toBe(true);

    const abbrLabel = `A6e (${theme}) highlighted row abbr/offset text`;
    // AMENDED Phase 88.9-09 (M5a): the aria-hidden check glyph is the first child span of the current option; the abbr span is the one that is not aria-hidden.
    expectRatio(abbrLabel, await ratioAgainstGround(row.locator('[aria-current="true"] > span:not([aria-hidden="true"])'), abbrLabel), AA_TEXT);
    const zoneLabel = `O1b (${theme}) current zone on the highlighted row`;
    expectRatio(zoneLabel, await ratioAgainstGround(row.locator('[aria-current="true"]'), zoneLabel), AA_TEXT);

    // UI Considerations E6, held-out steps (BACKSTOP, recorded as such): no horizontal overflow.
    const rowBox = await row.boundingBox();
    const listWidth = await list.evaluate((el) => el.clientWidth);
    expect(rowBox?.width ?? Infinity, `E6 (${theme}): highlighted row width ${rowBox?.width}px exceeds the listbox client width ${listWidth}px`).toBeLessThanOrEqual(listWidth + 1);
    await field.fill('Argentina');
    const first = options.first();
    await expect(first, `E6 (${theme}): the Argentina query shows no option`).toBeVisible();
    const [sw, cw] = await first.evaluate((el) => [el.scrollWidth, el.clientWidth]);
    expect(sw, `E6 (${theme}): first option scrollWidth ${sw}px exceeds its clientWidth ${cw}px`).toBeLessThanOrEqual(cw + 1);
  } finally {
    await page.unrouteAll({ behavior: 'ignoreErrors' });
  }
}

// =========================================================================================
// Phase 88.9-20 — round-2 Gate C pins, RED first (SPEC R4 / A7).
// =========================================================================================
// The round-2 pins live in the two describes at the END of this file: the eight halo host
// families the UI-SPEC round-2 shared halo constraint (5) names (the round-2 research counts
// eight, not seven), the D12b failed-save line, the O20c error toast and the SPEC A7 #207
// failed-picture title (image-arm title outline until plan 88.9-60 X6). Each one reads BOTH themes inside one test (inBothThemes below).
// They are red by design until the round-2 build plans land each ruling; the owed RED set and
// its CI run id are recorded in the 88.9-20 SUMMARY.
//
// The network rules every round-2 test keeps, and why:
//   - holdWrites is registered BEFORE the first navigation, so every write stays in the browser;
//   - a write a pin must see FAIL is answered 500 by a route registered AFTER that hold (the
//     tz-answer reason, this file ("the timezone PATCH is ANSWERED here, never left to the hold")):
//     Playwright runs the newest matching route first, and a held write is released when
//     interception is disabled;
//   - no round-2 test disables route interception, for that same reason;
//   - every patched read passes through scrubbedFetch (this file ("(DECISION Phase 88.6.2-20")).
// Failure messages print colours and ratios only, never a fixture value.

type Theme = 'light' | 'dark';

// DECISION Phase 88.9-20 (both-themes-per-test): one test reads both themes, dark arm by an
// explicit init script and light arm by emulateMedia plus forceLightMode, chosen OVER a light twin
// and a dark twin per pin — the outline counts one test per pin (FLOOR 30 -> 41), and a signed-out
// context has no baked theme for the DARK describe's storageState path. The DARK describe keeps its
// no-init-script path untouched. The dark writer is disposed before the light arm registers
// forceLightMode, chosen OVER stacking two theme init scripts on one page — Playwright documents
// their evaluation order as not defined (playwright-core types, addInitScript NOTE).
async function inBothThemes(page: Page, label: string, run: (theme: Theme) => Promise<void>): Promise<void> {
  await test.step(`${label} — dark`, async () => {
    const darkWriter = await page.addInitScript(() => window.localStorage.setItem('theme', 'dark'));
    try {
      await run('dark');
    } finally {
      await darkWriter.dispose();
    }
  });
  await test.step(`${label} — light`, async () => {
    await page.emulateMedia({ colorScheme: 'light' });
    await forceLightMode(page);
    await run('light');
  });
}

/**
 * The round-2 offset-ring read: the ring clears 3:1 against its halo AND the halo is the surface
 * under the control (the halo read at <= 1.01), so the ring's contrast against what lies outside it
 * equals its contrast against the halo. Throws (a valid red) when the control wears a UA outline
 * or any shape other than the house ring (focusRingMeasurement names it).
 * AMENDED Phase 89.6-14 (the halo read): the halo clause is replaced by the band read, bandRatio >= C40_BAND,
 * beside lane R's O-1 rule (m.ratio >= 3 on the ground outside and the control's own fill).
 */
async function offsetRingBand(page: Page, target: Locator, label: string): Promise<void> {
  const m = await focusRingMeasurement(page, target, label);
  expect.soft(m.ratio, describeRatio(label, NON_TEXT, m)).toBeGreaterThanOrEqual(NON_TEXT);
  expect.soft(m.bandRatio, describeRing(label, m)).toBeGreaterThanOrEqual(C40_BAND);
}

/**
 * The fleet ring read (R2-38 B6a): a NO-offset ring drawn just outside the control, 3:1 on the ground.
 * AMENDED Phase 89.6-14 (O-1 B): the no-offset fleet ring moved 2px outside with the codemod (plan
 * 89.6-13); it is an offset ring now.
 */
async function outsideRing(page: Page, target: Locator, label: string): Promise<void> {
  const m = await focusRingMeasurement(page, target, label);
  expect(
    m.ringGroundKind,
    `${label}: the ring is '${m.ringGroundKind}' (${describeRing(label, m)}); the fleet ring (R2-38, B6a) is ` +
      'the house offset ring since plan 89.6-13 moved it 2px outside the control, so it must read as an offset ring.'
  ).toBe('offset');
  expect.soft(m.ratio, describeRatio(label, NON_TEXT, m)).toBeGreaterThanOrEqual(NON_TEXT);
  expect.soft(m.bandRatio, describeRing(label, m)).toBeGreaterThanOrEqual(C40_BAND);
}

/**
 * O-19 (88.9-50): the accent ring's two reads, after proving the theme switch landed (a no-op
 * switch must red, never re-measure the other theme): the ring against its halo, and the ring
 * against the ground just outside the halo band. Both >= NON_TEXT on the unrounded value.
 */
async function accentRingReads(page: Page, target: Locator, label: string, theme: Theme): Promise<void> {
  const isDark = await page.evaluate(() => document.documentElement.classList.contains('dark'));
  expect(isDark, `${label}: the html element's dark class is ${isDark}, expected ${theme === 'dark'} — the theme switch did not land`).toBe(theme === 'dark');
  const m = await focusRingMeasurement(page, target, label);
  // AMENDED Phase 89.6-14 (O-19 reads): the ground outside is the reader's own parent read (m.ground);
  // the outer colour alone against it is logged for the record, and O-1 asks for one band, so the
  // asserted number is the better band against that ground (m.groundRatio).
  const outerAlone = contrastRatio(m.outer, m.ground);
  // eslint-disable-next-line no-console -- the measured ratios are recorded from the CI log
  console.log(
    `${label}: outer ${m.outer} vs ground outside ${m.ground} ${outerAlone?.toFixed(2)}:1 (${outerAlone}); ` +
      `better band vs ground ${m.groundRatio.toFixed(2)}:1; vs fill ${m.fill} ${m.fillRatio.toFixed(2)}:1; bands ${m.bandRatio.toFixed(2)}:1`
  );
  expect.soft(m.ratio, describeRatio(`${label} — O-1, the ring on its ground and fill`, NON_TEXT, m)).toBeGreaterThanOrEqual(NON_TEXT);
  expect.soft(m.bandRatio, describeRing(label, m)).toBeGreaterThanOrEqual(C40_BAND);
  expect.soft(
    m.groundRatio,
    `${label}: the better band on the ground outside the ring ${m.ground} is ${m.groundRatio.toFixed(2)}:1, floor ${NON_TEXT}:1. ${describeRing(label, m)}`
  ).toBeGreaterThanOrEqual(NON_TEXT);
}

const COLOURED_GROUP_MISSING =
  'the coloured group is not in the home list response — the E2E_COLOURED_GROUP_ID fixture is missing; never delete this guard';

/** Matches the home group-list read; an arm awaits it before reading the captured name. */
function isGroupListRead(r: { url(): string; request(): { method(): string } }): boolean {
  return r.request().method() === 'GET' && /\/groups\/user\/[^/]+$/.test(new URL(r.url()).pathname);
}

/**
 * ONE route over the group list read and the group detail read. Every object in either body whose
 * id is E2E_COLOURED_GROUP_ID has its name captured and, when opts.imageUrl is set, its
 * background_image_url replaced. The UI reads group.id and group.background_image_url, not the
 * zod GroupSchema's names (src/app/components/grouplist.js ("const bgImage = group.background_image_url;")).
 * name() is read only after the caller awaited the list read (the
 * e2e/home-group-list-refresh.spec.ts ("const listReadAnswered = page.waitForResponse(") idiom),
 * so its throw means only a response that genuinely lacks the group.
 */
async function patchColouredGroup(page: Page, opts: { imageUrl?: string }): Promise<{ name: () => string }> {
  let captured: string | null = null;
  const walk = (node: unknown): void => {
    if (Array.isArray(node)) {
      for (const item of node) walk(item);
      return;
    }
    if (!node || typeof node !== 'object') return;
    const record = node as Record<string, unknown>;
    if (record.id === E2E_COLOURED_GROUP_ID) {
      if (typeof record.name === 'string') captured = record.name;
      if (opts.imageUrl) record.background_image_url = opts.imageUrl;
    }
    for (const value of Object.values(record)) walk(value);
  };
  await page.route(
    (url) => /\/groups\/user\/[^/]+$/.test(url.pathname) || /\/groups\/[^/]+$/.test(url.pathname),
    async (route) => {
      if (route.request().method() !== 'GET') {
        await route.fallback();
        return;
      }
      const response = await scrubbedFetch(route);
      let body: unknown;
      try {
        body = await response.json();
      } catch {
        await route.fulfill({ response });
        return;
      }
      walk(body);
      await route.fulfill({ response, json: body });
    }
  );
  return {
    name: () => {
      if (captured === null) throw new Error(COLOURED_GROUP_MISSING);
      return captured;
    },
  };
}

/** The coloured group's home card, anchored by the captured name (the fixtureCard idiom above). */
function colouredCard(page: Page, name: string): Locator {
  return page.getByTestId('group-card').filter({ has: page.getByRole('heading', { name, exact: true }) });
}

const PENDING_CLONE_ID = '00000000-0000-4000-8000-0000000020a1';

/**
 * The members read with ONE pending row appended: a clone of the first real member with a fake id
 * and the pending role, so the Members dialog renders its pending box
 * (src/app/components/ManageMembers.js ("const active = members.filter((m) => m.UserGroup?.role !== 'pending');")).
 */
async function patchPendingMember(page: Page, groupId: string): Promise<void> {
  await page.route(
    (url) => /\/groups\/[^/]+\/users$/.test(url.pathname) && url.pathname.includes(`/groups/${groupId}/`),
    async (route) => {
      if (route.request().method() !== 'GET') {
        await route.fallback();
        return;
      }
      const response = await scrubbedFetch(route);
      const rows: unknown = await response.json();
      if (!Array.isArray(rows) || rows.length === 0) {
        throw new Error('R2-72: the members read answered no rows — the pending clone needs one real row to copy');
      }
      const first = rows[0] as Record<string, unknown> & { UserGroup?: Record<string, unknown> };
      const clone = {
        ...first,
        id: PENDING_CLONE_ID,
        user_id: PENDING_CLONE_ID,
        username: 'E2E R2 Pending',
        UserGroup: { ...(first.UserGroup ?? {}), role: 'pending' },
      };
      await route.fulfill({ response, json: [...rows, clone] });
    }
  );
}

// The open ballot the game-page pin is served (the ballot-pick-in-flight TIE_BALLOT shape, opened).
const R2_BALLOT_OPTIONS = [
  { id: '00000000-0000-4000-8000-0000000020b1', game_id: '00000000-0000-4000-8000-0000000020c1', game_name: 'E2E R2 Vote Alpha', user_voted: false },
  { id: '00000000-0000-4000-8000-0000000020b2', game_id: '00000000-0000-4000-8000-0000000020c2', game_name: 'E2E R2 Vote Beta', user_voted: false },
];
const R2_OPEN_BALLOT = {
  ballot_status: 'open',
  rsvp_deadline: null,
  options: R2_BALLOT_OPTIONS,
  winner: null,
  needs_tie_break: false,
  needs_fallback_pick: false,
  tied_options: null,
};
const isBallotRead = (url: URL): boolean => /^\/api\/ballot\/[^/]+$/.test(url.pathname);

// The QR dialog's events route (e2e/share-game-qr-pending.spec.ts shape): the event GET is patched
// to carry one custom participant (the Participants card that holds Share Game QR renders only with
// one), and the invite-token read is answered at once with a fake URL, never reaching the backend.
const R2_QR_INVITE_URL = 'https://e2e-r2-qr.invalid/invite';
const R2_CUSTOM_PARTICIPANT = { user_id: null, username: 'E2E participant', is_guest: true, is_custom: true };
const EVENT_GET_PATH = /^\/api\/events\/[^/]+$/;

async function patchQrEventRoutes(page: Page): Promise<void> {
  await page.route('**/api/events/**', async (route) => {
    const request = route.request();
    const { pathname } = new URL(request.url());
    if (pathname.endsWith('/invite-token')) {
      const origin = request.headers()['origin'];
      await route.fulfill({
        status: 200,
        json: { invite_url: R2_QR_INVITE_URL },
        headers: origin ? { 'access-control-allow-origin': origin, 'access-control-allow-credentials': 'true' } : {},
      });
      return;
    }
    if (request.method() === 'GET' && EVENT_GET_PATH.test(pathname)) {
      const response = await scrubbedFetch(route);
      let body: unknown;
      try {
        body = await response.json();
      } catch {
        await route.fulfill({ response });
        return;
      }
      if (body && typeof body === 'object' && !Array.isArray(body)) {
        const event = body as { EventParticipations?: unknown };
        if (!Array.isArray(event.EventParticipations) || event.EventParticipations.length === 0) {
          event.EventParticipations = [R2_CUSTOM_PARTICIPANT];
        }
      }
      await route.fulfill({ response, json: body });
      return;
    }
    await route.fallback();
  });
}

// The Browse Games suggestions answer and open path (e2e/browse-games-modal.spec.ts shape), as
// spec-local constants: two synthetic games, no thumbnail.
const R2_BROWSE_GAMES = [
  { id: '7a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d', name: 'E2E Browse Alpha', thumbnail_url: null, min_players: 2, max_players: 5, playing_time: 45, weight: 1.9, owners: [] as string[], avg_group_rating: null, review_count: 0 },
  { id: '8b2c3d4e-5f6a-4b7c-9d8e-0f1a2b3c4d5e', name: 'E2E Browse Beta', thumbnail_url: null, min_players: 1, max_players: 4, playing_time: 30, weight: 2.6, owners: [] as string[], avg_group_rating: null, review_count: 0 },
];
function answerSuggestions(url: URL): unknown {
  if (url.pathname.startsWith('/api/suggestions/group/')) return { suggestions: R2_BROWSE_GAMES };
  return undefined;
}

async function openBrowseGames(page: Page): Promise<Locator> {
  await page.goto(`/groupHomePage?id=${E2E_GROUP_ID}`);
  await page.getByRole('button', { name: 'Create Event', exact: true }).click();
  await expect(page.getByRole('heading', { name: /create event/i })).toBeVisible({ timeout: 15_000 });
  const browseMore = page.getByTestId('quick-suggestions-slot').getByRole('button', { name: 'Browse more' });
  await expect(
    browseMore,
    'R2-30: "Browse more" never rendered — it shows once the suggestions read (answered in the browser) returns chips, and that read fires only when the fixture group has a member'
  ).toBeVisible({ timeout: 15_000 });
  await browseMore.click();
  const browse = page.getByRole('dialog', { name: 'Browse games' });
  await expect(browse, 'R2-30: the Browse games dialog did not open').toBeVisible();
  await expect(browse.getByRole('button', { name: R2_BROWSE_GAMES[0].name })).toBeVisible();
  await settleAnimations(browse);
  return browse;
}

// The Games to Bring answers (e2e/games-to-bring-picker-phone.spec.ts shape): one owned game, no
// brings yet, so the Bringing section shows its Add games control and the picker lists one row.
const R2_OWNED_GAME = { id: 'e2e-bring-game-1', name: 'E2E Bring Game' };
function answerBringReads(url: URL): unknown {
  if (url.pathname.startsWith('/api/user-games/user/')) return [R2_OWNED_GAME];
  if (url.pathname.startsWith('/api/event-brings/event/')) return [];
  return undefined;
}

// SPEC A7 #207: a failing https image on the coloured group. The host is RFC 2606 .invalid and the
// request is route-fulfilled 404, so the image fails exactly as the #207 walk group's does and no
// remote host is ever reached.
const R2_FAILED_IMAGE_URL = 'https://e2e-r2-207.invalid/failed-photo.png';

const TITLE_TREATMENT_PROPS = ['color', '-webkit-text-stroke-color', '-webkit-text-stroke-width', 'paint-order', 'text-shadow'];

/** What one title paints: its raw computed text treatment, for comparing two renders of that title. */
async function titleTreatment(el: Locator): Promise<Record<string, string>> {
  const p = await probeElement(el, TITLE_TREATMENT_PROPS);
  return Object.fromEntries(TITLE_TREATMENT_PROPS.map((prop) => [prop, (p.computed[prop]?.raw ?? '').trim()]));
}

const PHOTO_TEXT_PROPS = [...TITLE_TREATMENT_PROPS, 'font-weight', 'letter-spacing', 'font-size'];
const PHOTO_OUTLINE_WIDTH = '2px';
const PHOTO_TRACKING_EM = 0.03;
const PHOTO_TRACKING_TOLERANCE_PX = 0.01;

/**
 * X7 (88.9-60, owner T11): one word-carrying element over a group photo wears the whole photo
 * set: white fill, a 2px black outline painted before the fill, 700, 0.03em, no shadow. The
 * outline is read as part of the letter (WCAG 1.4.3 Note 5), so the floor is fill against
 * outline; no ratio is taken against the photo itself (the pick page's rule).
 */
async function photoTextSet(el: Locator, label: string): Promise<void> {
  await expect(el, `${label}: the element is not visible`).toBeVisible({ timeout: 15_000 });
  const p = await probeElement(el, PHOTO_TEXT_PROPS);
  const raw = (prop: string): string => (p.computed[prop]?.raw ?? '').trim();
  const fill = p.computed['color']?.css ?? null;
  const outline = p.computed['-webkit-text-stroke-color']?.css ?? null;
  const fontSize = Number.parseFloat(raw('font-size'));
  const tracking = Number.parseFloat(raw('letter-spacing'));
  const wanted = PHOTO_TRACKING_EM * fontSize;
  const ratio = contrastRatio(fill, outline);
  // eslint-disable-next-line no-console -- the measured photo text set is recorded from the CI log
  console.log(
    `${label}: fill ${fill}, outline ${raw('-webkit-text-stroke-width')} ${outline}, paint-order ${raw('paint-order')}, ` +
      `weight ${raw('font-weight')}, letter-spacing ${raw('letter-spacing')} at ${raw('font-size')}, shadow ${raw('text-shadow')}, ` +
      `fill vs outline ${ratio === null ? 'unmeasured' : ratio.toFixed(4)}:1`
  );
  expect.soft(fill, `${label}: the fill is ${JSON.stringify(raw('color'))}, not white`).toBe('rgb(255, 255, 255)');
  expect
    .soft(raw('-webkit-text-stroke-width'), `${label}: the outline is ${JSON.stringify(raw('-webkit-text-stroke-width'))} wide, not ${PHOTO_OUTLINE_WIDTH}`)
    .toBe(PHOTO_OUTLINE_WIDTH);
  expect.soft(outline, `${label}: the outline colour is ${JSON.stringify(raw('-webkit-text-stroke-color'))}, not black`).toBe('rgb(0, 0, 0)');
  expect
    .soft(raw('paint-order'), `${label}: paint-order is ${JSON.stringify(raw('paint-order'))}; the outline is not painted before the fill, so it eats into the letter`)
    .toMatch(/^stroke\b/);
  expect.soft(raw('font-weight'), `${label}: font-weight is ${JSON.stringify(raw('font-weight'))}, not 700`).toBe('700');
  expect
    .soft(
      Number.isFinite(tracking) && Number.isFinite(fontSize) && Math.abs(tracking - wanted) <= PHOTO_TRACKING_TOLERANCE_PX,
      `${label}: letter-spacing is ${JSON.stringify(raw('letter-spacing'))} at font-size ${JSON.stringify(raw('font-size'))}; ${PHOTO_TRACKING_EM}em is ${Number.isFinite(wanted) ? wanted.toFixed(2) : '?'}px`
    )
    .toBe(true);
  expect.soft(raw('text-shadow'), `${label}: text-shadow is ${JSON.stringify(raw('text-shadow'))}; the photo set has no shadow`).toBe('none');
  expect(ratio, `${label}: fill ${fill} against outline ${outline} could not be measured — a probe failure`).not.toBeNull();
  expect
    .soft(ratio as number, `${label}: fill ${fill} against its outline ${outline} is ${(ratio as number).toFixed(3)}:1, floor ${AA_TEXT}:1`)
    .toBeGreaterThanOrEqual(AA_TEXT);
}

/**
 * Anti-vacuity for a photo read: the ground element really paints this picture and the picture
 * really loads in this browser (since X6 a picture that fails flips the surface to no picture).
 */
async function photoGroundLoaded(page: Page, ground: Locator, photoUrl: string, label: string): Promise<void> {
  const p = await probeElement(ground, ['background-image']);
  expect(p.computed['background-image']?.raw ?? '', `${label}: the ground paints no background-image for the planted picture`).toContain(
    new URL(photoUrl).pathname
  );
  const loaded = await page.evaluate(
    (src) =>
      new Promise<boolean>((resolve) => {
        const img = new Image();
        img.onload = () => resolve(true);
        img.onerror = () => resolve(false);
        img.src = src;
      }),
    photoUrl
  );
  expect(loaded, `${label}: the planted picture did not load, so the photo arm was never under test`).toBe(true);
}

/**
 * X6 (88.9-60, owner F1): a title over a group picture that FAILED to load paints what the same
 * title paints with no picture at all. reference is that title read on the same group, same theme,
 * with no picture; the read retries, because the flip follows the failed load.
 *
 * DECISION Phase 88.9-60 (X6, A7 reversed): the pin is EQUALITY with the no-picture read plus an
 * ink floor, chosen OVER a fixed 0px stroke in both themes. The no-picture arm on a dark preset
 * ground carries the shipped half-pixel dark stroke (src/lib/colorUtils.js ("const STROKE_DARK =")),
 * so a fixed 0px would red in dark on a correct build; light, where that arm has no stroke, is
 * still pinned at exactly 0px. The photo outline is what must be gone: under 1.5px and not painted
 * stroke-first.
 */
async function noPictureTitle(el: Locator, reference: Record<string, string>, label: string, theme: Theme): Promise<void> {
  await expect(el, `${label}: the title is not visible`).toBeVisible({ timeout: 15_000 });
  await expect
    .poll(() => titleTreatment(el), {
      message: `${label}: a group picture that failed to load does not paint the title this group paints with no picture (expected ${JSON.stringify(reference)})`,
      timeout: 15_000,
    })
    .toEqual(reference);
  const widthRaw = reference['-webkit-text-stroke-width'] ?? '';
  if (theme === 'light') {
    expect.soft(widthRaw, `${label}: the no-picture title carries a text stroke in light`).toBe('0px');
  }
  expect
    .soft(Number.parseFloat(widthRaw), `${label}: -webkit-text-stroke-width is ${JSON.stringify(widthRaw)}; the photo outline (1.5px or more) is still on a title with no picture`)
    .toBeLessThan(1.5);
  expect
    .soft(reference['paint-order'] ?? '', `${label}: paint-order is ${JSON.stringify(reference['paint-order'])}; the photo outline's stroke-first paint is still on a title with no picture`)
    .not.toMatch(/^stroke\b/);
  const ink = await ratioAgainstGround(el, `${label} — ink`, 'color');
  // eslint-disable-next-line no-console -- the measured ink ratio is recorded from the CI log
  console.log(`${label}: ink ${ink.fg} on ${ink.ground} ${ink.ratio.toFixed(4)}:1, stroke ${JSON.stringify(widthRaw)}`);
  expect
    .soft(ink.ratio, `${label}: ink ${ink.fg} on the ground ${ink.ground} is ${ink.ratio.toFixed(3)}:1, floor ${AA_TEXT}:1`)
    .toBeGreaterThanOrEqual(AA_TEXT);
}

test.describe('Req 11 Gate C — rendered contrast, LIGHT', () => {
  // Pitfall 4: `colorScheme` is ORTHOGONAL to the theme class. playwright.config.ts ("DECISION Phase 87.7 D-11: pin dark")
  // and playwright.config.ts ("same D-11 reasoning as journeys") pin `colorScheme: 'dark'` on both projects and carry a D-11 marker saying
  // removing either half is a decision — this describe does not touch them, it overrides
  // the emulation FOR ITSELF. What that emulation governs is UA form-control chrome and
  // scrollbars (`globals.css` declares no `color-scheme` of its own, so the UA default
  // governs); it does NOT set `<html class>`. The class comes from the localStorage write
  // below. Both mechanisms are needed and neither implies the other.
  test.use({ colorScheme: 'light' });

  test.beforeEach(async ({ page }) => {
    await forceLightMode(page);
  });

  test('home: page/card separation, resting shadow, hairline border, muted text and two focus rings', async ({ page }) => {
    await page.goto('/');
    await assertTheme(page, 'light');

    const card = fixtureCard(page);
    await expect(card).toBeVisible({ timeout: 15_000 });

    await test.step('surface 1 — Req 1: the card sits a real step above the page', async () => {
      const cardProbe = await probeElement(card, []);
      const cardGround = compositeGround(cardProbe);
      const bodyProbe = await probeElement(page.locator('body'), []);
      const pageGround = compositeGround(bodyProbe);
      expect(cardGround, describeGround('home card', groundResolutionOf(cardProbe))).not.toBeNull();
      expect(pageGround, describeGround('home page', groundResolutionOf(bodyProbe))).not.toBeNull();

      const delta = deltaLStar(cardGround, pageGround);
      expect(delta, `home: delta-L* did not compute from card=${cardGround} page=${pageGround}`).not.toBeNull();
      expect(
        delta as number,
        describeDelta('home — card vs page (Req 1)', PAGE_CARD_DELTA, String(cardGround), String(pageGround), delta as number)
      ).toBeGreaterThanOrEqual(PAGE_CARD_DELTA);
    });

    await test.step('surface 2 — Req 3: a resting card carries NO shadow', async () => {
      // A PROPERTY assertion, not a value assertion, so it sits comfortably inside the
      // e2e/tailwind-v4-styles.spec.ts ("DECISION Phase 87.7 Plan 10 (assertion shape)") policy. `hover:shadow-theme-md` is inert on this
      // project (see the hover note at the top), so what is measured here IS the rest state.
      const probe = await probeElement(card, ['box-shadow']);
      expectRestingShadowIsInvisibleButValid(
        probe.computed['box-shadow'].raw,
        'home card (Req 3, light)'
      );
    });

    await test.step('surface 3 — Req 2: the card border is a hairline, not a wireframe', async () => {
      // `border-top-color`, NOT the shorthand: this card also carries `border-l-4
      // border-l-accent`, so the LEFT border is the accent rule and reads a different
      // ratio by design. Measuring the shorthand would average two deliberate values.
      const m = await ratioAgainstGround(card, 'home card border (Req 2)', 'border-top-color');
      guardGround('home card border (Req 2)', m);
      expect(m.ratio, describeRatio('home card border (Req 2) — lower bound', CARD_BORDER_MIN, m)).toBeGreaterThanOrEqual(CARD_BORDER_MIN);
      expect(m.ratio, describeRatio('home card border (Req 2) — upper bound', CARD_BORDER_MAX, m)).toBeLessThanOrEqual(CARD_BORDER_MAX);
    });

    await test.step('surface 1 — Req 8: muted text on BOTH of its named grounds', async () => {
      // Req 8 names two grounds and they are asserted SEPARATELY, never collapsed: a token
      // can clear one and fail the other, which is exactly what warm-500 did before this
      // phase (4.11 on white, 3.63 on warm-100).
      //
      // AMENDED Phase 88.3-18 (owner ruling 1c, 2026-08-28): those two figures are the PRE-PHASE
      // warm-500 values and stay as history. On the shipped tree `--color-border-strong` (warm-500)
      // now reads 3.1496 on the warm-200 page (was 3.6292 on warm-100) — a Req 2 disclosure, not a
      // Req 8 one. For Req 8 itself: light muted moved warm-550 -> warm-600 in the same commit
      // because warm-550 measures 4.1460 on the new page, BELOW the AA_TEXT floor the page probe
      // below asserts. That probe is the mechanical proof — it reads the REAL computed ground and
      // would have failed at 4.1460. It ships at 5.0392. DO NOT WEAKEN IT.
      //
      // CARD ground: the "Last Game:" row's date span inside the fixture card. It renders
      // unconditionally — `formatDate(undefined)` returns the string 'Never'
      // (src/lib/datetime.ts ("if (!date) return 'Never';")), so the element is never empty and never invisible.
      const lastGameRow = card.getByText('Last Game:', { exact: true }).locator('xpath=ancestor::div[1]');
      const mutedOnCard = lastGameRow.locator('xpath=./span[last()]');
      await expect(mutedOnCard).toBeVisible({ timeout: 15_000 });
      const onCard = await ratioAgainstGround(mutedOnCard, 'muted text on a CARD (Req 8)');
      expectRatio('muted text on a CARD (Req 8)', onCard, AA_TEXT);

      // PAGE ground: the footer's copyright line. src/app/components/Footer.js ("function AuthFooter() {") puts
      // `text-content-muted` on the row and src/app/components/Footer.js ("function AuthFooter() {") puts `bg-surface-page` on the
      // <footer>, so this element's ground chain terminates on the page surface.
      // Scoped to the <span> for the same parent-text reason as surface 12 below: the row div
      // wraps the logo plus this span, and a bare text locator can match both.
      const mutedOnPage = page.locator('span').filter({ hasText: /^\s*©\s*\d{4}\s+Next Game Night\s*$/ });
      await expect(mutedOnPage).toBeVisible({ timeout: 15_000 });
      const onPage = await ratioAgainstGround(mutedOnPage, 'muted text on the PAGE (Req 8)');
      expectRatio('muted text on the PAGE (Req 8)', onPage, AA_TEXT);

      // The chain breakdown is what proves the two elements resolved to DIFFERENT grounds.
      // Without this, both assertions could be measuring the same surface twice and Req 8
      // would be half-tested while reading as fully tested.
      expect(
        onCard.ground,
        `Req 8: the card-ground and page-ground muted probes resolved to the SAME ground ` +
          `(${onCard.ground}). One of the two anchors is wrong, so only one ground is ` +
          `actually being tested.\n${describeGround('muted on card', onCard.resolution)}\n` +
          describeGround('muted on page', onPage.resolution)
      ).not.toBe(onPage.ground);
    });

    await test.step('surface 1 — Req 7: the Button primitive and a card-hosted control', async () => {
      // Req 7 target 1 of 4 — the `Button` primitive. src/app/userHome/UserHomePage.js ("onClick={() => setCalendarSheetOpen(true)}") renders the
      // phone-only Calendar entry point through it (`md:hidden`, so it exists ONLY at this
      // width). Located by role and name; the Icon inside is decorative.
      // Phase 88.5: was an exact-string name match on "Calendar". Relaxed to a prefix
      // regex because the button's accessible name gains a count ("Calendar, {n}
      // upcoming games this week", UI-SPEC 6.1.5, plan 88.5-07). `exact` is dropped
      // deliberately — Playwright ignores/rejects it alongside a RegExp; the `\b`
      // is what keeps this from matching unrelated "calendar…" controls. Do not
      // re-tighten to an exact string.
      const button = page.getByRole('button', { name: /^Calendar\b/ });
      await expect(button).toBeVisible({ timeout: 15_000 });
      const buttonRing = await focusRingMeasurement(page, button, 'Button primitive focus ring (Req 7)');
      expectRatio('Button primitive focus ring (Req 7)', buttonRing, NON_TEXT);

      // Req 7 target 2 of 4 — the WHITE CARD ground.
      //
      // DEVIATION FROM THE PLAN, recorded here rather than silently: the plan asks for a
      // "Card-hosted LINK" on this surface. VERIFIED 2026-08-26 — at 375px the home page
      // renders no `role=link` inside a card: `EventCalendar` and `UpcomingEventsCard` are
      // both behind `hidden md:flex` (src/app/userHome/UserHomePage.js), `UpcomingEventsCard`'s rows
      // are `<button>`s, and the only links on the page are the
      // header nav and the footer, neither of which is card-hosted. The group card ITSELF
      // is `role="button"` (src/app/components/grouplist.js) and its ground IS the white card, so it
      // covers Req 7's card GROUND, which is what SPEC:179-182 actually enumerates (page,
      // card, today tint, primary button). The LINK component type is covered on
      // groupHomePage ("Plan Game Session") and in the header menu (surface 10).
      //
      // AMENDED Phase 88.5 plan 10 — the CONCLUSION above is unchanged; one of the grounds
      // it rested on is. The phone bottom event bar named in the original list was deleted
      // in plan 88.5-07, so it can no longer be cited as a reason the page has no
      // card-hosted link. RE-VERIFIED 2026-09-01 against the post-88.5 tree, and the
      // conclusion holds on the remaining grounds plus two new ones:
      //   - the desktop column is still behind `hidden md:flex` (src/app/userHome/UserHomePage.js —
      //     the cite above moved with the removal, the gate did not change);
      //   - `NextGameNightCard`'s hero, the only new card-hosted control in the sheet, is a
      //     `<button>` (src/app/components/NextGameNightCard.tsx), not a link;
      //   - `MemberChipStack`'s chips on the group card are `role="button"` spans
      //     (src/app/components/MemberChipStack.tsx, src/app/components/ClickableMemberName.js), deliberately so —
      //     see their nested-interactive markers.
      // So the count of `role=link` inside a card at 375px is still zero, and this step
      // still measures the Button primitive plus the card ground. Nothing here needs to
      // change; deleting this note would lose the re-verification.
      //
      // AMENDED Phase 88.6-47 (row 4): the cite above once read `grouplist.js:303` (88.6.2-23 dropped the number); it was stale, and so is the
      // element it names. `f696732` moved `role="button"` / `tabIndex` / `onKeyDown` OFF the card
      // onto the title block (src/app/components/grouplist.js), so the CARD is no longer a control and can never
      // match `:focus-visible` — it wears no `ring-*` utility and no `tabIndex`, and
      // `focusRingMeasurement` THROWS on an element with no outline (it never matched :focus-visible)
      // rather than failing softly (AMENDED Phase 89.6-14: the reader reads the two-tone outline ring).
      // The conclusion above is UNCHANGED — the control is card-hosted and its ground IS the white
      // card — only the node carrying the role moved, so this step measures the title block.
      const cardRing = await focusRingMeasurement(
        page,
        fixtureCardKeyboardTarget(page),
        'card-hosted control focus ring (Req 7)'
      );
      expectRatio('card-hosted control focus ring (Req 7)', cardRing, NON_TEXT);
    });
  });

  test('about: three named migrated accent sites on the page ground (Req 4)', async ({ page }) => {
    await page.goto('/about');
    await assertTheme(page, 'light');

    // Req 4's acceptance names ">= 3 named migrated sites on light card AND light page".
    // These three are the page half; the card half is asserted on groupHomePage below.
    // `/about`'s container declares no background, so the chain terminates on
    // `body { background-color: var(--color-bg-page) }` (src/app/globals.css ("body {")).
    const sites: { label: string; locator: Locator }[] = [
      // Located by "the link whose accessible name is an address" rather than by spelling
      // the address into a test file. src/app/about/page.js ("mailto:").
      { label: 'about — contact mailto (src/app/about/page.js ("mailto:"))', locator: page.getByRole('link', { name: /@/ }) },
      { label: 'about — Privacy Policy (src/app/about/page.js ("Privacy Policy"))', locator: page.getByRole('link', { name: 'Privacy Policy' }) },
      { label: 'about — Terms of Service (src/app/about/page.js ("Terms of Service"))', locator: page.getByRole('link', { name: 'Terms of Service' }) },
    ];
    for (const site of sites) {
      await expect(site.locator).toBeVisible({ timeout: 15_000 });
      const m = await ratioAgainstGround(site.locator, site.label);
      expectRatio(site.label, m, AA_TEXT);
    }
  });

  test('create-event scheduler: today tint, its ring, an Input ring, and a nested block', async ({ page }) => {
    await openCreateEvent(page);
    await assertTheme(page, 'light');

    const todayCell = todayStripCell(page);
    await expect(
      todayCell,
      'Req 5: no strip cell carries aria-current="date". Either the strip did not mount ' +
        '(isPhoneViewport starts false and is corrected in an effect) or the visible week ' +
        'does not contain today. This is a LOCATOR failure, not a contrast failure.'
    ).toBeVisible({ timeout: 15_000 });

    await test.step('surface 4 — Req 5: the today number reads against its own tint', async () => {
      // src/app/components/SchedulerWeekStrip.tsx ("data-testid=") hangs a `data-testid` on this span expressly so a
      // gate can find it (the T-88.1-39 pin already uses it). It is `aria-hidden` — the
      // cell's `aria-label` carries the full name — so a role/text locator cannot reach it,
      // and a test id is neither a class nor an id selector.
      const dayNumber = todayCell.getByTestId('strip-day-number');
      const m = await ratioAgainstGround(dayNumber, 'today number on the today tint (Req 5)');
      expectRatio('today number on the today tint (Req 5)', m, AA_TEXT);
    });

    await test.step('surface 4 — Req 7: the today cell tint vs the ring colour', async () => {
      // Req 7 target 3 of 4 — the TODAY TINT ground. This one is NOT reached by Tab and
      // must not be: the strip's roving focus starts on the first column
      // (`useHeatmapCell`), so tabbing lands on whichever day that is, not on today, and
      // would silently measure the wrong cell's ground. So the tint and the ring colour are
      // read DIRECTLY off the today cell: `--ring` is the property the emitted ring utility
      // resolves (plan 07 proved `--color-focus-ring` is inert because `--ring` resolves on
      // `:root`), and the tint is the cell's own composited background.
      const tintZone = todayCell.locator('xpath=./span[1]');
      const probe = await probeElement(tintZone, ['--ring']);
      const tint = compositeGround(probe);
      expect(tint, describeGround('today tint', groundResolutionOf(probe))).not.toBeNull();
      const ring = probe.computed['--ring'];
      expect(
        ring.css,
        `Req 7: the today cell's --ring did not normalise to a colour. Raw: ${JSON.stringify(ring.raw)}.`
      ).not.toBeNull();

      const m: Measurement = {
        ratio: 0,
        fg: ring.css as string,
        ground: tint as string,
        probe,
        resolution: groundResolutionOf(probe),
      };
      const ratio = contrastRatio(m.fg, m.ground);
      expect(ratio, `Req 7: could not compute the today ring ratio from ${m.fg} on ${m.ground}`).not.toBeNull();
      m.ratio = ratio as number;
      expectRatio('focus ring vs the today tint (Req 7)', m, NON_TEXT);
    });

    await test.step('surface 6 — Req 4: a migrated accent site on a light CARD', async () => {
      // The card half of Req 4's acceptance. MOVED here by Phase 89.6-44 (N04): its old site, the
      // (You) beside the viewer's Manage Members row, is plain grey words since owner pick N04 = B
      // (this file ("surface 6 — 89.6-44 (N04): the (You) words on a light CARD")). The required
      // star beside the Date & Time title wears the accent ink
      // (src/app/components/createEvent.js ("{DATE_TIME_SECTION_TITLE} <span aria-hidden=")) inside
      // the shared Modal whose content surface is `bg-card`. The star is aria-hidden, so it is found
      // by its text inside the heading that names it.
      const star = page.getByRole('heading', { level: 3, name: 'Date & Time (required)', exact: true }).getByText('*', { exact: true });
      await expect(star).toBeVisible({ timeout: 15_000 });
      const m = await ratioAgainstGround(star, 'accent on a light CARD (Req 4)');
      expectRatio('accent on a light CARD (Req 4)', m, AA_TEXT);

      // Prove the ground really is the CARD and not the page: the white card is L* 100 and the
      // warm-200 page is L* 89.59, so a 97 floor separates them without pinning either.
      const lightness = await lStarOfGround(star, 'accent on a light CARD (Req 4)');
      expect(
        lightness.value,
        `Req 4 (card half): the accent site resolved to a ground at L* ${lightness.value.toFixed(2)} ` +
          `(${lightness.ground}). Below ${CARD_LSTAR_FLOOR} means the walk terminated on the PAGE, not a ` +
          `card — so the card half of Req 4's acceptance would be untested while reading as tested.`
      ).toBeGreaterThanOrEqual(CARD_LSTAR_FLOOR);
    });

    await test.step('surface 5 — Req 1: a nested block is distinct from its parent card', async () => {
      // The scheduler's Selected Time panel (src/app/components/EventScheduler.tsx ("{SELECTED_TIME_LABEL}</p>"))
      // is a `bg-surface-sunken` block INSIDE the modal's `bg-card` body. It mounts once a slot
      // is committed, so this step commits ONE slot first with a plain mouse click on a gridcell:
      // a mouse press engages the paint gesture at once and commits on release
      // (src/app/components/heatmap/usePaintGesture.ts ("Mouse (and synthetic test events with no pointerType) engage immediately")).
      // 88.9-41 S1a removed the boxed prompt this step used to read; the panel is the same requirement (a sunken block inside the card) and computes 2.35 light / 4.23 dark.
      //
      // DEVIATION FROM THE PLAN, recorded rather than silently substituted: the plan names
      // `ManageMembers.js:410` or `userProfile/page.js:1839`. VERIFIED 2026-08-26 — the
      // first is gated on `!canManageMembers` and the fixture user OWNS this group, and the
      // second is gated on `userData?.sms_enabled`, a DB-only admin entitlement the fixture
      // does not set. Both would be zero-element locators. This block is the same
      // requirement (a sunken/recessed block inside a card) at a site that actually renders. DECISION Phase 88.6.2-31 (ruling-B-e2e): line number kept as quoted text over an anchor — both numbers are the plan's own words, which this DEVIATION note quotes to refuse them.
      const grid = page.getByRole('grid', { name: 'Group availability by day and time' });
      await grid.getByRole('gridcell').nth(1).click();
      const nested = page.locator('p').filter({ hasText: 'Selected Time:' });
      await expect(
        nested,
        'Req 1: the Selected Time panel did not mount within 15 s of a mouse click on a gridcell — the one-slot commit did not happen. This is a LOCATOR failure, not a contrast failure.'
      ).toBeVisible({ timeout: 15_000 });
      const nestedProbe = await probeElement(nested, []);
      const nestedGround = compositeGround(nestedProbe);

      // The parent card's ground, read from the modal title — its chain skips the nested
      // block entirely and terminates on the modal's own surface.
      const cardProbe = await probeElement(page.getByRole('heading', { name: /create event/i }), []);
      const parentGround = compositeGround(cardProbe);

      expect(nestedGround, describeGround('nested block', groundResolutionOf(nestedProbe))).not.toBeNull();
      expect(parentGround, describeGround('parent card', groundResolutionOf(cardProbe))).not.toBeNull();
      const delta = deltaLStar(nestedGround, parentGround);
      expect(delta, `nested block: delta-L* did not compute from ${nestedGround} / ${parentGround}`).not.toBeNull();
      expect(
        delta as number,
        describeDelta('nested block vs its card (Req 1, light)', NESTED_DELTA_LIGHT, String(nestedGround), String(parentGround), delta as number)
      ).toBeGreaterThanOrEqual(NESTED_DELTA_LIGHT);
    });

    await test.step('surface 4 — Req 7: the Input primitive', async () => {
      // Req 7 target 4 of 4 — the `Input` primitive.
      //
      // DEVIATION FROM THE PLAN, recorded: the plan asks for an `Input` reached in VISUAL
      // mode and offers `createEvent.js:1229` (`rsvp_deadline`) as a candidate "if it sits
      // outside the useVisualCalendar ternary". VERIFIED 2026-08-26 — it does sit outside
      // the ternary, but it is gated on `newEvent.start_date &&
      // new Date(newEvent.start_date) > new Date()`, and in visual mode no start date has
      // been chosen yet, so it does not render. There is NO `Input` primitive rendered in
      // visual mode on this form: `GameComboInput` is its own component and Comments is a
      // `Textarea`. The plan's own escape hatch is taken — the toggle is exercised HERE,
      // after every visual-mode read above, exactly as the plan permits. The ring is a
      // property of the primitive (src/components/ui/Input.tsx ("'focus-visible:focus-ring'")), not of the mode. DECISION Phase 88.6.2-31 (ruling-B-e2e): line number kept as quoted text over an anchor — the number is the plan's offered cite, which this DEVIATION note quotes.
      await switchToManualEntry(page);
      const input = page.getByLabel(/start date & time/i);
      await expect(input).toBeVisible({ timeout: 15_000 });
      const m = await focusRingMeasurement(page, input, 'Input primitive focus ring (Req 7)');
      expectRatio('Input primitive focus ring (Req 7)', m, NON_TEXT);
    });
  });

  test('groupHomePage (UNSET group): header controls, title, ring — and the (You) words on the card', async ({ page }) => {
    // The param is `id`, not `groupId` (e2e/padding-budget.spec.ts ("groupHomePage calendar body: padding chain stays within budget")).
    await page.goto(`/groupHomePage?id=${E2E_GROUP_ID}`);
    await assertTheme(page, 'light');
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible({ timeout: 15_000 });

    await test.step('surface 7 — Req 9(i): three controls and the title', async () => {
      for (const control of headerControls(page)) {
        await expect(control.locator).toBeVisible({ timeout: 15_000 });
        const m = await ratioAgainstGround(control.locator, `unset header — ${control.label} (Req 9i)`);
        expectRatio(`unset header — ${control.label} (Req 9i)`, m, AA_TEXT);
      }
      const title = await ratioAgainstGround(page.getByRole('heading', { level: 1 }), 'unset header — title (Req 9i)');
      expectRatio('unset header — title (Req 9i)', title, AA_TEXT);

      // NO BORDER ASSERTION HERE, deliberately (plan review 2026-08-25, DEC-7). The three
      // controls are `.btn`, whose `border: none` reset now sits in `@layer components` (src/app/globals.css ("DECISION Phase 88.6-05 (W19)")),
      // and none of them carries a `border-*` utility (at that review the reset was unlayered and made any such utility DEAD). A computed `border-*-color` read stays
      // populated even with `border-style: none`, so a border ratio here would be a number
      // about a border nobody paints — vacuous, and it would read as coverage. The
      // header-CTA border claim is owned by Phase 88.6, not by this gate.
    });

    await test.step('surface 7 — Req 7: a header control focus ring against the header ground', async () => {
      const m = await focusRingMeasurement(page, headerControls(page)[0].locator, 'unset header — control focus ring (Req 7)');
      expectRatio('unset header — control focus ring (Req 7)', m, NON_TEXT);
    });

    await test.step('surface 6 — 89.6-44 (N04): the (You) words on a light CARD', async () => {
      // AMENDED Phase 89.6-44 (N04): until owner pick N04 = B this step was the card half of Req 4:
      // (You) was drawn in the accent ink. The pick writes (You) in plain grey words
      // (src/app/components/ManageMembers.js ("text-xs font-normal text-content-muted")), so the
      // step now holds that muted ink on the card, and the card half of Req 4 moved to an accent
      // site that still renders on a card (this file ("surface 6 — Req 4: a migrated accent site on a light CARD")).
      // (You) sits beside the viewer's own row, unconditionally for the signed-in member, inside the
      // shared Modal whose content surface is `bg-card` (src/app/components/Modal.tsx ("rounded-[12px] bg-card p-0")).
      await page.getByRole('button', { name: 'Manage Members' }).click();
      const you = page.getByText('(You)', { exact: true });
      await expect(you).toBeVisible({ timeout: 15_000 });
      const m = await ratioAgainstGround(you, '(You) muted ink on a light CARD (89.6-44 N04)');
      expectRatio('(You) muted ink on a light CARD (89.6-44 N04)', m, AA_TEXT);

      // Prove the ground really is the CARD and not the page: the white card is L* 100 and
      // the warm-200 page is L* 89.59 (AMENDED 88.3-18, ruling 1c — was warm-100 at 95.02), so a
      // 97 floor separates them without pinning either, with more headroom than before.
      const lightness = await lStarOfGround(you, '(You) muted ink on a light CARD (89.6-44 N04)');
      expect(
        lightness.value,
        `89.6-44 (N04): the (You) words resolved to a ground at L* ${lightness.value.toFixed(2)} ` +
          `(${lightness.ground}). Below ${CARD_LSTAR_FLOOR} means the walk terminated on the PAGE, not a ` +
          `card — so the muted ink on the card would be untested while reading as tested.`
      ).toBeGreaterThanOrEqual(CARD_LSTAR_FLOOR);
    });

    await test.step('surface 15 — 88.3-18 ruling 1c: a card-hover surface rendered ON the page ground', async () => {
      // ADDED Phase 88.3-18 (owner ruling 1c, 2026-08-28). THE ONE MOVED TOKEN WITH NO LIVE PIN.
      // AMENDED Phase 88.6-02 (D-15): the surface this step and its assertion label call
      // "card-hover" is now the `bg-surface-muted` / `--color-bg-muted` token, at byte-equal
      // values. The step title and label keep the old shorthand because they are the 88.3-18
      // record; NOTHING in this file selects on that class token, so there is no live use here.
      // Everything ledger E uses to justify MINTING `--warm-250` is a RENDER claim — that at
      // warm-200 today's month cell would be byte-identical to an empty one, and `GroupLibrary`'s
      // skeleton bars would vanish into their `bg-surface-page` parent. Until this step that claim
      // had only token-level cover (Gate A test 2). Every other token this plan moved carries a
      // live probe (the Footer muted-on-page read, the card border, the page/card delta); the one
      // surface the plan calls a "real render defect" carried none.
      //
      // Measured at the shipped warm-250 vs the warm-200 page: ΔL* 5.2191, so the 4.0 floor holds
      // with margin. At warm-200 — the REJECTED option — it would be 0.0000, which is the whole
      // point of the row.
      //
      // REJECTED, and ROUTED rather than silently dropped: adding `aria-current="date"` to the
      // month cell to give this probe a semantic hook. It would mirror src/app/components/SchedulerWeekStrip.tsx,
      // whose own comment says the attribute exists "EXACTLY so that today is exposed to assistive
      // tech rather than by tint alone" — so the month grid exposing today by TINT ONLY is a real
      // inconsistency with a shipped sibling. But it changes rendered component semantics, which is
      // outside ruling 1c's scope; it is persisted to `.planning/deferred/phase-88.6.md`.
      //
      // RESOLVED Phase 88.6-40 (W41), paragraph above KEPT AS HISTORY. The routing landed: the
      // month grid now exposes today SEMANTICALLY, and the locator below is keyed on that
      // attribute. ONE CORRECTION TO THE DEFERRED ENTRY'S WORDING, stated rather than buried:
      // that entry says "the month CELL's today branch, mirroring the week strip", and those two
      // halves contradict each other — the week strip puts the attribute on the NAMED CONTROL,
      // not on a wrapper. The "cell" wording was written while the cell was pointer-only with
      // nothing interactive inside it and the attribute's purpose here was a PROBE HOOK; plan
      // 88.6-40's inner-target redesign changed that premise. So the attribute is on the DAY
      // NUMBER (the element that actually takes focus), which honours the entry's stated intent.
      // That wording is BOOKKEEPING and is amended in place. This gate's exactly-one-match guard,
      // its measured ΔL*, and this file's SELECTOR POLICY are CONSEQUENCE and are unchanged.
      await page.keyboard.press('Escape');

      // The month view may be persisted OFF: src/app/components/EventCalendar.js ("return prefs?.viewMode || 'month';") defaults `viewMode` to
      // 'month' but hydrates a saved 'list' from prefs. The switch at src/app/components/EventCalendar.js ("const viewSwitch = showListView ?") is a
      // Month | List group whose segments carry aria-pressed (88.9-39 N1), so a Month segment with
      // aria-pressed "false" means we are currently in list view.
      const toMonth = page.getByRole('group', { name: 'Calendar view' }).getByRole('button', { name: 'Month', exact: true });
      if ((await toMonth.count()) && (await toMonth.first().getAttribute('aria-pressed')) === 'false') await toMonth.first().click();

      // Locate the CELLS grid, not the day-name header row. `CalendarMonthView.js` renders the
      // day-name header as its own `.grid.grid-cols-7.gap-1.mb-4` with exactly 7 children, and the
      // cells grid with 28, 35 or 42 (CS-05). Scoped by child count so the two cannot be confused;
      // the floor stays 28 because a four-week February (2026, 2037, 2043) has exactly 28.
      const grids = page.locator('.grid.grid-cols-7');
      const gridCount = await grids.count();
      let cellsGrid: Locator | null = null;
      for (let i = 0; i < gridCount; i += 1) {
        const candidate = grids.nth(i);
        const children = await candidate.locator('> *').count();
        if (children >= 28) { cellsGrid = candidate; break; }
      }
      expect(
        cellsGrid,
        'ruling 1c: no `.grid.grid-cols-7` with >= 28 direct children was found, so the month CELLS ' +
          'grid did not mount (only the 7-child day-name header did, or the calendar is still in ' +
          'list view). This is a LOCATOR failure, not a contrast failure.'
      ).not.toBeNull();

      // Today's cell is still tinted `bg-surface-muted border-line-accent` (P6: plan 88.6-40
      // changed no visual treatment here). WHAT CHANGED IS THE HANDLE.
      //
      // CORRECTED Phase 88.6-40: the old comment here said today's cell "carries NO
      // `aria-current` and NO `data-testid` (verified 2026-08-28) — hence the class handle".
      // That is now FALSE: `CalendarMonthView.js` puts `aria-current="date"` on today's DAY
      // NUMBER, the element that takes focus. The locator is keyed on the attribute directly.
      // That is not cosmetic — a class-keyed locator silently stops matching when the class
      // changes, and this phase renames class tokens across the whole tree — and it is what this
      // file's own SELECTOR POLICY (top of file, "Role, label, text and ARIA STATE only — never a
      // Tailwind class") nominates BY NAME. Keeping the class handle was not an option.
      //
      // NO `:has()` WRAPPER, deliberately: there is zero `:has(` precedent in `e2e/`, and the
      // premise that would motivate one (that the attribute might not match) is false.
      //
      // THE MEASUREMENT IS UNCHANGED, and that is the load-bearing claim: `probeElement` walks
      // `parentElement` to the first opaque ancestor and `compositeGround` skips every alpha-0
      // rung, while the day-number element carries no background of its own (one colour token
      // plus type utilities) and is a DIRECT child of the cell (the `{date && (<>` wrapper is a
      // fragment and emits no DOM node). So it composites to the cell's ground — byte-identical
      // to probing the cell, and this gate reads GROUND only.
      //
      // Still scoped INSIDE the cells grid, and for a sharper reason than before: the phone week
      // strip on other surfaces also uses `[aria-current="date"]`, so an unscoped locator could
      // collide. Exactly ONE match is required — 0 or >1 fails as a LOCATOR error, never as a
      // contrast pass (the same idiom `todayStripCell`'s guard uses). The invariant the component
      // guarantees is per rendered GRID, not per month: an adjacent-month overflow cell holding
      // today carries the attribute too, and the tint with it.
      const todayMonthCell = (cellsGrid as Locator).locator('[aria-current="date"]');
      const matches = await todayMonthCell.count();
      expect(
        matches,
        `ruling 1c: expected EXACTLY ONE \`[aria-current="date"]\` inside the month cells grid ` +
          `(today's day number), found ${matches}. 0 means today is not in the rendered month ` +
          `grid or the attribute moved; >1 means the locator caught a sibling surface. Either ` +
          `way this is a LOCATOR failure, not a contrast failure — do not relax it into a ` +
          `contrast pass.`
      ).toBe(1);

      const todayProbe = await probeElement(todayMonthCell, []);
      const todayGround = compositeGround(todayProbe);
      const bodyProbe = await probeElement(page.locator('body'), []);
      const pageGround = compositeGround(bodyProbe);
      expect(todayGround, describeGround("month grid — today's day number (composites to the today CELL's ground)", groundResolutionOf(todayProbe))).not.toBeNull();
      expect(pageGround, describeGround('groupHomePage page', groundResolutionOf(bodyProbe))).not.toBeNull();

      const delta = deltaLStar(todayGround, pageGround);
      expect(delta, `ruling 1c: delta-L* did not compute from today=${todayGround} page=${pageGround}`).not.toBeNull();
      expect(
        delta as number,
        describeDelta(
          "88.3-18 ruling 1c — today's month cell (card-hover) vs the page ground",
          PAGE_CARD_DELTA,
          String(todayGround),
          String(pageGround),
          delta as number
        )
      ).toBeGreaterThanOrEqual(PAGE_CARD_DELTA);

      // ADDED Phase 88.6-40 (W39 / T-88.6-116), and it lives HERE because this step has already
      // paid for the month grid: the cells grid is located above and this route
      // (`/groupHomePage?id=${E2E_GROUP_ID}`) is the one that passes `onEmptyDayClick`, which is
      // what arms `showEmptyDayHint`. Adding a second navigation for one opacity read would cost
      // a page load to assert something one line can assert here.
      //
      // WHY THIS CANNOT BE A jsdom ARM: `group-focus-within:opacity-40` is a CSS variant, and the
      // unit suite applies no stylesheet — it can pin the class pair and the focus target and
      // nothing more. WHY IT CAN GO RED ON `phone` WHERE A `hover:` PIN COULD NOT: v4 wraps every
      // `hover:` utility in `@media (hover: hover)`, false on the iPhone SE preset, so a hover
      // assertion here would be inert by construction. `focus-within` carries no such media
      // wrapper.
      await test.step('surface 15b — W39: the empty-day "+" hint follows FOCUS on a phone', async () => {
        const addDay = (cellsGrid as Locator).getByRole('button', {
          name: /Add an event on this day\.$/,
        });
        const hintTargets = await addDay.count();
        expect(
          hintTargets,
          'W39: no empty-day keyboard target was found in the month cells grid. This route passes ' +
            '`onEmptyDayClick`, which arms `showEmptyDayHint`, so at least one empty day should ' +
            'expose one. This is a LOCATOR failure, not a reveal failure.'
        ).toBeGreaterThan(0);

        const target = addDay.first();
        // The "+" hint is inside the SAME cell as the focused target. Located by its TEXT, per
        // this file's selector policy — never by the `group-focus-within:` class it is under test
        // for, which would make the assertion circular.
        const cell = target.locator('xpath=..');
        const plus = cell.getByText('+', { exact: true });
        const hint = plus.locator('xpath=..');

        /* DECISION Phase 88.6-47 (row 8 of the 2026-09-17 CI record, intermittent: red on
           `ef40170` / run 35581508198, green on 35580008509 and on the 35202982040 run).
           THE REVEAL IS NOT DEAD; THE READ DID NOT WAIT FOR IT.

           MECHANISM, read out of the compiled stylesheet rather than assumed: the hint carries
           `opacity-0 group-hover:opacity-40 group-focus-within:opacity-40 transition-opacity`
           (src/app/components/CalendarMonthView.js ("opacity-0 group-hover:opacity-40 group-focus-within:opacity-40 transition-opacity")) and the cell hoists `group`
           unconditionally (src/app/components/CalendarMonthView.js ("'min-h-[80px]' : 'min-h-[100px]'")). The compiled output emits
           `.group-focus-within\:opacity-40:is(:where(.group):focus-within *)` at specificity
           (0,2,0), which beats `.opacity-0` at (0,1,0) — so the reveal is wired correctly.
           `transition-opacity` resolves `transition-duration: var(--tw-duration,
           var(--default-transition-duration))`, and the theme default is 150ms. The read below
           used to be ONE-SHOT with nothing between `target.focus()` and the read, so on a fast
           round trip it sampled t`0 of a 150ms fade and got the FROM-value — which is exactly the
           reported "0 before and 0 after", and exactly why it was intermittent rather than
           consistently red.

           RETIRED HERE: the CI record's competing hypothesis at
           planning:.planning/phases/88.6-fe-design-system-adoption-convergence-inserted-2026-08-06/88.6-CI-E2E-RED-2026-09-17.md ("Update 2026-09-21 ~3:30 AM Pacific — runs 35580008509 (d36156a) and 35581508198 (ef40170)"), quoted ("which cell counts as 'empty' moves with the
           calendar month"). It is dead on the file's own evidence — the `hintTargets > 0` guard
           above would have failed FIRST, and the reported error carried computed opacities, which
           an unresolved locator cannot produce. Two live hypotheses on one row is how a real cause
           gets talked past.

           STRICTLY TIGHTER, NOT LOOSER. The bound is the same `> 0`; polling only gives the
           transition somewhere to have gone. A reveal that never happens still times out and reds.
           REJECTED — a fixed sleep: it pins a duration this file does not own, so a theme-level
           change to `--default-transition-duration` would silently make it vacuous or flaky.
           REJECTED — dropping the bound to "not less than before": it passes on a DEAD reveal,
           which is the entire defect W39 fixed.
           `before` is RETAINED FOR THE FAILURE MESSAGE ONLY. It is not asserted today and this
           plan does not start asserting it — minting an `expect(Number(before)).toBe(0)` here
           would be a new assertion nobody sanctioned. Note that `expect.poll`'s `message` is a
           string evaluated once, so the POLLED value is not interpolated into it; Playwright's own
           "Received:" line carries the last sampled opacity, and the message names `before` and
           says where to read the other half. */
        const before = await hint.evaluate((el) => window.getComputedStyle(el).opacity);
        await target.focus();
        await expect
          .poll(
            async () => Number(await hint.evaluate((el) => window.getComputedStyle(el).opacity)),
            {
              timeout: 3_000,
              message:
                `W39: focusing the empty day's keyboard target must reveal the "+" hint. Computed ` +
                `opacity was ${before} before focus, and did not rise above 0 within 3s of focus ` +
                '(the last sampled value is on the "Received" line below). The hint fades over the ' +
                'theme default 150ms, so this is no longer a race — a value still at 0 here means ' +
                'the reveal itself is dead. A keyboard user who lands on an empty cell with the ' +
                'hint at 0 sees a cell that looks like nothing.',
            }
          )
          .toBeGreaterThan(0);
      });
    });
  });

  test('groupHomePage (NAVY group): tinted header ground, its controls, and the dim overlay', async ({ page }) => {
    // The UNSET header's ground is read FIRST, from its own page load, because the vacuity
    // guard below needs both grounds and reading them in this order costs two navigations
    // instead of three.
    await page.goto(`/groupHomePage?id=${E2E_GROUP_ID}`);
    await assertTheme(page, 'light');
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible({ timeout: 15_000 });
    const unset = await lStarOfGround(page.getByRole('heading', { level: 1 }), 'unset header ground');

    await page.goto(`/groupHomePage?id=${E2E_COLOURED_GROUP_ID}`);
    await assertTheme(page, 'light');
    const title = page.getByRole('heading', { level: 1 });
    await expect(title).toBeVisible({ timeout: 15_000 });

    await test.step('surface 8 — Req 9(ii): the tint is real, not a silently-uncoloured group', async () => {
      // THE VACUITY GUARD FOR THIS WHOLE TEST (threat T-88.3-53). If the fixture regressed
      // to an uncoloured group, every assertion below would PASS while proving nothing —
      // it would be measuring the unset header a second time. The `jq -e` guard in ci.yml
      // is the other half: it stops a missing key becoming the string "null". Neither layer
      // alone closes the hole.
      const coloured = await lStarOfGround(title, 'Navy header ground (Req 9ii)');
      expect(
        coloured.ground,
        `Req 9(ii) VACUITY GUARD: the coloured group's header ground (${coloured.ground}) is IDENTICAL ` +
          `to the unset group's (${unset.ground}). The E2E_COLOURED_GROUP_ID fixture is not carrying a ` +
          `colour, so every Req 9(ii) assertion in this test would pass while testing the unset header ` +
          `twice. Fix the fixture, not the floor.`
      ).not.toBe(unset.ground);

      // Req 9's `L* >= 75` floor (SPEC amended 2026-08-25 to a t = 0.70 tint; was 85), read
      // as the DECLARED ground. See `lStarOfGround`'s own note: an ancestor walk cannot see
      // the dim, because the dim is a sibling-order CHILD of the header. The overlay is
      // asserted separately below — that assertion, not this one, is what proves the dim
      // does not wash the tint out.
      expect(
        coloured.value,
        `Req 9(ii): the Navy header's DECLARED ground measured L* ${coloured.value.toFixed(2)} ` +
          `(${coloured.ground}) against a floor of ${TINT_LSTAR_FLOOR}. This is the t = 0.70 tint, not a ` +
          `rendered pixel — the dim overlay is asserted separately in this same test.`
      ).toBeGreaterThanOrEqual(TINT_LSTAR_FLOOR);
    });

    await test.step('surface 8 — Req 9(ii): the dim overlay is transparent in LIGHT', async () => {
      const probe = await probeElement(groupHeaderDim(page), ['background-color']);
      const dim = probe.computed['background-color'];
      expect(
        dim.alpha,
        `Req 9(ii) / UI-SPEC §5.10.3: the header dim measured alpha ${dim.alpha} in LIGHT (raw ` +
          `${JSON.stringify(dim.raw)}). Plan 11 makes it transparent in light on purpose — a 15% black ` +
          `dim over the t = 0.70 tint costs ~11.5 L*, which would drag the RENDERED ground below Req 9's ` +
          `own floor. THIS assertion, not the L* read above, is what proves the dim is not washing the ` +
          `tint out.`
      ).toBe(0);

      // NOT PROBED HERE, and said plainly rather than implied: §5.10.3's OTHER half — the
      // 0.4-alpha dim over a BACKGROUND IMAGE, which applies in both themes — has no
      // fixture. backend:Sonnet/scripts/e2e-fixtures.js mints a colour-only coloured group and no group
      // with `background_image_url`, so there is no rendered site to measure. That half's
      // acceptance is the source scan plus the Req 12 owner phone UAT.
    });

    await test.step('surface 8 — Req 9(ii): controls, title and one focus ring on the tint', async () => {
      for (const control of headerControls(page)) {
        await expect(control.locator).toBeVisible({ timeout: 15_000 });
        const m = await ratioAgainstGround(control.locator, `Navy header — ${control.label} (Req 9ii)`);
        expectRatio(`Navy header — ${control.label} (Req 9ii)`, m, AA_TEXT);
      }
      const titleRatio = await ratioAgainstGround(title, 'Navy header — title (Req 9ii)');
      expectRatio('Navy header — title (Req 9ii)', titleRatio, AA_TEXT);

      const ring = await focusRingMeasurement(page, headerControls(page)[0].locator, 'Navy header — control focus ring (Req 7)');
      expectRatio('Navy header — control focus ring (Req 7)', ring, NON_TEXT);
    });
  });

  test('groupHomePage (PRESET-ONLY group): the light surface is the PRESET\'s, not a legacy hex (Req 4, AMENDMENT W)', async ({ page }) => {
    await assertPresetGroundLanded(page, 'light');
  });

  test('header chrome: the mobile menu ring is amber, not the light purple ring (§5.8.2)', async ({ page }) => {
    await page.goto('/');
    await assertTheme(page, 'light');

    // surface 10. The menu is OPENED FIRST, and that is load-bearing rather than tidy:
    // computed styles ignore opacity and visibility, so tabbing into a still-closed panel
    // would measure a ring nobody can see and PASS vacuously. Plan 07 also put `inert` on
    // the closed panel, so a row inside it is not even focusable until the menu opens —
    // these two pre-assertions are what prove the open actually happened.
    const trigger = page.getByRole('button', { name: 'Toggle menu' });
    await expect(trigger).toBeVisible({ timeout: 15_000 });
    await trigger.click();
    await expect(trigger).toHaveAttribute('aria-expanded', 'true');

    const row = page.getByRole('link', { name: 'Friends' });
    await expect(
      row,
      '§5.8.2: the mobile menu row is not visible after clicking the toggle. Measuring a ring ' +
        'inside a closed panel would pass vacuously — this pre-assertion exists to stop that.'
    ).toBeVisible({ timeout: 15_000 });

    await test.step('surface 10 — Req 7: the menu trigger', async () => {
      const m = await focusRingMeasurement(page, trigger, 'header menu trigger ring on dark chrome (§5.8.2)');
      expectRatio('header menu trigger ring on dark chrome (§5.8.2)', m, NON_TEXT);
    });

    await test.step('surface 10 — Req 7: an open mobile-menu row', async () => {
      // This is the RENDERED proof that plan 07's `[--ring:var(--amber-400)]` subtree
      // override works. Without it, plan 07's fix is unverified: the light ring is
      // purple-700, and `bg-surface-header` is near-black in BOTH themes, so the global
      // light ring would read ~1.4:1 here.
      const m = await focusRingMeasurement(page, row, 'mobile menu row ring on dark chrome (§5.8.2)');
      expectRatio('mobile menu row ring on dark chrome (§5.8.2)', m, NON_TEXT);
    });
  });

  test('event detail: the status token actually landed on the RSVP count (Req 6)', async ({ page }) => {
    await page.goto(E2E_EVENT_DETAIL_PATH);
    await assertTheme(page, 'light');
    await assertStatusTextLanded(page, 'light');
  });

  test('accent variant: the label clears 4.5:1 on its own amber fill (88.6 W23)', async ({ page }) => {
    await page.goto('/');
    await assertTheme(page, 'light');
    await assertAccentLabelRatio(page, 'light');
  });
  test('A3d (88.9): the bell panel Accept ring at 375 clears 3:1 and its halo is the card, light', async ({ page }) => {
    await bellAcceptRing(page, 'light');
  });

  test('A10c (88.9): the header brand link at 375 wears the house ring on a header halo, light', async ({ page }) => {
    await brandLinkRing(page, 'light');
  });

  test('halo (88.9): the house ring halo equals the page ground under the phone Calendar button, light', async ({ page }) => {
    await haloPageGround(page, 'light');
  });

  test('A4b (88.9): adjacent-month day numbers on the group compact grid are undimmed and clear 4.5:1, light', async ({ page }) => {
    await adjacentMonthInk(page, 'light');
  });

  test('A5a (88.9): the week-strip aggregate and the scheduler badge clear 4.5:1 on their wash, light', async ({ page }) => {
    await washInk(page, 'light');
  });

  test('A6e + O1b (88.9): the highlighted timezone row shows a 3:1 inset cue and its abbr and current-zone inks clear 4.5:1, light', async ({ page }) => {
    await timezoneRowCue(page, 'light');
  });

});

test.describe('Req 11 Gate C — rendered contrast, DARK', () => {
  // No init script here, deliberately. The seven existing `toHaveClass(/dark/)` sites run
  // green in CI against the baked `.auth/user.json` storageState exactly as-is (D-07 says
  // do not touch them), so this describe reproduces that proven path rather than adding a
  // second mechanism that could diverge from it. Contexts are per-test, so the light
  // describe's init script cannot leak here.

  test('home: a resting card carries no shadow in dark either (Req 3)', async ({ page }) => {
    await page.goto('/');
    await assertTheme(page, 'dark');
    const card = fixtureCard(page);
    await expect(card).toBeVisible({ timeout: 15_000 });
    const probe = await probeElement(card, ['box-shadow']);
    // ⚠ STALE CITATION CORRECTED, Phase 88.6-05: this message used to cite `globals.css:882 and
    // :1146`. Re-derived 2026-09-15, the two `--shadow-sm` declarations are in src/app/globals.css
    // (light `:root`) and in its `.dark` block. Both now hold `0 0 #0000` rather than the
    // bare keyword — see the helper's docblock for why the shape of this pin changed.
    // ⚠ CORRECTED AGAIN, Phase 88.6-47, in the same amend-in-place form the note above uses for
    // its own predecessor: re-derived 2026-09-21 at `ef40170`, the two `--shadow-sm` declarations
    // are at src/app/globals.css ("DECISION Phase 88.3 (Req 3 / UI-SPEC") (inside the light `:root` opened at src/app/globals.css ("DESIGN SYSTEM: Semantic Tokens (Light = default)")) and in the
    // same file's `.dark` block. The `:1361`/`:1765` pair above had drifted exactly the way its
    // own predecessor did. Both still hold `0 0 #0000` — verified while triaging row 4, whose cause
    // turned out to be the LOCATOR (see `fixtureCard`) and not this token at all.
    expectRestingShadowIsInvisibleButValid(
      probe.computed['box-shadow'].raw,
      'home card (Req 3, dark) — `--shadow-sm` paints nothing in BOTH themes (src/app/globals.css ("DECISION Phase 88.3 (Req 3 / UI-SPEC") light, src/app/globals.css ("AMENDED Phase 88.6-05 (N1): the DARK half") dark)'
    );

    // Owner add-on ruling (2026-11-08, 88.9-RULINGS.md Q2 ADD-ON; UI-SPEC R2-02 amended): on the
    // tinted no-image home card in DARK mode the Last Game row and its date take the title's ink
    // (the --t-color pole) instead of the preset's dark inks, so the card reads in one treatment in
    // dark as it already does in light. The coloured group carries no image here (W50 arm).
    await test.step("Q2 add-on (88.9-27): the coloured card's Last Game row and date take the title's ink and clear 4.5", async () => {
      const coloured = await patchColouredGroup(page, {});
      const listRead = page.waitForResponse(isGroupListRead);
      await page.goto('/');
      await listRead;
      await assertTheme(page, 'dark');
      const name = coloured.name();
      const colouredHome = colouredCard(page, name);
      const title = colouredHome.getByRole('heading', { name, exact: true });
      await expect(title, 'Q2 add-on: the coloured card title is not visible').toBeVisible({ timeout: 15_000 });
      const label = colouredHome.getByText('Last Game:', { exact: true });
      const row = label.locator('xpath=ancestor::div[1]');
      const date = row.locator(':scope > span').last();
      const titleInk = (await probeElement(title, ['color'])).computed['color']?.css ?? null;
      const rowInk = (await probeElement(row, ['color'])).computed['color']?.css ?? null;
      const dateInk = (await probeElement(date, ['color'])).computed['color']?.css ?? null;
      expect.soft(rowInk, `Q2 add-on: the Last Game row ink ${rowInk} is not the title ink ${titleInk} in dark`).toBe(titleInk);
      expect.soft(dateInk, `Q2 add-on: the Last Game date ink ${dateInk} is not the title ink ${titleInk} in dark`).toBe(titleInk);
      expectRatio('Q2 add-on: Last Game row on the coloured card (dark)', await ratioAgainstGround(row, 'Q2 add-on: Last Game row (dark)'), AA_TEXT);
      expectRatio('Q2 add-on: Last Game date on the coloured card (dark)', await ratioAgainstGround(date, 'Q2 add-on: Last Game date (dark)'), AA_TEXT);
    });
  });

  test('create-event scheduler: the today number and the nested block hold in dark', async ({ page }) => {
    await openCreateEvent(page);
    await assertTheme(page, 'dark');

    const todayCell = todayStripCell(page);
    await expect(todayCell).toBeVisible({ timeout: 15_000 });
    const m = await ratioAgainstGround(todayCell.getByTestId('strip-day-number'), 'today number on the today tint (Req 5, dark)');
    expectRatio('today number on the today tint (Req 5, dark)', m, AA_TEXT);

    // The nested block is the Selected Time panel (src/app/components/EventScheduler.tsx ("{SELECTED_TIME_LABEL}</p>")),
    // mounted by a one-slot mouse-click commit, as in the light test's step 'surface 5' above
    // (88.9-41 S1a removed the boxed prompt this read used to target).
    const grid = page.getByRole('grid', { name: 'Group availability by day and time' });
    await grid.getByRole('gridcell').nth(1).click();
    const nested = page.locator('p').filter({ hasText: 'Selected Time:' });
    await expect(
      nested,
      'Req 1 (dark): the Selected Time panel did not mount within 15 s of a mouse click on a gridcell — the one-slot commit did not happen. This is a LOCATOR failure, not a contrast failure.'
    ).toBeVisible({ timeout: 15_000 });
    const nestedProbe = await probeElement(nested, []);
    const nestedGround = compositeGround(nestedProbe);
    const cardProbe = await probeElement(page.getByRole('heading', { name: /create event/i }), []);
    const parentGround = compositeGround(cardProbe);
    const delta = deltaLStar(nestedGround, parentGround);
    expect(delta, `nested block (dark): delta-L* did not compute from ${nestedGround} / ${parentGround}`).not.toBeNull();
    expect(
      delta as number,
      describeDelta('nested block vs its card (Req 1, dark)', NESTED_DELTA_DARK, String(nestedGround), String(parentGround), delta as number)
    ).toBeGreaterThanOrEqual(NESTED_DELTA_DARK);
  });

  test('groupHomePage (UNSET group) in dark: the !ground null branch and no dim', async ({ page }) => {
    await page.goto(`/groupHomePage?id=${E2E_GROUP_ID}`);
    await assertTheme(page, 'dark');
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible({ timeout: 15_000 });

    for (const control of headerControls(page)) {
      await expect(control.locator).toBeVisible({ timeout: 15_000 });
      const m = await ratioAgainstGround(control.locator, `unset header dark — ${control.label} (Req 9)`);
      expectRatio(`unset header dark — ${control.label} (Req 9)`, m, AA_TEXT);

      // THE NULL BRANCH. Plan 11's controls fork on
      // `darkArm = !ground || isDarkBackground(ground)`, and the `!ground` clause is the
      // half a colour-value check cannot see: `getBrightness(null)` returns 255 by
      // contract, so a bare `isDarkBackground(ground)` would send the UNCOLOURED header —
      // the app's default and most common case — to the LIGHT arm even in dark theme,
      // where it sits on a purple-800 surface. White text here is that branch firing. The
      // same clause covers a legacy non-hex colour that fails to parse to a tint.
      expect(
        m.fg,
        `Req 9 (dark, unset): "${control.label}" computed its text as ${m.fg}, not white. That is ` +
          `plan 11's \`!ground\` null branch failing — the uncoloured header would be on the LIGHT ` +
          `arm in dark theme. A colour-value-only check cannot see this.`
      ).toBe('rgb(255, 255, 255)');
    }

    const titleRatio = await ratioAgainstGround(page.getByRole('heading', { level: 1 }), 'unset header dark — title (Req 9)');
    expectRatio('unset header dark — title (Req 9)', titleRatio, AA_TEXT);

    const dim = (await probeElement(groupHeaderDim(page), ['background-color'])).computed['background-color'];
    expect(
      dim.alpha,
      `Req 9 (dark, unset): the header dim measured alpha ${dim.alpha} (raw ${JSON.stringify(dim.raw)}). ` +
        `With no group colour there is nothing to protect contrast against, so a wash here would only ` +
        `muddy the themed surface (D-28).`
    ).toBe(0);
  });

  test('groupHomePage (NAVY group) in dark: rendered-equivalent controls and the 15% dim', async ({ page }) => {
    await page.goto(`/groupHomePage?id=${E2E_COLOURED_GROUP_ID}`);
    await assertTheme(page, 'dark');
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible({ timeout: 15_000 });

    for (const control of headerControls(page)) {
      await expect(control.locator).toBeVisible({ timeout: 15_000 });
      const m = await ratioAgainstGround(control.locator, `Navy header dark — ${control.label} (Req 9)`);
      expectRatio(`Navy header dark — ${control.label} (Req 9)`, m, AA_TEXT);
    }
    const titleRatio = await ratioAgainstGround(page.getByRole('heading', { level: 1 }), 'Navy header dark — title (Req 9)');
    expectRatio('Navy header dark — title (Req 9)', titleRatio, AA_TEXT);

    // Plan 11's dark dim, and the reason it is `dark:bg-[rgb(0_0_0/0.15)]` rather than the
    // `dark:bg-black/15` shorthand: the slash form on a theme colour compiles to
    // `color-mix(in oklab, ...)`, which Chromium serialises as `color(srgb ...)`/`oklab(...)`.
    // The probe normalises either through a canvas round-trip, so this assertion holds for
    // whichever form ships — but the bracketed value is what the shipped code chose.
    const dim = (await probeElement(groupHeaderDim(page), ['background-color'])).computed['background-color'];
    expect(
      dim.alpha,
      `Req 9 (dark, Navy): the header dim measured alpha ${dim.alpha} (raw ${JSON.stringify(dim.raw)}), ` +
        `expected ~0.15. This is the DARK-mode dim, distinct from the light-mode alpha-0 assertion.`
    ).toBeGreaterThan(0.1);
    expect(dim.alpha as number).toBeLessThan(0.2);

    /*
     * DECISION Phase 88.3-cr (CR-12, code-adversarial-review 2026-08-27):
     * the dark arm's 10% WASH and its BLUR are measured HERE, in rendered pixels,
     * chosen OVER leaving them pinned only as class strings.
     *
     * Req 9's dark "rendered-equivalent" acceptance names four properties — wash,
     * ring, blur, dim. Three of the four were already rendered-pinned by this test
     * (the control ratios above cover the ring's effect on legibility, the block
     * above covers the dim). `dark:bg-white/10` and `dark:backdrop-blur-xs` were
     * covered ONLY by `groupColourRendering.test.ts` tests 15/16, which are SOURCE
     * SCANS: they prove the class is written, not that it survives the cascade,
     * the `darkArm` guard, or a Tailwind compile. That is exactly the gap Gate C
     * exists to close, and Req 9 read as if it were already closed.
     *
     * Manage Members is the site: it is the only edgeless secondary control, and
     * the only one of the three that takes the wash (see the Req 9(c) amendment —
     * the other two are amber-filled primaries).
     *
     * REJECTED: amending the SPEC acceptance to say "wash/blur pinned at the class
     * layer" instead. That is the cheaper half of the fork and it makes the
     * acceptance honest by lowering it, on the one property pair whose whole point
     * is that the dark arm still looks deliberate.
     *
     * The alpha is asserted as a BAND, not `=== 0.1`: Tailwind 4 compiles
     * `bg-white/10` to `color-mix(in oklab, …)`, Chromium serialises that as
     * `color(srgb …)`, and the probe's canvas round-trip quantises to 1/255. An
     * exact compare would be flaky by construction.
     */
    const manageMembers = headerControls(page)[0];
    await expect(manageMembers.locator).toBeVisible({ timeout: 15_000 });
    const wash = await probeElement(manageMembers.locator, ['background-color', 'backdrop-filter']);
    const washBg = wash.computed['background-color'];
    expect(
      washBg.alpha,
      `Req 9 (dark, Navy): Manage Members' background measured alpha ${washBg.alpha} ` +
        `(raw ${JSON.stringify(washBg.raw)}), expected ~0.10 from \`dark:bg-white/10\`. ` +
        `An alpha of ~0.80 means the LIGHT arm's \`bg-white/80\` is winning and the dark ` +
        `fork is inert; ~0 means the wash is gone entirely and the control has no ground ` +
        `of its own over the tinted header.`
    ).toBeGreaterThan(0.04);
    expect(washBg.alpha as number).toBeLessThan(0.2);
    // `backdrop-filter` is not a colour, so the probe hands it back unnormalised in
    // `raw` — which is what we want: any blur is correct, the absence of one is not.
    const backdrop = wash.computed['backdrop-filter'].raw;
    expect(
      backdrop,
      `Req 9 (dark, Navy): Manage Members' backdrop-filter is ${JSON.stringify(backdrop)}. ` +
        `\`dark:backdrop-blur-xs\` must survive to the computed style — it is the half of ` +
        `the treatment that does visible work over the translucent wash.`
    ).not.toBe('none');
    expect(backdrop).toMatch(/blur\(/);
  });

  test('groupHomePage (PRESET-ONLY group) in dark: the band is the PRESET\'s, not a legacy hex (Req 4, AMENDMENT W)', async ({ page }) => {
    await assertPresetGroundLanded(page, 'dark');
  });

  test('event detail: the status token actually landed on the RSVP count (Req 6, dark)', async ({ page }) => {
    await page.goto(E2E_EVENT_DETAIL_PATH);
    await assertTheme(page, 'dark');
    await assertStatusTextLanded(page, 'dark');
  });

  test('accent variant: the label clears 4.5:1 on its own amber fill in dark too (88.6 W23)', async ({ page }) => {
    await page.goto('/');
    await assertTheme(page, 'dark');
    await assertAccentLabelRatio(page, 'dark');
  });

  // Phase 88.9-01, owner pick A1b (88.9-PICKS-A.json): the dark danger fill. The trigger is
  // src/app/components/DangerZoneDeleteAccount.tsx ("onClick={handleOpen}>"),
  // a steady-state .btn-danger on /userProfile that needs no fixture beyond the signed-in user.
  // Its ground must be its OWN fill (opaqueAt 0), the same shape as the W23 accent probe: if
  // .btn-danger stopped painting, the walk would reach the dark page ground and white on it
  // would read as a pass. Red by design before the token change (white on #ef4444 is 3.76:1).
  test('A1b (88.9): the Danger Zone trigger\'s white label clears 4.5:1 on the dark danger fill', async ({ page }) => {
    await page.goto('/userProfile');
    await assertTheme(page, 'dark');
    const trigger = page.getByRole('button', { name: 'Delete My Account', exact: true });
    await expect(
      trigger,
      'A1b (dark): the Delete My Account trigger is not visible on /userProfile.'
    ).toBeVisible({ timeout: 15_000 });

    const label = 'Danger Zone trigger label on the danger fill (A1b, dark)';
    const m = await ratioAgainstGround(trigger, label);
    expect(
      m.probe.opaqueAt,
      `A1b (dark): the ground walk did not terminate on the button's OWN background ` +
        `(opaqueAt ${m.probe.opaqueAt}) — .btn-danger is not painting a fill, so the ratio ` +
        `below is measured against whatever ancestor happens to be opaque.\n${describeGround(
          'Danger Zone trigger (dark)',
          m.resolution
        )}`
    ).toBe(0);

    expectRatio(label, m, AA_TEXT);
  });

  test('A3d (88.9): the bell panel Accept ring at 375 clears 3:1 and its halo is the card, dark', async ({ page }) => {
    await bellAcceptRing(page, 'dark');
  });

  test('A10c (88.9): the header brand link at 375 wears the house ring on a header halo, dark', async ({ page }) => {
    await brandLinkRing(page, 'dark');
  });

  test('halo (88.9): the house ring halo equals the surface under the control on card, page and elevated grounds, dark', async ({ page }) => {
    // Three navigations in all (one per ground), so the 30 s default timeout holds: the helper
    // self-checks are FOLDED into the step that measures the same control, as hard expects
    // before that step's soft assertions, and the page step runs last so both helper arms are
    // proven before it relies on them.
    await test.step('card ground — the Danger Zone trigger (opaque-fill arm)', async () => {
      await page.goto('/userProfile');
      await assertTheme(page, 'dark');
      // Card ground: src/app/components/DangerZoneDeleteAccount.tsx ("card p-edge-card md:p-edge-wide border border-status-error") hosts the trigger.
      const trigger = page.getByRole('button', { name: 'Delete My Account', exact: true });
      await expect(trigger, 'halo card (dark): the Delete My Account trigger is not visible.').toBeVisible({ timeout: 15_000 });
      const label = 'halo on the CARD ground — Danger Zone trigger (dark)';
      const m = await focusRingMeasurement(page, trigger, label);
      // Self-check, opaque-fill arm: the walk stops on the button's own fill, so the surface must
      // come from the parent and differ visibly from that fill. (AMENDED Phase 89.6-14: the reader
      // reads the surface from the parent by construction, as m.ground, and the fill as m.fill.)
      expect(m.probe.opaqueAt, `halo self-check (card): the trigger does not paint its own fill.`).toBe(0);
      const fillVsSurface = contrastRatio(m.ground, m.fill);
      expect(
        fillVsSurface,
        `halo self-check (card): the surface ${m.ground} is indistinguishable from the button fill ${m.fill}, so the reader may be reading the fill.`
      ).toBeGreaterThan(1.5);
      expect.soft(m.ratio, describeRatio(label, NON_TEXT, m)).toBeGreaterThanOrEqual(NON_TEXT);
      expect.soft(m.bandRatio, describeRing(label, m)).toBeGreaterThanOrEqual(C40_BAND);
    });

    await test.step('elevated ground — the Breadcrumb Home link (transparent arm)', async () => {
      await page.goto(`/groupHomePage?id=${E2E_GROUP_ID}`);
      await assertTheme(page, 'dark');
      const link = page.getByRole('navigation', { name: 'Breadcrumb' }).getByRole('link', { name: 'Home' });
      await expect(link, 'halo elevated (dark): the Breadcrumb Home link is not visible.').toBeVisible({ timeout: 15_000 });
      const label = 'halo on the ELEVATED ground — Breadcrumb Home link (dark)';
      const m = await focusRingMeasurement(page, link, label);
      // Self-check, transparent arm: for a control that paints nothing, the parent's composite is
      // the ground just outside the control.
      expect(m.ground, 'halo self-check (elevated): the parent surface differs from the ground outside the link.').toBe(
        compositeGround(m.probe, 1)
      );
      expect.soft(m.ratio, describeRatio(label, NON_TEXT, m)).toBeGreaterThanOrEqual(NON_TEXT);
      expect.soft(m.bandRatio, describeRing(label, m)).toBeGreaterThanOrEqual(C40_BAND);
    });

    await test.step('page ground — the phone Calendar button', async () => {
      await haloPageGround(page, 'dark');
    });
  });

  test('A4b (88.9): adjacent-month day numbers on the group compact grid are undimmed and clear 4.5:1, dark', async ({ page }) => {
    await adjacentMonthInk(page, 'dark');
  });

  test('A5a (88.9): the week-strip aggregate and the scheduler badge clear 4.5:1 on their wash, dark', async ({ page }) => {
    await washInk(page, 'dark');
  });

  test('A6e + O1b (88.9): the highlighted timezone row shows a 3:1 inset cue and its abbr and current-zone inks clear 4.5:1, dark', async ({ page }) => {
    await timezoneRowCue(page, 'dark');
  });
});

/**
 * Req 6, surface 12 — the RSVP "N Yes" count, in whichever theme the caller set up.
 *
 * WHY THIS SITE AND NOT ANOTHER. src/app/components/RsvpSection.js ("{summary.yes} Yes") renders
 * `<span className="text-content-status-success">{summary.yes} Yes</span>`
 * (the class name is post-plan-09-rename from `text-status-success`) whenever the event has
 * at least one 'yes' RSVP, and backend:Sonnet/scripts/e2e-fixtures.js ("for (const member of [diana, bob]) {") seeds TWO on the fixture
 * event reachable at `E2E_EVENT_DETAIL_PATH`. So it is steady-state reachable without
 * triggering an error or a success side effect first.
 *
 * TWO OTHER CANDIDATES WERE CHECKED AND REJECTED, named so nobody reaches for them later:
 *   - src/app/components/GroupSettings.js ("message={leaveError}") (`{leaveError}`) renders only AFTER an error occurs — not
 *     steady state, so a gate on it would need to provoke a failure to observe a colour;
 *   - src/app/components/ManageMembers.js carried `btn btn-secondary text-content-status-error` (gone since), and
 *     `.btn-secondary { color }` (src/app/globals.css (".btn-secondary {")) is UNLAYERED, so it wins the
 *     cascade over the utility. The class is DEAD there — a ratio measured on it would be
 *     measuring `.btn-secondary`'s colour and reporting it as the status token's.
 *
 * WHY THE RATIO ALONE IS NOT ENOUGH (threat T-88.3-59). This phase renames 134 status
 * sites. The named failure mode is a class that emits NO RULE AT ALL — a typo, or a token
 * `@source` never saw — in which case the element simply INHERITS body colour. Body colour
 * on a card clears 4.5 comfortably, so a ratio-only check would go green while proving the
 * rename did nothing. The colour-INEQUALITY half is what catches it: if the utility landed,
 * this span's computed colour differs from an adjacent plain body-text element's.
 *
 * There is deliberately NO "if no qualifying site exists" exit here. The site is named and
 * confirmed rendered; the assertion is required to exist.
 */
async function assertStatusTextLanded(page: Page, theme: 'light' | 'dark'): Promise<void> {
  // A SPAN, not `getByText`. When the fixture's only responses are 'yes' (which is exactly what
  // backend:Sonnet/scripts/e2e-fixtures.js ("for (const member of [diana, bob]) {") seeds), the count banner's parent <div> has the SAME text content as
  // the span — `getByText` would match both and violate strict mode, and picking the first would
  // silently measure the DIV, whose colour is inherited body text. That is the very failure this
  // assertion exists to catch, so measuring it by accident would be the worst possible outcome.
  const yesCount = page.locator('span').filter({ hasText: /^\s*\d+\s+Yes\s*$/ });
  await expect(
    yesCount,
    `Req 6 (${theme}): the RSVP "N Yes" count is not present at E2E_EVENT_DETAIL_PATH. The fixture ` +
      `seeds two 'yes' RSVPs on this event, so a missing element is a FIXTURE or ROUTE failure, not a ` +
      `contrast failure.`
  ).toBeVisible({ timeout: 15_000 });

  const m = await ratioAgainstGround(yesCount, `RSVP success count (Req 6, ${theme})`);
  expectRatio(`RSVP success count (Req 6, ${theme})`, m, AA_TEXT);

  // The adjacent plain body-text element: the section's own heading, on the same surface.
  const bodyText = page.getByRole('heading', { name: /^(RSVP|Who came)/ });
  await expect(bodyText).toBeVisible({ timeout: 15_000 });
  const bodyProbe = await probeElement(bodyText, ['color']);
  const bodyColor = bodyProbe.computed['color'].css;
  expect(bodyColor, `Req 6 (${theme}): the adjacent body-text colour did not normalise.`).not.toBeNull();

  expect(
    m.fg,
    `Req 6 (${theme}): the status span's computed colour (${m.fg}) is IDENTICAL to adjacent body text ` +
      `(${bodyColor}). It cleared ${AA_TEXT}:1 by INHERITING body colour, which means the ` +
      `text-content-status-success utility emitted no rule. The ratio passing here proves nothing — ` +
      `this is the assertion that catches the 134-site rename shipping a dead class.`
  ).not.toBe(bodyColor);
}

/**
 * Req 7 / 88.6 W23 — the `accent` variant's LABEL-ON-FILL ratio, rendered, in both themes.
 *
 * WHY THIS STEP EXISTS. `.btn-accent` shipped in 88.3-18 and Gate A test 45 pins its DECLARED
 * tokens, but nothing measured the compiled rule in a browser. Phase 88.6-06 then made it a
 * first-class `Button` rung (`variant="accent"` -> `btn-accent`), so every migrating call site
 * now reaches it through the primitive. Expected: `--color-btn-accent-text` (#ffffff) on
 * `--color-btn-accent-bg` (amber-700) = **5.0216:1**, IDENTICAL in light and dark because both
 * properties carry the same value in both theme blocks (src/app/globals.css, light
 * and dark — cited from the `Button.tsx` accent marker, re-derived there 2026-09-15).
 *
 * PLANTED, not driven at a shipped site — and this is the one place in this file that plants.
 * The two shipped `.btn-accent` controls are src/app/components/EventDayModal.js ("onClick={(e) => handleShowGameQR(e, event)}") (inside a day modal that has
 * to be opened from the month grid) and src/app/gameDetail/page.js ("onClick={handleShowGameQR}"), whose render is gated on
 * `userScope === 'group-member'` (src/app/gameDetail/page.js ("{userScope === 'group-member' && isNightNotOver(")) [AMENDED Phase 88.9-65 (X42): and now also on the night not having started] [AMENDED Phase 89.6-28 (X42): gate now isNightNotOver]. Neither is a steady-state element of a page this
 * spec already visits, and the alternative — a new fixture plus a modal-opening journey inside a
 * CONTRAST gate — buys nothing this measurement needs: the quantity under test is a compiled CSS
 * rule, not a layout or a data path. The same reasoning is already on the record one file over,
 * at `touch-targets.spec.ts`'s D-36 block ("MEASURED, not assumed: those steppers are UNREACHABLE
 * in CI ... Driving them would need a new backend fixture").
 *
 * The probe is located BY ROLE AND ACCESSIBLE NAME like every other anchor here — never by its
 * class — and every class it wears is one `src/` already emits (the shipped sites' former
 * string, see below), because `e2e/` is outside the `@source` globs (src/app/globals.css ("@import 'tailwindcss' source(none);"), src/app/globals.css ("@source '../components/")) and a class
 * only this file wears would render unstyled and measure nothing.
 *
 * PHONE PROJECT ONLY, and that is not a gap: this whole spec is file-level skipped to phone at
 * this file ("SPEC Req 11: the rendered contrast pins are a phone-forward gate") under D-07, so a "then at desktop" half would be satisfied by an empty run. Plan
 * 88.6-12's desktop coverage is its `journeys` arm in e2e/touch-targets.spec.ts.
 */
const ACCENT_PROBE_NAME = 'E2E accent contrast probe';

async function assertAccentLabelRatio(page: Page, theme: 'light' | 'dark'): Promise<void> {
  await page.evaluate((name) => {
    const el = document.createElement('button');
    el.type = 'button';
    // The class string src/app/components/EventDayModal.js ("the legacy accent class pair is retired onto the") retired in
    // Phase 88.6-27, minus the layout-only `mt-2`. Every layout token is still emitted: each appears in other src/ files.
    // AMENDED Phase 89.6-14: the ring pair is re-pinned to the shipped Button ring after plan 89.6-13,
    // src/components/ui/Button.tsx ("'focus:outline-hidden focus-visible:focus-ring',"), which Button
    // wears, so both tokens are emitted.
    el.className =
      'btn btn-accent font-semibold text-xs px-3 py-1.5 inline-flex items-center gap-1.5 ' +
      'focus:outline-hidden focus-visible:focus-ring';
    el.textContent = name;
    el.setAttribute('data-e2e-accent-probe', '');
    document.body.appendChild(el);
  }, ACCENT_PROBE_NAME);

  try {
    const probe = page.getByRole('button', { name: ACCENT_PROBE_NAME });
    await expect(
      probe,
      `W23 (${theme}): the planted \`.btn-accent\` probe is not visible. It is appended to <body> ` +
        'directly, so a failure here is the plant itself, not a fixture or a route.'
    ).toBeVisible({ timeout: 15_000 });

    const m = await ratioAgainstGround(probe, `accent variant label on fill (W23, ${theme})`);

    // The ground must be the BUTTON'S OWN amber fill, not something it inherited. `.btn-accent`
    // paints its own background, so `compositeGround` terminates on the button itself — and if
    // the rule ever stops emitting, the walk reaches the page instead and this catches it before
    // the ratio does (white on the page ground would read as a pass in dark).
    expect(
      m.probe.opaqueAt,
      `W23 (${theme}): the ground walk did not terminate on the button's OWN background ` +
        `(opaqueAt ${m.probe.opaqueAt}) — \`.btn-accent\` is not painting a fill, so the ratio ` +
        `below is measured against whatever ancestor happens to be opaque.\n${describeGround(
          `accent probe (${theme})`,
          m.resolution
        )}`
    ).toBe(0);

    expectRatio(`accent variant label on fill (W23, ${theme})`, m, AA_TEXT);
  } finally {
    await page.evaluate(() => {
      document.querySelectorAll('[data-e2e-accent-probe]').forEach((el) => el.remove());
    });
  }
}

/**
 * Surface 11 — UI-SPEC §11 OI-7, the Google sign-in ring on the landing hero, both themes (88.9-33).
 *
 * ITS OWN SESSION, and that is not optional. src/app/components/LandingPage.js ("export default function LandingPage") renders ONLY when the user
 * is logged OUT: src/app/page.js ("return <LandingPage />;") gates the whole component behind a missing user, and every
 * other test in this file runs inside the logged-in storageState baked by the setup project.
 * Overriding storageState to an empty one is the only way to reach it.
 *
 * The composite ground is now DARK-ONLY. In dark the button's own background is a white/20 wash
 * over the purple-950 hero, so the ring's ground is a COMPOSITE that no token holds; compositeGround
 * blends it and Gate A cannot. In light (owner pick O01a) the hero is the card surface and the
 * button sits on the secondary-button tokens, an opaque ground. The ring comes from the hero root's
 * dark-only amber re-point in dark (owner pick B4a) and from the house purple-700 ring in light;
 * the button no longer re-points its own ring. The light arm also reads the hero root's painted
 * ground against the resolved card token, which is how this test proves O01a shipped.
 *
 * AMENDED Phase 88.9-57 (owner N05, 52-X18): the ring is no longer inset on the button's own fill.
 * It sits OUTSIDE the button on a 2px band of the hero surface, the shape Get Started wears, so
 * the composite above is no longer the ring's neighbour. Three reads per theme: the ring's shape
 * (an offset ring, asserted hard), the ring against its band, the band against the surface under
 * the control (equal), and the ring against that surface outside the band.
 * AMENDED Phase 89.6-14 (O-1 B): the band is the fixed inner token, not the hero surface; the band is
 * asserted C40-apart from the ring.
 */
test.describe('Req 11 Gate C — OI-7, the logged-out landing hero (both themes, 88.9-33)', () => {
  test.use({ storageState: { cookies: [], origins: [] } });

  test('OI-7 (88.9-33 O01a + B4a; 88.9-57 52-X18): the Google sign-in ring sits outside the button on the hero band like Get Started and clears 3:1 in both themes, and the light hero is the card surface', async ({ page }) => {
    test.slow();
    await inBothThemes(page, 'OI-7 landing hero Google sign-in (O01a + B4a)', async (theme) => {
      await page.goto('/');
      await assertTheme(page, theme);

      const google = page.getByRole('link', { name: 'Sign in with Google' });
      await expect(
        google,
        'OI-7: the logged-out Google sign-in link is not on the page. If this fails, the storageState ' +
          'override did not take and the session is still logged IN — LandingPage renders only when !user.'
      ).toBeVisible({ timeout: 15_000 });

      if (theme === 'light') {
        // The hero root is the h1's second div ancestor (root, then the centred column); no test hook.
        const heroRoot = page.getByRole('heading', { level: 1 }).locator('xpath=ancestor::div[2]');
        const painted = await probeElement(heroRoot, ['background-color']);
        const tokens = await probeElement(page.locator('html'), ['--color-bg-card']);
        const card = tokens.computed['--color-bg-card'];
        expect(card?.css ?? null, `OI-7 (light): --color-bg-card did not normalise (raw ${JSON.stringify(card?.raw)}) — a probe failure`).not.toBeNull();
        const hero = painted.computed['background-color'];
        expect
          .soft(
            hero?.css ?? null,
            `OI-7 (light, O01a): the hero root paints ${hero?.raw} but the card surface is ${card?.css} — the hero is still the nav surface in light`
          )
          .toBe(card?.css ?? null);
      }

      const label =
        theme === 'light'
          ? 'OI-7 — Google sign-in ring, light (house ring on the hero band, 52-X18)'
          : 'OI-7 — Google sign-in ring, dark (hero-root amber scope B4a, on the hero band, 52-X18)';
      const m = await focusRingMeasurement(page, google, label);
      expect(
        m.ringGroundKind,
        `${label}: the ring is '${m.ringGroundKind}' (ring ${m.fg} on ${m.ground}); it must be an offset ring that ` +
          'sits outside the button on a band of the hero surface, the shape Get Started wears.'
      ).toBe('offset');
      // O-1: one band clears 3:1 on the hero surface outside AND one on the button's own fill.
      expectRatio(label, m, NON_TEXT);
      // The band against the ring: C40-apart (pick O-1 B), not equal to the hero surface.
      expect.soft(m.bandRatio, describeRing(label, m)).toBeGreaterThanOrEqual(C40_BAND);
      // The ring against the surface just outside it: the better band on m.ground; the outer colour
      // alone is logged for the record.
      const outerAlone = contrastRatio(m.outer, m.ground);
      // eslint-disable-next-line no-console -- the measured ratios are recorded from the CI log
      console.log(
        `${label}: outer ${m.outer} vs surface ${m.ground} ${outerAlone?.toFixed(2)}:1 (${outerAlone}); inner ${m.inner}; ` +
          `better band vs surface ${m.groundRatio.toFixed(2)}:1; vs fill ${m.fill} ${m.fillRatio.toFixed(2)}:1; bands ${m.bandRatio.toFixed(2)}:1`
      );
      expect
        .soft(m.groundRatio, `${label}: the better band on the surface outside the ring ${m.ground} is ${m.groundRatio.toFixed(2)}:1, floor ${NON_TEXT}:1. ${describeRing(label, m)}`)
        .toBeGreaterThanOrEqual(NON_TEXT);
    });
  });
});

// =========================================================================================
// Phase 88.9-20 — the round-2 pins (see the section header above the LIGHT describe). Each test
// reads both themes; each RED reason and its greening plan is in the 88.9-20 SUMMARY.
// =========================================================================================
test.describe('Req 11 Gate C — round 2 pins (88.9 R2), both themes per test', () => {
  test('halo (88.9 R2): game page ballot vote toggle and Save note ring band ≥ 3:1, light + dark', async ({ page }) => {
    test.slow();
    await holdWrites(page, { answerGet: (url) => (isBallotRead(url) ? R2_OPEN_BALLOT : undefined) });
    await injectViewerYesRsvp(page);
    await inBothThemes(page, 'game page H (R2-54 vote toggle, R2-62 Save note, page ground)', async (theme) => {
      await page.goto(E2E_EVENT_DETAIL_PATH);
      await assertTheme(page, theme);
      const vote = page.getByRole('button', { name: R2_BALLOT_OPTIONS[0].game_name, exact: true });
      await expect(
        vote,
        `R2-54 (${theme}): the open-ballot answer did not render the vote branch — read BallotSection's render conditions (an open ballot, and a viewer RSVP of yes or maybe)`
      ).toBeVisible({ timeout: 15_000 });
      await offsetRingBand(page, vote, `game page ballot vote toggle ring (R2-54, B1a host ground, ${theme})`);
      const saveNote = page.getByRole('button', { name: 'Save note', exact: true });
      await expect(saveNote, `R2-62 (${theme}): the RSVP Save note control is not visible`).toBeVisible({ timeout: 15_000 });
      await offsetRingBand(page, saveNote, `RSVP Save note ring (R2-62, B1a host ground, ${theme})`);
    });
  });

  test('halo (88.9 R2): Members pending box Approve ring band ≥ 3:1, light + dark', async ({ page }) => {
    test.slow();
    await holdWrites(page, {});
    await patchPendingMember(page, E2E_GROUP_ID);
    await inBothThemes(page, 'Members pending box T (R2-72)', async (theme) => {
      await page.goto(`/groupHomePage?id=${E2E_GROUP_ID}`);
      await assertTheme(page, theme);
      const opener = page.getByRole('button', { name: 'Manage Members' });
      await expect(opener, `R2-72 (${theme}): the Manage Members control is not visible`).toBeVisible({ timeout: 15_000 });
      await opener.click();
      const dialog = page.getByRole('dialog', { name: 'Members' });
      await expect(dialog, `R2-72 (${theme}): the Members dialog did not open`).toBeVisible({ timeout: 15_000 });
      const approve = dialog.getByRole('button', { name: 'Approve', exact: true });
      await expect(
        approve,
        `R2-72 (${theme}): Approve renders only for an admin viewer with a pending row — the CI user is not an admin of E2E_GROUP_ID or the pending clone did not land`
      ).toBeVisible({ timeout: 15_000 });
      // Focus INSIDE the dialog first (round-1 L-5, the bellAcceptRing move above).
      await approve.focus();
      await offsetRingBand(page, approve, `Members pending box Approve ring (R2-72, B3a warning box, ${theme})`);
    });
  });

  test('halo (88.9 R2): home card Invite Member on the coloured group ring band ≥ 3:1, light + dark', async ({ page }) => {
    test.slow();
    await holdWrites(page, {});
    const coloured = await patchColouredGroup(page, {});
    await inBothThemes(page, 'home card G (R2-64)', async (theme) => {
      const listRead = page.waitForResponse(isGroupListRead);
      await page.goto('/');
      await listRead;
      await assertTheme(page, theme);
      const card = colouredCard(page, coloured.name());
      await expect(card, `R2-64 (${theme}): the coloured group's home card is not visible`).toBeVisible({ timeout: 15_000 });
      const invite = card.getByRole('button', { name: /^Invite member to / });
      await expect(invite, `R2-64 (${theme}): the coloured card's Invite Member control is not visible`).toBeVisible();
      await offsetRingBand(page, invite, `home card Invite Member ring on the coloured card (R2-64, B2a card ground, ${theme})`);
    });
  });

  test('halo (88.9 R2): group header Manage Members on the coloured group ring band ≥ 3:1, light + dark', async ({ page }) => {
    test.slow();
    await holdWrites(page, {});
    await inBothThemes(page, 'group header G (R2-66)', async (theme) => {
      await page.goto(`/groupHomePage?id=${E2E_COLOURED_GROUP_ID}`);
      await assertTheme(page, theme);
      const manage = page.getByRole('button', { name: 'Manage Members' });
      await expect(manage, `R2-66 (${theme}): the coloured header's Manage Members control is not visible`).toBeVisible({ timeout: 15_000 });
      await offsetRingBand(page, manage, `group header Manage Members ring on the coloured header (R2-66, B2a header ground, ${theme})`);
    });
  });

  test('halo (88.9 R2): footer About and Report bug ring band ≥ 3:1, light + dark', async ({ page }) => {
    test.slow();
    await holdWrites(page, {});
    await inBothThemes(page, 'footer page (R2-48)', async (theme) => {
      await page.goto('/');
      await assertTheme(page, theme);
      const footer = page.getByRole('contentinfo');
      const about = footer.getByRole('link', { name: 'About', exact: true });
      await expect(about, `R2-48 (${theme}): the footer About link is not visible`).toBeVisible({ timeout: 15_000 });
      await offsetRingBand(page, about, `footer About link ring on the page ground (R2-48, B5a, ${theme})`);
      const report = footer.getByRole('button', { name: 'Report bug or suggest feature' });
      await expect(report, `R2-48 (${theme}): the footer Report bug control is not visible`).toBeVisible();
      await offsetRingBand(page, report, `footer Report bug ring on the page ground (R2-48, B5a, ${theme})`);
    });
  });

  test('halo (88.9 R2): QR dialog corner close ring band ≥ 3:1, light + dark', async ({ page }) => {
    test.slow();
    await holdWrites(page, {});
    await patchQrEventRoutes(page);
    await inBothThemes(page, 'QR dialog corner close (R2-38)', async (theme) => {
      await page.goto(E2E_EVENT_DETAIL_PATH);
      await assertTheme(page, theme);
      const share = page.getByRole('button', { name: 'Share Game QR' });
      await expect(
        share,
        `R2-38 (${theme}): Share Game QR never rendered — it needs the Participants card (the events route patches one custom participant) and a group-member viewer`
      ).toBeVisible({ timeout: 15_000 });
      await share.click();
      const dialog = page.getByRole('dialog', { name: 'Game Night Invite QR' });
      await expect(dialog, `R2-38 (${theme}): the QR dialog did not open`).toBeVisible({ timeout: 15_000 });
      const close = dialog.locator('button[aria-label="Close"]');
      await expect(close, `R2-38 (${theme}): the QR dialog's corner close is not visible`).toBeVisible();
      await close.focus();
      await outsideRing(page, close, `QR dialog corner close fleet ring on the dialog ground (R2-38, B6a, ${theme})`);
    });
  });

  test('halo (88.9 R2): Browse Games steppers ring band ≥ 3:1, light + dark', async ({ page }) => {
    test.slow();
    await holdWrites(page, { answerGet: answerSuggestions });
    await inBothThemes(page, 'Browse Games steppers (R2-30)', async (theme) => {
      const browse = await openBrowseGames(page);
      await assertTheme(page, theme);
      const increase = browse.getByRole('button', { name: 'Increase player count' });
      await expect(increase, `R2-30 (${theme}): the Increase player count stepper is not visible`).toBeVisible();
      await increase.focus();
      await offsetRingBand(page, increase, `Browse Games stepper ring on the elevated ground (R2-30, B7a, ${theme})`);
    });
  });
  test('D12b (88.9): failed-save line ink ≥ 4.5', async ({ page }) => {
    test.slow();
    await holdWrites(page, { answerGet: answerBringReads });
    await injectViewerYesRsvp(page);
    // The forced failure, registered AFTER the hold so it sees the PUT first (the tz-answer
    // ordering above). The PUT is a full replace of the viewer's brings; it never lands.
    await page.route(
      (url) => url.pathname.endsWith('/my-brings'),
      async (route) => {
        if (route.request().method() !== 'PUT') {
          await route.fallback();
          return;
        }
        await route.fulfill({ status: 500, json: { error: 'E2E forced save failure' } });
      }
    );
    await inBothThemes(page, 'D12b failed-save line (R2-16)', async (theme) => {
      await page.goto(E2E_EVENT_DETAIL_PATH);
      await assertTheme(page, theme);
      const heading = page.getByRole('heading', { name: 'Bringing', exact: true });
      await expect(heading, `D12b (${theme}): the Bringing section never rendered — its brings read is answered [] in the browser`).toBeVisible({ timeout: 15_000 });
      const control = heading.locator('xpath=..').getByRole('button', { name: 'Add games', exact: true });
      await expect(control, `D12b (${theme}): no Add games control — it shows only for a viewer whose RSVP reads yes with no brings`).toBeVisible();
      await control.tap();
      const dialog = page.getByRole('dialog', { name: 'Games to Bring', exact: true });
      await expect(dialog, `D12b (${theme}): Add games did not open Games to Bring`).toBeVisible({ timeout: 10_000 });
      const row = dialog.getByRole('checkbox', { name: R2_OWNED_GAME.name, exact: true });
      await expect(row, `D12b (${theme}): the owned game row never rendered`).toBeVisible({ timeout: 10_000 });
      await row.tap();
      await expect(row, `D12b (${theme}): a tap on the game row did not check it`).toHaveAttribute('aria-checked', 'true');
      await dialog.getByRole('button', { name: 'Save', exact: true }).tap();
      const alert = dialog.getByRole('alert');
      await expect(alert, `D12b (${theme}): the failed save never reached the assertive region`).toHaveText(/\S/, { timeout: 15_000 });
      const sentence = ((await alert.textContent()) ?? '').trim();
      const line = dialog
        .getByText(sentence, { exact: true })
        .and(dialog.locator(':not([role]):not([aria-live]):not(.sr-only)'))
        .first();
      await expect(line, 'D12b: no visible failure line carries the announced sentence (R2-16 — the sr-only region alone is what shipped)').toBeVisible();
      const box = await line.boundingBox();
      expect.soft(box?.width ?? 0, `D12b (${theme}): the failure line box is ${box?.width}px wide — not larger than 1x1`).toBeGreaterThan(1);
      expect.soft(box?.height ?? 0, `D12b (${theme}): the failure line box is ${box?.height}px tall — not larger than 1x1`).toBeGreaterThan(1);
      const label = `D12b failed-save line ink on its composited ground (R2-16, ${theme})`;
      const m = await ratioAgainstGround(line, label);
      expect.soft(m.ratio, describeRatio(label, AA_TEXT, m)).toBeGreaterThanOrEqual(AA_TEXT);
      await page.keyboard.press('Escape');
      await expect(dialog, `D12b (${theme}): Escape did not close Games to Bring before the next arm`).toBeHidden();
    });
  });

  test('O20c (88.9): error toast ≥ 4.5 both themes', async ({ page }) => {
    test.slow();
    // DECISION Phase 88.9-20 (O20c OS-light arm): the OS is emulated LIGHT in both arms, chosen OVER
    // matching the OS to each theme — Sonner's theme=system follows the OS, so the app-dark/OS-light
    // arm is the mismatch the round-2 research measured and the one an app-theme fix must close.
    await page.emulateMedia({ colorScheme: 'light' });
    await holdWrites(page, {});
    // The timezone write, answered 500 by a route registered AFTER the hold (the tz-answer reason
    // above): it never lands, and the provider's catch reports the failure.
    // AMENDED Phase 88.9-52 (T1, owner pick Field, 2026-11-17): on the Profile page that failure is
    // no longer a toast. It is the line under the Timezone field
    // (src/app/userProfile/page.js ("DECISION Phase 88.9-52 (T1, owner 2026-11-17, pick Field")), so
    // each arm now reads TWO things: the inline line (its ink, and that no toast carries its words)
    // and then an error toast raised another way, so the O-20 toast ink this test exists for is still
    // measured. The toast's trigger is Save Schedule with no day ticked: a refusal in the browser
    // (src/app/userProfile/page.js ("toast.error('Please select at least one day.');")), chosen OVER a
    // forced failing write (nothing is sent, so nothing can reach the CI database).
    await page.route(
      (url) => /\/users\/[^/]+\/timezone$/.test(url.pathname),
      async (route) => {
        const method = route.request().method();
        if (method === 'GET' || method === 'HEAD') {
          await route.fallback();
          return;
        }
        await route.fulfill({ status: 500, json: { error: 'E2E forced timezone failure' } });
      }
    );
    await inBothThemes(page, 'O20c error toast (O-20)', async (theme) => {
      await page.goto('/userProfile');
      await assertTheme(page, theme);
      const field = page.getByRole('combobox', { name: 'Timezone' });
      await expect(field, `O20c (${theme}): the Timezone field is not visible`).toBeVisible({ timeout: 15_000 });
      const list = page.getByRole('listbox', { name: 'Timezones' });
      const active = list.locator('[role="option"][aria-selected="true"]');
      // The timezoneRowCue fixed-zone selection: constants only, never page text.
      await field.click();
      await field.fill('Los Angeles');
      await expect(list.getByRole('option'), `O20c (${theme}): the fixed query did not filter to one option`).toHaveCount(1);
      await field.press('ArrowDown');
      await expect(active, `O20c (${theme}): ArrowDown did not activate the filtered option`).toHaveCount(1);
      await field.press('Enter');
      // AMENDED Phase 88.9-68 (X33b / Q8): the provider's failed-save toast now reads the shared
      // error register (the house error form), so a 500 shows the register's server-error line; the
      // sentence Failed to save your timezone is kept only for a failure with no known cause. This
      // test measures the toast's ink, so it follows the words the forced 500 now raises.
      // AMENDED Phase 88.9-52 (T1, owner ruling A, 2026-11-16; FE commit 261b086): a failure on our
      // side (this forced 500) now raises the timezone sentence too, in place of the register's
      // server-error line, so the filter reads Failed to save your timezone. The words are set at
      // src/app/components/TimezoneProvider.js ("const TIMEZONE_SAVE_FAILED =").
      // AMENDED Phase 88.9-52 (T1, owner pick Field): the sentence shows under the field, as an alert,
      // and no toast carries it.
      // AMENDED Phase 89.6-47 (D58, wording): the line sits ABOVE the field since plan 89.6-27
      // (src/app/userProfile/page.js ("AMENDED Phase 89.6-27 (O-9d): the failure line now sits above the field.")),
      // so the two messages below say above; the assertions are unchanged.
      const failedLine = page.getByTestId('timezone-save-error');
      await expect(failedLine, `T1 (${theme}): the failed timezone save showed no line above the Timezone field`).toBeVisible({ timeout: 15_000 });
      await expect(failedLine, `T1 (${theme}): the line above the Timezone field does not read the timezone sentence`).toHaveText('Failed to save your timezone — please try again.');
      await expect(failedLine, `T1 (${theme}): the failed-save line is not an alert`).toHaveAttribute('role', 'alert');
      await expect(
        page.locator('[data-sonner-toast]').filter({ hasText: 'Failed to save your timezone' }),
        `T1 (${theme}): the failed timezone save still raised a toast beside its inline line`,
      ).toHaveCount(0);
      const lineLabel = `T1 failed timezone save line ink (${theme})`;
      const lineInk = await ratioAgainstGround(failedLine, lineLabel);
      expect.soft(lineInk.ratio, describeRatio(lineLabel, AA_TEXT, lineInk)).toBeGreaterThanOrEqual(AA_TEXT);
      // The O-20 toast: Save Schedule with no day ticked is refused in the browser with an error toast.
      await page.getByRole('button', { name: '+ Add Schedule' }).click();
      await page.getByRole('button', { name: 'Save Schedule' }).click();
      const toast = page.locator('[data-sonner-toast][data-type="error"]').filter({ hasText: 'Please select at least one day.' });
      await expect(toast, `O20c (${theme}): Save Schedule with no day ticked raised no error toast`).toBeVisible({ timeout: 15_000 });
      const title = toast.locator('[data-title]');
      const label = `O20c error toast title ink (${theme}, OS light)`;
      const m = await ratioAgainstGround(title, label);
      expect.soft(m.ratio, describeRatio(label, AA_TEXT, m)).toBeGreaterThanOrEqual(AA_TEXT);
      const painted = await probeElement(toast, ['background-color', 'color']);
      const tokens = await probeElement(page.locator('html'), ['--color-status-error-subtle', '--color-status-error-text']);
      const subtle = tokens.computed['--color-status-error-subtle'];
      const ink = tokens.computed['--color-status-error-text'];
      expect(subtle?.css ?? null, `O20c (${theme}): --color-status-error-subtle did not normalise (raw ${JSON.stringify(subtle?.raw)}) — a probe failure`).not.toBeNull();
      expect(ink?.css ?? null, `O20c (${theme}): --color-status-error-text did not normalise (raw ${JSON.stringify(ink?.raw)}) — a probe failure`).not.toBeNull();
      const message = `the error toast does not paint the app's status-error tokens in ${theme}`;
      expect
        .soft(painted.computed['background-color']?.css ?? null, `O20c: ${message} (background ${painted.computed['background-color']?.raw} vs --color-status-error-subtle ${subtle?.css})`)
        .toBe(subtle?.css ?? null);
      expect
        .soft(painted.computed['color']?.css ?? null, `O20c: ${message} (color ${painted.computed['color']?.raw} vs --color-status-error-text ${ink?.css})`)
        .toBe(ink?.css ?? null);
    });
  });

  // AMENDED Phase 88.9-60 (X6, owner F1, 2026-11-11): this pin used to REQUIRE the photo outline on a
  // picture that fails to load (pick O02d1); a failed picture now shows the no-picture title, so the
  // pin compares it with the same group read with no picture. The loaded-photo outline is pinned by
  // the X7 test of the same plan.
  test('A7 #207 / X6 (88.9): a failed group picture shows the no-picture title on header and card, ink ≥ 4.5', async ({ page }) => {
    test.slow();
    await holdWrites(page, {});
    // One mutable options object: the route reads imageUrl per response, so the same route serves
    // the no-picture reference read and then the failed-picture read.
    const picture: { imageUrl?: string } = {};
    const coloured = await patchColouredGroup(page, picture);
    let photoRequests = 0;
    await page.route('https://e2e-r2-207.invalid/**', async (route) => {
      photoRequests += 1;
      await route.fulfill({ status: 404, body: '' });
    });
    const isGroupDetailRead = (r: { url(): string; request(): { method(): string } }): boolean =>
      r.request().method() === 'GET' && new URL(r.url()).pathname.endsWith(`/groups/${E2E_COLOURED_GROUP_ID}`);
    const headerTitle = page.getByRole('heading', { level: 1 });

    await inBothThemes(page, 'A7 #207 / X6 failed-picture title', async (theme) => {
      const openHeader = async (): Promise<void> => {
        const detailRead = page.waitForResponse(isGroupDetailRead);
        await page.goto(`/groupHomePage?id=${E2E_COLOURED_GROUP_ID}`);
        await detailRead;
        await assertTheme(page, theme);
        await expect(headerTitle, `A7 #207 / X6 (${theme}): the group header title never showed the group's name`).toContainText(coloured.name(), { timeout: 15_000 });
      };
      const openCard = async (): Promise<Locator> => {
        const listRead = page.waitForResponse(isGroupListRead);
        await page.goto('/');
        await listRead;
        await assertTheme(page, theme);
        const name = coloured.name();
        const title = colouredCard(page, name).getByRole('heading', { name, exact: true });
        await expect(title, `A7 #207 / X6 (${theme}): the coloured group's home card title is not visible`).toBeVisible({ timeout: 15_000 });
        return title;
      };

      // The reference: this group with NO picture.
      picture.imageUrl = undefined;
      await openHeader();
      const headerReference = await titleTreatment(headerTitle);
      const cardReference = await titleTreatment(await openCard());

      // The same group with a picture that fails to load.
      picture.imageUrl = R2_FAILED_IMAGE_URL;
      const requestsBefore = photoRequests;
      await openHeader();
      await noPictureTitle(headerTitle, headerReference, `A7 #207 / X6 group header title (${theme})`, theme);
      await noPictureTitle(await openCard(), cardReference, `A7 #207 / X6 home card title (${theme})`, theme);
      expect(
        photoRequests,
        `A7 #207 / X6 (${theme}): the dead picture was never requested, so its failure was never under test`
      ).toBeGreaterThan(requestsBefore);
    });
  });

  // X7 (88.9-60, owner T11): the loaded-photo half of the pair A7 above names. The picture is the
  // seed photo served by this app, so it really loads (a picture that fails takes the no-picture
  // arm since X6); each word-carrying element is read for the whole photo set in both themes.
  test('X7 (88.9): a loaded photo\'s header title, stats line, card title and Last Game row wear the 2px bold outline with 0.03em spacing, both themes', async ({ page, baseURL }) => {
    test.slow();
    await holdWrites(page, {});
    const photoUrl = new URL('/seed/photo-club-table.jpg', baseURL ?? 'http://localhost:3000').href;
    const coloured = await patchColouredGroup(page, { imageUrl: photoUrl });
    const isGroupDetailRead = (r: { url(): string; request(): { method(): string } }): boolean =>
      r.request().method() === 'GET' && new URL(r.url()).pathname.endsWith(`/groups/${E2E_COLOURED_GROUP_ID}`);
    const headerTitle = page.getByRole('heading', { level: 1 });

    await inBothThemes(page, 'X7 photo text set', async (theme) => {
      const detailRead = page.waitForResponse(isGroupDetailRead);
      await page.goto(`/groupHomePage?id=${E2E_COLOURED_GROUP_ID}`);
      await detailRead;
      await assertTheme(page, theme);
      await expect(headerTitle, `X7 (${theme}): the group header title never showed the group's name`).toContainText(coloured.name(), { timeout: 15_000 });
      await photoGroundLoaded(page, groupHeader(page), photoUrl, `X7 group header (${theme})`);
      await photoTextSet(headerTitle, `X7 group header title (${theme})`);
      await photoTextSet(headerTitle.locator('xpath=following-sibling::p[1]'), `X7 group header stats line (${theme})`);

      const listRead = page.waitForResponse(isGroupListRead);
      await page.goto('/');
      await listRead;
      await assertTheme(page, theme);
      const name = coloured.name();
      const card = colouredCard(page, name);
      await photoGroundLoaded(page, card, photoUrl, `X7 home card (${theme})`);
      await photoTextSet(card.getByRole('heading', { name, exact: true }), `X7 home card title (${theme})`);
      // The row itself, not its label: the label is a strong (bolder than its 700 parent), so the
      // row's own weight is read on the row div.
      await photoTextSet(
        card.getByText('Last Game:', { exact: true }).locator('xpath=ancestor::div[1]'),
        `X7 home card Last Game row (${theme})`
      );
    });
  });

  // O-19 (88.9-50): the accent Share Game QR ring was never measured; this is its Gate C read on
  // the event view at 375, both themes. Ring vs halo, then ring vs the ground outside the halo,
  // each >= 3.00 on the unrounded value; a read under 3:1 is an owner floor pick, never a lowered
  // assertion. The ratios are printed for the record; messages carry colours and ratios only.
  test('O-19 (88.9): accent ring on gameDetail CTA ≥ 3:1', async ({ page }) => {
    test.slow();
    await holdWrites(page, {});
    await patchQrEventRoutes(page);
    await inBothThemes(page, 'O-19 gameDetail Share Game QR ring', async (theme) => {
      await page.goto(E2E_EVENT_DETAIL_PATH);
      await assertTheme(page, theme);
      const share = page.getByRole('button', { name: 'Share Game QR', exact: true });
      await expect(
        share,
        `O-19 (${theme}): Share Game QR never rendered — it needs the Participants card (the events route patches one custom participant) and a group-member viewer`
      ).toBeVisible({ timeout: 15_000 });
      await accentRingReads(page, share, `O-19 gameDetail Share Game QR ring on the card (${theme})`, theme);
    });
  });
});

test.describe('Req 11 Gate C — round 2, the logged-out landing hero (88.9 R2)', () => {
  test.use({ storageState: { cookies: [], origins: [] } });

  test('halo (88.9 R2): landing hero Get Started ring band ≥ 3:1, light + dark', async ({ page }) => {
    test.slow();
    await holdWrites(page, {});
    await inBothThemes(page, 'landing hero (R2-71)', async (theme) => {
      await page.goto('/');
      await assertTheme(page, theme);
      const getStarted = page.getByRole('link', { name: 'Get Started', exact: true });
      await expect(
        getStarted,
        `R2-71 (${theme}): Get Started is not on the page — the storageState override did not take and the session is still logged IN (LandingPage renders only when signed out)`
      ).toBeVisible({ timeout: 15_000 });
      await offsetRingBand(
        page,
        getStarted,
        theme === 'light'
          ? 'landing hero Get Started ring (R2-71, light: card halo + purple-700 ring per O01a / B4a)'
          : 'landing hero Get Started ring (R2-71, dark: nav halo + amber ring per B4a)'
      );
    });
  });
});

// =========================================================================================
// Phase 89.6-09 — SPEC R7: the two dark control edges the owner ruled on (pick O-3 = U1 + E1,
// 2026-11-22: "So I'll follow recommendation to make it follow the rule."). Each test reads both
// themes (inBothThemes) and is shown red before its token moves; the token-layer twins are in
// src/app/tokenContrast.test.ts, titled with the same id.
//
// WRITE GUARD. sweepWriteGuard (e2e/support/largeTextSurfaces/index.ts) is the phase's one guard
// and is registered before the first navigation: every non-GET on every URL is held (the backend
// and the BFF proxy alike), the self read goes on without its timezone parameter, and a GET that
// writes is held and named. No test here presses a control that writes, and none turns route
// interception off (a held request is released when interception is disabled).
// Failure messages print colours and ratios only, never a fixture value.
// =========================================================================================

/** One edge read: the colour of a border longhand against the element's own fill, unrounded. */
function edgeMessage(label: string, m: Measurement): string {
  return `${label}: edge ${m.fg} on ${m.ground} measures ${m.ratio.toFixed(4)}:1, floor ${NON_TEXT}:1.\n${describeRatio(label, NON_TEXT, m)}`;
}

test.describe('Req 11 Gate C — 89.6 R7 edges, both themes per test', () => {
  let hold: SweepHold | undefined;

  test.afterEach(() => {
    // A project this spec does not run in still runs afterEach with the hold unset.
    expectNoApiWrites(hold);
    const writeGets = hold?.writeGets ?? [];
    expect(writeGets, `a GET that writes was sent ${writeGets.length} time(s): ${writeGets.join(', ')}`).toEqual([]);
    hold = undefined;
  });

  test('89.6 R7 E1: the participant list input edges clear 3:1 on their fill and on the list box, both themes', async ({ page }) => {
    test.slow();
    hold = await sweepWriteGuard(page, {});
    await inBothThemes(page, 'E1 participant list input edges', async (theme) => {
      await page.goto(`/groupHomePage?id=${E2E_GROUP_ID}`);
      await assertTheme(page, theme);
      await expect(
        page.getByRole('button', { name: 'Create Event', exact: true }),
        `E1 (${theme}): the group page's Create Event control is not visible`
      ).toBeVisible({ timeout: 15_000 });
      await openCreateEventDialog(page);
      // THE REACH. The Participants group is in the dialog as soon as it opens (no game or date is
      // needed first) and is filled with the group's members, so each row is a read-only name box,
      // a Score input and a Faction input.
      const list = page.getByRole('dialog').getByRole('group', { name: /^Participants/ });
      await expect(list, `E1 (${theme}): the dialog's Participants group is not visible`).toBeVisible({ timeout: 15_000 });
      await settleAnimations(page.getByRole('dialog'));

      // Every box in the list that draws the input edge. The class is READ to pick the boxes; no
      // locator selects by it (this file's selector policy): each one is addressed by its position.
      const boxes = list.locator('*');
      const edges = await boxes.evaluateAll((els) =>
        els.flatMap((el, index) =>
          el.classList.contains('border-input')
            ? [{ index, tag: el.tagName.toLowerCase(), typesIn: el.matches('input:not([disabled]), select:not([disabled]), textarea:not([disabled])') }]
            : []
        )
      );
      // Non-vacuity: a list with no input edge in it measures nothing.
      expect(edges.length, `E1 (${theme}): no box in the participant list draws the input edge (0 found)`).toBeGreaterThanOrEqual(1);

      for (const [n, edge] of edges.entries()) {
        const box = boxes.nth(edge.index);
        const label = `E1 (${theme}) participant list edge ${n + 1} of ${edges.length} <${edge.tag}>`;
        const own = await ratioAgainstGround(box, `${label} on its own fill`, 'border-top-color');
        expect.soft(own.ratio, edgeMessage(`${label} on its own fill`, own)).toBeGreaterThanOrEqual(NON_TEXT);
        // The list box around it: the ground from the parent rung up. The box's own fill is
        // opaque, so the walk above stops AT the box; a second walk starts from its parent.
        const around = compositeGround(await probeElement(box.locator('xpath=..'), []));
        if (around === null) throw new Error(`${label}: the walk above the box never reached an opaque ground`);
        const onList = contrastRatio(own.fg, around);
        if (onList === null) throw new Error(`${label}: could not compute the edge ${own.fg} against the list box ground ${around}`);
        expect
          .soft(onList, `${label} on the list box: edge ${own.fg} on ${around} measures ${onList.toFixed(4)}:1, floor ${NON_TEXT}:1`)
          .toBeGreaterThanOrEqual(NON_TEXT);
      }

      // The focused edge. The first box of the list a person can type in is reached BY KEYBOARD:
      // focus is put on it, moved back one stop, then Tab brings it back, so the arrival is a
      // keyboard one and the focus-visible arm applies. The shared control class draws the focused
      // edge with a class of its own, so the resting read above does not cover it.
      const firstTypeIn = edges.find((edge) => edge.typesIn);
      expect(firstTypeIn, `E1 (${theme}): no box in the participant list can be typed in, so no focused edge was read`).toBeDefined();
      if (firstTypeIn) {
        const box = boxes.nth(firstTypeIn.index);
        await box.focus();
        await page.keyboard.press('Shift+Tab');
        await expect(box, `E1 (${theme}): Shift+Tab did not move focus off the box`).not.toBeFocused();
        await page.keyboard.press('Tab');
        await expect(box, `E1 (${theme}): Tab did not bring focus back to the box`).toBeFocused();
        expect(
          await box.evaluate((el) => el.matches(':focus-visible')),
          `E1 (${theme}): the focused box does not match focus-visible, so its focused edge is not drawn`
        ).toBe(true);
        await settleAnimations(box);
        const label = `E1 (${theme}) participant list first type-in box <${firstTypeIn.tag}>, focused`;
        const focused = await ratioAgainstGround(box, label, 'border-top-color');
        expect.soft(focused.ratio, edgeMessage(label, focused)).toBeGreaterThanOrEqual(NON_TEXT);
      }
    });
  });

  test('89.6 R7 U1: the selected Friends tab underline clears 3:1 at rest and when focused, both themes', async ({ page }) => {
    test.slow();
    hold = await sweepWriteGuard(page, {});
    await inBothThemes(page, 'U1 Friends selected tab underline', async (theme) => {
      await page.goto('/friends');
      await assertTheme(page, theme);
      // The selected tab is the strip button that says so (aria-current), whichever tab that is.
      const tab = page.getByRole('main').locator('button[aria-current="true"]');
      await expect(tab, `U1 (${theme}): the Friends page shows no selected tab`).toBeVisible({ timeout: 15_000 });
      await settleAnimations(tab);

      // AT REST: the 2px bottom border against the ground the tab sits on. The muted fill is read
      // beside it (a token value, never a literal): in dark the line's colour measures under 3:1
      // on that fill, so the line must not be sitting on it.
      const restLabel = `U1 (${theme}) selected tab underline at rest`;
      const rest = await ratioAgainstGround(tab, restLabel, 'border-bottom-color');
      expect.soft(rest.ratio, edgeMessage(restLabel, rest)).toBeGreaterThanOrEqual(NON_TEXT);
      const mutedFill = (await probeElement(tab, ['--color-bg-muted'])).computed['--color-bg-muted'].css;
      if (mutedFill === null) throw new Error(`U1 (${theme}): the muted fill token did not resolve to a colour on the tab`);
      expect(
        rest.ground,
        `U1 (${theme}): the selected tab sits on ${rest.ground}, which is the muted fill ${mutedFill}; the tab-indicator colour is not declared for that ground`
      ).not.toBe(mutedFill);

      // FOCUSED: reached by keyboard (focus is put on the tab, moved back one stop, then Tab brings
      // it back), so focus-visible applies and the underline is the inset band in the box-shadow.
      await tab.focus();
      await page.keyboard.press('Shift+Tab');
      await expect(tab, `U1 (${theme}): Shift+Tab did not move focus off the selected tab`).not.toBeFocused();
      await page.keyboard.press('Tab');
      await expect(tab, `U1 (${theme}): Tab did not bring focus back to the selected tab`).toBeFocused();
      expect(
        await tab.evaluate((el) => el.matches(':focus-visible')),
        `U1 (${theme}): the focused tab does not match focus-visible, so its band is not drawn`
      ).toBe(true);
      await settleAnimations(tab);
      // AMENDED Phase 89.6-14 (U1 focused): the focused tab wears the inset ring now
      // (focus-visible:focus-ring-inset), so its box-shadow list holds THREE inset layers: the
      // underline band, the ring's outer band and its inner band. Each is picked by its shape (the
      // inset keyword and its lengths), never by its place in the list.
      const read = await probeElement(tab, ['box-shadow', 'outline-style', 'outline-width', 'outline-offset', 'outline-color']);
      const shadow = read.computed['box-shadow'].raw;
      const layers = read.shadowLayers ?? [];
      const shaped = (y: number, spread: number): number =>
        layers.findIndex(
          (l) => l.inset && l.lengths.length === 4 && l.lengths[0] === 0 && l.lengths[1] === y && l.lengths[2] === 0 && l.lengths[3] === spread
        );
      const pair = (await probeElement(page.locator('html'), ['--focus-ring-outer', '--focus-ring-inner'])).computed;
      const ringOuter = pair['--focus-ring-outer']?.css;
      const ringInner = pair['--focus-ring-inner']?.css;
      if (!ringOuter || !ringInner) throw new Error(`U1 (${theme}): the ring pair did not resolve on html (${pair['--focus-ring-outer']?.raw} / ${pair['--focus-ring-inner']?.raw})`);
      const bandAt = shaped(-2, 0);
      const outerAt = shaped(0, 2);
      const innerAt = shaped(0, 4);
      const { pixel, x: px, y: py } = await sampleBottomCentrePixel(page, tab, `U1 (${theme}) focused tab`);
      await expect(tab, `U1 (${theme}): scrolling the tab into view moved focus`).toBeFocused();
      const why = (what: string): string =>
        `U1 (${theme}; the test runs light then dark): ${what}. box-shadow ${shadow}; pixel at (${px}, ${py}) rgb(${pixel.join(', ')})`;
      // (i) the underline band: inset 0 -2px 0 0, the resting underline's colour, clearing 3:1.
      expect(bandAt, why('no inset 0 -2px 0 0 underline band in the focused tab')).toBeGreaterThanOrEqual(0);
      const band = layers[bandAt]?.colour.css;
      if (!band) throw new Error(why('the underline band colour did not normalise. A probe failure, not a contrast failure'));
      const bandRatio = contrastRatio(band, rest.ground);
      if (bandRatio === null) throw new Error(`U1 (${theme}): could not compute the band ${band} against the ground ${rest.ground}`);
      expect
        .soft(bandRatio, `U1 (${theme}) selected tab underline band, focused: band ${band} on ${rest.ground} measures ${bandRatio.toFixed(4)}:1, floor ${NON_TEXT}:1`)
        .toBeGreaterThanOrEqual(NON_TEXT);
      // One indicator colour: the band is the resting underline's colour.
      expect(
        parseHex(band)?.join(','),
        why(`the focused band ${band} is not the resting underline's colour ${rest.fg}`)
      ).toBe(parseHex(rest.fg)?.join(','));
      // (ii) the ring's two inset layers, in the page pair, both listed after the band.
      expect(outerAt, why('no inset 0 0 0 2px layer (the ring outer band)')).toBeGreaterThanOrEqual(0);
      expect(innerAt, why('no inset 0 0 0 4px layer (the ring inner band)')).toBeGreaterThanOrEqual(0);
      expect(layers[outerAt]?.colour.css, why(`the outer band is not --focus-ring-outer ${ringOuter}`)).toBe(ringOuter);
      expect(layers[innerAt]?.colour.css, why(`the inner band is not --focus-ring-inner ${ringInner}`)).toBe(ringInner);
      expect(bandAt, why('the underline band is not listed before the outer band, so the ring paints over it')).toBeLessThan(outerAt);
      expect(bandAt, why('the underline band is not listed before the inner band, so the ring paints over it')).toBeLessThan(innerAt);
      // (iii) the outline is transparent: solid, 2px, at -2, alpha 0 (it shows only in forced colours).
      expect(read.computed['outline-style'].raw, why('the outline is not solid')).toBe('solid');
      expect(read.computed['outline-width'].raw, why('the outline is not 2px')).toBe('2px');
      expect(read.computed['outline-offset'].raw, why('the outline is not at -2px')).toBe('-2px');
      expect(read.computed['outline-color'].alpha, why(`the outline colour ${read.computed['outline-color'].raw} is not transparent, so it paints over the underline`)).toBe(0);
      // (iv) the painted pixel 1px above the bottom edge, at the centre, is the band colour.
      const want = parseHex(band);
      if (!want) throw new Error(why('the band colour did not parse'));
      expect(
        pixel.every((v, i) => Math.abs(v - want[i]) <= 2),
        why(`the painted pixel is not the band colour ${band} within 2 per channel: the ring hides the selected cue`)
      ).toBe(true);
    });
  });
});
