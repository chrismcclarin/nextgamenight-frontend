// Phase 88.1-01 (D-08 Layer 2) — CHARACTERIZATION pins for the create-event scheduler.
//
// WHAT THIS FILE IS FOR: Phase 88.1 replaces the react-big-calendar implementation of
// EventScheduler with the RBC-free WeekGrid. These pins were written against the SHIPPED
// react-big-calendar version FIRST, so the rebuild has something to be measured against —
// SPEC Req 1's "characterization tests before the rewrite" mandate.
//
// THE LOAD-BEARING PROPERTY: **role, label and visible-text locators only.** No class
// selectors, no library-internal DOM. That is what lets plan 88.1-09 assert the REBUILT
// scheduler with this exact file, unchanged. If you find yourself reaching for a class
// selector to make a pin pass, the rebuild has lost an accessible name — fix the component,
// not the locator.
//
// The six pinned behaviors:
//   1. Week navigation bubbles out through `onWeekChange` (the component half of Req 4 —
//      the pure rule half lives in lib/eventFormUtils `resolveWeekNav`).
//   2. `defaultView="day"` enters day view. Pinned at the PROP, not at one caller: there
//      are TWO producers of it (groupHomePage and gameDetail, the latter guarded by
//      DECISION 65-03 EVT-05) and both funnel through createEvent's `initialVisualView`.
//   3. The controlled `selectedSlot` prop renders the "Selected Time:" panel. That string
//      is a verbatim parity carry — the whole harness keys on it; do not reword it.
//   4. Availability tint/count is keyed on the LOCAL date+hour of a UTC wire slot.
//   5. `scrollToTime` mounts cleanly, and the legend + partial-data note render.
//   6. `initialDate` re-syncs the visible week AFTER mount (Phase 71.2 poll-CTA anchor) —
//      it is a HYBRID contract, not a mount-only seed. A seed-only rebuild fails this.
//
// DELIBERATELY NOT PINNED HERE:
//   - P5, the long-press grace timer. The shipped value and the rebuild's owner-ruled value
//     differ on purpose; a pin on the number would go red and invite someone to "fix" the
//     rebuild backwards. Gesture timing belongs to the Playwright layer (plan 88.1-14).
//   - P7, anything geometric. jsdom has no layout — element boxes and scroll extents are all
//     zero, so column widths and the strip cell height are Playwright assertions, never
//     vitest ones.
//
// PLAN 88.1-11 ADDITIONS (last section): the mouse drag RANGE machine — one commit per gesture,
// backwards-drag normalization, nothing committed mid-drag — plus the live selection rectangle's
// presence/class contract and the gesture-accurate prompt copy fork. Its own preamble explains
// how a drag is driven in jsdom and, more importantly, what that does NOT prove.
//
// PLAN 88.1-09 ADDITIONS (below the plan-01 pins): SPEC Req 6 — roving keyboard navigation with
// REAL focus movement, keyboard commit, the ARIA scaffold, an axe run, both-direction day-arm
// stepping, the carried Today control, and the committed-selection block on the grid.
//
// NOT ONE PLAN-01 PIN WAS EDITED. The rebuild passes all fifteen unchanged, including the
// `columnHeaders()` helper — which mattered more than it looks: WeekGrid renders a blank corner
// cell above the time gutter, and it is only NOT a `columnheader` here because the rebuilt
// scheduler opts out through WeekGrid's `gutterHeaderRole` seam. Had it not, every
// `toHaveLength(7)` in this file and in the Layer-3 suite would have read 8.
//
// DECISION Phase 88.6.1-24 (D-12, owner-confirmed 2026-10-04): behaviour 4's three pin BODIES
// were edited on 2026-10-15. The property they pin is unchanged - the count badge sits on the
// LOCAL cell a UTC wire slot converts to. The NAME they locate that cell by moved to copy row C1
// ("Monday, October 5 at 10:00 AM, 1 of 4 available"), because iOS VoiceOver never spoke the old
// one (research AT-1, the WebKit leaf rule), and the two half-hours of one hour now carry two
// names. Chosen OVER keeping the old name as a test anchor: that would have kept the defect to
// spare a locator. The `columnHeaders()` / `toHaveLength(7)` pins the paragraph above protects
// are untouched. Changing this is a decision, not a cleanup.
import fs from 'node:fs';
import path from 'node:path';
import * as React from 'react';
import { render, screen, cleanup, fireEvent, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { axe } from 'vitest-axe';
import { addDays, format, startOfDay, startOfWeek } from 'date-fns';
import { expectFocusRingInset } from '@/test-utils/focusRingAssert';

// Synthetic identity only (threat T-88.1-02): no real user data in fixtures. The component
// reads `selfUuid` to mark self-conflicts in the per-slot tooltip; mocked so the suite needs
// neither Auth0 nor a react-query provider.
const SELF_UUID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';

vi.mock('@/lib/hooks/useSelfIdentity', () => ({
  SELF_IDENTITY_KEY: ['users', 'self'],
  useSelfIdentity: () => ({
    selfUuid: SELF_UUID,
    self: { id: SELF_UUID, user_id: 'auth0|self' },
    query: { isError: false, error: null, refetch: vi.fn() },
    isPending: false,
  }),
}));

// Plan 88.6-26 (D-18 / T-88.6-70): a PASS-THROUGH capture of WeekGrid, so the per-coordinate
// payload can be asserted for REFERENTIAL STABILITY without prose standing in for the assertion.
// The real component still renders — this wrapper records the `getCell` prop and forwards
// everything untouched — so every other pin in this file is unaffected. `vi.hoisted` is required:
// `vi.mock` is hoisted above the imports, so a plain module-scope `const` would be in its TDZ
// when the factory runs.
const capture = vi.hoisted(() => ({ getCells: [] as Array<(row: number, col: number) => unknown> }));

vi.mock('./heatmap/WeekGrid', async (importOriginal) => {
  const ReactRuntime = await import('react');
  const mod = (await importOriginal()) as Record<string, unknown>;
  // EventScheduler imports the NAMED export (`import { WeekGrid } …`), so wrapping only
  // `default` captures nothing — the first attempt at this pin did exactly that and was caught
  // by the arm failing, not by re-reading. Both exports are wrapped, and they stay the same
  // component so an identity compare between them still holds.
  const Real = mod.WeekGrid as ComponentType<Record<string, unknown>>;
  const Wrapped = (props: Record<string, unknown>) => {
    if (typeof props.getCell === 'function') {
      capture.getCells.push(props.getCell as (row: number, col: number) => unknown);
    }
    return ReactRuntime.createElement(Real, props);
  };
  Wrapped.displayName = 'WeekGridReferentialCapture';
  return { ...mod, WeekGrid: Wrapped, default: Wrapped };
});

// Plan 88.6.1-09 (D-16): a PASS-THROUGH of the shared phone-viewport hook, so VW-1 / VW-2 can
// force the hook's answer and prove EventScheduler reads its arm from the hook and nowhere else.
// The wrapper ALWAYS calls the real hook first (stable hook order), then returns the hoisted
// override only when one is set — so every other pin in this file still runs the real hook, and
// each stubMatchMedia arm still exercises media stub -> hook -> component. `vi.hoisted` for the
// same TDZ reason as `capture` above. The inner function's name starts with `use` because
// rules-of-hooks reads the name.
const viewportOverride = vi.hoisted(() => ({ value: undefined as boolean | undefined }));

vi.mock('@/lib/hooks/usePhoneViewport', async (importOriginal) => {
  const mod = (await importOriginal()) as typeof import('@/lib/hooks/usePhoneViewport');
  function usePhoneViewportPassThrough(): boolean {
    const real = mod.usePhoneViewport();
    return viewportOverride.value === undefined ? real : viewportOverride.value;
  }
  return { ...mod, usePhoneViewport: usePhoneViewportPassThrough };
});

import type { ComponentType } from 'react';
import EventSchedulerDefault from './EventScheduler';
import { PHONE_MEDIA_QUERY } from '@/lib/hooks/usePhoneViewport';
import { TODAY_CUE_CLASS } from './SchedulerWeekStrip';

// EventScheduler is still a `.js` component (the FE is mid JS->TS migration, WS-12), so its
// INFERRED prop type marks every prop required and narrows the defaulted ones to `null`.
// Cast to an explicit type, per the repo idiom (ScheduleForm.test.tsx:77,
// AvailabilityForm.test.tsx:56 - each `as unknown as ComponentType<`). Doing this in the test
// rather than annotating the component
// is deliberate: the component is being REPLACED this phase, so a JSDoc/TS signature written
// onto the RBC version would be thrown away in plan 88.1-09. This shape doubles as the prop
// contract the rebuild has to honour — it is what the pins below actually exercise.
type HeatmapSlot = {
  date: string;
  hour: number;
  availableCount: number;
  availableMembers?: Array<{ user_id?: string; username: string }>;
};
type EventSchedulerProps = {
  initialDate?: Date;
  defaultView?: 'week' | 'day';
  selectedSlot?: { start: Date; end: Date } | null;
  scrollToTime?: Date | null;
  onWeekChange?: (date: Date) => void;
  onTimeSelected?: (start: Date, end: Date) => void;
  /** Plan 88.6-39 (W52 / D-18): gesture engage/disengage, for the finger-up hold above the grid. */
  onActiveChange?: (active: boolean) => void;
  heatmapData?: {
    slots: HeatmapSlot[];
    totalMembers?: number;
    totalGroupMembers?: number;
    membersWithoutDataCount?: number;
    gcalConflicts?: Array<{ date: string; hour: number; user_id: string; username: string }>;
  } | null;
};
const EventScheduler = EventSchedulerDefault as unknown as ComponentType<EventSchedulerProps>;

afterEach(cleanup);

// Wednesday 2026-07-22, local noon. Its Monday is 2026-07-20.
const WEEK_N = new Date(2026, 6, 22, 12, 0, 0);
// Wednesday 2026-08-05 — two weeks later. Its Monday is 2026-08-03.
const WEEK_N_PLUS_2 = new Date(2026, 7, 5, 12, 0, 0);

const pad = (n: number) => String(n).padStart(2, '0');
const isoDay = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const mondayOf = (d: Date) => isoDay(startOfWeek(d, { weekStartsOn: 1 }));

/** Visible day-column header labels, in DOM order (e.g. ['20 Mon', …]). */
const columnHeaders = () =>
  screen.queryAllByRole('columnheader').map((el) => el.textContent);

// --- Heatmap fixture -------------------------------------------------------------------
// The wire is UTC (the backend emits `date` + `hour` in UTC); the grid is LOCAL. The fixture
// is therefore built BACKWARDS from a local target cell, so the pinned cell always lands
// inside the calendar's visible 10:00-23:59 window whatever timezone the machine runs in —
// a hard-coded UTC hour renders off-grid for some offsets and the pin would be flaky by
// geography. The expected accessible name is then re-derived with plain `Date` getters
// rather than the component's date-fns path. A rebuild that keys the badge on the RAW UTC
// hour puts it on a different cell on every non-UTC runtime, which is the failure mode.
const LOCAL_TARGET = new Date(2026, 6, 22, 14, 0, 0); // Wed 2026-07-22, 2 PM local
const WIRE_SLOT = {
  date: LOCAL_TARGET.toISOString().slice(0, 10),
  hour: LOCAL_TARGET.getUTCHours(),
};
const asLocal = new Date(`${WIRE_SLOT.date}T${pad(WIRE_SLOT.hour)}:00:00Z`);

// Plan 88.6.1-24 (D-12, copy row C1): the cell name is "{EEEE, MMMM d} at {h:mm a}" plus
// ", {n} of {N} available" when the slot has availability. Re-derived here from PLAIN getters and
// explicit English name tables - never date-fns (the component's own path, so a shared bug would
// agree with itself) and never a locale-formatting call (its output depends on the runtime's ICU
// data). The minute is written out (":00" / ":30") rather than read from `asLocal`, because the
// keyed hour has two half-hour cells and each now carries its own name (AT correction 9).
const WEEKDAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const MONTH_NAMES = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];
const c1PlainName = (d: Date, minute: '00' | '30') => {
  const h24 = d.getHours();
  const h12 = h24 % 12 === 0 ? 12 : h24 % 12;
  const meridiem = h24 < 12 ? 'AM' : 'PM';
  return `${WEEKDAY_NAMES[d.getDay()]}, ${MONTH_NAMES[d.getMonth()]} ${d.getDate()} at ${h12}:${minute} ${meridiem}`;
};
const EXPECTED_PLAIN_LABEL = c1PlainName(asLocal, '00');
const EXPECTED_CELL_LABEL = `${EXPECTED_PLAIN_LABEL}, 3 of 4 available`;
const EXPECTED_HALF_HOUR_LABEL = `${c1PlainName(asLocal, '30')}, 3 of 4 available`;
/** The plain C1 shape every cell without availability carries. */
const PLAIN_NAME_SHAPE = /^[A-Z][a-z]+day, [A-Z][a-z]+ \d{1,2} at \d{1,2}:(00|30) (AM|PM)$/;
/** The counted C1 suffix; only cells with availability end this way. */
const COUNTED_NAME_SUFFIX = /, \d+ of \d+ available$/;

