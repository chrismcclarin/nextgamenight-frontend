'use client';

import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react'; // useState kept for paintMode
import { format, addDays, addMinutes, startOfWeek, nextMonday, parseISO } from 'date-fns';
// BUG-01 / F-810: slot instants are generated against the PROFILE timezone via
// the Phase 84 date-fns-tz layer (v2-pinned, test-pinned); the test suite
// asserts the reverse parse (utcToWallClock) lands on the same wall-clock
// hour/day. Relative (not `@/`) import so this `.js` component resolves under
// vitest — mirrors AvailabilityForm's `../../lib/api` note.
import { wallClockToUtc } from '../../lib/datetime';
import WriteCell from './heatmap/WriteCell';
import { Button } from '../../components/ui/Button';
import { StatusRegion } from '../../components/ui/StatusRegion';
import { usePhoneViewport } from '../../lib/hooks/usePhoneViewport';

// Zero-pad an hour/minute to two digits for the "yyyy-MM-ddTHH:mm" wall-clock
// string handed to wallClockToUtc. Module-level (stable identity, no deps).
const pad2 = (n) => String(n).padStart(2, '0');

// Copy row A2 — each check-in cell's accessible name (see DECISION Phase 88.6.1-17 (D-14 /
// AC-21, copy row A2) at the cellNamePrefixes memo below).
const CELL_NAME_DAY_FORMAT = 'EEEE, MMMM d';
const PREFERENCE_WORD_PREFERRED = 'preferred';
const PREFERENCE_WORD_IF_NEED_BE = 'if need be';
const PREFERENCE_WORD_NONE = 'not selected';

// "{day} at {time}" + ", " + the state word. Explicit comparisons, never an object-key lookup
// (a key lookup reaches Object.prototype). The stored wire enum is never spoken.
function writeCellName(prefix, preference) {
  let word = PREFERENCE_WORD_NONE;
  if (preference === 'preferred') word = PREFERENCE_WORD_PREFERRED;
  else if (preference === 'if-need-be') word = PREFERENCE_WORD_IF_NEED_BE;
  return prefix + ', ' + word;
}

// Copy row A3 — the count line under the grid and the spoken summary, one producer for both
// (see DECISION Phase 88.6.1-39 (D-14 / D-45, R3-M20) at the summary effect below). The words
// reuse plan 88.6.1-17's state words, so the cell names and the summary speak one spelling.
const SELECTION_SUMMARY_TAIL = 'slots selected';
// DECISION Phase 88.6.1-39 (D-16, copy rows A1 / A4): what the line under the grid says when
// nothing is selected. The instruction branches on the shared phone hook (plan 88.6.1-09,
// usePhoneViewport), CHOSEN OVER responsive utility classes (DECISION Phase 88.1-11's reason:
// jsdom applies no stylesheet, so no unit pin could tell the two arms apart) and OVER a copy of
// the subscription in this file (the duplication tenet). Desktop keeps its sentence
// byte-identical. The hook starts false and flips after mount, which is harmless here ONLY
// because the line is no longer live (research CP-5): making it live again would announce that
// flip. After Clear All the line shows A4 until the next paint, and the instruction returns only
// when the grid is empty AND no Clear All just happened (D-33 row 17) — CHOSEN OVER returning to
// the instruction at once (A4 would vanish before a sighted user read it, and the instruction
// never says anything was cleared). Changing this is a decision, not a cleanup.
// AMENDED 2026-10-19 (88.6.1 code review CR-7 / A-07 / IN-08, owner ratified): "Clear All" above
// now means BOTH clears — the Clear All button and unchecking the All box. Both empty the grid, so
// both show and speak A4 until the next paint; the instruction's reason above applies equally to
// Uncheck All, which used to speak the zero count while the line fell back to the instruction.
const GESTURE_HINT_DESKTOP = 'Click and drag to select your available times';
const GESTURE_HINT_PHONE = 'Tap a time to select it. Press and hold, then drag, to select several.';
const ALL_CLEARED_TEXT = 'All times cleared.';
// Test handles, not user-facing (the tests re-declare these literals; not exported, the
// magic-link page's own house style for its region handle).
const GRID_SUMMARY_STATUS_TESTID = 'availability-grid-summary-status';
const GRID_SUMMARY_LINE_TESTID = 'availability-grid-summary-line';

// "{n} preferred, {m} if need be slots selected", for every count including zero. The count
// filters on the stored wire enum (unchanged); only the shown and spoken word has spaces.
function selectionSummaryText(selection) {
  const preferredCount = selection.filter((s) => s.preference === 'preferred').length;
  const ifNeedBeCount = selection.filter((s) => s.preference === 'if-need-be').length;
  return (
    preferredCount + ' ' + PREFERENCE_WORD_PREFERRED + ', ' +
    ifNeedBeCount + ' ' + PREFERENCE_WORD_IF_NEED_BE + ' ' + SELECTION_SUMMARY_TAIL
  );
}

// DECISION Phase 88.9-52 (N1b, owner pick "Mid", 2026-11-17): a painted cell gets a DARK fill of
// its own state (mid green for Preferred, ochre for If Need Be), added HERE as a dark: class
// after the shared write-cell colour, chosen OVER changing the shared colour function
// (src/lib/availabilityColor.ts ("if (preference === 'preferred') return 'bg-green-300';")): its strings are pinned byte-identical and it also
// feeds the week grid's write arm, which the owner's picture did not show. Light is unchanged:
// the shared colour still paints it and a dark: utility does nothing there. The legend swatches
// below carry the same two classes. A disabled grid (the unavailable week) takes neither: the
// shared function returns one disabled look for every cell. Values and ratios:
// src/app/globals.css ("the check-in grid's painted cells"). Whole class names, never built by interpolation
// (Tailwind would emit nothing).
const CELL_BASE_CLASS = 'transition-colors duration-75';
const CELL_PREFERRED_CLASS = 'transition-colors duration-75 dark:bg-surface-avail-preferred';
// AMENDED Phase 88.9-52 (N1c, owner pick "Stripe", 2026-11-17): the If Need Be cell also carries a
// fine diagonal stripe in both themes (the avail-if-need-be-stripe utility), so the two states
// differ without colour; chosen OVER a centre dot and a corner mark, both pictured. Preferred has
// none. The legend's If Need Be swatch carries it too. Marker with the measurements:
// src/app/globals.css ("an If Need Be cell, and its").
const CELL_IF_NEED_BE_CLASS = 'transition-colors duration-75 dark:bg-surface-avail-if-need-be avail-if-need-be-stripe';
// DECISION Phase 89.6-46 (ring-grid-1): every write cell draws G4, the shared inset ring (focus-ring-inset),
// with G1 a 4px corner while focused only (focus-visible:rounded-sm), OVER the browser's own outline plan 13
// missed (auto 1px, measured not-house on R03 and R03-grid in every census cell) and OVER the outset house
// ring: the cell fills its 76px column, so an outset ring would run under the sticky time gutter on the
// first column and past the grid's scroll edge on the last, where arrow keys take focus (owner pick O-1 B,
// 2026-11-22; rule 10). The ring is added HERE, by the container, OVER adding it inside the shared WriteCell,
// whose no-className path must stay exactly the preference colour (the 84-05 contract its prop doc states and
// src/app/components/heatmap/WriteCell.test.tsx ("verbatim preferenceColor className (byte-identical)") pins). Focus-only corners, because a painted cell shows its square shape at rest. One
// constant for all three states, so the census has one row to credit. Changing this is a decision, not a
// cleanup.
const CELL_RING_CLASS = 'focus:outline-hidden focus-visible:focus-ring-inset focus-visible:rounded-sm';

function writeCellClass(preference, disabled) {
  if (disabled) return `${CELL_BASE_CLASS} ${CELL_RING_CLASS}`;
  if (preference === 'preferred') return `${CELL_PREFERRED_CLASS} ${CELL_RING_CLASS}`;
  if (preference === 'if-need-be') return `${CELL_IF_NEED_BE_CLASS} ${CELL_RING_CLASS}`;
  return `${CELL_BASE_CLASS} ${CELL_RING_CLASS}`;
}

