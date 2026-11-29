// Plan 89.6-46 (batch 6): the scheduler's week grid cell draws the inset house ring with a rounded corner
// while focused, and a committed selection block steps in so it never covers that ring, read off the
// source. The ring census (e2e/ring-census.spec.ts, D21, D21-readonly, D21-scheduler and D22) measures the
// cell in the browser.
import { readFileSync } from 'node:fs';
import { resolve as resolvePath } from 'node:path';
import { describe, expect, it } from 'vitest';
import { expectFocusRingInset } from '@/test-utils/focusRingAssert';

const src = readFileSync(resolvePath(__dirname, 'EventScheduler.tsx'), 'utf8');

const literalAfter = (anchor: string): string[] => {
  const at = src.indexOf(anchor);
  expect(at, anchor).toBeGreaterThan(-1);
  const open = src.indexOf("'", src.indexOf('className:', at));
  return src.slice(open + 1, src.indexOf("'", open + 1)).split(/\s+/).filter(Boolean);
};

const classesOf = (anchor: string): string[] => {
  const at = src.indexOf(anchor);
  expect(at, anchor).toBeGreaterThan(-1);
  const open = src.indexOf('className="', at) + 'className="'.length;
  return src.slice(open, src.indexOf('"', open)).split(/\s+/).filter(Boolean);
};

describe('EventScheduler rings (89.6-46)', () => {
  it('the grid cell draws the inset house ring rounded while focused, and the selection block never covers it (89.6-46 ring pin)', () => {
    const cell = literalAfter('ariaSelected: isSelected,\n');
    expectFocusRingInset(cell, 'a week grid cell');
    for (const token of ['focus:outline-hidden', 'focus-visible:rounded-sm']) expect(cell, 'a week grid cell').toContain(token);
    const block = classesOf('data-testid="scheduler-selected-block"');
    expect(block, 'the selection block').toContain('[:focus-visible>&]:inset-1');
  });
});