const heatmapFixture = {
  totalMembers: 4,
  totalGroupMembers: 6,
  membersWithoutDataCount: 2,
  slots: [
    {
      ...WIRE_SLOT,
      availableCount: 3,
      availableMembers: [{ user_id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', username: 'Bea' }],
    },
  ],
  gcalConflicts: [],
};

describe('EventScheduler — week navigation bubbles to onWeekChange (Req 4, component half)', () => {
  it('forward navigation reports a date in the FOLLOWING week and moves the visible week', () => {
    const onWeekChange = vi.fn();
    render(<EventScheduler initialDate={WEEK_N} onWeekChange={onWeekChange} />);

    expect(columnHeaders()).toHaveLength(7);
    fireEvent.click(screen.getByRole('button', { name: /^next$/i }));

    expect(onWeekChange).toHaveBeenCalledTimes(1);
    const reported = onWeekChange.mock.calls[0][0] as Date;
    expect(reported).toBeInstanceOf(Date);
    // The parent clamps + de-dupes on the WEEK, so what matters is which week this lands in.
    expect(mondayOf(reported)).toBe('2026-07-27');
    // …and the grid itself actually moved, not just the callback.
    expect(columnHeaders()?.[0]).toContain('27');
  });

  it('backward navigation reports a date in the PRECEDING week', () => {
    const onWeekChange = vi.fn();
    render(<EventScheduler initialDate={WEEK_N} onWeekChange={onWeekChange} />);

    fireEvent.click(screen.getByRole('button', { name: /^(back|previous|prev)$/i }));

    const reported = onWeekChange.mock.calls[0][0] as Date;
    expect(mondayOf(reported)).toBe('2026-07-13');
  });

  it('does not blow up when the parent supplies no onWeekChange', () => {
    render(<EventScheduler initialDate={WEEK_N} />);
    expect(() =>
      fireEvent.click(screen.getByRole('button', { name: /^next$/i }))
    ).not.toThrow();
  });
});

describe('EventScheduler — day-view entry is a PROP contract (defaultView)', () => {
  // Pinned at the prop rather than at a caller: groupHomePage and gameDetail both produce
  // it (gameDetail's `?date=` arm is DECISION 65-03 EVT-05) and both reach the scheduler
  // through createEvent's `initialVisualView`. Asserting one caller would leave the other
  // unguarded through the rebuild.
  it('renders a SINGLE day column with defaultView="day"', () => {
    render(<EventScheduler initialDate={WEEK_N} defaultView="day" />);
    const headers = columnHeaders();
    expect(headers).toHaveLength(1);
    expect(headers[0]).toContain('22');
  });

  it('renders the full seven-day week by default', () => {
    render(<EventScheduler initialDate={WEEK_N} />);
    expect(columnHeaders()).toHaveLength(7);
  });
});

describe('EventScheduler — controlled selectedSlot renders the summary panel', () => {
  it('shows "Selected Time:" with the formatted range and the duration', () => {
    render(
      <EventScheduler
        initialDate={WEEK_N}
        selectedSlot={{
          start: new Date(2026, 6, 22, 19, 0, 0),
          end: new Date(2026, 6, 22, 21, 30, 0),
        }}
      />
    );

    // Verbatim parity carry — this string is the harness's anchor. Do not reword it.
    expect(screen.getByText('Selected Time:')).toBeInTheDocument();
    expect(
      screen.getByText(/Wednesday, July 22, 7:00 PM\s*-\s*9:30 PM/)
    ).toBeInTheDocument();
    expect(screen.getByText('(2h 30m)')).toBeInTheDocument();
  });

  it('shows the drag-to-select prompt instead when nothing is selected', () => {
    // AMENDED Phase 88.9-41 (S1a): the prompt is now the desktop range caption above the grid
    // (jsdom's default matchMedia answers false, so this is the desktop arm); it is visible
    // (no `invisible` class) while nothing is selected.
    render(<EventScheduler initialDate={WEEK_N} />);
    expect(screen.queryByText('Selected Time:')).not.toBeInTheDocument();
    const caption = screen.getByText(/pick a time range/i);
    expect(caption).toBeInTheDocument();
    expect(caption).not.toHaveClass('invisible');
  });
});

describe('EventScheduler — availability is keyed on the LOCAL date+hour of a UTC slot', () => {
  it('puts the count badge on the local cell the UTC slot converts to', () => {
    render(<EventScheduler initialDate={WEEK_N} heatmapData={heatmapFixture} />);

    // The keyed hour spans two half-hour cells, and since 88.6.1-24 (AT correction 9) each has
    // its OWN name - ":00" and ":30" - so each is found exactly once, and each carries the count.
    expect(EXPECTED_HALF_HOUR_LABEL).not.toBe(EXPECTED_CELL_LABEL);
    const top = screen.getByRole('gridcell', { name: EXPECTED_CELL_LABEL });
    const half = screen.getByRole('gridcell', { name: EXPECTED_HALF_HOUR_LABEL });
    expect(within(top).getByText('3')).toBeInTheDocument();
    expect(within(half).getByText('3')).toBeInTheDocument();
  });

  it('leaves every OTHER cell unannotated (only slots with availability are described)', () => {
    render(<EventScheduler initialDate={WEEK_N} heatmapData={heatmapFixture} />);
    const cells = screen.getAllByRole('gridcell');
    const counted = cells
      .map((el) => el.getAttribute('aria-label') ?? '')
      .filter((name) => COUNTED_NAME_SUFFIX.test(name));
    // Exactly the keyed hour's two half-hours - a stray key would widen this set.
    expect(counted.sort()).toEqual([EXPECTED_CELL_LABEL, EXPECTED_HALF_HOUR_LABEL].sort());
    cells
      .map((el) => el.getAttribute('aria-label') ?? '')
      .filter((name) => !COUNTED_NAME_SUFFIX.test(name))
      .forEach((name) => expect(name).toMatch(PLAIN_NAME_SHAPE));
  });

  it('renders no availability annotations at all when there is no heatmap data', () => {
    // CONFIRM-ONLY on the pre-88.6.1-24 tree: un-annotated cells already carried the plain shape,
    // so this arm cannot go red there; the exactly-two arm above is the discriminating one.
    render(<EventScheduler initialDate={WEEK_N} />);
    const names = screen.getAllByRole('gridcell').map((el) => el.getAttribute('aria-label') ?? '');
    expect(names.length).toBeGreaterThan(0);
    expect(names.filter((name) => COUNTED_NAME_SUFFIX.test(name))).toHaveLength(0);
    names.forEach((name) => expect(name).toMatch(PLAIN_NAME_SHAPE));
  });
});

describe('EventScheduler — every gridcell is a LEAF to assistive tech (88.6.1-24, D-12 / research AT-1)', () => {
  // iOS VoiceOver (WebKit) lands on a labelled gridcell only when it has NO accessible children;
  // with one, it speaks the child instead - the owner heard "05 Mon, 1, row 2, column 1", the
  // count, never the name. So every child of every cell must be hidden, and the name carries the
  // count. The selected slot is placed ON the keyed cell so the cell holds BOTH children.
  it('every child node of every gridcell is an aria-hidden element', () => {
    const start = new Date(
      asLocal.getFullYear(),
      asLocal.getMonth(),
      asLocal.getDate(),
      asLocal.getHours(),
      0,
      0
    );
    const end = new Date(start.getTime() + 30 * 60 * 1000);
    render(
      <EventScheduler initialDate={WEEK_N} heatmapData={heatmapFixture} selectedSlot={{ start, end }} />
    );

    // Anti-vacuity: the keyed cell holds the selection block AND the count badge.
    const keyed = screen.getByRole('gridcell', { name: EXPECTED_CELL_LABEL });
    expect(keyed.childNodes).toHaveLength(2);

    const cells = screen.getAllByRole('gridcell');
    expect(cells.length).toBeGreaterThan(0);
    cells.forEach((cell) =>
      cell.childNodes.forEach((node) => {
        expect(node.nodeType).toBe(Node.ELEMENT_NODE);
        expect((node as Element).getAttribute('aria-hidden'), cell.getAttribute('aria-label') ?? '').toBe('true');
      })
    );
  });

  // 88.9 RULING A pick M2a (88.9-PICKS-A-MINI.json, 2026-11-01): over the committed selection the
  // badge sits on the filled block (--color-btn-primary-bg), where the A5a ink fails, so it takes
  // the button-text ink there and only there. This reads the CLASS each state renders, not
  // getComputedStyle: vitest runs jsdom and loads no stylesheet, so a Tailwind class never
  // resolves to a colour here. The computed white is proven by the token arm of miniPicks test 4
  // (src/app/miniPicks.test.ts ("4. 88.9 M2")); the rendered read is a plan 88.9-16 UAT hand-off.
  it('88.9 M2a — the badge over the committed selection takes text-btn-primary-text; a badge off the selection keeps text-content-primary', () => {
    const start = new Date(
      asLocal.getFullYear(),
      asLocal.getMonth(),
      asLocal.getDate(),
      asLocal.getHours(),
      0,
      0
    );
    const end = new Date(start.getTime() + 30 * 60 * 1000);
    render(
      <EventScheduler initialDate={WEEK_N} heatmapData={heatmapFixture} selectedSlot={{ start, end }} />
    );

    // Anti-vacuity: the keyed :00 cell holds the selection block and a badge showing 3; the :30
    // half cell holds a badge showing 3 and no selection block.
    const keyed = screen.getByRole('gridcell', { name: EXPECTED_CELL_LABEL });
    const half = screen.getByRole('gridcell', { name: EXPECTED_HALF_HOUR_LABEL });
    expect(keyed.querySelector('[data-testid="scheduler-selected-block"]'), 'keyed cell selection block').not.toBeNull();
    expect(half.querySelector('[data-testid="scheduler-selected-block"]'), ':30 cell selection block').toBeNull();
    const keyedBadge = keyed.querySelector('span');
    const halfBadge = half.querySelector('span');
    expect(keyedBadge?.textContent, 'keyed badge text').toBe('3');
    expect(halfBadge?.textContent, ':30 badge text').toBe('3');

    const keyedClasses = Array.from(keyedBadge?.classList ?? []);
    const halfClasses = Array.from(halfBadge?.classList ?? []);
    expect(keyedClasses, 'badge over the committed selection').toContain('text-btn-primary-text');
    expect(keyedClasses, 'badge over the committed selection').not.toContain('text-content-primary');
    expect(halfClasses, 'badge off the selection').toContain('text-content-primary');
    expect(halfClasses, 'badge off the selection').not.toContain('text-btn-primary-text');
  });
});

describe('EventScheduler — scrollToTime, legend and the partial-data note', () => {
  it('mounts with scrollToTime and renders the availability legend', () => {
    expect(() =>
      render(
        <EventScheduler
          initialDate={WEEK_N}
          heatmapData={heatmapFixture}
          scrollToTime={new Date(2026, 6, 22, 18, 0, 0)}
        />
      )
    ).not.toThrow();

    expect(screen.getByText('Availability:')).toBeInTheDocument();
    expect(screen.getByText('More available')).toBeInTheDocument();
  });

  it('names how many members are missing from the data', () => {
    render(<EventScheduler initialDate={WEEK_N} heatmapData={heatmapFixture} />);
    expect(
      screen.getByText(/2 of 6 members haven't shared availability yet/)
    ).toBeInTheDocument();
  });

  it('says so plainly when nobody has shared availability', () => {
    render(
      <EventScheduler
        initialDate={WEEK_N}
        heatmapData={{ totalMembers: 0, totalGroupMembers: 6, membersWithoutDataCount: 0, slots: [] }}
      />
    );
    expect(screen.getByText('No one has shared availability yet')).toBeInTheDocument();
    // The legend is availability-gated — no data, no legend.
    expect(screen.queryByText('Availability:')).not.toBeInTheDocument();
  });
});

describe('EventScheduler — initialDate re-syncs the visible week AFTER mount', () => {
  // Phase 71.2 poll-CTA anchor. `initialDate` is a HYBRID contract: it seeds the calendar at
  // mount AND re-anchors it whenever the parent changes it. A rebuild that treats it as a
  // mount-only seed leaves the poll CTA pointing at the wrong week with no other symptom.
  it('moves the visible week when the parent hands it a later initialDate', () => {
    const { rerender } = render(<EventScheduler initialDate={WEEK_N} />);
    expect(columnHeaders()?.[0]).toContain('20');

    rerender(<EventScheduler initialDate={WEEK_N_PLUS_2} />);

    const headers = columnHeaders();
    expect(headers).toHaveLength(7);
    expect(headers[0]).toContain('03');
    expect(headers.some((h) => h?.includes('20 Mon'))).toBe(false);
  });

  it('re-syncs in DAY view too (the gameDetail ?date= arm, DECISION 65-03 EVT-05)', () => {
    const { rerender } = render(<EventScheduler initialDate={WEEK_N} defaultView="day" />);
    expect(columnHeaders()?.[0]).toContain('22');

    rerender(<EventScheduler initialDate={WEEK_N_PLUS_2} defaultView="day" />);

    const headers = columnHeaders();
    expect(headers).toHaveLength(1);
    expect(headers[0]).toContain('05');
  });

  it('a SAME-VALUE initialDate with a new identity does NOT undo a navigation (88.6-52 task 3, DR-1)', () => {
    // The parent re-emits its anchor as a FRESH `Date` after every heatmap fetch — on the prefill
    // and poll paths that is the ORIGINAL week's date, identical in value. Keyed on identity, the
    // re-sync fired and snapped the grid back to where the user started.
    const { rerender } = render(<EventScheduler initialDate={WEEK_N} />);
    fireEvent.click(screen.getByRole('button', { name: /^next$/i }));
    expect(columnHeaders()?.[0]).toContain('27');

    rerender(<EventScheduler initialDate={new Date(WEEK_N.getTime())} />);

    expect(columnHeaders()?.[0]).toContain('27');
    expect(columnHeaders().some((h) => h?.includes('20 Mon'))).toBe(false);
  });
});

// =========================================================================================
// Plan 88.1-09 — SPEC Req 6 (keyboard + ARIA) and the rebuilt chrome.
// =========================================================================================

/** The grid is 28 rows (30-minute slots over 10:00-23:59) by `days` columns. */
const SLOT_ROWS = 28;
const gridcells = () => screen.getAllByRole('gridcell');
/** Cell at (row, col) in DOM order — the grid renders row-major. */
const cellAt = (row: number, col: number, cols: number) => gridcells()[row * cols + col];

const button = (name: RegExp) => screen.getByRole('button', { name });

describe('EventScheduler — roving keyboard navigation moves REAL DOM focus (Req 6)', () => {
  // The `WeekGrid.test.tsx:79` idiom (anchor `arrow keys move REAL DOM focus`), on the composed
  // scheduler: focus a gridcell, fire a
  // nav key, assert `document.activeElement` actually MOVED. A tabIndex shuffle is not the
  // guarantee — the guarantee is that a keyboard user's focus ring is on the cell they navigated
  // to. The handler under test is `useHeatmapCell`'s; this proves the rebuild WIRED it, which is
  // exactly what the outgoing implementation never did.
  // DEF-88.1-10-01 (RESOLVED 2026-08-24, recorded here because THIS is the test that surfaced it):
  // this case passes alone in ~12.6s and used to expire against vitest's 5000ms default whenever
  // the whole directory ran in parallel on a 4-core machine. Plan 88.1-18 was routed to fix it with
  // a per-test timeout argument, but the owner had already ruled the other way in the interim —
  // `vitest.config.mts` now carries a suite-wide `testTimeout: 20000` (FE commit `7fb52e6`), chosen
  // OVER per-test arguments because the same flake had spread to four files. So there is
  // deliberately NO timeout argument here: adding one would shadow the ceiling the owner picked and
  // hide the next instance of the same problem. If this expires again, the number to look at is in
  // `vitest.config.mts`, not on this line.
  it('walks the full eight-key set across the WEEK arm', () => {
    render(<EventScheduler initialDate={WEEK_N} />);
    const cols = 7;

    cellAt(0, 0, cols).focus();
    expect(document.activeElement).toBe(cellAt(0, 0, cols));

    fireEvent.keyDown(document.activeElement as HTMLElement, { key: 'ArrowRight' });
    expect(document.activeElement).toBe(cellAt(0, 1, cols));

    fireEvent.keyDown(document.activeElement as HTMLElement, { key: 'ArrowDown' });
    expect(document.activeElement).toBe(cellAt(1, 1, cols));

    fireEvent.keyDown(document.activeElement as HTMLElement, { key: 'ArrowLeft' });
    expect(document.activeElement).toBe(cellAt(1, 0, cols));

    fireEvent.keyDown(document.activeElement as HTMLElement, { key: 'ArrowUp' });
    expect(document.activeElement).toBe(cellAt(0, 0, cols));

    fireEvent.keyDown(document.activeElement as HTMLElement, { key: 'End' });
    expect(document.activeElement).toBe(cellAt(0, cols - 1, cols));

    fireEvent.keyDown(document.activeElement as HTMLElement, { key: 'Home' });
    expect(document.activeElement).toBe(cellAt(0, 0, cols));

    fireEvent.keyDown(document.activeElement as HTMLElement, { key: 'PageDown' });
    expect(document.activeElement).toBe(cellAt(SLOT_ROWS - 1, 0, cols));

    fireEvent.keyDown(document.activeElement as HTMLElement, { key: 'PageUp' });
    expect(document.activeElement).toBe(cellAt(0, 0, cols));
  });

  it('walks the vertical keys in the DAY arm, and the horizontal keys correctly do not move', () => {
    // The day arm is ONE column, so ArrowLeft/ArrowRight/Home/End have nowhere to go. That is the
    // hook's clamp behaving, not a gap: asserting focus STAYS is the honest contract for a
    // single-column grid, and it is what catches a rebuild that lets focus escape the grid.
    render(<EventScheduler initialDate={WEEK_N} defaultView="day" />);
    const cols = 1;
    expect(gridcells()).toHaveLength(SLOT_ROWS);

    cellAt(0, 0, cols).focus();
    fireEvent.keyDown(document.activeElement as HTMLElement, { key: 'ArrowDown' });
    expect(document.activeElement).toBe(cellAt(1, 0, cols));

    fireEvent.keyDown(document.activeElement as HTMLElement, { key: 'PageDown' });
    expect(document.activeElement).toBe(cellAt(SLOT_ROWS - 1, 0, cols));

    fireEvent.keyDown(document.activeElement as HTMLElement, { key: 'ArrowUp' });
    expect(document.activeElement).toBe(cellAt(SLOT_ROWS - 2, 0, cols));

    fireEvent.keyDown(document.activeElement as HTMLElement, { key: 'PageUp' });
    expect(document.activeElement).toBe(cellAt(0, 0, cols));

    for (const key of ['ArrowLeft', 'ArrowRight', 'Home', 'End']) {
      fireEvent.keyDown(document.activeElement as HTMLElement, { key });
      expect(document.activeElement).toBe(cellAt(0, 0, cols));
    }
  });
});

describe('EventScheduler — keyboard commit reaches onTimeSelected (Req 6)', () => {
  it('Enter on a focused cell commits that 30-minute slot in the WEEK arm', () => {
    const onTimeSelected = vi.fn();
    render(<EventScheduler initialDate={WEEK_N} onTimeSelected={onTimeSelected} />);

    // (row 2, col 2) = the third half-hour slot (11:00) on the Wednesday of WEEK_N's Monday week.
    cellAt(2, 2, 7).focus();
    fireEvent.keyDown(document.activeElement as HTMLElement, { key: 'Enter' });

    expect(onTimeSelected).toHaveBeenCalledTimes(1);
    const [start, end] = onTimeSelected.mock.calls[0] as [Date, Date];
    const monday = startOfWeek(WEEK_N, { weekStartsOn: 1 });
    expect(start).toEqual(new Date(addDays(monday, 2).setHours(11, 0, 0, 0)));
    expect(end).toEqual(new Date(addDays(monday, 2).setHours(11, 30, 0, 0)));
  });

  it('Space commits in the DAY arm, on the displayed day', () => {
    const onTimeSelected = vi.fn();
    render(
      <EventScheduler initialDate={WEEK_N} defaultView="day" onTimeSelected={onTimeSelected} />
    );

    cellAt(1, 0, 1).focus();
    fireEvent.keyDown(document.activeElement as HTMLElement, { key: ' ' });

    const [start, end] = onTimeSelected.mock.calls[0] as [Date, Date];
    expect(start).toEqual(new Date(startOfDay(WEEK_N).setHours(10, 30, 0, 0)));
    expect(end).toEqual(new Date(startOfDay(WEEK_N).setHours(11, 0, 0, 0)));
  });

  it('a non-select key commits nothing', () => {
    const onTimeSelected = vi.fn();
    render(<EventScheduler initialDate={WEEK_N} onTimeSelected={onTimeSelected} />);
    cellAt(0, 0, 7).focus();
    fireEvent.keyDown(document.activeElement as HTMLElement, { key: 'a' });
    expect(onTimeSelected).not.toHaveBeenCalled();
  });
});

describe('EventScheduler — the ARIA scaffold survives the rebuild (Req 6)', () => {
  it('exposes grid / row / columnheader / gridcell, and every cell is named', () => {
    render(<EventScheduler initialDate={WEEK_N} heatmapData={heatmapFixture} />);

    expect(screen.getByRole('grid')).toBeInTheDocument();
    // Header row + 28 slot rows.
    expect(screen.getAllByRole('row')).toHaveLength(SLOT_ROWS + 1);
    expect(screen.getAllByRole('columnheader')).toHaveLength(7);

    const cells = gridcells();
    expect(cells).toHaveLength(SLOT_ROWS * 7);
    for (const cell of cells) {
      expect(cell.getAttribute('aria-label')).toBeTruthy();
    }
  });
});

/*
 * COVERAGE NOTE 2026-08-22 (adversarial review, carried into the code): this axe pin executes in
 * WAVE 3 — two waves before the phone fork and `SchedulerWeekStrip` exist (plan 88.1-12, wave 5).
 * As of today it audits the DESKTOP arm only, while SPEC Req 6's target is "both views" and the
 * phone arm is the primary surface under the phone-forward tenet.
 *
 * It is therefore written PARAMETERIZED OVER THE FORK rather than as a single desktop render:
 * plan 88.1-12 adds `{ name: 'phone', hoverNone: true, maxWidth: 375 }` to the table below and
 * this pin takes the phone composition with no rewrite. A phone entry is deliberately NOT added
 * now — with no fork in the component it would render the identical desktop tree and read as
 * phone coverage that does not exist.
 *
 * A GREEN RUN HERE IS NOT EVIDENCE ABOUT THE PHONE ARM. Plan 88.1-12's acceptance carries the
 * obligation to re-run axe against the shipped phone composition (strip + single-day column);
 * do not report Req 6 as met on this pin alone.
 *
 * PLAN 88.1-12 (wave 5), DISCHARGING THE ABOVE: the fork now exists, so the phone entry is added
 * below exactly as the note was written for — no rewrite of the pin, one table row. The phone arm
 * it audits is the SHIPPED composition: `SchedulerWeekStrip`'s tablist above a single-day column
 * carrying `role="tabpanel"`, with no week/day toggle. The obligation is therefore discharged
 * HERE and not before; a run of this file from plan 88.1-09 or 88.1-11 still proves only desktop.
 */
type AxeViewport = { name: string; hoverNone: boolean; maxWidth: number };
const AXE_VIEWPORTS: AxeViewport[] = [
  { name: 'desktop', hoverNone: false, maxWidth: 1280 },
  { name: 'phone', hoverNone: true, maxWidth: 375 },
];

/** Answer the media queries the fork will branch on, per viewport. */
function stubMatchMedia({ hoverNone, maxWidth }: AxeViewport) {
  const original = window.matchMedia;
  window.matchMedia = ((query: string) => {
    // AMENDED Phase 89.6-06 (phone-query): the phone query is matched on the hook's own constant
    // and answered by the viewport (768 = 48rem at the 16px default), chosen OVER parsing a px
    // value out of the query: the query is rem now, so the parse found nothing and the phone arm
    // rendered the desktop grid. Never a bare match on the constant: this stub also serves the
    // desktop viewport, which must answer false.
    const matches = query === PHONE_MEDIA_QUERY ? maxWidth < 768 : query.includes('hover: none') ? hoverNone : false;
    return {
      matches,
      media: query,
      onchange: null,
      addEventListener: () => {},
      removeEventListener: () => {},
      addListener: () => {},
      removeListener: () => {},
      dispatchEvent: () => false,
    } as unknown as MediaQueryList;
  }) as typeof window.matchMedia;
  return () => {
    window.matchMedia = original;
  };
}

describe.each(AXE_VIEWPORTS)('EventScheduler — axe on the $name arm (Req 6)', (viewport) => {
  it('reports no violations across the grid, the nav controls and the view toggle', async () => {
    const restore = stubMatchMedia(viewport);
    try {
      const { container } = render(
        <EventScheduler
          initialDate={WEEK_N}
          heatmapData={heatmapFixture}
          selectedSlot={{
            start: new Date(2026, 6, 22, 19, 0, 0),
            end: new Date(2026, 6, 22, 21, 30, 0),
          }}
        />
      );
      // DECISION quick-261020-tz3 (VO-P2-5): the full axe run here keeps every rule EXCEPT the
      // best-practice `empty-table-header` (impact minor), chosen OVER keeping it and reverting the
      // day header to an exposed text child. That rule's only check is `has-visible-text`, which
      // counts AT-visible subtree text and IGNORES the header's aria-label — while iOS VoiceOver
      // honours the label only when the header has NO accessible children (WebKit's ColumnHeader
      // rule; owner's iPhone walk 2026-10-20 heard "zero two mon"). The two cannot both hold. In its
      // place this test pins the property the rule exists for: every day columnheader has a
      // non-empty name, and it is the focusable leaf iOS lands on. WCAG 4.1.2 stays fully audited
      // (the rule is not in that set). Re-enabling the rule is a decision, not a cleanup.
      expect(
        await axe(container, { rules: { 'empty-table-header': { enabled: false } } })
      ).toHaveNoViolations();
      const dayHeaders = within(container).getAllByRole('columnheader');
      expect(dayHeaders.length).toBeGreaterThan(0);
      // 89.6-06 (phone-query): the arm really is the one the viewport names. One day column on the
      // phone arm, seven on the desktop arm; a stub that stops answering the hook's query would
      // render the desktop grid on the phone arm and this audit would pass on the wrong tree.
      expect(dayHeaders).toHaveLength(viewport.name === 'phone' ? 1 : 7);
      for (const header of dayHeaders) {
        expect(header.getAttribute('aria-label') ?? '').toMatch(/^[A-Z][a-z]+day \d{1,2}$/);
        expect(header).toHaveAttribute('tabindex', '-1');
      }
    } finally {
      restore();
    }
  }, 30000);
});

describe('EventScheduler — day-arm navigation steps ONE day, in both directions', () => {
  // The plan-01 and plan-07 pins only ever exercised the WEEK arm forwards and backwards, plus a
  // single forward day step inside the Layer-3 same-week case. This closes the asymmetry: the day
  // arm must step by a day in BOTH directions and bubble each step, so the parent's
  // `resolveWeekNav` gets the chance to skip (same week) or re-fetch (crossed a boundary).
  it('next renders the FOLLOWING day and reports it', () => {
    const onWeekChange = vi.fn();
    render(<EventScheduler initialDate={WEEK_N} defaultView="day" onWeekChange={onWeekChange} />);
    expect(columnHeaders()).toEqual([format(WEEK_N, 'dd EEE')]);

    fireEvent.click(button(/^next$/i));

    expect(columnHeaders()).toEqual([format(addDays(WEEK_N, 1), 'dd EEE')]);
    expect(onWeekChange).toHaveBeenCalledTimes(1);
    expect(isoDay(onWeekChange.mock.calls[0][0] as Date)).toBe(isoDay(addDays(WEEK_N, 1)));
  });

  it('previous renders the PRIOR day and reports it', () => {
    const onWeekChange = vi.fn();
    render(<EventScheduler initialDate={WEEK_N} defaultView="day" onWeekChange={onWeekChange} />);

    fireEvent.click(button(/^(back|previous|prev)$/i));

    expect(columnHeaders()).toEqual([format(addDays(WEEK_N, -1), 'dd EEE')]);
    expect(isoDay(onWeekChange.mock.calls[0][0] as Date)).toBe(isoDay(addDays(WEEK_N, -1)));
  });

  it('toggling week -> day -> week keeps the stepped-to date (the toggle never writes it)', () => {
    render(<EventScheduler initialDate={WEEK_N} defaultView="day" />);

    fireEvent.click(button(/^next$/i)); // Thu 23 Jul
    fireEvent.click(button(/^week$/i));

    // The displayed week is the one CONTAINING the stepped-to day, not a reset to `initialDate`.
    expect(columnHeaders()).toHaveLength(7);
    expect(columnHeaders()[0]).toBe(format(startOfWeek(addDays(WEEK_N, 1), { weekStartsOn: 1 }), 'dd EEE'));

    fireEvent.click(button(/^day$/i));
    expect(columnHeaders()).toEqual([format(addDays(WEEK_N, 1), 'dd EEE')]);
  });
});

describe('EventScheduler — the carried Today control returns to the current week/day', () => {
  // DECISION Phase 88.1-09 (owner ruling 2026-08-22): the outgoing toolbar rendered a Today
  // control for free, so it is in shipped UI and must not silently vanish in a rebuild whose
  // promise is parity. It routes through the same nav path as Next/Back, so the parent sees an
  // ordinary navigation.
  const todayMonday = () => format(startOfWeek(new Date(), { weekStartsOn: 1 }), 'dd EEE');

  it('returns the WEEK arm from a navigated-away week and reports today', () => {
    const onWeekChange = vi.fn();
    render(<EventScheduler initialDate={WEEK_N} onWeekChange={onWeekChange} />);
    fireEvent.click(button(/^next$/i));
    expect(columnHeaders()[0]).not.toBe(todayMonday());

    fireEvent.click(button(/^today$/i));

    expect(columnHeaders()[0]).toBe(todayMonday());
    const reported = onWeekChange.mock.calls.at(-1)?.[0] as Date;
    expect(isoDay(reported)).toBe(isoDay(new Date()));
  });

  it('returns the DAY arm to today and reports it', () => {
    const onWeekChange = vi.fn();
    render(<EventScheduler initialDate={WEEK_N} defaultView="day" onWeekChange={onWeekChange} />);
    expect(columnHeaders()).toEqual([format(WEEK_N, 'dd EEE')]);

    fireEvent.click(button(/^today$/i));

    expect(columnHeaders()).toEqual([format(new Date(), 'dd EEE')]);
    expect(isoDay(onWeekChange.mock.calls.at(-1)?.[0] as Date)).toBe(isoDay(new Date()));
  });
});

describe('EventScheduler — the committed selection is a FILLED block ON the grid', () => {
  /* The outgoing implementation rendered the committed slot as a filled block via its event
     styler (primary background, white text). That block is a LIVE surface — the user's visual
     confirmation of the time they picked — and the plan-01 pin on the `Selected Time:` panel is a
     DIFFERENT element that stays green whether or not the block exists. So it gets its own pin.

     It is asserted by test id + its background TOKEN rather than by class-string equality, and
     deliberately NOT by geometry (jsdom has no layout — P7). The count of covered cells is the
     discriminating part: a block rendered once, or over the whole column, fails. */
  const start = new Date(2026, 6, 22, 19, 0, 0); // Wed 19:00
  const end = new Date(2026, 6, 22, 21, 30, 0); // -> 21:30, i.e. five 30-minute cells

  it('fills exactly the cells the selected range covers, on the primary token', () => {
    render(<EventScheduler initialDate={WEEK_N} selectedSlot={{ start, end }} />);

    const blocks = screen.getAllByTestId('scheduler-selected-block');
    expect(blocks).toHaveLength(5);
    for (const block of blocks) {
      expect(block.style.backgroundColor).toBe('var(--color-btn-primary-bg)');
    }
    // The block sits inside the cell for 19:00 on the Wednesday column (row 18, col 2).
    expect(cellAt(18, 2, 7)).toContainElement(blocks[0]);
  });

  it('renders no block at all when nothing is selected', () => {
    render(<EventScheduler initialDate={WEEK_N} />);
    expect(screen.queryAllByTestId('scheduler-selected-block')).toHaveLength(0);
  });

  it('is a SEPARATE surface from the "Selected Time:" panel, not a substitute for it', () => {
    render(<EventScheduler initialDate={WEEK_N} selectedSlot={{ start, end }} />);
    expect(screen.getByText('Selected Time:')).toBeInTheDocument();
    expect(screen.getAllByTestId('scheduler-selected-block').length).toBeGreaterThan(0);
  });
});

// =========================================================================================
// Plan 88.1-11 — the drag RANGE machine, the live rectangle, and the gesture-accurate prompt.
// =========================================================================================

/*
 * WHY THESE PINS EXIST AT ALL — RESEARCH P6, stated plainly: the calendar library supplied
 * mouse drag-select for free (`selectable` + `onSelectSlot` gave a start/end PAIR). WeekGrid
 * supplies per-cell paint, which is a different gesture. Building only the touch arm would leave
 * DESKTOP DRAG SILENTLY BROKEN and nothing else in the suite would notice — every other pin here
 * commits through the keyboard or through the controlled `selectedSlot` prop.
 *
 * HOW A DRAG IS DRIVEN IN JSDOM, and what that does and does NOT prove.
 *
 * `document.elementFromPoint` is NOT IMPLEMENTED by jsdom (probed this session: it is
 * `undefined`), and the gesture machine resolves every target through it. So the pins below
 * install a resolver stub that maps a synthetic client point to a chosen cell — `clientX` is the
 * COLUMN index and `clientY` is the ROW index, by construction.
 *
 * This is deliberately NOT the trap `DECISION Phase 88.1-07 Task 2` warns about in
 * `createEvent.integration.test.tsx` (anchor: DECISION Phase 88.1-07 Task 2). That warning is
 * about stubbing geometry and then
 * letting a slot be DERIVED from it — the library divided by the height of a zero-height rect,
 * so the pin would have "passed" on a slot no user could have clicked. Nothing here reads
 * layout: `pointResolver` walks `closest('[data-coord]')` and reads an attribute this repo
 * authored. The point-to-cell mapping is stated by the test rather than measured, so what is
 * pinned is the STATE MACHINE and the coordinate->time derivation — anchor, extend, normalize,
 * commit once — and nothing about pixels.
 *
 * WHAT IS THEREFORE NOT PINNED HERE, and where it lives instead (plan 88.1-14, at 375x667):
 *   - that a real finger at a real pixel lands on the cell under it;
 *   - the rectangle's POSITION and SIZE (P7 — every box in jsdom is zero, so a geometry
 *     assertion here would pass on zeroes and prove nothing). Its PRESENCE and its class
 *     contract are pinned; its behaviour is Playwright's.
 *   - all gesture TIMING (P5). No pin below asserts the long-press threshold, or any other
 *     duration. The shipped 250ms and the owner-ruled 300ms differ ON PURPOSE, and a pin on the
 *     number would go red and invite someone to "fix" the rebuild backwards.
 */

/** Map a synthetic client point to a grid cell: clientX = column, clientY = row. */
function stubPointResolution() {
  const doc = document as Document & {
    elementFromPoint?: (x: number, y: number) => Element | null;
  };
  const original = doc.elementFromPoint;
  doc.elementFromPoint = (x: number, y: number) =>
    document.querySelector(`[data-coord="${y}:${x}"]`);
  return () => {
    doc.elementFromPoint = original;
  };
}

const POINTER = { pointerId: 1, pointerType: 'mouse' } as const;
const grid = () => screen.getByRole('grid');

/** Fire one pointer event at the cell (row, col) — see the coordinate convention above. */
function pointerAt(
  kind: 'pointerDown' | 'pointerMove' | 'pointerUp' | 'pointerCancel',
  row: number,
  col: number
) {
  fireEvent[kind](grid(), { ...POINTER, clientX: col, clientY: row });
}

describe('EventScheduler — mouse drag selects a RANGE and commits once (P6 regression guard)', () => {
  let restoreResolver: () => void;
  beforeEach(() => {
    restoreResolver = stubPointResolution();
  });
  afterEach(() => restoreResolver());

  const monday = startOfWeek(WEEK_N, { weekStartsOn: 1 });
  /** Wall-clock time of grid row `row` on day column `col` (10:00 start, 30-minute slots). */
  const slotTime = (row: number, col: number) =>
    new Date(addDays(monday, col).setHours(10 + Math.floor(row / 2), (row % 2) * 30, 0, 0));

  it('commits ONE start/end pair spanning every crossed slot', () => {
    const onTimeSelected = vi.fn();
    render(<EventScheduler initialDate={WEEK_N} onTimeSelected={onTimeSelected} />);

    pointerAt('pointerDown', 4, 2); // Wed 12:00
    pointerAt('pointerMove', 5, 2);
    pointerAt('pointerMove', 7, 2); // …through Wed 13:30
    pointerAt('pointerUp', 7, 2);

    expect(onTimeSelected).toHaveBeenCalledTimes(1);
    const [start, end] = onTimeSelected.mock.calls[0] as [Date, Date];
    expect(start).toEqual(slotTime(4, 2));
    // The range CLOSES the last crossed slot rather than starting it — 13:30 + 30 min.
    expect(end).toEqual(slotTime(8, 2));
  });

  it('normalizes a BACKWARDS drag to start < end (T-88.1-29)', () => {
    const onTimeSelected = vi.fn();
    render(<EventScheduler initialDate={WEEK_N} onTimeSelected={onTimeSelected} />);

    pointerAt('pointerDown', 7, 2); // anchor LATE…
    pointerAt('pointerMove', 4, 2); // …drag EARLIER
    pointerAt('pointerUp', 4, 2);

    expect(onTimeSelected).toHaveBeenCalledTimes(1);
    const [start, end] = onTimeSelected.mock.calls[0] as [Date, Date];
    expect(start).toEqual(slotTime(4, 2));
    expect(end).toEqual(slotTime(8, 2));
    expect(start.getTime()).toBeLessThan(end.getTime());
  });

  it('commits NOTHING mid-drag — not per cell, not on the anchor', () => {
    const onTimeSelected = vi.fn();
    render(<EventScheduler initialDate={WEEK_N} onTimeSelected={onTimeSelected} />);

    pointerAt('pointerDown', 4, 2);
    expect(onTimeSelected).not.toHaveBeenCalled();

    for (const row of [5, 6, 7, 8]) {
      pointerAt('pointerMove', row, 2);
      expect(onTimeSelected).not.toHaveBeenCalled();
    }

    pointerAt('pointerUp', 8, 2);
    expect(onTimeSelected).toHaveBeenCalledTimes(1);
  });

  it('a click with no movement still commits the single slot under the pointer', () => {
    // The tap path must survive the range machine: this is what plan 88.1-09 shipped and what a
    // user does most often. Degenerate range = one slot.
    const onTimeSelected = vi.fn();
    render(<EventScheduler initialDate={WEEK_N} onTimeSelected={onTimeSelected} />);

    pointerAt('pointerDown', 6, 3);
    pointerAt('pointerUp', 6, 3);

    expect(onTimeSelected).toHaveBeenCalledTimes(1);
    const [start, end] = onTimeSelected.mock.calls[0] as [Date, Date];
    expect(start).toEqual(slotTime(6, 3));
    expect(end).toEqual(slotTime(7, 3));
  });

  it('pointercancel commits nothing (the browser took the gesture)', () => {
    const onTimeSelected = vi.fn();
    render(<EventScheduler initialDate={WEEK_N} onTimeSelected={onTimeSelected} />);

    pointerAt('pointerDown', 4, 2);
    pointerAt('pointerMove', 7, 2);
    pointerAt('pointerCancel', 7, 2);

    expect(onTimeSelected).not.toHaveBeenCalled();
  });

  it('a drag that starts off-grid (the gutter, a header) commits nothing', () => {
    const onTimeSelected = vi.fn();
    render(<EventScheduler initialDate={WEEK_N} onTimeSelected={onTimeSelected} />);

    // Column -1 resolves to no `[data-coord]` element at all.
    pointerAt('pointerDown', 4, -1);
    pointerAt('pointerUp', 4, -1);

    expect(onTimeSelected).not.toHaveBeenCalled();
  });
});

describe('EventScheduler — the live selection rectangle (DECISION Phase 88-27, D-32 bucket A)', () => {
  let restoreResolver: () => void;
  beforeEach(() => {
    restoreResolver = stubPointResolution();
  });
  afterEach(() => restoreResolver());

  const rect = () => screen.queryByTestId('scheduler-drag-rect');

  it('appears while the drag is live and disappears on commit', () => {
    render(<EventScheduler initialDate={WEEK_N} />);
    expect(rect()).not.toBeInTheDocument();

    pointerAt('pointerDown', 4, 2);
    expect(rect()).toBeInTheDocument();

    pointerAt('pointerMove', 7, 2);
    expect(rect()).toBeInTheDocument();

    pointerAt('pointerUp', 7, 2);
    expect(rect()).not.toBeInTheDocument();
  });

  it('has a 2px border and NO FILL, and never eats the drag it is drawing', () => {
    // The class contract, not the geometry (P7). The no-fill half is the load-bearing one: an
    // opaque fill would hide the very cells the drag is selecting, which is what D-32 bucket A
    // rejected. A future "completion" that adds a background makes this pin red on purpose.
    render(<EventScheduler initialDate={WEEK_N} />);
    pointerAt('pointerDown', 4, 2);

    // AMENDED Phase 89.6-24 (drag-edge): the edge is the primary ink with a card-colour line just
    // inside it (was the primary fill, under 3.0 on most grounds); the ratios are pinned in
    // src/app/tokenContrast.test.ts ("89.6-24 drag-edge: the rectangle keeps border-2"). Whole-class reads.
    const el = rect() as HTMLElement;
    const tokens = el.className.split(/\s+/);
    expect(tokens).toContain('border-2');
    expect(tokens).toEqual(expect.arrayContaining(['border-content-primary', 'outline', 'outline-1', '-outline-offset-[3px]', 'outline-surface-card']));
    expect(tokens).not.toContain('border-btn-primary');
    expect(tokens.filter((token) => token.startsWith('bg-'))).toEqual([]);
    expect(el.className).toContain('pointer-events-none');
    expect(el.style.backgroundColor).toBe('');
    expect(el.getAttribute('aria-hidden')).toBe('true');

    pointerAt('pointerUp', 4, 2);
  });

  it('is a DIFFERENT surface from the committed selection block', () => {
    // Two states, two treatments: in-progress = border only, committed = filled. Merging them is
    // the regression both DECISION markers exist to prevent.
    render(
      <EventScheduler
        initialDate={WEEK_N}
        selectedSlot={{ start: new Date(2026, 6, 22, 19, 0, 0), end: new Date(2026, 6, 22, 19, 30, 0) }}
      />
    );
    expect(screen.getAllByTestId('scheduler-selected-block').length).toBeGreaterThan(0);
    expect(rect()).not.toBeInTheDocument();
  });
});

describe('EventScheduler — the prompt names the gesture the DEVICE can perform (Req 5, UI-SPEC)', () => {
  // Asserted on the RENDERED STRING, never on a viewport measurement (P7: jsdom has no layout).
  // The fork is a matchMedia state fork precisely so this is answerable at all — see the
  // DECISION markers in `src/lib/hooks/usePhoneViewport.ts` (DECISION Phase 88.6.1-09 /
  // DECISION Phase 88.1-11).
  // 88.9 S1a (owner pick, 88.9-PICKS-B8C.json): the prompt is a one-line caption ABOVE the grid naming the range.
  const PHONE_COPY = 'Tap and hold a time, then drag to pick how long';
  const DESKTOP_COPY = 'Click and drag to pick a time range';

  it('says tap-and-hold at md and below', () => {
    const restore = stubMatchMedia({ name: 'phone', hoverNone: true, maxWidth: 375 });
    try {
      render(<EventScheduler initialDate={WEEK_N} />);
      expect(screen.getByText(PHONE_COPY)).toBeInTheDocument();
      expect(screen.queryByText(DESKTOP_COPY)).not.toBeInTheDocument();
    } finally {
      restore();
    }
  });

  it('says click-and-drag a range above md', () => {
    const restore = stubMatchMedia({ name: 'desktop', hoverNone: false, maxWidth: 1280 });
    try {
      render(<EventScheduler initialDate={WEEK_N} />);
      expect(screen.getByText(DESKTOP_COPY)).toBeInTheDocument();
      expect(screen.queryByText(PHONE_COPY)).not.toBeInTheDocument();
    } finally {
      restore();
    }
  });

  it('X39 (88.9-57): the caption stays visible and spoken once a slot is selected, on either arm', () => {
    // Owner ruling 52-X39 (2026-11-13: "I don't think it needs to disappear. With it gone, it just
    // looks like a wide space."): the caption's p stays MOUNTED, VISIBLE and exposed to assistive
    // tech after the commit. It amends R-P5 (2026-11-08), which kept the line but hid the text.
    // The grid still does not move (same node, same line box); the OTHER arm's string is absent.
    for (const [viewport, own, other] of [
      [{ name: 'phone', hoverNone: true, maxWidth: 375 }, PHONE_COPY, DESKTOP_COPY],
      [{ name: 'desktop', hoverNone: false, maxWidth: 1280 }, DESKTOP_COPY, PHONE_COPY],
    ] as const) {
      const restore = stubMatchMedia(viewport);
      try {
        render(
          <EventScheduler
            initialDate={WEEK_N}
            selectedSlot={{ start: new Date(2026, 6, 22, 19, 0, 0), end: new Date(2026, 6, 22, 21, 30, 0) }}
          />
        );
        const caption = screen.getByText(own);
        expect(caption.tagName).toBe('P');
        expect(caption).not.toHaveClass('invisible');
        expect(caption).not.toHaveAttribute('aria-hidden');
        expect(caption).toHaveClass('text-sm');
        expect(caption).toHaveClass('text-content-secondary');
        expect(screen.queryByText(other)).not.toBeInTheDocument();
      } finally {
        restore();
        cleanup();
      }
    }
  });

  it('S1a (88.9): the range caption sits above the grid and names the range', () => {
    // Owner pick S1a (88.9-PICKS-B8C.json, page 8c): ONE plain 14px caption ABOVE the strip-and-grid
    // block, no box, no padding, naming the RANGE on each device arm. Then the commit as the parent
    // performs it (EventScheduler is controlled: `onTimeSelected` reports the range and the parent
    // passes it back as `selectedSlot`): the SAME p survives, still visible and still spoken
    // (owner ruling 52-X39, plan 88.9-57, amending R-P5's hidden reserved line).
    // jsdom has no layout, so the same-node read is the offsetTop-independent proof that the line
    // box is kept and the grid does not move.
    const GRID_NAME = 'Group availability by day and time';
    for (const [viewport, own] of [
      [{ name: 'phone', hoverNone: true, maxWidth: 375 }, PHONE_COPY],
      [{ name: 'desktop', hoverNone: false, maxWidth: 1280 }, DESKTOP_COPY],
    ] as const) {
      const restore = stubMatchMedia(viewport);
      try {
        const { rerender } = render(<EventScheduler initialDate={WEEK_N} />);
        const caption = screen.getByText(own);
        expect(caption.tagName).toBe('P');
        expect(caption).toHaveClass('text-sm');
        expect(caption).toHaveClass('text-content-secondary');
        expect(caption).not.toHaveClass('p-4');
        expect(caption).not.toHaveClass('invisible');
        expect(caption).not.toHaveAttribute('aria-hidden');
        expect(caption.closest('.bg-surface-page')).toBeNull();
        const grid = screen.getByRole('grid', { name: GRID_NAME });
        expect(caption.compareDocumentPosition(grid) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

        rerender(
          <EventScheduler
            initialDate={WEEK_N}
            selectedSlot={{ start: new Date(2026, 6, 22, 19, 0, 0), end: new Date(2026, 6, 22, 21, 30, 0) }}
          />
        );
        const kept = screen.getByText(own);
        expect(kept).toBe(caption);
        expect(kept).not.toHaveClass('invisible');
        expect(kept).not.toHaveAttribute('aria-hidden');
        expect(screen.getByRole('grid', { name: GRID_NAME })).toBeInTheDocument();
      } finally {
        restore();
        cleanup();
      }
    }
  });
});

describe('EventScheduler — 52-X38 no text selection (88.9-57)', () => {
  // Owner, 2026-11-13: a desktop drag highlighted the numbers and the times. The guard is one CSS
  // class on the scheduler's own grid panel. The shared WeekGrid is not edited, so the grid node
  // itself must not carry it. The rendered proof is on CI:
  // e2e/event-scheduler-touch.spec.ts ("X38 (88.9-57): a mouse drag across the grid selects no page text").
  it('X38 (88.9-57): the grid panel takes no text selection — select-none on the scheduler panel, not on the shared WeekGrid', () => {
    for (const viewport of [
      { name: 'phone', hoverNone: true, maxWidth: 375 },
      { name: 'desktop', hoverNone: false, maxWidth: 1280 },
    ] as const) {
      const restore = stubMatchMedia(viewport);
      try {
        render(<EventScheduler initialDate={WEEK_N} />);
        const grid = screen.getByRole('grid', { name: 'Group availability by day and time' });
        // The NEAREST ancestor that takes the guard is the scheduler's card panel.
        const guarded = grid.closest('.select-none');
        expect(guarded, `${viewport.name}: no ancestor of the grid carries select-none`).not.toBeNull();
        expect(guarded).toHaveClass('bg-surface-card');
        expect(guarded).not.toBe(grid);
        expect(grid).not.toHaveClass('select-none');
      } finally {
        restore();
        cleanup();
      }
    }
  });
});

describe('EventScheduler — the viewport fork reads the SHARED hook (88.6.1-09, D-16)', () => {
  // Each arm sets the hook's answer AGAINST the media stub, so it can pass only if the hook is
  // the component's sole viewport input: a component that read the media query itself would
  // follow the stub and render the other arm. Same bytes as the prompt describe's constants.
  const PHONE_COPY = 'Tap and hold a time, then drag to pick how long';
  const DESKTOP_COPY = 'Click and drag to pick a time range';

  afterEach(() => {
    viewportOverride.value = undefined;
  });

  it('VW-1. the hook answering true renders the phone arm while the media query answers false', () => {
    // No stub installed: jsdom's global stub answers every media query false.
    viewportOverride.value = true;
    render(<EventScheduler initialDate={WEEK_N} heatmapData={heatmapFixture} />);
    expect(screen.getByText(PHONE_COPY)).toBeInTheDocument();
    expect(screen.queryByText(DESKTOP_COPY)).not.toBeInTheDocument();
    expect(screen.getByRole('tablist', { name: /choose a day/i })).toBeInTheDocument();
    expect(screen.queryByRole('group', { name: /calendar view/i })).not.toBeInTheDocument();
  });

  it('VW-2. the hook answering false renders the desktop arm while the media query matches a phone', () => {
    const restore = stubMatchMedia(PHONE);
    try {
      viewportOverride.value = false;
      render(<EventScheduler initialDate={WEEK_N} heatmapData={heatmapFixture} />);
      expect(screen.getByText(DESKTOP_COPY)).toBeInTheDocument();
      expect(screen.queryByText(PHONE_COPY)).not.toBeInTheDocument();
      expect(screen.getByRole('group', { name: /calendar view/i })).toBeInTheDocument();
      expect(screen.queryByRole('tablist')).not.toBeInTheDocument();
    } finally {
      restore();
    }
  });
});

// ---------------------------------------------------------------------------------------------
// PLAN 88.1-12: the phone geometry fork (CONTEXT D-03 / D-04, SPEC Req 7).
//
// Every pin below drives the arm through the matchMedia stub, NEVER by measuring anything: jsdom
// has no layout, so the 46.7px strip cell, the 44px touch floor and the day column's internal
// scroll are all asserted for real in plan 88.1-14's Playwright spec at 375x667. What is
// answerable here is WHICH TREE renders, and that is what these assert.
// ---------------------------------------------------------------------------------------------

/** Render an arm with matchMedia stubbed, and hand back a restore fn for the finally block. */
function renderAtViewport(viewport: AxeViewport, ui: React.ReactElement) {
  const restore = stubMatchMedia(viewport);
  const utils = render(ui);
  return { ...utils, restore };
}
const PHONE: AxeViewport = { name: 'phone', hoverNone: true, maxWidth: 375 };
const DESKTOP: AxeViewport = { name: 'desktop', hoverNone: false, maxWidth: 1280 };

describe('EventScheduler — the PHONE arm is a week strip over a single-day column', () => {
  it('renders seven strip cells and exactly ONE day column', () => {
    const { restore } = renderAtViewport(
      PHONE,
      <EventScheduler initialDate={WEEK_N} heatmapData={heatmapFixture} />
    );
    try {
      expect(screen.getByRole('tablist', { name: /choose a day/i })).toBeInTheDocument();
      expect(screen.getAllByRole('tab')).toHaveLength(7);
      // ONE interactive day column — the 7-column grid D-03 rejected at this width is not here.
      expect(columnHeaders()).toHaveLength(1);
      expect(gridcells()).toHaveLength(SLOT_ROWS);
    } finally {
      restore();
    }
  });

  it('renders NO week/day toggle (D-04 — the strip IS the week view at phone)', () => {
    const { restore } = renderAtViewport(PHONE, <EventScheduler initialDate={WEEK_N} />);
    try {
      expect(screen.queryByRole('group', { name: /calendar view/i })).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /^week$/i })).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /^day$/i })).not.toBeInTheDocument();
      // …while the nav affordances the rebuild promised parity on all survive.
      expect(screen.getByRole('button', { name: /^back$/i })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: /^today$/i })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: /^next$/i })).toBeInTheDocument();
    } finally {
      restore();
    }
  });

  it('names the day column from the SELECTED strip cell, so the tabs point at something real', () => {
    const { restore } = renderAtViewport(PHONE, <EventScheduler initialDate={WEEK_N} />);
    try {
      const panel = screen.getByRole('tabpanel');
      const selected = screen.getAllByRole('tab').find((t) => t.getAttribute('aria-selected') === 'true');
      expect(selected).toBeDefined();
      expect(panel).toHaveAttribute('aria-labelledby', selected!.id);
      // WEEK_N is Wednesday 22 July 2026.
      expect(selected!.getAttribute('aria-label')).toMatch(/wednesday 22/i);
    } finally {
      restore();
    }
  });

  it('carries the day aggregate — the MAX over that day’s slots — onto the strip cell', () => {
    // The fixture puts availableCount 3 (of 4) on ONE slot of Wednesday 22 July; every other day
    // has nothing. A mean or a sum over the day would not read 3.
    const { restore } = renderAtViewport(
      PHONE,
      <EventScheduler initialDate={WEEK_N} heatmapData={heatmapFixture} />
    );
    try {
      expect(screen.getByRole('tab', { name: /wednesday 22, 3 of 4 available/i })).toBeInTheDocument();
      expect(screen.getByRole('tab', { name: /monday 20, 0 of 4 available/i })).toBeInTheDocument();
    } finally {
      restore();
    }
  });

  it('opens focused on the target date for BOTH day-entry producers (CAL-05 and ?date=)', () => {
    // groupHomePage's CAL-05 path and gameDetail's `?date=` path (DECISION Phase 65-03 EVT-05)
    // both reach here as `defaultView="day"` plus an `initialDate` on the tapped day. At phone
    // there is no view to switch to, so "opens in day mode" has to mean "opens with that day
    // selected in the strip" — pinned at the prop, because asserting one caller leaves the other
    // unguarded.
    const target = addDays(WEEK_N, 2); // Friday 24 July
    const { restore } = renderAtViewport(
      PHONE,
      <EventScheduler initialDate={target} defaultView="day" />
    );
    try {
      const selected = screen.getAllByRole('tab').find((t) => t.getAttribute('aria-selected') === 'true');
      expect(selected!.getAttribute('aria-label')).toMatch(/friday 24/i);
      expect(columnHeaders()).toEqual([format(target, 'dd EEE')]);
    } finally {
      restore();
    }
  });

  it('selecting a strip cell changes which day the column shows', () => {
    const onWeekChange = vi.fn();
    const { restore } = renderAtViewport(
      PHONE,
      <EventScheduler initialDate={WEEK_N} onWeekChange={onWeekChange} />
    );
    try {
      expect(columnHeaders()).toEqual([format(WEEK_N, 'dd EEE')]);

      fireEvent.click(screen.getByRole('tab', { name: /friday 24/i }));

      expect(columnHeaders()).toEqual([format(addDays(WEEK_N, 2), 'dd EEE')]);
      // It bubbles as an ordinary same-week navigation; the parent's resolveWeekNav skips it.
      expect(isoDay(onWeekChange.mock.calls[0][0] as Date)).toBe(isoDay(addDays(WEEK_N, 2)));
      expect(mondayOf(onWeekChange.mock.calls[0][0] as Date)).toBe(mondayOf(WEEK_N));
    } finally {
      restore();
    }
  });

  it('follows Back/Next with the strip — the selected cell moves, and the week follows it', () => {
    const { restore } = renderAtViewport(PHONE, <EventScheduler initialDate={WEEK_N} />);
    try {
      // Wed 22 -> Thu 23: one DAY, because the visible column is a day.
      fireEvent.click(button(/^next$/i));
      expect(columnHeaders()).toEqual([format(addDays(WEEK_N, 1), 'dd EEE')]);
      const selected = () =>
        screen.getAllByRole('tab').find((t) => t.getAttribute('aria-selected') === 'true')!;
      expect(selected().getAttribute('aria-label')).toMatch(/thursday 23/i);
      // Still the same week in the strip.
      expect(screen.getAllByRole('tab')[0].getAttribute('aria-label')).toMatch(/monday 20/i);
    } finally {
      restore();
    }
  });
});

