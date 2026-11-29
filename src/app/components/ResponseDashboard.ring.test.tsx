// Plan 89.6-46 (batch 5): the roster's Refresh keeps side room inside a rounded house ring, read off the
// source. The census measures it in the browser (e2e/ring-census.spec.ts, R08).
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

const src = readFileSync(resolvePath(__dirname, 'ResponseDashboard.js'), 'utf8');

describe('ResponseDashboard rings (89.6-46)', () => {
  it('Refresh keeps side room inside a rounded house ring, paid back by a negative margin (89.6-46 ring pin)', () => {
    const refresh = classesOf(src, 'onClick={handleRefresh}', 'after');
    expectFocusRing(refresh, 'Refresh');
    for (const token of ['rounded-sm', 'px-1', '-mx-1', 'mt-1', '-mb-3']) expect(refresh, 'Refresh').toContain(token);
  });
});
