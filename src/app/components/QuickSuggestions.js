'use client';

import { useState, useEffect, useMemo, useRef } from 'react';
import { ApiError, suggestionsAPI } from '../../lib/api';
import { logger } from '../../lib/logger';
import BrowseMoreModal from './BrowseMoreModal';
import SafeImage from './SafeImage';
import { usePaintGestureHold } from './heatmap/paintGestureActiveStore';
import { StatusRegion } from '../../components/ui/StatusRegion';
import { isFocusLost, focusElement, focusPageFloor } from '../../components/ui/focusPageFloor';
import { BUSY_HELD_CLASSES, BUSY_SPINNER_CLASSES } from '../../components/ui/Button';
import { Spinner } from '../../components/ui/Spinner';
import { useDelayedSpinner } from '../../components/ui/useDelayedSpinner';
import { revealTabInStrip } from '../../lib/hooks/useScrollEdges';

/** Stable empty list, so the held slot descriptor compares by identity across commits. */
const NO_SUGGESTIONS = [];

/** Copy row H4 (88.6.1 D-30), ratified; the straight apostrophe per D-32 R8. Never interpolated. */
const SUGGESTIONS_FAILED_LINE = "We couldn't load suggestions.";

/** The empty-collection hint (88.6-39 D-18). One constant: the box shows it and, since 88.9-52
 *  (A-23), a pressed retry that returns nothing says it. Never interpolated. */
const EMPTY_COLLECTION_HINT = 'Add games to your collection to enable suggestions';

/**
 * The failure this catch reports, reduced to what is safe to egress.
 *
 * THE PAYLOAD IS PINNED, NOT DEFAULTED. `logger.error(msg, err)` is
 * `Sentry.captureException(err ?? new Error(msg), { extra: { msg } })` (`src/lib/logger.ts`), so
 * whatever object is handed to it goes WHOLE. The error this catch receives is an `ApiError`
 * whose FOURTH constructor argument is the entire parsed response body (`api.ts`, the single
 * `apiFetch` throw site; that file's own note spells out that `ApiError.details` carries the
 * whole body, which is why the envelope's own `details` is nested at `err.details.details`).
 * A group name, a member roster or a provider's prose body would ride along.
 *
 * This is the HOUSE idiom, not a second decision: `EmailAddressSection.tsx` already carries the
 * T-84-05 reduced-payload shape in terms — "a wrapped Error naming the failure, tags, and the
 * zod issues reduced to `{path, code}` … The raw ZodError is never forwarded" — for the same
 * reason, that a raw error object can carry the user's own input. Only the CODE (an enum) and
 * the HTTP STATUS (a number) survive here; neither can carry a value.
 *
 * `sentry.scrub.js`'s `beforeSend` is the SECOND layer, never the first — the scrub is
 * pattern-based, and a group name is not a pattern.
 */
function reducedSuggestionsFetchError(err) {
  const code = err instanceof ApiError ? err.code : 'unknown';
  const status = err instanceof ApiError ? err.status : 0;
  const reduced = new Error(`group suggestions fetch failed (code=${code}, status=${status})`);
  reduced.name = 'QuickSuggestionsFetchError';
  return reduced;
}

