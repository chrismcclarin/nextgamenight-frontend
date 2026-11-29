'use client';
import { useState, useEffect, useRef, useId } from 'react';
import { usePathname } from 'next/navigation';
import { useUser } from '@auth0/nextjs-auth0/client';
import * as Sentry from '@sentry/nextjs';
import { feedbackAPI } from '../../lib/api';
import { scrubFeedbackPageUrl } from '../../lib/scrubFeedbackPageUrl';
import { useFeedbackModal, CATEGORIES, getCategoryLabel } from './FeedbackModalProvider';
import { Modal } from './Modal';
import { Button } from '../../components/ui/Button';
import { Textarea, SelectControl } from '@/components/ui/Input';
import { getFetchErrorMessage } from '../../components/ui/useFetchErrorState';
import { StatusRegion } from '@/components/ui/StatusRegion';
import { useFocusRecovery } from '@/components/ui/useFocusRecovery';
import { FEEDBACK_SEND_FAILED_COPY } from './FeedbackForm';

/**
 * Feedback entry points + modal (MOB-04, Plan 87.8-05, D-09).
 *
 * Two variants of the SAME component, sharing one FeedbackModalProvider:
 *   - `floating` (default, mounted at layout.js): the desktop FAB trigger AND
 *     the single modal instance. The modal renders here — at the layout root —
 *     at every viewport, even when the FAB itself is hidden below `md`.
 *   - `row` (mounted in Header's mobile dropdown): renders ONLY a full-width
 *     trigger row. No modal, no fixed positioning — a fixed-position overlay
 *     inside the translate-carrying dropdown would resolve `inset: 0` against
 *     the dropdown, not the viewport (RESEARCH Pitfall 1).
 *
 * The open/close transition (isOpen, pathname-derived category, focus
 * restoration) lives in FeedbackModalProvider; `text`/`error`/`submitted`
 * stay LOCAL here so keystrokes never re-render context consumers.
 */
