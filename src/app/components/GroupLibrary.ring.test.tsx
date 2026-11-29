// Plan 89.6-46 (batch 4): the Library tab's ring fixes, read off the source. The controls need
// staged data (an opened row, a filter that matches nothing, a bar wider than its window), and the
// chip bar's reveal needs real layout and the browser's :focus-visible, which jsdom does not give;
// the ring census (e2e/ring-census.spec.ts) measures those in the browser.
import { readFileSync } from 'node:fs';
import { resolve as resolvePath } from 'node:path';
import { describe, expect, it } from 'vitest';
import { expectFocusRing, expectFocusRingInset } from '@/test-utils/focusRingAssert';

const src = readFileSync(resolvePath(__dirname, 'GroupLibrary.js'), 'utf8');
const classesBefore = (anchor: string): string[] => {
  const at = src.indexOf(anchor);
  expect(at, anchor).toBeGreaterThan(-1);
  const open = src.lastIndexOf('className="', at);
  return src.slice(open + 'className="'.length, src.indexOf('"', open + 'className="'.length)).split(/\s+/);
};
const classesAfter = (anchor: string): string[] => {
  const at = src.indexOf(anchor);
  expect(at, anchor).toBeGreaterThan(-1);
  const open = src.indexOf('className="', at);
  return src.slice(open + 'className="'.length, src.indexOf('"', open + 'className="'.length)).split(/\s+/);
};

describe('GroupLibrary rings (89.6-46)', () => {
  it('Clear filters, View game and the owner names keep side room inside a rounded house ring, and N more and the row round their rings (89.6-46 ring pin)', () => {
    for (const [label, classes] of [
      ['Clear filters', classesBefore('Clear filters\n')],
      ['View game', classesBefore('View game\n')],
      ['an owner name', classesBefore('{owner.username}')],
    ] as const) {
      expectFocusRing(classes, label);
      for (const token of ['rounded-sm', 'px-1', '-mx-1']) expect(classes, label).toContain(token);
    }
    // and N more takes G1 only: its G2 part is an owner look item (ring-library-6).
    const more = classesBefore('and {remaining} more');
    expectFocusRing(more, 'and N more');
    for (const token of ['rounded-sm', 'ml-1']) expect(more, 'and N more').toContain(token);
    expect(more, 'and N more: no padding that would overlap the name before it').not.toContain('px-1');
    const row = classesAfter('aria-controls={`library-row-${game.id}`}');
    expectFocusRingInset(row, 'the game row');
    expect(row).toContain('focus-visible:rounded-[calc(var(--radius-card)_-_1px)]');
  });

  it('every owner chip brings itself into view when keyboard focus reaches it, through the shared strip helper (89.6-46 ring pin)', () => {
    expect(src).toContain("import { revealTabInStrip } from '../../lib/hooks/useScrollEdges';");
    expect(src).toContain('<div ref={chipBarRef} role="group" aria-label={OWNER_FILTER_LABEL}');
    expect(src.split('onFocus={revealChipByKeyboard}').length - 1, 'the All chip and the member chips').toBe(2);
    expect(src).toContain("byKeyboard = chip.matches(':focus-visible')");
  });
});
