'use client';

/**
 * Modal — compound dialog primitive (PRIM-02 / D-09).
 *
 * Radix-backed replacement for the hand-rolled `.modal-*` fleet (QRCodeModal,
 * StartPollModal, BrowseMoreModal, ...), which is 0/16 on axe. Radix Dialog
 * supplies the focus trap, Escape-to-close, `role="dialog"` and the
 * `aria-labelledby` wiring from <Modal.Header> (via the underlying
 * DialogTitle). `aria-modal` is set here explicitly (this Radix build does not
 * emit it). Focus RESTORE on close is this primitive's own, NOT Radix's: Radix
 * restores to a `Dialog.Trigger` this primitive never renders, so the restore
 * lives here (`DECISION Phase 88.6-44` below) and, since Phase 88.6.1-20, it
 * is shared with `BottomSheet` and floors instead of dropping focus on <body>.
 *
 * The chrome descends from the legacy `globals.css` `.modal-*` rules but is NOT
 * a 1:1 reproduction of them: the padding was retuned for phone width (fork 6,
 * Phase 88-32 / 88-33). The shipped classes:
 *   - Content: radius 12px, max-h 90dvh, scroll contained to the Body
 *   - Header:  `px-edge-card py-2 md:px-edge-wide md:py-3`, 1px bottom border, title 20px/700
 *   - Body:    `p-edge-card md:p-edge-wide`, flex:1, scroll-y
 *   - Footer:  `px-edge-card py-4 md:px-edge-wide`, 1px top border, justify-end, gap 0.75rem (12); wraps, and
 *              stacks full width in DOM order below the 12rem dialog container (89.6-10 F4)
 *
 * Copy-agnostic: every title/label/CTA is supplied by the consumer; nothing is
 * hardcoded. No `dangerouslySetInnerHTML` — children render as escaped React
 * nodes (T-84-03).
 */

import * as React from 'react';

import { Button, type ButtonProps } from '@/components/ui/Button';
import { Icon } from '@/components/ui/Icon';
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogTitle,
  handleDialogCloseAutoFocus,
  recordDialogOpener,
} from '@/components/ui/dialog';
import { DIALOG_ROLE_SELECTOR } from '@/components/ui/focusPageFloor';
import { DialogAnnouncer } from '@/components/ui/RootAnnouncer';
import { cn } from '@/lib/cn';

export type ModalSize = 'sm' | 'default' | 'lg';

/** size -> max-width. `default` matches the legacy `max-w-lg` modal width. */
export const SIZE_CLASS: Record<ModalSize, string> = {
  sm: 'max-w-sm',
  default: 'max-w-lg',
  lg: 'max-w-4xl',
};

/* The dialog parts' class strings (Phase 89.6-10), exported so three renderers use the SAME
   strings: the parts below, FriendInvitePanel's own header, and the large-text matrix's
   dialog-shell block, which renders them in every cell. One string per line, and SIZE_CLASS
   above is exported for the same reason. Each part's decisions stay at its use site below; a
   change to a string here is a change to every dialog, so read that part's markers first. */
export const MODAL_SHELL_CLASS = 'flex max-h-[90dvh] w-[calc(100%-1.5rem)] flex-col gap-0 overflow-y-auto rounded-[12px] bg-card p-0 md:w-full @container/dialog scroll-p-2';
/* DECISION Phase 89.6-10 (T1b): GR (owner, 2026-11-22: 'A row stays a row while everything in it
   fits whole. When it does not, items stack. Nothing is squeezed, shrunk, cut or broken to avoid
   stacking.'): the close sits beside the title while the title's longest word fits beside it,
   centred on the title block (owner pick E8b), and on its own top row at the right when it does
   not, chosen OVER the UI-SPEC Close row 'sits on the title's first line' (UI-SPEC correction
   R-C2) and OVER a float beside the title (lane D measured Chromium breaking the word beside the
   float). rounded-btn on the close is ring geometry G1 (focus ring only; the close has no fill).
   Why the stacked close may be drawn above the title while it follows the title in the DOM, when
   the F4 footer refuses column-reverse: the close is the header's only focusable, so keyboard
   order equals seen order (Tab reaches the close first either way); a screen reader's swipe reads
   the title, then the close, which is the dialog's own name first, as on open; putting the close
   first in the DOM would make every dialog read Close before its title. Checked on VoiceOver at
   plan 89.6-32. Changing this is a decision, not a cleanup. */
/* DECISION Phase 89.6-31 (modal-close): the close KEEPS the btn-radius corner plan 89.6-10 gave it
   (8px at every text size, so its keyboard ring's outer corner is 12px), chosen OVER the 0.25rem
   small-radius corner this plan was written to add when the close was still square: plan 10 landed
   first, the ring is already rounded (owner pick O-1 B, 2026-11-22; outline rule 10, G1), two
   radius classes on one element conflict, and a 4px corner would change the close ring of every
   dialog a second time. Measured in Customize Group at 320 x 568 / 200%, 375 x 667 / 100% and
   1280 x 800 / 100%, both themes, at rest and after the shell scrolls: radius 8, ring corner 12, no
   container cuts it. The close paints no fill, so only the ring shows the corner. Pinned by
   src/app/components/Modal.test.tsx ("89.6-31 G1: the close ring is rounded and is the house ring")
   and e2e/focus-ring-geometry.spec.ts ("E-01 (89.6-31): the Modal close draws a rounded, whole house ring").
   Changing this is a decision, not a cleanup. */
/* DECISION Phase 89.6-15 (modal-header-edge): every Modal header's and footer's side edge is the
   card edge token (12px, 24px from md; owner pick O-M1 = D, 2026-11-22: 'Edges stay thin (16px page
   edge, 12px card edge)'; HR-9, SPEC A9: every card and bar), chosen OVER leaving the header and
   footer on fixed px-3 / md:px-6 while every card and the Body moved to edge tokens: that rem pair
   doubles at 200% text, takes a phone's width from the title and the footer buttons, and puts both
   out of line with the Body under them. Vertical padding and the footer's F4 stacking are
   unchanged. Pixel-identical at normal text. FriendInvitePanel's header renders this string and
   follows it. Changing this is a decision, not a cleanup. */