/**
 * THE SLOT. One container, one height, three swappable contents.
 * AMENDED Phase 88.6.1-14 (D-28): the slot now has FOUR contents — chips, the in-flight bar, the
 * empty hint and the failed line. The failed line reuses the hint's box (same element, same
 * classes); only its words and its test id differ. See the DECISION at the shared box below.
 * AMENDED Phase 88.9-43 (owner pick D13c): "one height" is now one height for three of the four —
 * the failed state's box grows 40 -> 48px to hold the 44px Try again link (slot 44 -> 52), chosen
 * OVER a sub-44 link inside the 44 slot; the chips, bar and empty hint keep 44. A successful retry
 * shrinks it back — the one height change, owner-ruled on the rendered page.
 * AMENDED Phase 89.6-18 (A-held, D13c): one height for all four again, now two lines tall. The
 * failed box keeps its 48px and its 44px link, and sits inside the held height, so its 8px growth
 * is absorbed and the row no longer changes height for a failure. See the D-18 marker below.
 *
 * ─────────────────────────────────────────────────────────────────────────────────────────────
 * DECISION Phase 88.6-39 (D-18): `QuickSuggestions` renders ONE fixed-height slot for EVERY
 * member, with the hint INSIDE the slot on empty and no role gate — the owner's own design,
 * ruled 2026-09-14, OVER (a) retiring the placeholder, (b) a role-scoped slot with the hint
 * above an always-empty gap, and (c) accepting a 42px collapse where today there is none.
 * Costs he weighed: (a) loses the zero-delta chips entrance for groups that do have games;
 * (b) leaves permanent dead space under the first-run hint on a 375px phone; (c) creates a new
 * out-of-gesture collapse on the phone-primary surface.
 *
 * TWO EARLIER RECORDS ARE AMENDED BY THAT RULING, and are named here rather than quietly
 * dropped. AC-6 (owner, 2026-09-09) said "render the placeholder ONLY where a non-zero settle is
 * possible", implemented as the same role predicate the admin hint used — that role gate is GONE,
 * and the `userRole` prop with it. D-12's "a fixed chips-height slot stays REJECTED" is RETIRED:
 * its reason ("wrong at the hint outcome and at the nothing outcome") no longer reaches this
 * design, because the hint now renders inside the slot and every member gets the slot, so neither
 * of those outcomes survives.
 *
 * `!loaded` IS THE REJECTED GATE, for two measured reasons, both verified live 2026-09-14 on the
 * code this replaces. (1) It was UNREACHABLE as a pending signal: `createEvent.js`'s modal mount
 * is fresh per open and `participantCount` is 0 there, so the effect took its synchronous
 * invalid-params branch on the first passive commit and `loaded` latched `true` before any fetch
 * ran. (2) It was never RE-ENTERED: both of its writes set `true` and no `setLoaded(false)`
 * existed anywhere. A placeholder gated on it would paint where no settle was pending and could
 * never paint where one was. The state is gone; the in-flight content keys on an ACTUAL in-flight
 * fetch, derived from the same predicate the effect's early return uses.
 *
 * NO PX HEIGHT IS WRITTEN DOWN. The slot's floor is `min-h-11` — the chip's OWN 44px floor token,
 * not an independent constant — so raising the chip row re-derives the slot and there is no
 * number to renegotiate. (The plan's former "62" was an ancestor-child open→settle DELTA from
 * `e2e/event-scheduler-touch.spec.ts`'s own note, and its former "24" was a box height including
 * margins: two conventions, never comparable.)
 * AMENDED Phase 88.9-43 (owner pick D13c, 88.9-PICKS-B3.json item D13, 2026-11-06): the FAILED
 * state is the one exception to the fixed height — its box grows 40 -> 48px to hold the 44px
 * Try again link (`min-h-11`, the same floor token), so the slot reads 52 while the failure
 * shows and 44 again once a retry succeeds. Chosen OVER a sub-44 link inside the 44 slot (a
 * tap-floor failure) and OVER moving the link outside the slot (two rows for one failure).
 * AMENDED Phase 89.6-18 (chips): a second exception, at large text only. Below the 12rem dialog
 * switch the chips wrap as whole items (the 89.6-18 chips marker, at the slot), so the slot
 * grows when chips arrive there; at ordinary sizes it keeps the one height above.
 * AMENDED Phase 89.6-18 (A-held): owner ruling, 2026-11-26, made after he was shown what it does to
 * this marker. "One height" is now TWO LINES, in EVERY state: chips, the in-flight bar, the empty
 * hint and the failed line. The browse link sits on a line of its own under the chip strip at every
 * size, so a row with chips is two rows tall; the other three states are HELD at that same height,
 * their content on the first line and the second line empty. The purpose of D-18 is kept: nothing
 * moves when suggestions load. Its cost is the one option (b) above was rejected for, accepted
 * knowingly this time (the owner: the row is always two lines tall, with empty space under the
 * "no games" hint), because the other way to give the browse link its own line is a jump of one
 * row every time chips arrive.
 * STILL NO PX HEIGHT. The slot's floor is a calc on the spacing token with three terms, each the
 * number of a class on this same row: two rows of the chip's floor (11, twice), the row gap (2)
 * and the foot (1). Raising the chip floor, the gap or the foot means changing that term too;
 * the unit test pins the three together. Without chips the first line is one row of the same
 * floor token (the bar sits centred inside a row of it, the hint and failed box are floored at
 * it), so the first line is the chip row's height in every state: the hint box reads 44 where it
 * read 40, the bar sits 2px lower.
 * The D13c exception above is absorbed (the 48px failed box fits inside the held height). Two
 * ways the row can still be taller than the held height, both older than this ruling: a chip
 * whose name wraps (the D1 marker at the name), and wrapped chips below the 12rem dialog switch
 * (the 89.6-18 chips amendment above).
 * REJECTED, each shown to the owner on a rendered page: E, keeping one row and accepting that a
 * single word wider than the strip's window breaks (the orchestrator's pick on the merits); A
 * with a jump when chips arrive; B, chips that wrap with no strip; D, chips wider than the strip's
 * window, which the standard's carousel guidance fails (WCAG 2.2 SC 1.4.10: "As long as each
 * individual panel within the carousel can fit"). Changing this is a decision, not a cleanup.
 *
 * THE PLACEHOLDER BAR IS `aria-hidden` and the HINT BOX IS NOT. The bar is a decorative skeleton
 * conveying nothing, and the effect deps re-fire on every create-event form edit, so a live region
 * here would announce repeatedly while the user is still typing. REJECTED ALTERNATIVE: a
 * `StatusRegion politeness="polite"` mounted empty from first render, for that reason. The hint
 * box carries real copy a screen-reader user needs, exactly as the hint it replaces did.
 *
 * TWO DESIGNS STAY REJECTED, with their measured reasons. A strip BELOW the grid is off-screen at
 * 375px under a ~511px scheduler and its chip taps would mutate a field a screen away. An OVERLAY
 * breaks the gesture's `elementFromPoint` → `closest('[data-coord]')` resolution
 * (`heatmap/usePaintGesture.ts`, `pointResolver`), producing a silent paint dead zone.
 *
 * THE SECOND STALENESS IDIOM IS REJECTED TOO: a real abort. The cancelled-generation guard below
 * dominates it — the defect is a LATE response writing over a newer one, which needs a guard that
 * holds for a request that has already resolved — and an abort would also walk into this catch and
 * empty the list, the exact change this slot exists to keep still. `api.ts` is untouched.
 * ─────────────────────────────────────────────────────────────────────────────────────────────
 *
 * WHY THIS IS AN INNER COMPONENT AND NOT THE PARENT'S TOP LEVEL. The finger-up hold subscribes to
 * the paint-gesture store, and its flush lands at FINGER-UP — the frame the hold exists to
 * protect. `QuickSuggestions` renders `<BrowseMoreModal>` unconditionally as a sibling of this
 * slot, and `BrowseMoreModal` has NO closed-state short-circuit: its `if (!open) return;` sits
 * inside a `useEffect`, not in the render body, so a parent render runs its hooks and rebuilds the
 * whole `<Modal>` element tree open or closed. Keeping the subscription down here puts that tree
 * outside the notification's blast radius. Moving this hook up a level is a decision to rebuild a
 * closed modal at finger-up, not a simplification. (`BrowseMoreModal.js` is deliberately NOT
 * edited to add a render guard — it is not this plan's file and containment here costs nothing
 * outside it.)
 */
