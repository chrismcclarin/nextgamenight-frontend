'use client';
import { useState, useEffect, useCallback, useId, useRef } from 'react';
import { rsvpAPI } from '../../lib/api';
import ClickableMemberName from './ClickableMemberName';
// Phase 88.5 (SPEC Req 4 / D-07): the status copy/treatment map lifted out of this
// component body so the home hero card reads the SAME object. Its 87.7 D-18 marker
// travelled with it.
import { statusConfig } from './rsvpStatusConfig';
import { Textarea } from '../../components/ui/Input';
import { Button, BUSY_HELD_CLASSES, BUSY_SPINNER_CLASSES } from '../../components/ui/Button';
import { BusyHold } from '../../components/ui/BusyHold';
import { Spinner } from '../../components/ui/Spinner';
import { Icon } from '../../components/ui/Icon';
import { StatusRegion } from '../../components/ui/StatusRegion';
import { Heading } from '../../components/ui/Heading';
import { formatDateTime } from '../../lib/datetime';
import { collapseBlankLines } from '../../lib/collapseBlankLines';
import { useTimezone } from './TimezoneProvider';
import { logger, errCtx } from '@/lib/logger';

/* The ratified note-save success string (UI-SPEC §6.3, owner ruling 2026-09-16, the same
   sitting that ratified the hero's "Response saved"). Declared ONCE here for the same
   reason `NextGameNightCard.tsx:94` (`RSVP_SUCCESS_MESSAGE`) declares its own: the clear-then-set rule below only
   works against a FIXED string, and a second spelling of it is the duplication this phase
   exists to remove. Authoring a different string here is copy authorship, not a cleanup. */
const NOTE_SAVED_MESSAGE = 'Note saved';
// Copy row R2-43 E2f2 (UI-SPEC round-2 copy table, owner pick 2026-11-06), the visible line AND its
// live region, declared once; straight apostrophe (D-32 R8). The RSVP status failure keeps its own
// sentence (copy row: RSVP note only).
const NOTE_FAILURE_MESSAGE = "Couldn't save. Try again.";

// Copy row E11 (88.6.1-COPY-TABLE.html, a Heard row; owner-ratified), declared once here (D-30).
// The straight apostrophe is deliberate (D-32 R8): the table's typographic one is normalised.
const NOTE_LIMIT_MESSAGE = "You've reached the 500-character limit.";
// The E11 region's test address, after `PAGE_STATUS_TESTID` in `availability-form/[token]/page.js`:
// a single-element status query cannot address one of this card's three polite regions.
const NOTE_LIMIT_STATUS_TESTID = 'rsvp-note-limit-status';

/**
 * RsvpSection - RSVP interface for a single event
 * Shows status buttons, note field, count banner, and grouped respondent list
 *
 * @param {object} self - The resolved self-identity row from useSelfIdentity
 *   ({ id: <Users.id UUID>, ... }). Own-RSVP resolution keys on `self.id` vs the
 *   nested `rsvp.User.id` UUID (Phase 87.3-04, D-04) — never the flat `user_id`
 *   (a sub through the PR-C window). Undefined while identity is still resolving.
 */
