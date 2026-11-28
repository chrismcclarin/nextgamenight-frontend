// Phase 89.6-47, S4w-raw (owner pick S4-c, 2026-11-23: Same width, spinner only).
//
// BusyHold is the delay hook as an element: a control drawn inside a map cannot call a hook, so it
// is wrapped in this element and handed the hook's boolean through a render function. These pins
// hold its three promises: no timer at rest, the shared appear delay and minimum hold, and no DOM
// of its own (the wrapped control keeps its node and its focus).
import * as React from 'react';
import { act, cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { BusyHold } from './BusyHold';
import { SPINNER_DELAY_MS, SPINNER_MIN_MS } from './useDelayedSpinner';

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const advance = (ms: number) =>
  act(() => {
    vi.advanceTimersByTime(ms);
  });

function Probe({ busy }: { busy: boolean }) {
  return <BusyHold busy={busy}>{(held) => <button type="button" data-held={String(held)}>Remove</button>}</BusyHold>;
}

describe('S4w-raw (89.6-47): BusyHold', () => {
  it('S4w-raw (89.6-47): at rest it hands its children false and starts no timer', () => {
    const { container } = render(<Probe busy={false} />);
    expect(container.querySelector('button')).toHaveAttribute('data-held', 'false');
    expect(vi.getTimerCount(), 'no timer is pending at rest').toBe(0);
    advance(SPINNER_DELAY_MS + SPINNER_MIN_MS);
    expect(container.querySelector('button')).toHaveAttribute('data-held', 'false');
  });

  it('S4w-raw (89.6-47): busy gives false before the appear delay and true after it; when busy drops it stays true for the minimum hold', () => {
    const { container, rerender } = render(<Probe busy />);
    const held = () => container.querySelector('button')?.getAttribute('data-held');
    expect(held()).toBe('false');
    advance(SPINNER_DELAY_MS - 1);
    expect(held(), 'still false one millisecond before the delay').toBe('false');
    advance(1);
    expect(held(), 'true once the delay has passed').toBe('true');

    rerender(<Probe busy={false} />);
    expect(held(), 'busy dropped: the hold keeps it true').toBe('true');
    advance(SPINNER_MIN_MS - 1);
    expect(held(), 'still true one millisecond before the hold ends').toBe('true');
    advance(1);
    expect(held(), 'false once the hold has passed').toBe('false');
    expect(vi.getTimerCount(), 'no timer is left pending').toBe(0);
  });

  it('S4w-raw (89.6-47): it renders nothing of its own, and the wrapped control is the same node at rest, held and released', () => {
    const { container, rerender } = render(<Probe busy={false} />);
    const node = container.querySelector('button');
    expect(container.innerHTML).toBe('<button type="button" data-held="false">Remove</button>');

    rerender(<Probe busy />);
    advance(SPINNER_DELAY_MS);
    expect(container.innerHTML).toBe('<button type="button" data-held="true">Remove</button>');
    expect(container.querySelector('button'), 'the same node while held').toBe(node);

    rerender(<Probe busy={false} />);
    advance(SPINNER_MIN_MS);
    expect(container.innerHTML).toBe('<button type="button" data-held="false">Remove</button>');
    expect(container.querySelector('button'), 'the same node after the hold').toBe(node);
  });
});