export const MODAL_HEADER_CLASS = 'flex flex-wrap-reverse items-center justify-between gap-2 border-b border-border px-edge-card py-2 md:px-edge-wide md:py-3';
export const MODAL_TITLE_CLASS = 'grow basis-[min-content] max-w-full wrap-break-word text-content-primary';
export const MODAL_CLOSE_CLASS = 'ml-auto inline-flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-btn text-content-muted transition-colors hover:text-content-primary focus:outline-hidden focus-visible:focus-ring';
/* DECISION Phase 89.6-46 (ring-modal-1): shared focus-ring utility, inset, with its 4px corner only
   while focused (focus:outline-hidden focus-visible:focus-ring-inset focus-visible:rounded-sm) OVER
   the hand ring plan 13 missed: a Body whose words overflow it and hold no control is a keyboard
   tab stop in Chromium (a focusable scroller), and it drew the browser's own outline — measured
   not-house on the Leave group confirmation (D17) at 375 x 667 / 100% light and dark and 768 x 1024
   / 200% (owner pick O-1 B, 2026-11-22; rule 10). Inset because the shell clips both axes; the
   corner rounds only while focused, so the scrolled words are never clipped at rest. Changing this
   is a decision, not a cleanup. */
export const MODAL_BODY_CLASS = 'relative flex-1 overflow-y-auto p-edge-card md:p-edge-wide @max-[12rem]/dialog:overflow-visible @max-[12rem]/dialog:flex-none scroll-p-2 focus:outline-hidden focus-visible:focus-ring-inset focus-visible:rounded-sm';
export const MODAL_FOOTER_CLASS = 'flex flex-wrap justify-end gap-3 border-t border-border px-edge-card py-4 md:px-edge-wide @max-[12rem]/dialog:flex-col @max-[12rem]/dialog:items-stretch';

/**
 * Outside-dismiss guard (D-09). When the modal is NOT dismissable, cancel the
 * Radix outside-interaction event so an accidental overlay click can't discard
 * in-progress form input (the StartPollModal data-loss case). Radix honors
 * `preventDefault()` on these events and skips its close. Esc is intentionally
 * NOT routed through here — the keyboard close path is never trapped.
 *
 * Exported so the escape-hatch decision is unit-pinned deterministically;
 * Radix's outside-click detection itself is exercised by E2E, not jsdom.
 */
export function preventNonDismissableClose(
  dismissable: boolean,
  event: Pick<Event, 'preventDefault'>
): void {
  if (!dismissable) event.preventDefault();
}

/**
 * Stacked-dialog guard (Phase 88.6.1-43, wave 5 CI gate). An outside interaction whose target
 * sits inside ANOTHER dialog belongs to that dialog, so it is cancelled here and this one stays
 * open. The target may already be detached (the press closed the dialog it sat in);
 * `closest` still walks the detached subtree to that dialog's content.
 *
 * DECISION Phase 88.6.1-43 (wave 5 CI gate; owner answer 3A via plan 88.6.1-22; CI runs
 * 38972642726 / 38976822652): a press inside ANOTHER open or just-closed dialog never dismisses
 * this one, decided HERE in the primitive. MEASURED 2026-10-16 in Chromium at 375x667 with the
 * shipped Modal + ConfirmDialog + useConfirmAction built on production Next's vendored React
 * (18.3.0-canary-178c267a4e-20241218): Radix defers a modal dialog's pointer-down-outside to the
 * click (`deferPointerDownOutside`, @radix-ui/react-dialog 1.1.17). A press on Cancel in a
 * confirm that is a React SIBLING of this dialog (GroupSettings.js "Siblings of the Modal, not
 * children") arms this dialog's outside handler, Cancel's own onClick closes the confirm, this
 * dialog's layer re-renders inside the same click task with the confirm gone from Radix's
 * stack, and the deferred dispatch then reads "pointer events enabled" and closes THIS dialog
 * too. Every dialog stacked on a house Modal was exposed, pending or not: GroupSettings' delete
 * confirm, and ManageMembers' roster beneath its Transfer, Leave, four ConfirmDialog and
 * FriendInvitePanel siblings. Not focus: Radix's modal content already cancels every
 * focus-outside. jsdom runs react-dom 18.2, which re-renders the layer later and so drops the
 * dispatch by accident, which is why a plain click test is green on the broken tree.
 * CHOSEN OVER (b) rendering each stacked dialog as a React child of the one beneath, so Radix
 * counts the press as inside: it fixes one site at a time across eight sibling mounts, and
 * reverses GroupSettings' recorded sibling decision for no gain over a fix in one place.
 * OVER (c) Radix's DismissableLayerBranch around the upper dialog: the branch unmounts with that
 * dialog and leaves Radix's branch set in the same cleanup that was measured to run BEFORE the
 * deferred dispatch, so it is gone exactly when it is needed (reasoned from the measured order,
 * not separately run). OVER (d) a guard on "the press began while a later dialog covered this
 * one": it costs a document listener per open dialog to also cover the upper dialog's OVERLAY,
 * a path MEASURED not exposed (this dialog's deferred listener runs first, while the upper
 * dialog is still live, and is correctly gated). A press on this dialog's own backdrop, with
 * nothing stacked, still dismisses it. Pinned by Modal.test.tsx MS1-MS3 and
 * GroupSettings.test.tsx PC8, both driven through `pressInStackedDialog`
 * (src/test-utils/stackedDialogPress.ts). Removing this guard is a decision, not a cleanup.
 */
export function preventStackedDialogDismiss(
  own: Element | null,
  event: Pick<Event, 'target' | 'preventDefault'>
): void {
  const target = event.target;
  if (!(target instanceof Element)) return;
  const dialog = target.closest(DIALOG_ROLE_SELECTOR);
  if (dialog && dialog !== own) event.preventDefault();
}

/**
 * Escape guard for an EXPANDED combobox (Phase 88.6-57, CR-502). Radix's `useEscapeKeydown`
 * listens on `document` in the CAPTURE phase, so it sees Escape BEFORE the Combobox's own
 * React `onKeyDown` — which therefore cannot stop the dialog from closing. When the keydown
 * originates inside a combobox ROOT (`data-combobox-root`, `Combobox.tsx`) whose input is
 * expanded, cancel it here: Radix checks `defaultPrevented` and skips the dismiss, and the
 * Combobox's own handler (and floating-ui's dismiss) still close the LIST.
 *
 * Scoped to the ROOT, not the input: `role="combobox"` sits on the INPUT, and a trailing
 * control such as `GameComboInput`'s Clear button is a SIBLING inside the same root, so a
 * guard keyed on the input alone lets Escape from that button close the whole Modal while the
 * list is open.
 *
 * The SECOND owner (Phase 88.6.1-20, review r2 #198): a keydown that originates inside an open
 * member pop-up — its floating element carries `data-member-popover` (plan 88.6.1-37) — is the
 * pop-up's Escape. It is cancelled here the same way, scoped by `closest(...)` on the event
 * target, so the pop-up's own floating-ui dismiss closes the pop-up and the dialog stays open.
 * Escape from anywhere else in the dialog still closes it: this is never a blanket Escape block.
 * The name stays `preventComboboxEscape` because `Combobox.tsx` cites it by name.
 */