export default function RsvpSection({ eventId, self, eventDate, onRsvpChange }) {
  const [rsvps, setRsvps] = useState([]);
  const [summary, setSummary] = useState({ yes: 0, maybe: 0, no: 0 });
  const [userRsvp, setUserRsvp] = useState(null);
  const [selectedStatus, setSelectedStatus] = useState(null);
  const [note, setNote] = useState('');
  const [submitting, setSubmitting] = useState(null);
  const [savingNote, setSavingNote] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [noteSaved, setNoteSaved] = useState('');
  const [noteLimitMessage, setNoteLimitMessage] = useState('');

  const isPastEvent = eventDate ? new Date(eventDate) < new Date() : false;

  /* DECISION Phase 88.6-29 (W43): the note field's ids come from `useId`, chosen OVER the
     fixed `id="rsvp-note"` the deferred register entry suggested. gameDetail renders one
     `RsvpSection` PER interactive upcoming-event card (in `gameDetail/page.js`, the
     `RsvpSection` element under `{interactive && (`), so a fixed
     id would mint duplicate ids on the multi-event arm and `htmlFor` would resolve to whichever
     control the browser saw first — silently mislabelling every card after the first. This is
     the same call `ParticipantRow.js:7-12`'s DECISION Phase 88-21 marker records for the same
     reason. Re-deriving these from a constant is a decision, not a cleanup. */
  const fieldId = useId();
  const noteId = `${fieldId}-note`;
  const noteCounterId = `${fieldId}-note-count`;

  /* The in-flight re-entry latches. `submitting` / `savingNote` are STATE, so two taps inside
     one React batch both read the pre-update value and both fire. The pressed control keeps
     `aria-disabled` rather than the native attribute (see the marker on the trio below), and an
     `aria-disabled` control refuses nothing by itself — the refusal is these refs, read
     SYNCHRONOUSLY on the handler's first line and released in `finally`. Both halves land or
     neither — `NextGameNightCard.tsx:479-488` (`DECISION Phase 88.5 (SPEC Req 4 / UI-SPEC A-5,
     narrowed)`), and UI-SPEC D52 at `88.6-UI-SPEC.md:1045`, row A-31 (`| A-31 | D52 |`; the
     plan's inherited `:1008` cite has drifted; re-derived by opening the file). */
  const statusLatch = useRef(false);
  const saveNoteLatch = useRef(false);

  /* The group's accessible name, DERIVED from `eventDate` in the port's `RSVP for <when>` shape
     (`NextGameNightCard.tsx:464`, its `aria-label`). `formatDateTime` returns '' for a null/undefined/unparseable
     date (`src/lib/datetime.ts:287-296`), so the fallback below can never interpolate
     `undefined` or `Invalid Date` — the two shapes a naive template literal produces — and never
     reads the opaque `eventId` aloud.

     RECORDED REJECTED ALTERNATIVE: an explicit `label` prop passed from both call sites.
     Rejected on wave mechanics, not merit — `88.6-18-PLAN.md` is the same wave 7 and declares
     `gameDetail/page.js` as its first file, so the prop version puts two same-wave writers on
     one file for a label this derivation already delivers inside the one file this plan owns.

     AMENDED Phase 88.6-57 (CR-301, 88.6-REVIEW.md, 2026-09-28): the derivation STAYS here (the
     reasoning above still holds); what the port dropped was the ZONE argument, so the name
     spoke the BROWSER zone while the page (`gameDetail/page.js` via `useTimezone()`) shows the
     PROFILE zone — a traveller heard a different time than the card displays. The zone is
     restored from `useTimezone()`, matching the `NextGameNightCard` twin; with no provider
     mounted it is `null` and `formatDateTime` falls back to the browser zone as before.
     Dropping the argument again is a regression, not a simplification. */
  const { timezone } = useTimezone();
  const whenLabel = formatDateTime(eventDate, timezone);
  const groupLabel = whenLabel ? `RSVP for ${whenLabel}` : 'RSVP for this event';

  // An unsaved, user-typed note draft. While true, NO fetch re-sync may repaint the
  // textarea — a status tap or identity resolution must never erase typed-but-unsaved
  // text (adversarial review 2026-09-01 round 2, HIGH: the status-only tap otherwise
  // REPLACES the draft with the server's old note). A ref, not state: fetchRsvps is a
  // useCallback([eventId, self?.id]) and a state read inside it would be a stale
  // closure (the remedy-skeptic's exact objection to the comparison variant).
  //
  // ADDENDUM Phase 88.6-29 (W60) — the sentences above are UNCHANGED and still correct; this is
  // appended, not a rewrite. The flag was cleared UNCONDITIONALLY in `handleSaveNote`, after the
  // submit await but BEFORE the follow-up `fetchRsvps`, so a keystroke typed during that round
  // trip lost its dirty flag and the two gated re-syncs below — which are correct, and are what
  // protects the status-tap path — repainted the server's value over it. It is now cleared only
  // when the draft is UNCHANGED since submit, compared against `noteDraft` below.
  // REJECTED, and for the reason this very marker already gives: capturing the value at request
  // time and comparing it to `note` on response. `fetchRsvps` is a `useCallback([eventId,
  // self?.id])`, so a state read inside a post-await comparison is a stale closure.
  // REJECTED (register option (a)): disabling the Textarea while `savingNote`. A natively
  // disabled control drops focus to `<body>` — the exact defect W44 fixes eight lines away in
  // this same plan, so shipping both would be the plan arguing with itself.
  // REJECTED: a debounce. It narrows the window without closing it, and the window is what the
  // test asserts.
  const noteDirty = useRef(false);
  // The live draft, as a REF. It is what the post-await comparison reads, precisely so that
  // comparison is never a closure read.
  const noteDraft = useRef('');

  /* THE PHASE'S ONE STALENESS IDIOM (W61), the same cancelled-generation guard shipped at
     `NextGameNightCard.tsx:231`/`:236`/`:241`/`:248-250` (`let cancelled`) and adopted by plan
     88.6-32's `ResponseDashboard.js` (its `inFlightGenerationRef` paragraph). It covers FOUR checkpoints: the success application, the catch,
     the finally, AND unmount.

     THE COUNTER IS COMPONENT-SCOPE, AND THE PORT IS DELIBERATELY NOT LITERAL — this is the part
     that is easy to get silently wrong. `NextGameNightCard`'s `let cancelled` lives INSIDE the
     effect that owns its promise, because that is the only place it calls from. Here
     `fetchRsvps` is a `useCallback` invoked from THREE places that know nothing about each
     other: the mount effect, `handleStatusClick`'s await and `handleSaveNote`'s. A literal
     effect-local copy would guard ONE of the three and leave the two handler fetches unguarded,
     silently, with nothing to show for it.

     RECORDED REJECTED ALTERNATIVE: a component-scope BOOLEAN that the effect cleanup sets true
     and nothing ever resets. It freezes the skeleton — `self?.id` resolving post-mount changes
     the callback identity and fires that cleanup, so the very next fetch would be discarded and
     `loading` would never clear. A monotonic counter has no such state.

     RECORDED REJECTED ALTERNATIVE: `AbortController`. It cancels the TRANSPORT, and what is
     wrong here is a LATE response writing over a newer one — the guard has to hold for a request
     that has already resolved. It is also inert under test (`rsvpAPI` is `vi.fn()`-mocked in
     every suite covering this component), would force signature widenings on `getEventRsvps`
     (`api.ts`, `getEventRsvps:`) and, via plan 30, `getDeletionBlockers`, and `apiFetch` rethrows aborts raw
     and logs twice per abort. No shipped component uses it. */
  const generationRef = useRef(0);

  // The same skeptic's second objection, closed: gameDetail's single-event mount keys
  // this component by refresh counter, NOT event id, so ?event_id=A -> B re-renders
  // the SAME instance. A draft belongs to the event it was typed under — reset the
  // protection on event switch so event B's saved note can sync in.
  useEffect(() => {
    noteDirty.current = false;
    /* Phase 88.6-29: the SAME instance switching events must not carry the previous event's
       outcome. A stale CONFIRMATION is the more urgent of the two — it claims a save the user
       never made for the event now on screen, where a stale error only mis-attributes a
       failure (the reasoning `NextGameNightCard.tsx:220-225`, `EXTENDED Phase 88.6-28
       continuation`, records for the hero flip).
       Neither clear may be removed without removing the other's reason with it. Phase 88.6.1-38
       (AC-25): a limit reached on the previous event's draft must not stand on the new event's,
       so the E11 region is cleared here too. */
    setError(null);
    setNoteSaved('');
    setNoteLimitMessage('');
  }, [eventId]);

  const fetchRsvps = useCallback(async () => {
    if (!eventId) return;
    // Captured PER ISSUE. Every checkpoint below compares this against the live counter, so a
    // superseded call is silent whether it resolves, rejects or merely finishes.
    const generation = generationRef.current;
    try {
      setError(null);
      const data = await rsvpAPI.getEventRsvps(eventId);
      if (generation !== generationRef.current) return;
      setRsvps(data.rsvps || []);
      setSummary(data.summary || { yes: 0, maybe: 0, no: 0 });

      // Phase 87.3-04: own-RSVP resolution keys on the nested User.id UUID vs
      // the resolved self UUID. Gated on identity resolution — while `self` is
      // unresolved, leave userRsvp untouched (loading/indeterminate), NEVER clear
      // it to "not mine". `self?.id` is in the dep array so this re-runs on resolve.
      if (self?.id) {
        const mine = (data.rsvps || []).find(r => r.User?.id === self.id);
        if (mine) {
          setUserRsvp(mine);
          setSelectedStatus(mine.status);
          // Both note re-syncs are gated on the draft flag (`noteDirty` above): the
          // saved note may hydrate an untouched box, never overwrite typed text.
          if (!noteDirty.current) {
            noteDraft.current = mine.note || '';
            setNote(noteDraft.current);
            // AC-25: hydration is never typing, so it clears E11 and never sets it (the marker
            // on the E11 region below says why both halves matter).
            setNoteLimitMessage('');
          }
        } else {
          setUserRsvp(null);
          setSelectedStatus(null);
          if (!noteDirty.current) {
            noteDraft.current = '';
            setNote('');
            setNoteLimitMessage('');
          }
        }
      }
    } catch (err) {
      /* THE GENERATION GUARD IS CHECKED FIRST, ahead of the log and `setError` — this plan's
         ruled ordering, and a deliberate divergence from plan 32's `ResponseDashboard.js` (its
         `catch` and the latched `logger.error` there), which logs BEFORE its guard because AC-16 requires a Sentry EVENT on that path. This call
         is `logger.info`, a breadcrumb: a superseded read is not a diagnostic, and an unguarded
         one would spend a breadcrumb slot per supersession out of a buffer of 100. */
      if (generation !== generationRef.current) return;
      // AC-2 WIDENED (owner 2026-09-09), LEVEL AMENDED (owner 2026-09-13, D2): `logger.info` is
      // `Sentry.addBreadcrumb` (`src/lib/logger.ts:52-54`, `info(msg, ctx)`) — a BREADCRUMB, not an event, so this creates
      // no new Sentry event and no new Session Replay egress. `logger.error`/`logger.warn` are
      // both captures and are the RECORDED REJECTED alternatives. `errCtx` (never a hand-written
      // `{ name, message }` literal) carries T-84-01's name-and-message-only payload: no RSVP
      // roster, no note body, no attendee identity.
      logger.info('Error fetching RSVPs:', errCtx(err));
      setError('Could not load RSVPs');
    } finally {
      if (generation === generationRef.current) setLoading(false);
    }
  }, [eventId, self?.id]);

  useEffect(() => {
    fetchRsvps();
    /* W61's FOURTH checkpoint — the cleanup this effect did not have. It bumps the generation on
       UNMOUNT and on any `fetchRsvps` identity change, so no in-flight response can write state
       after teardown or after the component has moved on. This component unmounts as a matter of
       routine: both gameDetail mounts are keyed by `rsvpRefreshKey`, which every event edit
       increments. React 18 dropped the unmounted-setState warning, so without this the writes are
       silent rather than visible. */
    return () => {
      generationRef.current += 1;
    };
  }, [fetchRsvps]);

  const handleStatusClick = async (status) => {
    if (isPastEvent) return;
    // SYNCHRONOUS re-entry refusal — the half that makes `aria-disabled` safe on the pressed
    // button. The `submitting` read below is kept as the state-level guard it already was.
    if (statusLatch.current || submitting) return;
    statusLatch.current = true;
    setSubmitting(status);
    // CLEAR-AT-START, BOTH REGIONS: a live region announces CHANGES, and success and error must
    // never stand together claiming contradictory outcomes of one surface.
    setError(null);
    setNoteSaved('');
    try {
      // DECISION Phase 88.5 (adversarial code review 2026-09-01, owner ruling a): a
      // status tap is STATUS-ONLY — no third `note` argument — chosen OVER the previous
      // `note || null` forwarding. Forwarding wiped a saved note whenever local `note`
      // state was stale-empty (identity unresolved when fetchRsvps landed, or a failed
      // fetch): `note || null` turned '' into an explicit clear. With the key absent,
      // POST /rsvp preserves the saved note (routes/rsvp.js, hoisted `noteUpdate`).
      // Accepted delta, taken knowingly: a status tap no longer saves an unsaved
      // textarea draft as a side effect — `handleSaveNote` below is the SOLE note
      // writer (still `note || null`, so clearing the textarea still clears the note).
      // The draft SURVIVES the tap in the box (`noteDirty` gates every re-sync);
      // "not saved" must never degrade to "erased" (round-2 HIGH, 2026-09-01).
      // Re-adding the third argument is a decision, not a cleanup.
      const result = await rsvpAPI.submitRsvp(eventId, status);
      setUserRsvp(result);
      setSelectedStatus(status);
      // Deliberately NO setNote from the response here: under the status-only tap the
      // echoed note is the server's OLD saved note, and painting it would erase a
      // typed-but-unsaved draft (round-2 HIGH). The gated fetchRsvps below re-syncs
      // an untouched box; a dirty draft survives.
      await fetchRsvps();
      if (onRsvpChange) onRsvpChange(status);
    } catch (err) {
      logger.info('Error submitting RSVP:', errCtx(err));
      setError('Could not save your response. Please try again.');
    } finally {
      statusLatch.current = false;
      setSubmitting(null);
    }
  };

  const handleSaveNote = async () => {
    if (!selectedStatus) return;
    // Same synchronous latch as the status trio: this control is `aria-disabled` in flight, so
    // the refusal has to live here.
    if (saveNoteLatch.current || savingNote) return;
    saveNoteLatch.current = true;
    setSavingNote(true);
    setError(null);
    setNoteSaved('');
    // W60: the value that actually LEFT, captured before the await.
    const submitted = note;
    try {
      await rsvpAPI.submitRsvp(eventId, selectedStatus, submitted || null);
      /* W60, the whole fix: clear the draft flag ONLY when the box still holds what was sent.
         `noteDraft` is a REF, so this reads the LIVE value rather than a closure — a keystroke
         typed during the round trip leaves the flag standing and the re-sync below cannot
         repaint over it. */
      if (noteDraft.current === submitted) {
        noteDirty.current = false;
      }
      await fetchRsvps();
      setNoteSaved(NOTE_SAVED_MESSAGE);
    } catch (err) {
      logger.info('Error saving note:', errCtx(err));
      setError(NOTE_FAILURE_MESSAGE);
    } finally {
      saveNoteLatch.current = false;
      setSavingNote(false);
    }
  };

  // E2a / E2f2: the counter-row slot and the assertive region's sr-only arm read this one flag, so
  // the visible line and the heard region cannot disagree about which failure is showing.
  const noteFailed = error === NOTE_FAILURE_MESSAGE;

  const grouped = {
    yes: rsvps.filter(r => r.status === 'yes'),
    maybe: rsvps.filter(r => r.status === 'maybe'),
    no: rsvps.filter(r => r.status === 'no'),
  };

  if (loading) {
    return (
      <div className="mt-4 p-edge-page bg-surface-elevated rounded-card">
        <p className="text-sm text-content-muted">Loading RSVPs...</p>
      </div>
    );
  }

  const totalResponses = summary.yes + summary.maybe + summary.no;

  return (
    <div className="mt-4 border border-line rounded-card overflow-hidden">
      {/* Header — Phase 65-03 EVT-06: relabel for past events so the
          read-only summary clearly reads as historical rather than
          looking like a broken/empty RSVP card. Card itself remains
          visible (count banner + grouped list below render
          unconditionally). */}
      <div className="bg-surface-elevated px-4 py-3 border-b border-line">
        {/* D-03 / W36 / UI-SPEC §4.4: the LEVEL is preserved (P4) and the SIZE is stated
            explicitly even though level 3 would derive `heading` — §4.4 requires the call site to
            record the choice. `label` (14) is what the table rules for `h3 @ 14`, which names
            this very site: the rung does NOT move, only the weight does, and the 700 comes from
            the primitive's `font-bold` base rather than a stated utility, so `font-semibold` is
            deleted rather than promoted. The colour rides on `className`.

            The `(closed)` qualifier below STAYS at Caption 12 / 400, and that is a call rather
            than an oversight: it is a parenthetical status qualifier riding INSIDE the heading,
            and folding it to 14 would render it at the same size as the heading it qualifies,
            destroying the only hierarchy the pair has. */}
        <Heading level={3} size="label" className="text-content-primary">
          {isPastEvent ? (
            <>
              Who came
              <span className="ml-2 text-xs font-normal text-content-muted">(closed)</span>
            </>
          ) : (
            'RSVP'
          )}
        </Heading>
      </div>

      <div className="@container/rsvp p-4 space-y-4">
        {/* User status label */}
        {!isPastEvent && (
          <div>
            {selectedStatus ? (
              <p className={`text-sm ${statusConfig[selectedStatus].textColor}`}>
                {statusConfig[selectedStatus].label}
              </p>
            ) : (
              <p className="text-sm text-content-muted">RSVP to this event</p>
            )}
          </div>
        )}

        {/* Button group */}
        {!isPastEvent && (
          /* W44, ported from the shipped sibling (`NextGameNightCard.tsx:458-466`, its
             `role="group"` toggle): `role="group"`
             plus a label naming the EVENT is what distinguishes this trio from any other control
             pair on a page that renders several of them — gameDetail's multi-event arm mounts one
             `RsvpSection` per interactive card.
             DECISION Phase 89.6-19 (rsvp-trio): the three buttons stack in a column when three whole buttons do not fit the section (a rem container query, so normal text is unchanged), chosen OVER a held smaller padding (GR: nothing squeezed; a control's padding is not an edge) and OVER wrapping two-and-one (a split segmented control). Measured: three whole buttons need 10.19rem (10.31rem with the selected 2px border), so the column starts below 11rem. The column keeps the owner UAT corner rule of the W44 marker below on the column's own corners, and a selected button keeps its whole 2px border. Changing this is a decision, not a cleanup. */
          <div
            role="group"
            aria-label={groupLabel}
            className="flex @max-[11rem]/rsvp:flex-col rounded-card border border-line overflow-hidden"
          >
            {['yes', 'maybe', 'no'].map((status, idx) => {
              const isActive = selectedStatus === status;
              const isLoading = submitting === status;
              const otherInFlight = !!submitting && !isLoading;
              const config = statusConfig[status];
              return (
                /* DECISION Phase 88.6-29 (W44, D-07/D-08 · UI-SPEC A-5): the trio STAYS a bare
                   `<button>` — no `.btn`, no `<Button>` — and this is a CONSEQUENCE constraint,
                   not bookkeeping. `.btn` (the unlayered `.btn {` rule in `globals.css` — the
                   plan's inherited `:1955-1967` cite has drifted; re-derived by opening the file)
                   is unlayered and declares `border-radius: 8px`, `font-weight: 600` and
                   `font-size: 0.875rem`; plan 05
                   layers ONLY `border: none`. The radius would override
                   `first:rounded-l-[inherit] last:rounded-r-[inherit]` — which
                   `NextGameNightCard.tsx:494-498` (`owner UAT finding`) records as an owner UAT finding of 2026-09-01
                   (without it the overflow clip shaves the selected 2px border off at the corner
                   arcs) — and the weight/size would silently defeat this same plan's type sweep.
                   The shipped port keeps the identical markup on a bare `<button>` under its own
                   `DECISION Phase 88.5 (SPEC Req 4)` marker. Migrating the trio is a decision that
                   overrides a shipped DECISION marker AND an owner UAT fix at once; it is not a
                   consistency cleanup, and it must not be "tidied" later either.

                   THE SPLIT DISABLED TREATMENT, ported from `NextGameNightCard.tsx:479-488`
                   (`DECISION Phase 88.5 (SPEC Req 4 / UI-SPEC A-5, narrowed)`): the
                   PRESSED / in-flight button gets `aria-disabled` and NEVER the native attribute —
                   a natively-disabled element leaves the focus order, so in a real browser focus
                   drops to `<body>` mid-submit and a keyboard or switch user is stranded. The
                   re-tap it needs to refuse is refused in the HANDLER (`statusLatch`). Only the
                   OTHER two — which nobody is standing on — lose interactivity outright.

                   44px FLOOR: `min-h-11`, and it is not optional. It REPLACES the `py-2` half of
                   the shipped `px-3 py-2` pairing, which is exactly what
                   `NextGameNightCard.tsx:513-517`'s floor marker (`44px FLOOR`) names as the thing not to
                   restore: `text-sm` (20px line) plus 16px of vertical padding computes to about
                   36px and fails the touch floor (D-07 constraint i). Disclosed as UI-SPEC §1.2
                   row V-19 and MEASURED by the phone-lane arm in `e2e/touch-targets.spec.ts` —
                   the class pin in `RsvpSection.statusOnly.test.tsx` catches a source revert,
                   the phone arm catches a rendered breach, and neither substitutes for the
                   other (jsdom performs no layout).
                   AMENDED Phase 89.6-19 (rsvp-trio): the bare buttons and the inherited corners stand; the column arm repeats the corner rule top and bottom.
                   DECISION Phase 89.6-46 (ring-rsvp-1): G1 rounded-sm on the joined corners only, and only while that button
                   holds keyboard focus (first: the right pair, last: the left pair, the middle button all four; in the column
                   arm first: the bottom pair, last: the top pair, the outer corners kept on the inherited radius) OVER a
                   square inset ring and OVER a resting radius, which would notch the joints at rest; the outer corners stay
                   inherited so the card's clip never shaves the ring there — measured radius 0 and ring corner 0 on R05-event
                   in every census cell (owner pick O-1 B, 2026-11-22; rule 10). The same focus-only form as
                   src/app/components/NextGameNightCard.tsx ("DECISION Phase 89.6-46 (ring-hero-2)"). Changing this is a
                   decision, not a cleanup. */
                <BusyHold busy={isLoading} key={status}>
                {(held) => (
                <button
                  type="button"
                  aria-pressed={isActive}
                  aria-disabled={isLoading || undefined}
                  onClick={() => handleStatusClick(status)}
                  disabled={otherInFlight}
                  className={`flex-1 min-h-11 px-3 text-sm active:opacity-75 transition-colors first:rounded-l-[inherit] last:rounded-r-[inherit] focus:outline-hidden focus-visible:focus-ring-inset @max-[11rem]/rsvp:first:rounded-bl-none @max-[11rem]/rsvp:first:rounded-tr-[inherit] @max-[11rem]/rsvp:last:rounded-tr-none @max-[11rem]/rsvp:last:rounded-bl-[inherit]
                    first:focus-visible:rounded-r-sm last:focus-visible:rounded-l-sm not-first:not-last:focus-visible:rounded-sm @max-[11rem]/rsvp:first:focus-visible:rounded-b-sm @max-[11rem]/rsvp:first:focus-visible:rounded-tr-[inherit] @max-[11rem]/rsvp:last:focus-visible:rounded-t-sm @max-[11rem]/rsvp:last:focus-visible:rounded-bl-[inherit]
                    ${idx > 0 ? (isActive ? 'border-l border-line' : 'border-l border-line @max-[11rem]/rsvp:border-l-0 @max-[11rem]/rsvp:border-t') : ''}
                    ${isActive
                      ? `${config.activeBg} ${config.activeBorder} border-2 text-content-primary`
                      : `bg-surface-card ${config.hoverBg} text-content-secondary`
                    }
                    ${otherInFlight ? 'opacity-50 cursor-not-allowed' : ''}
                  ${held ? ` ${BUSY_HELD_CLASSES}` : ''}`}
                >
                  {/* DECISION Phase 88.9-56 (rule 1 + R-C3b reach, 2026-11-10): the in-flight RSVP button keeps its
                      visible status word beside the delayed spinner, chosen OVER the shipped spinner-only state (the
                      pre-47 hero shape) — with a 200 ms appear delay a spinner-only button would be EMPTY for that
                      window, and rule 1 (the label never changes while busy; Δ29, universal) already forbade the swap;
                      the heard name is unchanged; the trio stays mounted after the save, so its spinner finishes its
                      hold.
                      AMENDED Phase 89.6-47 (S4w, owner 2026-11-23: S4-c): the word still shows for the 200 ms appear window, so
                      the button is never empty; once the spinner shows the word turns transparent under it and the button
                      keeps its size. */}
                  <span>{config.buttonText}</span>
                  {/* AMENDED Phase 88.9-56 (R-C3b reach): the shipped spinner was swapped in PLACE of the status
                      word; the word now stays and the spinner sits beside it, so the button element — and
                      therefore DOM focus — still survives the submit. */}
                  {held ? <Spinner className={BUSY_SPINNER_CLASSES} /> : null}
                  {/* The button deliberately KEEPS focus in flight (`aria-disabled` above), so
                      it must keep an accessible NAME too — otherwise the control the user just
                      activated announces as nothing for the whole round trip (WCAG 4.1.2; the hero's
                      in-flight sr-only name, src/app/components/NextGameNightCard.tsx ("focused control announces as nothing for the whole round trip")).
                      The busy context is ADDITIONAL to the preserved status word, never a replacement for it: an
                      `aria-label` on the SPINNER is the natural wrong turn here and would leave the focused button
                      announcing as "loading" instead of "Going, saving". The word is visible now, so this
                      span carries only the suffix. */}
                  {isLoading ? <span className="sr-only">, saving</span> : null}
                </button>
                )}
                </BusyHold>
              );
            })}
          </div>
        )}

        {/* Note field */}
        {!isPastEvent && selectedStatus && (
          <div className="space-y-2">
            {/* DECISION Phase 88.6-29 (W43): the label is REAL and associated by `htmlFor`, and it
                is VISUALLY HIDDEN rather than visible — chosen OVER a visible label, which is the
                option this plan's own action text prefers.

                WHY, and "there is no room" is NOT the reason: at 375px this card is full width and
                a 14px label line fits with room to spare, so the layout claim does not carry the
                decision. Two other things do. (a) A visible label would print the string the
                PLACEHOLDER already renders — "Add a note (optional)" — twice, about ten pixels
                apart; that is the exact shape plan 28's W45(a) arm B was rejected for on the
                sibling surface. (b) A new visible line on the phone-primary RSVP card is a §1.2
                sanctioned-delta needing a V-row and an owner ruling, and this plan allocates V-19
                for the 44px floor only. The a11y defect the register entry filed — a placeholder
                is not a persistent accessible name — is fully closed either way.

                If the owner prefers the visible label, it is one class change here plus a V-row;
                surfaced as an owner item in `88.6-29-SUMMARY.md`. */}
            <label htmlFor={noteId} className="sr-only">
              Add a note (optional)
            </label>
            <Textarea
              id={noteId}
              name={noteId}
              /* `maxLength` moves the 500-character discard from the `onChange` gate below to the
                 UA and exposes the limit programmatically. The JS gate stays as the backstop for
                 programmatic value writes, which `maxLength` does not cover.
                 AMENDED Phase 88.6.1-38 (AC-25): reaching 500 is now ANNOUNCED, by the E11 region
                 beside the outcome pair (copy row E11), set from the keystroke that reaches the
                 cap. A further keystroke at the cap is still dropped by the UA with no change
                 event, so nothing new is announced — the user was told when they reached it. The
                 W43 register residual is closed by this plan. A note that LOADS at the cap (a
                 saved 500-character note) is told when the user enters the field: the counter
                 below is this field's description (`aria-describedby`, Phase 88.6-29), so they
                 hear 500/500 before any keystroke, the same thing a sighted user sees (owner
                 principle 2026-10-05; the accept an earlier revision proposed is withdrawn).
                 Each of these is a regression, not a cleanup: removing that `aria-describedby`
                 (it silences the loaded case); making the counter a live region (it would speak
                 on every keystroke); setting E11 from hydrated data (it would speak on page
                 load); removing the hydration clears in `fetchRsvps` (a save the server trimmed
                 below the cap would leave a stale E11, and the next reach would be silent). */
              maxLength={500}
              aria-describedby={noteCounterId}
              value={note}
              onChange={(e) => {
                if (e.target.value.length <= 500) {
                  // User-typed text = an unsaved draft; block fetch re-syncs from
                  // repainting the box until Save note lands (see `noteDirty`).
                  noteDirty.current = true;
                  // W60: the ref tracks the draft in lockstep with the state, and it is what
                  // `handleSaveNote`'s post-await comparison reads.
                  noteDraft.current = e.target.value;
                  setNote(e.target.value);
                  // AC-25 / E11: the user's own keystroke reaching 500 sets the limit message;
                  // anything below clears it, so a re-reach re-announces.
                  setNoteLimitMessage(e.target.value.length === 500 ? NOTE_LIMIT_MESSAGE : '');
                }
              }}
              placeholder="Add a note (optional)"
              rows={2}
              className="resize-none"
            />
            <div className="flex items-center justify-between">
              <span id={noteCounterId} className="text-xs text-content-muted">
                {note.length}/500
              </span>
              {/* DECISION Phase 88.9-35 (E2a + E2f2, owner picks, 88.9-PICKS-B4.json, 2026-11-06): the
                  note outcome is a visible NON-live span on the counter row between the count and
                  Save note — success a 16px check + Note saved in success ink, failure Couldn't
                  save. Try again. in error ink, ONE slot, ml-2 mr-auto — chosen OVER E2f1 (the
                  ratified sentence on its own line under the row; the content below dropped 36px)
                  and OVER E2f3 (a blank line reserved under the row on every phone, always). Save
                  note moves 0px. The live regions below still speak it (DECISION Phase 88.6.1-38
                  (D-22, W029)). 14px matches the size the outcome line shipped at (StatusRegion's
                  text-sm); min-w-0 lets an over-long line wrap inside the slot rather than push
                  Save note or clip. Changing this is a decision, not a cleanup. */}
              {noteFailed && (
                <span className="ml-2 mr-auto min-w-0 text-sm text-content-status-error">
                  {NOTE_FAILURE_MESSAGE}
                </span>
              )}
              {!noteFailed && noteSaved && (
                <span className="ml-2 mr-auto inline-flex min-w-0 items-center gap-1 text-sm text-content-status-success">
                  <Icon name="Check" size={16} className="shrink-0" />
                  <span>{NOTE_SAVED_MESSAGE}</span>
                </span>
              )}
              {/* DECISION Phase 88.6-29 (W44, extended to the SECOND gated control on this
                  surface): the Save-note button takes the SAME split as the status trio —
                  `aria-disabled` plus the synchronous `saveNoteLatch`, NEVER the native
                  `disabled` it carried. Fixing three buttons on one surface and leaving the
                  fourth would ship a third reading of ONE rule in one component. The split is
                  already ratified twice: `NextGameNightCard.tsx:479-488`'s
                  `DECISION Phase 88.5` marker for the trio, and D52 for the deletion modal's
                  Cancel (`88.6-UI-SPEC.md:1045`, row A-31 (`| A-31 | D52 |`) —`aria-disabled` plus a first-line handler
                  guard, "**not** the native `disabled` attribute … the recorded rejected
                  alternative").

                  THE BUSY STRING ADDS TO THE NAME, it does not replace it. The visible label
                  stays "Save note" at every moment and the in-flight name resolves to
                  "Save note, saving"; the shipped "Saving..." text swap is REJECTED because it
                  replaces the control's whole accessible name with a bare progress word. The
                  visible in-flight cue is not lost with it — the spinner beside the label is the
                  same cue the three buttons above already use, so this surface ships ONE reading
                  of the in-flight idiom rather than two.

                  `text-sm px-3 py-1` are DELETED, not carried: every size utility is DEAD on a
                  `.btn` element (`Button.tsx`'s own "No size utility of any kind" rule), so they
                  were never rendering anything. */}
              <Button
                variant="primary"
                busy={savingNote}
                aria-disabled={savingNote || undefined}
                onClick={handleSaveNote}
              >
                Save note
                {/* DECISION Phase 88.9-35 (Δ6, house Spinner): Save note keeps its own sr-only
                    , saving span beside the house Spinner, chosen OVER Button's busy prop —
                    busy's suffix is the pending Q6(b) wording and its spinner drops the 8px
                    ml-2 this control has shipped; moving Save note onto busy is a look change,
                    a decision, not a cleanup.
                    AMENDED Phase 88.9-56 (R-C3b reach): its spinner is the delayed, held element mounted
                    outside the savingNote guard (still not Button's busy); the guard keeps the suffix.
                    AMENDED Phase 89.6-47 (S4w, owner 2026-11-23: S4-c): Save note now rides Button's busy. Both
                    reasons above are gone: busy's suffix is the settled ', saving'
                    (src/components/ui/Button.tsx ("busySuffix = ', saving',")) and S4-c centres the spinner, so
                    there is no ml-2 to drop. Moving it back to its own spinner is a decision, not a cleanup. */}
              </Button>
            </div>
          </div>
        )}

        {/*
          THE OUTCOME PAIR (W44/P3 + the note-save success). Both regions are ALWAYS MOUNTED and
          EMPTY-FIRST — `StatusRegion`'s documented contract (`StatusRegion.tsx:9-17`, the
          EMPTY-FIRST bullet). CORRECTED Phase 88.6.1-38 (D-42): "a conditionally mounted region is
          not announced" holds for POLITE / status regions only; an inserted `role="alert"` that
          arrives with its text IS announced (ARIA 1.2 `alert`). The `{error && …}` paragraph this
          failure region replaced was silent for another reason: it carried no live role at all
          (the parent of FE commit `ef216d1` renders it as a bare text-sm error-ink paragraph).
          The failure region stays always-mounted for two other reasons: node identity (the text
          lands in the node that was already there), and the clear-at-start below, which makes an
          identical repeated failure re-announce. Do NOT add `empty:hidden` either — `display:none`
          takes the region out of the accessibility tree, which is the same defect wearing a
          different hat.

          DECISION Phase 88.6.1-38 (D-22, W029): both regions are DIRECT children of this
          `space-y-4` stack, on the primitive's `srOnlyWhenEmpty` prop, with NO margin utility.
          History: Phase 88.6-29 put them in a `display: contents` wrapper on Tailwind v3's
          adjacent-sibling reasoning; under v4.3.3 the stack rule is
          `:where(& > :not(:last-child))` setting `margin-block-end`, so nothing supplied the gap
          BELOW a visible message and it sat flush, 0px, on the count banner (WR-301, W029).
          Chosen: empty means visually hidden and out of flow, so an idle region adds no gap; set
          means an in-flow child that gets the stack's own 16px above and below. REJECTED (a)
          keeping the wrapper and moving the conditional margin to `mb-4` (WR-301's suggested
          fix): a per-site conditional margin is the idiom D-22 retires, and D-22 rejected a
          repaired `contents` wrapper as fragile (AT-5). REJECTED (b) direct children without the
          prop: an empty region would be an in-flow zero-height block whose own 16px
          `margin-block-end` adds an idle gap. REJECTED (c) the old conditional `mt-4`: it
          collapses into the previous sibling's margin for 16px above and still leaves 0px below.
          Do not wrap these regions again or give either a margin utility. Neither may become the
          stack's LAST child: an out-of-flow last child would hand the visible child before it a
          16px bottom margin. The count banner, the list or the empty-state line always follows.
          AMENDED Phase 88.9-35 (owner picks E2a + E2f2, 88.9-PICKS-B4.json, 2026-11-06): the note
          outcome's visible half moved to the counter row; the polite region is now always sr-only
          and the assertive region is sr-only while it holds the note failure, chosen OVER the
          visible in-stack line (the failure 'pushed the Save note button down'). Both stay direct
          children with no margin utility and never the last child; the status-tap and load
          failures still show here, visible. On iOS VoiceOver each sr-only region is its own swipe
          stop (measured 2026-10-20: a standalone sr-only span is a separate stop with a phantom
          1px box), so a swipe can read the outcome twice, once on the counter row and once on the
          region. This is accepted pending the owner's after-the-deploy iPhone row A08 (88.9-51).
          If A08 fails, the fix keeps the visible span and makes it the only stop. Never aria-hide
          the visible span.

          DECISION Phase 88.6-29 (W44, the SUCCESS half): the note-save success announces through
          a SIBLING always-mounted POLITE region carrying the ratified string "Note saved"
          (UI-SPEC §6.3, owner ruling 2026-09-16 — this plan WIRES it and does not re-ratify it).
          Visible when set, per the 2026-09-14 ruling (#32 + #166, arm 2) that made this phase's
          new polite regions visible rather than `sr-only`; `sr-only` is the RECORDED REJECTED
          arm.
          AMENDED Phase 88.6.1-38 (D-22): the region takes `srOnlyWhenEmpty`. It is hidden only
          while it has nothing to say and is visible whenever set, so the 2026-09-14 ruling and its
          rejected arm both stand. It is NOT a mirror of the assertive region beside it: that one is `role="alert"` in
          error ink, and routing a confirmation through it would fire a success at the user as an
          interruption, painted red. Two regions here is not a §6.2 breach — the failure still has
          exactly ONE region, and a success region is not a failure region (the distinction D52
          records for the deletion modal's progress region).

          INK: `text-content-secondary`, the same choice plan 28 made and for the same reason — a
          success GREEN would be a new colour on this surface with no V-row behind it. SIZE: none
          authored; `StatusRegion` is `cn('text-sm', className)`.
          AMENDED Phase 88.9-35 (owner pick E2a, 88.9-PICKS-B4.json, 2026-11-06): the visible half is
          the counter-row line in success ink (5.46 / 7.42 on the page, 7.13 / 6.08 on the card),
          chosen OVER this region's secondary-ink visible line; this region is now heard-only — the
          2026-09-14 visible-when-set arm is reversed for THIS region only, by owner pick.

          THE CLEAR-AT-START IN BOTH HANDLERS IS PART OF THIS, not an incidental detail: the
          string is FIXED, and a fixed string re-set into an unchanged region is a React bail-out
          — no DOM mutation, no announcement — so without it only the FIRST save ever announces.
          That same clear IS the mutual clear; there is deliberately no second one in the `catch`.
        */}
        <StatusRegion
          politeness="assertive"
          srOnlyWhenEmpty
          className={noteFailed ? 'sr-only' : 'text-content-status-error'}
          message={error}
        />
        <StatusRegion
          politeness="polite"
          className="sr-only"
          message={noteSaved}
        />

        {/* DECISION Phase 88.6.1-38 (AC-25, E11): the note's 500-character limit is announced by
            an always-mounted, always-`sr-only` polite region, set by the user's own keystroke
            when the value reaches 500 (copy row E11, a Heard row). It clears below 500, on an
            event switch and wherever `fetchRsvps` hydrates the note from data (a save's rehydrate
            included), so a re-reach re-announces on the same node.
            REJECTED (a) deriving it from the note's length: a saved 500-character note hydrated
            by `fetchRsvps` would announce the limit on page load with no keystroke. REJECTED (b)
            making the visible counter a live region: it would speak on every keystroke. REJECTED
            (c) reusing the polite outcome region above: it is visible when set while E11 is
            heard-only, and a limit message there would erase "Note saved" or be erased by it.
            AMENDED Phase 88.9-35: the outcome region is heard-only now too (E2a); (c) still stands
            on its second reason.
            REJECTED (d) an `aria-describedby` target for E11: a description is read when the user
            enters the field, not when it changes. That same property is why the counter's
            existing description is KEPT beside E11 — it tells a note that LOADS at the cap on
            entry, E11 tells the moment typing reaches it; complementary, not alternatives.
            REJECTED (e) the D-22 prop: it is for visible-when-set regions, and E11 is never
            visible. This is not a failure region, so the card still has exactly ONE assertive
            region (R8 adjacency). Never the stack's last child: the count banner or list follows. */}
        <StatusRegion
          politeness="polite"
          className="sr-only"
          data-testid={NOTE_LIMIT_STATUS_TESTID}
          message={noteLimitMessage}
        />

        {/* Count banner */}
        {totalResponses > 0 && (
          <div className="flex flex-wrap items-center gap-3 text-sm">
            {summary.yes > 0 && (
              <span className="text-content-status-success">{summary.yes} Yes</span>
            )}
            {summary.yes > 0 && (summary.maybe > 0 || summary.no > 0) && (
              <span className="text-line-strong">|</span>
            )}
            {summary.maybe > 0 && (
              <span className="text-content-status-warning">{summary.maybe} Maybe</span>
            )}
            {summary.maybe > 0 && summary.no > 0 && (
              <span className="text-line-strong">|</span>
            )}
            {summary.no > 0 && (
              <span className="text-content-muted">{summary.no} No</span>
            )}
          </div>
        )}

        {/* Grouped RSVP list */}
        {totalResponses > 0 ? (
          <div className="space-y-3">
            {['yes', 'maybe', 'no'].map((status) => {
              const group = grouped[status];
              const config = statusConfig[status];
              if (group.length === 0) return null;
              return (
                <div key={status}>
                  {/* DECISION Phase 88.6-29 (D-03/W36, UI-SPEC §4.5 Eyebrow row, which names THIS
                      site): converges on the ratified EYEBROW role — Caption 12 / 700 / uppercase
                      / tracking — by moving the WEIGHT ONLY, 600 -> 700. The ruling this matches
                      is the one in `CalendarListView.js:1005-1008`'s own marker: "`text-xs` STAYS
                      — 12px is this role's rung, not a miss — and only the WEIGHT moves". All of
                      it holds here: 12px stays, uppercase stays, the element stays a `<p>`, 700
                      lands. This plan's text said to leave the site byte-identical IF it already
                      matched the role; MEASURED, it did not — it was 600, and §4.5 rules 700.

                      REJECTED — converging the TRACKING VALUE too (`tracking-wider`, 0.05em, to
                      `CalendarListView.js:1009`'s `tracking-wide`, 0.025em). On the merits ONE
                      tracking value across the role would be tidier, and that answer is stated
                      rather than buried. The record outranks it for a CONSEQUENCE reason, not a
                      bookkeeping one: the swap is a VISIBLE letter-spacing change at 375px and
                      §1.2's sanctioned-delta list has no tracking row — V-6 sanctions "weights
                      500/600 -> 400 or 700" and nothing wider. Plan 28 made the identical call at
                      `NextGameNightCard.tsx:389` and plan 22 at the site cited above; a third
                      spelling of it here would be the drift. Re-spacing the eyebrow family is a
                      look decision and belongs to a plan that opens a V-row for it.

                      AMENDED Phase 88.9-47 (owner pick C3b, 88.9-PICKS-B2.json, 2026-11-05): the family now converges ON this site's tracking-wider (0.05em), chosen OVER the former majority 0.025em (0.3px, under a device pixel); this site's class is unchanged. */}
                  <p className={`text-xs font-bold uppercase tracking-wider mb-1 ${config.textColor}`}>
                    {config.sectionTitle} ({group.length})
                  </p>
                  <div className="space-y-1">
                    {group.map((rsvp) => (
                      <div key={rsvp.id} className="flex flex-col">
                        {/* R2 / UI-SPEC §4.3: the respondent NAME is this row's ONE primary
                            string and takes Body 16 (V-4). The counter-argument recorded at
                            `UpcomingEventsCard.js:265-283` (`DECISION Phase 88.6-28 (R2`) — do NOT promote one span inside an
                            inline run, because a 16px word beside 14px words on one baseline is
                            an unsanctioned visible delta — does NOT reach here: this row is a
                            `flex flex-col` STACK of a name line over a note line, so the
                            promotion produces the hierarchy §4.3 is written to produce instead
                            of splitting a run. */}
                        <span className="text-base text-content-primary">
                          {/* Phase 87.3-04: guard + key the friend-request
                              affordance on the nested User.id UUID, not the
                              sub-shaped nested-sub field — so PR-C dropping that
                              field from the include cannot silently remove the
                              affordance, and the userId handed to the (soon
                              UUID-keyed) friendship provider is a UUID. */}
                          {rsvp.User?.id ? (
                            <ClickableMemberName userId={rsvp.User.id} username={rsvp.User.username || 'Unknown'} />
                          ) : (
                            'Unknown'
                          )}
                        </span>
                        {rsvp.note && (
                          /* UI-SPEC §4.2: a member's note is BODY COPY, and Caption's closed role
                             list forbids body copy in as many words. §4.2's stated landing rung
                             for 12px misuse is 14, not 16 — it is this row's metadata line under
                             the name above it, not running prose. Folds 12 -> 14.

                             DECISION Phase 88.6.1-38 (R10 / AC-31, shared rule 12): the note
                             keeps its typed line breaks and wraps a long unbroken string with
                             `whitespace-pre-line` + `wrap-anywhere`, the one pair decided for all
                             five R10 sites so plans 29, 38 and 52 agree. Two literal classes,
                             never interpolated. REJECTED `whitespace-pre-wrap`: it keeps runs of
                             spaces and leading indentation, which a note does not need, and the
                             sites must not diverge. The value stays a React text child, never
                             injected as HTML (SPEC Constraint). Chosen as well (owner ruling
                             #115, 2026-10-13): it renders through plan 88.6.1-84's shared
                             `collapseBlankLines`, so a run of three or more breaks shows as one
                             blank line, over rendering every break as typed (a flood of blank
                             lines pushes the card off a phone screen) and over a server cap (it
                             would change stored text); the stored note is untouched. Removing
                             the call is a decision, not a cleanup. */
                          <span className="text-sm text-content-muted ml-0 mt-0.5 whitespace-pre-line wrap-anywhere">{collapseBlankLines(rsvp.note)}</span>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              );
            })}
          </div>
        ) : (
          <p className="text-sm text-content-muted">
            {isPastEvent ? "No one RSVP'd to this session." : 'No responses yet'}
          </p>
        )}
      </div>
    </div>
  );
}
