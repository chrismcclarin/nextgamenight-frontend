// Plan 89.6-46 (batch 6): the Customize Group dialog's "Manage on group page" link draws the rounded house
// ring with side room, read off the source. The ring census (e2e/ring-census.spec.ts, D07, D07-shell and
// D07-leave) measures it in the browser.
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

const src = readFileSync(resolvePath(__dirname, 'PromptScheduleReadOnly.js'), 'utf8');

describe('PromptScheduleReadOnly rings (89.6-46)', () => {
  it('Manage on group page keeps side room inside a rounded house ring on every line (89.6-46 ring pin)', () => {
    const link = classesOf(src, 'href={groupPageUrl}', 'after');
    expectFocusRing(link, 'Manage on group page');
    for (const token of ['focus:outline-hidden', 'rounded-sm', 'px-1', '-mx-1', 'box-decoration-clone']) expect(link, 'Manage on group page').toContain(token);
  });
});