function preventComboboxEscape(event: Pick<KeyboardEvent, 'target' | 'preventDefault'>): void {
  const target = event.target;
  if (!(target instanceof Element)) return;
  const root = target.closest('[data-combobox-root]');
  if (root?.querySelector('[role="combobox"][aria-expanded="true"]')) {
    event.preventDefault();
    return;
  }
  if (target.closest('[data-member-popover]')) event.preventDefault();
}

/**
 * Initial-focus override (88-05, UI-SPEC §8.7). Radix's default auto-focus takes
 * the first focusable node in the content — which here is the header's close
 * `×`. A destructive confirmation must open with CANCEL focused, so consumers
 * pass the element that should receive focus and this cancels Radix's default.
 *
 * With no ref supplied, Radix's default is left completely alone.
 *
 * Exported so the decision is unit-pinned deterministically, matching the
 * {@link preventNonDismissableClose} idiom directly above.
 */
export function applyInitialFocus(
  ref: React.RefObject<HTMLElement | null> | undefined,
  event: Pick<Event, 'preventDefault'>
): boolean {
  const node = ref?.current;
  if (!node) return false;
  event.preventDefault();
  node.focus();
  return true;
}

export interface ModalProps {
  /** Controlled open state. */
  open: boolean;
  /** Fired when the dialog requests close (Esc, overlay click, close button). */
  onClose: () => void;
  /** Width preset. @default 'default' */
  size?: ModalSize;
  /**
   * When false, overlay/outside-pointer dismissal is defeated so in-progress
   * form input is not lost (D-09, StartPollModal). Esc and the explicit close
   * button still close — only the implicit outside-click is suppressed.
   * @default true
   */
  dismissable?: boolean;
  /**
   * Element focused when the dialog opens, instead of Radix's default (the
   * first focusable node, i.e. the header close `×`). `ConfirmDialog` uses it to
   * put opening focus on Cancel — the safe choice on a destructive gate.
   * Omit for the default behaviour.
   */
  initialFocusRef?: React.RefObject<HTMLElement | null>;
  /**
   * Radix close-autofocus pass-through. Radix moves focus AFTER the dialog
   * unmounts, so a caller that restores focus itself (FeedbackModalProvider's
   * invoker restore, T-87.8-22) must do it HERE with `event.preventDefault()`
   * — restoring in a close() handler runs first and is then clobbered by
   * Radix's default. Omit for the default behaviour — which, since Phase
   * 88.6-44, is a real restore to the element that held focus when the dialog
   * opened (see `handleCloseAutoFocus`). A caller that prevents default keeps
   * full control, exactly as before.
   *
   * Since Phase 88.6.1-20 the handler runs FIRST and there are three outcomes:
   * a handler that prevents default keeps control; a handler that does NOT
   * (FeedbackModalProvider's failure path, when its own focus did not land)
   * falls through to the primitive's restore and floor; with no handler, the
   * restore runs (opener, else the still-open dialog's title, `main h1`, `main`).
   */
  onCloseAutoFocus?: (event: Event) => void;
  /** Extra classes merged onto the dialog content surface. */
  className?: string;
  children?: React.ReactNode;
}

