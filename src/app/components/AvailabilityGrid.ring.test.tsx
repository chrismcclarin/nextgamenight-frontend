// Plan 89.6-46 (batch 6): every check-in grid cell (the shared WriteCell, its classes passed by this
// container) draws the inset house ring with a rounded corner while focused, read off the source. The ring
// census (e2e/ring-census.spec.ts, R03 and R03-grid) measures it in the browser.
import { readFileSync } from 'node:fs';
import { resolve as resolvePath } from 'node:path';
import { describe, expect, it } from 'vitest';
import { expectFocusRingInset } from '@/test-utils/focusRingAssert';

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
});