function QuickSuggestionsSlot({ desired, retrying, onSelectGame, onBrowseMore, onRetry }) {
  const shown = usePaintGestureHold(desired);
  // S4w-raw (89.6-47): true exactly while the Try again link's delayed spinner shows (marker at the link).
  const retryHeld = useDelayedSpinner(retrying);
  const slotRef = useRef(null);
  const stripRef = useRef(null);
  const prevKindRef = useRef(shown.kind);
  // DECISION Phase 89.6-46 (ring-suggestions-5): a chip that takes KEYBOARD focus while partly outside the
  // strip is brought into view by the one shared strip helper, revealTabInStrip in
  // src/lib/hooks/useScrollEdges.ts ("export function revealTabInStrip("), OVER leaving it where it is (the browser scrolls a focused chip only when it is wholly
  // hidden, so a chip partly past the strip's edge kept its ring cut: measured 68 and 158px on the right at 375 x
  // 667 and 244 and 429px at 768 x 1024 / 200% on R07-suggestions and R08-suggestions, local census) and OVER
  // scrolling on every focus (a tap on a part-hidden chip would scroll the strip at normal text). The
  // :focus-visible test keeps a tap unchanged: a button matches it after keyboard input, not after a tap. The
  // Library chips do the same: src/app/components/GroupLibrary.js ("DECISION Phase 89.6-46 (ring-library-1)").
  // Changing this is a decision, not a cleanup.
  const revealChipByKeyboard = (e) => {
    const chip = e.currentTarget;
    let byKeyboard = false;
    try { byKeyboard = chip.matches(':focus-visible'); } catch { byKeyboard = false; }
    if (byKeyboard && stripRef.current) revealTabInStrip(stripRef.current, chip);
  };

  /* DECISION Phase 88.9-43 D13c: when a retry settles and the Try again link unmounts under focus,
     focus moves to the slot's first control (the first chip), else the shared floor — chosen OVER
     leaving focus on body, and OVER a live region written by every fetch (the 88.6-39 reason: dep
     re-fires while typing); a PRESSED retry that fails again says the H4 line once through a
     press-only polite region in the outer component. Changing this is a decision, not a
     cleanup.
     AMENDED Phase 88.9-52 (A-23): a PRESSED retry that returns nothing now says the empty hint
     once through the same press-only region. Focus is unchanged: with no control in the slot it
     still goes to the shared floor (the dialog title), chosen OVER focusing the hint box, which
     would override this marker and is the owner's call. */
  useEffect(() => {
    const previousKind = prevKindRef.current;
    prevKindRef.current = shown.kind;
    if (previousKind !== 'failed' || shown.kind === 'failed') return;
    if (!isFocusLost()) return;
    const firstControl = slotRef.current?.querySelector('button');
    if (!focusElement(firstControl)) focusPageFloor(slotRef.current);
  }, [shown.kind]);

  return (
    /* DECISION Phase 89.6-18 (chips): at large text in a narrow dialog (below the 12rem dialog
       switch) the chips wrap as whole items, each showing its whole name wrapped by whole words, and
       the browse link takes a line of its own; CHOSEN OVER the sideways strip showing one chip at a time
       (register R5-03: 34px chips in a 14px box at 320 / 200%). The chip picture is dropped there
       (the S2 rule, HR-5: the name is its text twin). At EVERY size the name's longest word is its
       floor (HR-2), capped at the chip, and the chip wraps its parts, so the picture and the
       player-count tag move off the name's line instead of the name splitting, and a word wider
       than the chip alone breaks inside it instead of spilling out. That half is not dialog-named:
       CI run 45778715095 read the 30-letter name split at 768 wide with 200% text, where the dialog
       is above the switch and the chip sits capped in the scrolling strip; the same sum splits it
       at 375 with ordinary text. It moves only a chip whose one word is wider than the room beside
       its picture (an ordinary name still shrinks by words beside it, as before). The strip itself
       is kept as the D1 ruling built it at ordinary sizes, scrolling inside itself: its wrap, its
       full row and the picture drop are dialog-named. The slot now grows when
       chips arrive at large text (DECISION Phase 88.6-39 (D-18) is amended for it). Changing this is
       a decision, not a cleanup.
       AMENDED Phase 89.6-18 (A-held, the browse line): owner ruling 2026-11-26. The browse link's
       own line is now at EVERY size, not only below the switch: the slot wraps and the strip's
       basis is the whole row at every size, so the link always starts the second line, and the
       slot is held at two rows in all four states (the D-18 marker above has the ruling, the
       derivation of the floor and the rejected options). What stays dialog-named: the strip's own
       wrap, its visible overflow and the picture drop. Above the switch the strip still scrolls
       inside itself, now with the whole row as its window. */
    <div ref={slotRef} data-testid="quick-suggestions-slot" className="flex flex-wrap content-start items-stretch gap-2 pb-1 min-h-[calc(--spacing(11)*2+--spacing(2)+--spacing(1))]">
      {shown.kind === 'chips' ? (
        <>
          <div ref={stripRef} className="flex items-center gap-2 overflow-x-auto flex-nowrap flex-1 min-w-0 basis-full @max-[12rem]/dialog:flex-wrap @max-[12rem]/dialog:overflow-visible">
            {shown.suggestions.map((game) => (
              <button
                key={game.id}
                type="button"
                onClick={() => onSelectGame({ id: game.id, name: game.name })}
                onFocus={revealChipByKeyboard}
                /* 44px FLOOR (round-3 #179, UI-SPEC §3.5). This chip is the surface's PRIMARY
                   action and measured 34px — 24 (thumbnail) + 8 (`py-1` x2) + 2 (border) — against
                   the phone-forward tenet's "44x44 is a floor, not a target, and it applies to
                   primary CTAs". `min-h-11` with `inline-flex items-center`; the content is
                   unchanged and just gains leading. This token is ALSO the slot's own floor
                   above, so raising it re-derives the slot and breaks no height constant. */
                /* DECISION Phase 89.6-46 (ring-suggestions-1): G4, the shared inset ring (focus-ring-inset), OVER the
                   browser's own outline plan 13 missed (auto 1px, measured not-house on R07-suggestions, R08-suggestions
                   and D22 in every census cell) and OVER the outset ring its container cuts: the strip scrolls sideways
                   (overflow-x-auto, so it clips both axes) and is exactly one 44px chip tall, so an outset ring's top
                   and bottom 4px would lie outside its window (owner pick O-1 B, 2026-11-22; rule 10). The chip's full
                   radius meets G1. Changing this is a decision, not a cleanup. */
                className="inline-flex flex-wrap items-center gap-1.5 min-h-11 px-2 py-1 border border-line rounded-full bg-surface-card hover:bg-surface-hover transition-colors cursor-pointer shrink-0 max-w-full focus:outline-hidden focus-visible:focus-ring-inset"
                title={game.name}
              >
                {/* DECISION Phase 88.6-39 (T-88.6-111): the BGG thumbnail moves to `SafeImage` —
                    the app's last BGG-thumbnail sink on a bare `<img src>`, and the house rule at
                    `CalendarListView.js` says an untrusted remote URL MUST stay on `SafeImage`.
                    Two call-shape choices here are decisions, not defaults:

                    (1) The `aria-hidden` WRAPPER, chosen OVER passing `aria-hidden` as a PROP.
                        `SafeImage` spreads `{...rest}` onto the `<img>` ONLY, so the prop never
                        reaches the fallback branch — which renders `role="img"` with an
                        `aria-label`. Sizing the 24px box at the wrapper rather than relying on
                        `SafeImage`'s internals is also what keeps this slot's height structural.

                    (2) `alt=""`, chosen OVER `alt={game.name}` — the shape the sibling
                        `GameSuggestionCard.js` uses, which is the OPPOSITE of what this site
                        needs: the same button already renders the name and the player count in
                        adjacent spans, so the thumbnail is DECORATIVE. Note the empty alt alone
                        would be WORSE than nothing, because `''` is falsy and the fallback's
                        `aria-label={alt || 'Image placeholder'}` falls through to that literal —
                        it is the wrapper that closes it. Both halves or neither.

                    `fallbackIcon=""` suppresses the default die glyph (which fires only on
                    `undefined`); `SafeImage`'s own fallback role/`aria-label` semantics are
                    unchanged, because thirteen other production sites pass a real alt and rely on
                    the labelled placeholder. `alt=""` also routes `getColorFromText` to
                    `var(--color-surface-muted)`
                    (src/app/components/SafeImage.js ("if (!text) return 'var(--color-surface-muted)';"))
                    — the token 88.6-02 (D-15) renamed from the card-hover fill with its value
                    unchanged, i.e. exactly the hand-rolled fallback colour this replaces — the
                    swap is colour-neutral by construction. */}
                <span aria-hidden="true" className="block w-6 h-6 shrink-0 @max-[12rem]/dialog:hidden">
                  <SafeImage
                    src={game.thumbnail_url}
                    alt=""
                    fallbackIcon=""
                    className="w-full h-full rounded-sm"
                    imgClassName="object-cover"
                    loading="lazy"
                  />
                </span>
                {/* DECISION Phase 88.9-52 (R4 D1, owner 2026-11-18): the game name shows IN FULL. The chips
                    are kept and the cap is removed: the name was cut at 120px with an ellipsis
                    (truncate max-w-[120px]), which hid most of a long name at any text size and more
                    of it the larger the text. Now the name has no width cap and no cut. It sits on
                    one line inside its chip, and the chip row already scrolls sideways inside itself,
                    so a long name is read by scrolling the row, never lost. ONE exception, by the
                    same ruling: a name wider than the ROW ITSELF wraps inside its chip, by whole
                    words (a single word breaks only when that one word is wider than the row). How:
                    the chip never shrinks (shrink-0) and is capped at the row (max-w-full), and the
                    name may shrink inside it (min-w-0) and breaks by words (wrap-break-word), so a
                    name wraps only once its chip has reached the row's full width. CHOSEN OVER the
                    cut (the owner: never cap or cut text to make a layout fit) and OVER a larger cap
                    (still a cut). The chip keeps its 44px floor; a wrapped name makes its chip, and
                    so the slot (a floor, min-h-11, never a fixed height), taller for as long as that
                    chip is shown. That is the one way this slot can now change height: a name wider
                    than the whole row, about 30 letters on a phone. The title attribute stays (it
                    was the only way to read a cut name; it is harmless now).
                    AMENDED Phase 89.6-18 (chips): the name no longer shrinks below its longest
                    word. min-w-0 is gone, so its floor is that word, capped at the chip by
                    max-w-full; it grows into the chip's free room from a zero basis (flex-1), so
                    the chip still lays it out beside the picture exactly as before while that
                    word fits there; and the chip wraps its parts, so a word too long to sit beside
                    the picture takes a line of the chip's own instead of being broken up beside it
                    (the owner's worry above, We/eke/nd W/arr/iors). Only a word wider than the
                    whole chip still breaks, inside it. Measured on a replica with the app's
                    stylesheet: at 320 and 375 with ordinary text every chip but the 30-letter
                    name's keeps its box. Below the 12rem dialog switch the chips also wrap as whole
                    items (the 89.6-18 chips marker, at the slot).
                    AMENDED Phase 89.6-18 (A-held, D1): the row a chip is capped at is the WHOLE
                    row now (the browse link moved to a line of its own), so a name has that much
                    room before it wraps. A name that still wraps makes its chip, and the held
                    two-line row, taller for as long as that chip is shown, as before. */}
                <span className="text-sm text-content-primary flex-1 max-w-full wrap-break-word">
                  {game.name}
                </span>
                {(game.min_players || game.max_players) && (
                  <span className="text-xs text-content-muted shrink-0">
                    {game.min_players === game.max_players
                      ? `${game.min_players}p`
                      : `${game.min_players || '?'}-${game.max_players || '?'}p`}
                  </span>
                )}
              </button>
            ))}
          </div>
          <button
            type="button"
            onClick={onBrowseMore}
            /* 44px FLOOR (round-3 #179). MEASURED 2026-09-16 at 20px, not the plan text's 16px:
               plan 88.6-26 retyped this control from `text-xs` to `text-sm`, so its line box is
               1.25rem. It still FAILED WCAG 2.2 SC 2.5.8 (AA), whose binding minimum here is
               24px — the "inline" exception does not apply, because this is not inside a sentence
               or block of text, it is a standalone sibling of the chip strip. A CONSEQUENCE
               constraint, not a preference. `px-1` and the link ink are unchanged.
               RECORDED REJECTED (minimum compliance): `min-h-6` here alone, which satisfies AA but
               would need a declared sub-44 exemption, would leave the two controls in one flex row
               at mismatched heights, and would leave the chips — the primary action — at 34px. */
            /* DECISION Phase 89.6-46 (ring-suggestions-2): shared focus-ring utility and G1 rounded-sm OVER the
               browser's own outline plan 13 missed — measured not-house on R07-suggestions, R08-suggestions and D22 in
               every census cell (owner pick O-1 B, 2026-11-22; rule 10). Its px-1 already gives G2's 6px (4 of
               padding and the 2px offset), so no side room is added and nothing moves. Changing this is a decision,
               not a cleanup. */
            className="text-sm text-content-link hover:underline whitespace-nowrap shrink-0 px-1 min-h-11 inline-flex items-center rounded-sm focus:outline-hidden focus-visible:focus-ring"
          >
            Browse more
          </button>
        </>
      ) : shown.kind === 'pending' ? (
        /* 89.6-18 (A-held): the bar sits centred in a first row of the chip's floor token, so the
           first line is the chip row's height while the fetch is in flight (the D-18 marker above). */
        <div aria-hidden="true" className="flex-1 min-w-0 flex items-center min-h-11">
          <div
            aria-hidden="true"
            data-testid="quick-suggestions-placeholder"
            className="flex-1 min-w-0 h-6 rounded-full bg-surface-muted"
          />
        </div>
      ) : (
        /* DECISION Phase 88.6.1-14 (D-28, copy row H4): a failed fetch shows the H4 line in the
           SAME box the empty hint uses — same element, same classes; only the words and the test
           id change — chosen OVER a new failure look (Phase 88.9 owns the section-failure look:
           `.planning/deferred/phase-88.9.md`, "QuickSuggestions has no rendered §6.2
           section-failure treatment"), OVER leaving the empty hint on a failure (the false
           sentence D-28 retires: it tells someone to add games they may already own), and OVER
           a live region (the 88.6-39 rejected alternative above still holds — the deps re-fire on
           every form edit, so no role, no aria-live and no aria-hidden here). A failed REFRESH
           replaces chips with H4, chosen OVER keeping the old chips beside a failure line (the
           Browse Games rule, D-41): this slot is one fixed-height row that cannot hold both
           without a look change, and the old chips were fetched for a different player count or
           duration, one tap from being written into the form. Changing this is a decision, not a
           cleanup.
           AMENDED Phase 88.9-43 (owner pick D13c, 88.9-PICKS-B3.json item D13, 2026-11-06 9:39 AM
           Pacific): the failed box now carries a Try again link right of the H4 line (12px / 700,
           accent ink, underlined, min-h-11; pressing it bumps retryKey and re-runs the fetch in
           place), chosen OVER the shipped line-only box and OVER D13a (the full FetchErrorBanner)
           and D13b (a compact warning box); UI-SPEC 6.2 is amended for this fixed-height slot to
           line + link; the no-live-region rule now covers automatic re-fires only; a pressed
           retry's failure is announced (press-only region, existing H4 copy). `gap-2` sits on the
           SHARED class string so the failed and empty boxes still compare equal (Q2). Link ink:
           #92400e on #ffffff 7.09 light, #f59e0b on #232d3e 6.45 dark; the house raw-control ring
           on the card key.
           AMENDED Phase 88.9-52 (A-20, A-29): while a pressed retry runs the link shows the house
           busy state (rule 1, 88.9-46) — label kept, aria-disabled, the heard ", retrying" suffix,
           the gated muted ink and the delayed house Spinner right of the word; a press in flight
           is refused. Same pattern as the retry controls in
           src/components/ui/FetchErrorBanner.tsx ("DECISION Phase 88.9-46 (rule 1 B37/B38)"),
           chosen OVER the shipped silent press (nothing on screen changed, and a retry that failed
           again looked like no press at all) and OVER the native disabled attribute (it drops
           focus from the pressed control). The line, the link and the 52px failed height stay
           (W030: the last settled content is kept until the next settle).
           AMENDED Phase 88.9-52 (A-20, CI on e2e2331): the heard suffix is an aria-label on the
           busy link (Try again, retrying), chosen OVER the visually hidden suffix span the house
           Button and the banner's retry controls render. That span is position: absolute, so it
           is a block box, and Chromium computes the name with a space before the comma (Try
           again , retrying): the exact-name locator found nothing in CI. The label is set only
           while busy, starts with the visible words, and no child box (suffix or Spinner) can
           change it; the Profile schedule Delete names its busy state the same way. Going back
           to the span is a decision, not a cleanup.
           AMENDED Phase 89.6-18 (A-held, the box): the shared class string gains the chip's floor
           token, so the hint box is one row tall (44, was 40) and the failed box keeps its 48;
           the slot no longer reads 52 on a failure, it is the held two-line height in every
           state (the D-18 marker at the top of this component).
           AMENDED Phase 89.6-47 (S4w, owner 2026-11-23: S4-c): while the spinner shows the link keeps its
           size, the words transparent under a centred spinner; the aria-label above still carries the
           name. */
        // DECISION Phase 89.6-39 (O-M1-bare): the empty / failed suggestions box keeps its 8px side edge as a calc on the card token, chosen OVER the 12px card edge (a look change at normal text, not on the pick page; offered at look 2 as owner item L-39a) and OVER a new 8px token for one box. Pixel-identical at normal text, held at 8px at 200% text (owner pick O-M1 = D, HR-9 per SPEC A9). Changing this is a decision, not a cleanup.
        <div
          data-testid={shown.kind === 'failed' ? 'quick-suggestions-failed' : 'quick-suggestions-empty'}
          /* DECISION Phase 89.6-46 (ring-suggestions-4): the box wraps (flex-wrap), so Try again takes a line of
             its own under the failed line when both do not fit, OVER a row that runs out of the dialog: at 320 x 568
             with 200% text the line (148px) and Try again (103px) needed 267px in 226px and the button ran 23px past
             the dialog's window (WCAG 1.4.10). At normal text both fit on one line, so nothing moves there. Changing
             this is a decision, not a cleanup. */
          className="flex-1 min-w-0 min-h-11 flex flex-wrap items-center gap-2 border-2 border-dashed border-line rounded-card px-[calc(var(--spacing-edge-card)_-_4px)]"
        >
          <p className="text-xs text-content-muted italic">
            {shown.kind === 'failed'
              ? SUGGESTIONS_FAILED_LINE
              : EMPTY_COLLECTION_HINT}
          </p>
          {shown.kind === 'failed' ? (
            <button
              type="button"
              onClick={onRetry}
              aria-disabled={retrying || undefined}
              aria-label={retrying ? 'Try again, retrying' : undefined}
              /* DECISION Phase 89.6-46 (ring-suggestions-3): G2 side room paid back on the RIGHT only (px-1 -mr-1)
                 OVER the house px-1 -mx-1 — ml-auto holds Try again right with an auto start margin that a utility
                 -mx-1 would replace — measured ink to ring L2 R2 on R07-suggestions-failed in every census cell
                 (owner pick O-1 B, 2026-11-22; rule 10). Its 23px cut at 320 x 568 / 200% is fixed by the box below
                 wrapping, not by G4 (the routed form): the button's whole box ran 23px past the dialog's window, which
                 no inset ring can bring back. Changing this is a decision, not a cleanup. */
              className={`ml-auto shrink-0 inline-flex items-center min-h-11 text-xs font-bold text-content-accent aria-disabled:text-content-muted underline underline-offset-2 rounded-sm focus:outline-hidden focus-visible:focus-ring px-1 -mr-1${retryHeld ? ` ${BUSY_HELD_CLASSES}` : ''}`}
            >
              <span>Try again</span>
              {retryHeld ? <Spinner className={BUSY_SPINNER_CLASSES} /> : null}
            </button>
          ) : null}
        </div>
      )}
    </div>
  );
}