function ModalRoot({
  open,
  onClose,
  size = 'default',
  dismissable = true,
  initialFocusRef,
  onCloseAutoFocus,
  className,
  children,
}: ModalProps) {
  const handleOpenChange = React.useCallback(
    (next: boolean) => {
      if (!next) onClose();
    },
    [onClose]
  );

  // Defeat outside-click dismissal when locked. onPointerDownOutside +
  // onInteractOutside cover the overlay/focus-outside paths; Esc is handled by
  // Radix's onEscapeKeyDown, which we intentionally leave enabled.
  //
  // DECISION Phase 88.6-57 (CR-502, 88.6-REVIEW.md, 2026-09-28): Escape STAYS enabled for
  // the dialog (the `dismissable` contract is unchanged — keyboard is never trapped). The ONE
  // exception is a keydown that originates inside an EXPANDED combobox: that Escape belongs
  // to the combobox (close the suggestions), not the dialog (discard the form) — see
  // `preventComboboxEscape`. Chosen OVER handling it in `Combobox.tsx` (REJECTED: Radix
  // listens on `document` in the capture phase, so the child's React handler runs too late
  // to stop the dialog — the host is the only place that sees the event first). Removing
  // the guard re-opens createEvent's form loss; it is a decision, not a cleanup.
  //
  // AMENDED IN PLACE Phase 88.6.1-20 (#198, review r2, routed from plan 88.6.1-37): "the ONE
  // exception" above is now TWO — an expanded combobox, and an open member pop-up (an Escape
  // whose target sits inside `data-member-popover`, the attribute plan 88.6.1-37 puts on the
  // pop-up's floating element). Same reason, same REJECTED alternative: handling it in the
  // pop-up is too late, because Radix listens on `document` in the capture phase. Every other
  // Escape still closes the dialog.
  //
  // A SECOND guard rides the same two handlers since Phase 88.6.1-43 (wave 5 CI gate): an
  // outside interaction whose target sits inside another dialog never dismisses this one, at
  // any `dismissable` value. See `DECISION Phase 88.6.1-43` on `preventStackedDialogDismiss`.
  const contentRef = React.useRef<HTMLDivElement | null>(null);
  const preventOutsideDismiss = React.useCallback(
    (event: Event) => {
      preventNonDismissableClose(dismissable, event);
      preventStackedDialogDismiss(contentRef.current, event);
    },
    [dismissable]
  );

  /* DECISION Phase 88.6-44 (T-88.6-141, WCAG 2.4.3): the primitive RESTORES FOCUS ON CLOSE to
     the element that held it when the dialog opened, chosen OVER leaving it to Radix — which
     does NOT do this here, contrary to what this file's own docblock assumed until now.

     MEASURED (2026-09-22, @radix-ui/react-dialog 1.1.17 `DialogContentModal`): Radix composes
     the consumer's `onCloseAutoFocus` with its own handler that calls `event.preventDefault()`
     and then `context.triggerRef.current?.focus()`. `FocusScope`'s "restore to the previously
     focused element" is therefore ALWAYS cancelled for a modal dialog, and the replacement
     focuses `Dialog.Trigger` — a component this primitive never renders (every consumer opens
     from its own button and flips `open`), so `triggerRef.current` is null and nothing is
     focused. The measured outcome on every `Modal` consumer without an `onCloseAutoFocus`:
     focus lands on `<body>` after close, and a keyboard or screen-reader user is dropped at the
     top of the page. `FeedbackModalProvider` (T-87.8-22) had already hand-rolled this exact
     restore for ONE consumer; this is the same restore for the fleet, in the one place.

     WHY THE OPENER IS CAPTURED IN `onOpenAutoFocus` and not in an effect: `FocusScope` reads
     `document.activeElement` and dispatches the open-autofocus event BEFORE it moves focus into
     the content, whereas a `useEffect` in this component runs AFTER the child scope has already
     focused the first tabbable (React runs child effects first) and would capture the header
     Close control. `onCloseAutoFocus` fires from a `setTimeout` after unmount, so the opener
     may be gone by then — see the amendment below for what happens then.

     REJECTED: rendering a `Dialog.Trigger` per consumer (22 `Modal` mounts in 18 files —
     `grep -rn -e '^[[:space:]]*<Modal open' -e '^[[:space:]]*<Modal$' src`, test and spec
     files excluded, measured 2026-10-15 — and the opener is often not a single static
     button); REJECTED: each consumer passing its own `onCloseAutoFocus` (the
     FeedbackModalProvider shape times the fleet — the duplication the tenet forbids). A
     consumer that prevents default in its own handler still wins — checked BEFORE the
     restore. Pinned by `Modal.test.tsx` ("returns focus to the opener"); five surface suites
     (plan 88.6-44) assert it against a NAMED trigger. Removing this handler is a decision,
     not a cleanup.

     AMENDED IN PLACE Phase 88.6.1-20 (D-07, W014 / WR-201, AC-15): the restore is now
     `restoreDialogFocus` in `components/ui/dialog.tsx`, SHARED with `BottomSheet` (one copy, so
     the two primitives cannot drift again), reached through `handleDialogCloseAutoFocus`. It
     acts only when focus is LOST (plan 04's `isFocusLost`, D-04's one definition), so a closing
     dialog never moves focus off a live element — a dialog that opened after it keeps focus. It
     checks the OUTCOME (`document.activeElement === opener` after `focus()`), so a removed,
     disabled or hidden opener no longer leaves the user on `<body>`: it FLOORS to the still-open
     dialog's title, then the page's `main h1`, then `main`. The opener ref is cleared on every
     path. The capture stays in `onOpenAutoFocus` for the reason recorded above. A dialog whose
     content holds an auto-focused descendant (React's autofocus prop) captures no opener
     (Radix skips its open event) and floors by decision — REJECTED (f) in
     `DECISION Phase 88.6.1-20` in `dialog.tsx`. */
  const openerRef = React.useRef<HTMLElement | null>(null);

  const handleOpenAutoFocus = React.useCallback(
    (event: Event) => {
      recordDialogOpener(openerRef);
      applyInitialFocus(initialFocusRef, event);
    },
    [initialFocusRef]
  );

  const handleCloseAutoFocus = React.useCallback(
    (event: Event) => handleDialogCloseAutoFocus(event, openerRef, onCloseAutoFocus),
    [onCloseAutoFocus]
  );

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent
        ref={contentRef}
        hideCloseButton
        onOpenAutoFocus={handleOpenAutoFocus}
        onCloseAutoFocus={handleCloseAutoFocus}
        // This Radix build does not emit aria-modal on Content; set it
        // explicitly so the dialog advertises modality to assistive tech.
        aria-modal="true"
        // The Modal a11y label comes from <Modal.Header> (DialogTitle). We do
        // not require a description, so opt out of Radix's describedby warning.
        aria-describedby={undefined}
        onPointerDownOutside={preventOutsideDismiss}
        onInteractOutside={preventOutsideDismiss}
        onEscapeKeyDown={preventComboboxEscape}
        className={cn(
          // Reset shadcn Dialog defaults (grid/gap-4/p-6/bg-background/max-w-lg)
          // to the `.modal-content` chrome: card surface, 12px radius, 90dvh cap,
          // flex column with the Body owning the scroll.
          //
          /* DECISION Phase 88-16 (DEF-88-17-01): `w-[calc(100%-1.5rem)] md:w-full`
             — NOT a bare `w-full`. This is the 87.8 DEC-3 phone gutter, restored
             at the primitive. DEC-3 wrote 12px-per-side into a `@media (width <
             48rem)` rule keyed to the LEGACY overlay class (globals.css), so
             every surface this phase migrates off that class silently loses the
             gutter and goes edge-to-edge at 375px — a Phone-Forward regression
             the whole fleet inherits one migration at a time, which is why no
             single adoption plan could see it. 1.5rem total = 0.75rem/side =
             exactly DEC-3's value; `md:w-full` makes it inert at >=48rem, the
             same breakpoint DEC-3 used, so desktop geometry is untouched.
             Chosen OVER: (a) a horizontal margin/padding, which would either
             fight `translate-x-[-50%]` centering or eat into the content box
             the Body already pads; (b) leaving it to 88-30/88-31 per the
             original deferral, which would ship the regression through UAT.
             A Tailwind utility IS safe here specifically because nothing
             unlayered targets the Radix dialog (`grep -n "radix\|data-\[state\|
             dialog" globals.css` -> no matches) — unlike the `.btn` case DEC-2
             fixed. Reverting to `w-full` re-opens DEF-88-17-01; that is a
             decision, not a cleanup. Pinned by Modal.test.tsx. */
          /* DECISION Phase 88.6-08 (D-30 / W34): the height cap is `90dvh` — the DYNAMIC
             viewport unit — converging the dialog family onto the one unit `BottomSheet`
             already ships (`BottomSheet.tsx`'s `HEIGHT_CLASS`). W34 was the recorded divergence:
             two viewport-unit idioms inside one primitive family.

             (a) CHOSEN OVER `svh`, and `svh` is a real alternative rather than a strawman.
             `svh` pins the SMALL viewport — the one left when mobile browser chrome is
             fully EXTENDED — so the cap never changes while that chrome animates in and
             out, and a dialog sized against it can never be clipped mid-scroll. Its cost
             is the mirror: once the chrome retracts, an `svh` cap leaves real height
             unused on a surface whose whole job is to fit a form. `dvh` tracks the live
             viewport, which is what D-30 locks and what the sheet already uses.

             (b) WHY THE ANSWER DIFFERS FROM A BOTTOM SHEET'S, and why that is not an
             inconsistency. `BottomSheet` is anchored to the BOTTOM edge — precisely the
             edge iOS Safari's dynamic toolbar occupies — so for it the unit choice decides
             whether the rows a person is reaching for sit UNDER the toolbar; that argument
             is written out in `BottomSheet.tsx`'s `DECISION Phase 88.1 (D-06 / C13)`
             marker. `Modal` is CENTRE-anchored and its cap is a max rather than a floor,
             with `Modal.Body` (`ModalBody`, below) owning the scroll, so an over-tall
             viewport estimate costs scroll distance here rather than reachability. Same
             unit, different reason — recorded so the next reader does not conclude the two
             were converged by coincidence.

             (c) THIS IS A DISCLOSURE, NOT AN OBJECTION. D-30 stands, and `BottomSheet`'s
             `dvh` is never reverted — "simplifying" either side back to `vh` re-opens D-06
             and W34 together. Nothing here re-opens the convergence.

             (d) THE SCROLL CONTAINER DOES NOT MOVE. `Modal.Body` (`ModalBody`, below) is
             still the only scrolling region, so `FetchErrorBanner`'s §6.2 placement rule — top of
             the surface's scroll container, above the first content element — is
             unaffected by the unit change. RESEARCH § Assumptions Log A7 flags a
             scroll-container change as the thing that would silently move it.
             AMENDED Phase 89.6-11 (O-8): below the 12rem dialog container the shell, not the Body, is
             the scroll container (owner pick O-8 = C, 2026-11-22). The §6.2 rule this sentence
             protects still holds: the banner stays first in the content region, inside the scroll
             container, and is on screen when the dialog opens. At 12rem and over this sentence
             stands as written.

             (e) THE OTHER SIDE, now closed (historical): when this marker was written,
             `BottomSheet.tsx`'s dvh marker still called `Modal` the known-divergent
             sibling in the present tense. Plan 88.6-37 amended that sentence in place, and
             plan 88.6.1-20 (W072) finished the job by marking its last present-tense
             paragraph historical. Both sides now record the convergence.

             Gated by `Modal.test.tsx`: the rendered shell carries `max-h-[90dvh]`, and a
             comment-stripped scan of this file finds no viewport-height unit but `dvh`. */
          /* Phase 89.6-10: the string both markers above describe is MODAL_SHELL_CLASS, at the top of this file. */
          /* DECISION Phase 89.6-10 (dialog-container): the shell is the inline-size container named
             dialog, so the dialog switches into its large-text-on-a-phone form at one rem width
             (12rem) for its parts (the footer here, the Body in plan 89.6-11's O-8 C), chosen OVER
             a media query (it cannot see the text size, HR-4) and OVER a per-part threshold. The
             shell's width never depended on its content (a percentage or md:w-full, capped by
             SIZE_CLASS), so the containment moves nothing; the transform already made it the
             containing block for fixed descendants. Changing this is a decision, not a cleanup. */
          /* DECISION Phase 89.6-11 (O-8): owner pick O-8 = C, 2026-11-22 ('The whole dialog scrolls as
             one page only at large text on a phone; normal text looks exactly as today'): the shell
             scrolls (overflow-y-auto) and, below the 12rem dialog container, the Body gives up its
             own scroll so header, notice, Body and footer scroll as one page and every control can
             be reached by a finger (GR: scrolling down is fine). Chosen OVER the whole sheet always
             (B: title, notice and footer scroll away on every phone at every size), OVER a sticky
             title bar (287px of a 511px sheet), and OVER shrinking padding (the Body was still
             125px). At 12rem and over the Body is the only part that scrolls, as before, and the
             shell never has a scroll range (its content fits because the Body shrinks). Changing
             this is a decision, not a cleanup. */
          /* DECISION Phase 89.6-11 (BP-5): both scroll boxes carry scroll-padding 0.5rem (scroll-p-2), so a
             control focused or scrolled to at a scroll edge keeps room for its focus ring, chosen
             OVER the Body only (below the 12rem dialog container the shell is the box that scrolls)
             and OVER padding the footer (it would change the look at rest). Scroll padding moves
             nothing until something is scrolled into view. Changing this is a decision, not a
             cleanup. */
          MODAL_SHELL_CLASS,
          SIZE_CLASS[size],
          className
        )}
      >
        {children}
        {/* DECISION Phase 88.9-52 (A-47): every house Modal carries its own announcer region, the
            LAST child of the dialog content, chosen OVER leaving save outcomes to the root
            announcer alone. MEASURED 2026-11-16 on the owner's iPhone with VoiceOver, on
            production: Role updated was not spoken while Manage Members stayed open (the root
            region sits outside this aria-modal dialog). The region is empty until the announcer
            store hands it words, and it takes them only while this dialog is the top open one;
            the routing and what was rejected are in
            src/components/ui/announcer.ts ("DECISION Phase 88.9-52 (A-47): while a house dialog is open"). It sits here, a
            sibling of Header / Body / Footer and outside the scrolling Body, so its 1px sr-only
            box can never scroll the Body to a blank spot, and LAST so the header stays the first
            child and the Close control the first Tab stop. It is not focusable and has no id, so
            the focus trap and the aria-labelledby wiring never see it. Removing it, or moving it
            out of the dialog content, is a decision, not a cleanup. */}
        <DialogAnnouncer open={open} />
      </DialogContent>
    </Dialog>
  );
}

