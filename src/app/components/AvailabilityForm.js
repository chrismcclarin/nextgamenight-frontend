'use client';

import React, { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import { Controller } from 'react-hook-form';
import { z } from 'zod';
import { nextMonday, format, parseISO } from 'date-fns';
import AvailabilityGrid from './AvailabilityGrid';
// Relative (not `@/`) so this `.js` component resolves under vitest:
// vite-tsconfig-paths only maps `@/` for files in the TS project (tsconfig
// `include` is .ts/.tsx only), so `@/` aliases don't resolve from `.js`
// importers in tests. Matches the sibling ScheduleForm's import style.
import { ApiError, availabilityFormAPI, capErrorText } from '../../lib/api';
import { useAppForm } from '../../lib/useAppForm';
import { ConfirmDialog } from '../../components/ui/ConfirmDialog';
import { useConfirmAction } from '../../components/ui/useConfirmAction';
import { Button, BUSY_HELD_CLASSES, BUSY_SPINNER_CLASSES } from '../../components/ui/Button';
import { BusyHold } from '../../components/ui/BusyHold';
import { Spinner } from '../../components/ui/Spinner';
import { StatusRegion } from '../../components/ui/StatusRegion';
import { getFetchErrorMessage } from '../../components/ui/useFetchErrorState';
import { logger, errCtx } from '@/lib/logger';

/**
 * Zod schema with cross-field validation
 * Either time_slots must have entries OR is_unavailable must be true
 */
const schema = z.object({
  time_slots: z.array(z.object({
    slotId: z.string(),
    preference: z.enum(['preferred', 'if-need-be']),
  })),
  is_unavailable: z.boolean(),
}).refine(
  (data) => data.is_unavailable || data.time_slots.length > 0,
  {
    message: 'Please select at least one time slot, or mark yourself as unavailable',
    path: ['time_slots']
  }
);

/**
 * AvailabilityForm - Form wrapper with RHF + Zod validation
 */
export default function AvailabilityForm({
  magicToken,
  userName,
  promptId,
  existingResponse = null,
  timezone = Intl.DateTimeFormat().resolvedOptions().timeZone,
  onSuccess,
  // Phase 81 Plan 02 (CHKIN-05) — gates the "Import from Google Calendar"
  // button. Plan 03 will use hasSavedAvailability for "Use my saved
  // availability" in the same button row.
  gcalConnected = false,
  hasSavedAvailability = false,
  // Rolling 7-day check-in window: the backend anchors this to the calendar
  // day the prompt email was sent (YYYY-MM-DD), so a Thursday send paints
  // Thu..Wed. Null (old backend deployments) falls back to nextMonday.
  windowStart = null,
}) {
  const [submitError, setSubmitError] = useState(null);

  /* DECISION Phase 88.6-25: the submit path carries a synchronous in-flight LATCH, and the
     submit CTA deliberately KEEPS its native `disabled` attribute. Both halves are choices.

     WHY THE LATCH EXISTS EVEN THOUGH THE BUTTON IS DISABLED: `disabled` stops a second CLICK on
     the button and nothing else. Pressing Enter inside any field still fires the form's submit,
     and `react-hook-form`'s `handleSubmit` does not refuse a concurrent run — so without this
     ref a fast double-Enter posts the availability twice. It is a ref and not state on purpose:
     `isSubmitting` is not readable synchronously at the top of the handler, which is where the
     refusal has to happen. Released in `finally`, so a thrown submit does not wedge the form.

     WHY `aria-disabled` WAS NOT TAKEN BY PLAN 25, and what changed. AMENDED Phase 88.6-42
     (owner-authorized 2026-09-16): the conversion IS TAKEN now, and the CTA below carries
     `aria-disabled` + this latch. Plan 25's reasoning was correct and is KEPT verbatim below
     because it is the record of WHY it waited: the blocker was a shipped gate's subject, not
     the design. Plan 42 cleared the blocker first — the spinner arcs are SVG `opacity`
     presentation attributes now, so test 53(b2)'s window contains no bare opacity utility —
     and only then converted. Reverting the CTA to native `disabled` is a decision, not a
     cleanup. The original record follows.

     Plans
     88.6-17 through -24 converged in-flight gates onto `aria-disabled` + a latch, because a
     natively-disabled button leaves the tab order the instant it disables and drops a keyboard
     user to <body> mid-submit. That reasoning applies to this control too, and it was
     IMPLEMENTED and then REVERTED on a measurement: `tokenContrast.test.ts`'s 88.8 HIGH-A gate
     (test 53(b2), owner-ruled) flags any bare `opacity-<n>` utility within 400 characters after
     an `aria-disabled=` attribute, and the submitting spinner's two SVG arcs below carry
     `opacity-25` / `opacity-75` — the ONLY bare opacity utilities left in `src/`. The gate's
     own comment calls that window a heuristic that should red loudly, so the choice was between
     re-spelling a shipped gate's subject and leaving the conversion for a plan that owns it.
     ROUTED, not dropped: `.planning/deferred/phase-88.6.md` carries the entry, with the
     spinner-arc collision named as the thing to solve first. Changing this is a decision.
     AMENDED Phase 88.6.1-26 (W001 / R3-M19): `useAppForm` now refuses a second submit before
     react-hook-form runs, so a second click (or Enter) no longer enters `onSubmit` at all, and
     `isSubmitting` holds `Submitting...` and `aria-disabled` until the first submit settles (the
     second react-hook-form run used to drop it mid-request). This ref stays as a second, local
     line. */
  const submitInFlightRef = useRef(false);

  // Phase 81 Plan 02 — shared pre-fill state (Plan 03 reuses both):
  //   prefillStatus: { source: 'gcal' | 'saved', count, failed? } | null
  //   isPrefilling: in-flight flag — disables both buttons during fetch
  // AMENDED Phase 88.6.1-26 (D-35): the in-flight flag is now `prefillSource` ('gcal' | 'saved' |
  // null), which says WHICH pre-fill runs. It no longer disables both buttons: the PRESSED button
  // takes `aria-disabled` and keeps its place in the focus order, the other keeps native
  // `disabled` (see the DECISION at `prefillInFlightRef`).
  const [prefillStatus, setPrefillStatus] = useState(null);
  const [prefillSource, setPrefillSource] = useState(null);
  /* DECISION Phase 88.6.1-26 (D-35, rule of POSITION): the button whose pre-fill is running keeps
     its place in the focus order (`aria-disabled` + this first-line REF latch, released in
     `finally`), the other button keeps native `disabled`, and the validity gates
     (`isUnavailable`, `!hasSavedAvailability`) stay native (rule of KIND). REJECTED: native
     `disabled` on both (a natively disabled focused button drops a keyboard user to <body>
     mid-load) and the shared state flag as the refusal (stale until React commits, so a fast
     second press would start a second fetch). VISIBLE DELTA, disclosed: the pressed button no
     longer washes to half opacity while it loads — these are raw buttons with no gated colour
     pair, so its in-flight cue is the ratified label (copy row A5's loading sentence, or
     `Importing…`), SEEN on screen, and the button's accessible name (read when focus arrives or
     the user re-reads it); whether a screen reader speaks the in-flight rename by itself is NOT
     measured by this plan (plan 88.6.1-57's VoiceOver check measures it). Both buttons grow about
     2px to the 44px floor (`min-h-11`). Restoring the native attribute on the pressed button is a
     decision, not a cleanup.
     AMENDED Phase 88.9-45 (owner pick O16a, 88.9-PICKS-B9.json, 2026-11-07; save-feedback rule 1, Q3 scope B):
     the pressed pre-fill button keeps its label; the house spinner is the SEEN in-flight cue and the
     sr-only suffix the heard one, chosen OVER the ratified A5 / Importing swap words (each replaced
     the button's whole name with a bare progress word). */
  const prefillInFlightRef = useRef(false);
  // ONE timer clears the outcome line: a second pre-fill clears the first one's pending timer, so
  // the first can no longer wipe the second outcome early. Cleared on unmount too.
  const prefillStatusTimerRef = useRef(null);
  useEffect(() => () => clearTimeout(prefillStatusTimerRef.current), []);

  // Compute the window start once and share with both the prefill API call AND
  // the grid (research Pitfall 5 — without sharing this anchor, a midnight /
  // DST transition can shift the prefill response relative to the painted
  // grid by one day). Anchored to the prompt's send day when the backend
  // provides it; parseISO yields LOCAL midnight (new Date('YYYY-MM-DD') would
  // parse as UTC and render the previous day in negative-offset timezones).
  const weekStartDate = useMemo(
    () => (windowStart ? parseISO(windowStart) : nextMonday(new Date())),
    [windowStart]
  );
  const weekStartIsoDate = useMemo(
    () => format(weekStartDate, 'yyyy-MM-dd'),
    [weekStartDate]
  );

  const isUpdate = existingResponse !== null && existingResponse.time_slots;
  const defaultTimeSlots = existingResponse?.time_slots || [];
  const defaultUnavailable = existingResponse?.is_unavailable || false;

  const {
    control,
    handleAppSubmit,
    watch,
    setValue,
    formState: { errors, isSubmitting, submitCount },
  } = useAppForm(schema, {
    defaultValues: {
      time_slots: defaultTimeSlots,
      is_unavailable: defaultUnavailable,
    },
  });

  const isUnavailable = watch('is_unavailable');

  useEffect(() => {
    if (isUnavailable) {
      setValue('time_slots', []);
    }
  }, [isUnavailable, setValue]);

  const onSubmit = async (data) => {
    if (submitInFlightRef.current) return;
    submitInFlightRef.current = true;
    setSubmitError(null);

    try {
      const transformedSlots = data.time_slots.map(slot => {
        // BUG-01 / F-810: slot.slotId is now a correct UTC instant emitted by
        // AvailabilityGrid.generateSlotId (profile-TZ wall-clock -> UTC via
        // wallClockToUtc). The +30min end is pure instant arithmetic on that
        // corrected UTC instant — NO browser-local wall-clock re-derivation —
        // so start/end round-trip correctly when the profile TZ != browser TZ.
        // `user_timezone` (below) still threads the profile TZ to the payload.
        const startDate = new Date(slot.slotId);
        const endDate = new Date(startDate.getTime() + 30 * 60 * 1000);
        return {
          start: startDate.toISOString(),
          end: endDate.toISOString(),
          preference: slot.preference,
        };
      });

      const response = await availabilityFormAPI.submitResponse({
        magic_token: magicToken,
        time_slots: transformedSlots,
        user_timezone: timezone,
        is_unavailable: data.is_unavailable,
      });

      /* DECISION Phase 88.6-62 (review round 2 #11 / 88.6.1 W003; D-35 amended): success is
         decided by the backend's POSITIVE flag — `success: true`, the POST's only 2xx body
         (Sonnet/routes/availabilityResponse.js:190) — chosen OVER the absence of `error` that
         stood here, and OVER an `res.ok` check in `submitResponse`.
         The absence of `error` read an infra JSON body without `error` as SAVED, and removing
         the backend alias (Phase 93) would have flipped every failure to "Availability
         Submitted!" — the ordering hazard errorEnvelopeReads' AvailabilityForm row named; this
         guard closes it by construction. The `res.ok` arm is D62 branch A, REJECTED (owner,
         2026-09-09): this stays FE-only and body-based, with no res.ok throw and no change to
         the resolved body shape — D62 branch B's CONSEQUENCE constraint is fully kept.
         PRIOR DECISIONS OVERRIDDEN, named: plan 88.6-58 kept this guard "byte-unchanged (the D62
         branch-B discriminant and the roster's guard read)", and the comment that stood here
         said the `.error` read "stays on ONE line so the errorEnvelopeReads roster count stays
         2". On the merits the success flag is the right discriminant; that record is a
         BOOKKEEPING constraint (a count), not a consequence one — the roster moves 2 -> 1 and
         says why. Body-less, infra and coded bodies all throw; only the positive success
         resolves. The throw is unchanged in kind (plan 58's coded ApiError, optional-chained so
         a nullish body cannot TypeError), and `response?.error` is still read ONLY as the 5th
         `upstreamMessage` argument (Sentry, never the DOM), on ONE line. Going back to
         `if (response.error)` is a decision, not a cleanup. */
      if (response?.success !== true) {
        throw new ApiError(
          typeof response?.message === 'string' ? capErrorText(response.message) : 'availability submit rejected',
          typeof response?.code === 'string' ? response.code : 'unknown',
          400,
          response,
          typeof response?.error === 'string' ? response.error : undefined
        );
      }

      onSuccess?.({
        slotCount: data.time_slots.length,
        isUnavailable: data.is_unavailable,
        response,
      });
    } catch (error) {
      // Set inline submit-error UI, then RE-THROW so handleAppSubmit's catch
      // logs it to logger.error -> Sentry (the reachable Sentry path, PRIM-06).
      //
      /* DECISION Phase 88.6-25 (R1 / D-31 / T-88-25-01): the ratified register answers this,
         with NO `fallback` passed — chosen OVER the hand-written
         'Failed to submit availability. Please try again.' literal that used to sit here, and
         over interpolating `error.message`. §6.2's W16 precedent is the model: passing no
         fallback yields the register's own generic line, so no copy is authored (P1).

         WHY THE GENERIC LINE IS WHAT LANDS, and it is a RECORDED RESIDUAL rather than an
         oversight: `submitResponse` has no `res.ok` check (`lib/api.ts` `submitResponse: async`), so the
         value arriving here is the plain `Error` thrown two lines below `response.error` — no
         `ApiError`, no `code` — and `getFetchErrorMessage` therefore resolves `unknown`. Under
         the owner's D62 BRANCH-B ruling of 2026-09-09 the frontend does NOT learn a `code` for
         this path in Phase 88.6; `:130-132` and `lib/api.ts` stay byte-untouched (plan 88.6-42
         owns them, Phase 93 owns the backend `code`). CONSEQUENCE, stated so nobody reports it
         as a bug: on this anonymous magic-link page an EXPIRED link and a validation refusal
         render the SAME sentence until Phase 93 lands. Branch A — teaching this path a `code`
         in 88.6 — was considered and REJECTED on blast radius, not on the merits.

         AMENDED IN PLACE 2026-09-28 — DECISION Phase 88.6-58 (review H2, owner ruling
         `H2-RULING: coded-throw-amend-D35`, 88.6-CODE-REVIEW-work/RULINGS.md; D-35 amended in
         88.6-CONTEXT.md): the "WHY THE GENERIC LINE IS WHAT LANDS" paragraph above is FALSE
         for four of the arms. `prompt_closed` (Sonnet/routes/availabilityResponse.js:99, :103),
         `prompt_deadline_expired` (:109) and the magic-token limiter's `rate_limited` 429
         (middleware/rateLimiter.js:10, :101) ALREADY carry an envelope `code` today, and
         `submitResponse` (lib/api.ts `submitResponse: async`, `timedPublicFetch` + `guardedJson`) returns the
         parsed body WHATEVER the status, so those codes reach the guard above. The guard now
         throws a coded `ApiError` built from the body's own `code` — FE-only, no backend deploy
         — so `getFetchErrorMessage` resolves the ratified register lines
         (useFetchErrorState.ts `rate_limited` / `prompt_closed` / `prompt_deadline_expired`).
         The `status` argument is a nominal 400: `submitResponse` hands back the body, not the
         Response, and nothing downstream derives copy from it (`deriveCode` reads `.code` only).
         WHAT STILL RESOLVES `unknown` (the true D-35 residual, pinned by a confirm-only case in
         AvailabilityForm.test.tsx): the raw code-less `{ error, action }` token/validation arms
         (availabilityResponse.js:38-77, :119) and the raw 500 (:197), until Phase 93 gives
         them a `code`. Branch A (the BE PR) STAYS REJECTED; this is the FE-only read D-35 never
         weighed. REJECTED here: routing the throw through `mapErrorToCode(response, 400)` — a
         code-less 400 resolves `validation`, which would tell someone holding an expired link
         "Something looks off with that request". `'unknown'` is the deliberate fallback.
         Changing this is a decision, not a cleanup.
         [AMENDED IN PLACE 2026-09-29 — DECISION Phase 88.6-62 (review round 2 #11 / #12, owner
         ruling `R2-FIXNOW-SET-RULING: yes`; D-35 bracketed in 88.6-CONTEXT.md): the guard is no
         longer "the guard above ... `response.error`". It reads the backend's POSITIVE
         `success: true` (see the DECISION Phase 88.6-62 marker at the guard), so a body with
         NEITHER `error` NOR `success` — an infra JSON body — now throws (`unknown` line) instead
         of reporting a submit that saved nothing. Everything this paragraph says about the coded
         arms and the D-35 residual still holds. And the transport rejection the 88.6-25
         paragraph calls a "plain `Error`" is now an `ApiError('network')` from `submitResponse`
         (lib/api.ts `timedPublicFetch`, plan 88.6-62 task 1), so a dropped connection renders
         the register's `network` line — never "Refresh the page…", which would wipe the grid
         the person just painted.] */
      setSubmitError(getFetchErrorMessage(error));
      throw error;
    } finally {
      submitInFlightRef.current = false;
    }
  };

  /* DECISION Phase 88.6.1-39 (carry-in, deferred-items "AvailabilityForm stale server alert"):
     every submit ATTEMPT clears the previous server-failure line before react-hook-form
     validates, so at most one failure line is on screen, and announced, at a time. Before this,
     the line was cleared only inside the accepted submit (`onSubmit`), which react-hook-form never
     runs on invalid values — a server failure followed by an invalid resubmit left the OLD server
     line beside the NEW time-slot alert, two lines for two different attempts. The clear runs in
     the submit event itself, so it commits before validation sets the time-slot error. CHOSEN
     OVER an `onInvalid` arm on `useAppForm`'s `handleAppSubmit` (a signature change to a hook
     shared by two forms, for one form's state) and OVER clearing in an effect when `submitCount`
     moves (it runs after the commit that inserted the new alert, so both lines are on screen for
     a render). A press refused by the in-flight latch clears nothing that is showing: the line is
     already cleared at the start of the running submit. The time-slot alert keyed on
     `submitCount` and both latches are unchanged. Changing this is a decision, not a cleanup. */
  const submitAvailability = handleAppSubmit(onSubmit);
  const handleFormSubmit = (e) => {
    setSubmitError(null);
    return submitAvailability(e);
  };

  const handleUnavailableToggle = () => {
    setValue('is_unavailable', !isUnavailable);
  };

  // Phase 81 Plan 02 (CHKIN-05) — pre-fill the grid from Google Calendar.
  // Paints fetched slots as 'preferred' preference, surfaces an inline auto-fade
  // status message. The overwrite confirmation lives in `replaceGate` below.
  // Pitfall 6 mitigation: backend uses { consume: false } — token survives.
  const performGcalPrefill = useCallback(async () => {
    if (prefillInFlightRef.current) return;
    prefillInFlightRef.current = true;
    setPrefillSource('gcal');
    clearTimeout(prefillStatusTimerRef.current);
    setPrefillStatus(null);
    try {
      const { slot_ids, count } = await availabilityFormAPI.prefillFromGcal({
        magicToken,
        startDate: weekStartIsoDate,
        numDays: 7,
        timezone,
      });
      // Pre-filled slots paint as 'preferred' (locked CONTEXT decision —
      // matches the "I'm available" semantic from GCal/saved sources).
      setValue(
        'time_slots',
        slot_ids.map((id) => ({ slotId: id, preference: 'preferred' }))
      );
      setPrefillStatus({ source: 'gcal', count });
      prefillStatusTimerRef.current = setTimeout(() => setPrefillStatus(null), 2500);
    } catch (err) {
      logger.info('[AvailabilityForm] GCal prefill failed:', errCtx(err));
      setPrefillStatus({ source: 'gcal', count: 0, failed: true });
      prefillStatusTimerRef.current = setTimeout(() => setPrefillStatus(null), 4000);
    } finally {
      prefillInFlightRef.current = false;
      setPrefillSource(null);
    }
  }, [magicToken, weekStartIsoDate, timezone, setValue]);

  // Phase 81 Plan 03 (CHKIN-06) — pre-fill the grid from the user's saved
  // availability (recurring patterns + specific overrides, override-beats-
  // recurring). Mirrors the GCal fetch → paint → status flow behind the same
  // gate. Backend filters source:'default' so users with zero saved patterns
  // get an empty result here, NOT the whole grid (research Pitfall 3).
  const performSavedPrefill = useCallback(async () => {
    if (prefillInFlightRef.current) return;
    prefillInFlightRef.current = true;
    setPrefillSource('saved');
    clearTimeout(prefillStatusTimerRef.current);
    setPrefillStatus(null);
    try {
      const { slot_ids, count } = await availabilityFormAPI.prefillFromSaved({
        magicToken,
        startDate: weekStartIsoDate,
        numDays: 7,
        timezone,
      });
      setValue(
        'time_slots',
        slot_ids.map((id) => ({ slotId: id, preference: 'preferred' }))
      );
      setPrefillStatus({ source: 'saved', count });
      prefillStatusTimerRef.current = setTimeout(() => setPrefillStatus(null), 2500);
    } catch (err) {
      logger.info('[AvailabilityForm] Saved prefill failed:', errCtx(err));
      setPrefillStatus({ source: 'saved', count: 0, failed: true });
      prefillStatusTimerRef.current = setTimeout(() => setPrefillStatus(null), 4000);
    } finally {
      prefillInFlightRef.current = false;
      setPrefillSource(null);
    }
  }, [magicToken, weekStartIsoDate, timezone, setValue]);

  // Phase 88-13 (Req 11, UI-SPEC §11.2): ONE dialog-tier gate serves both
  // pre-fill buttons. They guard the identical consequence — the painted grid is
  // overwritten — so they get identical copy from one config, and the committed
  // source is carried by useConfirmAction's targetId rather than by a second,
  // drift-prone config.
  //
  // Prior comment corrected rather than kept: this file used to record
  // `window.confirm` as "the existing idiom (FriendInvitePanel, GroupSettings,
  // ManageMembers)". That stopped being true this phase — every one of those
  // surfaces now routes through useConfirmAction, and these two sites were the
  // app's last native prompts. NOTE the one deliberate exception: FriendInvitePanel's
  // reset uses the toast-action confirmation shipped in 86-07, which is a
  // different idiom on purpose and is NOT part of this migration.
  //
  // The perform* callbacks report their own failures inline (prefillStatus.error)
  // and never reject, so the gate closes after a failed fetch. That is intended:
  // consent was given, and the failure surface is the status line under the
  // buttons — not a dialog left hanging open.
  // DECISION Phase 88.9-56 (owner ruling R-C3a, 88.9-RULINGS.md, 2026-11-10, 'hear'): every confirm dialog's pending
  // confirm carries the house spinner and a heard verb derived from its own confirmLabel (Q6(b)), chosen OVER the
  // default-off that left this gate silent while its write ran (ConfirmDialog's busy is pending AND a suffix; plan
  // 88.9-45 converted only the two gates whose swap words were ratified copy rows). The visible verb never changes;
  // the verb is heard only; the spinner leaves with the dialog on success (the close is the completion feedback).
  const replaceGate = useConfirmAction({
    tier: 'dialog',
    title: 'Replace your current selections?',
    body: "What you've painted so far will be overwritten.",
    confirmLabel: 'Replace',
    busySuffix: ', replacing',
    onConfirm: (source) =>
      source === 'gcal' ? performGcalPrefill() : performSavedPrefill(),
  });

  // Pulled out of the object so the two callbacks below can depend on the STABLE
  // `trigger` identity. Depending on `replaceGate` itself (what exhaustive-deps
  // asks for) re-creates both handlers on every render — the hook returns a fresh
  // object each time — for no behavioural gain.
  const triggerReplace = replaceGate.trigger;

  const handleImportGcal = useCallback(() => {
    // A press on the busy button is refused here, so it never opens the replace dialog.
    if (prefillInFlightRef.current) return;
    const currentSlots = watch('time_slots') || [];
    // Nothing painted yet means nothing to lose — no gate (unchanged behaviour).
    if (currentSlots.length > 0) {
      triggerReplace('gcal');
      return;
    }
    void performGcalPrefill();
  }, [watch, performGcalPrefill, triggerReplace]);

  const handleUseSaved = useCallback(() => {
    if (prefillInFlightRef.current) return;
    const currentSlots = watch('time_slots') || [];
    if (currentSlots.length > 0) {
      triggerReplace('saved');
      return;
    }
    void performSavedPrefill();
  }, [watch, performSavedPrefill, triggerReplace]);

  // The pre-fill outcome sentence, computed ONCE so the visible line and the sr-only region speak
  // the same words. The branches are the shipped ternary, byte-unchanged and still keyed on
  // `failed` (see DECISION Phase 88.6-25 at the status line: the flag is load-bearing).
  const prefillStatusText = !prefillStatus
    ? ''
    : prefillStatus.failed
      ? (prefillStatus.source === 'saved'
          ? "Couldn't use saved availability."
          : "Couldn't import from Google Calendar.")
      : prefillStatus.source === 'gcal'
        ? (prefillStatus.count > 0
            ? `Filled ${prefillStatus.count} slots from Google Calendar.`
            : 'No free slots found in Google Calendar for this week — paint manually below.')
        : (prefillStatus.count > 0
            ? `Filled ${prefillStatus.count} slots from your saved availability.`
            : 'No saved availability matches this week — paint manually below.');

  return (
    <>
    <form onSubmit={handleFormSubmit} className="space-y-6">
      {/* Header Section */}
      <div className="border-b border-line pb-4">
        {/* DECISION Phase 89.6-23 (links-row): GR, the governing rule (owner, 2026-11-22: 'A row stays a row while everything in it fits whole. When it does not, items stack. Nothing is squeezed, shrunk, cut or broken to avoid stacking. Scrolling down is fine; scrolling sideways is not.'), on a link page read on a phone: the name stacks under "Submitting as:" when the two do not fit side by side, chosen OVER a fixed width or a nowrap row (a two-word name was squeezed to its longest word and spilled 20px past the page at 320 / 200%, sweep row R03). Changing this is a decision, not a cleanup. */}
        <div className="bb-cluster gap-2 text-sm text-content-secondary">
          <span>Submitting as:</span>
          <span className="text-content-primary font-bold">{userName}</span>
        </div>
        {isUpdate && (
          <p className="mt-2 text-base text-content-link">
            You previously submitted availability for this week. Your response has been pre-filled below.
          </p>
        )}
      </div>

      {/* Pre-fill Button Row (Phase 81 — CHKIN-05 / CHKIN-06).
          - CHKIN-05 button: "Import from Google Calendar" — visible when gcalConnected.
          - CHKIN-06 button: "Use my saved availability" — always rendered; disabled
            with an explanatory hint when the user has no saved availability
            overlapping this week (a hidden button read as a bug — it should
            instead advertise that saving a schedule unlocks the shortcut). */}
      <div className="bg-surface-elevated border border-line rounded-card p-edge-page space-y-2">
        {/* DECISION Phase 88.6.1-26 (Req 8, D-22): an always-mounted, initially EMPTY, sr-only-for-
            life polite region that speaks the outcome sentence already on screen (no new words) —
            chosen OVER the visible-when-set D-22 shape on the visible line (as the card's LAST
            child an sr-only region leaves the previous sibling's 8px bottom margin as an idle gap,
            a look change: ST-2's last-child caveat) and OVER `aria-hidden` on the visible line to
            avoid the double reading (a sighted VoiceOver user would not find what they see; the
            availability page's own heading + region pair is the precedent). FIRST child so it is
            never the stack's last child. Not a D-22 site (sr-only for life). Moving it, or making
            it conditional, is a decision, not a cleanup. */}
        <StatusRegion politeness="polite" className="sr-only" data-testid="prefill-status" message={prefillStatusText} />
        <p className="text-sm font-bold text-content-primary">Start with:</p>
        <div className="flex flex-col sm:flex-row gap-2">
          {/* DECISION Phase 88.9-45 (rule 1, raw buttons): the Spinner primitive and the same sr-only
              suffix span Button renders are composed here by hand, chosen OVER converting these raw
              buttons to Button (the unlayered .btn rules would repaint their shipped outline-card
              classes). One spinner, one suffix shape.
              AMENDED Phase 88.9-56 (R-C3b reach): the spinner is the delayed, held element mounted beside
              each label OUTSIDE its guard (it appears after 200 ms and keeps 500 ms); the guard keeps only
              the sr-only suffix, which stays immediate.
              AMENDED Phase 89.6-47 (S4w, owner 2026-11-23: S4-c): still raw buttons; while each spinner shows its
              button holds its resting size, the words transparent and the spinner centred, with plan 36's held
              classes and timing. */}
          {gcalConnected && (
            <BusyHold busy={prefillSource === 'gcal'}>
            {(held) => (
            <button
              type="button"
              onClick={handleImportGcal}
              disabled={isUnavailable || prefillSource === 'saved'}
              aria-disabled={prefillSource === 'gcal' ? 'true' : undefined}
              className={`flex-1 min-h-11 px-4 py-2 rounded-btn bg-surface-card border border-line text-content-secondary hover:border-line-strong active:opacity-75 transition-colors disabled:opacity-50 focus:outline-hidden focus-visible:focus-ring${held ? ` ${BUSY_HELD_CLASSES}` : ''}`}
            >
              <span>Import from Google Calendar</span>
              {held ? <Spinner className={BUSY_SPINNER_CLASSES} /> : null}
              {prefillSource === 'gcal' && <span className="sr-only">, importing</span>}
            </button>
            )}
            </BusyHold>
          )}
          <BusyHold busy={prefillSource === 'saved'}>
          {(held) => (
          <button
            type="button"
            onClick={handleUseSaved}
            disabled={!hasSavedAvailability || isUnavailable || prefillSource === 'gcal'}
            aria-disabled={prefillSource === 'saved' ? 'true' : undefined}
            title={!hasSavedAvailability ? 'No saved availability for these dates' : undefined}
            className={`flex-1 min-h-11 px-4 py-2 rounded-btn bg-surface-card border border-line text-content-secondary hover:border-line-strong active:opacity-75 transition-colors disabled:opacity-50 disabled:cursor-not-allowed disabled:hover:border-line focus:outline-hidden focus-visible:focus-ring${held ? ` ${BUSY_HELD_CLASSES}` : ''}`}
          >
            <span>Use my saved availability</span>
            {held ? <Spinner className={BUSY_SPINNER_CLASSES} /> : null}
            {prefillSource === 'saved' && <span className="sr-only">, loading</span>}
          </button>
          )}
          </BusyHold>
        </div>
        {!hasSavedAvailability && (
          <p className="text-sm text-content-muted">
            No saved availability for these dates — add a weekly schedule in your profile settings to use this shortcut.
          </p>
        )}
        {/* DECISION Phase 88.6-25 (R1 / D-31 / T-88.6-66): the upstream string is GONE from this
            sentence, chosen OVER interpolating `prefillStatus.error` (which was `err.message`)
            after the colon. That message is RAW BACKEND TEXT — `lib/api.ts` `prefillFromGcal: async` and `prefillFromSaved: async` both
            do `const err = await res.json(); throw new Error(err.error || …)` (AMENDED Phase
            88.6.1-26, cite sweep: since plan 88.6.1-23 that throw is built through `capErrorText`,
            redacted and then capped; the upstream text still never renders here) — and this component
            renders on `app/availability-form/[token]/page.js`, the ANONYMOUS magic-link page, so
            the old form showed upstream text to a visitor with no session. Restoring "the detail"
            as a helpfulness improvement would reopen that disclosure. The `api.ts` side — throwing
            a real `ApiError` through `mapErrorToCode` so the register could name the actual
            outcome — is strictly better copy AND closes it at source, but `api.ts` is plan
            88.6-42's (wave 8) and Phase 93's; it is a NAMED follow-up, not a substitute.

            AND THE SECOND HALF, which is the one a tidy-up will take: `failed: true` is
            LOAD-BEARING. It is the only thing telling a FAILED prefill apart from a SUCCESSFUL one
            that found nothing, and the success path never sets it. `count: 0` CANNOT serve as the
            signal — the backend filters `source:'default'`, so a user with zero saved patterns
            legitimately resolves with zero (see the comment on `performSavedPrefill` above). A
            catch that wrote only `{ source, count: 0 }` would be byte-identical to an empty
            success and would tell an anonymous visitor "No saved availability matches this week"
            when the app does not know — the same empty-vs-failed defect registered as T-88.6-79 on
            `EventCalendar.js`. Deleting this flag, or re-keying the branch on the presence of a
            message, is a decision, not a cleanup. Both states are pinned for both arms in
            `AvailabilityForm.test.tsx`. */}
        {prefillStatus && (
          <p className="text-sm text-content-secondary transition-opacity">
            {prefillStatusText}
          </p>
        )}
      </div>

      {/* Unavailable Toggle Section */}
      <div className="bg-surface-elevated border border-line rounded-card p-edge-page">
        {/* DECISION Phase 88.6-59 (review MEDLOW-26, WCAG 4.1.2): `role="checkbox"` +
            `aria-checked` on the toggle, chosen OVER `aria-pressed` — the same idiom and the same
            reasoning as the Bring-a-game rows (DECISION Phase 88.6-44, `BringGamePicker.js`
            `role="checkbox"`): the visual IS a checkbox and the on/off state lived ONLY in the class
            ternary and the glyph, so a screen reader heard the same "button" on or off.
            `aria-pressed` ("toggle button, pressed") is the house idiom for ARMING a two-tap
            action, a different interaction. The native <button> stays underneath for Enter/Space
            and focus; the NAME is still the visible text. Going back to a bare button is a
            decision, not a cleanup. */}
        <button
          type="button"
          role="checkbox"
          aria-checked={isUnavailable}
          onClick={handleUnavailableToggle}
          className={`
            w-full flex items-center justify-center gap-3 px-4 py-3 rounded-btn
            active:opacity-75 transition-colors duration-200
            focus:outline-hidden focus-visible:focus-ring
            ${isUnavailable
              ? 'bg-status-error-subtle border-2 border-status-error text-content-status-error'
              : 'bg-surface-card border-2 border-line text-content-secondary hover:border-line-strong'
            }
          `}
        >
          <span className={`w-5 h-5 flex items-center justify-center rounded-sm border-2 ${
            isUnavailable ? 'bg-status-error border-status-error' : 'border-line-strong'
          }`}>
            {isUnavailable && (
              <svg className="w-3 h-3 text-white" fill="currentColor" viewBox="0 0 20 20" aria-hidden="true" focusable="false">
                <path fillRule="evenodd" d="M16.707 5.293a1 1 0 010 1.414l-8 8a1 1 0 01-1.414 0l-4-4a1 1 0 011.414-1.414L8 12.586l7.293-7.293a1 1 0 011.414 0z" clipRule="evenodd" />
              </svg>
            )}
          </span>
          <span>I&apos;m unavailable this week</span>
        </button>
        {isUnavailable && (
          <p className="mt-2 text-sm text-content-secondary text-center">
            The organizer will be notified that you cannot attend this week.
          </p>
        )}
      </div>

      {/* Grid Section */}
      <div className={`transition-opacity duration-200 ${isUnavailable ? 'opacity-50' : ''}`}>
        <Controller
          name="time_slots"
          control={control}
          render={({ field }) => (
            <AvailabilityGrid
              value={field.value}
              onChange={field.onChange}
              timezone={timezone}
              disabled={isUnavailable}
              weekStartDate={weekStartDate}
            />
          )}
        />
      </div>

      {/* Validation Error Display */}
      {/* DECISION Phase 88.6.1-26 (D-42, time-slot alert): a conditional `role="alert"` paragraph
          keyed on react-hook-form's `submitCount` — this box had no role, so the page's one
          validation failure was announced by nothing. AT-4: R1 a plain paragraph; R2 the page, no
          dialog; R3 the key re-inserts the node on every failed submit (react-hook-form keeps the
          error object, so without the key an identical second failure would be silent); R4
          nothing takes focus (the grid's Controller attaches no ref, so `_focusError()` finds no
          target); R5 absent at first render. Dropping the role or the key is a decision. */}
      {errors.time_slots && (
        <div className="bg-status-error-subtle border border-status-error rounded-btn p-3">
          <p key={submitCount} role="alert" className="text-sm text-content-status-error">
            {errors.time_slots.message}
          </p>
        </div>
      )}

      {/* Submission Error Display (inline submit-error UI) */}
      {/* DECISION Phase 88.6.1-26 (D-42, ST-1 #6): the conditional alert below STAYS (an alert
          inserted with its text is announced; D-23's always-mounted region is not adopted). R1 a
          plain paragraph in a plain box; R2 the page, no dialog; R3 `setSubmitError(null)` at the
          start of every accepted submit, with the request round trip between clear and set; R4
          nothing moves focus on failure (the CTA keeps it, 88.6-42); R5 absent at first render.
          Recorded, not changed here: a server failure followed by an invalid resubmit can leave
          this alert beside the time-slot alert (two different outcomes; `onSubmit` never runs on
          invalid values). [AMENDED Phase 88.6.1-39 (carry-in): CLOSED — every submit attempt
          now clears this line before validation (`handleFormSubmit`, see DECISION Phase
          88.6.1-39 there), so it never stands beside a newer time-slot alert.] */}
      {submitError && (
        <div className="bg-status-error-subtle border border-status-error rounded-btn p-3">
          <p role="alert" className="text-sm text-content-status-error">
            {submitError}
          </p>
        </div>
      )}

      {/* Submit Button */}
      <div className="pt-4 border-t border-line">
        {/* DECISION Phase 87.8 (D-13/D-14/AF-2): SPEC R4 re-census names this the availability-grid surface's primary CTA (~37px today: the `py-3` here is DEAD — unlayered `.btn` padding beats layered utilities). Per-CTA `min-h-11` (44px) chosen OVER a global `.btn` min-height floor (rejected — would distort ~15 compact/icon `.btn` sites, AF-2); 44px OVER Material's 48dp (declined, D-14). Global `.btn` sizing is Phase 88's (DEF-1). No `min-w-11`: `w-full`.  ——— AMENDED Phase 88-28 (D-36), original reasoning above KEPT AS HISTORY: the global-floor question this marker parks with Phase 88 (DEF-1) IS NOW ANSWERED, and the answer is a SPLIT, not a yes or a no. TAKEN: a PHONE-ONLY floor — unlayered `.btn { min-height: 2.75rem }` inside `@media (width < 48rem)` in globals.css, with an unlayered `.btn-compact` opt-out authored AFTER it (so it wins) and applied to the two `w-8 h-8` steppers in `BrowseMoreModal.js`. That opt-out is precisely what the "would distort ~15 compact/icon sites" objection above bought: the objection was correct, and it shaped the fix rather than blocking it. STILL REJECTED: the ALL-VIEWPORT floor, for that same reason. CONSEQUENCE, and the reason this line must not be tidied away: desktop `.btn` still renders ~37px and will until the Button-primitive migration reaches it (residual census, plan 88-31). So this per-CTA `min-h-11` is NOT made redundant by the global rule — below `md` the two agree, at `md`+ this is the ONLY thing holding the CTA at 44px. Deleting it because "there is a floor now" would silently shrink this control on desktop. That is a decision, not a cleanup.  ——— AMENDED Phase 88.6 (D-09), original reasoning above KEPT AS HISTORY: the desktop half is now ANSWERED, and again by a split. TAKEN: `min-h-11` on the `Button` primitive's cva base (`src/components/ui/Button.tsx`), which reaches every viewport width. STILL REJECTED: the ALL-VIEWPORT floor on the `.btn` CLASS — `globals.css`'s `@media (width < 48rem)` rule is unwidened (src/app/globals.css ("or promoting the floor to all"), reasoning at src/app/globals.css ("DECISION Phase 88-01 (D-36, UI-SPEC")), because square-by-design controls wear `.btn` and a class-level floor would deform them. That is why both halves of this marker are still literally true: the rejection is about a rule on the CLASS; the new floor is on the PRIMITIVE, which only opted-in elements get. CONSEQUENCE: this per-CTA `min-h-11` becomes redundant ONLY once this element is a `<Button>`. Until this file's own migration sweep lands, deleting it still shrinks this control on desktop. When the sweep does land, dropping it is correct and is part of that commit — not a separate cleanup, and not something to do from here. ——— AMENDED Phase 88.9-52 (R4 C2, owner 2026-11-18), everything above KEPT AS HISTORY: the `.btn-compact` opt-out this marker names is RETIRED (src/app/globals.css ("the stepper opt-out is RETIRED")). Its only two wearers, the BrowseMoreModal player-count steppers, are 44x44 squares now, chosen OVER keeping them at 32x32 (REJECTED: two small targets 4px apart; this marker family only ever weighed a 32x44 lozenge, never a 44 square). NOTHING about THIS control changes: the phone floor on `.btn` stands, the all-viewport floor on the `.btn` class stays rejected as recorded (its "would distort compact sites" reason no longer has a subject, and re-asking it is a decision nobody has made), and this control keeps the height it had. */}
        {/* DECISION Phase 88.6-42 (D-8, owner-authorized 2026-09-16): this CTA now carries
            `aria-disabled` + the synchronous latch above, converging on the shape plans
            88.6-17 through -24 shipped — chosen OVER the native `disabled` attribute it
            carried through plan 25. A natively-disabled button leaves the tab order the
            INSTANT it disables, dropping a keyboard user to <body> mid-submit; `aria-disabled`
            keeps focus where the person put it and announces the state.

            THE BLOCKER PLAN 25 ROUTED IS CLEARED FIRST, and that ordering is the whole point:
            `tokenContrast.test.ts` test 53(b2) flags any bare `opacity-<n>` UTILITY within 400
            characters after an `aria-disabled=` attribute, and this button's spinner arcs were
            the only bare opacity utilities left in `src/`. They are now SVG `opacity`
            PRESENTATION ATTRIBUTES (see the svg below), which is the correct spelling for an
            SVG arc anyway — so the gate's subject is gone rather than its rule bent. Plan 25
            was right to keep native `disabled` rather than work around the gate; this plan is
            what owns the re-spell.

            The REFUSAL is the latch, not the attribute: `aria-disabled` is advisory, so a
            second click still enters `onSubmit`, where `submitInFlightRef` returns on the
            first line and releases in `finally`. Removing either half is a decision.
            AMENDED Phase 88.6.1-26 (W001 / R3-M19): the refusal now happens one step earlier, in
            `useAppForm`'s `handleAppSubmit`, which refuses a second submit before react-hook-form
            runs — so a second click no longer enters `onSubmit`, and `isSubmitting` holds the
            `Submitting...` label and `aria-disabled` until the first submit settles.
            `submitInFlightRef` stays as a second, local line.
            AMENDED Phase 88.9-45 (owner pick O16a, 88.9-PICKS-B9.json, 2026-11-07): isSubmitting now holds
            the resting label + the house spinner + aria-disabled, chosen OVER the Submitting swap and the
            white SVG arc (#164's "fine" was for the in-flight cue, which the house spinner keeps). */}
        <Button
          type="submit"
          aria-disabled={isSubmitting}
          busy={isSubmitting}
          busySuffix=", submitting"
          className="w-full"
        >
          {isUpdate ? 'Update Availability' : 'Submit Availability'}
        </Button>
      </div>
    </form>
    {/* Deliberately a SIBLING of the <form>, not a child. A portalled dialog
        still bubbles its events through the React tree, so mounting it inside
        the form puts its controls one stray `type` attribute away from
        submitting the availability response. `statusNode` is mounted always and
        unconditionally (useConfirmAction's contract) — silent on the dialog
        tier, still there so a retier stays a one-word edit. */}
    <ConfirmDialog {...replaceGate.dialogProps} />
    {replaceGate.statusNode}
    </>
  );
}

// Named export for flexibility
export { AvailabilityForm };