export default function QuickSuggestions({ groupId, playerCount, duration, onSelectGame, eventId }) {
  const [suggestions, setSuggestions] = useState(NO_SUGGESTIONS);
  const [pending, setPending] = useState(false);
  // 88.6.1-14: the failed flag (D-28) and the first-settle flag (W030). Both are written only
  // behind the generation guard; see the DECISION at the derived kind below.
  const [failed, setFailed] = useState(false);
  const [hasSettled, setHasSettled] = useState(false);
  const [browseModalOpen, setBrowseModalOpen] = useState(false);
  /* 88.9-43 D13c: the Try again link re-runs the fetch IN PLACE by bumping `retryKey`, a dep of the
     fetch effect. `retryPressedRef` marks a run the person asked for: only ITS failure writes the
     press-only polite region below (the existing H4 sentence). `lastRetryKeyRef` tells a dep-change
     re-fire apart from a press at the top of the effect, so a typing-caused failure that supersedes
     a pressed retry stays silent. The report latch is unchanged: a retry of the same key files no
     second Sentry event. */
  const [retryKey, setRetryKey] = useState(0);
  const [retryAnnouncement, setRetryAnnouncement] = useState('');
  const retryPressedRef = useRef(false);
  const lastRetryKeyRef = useRef(0);
  /* 88.9-52 (A-20): the pressed retry's busy state. The REF is the synchronous first-line latch
     (two presses in one tick both read stale state — the house idiom,
     src/components/ui/FetchErrorBanner.tsx ("DECISION Phase 88.6.1-21 (R123 / W064 / Req 5)"));
     the STATE paints the look. Both end at the next settle of the CURRENT generation (success or
     failure, pressed or automatic) and in the invalid-params branch, so a dep change that
     supersedes the pressed run cannot leave the link busy. */
  const [retrying, setRetrying] = useState(false);
  const retryInFlightRef = useRef(false);
  const debounceRef = useRef(null);
  /* THE PHASE'S ONE STALENESS IDIOM — the cancelled-generation guard plan 88.6-27 shipped and
     plans 29/30/32 reuse. Bumped in the effect's CLEANUP, so both a dep change and unmount
     supersede an in-flight run, and every post-await write is guarded: the success, the catch,
     AND the pending clear. A superseded run emptying the list or clearing the bar would itself be
     a content change inside the slot this component exists to keep still. */
  const generationRef = useRef(0);
  /* THE REPORT'S LATCH. The effect deps re-fire on EVERY create-event form edit, so an unlatched
     report would file one Sentry event per debounced cycle for the life of the mount — and the
     first one flushes a full Session Replay. One report per mount, or per distinct dep key. */
  const lastReportedKeyRef = useRef(null);

  /* THE ONE SHARED PREDICATE. The effect's early return and the in-flight content read the SAME
     expression, which is what keeps the bar tied to a real fetch. Never `!loaded` — see the
     DECISION block above for the two measured reasons that gate is rejected. */
  const paramsValid = Boolean(groupId && playerCount && playerCount >= 1);

  useEffect(() => {
    // Cleanup debounce on unmount
    return () => {
      if (debounceRef.current) clearTimeout(debounceRef.current);
    };
  }, []);

  useEffect(() => {
    // Clear previous debounce
    if (debounceRef.current) clearTimeout(debounceRef.current);
    const generation = generationRef.current;
    // 88.9-43 D13c: a run started by anything other than a NEW press is automatic — it may not
    // announce its failure. (The same retryKey as last time means a dep change started this run.)
    if (retryKey === lastRetryKeyRef.current) retryPressedRef.current = false;
    lastRetryKeyRef.current = retryKey;
    const endRetry = () => {
      retryInFlightRef.current = false;
      setRetrying(false);
    };

    // Only fetch if we have a valid groupId and playerCount >= 1
    if (!paramsValid) {
      setSuggestions(NO_SUGGESTIONS);
      setPending(false);
      setFailed(false);
      endRetry();
      return () => {
        generationRef.current += 1;
      };
    }

    setPending(true);
    // Debounce the API call by 500ms
    debounceRef.current = setTimeout(() => {
      const fetchSuggestions = async () => {
        try {
          const params = {
            playerCount,
            sort: 'rating',
          };
          if (duration) {
            params.maxPlayTime = duration;
          }
          const data = await suggestionsAPI.getGroupSuggestions(groupId, params);
          if (generation !== generationRef.current) return;
          // Take top 5 results — API returns { suggestions: [...] }
          const raw = Array.isArray(data) ? data : (data?.suggestions || []);
          setSuggestions(raw.slice(0, 5));
          setFailed(false);
          // 88.9-52 (A-23): a PRESSED retry that returns nothing says the empty hint once (the
          // link unmounts and focus goes to the D13c floor, so without this nothing said what
          // happened). An automatic empty settle stays silent, as every automatic run does.
          if (retryPressedRef.current && raw.length === 0) {
            setRetryAnnouncement(EMPTY_COLLECTION_HINT);
          }
          retryPressedRef.current = false;
        } catch (err) {
          /* THE GENERATION GUARD IS CHECKED FIRST: a superseded run reports nothing. What follows
             is the AC-16 (a) escalation the owner ruled on 2026-09-09 — this path's only
             diagnostic used to be NOTHING AT ALL (a silent catch, no Sentry import in the file),
             so a real failure was invisible to an operator while the user-facing rendering stayed,
             and stays, silent. `logger.error` is deliberate and is a decision, not a cleanup:
             AC-16 (a)'s "class-only" was amended to "a Sentry capture" by the owner on 2026-09-13
             (D7 arm A), and AC-2's `logger.info` amendment of the same day governs CONVERSIONS of
             an existing `console.*` — there is no `console.*` here to convert, and `logger.info`
             is `Sentry.addBreadcrumb`, which files nothing on its own. Demoting this delivers no
             telemetry on a path that has none.
             AMENDED Phase 88.6.1-14 (D-28): the user-facing rendering is no longer silent in the
             false sense — the slot now shows the H4 line instead of the empty-collection hint,
             which stated something the app does not know. It is still announced by nothing: no
             live region was added (see the slot's DECISION). The report below is unchanged.
             AMENDED Phase 88.9-43 (D13c): a PRESSED retry that fails again is
             announced once through the press-only region (the existing H4 line); automatic
             re-fires stay silent. The same text re-announces because the press clears the
             region and the fetch runs after the 500ms debounce, past REGION_EMPTY_DWELL_MS. */
          if (generation !== generationRef.current) return;
          if (retryPressedRef.current) {
            retryPressedRef.current = false;
            setRetryAnnouncement(SUGGESTIONS_FAILED_LINE);
          }
          const reportKey = `${groupId}|${playerCount}|${duration ?? ''}`;
          if (lastReportedKeyRef.current !== reportKey) {
            lastReportedKeyRef.current = reportKey;
            logger.error(
              'QuickSuggestions: group suggestions fetch failed',
              reducedSuggestionsFetchError(err)
            );
          }
          setSuggestions(NO_SUGGESTIONS);
          setFailed(true);
        }
        if (generation !== generationRef.current) return;
        setPending(false);
        setHasSettled(true);
        endRetry();
      };
      fetchSuggestions();
    }, 500);

    return () => {
      generationRef.current += 1;
    };
  }, [groupId, playerCount, duration, paramsValid, retryKey]);

  // 88.9-43 D13c: the Try again press — mark the run as asked-for, clear the region (clear-then-set,
  // so a repeat failure is a real change), and re-run the effect in place.
  const onRetry = () => {
    // 88.9-52 (A-20): a press while a pressed retry is still running is refused — it used to
    // restart the 500ms debounce (or start a second fetch) every time.
    if (retryInFlightRef.current) return;
    retryInFlightRef.current = true;
    setRetrying(true);
    retryPressedRef.current = true;
    setRetryAnnouncement('');
    setRetryKey((k) => k + 1);
  };

  /* THE SLOT'S DESIRED CONTENT. Memoized so it compares by IDENTITY inside the finger-up hold —
     a fresh object every render would defeat the hold's bail-out and re-render the slot on every
     parent render. Exactly one of three, and the slot's box is the same in all three.

     RE-FIRES NEED NO HELP HERE and the slot must not be credited with fixing them: the fetch path
     writes no state before its awaited `setSuggestions`, so the previously rendered content stays
     mounted through the 500ms debounce. The hold's real subject is the FIRST settle landing under
     a finger.
     AMENDED Phase 88.6.1-14 (W030 / WR-302): "exactly one of three" is now one of FOUR (the
     failed line, D-28), and "re-fires need no help" was false for the empty outcome — the effect
     sets the in-flight flag synchronously on every valid dep change, so a settled hint flipped to
     the bar on every participant or duration change. The first-settle rule below is the help it
     needed. */

  /* DECISION Phase 88.6.1-14 (W030, D-09b): the in-flight bar shows only until the FIRST fetch
     settles (success or failure); after that a re-fire keeps the last settled content (chips,
     empty hint or failed line) until the next settle. `hasSettled` is STATE, chosen OVER the ref
     WR-302 suggested: a ref is not a render input, so the memo could not depend on it. The
     invalid-params branch is NOT a settle — 88.6-39's measured reason 1 for rejecting `!loaded`
     (the create-event modal's fresh mount takes that branch before any fetch, so counting it
     would hide the first real fetch's bar). The memo keys on the DERIVED kind (and the chip list
     only while chips show), chosen OVER adding each new state to its deps, so a re-fire that
     keeps the same outcome hands the finger-up hold the SAME object. Changing this is a
     decision, not a cleanup. */
  let kind;
  if (suggestions.length > 0) kind = 'chips';
  else if (failed) kind = 'failed';
  else if (pending && !hasSettled) kind = 'pending';
  else kind = 'empty';
  const chipList = kind === 'chips' ? suggestions : NO_SUGGESTIONS;
  const desired = useMemo(() => ({ kind, suggestions: chipList }), [kind, chipList]);

  return (
    <div className="mt-1 mb-1">
      <div className="text-xs font-bold text-content-muted uppercase tracking-wider mb-1">Suggestions</div>
      <QuickSuggestionsSlot
        desired={desired}
        retrying={retrying}
        onSelectGame={onSelectGame}
        onBrowseMore={() => setBrowseModalOpen(true)}
        onRetry={onRetry}
      />
      {/* 88.9-43 D13c: the press-only polite region — OUTSIDE the slot (which stays free of live
          regions and keeps its height), always mounted and empty-first, written ONLY when a retry
          the person pressed fails again. The host's own polite region in createEvent.js carries
          participant-undo text and is not reused. */}
      <StatusRegion politeness="polite" className="sr-only" message={retryAnnouncement} />
      <BrowseMoreModal
        open={browseModalOpen}
        onClose={() => setBrowseModalOpen(false)}
        groupId={groupId}
        eventId={eventId}
        defaultPlayerCount={playerCount}
        onSelectGame={(game) => {
          onSelectGame(game);
          setBrowseModalOpen(false);
        }}
      />
    </div>
  );
}