describe('EventScheduler — the DESKTOP arm is untouched by the fork', () => {
  it('keeps the seven-column grid and the week/day toggle', () => {
    const { restore } = renderAtViewport(
      DESKTOP,
      <EventScheduler initialDate={WEEK_N} heatmapData={heatmapFixture} />
    );
    try {
      expect(columnHeaders()).toHaveLength(7);
      expect(screen.getByRole('group', { name: /calendar view/i })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: /^week$/i })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: /^day$/i })).toBeInTheDocument();
      // No strip, and no dangling tabpanel role on the grid container.
      expect(screen.queryByRole('tablist')).not.toBeInTheDocument();
      expect(screen.queryByRole('tabpanel')).not.toBeInTheDocument();
    } finally {
      restore();
    }
  });

  it('still toggles to a single day column through the button group', () => {
    const { restore } = renderAtViewport(DESKTOP, <EventScheduler initialDate={WEEK_N} />);
    try {
      fireEvent.click(button(/^day$/i));
      expect(columnHeaders()).toEqual([format(WEEK_N, 'dd EEE')]);
      expect(screen.queryByRole('tablist')).not.toBeInTheDocument();
      fireEvent.click(button(/^week$/i));
      expect(columnHeaders()).toHaveLength(7);
    } finally {
      restore();
    }
  });
});

