'use client';

// EventScheduler — the create-event time picker, rebuilt onto the shared WeekGrid engine
// (Phase 88.1 plan 09; SPEC Req 2 / Req 3 / Req 4 / Req 6).
//
// This replaces a calendar-library host that lived here from Phase 66 to Phase 88. Week view and
// day view are now literally the same code path parameterized by `days` (7 vs 1) — that is SPEC
// Req 2, and it is why there is no second component for the day arm.
//
// WHAT IS DELIBERATELY NOT HERE (so a future reader does not read absence as an oversight):
//   - Removing the calendar dependency from package.json is plan 88.1-16 (SPEC sequencing:
//     removal only AFTER parity is verified).
//   - The today COLUMN BODY carries no fill. That is a recorded narrowing with an alternative,
//     not an omission — see the DECISION marker on `renderDayHeader`.
//
// PLAN 88.1-11 ADDED: the drag RANGE machine (`usePaintGesture` in `'range'` mode) and the live
// selection rectangle it draws into WeekGrid's `overlay` seam, plus the gesture-accurate prompt
// copy fork. That closes the one capability the calendar library supplied for free.
//
// PLAN 88.1-12 ADDED: the phone geometry fork — below `md` the seven-column grid is replaced by
// `SchedulerWeekStrip` (day-granularity week scan) above a full-width single-day column, and the
// week/day toggle does not render. See the DECISION marker on `effectiveView` below.
//
// PLAN 88.1-13 ADDED: the today treatment (SPEC Req 8) as a paired ternary on the desktop day
// header, plus a TEMPORARY tint-strength A/B.
//
// PLAN 88.1-15 RESOLVED THAT A/B AND DELETED THE SCAFFOLDING. The owner walked both arms live at
// 375px on 2026-08-24 and picked ARM B ("I like B better") for BOTH themes; the strength now ships
// as a token value scoped to this component's subtree — see the DECISION marker on
// `TODAY_TINT_SCOPE` below. The A/B's deletion token now greps to 0 across `src/` — this sentence
// is worded to KEEP it at 0, the same discipline plan 88.1-12/13 used on `SchedulerWeekStrip`.
// Re-introducing a runtime arm switch would re-open a closed decision.
//
// PLAN 88.6.1-09 MOVED the viewport read behind both forks (88.1-11's copy, 88.1-12's geometry)
// into the shared `usePhoneViewport` hook; `isPhoneViewport` keeps its name and its false start.

