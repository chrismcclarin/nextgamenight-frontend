// Plan 89.6-46 (batch 5): the Bringing card's control and game links draw rounded house rings with side
// room, read off the source. The census measures them in the browser (e2e/ring-census.spec.ts, R05-event).
import { readFileSync } from 'node:fs';
import { resolve as resolvePath } from 'node:path';
import { describe, expect, it } from 'vitest';
import { expectFocusRing } from '@/test-utils/focusRingAssert';

const classesOf = (src: string, anchor: string, which: 'before' | 'after' = 'before'): string[] => {
  const at = src.indexOf(anchor);
  expect(at, anchor).toBeGreaterThan(-1);
  const open = which === 'before' ? src.lastIndexOf('className=', at) : src.indexOf('className=', at);
  const quote = src[open + 'className='.length] === '{' ? open + 'className={'.length : open + 'className='.length;
  const end = src.indexOf(src[quote], quote + 1);
  return src.slice(quote + 1, end).split(/\s+/).filter(Boolean);
};

const src = readFileSync(resolvePath(__dirname, 'BringSummary.js'), 'utf8');

describe('BringSummary rings (89.6-46)', () => {
  it('Add games / Edit and each game link keep side room inside a rounded house ring (89.6-46 ring pin)', () => {
    const control = classesOf(src, 'onClick={onEditClick}', 'after');
    expectFocusRing(control, 'Add games / Edit');
    // Its left margin stays the row's auto margin (.bb-row-end), so the side room is paid back on the right only.
    for (const token of ['rounded-sm', 'px-1', '-mr-1']) expect(control, 'Add games / Edit').toContain(token);
    expect(control, 'Add games / Edit: no left margin that would undo the auto margin').not.toContain('-mx-1');
    const link = classesOf(src, '{game.name}');
    expectFocusRing(link, 'a game link');
    for (const token of ['focus:outline-hidden', 'rounded-sm', 'px-1', '-mx-1', 'box-decoration-clone']) expect(link, 'a game link').toContain(token);
  });
});
