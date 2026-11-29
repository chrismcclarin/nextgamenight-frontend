// Plan 89.6-46 (batch 5): the night page's and the game page's text controls draw rounded house rings
// with side room, read off the source. The controls need staged nights, long names and a phone width
// that jsdom does not give; the ring census (e2e/ring-census.spec.ts, R05-event, R05-game and
// S22-no-game) measures them in the browser.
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

const src = readFileSync(resolvePath(__dirname, 'page.js'), 'utf8');
const all = (needle: string): number => src.split(needle).length - 1;

describe('gameDetail rings (89.6-46)', () => {
  it('the text controls keep side room inside a rounded house ring, and the wrapped group crumb keeps it on every line (89.6-46 ring pin)', () => {
    const g2 = ['focus:outline-hidden', 'rounded-sm', 'px-1', '-mx-1'];
    for (const [label, classes] of [
      ['See all', classesOf(src, 'onClick={() => setShowAllParticipants(true)}', 'after')],
      ['Show More', classesOf(src, 'aria-controls="game-description"', 'after')],
      ['the review Edit', classesOf(src, 'DECISION Phase 89.6-46 (ring-game-3)', 'after')],
    ] as const) {
      expectFocusRing(classes, label);
      for (const token of g2) expect(classes, label).toContain(token);
    }
    // The game title link, in both page arms, wraps at 200%: its side room is cloned onto every line.
    const title = 'className="text-content-primary hover:text-content-link hover:underline rounded-sm px-1 -mx-1 box-decoration-clone focus:outline-hidden focus-visible:focus-ring"';
    expect(all(title), 'the game title link in both arms').toBe(2);
    expectFocusRing(classesOf(src, title, 'after'), 'the game title link');
    // The five back links on the message screens share one string.
    const back = 'className="text-content-link hover:underline inline-flex min-h-11 items-center md:min-h-0 focus:outline-hidden focus-visible:focus-ring rounded-sm px-1 -mx-1"';
    expect(all(back), 'the five back links').toBe(5);
    // The group crumb (both arms) clones its side room onto each line of a wrapped group name; Home does not wrap.
    const crumb = 'className="rounded-sm px-1 -mx-1 box-decoration-clone text-content-link hover:text-content-link-hover transition-colors focus:outline-hidden focus-visible:focus-ring"';
    expect(all(crumb), 'the group crumb in both arms').toBe(2);
  });
});