// ---------------------------------------------------------------------------------------------
// PLAN 88.1-13: the today treatment (SPEC Req 8, UI-SPEC "Where the today tint lands").
//
// THESE ARE CLASS-CONTRACT ASSERTIONS, AND THAT IS THE POINT — not a lapse from the file's
// role/label/text discipline. What Req 8 actually contracts is that the treatment is a PAIRED
// ternary of MUTUALLY EXCLUSIVE branches rather than one static class plus an interpolated tint,
// and that shape is only observable in the emitted class string: the two renderings differ in
// nothing else, because the defect they guard against is resolved by STYLESHEET ORDER, which jsdom
// never applies. A role/text locator cannot tell a working tint from a silently dropped one.
//
// So: nothing here claims the tint is VISIBLE, legible, or strong enough — that is plan 88.1-14's
// Playwright run and plan 88.1-15's owner walk. What is answerable here is that both halves are
// present on today and absent everywhere else, and that no colliding colour class ships beside
// them (threat T-88.1-39).
//
// The clock is FIXED because `isToday` reads the wall clock: without that, "today" is whatever day
// the suite happens to run on and the pin either lands on a different column or, at a week
// boundary, on none of the rendered seven.
// ---------------------------------------------------------------------------------------------

describe('EventScheduler — today carries BOTH halves of the paired ternary (Req 8)', () => {
  // Wednesday 2026-07-22 — index 2 of a Monday-first week, so a pin that silently lands on the
  // first or last column would fail rather than pass by position.
  const TODAY = new Date(2026, 6, 22, 12, 0, 0);

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(TODAY);
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  /** The colour utilities the paired ternary may emit on one element — exactly one is allowed. */
  const colourClassesOf = (el: Element) =>
    el.className.split(/\s+/).filter((c) => /^text-(accent|content-[a-z]+)$/.test(c));

  it('desktop: the today day header carries the tint AND the accent label; the other six carry neither', () => {
    const { restore } = renderAtViewport(DESKTOP, <EventScheduler initialDate={TODAY} />);
    try {
      const headers = screen.getAllByRole('columnheader');
      expect(headers).toHaveLength(7);

      const todayIndex = headers.findIndex((h) => h.textContent === format(TODAY, 'dd EEE'));
      expect(todayIndex).toBe(2);

      headers.forEach((header, index) => {
        const html = header.innerHTML;
        if (index === todayIndex) {
          // BOTH halves, and NEITHER of the non-today values — a half-applied treatment (tint
          // without the accent label, or the reverse) is the regression this pairs against.
          expect(html).toContain('bg-surface-accent-subtle');
          expect(html).toContain('text-content-accent');
          expect(html).not.toContain('bg-surface-card');
          expect(html).not.toContain('text-content-primary');
        } else {
          expect(html).toContain('bg-surface-card');
          expect(html).toContain('text-content-primary');
          expect(html).not.toContain('bg-surface-accent-subtle');
          expect(html).not.toContain('text-content-accent');
        }
      });
    } finally {
      restore();
    }
  });

  // Phase 89.6-24, CI-01b (WCAG 1.4.1): the desktop today header's label also carries the shape cue
  // the strip carries (TODAY_CUE_CLASS, a 2px underline in the label's accent ink).
  it('89.6-24 today-cue: the desktop today header carries the TODAY_CUE_CLASS underline; no other day does', () => {
    expect(TODAY_CUE_CLASS).toBe('underline decoration-2 underline-offset-4');
    const { restore } = renderAtViewport(DESKTOP, <EventScheduler initialDate={TODAY} />);
    try {
      const headers = screen.getAllByRole('columnheader');
      const cue = TODAY_CUE_CLASS.split(' ');
      headers.forEach((header) => {
        const label = Array.from(header.querySelectorAll('span')).find((span) => span.textContent === span.innerHTML && span.textContent !== '') as HTMLElement;
        const tokens = label.className.split(/\s+/);
        if (header.textContent === format(TODAY, 'dd EEE')) expect(tokens).toEqual(expect.arrayContaining(cue));
        else for (const token of cue) expect(tokens, `${header.textContent}: ${token}`).not.toContain(token);
      });
    } finally {
      restore();
    }
  });

  it('desktop: the tint and the plain surface are never emitted in the SAME class string', () => {
    // The collapse the exemplar's in-file warning describes (was in `MergedHeatmapGrid.js`,
    // deleted by plan 88.1-16 in FE commit `a31fd40` — the warning now lives on the exemplar at
    // `EventScheduler.tsx`):
    // a static `bg-surface-card` with the tint appended renders NOTHING, because
    // `.bg-surface-accent-subtle` is emitted BEFORE `.bg-surface-card` in a real build. It looks
    // identical to a working treatment in every role/text assertion, so it is pinned here.
    const { restore } = renderAtViewport(DESKTOP, <EventScheduler initialDate={TODAY} />);
    try {
      for (const header of screen.getAllByRole('columnheader')) {
        for (const el of header.querySelectorAll('[class]')) {
          const classes = el.className.split(/\s+/);
          expect(
            classes.includes('bg-surface-accent-subtle') && classes.includes('bg-surface-card')
          ).toBe(false);
        }
      }
    } finally {
      restore();
    }
  });

  it('phone: the today strip cell carries the tint AND the accent date number; the other six carry neither', () => {
    const { restore } = renderAtViewport(PHONE, <EventScheduler initialDate={TODAY} />);
    try {
      const tabs = screen.getAllByRole('tab');
      expect(tabs).toHaveLength(7);

      const todayTab = tabs.find((t) => t.getAttribute('aria-current') === 'date');
      expect(todayTab).toBeDefined();
      // The accessible half (plan 88.1-12) and the visual half (this plan) point at the SAME day —
      // a treatment that tinted a different cell than `aria-current` names would be worse than none.
      expect(todayTab!.getAttribute('aria-label')).toMatch(/wednesday 22/i);

      expect(todayTab!.innerHTML).toContain('bg-surface-accent-subtle');
      expect(todayTab!.innerHTML).toContain('text-content-accent');

      for (const tab of tabs.filter((t) => t !== todayTab)) {
        expect(tab.innerHTML).toContain('bg-surface-card');
        expect(tab.innerHTML).not.toContain('bg-surface-accent-subtle');
        expect(tab.innerHTML).not.toContain('text-content-accent');
      }
    } finally {
      restore();
    }
  });

  it('phone: the date-number span carries EXACTLY ONE text-colour class per branch (T-88.1-39)', () => {
    // The collision this guards: plan 88.1-12 copied a static muted colour onto this span, and
    // this plan's ternary owns that slot. If both ever ship in one class string, stylesheet order
    // decides — and the static class would silently outrank `text-content-accent` on today's cell no
    // matter which one appears later in the JSX. Counting the classes is the only way to see it.
    const { restore } = renderAtViewport(PHONE, <EventScheduler initialDate={TODAY} />);
    try {
      const tabs = screen.getAllByRole('tab');
      const todayTab = tabs.find((t) => t.getAttribute('aria-current') === 'date');

      for (const tab of tabs) {
        const dayNumber = within(tab).getByTestId('strip-day-number');
        const colours = colourClassesOf(dayNumber);
        expect(colours).toHaveLength(1);
        // Non-today keeps M-03 parity with the sibling idiom directly above it — deliberately NOT
        // the desktop header's non-today value. See the DECISION marker at the site.
        expect(colours[0]).toBe(tab === todayTab ? 'text-content-accent' : 'text-content-muted');
      }
    } finally {
      restore();
    }
  });
});