export default function FeedbackButton({ variant = 'floating', label, onOpen, invokerRef = null }) {
  const { user } = useUser();
  const pathname = usePathname();
  const { isOpen, category, open, close, onCloseAutoFocus, setCategory } = useFeedbackModal();

  // Form state stays LOCAL to the modal-owning instance (never in context) so
  // typing in the textarea re-renders only this instance, not Header.
  const [text, setText] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const [error, setError] = useState(null);
  // The failure region's id (the FeedbackForm sibling's useId shape); Submit is described by it
  // while it holds a message. React useId ids contain colons, so tests select by
  // getElementById, never by a CSS id selector.
  const reactId = useId();
  const errorId = `${reactId}-submit-error`;
  // The character counter under the textarea; the textarea is described by it (review r2 #189).
  const counterId = `${reactId}-char-count`;

  // D-35 (Phase 88.6.1-33): the in-flight latch for the pressed Submit. A ref, because a state
  // flag does not land before a second synchronous press dispatches. Released in finally.
  const submitInFlightRef = useRef(false);
  // Req 5 (Phase 88.6.1-33): the thank-you line, the host target a successful send hands focus
  // to through the one shared helper. No fallback: inside a Modal the hook's floor is the
  // dialog's own title (plan 88.6.1-04, consumer contract item 4).
  const successMessageRef = useRef(null);
  const submitRecovery = useFocusRecovery();

  // DECISION Phase 88-17 (Req 9): the hand-rolled document-level Escape listener
  // that used to live here is REMOVED, not kept alongside <Modal>. Radix's
  // dialog owns Esc, and a second listener would call close() twice per press —
  // harmless today only because close() is idempotent. Re-adding a keydown
  // listener for this modal is a decision, not a cleanup.

  /* R2 #34, fixed Phase 88.6-31: the success panel's 2s timer is HELD IN A REF and cleared on
     unmount — the treatment its sibling `FeedbackForm.js` has carried since round 6 #6, applied
     here for the same reason and one worse one. The timer called the SHARED provider `close()`
     off `useFeedbackModal()`, with no ref and no cleanup, and the floating instance that hosts
     the dialog keeps living while its dialog closes and reopens, and it can unmount, so an
     uncleared handle fired after the dialog it belonged to was gone and shut a dialog the
     provider already believed closed. Any prior handle is cleared BEFORE arming, so a
     double-submit cannot leave two live timers on one slot.

     AMENDED Phase 88.6.1-33 (W028 / IN-209; W017 / WR-204): as first written, this note gave a
     second mount site (the Header) as a reason the handle could outlive its dialog. That mount
     is the row variant, which returns before the submit handler exists and can never arm this
     timer. The ref's live reasons are two: the dialog's close transition, where the handle is
     now also cleared (the open-transition effect below, fixed by this plan), and unmount, kept
     as the backstop the R2 #34 test in `FeedbackModals.test.tsx` pins. */
  const successTimerRef = useRef(null);
  // W017 (Phase 88.6.1-33): bumped on every close. A send reads it before its await and writes
  // nothing visible if it changed, so a send that settles after its dialog closed is inert.
  const openGenerationRef = useRef(0);
  useEffect(
    () => () => {
      if (successTimerRef.current) clearTimeout(successTimerRef.current);
    },
    []
  );

  // Reset local form state on the provider's open TRANSITION (isOpen becoming
  // true). Both entry points (FAB and nav row) call the same provider open(),
  // so both produce the identical reset — same pathname-derived category (set
  // by the provider in the same transition), empty text, no error, not
  // submitted. Neither entry point performs its own ad hoc reset. The CLOSE
  // half of the same transition (isOpen becoming false) is handled here too,
  // in one effect, so both entry points also get the identical close.
  //
  // DECISION Phase 88.6.1-33 (W017 / WR-204, Req 11): the dialog CLOSES without this
  // component unmounting (the provider only flips isOpen, and the layout-root instance hosts
  // the dialog), so the held 2 s timer is cleared on close as well as on re-arm and unmount,
  // and a per-close generation (openGenerationRef) makes a send that settles after its dialog
  // closed write nothing visible. Chosen OVER unmount-only cleanup (the defect: the old timer
  // closed a re-opened dialog and wiped its draft), OVER clearing only at the next open (a late
  // success would still paint a thank-you panel over a new draft and arm a fresh timer), and
  // OVER showing the late outcome somewhere else (new words, D-31). Closing also DETACHES an
  // in-flight send: the latch and the busy state are released here, so the re-opened dialog is
  // usable at once and its submit button sends the new draft, chosen OVER keeping the old busy
  // state across the reopen (it would show a busy label about a draft that was not sent, and
  // refuse a press with no reason given; D-31 forbids new words to explain it). The detached
  // run releases nothing unless its generation is still current. Two drafts can then be in
  // flight at once; each is a separate report, so that is two issues, not a duplicate. The
  // person who closed mid-send is not told the outcome; the send still happened and a failure
  // still reaches Sentry. Changing this is a decision, not a cleanup.
  useEffect(() => {
    if (variant === 'row') return;
    if (!isOpen) {
      if (successTimerRef.current) clearTimeout(successTimerRef.current);
      successTimerRef.current = null;
      openGenerationRef.current += 1;
      submitInFlightRef.current = false;
      setSubmitting(false);
      return;
    }
    setText('');
    setError(null);
    setSubmitted(false);
  }, [variant, isOpen]);

  // Auth guard: invisible when not logged in. Precedes the variant switch so
  // the row branch is unreachable for a logged-out visitor — Footer.js:11-12
  // records the deliberate auth-only scoping of the sibling entry point, and
  // exposing a "Send feedback" row to anonymous visitors would be an exposure
  // change, not a layout change (T-87.8-16, ASVS V2).
  if (!user) return null;

  // Row variant (D-09): the mobile nav menu trigger. Renders ONLY the row —
  // the modal deliberately does NOT render here (see module comment).
  if (variant === 'row') {
    return (
      <button
        onClick={(e) => {
          // DECISION Phase 88.3-17 (DEF-88.3-12-01, owner ruling 6, 2026-08-27):
          // the row hands the provider an INVOKER OVERRIDE (`invokerRef`, which
          // Header points at its hamburger `triggerRef`) instead of restoring
          // focus to itself — chosen OVER two alternatives that were both
          // defensible, and both rejected on the record.
          //
          // The mechanism, MEASURED not inferred: `onOpen()` below closes the
          // mobile menu in the SAME transition that opens the modal, and plan
          // 07's R3-D put `inert` on the closed panel (`Header.js`). This row
          // lives inside that panel. An element in an `inert` subtree cannot
          // take focus — probed live in this repo's Chromium: `el.focus()` on a
          // button inside a plain <div> leaves `document.activeElement === el`
          // true; the identical button inside `<div inert="">` leaves it false.
          // So by the time the modal closes and the provider restores, the row
          // is unfocusable. `e2e/feedback-stacking.spec.ts` was deterministically
          // red on CI for exactly this, and it blocked the phase's FE merge.
          //
          // REJECTED — re-open the menu on restore: it resurfaces a menu the
          // user deliberately closed, and re-entering the animated panel is the
          // Tab-order problem R3-D was added to fix in the first place.
          // REJECTED — un-inert for the duration of the restore: it makes R3-D
          // conditional on an unrelated modal's lifecycle, which is exactly the
          // kind of coupling that breaks silently two phases later.
          //
          // The hamburger toggle is the conventional landing for focus when a
          // menu-launched dialog closes, and `Header.js`'s own menu-close effect
          // ALREADY sends focus there — so this makes the two paths agree rather
          // than inventing a third. The FAB below passes no override and falls
          // through to `e.currentTarget`, so the desktop path is unchanged by
          // construction. Pointing this back at the row is a decision, not a
          // cleanup: it re-reds the e2e spec.
          open(invokerRef?.current ?? e.currentTarget);
          // Close the mobile dropdown in the SAME transition (Header passes
          // its setMobileMenuOpen(false) here, the same close-on-tap idiom
          // the nav links use: their close-on-tap `onClick` in `src/app/Header.js`).
          if (onOpen) onOpen();
        }}
        // Class string copied from ThemeToggle.js:37 (`w-full text-left flex items-center gap-3`) with ONE change:
        // active:opacity-75 (the Plan 87.8-01 press idiom) instead of the
        // old bg-surface-card-hover token-swap press state — plan 08 converged
        // the two remaining token-swap sites; do not reintroduce the old idiom.
        // AMENDED Phase 88.6-02 (D-15): that retired token is now spelled
        // `bg-surface-muted`. The spelling above is left as the history of the
        // idiom that was REMOVED — the prohibition is unchanged either way.
        // DECISION Phase 88.3 (§10.1): the hover moved to `bg-surface-header-hover`,
        // NOT the `bg-surface-hover` the other 38 swept sites took — this row renders on
        // the dark header panel under `text-white` (1.06:1 on warm-50 vs 10.48:1 on
        // warm-700). ThemeToggle.js:37 (the same row class line) moved identically, so the "copied from
        // ThemeToggle.js with ONE change" note above still holds. Full reasoning at
        // NotificationBell.js's marker; pinned by name in `surfaceHoverSweep.test.ts`
        // test 4b. Converging it is a decision, not a cleanup.
        // Focus ring matches the FAB this row replaces (same tokens), so
        // keyboard/switch users get the same visible affordance from either
        // entry point; inset (no ring-offset) because the row is a full-bleed
        // menu row where an offset ring would clip against siblings.
        // DECISION Phase 89.6-46 (ring-menu-row-3): G1 focus-visible:rounded-sm OVER a square ring — measured radius 0, ring corner 0, clippedBy null, all six census cells (O01, the Feedback row) (owner pick O-1 B, 2026-11-22; rule 10). The corner rounds only while the row holds keyboard focus, so the full-bleed row and its square hover ground are unchanged at rest. Changing this is a decision, not a cleanup.
        className="w-full text-left flex items-center gap-3 px-4 py-3 text-white text-sm hover:bg-surface-header-hover active:opacity-75 transition-colors focus:outline-hidden focus-visible:focus-ring-inset focus-visible:rounded-sm"
        aria-label="Send feedback"
      >
        <svg
          xmlns="http://www.w3.org/2000/svg"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth={2}
          strokeLinecap="round"
          strokeLinejoin="round"
          className="w-5 h-5"
          aria-hidden="true"
        >
          <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />
        </svg>
        {/* Phase 88.3 (Req 8 / §5.9.2): `text-content-muted` dropped — inherits the row's
            `text-white`. Full DECISION marker at `NotificationBell.js`'s row label. */}
        <span className="flex-1">{label || 'Send feedback'}</span>
      </button>
    );
  }

  const handleSubmit = async (e) => {
    e.preventDefault();
    // D-35 (Phase 88.6.1-33): the refusal is the FIRST line after preventDefault and sits outside
    // the try, so the finally of the in-flight run is the only release. A second press, or a
    // forced form submit, files nothing while a send is pending.
    if (submitInFlightRef.current) return;

    if (text.trim().length < 10) {
      setError('Feedback must be at least 10 characters.');
      return;
    }

    submitInFlightRef.current = true;
    // W017: the dialog this send belongs to; compared after the await and in finally.
    const generation = openGenerationRef.current;
    // Armed synchronously, before any await (consumer contract item 1). `from` is the submit
    // button: Safari does not focus a clicked button, so without it the hook would see no
    // watched control on an iPhone and decline the hand-off.
    const settle = submitRecovery.arm({
      preferred: () => successMessageRef.current,
      from: e.nativeEvent?.submitter,
    });

    try {
      setSubmitting(true);
      setError(null);

      await feedbackAPI.submitGitHubFeedback({
        category,
        text: text.trim(),
        // Plan 87.8-05 Task 4 (round-3 security): NEVER the full href — the
        // five token-bearing routes carry a live credential in the PATH
        // segment, and the RSVP query string carries an Auth0 sub. The
        // pathname is scrubbed at the source (and again server-side as
        // defence-in-depth); window.location.search is never appended.
        pageUrl: scrubFeedbackPageUrl(pathname),
        userName: user.name || user.nickname || 'Unknown',
        /* DECISION Phase 88.8 (plan 13 Task 3(c), SPEC R12): the `userEmail`
           field is DROPPED from this body entirely and the server derives it —
           chosen OVER fixing its VALUE. The defect originates in a client
           asserting an identity the server already owns, on a route that is
           already behind the auth gate; `88.8-09-PLAN.md` Task 4 derives
           `user_email` server-side from `Users.email`, which is correct by
           construction and strictly better than any client value.

           REJECTED, all three:
           (i)  adding `useSelfIdentity()` here. CORRECTED round 3 #19: an earlier
                version of this note rejected it as making the hook's 410-redirect
                side effect "fire app-wide" — but it ALREADY does: `layout.js:44`
                mounts `TimezoneProvider`, which calls `useSelfIdentity()`
                unconditionally (`TimezoneProvider.js:54`) around this very button.
                The true ground is the one above: the route is behind the auth
                gate and the SERVER owns the identity; a client must not assert
                an address the server can derive. Rejected on that ground alone.
           (ii) reading the cached row non-reactively with `getQueryData` — no
                fetch and no side effect. Rejected for the SAME ground as (i), not
                the one an earlier version gave ("yields nothing on a page that
                never resolved the row" — false for the same reason: the app-root
                provider resolves it on every page).
           (iii) keeping the session email — the stale value this task exists to
                remove: after an address change it is the address the user just
                moved away from.

           `userName` above is DELIBERATELY KEPT: it is a display name, not a
           contact handle, and nothing downstream tries to reach anyone at it.
           Re-adding an address field here is a decision, not a cleanup. */
        label: getCategoryLabel(category),
        userAgent: navigator.userAgent,
      });

      // W017: the dialog closed while this send was in flight; paint nothing and arm no timer.
      if (openGenerationRef.current !== generation) return;
      setSubmitted(true);
      if (successTimerRef.current) clearTimeout(successTimerRef.current);
      successTimerRef.current = setTimeout(() => {
        successTimerRef.current = null;
        setSubmitted(false);
        setText('');
        close();
      }, 2000);
    } catch (err) {
      /* REPORTED, not stdout-only (Phase 88.6-31, AC-16 option (a) + AC-2 WIDENED, owner rulings
         2026-09-09). This path had NO Sentry capture while its sibling `FeedbackForm.js` did, so
         a broken GitHub-feedback writer was invisible to the owner — the half-applied round-7 #6
         fix. The `console.error` that stood here is REPLACED by this capture rather than
         respelled to `logger.error`: one escalation per failure path, and `logger.error` takes
         only `(msg, err)` and forwards `extra: { msg }` (`logger.ts:27`, `error(msg: string, err?:
         unknown)`; `:45-47`, `extra: upstreamMessage ? { msg, upstreamMessage } : { msg }`) plus,
         for an ApiError, the backend's own string (`upstreamMessage`, DECISION Phase 88.6-58) — it has NO
         tags channel, so it could not carry the `channel` discriminator below, and it forwards
         the error object whose `.message` is the backend's extracted string. This file gains a
         `Sentry` import and NO `logger` import.

         CLASS-ONLY, matching `FeedbackForm.js`'s shape and its stated PII posture — a synthesized
         Error naming the error CLASS and, when present, `err.code`. Never the raw error object,
         never `err.message`, never a request-body field. That matters MORE here, not less: this
         body carries `userName` and `navigator.userAgent`, and a scrubbed `pageUrl`. None of the
         three is in this payload.

         DECISION Phase 88.6-31 (review finding #83): EVERY TAG VALUE IS A COMPILE-TIME SOURCE
         LITERAL — no variable, no interpolation, no error-derived text. `scrubEvent`
         (`sentry.scrub.js`, `function scrubEvent(event)`) walks `event.message`,
         `event.exception`, `event.breadcrumbs`, `event.user`, `event.request`, `event.extra` and
         `event.contexts` and NEVER `event.tags` (`grep -c 'tags' sentry.scrub.js` -> 0, measured
         2026-09-16), while Sentry INDEXES tags — so a dynamic tag value would bypass the entire
         T-84-01 scrub layer. `channel: 'github'` names THIS writer, the auth-gated
         `apiFetch('/feedback/github')`, against `FeedbackForm.js`'s `channel: 'public'`
         (`publicFetch('/feedback')`); identical tags would leave a Sentry issue ambiguous about
         which of the two feedback paths is broken, which is half the point of adding it. */
      const cls = (err && err.name) || 'Error';
      const code = err && typeof err.code === 'string' ? ` ${err.code}` : '';
      Sentry.captureException(new Error(`feedback submit failed: ${cls}${code}`), {
        tags: { feature: 'feedback', op: 'submit', channel: 'github' },
      });
      // W017: the capture above still runs for a stale failure; only the visible line is skipped.
      if (openGenerationRef.current !== generation) return;
      // SPEC R1: the raw `error.message ||` read is gone; the CLOSED ratified register answers
      // every CODED failure.
      // AMENDED Phase 88.6.1-33 (F2, D-30): this note first said the call took no fallback
      // because no copy had been authored (P1). That reasoning rested on there being no ratified
      // line for a failure with no known cause; copy row F2 is that line (owner, 2026-10-04),
      // declared once in `FeedbackForm.js` (plan 88.6.1-34, `FEEDBACK_SEND_FAILED_COPY`) and
      // imported here, chosen OVER a second copy in this file (the duplication tenet) and OVER
      // editing the register's own unknown sentence (the register stays surface-neutral,
      // `DECISION Phase 88.8 D-19` in `useFetchErrorState.ts`). It is passed as `fallback`, so
      // it answers ONLY the unknown arm: a code-less failure, a failure that is not an ApiError,
      // and the proxy's CSRF refusal (D-24, `isCsrfRejection`). Every coded failure keeps its
      // register line. The register's unknown line advised a refresh, which throws away the
      // draft the person typed. Changing this is a decision, not a cleanup.
      setError(getFetchErrorMessage(err, { fallback: FEEDBACK_SEND_FAILED_COPY }));
    } finally {
      // W017: a detached run (its dialog closed) must not clear a newer send's busy state; the
      // close transition already released it.
      if (openGenerationRef.current === generation) {
        submitInFlightRef.current = false;
        setSubmitting(false);
      }
      // Always: a replaced arm's settle is a no-op (plan 88.6.1-04).
      settle();
    }
  };

  return (
    <>
      {/* DECISION Phase 87.8 DEC-2: the below-`md` visibility toggle lives on
          this bare, unstyled wrapper div — chosen OVER converting `.btn` to
          `@utility` (that changes cascade behaviour across ~210 call sites
          mid-phase; deferred to Phase 88 via DEF-1) and OVER a
          useMediaQuery-gated conditional mount (Next.js hydration-mismatch
          risk on first client render). `.btn` is UNLAYERED in globals.css and
          an unlayered declaration beats any layered Tailwind utility, so
          `hidden`/`md:flex` placed directly on the `btn btn-primary` button
          element would be INERT (the button would keep computing
          display: inline-flex). A wrapper with no `btn` class carries no
          unlayered declaration for the layered `hidden` utility to fight, so
          the toggle behaves as written with no new one-off unlayered rule.
          The wrapper encloses ONLY the button — the modal below stays an
          independently-toggleable sibling, mounted at every viewport, or the
          phone nav row would open a display:none modal.

          AMENDED Phase 88.9-52 (R4 C4, owner 2026-11-18: "When it switches to the menu, we
          should just let the menu hold the feedback button and lose it on the main screen,
          like the phone does"): the toggle gains a second condition and a box around it.
          From md the header falls back to its phone-menu form while its strip is under
          40.25rem (src/app/Header.js ("AMENDED Phase 88.9-52 (R4 B4, round 4, 2026-11-18): the width is 40.25rem, not 42rem.")),
          and while it does this button is not drawn: the menu's own Send feedback row is the
          entry, exactly as below md. It is drawn again when the desktop list is.
          HOW IT LEARNS THE HEADER'S STATE, with no script. The header decides by a container
          query on its own strip, and this button is outside that strip, so it cannot read it.
          It reads a container of its own that is the SAME WIDTH BY CONSTRUCTION: a zero-height
          box fixed to the left, right and bottom edges of the screen (the strip is the full
          width of the page; both leave out a classic scrollbar). Same width, same switch,
          same md gate, so the two always flip together; FeedbackButton.test.tsx (R4 C4) holds
          the width to the header's.
          WHY THE BOX IS FIXED TO THE BOTTOM EDGE AND HAS NO HEIGHT. Browsers disagree on
          whether a query container is also the containing block of a fixed descendant (it was
          in the first version of the standard and was later taken out). With the box pinned
          to the screen's bottom and side edges, the button's bottom and right offsets measure
          from the same two lines either way, so R5's position holds in both. The box carries
          the button's own z-30 so the tier (87.8 D-09/D-10) is the same either way too, and at
          zero height it covers nothing and takes no taps.
          REJECTED: moving the header's named container up to an ancestor both share (every
          fixed thing under it, this button and the open-menu dim layer included, could then
          be positioned against the page instead of the screen in a browser of the first
          kind); mirroring the header's state into script state or an attribute the way the
          S2 close effect reads the stylesheet's decision (it works, but it is a second source
          of truth with a frame of lag, where a stylesheet route exists); keeping the button
          and the menu row both on screen (the owner ruled it out).
          The footer's corner reserve (R4 S1) is unchanged. Changing the width here and not in
          the header, or unpinning the box from the bottom edge, is a decision, not a cleanup.
          AMENDED Phase 88.9-52 (R4 D5, owner 2026-11-18): 40rem, with the header, in place of
          the 40.25rem the lines above name (the owner chose the desktop list back at exactly
          1280px with doubled text OVER the last half pixel of a 48px gap; the sum is at the
          header's strip marker). Nothing else here moved. */}
      <div className="@container/fab fixed inset-x-0 bottom-0 h-0 z-30">
      <div className="hidden md:block md:@max-[40rem]/fab:hidden">
        {/* Floating feedback button.
            DECISION Phase 87.8 (D-09/D-10): `z-30` chosen OVER raising the
            overlays — the FAB is the element in the wrong tier, and one value
            drops it below BOTH the nav backdrop tier (z-index: 40, Header.js)
            and the z-index: 50 tier (header shell + `.modal-overlay` in
            globals.css) in a single step; all four sit in the root stacking
            context, so the FAB's old z-index of 50 was a tie broken by DOM
            order (FeedbackButton mounts after Footer in layout.js), which is
            why the FAB painted above BOTH the open nav overlay and the Footer
            "Report bug" modal. Below-`md` non-render (the wrapper above)
            chosen OVER a per-surface inset sweep: occlusion becomes
            impossible by construction and there is nothing for Phase 88 to
            re-break when it rewrites surfaces. The FAB-above-Footer-modal
            instance was found by source analysis (z-tier + DOM order); the
            live-browser confirmation attempt is recorded in the plan summary
            (A5).

            AMENDED Phase 88-17 (Req 9), premise re-verified, decision UNCHANGED:
            the legacy overlay class named above is no longer what this file's
            own modal uses — it is now a portalled Radix dialog. The z-30 choice
            still holds because the shared dialog's backdrop is ALSO z-50
            (ui/dialog.tsx DialogOverlay), so the tier the FAB must stay under
            did not move. `z-30` is still a decision, not a leftover. */}
        {/* DECISION Phase 88.6-31 (UI-SPEC §3.2 / §3.3): the FAB is
            `<Button variant="primary" size="icon">`, and FIVE things about this line are
            decisions rather than transcription.

            (1) THE `variant` IS EXPLICIT even though `primary` is also the cva default. The site
            shipped `btn btn-primary`, so `primary` is what PRESERVES the look — and writing it
            down is what stops a later reader assuming the default was inspected rather than
            inherited. `Button.tsx` itself is not modified by this plan.

            (2) `w-14 h-14` IS KEPT. 56px EXCEEDS the 44px floor, and `size="icon"` contributes
            `min-h-11 min-w-11`, which is a FLOOR, not a size. Dropping it on the belief that
            "the primitive supplies the size" would shrink this control by 12px — a visible
            change and a P6 breach. This is the case where that belief is wrong.

            (3) `shadow-lg` -> `shadow-theme-lg`, with the hover PINNED as
            `enabled-hover:shadow-theme-lg` (UI-SPEC §3.4 rule 2, spelled with plan 05's
            `enabled-hover` variant so tailwind-merge dedupes it against the base's
            `enabled-hover:shadow-theme-md` instead of racing it). Compiled `.shadow-lg` is
            Tailwind v4's INLINED cold-black built-in; `.shadow-theme-lg` is `var(--shadow-lg)`,
            the project's warm re-tinted tier. `DECISION Phase 87.7` in globals.css states the
            mechanism: v4 inlines the literal values of its built-in scale into the built-in
            utilities rather than reading the theme property. The two are NOT byte-equal.
            LEAVING `shadow-lg` WOULD HAVE BEEN A REGRESSION, not a no-op: twMerge keeps BOTH it
            and the base's `shadow-theme-sm` (different token families, so neither dedupes the
            other) and the base's resting value wins in sheet order, so the migrated FAB would
            REST with no shadow and lift only to `md`.

            (4) THE PER-SITE FOCUS STRING IS DELETED — it was byte-identical to `Button.tsx`'s
            own ring, so keeping it duplicated the ring rather than protecting it. Read from
            plan 05's fixed token: `A-2-ARM: A` (`88.6-05-SUMMARY.md:186`), i.e. the ring lives
            in the primitive, not in a global `.btn:focus-visible` rule.

            (5) DEAD CLASSES DELETED AND ONLY THOSE: `rounded-full` (`.btn` sets `border-radius`
            UNLAYERED, so it did nothing today — deleting it is not a shape change) and
            `flex items-center justify-center` (`.btn` declares `display: inline-flex`,
            `align-items` and `justify-content` unlayered). `fixed bottom-6 right-6 z-30` are
            ALIVE and stay — `z-30` in particular is the shipped `DECISION Phase 87.8 D-09/D-10`
            above. MEASURED while editing: the FAB's class line carried NO separate `bg-*` utility, so the
            purple fill travels entirely on `btn-primary` and no live fill was deleted.

            AMENDED Phase 88.9-52 (R5, owner 2026-11-17, pick Always): the 56px size of (2) is KEPT
            and is now a FIXED size, and the position changes. Supersedes (2)'s `w-14 h-14` over the
            `size="icon"` floor and (5)'s `bottom-6 right-6`.
            SIZE: `w-[56px] h-[56px] min-w-[56px] min-h-[56px]`, the icon `w-[24px] h-[24px]`, the
            side inset `right-[24px]`, and `size="iconSquare"` for its unlayered zero padding
            (src/components/ui/Button.tsx ("iconSquare: 'btn-icon-square")). Every one of those was
            on the rem scale, so at doubled text the button measured 112px and covered the footer
            (capture f); the 16px side padding .btn carries is in rem too and would widen a 56px
            box to 64px, and a padding utility here is dead under unlayered .btn, which is why the
            size key changes. 56px is over the 44px floor at every text size. The min pair is
            written so cn() drops the key's own rem floors (2.75rem is 88px at doubled text).
            POSITION: raised everywhere so that at the end of the page it sits 8px above the
            footer's copyright line: 3rem is that line's top, measured from the page bottom (the
            footer's 1rem bottom padding, 0.75rem to centre a 1.25rem line in the 2.75rem link
            row, the 1.25rem line; the signed-in footer, src/app/components/Footer.js ("function AuthFooter()"),
            pinned in this file's test, R5 lockstep), so 56px off the bottom at ordinary text and
            104px at doubled text. The safe-area term is zero today (the page does not draw under
            the home indicator) and keeps the gap if it ever does. Mid-page it covers whatever is
            56px up from the corner; the owner: "It might cover something, but it should be fine."
            REJECTED: the old corner at 24px (it hid the end of the copyright line, and at doubled
            text overlapped it by 48px); padding added to the end of every page so the corner is
            empty (owner: an awkward blank space); raising it only while the footer is on screen
            (shown as the second mock, not picked). Changing the size, the units or the offset is
            a decision, not a cleanup.
            AMENDED Phase 88.9-52 (R4 S1, the round-3 capture): nothing on this button changes. The
            3rem above is true only while the copyright is one line, and at 768px with doubled text
            it broke onto two and this button sat on it (button 740 to 796px, copyright 726 to
            801px). The footer now keeps this corner clear from md: its copyright never breaks,
            its row breaks instead, and its link group stops 8px short of this box
            (src/app/components/Footer.js ("DECISION Phase 88.9-52 (R4 S1, the round-3 capture")). REJECTED here: a taller offset
            for a two-line copyright (the offset is the owner's pick and a class cannot count
            lines). The R5 lockstep test in this file's test holds the footer's classes to the
            24px, 56px and 3rem written on this line. */}
        <Button
          variant="primary"
          size="iconSquare"
          onClick={(e) => open(e.currentTarget)}
          className="fixed bottom-[calc(3rem+8px+env(safe-area-inset-bottom,0px))] right-[24px] z-30 w-[56px] h-[56px] min-w-[56px] min-h-[56px] shadow-theme-lg enabled-hover:shadow-theme-lg"
          aria-label="Send feedback"
        >
          <svg
            xmlns="http://www.w3.org/2000/svg"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth={2}
            strokeLinecap="round"
            strokeLinejoin="round"
            className="w-[24px] h-[24px]"
            aria-hidden="true"
            focusable="false"
          >
            <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />
          </svg>
        </Button>
      </div>
      </div>

      {/* Feedback modal — stays mounted on THIS (layout-root) instance at every
          viewport, including below `md` where the FAB itself is hidden; the
          phone nav row opens this same modal via the shared provider.

          DECISION Phase 88-17 (Req 9): hosted on the shared <Modal>. Three
          things are deliberately NOT ported:
            - the bespoke backdrop div and its target-compare click handler
              (Radix owns outside-dismiss);
            - the second `aria-label="Close"` glyph — <Modal.Header> supplies one,
              and two identically-named buttons make Playwright's role lookup in
              e2e/feedback-stacking.spec.ts ambiguous rather than merely noisy;
            - the layout-root MOUNT POINT, which is ported exactly as it was.
              Radix portals to <body>, so the RESEARCH Pitfall 1 failure (the
              nav dropdown's computed `translate` capturing a position:fixed
              overlay as its containing block) is now structurally impossible —
              but moving this render into the Header would still be wrong,
              because the dropdown unmounts its children and the modal would go
              with it. The e2e guard for this moved with it.

          The header renders in BOTH states so the dialog always has an
          accessible name (a Radix dialog with no DialogTitle has none, and warns).
          `dismissable` is left at its default: this modal has ALWAYS closed on
          backdrop click, and D-09's non-dismissable lever is for the surfaces
          that lose long-form input, not this one. */}
      {isOpen && (
        <Modal open onClose={close} onCloseAutoFocus={onCloseAutoFocus} className="max-w-md">
          <Modal.Header>Send Feedback</Modal.Header>
          <Modal.Body>
            {submitted ? (
              /* Success state */
              <div className="text-center py-4">
                <div className="text-content-status-success text-5xl mb-4">
                  <svg
                    xmlns="http://www.w3.org/2000/svg"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth={2}
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    className="w-12 h-12 mx-auto text-content-status-success"
                  >
                    <path d="M22 11.08V12a10 10 0 1 1-5.93-9.14" />
                    <polyline points="22 4 12 14.01 9 11.01" />
                  </svg>
                </div>
                {/* DECISION Phase 88.6.1-33 (Req 5 / D-04, the success hand-off): a successful
                    send swaps the form, and the focused submit button with it, for this line.
                    Focus is handed to it through the ONE shared helper (useFocusRecovery, armed
                    in the submit handler), chosen OVER leaving it to the dialog primitive (focus
                    lands on the dialog container, which D-04 counts as lost, and the outcome is
                    never read), OVER the dialog title floor (it reads the title, not the
                    outcome) and OVER a polite live region (a second channel for a line that
                    focus already reads and that is already visible). No new words; the hook
                    adds the focusable attribute itself and, inside the open dialog, keeps it.
                    KNOWN RISK (review r2 #190): the shipped two-second close then moves focus on
                    to the opener, which can cut the line's speech short. The delay is
                    deliberately left as shipped here; plan 88.6.1-57 step 19.1 measures whether
                    the whole line is spoken before focus returns to the menu toggle, and if it
                    is cut off the owner rules between a longer delay and a dialog that stays
                    until dismissed. Changing this is a decision, not a cleanup. */}
                <p ref={successMessageRef} className="text-xl font-bold text-content-primary">
                  Thanks! Your feedback has been submitted.
                </p>
              </div>
            ) : (
              /* Form state */
              <form onSubmit={handleSubmit} className="space-y-4">
                  {/* Category dropdown.
                      Phase 88-17 (Rule 2, SPEC Req 4): `htmlFor`/`id` added. The
                      label was rendered ADJACENT to the control with no
                      association, so the select had NO accessible name at all —
                      a live axe `select-name` violation this plan's composed
                      audit caught (FeedbackModals.test.tsx). A real <label>
                      association is used rather than an `aria-label` so the
                      visible text and the accessible name cannot drift apart. */}
                  <div>
                    <label
                      htmlFor="feedback-category"
                      className="block text-sm text-content-secondary mb-1"
                    >
                      Category
                    </label>
                    <SelectControl
                      id="feedback-category"
                      value={category}
                      onChange={(e) => setCategory(e.target.value)}
                    >
                      {CATEGORIES.map((cat) => (
                        <option key={cat} value={cat}>
                          {cat}
                        </option>
                      ))}
                    </SelectControl>
                  </div>

                  {/* Feedback textarea */}
                  <div>
                    <label
                      htmlFor="feedback-text"
                      className="block text-sm text-content-secondary mb-1"
                    >
                      Feedback
                    </label>
                    <Textarea
                      id="feedback-text"
                      value={text}
                      onChange={(e) => setText(e.target.value)}
                      placeholder="Tell us what's on your mind..."
                      rows={5}
                      className="resize-none"
                      aria-describedby={counterId}
                    />
                    <p id={counterId} className="text-xs text-content-muted mt-1">
                      {text.trim().length} characters (10 minimum)
                    </p>
                  </div>

                  {/* DECISION Phase 88.6.1-33 (W019 / WR-206, Req 8; D-22, D-42): a failed send
                      is ANNOUNCED, from one assertive status region that is mounted EMPTY
                      whenever the form is, and the same node carries the failure line. Chosen
                      OVER a conditionally mounted alert box: NOT because an inserted alert that
                      arrives with its text goes unheard (D-42 found that it IS heard), but
                      because AC-24 requires the same node before and after the outcome, and
                      because the submit path clears the error before every request, so an
                      identical second failure is a real text change on this node and is
                      announced again. It is visible only while it holds text, through the D-22
                      srOnlyWhenEmpty prop; the box classes moved here verbatim and apply only
                      while a message is set, and the primitive supplies the small text size, so
                      nothing on screen changes (the FeedbackForm sibling's shape). The submit
                      button is described by it while it holds a message, so a person returning
                      to it hears why the send failed. Changing this is a decision, not a
                      cleanup. */}
                  <StatusRegion
                    id={errorId}
                    politeness="assertive"
                    srOnlyWhenEmpty
                    className={
                      error
                        ? 'bg-status-error-subtle border border-status-error text-content-status-error px-4 py-3 rounded-sm'
                        : undefined
                    }
                  >
                    {error}
                  </StatusRegion>

                  {/* DECISION Phase 88.6.1-33 (D-35, Req 4): the pressed submit button takes
                      aria-disabled plus a first-line ref latch (submitInFlightRef) while it
                      sends, following DECISION Phase 88.6-22 (FriendInvitePanel, the rule of
                      POSITION), chosen OVER the native attribute, which drops a keyboard or
                      switch user out of the focus order mid-send. The validity half (fewer than
                      ten characters) stays native (the rule of KIND), chosen OVER moving it too:
                      FriendInvitePanel's Send exception rests on that button being the only stop
                      after an empty field, while here the field's own counter states the minimum
                      AND the field is described by it, so a screen-reader user hears the minimum
                      on the field itself, and the dialog's Close stays reachable. There is no
                      sibling in-flight gate in this form. The latch is a ref because a state flag
                      does not land before a second synchronous press; each send files a GitHub
                      issue, so a refused second press is the difference between one report and
                      two. VISIBLE DELTA, disclosed: while sending, the button takes the DR-C gated
                      colour pair (the primary button's aria-disabled rule in globals.css) instead
                      of the disabled wash. Dropping either half, or restoring the native
                      attribute, is a decision, not a cleanup. */}
                  {/* DECISION Phase 89.6-25 (F4-in-body): owner pick F1-F3 = F4, 2026-11-22 ('At large
                      text on a phone the buttons stack full width, Cancel on top, the action below:
                      the order you see is the order a keyboard or screen reader moves through'): this
                      form's Submit sits in the Body, so it takes the Modal footer's container variant
                      itself and goes full width below the 12rem dialog container, chosen OVER moving it
                      into Modal.Footer (a restructure across this file's success hand-off and latch
                      markers) and OVER a right-aligned natural-width button (a second look for one
                      footer). Changing this is a decision, not a cleanup. */}
                  <div className="flex flex-wrap justify-end @max-[12rem]/dialog:flex-col @max-[12rem]/dialog:items-stretch">
                    <Button
                      type="submit"
                      variant="primary"
                      disabled={text.trim().length < 10}
                      aria-disabled={submitting || undefined}
                      busy={submitting}
                      busySuffix=", submitting"
                      aria-describedby={error ? errorId : undefined}
                    >
                      {/* DECISION Phase 88.9-45 (rule 1): Submit keeps its label + spinner while sending, chosen OVER the Submitting swap — the house busy idiom (src/components/ui/Button.tsx ("', saving'")). */}
                      Submit
                    </Button>
                  </div>
                </form>
            )}
          </Modal.Body>
        </Modal>
      )}
    </>
  );
}
