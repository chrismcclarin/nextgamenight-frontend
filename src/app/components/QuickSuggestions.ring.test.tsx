// Plan 89.6-46 (batch 6): the suggestion chips draw the inset house ring, Browse more the rounded house
// ring, and Try again keeps side room inside its ring while its box wraps at large text, read off the
// source. The ring census (e2e/ring-census.spec.ts, R07-suggestions, R07-suggestions-failed,
// R08-suggestions and D22) measures them in the browser.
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
  return src.slice(quote + 1, end).split(/[\s$]+/).filter(Boolean);
};

const src = readFileSync(resolvePath(__dirname, 'QuickSuggestions.js'), 'utf8');

describe('QuickSuggestions rings (89.6-46)', () => {
  it('each chip draws the inset house ring, Browse more a rounded house ring, and Try again keeps side room while its box wraps (89.6-46 ring pin)', () => {
    const chip = classesOf(src, 'onClick={() => onSelectGame({ id: game.id, name: game.name })}', 'after');
    expectFocusRingInset(chip, 'a suggestion chip');
    expect(chip, 'a suggestion chip').toContain('focus:outline-hidden');
    // A chip reached by keyboard while partly outside the strip is brought into view (the shared strip helper).
    const chipTag = src.slice(src.indexOf('onClick={() => onSelectGame({ id: game.id, name: game.name })}'), src.indexOf('title={game.name}'));
    expect(chipTag, 'a suggestion chip reveals itself on keyboard focus').toContain('onFocus={revealChipByKeyboard}');
    expect(src, 'the strip carries the ref the helper scrolls').toContain('<div ref={stripRef} className="flex items-center gap-2 overflow-x-auto');
    const browse = classesOf(src, 'onClick={onBrowseMore}', 'after');
    expectFocusRing(browse, 'Browse more');
    for (const token of ['focus:outline-hidden', 'rounded-sm', 'px-1']) expect(browse, 'Browse more').toContain(token);
    const retry = classesOf(src, 'onClick={onRetry}', 'after');
    expectFocusRing(retry, 'Try again');
    // Its start margin is auto (ml-auto), so the side room is paid back on the right only.
    for (const token of ['rounded-sm', 'px-1', '-mr-1']) expect(retry, 'Try again').toContain(token);
    expect(retry, 'Try again: no left margin that would undo the auto margin').not.toContain('-mx-1');
    const box = classesOf(src, 'border-2 border-dashed border-line rounded-card');
    expect(box, 'the failed box wraps Try again under its line when both do not fit').toContain('flex-wrap');
  });
});