// =============================================================================================
// PLAN 88.1-18 — SPEC Req 13: day view opens on the DISPLAYED DAY's own peak.
//
// A DELIBERATE, SCOPED NARROWING OF THIS FILE'S GEOMETRY EXCLUSION (see ":P7, anything geometric"
// in the preamble). That rule stands for REAL layout — jsdom computes none, so column widths and
// strip cell heights remain Playwright's. What is answerable here is the effect's OWN assignment:
// `container.scrollTop = cell.offsetTop - row0.offsetTop` (the subtraction since
// quick-261020-tz3, VO-P2-2). Both halves were probed against this repo's vitest
// (4.1.7, jsdom) on 2026-08-24: `scrollTop` round-trips faithfully, and an `offsetTop` accessor
// installed on `HTMLElement.prototype` is read by the component.
//
// So the stub below FABRICATES NO LAYOUT. It gives each cell a synthetic, row-derived offset, and
// the assertions then read back which ROW the effect chose — which is the whole of Req 13. It is
// installed per-test and the ORIGINAL property descriptor is restored in `afterEach`, so it cannot
// leak into a neighbouring suite (threat T-88.1-51).
//
// NON-VACUITY: the fixture makes the DAY peak and the WEEK peak land on DIFFERENT rows, and case 4
// pins the week arm on the week row — so case 2's zero means "did not scroll", not "the stub is
// not wired". Against the pre-88.1-18 component, cases 1-3 are red and case 4 is green.
// =============================================================================================

