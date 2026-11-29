// Plan 89.6-46 (batch 6): Create Event's Switch to Manual Entry / Visual Calendar control keeps side room
// inside a rounded house ring, and the week row wraps in a narrow dialog so Today and Next stay inside
// the dialog's window, read off the source. The ring census (e2e/ring-census.spec.ts, D21-readonly and
// S05-week-nav) measures them in the browser.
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

const src = readFileSync(resolvePath(__dirname, 'createEvent.js'), 'utf8');

describe('createEvent rings (89.6-46)', () => {
  it('the calendar switch keeps side room inside a rounded ring, and the week row wraps in a narrow dialog (89.6-46 ring pin)', () => {
    const toggle = classesOf(src, 'onClick={() => setUseVisualCalendar(!useVisualCalendar)}', 'after');
    expectFocusRing(toggle, 'Switch to Manual Entry');
    for (const token of ['rounded-sm', 'px-1', '-mx-1']) expect(toggle, 'Switch to Manual Entry').toContain(token);
    const row = classesOf(src, 'onClick={handlePrevWeek}');
    // Dialog-named: at 320 normal text the row fits only by shrinking its label, so a plain wrap would move Next.
    expect(row, 'the week row wraps below the dialog switch').toContain('@max-[12rem]/dialog:flex-wrap');
    expect(row, 'the week row does not wrap above the dialog switch').not.toContain('flex-wrap');
    // The group holding the week label and Today: the element opened just before the label's span.
    const label = src.lastIndexOf('<span', src.indexOf('Week of {format(effectiveMondayForUI'));
    const open = src.lastIndexOf('className="', label) + 'className="'.length;
    const middle = src.slice(open, src.indexOf('"', open)).split(/\s+/).filter(Boolean);
    for (const token of ['@max-[12rem]/dialog:order-last', '@max-[12rem]/dialog:basis-full', '@max-[12rem]/dialog:justify-center']) expect(middle, 'the week label and Today').toContain(token);
  });
});
