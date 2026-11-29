// Plan 89.6-46 (batch 5): the Games to Bring picker's rows and Skip for now draw the house ring, read
// off the source. The census measures them in the browser (e2e/ring-census.spec.ts, D28 states).
import { readFileSync } from 'node:fs';
import { resolve as resolvePath } from 'node:path';
import { describe, expect, it } from 'vitest';
import { expectFocusRing, expectFocusRingInset } from '@/test-utils/focusRingAssert';

const classesOf = (src: string, anchor: string, which: 'before' | 'after' = 'before'): string[] => {
  const at = src.indexOf(anchor);
  expect(at, anchor).toBeGreaterThan(-1);
  const open = which === 'before' ? src.lastIndexOf('className=', at) : src.indexOf('className=', at);
  const quote = src[open + 'className='.length] === '{' ? open + 'className={'.length : open + 'className='.length;
  const end = src.indexOf(src[quote], quote + 1);
  return src.slice(quote + 1, end).split(/\s+/).filter(Boolean);
};

const src = readFileSync(resolvePath(__dirname, 'BringGamePicker.js'), 'utf8');

describe('BringGamePicker rings (89.6-46)', () => {
  it('each game row draws the inset house ring and Skip for now the house ring with a 4px corner and side room paid back (89.6-46 ring pin)', () => {
    const row = classesOf(src, 'onClick={() => toggleGame(gameId)}', 'after');
    // The inset form: the list's scroll box cut the outset ring off the first row's top (G4).
    expectFocusRingInset(row, 'a game row');
    expect(row, 'a game row').toContain('focus:outline-hidden');
    expect(row, 'a game row: no outset ring beside the inset one').not.toContain('focus-visible:focus-ring');
    const skip = classesOf(src, 'Skip for now\n');
    expectFocusRing(skip, 'Skip for now');
    for (const token of ['focus:outline-hidden', 'rounded-sm', 'px-1', '-mx-1']) expect(skip, 'Skip for now').toContain(token);
  });
});