// DECISION Phase 89.6-46 (ring-grid-2): a day checkbox that takes KEYBOARD focus scrolls the grid so the
// checkbox and its ring sit 4px clear of the sticky time gutter on the left and of the grid's scroll edge
// on the right, OVER the shared revealTabInStrip (src/lib/hooks/useScrollEdges.ts ("export function revealTabInStrip(")),
// whose symmetric 2rem edge cue does not know the gutter (a checkbox revealed toward the left would stop
// under it), and OVER scroll padding on the grid (BP-5), measured as doing nothing: the browser leaves a
// focused checkbox that is still partly visible where it is (D68: seven census stops cut 3 to 14px, R03
// at 375 x 667 and the 215 zoom). Gated on :focus-visible, which a pointer press on a checkbox does not
// match, so nothing moves at rest or under a finger or a mouse (D76). Changing this is a decision, not a
// cleanup.
export function revealDayCheckbox(grid, gutter, input) {
  if (!grid || !input || !input.matches(':focus-visible')) return;
  const style = getComputedStyle(input);
  const clear = (parseFloat(style.outlineWidth) || 0) + Math.max(0, parseFloat(style.outlineOffset) || 0) + 4;
  const box = grid.getBoundingClientRect();
  const rect = input.getBoundingClientRect();
  const start = (gutter ? gutter.getBoundingClientRect().right : box.left + grid.clientLeft) + clear;
  const end = box.left + grid.clientLeft + grid.clientWidth - clear;
  if (rect.left < start) grid.scrollLeft -= start - rect.left;
  else if (rect.right > end) grid.scrollLeft += rect.right - end;
}

/**
 * AvailabilityGrid - Paint-to-select availability grid component
 *
 * Displays an N-day x 28-slot grid (10:00 AM - 11:30 PM, 30-min intervals)
 * Users can click-and-drag to paint time slots
 *
 * @param {Object} props
 * @param {Array} props.value - Array of { slotId, preference } from RHF Controller
 * @param {function} props.onChange - RHF field.onChange
 * @param {string} props.timezone - User's detected timezone (IANA)
 * @param {boolean} props.disabled - When "I'm unavailable" is checked
 * @param {Date} props.weekStartDate - Optional: override start date (defaults to next Monday)
 * @param {number} props.numDays - Optional: column count, default 7. Plan 71-05
 *   POLL-01 passes the poll's date_window length (1-14 days). The "Select All"
 *   day-checkbox UX still works because it just iterates days[].
 */