/** Synthetic per-row offset. No relation to real layout — see the block comment above. */
const ROW_PX = 20;

/** Build a UTC wire slot from a LOCAL (date, hour) target — the `WIRE_SLOT` idiom at :182-186 (const WIRE_SLOT). */
const wireSlotAt = (localDay: Date, localHour: number, availableCount: number) => {
  const local = new Date(
    localDay.getFullYear(),
    localDay.getMonth(),
    localDay.getDate(),
    localHour,
    0,
    0
  );
  return {
    date: local.toISOString().slice(0, 10),
    hour: local.getUTCHours(),
    availableCount,
  };
};

// The displayed week is Mon 2026-07-20 .. Sun 2026-07-26 (WEEK_N is the Wednesday).
const REQ13_MON = new Date(2026, 6, 20, 12, 0, 0); // no slots at all — the "empty day" case
const REQ13_WED = new Date(2026, 6, 22, 12, 0, 0); // peak 13:00 -> row 6
const REQ13_THU = new Date(2026, 6, 23, 12, 0, 0); // peak 16:00 -> row 12
const REQ13_FRI = new Date(2026, 6, 24, 12, 0, 0); // peak 19:00, count 3 -> the WEEK peak, row 18

const rowOf = (hour: number) => (hour - 10) * 2;
const WED_ROW = rowOf(13); // 6
const THU_ROW = rowOf(16); // 12
const WEEK_ROW = rowOf(19); // 18

/**
 * One week of availability where the displayed day's peak and the week's peak DISAGREE.
 *
 * Wednesday's own peak is 13:00 (count 2) — chosen so it is neither its earliest populated hour
 * (11:00) nor its latest (20:00), so a "first slot" or "last slot" rule answers differently.
 * Friday carries the week-wide maximum (count 3 at 19:00), which is what `createEvent.js`'s
 * `peakScrollTime` would hand over as `scrollToTime`.
 */
const req13Heatmap = {
  totalMembers: 4,
  totalGroupMembers: 4,
  membersWithoutDataCount: 0,
  slots: [
    wireSlotAt(REQ13_WED, 11, 1),
    wireSlotAt(REQ13_WED, 13, 2),
    wireSlotAt(REQ13_WED, 20, 1),
    wireSlotAt(REQ13_THU, 16, 2),
    wireSlotAt(REQ13_FRI, 19, 3),
  ],
  gcalConflicts: [],
};

/** Exactly what `createEvent.js` produces for this fixture (anchor: const peakScrollTime): the week peak, 19:00. */
const REQ13_WEEK_SCROLL_TO_TIME = new Date(2026, 6, 24, 19, 0, 0);

/**
 * The scroll container is the DIRECT PARENT of the `role="grid"` body (`WeekGrid.tsx:451`,
 * anchor: ref={scrollContainerRef}).
 */
const scroller = () => screen.getByRole('grid').parentElement as HTMLElement;

describe('EventScheduler — day view lands on the DAY peak, not the week peak (Req 13)', () => {
  let originalOffsetTop: PropertyDescriptor | undefined;

  beforeEach(() => {
    originalOffsetTop = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'offsetTop');
    Object.defineProperty(HTMLElement.prototype, 'offsetTop', {
      configurable: true,
      get(this: HTMLElement) {
        const coord = this.getAttribute?.('data-coord');
        return coord ? Number(coord.split(':')[0]) * ROW_PX : 0;
      },
    });
  });

  afterEach(() => {
    if (originalOffsetTop) {
      Object.defineProperty(HTMLElement.prototype, 'offsetTop', originalOffsetTop);
    } else {
      // jsdom ships the accessor, so this branch should never run — but deleting is still the
      // correct restore for "there was nothing here before", and leaving the stub installed is
      // exactly the cross-suite leak T-88.1-51 names.
      delete (HTMLElement.prototype as unknown as Record<string, unknown>).offsetTop;
    }
  });

  it('opens on the DISPLAYED day\'s peak even while the parent hands over the week peak', () => {
    render(
      <EventScheduler
        initialDate={REQ13_WED}
        defaultView="day"
        heatmapData={req13Heatmap}
        scrollToTime={REQ13_WEEK_SCROLL_TO_TIME}
      />
    );

    // Wednesday's own peak is 13:00 -> row 6. The week's is 19:00 -> row 18, which is what the
    // pre-Req-13 component landed on and is therefore the wrong answer worth naming.
    expect(scroller().scrollTop).toBe(WED_ROW * ROW_PX);
    expect(scroller().scrollTop).not.toBe(WEEK_ROW * ROW_PX);
  });

  it('starts at the TOP on a day with no availability, instead of inheriting another day\'s row', () => {
    // Monday has no slots. The owner's ruling (2026-08-24) is that this does NOT fall back to the
    // week peak — the column simply does not scroll.
    const { rerender } = render(
      <EventScheduler
        initialDate={REQ13_MON}
        defaultView="day"
        heatmapData={req13Heatmap}
        scrollToTime={REQ13_WEEK_SCROLL_TO_TIME}
      />
    );
    expect(scroller().scrollTop).toBe(0);

    // NON-VACUITY, in the SAME test: a populated day in the SAME render still lands non-zero, so
    // "everything is 0 because the stub is not wired" cannot masquerade as "correct".
    rerender(
      <EventScheduler
        initialDate={REQ13_WED}
        defaultView="day"
        heatmapData={req13Heatmap}
        scrollToTime={REQ13_WEEK_SCROLL_TO_TIME}
      />
    );
    expect(scroller().scrollTop).toBeGreaterThan(0);
  });

  it('RE-DERIVES the landing when the displayed day changes', () => {
    const { rerender } = render(
      <EventScheduler
        initialDate={REQ13_WED}
        defaultView="day"
        heatmapData={req13Heatmap}
        scrollToTime={REQ13_WEEK_SCROLL_TO_TIME}
      />
    );
    expect(scroller().scrollTop).toBe(WED_ROW * ROW_PX);

    rerender(
      <EventScheduler
        initialDate={REQ13_THU}
        defaultView="day"
        heatmapData={req13Heatmap}
        scrollToTime={REQ13_WEEK_SCROLL_TO_TIME}
      />
    );
    // Thursday peaks at 16:00, not Wednesday's 13:00 — the landing MOVED with the day.
    expect(scroller().scrollTop).toBe(THU_ROW * ROW_PX);
    expect(scroller().scrollTop).not.toBe(WED_ROW * ROW_PX);
  });

  it('leaves WEEK view on the parent-supplied scrollToTime (Req 13 holds it unchanged)', () => {
    // This case does double duty: it is the week-view guarantee AND the proof that the stub and
    // the effect are wired at all, which is what gives case 2's zero its meaning.
    render(
      <EventScheduler
        initialDate={REQ13_WED}
        heatmapData={req13Heatmap}
        scrollToTime={REQ13_WEEK_SCROLL_TO_TIME}
      />
    );
    expect(columnHeaders()).toHaveLength(7);
    expect(scroller().scrollTop).toBe(WEEK_ROW * ROW_PX);
    expect(scroller().scrollTop).not.toBe(WED_ROW * ROW_PX);
  });
});

// =============================================================================================
// quick-261020-tz3 — VO-P2-2: the landing offset is taken from the FIRST TIME ROW, so the sticky
// day header covers none of the landed row.
//
// The Req 13 describe above stubs `offsetTop` as `row * ROW_PX`, which models a grid whose row 0
// sits at offset 0. The real grid does not: `heatmap/WeekGrid.tsx:506-560` (anchor:
// className="grid gap-px relative") positions the sticky header cells INSIDE the same `relative`
// grid, ahead of row 0, so every row's authored offset already includes the header's height.
// Measured in CI on the pre-fix tree (run 39559380129, phone project, 2026-10-21): the landed row
// started 37px above the header's bottom edge on every strip day — the owner's "sliver". This stub
// adds one synthetic `HEADER_PX` to every `[data-coord]` offset (no layout is fabricated; the one
// number models the thing that precedes row 0) and expects the landing to subtract it back out by
// reading row 0's own offset — not a pixel constant.
// =============================================================================================
// Two header heights, deliberately: with a single value a hard-coded `- 37` would pass this pin
// just as well as reading row 0's offset, and the DECISION marker forbids exactly that constant.
// 37 is the measured header; 52 is any other header.
describe.each([37, 52])(
  'EventScheduler — the landing offset is taken from the first time row, so the sticky day header covers nothing (VO-P2-2, quick-261020-tz3) [HEADER_PX=%i]',
  (HEADER_PX) => {
  let originalOffsetTop: PropertyDescriptor | undefined;

  beforeEach(() => {
    originalOffsetTop = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'offsetTop');
    Object.defineProperty(HTMLElement.prototype, 'offsetTop', {
      configurable: true,
      get(this: HTMLElement) {
        const coord = this.getAttribute?.('data-coord');
        return coord ? HEADER_PX + Number(coord.split(':')[0]) * ROW_PX : 0;
      },
    });
  });

  afterEach(() => {
    // Same restore idiom as the Req 13 describe (T-88.1-51): a stub left installed is a
    // cross-suite leak.
    if (originalOffsetTop) {
      Object.defineProperty(HTMLElement.prototype, 'offsetTop', originalOffsetTop);
    } else {
      delete (HTMLElement.prototype as unknown as Record<string, unknown>).offsetTop;
    }
  });

  it('DAY arm: lands the day peak row where row 0 sits unscrolled, not HEADER_PX past it', () => {
    render(
      <EventScheduler
        initialDate={REQ13_WED}
        defaultView="day"
        heatmapData={req13Heatmap}
        scrollToTime={REQ13_WEEK_SCROLL_TO_TIME}
      />
    );
    expect(scroller().scrollTop).toBe(WED_ROW * ROW_PX);
    expect(scroller().scrollTop).not.toBe(HEADER_PX + WED_ROW * ROW_PX);
  });

  it('WEEK arm: the same subtraction on the parent-supplied scrollToTime', () => {
    render(
      <EventScheduler
        initialDate={REQ13_WED}
        heatmapData={req13Heatmap}
        scrollToTime={REQ13_WEEK_SCROLL_TO_TIME}
      />
    );
    expect(columnHeaders()).toHaveLength(7);
    expect(scroller().scrollTop).toBe(WEEK_ROW * ROW_PX);
    expect(scroller().scrollTop).not.toBe(HEADER_PX + WEEK_ROW * ROW_PX);
  });

  it('an empty day still stays at the top (confirm-only; Req 13 owner ruling 2026-08-24 untouched)', () => {
    render(
      <EventScheduler
        initialDate={REQ13_MON}
        defaultView="day"
        heatmapData={req13Heatmap}
        scrollToTime={REQ13_WEEK_SCROLL_TO_TIME}
      />
    );
    expect(scroller().scrollTop).toBe(0);
  });
  }
);

