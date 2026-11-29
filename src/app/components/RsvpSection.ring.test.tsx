// Plan 89.6-46 (batch 5): the RSVP trio's inset rings round their joined corners only while focused, in
// the row and in the column arm, read off the source. The census measures them in the browser
// (e2e/ring-census.spec.ts, R05-event).
import { readFileSync } from 'node:fs';
import { resolve as resolvePath } from 'node:path';
import { describe, expect, it } from 'vitest';
import { expectFocusRingInset } from '@/test-utils/focusRingAssert';

const classesOf = (src: string, anchor: string, which: 'before' | 'after' = 'before'): string[] => {
  const at = src.indexOf(anchor);
  expect(at, anchor).toBeGreaterThan(-1);
  const open = which === 'before' ? src.lastIndexOf('className=', at) : src.indexOf('className=', at);
  const quote = src[open + 'className='.length] === '{' ? open + 'className={'.length : open + 'className='.length;
  const end = src.indexOf(src[quote], quote + 1);
  return src.slice(quote + 1, end).split(/\s+/).filter(Boolean);
};

const src = readFileSync(resolvePath(__dirname, 'RsvpSection.js'), 'utf8');

describe('RsvpSection rings (89.6-46)', () => {
  it('each status button rounds its joined corners to 4px only while it holds keyboard focus, in the row and the column (89.6-46 ring pin)', () => {
    const trio = classesOf(src, 'onClick={() => handleStatusClick(status)}', 'after');
    expectFocusRingInset(trio, 'a status button');
    for (const token of [
      'first:rounded-l-[inherit]',
      'last:rounded-r-[inherit]',
      'first:focus-visible:rounded-r-sm',
      'last:focus-visible:rounded-l-sm',
      'not-first:not-last:focus-visible:rounded-sm',
      '@max-[11rem]/rsvp:first:focus-visible:rounded-b-sm',
      '@max-[11rem]/rsvp:first:focus-visible:rounded-tr-[inherit]',
      '@max-[11rem]/rsvp:last:focus-visible:rounded-t-sm',
      '@max-[11rem]/rsvp:last:focus-visible:rounded-bl-[inherit]',
    ]) expect(trio, 'a status button').toContain(token);
  });
});