import React, { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import {
  addDays,
  differenceInMinutes,
  format,
  isSameDay,
  isSameWeek,
  isToday,
  setHours,
  setMinutes,
  startOfDay,
  startOfWeek,
} from 'date-fns';
import { useSelfIdentity } from '../../lib/hooks/useSelfIdentity';
import { usePhoneViewport } from '../../lib/hooks/usePhoneViewport';
import { calendarWashColor, CALENDAR_WASH_RAMP } from '../../lib/availabilityColor';
import { WeekGrid, type WeekGridReadData } from './heatmap/WeekGrid';
import { maxAvailabilityPerDay, peakHourForDay } from './heatmap/dayAggregate';
import { slotCellName } from './heatmap/slotCellName';
import SchedulerWeekStrip, { SPOKEN_DAY_NAME_FORMAT, stripTabId, TODAY_CUE_CLASS } from './SchedulerWeekStrip';
import { StatusRegion } from '../../components/ui/StatusRegion';
import {
  usePaintGesture,
  pointResolver,
  type GestureBounds,
  type EdgeScrollTargets,
} from './heatmap/usePaintGesture';

// ---------------------------------------------------------------------------
// Grid geometry — 30-minute slots over 10:00-23:59, i.e. 28 rows. Carried verbatim from the
// outgoing host's `min`/`max`/`step` (10:00 AM -> 11:59 PM at step 30).
// ---------------------------------------------------------------------------
const START_HOUR = 10;
const SLOT_MINUTES = 30;
const SLOT_ROWS = 28;
const GRID_MAX_HEIGHT = '600px'; // parity with the outgoing h-[600px] container

/**
 * The phone day column's height budget (UI-SPEC "Measured geometry budget", read from source):
 * 600px of modal (src/app/components/Modal.tsx ("flex max-h-[90dvh] w-[calc(100%-1.5rem)]") `max-h-[90dvh]` at 667px tall) − ~61px header − 24px
 * `Modal.Body p-3` − ~150px of mode toggle, legend and selected-time panel ≈ 365px for the strip
 * plus the column; the strip takes 56px (`h-14`) and 4px of separation, leaving ~305px.
 *
 * That is about SIX of the 28 30-minute rows, which is precisely why WeekGrid's scroll-container
 * seam is mandatory here rather than optional, and why `scrollToTime` must land on peak
 * availability — the user opens onto six rows and they had better be the right six.
 *
 * The three inputs above are fixed by prior decisions (`Modal`'s max-h-[90dvh], src/app/components/Modal.tsx ("flex max-h-[90dvh] w-[calc(100%-1.5rem)]"), its phone gutter
 * `w-[calc(100%-1.5rem)]`, and `Modal.Body`'s `p-3`). They are inputs to this number, NOT
 * variables — overriding any of them to buy height here re-opens DEF-88-17-01 / 88-32 ruling 6.
 *
 * AMENDED Phase 89.6-24 (CI-01f): the window follows text size like the rows it shows; at 200% the
 * dialog scrolls as one below 12rem (plan 89.6-11, O-8 C), so the taller window cannot trap the page.
 * 19.0625rem is exactly 305px at a 16px root (305 / 16), so normal text is unchanged; 19rem would be 304px.
 */
const PHONE_GRID_MAX_HEIGHT = '19.0625rem';

export interface HeatmapMember {
  user_id?: string;
  username: string;
}

export interface HeatmapSlot {
  date: string;
  hour: number;
  availableCount?: number;
  availableMembers?: HeatmapMember[];
}

export interface HeatmapConflict {
  date: string;
  hour: number;
  user_id: string;
  username: string;
}

export interface EventSchedulerHeatmapData {
  slots?: HeatmapSlot[];
  totalMembers?: number;
  totalGroupMembers?: number;
  membersWithoutDataCount?: number;
  gcalConflicts?: HeatmapConflict[];
  weekStart?: string;
}

/*
 * DECISION Phase 88.1-09 (AMENDED premise, SPEC Req 3): the prop surface NARROWS — `minTime`,
 * `maxTime`, `step` and `events` are GONE, chosen OVER carrying four accepted-but-never-passed
 * props through the rebuild.
 *
 * VERIFIED, not assumed: the only live call site (`createEvent.js`, anchor `<EventScheduler`)
 * passes exactly `onWeekChange`, `onTimeSelected`, `initialDate`, `selectedSlot`, `heatmapData`,
 * `defaultView` and `scrollToTime` - plus `onActiveChange`, added by plan 88.6-39 (re-verified
 * 2026-10-15 by 88.6.1-24). `grep -rn "<EventScheduler"` finds no other producer.
 *
 * The `events` removal is a PREMISE CORRECTION TO SPEC Req 3, which lists a "busy-event overlay"
 * as a parity surface. Research found that surface has no producer: `events` defaulted to `[]`
 * and the busy branch of the outgoing `eventPropGetter` could never be reached, so the overlay
 * never rendered for any user. Building continuous-block busy layout for it would have been new
 * work wearing parity's clothes. The SELECTED-slot half of that same code path is NOT dead and
 * IS carried — see the selection block in `getCell` below.
 *
 * WHAT RE-OPENS IT: a real producer of external busy blocks (a personal-calendar overlay, say).
 * That is a feature with a design, not a restoration.
 */
export interface EventSchedulerProps {
  /** Commit a chosen range. Phase 66-01: the parent owns the canonical fields. */
  onTimeSelected?: (start: Date, end: Date) => void;
  /** Seeds the displayed week/day AND re-anchors it post-mount. See the hybrid contract below. */
  initialDate?: Date | null;
  /** Group availability for the displayed week (UTC wire). */
  heatmapData?: EventSchedulerHeatmapData | null;
  /** CAL-05: which arm to OPEN in. Seeds `currentView`; the user can toggle after mount. */
  defaultView?: 'week' | 'day';
  /** Phase 66-01: controlled highlight, projected from parent state. */
  selectedSlot?: { start: Date; end: Date } | null;
  /** Phase 66-03 CREVT-06: parent-derived peak-availability time. Date portion ignored. */
  scrollToTime?: Date | null;
  /** Bubbles navigation so the parent's heatmap fetch follows the user (SPEC Req 4). */
  onWeekChange?: (date: Date) => void;
  /**
   * Plan 88.6-39 (W52 / D-18): reports gesture engage/disengage to the parent, so blocks ABOVE
   * the grid can hold a height change until the finger lifts. Called THROUGH this component's
   * own active-change handler, never wired straight into the hook — see `handleActiveChange`.
   */
  onActiveChange?: (active: boolean) => void;
}

/** Wall-clock start of the slot at (row, col). setHours/setMinutes, so DST days stay honest. */
function slotStartFor(day: Date, row: number): Date {
  return setMinutes(
    setHours(day, START_HOUR + Math.floor(row / 2)),
    (row % 2) * SLOT_MINUTES
  );
}

/**
 * WeekGrid identifies a cell by the `data-coord="row:col"` attribute on its cell wrapper
 * (src/app/components/heatmap/WeekGrid.tsx ("data-coord={coordKey(row, col)}")). The gesture machine resolves targets
 * to that raw string and hands it straight back, so this is the ONE place the format is decoded.
 * A malformed value resolves to null and every caller treats that as "not a cell" — never a throw.
 */
function parseCoord(coord: string): { row: number; col: number } | null {
  const [row, col] = coord.split(':').map(Number);
  return Number.isInteger(row) && Number.isInteger(col) ? { row, col } : null;
}

/** Compact gutter label — hours only, sized for the 24px gutter (87.8-13 F-2). */
const SLOT_LABELS: string[] = Array.from({ length: SLOT_ROWS }, (_, row) => {
  if (row % 2 !== 0) return '';
  const t = slotStartFor(new Date(2000, 0, 1), row);
  return `${format(t, 'h')}${format(t, 'a').charAt(0).toLowerCase()}`;
});

function formatDuration(start: Date, end: Date): string {
  const minutes = differenceInMinutes(end, start);
  const hours = Math.floor(minutes / 60);
  const mins = minutes % 60;

  if (hours === 0) {
    return `${mins} min`;
  } else if (mins === 0) {
    return `${hours} ${hours === 1 ? 'hour' : 'hours'}`;
  } else {
    return `${hours}h ${mins}m`;
  }
}

/**
 * Plan 88.6-52 (W46 live-region half, SPEC R5 P1): the Selected Time panel's label and range text,
 * declared ONCE so the panel and the live region cannot drift. The region speaks exactly what the
 * panel prints — no new words.
 * AMENDED quick-261020-tz3 (VO-P2-3), the above kept as history: EXCEPT the separator. iOS
 * VoiceOver reads the panel's dash as nothing ("3pm 5pm 2 hours", owner 2026-10-20), so the spoken
 * line says "to" — the owner's own wording, ratified 2026-10-20 (R12; copy row VO3). The panel
 * keeps the dash.
 */
const SELECTED_TIME_LABEL = 'Selected Time:';
// DECISION quick-261020-tz3 (VO-P2-3): the SPOKEN range joins the times with "to", chosen OVER the
// panel's dash — VoiceOver speaks the dash as nothing. REJECTED: changing the visible panel too (not
// asked, and the e2e parser `readSelection` in e2e/event-scheduler-touch.spec.ts reads the dash).
// One formatter, two separators; a second range formatter or a string-replace of the dash is a
// decision, not a cleanup.
const SPOKEN_RANGE_SEPARATOR = ' to ';

/**
 * The panel's range text, e.g. "Wednesday, July 22, 7:00 PM - 9:30 PM". The live region passes
 * `SPOKEN_RANGE_SEPARATOR` instead of the panel's default dash (VO-P2-3).
 */
function formatSlotRange(start: Date, end: Date, separator: string = ' - '): string {
  return `${format(start, 'EEEE, MMMM d, h:mm a')}${separator}${format(end, 'h:mm a')}`;
}

/**
 * Plan 88.6-52: the nav-row header label, and the ONLY producer of it — the header and the
 * navigation announcement both read this, so the spoken and printed text cannot drift. Byte-identical
 * to what the header computed from `columnDates` before (day arm `[startOfDay(date)]`; week arm the
 * Monday-first week containing `date`).
 */
function formatViewLabel(date: Date, view: 'week' | 'day'): string {
  if (view === 'day') return format(startOfDay(date), 'EEEE, MMMM d, yyyy');
  const monday = startOfWeek(date, { weekStartsOn: 1 });
  return `${format(monday, 'MMM d')} - ${format(addDays(monday, 6), 'MMM d, yyyy')}`;
}

const NAV_BUTTON_CLASS =
  'inline-flex min-h-11 items-center justify-center rounded-btn border border-line px-3 ' +
  'text-sm text-content-secondary hover:text-content-primary hover:bg-surface-hover ' +
  'transition-colors duration-200 ease-out ' +
  'focus:outline-hidden focus-visible:focus-ring';

/* ============================================================================================
   THE TODAY TINT — SPEC Req 8, RESOLVED. Owner pick, live A/B at 375px, 2026-08-24: ARM B, both
   themes ("I like B better", recorded verbatim in `88.1-CONTEXT.md` under "Walkthrough additions").

   DECISION Phase 88.1 (plan 15, Req 8): the picked strength ships as a TOKEN VALUE re-pointed for
   this component's SUBTREE — `--color-bg-accent-subtle` resolves to `--color-bg-today-tint`
   (globals.css, light `amber-200` / dark `#513902`) for everything inside the scheduler root, and
   for nothing outside it. Chosen OVER three alternatives, each rejected for a different reason:
     - BUMPING the global `--color-bg-accent-subtle` in `globals.css`. Rejected on a MEASURED
       census: that token has ~13 other consumers (five invite/restore pages, `BallotSection`,
       `PendingMemberBanner`, `ManageMembers`, `EmptyState`, plus the MergedHeatmap pair — since
       DELETED by plan 88.1-16). The owner judged ONE surface; a global bump repaints nine he
       never saw. The deletion only LOWERS that count; it does not re-open this alternative.
     - BRANCHING THE CLASS STRINGS (a `bg-surface-today-tint` utility on the today arm of each
       ternary). Rejected: `DECISION Phase 88-27 D-32` is literal — "token VALUE only, never the
       ternary shape" — and the paired-ternary shape is what `tintTreatment.test.ts` and four
       `EventScheduler.test.tsx` pins are written against. Moving it is a decision, not a tidy-up.
     - KEEPING THE `next-themes` READ the A/B used to pick a per-theme literal in JS. Rejected: the
       theme fork now lives in the CSS cascade where it belongs (the token's own `.dark`
       declaration), so this scope is a static object with no hook, no hydration fork, and no
       theme-flash window. That is also why the `next-themes` import is gone from this file.

   THE OVERRIDDEN PROPERTY IS `--color-bg-accent-subtle`, AND OVERRIDING THE `surface-*` NAME
   INSTEAD IS INERT. Carried from plan 88.1-13's MEASUREMENT of a real `next build` of this app, not
   from reading `globals.css`: the source declares the `@theme` key as
   `--color-surface-accent-subtle: var(--color-bg-accent-subtle)` (src/app/globals.css ("--color-surface-accent-subtle: var(--color-bg-accent-subtle);")), which reads
   as though either name would work — but Tailwind v4 RESOLVES that one-level alias when it emits
   the utility, and the shipped rule is literally
       .bg-surface-accent-subtle{background-color:var(--color-bg-accent-subtle)}
   so a descendant override of the `surface-*` name is never consulted by anything. Re-pointing
   this at the `surface-*` name would silently un-ship the owner's pick with nothing going red.

   THE SCOPE IS THE WHOLE SCHEDULER SUBTREE, WHICH IS A TRADE, NOT AN ACCIDENT: it is what lets the
   desktop day header (`renderDayHeader`) and the phone strip cell (src/app/components/SchedulerWeekStrip.tsx ("today ? 'bg-surface-accent-subtle rounded-t-xs'"),
   `today ? 'bg-surface-accent-subtle rounded-t-xs'`)
   share one declaration, and both are today sites. The cost is that ANY FUTURE
   `bg-surface-accent-subtle` ADDED INSIDE THIS COMPONENT WOULD ALSO GET THE STRONGER TINT — today
   there are exactly two, both today sites (censused 2026-08-24). If a non-today accent-subtle
   surface is ever added here, narrow this scope rather than deleting it.

   CONTRAST, recorded so it is chosen with rather than around: the day-number `text-accent` over the
   light arm measures 1.72:1 (it was 1.93:1 at arm A), against the 4.5:1 AA floor — BOTH arms fail,
   and the owner picked the more visible of two failing values with that stated. Phase 88.3 owns the
   ~15-site light `text-accent` census (`.planning/deferred/phase-88.3.md`, coordination
   recorded by plan 88.1-06). DARK passes either way: 5.05:1 at arm B.

   ——— AMENDED Phase 88.3 (Req 5), original reasoning above KEPT AS HISTORY: that deferral is
   CLOSED. This site is RESOLVED, not inherited — the paragraph above shipped true and is now
   false, so it is amended rather than deleted.
   TAKEN: the day number moves from `text-accent` to `text-content-accent`, whose LIGHT value is
   amber-800 `#92400e` (src/app/globals.css ("--amber-800: #92400e;"), minted by plan 88.3-04).
   Measured 2026-08-26 against
   `src/lib/wcag.ts`: **5.69:1 on this amber-200 arm-B tint** — over the 4.5:1 AA floor — plus
   6.26 on the warm-100 page and 7.09 on the white card. The DARK arm is amber-500 on `#513902`
   at **5.05:1**, BYTE-IDENTICAL to what shipped, because dark `--color-accent-text` is declared
   at today's `--color-accent` value on purpose.
   AMENDED Phase 88.9-22 (owner pick F4b, 88.9-PICKS-B8A.json, 2026-11-07): dark accent-text is amber-400
   now, 6.50:1 on #513902 (was 5.05), still a byte-copy of dark --color-accent.
   UNCHANGED, and this is the half a reader would get wrong: the owner-picked ARM B tint is NOT
   touched, and the `DECISION Phase 88-27 D-32` paired-ternary SHAPE is not touched either — only
   the class token inside the TRUE ARM moves. `accentSweep.test.ts` test 6 and
   src/app/tintTreatment.test.ts ("4. the three UI-SPEC §10.3 exemplars carry their designed treatment") (`expect(scheduler).toMatch(`) both pin that shape at this site.
   STILL REJECTED, and both are recorded because the SPEC listed this as an open fork and neither
   was needed: (a) LIGHTENING the owner-picked arm-B tint to buy the old amber a passing ratio —
   the owner judged that tint at 375px and a contrast fix must not silently re-open his pick;
   (b) MINTING A SPECIAL-CASE AMBER for this one site — the shared text-safe token clears the
   floor here with 1.19 to spare, so a second near-identical amber would be idiom proliferation
   with no ratio to show for it.
   The mirrored paragraph at `globals.css` (the `--color-bg-today-tint` marker) is amended in the
   same terms by the same phase. Re-pointing this day number back at `text-accent` because
   "accent is the accent token" restores a 1.72:1 label — that is a decision, not a cleanup.
   ============================================================================================ */
const TODAY_TINT_SCOPE = {
  '--color-bg-accent-subtle': 'var(--color-bg-today-tint)',
} as React.CSSProperties;

export default function EventScheduler({
  onTimeSelected,
  initialDate,
  heatmapData = null,
  // CAL-05: initial visual view ('week' | 'day'). Day-tap entry passes 'day' so the picker opens
  // focused on the tapped day. Honoured as a PROP contract, not for one caller — there are two
  // producers (src/app/groupHomePage/page.js ("initialVisualView={calendarEntryMode}"), and
  // `gameDetail/page.js`, anchor `initialVisualView={dateParam ? 'day' : undefined}`, the latter guarded by
  // DECISION Phase 65-03 EVT-05). Default 'week' keeps the header-button entry path unchanged.
  defaultView = 'week',
  // Phase 66-01: controlled selected slot. Parent (createEvent.js) owns the canonical date/time
  // state via newEvent.start_date + duration_minutes and derives this prop with a useMemo.
  // Round-trips visual <-> manual are preserved because both modes read/write the same state.
  // THERE IS NO LOCAL SELECTION STATE IN THIS COMPONENT, and there must not be one.
  selectedSlot = null,
  scrollToTime = null,
  onWeekChange,
  onActiveChange,
}: EventSchedulerProps) {
  // ---------------------------------------------------------------------------
  // Displayed-date ownership. INTERNAL state seeded from `initialDate`, with exactly TWO writers
  // past the seed — carried verbatim from the outgoing component because both halves are
  // load-bearing and neither is obvious:
  //
  //   (a) NAV writes it immediately BEFORE bubbling `onWeekChange`. The prefill / edit-event
  //       paths pin the parent's `initialDate` to the prefill date and never follow navigation
  //       (`createEvent.js`, anchor `const calendarInitialDate`, its `prefillDate` and
  //       `editingEvent` arms), so a FULLY CONTROLLED reading of `initialDate` would freeze
  //       week and day nav dead on those paths.
  //   (b) A post-mount effect re-syncs whenever `initialDate` CHANGES — now ACROSS WEEKS ONLY,
  //       see the marker on the effect below. That is the Phase 71.2 poll-CTA anchor: on the
  //       `promptId` journey the poll's own `weekStart` only arrives after the fetch resolves,
  //       so a mount-only seed opens on the wrong week and shows no tiles. It is also the nav
  //       blank-grid fix. BOTH of those reasons are CROSS-week by construction — the poll
  //       anchor arrives with the poll's own `weekStart` (a different week, or the re-sync is a
  //       no-op anyway), and the blank-grid fix exists precisely because the grid is showing a
  //       week the data is not for. A SAME-week re-anchor has no consumer at all: it is the
  //       CR-01 defect. `createEvent.js` re-emits the FETCHED WEEK'S MONDAY as a fresh `Date`
  //       after every heatmap fetch (src/app/components/createEvent.js ("monday: startOfWeek(anchor, { weekStartsOn: 1 }),") -> src/app/components/createEvent.js ("initialDate={calendarInitialDate}")), and in the day arm — the only arm below
  //       `md` — that moved the displayed day to Monday on every non-Monday.
  //
  // `initialDate` is therefore a HYBRID contract: neither a mount-only seed nor a controlled
  // prop. Both readings are pinned (EventScheduler.test.tsx / createEvent.integration.test.tsx).
  // The VIEW TOGGLE is not a third writer — toggling week<->day never moves the date.
  // ---------------------------------------------------------------------------
  const [currentDate, setCurrentDate] = useState<Date>(initialDate || new Date());
  const [currentView, setCurrentView] = useState<'week' | 'day'>(
    defaultView === 'day' ? 'day' : 'week'
  );

  // Plan 88.6-52 (W46 live-region half): what the always-mounted polite region says. `seq` keys the
  // rendered text node, so every utterance REPLACES it — see the DECISION marker at the region.
  // Every utterance goes through `announce`, never through `setAnnouncement` directly: a same-string
  // set would be a React bail-out and speak nothing (gap-lap ML-1).
  const [announcement, setAnnouncement] = useState<{ seq: number; text: string }>({
    seq: 0,
    text: '',
  });
  const announce = useCallback(
    (text: string) => setAnnouncement((prev) => ({ seq: prev.seq + 1, text })),
    []
  );

  /* DECISION Phase 88.1-20 (CR-01, 88.1-REVIEW.md): writer (b) ignores exactly one class of
     incoming value — a WEEK ANCHOR for the week ALREADY DISPLAYED, i.e. the Monday of the week
     `currentDate` is in. Everything else still re-anchors, including a same-week DIFFERENT DAY.

     WHY THAT SHAPE AND NOT PLAIN `isSameWeek`: a plain same-week suppression was tried first and
     turned two Req-13 pins red ("starts at the TOP on a day with no availability" and
     "RE-DERIVES the landing when the displayed day changes", `EventScheduler.test.tsx`), both of
     which move the displayed day WITHIN one week through `initialDate` and expect the day-peak
     landing to follow. A same-week different-day hand-over is a genuine day intent; the week's
     own Monday is not, because the only producer of that value is the parent's FETCH ANCHOR
     (`createEvent.js`, anchor `setHeatmapWeekAnchor({` on the group path -> the
     `heatmapWeekAnchor?.monday` fallthrough in `calendarInitialDate`; the setter was named
     `setHeatmapWeekStart` when this was written),
     re-emitted as a fresh `Date` after every heatmap fetch. In the day arm — the only arm below
     `md` — taking it moved the displayed day to Monday on every non-Monday. That is CR-01.

     Chosen OVER two rejected alternatives:
       (i) stabilising `heatmapWeekStart`'s identity in `createEvent.js` (rejected: it makes the
           fix depend on ONE parent memo staying stable forever, and any OTHER parent handing
           over a week anchor re-opens the bug; the guard belongs to the consumer's contract,
           which is where the contract is documented — right above this line), and
      (ii) making `initialDate` a mount-only seed (rejected: the comment directly above says that
           breaks the Phase 71.2 poll CTA, and it is pinned at two layers).

     This closes the RE-SYNC half of CR-01 only. The SEED half — the scheduler mounting when the
     heatmap fetch has already resolved, so `initialDate` is the anchor before this effect ever
     runs — cannot be closed here: at mount a Monday from the fetch and a Monday from
     `prefillDate` are indistinguishable to this component, and defaulting to today would break
     "tap Monday -> create event on Monday". It is closed at the parent, where the two are
     distinguishable — see the matching marker at `createEvent.js`'s `calendarInitialDate`.
     BOTH halves are reachable in production: `createEvent.js` gates the whole form on the
     GROUP-MEMBERS fetch (anchor `Loading group members...`) while the heatmap effect (anchor
     `const fetchHeatmap`) runs independently, so which of the
     two paths you get is a race between two network calls.

     The boundary is MONDAY deliberately (`weekStartsOn: 1`), matching `heatmapWeekStart`'s own
     snap (`createEvent.js`, anchor `const todayMondayLocal = startOfWeek(`), `resolveWeekNav` and
     `weekDates` below — a different boundary
     here would suppress re-anchors the fetch considers cross-week and vice versa.
     The FUNCTIONAL form is load-bearing: adding `currentDate` to the deps would re-run this
     effect on every navigation and defeat the guard.

     AMENDED Phase 88.6-52 (gap-lap DR-1, owner ruling 2026-09-28 "F1 - fix now"), everything above
     KEPT: the effect is now keyed on the anchor's VALUE (`initialDate.getTime()`), not its
     IDENTITY. The parent's per-fetch re-emission described above hands over a fresh `Date` even
     when the value has not changed — on the prefill (day-tap) and poll paths that value is the
     ORIGINAL week's date, so after a cross-week Back/Next the refetch re-fired this effect, the
     guard saw a cross-week value, and the grid snapped back to where the user started (measured
     2026-09-24 by the gap-lap review; re-measured RED by plan 88.6-52's pins before this edit). A
     same-value re-emission now never re-fires; a DIFFERENT value (the 71.2 poll anchor arriving,
     the CR-01 same-week different-day hand-over) still re-anchors through the unchanged guard.
     Chosen OVER alternative (i) AGAIN — stabilising the anchor's identity in `createEvent.js` —
     for the reason recorded above: the guard belongs to the consumer's contract, and this extends
     the consumer's own guard. KNOWN RESIDUE: `createEvent.js`'s today-substitution branch
     (`!fromNavigation && isSameWeek(now, monday) ? now : monday`) yields a new `now` VALUE per memo
     run; it is gated on `!fromNavigation`, so it fires only when no navigation caused the fetch
     and cannot revert one.
     The effect ALSO clears the live region (see the marker there) — but ONLY when the anchor
     actually MOVES the displayed date. The refetch after a cross-week Next hands over the
     NAVIGATED week's Monday, a different value the guard KEEPS; an unconditional clear would wipe
     the label Next just announced. The displayed date is read from `currentDateRef` (a render-time
     mirror, the `commitRef` idiom) and NOT from the closure or the deps — adding `currentDate` to
     the deps re-opens DR-1, for the reason in the paragraph above. The one added line in the
     updater (`prev.getTime() === initialDateKey`) keeps the old identity bail-out at mount, where
     the old code returned the very object `useState` was seeded with. */
  const initialDateKey = initialDate ? initialDate.getTime() : null;
  const currentDateRef = useRef(currentDate);
  currentDateRef.current = currentDate;
  useEffect(() => {
    if (initialDateKey == null) return;
    const anchor = new Date(initialDateKey);
    const shown = currentDateRef.current;
    const reanchors =
      !(
        isSameWeek(anchor, shown, { weekStartsOn: 1 }) &&
        isSameDay(anchor, startOfWeek(shown, { weekStartsOn: 1 }))
      ) && !isSameDay(anchor, shown);
    if (reanchors) announce('');
    setCurrentDate((prev) => {
      if (prev.getTime() === initialDateKey) return prev;
      const displayedMonday = startOfWeek(prev, { weekStartsOn: 1 });
      const isAnchorForDisplayedWeek =
        isSameWeek(anchor, prev, { weekStartsOn: 1 }) &&
        isSameDay(anchor, displayedMonday);
      return isAnchorForDisplayedWeek ? prev : anchor;
    });
  }, [initialDateKey, announce]);

  /* DECISION Phase 88.6.1-09 (D-16): this component's phone/desktop fork reads the shared hook,
     chosen OVER keeping its own subscription while two more surfaces copy it. The fork's
     DECISION Phase 88.1-11 (state fork over responsive classes; false first render for SSR
     parity) lives with the hook in `src/lib/hooks/usePhoneViewport.ts` since 88.6.1-09.
     Re-inlining is a decision, not a cleanup. */
  const isPhoneViewport = usePhoneViewport();

  // Phase 72-02 UAT: identify the viewing user so we can render a self-conflict line in the
  // per-slot tooltip. 87.4 PR-2 (D-02): UUID-only compare against selfUuid.
  const { selfUuid } = useSelfIdentity();

  // Build heatmap lookup: "localDate_localHour" -> slot.
  // The wire is UTC; the grid is LOCAL. Carried verbatim — `createEvent.js`'s
  // `const peakScrollTime` mirrors this
  // exact keying for `peakScrollTime`, so the two must not drift.
  const heatmapLookup = useMemo(() => {
    const map = new Map<string, HeatmapSlot>();
    if (!heatmapData?.slots) return map;
    for (const slot of heatmapData.slots) {
      const utcDate = new Date(`${slot.date}T${String(slot.hour).padStart(2, '0')}:00:00Z`);
      const localDateStr = format(utcDate, 'yyyy-MM-dd');
      const localHour = utcDate.getHours();
      map.set(`${localDateStr}_${localHour}`, slot);
    }
    return map;
  }, [heatmapData]);

  // Build conflict lookup: "localDate_localHour" -> [{ user_id, username }]. Same keying.
  const conflictLookup = useMemo(() => {
    const map = new Map<string, Array<{ user_id: string; username: string }>>();
    if (!heatmapData?.gcalConflicts) return map;
    for (const c of heatmapData.gcalConflicts) {
      const utcDate = new Date(`${c.date}T${String(c.hour).padStart(2, '0')}:00:00Z`);
      const localDateStr = format(utcDate, 'yyyy-MM-dd');
      const localHour = utcDate.getHours();
      const key = `${localDateStr}_${localHour}`;
      if (!map.has(key)) map.set(key, []);
      map.get(key)!.push({ user_id: c.user_id, username: c.username });
    }
    return map;
  }, [heatmapData]);

  const totalMembers = heatmapData?.totalMembers || 0;
  const membersWithoutDataCount = heatmapData?.membersWithoutDataCount || 0;
  const totalGroupMembers = heatmapData?.totalGroupMembers || 0;

  /* DECISION Phase 88.1-12 (CONTEXT D-03 / D-04): below `md` the scheduler renders a week STRIP
     over a full-width SINGLE-DAY column, and `currentView` stops being consulted — there is no
     week/day toggle at phone because strip-plus-day IS the phone rendering. At `md` and above
     nothing changes: the seven-column fit-to-width grid and its toggle are exactly plan 88.1-11's.

     THE FORK IS matchMedia STATE, NOT `md:hidden` CLASSES — the same choice, for the same reasons,
     that plan 88.1-11 recorded as DECISION Phase 88.1-11, which lives with the shared hook in
     `src/lib/hooks/usePhoneViewport.ts` (moved there by 88.6.1-09), and it weighs far more here
     than it did for a sentence of copy. A CSS fork puts BOTH renderings in the DOM: two grids (~196 cells plus
     28), two `role="grid"`s, a `tablist` that is visually absent on desktop but still announced,
     and a week/day toggle that Req 7 says must not exist at phone yet would be present to every
     consumer reading the DOM rather than the cascade. It is also unassertable — jsdom applies no
     stylesheet, so no vitest pin could tell the two arms apart, and the arm pins this plan requires
     ("no toggle at phone", "exactly one day column") would all be vacuous.
     KNOWN COST, disclosed rather than hidden: `isPhoneViewport` starts false and is corrected in a
     mount effect, so the phone arm can paint one desktop frame first. Plan 88.1-11's marker fixed
     that initial value deliberately (SSR parity), so it is left alone here rather than quietly
     re-opened; see this plan's SUMMARY.

     `currentView` is still real state and is still the desktop toggle's — it is deliberately NOT
     cleared when the viewport narrows, so rotating a phone to landscape past `md` returns you to
     the arm you were in rather than resetting you to week.
     `effectiveView` is the ONE place the two inputs combine. Reading `currentView` directly
     anywhere below this line is the bug this variable exists to prevent. */
  const effectiveView: 'week' | 'day' = isPhoneViewport ? 'day' : currentView;

  // ---------------------------------------------------------------------------
  // Columns. Monday week start is kept — the outgoing localizer was never its only carrier
  // (`createEvent.js`, anchors `const todayMondayLocal = startOfWeek(` and
  // `isSameWeek(effectiveMondayForUI`, and the extracted `resolveWeekNav` both use weekStartsOn: 1).
  //
  // The week is computed unconditionally now: the day arm needs it too, because the phone strip
  // shows the week CONTAINING the displayed day. Both arrays are separately memoized and selected
  // by a ternary so `columnDates` keeps a stable identity — `getCell`'s per-coordinate cache is
  // keyed on it and a fresh array every render would defeat WeekGrid's ~196-cell memo.
  // ---------------------------------------------------------------------------
  const days = effectiveView === 'day' ? 1 : 7;
  const weekDates = useMemo(() => {
    const monday = startOfWeek(currentDate, { weekStartsOn: 1 });
    return Array.from({ length: 7 }, (_, i) => addDays(monday, i));
  }, [currentDate]);
  const dayDates = useMemo(() => [startOfDay(currentDate)], [currentDate]);
  const columnDates = effectiveView === 'day' ? dayDates : weekDates;

  // Which strip cell is the displayed day. Monday-first, so Sunday is index 6.
  const selectedDayIndex = useMemo(() => {
    const target = startOfDay(currentDate).getTime();
    const found = weekDates.findIndex((d) => d.getTime() === target);
    return found >= 0 ? found : 0;
  }, [weekDates, currentDate]);

  // Per-day aggregate for the strip: the MAX over each day's slots (see `dayAggregate.ts` for why
  // MAX and not a mean). Keyed on the same `${localDate}_${localHour}` map the grid cells read, so
  // the strip and the column can never disagree about the same day.
  const stripAggregates = useMemo(
    () =>
      maxAvailabilityPerDay(
        heatmapLookup,
        weekDates.map((d) => format(d, 'yyyy-MM-dd'))
      ),
    [heatmapLookup, weekDates]
  );

  // SPEC Req 13: the DISPLAYED day's own peak hour, for the day arm's landing (see the
  // scrollToTime effect below). Derived HERE, beside `stripAggregates`, and from the SAME
  // `heatmapLookup` on purpose — the strip tint and the column landing are then two readings of
  // one map and can never disagree about a day. `null` (no availability, or week arm) means the
  // effect does not scroll.
  const dayPeakHour = useMemo(
    () =>
      effectiveView === 'day'
        ? peakHourForDay(heatmapLookup, format(dayDates[0], 'yyyy-MM-dd'))
        : null,
    [effectiveView, heatmapLookup, dayDates]
  );

  // ---------------------------------------------------------------------------
  // Navigation. The per-arm STEP SIZE is the parity detail: the outgoing host inherited
  // `views={['week','day']}`, so its Next/Back moved a week in week view and a day in day view.
  // BOTH arms bubble through the same `onWeekChange(date)` regardless of granularity — the
  // parent's `resolveWeekNav` owns the same-week skip and the -3/+12 clamp, and the fetch stays
  // in `createEvent.js`'s `const fetchHeatmap`. Do not re-implement either here.
  // ---------------------------------------------------------------------------
  const navigateTo = useCallback(
    (date: Date) => {
      setCurrentDate(date);
      if (onWeekChange) onWeekChange(date);
    },
    [onWeekChange]
  );

  // Step granularity follows the DISPLAYED arm, so at phone Back/Next move one day — the strip
  // then re-renders on the week containing it, which is how you cross a week boundary there. Both
  // arms still bubble through `onWeekChange`, so the parent's same-week skip does the de-duping.
  const stepDays = effectiveView === 'day' ? 1 : 7;
  const goBack = useCallback(() => {
    const target = addDays(currentDate, -stepDays);
    navigateTo(target);
    announce(formatViewLabel(target, effectiveView));
  }, [navigateTo, announce, currentDate, stepDays, effectiveView]);
  const goNext = useCallback(() => {
    const target = addDays(currentDate, stepDays);
    navigateTo(target);
    announce(formatViewLabel(target, effectiveView));
  }, [navigateTo, announce, currentDate, stepDays, effectiveView]);
  /* DECISION Phase 88.1-09 (owner ruling 2026-08-22): the Today control is CARRIED, chosen OVER
     dropping it as chrome the rebuild does not need. The outgoing toolbar rendered one for free
     (no toolbar override existed, so it was in shipped UI), and the rebuild's promise is parity
     of NAV AFFORDANCES, not just of the grid. It routes through `navigateTo` exactly like Next
     and Back, so the parent sees an ordinary navigation and `resolveWeekNav` skips it when today
     is already inside the displayed week. Removing it is a decision, not a cleanup. */
  // Plan 88.6-52: Today announces ONLY when the label actually changes — Today on the week (or day)
  // already shown is a no-op and must not speak a "change" (gap-lap ML-30). The shown label is
  // computed INLINE here: the render-scope `viewLabel` is declared far below, and reading it from
  // this callback is a temporal-dead-zone error, not a shortcut.
  const goToday = useCallback(() => {
    const target = new Date();
    navigateTo(target);
    const label = formatViewLabel(target, effectiveView);
    if (label !== formatViewLabel(currentDate, effectiveView)) announce(label);
  }, [navigateTo, announce, currentDate, effectiveView]);

  // A strip tap is NAVIGATION at day granularity, so it routes through `navigateTo` rather than
  // becoming a third writer of `currentDate` (the two-writer rule at the top of this component is
  // load-bearing). It always lands inside the displayed week, so the parent's `resolveWeekNav`
  // recognises it as a same-week move and skips the refetch.
  const handleStripSelect = useCallback(
    (index: number) => {
      const day = weekDates[index];
      if (day) {
        navigateTo(day);
        // Plan 88.6-52: CLEARED, not announced — see the DECISION marker at the live region.
        announce('');
      }
    },
    [weekDates, navigateTo, announce]
  );

  // ---------------------------------------------------------------------------
  // Commit. ONE derivation serves the keyboard select, a tap and a drag range: the earlier row
  // opens the range and the later row closes it, so a BACKWARDS drag normalizes instead of
  // emitting a negative duration (threat T-88.1-29). A single-slot commit is just the degenerate
  // case where both rows are the same.
  //
  // `commitRef` is a latest-prop mirror so the gesture callbacks and the keyboard seam below can
  // be created ONCE. WeekGrid memoizes ~196 cells and hands them stable callbacks; a fresh
  // handler identity on every week change would be a re-render the engine explicitly guards.
  // ---------------------------------------------------------------------------
  const commitRows = useCallback(
    (rowA: number, rowB: number, col: number) => {
      const day = columnDates[col];
      if (!day) return;
      const first = Math.min(rowA, rowB);
      const last = Math.max(rowA, rowB);
      const start = slotStartFor(day, first);
      const end = slotStartFor(day, last + 1);
      if (onTimeSelected) onTimeSelected(start, end);
      /* DECISION Phase 88.6-52 (W46 live-region half, SPEC R5): the commit is announced HERE, in
         the one derivation, chosen OVER a keyboard-only hook in `handleCellSelect` — that would be
         a second path, and the tap and drag commits would stay silent. What reaches this line is
         MEASURED: keyboard Enter/Space (`handleCellSelect`), a mouse tap or drag, a touch TAP,
         which commits on finger-up (`usePaintGesture.ts`, anchor `a tap commits on finger-UP`),
         and a touch long-press drag (`LONG_PRESS_MS = 300`); grid cells carry no click handler and
         none is added (D-10).
         MEASURED on iOS VoiceOver 2026-10-04 (owner): a double-tap commits;
         TalkBack unmeasured, routed to Phase 92
         (`.planning/deferred/phase-92.md`, the 2026-10-04 APPEND) — amended in place by
         88.6.1-24 (D-10; AT correction 7, which also corrected the long-press-only touch claim
         this sentence used to make). The utterance is the panel's printed text verbatim (label +
         range + duration), so a screen-reader user hears no new words.
         AMENDED quick-261020-tz3 (VO-P2-3), the above kept as history: EXCEPT the separator — iOS
         VoiceOver reads the dash as nothing ("3pm 5pm 2 hours", owner 2026-10-20), so the spoken
         range says "to", the owner's own wording, ratified 2026-10-20 (R12). The panel keeps the
         dash. */
      announce(
        `${SELECTED_TIME_LABEL} ${formatSlotRange(start, end, SPOKEN_RANGE_SEPARATOR)} (${formatDuration(start, end)})`
      );
    },
    [columnDates, onTimeSelected, announce]
  );
  const commitRef = useRef(commitRows);
  commitRef.current = commitRows;

  // SPEC Req 6: keyboard commit runs through `useHeatmapCell`'s EXISTING Enter/Space branch,
  // routed by WeekGrid's seam 5. There is no second keyboard handler in this file, and adding
  // one would be the regression that seam exists to prevent.
  const handleCellSelect = useCallback((row: number, col: number) => {
    commitRef.current(row, row, col);
  }, []);

  // ---------------------------------------------------------------------------
  // The opening scroll position. WeekGrid's `scrollContainerRef` is ONE seam with three
  // consumers — this, the rAF edge auto-scroll (88.1-03) and the phone day column (88.1-12).
  // Resolve the row, then read its authored offset RELATIVE TO THE FIRST TIME ROW (row 0's own
  // offset is subtracted — see the DECISION at the assignment); no geometry is fabricated, so in
  // jsdom (where every box is zero) this is an inert no-op rather than a false pass — plan
  // 88.1-18's pins and quick-261020-tz3's VO-P2-2 pin make it observable by stubbing `offsetTop`,
  // which is a test-side mechanism only.
  //
  // TWO ARMS AS OF SPEC Req 13. The WEEK arm is the original Phase 66-03 CREVT-06 parity path
  // and still lands on the parent's week-wide `scrollToTime`. The DAY arm no longer reads
  // `scrollToTime` AT ALL — it derives the displayed day's own peak from `heatmapLookup`.
  //
  /* DECISION Phase 88.1-18 (SPEC Req 13, owner walkthrough 2026-08-24): in day view the landing
     is derived from the DISPLAYED DAY (`dayPeakHour`) and re-derives whenever the day changes,
     CHOSEN OVER continuing to apply the parent's week-wide `scrollToTime`. Rejected because on a
     phone roughly six of 28 rows are visible (see the `PHONE_GRID_MAX_HEIGHT` budget above), so a
     peak belonging to a DIFFERENT day lands the user on empty space — the owner's own diagnosis:
     "a holdover from seeing the whole week's times, when we are only seeing a day."

     AND, for an empty day, CHOSEN OVER falling back to the week peak (owner ruling 2026-08-24):
     no availability means NO SCROLL, so the column sits at the top of the grid (10:00). The
     explicit `scrollTop = 0` is not decoration — without it, navigating from a day WITH a peak to
     a day with none leaves the previous day's offset in place, which is the very thing this
     requirement removes (a scroll position belonging to another day).

     WEEK VIEW IS DELIBERATELY LEFT ON THE PARENT'S VALUE, including its `prefillDate` scoping
     (see the marker above `peakScrollTime` in `createEvent.js`). Re-unifying the two arms is a
     decision, not a cleanup. */
  // ---------------------------------------------------------------------------
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    const container = scrollContainerRef.current;
    if (!container) return;

    let minutesFromStart: number;
    if (effectiveView === 'day') {
      if (dayPeakHour === null) {
        container.scrollTop = 0;
        return;
      }
      minutesFromStart = (dayPeakHour - START_HOUR) * 60;
    } else {
      if (!scrollToTime) return;
      minutesFromStart =
        (scrollToTime.getHours() - START_HOUR) * 60 + scrollToTime.getMinutes();
    }

    const row = Math.max(
      0,
      Math.min(SLOT_ROWS - 1, Math.floor(minutesFromStart / SLOT_MINUTES))
    );
    const cell = container.querySelector(`[data-coord="${row}:0"]`) as HTMLElement | null;
    if (!cell) return;
    /* DECISION quick-261020-tz3 (VO-P2-2, owner 2026-10-20: "I see a sliver of the selected time
       at the top of the time picker"): the scroll target is the cell's offset MINUS the first time
       row's offset, CHOSEN OVER the raw `cell.offsetTop`. The sticky day header lives in the same
       positioned grid as the cells (`heatmap/WeekGrid.tsx`, anchor: className="grid gap-px
       relative"), so row r's offsetTop already includes the header's height and the raw value
       landed row r UNDER the header (measured in CI, run 39559380129: 37px of the row hidden on
       every strip day). Row 0's offset IS that header height plus the grid gap, so subtracting it
       lands row r exactly where row 0 sits unscrolled, fully below the header, with no pixel
       value written anywhere. REJECTED: a hard-coded header height (a pixel constant that is wrong
       the day the header's padding or font changes, and the jsdom pin runs two header heights so
       that constant cannot pass it) and `scroll-margin-top` (it only applies to `scrollIntoView`
       and scroll snapping, never to a direct `scrollTop` assignment, so it could not act here at
       all). DECISION 88.1-18's row choice above is untouched; only the offset base changed. */
    const firstRow = container.querySelector('[data-coord="0:0"]') as HTMLElement | null;
    container.scrollTop = cell.offsetTop - (firstRow?.offsetTop ?? 0);
  }, [scrollToTime, effectiveView, currentDate, dayPeakHour]);

  // ---------------------------------------------------------------------------
  // DRAG RANGE SELECTION (plan 88.1-11, SPEC Req 5 / Req 3).
  //
  // This is the one capability the calendar library supplied for free: its `selectable` +
  // `onSelectSlot` reported a start/end PAIR. WeekGrid has per-cell paint, which is a different
  // gesture, so the pair machine is `usePaintGesture` in `'range'` mode — anchor on pointerdown,
  // extend on movement, commit ONCE on release. Nothing commits mid-drag.
  //
  // DECISION Phase 88.1-11 (AMENDED, C2): the long-press threshold moves 250ms -> 300ms.
  // PREMISE RE-VERIFIED this session, not inherited: the deleted Phase 68-03 MOB-07 machine held
  // 250ms (`EventScheduler.js`, deleted in FE commit `3ff46e7`; the value is recorded in 88.1-09's
  // SUMMARY as it was removed), and it had
  // NO slop cancellation and NO edge auto-scroll. The replacement is the single owner-ruled
  // 87.8-14 model (ruling 2026-08-02, model (a): long-press paints, plain drag scrolls natively,
  // tap commits one slot) at that model's 300ms, chosen OVER re-tuning the shared hook down to
  // the scheduler's old number — one model, one threshold, two consumers. The OWNER RULING IS
  // UNCHANGED; only this surface's conformance to it is new. Re-pointing this at 250ms would
  // fork the two grids' feel again, which is the thing 87.8-14 fixed. Per pitfall P5 no pin
  // asserts either number: gesture TIMING is the Playwright layer's (plan 88.1-14).
  //
  // DECISION Phase 88.1-11 (range shape): a drag commits on the ANCHOR's DAY COLUMN, with only
  // the ROWS normalized — chosen OVER letting a horizontal drag span days. A cross-day pair
  // would reach `createEvent.js`'s `onTimeSelected={(start, end) =>` as a `duration_minutes`
  // measured in days, which the
  // manual 1-720 minute field it round-trips through cannot express and no backend contract
  // accepts; the grid's own client-side bound is one day's 10:00-23:59 window (threat
  // T-88.1-29). Multi-day event ranges are a feature with a design, not a drag affordance.
  // ---------------------------------------------------------------------------
  const [dragRect, setDragRect] = useState<{
    top: number;
    left: number;
    width: number;
    height: number;
  } | null>(null);

  // The injected resolver (RESEARCH C11). WeekGrid marks cells with `data-coord`;
  // AvailabilityGrid marks its own with a different attribute — injecting the name is precisely
  // why neither consumer had to change and why `e2e/availability-grid-touch.spec.ts` stays
  // untouched (D-02). Built once: the hook keeps every returned handler stable only if what it
  // is given is stable too.
  const resolvePoint = useMemo(() => pointResolver('data-coord'), []);

  /**
   * Measure the live selection rectangle against the POSITIONED GRID BODY.
   *
   * Called from the gesture callbacks (a committed-DOM read in an event handler), never during
   * render and never from a layout effect: `onExtend` only fires when the resolved CELL changes,
   * so this runs a few dozen times per drag rather than once per pointermove, and folding the
   * measurement into the same state update keeps that one render instead of two.
   *
   * Offsets are used rather than client rects on purpose — `offsetTop`/`offsetLeft` are relative
   * to the grid body (WeekGrid's `relative` container is the offsetParent), which is exactly the
   * box the overlay layer is `inset-0` of, so the rectangle travels WITH the scroll instead of
   * sticking to the viewport during edge auto-scroll.
   */
  const measureDragRect = useCallback((anchorCoord: string, currentCoord: string) => {
    const container = scrollContainerRef.current;
    const anchor = parseCoord(anchorCoord);
    const current = parseCoord(currentCoord);
    if (!container || !anchor || !current) return null;
    const first = Math.min(anchor.row, current.row);
    const last = Math.max(anchor.row, current.row);
    const firstEl = container.querySelector<HTMLElement>(`[data-coord="${first}:${anchor.col}"]`);
    const lastEl = container.querySelector<HTMLElement>(`[data-coord="${last}:${anchor.col}"]`);
    if (!firstEl || !lastEl) return null;
    return {
      top: firstEl.offsetTop,
      left: firstEl.offsetLeft,
      width: firstEl.offsetWidth,
      height: lastEl.offsetTop + lastEl.offsetHeight - firstEl.offsetTop,
    };
  }, []);

  const handleExtend = useCallback(
    (anchorCoord: string, currentCoord: string) => {
      setDragRect(measureDragRect(anchorCoord, currentCoord));
    },
    [measureDragRect]
  );

  /**
   * THE ONE ACTIVE-CHANGE HANDLER (Plan 88.6-39, W52 / D-18). The hook's `onActiveChange` is
   * wired to THIS, and the parent's forwarded prop is called THROUGH it — never wired straight
   * into the hook. Two things depend on that composition:
   *
   *   - The FALSE edge is also where `dragRect` gets cleared. `setDragRect(null)` had exactly one
   *     call site, inside `handleRangeCommit` (the hook's `onCommit`), and `pointercancel` never
   *     reaches `onCommit` — so a cancelled gesture used to leave its selection rectangle drawn
   *     over the grid (threat T-88.6-110). Passing the parent's prop straight through drops this
   *     clear, and the `pointercancel` pin in `EventScheduler.test.tsx` reds on it.
   *   - The TRUE edge does NO state work here, deliberately. A `setState` at gesture engage
   *     re-renders this component and reconciles ~196 memoized cells — the jank this whole
   *     signal exists to prevent. On the false edge `setDragRect(null)` when `dragRect` is
   *     already `null` is a React bail-out, so the quiet path stays quiet there too.
   *
   * Built once with a ref mirror for the parent prop (the `argsRef` idiom this file already uses
   * for `commitRef`), because the hook keeps its handlers stable only if what it is given is.
   */
  const activeChangeRef = useRef(onActiveChange);
  activeChangeRef.current = onActiveChange;

  const handleActiveChange = useCallback((active: boolean) => {
    if (!active) setDragRect(null);
    activeChangeRef.current?.(active);
  }, []);

  const handleRangeCommit = useCallback((anchorCoord: string, currentCoord: string) => {
    setDragRect(null);
    const anchor = parseCoord(anchorCoord);
    const current = parseCoord(currentCoord);
    if (!anchor || !current) return;
    commitRef.current(anchor.row, current.row, anchor.col);
  }, []);

  /**
   * Edge auto-scroll targets (RESEARCH C10 / pitfall P4 / threat T-88.1-32).
   *
   * BOTH axes are pointed at the grid's own scroll container, and the edge bands are measured
   * from its rect. The hook's documented VERTICAL DEFAULT is the page — correct for the
   * full-page check-in grid it was extracted from, wrong here: this grid lives inside a Radix
   * dialog whose content clips (overflow-y-auto; it scrolls as one only below the 12rem dialog container, 89.6-11) (src/app/components/Modal.tsx ("flex max-h-[90dvh] w-[calc(100%-1.5rem)]"))
   * with the body `overflow-y-auto` (src/app/components/Modal.tsx ("function ModalBody("), `flex-1 overflow-y-auto`), so a page-level
   * scroll is either inert or scrolls the page BEHIND the
   * modal. The symptom of getting this wrong is a paint that works but stops dead at the visible
   * edge — the exact owner-reported symptom 87.8-14 was written to fix, reappearing in a new
   * host. Built once so the hook's handlers stay referentially stable.
   */
  const edgeScroll = useMemo<EdgeScrollTargets>(
    () => ({
      scrollVerticalBy: (dy: number) => {
        const el = scrollContainerRef.current;
        if (el) el.scrollTop += dy;
      },
      scrollHorizontalBy: (dx: number) => {
        const el = scrollContainerRef.current;
        if (el) el.scrollLeft += dx;
      },
      getBounds: (): GestureBounds => {
        const el = scrollContainerRef.current;
        // No container = no edge band anywhere, which stops the rAF loop on its next tick
        // rather than spinning it against a degenerate zero rect.
        if (!el) {
          return {
            top: Number.NEGATIVE_INFINITY,
            left: Number.NEGATIVE_INFINITY,
            bottom: Number.POSITIVE_INFINITY,
            right: Number.POSITIVE_INFINITY,
          };
        }
        const rect = el.getBoundingClientRect();
        return { top: rect.top, bottom: rect.bottom, left: rect.left, right: rect.right };
      },
    }),
    []
  );

  const { handlers: gestureHandlers, gestureRef } = usePaintGesture<string>({
    // REQUIRED discriminator, and deliberately so (88.1-03): omitting it would compile to
    // per-cell paint callbacks and silently re-create the P6 defect the range arm prevents.
    mode: 'range',
    resolvePoint,
    onExtend: handleExtend,
    onCommit: handleRangeCommit,
    onActiveChange: handleActiveChange,
    edgeScroll,
  });

  /**
   * One node, two consumers: `scrollContainerRef` (scrollToTime parity + the edge-scroll
   * targets above) and the hook's `gestureRef`, which installs the CONDITIONAL non-passive
   * touchmove suppressor on the SCROLLING element. Both must point at the same element, so they
   * are merged into one stable callback ref rather than WeekGrid growing a second seam.
   *
   * Suppression is that listener, gated on the painting state — never a static CSS pan-blocker
   * (the property is deliberately not named anywhere in this file so plan 88.1-11's grep gate
   * can prove it is absent). A static blocker is evaluated at gesture start and cannot be
   * conditional, so it kills native scrolling across the whole surface (threat T-88.1-30).
   */
  const setScrollContainer = useCallback(
    (node: HTMLDivElement | null) => {
      scrollContainerRef.current = node;
      gestureRef(node);
    },
    [gestureRef]
  );

  // ---------------------------------------------------------------------------
  // Per-cell read data.
  //
  // DECISION Phase 88.1-11 (memo pressure, the obligation 88.1-09 handed forward IN WRITING):
  // the payloads are CACHED per coordinate for the life of their inputs, chosen OVER returning
  // a fresh object per call as this function did when it was written.
  //
  // WHY IT MATTERS NOW AND DID NOT BEFORE: `tooltipContent`, `style` and `children` are freshly
  // constructed objects/elements, so `ReadCell`'s `React.memo` — a shallow compare — sees three
  // changed props on EVERY cell every time WeekGrid re-renders. Before this plan WeekGrid
  // re-rendered on nav, view toggle, selection and heatmap load; 88.1-09 recorded that as
  // "harmless at this re-render frequency but NOT harmless once a drag re-renders". A drag now
  // re-renders WeekGrid each time the selection rectangle crosses a cell boundary, and an
  // uncached payload turns each of those into ~196 cell re-renders — what
  // `AvailabilityGrid.js` (anchor `smooth/janky boundary`) calls "the smooth/janky boundary on a phone, not a
  // micro-optimization".
  //
  // The cache is created INSIDE the memo, so its lifetime is exactly the inputs' lifetime and
  // there is no second invalidation rule to keep in sync with the dependency array. Returning a
  // fresh object per call again is a decision to re-introduce the drag re-render, not a cleanup.
  // ---------------------------------------------------------------------------
  const getCell = useMemo(() => {
    const cache = new Map<string, WeekGridReadData>();
    const compute = (row: number, col: number): WeekGridReadData => {
      const day = columnDates[col];
      const start = slotStartFor(day, row);
      const end = slotStartFor(day, row + 1);
      const dateStr = format(start, 'yyyy-MM-dd');
      const hour = start.getHours();
      const key = `${dateStr}_${hour}`;

      const slot = heatmapLookup.get(key);
      const conflicts = conflictLookup.get(key) || [];
      const availableCount = slot?.availableCount || 0;
      const hasAvailability = availableCount > 0;

      // ONE predicate shared by both the positive "is this conflict mine" compare and the
      // adjacent negative "other members" filter, so they cannot drift apart.
      const isMe = (id: string | undefined) => id != null && id === selfUuid;
      const userHasConflict = conflicts.some((c) => isMe(c.user_id));
      const otherConflicts = conflicts.filter((c) => !isMe(c.user_id));
      const annotated = hasAvailability || userHasConflict || otherConflicts.length > 0;

      /* DECISION Phase 88-23 DES-02 (carried, re-recorded at its new site): the canonical 5-step
         availability ramp is applied here as the TRANSLUCENT `calendarWashColor` variant, chosen
         OVER the opaque `mergedCellColor` the read grids use — this shading sits BEHIND gridlines
         and the selection block and must not cover them. The full derivation lives on
         `calendarWashColor` in src/lib/availabilityColor.ts. Do not reinline a private ramp here,
         and do not "unify" this onto the opaque one as a cleanup.
         The colour reaches the cell through the D-01 seam as `colorClass={null}` PLUS an inline
         `backgroundColor`, never through style alone: `calendarWashColor` returns `undefined` for
         the empty case by design, and ReadCell's default would then emit an OPAQUE
         `bg-surface-elevated` over the gridlines — and an appended `bg-*` also beats
         `bg-surface-accent-subtle` in the class string, which is a red gate in tintTreatment. */
      const backgroundColor = calendarWashColor(availableCount, totalMembers);

      const names = hasAvailability
        ? (slot?.availableMembers || []).map((m) => m.username).join(', ')
        : '';

      const tooltipContent = annotated ? (
        <div>
          {hasAvailability && (
            <div>
              {availableCount} of {totalMembers} available{names ? ` — ${names}` : ''}
            </div>
          )}
          {userHasConflict && (
            <div className="text-amber-700 mt-1">
              You have a Google Calendar conflict at this time
            </div>
          )}
          {otherConflicts.map((c) => (
            <div key={c.user_id} className="text-amber-700 text-xs mt-1">
              {c.username}: said yes, calendar shows busy
            </div>
          ))}
        </div>
      ) : undefined;

      // DECISION Phase 88.6.1-24 (D-12 / D-33 row 10, copy row C1): every cell is named by the
      // shared `slotCellName` - "Monday, October 5 at 10:00 AM, 1 of 4 available" on a cell with
      // availability, the plain "Monday, October 5 at 11:00 AM" on every other cell, INCLUDING a
      // cell annotated only by a calendar conflict (its tooltip still opens; no new words). Built
      // from this cell's own `start`, the Date the commit path derives its range from, so the time
      // a screen-reader user hears can never differ from the slot they commit; the two half-hours
      // of one hour are named separately. REJECTED - the old annotated name: an ISO date and a
      // 24-hour number that VoiceOver on iOS never spoke (the owner's readout, CONTEXT Specific
      // Ideas) and that both half-hours shared; it was kept as a test anchor, and the anchors moved
      // with it in this commit. `annotated` still drives the tooltip only.
      // Changing this is a decision, not a cleanup.
      const ariaLabel = slotCellName(start, availableCount, totalMembers);

      const isSelected =
        !!selectedSlot && start < selectedSlot.end && end > selectedSlot.start;

      return {
        variant: 'merged',
        availableCount,
        totalMembers,
        ariaLabel,
        tooltipContent,
        colorClass: null,
        // Emitted for EVERY scheduler cell, true or false — not only the selected ones.
        // Rejected: setting it only on the selected cell. `aria-selected` is a tri-state to
        // assistive tech: absent means "not selectable". A grid where one cell says true and
        // the rest say nothing announces the rest as unselectable, which is the opposite of
        // true here. The passive `EventHeatmapBackground` path deliberately passes NOTHING, so
        // its cells stay attribute-free — there the absence is honest.
        ariaSelected: isSelected,
        // The project focus-visible ring, copied VERBATIM from `AvailabilityGrid.js` as it stood
        // at 88-28 — a heatmap grid cell, the closest shipped precedent (88-28 standard); that file no
        // longer carries the string (it left with the 88.6 convergence, FE commit `ef216d1`). Without it these
        // gridcells are keyboard-focusable with only the UA default outline.
        // `focus:outline-hidden` is deliberate and allowed;
        // src/app/focusAndMotionTreatment.test.ts ("is DELIBERATELY still allowed and is NOT a defect") says in its own words not to "fix" it to `outline-none`.
        // DECISION Phase 89.6-46 (ring-scheduler-1): G4, the shared inset ring (focus-ring-inset), and G1 a 4px
        // corner while focused only (focus-visible:rounded-sm) OVER the outset ring its container cuts and a square
        // corner — measured radius 0 on D21, D21-readonly, D21-scheduler and D22 in every census cell, and the ring
        // cut 3px on the right by the grid's own scroll box (div.overflow-auto.pb-2.scroll-p-2, which the cell
        // fills at phone width) at 375 x 667, 320 x 568 / 200% and the 215 zoom (owner pick O-1 B, 2026-11-22;
        // rule 10). Focus-only, because the cell's wash shows its square shape at rest. The committed selection
        // block below steps in while the cell holds keyboard focus, or its fill would cover this ring. Changing
        // this is a decision, not a cleanup.
        className:
          'focus:outline-hidden focus-visible:focus-ring-inset focus-visible:rounded-sm',
        // `position: relative` is load-bearing, not styling: the count badge and the selection
        // block are absolutely positioned against this cell.
        style: { position: 'relative', ...(backgroundColor ? { backgroundColor } : {}) },
        children:
          isSelected || hasAvailability ? (
            <>
              {isSelected && (
                /* DECISION Phase 88.1-09: the COMMITTED selection is a FILLED block on
                   --color-btn-primary-bg, chosen OVER drawing it border-only "because D-32 says
                   no fill". D-32 (recorded at the overlay site below) governs the IN-PROGRESS
                   DRAG affordance, where a fill would hide the cells being selected. A committed
                   selection is a different state with the opposite need: it is the user's
                   confirmation of the time they chose, and it is exactly what the outgoing
                   `eventPropGetter` rendered for the `selected` pseudo-event. Merging the two
                   treatments is a regression, not compliance.
                   DECISION Phase 89.6-46 (ring-scheduler-2): while its cell holds keyboard focus the block steps 4px in
                   ([:focus-visible>&]:inset-1), OVER leaving it at inset-0: the cell's inset ring is a box-shadow on the
                   cell, and this filled child paints over it, so a focused selected cell would show no ring at all
                   (WCAG 2.4.7). At rest and under a pointer nothing changes. Changing this is a decision, not a
                   cleanup. */
                <div
                  aria-hidden="true"
                  data-testid="scheduler-selected-block"
                  className="absolute inset-0 rounded-xs [:focus-visible>&]:inset-1"
                  style={{ backgroundColor: 'var(--color-btn-primary-bg)', zIndex: 0 }}
                />
              )}
              {hasAvailability && (
                // The count badge is the mandatory NON-COLOUR cue, not decoration — a wash-only
                // encoding is unreadable to the ~8% of men with colour-vision deficiency.
                <span
                  // Plan 88.6.1-24 (D-12): hidden from assistive tech. iOS VoiceOver lands on a
                  // gridcell only when it has no accessible children (research AT-1, the WebKit
                  // leaf rule), so this badge would be spoken INSTEAD of the cell's name; the name
                  // carries the same count. It stays the visible non-colour cue the two style
                  // markers below protect.
                  aria-hidden="true"
                  // The badge's SIZE is a utility now, not an inline declaration. An inline
                  // declaration is neither a class nor a token, so it is invisible to every
                  // source-scan gate in this phase — which is why D-01 names this site separately
                  // from the 30 class-based ones, and why moving it also closes a permanent blind
                  // spot. It folds 10px -> 12px, the D-01 floor, like the other nine sites in this
                  // cluster. MEASURED in Chromium at 375px before it landed: see the DECISION
                  // marker on this element's weight below.
                  className={isSelected ? 'text-xs text-btn-primary-text' : 'text-xs text-content-primary'}
                  style={{
                    position: 'absolute',
                    top: '2px',
                    right: '4px',
                    // DECISION Phase 88.3 (Req 6 / OI-1): the ONE status text site in the app that
                    // is an INLINE STYLE reading the custom property directly rather than a
                    // `text-content-status-success` utility class. It is therefore invisible to the
                    // stringChunks census and to `statusTextSweep.test.ts` test 1, so it is swept by
                    // hand here. It rendered correctly before this phase only by the COINCIDENCE
                    // that light-mode `--color-status-success-border` and `-text` share a value;
                    // that is not guaranteed and is already false in dark mode (#22c55e vs the
                    // border). Pointing this back at the shared `var(--color-status-success)` key,
                    // which now resolves to the BORDER value, is a decision, not a cleanup.
                    // [AMENDED IN PLACE Phase 88.9-08 (owner pick A5a, 2026-10-31): the badge is no
                    // longer a status-text site — its ink is the text-content-primary class on the
                    // element (on screen 13.99 / 7.64; ceiling 11.21 / 4.58), chosen OVER the
                    // status-success-text inline (3.56 dark on screen, 2.13 at the ceiling). The
                    // inline color is deleted because it would beat the class.]
                    // AMENDED Phase 88.9-08 (M2a, owner pick, 88.9-PICKS-A-MINI.json, 2026-11-01):
                    // the badge ink is now CONDITIONAL on the committed selection —
                    // text-btn-primary-text (white, both themes; 5.66 on --color-btn-primary-bg)
                    // while isSelected, because the badge then sits over the filled selection block
                    // (the Phase 88.1-09 marker) where the A5a ink reads 3.17 light and the old
                    // success ink 1.26 / 2.48; text-content-primary everywhere else. The condition
                    // lives in the className, chosen OVER a conditional inline color, which would
                    // beat the class again.
                    // DECISION Phase 88.6-26 (D-03 / W35): weight 700, chosen OVER 400, because the
                    // fill/ink pairing needs the weight. This badge is the mandatory NON-COLOUR cue
                    // for the cell's translucent wash — see the comment on the element above — and
                    // it is small ink on a coloured fill at FIXED geometry: absolutely positioned
                    // at top 2px / right 4px inside a ~196-cell grid, so it cannot widen its cell,
                    // it can only overlap it. 400 at this size on a tinted fill loses the
                    // legibility the weight is carrying, and the cue is a colour-vision-deficiency
                    // requirement (~8% of men), not decoration. UI-SPEC 4.5's table has no family
                    // for it, so a mechanical read would send it to 400. Settled at 700 alongside
                    // its two siblings, the per-cell count in EventHeatmapBackground.js and the
                    // aggregate in SchedulerWeekStrip.tsx, so one cue does not end this phase at
                    // three different weights. MEASURED over the wash in both themes 2026-09-16 —
                    // the darkest step falls below 4.5:1 and that is PRE-EXISTING (a weight change
                    // moves no ratio); it is routed to Phase 88.9 in .planning/deferred/phase-88.6.md.
                    fontWeight: 700,
                    zIndex: 1,
                  }}
                >
                  {availableCount}
                </span>
              )}
            </>
          ) : undefined,
      };
    };
    return (row: number, col: number): WeekGridReadData => {
      const key = `${row}:${col}`;
      let data = cache.get(key);
      if (!data) {
        data = compute(row, col);
        cache.set(key, data);
      }
      return data;
    };
  }, [columnDates, heatmapLookup, conflictLookup, totalMembers, selfUuid, selectedSlot]);

  /* DECISION Phase 88.1-13 (SPEC Req 8; UI-SPEC "Where the today tint lands"). Three choices,
     recorded together because the second and third only exist because of the first.

     (1) THE TREATMENT LANDS ON THE DAY HEADER, NOT THE COLUMN BODY. This is a NAMED NARROWING of
         SPEC Req 8's literal "today-COLUMN tint", chosen OVER filling the day's cells, on three
         grounds:
           - it is the surface the owner ACTUALLY JUDGED. planning:.planning/deferred/phase-88.1.md ("## [design/owner-ruled] Today-column tint strength")
             records "the today-column HEADER tint" plus a live dark-375px measurement —
             rgb(47,59,80) on the today header against rgb(35,45,62) on the other six. The D3 bar
             ("noticeable at a glance, not merely distinguishable on inspection") was set against a
             header cell;
           - A BODY FILL WOULD CORRUPT THE DATA LAYER. `calendarWashColor` is TRANSLUCENT green and
             paints over each cell's own background; amber under rgba(34,197,94,a) reads olive, and
             nothing may outrank the painted heatmap. The shipped `.rbc-today` this replaces was
             purple — a COOL tint under green — so moving the hue to amber turns that stacking from
             acceptable to muddy. It is not the same change at a new hue;
           - the paired ternary survives INTACT, at full measured strength, on a clean surface.
         THE ALTERNATIVE, if the owner wants column-wide at the 88.1-15 checkpoint: a 2px
         `--color-line-accent` column EDGE RULE, never a fill. That re-opens
         `DECISION Phase 88-27 D-32 bucket B` (planning:.planning/phases/88-fe-wave-3-design-system-a11y/88-27-SUMMARY.md ("## Task 2 — buckets A and B"); AMENDED Phase 88.9-61: its Calendar list site, the Today delineator's rule, was deleted under X29 A, and the ruling stands at its other sites — it ruled a NEUTRAL
         rule OVER a coloured one), so it is a decision to raise, not a tweak to apply.

     (2) THE TWO TERNARIES ARE PAIRED AND MUTUALLY EXCLUSIVE — surface and day text switch together
         or not at all. The idiom is the §10.3 exemplar's, carried verbatim in shape from
         `MergedHeatmapGrid.js` (deleted in FE commit `a31fd40`) — a file plan 88.1-16 has since
         DELETED, having first
         re-pointed `tintTreatment.test.ts` test 4's third exemplar off it and onto THIS site in
         the same commit. THIS IS NOW THE CANONICAL §10.3 EXEMPLAR; there is no other copy to
         fall back on. COLLAPSING EITHER HALF INTO ONE STATIC CLASS PLUS AN INTERPOLATED
         TINT TURNS THE TINT OFF; it does not simplify. There is no tailwind-merge on this template
         literal, so two same-specificity background rules resolve by STYLESHEET ORDER, and MEASURED
         in a real `next build` of this app `.bg-surface-accent-subtle` is emitted BEFORE
         `.bg-surface-card` — the plain card wins and the tint renders NOTHING.
         The non-today text value moves from plan 88.1-09's inherited secondary to the exemplar's
         explicit primary, so the two branches are a genuine pair rather than "accent or whatever
         the cell happened to inherit".

     (3) THE SURFACE HALF FULL-BLEEDS the header cell via `block -my-2 py-2`, chosen OVER adding a
         `dayHeaderClassName` seam to WeekGrid. WeekGrid owns the header cell and hardcodes
         `bg-surface-card` and `py-2` on it (src/app/components/heatmap/WeekGrid.tsx ("sticky top-0 z-20 bg-surface-card"));
         this seam hands back that cell's
         CONTENT, and src/app/components/heatmap/WeekGrid.tsx ("SEAM 2 (88.1-02, D-01) — custom day headers") says in its own words that a ReactNode is required here
         BECAUSE "the scheduler's header is a paired today ternary". The negative margin cancels the
         cell's padding so the tint covers the whole header rather than a chip around the label —
         a chip does not clear the D3 bar. A new seam would change a shared engine with other
         consumers to style one of them. Removing the bleed shrinks the treatment: a decision.
         AMENDED Phase 88.6.1-85 (close ruling P-94): WeekGrid gained a NAME seam (SEAM 7,
         `dayHeaderLabel`), so the header is spoken as the full day; it styles nothing, and the
         styling seam rejected above stays rejected.
         AMENDED Phase 89.6-24 (today-cue): today's label is also underlined, so today is not told
         by colour alone; the cue and its reasons are src/app/components/SchedulerWeekStrip.tsx ("DECISION Phase 89.6-24 (today-cue)"). */
  const renderDayHeader = useCallback(
    (col: number) => {
      const day = columnDates[col];
      const today = isToday(day);
      return (
        <span
          className={`block -my-2 py-2 ${today ? 'bg-surface-accent-subtle' : 'bg-surface-card'}`}
        >
          <span className={today ? `text-content-accent ${TODAY_CUE_CLASS}` : 'text-content-primary'}>
            {format(day, 'dd EEE')}
          </span>
        </span>
      );
    },
    [columnDates]
  );

  // SEAM 7 (88.6.1-85, close ruling P-94): the header's spoken name, "Monday 5" / "Monday 19", from
  // the same `Date` the visible 'dd EEE' prints and the format the phone strip's tabs speak. Stable
  // over `columnDates` (SEAM 2's MEMO-STABILITY rule).
  const dayHeaderLabel = useCallback(
    (col: number) => format(columnDates[col], SPOKEN_DAY_NAME_FORMAT),
    [columnDates]
  );

  /* DECISION Phase 88-27 (D-32 bucket A) — carried, re-recorded at its new home, and POPULATED
     by plan 88.1-11 exactly as the marker was planted for. The DRAG selection rectangle
     deliberately gets NO FILL, chosen OVER the bucket-A default of a `-subtle` surface token:
     every mechanism D-33 allows is OPAQUE, and an opaque fill would hide the grid cells the drag
     is selecting — the opposite of what a selection rectangle is for. A 2px border carries it
     alone. A translucent selection wash is the one legitimate use of alpha in the whole census
     and is a Phase 88.3 question. Adding a fill is a decision, not a completion.
     This is NOT the committed-selection block — that one IS filled, see the marker in `getCell`
     above. The two states are drawn at two sites so they cannot be merged by accident.
     `pointer-events-none` is load-bearing too: a layer that consumed pointer events would
     swallow the very drag it is drawing.
     AMENDED Phase 89.6-24 (drag-edge): the 2px edge was 1.0000 on the committed selection fill
     (both themes) and 1.1037 on the dark wash (2.4461 on the dark card), drawn in the primary fill;
     it is now two-tone, the primary ink with a 1px card-colour line just inside it (the O-1 ring's
     mechanism), so one of the two tones stands out on any ground: the edge alone is 3.1735 at worst
     (light, on the selection fill) and 4.5815 (dark, on the darkest wash), pinned by
     src/app/tokenContrast.test.ts ("89.6-24 drag-edge: the rectangle keeps border-2"). Still no fill. */
  const dragOverlay: React.ReactNode = dragRect ? (
    <div
      aria-hidden="true"
      data-testid="scheduler-drag-rect"
      className="absolute pointer-events-none border-2 border-content-primary outline outline-1 -outline-offset-[3px] outline-surface-card rounded-sm z-10"
      style={{
        top: dragRect.top,
        left: dragRect.left,
        width: dragRect.width,
        height: dragRect.height,
      }}
    />
  ) : null;

  const viewLabel = formatViewLabel(currentDate, effectiveView);

  // Namespaces the strip's per-cell ids so the day column's `aria-labelledby` resolves even if two
  // schedulers ever mount in one document.
  const stripId = useId();

  /* DECISION Phase 88.1-09 (premise correction, VERIFIED): the week/day toggle is a pair of
     PRESSED-state buttons in a labelled group, chosen OVER the shipped `Tabs` primitive that the
     plan named. Two reasons, in order of weight:
       1. Radix `TabsTrigger` renders `role="tab"`, not `button` (probed on this tree, not
          assumed). The Layer-3 pin locates the day arm as
          `getByRole('button', { name: /^day$/i })` (createEvent.integration.test.tsx, its `toolbarButton`
          helper called with `/^day$/i`) and
          is contractually UNEDITABLE, so Tabs would have forced a harness edit to make the
          implementation pass — the inversion this phase's rules exist to prevent.
       2. Tabs is also the wrong semantic here: `role="tab"` promises a set of tabpanels. There is
          ONE grid, re-parameterized by `days` — that is the whole point of SPEC Req 2. A toggle
          button group with `aria-pressed` says what is actually true.
     Moving this to Tabs is a decision that breaks a pin, not a convergence. */
  const viewToggleButton = (value: 'week' | 'day', label: string) => (
    <button
      type="button"
      onClick={() => {
        setCurrentView(value);
        // Plan 88.6-52: pressing the ALREADY-pressed arm changes nothing, so it says nothing
        // (gap-lap ML-2). The toggle never moves the date, so the label is `currentDate`'s.
        if (value !== currentView) announce(formatViewLabel(currentDate, value));
      }}
      aria-pressed={currentView === value}
      className={`${NAV_BUTTON_CLASS} ${
        currentView === value ? 'bg-surface-muted text-content-primary' : ''
      }`}
    >
      {label}
    </button>
  );

  return (
    // `TODAY_TINT_SCOPE` is the owner-picked today tint's ENTIRE scope: it re-points one inherited
    // custom property for this subtree, so both today sites (the desktop day header below and
    // `SchedulerWeekStrip`'s today cell) resolve it and nothing outside this component does.
    // Removing this style attribute silently reverts the pick to the pre-88.1 strength — see the
    // DECISION marker on the constant.
    <div className="space-y-4" style={TODAY_TINT_SCOPE}>
      {/* DECISION Phase 88.6-52 (W46 live-region half, SPEC R5): ONE always-mounted polite
          `sr-only` StatusRegion, the root's FIRST child, text injected on change. Chosen OVER:
            (a) making the Selected Time panel itself live — it mounts CONDITIONALLY, and a
                conditionally-mounted region does not announce (`StatusRegion.tsx` EMPTY-FIRST);
            (b) a VISIBLE-when-set region — the owner's #32+#166 ruling (2026-09-14) made three
                OTHER regions visible because their strings appear nowhere else on screen; every
                string here is ALREADY printed (the panel), and the V-20 ruling rejected printing
                one string twice. Plan 36's sr-only region is the same call;
            (c) mounting it LAST — Tailwind v4's `space-y-4` puts its margin on every child but the
                last, so a last-mounted region would hand the panel above it a new 16px bottom
                margin: a 375px layout change. FIRST, it moves nothing (`sr-only` is absolute).
          The text sits in a span KEYED on `seq`, so every utterance remounts the text node; in the
          accessible-name model and in Chromium an aria-atomic region therefore announces even an
          utterance identical to the last one (gap-lap ML-1). On iOS Safari that is UNVERIFIED: a
          same-text update may be coalesced by WebKit's managed live-region path, and whether
          shipping iOS enables it is not known (research AT-4 / AT correction 7; amended in place by
          88.6.1-24) — the owner's VoiceOver check (plan 88.6.1-57) records it.
          A mount is not an announcement: the region renders empty until the first commit.

          NAVIGATION HALF: Back / Next / Today and the desktop week/day toggle announce the NEW
          header label (`formatViewLabel`, the header's own producer), because focus stays on a
          control that did not change while the view did — nothing else would speak it. NOT
          announced, deliberately:
            - a phone STRIP selection — the focused tab's own name already speaks the day, so a
              second announcement would double-speak. The region is CLEARED there (an empty
              utterance is silent), so it can never hold a stale week label that contradicts the
              header for someone reading linearly;
            - the parent's `initialDate` re-anchor — a fetch anchor, not a user action; announcing
              it would narrate network timing. Since the re-sync is keyed on the anchor's VALUE
              (the amended 88.1-20 marker), a same-value re-emission can no longer UNDO a
              navigation; a genuinely different anchor that moves the displayed date (an
              out-of-order older response, or the today-substitution after a NON-navigation fetch)
              CLEARS the region rather than announcing, so it never contradicts the header;
            - a no-op: the already-pressed toggle, or Today on the week/day already shown.
          ACCEPTED COST, chosen OVER clearing the region on blur: a browse-mode reader can hear the
          CURRENT label twice (once from the region, once from the header) — the same words, never
          a contradiction. */}
      <StatusRegion politeness="polite" className="sr-only">
        <span key={announcement.seq}>{announcement.text}</span>
      </StatusRegion>
      <div className="flex flex-wrap items-center justify-between gap-2">
        {/* DECISION Phase 89.6-24 (scheduler-rows): Back / Today / Next are the shared bb-cluster (the
            same 0.5rem gap and centre line at normal text), so a button that cannot fit whole moves
            to the next line, chosen OVER the plain flex group that ran past the dialog box at 320 and
            375 / 200% (run 45832681571: Next 319-432 in a 24-296 box) and OVER smaller buttons. The
            availability legend below takes the same block. GR (owner 2026-11-22: 'A row stays a row
            while everything in it fits whole. When it does not, items stack. Nothing is squeezed,
            shrunk, cut or broken to avoid stacking.'). Changing this is a decision, not a cleanup. */}
        <div className="bb-cluster">
          <button type="button" onClick={goBack} className={NAV_BUTTON_CLASS}>
            Back
          </button>
          <button type="button" onClick={goToday} className={NAV_BUTTON_CLASS}>
            Today
          </button>
          <button type="button" onClick={goNext} className={NAV_BUTTON_CLASS}>
            Next
          </button>
        </div>
        <span className="text-sm text-content-primary">{viewLabel}</span>
        {/* D-04: no week/day toggle at phone. The strip IS the week view there, so a control
            offering to switch to it would be offering a state that does not exist. */}
        {!isPhoneViewport && (
          <div className="flex items-center gap-2" role="group" aria-label="Calendar view">
            {viewToggleButton('week', 'Week')}
            {viewToggleButton('day', 'Day')}
          </div>
        )}
      </div>

      {/* DECISION Phase 88.1-11 (UI-SPEC Copywriting, PRESCRIBED CHANGE — not a parity
          carry): the prompt names the gesture THE DEVICE CAN ACTUALLY PERFORM. The shipped
          string says "Click and drag" on a surface whose primary device is a phone at
          somebody's kitchen table; Req 5 ships long-press-to-paint there, and an instruction
          naming a mouse gesture on a touch device is a phone-forward failure, not a wording
          nit. AMENDED Phase 88.9-41 (owner pick S1a, 88.9-PICKS-B8C.json, 2026-11-07 3:41 PM
          Pacific): the prompt moves ABOVE the grid as a one-line 14px caption that names the
          RANGE (phone: tap and hold a time, then drag to pick how long; desktop: click and drag
          to pick a time range), chosen OVER the shipped boxed page-ground prompt BELOW the grid
          (16px body in a padded box, about 58px tall at 375) that named one time and gave no
          hint that a range exists — a real user missed the drag (register row 70). Its text
          shows only until a slot commits; after the commit the p stays mounted as `invisible`
          + aria-hidden — a reserved line OVER an unmount that moved the grid 36px up right
          after the pick (owner ruling 88.9-RULINGS.md R-P5, 2026-11-08). Not taken: S1b's grab
          handle and S2a's keyboard extend, both built with Phase 89's cell rework. Moving it
          back below the grid, boxing it again, or unmounting it on commit, is a decision, not a
          cleanup. The two class arms are whole literals (Tailwind v4 emits nothing for an
          interpolated class).
          AMENDED Phase 88.9-57 (owner ruling 52-X39, 2026-11-13): the caption stays VISIBLE and
          spoken after a commit, chosen OVER R-P5's hidden reserved line (it read as a wide empty
          gap) and OVER an unmount (R-P5's ~36px jump); the grid still never moves; one class
          literal now. */}
      <p className="text-sm text-content-secondary">
        {isPhoneViewport
          ? 'Tap and hold a time, then drag to pick how long'
          : 'Click and drag to pick a time range'}
      </p>

      {/* 4px between the strip and the column, per the measured budget — the root's `space-y-4`
          would spend 16px of the ~365px the two of them share. Inert at desktop, where this
          wrapper has a single child. */}
      <div className="space-y-1">
        {isPhoneViewport && (
          <SchedulerWeekStrip
            dates={weekDates}
            aggregates={stripAggregates}
            totalMembers={totalMembers}
            selectedIndex={selectedDayIndex}
            onSelectDay={handleStripSelect}
            idPrefix={stripId}
          />
        )}
        {/* DECISION Phase 88.9-57 (owner 52-X38): no text selection on the drag surface via a CSS
            guard on THIS panel, chosen OVER a guard in the shared heatmap files (WeekGrid.tsx and
            usePaintGesture.ts have one production consumer, this file) and OVER a pointerdown
            preventDefault (it also cancels the mouse's focus move into the roving-tabindex grid;
            on touch it is the Phase 87.8 scroll-killer). The availability grid (AvailabilityGrid.js
            on WriteCell, guarded per cell) and the group heatmap (its own no-select wrapper) do
            not change. Changing this is a decision, not a cleanup. */}
        <div
          className="bg-surface-card rounded-card border border-line select-none"
          // The tab/tabpanel relationship is REAL, not decorative: the strip's tabs switch which
          // day this panel shows, and naming the panel from the selected tab is what stops the
          // strip being seven tabs pointing at nothing.
          role={isPhoneViewport ? 'tabpanel' : undefined}
          aria-labelledby={
            isPhoneViewport ? stripTabId(stripId, selectedDayIndex) : undefined
          }
        >
          <WeekGrid
            variant="read"
            days={days}
            slots={SLOT_ROWS}
            slotLabels={SLOT_LABELS}
            ariaLabel="Group availability by day and time"
            getCell={getCell}
            renderDayHeader={renderDayHeader}
            dayHeaderLabel={dayHeaderLabel}
            gutterHeaderRole="presentation"
            overlay={dragOverlay}
            gestureHandlers={gestureHandlers}
            onCellSelect={handleCellSelect}
            scrollContainerRef={setScrollContainer}
            // The phone budget is ~305px, not 600px — see PHONE_GRID_MAX_HEIGHT. Without the
            // smaller bound the column would run past the modal's own scroll region and the
            // internal scroll the budget depends on would silently stop being the thing that
            // moves.
            maxBodyHeight={isPhoneViewport ? PHONE_GRID_MAX_HEIGHT : GRID_MAX_HEIGHT}
          />
        </div>
      </div>

      {totalMembers > 0 && (
        // The shared bb-cluster, as the Back / Today / Next group above ("DECISION Phase 89.6-24 (scheduler-rows)").
        <div className="bb-cluster text-xs text-content-muted">
          <span>Availability:</span>
          {/* Swatches render FROM the exported ramp, never hand-copied literals -- a legend with
              its own copy of the colours is free to desync from the ramp it describes, and no
              lint or grep gate can see that (the previous 4-swatch legend was correct only by
              coincidence of maintenance). Five swatches because the ramp has five steps. */}
          <div className="flex items-center gap-1">
            {CALENDAR_WASH_RAMP.map((color) => (
              <div key={color} className="w-3 h-3 rounded-xs" style={{ backgroundColor: color }} />
            ))}
          </div>
          <span>More available</span>
        </div>
      )}

      {membersWithoutDataCount > 0 && (
        <p className="text-xs text-content-muted mt-1">
          {membersWithoutDataCount} of {totalGroupMembers} members haven&apos;t shared availability yet
        </p>
      )}

      {totalMembers === 0 && totalGroupMembers > 0 && (
        <p className="text-sm text-content-muted text-center py-2">
          No one has shared availability yet
        </p>
      )}

      {selectedSlot && (
        <div className="p-edge-page bg-surface-sunken rounded-card border border-line-accent">
          {/* The label takes UI-SPEC 4.5's EMPHASIS outcome — text-content-primary against the
              value's text-content-accent below it already carries the pairing, and the value is
              about to be 20/700 against this 14/400, which is hierarchy enough for a two-line box.
              The VALUE is one of UI-SPEC 4.3's enumerated non-heading text-lg residue sites and
              resolves to text-xl / font-bold under R2's primary-string clause. It does NOT become
              a Heading: it has no semantic level today and P4 forbids inventing one. Phase 92 owns
              the outline review that would decide whether this box should have a real heading. */}
          <p className="text-sm text-content-primary mb-1">{SELECTED_TIME_LABEL}</p>
          <p className="text-xl text-content-accent font-bold">
            {formatSlotRange(selectedSlot.start, selectedSlot.end)}
            {' '}
            <span className="text-content-accent">({formatDuration(selectedSlot.start, selectedSlot.end)})</span>
          </p>
        </div>
      )}
    </div>
  );
}
