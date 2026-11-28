'use client';

/**
 * BusyHold — the busy Spinner's delay hook as an element, for a control drawn inside a map.
 *
 * A hook cannot be called in a loop, so a mapped control is wrapped in this element and reads the
 * hook's answer through a render function: false at rest and for the appear delay, true while the
 * Spinner shows, and still true for the minimum hold after busy drops. The control appends the
 * shared Button's held class string to its own class while that answer is true and mounts the
 * house Spinner with the shared spinner class string as a direct child. It renders no element of
 * its own; a key the mapped control carried moves onto this element.
 */
import * as React from 'react';

import { useDelayedSpinner } from './useDelayedSpinner';

export interface BusyHoldProps {
  /** The control's in-flight flag. */
  busy: boolean;
  /** Renders the control; held is true while its Spinner shows. */
  children: (held: boolean) => React.ReactNode;
}

/* DECISION Phase 89.6-47 (BusyHold, owner 2026-11-23: S4-c): the delay hook as an element, so a control drawn inside a map knows when its spinner shows and holds its size for exactly that time, as Button does (src/components/ui/Button.tsx ("DECISION Phase 89.6-36 (S4w")). Chosen OVER a child component extracted per site (restructures components, D-08), OVER a has-selector copy of the held classes (a second class string for one look), OVER a held span around the label only (an inline box split across lines at 200% has no reliable containing block) and OVER Button (the unlayered .btn rules repaint these at rest). It renders nothing of its own, so the control keeps its DOM node and focus. Changing this is a decision, not a cleanup. */
export function BusyHold({ busy, children }: BusyHoldProps) {
  const held = useDelayedSpinner(busy);
  return <>{children(held)}</>;
}

BusyHold.displayName = 'BusyHold';
