import { test, expect, type Locator, type Page } from '@playwright/test';
import { focusByKeyboard } from './support/contrast';
import { expectNoApiWrites, settleAnimations } from './support/inFlight';
import { ALL_ROWS, sweepWriteGuard } from './support/largeTextSurfaces/index';

// Phase 89.6-46 (D7, plan 89.6-14's found-new): the outline at the INSTANT keyboard focus lands.
//
// The ring reader (e2e/support/contrast.ts) waits for a control's transitions to settle before it
// reads, so it sees only the settled ring. A control that transitions its colours
// (transition-colors animates outline-color) used to start its outline from the resting
// currentColor: an inset-ring control painted a solid outline in its text colour at the instant of
// focus and faded it out over the next 150 to 200ms, and an outset-ring control started its outer
// ring in the text colour. These reads take the outline in the focus event itself, before any
// frame, so a transition that starts from anything but the settled ring fails here.
//
// Both mounts are on the Friends page (R04): its tab strip (the inset ring, the shape plan 89.6-14
// measured) and a footer link (the outset ring). The sweep's write guard is registered before the
// first navigation, as on every census and sweep page.

const FRIENDS = ALL_ROWS.find((row) => row.id === 'R04');

interface OutlineRead {
  atFocus: string;
  settled: string;
  focusVisible: boolean;
}

async function outlineAtFocus(page: Page, control: Locator): Promise<OutlineRead> {
  await control.evaluate((el) => {
    const store = window as unknown as { outlineAtFocus?: string };
    delete store.outlineAtFocus;
    el.addEventListener(
      'focus',
      () => {
        const cs = getComputedStyle(el);
        store.outlineAtFocus = `${cs.outlineStyle} ${cs.outlineColor}`;
      },
      { once: true },
    );
  });
  await focusByKeyboard(page, control);
  const atFocus = await page.evaluate(() => (window as unknown as { outlineAtFocus?: string }).outlineAtFocus ?? 'no focus event');
  await settleAnimations(control);
  const settled = await control.evaluate((el) => {
    const cs = getComputedStyle(el);
    return `${cs.outlineStyle} ${cs.outlineColor}`;
  });
  const focusVisible = await control.evaluate((el) => el.matches(':focus-visible'));
  return { atFocus, settled, focusVisible };
}

/** The alpha of the colour in an "<style> <colour>" read: rgb() is 1, rgba() its fourth channel. */
function alphaOf(read: string): number {
  const rgba = read.match(/rgba\(\s*[\d.]+,\s*[\d.]+,\s*[\d.]+,\s*([\d.]+)\s*\)/);
  if (rgba) return Number(rgba[1]);
  if (/rgb\(/.test(read)) return 1;
  throw new Error(`not an rgb() or rgba() colour: ${read}`);
}

test.describe('89.6-46 (D7) the outline at the instant of focus', () => {
  test('the inset ring (Friends tab) paints no outline at the instant of focus: nothing fades out', async ({ page }) => {
    if (!FRIENDS?.reach) throw new Error('the R04 surface row has no reach');
    const hold = await sweepWriteGuard(page, FRIENDS);
    const { root } = await FRIENDS.reach(page);
    const tab = root.locator('button.focus-visible\\:focus-ring-inset').first();
    await expect(tab).toBeVisible();
    const read = await outlineAtFocus(page, tab);
    expect(read.focusVisible, 'the Friends tab did not take a keyboard focus').toBe(true);
    expect(alphaOf(read.atFocus), `the Friends tab's outline at the instant of focus is ${read.atFocus}, settled ${read.settled}`).toBe(0);
    expect(read.atFocus, 'the outline at the instant of focus is not the settled ring').toBe(read.settled);
    expectNoApiWrites(hold);
  });

  test('the outset ring (footer link) starts at its own colour at the instant of focus: nothing fades in from the text colour', async ({ page }) => {
    if (!FRIENDS?.reach) throw new Error('the R04 surface row has no reach');
    const hold = await sweepWriteGuard(page, FRIENDS);
    await FRIENDS.reach(page);
    const link = page.locator('footer a.focus-visible\\:focus-ring').first();
    await expect(link).toBeVisible();
    const read = await outlineAtFocus(page, link);
    expect(read.focusVisible, 'the footer link did not take a keyboard focus').toBe(true);
    expect(alphaOf(read.settled), `the settled outset ring is not opaque: ${read.settled}`).toBe(1);
    expect(read.atFocus, `the footer link's outline at the instant of focus is ${read.atFocus}, settled ${read.settled}`).toBe(read.settled);
    expectNoApiWrites(hold);
  });
});