export interface ModalHeaderProps {
  /** Title content — rendered as the DialogTitle (drives `aria-labelledby`). */
  children: React.ReactNode;
  className?: string;
  /**
   * PRESENTATION ONLY (88-33 Task 4, createGroup pending-window): renders the
   * close `×` as unavailable — `aria-disabled` + dimmed styling — while a
   * consumer's own `onClose` guard is suppressing close. The click still routes
   * through Radix -> onClose exactly as before; nothing is gated HERE. The
   * actual close suppression lives in the consumer (createGroup.js gates its
   * onClose while a create is in flight) so Esc/×/outside-click stay uniform.
   * This prop must never grow behavior: trapping close at the primitive would
   * reopen the WCAG 2.1.2 No Keyboard Trap decision for all 22 `Modal` mounts in
   * 18 files (`grep -rn -e '^[[:space:]]*<Modal open' -e '^[[:space:]]*<Modal$' src`,
   * test and spec files excluded, measured 2026-10-15).
   * @default false
   */
  closeDisabled?: boolean;
  /**
   * PRESENTATION ONLY (88-33 Task 9): extra classes merged onto the close (X icon)
   * button; the icon strokes in currentColor, so a text colour here colours it. Exists for consumers whose × carries a deliberate accent (createGroup's
   * error-red ×, UAT row 283 — the owner's replacement for its removed red Close
   * button). Never grows behavior.
   */
  closeClassName?: string;
}