describe('EventScheduler — assistive-tech affordances on the grid (88.1-21, 88.1-CODE-REVIEW.md)', () => {
  const SELECTED = {
    start: new Date(2026, 6, 22, 19, 0, 0),
    end: new Date(2026, 6, 22, 19, 30, 0),
  };

  it('announces a committed selection with aria-selected on the gridcell', () => {
    render(<EventScheduler initialDate={WEEK_N} selectedSlot={SELECTED} />);

    const blocks = screen.getAllByTestId('scheduler-selected-block');
    expect(blocks.length).toBeGreaterThan(0);
    for (const block of blocks) {
      const cell = block.closest('[role="gridcell"]');
      expect(cell).not.toBeNull();
      expect(cell?.getAttribute('aria-selected')).toBe('true');
    }
  });

  it('says aria-selected="false" on the OTHER cells, not nothing', () => {
    // The negative is the load-bearing half. A grid where only the selected cell carries
    // aria-selected tells assistive tech the remaining cells are not selectable — the opposite
    // of true, and worse than omitting the attribute everywhere.
    render(<EventScheduler initialDate={WEEK_N} selectedSlot={SELECTED} />);

    const unselected = screen
      .getAllByRole('gridcell')
      .filter((c) => !c.querySelector('[data-testid="scheduler-selected-block"]'));
    expect(unselected.length).toBeGreaterThan(0);
    expect(unselected[0].getAttribute('aria-selected')).toBe('false');
  });

  it('gives gridcells the project focus-visible ring instead of the UA default outline', () => {
    render(<EventScheduler initialDate={WEEK_N} />);

    // The four tokens copied verbatim from AvailabilityGrid.js as it stood at 88-28 — the closest
    // shipped precedent, itself a heatmap grid cell (the string left that file with the 88.6
    // convergence, FE commit `ef216d1`). `focus:outline-hidden` is DELIBERATE and allowed
    // (focusAndMotionTreatment.test.ts:21-24, `DELIBERATELY still allowed`); do not "fix" it to outline-none.
    // AMENDED Phase 89.6-46 (ring-scheduler-1): the cell's ring is now the inset form with a focus-only 4px
    // corner (the outset ring was cut 3px by the grid's own scroll box); see the marker in EventScheduler.tsx.
    const cell = screen.getAllByRole('gridcell')[0];
    expect(cell.className).toContain('focus:outline-hidden');
    expectFocusRingInset(cell, 'the first gridcell');
    expect(cell.className).toContain('focus-visible:rounded-sm');
  });
});

describe('EventScheduler — the per-slot conflict tooltip tells self from other (Req 3)', () => {
  // The conflict rides the SAME backwards-constructed wire slot as `heatmapFixture`, so the
  // annotated cell lands inside the visible 10:00-23:59 window on any runner timezone. A
  // hard-coded UTC hour renders off-grid for some offsets — documented at :174-181 (the
  // `--- Heatmap fixture` comment), not hypothetical.
  const OTHER_UUID = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
  const SELF_LINE = /You have a Google Calendar conflict at this time/;
  const OTHER_LINE = /Bea: said yes, calendar shows busy/;

  const withConflicts = (
    gcalConflicts: Array<{ date: string; hour: number; user_id: string; username: string }>
  ) => ({ ...heatmapFixture, gcalConflicts });

  const openTooltip = async () => {
    // HeatmapTooltip attaches useClick to the reference (HeatmapTooltip.js:223, `useClick(context`)
    // as well as useFocus (:227, `useFocus(context)`); click is the primary path.
    // The name is unique since 88.6.1-24 (each half-hour has its own), so one getByRole.
    const cell = screen.getByRole('gridcell', { name: EXPECTED_CELL_LABEL });
    fireEvent.click(cell);
  };

  it('renders the SELF line, and not the other-member line, for my own conflict', async () => {
    render(
      <EventScheduler
        initialDate={WEEK_N}
        heatmapData={withConflicts([
          { ...WIRE_SLOT, user_id: SELF_UUID, username: 'Me' },
        ])}
      />
    );
    await openTooltip();

    expect(await screen.findByText(SELF_LINE)).toBeInTheDocument();
    expect(screen.queryByText(OTHER_LINE)).not.toBeInTheDocument();
  });

  it('renders the other-member line naming them, and not the SELF line, for someone else', async () => {
    render(
      <EventScheduler
        initialDate={WEEK_N}
        heatmapData={withConflicts([
          { ...WIRE_SLOT, user_id: OTHER_UUID, username: 'Bea' },
        ])}
      />
    );
    await openTooltip();

    expect(await screen.findByText(OTHER_LINE)).toBeInTheDocument();
    expect(screen.queryByText(SELF_LINE)).not.toBeInTheDocument();
  });

  it('names a cell annotated ONLY by my calendar conflict with the plain name, and its tooltip still opens (88.6.1-24, D-33 row 10)', async () => {
    // No availability anywhere, one self-conflict on the keyed hour: the cell is still annotated
    // (its tooltip opens), but it has no count, so it keeps C1's plain name - no new words.
    render(
      <EventScheduler
        initialDate={WEEK_N}
        heatmapData={{
          ...heatmapFixture,
          slots: [],
          gcalConflicts: [{ ...WIRE_SLOT, user_id: SELF_UUID, username: 'Me' }],
        }}
      />
    );
    const cell = screen.getByRole('gridcell', { name: EXPECTED_PLAIN_LABEL });
    const names = screen.getAllByRole('gridcell').map((el) => el.getAttribute('aria-label') ?? '');
    expect(names.filter((name) => name.endsWith('available'))).toHaveLength(0);

    fireEvent.click(cell);
    expect(await screen.findByText(SELF_LINE)).toBeInTheDocument();
  });
});

// ---------------------------------------------------------------------------
// Plan 88.6-26 task 2 — the memoization guard, made BEHAVIOURAL.
//
// The plan pins `getCell`'s machinery byte-for-byte, but this task's own two edits sit INSIDE
// `compute`, i.e. inside the block being protected. A byte-comparison of the surrounding prose is
// not a guard on a render path, so the guard has to be an assertion: the same coordinate read
// twice must yield the SAME object, and a change to the memo's inputs must yield a new one.
//
// Why it matters (DECISION Phase 88.1-11, restated in one line): `tooltipContent`, `style` and
// `children` are freshly constructed each call, so ReadCell's shallow `React.memo` sees three
// changed props on every cell. Without the cache, one drag that crosses a cell boundary
// re-renders ~196 cells — the smooth/janky boundary on a phone, not a micro-optimization.
// ---------------------------------------------------------------------------
describe('EventScheduler — the per-coordinate payload is REFERENTIALLY STABLE (D-18 / T-88.6-70)', () => {
  it('returns the SAME object for a repeat read of one coordinate', () => {
    capture.getCells.length = 0;
    render(<EventScheduler initialDate={WEEK_N} heatmapData={heatmapFixture} />);
    const getCell = capture.getCells.at(-1)!;
    expect(typeof getCell).toBe('function');
    const first = getCell(4, 2);
    expect(first).toBeTruthy();
    expect(getCell(4, 2)).toBe(first);
    // A DIFFERENT coordinate is a different payload — otherwise "stable" would be trivially
    // satisfied by returning one shared object for the whole grid.
    expect(getCell(5, 2)).not.toBe(first);
  });

  it('re-creates the payload when a memo INPUT changes, so the cache cannot go stale', () => {
    capture.getCells.length = 0;
    const { rerender } = render(<EventScheduler initialDate={WEEK_N} heatmapData={heatmapFixture} />);
    const before = capture.getCells.at(-1)!;
    const beforePayload = before(4, 2);

    // `selectedSlot` is one of the six dependencies; changing it must invalidate the cache, or a
    // committed selection would never reach the cell that has to draw it.
    rerender(
      <EventScheduler
        initialDate={WEEK_N}
        heatmapData={heatmapFixture}
        selectedSlot={{
          start: new Date(2026, 6, 22, 19, 0, 0),
          end: new Date(2026, 6, 22, 21, 30, 0),
        }}
      />
    );
    const after = capture.getCells.at(-1)!;
    expect(after).not.toBe(before);
    expect(after(4, 2)).not.toBe(beforePayload);
    expect(after(4, 2)).toBe(after(4, 2));
  });
});

// ---------------------------------------------------------------------------
// PLAN 88.6-39 ADDITIONS (W52 / D-18) — the active-change seam.
//
// `EventScheduler` owns ONE local handler and the hook is wired to THAT, with the parent's
// forwarded prop called THROUGH it. The composition is what these pins protect: a straight
// pass-through of the parent prop into `usePaintGesture` would compile, forward correctly, and
// silently drop the `dragRect` clear that rides on the false edge.
// ---------------------------------------------------------------------------
describe('EventScheduler — pointercancel clears the live rectangle (T-88.6-110)', () => {
  let restoreResolver: () => void;
  beforeEach(() => {
    restoreResolver = stubPointResolution();
  });
  afterEach(() => restoreResolver());

  const rect = () => screen.queryByTestId('scheduler-drag-rect');

  it('a cancelled gesture leaves NO rectangle drawn over the grid', () => {
    // `setDragRect(null)` used to have exactly one call site — inside `onCommit` — and
    // `pointercancel` never reaches `onCommit`. The rectangle outlived the gesture.
    render(<EventScheduler initialDate={WEEK_N} />);

    pointerAt('pointerDown', 4, 2);
    pointerAt('pointerMove', 7, 2);
    expect(rect()).toBeInTheDocument();

    pointerAt('pointerCancel', 7, 2);
    expect(rect()).not.toBeInTheDocument();
  });
});

describe('EventScheduler — onActiveChange is forwarded THROUGH the local handler', () => {
  let restoreResolver: () => void;
  beforeEach(() => {
    restoreResolver = stubPointResolution();
  });
  afterEach(() => restoreResolver());

  it('reports true on engage and false on release, once each', () => {
    const onActiveChange = vi.fn();
    render(<EventScheduler initialDate={WEEK_N} onActiveChange={onActiveChange} />);

    pointerAt('pointerDown', 4, 2); // the mouse arm engages immediately
    expect(onActiveChange.mock.calls).toEqual([[true]]);

    pointerAt('pointerMove', 7, 2);
    pointerAt('pointerUp', 7, 2);
    expect(onActiveChange.mock.calls).toEqual([[true], [false]]);
  });

  it('reports false on the CANCEL path too, in the same call that clears the rectangle', () => {
    const onActiveChange = vi.fn();
    render(<EventScheduler initialDate={WEEK_N} onActiveChange={onActiveChange} />);

    pointerAt('pointerDown', 4, 2);
    pointerAt('pointerMove', 7, 2);
    pointerAt('pointerCancel', 7, 2);

    expect(onActiveChange.mock.calls).toEqual([[true], [false]]);
    expect(screen.queryByTestId('scheduler-drag-rect')).not.toBeInTheDocument();
  });
});

describe('EventScheduler — the active-change handler does NO state work of its own', () => {
  let restoreResolver: () => void;
  beforeEach(() => {
    restoreResolver = stubPointResolution();
  });
  afterEach(() => restoreResolver());

  it('an OFF-GRID gesture reports both edges and re-renders the grid ZERO times', () => {
    /* THE DISCRIMINATING FIXTURE. Column -1 resolves to no `[data-coord]` element, so the hook
       engages with a null target and `onExtend` never fires — which removes the pre-existing
       `setDragRect` write from the picture and leaves ONLY the new handler on the path. If it
       did state work on the true edge, or if its false-edge `setDragRect(null)` were not a
       React bail-out against an already-null value, this count would move.

       `capture.getCells` is pushed once per WeekGrid render (see the pass-through mock at the
       top of this file), so its length IS the grid's render count. */
    const onActiveChange = vi.fn();
    render(<EventScheduler initialDate={WEEK_N} onActiveChange={onActiveChange} />);
    capture.getCells.length = 0;

    pointerAt('pointerDown', 4, -1);
    expect(onActiveChange.mock.calls).toEqual([[true]]);
    expect(capture.getCells).toHaveLength(0);

    pointerAt('pointerUp', 4, -1);
    expect(onActiveChange.mock.calls).toEqual([[true], [false]]);
    expect(capture.getCells).toHaveLength(0);
  });

  it('the per-coordinate payload keeps its identity across an engage, so memoized cells hold', () => {
    // The cells' `React.memo` is a shallow compare on `getCell`'s payload. Same identity in,
    // no cell re-render — that is the ~196-cell reconcile this signal exists not to cause.
    capture.getCells.length = 0;
    render(<EventScheduler initialDate={WEEK_N} heatmapData={heatmapFixture} onActiveChange={vi.fn()} />);
    const before = capture.getCells.at(-1)!;
    const beforePayload = before(4, 2);

    pointerAt('pointerDown', 4, 2);

    const after = capture.getCells.at(-1)!;
    expect(after).toBe(before);
    expect(after(4, 2)).toBe(beforePayload);

    pointerAt('pointerUp', 4, 2);
  });
});

