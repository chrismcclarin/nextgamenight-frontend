'use client';
import { useEffect, useRef, useState } from 'react';
import { QRCodeSVG } from 'qrcode.react';
import { Modal } from './Modal';
import { Button } from '../../components/ui/Button';
import { StatusRegion } from '../../components/ui/StatusRegion';
import { logger, errCtx } from '@/lib/logger';

// Copy row G3 (88.6.1-COPY-TABLE.html, ratified 2026-10-04; D-30 placement rule: a hoisted
// constant at the site). Byte-equal to the table; it holds no apostrophe and no ellipsis.
const LINK_COPIED_ANNOUNCEMENT = 'Invite link copied to the clipboard.';
// The caption under the code: pick O-2 B (owner-ratified copy, 2026-11-22, outline rule 14; D-30
// placement rule: a hoisted constant at the site). Byte-equal to the ratified card.
const QR_CAPTION = 'Scan with a phone camera to join this game night.';
// How long the visible label reads Copied! after a successful copy.
const COPIED_LABEL_MS = 2000;
// Copy ruling CR-1 (88.6.1 code review A-25, owner ratified 2026-10-19; D-30 placement rule: a
// hoisted constant at the site; D-32 R8 straight apostrophe). Shared byte-for-byte with the
// FriendInvitePanel twin, which hoists the same constant.
const COPY_FAILED_MESSAGE = "Couldn't copy the link. Press and hold the link to copy it.";

