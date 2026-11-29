// Plan 89.6-46 (batch 6): the selected day in the scheduler's week strip keeps the house ring's inner band
// while focused, because its selection inset is written beside the ring's own shadow layer instead of
// replacing it, read off the source. The ring census (e2e/ring-census.spec.ts, D21-scheduler) measures it
// in the browser.
import { readFileSync } from 'node:fs';
import { resolve as resolvePath } from 'node:path';
import { describe, expect, it } from 'vitest';
import { expectFocusRing } from '@/test-utils/focusRingAssert';

const src = readFileSync(resolvePath(__dirname, 'SchedulerWeekStrip.tsx'), 'utf8');

describe('SchedulerWeekStrip rings (89.6-46)', () => {
  it('the selected day keeps the house ring band beside its selection inset, and every day rounds its ring to 4px while focused (89.6-46 ring pin)', () => {
    const at = src.indexOf('role="tab"');
    expect(at, 'the day cell').toBeGreaterThan(-1);
    const open = src.indexOf('className="', at) + 'className="'.length;
    const cell = src.slice(open, src.indexOf('"', open)).split(/\s+/);
    expectFocusRing(cell, 'a day cell');
    // G1: a 4px corner while focused (its resting 2px corner stays; the fills inside round their own corners).
    expect(cell, 'a day cell').toContain('focus-visible:rounded-sm');
    const style = src.slice(src.indexOf('style={', at), src.indexOf('>', src.indexOf('style={', at)));
    expect(style, 'the selected inset').toContain('inset 0 0 0 2px var(--color-btn-primary-bg)');
    // The ring utility's band is the --tw-ring-shadow layer; an inline box-shadow without it hides the band.
    expect(style, 'the selected style keeps the ring band layer').toContain('var(--tw-ring-shadow');
  });
});