export default function AvailabilityGrid({
  value = [],
  onChange,
  timezone = Intl.DateTimeFormat().resolvedOptions().timeZone,
  disabled = false,
  weekStartDate,
  numDays = 7,
}) {
  // Ref for drag state — must be a ref (not state) so pointer events read the
  // latest value synchronously without waiting for a re-render
  const isDraggingRef = useRef(false);
  const [paintMode, setPaintMode] = useState('preferred'); // 'preferred' | 'if-need-be'
  const gridRef = useRef(null);
  // The sticky gutter cell of the day checkbox row (the All toggle's): a revealed day checkbox clears it.
  const checkboxGutterRef = useRef(null);

  // Plan 88.6.1-39: what the grid's one sr-only summary region says, and when. Declared here, at
  // the top, so every handler below can use it with no declaration-order hazard. `seq` keys the
  // rendered text span, so every utterance replaces it; every utterance goes through `announce`,
  // never through the setter directly (a same-string set is a React bail-out and speaks nothing).
  // See DECISION Phase 88.6.1-39 (D-14 / D-45, R3-M20) at the summary effect.
  const [announcement, setAnnouncement] = useState({ seq: 0, text: '' });
  const announce = useCallback(
    (text) => setAnnouncement((prev) => ({ seq: prev.seq + 1, text })),
    []
  );
  // A request to speak the summary from the NEXT committed render's value (bumped at gesture
  // end and after each discrete action); the effect speaks once per bump.
  const [summaryRequest, setSummaryRequest] = useState(0);
  // Set where a gesture commits a change; read and reset at gesture end.
  const gestureChangedRef = useRef(false);
  // The last request the summary effect has spoken.
  const handledSummaryRef = useRef(0);
  // True from a Clear All (or an Uncheck All, CR-7) until the next paint: the line shows A4 instead of the instruction
  // (see DECISION Phase 88.6.1-39 (D-16, copy rows A1 / A4) at the module constants).
  const [justCleared, setJustCleared] = useState(false);
  useEffect(() => {
    if (value.length > 0) setJustCleared(false);
  }, [value.length]);
  // The one phone-viewport hook (plan 88.6.1-09): false on the first render, then the live
  // answer. Only the empty-grid instruction reads it.
  const isPhoneViewport = usePhoneViewport();

  // ARIA grid roving tabindex (84-10 / F-803/809): AvailabilityGrid is one of
  // the three roving keyboard INPUT grids. The nav-key + select state machine
  // lives in the shared WriteCell/useHeatmapCell engine; this container owns
  // focusedCoord {row,col} + a cellRefs map keyed by "row:col" and drives REAL
  // DOM focus on each cell's onMove (mirroring WeekGrid).
  const coordKey = (row, col) => `${row}:${col}`;
  const cellRefs = useRef(new Map());
  const refCallbacks = useRef(new Map());
  const [focusedCoord, setFocusedCoord] = useState({ row: 0, col: 0 });
  const getCellRef = useCallback((key) => {
    let cb = refCallbacks.current.get(key);
    if (!cb) {
      cb = (node) => {
        if (node) cellRefs.current.set(key, node);
        else cellRefs.current.delete(key);
      };
      refCallbacks.current.set(key, cb);
    }
    return cb;
  }, []);
  const handleCellMove = useCallback((row, col) => {
    setFocusedCoord({ row, col });
    cellRefs.current.get(coordKey(row, col))?.focus();
  }, []);

  // Calculate the week start date (next Monday if not provided)
  const weekStart = useMemo(() => {
    if (weekStartDate) {
      return new Date(weekStartDate);
    }
    const now = new Date();
    return nextMonday(now);
  }, [weekStartDate]);

  // Generate N days starting from weekStart. numDays defaults to 7 so all
  // existing callers (recurring-schedule magic-token form) keep their shape;
  // Plan 71-05 polls pass the variable-length date_window count.
  const days = useMemo(() => {
    return Array.from({ length: numDays }, (_, i) => addDays(weekStart, i));
  }, [weekStart, numDays]);

  // Generate 28 time slots (10:00 AM - 11:30 PM, 30-min intervals).
  // Matches EventScheduler.js's defaultMinTime/defaultMaxTime range so that
  // the slots a user can vote on cover the same window they can pick when
  // creating an event from the poll's results.
  const timeSlots = useMemo(() => {
    return Array.from({ length: 28 }, (_, i) => {
      const baseHour = 10; // 10:00 AM
      const minutes = i * 30;
      const hour = baseHour + Math.floor(minutes / 60);
      const min = minutes % 60;
      return { hour, minute: min };
    });
  }, []);

  // Convert value array to a map for efficient lookup
  const slotMap = useMemo(() => {
    const map = new Map();
    value.forEach(({ slotId, preference }) => {
      map.set(slotId, preference);
    });
    return map;
  }, [value]);

  // Generate slot ID from date and time.
  //
  // BUG-01 / F-810 fix: build a wall-clock string in the PROFILE timezone and
  // convert to a UTC instant via the existing date-fns-tz layer, instead of the
  // old browser-local `setHours`/`toISOString` (which corrupted the persisted
  // instant whenever the profile TZ differed from the browser TZ). Kept as a
  // routed-through-wallClockToUtc function, but it is invoked ONCE per
  // [days, timeSlots, timezone] change to build `slotIdGrid` below — NOT inline
  // per cell per render or per pointermove (see the memoized map).
  const generateSlotId = useCallback(
    (day, timeSlot) => {
      const wall = `${format(day, 'yyyy-MM-dd')}T${pad2(timeSlot.hour)}:${pad2(timeSlot.minute)}`;
      const utc = wallClockToUtc(wall, timezone);
      // wallClockToUtc returns null only on a degenerate/invalid profile TZ. Do
      // NOT fall back to `new Date(wall)` — that parses the wall string in the
      // BROWSER-local TZ, which reintroduces the exact BUG-01/F-810 corruption
      // (the same slot would persist a different UTC instant for each viewer).
      // Interpret the wall string as UTC instead: deterministic and viewer-
      // independent, so a bad TZ can never silently emit a browser-relative instant.
      return (utc || new Date(`${wall}:00Z`)).toISOString();
    },
    [timezone]
  );

  // Precompute the whole grid's slot-id mapping ONCE per [days, timeSlots,
  // timezone] change. The heavy TZ conversion (wallClockToUtc) runs O(cells)
  // here — never inline on the per-cell render loop or the paint/pointermove
  // handlers, which instead READ from this map ("dayIndex:timeSlotIndex" ->
  // slotId). `timezone` is a transitive dependency via generateSlotId, so the
  // precomputed ids invalidate and regenerate when the profile TZ changes.
  // (The reverse byId map that once fed the cross-day handlers' slot-id parsing
  // left with the broadcast — see the DECISION marker below. The F-810
  // write-side guarantee lives entirely in generateSlotId, and the test suite
  // pins the reverse parse externally via utcToWallClock.)
  const slotIdGrid = useMemo(() => {
    const byCoord = new Map();
    days.forEach((day, dayIndex) => {
      timeSlots.forEach((ts, timeSlotIndex) => {
        byCoord.set(`${dayIndex}:${timeSlotIndex}`, generateSlotId(day, ts));
      });
    });
    return { byCoord };
  }, [days, timeSlots, generateSlotId]);

  // O(1) forward lookup: the render loop and paint/toggle/clear handlers read
  // slot ids from here instead of invoking the TZ conversion inline.
  const slotIdForCoord = useCallback(
    (dayIndex, timeSlotIndex) => slotIdGrid.byCoord.get(`${dayIndex}:${timeSlotIndex}`),
    [slotIdGrid]
  );

  // DECISION Phase 87.8 (SPEC R9): day checkboxes are DERIVED two-way mirrors of
  // the painted grid (checked ⟺ every slot in the day's column is painted, any
  // preference tier) plus a bulk fill/clear affordance — with NO cross-day
  // linkage of any kind. Chosen OVER (a) the stateful checked-day-driver design
  // this plan originally specified (rejected by owner ruling 2026-08-02: the
  // cross-day "checked days edit together" broadcast it preserved was a
  // misrouted feature — two similarly-named features, profile *availability* vs
  // weekly *check-in*, were historically conflated, and the multi-day request
  // behind the broadcast belongs to PROFILE availability, where Phase 48-01
  // already shipped day-pill multi-select — the profile page's Days of Week pill
  // group, days-of-week-label) and OVER
  // (b) any future "re-add linked days here". Derived state cannot desync: the
  // 2026-05-16 "checkbox stays checked after Clear All" bug is impossible by
  // construction. Re-adding a broadcast here is a product decision, not a
  // restoration.
  const dayFull = useMemo(
    () =>
      days.map((_, dayIndex) =>
        timeSlots.every((_, timeSlotIndex) => {
          const id = slotIdForCoord(dayIndex, timeSlotIndex);
          return !!id && slotMap.has(id);
        })
      ),
    [days, timeSlots, slotIdForCoord, slotMap]
  );

  // Derived: are all days checked? Sized to numDays so the Plan 71-05 polls
  // (1-14 day windows) compute "All" correctly for any window length.
  const allChecked = dayFull.length === numDays && dayFull.every(Boolean);

  // Per-day "All" column checkbox — bulk fill/clear for that day only.
  //
  // HISTORY (re-authored 2026-08-02): the Plan 71-05 manual-checkpoint Bug 1
  // (round 2) fix made this handler paint/clear the day column (previously it
  // only flipped the checked-day state array, producing an empty submit + "You
  // haven't selected a timeframe" error) AND kept that state in sync so
  // subsequent clicks broadcast across checked days. The owner ruling of
  // 2026-08-02 SUPERSEDED that paint/check-driver semantics: the cross-day
  // broadcast was a misrouted feature belonging to profile availability
  // (shipped there by Phase 48-01), so the state array is deleted entirely
  // — no trace of it remains in code. The paint-on-check
  // expectation 71-05 established still stands.
  //
  // CURRENT RULE: checked state is DERIVED (`dayFull`) — this handler only
  // edits the selection. Day not full -> paint its empty slots with the current
  // paintMode; day full -> remove all of its slots. The mirror updates itself
  // on the next render; no gesture here (or anywhere) writes to another day.
  //
  // Declared AFTER days/timeSlots/generateSlotId because the callback closes
  // over them; declaring earlier triggers a TDZ ReferenceError at render.
  const toggleDayCheck = useCallback((dayIndex) => {
    const day = days[dayIndex];
    if (!day) return;
    if (dayFull[dayIndex]) {
      // Full (checkbox reads checked): remove every slot in this day column.
      const dayKeys = new Set(timeSlots.map((_, ti) => slotIdForCoord(dayIndex, ti)));
      const filtered = value.filter((s) => !dayKeys.has(s.slotId));
      if (filtered.length !== value.length) {
        onChange?.(filtered);
        setSummaryRequest((n) => n + 1);
      }
    } else {
      // Not full: paint every empty slot in this day column.
      const additions = [];
      timeSlots.forEach((_, ti) => {
        const id = slotIdForCoord(dayIndex, ti);
        if (id && !slotMap.has(id)) {
          additions.push({ slotId: id, preference: paintMode });
        }
      });
      if (additions.length > 0) {
        onChange?.([...value, ...additions]);
        setSummaryRequest((n) => n + 1);
      }
    }
  }, [days, dayFull, timeSlots, slotIdForCoord, slotMap, value, paintMode, onChange]);

  // Toggle Select All: when toggled ON, paint every visible slot with the
  // current paint mode (matches user expectation "All = I'm available for
  // everything in this window"). When toggled OFF, clear every painted slot.
  //
  // HISTORY (re-authored 2026-08-02): the Plan 71-05 manual-checkpoint Bug 1
  // fix made this paint on toggle (previously it only set the checked-day state
  // array without painting, so submitting after "All" failed validation with
  // "Pick at least one time slot") and kept that state in sync for the
  // cross-day broadcast.
  // The owner ruling of 2026-08-02 superseded the driver semantics — the
  // broadcast is removed and `allChecked` is now DERIVED from the painted grid
  // — but the paint-on-toggle expectation 71-05 established still stands.
  // AMENDED 2026-10-19 (88.6.1 code review CR-7 / A-07 / IN-08, owner ratified): the uncheck arm
  // reaches the same empty grid as Clear All, so it now says what Clear All says — it speaks and
  // shows A4 (`announce(ALL_CLEARED_TEXT)` + `setJustCleared(true)`, the handleClearAll pair)
  // instead of requesting the zero-count summary. The check arm still requests the count.
  const toggleSelectAll = useCallback(() => {
    if (allChecked) {
      // Uncheck All clears every painted slot — symmetric with the check path.
      onChange?.([]);
      announce(ALL_CLEARED_TEXT);
      setJustCleared(true);
    } else {
      // Paint every slot in the grid that isn't already painted.
      const additions = [];
      days.forEach((day, di) => {
        timeSlots.forEach((ts, ti) => {
          const id = slotIdForCoord(di, ti);
          if (id && !slotMap.has(id)) {
            additions.push({ slotId: id, preference: paintMode });
          }
        });
      });
      if (additions.length > 0) {
        onChange?.([...value, ...additions]);
        setSummaryRequest((n) => n + 1);
      }
    }
  }, [allChecked, days, timeSlots, slotIdForCoord, slotMap, value, paintMode, onChange, announce]);

  // Format time label for the row. Pure hour/minute -> "h:mm a" (byte-identical
  // to the prior `format(date, 'h:mm a')` output) with no `setHours` — the label
  // is a fixed time-of-day, independent of any date or timezone.
  const formatTimeLabel = useCallback((timeSlot) => {
    const h12 = timeSlot.hour % 12 || 12;
    const ampm = timeSlot.hour >= 12 ? 'PM' : 'AM';
    return `${h12}:${pad2(timeSlot.minute)} ${ampm}`;
  }, []);

  // 87.8-13 walkthrough F-7: compact phone-width label ("10:30p", the
  // EventHeatmapBackground idiom) — rendered sm:hidden beside the full label so
  // desktop output stays byte-identical while the phone gutter drops to w-12.
  const formatTimeLabelCompact = useCallback((timeSlot) => {
    const h12 = timeSlot.hour % 12 || 12;
    const ampm = timeSlot.hour >= 12 ? 'p' : 'a';
    return `${h12}:${pad2(timeSlot.minute)}${ampm}`;
  }, []);

  // Format day header
  const formatDayHeader = useCallback((day) => {
    return format(day, 'EEE M/d');
  }, []);

  // DECISION Phase 88.6.1-17 (D-14 / AC-21, copy row A2): what a screen reader hears on a cell.
  // (a) Each write cell's name is copy row A2 — the column's long day, " at ", the row's time
  //     label, ", ", the state word — passed through WriteCell's optional name override (the
  //     ReadCell mechanism).
  // (b) It is built from the SAME day value the column header shows and the SAME time text the
  //     row label shows, i.e. the profile-zone wall clock the toolbar's "Times shown in" line
  //     names. Chosen OVER deriving it from the cell's slot id, a UTC instant that prints the
  //     browser's zone and disagrees with the labels whenever the profile zone differs (the
  //     BUG-01 / F-810 class).
  // (c) The day/time prefixes are computed once per day/slot layout, OVER formatting per cell
  //     per render: every paint tick re-renders the props of 196-392 cells on a phone, and a
  //     value-equal string keeps WriteCell's memo short-circuiting (the Phase 87.8 TOUCH
  //     callback-stability marker below).
  // (d) The state word is its own constant, OVER speaking the stored value: the stored value is
  //     the wire enum and must not change; A2 ratifies words with spaces.
  // (e) The pressed state stays beside the word, OVER dropping either: a boolean cannot carry
  //     three states, so VoiceOver says both — accepted (AT-3).
  // (f) REJECTED: row and column index attributes on the grid (D-14) — a restructure that may
  //     break the VoiceOver double-tap activation the owner measured on 2026-10-04 (D-10).
  // (g) REJECTED: one shared day-format helper with the scheduler's C1 name (plan 88.6.1-24) —
  //     the scheduler holds a Date per slot, this grid holds a fixed time of day, and the time
  //     here must come from this grid's own row label.
  // (h) The not-selected word repeats WriteCell's fallback on purpose: the fallback is the
  //     consumer-less write arm's name and stays unchanged (D-45).
  // (i) The gesture machine is not touched (DECISION Phase 88.1-03, two machines until
  //     Phase 92).
  // Changing any of this is a decision, not a cleanup.
  const cellNamePrefixes = useMemo(
    () =>
      days.map((day) => {
        const dayText = format(day, CELL_NAME_DAY_FORMAT);
        return timeSlots.map((timeSlot) => dayText + ' at ' + formatTimeLabel(timeSlot));
      }),
    [days, timeSlots, formatTimeLabel]
  );

  // Get friendly timezone display name
  const getTimezoneDisplay = useCallback((tz) => {
    try {
      const formatter = new Intl.DateTimeFormat('en-US', {
        timeZone: tz,
        timeZoneName: 'short',
      });
      const parts = formatter.formatToParts(new Date());
      const tzPart = parts.find((p) => p.type === 'timeZoneName');
      return tzPart ? `${tz} (${tzPart.value})` : tz;
    } catch {
      return tz;
    }
  }, []);

  // CALLBACK STABILITY (Phase 87.8 TOUCH — see the DECISION marker below):
  // every handler passed to the memoized WriteCells reads CURRENT state off
  // this ref instead of closing over it, so the handlers keep empty dependency
  // arrays and never change identity mid-drag. Without this, `value` changes on
  // every paint tick -> handleToggleSlot/handlePaintSlot recreate -> every
  // cell's props go referentially unstable together -> React.memo on WriteCell
  // never short-circuits and all 196-392 cells re-render per painted cell —
  // exactly where a phone's frame budget is tightest. Assigned during render
  // (idempotent) so any handler firing after commit reads this render's state.
  const modelRef = useRef(null);
  modelRef.current = { value, slotMap, paintMode, onChange, days, timeSlots, slotIdGrid };

  // Handle slot toggle (click / tap-commit / long-press start). Strictly
  // single-cell: a tap on an empty cell adds that one slot with the current
  // paint mode; a tap on a painted cell removes that one slot. (The cross-day
  // ADD branch that used to live here left with the broadcast — see the
  // DECISION marker above.) Reads state via modelRef — identity is stable.
  const handleToggleSlot = useCallback((slotId) => {
    const { value, slotMap, paintMode, onChange } = modelRef.current;
    if (slotMap.get(slotId)) {
      onChange?.(value.filter((s) => s.slotId !== slotId));
      gestureChangedRef.current = true;
    } else {
      onChange?.([...value, { slotId, preference: paintMode }]);
      gestureChangedRef.current = true;
    }
  }, []);

  // Handle slot paint (drag — add only). Strictly single-cell, like toggle.
  const handlePaintSlot = useCallback((slotId) => {
    const { value, slotMap, paintMode, onChange } = modelRef.current;
    if (!slotMap.has(slotId)) {
      onChange?.([...value, { slotId, preference: paintMode }]);
      gestureChangedRef.current = true;
    }
  }, []);

  // ---------------------------------------------------------------------------
  // DECISION Phase 87.8 (TOUCH): touch gets a LONG-PRESS (~300ms) paint model —
  // plain drag scrolls natively (both axes), tap commits ONE slot on finger-UP,
  // hold-then-drag paints — chosen OVER (b) plain-drag-paints with gutter-only
  // scrolling (the shipped defect: scroll was only reachable from the 16px px-4
  // page gutters, which the owner found by feel) and OVER (c) a paint/scroll
  // mode-toggle button (extra chrome; a mode the user must remember). Matches
  // the Google/Apple Calendar convention. Owner ruling 2026-08-02 (model a).
  //
  // Mechanism notes a future editor must not "clean up":
  // - NO static `touch-action: none` anywhere on the grid or its cells. Native
  //   scroll is suppressed ONLY while paint mode is active, via the NON-PASSIVE
  //   touchmove listener below (static CSS touch-action is evaluated at gesture
  //   start and cannot be conditional). Re-adding a static touch-action: none
  //   to any cell re-kills scrolling on the whole surface.
  // - Painting resolves cells with document.elementFromPoint, NOT pointerenter:
  //   touch implicitly captures the pointer to the first cell touched, so enter
  //   events never fire on neighbours. elementFromPoint is the standard
  //   workaround; a non-cell resolution is a no-op, never a throw.
  // - EDGE AUTO-SCROLL: while painting, a finger held in the viewport's
  //   top/bottom (or the grid's left/right) ~48px edge band auto-scrolls slowly
  //   AND KEEPS PAINTING (owner requirement 2026-08-02: paint 10am-to-7pm in
  //   one gesture on a screen that shows 10-to-5). THE TRAP: a stationary
  //   finger fires NO pointermove events while content scrolls beneath it — so
  //   the rAF loop below drives BOTH the scroll and the elementFromPoint paint
  //   step at the last-known finger coords. Painting driven only from the
  //   pointermove handler would scroll without painting.
  // - CALLBACK STABILITY: every prop WriteCell receives from this component is
  //   referentially stable across a paint drag (state is read via modelRef, and
  //   WriteCell reports its own row/col to the shared onSelect). Reintroducing
  //   per-render closures on these props silently regresses React.memo on all
  //   196-392 cells — that memo working is the smooth/janky boundary on a
  //   phone, not a micro-optimization.
  // ---------------------------------------------------------------------------
  const LONG_PRESS_MS = 300;
  const SLOP_PX = 8;
  const EDGE_BAND_PX = 48;
  const EDGE_MAX_STEP_PX = 6; // max px per frame at full band depth — slow by design

  // Active touch gesture state. Null when no touch gesture is in flight.
  // { pointerId, slotId, startX, startY, lastX, lastY, timer, painting }
  const touchRef = useRef(null);
  // requestAnimationFrame id for the edge auto-scroll loop (null = not running).
  const edgeLoopRef = useRef(null);

  const stopEdgeLoop = useCallback(() => {
    if (edgeLoopRef.current != null) {
      cancelAnimationFrame(edgeLoopRef.current);
      edgeLoopRef.current = null;
    }
  }, []);

  // Resolve the cell under (x, y) to its slotId and paint it. Non-cell targets
  // (labels, gaps, elements outside the grid) resolve to null — a no-op.
  const paintAtPoint = useCallback(
    (x, y) => {
      const el = document.elementFromPoint?.(x, y);
      const cell = el?.closest?.('[data-slot-id]');
      const slotId = cell?.getAttribute('data-slot-id');
      if (slotId) handlePaintSlot(slotId);
    },
    [handlePaintSlot]
  );

  // Edge auto-scroll loop: runs only while paint mode is active AND the finger
  // sits inside an edge band. Each tick scrolls a few px (scaled with depth
  // into the band) and re-paints at the last-known finger coords — the finger
  // is stationary, so no pointermove will do it for us.
  const maybeRunEdgeLoop = useCallback(() => {
    if (edgeLoopRef.current != null) return; // already running
    const step = (depth) =>
      Math.max(1, Math.round((Math.min(depth, EDGE_BAND_PX) / EDGE_BAND_PX) * EDGE_MAX_STEP_PX));
    const tick = () => {
      const st = touchRef.current;
      if (!st || !st.painting) {
        edgeLoopRef.current = null;
        return;
      }
      const vh = window.innerHeight;
      const vw = window.innerWidth;
      let dy = 0;
      let dx = 0;
      if (st.lastY < EDGE_BAND_PX) dy = -step(EDGE_BAND_PX - st.lastY);
      else if (st.lastY > vh - EDGE_BAND_PX) dy = step(st.lastY - (vh - EDGE_BAND_PX));
      if (st.lastX < EDGE_BAND_PX) dx = -step(EDGE_BAND_PX - st.lastX);
      else if (st.lastX > vw - EDGE_BAND_PX) dx = step(st.lastX - (vw - EDGE_BAND_PX));
      if (dx === 0 && dy === 0) {
        // Finger left the band — stop the loop; pointermove restarts it.
        edgeLoopRef.current = null;
        return;
      }
      if (dy !== 0) window.scrollBy(0, dy);
      if (dx !== 0 && gridRef.current) gridRef.current.scrollLeft += dx;
      paintAtPoint(st.lastX, st.lastY);
      edgeLoopRef.current = requestAnimationFrame(tick);
    };
    edgeLoopRef.current = requestAnimationFrame(tick);
  }, [paintAtPoint]);

  // Tear down the in-flight touch gesture (timer, paint mode, edge loop).
  const clearTouchGesture = useCallback(() => {
    const st = touchRef.current;
    if (st?.timer) clearTimeout(st.timer);
    touchRef.current = null;
    stopEdgeLoop();
  }, [stopEdgeLoop]);

  // Long-press timer fired within slop: enter PAINT MODE. Haptic tick where
  // supported, and toggle the pressed slot immediately for visual feedback
  // (mirrors the mouse path, where down toggles).
  const enterPaintMode = useCallback(() => {
    const st = touchRef.current;
    if (!st) return;
    st.timer = null;
    st.painting = true;
    if (typeof navigator !== 'undefined') navigator.vibrate?.(10);
    handleToggleSlot(st.slotId);
  }, [handleToggleSlot]);

  // Pointer down, split by pointerType (Phase 87.8 TOUCH):
  // - TOUCH: no toggle yet — record the slot + coords and start the long-press
  //   timer. A tap (up before the timer) commits on finger-UP; movement past
  //   slop cancels and hands the gesture to the browser (native scroll).
  // - MOUSE (and synthetic test events with no pointerType): exactly the
  //   pre-87.8-14 behavior — down toggles immediately, drag paints via enter.
  const handlePointerDown = useCallback(
    (slotId, e) => {
      if (e && e.pointerType === 'touch') {
        if (touchRef.current) clearTouchGesture(); // stale-gesture safety
        touchRef.current = {
          pointerId: e.pointerId,
          slotId,
          startX: e.clientX,
          startY: e.clientY,
          lastX: e.clientX,
          lastY: e.clientY,
          timer: setTimeout(enterPaintMode, LONG_PRESS_MS),
          painting: false,
        };
        return;
      }
      isDraggingRef.current = true;
      handleToggleSlot(slotId);
    },
    [clearTouchGesture, enterPaintMode, handleToggleSlot]
  );

  // Mouse drag-paint via enter events (touch never reaches here: the pointer is
  // implicitly captured to the first cell, so enter doesn't fire on neighbours
  // — and isDraggingRef is only set on the mouse path anyway).
  const handlePointerEnter = useCallback(
    (slotId) => {
      if (isDraggingRef.current) {
        handlePaintSlot(slotId);
      }
    },
    [handlePaintSlot]
  );

  const handlePointerUp = useCallback(() => {
    isDraggingRef.current = false;
  }, []);

  // Container-level pointermove: drives the touch state machine. Before the
  // timer fires, movement past slop cancels the gesture (browser owns the pan —
  // expect a pointercancel when scroll takes over). While painting, resolve the
  // cell under the finger and keep the edge auto-scroll loop fed.
  const handleGridPointerMove = useCallback(
    (e) => {
      const st = touchRef.current;
      if (!st || e.pointerType !== 'touch' || e.pointerId !== st.pointerId) return;
      st.lastX = e.clientX;
      st.lastY = e.clientY;
      if (!st.painting) {
        if (
          st.timer &&
          Math.hypot(e.clientX - st.startX, e.clientY - st.startY) > SLOP_PX
        ) {
          clearTouchGesture();
        }
        return;
      }
      paintAtPoint(e.clientX, e.clientY);
      maybeRunEdgeLoop();
    },
    [clearTouchGesture, paintAtPoint, maybeRunEdgeLoop]
  );

  // Keyboard select-cycle (WriteCell reports the NEXT preference after Enter/
  // Space plus its own row/col — the cell resolving its coords is what keeps
  // this ONE stable handler shared by every cell). Single-cell edit, like every
  // other gesture. next === null removes the slot.
  const handleCellSelect = useCallback((next, row, col) => {
    const { days, timeSlots, slotIdGrid, value, onChange } = modelRef.current;
    if (!days[col] || !timeSlots[row]) return;
    const slotId = slotIdGrid.byCoord.get(`${col}:${row}`);
    if (!slotId) return;
    const without = value.filter((s) => s.slotId !== slotId);
    onChange?.(next === null ? without : [...without, { slotId, preference: next }]);
    // A discrete action: speak the summary once, from the render this change commits in. The
    // setter is stable, so this handler keeps its empty deps and its identity (87.8 TOUCH).
    setSummaryRequest((n) => n + 1);
  }, []);

  // Plan 88.6.1-39: the gesture has ended. If it changed the selection, request ONE summary from
  // the next committed render; a gesture that changed nothing (a scroll, a slop-cancelled touch,
  // a click on empty space) speaks nothing. Called only by the document release listeners below,
  // and only for the event that ends the active gesture.
  const settleGestureSummary = useCallback(() => {
    if (!gestureChangedRef.current) return;
    gestureChangedRef.current = false;
    setSummaryRequest((n) => n + 1);
  }, []);

  // Global pointer up/cancel listeners: end the mouse drag, and settle the
  // touch gesture wherever the finger lands (inside or outside the grid).
  // pointerup with the timer still pending = a TAP — commit the recorded slot
  // on finger-up (how every native list behaves; required to distinguish tap
  // from scroll). pointercancel = the browser took the gesture (native scroll)
  // — tear down with NO commit.
  useEffect(() => {
    const handleGlobalPointerUp = (e) => {
      isDraggingRef.current = false;
      const st = touchRef.current;
      const endsGesture = !st || e.pointerId === st.pointerId;
      if (st && e.pointerId === st.pointerId) {
        if (!st.painting && st.timer) {
          clearTimeout(st.timer);
          st.timer = null;
          handleToggleSlot(st.slotId);
        }
        clearTouchGesture();
      }
      if (endsGesture) settleGestureSummary();
    };
    const handleGlobalPointerCancel = (e) => {
      isDraggingRef.current = false;
      const st = touchRef.current;
      const endsGesture = !st || e.pointerId === st.pointerId;
      if (st && e.pointerId === st.pointerId) {
        clearTouchGesture();
      }
      if (endsGesture) settleGestureSummary();
    };

    document.addEventListener('pointerup', handleGlobalPointerUp);
    document.addEventListener('pointercancel', handleGlobalPointerCancel);

    return () => {
      document.removeEventListener('pointerup', handleGlobalPointerUp);
      document.removeEventListener('pointercancel', handleGlobalPointerCancel);
    };
  }, [clearTouchGesture, handleToggleSlot, settleGestureSummary]);

  // NON-PASSIVE touchmove listener — the conditional scroll suppressor. While
  // paint mode is active (and ONLY then) preventDefault stops the native pan so
  // the drag paints instead of scrolling. Registered once with
  // { passive: false }; React's synthetic listeners are passive for touchmove,
  // and static CSS touch-action cannot express "none only while painting".
  useEffect(() => {
    const el = gridRef.current;
    if (!el) return;
    const onTouchMove = (e) => {
      if (touchRef.current?.painting) e.preventDefault();
    };
    el.addEventListener('touchmove', onTouchMove, { passive: false });
    return () => el.removeEventListener('touchmove', onTouchMove);
  }, []);

  // Unmount safety: never leave a live timer or rAF loop behind.
  useEffect(() => () => clearTouchGesture(), [clearTouchGesture]);

  // DECISION Phase 88.6.1-39 (D-14 / D-45, R3-M20): how the check-in grid tells a screen reader
  // what is selected. Before this plan the visible count line WAS the live region, so a screen
  // reader heard every painted cell while the finger was still moving (register R3-M20).
  // (a) The visible line under the grid is plain text, NOT aria-hidden: browse mode keeps it (the
  //     Combobox precedent, DECISION Phase 88.6-37 (W38)). CHOSEN OVER keeping it live beside a
  //     second region (every paint spoken twice) and OVER hiding it from assistive technology.
  // (b) ONE always-mounted sr-only polite region, EMPTY at mount, its text in a span keyed on a
  //     sequence number (the scheduler's 88.6-52 idiom, EventScheduler.tsx anchor
  //     `key={announcement.seq}`). CHOSEN OVER making the visible line speak only at gesture end:
  //     the line must update per paint for sighted users, and its phone/desktop instruction flip
  //     would be announced.
  // (c) It speaks ONCE per gesture, at the document pointer-up or pointer-cancel the gesture
  //     machine already listens on, and only for the event that ends the active gesture (a second
  //     finger lifting mid-paint settles nothing) — CHOSEN OVER settling on any document release,
  //     which speaks a partial count while the first finger still paints. Once per discrete action
  //     (keyboard select, a day box, All). And only when the gesture changed the selection —
  //     CHOSEN OVER a debounce on value changes (timing-based: it speaks mid-drag when a finger
  //     pauses, and cannot tell a scroll from a paint) and OVER per-cell announcements (R3-M20).
  //     AMENDED 2026-10-19 (88.6.1 code review CR-7 / A-07 / IN-08, owner ratified): "All" here is
  //     CHECKING the All box; unchecking it speaks A4 through `announce` directly, as Clear All does.
  // (d) The text is read from the value of the render in which the request landed — the
  //     committed selection — CHOSEN OVER computing it inside the release listener (a tap's own
  //     commit has not reached the prop yet, research AT-3) and OVER computing it from the array
  //     the grid emits (it would disagree with the screen if the parent ever rewrote the
  //     selection).
  // (e) The gesture machine's commit logic is untouched: only a changed flag where a gesture
  //     commits and one gesture-end request were added (DECISION Phase 88.1-03, two touch
  //     machines until Phase 92).
  // (f) Always sr-only, so D-22's opt-in prop (srOnlyWhenEmpty) is not adopted: it is for regions
  //     that show their text.
  // (g) REJECTED: a shared announcement hook. The idiom is two statements and a keyed span, used
  //     inline as the house shape (the scheduler, the QR dialog of plan 88.6.1-12).
  // Changing this is a decision, not a cleanup.
  useEffect(() => {
    if (summaryRequest === handledSummaryRef.current) return;
    handledSummaryRef.current = summaryRequest;
    announce(selectionSummaryText(value));
  }, [summaryRequest, value, announce]);

  // Toggle paint mode
  const togglePaintMode = useCallback(() => {
    setPaintMode((prev) => (prev === 'preferred' ? 'if-need-be' : 'preferred'));
  }, []);

  // Clear all selections — unconditionally, matching the button's label. (The
  // "only clear checked days" branch left with the broadcast; every checkbox
  // derives to unchecked from the emptied selection, so the 2026-05-16
  // stranded-checkbox bug cannot recur.)
  // Plan 88.6-63: the button stays mounted when the selection is empty (aria-disabled, see the
  // DECISION at the button), so an empty-state press is REFUSED here, on the first line.
  // AMENDED Phase 88.6.1-39 (D-33 row 17, copy row A4): an accepted press now also speaks
  // "All times cleared." and shows it on the line under the grid until the next paint (see
  // DECISION Phase 88.6.1-39 (D-16, copy rows A1 / A4) at the module constants).
  // AMENDED 2026-10-19 (88.6.1 code review CR-7 / A-07 / IN-08, owner ratified): unchecking the
  // All box (toggleSelectAll's allChecked arm) now uses this same pair, so the two clears agree.
  const handleClearAll = useCallback(() => {
    if (value.length === 0) return;
    onChange?.([]);
    announce(ALL_CLEARED_TEXT);
    setJustCleared(true);
  }, [onChange, value.length, announce]);

  return (
    <div className="w-full">
      {/* Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
        {/* Timezone display */}
        {/* DECISION Phase 89.6-23 (links-row): GR, the governing rule (owner, 2026-11-22: 'A row stays a row while everything in it fits whole. When it does not, items stack. Nothing is squeezed, shrunk, cut or broken to avoid stacking. Scrolling down is fine; scrolling sideways is not.'), on a link page read on a phone: the mode toggle and Clear All, and the three legend keys, are a bb-cluster that stacks whole items when they do not fit, chosen OVER a fixed width or a nowrap row (they pushed the availability link 227px sideways at 320 / 200%, sweep row R03). The zone name is a code (an IANA id with no spaces), so it is .bb-breakable and breaks where it must instead of spilling. The gaps stay the call site's. Changing this is a decision, not a cleanup. */}
        <div className="text-sm text-content-secondary">
          Times shown in: <span className="font-bold bb-breakable">{getTimezoneDisplay(timezone)}</span>
        </div>

        {/* Controls */}
        <div className="bb-cluster gap-3">
          {/* Paint mode toggle.

              DECISION Phase 88.6-25 (D-11 / SPEC-88.6 R2): this is a CONTROL, not a grid cell —
              re-derived at the file, not inherited: it is the <button> opener of the paint-mode
              toggle, onClick={togglePaintMode}, sitting in the toolbar div beside Clear All.
              It is now <Button variant="ghost"> and BOTH ternary arms KEEP their raw palette
              fills, which is a choice with two halves.

              WHY THE FILLS STAY (PATH 2 — the fill encodes paint MODE state, not chrome). The
              green/yellow pair is the legend's pair: the swatches directly below this toolbar are
              bg-green-300 "Preferred" and bg-yellow-300 "If Need Be", so the toggle's fill tells
              the user which colour they are about to paint. Migrating it to a semantic variant
              would break that correspondence. And no shipped status token reproduces either arm at
              BYTE-EQUAL value — measured 2026-09-16 against globals.css: green-100 #dcfce7 vs
              --color-status-success-subtle #dcf1e4; green-400 #4ade80 vs
              --color-status-success-border #166534; yellow-100 #fef9c3 vs
              --color-status-warning-subtle #f9ebda; yellow-400 #facc15 vs
              --color-status-warning-border #854d0e. Only the two INK values happen to match. The
              status family also flips in dark mode while these raw steps do not, so adopting it
              would change the dark look as well. Minting a token for this pair is a LOOK decision
              owned by Phase 88.9 — P6 forbids it here. The btnCensus PALETTE_BUTTON_EXEMPT entry
              is therefore rewritten to cover BOTH arms as one unit rather than retired: retiring
              it on the green arm alone would delete the only receipt that catches a surviving
              yellow twin.

              WHY THE HOVER IS PINNED AT THE CALL SITE. Button's ghost variant emits
              bg-transparent text-content-secondary enabled-hover:bg-surface-ghost-hover (Button.tsx;
              the wash was enabled-hover:bg-surface-hover until 88.9-52 R8c, the reasoning is unchanged).
              Under tailwind-merge the call site's own bg-* beats bg-transparent, but with no
              call-site hover the variant's enabled-hover:bg-surface-ghost-hover SURVIVES and repaints
              this toggle neutral on hover — erasing the mode colour exactly when the user is
              reaching for it (T-88.6-71). So each arm pins its own enabled-hover:bg-* to the same
              value it rests at, and the hover CUE is enabled-hover:opacity-80, which is what the
              site used to express as a bare hover: inside a disabled ternary. REJECTED: stripping
              the hover from Button.tsx — 8 shipped ghost consumers plus every site plans 15-39
              migrate depend on it. Fix the call site, never the primitive.

              DEAD AND DELETED under unlayered .btn: px-3 py-1.5 (padding), text-sm (font-size),
              font-medium (weight), rounded-md (radius) and transition-colors (transition). The
              disabled arm's opacity-50 cursor-not-allowed went too — .btn:disabled supplies both
              — and active:opacity-75 is .btn:active:not(:disabled)'s job now. The native
              `disabled` STAYS: it is a MODE gate (the whole grid is disabled while "I'm
              unavailable" is checked), not an in-flight gate on a control the user is operating,
              which is the rule-of-kind split plans 17-24 record.

              AMENDED Phase 88.9-52 (W29): each arm gains a DARK arm, the X17a pill pair of its hue
              (green, amber) with the status edge, chosen OVER the light raw pair in dark (a pale
              mint box, the brightest thing on the dark page) and OVER moving light onto the pill
              pair too (the light pair above is this marker's pick and is not on the look list).
              Dark, measured: green word 5.94 on its fill, edge 6.08 on the card; amber word 5.65,
              edge 6.45. The hue still names the legend swatch. The dark hover pin follows the dark
              fill for the T-88.6-71 reason above: without it the light pin repaints the fill mint
              under the pointer. The All box and the day boxes below tick in the pressed-toggle
              fill (accent-toggle-on: 5.66 on the light card, 4.93 on the dark card), chosen OVER
              the raw blue-600 accent they carried and OVER the primary fill in both themes (2.45
              on the dark card). The browser picks the tick colour itself. */}
          <Button
            variant="ghost"
            onClick={togglePaintMode}
            disabled={disabled}
            className={
              paintMode === 'preferred'
                ? 'border bg-green-100 enabled-hover:bg-green-100 border-green-400 text-green-800 dark:bg-surface-pill-green dark:enabled-hover:bg-surface-pill-green dark:border-status-success dark:text-content-pill-green enabled-hover:opacity-80'
                : 'border bg-yellow-100 enabled-hover:bg-yellow-100 border-yellow-400 text-yellow-800 dark:bg-surface-pill-amber dark:enabled-hover:bg-surface-pill-amber dark:border-status-warning dark:text-content-pill-amber enabled-hover:opacity-80'
            }
          >
            {paintMode === 'preferred' ? 'Adding: Preferred' : 'Adding: If Need Be'}
          </Button>

          {/* Clear all button.

              DECISION Phase 88.6-63 (review round 2 #23): ALWAYS MOUNTED, `aria-disabled` when
              the selection is empty (the press refused on `handleClearAll`'s first line). Chosen
              OVER the conditional mount it replaces — activating Clear All emptied the selection,
              which unmounted the button the user was standing on and dropped focus to <body> on
              the magic-link write grid — and OVER native `disabled` for the empty state, because a
              natively-disabled focused control ALSO blurs to <body> (the house split,
              `KebabMenu.js` DECISION Phase 88.6-16 D-12: the control being ACTED ON gets
              `aria-disabled`). Native `disabled={disabled}` STAYS, but only as the unavailable-week
              MODE gate — the 88.6-25 rule of kind recorded on the paint-mode toggle above.
              LOOK NOTE AMENDED Phase 88.9-41 (owner pick O09a, 88.9-PICKS-B8B.json, 2026-11-07
              4:37 PM Pacific): gated Clear All wears the house secondary GATED fill + ink (5.81
              light / 4.88 dark on its own fill), chosen OVER the ghost variant's muted ink on an
              unchanged card fill (8.68 dark, ink colour the only difference — register 46.3).
              Restoring the conditional mount is a decision, not a cleanup.
              LOOK NOTE AMENDED Phase 88.9-58 (X60 Sb; orchestrator ruling 2026-11-15 on the O09a
              pick): this button reads the house gated tokens by class, so when X60 moved the
              light gated fill to follow the new secondary fill, gated Clear All moved with it.
              Following the house token IS the O09a pick; pinning it to the old warm-100 would be
              the departure. Light, measured 2026-11-15 with src/lib/wcag.ts: gated fill against
              its card 1.3802 (was 1.1330), gated ink on the gated fill 4.7668 (was 5.81; the 4.5
              floor holds), the border-line edge 1.6734 on the gated fill and 2.3096 on the card.
              Dark unchanged (4.88). The ENABLED state stays card-white, so in light the button
              darkens when it gates; that step was not ruled on a rendering and is on the owner's
              after-build look list.

              DECISION Phase 88.9-41 O09a: ghost Button + two call-site aria-disabled utilities on
              the --color-btn-secondary-gated-* tokens, over variant="secondary" (it repaints the
              ENABLED button — warm-200 / purple-800 fill, warm-800 ink — which page 8b did not
              render, P3) and over a new unlayered gated rule in globals.css (a fifth per-variant
              rule for one call site). The globals.css rejection of ghost aria-disabled bg
              utilities guards an unlayered rule that sets background on this element; none exists
              today (.btn sets no background or color, .btn[aria-disabled] only the cursor) and the
              O09a test pins the className. The edge stays border-line, as page 8b rendered. The
              `color:` type hint on the text utility is what makes tailwind-merge read it as a text
              COLOUR and drop the ghost's own gated ink, so ONE gated ink rule exists.

              AMENDED Phase 88.9-52 (W30, owner ruling A, 2026-11-16: Clear All when it cannot be
              pressed is clearly fainter than the live button in both themes): the gated FILL is
              removed and the gated EDGE steps down to its own token (border-line-gated: light
              warm-300, dark purple-800; never an opacity modifier, which the tint sweep
              forbids); the gated ink stays the house gated ink. The fill was the fault: darker than the live button in light (1.38) and
              lighter in dark (1.23). Chosen OVER keeping the O09a fill in one theme (the two
              themes would gate in opposite directions again) and OVER ink alone (the look O09a
              rejected: the edge is the second cue now). The button stays active, so the word
              keeps the 4.5 floor. On the card, live / gated: word light 10.48 / 6.58, dark
              8.68 / 6.00; edge light 2.31 / 1.60, dark 1.78 / 1.23 (Gate A row W30). The O09a
              fill sentences above are history. */}
          <Button
            variant="ghost"
            onClick={handleClearAll}
            disabled={disabled}
            aria-disabled={value.length === 0 ? 'true' : undefined}
            className="border border-line text-content-secondary bg-surface-card aria-disabled:border-line-gated aria-disabled:text-[color:var(--color-btn-secondary-gated-text)]"
          >
            Clear All
          </Button>
        </div>
      </div>

      {/* Legend */}
      <div className="bb-cluster gap-4 mb-3 text-sm">
        <div className="flex items-center gap-1.5">
          <div className="w-4 h-4 bg-green-300 dark:bg-surface-avail-preferred border border-line rounded-xs" />
          <span className="text-content-secondary">Preferred</span>
        </div>
        <div className="flex items-center gap-1.5">
          <div className="w-4 h-4 bg-yellow-300 dark:bg-surface-avail-if-need-be avail-if-need-be-stripe border border-line rounded-xs" />
          <span className="text-content-secondary">If Need Be</span>
        </div>
        <div className="flex items-center gap-1.5">
          <div className="w-4 h-4 bg-surface-elevated border border-line rounded-xs" />
          <span className="text-content-secondary">Not Available</span>
        </div>
      </div>

      {/* Grid container with horizontal scroll for mobile. touchAction stays
          'pan-x pan-y' (it PERMITS panning); scroll suppression during a paint
          is the non-passive touchmove listener's job — never static CSS. */}
      <div
        ref={gridRef}
        className="overflow-x-auto pb-2"
        style={{ touchAction: 'pan-x pan-y' }}
        onPointerUp={handlePointerUp}
        onPointerMove={handleGridPointerMove}
      >
        <div className="min-w-max">
          {/* Day headers */}
          <div className="flex">
            {/* Spacer for time labels column — sticky with the label column so
                the time axis stays pinned while the grid scrolls horizontally.
                Opaque bg (the form's card surface) so cells slide UNDER it. */}
            <div className="w-12 sm:w-20 shrink-0 sticky left-0 z-10 bg-surface-card" />

            {/* Day headers. 87.8-13 walkthrough F-7: 76px phone columns + the w-12
                gutter put 4 full days in a 375px viewport (48 + 4x76 = 352) vs 3
                before; cells stay 76x48 — above the 44px touch floor. The SAME
                phone width must be carried by all six aligned sites (header
                spacer, headers, checkbox spacer, checkboxes, labels, cells) or
                the columns shear. sm:+ widths unchanged.

                AMENDED Phase 88-28 (Req 4), premise re-verified, decision UNCHANGED: 88-28's
                plan text says this gutter is `w-16`/`w-20` and asks for it to be shrunk at
                phone width with `md:` restoring desktop. That premise is STALE — the work was
                already done here by 87.8-13, one breakpoint lower (`w-12 sm:w-20`), and the
                arithmetic above still holds on this tree. Nothing was re-cut, deliberately:
                  - Narrowing the gutter below `w-12` truncates the compact "10:30p" label
                    the same walkthrough introduced to make `w-12` possible.
                  - Narrowing the 76px columns to fit a 5th day was REJECTED: 76x48 is a
                    measured 87.8-13 value sitting above the 44px floor, and re-deciding it
                    from a stale plan premise is exactly the silent-override this project's
                    Evidence Rule forbids.
                  - Moving `sm:` to `md:` would widen the phone treatment to 768px but would
                    DESYNC the width from the label toggle below (`sm:hidden` /
                    `hidden sm:inline`), which is keyed to the same breakpoint on purpose.
                What 88-28 could not do is MEASURE the rendered column count — that needs a
                browser, and the container's own padding eats into the 375px this arithmetic
                assumes. Plan 88-30 owns the assertion. The six-site lockstep above is pinned
                in `availabilityGridColumns.test.ts`. */}
            {days.map((day, index) => (
              <div
                key={day.toISOString()}
                className="w-[76px] sm:w-28 shrink-0 text-center py-2 text-sm text-content-secondary border-b border-line"
              >
                {formatDayHeader(day)}
              </div>
            ))}
          </div>

          {/* Day checkboxes row */}
          <div className="flex">
            {/* Select All toggle in the time-label spacer — same sticky
                treatment as the label column so "All" never scrolls away. */}
            <div ref={checkboxGutterRef} className="w-12 sm:w-20 shrink-0 flex items-center justify-end pr-2 sticky left-0 z-10 bg-surface-card">
              {/* AC-18 extended 2026-09-14: this control was measured in the SAME 375px render as
                  the seven. Its <input> is w-3.5 h-3.5 (14px) — SMALLER than the seven's 16px —
                  inside a text-xs label, so its composite target was short of even WCAG 2.2 SC
                  2.5.8's 24px floor. It takes the SAME rung and the SAME wrapper-not-glyph
                  mechanism: min-h-11 min-w-11 goes on the <label>, which owns the box (the outer
                  <div> is the w-12 sticky gutter shared with the time-label column, and floors on
                  it would fight that shared width). The glyph stays 14px. Its accessible NAME was
                  already correct — the visible "All" text inside this label — and is untouched. */}
              <label className="flex items-center gap-1 cursor-pointer select-none min-h-11 min-w-11 justify-end">
                <input
                  type="checkbox"
                  checked={allChecked}
                  onChange={toggleSelectAll}
                  disabled={disabled}
                  className="w-3.5 h-3.5 accent-toggle-on cursor-pointer disabled:cursor-not-allowed"
                />
                <span className="text-xs text-content-muted">All</span>
              </label>
            </div>

            {/* Individual day checkboxes */}
            {days.map((day, index) => (
              /* DECISION Phase 88.6-25 (AC-18, owner-ruled 2026-09-09, amended 2026-09-14 + T-88.6-69):
                 TWO things live on this cell and neither is obvious from the markup.

                 (1) THE ACCESSIBLE NAME. Before this plan the file carried ZERO aria- and zero
                 role= attributes (measured: grep -c 'aria-|role=' returned 0), so these seven
                 announced as bare "checkbox, not checked" with no day — WCAG 4.1.2 and 1.3.1. The
                 name is formatDayHeader(day), the SAME callback the matching header cell renders
                 directly above, so the name a screen reader hears is byte-identical to the text a
                 sighted user reads in that column and NO new copy is authored (P1). REJECTED:
                 copying the file's one naming idiom — the "All" label wrap with VISIBLE text —
                 which would mean authoring per-cell day text inside 76px columns that already
                 carry a day-header row, colliding with the six-site column lockstep pinned in
                 availabilityGridColumns.test.ts.

                 (2) THE HIT AREA, and it is on the WRAPPER on purpose. min-h-11 min-w-11 here
                 gives a 44x44 target around a checkbox whose RENDERED GLYPH stays 16px — the
                 wrapper is already flex items-center justify-center, so the glyph simply centres
                 in a bigger box. REJECTED, and stated here so it is not re-derived: putting the
                 floor on the <input> itself. w-4 h-4 on a native checkbox sizes the GLYPH, so
                 w-11 h-11 there would paint a 44px checkbox — a look change this phase has no
                 ruling for. The 44 rung was taken because the 375px measurement says the row
                 still fits: min-w-11 is 44px inside a 76px column, so the column arithmetic is
                 untouched and only the row's HEIGHT grows. Shrinking either class is a decision.

                 AMENDED Phase 88.6-57 (CR-102, 88.6-REVIEW.md, 2026-09-28): the wrapper that
                 shipped was a <div>, and a div's padding forwards NO activation to the input
                 inside it — so the 44x44 floor above was 44px of nothing and the real target
                 stayed the 16px glyph. It is a <label> now, which forwards activation, exactly
                 like the "All" control beside it. What still stands: the floor is on the WRAPPER,
                 the glyph is unchanged, the 76px column arithmetic is unchanged, and the NAME
                 stays on the input's aria-label (the label element carries no text). cursor-pointer
                 is added to match the "All" label's affordance; like that label it is
                 unconditional, so a disabled grid shows a pointer over both labels alike — a
                 consistent, accepted cost (the input keeps disabled:cursor-not-allowed), not a
                 per-label fix. Going back to a <div> is a regression, not a cleanup. */
              <label
                key={`cb-${day.toISOString()}`}
                className="w-[76px] sm:w-28 shrink-0 flex items-center justify-center py-1 min-h-11 min-w-11 cursor-pointer"
              >
                <input
                  type="checkbox"
                  aria-label={formatDayHeader(day)}
                  checked={!!dayFull[index]}
                  onChange={() => toggleDayCheck(index)}
                  onFocus={(event) => revealDayCheckbox(gridRef.current, checkboxGutterRef.current, event.currentTarget)}
                  disabled={disabled}
                  className="w-4 h-4 accent-toggle-on cursor-pointer disabled:cursor-not-allowed"
                />
              </label>
            ))}
          </div>

          {/* Time slot rows */}
          {timeSlots.map((timeSlot, rowIndex) => (
            <div key={`row-${rowIndex}`} className="flex">
              {/* Time label column — mirrors the header spacer width. Sticky
                  left-0 pins the time axis while the grid scrolls horizontally
                  (Phase 87.8 TOUCH); the opaque bg is required — sticky labels
                  over painted cells are unreadable without one.
                  DECISION Phase 89.6-20 (grid-labels): the compact phone label's right padding is
                  pr-1 (the full sm: label keeps pr-2), chosen OVER pr-2 at every width (the
                  compact "10:00p" is 42px in the 48px w-12 gutter, so pr-2 pushed it 2px out of
                  the gutter's left edge at normal text, clipped by the grid's scroll box, and 5px
                  out at 200% text, measured; register R03 hand-off from plan 89.6-23) and OVER a
                  wider gutter (it breaks the six-site 48 + 4x76 column arithmetic pinned in
                  availabilityGridColumns.test.ts). GR (owner, 2026-11-22: nothing squeezed): the
                  label now has its room; normal text moves it 4px toward the cells. Changing this
                  is a decision, not a cleanup. */}
              <div className="w-12 sm:w-20 shrink-0 flex items-center justify-end pr-1 sm:pr-2 text-xs sm:text-sm text-content-secondary sticky left-0 z-10 bg-surface-card">
                <span className="sm:hidden">{formatTimeLabelCompact(timeSlot)}</span>
                <span className="hidden sm:inline">{formatTimeLabel(timeSlot)}</span>
              </div>

              {/* Day columns. The wrapper carries the cell dims + border; the
                  shared WriteCell fills it with the byte-identical preference
                  color and owns roving keyboard + pointer-paint. */}
              {days.map((day, colIndex) => {
                // Read the precomputed slot id — the TZ conversion already ran
                // once in slotIdGrid, so this hot per-cell path stays O(1).
                const slotId = slotIdForCoord(colIndex, rowIndex);
                const preference = slotMap.get(slotId) || null;
                const key = coordKey(rowIndex, colIndex);
                const focused = focusedCoord.row === rowIndex && focusedCoord.col === colIndex;

                return (
                  <div
                    key={slotId}
                    className="w-[76px] sm:w-28 shrink-0 h-12 sm:h-14 border border-line"
                    onFocus={() => setFocusedCoord({ row: rowIndex, col: colIndex })}
                  >
                    <WriteCell
                      row={rowIndex}
                      col={colIndex}
                      rows={timeSlots.length}
                      cols={numDays}
                      focused={focused}
                      disabled={disabled}
                      preference={preference}
                      ariaLabel={writeCellName(cellNamePrefixes[colIndex][rowIndex], preference)}
                      slotId={slotId}
                      onMove={handleCellMove}
                      onSelect={handleCellSelect}
                      onPointerDown={handlePointerDown}
                      onPointerEnter={handlePointerEnter}
                      cellRef={getCellRef(key)}
                      className={writeCellClass(preference, disabled)}
                    />
                  </div>
                );
              })}
            </div>
          ))}
        </div>
      </div>

      {/* Selection summary — ONE always-mounted polite StatusRegion (plan 88.6-63, review round 2
          #23): only its CONTENT swaps, because a live region mounted together with its content
          announces nothing. `text-sm` comes from the primitive's base.
          [AMENDED Phase 88.6.1-39 (D-14 / D-45): the visible line below is no longer the live
          region — it announced on every painted cell (register R3-M20). It is plain text in the
          same box and type (its own small-type class now, since the primitive no longer supplies
          it). The always-mounted, content-swapping region this note describes is now the
          separate sr-only summary after it, which starts empty and speaks once per gesture end
          (DECISION Phase 88.6.1-39 at the summary effect). The note's premise — a polite region
          mounted with its content announces nothing — stands (D-42).] */}
      <div data-testid={GRID_SUMMARY_LINE_TESTID} className="mt-3 text-sm text-content-secondary">
        {value.length > 0
          ? selectionSummaryText(value)
          : justCleared
            ? ALL_CLEARED_TEXT
            : isPhoneViewport
            ? GESTURE_HINT_PHONE
            : GESTURE_HINT_DESKTOP}
      </div>
      <StatusRegion
        politeness="polite"
        className="sr-only"
        data-testid={GRID_SUMMARY_STATUS_TESTID}
      >
        <span key={announcement.seq}>{announcement.text}</span>
      </StatusRegion>
    </div>
  );
}

// Named export for flexibility
export { AvailabilityGrid };