function QRCodeModal({ isOpen, onClose, url, title }) {
  const [copied, setCopied] = useState(false);
  // Bumped once per successful copy; keys the announcement text so a repeat copy re-announces.
  const [copySeq, setCopySeq] = useState(0);
  // CR-1 / A-25: a refused clipboard write; bumped sequence keys the sentence so a repeat
  // failure re-announces (the copySeq idiom).
  const [copyFailed, setCopyFailed] = useState(false);
  const [failSeq, setFailSeq] = useState(0);

  // DECISION Phase 88.6.1-12 (Req 11, copy-confirmation timer): the label timer's handle is
  // HELD IN A REF and cleared before every re-arm, when the dialog closes and on unmount (the
  // FeedbackButton idiom), chosen OVER unmount-only cleanup. Both hosts (EventDayModal and the
  // game detail page) keep this dialog mounted while it is closed, so closing is the common
  // exit: an unmount-only clear would still show a stale Copied! label on a reopen and let the
  // old timer cut a fresh confirmation short.
  // A clipboard write that settles AFTER the dialog closed sets NOTHING (no label, no
  // announcement, no timer): a copy's outcome belongs to the open session in which Copy was
  // pressed. The handler captures the open generation before the await, and the close effect
  // bumps it. REJECTED: letting the late write set the label (the link WAS copied, but a reopen
  // inside 2 s would then show a stale Copied! with the announcement already in the region's
  // first commit, and the late timer would flip the label while the user watches, which breaks
  // the reopen-is-fresh rule and SPEC Edge R11); REJECTED: mirroring the open flag into a ref
  // instead of a generation counter (a write that spans a close AND a reopen would read the ref
  // as open again and land in the new session). Changing any of this is a decision, not a
  // cleanup.
  const copiedTimerRef = useRef(null);
  const openGenerationRef = useRef(0);
  // The failure block (sentence, then link): scrolled into view on each refused copy (C9, O-2 B;
  // see the CR-1 / A-25 marker at the block).
  const failureRef = useRef(null);

  useEffect(() => {
    const node = failureRef.current;
    // jsdom does not implement it, so it is guarded (the src/app/components/ParticipantRow.js idiom).
    if (copyFailed && node && typeof node.scrollIntoView === 'function') node.scrollIntoView({ block: 'nearest' });
  }, [failSeq, copyFailed]);

  useEffect(() => {
    if (isOpen) return;
    openGenerationRef.current += 1;
    if (copiedTimerRef.current) clearTimeout(copiedTimerRef.current);
    copiedTimerRef.current = null;
    setCopied(false);
    setCopyFailed(false);
  }, [isOpen]);

  useEffect(
    () => () => {
      if (copiedTimerRef.current) clearTimeout(copiedTimerRef.current);
    },
    []
  );

  const handleCopyLink = async () => {
    if (!url) return;
    const generation = openGenerationRef.current;
    try {
      await navigator.clipboard.writeText(url);
      if (openGenerationRef.current !== generation) return;
      setCopyFailed(false);
      setCopied(true);
      setCopySeq((n) => n + 1);
      if (copiedTimerRef.current) clearTimeout(copiedTimerRef.current);
      copiedTimerRef.current = setTimeout(() => {
        copiedTimerRef.current = null;
        setCopied(false);
      }, COPIED_LABEL_MS);
    } catch (err) {
      /* DECISION Phase 88.6-33 (AC-2 WIDENED 2026-09-09, level AMENDED by the D2 ruling
         2026-09-13): `logger.info` — a Sentry BREADCRUMB — chosen OVER `logger.error`, which
         AC-2 originally ruled. A clipboard failure is a common, benign user-environment outcome
         (denied permission, insecure context); an event here would flush the Session Replay
         buffer under `replaysOnErrorSampleRate` and buy replay volume the `no-console` milestone
         gate never asked for. `logger.warn` is NOT a cheaper arm — it is `Sentry.captureMessage`
         (src/lib/logger.ts ("Sentry.captureMessage(msg")), also an event.

         THIS RETIRES the clipboard-noise question rather than answering it: there is no
         `captureConsoleIntegration` in `sentry.client.config.js`, so this call is a breadcrumb
         today and stays one. NO new event, NO new replay egress — the egress delta versus today
         is NIL. What the conversion buys is retiring the raw `console.*` for the planning:.planning/ROADMAP.md ("Milestone completion gate (added 2026-06-26)")
         gate. src/app/components/FriendInvitePanel.js ("logger.info('Failed to copy link:'") is the shipped twin of
         this exact shape.

         `errCtx(err)` and never the raw `Error`: `logger.info(msg, ctx)`'s second parameter is
         `ctx?: Record<string, unknown>` (src/lib/logger.ts ("info(msg: string, ctx?: Record<string, unknown>)")), which
         `checkJs: false` cannot catch at a `.js` call site. `errCtx` is the house helper (its
         own `DECISION Phase 88.6-13` marker records that a hand-written `{ name, message }`
         literal at the call site reds `fetchErrorTreatment`'s R1 gate it never touched).
         Converted IN PLACE: this is a catch inside an event handler, not a render body, so no
         latch is needed. */
      logger.info('Failed to copy link:', errCtx(err));
      // CR-1 / A-25: the generation guard above applies to the failure too, so a rejection
      // that settles after the close shows and announces nothing.
      if (openGenerationRef.current !== generation) return;
      if (copiedTimerRef.current) clearTimeout(copiedTimerRef.current);
      copiedTimerRef.current = null;
      setCopied(false);
      setCopyFailed(true);
      setFailSeq((n) => n + 1);
    }
  };

  // size="sm" maps to the legacy `max-w-sm` width. AMENDED Phase 89.6-28 (O-2 B): this modal is no
  // longer freeform. It is the standard dialog: Modal.Header carries the title (the DialogTitle, so
  // Radix wires aria-labelledby, the accessible name) left with the shared close on its line;
  // Modal.Body holds the code, the caption, the two status regions and the failure block; and
  // Modal.Footer holds Close then Copy Invite Link. Esc / focus-trap / aria-modal come from <Modal>.
  return (
    <Modal open={isOpen} onClose={onClose} size="sm">
      {/* Delta review 2026-08-06 (MED): same 44px real-box idiom as Modal.tsx's
            ModalHeader DialogClose — this headerless modal was the one fleet member
            the D1 fix missed.
            88-33 Task 3 (fork 6, UAT row 333): TWO corrections. (1) `leading-none` was
            missing, so the glyph rode the `text-2xl` line-box and sat visibly LOWER than
            the fleet's — that is the walk's "sits LOWER" sighting, and it is why the
            class is here rather than assumed from the shared idiom. (2) The insets move
            from top-1/right-1 to the SAME edge the fleet header's box lands on
            (`px-3 md:px-6` / `py-2 md:py-3`), so a headerless modal's close is not on a
            different edge from every other modal's.

            DECISION Phase 88.6-33 (D48): this `×` STAYS BARE — left byte-unchanged while the
            modal's two other controls migrated to `<Button>` in the same commit. Chosen OVER
            `<Button size="icon" variant="ghost">`, for three independently sufficient reasons:
              1. `.btn`'s UNLAYERED `padding: 0.5rem 1rem` (`src/app/globals.css`, anchor
                 `padding: 0.5rem 1rem;` inside the `.btn {` rule) widens this tuned
                 44px box to roughly 56px and shifts the glyph centre OFF the fleet-header edge
                 the 88-33 Task 3 correction above deliberately set. A layered utility cannot
                 win that back.
              2. A variant-less `<Button>` inherits `defaultVariants: { variant: 'primary' }`
                 (src/components/ui/Button.tsx ("defaultVariants: { variant: 'primary'")) and would paint the purple fill UI-SPEC §3.2 forbids on a bare
                 control; UI-SPEC §3.2's bare-`<button>` row names THIS site as the
                 left-bare arm. AMENDED Phase 88.6.1-12 (W037): this reason bears only on a
                 variant-less primitive, and the alternative rejected above names the ghost
                 variant, so it does not decide the matter on its own; reasons 1 and 3 decide.
              3. `Modal.tsx`'s fleet-header `DialogClose` is bare and is migrated by NO plan in
                 this phase. Migrating this one alone would CREATE a fleet inconsistency rather
                 than close one.
            The glyph itself is ICON sizing (D-02) — it leaves the type scale and is never
            converged.

            RESIDUAL THIS COMMIT CREATES, recorded rather than fixed: with the modal's two other
            controls (Copy Invite Link and the footer Close) on the house focus ring, this `×` is
            the only control here still on the user agent's default outline — its className
            carries no focus utility. That is a CONSISTENCY residual, NOT an AA violation (WCAG
            2.4.7 is satisfied by the UA outline), and it is a DIVERGENCE from the fleet close
            rather than something the fleet shares: `Modal.tsx`'s `DialogClose` DOES carry
            `focus-visible:ring-2 focus-visible:ring-ring`.
            Same kind as the `BrowseMoreModal` stepper residual plan 05 routed under AC-10.
            Reaching for a focus utility here as a "small exception" would edit the very element
            D48 resolves to leave byte-unchanged.

            AMENDED Phase 88.6.1-12 (W037 / IN-304, D-27): as first written, this paragraph
            over-counted the modal's other controls and called the × the only one off the house
            ring, while at that commit the conditional destructive tertiary text control was ALSO
            on the UA outline. 88.6.1-12 deleted that control under D-27 (no host enabled it and
            no caller supplied its handler, so it could never render), which makes the corrected
            sentence above true. QRCodeModal.test.tsx now pins the inventory: three controls,
            exactly one of them without the house ring. The residual's OWNER is Phase 88.9, in
            .planning/deferred/phase-88.9.md under the heading
            "QRCodeModal corner close is the one control on the UA default focus outline",
            routed there because adopting a ring changes the visible focus indicator on a 44px
            box anchored in the dialog corner, which is a look call. Reasons 1-3 above still
            decide that the element stays a bare control. Changing any of this is a decision,
            not a cleanup.

            AMENDED Phase 88.9-29 (owner picks B6a, 88.9-PICKS-B1.json, 2026-11-04, and E8b,
            88.9-PICKS-B4.json, 2026-11-06): the bare close now wears the fleet no-offset ring
            (7.79 light / 8.30 dark on the dialog ground) and the stroked 20px X icon, chosen
            OVER the UA default outline (2.40 light, under 3:1) and the 24px text glyph. Reasons
            1-3 above still decide that it stays a bare control: the Button migration stays
            forbidden. The 88-33 Task 3 correction (1) above (leading-none) leaves with the text
            glyph: the icon is a fixed 20px box centred by inline-flex, with no line box to ride;
            correction (2), the fleet-header insets, is unchanged.
            AMENDED Phase 89.6-28: the ring and 20px icon now come from MODAL_CLOSE_CLASS.

            AMENDED Phase 89.6-13 (codemod): owner pick O-1 = B, 2026-11-22: the ring is the focus-ring
            utility. Only the ring sentence of 88.9-29 changes: its no-offset ring is now the outset
            two-tone ring (2px off the box, measured whole at 320 and 375 in light). The × stays bare;
            reasons 1-3 stand.

            AMENDED Phase 89.6-28 (O-2 B, owner 2026-11-22: 'The standard dialog layout: title left with
            the × on its line ...'): the bespoke bare × is retired for Modal.Header's shared close, which
            is itself a bare control (reasons 1-3 stand: no Button migration); the fleet-inconsistency
            reason 3 now favours this move. */}
      <Modal.Header>{title}</Modal.Header>
      <Modal.Body>
        {/* QR Code: a 4-module white quiet zone (O-2 B, 'the code with a full white border'), the
            default dark-on-white colours in both themes (never inverted: the O-2 card read).
            DECISION Phase 89.6-28 (D06 code size): the code keeps its full 200px at every width, in a
            fit-content block centred by auto margins, chosen OVER the flex centring it had, which let
            the code shrink to the room (measured 165px at the 215px page-zoom width and 137px at 187,
            CI run 45698640190): a shrunk code is a loss of function, while a box that scrolls sideways
            at those widths still shows all of it. Auto margins (not justify-center) so an overflow
            runs to the right, where scrolling reaches it. Changing this is a decision, not a cleanup. */}
        <div className="mx-auto mb-4 w-fit">
          <QRCodeSVG
            value={url || ''}
            size={200}
            level="M"
            marginSize={4}
            title="QR code for the invite link"
          />
        </div>

        <p className="text-content-secondary text-center mb-4">{QR_CAPTION}</p>

        {/* DECISION Phase 88.6.1-12 (copy row G3, D-30; Req 8): the copy outcome on this
            game-night share QR is ANNOUNCED, and the visible Copied! swap on the copy button is
            KEPT, following the FriendInvitePanel twin (DECISION Phase 88.6-22): a label change on
            the focused element is not announced. The polite status region is sr-only for its
            whole life, chosen OVER D-22's sr-only-while-empty prop, which makes the message
            VISIBLE once set and would print the same fact under a button that already says it
            (88.6-22's rejected arm). The text sits in a span keyed on a per-copy sequence, so a
            repeat copy is a new text node and re-announces (SPEC R8 idempotency, the
            EventScheduler idiom), chosen OVER clearing the state at the start of the handler
            (the NextGameNightCard idiom), which would flash the focused button's visible label
            back to Copy Invite Link during the clipboard write. It is announced only after the
            write resolves and only when there is a link, so it never states a copy that did not
            happen. Changing any of this is a decision, not a cleanup. */}
        <StatusRegion className="sr-only">
          <span key={copySeq}>{copied ? LINK_COPIED_ANNOUNCEMENT : ''}</span>
        </StatusRegion>

        {/* DECISION Phase 88.6.1 code review CR-1 / A-25 (owner ratified 2026-10-19): a refused
            clipboard write is SHOWN and ANNOUNCED from a SECOND polite region in the house empty
            shape (srOnlyWhenEmpty: mounted empty, out of flow until it speaks, visible once set),
            chosen OVER reusing the sr-only success region above, whose marker keeps it sr-only for
            its whole life because a visible success would repeat the button's Copied! label; a
            failure has no such twin, so it must be visible. The sentence tells the person to press
            and hold THE LINK, and this dialog otherwise shows only the QR code, so in the failure
            state the URL is rendered as a plain link under the sentence, OUTSIDE the atomic region
            (the URL is data, not copy, and is not read out with the sentence). REJECTED: a
            read-only input (a long-press on an anchor offers Copy Link on both phone platforms).
            Cleared by the next successful copy and on close; a late rejection after the close sets
            nothing (the generation guard). Changing any of this is a decision, not a cleanup.
            AMENDED Phase 89.6-28 (C9; O-2 B): the child renders only on failure, chosen OVER an
            always-mounted empty span, which defeated the empty test and put 24px between the
            buttons. The sentence and link now sit in one plain wrapper at the end of Modal.Body,
            before the footer's Close and Copy Invite Link in DOM and reading order (the order O-2 B
            gives). Each failure scrolls that wrapper into view with block 'nearest' (sentence first
            when it is taller than the visible Body), chosen OVER leaving it below the fold under a
            footer Copy, and OVER moving focus to the link (CR-1 keeps focus on Copy). */}
        <div ref={failureRef}>
          <StatusRegion srOnlyWhenEmpty className="mb-3 text-content-status-error">
            {copyFailed ? <span key={failSeq}>{COPY_FAILED_MESSAGE}</span> : null}
          </StatusRegion>
          {copyFailed && url ? (
            <a
              href={url}
              /* DECISION Phase 89.6-46 (ring-qr-1): G1 rounded-sm and G2 side room paid back by a negative
                 margin OVER a square ring tight on the words — measured: radius 0, ink to ring 2px left,
                 every census cell (S18-qr-copy-refused). A block of auto width grows by the margin, so its
                 words keep their room (owner pick O-1 B, 2026-11-22; rule 10). Changing this is a decision, not a cleanup. */
              className="block mb-3 rounded-sm px-1 -mx-1 text-sm text-content-link underline break-all focus:outline-hidden focus-visible:focus-ring"
            >
              {url}
            </a>
          ) : null}
        </div>
      </Modal.Body>
      {/* DECISION Phase 89.6-28 (O-2): Close before Copy Invite Link in Modal.Footer per the owner's
          O-2 B order and F4's seen-equals-moved-through order, OVER the old stacked body buttons with
          Copy first. Changing this is a decision, not a cleanup.
          88.6-33 (§3.2/§3.3) notes kept as history: Close is `<Button variant="secondary">` and Copy
          `<Button variant="primary">`; `py-2.5` on Copy was DEAD under unlayered `.btn`'s `padding`
          and was deleted. AMENDED Phase 89.6-28: `w-full` and `mb-3` leave both buttons (the footer
          owns the gap and the stacking, F4); `text-center` stays on Copy (`.btn` declares no
          `text-align`). */}
      <Modal.Footer>
        <Button
          variant="secondary"
          onClick={onClose}
        >
          Close
        </Button>
        <Button
          variant="primary"
          onClick={handleCopyLink}
          className="text-center"
        >
          {copied ? 'Copied!' : 'Copy Invite Link'}
        </Button>
      </Modal.Footer>
    </Modal>
  );
}

export default QRCodeModal;