// =========================================================================================
// PLAN 88.6-52 (VERIFICATION gap 1, SPEC R5) — W46's live-region half.
//
// The scheduler must ANNOUNCE a committed slot and a changed view. The mechanism is the house
// idiom (D-12): ONE always-mounted polite `StatusRegion`, `sr-only`, the component root's FIRST
// child, text injected on change. Located by ROLE only (this file's locator rule, top of file).
//
// P1 — NO NEW WORDS: every utterance asserted below is built here from `date-fns` `format`, in the
// same shape the panel and the header already print, never copied from component output. The
// "rendered twice" assertions are the proof that the region and the visible surface share one
// formatter.
// ONE EXCEPTION, the separator (quick-261020-tz3, VO-P2-3, owner VoiceOver walk 2026-10-20): iOS
// VoiceOver reads the panel's dash as nothing ("3pm 5pm 2 hours"), so the SPOKEN range joins the
// two times with the owner-ratified "to"; the visible panel keeps the dash.
// =========================================================================================
describe('EventScheduler — W46 live-region half: one polite, always-mounted StatusRegion (88.6-52)', () => {
  let restoreResolver: () => void;
  beforeEach(() => {
    // The pointer path resolves cells through `document.elementFromPoint`, which jsdom only
    // answers under this stub (gap-lap ML-4) — mirrors the drag describes above.
    restoreResolver = stubPointResolution();
  });
  afterEach(() => restoreResolver());

  const monday = startOfWeek(WEEK_N, { weekStartsOn: 1 });
  const region = () => screen.getByRole('status');
  /** The commit utterance: the panel's label + range + duration, the range spoken with "to" (VO-P2-3). */
  const commitUtterance = (start: Date, end: Date, duration: string) =>
    `Selected Time: ${format(start, 'EEEE, MMMM d, h:mm a')} to ${format(end, 'h:mm a')} (${duration})`;

  it('is mounted EMPTY on every render, polite, sr-only, and the root\'s FIRST element child', () => {
    const { container } = render(
      <EventScheduler
        initialDate={WEEK_N}
        selectedSlot={{
          start: new Date(2026, 6, 22, 19, 0, 0),
          end: new Date(2026, 6, 22, 21, 30, 0),
        }}
      />
    );

    const statuses = screen.getAllByRole('status');
    expect(statuses).toHaveLength(1);
    const el = statuses[0];
    expect(el).toHaveAttribute('aria-live', 'polite');
    expect(el.className).toContain('sr-only');
    // A mount is not an announcement — even with a slot already selected.
    expect(el.textContent).toBe('');
    // FIRST child: mounted last it would hand the panel above it a new space-y-4 margin (P6).
    expect((container.firstElementChild as HTMLElement).firstElementChild).toBe(el);
  });

  it('announces a keyboard Enter commit in the WEEK arm, in the panel\'s own words', () => {
    const onTimeSelected = vi.fn();
    render(<EventScheduler initialDate={WEEK_N} onTimeSelected={onTimeSelected} />);

    cellAt(2, 2, 7).focus();
    fireEvent.keyDown(document.activeElement as HTMLElement, { key: 'Enter' });

    const start = new Date(addDays(monday, 2).setHours(11, 0, 0, 0));
    const end = new Date(addDays(monday, 2).setHours(11, 30, 0, 0));
    expect(onTimeSelected).toHaveBeenCalledTimes(1);
    expect(onTimeSelected).toHaveBeenCalledWith(start, end);
    expect(region().textContent).toBe(commitUtterance(start, end, '30 min'));
    // VO-P2-3: iOS VoiceOver speaks the dash as nothing — the spoken line carries none.
    expect(region().textContent).not.toContain(' - ');
  });

  it('announces a keyboard Space commit in the DAY arm', () => {
    const onTimeSelected = vi.fn();
    render(
      <EventScheduler initialDate={WEEK_N} defaultView="day" onTimeSelected={onTimeSelected} />
    );

    cellAt(1, 0, 1).focus();
    fireEvent.keyDown(document.activeElement as HTMLElement, { key: ' ' });

    const start = new Date(startOfDay(WEEK_N).setHours(10, 30, 0, 0));
    const end = new Date(startOfDay(WEEK_N).setHours(11, 0, 0, 0));
    expect(onTimeSelected).toHaveBeenCalledTimes(1);
    expect(onTimeSelected).toHaveBeenCalledWith(start, end);
    expect(region().textContent).toBe(commitUtterance(start, end, '30 min'));
  });

  it('announces a pointer TAP through the same one derivation', () => {
    const onTimeSelected = vi.fn();
    render(<EventScheduler initialDate={WEEK_N} onTimeSelected={onTimeSelected} />);

    pointerAt('pointerDown', 6, 3);
    pointerAt('pointerUp', 6, 3);

    // Row 6 = 13:00 on column 3 (Thursday of WEEK_N's week).
    const start = new Date(addDays(monday, 3).setHours(13, 0, 0, 0));
    const end = new Date(addDays(monday, 3).setHours(13, 30, 0, 0));
    expect(onTimeSelected).toHaveBeenCalledTimes(1);
    expect(onTimeSelected).toHaveBeenCalledWith(start, end);
    expect(region().textContent).toBe(commitUtterance(start, end, '30 min'));
  });

  it('re-announces an IDENTICAL re-commit — the text node is replaced, not merely re-set (ML-1)', () => {
    render(<EventScheduler initialDate={WEEK_N} onTimeSelected={vi.fn()} />);

    cellAt(2, 2, 7).focus();
    fireEvent.keyDown(document.activeElement as HTMLElement, { key: 'Enter' });
    const first = region().firstElementChild;
    const firstText = region().textContent;
    expect(first).not.toBeNull();
    expect(firstText).not.toBe('');

    fireEvent.keyDown(document.activeElement as HTMLElement, { key: 'Enter' });
    const second = region().firstElementChild;
    expect(second).not.toBeNull();
    // A same-string setState is a React bail-out and speaks nothing; a NEW node is a change.
    expect(second).not.toBe(first);
    expect(region().textContent).toBe(firstText);
  });
  // --- Navigation half (task 2). The label is built here in the header's own shape. ---
  const weekLabel = (d: Date) => {
    const m = startOfWeek(d, { weekStartsOn: 1 });
    return `${format(m, 'MMM d')} - ${format(addDays(m, 6), 'MMM d, yyyy')}`;
  };
  const dayLabel = (d: Date) => format(startOfDay(d), 'EEEE, MMMM d, yyyy');

  it('announces Next in the WEEK arm with the header label — the SAME string, rendered twice', () => {
    render(<EventScheduler initialDate={WEEK_N} />);

    fireEvent.click(button(/^next$/i));

    const label = weekLabel(addDays(WEEK_N, 7));
    expect(region().textContent).toBe(label);
    // Once in the visible header, once in the region: one formatter, two consumers.
    expect(screen.getAllByText(label)).toHaveLength(2);
  });

  it('announces Back in the WEEK arm', () => {
    render(<EventScheduler initialDate={WEEK_N} />);
    fireEvent.click(button(/^back$/i));
    expect(region().textContent).toBe(weekLabel(addDays(WEEK_N, -7)));
  });

  it('announces Today from a navigated-away week', () => {
    render(<EventScheduler initialDate={WEEK_N} />);
    fireEvent.click(button(/^next$/i));
    fireEvent.click(button(/^today$/i));
    expect(region().textContent).toBe(weekLabel(new Date()));
  });

  it('announces Next and Back in the DAY arm with the day label', () => {
    render(<EventScheduler initialDate={WEEK_N} defaultView="day" />);

    fireEvent.click(button(/^next$/i));
    expect(region().textContent).toBe(dayLabel(addDays(WEEK_N, 1)));

    fireEvent.click(button(/^back$/i));
    expect(region().textContent).toBe(dayLabel(WEEK_N));
  });

  it('announces the desktop week/day toggle: Week -> Day, then Day -> Week', () => {
    const { restore } = renderAtViewport(DESKTOP, <EventScheduler initialDate={WEEK_N} />);
    try {
      fireEvent.click(button(/^day$/i));
      expect(region().textContent).toBe(dayLabel(WEEK_N));

      fireEvent.click(button(/^week$/i));
      expect(region().textContent).toBe(weekLabel(WEEK_N));
    } finally {
      restore();
    }
  });

  it('does NOT announce a phone strip selection — it CLEARS the region instead of leaving a stale label', () => {
    const { restore } = renderAtViewport(PHONE, <EventScheduler initialDate={WEEK_N} />);
    try {
      fireEvent.click(button(/^next$/i));
      expect(region().textContent).toBe(dayLabel(addDays(WEEK_N, 1)));

      const friday = screen.getByRole('tab', { name: /friday 24/i });
      fireEvent.click(friday);
      // Positive control FIRST (gap-lap ML-3): the selection really moved, so the silence below
      // is the region's choice, not a click that did nothing.
      expect(screen.getByRole('tab', { name: /friday 24/i })).toHaveAttribute('aria-selected', 'true');
      // The focused tab's own name already speaks the day; the region is emptied, never stale.
      expect(region().textContent).toBe('');
    } finally {
      restore();
    }
  });

  it('does NOT re-announce a press of the ALREADY-pressed toggle (a no-op, ML-2/ML-30)', () => {
    const { restore } = renderAtViewport(DESKTOP, <EventScheduler initialDate={WEEK_N} />);
    try {
      fireEvent.click(button(/^next$/i));
      const beforeNode = region().firstElementChild;
      const beforeText = region().textContent;

      const week = button(/^week$/i);
      expect(week).toHaveAttribute('aria-pressed', 'true');
      fireEvent.click(week);

      expect(region().textContent).toBe(beforeText);
      expect(region().firstElementChild).toBe(beforeNode);
    } finally {
      restore();
    }
  });

  it('does NOT announce Today while today\'s week is already displayed (a no-op)', () => {
    render(<EventScheduler initialDate={new Date()} />);
    fireEvent.click(button(/^next$/i));
    fireEvent.click(button(/^back$/i));
    const beforeNode = region().firstElementChild;
    const beforeText = region().textContent;

    fireEvent.click(button(/^today$/i));

    expect(region().textContent).toBe(beforeText);
    expect(region().firstElementChild).toBe(beforeNode);
  });
  // --- Re-anchor half (task 3 — depends on the value-keyed re-sync effect). ---
  it('CLEARS the region when a DIFFERENT initialDate actually moves the displayed week', () => {
    const { rerender } = render(<EventScheduler initialDate={WEEK_N} />);
    fireEvent.click(button(/^next$/i));
    expect(region().textContent).toBe(weekLabel(addDays(WEEK_N, 7)));

    rerender(<EventScheduler initialDate={WEEK_N_PLUS_2} />);

    // Positive control FIRST: the re-anchor really moved the grid.
    expect(columnHeaders()[0]).toBe(format(startOfWeek(WEEK_N_PLUS_2, { weekStartsOn: 1 }), 'dd EEE'));
    // Silent AND empty — never the label of a week the header no longer shows.
    expect(region().textContent).toBe('');
  });

  it('KEEPS the Next label when the parent hands over the NAVIGATED week\'s Monday (the guard keeps it)', () => {
    // The default create-event path: after a cross-week Next the refetch hands the scheduler the
    // navigated week's Monday — a DIFFERENT value that the Monday guard keeps. An unconditional
    // clear here would wipe the label Next just announced (round-3 finding).
    const { rerender } = render(<EventScheduler initialDate={WEEK_N} />);
    fireEvent.click(button(/^next$/i));
    const label = weekLabel(addDays(WEEK_N, 7));
    const headerBefore = columnHeaders()[0];
    expect(region().textContent).toBe(label);

    rerender(<EventScheduler initialDate={startOfWeek(addDays(WEEK_N, 7), { weekStartsOn: 1 })} />);

    expect(columnHeaders()[0]).toBe(headerBefore);
    expect(region().textContent).toBe(label);
  });
});

// Plan 88.6.1-85 (close ruling P-94, owner 2026-10-17): VoiceOver read the time picker's day header
// as "19 mon" because its only name was the visible 'dd EEE' abbreviation. Each day columnheader is
// now NAMED with the full weekday and the day number ("Monday 5", never "05"), through WeekGrid's
// SEAM 7, while the visible text stays 'dd EEE'. Expected names come from the file's own
// WEEKDAY_NAMES table and plain getters, never date-fns (see the note above WEEKDAY_NAMES). No
// existing pin in this file was edited; the columnHeaders() helper still reads the visible text.
describe('EventScheduler — the day header is named with the full day (88.6.1-85, close ruling P-94)', () => {
  // Wednesday 2026-10-07, local noon: its week runs Monday 5 .. Sunday 11, so it holds five
  // single-digit days and two two-digit days.
  const WEEK_OF_OCT_5 = new Date(2026, 9, 7, 12, 0, 0);
  // Monday 2026-10-05, local noon: a single-digit day for the day view.
  const MONDAY_OCT_5 = new Date(2026, 9, 5, 12, 0, 0);
  const spokenDay = (d: Date) => `${WEEKDAY_NAMES[d.getDay()]} ${d.getDate()}`;
  // DH-2 and DH-3 read the same render, so the named half and the visible half cannot drift.
  const renderMondayDayView = () =>
    render(<EventScheduler initialDate={MONDAY_OCT_5} defaultView="day" />);

  it('DH-1 names the seven day columnheaders Monday 5 .. Sunday 11, in DOM order', () => {
    render(<EventScheduler initialDate={WEEK_OF_OCT_5} />);
    const expected = Array.from({ length: 7 }, (_, i) => spokenDay(new Date(2026, 9, 5 + i, 12, 0, 0)));
    // The literal list too, so the getter path cannot quietly agree with a wrong week.
    expect(expected).toEqual([
      'Monday 5', 'Tuesday 6', 'Wednesday 7', 'Thursday 8', 'Friday 9', 'Saturday 10', 'Sunday 11',
    ]);
    const resolved = expected.map((name) => screen.getByRole('columnheader', { name }));
    const all = screen.getAllByRole('columnheader');
    expect(all).toHaveLength(7);
    resolved.forEach((el, i) => {
      expect(all[i]).toBe(el);
    });
  });

  it('DH-2 the day view on a single-digit day names its one columnheader Monday 5', () => {
    renderMondayDayView();
    const header = screen.getByRole('columnheader', { name: spokenDay(MONDAY_OCT_5) });
    expect(spokenDay(MONDAY_OCT_5)).toBe('Monday 5');
    const all = screen.getAllByRole('columnheader');
    expect(all).toHaveLength(1);
    expect(all[0]).toBe(header);
    // The named element is the one that still shows the short visible text.
    expect(header.textContent).toBe('05 Mon');
  });

  it('DH-3 the same render still shows the visible header text 05 Mon, the text the dd EEE pins read', () => {
    // CONFIRM-ONLY half: green before and after this plan. The visible text is unchanged, so every
    // existing columnHeaders() pin keyed on format(day, 'dd EEE') keeps passing unedited.
    renderMondayDayView();
    expect(columnHeaders()).toEqual(['05 Mon']);
    expect(columnHeaders()).toEqual([format(MONDAY_OCT_5, 'dd EEE')]);
  });
});

// Phase 89.6-24, CI-01f: the phone day column's window was a fixed 305px, so at 200% text it showed
// fewer rows than at normal text while the rows it shows grew. It is a rem length now, 305px at a
// 16px root (19.0625rem), so it grows with the text like the rows inside it. Read from source: the
// window height is a prop of WeekGrid that jsdom lays out nowhere.
describe('89.6-24 CI-01f — the phone day window follows text size', () => {
  it('89.6-24 CI-01f: PHONE_GRID_MAX_HEIGHT is a rem length', () => {
    const src = fs.readFileSync(path.join(__dirname, 'EventScheduler.tsx'), 'utf8');
    const decl = /const PHONE_GRID_MAX_HEIGHT = '([^']+)';/.exec(src);
    expect(decl, 'LOCATOR: the phone window constant').not.toBeNull();
    expect(decl![1]).toMatch(/^\d+(\.\d+)?rem$/);
    expect(parseFloat(decl![1]) * 16, 'the window is 305px at a 16px root (normal text unchanged)').toBe(305);
  });
});

// Phase 89.6-24, GR (owner 2026-11-22: 'A row stays a row while everything in it fits whole. When it
// does not, items stack. Nothing is squeezed, shrunk, cut or broken to avoid stacking.'). Run
// 45832681571 read Create Event and Edit Event at 320 and 375 / 200%: Back / Today / Next ran past the
// dialog box (Next 319-432 in a 24-296 box) and so did the availability legend (More available
// 351-453), so the dialog scrolled sideways by 158px and 103px. Both are the shared cluster now: an
// item that cannot fit whole moves to the next line. jsdom lays nothing out: class pins.
describe('89.6-24 GR — the scheduler rows stack by whole items', () => {
  it('89.6-24 GR: the Back / Today / Next group and the availability legend are bb-clusters', () => {
    render(<EventScheduler initialDate={WEEK_N} heatmapData={heatmapFixture} />);
    const nav = screen.getByRole('button', { name: 'Back' }).parentElement as HTMLElement;
    expect(within(nav).getByRole('button', { name: 'Next' })).toBeInTheDocument();
    const legend = screen.getByText('Availability:').parentElement as HTMLElement;
    expect(within(legend).getByText('More available')).toBeInTheDocument();
    for (const [what, el] of [['the nav group', nav], ['the legend', legend]] as const) {
      const tokens = el.className.split(/\s+/);
      expect(tokens, what).toContain('bb-cluster');
      expect(tokens, what).not.toContain('flex');
    }
  });
});