/**
 * Header: `px-edge-card py-2 md:px-edge-wide md:py-3` (the Body's horizontal scale), 1px bottom border,
 * title 20px/700, 44px Close.
 */
function ModalHeader({ children, className, closeDisabled = false, closeClassName }: ModalHeaderProps) {
  return (
    <div
      /* DECISION Phase 88-33 Task 3 (fork 6, RULED 2026-08-17; UAT rows 299/308/313): the header
         takes the BODY's horizontal scale (`px-3 md:px-6`), chosen OVER keeping its own flat
         `px-6` and OVER widening Body back to match the header.

         THE MISALIGNMENT: header `px-6` (24px) against Body's `p-3` (12px) indented the title
         12px past the field labels underneath it at 375px — a visible step at the top of every
         one of the 19 `Modal.Header` call sites in 16 files
         (`grep -rn '^[[:space:]]*<Modal\.Header' src`, test and spec files excluded, measured
         2026-10-15). Fork 6 ruled ONE shared horizontal scale, fixed at the primitive rather
         than per consumer.

         VERTICAL: `py-5` (20px) is now `py-2 md:py-3`. The 44px close box — not the padding —
         sets the header's floor (88-CODE-REVIEW D1, see the marker below), so the old 20px was
         pure dead space at phone width. Measured header height at 375px: 85px -> 61px (44px box
         + 2x8px padding + the 1px rule); desktop 85px -> 69px. Growing these back re-opens both
         the alignment step and the phone-height budget.

         AMENDED Phase 88.9-52 (R4 B3, round 4, 2026-11-18; the re-shoot r4-m: in Manage Members at
         320 with 200% text the close button's focus box ran past the dialog's right edge). The
         title is a flex item that could not shrink below its longest word, so that word plus the
         88px close box were wider than the 224px the header has there, and the close box was
         pushed out to the right, under the shell's clip. Now the title may shrink (min-w-0) and
         breaks inside a word only when that one word cannot fit (wrap-break-word), the close box
         never shrinks (shrink-0), and the two keep 8px apart (gap-2). CHOSEN OVER wrap-anywhere
         on the title (it would let a title break mid-word wherever the line ends) and OVER
         letting the close box shrink (it is the 44px floor of 88-CODE-REVIEW D1). A title whose
         words fit beside the close box, every title at ordinary text, is laid out as before.
         Arithmetic on the class sizes; the rendered proof is
         e2e/manage-members-refresh.spec.ts ("G4 (88.9-52): the member menu is whole").

         AMENDED Phase 89.6-10 (T1b): measured at 320 with 200% text, the rule above gave the title
         118px beside an 88px close, so wrap-break-word broke every word of Manage Group Members
         (research lane D F-D1). Now the header wraps reversed, the title's basis is its longest
         word and it grows, and the close keeps its line with ml-auto: when the longest word cannot
         sit beside the close, the close moves to its own row ABOVE the title and the title takes
         the whole row; a word breaks only when it is wider than that row. The title carries
         max-w-full and no min-w-0 (HR-2: the automatic minimum is clamped by the max-width, so the
         word30 case still breaks at the row), chosen OVER lane D's min-w-0. The close box is 44 CSS
         px at every text size and its icon follows the text up to 32px (owner pick O-M4 = Fixed+,
         2026-11-22: 'The box stays 44px, and the icon inside grows with the text up to 32px'),
         chosen OVER the rem box that doubled to 88px. The CHOSEN OVER wrap-anywhere reasoning above
         stands as history. The rendered proof is the dialog-shell block of
         e2e/large-text-blocks.spec.ts ("DECISION Phase 89.6-10 (dialog-shell-block)").

         Phase 89.6-10: the header, title and close strings these markers describe are
         MODAL_HEADER_CLASS, MODAL_TITLE_CLASS and MODAL_CLOSE_CLASS, at the top of this file.

         AMENDED Phase 89.6-15 (modal-header-edge): the BODY's horizontal scale is now the edge-token
         pair, and the header follows it. */
      className={cn(MODAL_HEADER_CLASS, className)}
    >
      <DialogTitle className={MODAL_TITLE_CLASS}>
        {children}
      </DialogTitle>
      {/* 88-CODE-REVIEW D1 (2026-08-06): 44px REAL box (min-h-11/min-w-11, the KebabMenu/88-28
          idiom) over a pseudo-element hit extension — assertMin44 in e2e/touch-targets.spec.ts
          measures boundingBox(), which ::after never changes (the recorded 88-28 decision —
          that spec's own "WHY NOT `boundingBox()`" note). The bare glyph measured ~15x24px,
          below even WCAG 2.5.8's 24px, on all 19 `Modal.Header` call sites in 16 files (the
          same grep as the header marker above, measured 2026-10-15). Header grows ~68px ->
          ~84px.
          DECISION Phase 88.9-29 E8b: a stroked 20px X icon over the 24px text glyph (owner pick
          E8b, 88.9-PICKS-B4.json, 2026-11-06) — one close icon on every dialog; the 44px box is
          unchanged.
          AMENDED Phase 89.6-10: the 44px box is now px (O-M4 Fixed+); it still never changes
          boundingBox to below 44. */}
      {/* 88.6.1 code review A-44: `data-modal-close` is the STABLE hook a consumer uses to ask "is
          focus still on the header close?" (createEvent.js's late initial focus), so no consumer
          matches the label text, which a rename or translation would silently break. Removing it is
          a decision, not a cleanup. */}
      <DialogClose
        data-modal-close=""
        aria-label="Close"
        aria-disabled={closeDisabled || undefined}
        className={cn(
          MODAL_CLOSE_CLASS,
          // Unavailable presentation only — stays focusable (a real `disabled`
          // would drop keyboard focus mid-interaction); the consumer's onClose
          // guard is what makes the click inert. See `closeDisabled` doc above.
          // Round 3 #39: NO element opacity — it composited this glyph's muted ink
          // at 50% over the modal ground, under 4.5:1, on a control that stays
          // active (the same defect HIGH-A removed from `.btn`). The gated look is
          // the resting muted ink with the hover step removed and the cursor;
          // tokenContrast test 53 now scans src/** for aria-disabled + opacity-*.
          closeDisabled && 'cursor-not-allowed hover:text-content-muted',
          closeClassName
        )}
      >
        <Icon name="X" size={20} strokeWidth={2} followText />
      </DialogClose>
    </div>
  );
}

