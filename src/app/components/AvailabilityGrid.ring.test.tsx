// Plan 89.6-46 (batch 6): every check-in grid cell (the shared WriteCell, its classes passed by this
// container) draws the inset house ring with a rounded corner while focused, read off the source. The ring
// census (e2e/ring-census.spec.ts, R03 and R03-grid) measures it in the browser.
import { readFileSync } from 'node:fs';
import { resolve as resolvePath } from 'node:path';
import { describe, expect, it } from 'vitest';
import { expectFocusRingInset } from '@/test-utils/focusRingAssert';
import { revealDayCheckbox } from './AvailabilityGrid';

const src = readFileSync(resolvePath(__dirname, 'AvailabilityGrid.js'), 'utf8');

const constant = (name: string): string[] => {
  const at = src.indexOf(`const ${name} =`);
  expect(at, name).toBeGreaterThan(-1);
  const open = src.indexOf("'", at);
  return src.slice(open + 1, src.indexOf("'", open + 1)).split(/\s+/).filter(Boolean);
};

describe('AvailabilityGrid rings (89.6-46)', () => {
  it('every write cell draws the inset house ring, rounded while focused, in each of its three states (89.6-46 ring pin)', () => {
    const ring = constant('CELL_RING_CLASS');
    expectFocusRingInset(ring, 'a write cell');
    for (const token of ['focus:outline-hidden', 'focus-visible:rounded-sm']) expect(ring, 'a write cell').toContain(token);
    // writeCellClass hands the ring to every branch: empty, Preferred, If Need Be and disabled.
    const body = src.slice(src.indexOf('function writeCellClass('), src.indexOf('\n}\n', src.indexOf('function writeCellClass(')));
    const returns = body.match(/return [^;]+;/g) ?? [];
    expect(returns.length, 'writeCellClass returns').toBe(4);
    for (const line of returns) expect(line, 'a writeCellClass branch').toContain('CELL_RING_CLASS');
  });

  // Batch 6b (D68, D76): the day checkboxes keep the browser's ring, and a keyboard-focused one that the
  // browser left partly past an edge is scrolled clear of the sticky time gutter and the scroll edge.
  // jsdom has no layout, so the boxes are stubbed; the ring census measures it in the browser (R03).
  describe('a day checkbox reveals itself on keyboard focus only', () => {
    const rect = (left: number, width: number) => ({ left, right: left + width, width, top: 0, bottom: 16, height: 16, x: left, y: 0, toJSON: () => ({}) });
    const stage = (inputLeft: number, focusVisible: boolean) => {
      const grid = document.createElement('div');
      const gutter = document.createElement('div');
      const input = document.createElement('input');
      grid.getBoundingClientRect = () => rect(16, 343) as DOMRect;
      Object.defineProperty(grid, 'clientWidth', { value: 343 });
      gutter.getBoundingClientRect = () => rect(16, 48) as DOMRect;
      input.getBoundingClientRect = () => rect(inputLeft - grid.scrollLeft, 16) as DOMRect;
      input.matches = (selector: string) => selector === ':focus-visible' && focusVisible;
      // jsdom keeps no scroll position, so the grid carries a plain one.
      Object.defineProperty(grid, 'scrollLeft', { value: 0, writable: true });
      return { grid, gutter, input };
    };

    it('scrolls a checkbox 3px past the right edge so it sits clear of that edge (89.6-46 ring pin)', () => {
      // The grid's window runs from 16 to 359; Wed at 375 / 100% sat 3px past it (D68).
      const { grid, gutter, input } = stage(346, true);
      revealDayCheckbox(grid, gutter, input);
      expect(grid.scrollLeft).toBeGreaterThan(0);
      expect(input.getBoundingClientRect().right).toBeLessThanOrEqual(359 - 4);
    });

    it('scrolls a checkbox under the sticky time gutter back out from under it', () => {
      // A grid already scrolled 100px: the checkbox's box starts at 40, under the gutter (16 to 64).
      const { grid, gutter, input } = stage(140, true);
      grid.scrollLeft = 100;
      revealDayCheckbox(grid, gutter, input);
      expect(input.getBoundingClientRect().left).toBeGreaterThanOrEqual(64 + 4);
    });

    it('moves nothing for a pointer press, which does not match :focus-visible', () => {
      const { grid, gutter, input } = stage(346, false);
      revealDayCheckbox(grid, gutter, input);
      expect(grid.scrollLeft).toBe(0);
    });

    it('moves nothing when the checkbox and its ring already sit clear', () => {
      const { grid, gutter, input } = stage(200, true);
      revealDayCheckbox(grid, gutter, input);
      expect(grid.scrollLeft).toBe(0);
    });
  });
});
