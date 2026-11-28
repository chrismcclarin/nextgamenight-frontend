// Phase 89.6-47, S4w-raw (owner pick S4-c, 2026-11-23: Same width, spinner only).
//
// The shared Button holds its resting size while its spinner shows. A raw button that draws its
// own spinner has to do the same by hand: the shared held class string on the button, and the
// house Spinner with the shared spinner class string as its child. This scan stops a new host
// from mounting a spinner beside its label, which grew the button by 24px (48px at 320 wide and
// 200% text) and moved its neighbours.
//
// THREE RULES, read from source text with comments stripped:
//   1. a raw button never holds the delayed spinner element (it sits in flow beside the label);
//   2. a house Spinner inside a raw button carries the shared spinner class string, and that
//      button's opening tag carries the shared held class string; the one exception is a Spinner
//      whose own parent is a fixed box (a height and a width utility), because the swap happens
//      inside that box and cannot change the button (the retry icon slot's shape);
//   3. a Button element holds no spinner of its own: it passes busy and Button draws it.
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

import { readOpeningTag, withoutComments } from '@/test-utils/sourceScan';

const SRC = path.join(__dirname, '..');
const HELD_CLASS = 'BUSY_HELD_CLASSES';
const HELD_SPINNER = 'className={BUSY_SPINNER_CLASSES}';
const SPINNER_MOUNT = /<(DelayedSpinner|Spinner)(?=[\s/>])/g;

interface ScanResult {
  /** One line per broken rule. */
  flags: string[];
  /** Raw buttons that hold their size the shared way. */
  held: number;
}

// The opening tag of the element that directly holds the offset, inside body, or null when the
// offset sits straight in body. Tags are followed in order: an open is pushed, a close pops.
function parentTagAt(body: string, offset: number): string | null {
  const stack: string[] = [];
  const tagStart = /<(\/?)([A-Za-z][\w.]*)/g;
  for (let m = tagStart.exec(body); m && m.index < offset; m = tagStart.exec(body)) {
    if (m[1] === '/') {
      stack.pop();
      continue;
    }
    const tag = readOpeningTag(body, m.index);
    if (tag === null) continue;
    tagStart.lastIndex = m.index + tag.length;
    if (!tag.endsWith('/>')) stack.push(tag);
  }
  return stack.length > 0 ? stack[stack.length - 1] : null;
}