export interface ModalBodyProps {
  children: React.ReactNode;
  className?: string;
}

/** Body: `p-edge-card md:p-edge-wide`, flex:1, scroll-y (the only scrolling region), positioned (R4 L3). */
function ModalBody({ children, className }: ModalBodyProps) {
  return (
    /* DECISION Phase 88-32 ruling 6 (DEF-88-30-03): Body defaults to `p-3 md:p-6` —
       chosen OVER the flat `p-6` it shipped with. Same ruling shape as 88-24's card
       idiom: 24px per side put the fleet at 72px of horizontal loss against the 75px
       phone budget at 375px; 12px on phone drops it to 48 with real margin, and
       matches the one consumer (createEvent, 87.8 DEC-3) that was already overriding.
       Widening the phone default back to `p-6` is a decision, not a cleanup.
       COMPOSITION RULE (delta review 2026-08-06, HIGH): a two-breakpoint default means
       padding overrides must cover BOTH buckets — twMerge collapses per-modifier, so a
       bare `p-0` removes `p-3` but leaves `md:p-6` winning at desktop. Zero-padding
       consumers write `p-0 md:p-0`; longhand overrides write both too (`pt-4 md:pt-4`).
       AMENDED Phase 89.6-15 (O-M1-sites): the default is now p-edge-card md:p-edge-wide (owner pick
       O-M1 = D, 2026-11-22: 'Edges stay thin (16px page edge, 12px card edge)'), the same 12px / 24px
       at normal text; cn registers the edge keys (src/lib/cn.ts), so the composition rule above holds. */
    /* DECISION Phase 88.9-52 (R4 L3, round 4, 2026-11-18): the Body is POSITIONED (`relative`),
       chosen OVER `overflow-clip` on the shell and OVER one `relative` per consumer.
       THE DEFECT (the fleet form of G5): a screen-reader-only box is position absolute, and an
       absolute box is laid out against its nearest positioned ancestor. The Body scrolled but
       was not positioned, so every such box a consumer rendered in it (a busy button's spoken
       suffix, an `sr-only` status region, the feedback form's `sr-only` file input) was laid
       out against the SHELL: it did not scroll with the Body's content, and in a dialog taller
       than the 90dvh cap it sat below the shell's foot, which made the clipping shell
       scrollable. A focus on such a box, a find-in-page or a scrollIntoView could then slide
       the shell up by its header and leave a blank band at its foot (measured on the event
       dialog by the after-build capture; G5 fixed that one dialog locally).
       WHY `relative` HERE: the boxes now belong to the Body's scrolled content, so they travel
       with the words they describe, the shell has nothing below its foot to scroll to, and a
       focus on a clipped control scrolls the BODY to it, which is what the person needs.
       WHY NOT `overflow-clip` ON THE SHELL: it stops the shell scrolling but leaves every box
       where the unscrolled content put it, so a focused `sr-only` control still would not
       bring its visible label into view; and it changes what kind of box the shell is (no
       longer a scroll container), which three markers and two cites describe as
       `overflow-hidden` (the D-30 marker above, EventScheduler's edge-scroll note,
       usePaintGesture's). WHY NOT PER CONSUMER: one per dialog, and the next box added
       escapes again (G5's own reason).
       WHAT CANNOT CHANGE BY THIS (census 2026-11-18, by reading, not rendered): `relative`
       with no offset moves nothing and makes no stacking context. Every absolute box WITH an
       offset under a Body already had a positioned ancestor of its own inside the Body (the
       kebab list, the combobox list and clear control, the star picker, the name counter in
       createGroup, the scheduler overlay; QRCodeModal already passed `relative` to its Body),
       so none re-anchors. Sticky bars inside a Body stick to the scrolling box, positioned or
       not. The kebab's fit-on-open reads overflow, not position. Focus rings were clipped by
       the Body before and are clipped by it now.
       Pinned by this dialog's own test, "L3: an sr-only box straight in the Body, and one
       nested in it, are held by the Body". Removing `relative` is a decision, not a cleanup.
       AMENDED Phase 89.6-11 (O-8): the shell is now overflow-y-auto, so the WHY NOT overflow-clip
       paragraph's 'described as overflow-hidden' is history; the shell is still a scroll
       container, which that paragraph requires, and the positioned Body still holds every
       sr-only box.
       Phase 89.6-10: the string these markers describe is MODAL_BODY_CLASS, at the top of this file. */
    <div className={cn(MODAL_BODY_CLASS, className)}>{children}</div>
  );
}

export interface ModalFooterProps {
  children: React.ReactNode;
  className?: string;
}

/** Footer: `px-edge-card py-4 md:px-edge-wide`, 1px top border, justify-end, gap 0.75rem (12). */
function ModalFooter({ children, className }: ModalFooterProps) {
  return (
    <div
      /* 88-33 Task 3 (fork 6): the footer rides the SAME horizontal scale as the header and
         body — otherwise the footer's actions sit on a third, different left/right edge at
         phone width. Vertical padding is unchanged; the footer has no 44px box driving it.
         Phase 89.6-10: the string this note describes is MODAL_FOOTER_CLASS, at the top of this file.
         AMENDED Phase 89.6-15 (modal-header-edge): the footer's side edge is the edge-token pair, the
         same as the header and Body.
         DECISION Phase 89.6-10 (F4): owner pick F1-F3 = F4, 2026-11-22 ('At large text on a phone
         the buttons stack full width, Cancel on top, the action below: the order you see is the
         order a keyboard or screen reader moves through'): below the 12rem dialog container the
         buttons stack full width in DOM order; above it they sit in a row that wraps only when they
         do not fit (GR). Chosen OVER column-reverse or an order utility, which put the confirming
         button on top while focus still reached Cancel first (seen order differing from
         moved-through order: WCAG 1.3.2 and 2.4.3, technique C27), and OVER the no-wrap row that
         pushed Cancel off the left edge under the shell's clip (research F-D3). ConfirmDialog
         inherits it: its Cancel is the first child (CT-2c) and a full-width confirm keeps one width
         at the live edge (X69 width). Changing this is a decision, not a cleanup. */
      className={cn(MODAL_FOOTER_CLASS, className)}
    >
      {children}
    </div>
  );
}

export type ModalActionVariant = 'primary' | 'secondary' | 'danger';

