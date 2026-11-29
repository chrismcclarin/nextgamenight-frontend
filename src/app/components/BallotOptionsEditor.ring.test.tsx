// Plan 89.6-46 (batch 5): the ballot editor's remove control rounds its house ring, read off the source.
// The census measures it in the browser (e2e/ring-census.spec.ts, state S07-ballot-editor).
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

const src = readFileSync(resolvePath(__dirname, 'BallotOptionsEditor.js'), 'utf8');

describe('BallotOptionsEditor rings (89.6-46)', () => {
  it('the remove control draws the house ring with a 4px corner (89.6-46 ring pin)', () => {
    const remove = classesOf(src, 'aria-label={`Remove game option', 'before');
    expectFocusRing(remove, 'Remove game option');
    expect(remove, 'Remove game option').toContain('rounded-sm');
  });
});
