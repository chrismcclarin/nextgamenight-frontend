// Plan 89.6-46 (batch 5): the participant row's Remove draws the house ring, read off the source. The
// census measures it in the browser in the Create Event and Edit Event dialogs (e2e/ring-census.spec.ts).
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

const src = readFileSync(resolvePath(__dirname, 'ParticipantRow.js'), 'utf8');

describe('ParticipantRow rings (89.6-46)', () => {
  it('Remove draws the house ring through the shared utility, over its 4px corner (89.6-46 ring pin)', () => {
    const remove = classesOf(src, 'title="Remove participant"');
    expectFocusRing(remove, 'Remove');
    expect(remove, 'Remove').toContain('focus:outline-hidden');
    expect(remove, 'Remove keeps its resting 4px corner').toContain('rounded-sm');
  });
});