/* DECISION Phase 88.6-08 (D-08): `Modal.Action` RENDERS THE `Button` PRIMITIVE.

   RETIRED WITH THIS CHANGE: the module-private variant map that used to sit on this line —
   named `ACTION_CLASS`, a `Record<ModalActionVariant, string>` holding `btn-primary`,
   `btn-secondary` and `btn-danger` — and the `cn('btn', …)` call it fed, which was the
   tree's SECOND `.btn` emitter after `Button`'s cva base. The name is spelled out here on
   purpose: the project's DECISION convention is greppable, and a future reader asking why
   the variant map vanished will search for it. (This retirement is gated on
   COMMENT-STRIPPED source in `Modal.test.tsx`, not by a raw `git grep`, precisely so a
   faithful marker and a passing gate are not mutually exclusive.)

   CHOSEN OVER: exempting `ModalAction` as a second primitive and keeping the map here.
   That arm expresses the variant mapping in two places — the house duplication tenet's
   explicit target — and leaves the phase's `.btn` emitter census permanently non-zero, so
   it could never honestly reach one emitter. The swap DELETES a map rather than
   translating one because `Button.tsx`'s docblock records that its variant names were aligned
   with `ModalActionVariant` "so the later adoption plans are a mechanical swap": the three
   entries matched 1:1 (primary/secondary/danger), byte-identically.

   `ModalActionVariant` STAYS EXPORTED with the same three members. Narrowing it to
   `Button`'s `VariantProps` would move the public API that the 14 call sites and
   `ModalActionProps` read, and this swap's own constraint is that no call site changes.

   WHAT THE 14 CALL SITES GAIN — all three are on UI-SPEC §1.2's closed list of sanctioned
   visible deltas; none is new:
     V-1  a 44px height floor at DESKTOP too (`min-h-11` on `Button`'s cva base). Phone was
          already floored by the unlayered `.btn` `@media (width < 48rem)` rule.
     V-2  hover elevation — INHERITED ALREADY NARROWED, not introduced here. THIS FILE
          AUTHORS NO HOVER TOKEN. The lift lives on `Button`'s base as
          `enabled-hover:shadow-theme-md` (plan 06), and plan 05's `enabled-hover`
          `@custom-variant` (the `@custom-variant enabled-hover` block in `globals.css`)
          compiles inside a hover-capability media query and excludes BOTH `:disabled` and
          `[aria-disabled='true']`. So the GATED footer actions do not lift: a hover lift on
          a gated dialog action would be a regression, never a sanctioned V-2 delta. Re-derived
          2026-10-15 (plan 88.6.1-20), named by file and label because later 88.6.1 plans edit
          these files: `DangerZoneDeleteAccount.tsx` "Delete my account" and its Cancel;
          `StartPollModal.js` Cancel and "Start poll"; `GroupSettings.js` "Save Changes";
          `ManageMembers.js` the transfer pair (Cancel, "Transfer ownership") and the leave
          pair (Cancel, "Confirm Leave"). Each is gated by the native `disabled` attribute or
          by `aria-disabled` (the account-deletion Cancel, today), and `enabled-hover`
          excludes both, so none of them lifts while gated — whichever gate a later plan
          moves it onto (D-35 / D-39).
     V-3  the house focus ring, whose ONE home is `Button`'s cva base (plan 05, ARM A).

   NO `size` PROP IS ADDED. Dialog footer actions are `size="default"` per UI-SPEC §3.3,
   which caps the `sm` rung at two named adopters; a third `sm` consumer is a decision.

   THE `ref` IS FORWARDED, and that is not scope creep. `ModalAction` was a plain function
   component, so on React 18 a caller's `ref` was silently dropped — which made this file's
   own contract in `applyInitialFocus`'s docblock ("A destructive confirmation must open
   with CANCEL focused") UNREACHABLE through `Modal.Action`. `ConfirmDialog.tsx` gets CANCEL
   focus only because it uses a bare `<Button ref={cancelRef}>` instead, while
   `DangerZoneDeleteAccount.tsx`'s Cancel IS a `Modal.Action` and that file passes no
   `initialFocusRef` at all. `Button` is already `forwardRef`, so this is purely additive,
   and it was a LATENT gap rather than a live regression: zero `Modal.Action` sites passed
   a `ref` then (measured 2026-09-16 — `grep -rn 'Modal.Action' src | grep -c 'ref='`
   returned 0 across all 32 matched lines). Re-read 2026-10-15 (plan 88.6.1-20), site by
   site: one does now — `DangerZoneDeleteAccount.tsx`'s Cancel (`cancelActionRef`), which
   that file focuses itself. That one-line grep cannot see it (its `ref=` sits on the line
   after the opening tag), so it is no longer a valid census.

   WHAT THE ref DOES NOT DO: it changes no call site's behaviour today, and this plan wires
   no `initialFocusRef` anywhere. That wiring is ROUTED, not done: plan 30 owns
   `DangerZoneDeleteAccount.tsx` and plan 19 owns `ManageMembers.js`; `StartPollModal.js`
   already passes its own (`initialFocusRef={deadlineInputRef}` on its `<Modal>`). This is
   also NOT the `DialogContent` ref plan 30 routes — that is a different target (the dialog
   content container, not the footer action) — and D52's mechanism is untouched.

   Re-pointing this back at a bare `<button>` with a local variant map is a decision, not a
   cleanup. */
export interface ModalActionProps
  extends React.ButtonHTMLAttributes<HTMLButtonElement>,
    Pick<ButtonProps, 'busy' | 'busySuffix'> {
  /** Visual intent. @default 'primary' */
  variant?: ModalActionVariant;
}

/**
 * Footer action button — the `Button` primitive behind this file's stable API. Copy via
 * children. The `danger` rung is the destructive-footer affordance (maps to
 * `--color-error` through `.btn-danger`).
 */
const ModalAction = React.forwardRef<HTMLButtonElement, ModalActionProps>(
  function ModalAction({ variant = 'primary', className, type = 'button', ...props }, ref) {
    // `type` is forwarded explicitly even though `Button` also defaults it to 'button':
    // a caller overriding it to 'submit' (StartPollModal's poll form) must keep that value.
    return (
      <Button
        ref={ref}
        variant={variant}
        type={type}
        className={className}
        {...props}
      />
    );
  }
);

// Preserves the devtools name the plain function component gave for free — a bare
// `forwardRef` wrapper renders as "ForwardRef" in the component tree.
ModalAction.displayName = 'ModalAction';

export const Modal = Object.assign(ModalRoot, {
  Header: ModalHeader,
  Body: ModalBody,
  Footer: ModalFooter,
  Action: ModalAction,
});