const isFixedBox = (tag: string | null): boolean =>
  tag !== null && /[\s"'`]h-\d/.test(tag) && /[\s"'`]w-\d/.test(tag);

function scanSource(source: string, where: string): ScanResult {
  const src = withoutComments(source);
  const flags: string[] = [];
  let held = 0;
  const lineOf = (offset: number): number => src.slice(0, offset).split('\n').length;

  // Rules 1 and 2: every raw button.
  const rawButton = /<button(?=[\s>])/g;
  for (let m = rawButton.exec(src); m; m = rawButton.exec(src)) {
    const open = readOpeningTag(src, m.index);
    if (open === null || open.endsWith('/>')) continue;
    const bodyStart = m.index + open.length;
    const bodyEnd = src.indexOf('</button>', bodyStart);
    if (bodyEnd < 0) continue;
    const body = src.slice(bodyStart, bodyEnd);
    let holds = false;
    SPINNER_MOUNT.lastIndex = 0;
    for (let s = SPINNER_MOUNT.exec(body); s; s = SPINNER_MOUNT.exec(body)) {
      const line = lineOf(bodyStart + s.index);
      if (s[1] === 'DelayedSpinner') {
        flags.push(`${where}:${line} a raw button holds the delayed spinner element beside its label`);
        continue;
      }
      if (isFixedBox(parentTagAt(body, s.index))) continue;
      const mount = readOpeningTag(body, s.index) ?? '';
      if (!mount.includes(HELD_SPINNER)) {
        flags.push(`${where}:${line} a Spinner inside a raw button does not carry the shared spinner classes`);
        continue;
      }
      if (!open.includes(HELD_CLASS)) {
        flags.push(`${where}:${line} a raw button with a held Spinner does not carry the shared held classes`);
        continue;
      }
      holds = true;
    }
    if (holds) held += 1;
  }

  // Rule 3: every Button element.
  const houseButton = /<Button(?=[\s>])/g;
  for (let m = houseButton.exec(src); m; m = houseButton.exec(src)) {
    const open = readOpeningTag(src, m.index);
    if (open === null || open.endsWith('/>')) continue;
    const bodyStart = m.index + open.length;
    const bodyEnd = src.indexOf('</Button>', bodyStart);
    if (bodyEnd < 0) continue;
    const body = src.slice(bodyStart, bodyEnd);
    SPINNER_MOUNT.lastIndex = 0;
    for (let s = SPINNER_MOUNT.exec(body); s; s = SPINNER_MOUNT.exec(body)) {
      flags.push(`${where}:${lineOf(bodyStart + s.index)} a Button element holds a spinner of its own (pass busy instead)`);
    }
  }
  return { flags, held };
}

// DECISION Phase 89.6-47 (scan): a text scan OVER a rendered census (every host would need its own harness); it reads source shape, so a host built some other way is a review item.
describe('S4w-raw (89.6-47): no button outside Button grows when its spinner shows', () => {
  it('S4w-raw (89.6-47): the detector flags a growing host and passes a held one', () => {
    const scan = (text: string) => scanSource(text, 'planted');
    // Flagged: the delayed spinner element beside a raw button's label.
    expect(scan('<button type="button" className="x">Save<DelayedSpinner busy={saving} className="ml-2" /></button>').flags).toHaveLength(1);
    // Flagged: a held Spinner in a raw button whose opening tag lacks the held class.
    expect(scan('<button type="button" className="x">{held ? <Spinner className={BUSY_SPINNER_CLASSES} /> : null}<span>Save</span></button>').flags).toHaveLength(1);
    // Flagged: a Spinner in a held button that does not carry the shared spinner classes.
    expect(scan('<button type="button" className={"x " + (held ? BUSY_HELD_CLASSES : "")}>{held ? <Spinner className="ml-2" /> : null}<span>Save</span></button>').flags).toHaveLength(1);
    // Flagged: any spinner inside a Button element, of either kind.
    expect(scan('<Button variant="primary">Save<Spinner className="ml-2" /></Button>').flags).toHaveLength(1);
    expect(scan('<Button variant="primary">Save<DelayedSpinner busy={saving} /></Button>').flags).toHaveLength(1);

    // Passes: a held host, counted once.
    const heldHost = scan('<button type="button" className={"x " + (held ? BUSY_HELD_CLASSES : "")}>{held ? <Spinner className={BUSY_SPINNER_CLASSES} /> : null}<span>Save</span></button>');
    expect(heldHost.flags).toEqual([]);
    expect(heldHost.held).toBe(1);
    // Passes: a Spinner outside any button.
    expect(scan('<div className="p-4"><Spinner /></div>')).toEqual({ flags: [], held: 0 });
    // Passes: a fixed-box icon slot inside a raw button (icon and spinner share one box).
    expect(
      scan('<button type="button" className="x"><span className="inline-flex h-4 w-4 shrink-0 items-center justify-center">{shown ? <Spinner /> : <Icon name="RefreshCw" size={14} />}</span>Retry</button>'),
    ).toEqual({ flags: [], held: 0 });
    // Passes: a Button that passes busy, and a self-closing Button before a later spinner.
    expect(scan('<Button variant="primary" busy={saving}>Save</Button>').flags).toEqual([]);
    expect(scan('<Button variant="primary" /><div><Spinner /></div>').flags).toEqual([]);
  });

  it('S4w-raw (89.6-47): every spinner inside a button outside Button is held', () => {
    const files: string[] = [];
    const walk = (dir: string): void => {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) walk(full);
        else if (/\.(jsx?|tsx?)$/.test(entry.name) && !/\.test\./.test(entry.name)) files.push(full);
      }
    };
    walk(SRC);
    // Button itself is the one host allowed to compose the pair by hand.
    const scanned = files.filter((file) => path.relative(SRC, file) !== path.join('components', 'ui', 'Button.tsx'));
    expect(scanned.length, 'the walk found the source tree').toBeGreaterThan(100);
    expect(scanned.length, 'Button.tsx is left out of the walk').toBe(files.length - 1);

    const flags: string[] = [];
    let held = 0;
    for (const file of scanned) {
      const result = scanSource(fs.readFileSync(file, 'utf8'), path.relative(SRC, file));
      flags.push(...result.flags);
      held += result.held;
    }
    expect(flags, 'spinner hosts that would grow their button (want none)').toEqual([]);
    expect(held, 'raw buttons holding their size the shared way (want at least 8)').toBeGreaterThanOrEqual(8);
  });
});
