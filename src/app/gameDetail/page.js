'use client';

import { Fragment, useState, useEffect, useRef, useCallback, useMemo } from 'react';
import { useSearchParams, useRouter } from 'next/navigation';
import Link from 'next/link';
import { useUser as Auth } from '@auth0/nextjs-auth0/client';
import { eventsAPI, gameReviewsAPI, groupsAPI, gamesAPI, rsvpAPI, suggestionsAPI, invitesAPI, eventBringsAPI, API_BASE_URL, ApiError } from '../../lib/api';
import { isUuid } from '../../lib/isUuid';
import { collapseBlankLines } from '../../lib/collapseBlankLines';
import { hasStarted, isNightNotOver } from '../../lib/upcomingEvents';
import { formatScore } from '../../lib/formatScore';
import CreateEvent from '../components/createEvent';
import RsvpSection from '../components/RsvpSection';
import BallotSection from '../components/BallotSection';
import BringGamePicker from '../components/BringGamePicker';
import BringSummary from '../components/BringSummary';
import GameSuggestionCard from '../components/GameSuggestionCard';
import QRCodeModal from '../components/QRCodeModal';
import { Modal } from '../components/Modal';
import { formatDate, formatDateTime, formatDuration, formatTime, formatLongDate, dateOnlyDayStart, dateOnlyDayEnd } from '../../lib/datetime';
import { useTimezone } from '../components/TimezoneProvider';
import TimezoneNudgeBanner from '../components/TimezoneNudgeBanner';
import SafeImage from '../components/SafeImage';
import ClickableMemberName from '../components/ClickableMemberName';
import { useFriendshipStatus } from '../components/FriendshipStatusProvider';
import StarRatingPicker from '../components/StarRatingPicker';
import { FormField } from '../components/form/FormField';
import { useSelfIdentity } from '../../lib/hooks/useSelfIdentity';
import { selfIdentityErrorSource } from '../../lib/hooks/selfIdentityErrorSource';
import { logger, errCtx } from '../../lib/logger';
import { useFetchErrorState, getFetchErrorMessage } from '../../components/ui/useFetchErrorState';
import { useSignInRedirect } from '@/lib/hooks/useSignInRedirect';
import {
    FetchErrorBanner,
    RefreshFailedNotice,
    RetainedContentFocusGuard,
    SectionLoadFailedNotice,
    useRetainedContent,
    isAccessOrGoneError,
} from '../../components/ui/FetchErrorBanner';
import { Button } from '../../components/ui/Button';
import { ReservedLabel } from '../../components/ui/ReservedLabel';
import { Heading } from '../../components/ui/Heading';
import Pill from '../../components/ui/Pill';
import { Input, Textarea, SelectControl } from '../../components/ui/Input';
import { ConfirmDialog } from '../../components/ui/ConfirmDialog';
import { useConfirmAction } from '../../components/ui/useConfirmAction';
import { useFocusRecovery } from '../../components/ui/useFocusRecovery';
import { StatusRegion } from '../../components/ui/StatusRegion';
import KebabMenu from '../components/KebabMenu';
import { toast } from 'sonner';

// Phase 65-02: small helper that renders a colored RSVP-status indicator.
// status is one of 'yes' | 'maybe' | 'no' | null/undefined (no response).
// DECISION Phase 88-27 (D-32 bucket A): `yes` is the censused row (its tint was stripped by 87.7);
// `maybe` was NOT, and was converged anyway. Chosen OVER touching only the censused branch, which
// would have left one map of three siblings speaking two vocabularies — and the branch left behind
// was `bg-amber-100 text-amber-700`, light-only raw-palette literals on a card that flips to
// `#232d3e` in dark mode, i.e. already broken there. Warning is how every other surface in the app
// renders an RSVP maybe (RsvpSection's statusConfig, rsvp/[token]'s config map). Reverting `maybe`
// to raw amber is a decision, not a cleanup.
// AMENDED Phase 88.9-63 (X17a + owner ruling Q1 A1, 2026-11-14): yes, no and maybe take the pill
// family. Maybe LEAVES the warning family on this pill only, onto the amber pair it shares with
// Guest, because the warning fill stands 1.30 off the dark card (family floor 1.50: the pill
// blended into the card, 52-X17), chosen OVER keeping the pill on warning with the X21b box.
// 'Warning is how every other surface in the app renders an RSVP maybe' still holds everywhere
// else: the selected Maybe RSVP button (rsvpStatusConfig activeBg) and RsvpCount stay on warning,
// so this pill and that button are two different yellows, and a person who is both Maybe and
// Guest shows two same-coloured pills — both accepted by the owner. Putting this pill back on
// warning is a decision, not a cleanup.
/* DECISION Phase 88.9-52 (W26, fixer's reading of the look item, veto open): once the night has
   started a person with no reply shows NO pill, chosen OVER the shipped "No reply" on every chip
   of a finished night (RSVP closes at the start, so the pill described nothing anyone could act
   on) and OVER dropping every RSVP pill after the start (Going / Maybe / No are a record of what
   was said). The same hasStarted clock as the Share Game QR gate (X42). Bringing the pill back on
   a started night is a decision, not a cleanup.
   AMENDED Phase 89.6-28 (X42): the Share Game QR gate now reads isNightNotOver; this pill keeps
   hasStarted (P-5 No change), so the two clocks differ on purpose. */
function RsvpStatusPill({ status, nightStarted = false, inText = false }) {
    const map = {
        yes: { label: 'Going', tone: 'green' },
        maybe: { label: 'Maybe', tone: 'amber' },
        // D-15 (88.6-18): `text-content-muted` on `bg-surface-muted` measures 4.3725, below AA.
        // `text-content-secondary` measures 6.9620 on the same ground.
        // AMENDED Phase 88.9-63 (X17a): No reads the neutral pair, 7.35 / 6.96.
        no: { label: 'No', tone: 'neutral' },
    };
    /* `whitespace-nowrap` below is a D-01 FOLD MITIGATION, not decoration. MEASURED in Chromium
       at 375px over the compiled stylesheet: at 10px "NO REPLY" fitted one line inside the
       width-capped chip; folded up to 12px it wrapped mid-phrase and took the chip from 27.33px
       to 46px tall. D-01 names a 375px screenshot check as a GATE on this fold, and this is what
       that gate found. The two-word badges — this one and "New Player" — are the only ones that
       can wrap; every other badge on this surface is a single word.
       AMENDED Phase 88.9-63 (X16): sentence case; nowrap kept; 375 re-measure at the capture.
       AMENDED Phase 89.6-30 (N04): owner pick N04 = B (2026-11-22, after holding the card: 'I feel that they are off, but I'm not well versed enough to say why or for what reason'): every tag beside a name renders through src/components/ui/Pill.tsx ("export const PILL_BOX") in one 20px box at regular weight, the reply tag last, and You is written (You) in plain grey words. [The no-break is no longer written here: it lives in the block, for every fixed-word tag, and the map below names a tone, not a class pair.]
       AMENDED Phase 89.6-44 (owner ruling TC-A, 2026-11-27): the reply tag has two holders. The See-all row is a line of text and passes inText, so the tag is drawn in the block's line-tall box like the row's other tags (the marker is at src/components/ui/Pill.tsx ("DECISION Phase 89.6-44 (TC-A, tag centring)")); the attendee chip is a flex row, which centres its tags itself, and passes nothing. */
    if (!status) {
        if (nightStarted) return null;
        return <Pill tone="neutral" inText={inText}>No reply</Pill>;
    }
    const m = map[status] || map.no;
    return <Pill tone={m.tone} inText={inText}>{m.label}</Pill>;
}

// Phase 65-02: compact strip chip for the upcoming-event view. Shows the
// participant name (clickable for non-custom users), RSVP indicator, role
// badge, and a 🎲 if they're bringing a game. The full per-row Remove
// control lives in the See-all modal — chips never expose Remove.
// Phase 71.1-02 Blocker 3 fix: also render Guest pill on chips when the
// participant is_guest=true AND the viewer is a group member (so organizers
// can see at-a-glance who joined via game-invite QR vs full membership).
// Mirror the See-all modal's Guest pill gating (suppressed for game-only
// viewers — redundant on their own row, not load-bearing for co-attendee
// rows in their flow).
/* DECISION Phase 88-20 (Req 15): ONE exported gate for the guest-invite affordance,
   called from BOTH surfaces that render it — chosen OVER inlining the same three-part
   test at each call site, which is exactly how the two drift apart and how a leak on
   one surface survives a walkthrough of the other (the F-6d lesson from 88-11's split
   role gate, one screen over in this same file).

   The custom-guest branch is EXPLICIT rather than implicit: a participant with a null
   `user_id` is a name someone typed into a session, not an account, so there is nobody
   to send a group invite to. Falling through to a disabled button or a "Retry" would be
   worse than rendering nothing — it implies an action exists. Removing this check would
   dispatch an invite against a non-account record (T-88-20-02). */
function canInviteGuest(participant, viewerRole) {
    // Client-side gate only — mirrors the backend authz on the invite route, which is
    // what actually enforces it (T-88-20-01). No new endpoint, no new payload shape.
    if (viewerRole !== 'owner' && viewerRole !== 'admin') return false;
    if (!participant?.is_guest) return false;
    return !!participant.user_id;
}

// Phase 88-20 (Req 15): `canInvite` / `groupId` carry the guest-invite affordance
// onto the chip. The gate is computed by `canInviteGuest` at the call site rather
// than re-derived here, so the chip and the See-all row cannot disagree.
// AMENDED Phase 88.9-65 (X63): the invite sits beside the chip, not inside it; its rest label is Invite and its name adds the person; Retry's name adds inviting <name> to the group (owner 2026-11-14, Q7 B).
function ParticipantChip({ participant, rsvpStatus, role, isBringing, viewerScope, canInvite, groupId, rsvpUnavailable = false, nightStarted = false }) {
    const isCustom = !!participant.is_custom;
    return (
        /* DECISION Phase 88.9-65 (X63, owner at N43: the chip grows too thick): the invite sits beside its chip, as at its other two sites, chosen OVER a sub-44 button inside it (the .btn phone floor is unlayered; .btn-compact is closed) and OVER a 44px box in a slim chip (its ring would cross the chip edge, as in X19). Heard name owner-ratified 2026-11-14. The error arm keeps the visible word Retry and its name adds inviting <name> to the group (owner 2026-11-14 Q7 B), chosen OVER a bare Retry (it does not say what is retried or for whom) and OVER Retry, invite <name> to the group.
           AMENDED Phase 89.6-19 (O-9c): Invite now stays beside a long chip on its first line while the chip's longest piece fits beside it; it drops under the chip only when that does not fit (owner pick O-9c = B). The name rule above is unchanged. */
        /* DECISION Phase 89.6-19 (O-9c): owner pick O-9c = B (2026-11-22, 'Invite stays beside the chip on its first line'; built at its normal size per his note and the answer in 89.6-PICKS-READ.md). The chip is the house row's text with a 0px basis, so Invite stays beside while the chip's longest piece fits beside it and drops under when it does not (GR: nothing squeezed to keep it beside; at 320 / 200% it drops). Chosen OVER the 6rem default basis (a short chip with no pill would push Invite under and widen the chip box at normal text) and OVER nowrap (how the pick was drawn: at 200% it squeezes the chip below its longest word). Baseline alignment OVER items-center (a three-line chip would centre Invite on its middle line) and OVER items-start (a one-line chip would move up against the 44px Invite at normal text). self-center on the outer, chosen OVER leaving the strip's stretch: a stretched outer holding only a chip would put that chip at the top of the line under baseline alignment, out of line with a chip beside Invite on the same strip line; centred, every chip on a line sits where it sat. Changing this is a decision, not a cleanup. */
        <span className="bb-row items-baseline self-center gap-1.5 max-w-full">
        <span className="bb-row-text [--bb-row-min:0px] inline-flex flex-wrap items-center gap-x-1.5 gap-y-1 px-2 py-1 rounded-sm border border-line bg-surface-card text-sm max-w-full">
            {/* 88.9-63 (X16 / X17a): the name is 600 and the pills below are sentence case on the pill
                family; the marker is at the See-all row's name.
                AMENDED Phase 88.9-52 (R4 D2, owner 2026-11-18): the chip's name wraps in full, by
                whole words, with no line limit, and the chip wraps BY PIECE, the session chip's
                form on this page (this file ("DECISION Phase 88.9-65 (X47): the chip wraps by piece")).
                The name's floor is its longest word (the automatic minimum of a flex item, capped
                at the chip by max-w-full; wrap-break-word breaks inside a word only when that one
                word is wider than the whole chip), and its NEIGHBOURS move first: the reply pill,
                the Owner / Admin / Guest pills and the die drop to the chip's next line, and the
                Invite button drops under the chip. REPLACES truncate on the name with min-w-0 on
                the chip: together they let the pills squeeze a name down to an ellipsis, and with
                the cut alone removed they would squeeze it to one letter per line (the owner's
                We/eke/nd W/arr/iors). REJECTED: a fixed rem floor (wider than a short name needs,
                and still under a long word); flex-1 on the name (the pills would hang beside a
                two-line name, which the X47 form already turned down for the session chip); a
                line clamp (still a cut). The sum at 320 wide with text at 200%: the strip is 222px
                (320 - 48 page - 48 card - 2), the chip's sides take 34, and Weekend at 28px is
                about 121px, so the name has its line and the pills sit under it. At ordinary text
                a chip whose pieces fit on one line is unchanged.
                AMENDED Phase 89.6-19 (O-9c): Invite now stays beside a long chip on its first line while the chip's longest piece fits beside it; it drops under the chip only when that does not fit (owner pick O-9c = B). The name rule above is unchanged.
                DECISION Phase 89.6-19 (guest-tag): a typed-in name and its (Guest) tag are two words, a real space plus ml-0.5, chosen OVER the tag glued to the name with ml-1 (Warriors(Guest) was one unbreakable word that broke inside itself, register R5-01b) and OVER the space alone (the space is 2px in this font at 12 and 14px, measured, so the gap would shrink from 4px to 2px). The same pair is at the See-all row and the session winner; the session participants' tag is a flex item and keeps ml-1. Changing this is a decision, not a cleanup. */}
            <span className="text-content-primary max-w-full wrap-break-word font-semibold">
                {isCustom ? (
                    <>{participant.username || 'Guest'}{' '}<span className="text-content-muted ml-0.5">(Guest)</span></>
                ) : (
                    participant.username || 'Unknown'
                )}
            </span>
            {/* 88.6.1-74 (owner ruling D8-r2, E17): no pill while the RSVP list never loaded, so no
                chip says "No reply" for a list that failed. */}
            {/* 88.9-52 (W27, height half): every pill in this chip takes the See-all row's box, px-1.5 py-0.5. Owner and Admin had no vertical padding and measured 16px beside the 20px No reply and Maybe pills; Guest takes the same sides so the chip has one pill box (orchestrator decision). The Friend indicator is not part of this.
                AMENDED Phase 89.6-30 (N04): owner pick N04 = B (2026-11-22, after holding the card: 'I feel that they are off, but I'm not well versed enough to say why or for what reason'): every tag beside a name renders through src/components/ui/Pill.tsx ("export const PILL_BOX") in one 20px box at regular weight, the reply tag last, and You is written (You) in plain grey words. [The one box is now the block's, not a class string repeated here, and Owner and Admin are 400.] */}
            {role === 'owner' && (
                <Pill tone="violet">Owner</Pill>
            )}
            {role === 'admin' && (
                <Pill tone="blue">Admin</Pill>
            )}
            {participant.is_guest && viewerScope === 'group-member' && (
                <Pill tone="amber" title="Joined via game-invite QR (not a group member)">Guest</Pill>
            )}
            {/* The reply tag is the last tag and the die stays after it, as on the See-all row, where the reply-last marker of Phase 89.6-30 records the choice. */}
            {!rsvpUnavailable && <RsvpStatusPill status={rsvpStatus} nightStarted={nightStarted} />}
            {isBringing && (
                <span role="img" title="Bringing a game" aria-label="Bringing a game">🎲</span>
            )}
        </span>
            {canInvite && (
                <GuestInviteButton groupId={groupId} userId={participant.user_id} guestName={participant.username} />
            )}
        </span>
    );
}

function GuestInviteButton({ groupId, userId, guestName }) {
    // null | 'sending' | 'sent' | 'pending' | 'member' | 'already' | 'error'
    const [status, setStatus] = useState(null);
    const settled = status === 'sent' || status === 'pending' || status === 'member' || status === 'already';

    /* DECISION Phase 88.6-18 (T-88.6-50): a synchronous ref latch, declared PER INSTANCE and
       checked ALONGSIDE the state predicate — never instead of it, and never at module scope.

       WHY A REF AND NOT THE STATE. The second activation runs the PREVIOUS render's closure,
       where `status` is still null, so a state-only guard here is byte-equivalent to the gating
       prop on the control it is meant to back up. The house states the rule in prose at
       `src/components/ui/useConfirmAction.ts`'s refs comment — "Refs mirror the state the event handlers
       must read SYNCHRONOUSLY. Two clicks inside one tick see stale state but never a stale ref."
       Keeping the state term beside it matches the recorded belt-and-braces in
       `src/app/restore/group/[token]/page.tsx` (`handleTakeOver`'s `if (acceptingRef.current) return;`).

       WHY PER INSTANCE. This component renders once per participant (three render sites:
       `ParticipantChip`'s strip, the game view's session-card list, the See-all `Modal` row),
       so a module-scope or page-level flag would let one guest's
       in-flight invite silently swallow every other row's press.

       PLACEMENT IS THE WHOLE RULE — the ref MIRRORS the gate state. It is set immediately before
       `setStatus('sending')` and cleared beside the ONE setter that re-enables the control, the
       `error` branch. Never in a `finally`, never above an early `return`: the four settled
       outcomes are terminal and deliberately never re-enable, so the latch is deliberately not
       released on them.

       IT IS LOAD-BEARING FOR THE GATE, not merely for the double-send. Under the owner's
       2026-09-14 amendment the in-flight gate is `aria-disabled`, which does not stop the browser
       firing this handler. The attribute without this latch is a re-sendable invite button. */
    const sendingRef = useRef(false);
    /* DECISION Phase 88.9-46 (rule 1 B26): the invite keeps the label the user PRESSED while
       sending — Invite to group from rest, Retry after an error — held in this ref at the press,
       chosen OVER showing the rest label during a retry, which would change the text under the
       user's finger, and OVER the shipped swap to an in-flight word (the whole name changed). The
       house Spinner and the heard ", sending" suffix ride Button's busy prop.
       AMENDED Phase 88.9-65 (X63): the rest label is Invite (was the longer three-word label) and the name adds the person from an sr-only span inside the button; Retry's name adds inviting <name> to the group (owner 2026-11-14, Q7 B). The kept-label rule is unchanged. */
    const pressedLabelRef = useRef('Invite');
    // 88.9-65 (X63): who the name says. The same fallback at every arm.
    // DECISION Phase 88.9-65 (X63, P-09): the prop is guestName, chosen OVER name. Sentry builds an element selector from the id, name, type, class and test-id attributes, and the P-09 invariant (the Sentry scrub suite) reads every such attribute expression in source, per line, without telling a component prop from a DOM attribute; a prop spelled name that carries a username reds it. This prop never reaches the DOM. Renaming it back is a decision, not a cleanup.
    const who = guestName || 'this guest';
    // 88.6.1-47 (D-06): the settled chip's node, and the shared focus-recovery instance that
    // lands focus on it. Above the settled early return below (hooks order).
    const chipRef = useRef(null);
    const inviteFocus = useFocusRecovery();

    /* DECISION Phase 88.6.1-47 (D-06): CHOSEN — when the send settles, the chip takes focus
       ONCE, through the shared `useFocusRecovery` hook (plan 88.6.1-04) armed at the press with
       the chip as the preferred target. So it moves only when focus was on the button and was
       lost with it, it lands inside the See-all dialog when that is the host, and it never moves
       a user who went elsewhere during the send. `from: event.currentTarget` seeds the hook with
       the pressed button, because Safari does not focus a clicked button (the hook's consumer
       contract, point 1). REJECTED — (a) a bespoke edge-triggered effect in this component: a
       second definition of "focus was lost", the per-host copy D-04 rejects by tenet; (b) making
       the chip a Tab stop or a button: D-06 keeps it non-interactive and out of the Tab order
       (`tabIndex -1`, no role, no handler); (c) a heading as the target: the chip is where the
       action resolved. KNOWN RISK (review #209): the live region and the focus move compete on
       VoiceOver — moving focus onto the chip can cut off the polite `outcomeMessage` announcement
       in the sr-only `StatusRegion`, which is the only channel carrying the fuller explanation
       (for a 409, the `pending` and `member` lines); plan 88.6.1-57's VoiceOver steps measure it.
       Removing the focus landing is a decision, not a cleanup. */
    const handleInvite = async (event) => {
        if (sendingRef.current || status === 'sending' || settled) return;
        const settle = inviteFocus.arm({ preferred: () => chipRef.current, from: event.currentTarget });
        pressedLabelRef.current = status === 'error' ? 'Retry' : 'Invite';
        sendingRef.current = true;
        setStatus('sending');
        try {
            // Invite by participant user_id — the guest's email is resolved
            // server-side (83-06 PII default-deny stripped it from the client). [83.3 SEAM-01]
            await invitesAPI.sendParticipantInvite(groupId, userId);
            setStatus('sent');
        } catch (err) {
            /* DECISION Phase 88-33 Task 2 step 4b (UAT row 614, Fork F): the two 409 outcomes are
               told APART — chosen OVER the shipped single "Already invited" collapse, which said
               the same thing whether the person was already a member (nothing to do, ever) or had
               an invite in flight (they just have not answered yet).

               Branches on the BE envelope `code` from 88-34's ERROR_REGISTRY. The bare
               `status === 409` arm below remains the final safety net.

               AMENDED (wave-12 HIGH #1, then post-deploy cleanup 2026-08-21): this arm once
               carried a prose fallback (`(code === 'conflict' || !code) &&
               message.includes(...)`) for the FE-first deploy window in which production
               emitted code-less 409s. The 88-34 backend is CONFIRMED live (ERROR_REGISTRY
               codes on the wire — the `already_member` / `invite_pending` codes in the
               backend's `routes/invites.js`), so the owner-ruled removal condition
               is met and the prose arms are gone. Re-adding prose matching is a decision, not
               a hardening: an unrecognized 409 belongs in the safety-net arm below. */
            const code = err?.code;
            if (code === 'already_member') {
                setStatus('member');
            } else if (code === 'invite_pending') {
                setStatus('pending');
            } else if (err?.status === 409) {
                // 409 with no recognisable code — terminal either way, so never "Retry".
                setStatus('already');
            } else {
                // The ONE branch that re-enables the control, so the ONE place the latch clears.
                sendingRef.current = false;
                setStatus('error');
            }
        } finally {
            // Releases the focus ARM (D-06), never the latch: `sendingRef` keeps its own
            // placement rule (DECISION Phase 88.6-18 (T-88.6-50) above).
            settle();
        }
    };

    /* Wave-12 review MED #19: the outcome label swaps on a control that just
       became disabled — silent to screen readers. Announce the settled outcome
       through the StatusRegion contract (always mounted, empty-first). */
    const outcomeMessage =
        status === 'sent' ? 'Invite sent'
        : status === 'pending' ? 'This person already has a pending invite'
        : status === 'member' ? 'This person is already a member of the group'
        : status === 'already' ? 'This guest is already invited or a member'
        : status === 'error' ? 'Something went wrong sending the invite. Use the Retry button to try again.'
        : '';

    const title =
        status === 'sent'
            ? 'Invite sent!'
            : status === 'pending'
                ? 'They already have an invite waiting — nothing more to send'
                : status === 'member'
                    ? 'They are already in this group'
                    : status === 'already'
                        ? 'This guest is already invited or a member'
                        : 'Invite this guest to join the group';

    /* DECISION Phase 88-27 (D-32 buckets A/B/C): base keeps the neutral, branches override
       it — same call, same measured cascade fact, as `ParticipantRow.js`'s
       `ORIGINAL MARKER 2, verbatim (Phase 88-27` note.
       `.border-status-*` is emitted after `.border-line` in the built stylesheet, and there
       is no tailwind-merge on this template literal.
       (88.6-18: still true of the SETTLED chip below, which is a `<span>` carrying the whole
       string. On the live `<Button>` states `cn()` DOES tailwind-merge, which is why the two
       branches below spell their overrides separately.) */
    const branchInk =
        status === 'sent'
            ? 'bg-status-success-subtle border-status-success text-content-status-success'
            : status === 'pending' || status === 'member' || status === 'already'
                ? 'text-content-muted border-line bg-surface-page'
                : status === 'error'
                    ? 'bg-status-error-subtle border-status-error enabled-hover:bg-status-error-subtle-hover text-content-status-error'
                    : 'text-content-link';

    /* DECISION Phase 88.6-18 (D8): in the four SETTLED states (`sent`, `pending`, `member`,
       `already`) this control renders a NON-INTERACTIVE status chip — a plain `<span>`, no
       `role`, no `aria-live`, not focusable, no handler. Owner ruling 2026-09-09, arm B.
       [AMENDED Phase 88.6.1-47 (D-06), owner ruling 2026-10-04]: the chip is now
       PROGRAMMATICALLY focusable (`tabIndex -1`), stays out of the Tab order, and takes focus
       ONCE when the send settles (the D-06 marker at `handleInvite`). Still no role, no
       `aria-live`, no handler — only the "not focusable" clause above changes.

       WHY: `globals.css`'s unlayered `.btn:disabled { opacity: 0.5 }` can be undone by no
       utility, and these four labels are colour-coded OUTCOMES the user must READ. A terminal
       control that never re-enables and whose label is an outcome is a STATUS, not a button.

       REJECTED, same date — arm C: keep it a natively `disabled` `<Button>` and disclose the
       50% wash on a colour-coded outcome as a UI-SPEC §1.2 V-row. REJECTED, same date — arm A:
       an `aria-disabled` button with `aria-disabled:`-modifier twin utilities, i.e. an
       inert-but-focusable control plus twin classes a future reader would dedupe.

       THREE THINGS ABOUT THE CHIP ARE DECIDED HERE because the obvious reading of each is wrong:
        - NO `role="status"`. "Status element" points straight at it, and it would be a SECOND
          live region: the sr-only `StatusRegion` above is mounted UNCONDITIONALLY and already
          announces every outcome. `88.6-UI-SPEC.md` (`Announcement: exactly one live region
          per failure`) — "exactly one live region per failure … Do not add a second region".
        - IT KEEPS ITS BRANCH `title`. Those four strings are the only fuller explanation each
          settled state has ("They already have an invite waiting — nothing more to send" says
          what "Invite pending" cannot). On a `<span>` a `title` is the accessible DESCRIPTION,
          so the information survives arm B rather than being silently dropped.
          [CORRECTED Phase 88.6.1-47 (W052)]: the sentence just above over-claims. A role-less
          `<span>` is generic, and assistive tech does not reliably expose its `title`, so the
          fuller explanation reaches a screen reader through `outcomeMessage` in the sr-only
          `StatusRegion`, not through the title. The title is KEPT for pointer users.
        - IT KEEPS ITS GEOMETRY. `inline-flex items-center text-xs px-2 py-1 rounded-sm border`
          are dead only against the UNLAYERED `.btn`; on a `<span>` nothing supplies them.
          [CORRECTED Phase 88.6.1-47 (W052)]: the retained list as rendered is
          `inline-flex min-h-11 items-center text-sm px-2 py-1 rounded-sm border` (the label
          moved to `text-sm` and gained the `min-h-11` floor after this was written).
          Stripping them because the migration strips them from the `<Button>` states would be a
          silent-green regression — no suite in this plan measures a settled chip's box.

       DECISION Phase 88.6-18 (D8) — AMENDMENT, owner 2026-09-14 (accept §3, #21+#145). The
       in-flight `sending` gate below is `aria-disabled` with the re-press refused in
       `handleInvite`'s synchronous latch — over the NATIVE `disabled` attribute, which is how D8
       first read on 2026-09-09 and which drops focus to `<body>` mid-submit on the control the
       user just activated (`src/app/components/NextGameNightCard.tsx`'s pressed RSVP control,
       `aria-disabled={isFlight`; `src/app/components/EmailAddressSection.tsx` states the split
       outright at `the control being ACTED ON gets` — the control being acted on gets
       `aria-disabled`, a control nobody is standing on may be natively disabled). COST, disclosed: the `.btn:disabled` wash no longer renders while
       sending, taken as UI-SPEC §1.2 row V-17. The in-flight cue it leaves behind is rule 1's
       kept label with the house spinner (Phase 88.9-46 B26, Button busy — the label swap it
       replaced is retired) plus the house `aria-disabled` treatment already in globals.css
       (`cursor: not-allowed`) and on ghost (`aria-disabled:text-content-muted`, which beats this
       call site's `text-content-link` on specificity). Do NOT add a `disabled:opacity-*` utility
       here: it keys on the native attribute this control no longer carries and is dead on a
       `.btn` besides. Both halves land or neither — the attribute without the latch is a
       re-sendable button. */
    if (settled) {
        return (
            <>
            <StatusRegion className="sr-only" message={outcomeMessage} />
            <span
                ref={chipRef}
                tabIndex={-1}
                className={`inline-flex min-h-11 items-center text-sm px-2 py-1 rounded-sm border border-line transition-colors ${branchInk}`}
                title={title}
            >
                {status === 'sent' && 'Invite sent!'}
                {status === 'pending' && 'Invite pending'}
                {status === 'member' && 'Already a member'}
                {status === 'already' && 'Already invited'}
            </span>
            </>
        );
    }

    // 88.9-65 (X63): the visible word. While sending it is the word the user pressed (rule 1 B26).
    const shownWord = status === 'sending' ? pressedLabelRef.current : status === 'error' ? 'Retry' : 'Invite';

    return (
        <>
        <StatusRegion className="sr-only" message={outcomeMessage} />
        <Button
            size="sm"
            variant="ghost"
            onClick={handleInvite}
            {...(status === 'sending' ? { 'aria-disabled': true } : {})}
            /* `border border-line` is KEPT and is ALIVE: plan 05's W19 move put `.btn`'s
               `border: none` reset inside `@layer components`, so a `border-*` utility on a
               `.btn` element now wins. This control and the two-tap Remove below are the only
               two elements in the tree whose visible border depends on that move.
               DELETED as dead against the unlayered `.btn`: `text-xs` (label is now 14px —
               UI-SPEC §1.2 delta V-8), `px-2 py-1` (`.btn-sm` reproduces the shipped 8px
               horizontal exactly), `rounded-sm` (radius becomes `.btn`'s 8px — also V-8),
               `inline-flex items-center`, `transition-colors`, and `min-h-11` (now on the cva
               base at every viewport, 88.6-06 D-09).
               The idle branch's `hover:bg-surface-hover` is DELETED rather than carried: the
               ghost variant already supplies its own gated hover (`enabled-hover:bg-surface-hover`
               when this was written; since 88.9-52 R8c it is `enabled-hover:bg-surface-ghost-hover`),
               and a BARE `hover:` would re-light the control while it is `aria-disabled`
               mid-send, which is the exact failure `enabled-hover` exists to prevent
               (`Button.tsx`'s D10 marker). The `error` branch's hover is spelled
               `enabled-hover:` for the same reason, and so `tailwind-merge` sees it as
               conflicting with the base token instead of stacking a second background. */
            className={`border border-line ${branchInk}`}
            /* DECISION Phase 89.6-19 (S-3): the live Invite / Retry button carries no title, chosen OVER keeping it (VoiceOver read a second, near-identical line after the name, register B3-04) and OVER rewording it (the name already says who and what). The settled chip keeps its title: it is the only fuller explanation of its state. Changing this is a decision, not a cleanup. */
            busy={status === 'sending'}
            busySuffix=", sending"
        >
            {/* 88.9-65 (X63): the visible word, then the rest of the NAME in an sr-only span inside
                the button itself (never on a wrapper, never its own stop: the iOS VoiceOver record).
                Heard: Invite <name> to the group; Retry inviting <name> to the group; Button
                appends the sending suffix after these children. The word break is written twice on
                purpose, once as the button's own text and once inside the span: a name computed
                without layout (the unit tests' library) trims an inline child's text, a browser
                does not, and both must hear two words.
                AMENDED Phase 89.6-36: the visible word sits in its own span so the held look (S4w) can hide it; the two word breaks are unchanged. */}
            {shownWord === 'Retry' ? (
                <><span>Retry</span>{' '}<span className="sr-only"> inviting {who} to the group</span></>
            ) : (
                <><span>Invite</span>{' '}<span className="sr-only"> {who} to the group</span></>
            )}
        </Button>
        </>
    );
}

// 88.6.1-25 (Requirement 1): the event-link message screens and the shared loader. The not-found
// words are today's, hoisted byte-unchanged; PAGE_LOADING_LABEL is copy row E4 (D-30, three ASCII
// dots), the same sentence the route fallback already shows (gameDetail/loading.tsx).
const EVENT_NOT_FOUND_TITLE = 'Event not found';
const EVENT_NOT_FOUND_DETAIL = 'This event no longer exists or has been cancelled.';
const PAGE_LOADING_LABEL = 'Loading game night...';
// DECISION Phase 88.9-65 (X35 heard words): the loader region speaks copy row E4's words with ONE U+2026, chosen OVER PAGE_LOADING_LABEL's three ASCII dots (VoiceOver reads them aloud, VO-P2-7, quick-261020-tz3) and OVER changing E4's visible glyph (E4, E4b and the route fallback share it; not this row). Same words, not new copy.
const PAGE_LOADING_HEARD = 'Loading game night…';
// Copy rows E1, E2 and E3 (88.6.1-COPY-TABLE.html, ratified 2026-10-04, D-30), shipped with the
// straight apostrophe (D-32 R8). AMENDED Phase 88.9-49 (owner ruling BANNER-01 short, register 51.13, 2026-11-07): E3 now composes Couldn't load this event through thing, chosen OVER the ratified We couldn't load this event (D-30, 2026-10-04).
const EVENT_NO_ACCESS_TITLE = "You don't have access to this event";
const EVENT_NO_ACCESS_DETAIL = "You may be signed in with a different account, or you haven't been invited yet.";
const EVENT_LOAD_FAILED_THING = 'this event';

// 88.9-40 (SESSION-01): the per-event sign-in latch and the sign-in URL builder that lived here
// (88.6.1-25 D-01) moved into the shared guard, src/lib/hooks/useSignInRedirect.ts, and into
// src/lib/signIn.ts; the AMENDED D-01 marker on the event view's effect records the move.

// 88.6.1-47 (D-44): the id of the Game Sessions filter panel, named by the "Show Filters & Sort"
// disclosure's aria-controls while the panel is mounted.
const SESSION_FILTERS_PANEL_ID = 'game-sessions-filters';

// Copy row E5 (D-30, seen and heard), ratified 2026-10-04; byte-checked against
// 88.6.1-COPY-TABLE.html (row E5). The Sessions filter's To Date error, shown only while the range is backwards.
const SESSION_DATE_RANGE_ERROR = 'To Date must be on or after From Date.';

// 88.6.1-74 — owner ruling D8-r2 (2026-10-13; copy rows GD1, GD2, E16) and its follow-up
// (2026-10-15; copy rows E17, E18, GD3, GD4): the line a side read's section notice shows when it
// failed and never loaded for this key (a coded failure shows the register sentence instead).
const REVIEWS_LOAD_FAILED = "Couldn't load reviews.";
const SESSIONS_LOAD_FAILED = "Couldn't load game sessions.";
const ROSTER_LOAD_FAILED = "Couldn't load who's coming.";
const REPLIES_LOAD_FAILED = "Couldn't load who's replied.";
const BRINGS_LOAD_FAILED = "Couldn't load who's bringing games.";
const MY_RSVPS_LOAD_FAILED = "Couldn't load your RSVPs.";
const GROUP_ROLE_LOAD_FAILED = "Couldn't load your group role.";
// The side reads, by name: event view `roster`, `rsvpList`, `brings`; game view `groupEvents`,
// `fanOut`, `reviews`, `gameRoster`.
const NO_SECTION_LOAD_ERRORS = {
    roster: null,
    rsvpList: null,
    brings: null,
    groupEvents: null,
    fanOut: null,
    reviews: null,
    gameRoster: null,
};
const GROUP_CONTENT_READS = ['groupEvents', 'reviews', 'gameRoster'];

export default function GameDetailPage() {
    const { user, isLoading: authLoading } = Auth();
    // Phase 87.3-04 (D-01/D-04): the caller's resolved Users.id UUID from the
    // shared self-identity hook. Every is-me/is-mine derive on this page keys on
    // this UUID vs the nested `User.id` (never the flat `user_id`/`user.sub`),
    // so the PR-C flat-field flip cannot silently break them. selfUuid resolves
    // ASYNCHRONOUSLY (react-query) — is-me derives are gated on it (unresolved =
    // loading/indeterminate, never "not me") and re-run when it resolves.
    const { selfUuid, self, query: selfIdentityQuery } = useSelfIdentity();
    // D-08: permanent identity-resolution failure degrades is-me affordances
    // loudly-but-small via the compact FetchErrorBanner (never silently — D-11).
    // AC-29 (88.6.1-63): an identity failure counts only with no row held; an access answer over a held row is told by this view's own data requests instead, deliberately; the rule and its reasons live in selfIdentityErrorSource.ts.
    const selfIdentityErrorState = useFetchErrorState(selfIdentityErrorSource(selfIdentityQuery, selfUuid));
    const { timezone } = useTimezone();
    // Phase 76 SOCL-06: compute friendship status at the participants-modal
    // call site so the trailing-slot affordance branches per relationship.
    // ClickableMemberName already handles its own status internally; this
    // hook is just for the modal's pill rendering and Self-row short-circuit.
    const { getStatus: getFriendshipStatus } = useFriendshipStatus();
    const searchParams = useSearchParams();
    const router = useRouter();
    // DECISION Phase 88.6.1-25 (D-03 / AC-6 / CSPT): all three URL ids are validated ONCE, here,
    // where they are read, so no request path is ever built from them. The api helpers interpolate
    // each id into the path unencoded, and an id that decodes to dot-segments (`..%2Fusers%2Fme`) was
    // normalised into ANOTHER same-origin BFF GET whose reply rendered as an event or a game.
    // CHOSEN: a rejected `event_id` (present but not a UUID; an empty value counts as present) is
    // "Event not found" with ZERO requests and is checked first; a rejected `game_id` is "Game not
    // found" with zero requests and wins over a valid `event_id`; a rejected `group_id` is treated
    // as absent on both views.
    // REJECTED (a): validating at each fetch site (eight call sites; the one forgotten is the hole).
    // REJECTED (b): encodeURIComponent on the path (closes the traversal but still sends a request
    // for garbage, and AC-6 requires zero). REJECTED (c): a third "invalid link" screen (no ratified
    // words, D-31). REJECTED (d): treating a bad `game_id` as absent (it is the page's entity
    // selector, not optional context like `group_id`; the page would load a different entity than
    // the link named). Loosening this to accept non-UUID ids is a decision, not a cleanup.
    const rawGameId = searchParams.get('game_id');
    const rawGroupId = searchParams.get('group_id');
    const rawEventId = searchParams.get('event_id');
    const game_id = isUuid(rawGameId) ? rawGameId : null;
    const group_id = isUuid(rawGroupId) ? rawGroupId : null;
    const event_id = isUuid(rawEventId) ? rawEventId : null;
    const eventIdRejected = rawEventId !== null && event_id === null;
    const gameIdRejected = rawGameId !== null && game_id === null;
    // Phase 65-03 EVT-05: optional date prefill for the "Plan a game night
    // with this" CTA (e.g. /gameDetail?game_id=X&group_id=Y&date=2026-05-15
    // — used when the user lands here from a planning surface).
    const dateParam = searchParams.get('date');

    const [game, setGame] = useState(null);
    const [events, setEvents] = useState([]);
    // 88.9-52 (W35): the group's name on the GAME view, taken from the group-nights answer (every
    // night carries its Group); null until a night names it. See the marker at the breadcrumb.
    const [gameViewGroupName, setGameViewGroupName] = useState(null);
    const [reviews, setReviews] = useState([]);
    const [userReview, setUserReview] = useState(null);
    const [loading, setLoading] = useState(true);
    const [gameError, setGameError] = useState(null);
    // 88.6.1-74 (contract C3): the `entityKey` whose PRIMARY record (the event or the game) is on
    // screen. Set ONLY when the current run's primary read succeeds; cleared at the start of a run
    // for a new key and by every access or gone answer (C10). Not `loadedEntityKeyRef`, which is
    // stamped after ANY settle and only drives the loading flash.
    // AMENDED Phase 88.6.1-74 (wave 8 CI gate): the event view ALSO stamps `loadedEntityKeyRef` at
    // its primary's success (see the DECISION at that stamp in fetchEventOnly).
    const [loadedFor, setLoadedFor] = useState(null);
    // 88.6.1-74 (review r1 D12): one entry per SIDE read, each the `entityKey` that read last
    // loaded for in a current-generation run of the fetch function. Whether a side read's failure
    // is a failed refresh is a fact about THAT read, not about the primary record (`loadedFor`):
    // identity arrives after the first fetch in production, so several side reads first run on
    // run 2 or 3. Each run reads it ONCE, at its start. State, not a ref: the group-content guard
    // reads it at render. Reset to {} wherever `loadedFor` is cleared.
    const [readLoadedFor, setReadLoadedFor] = useState({});
    // 88.6.1-74 (owner ruling D8-r2): the thrown error of each side read that failed while it had
    // NOT loaded for this key — shown by that read's SectionLoadFailedNotice. Never fed to
    // useRetainedContent, gameError or eventSideError.
    const [sectionLoadError, setSectionLoadError] = useState(NO_SECTION_LOAD_ERRORS);
    // 88.6.1-74 (P-2 under C10): a side-read failure during an event-view refresh of a read that
    // had loaded, stored as ONE code-less Error so its code reads `unknown`.
    const [eventSideError, setEventSideError] = useState(null);
    // 88.6.1-74 (review r3 L-02, scoped check 2 M2-01): the `entityKey` whose game read ANSWERED in
    // the run that started when the page last moved to that key. The shared loader covers a game key
    // that has not answered on this visit, so an in-page key change never paints a one-commit
    // "Game not found" or a stale game view.
    const [gameAnsweredFor, setGameAnsweredFor] = useState(null);
    // 88.6.1-25 (D-01): the event fetch's error OBJECT (useFetchErrorState reads `ApiError.code` off
    // it, as the game view's gameError does), and where the sign-in redirect stands for this event:
    // 'idle' (none decided), 'redirecting' (replace called), 'declined' (the latch was already set or
    // storage failed, so the 401 renders the banner instead).
    const [eventError, setEventError] = useState(null);
    // 88.9-40 (SESSION-01): the shared sign-in guard. The event view decides in its own
    // generation-gated effect below (signIn.requestSignIn()); the game view hands its primary 401
    // to the hook's answer arm. No signed-out arm on this page — the AMENDED D-01 marker says why.
    const signIn = useSignInRedirect({
        authLoading,
        unauthorized: Boolean(game_id) && gameError instanceof ApiError && gameError.code === 'unauthorized',
    });
    // 88.6.1-25 (D-02, review r2 #31): true from the moment a 410 `account_deleted` from the event
    // fetch starts the identity recheck until that recheck settles. Set in the SAME batch as the
    // error (the query's own fetching flag is still false in that render, so the banner would flash).
    const [identityRecheckPending, setIdentityRecheckPending] = useState(false);
    const [showReviewForm, setShowReviewForm] = useState(false);
    const [userRole, setUserRole] = useState(null);
    // Phase 71.1 GAMP-09: scope detection for two-QR model.
    // Resolved in fetchEvent based on whether caller is in groupMembers
    // (presence + UserGroup non-null = group-member; presence + UserGroup
    // null = game-only; absence = none — defensive only since the backend
    // returns 403 for unauthorized callers anyway).
    const [userScope, setUserScope] = useState('none'); // 'group-member' | 'pending' | 'game-only' | 'none'
    const [leavingEvent, setLeavingEvent] = useState(false);
    // Phase 71.1-02 Blocker 1 fix (defense in depth): some entry paths land
    // on /gameDetail?event_id=X without group_id (e.g. older QR-join "Go to
    // event" links). We derive group_id from the event response and store it
    // here so all downstream renders/hooks have a non-null value to key off.
    // The URL group_id (from searchParams) takes precedence; falls back to
    // the event response only when the URL omits it.
    // [AMENDED Phase 88.6.1-25 (D-41)] No longer true: the event's OWN group now wins once the
    // event loads (see the D-41 marker at the derive in fetchEventOnly). The guarded URL value
    // only seeds this until then, so the suggestions fetch can start early.
    const [effectiveGroupId, setEffectiveGroupId] = useState(group_id || null);
    // Phase 71.1: cached group members roster — needed by handleLeaveEvent
    // to resolve the caller's own row via Plan 71.1-01's caller-self-row
    // contract. Phase 87.3-04: the match now keys on the nested member UUID
    // (`groupMembers.find(m => m.id === selfUuid)`), never the flat sub.
    const [groupMembers, setGroupMembers] = useState([]);
    const [editEventModal, setEditEventModal] = useState(false);
    const [editingEvent, setEditingEvent] = useState(null);
    // Phase 65-03 EVT-05: separate state for the "Plan a game night with
    // this" CTA modal — distinct from editEventModal which is for editing
    // existing past sessions inline.
    const [showCreateEvent, setShowCreateEvent] = useState(false);
    const [eventRsvpStatuses, setEventRsvpStatuses] = useState({});
    const [singleEvent, setSingleEvent] = useState(null);
    const [ballotRefreshKey, setBallotRefreshKey] = useState(0);
    const [showBringPicker, setShowBringPicker] = useState(false);
    const [bringPickerEventId, setBringPickerEventId] = useState(null);
    const [bringRefreshKey, setBringRefreshKey] = useState(0);
    // Phase 71.1-02: rsvpRefreshKey forces RsvpSection to remount + refetch
    // after Edit Event removes a participant (RsvpSection holds private state
    // that only refetches on eventId change, so a parent-side bump is the
    // simplest signal — same pattern as ballotRefreshKey on BallotSection).
    const [rsvpRefreshKey, setRsvpRefreshKey] = useState(0);
    const [eventSuggestions, setEventSuggestions] = useState([]);
    const [suggestionsPlayerCount, setSuggestionsPlayerCount] = useState(null);

    // Phase 65-02 single-event view state: kebab actions menu, participant
    // strip + See-all modal, Share-Game-QR modal, and Remove-with-confirm.
    const [cancellingEvent, setCancellingEvent] = useState(false);
    /* DECISION Phase 88.6-18 (T-88.6-49): THREE inline synchronous latches — one here, one for
       Leave, one inside `GuestInviteButton` — chosen OVER a shared hook. Each mirrors a
       differently named state flag, so a shared hook would invent a fourth latch shape in a file
       being restructured; and the house's reusable form for this pattern, `useConfirmAction`,
       cannot be reused at all, because every tier of it adds a confirm gate and the Phase 65-02
       decision recorded at the kebab is that the PLACEMENT is the friction. A helper instead of
       three inline latches is a taste call, not a correctness one; the helper is recorded here as
       the rejected alternative so the choice is visible.

       PLACEMENT IS ONE INVARIANT, not a per-handler instruction: the ref MIRRORS the gate state.
       Set it immediately before the setter it mirrors; clear it beside the setter that RE-ENABLES
       the control. Never in a `finally`, and never above an early `return`. This AMENDS an earlier
       instruction that the Cancel guard be the FIRST statement of `handleCancelEvent`, ahead of
       the `!user?.sub` check — `handleLeaveEvent`'s three pre-check returns are bare `return`s
       OUTSIDE any `try`, one of them a DESIGNED retry ("Still loading your account — please try
       again in a moment"), so a latch taken above them is never released and Leave would be dead
       for the life of the mount. Mirroring is also the only release rule consistent with what
       these handlers already do: on success both `router.push` and deliberately do NOT reset their
       flag, and only the catch resets it. A `finally` release would re-open the handler during the
       App Router transition while the page is still mounted.

       [AMENDED Phase 88.6.1-47 (D-35)] The count is now FOUR: `qrLoadingRef` for Share Game QR
       joins the three. The rule stated above is the MIRROR — set beside the gate's setter, clear
       beside the setter that re-enables the control. Its "never in a `finally`" sentence describes
       Cancel and Leave, whose success path navigates and never re-enables. Share Game QR re-enables
       in its `finally` (success and failure alike), so its mirror release sits there, beside
       `setQrLoading(false)`. */
    const cancellingRef = useRef(false);
    const leavingRef = useRef(false);
    const [participants, setParticipants] = useState([]);
    const [groupMembersByUserId, setGroupMembersByUserId] = useState({}); // keyed by User.id (UUID)
    const [bringersSet, setBringersSet] = useState(new Set()); // set of User.id (UUID) bringing games
    // Phase 87.3-04 (D-07): per-participant RSVP status map keyed by the nested
    // User.id UUID (renamed off "Auth0Id"). Built from rsvp rows' nested User.id
    // and looked up by roster member.id — a UUID-to-UUID join, so the PR-C
    // flat-field flip cannot silently zero out the participant RSVP chips.
    const [rsvpByUserId, setRsvpByUserId] = useState({}); // { user_uuid: 'yes'|'no'|'maybe'|null }
    const [showAllParticipants, setShowAllParticipants] = useState(false);
    const [showGameQR, setShowGameQR] = useState(false);
    const [gameInviteUrl, setGameInviteUrl] = useState('');
    const [qrLoading, setQrLoading] = useState(false);
    const qrLoadingRef = useRef(false);
    // 88-33 Task 5 (fork 7): the hand-rolled removeConfirmingId/timer pair that lived here
    // is gone — the see-all Remove now rides `removeParticipantGate` (useConfirmAction,
    // two-tap tier) below, which owns the armed id, the 3s revert timer, and its cleanup.
    // The 65-02 EVT-08 two-tap INTERACTION is unchanged; see the amended marker at the
    // handler site.

    // Phase 76 EVT-09: mobile-only inline expand for title (2-line clamp) and
    // description (3-line clamp). Two independent pieces per CONTEXT D-EVT-09
    // (title tap-toggle is a separate UX from description Show More/Less).
    // Desktop (md: ≥768px) renders untouched via `md:line-clamp-none` overrides;
    // a media-query check inside the title onClick keeps the BGG <a> link
    // navigating on touch-laptops at desktop widths.
    // AMENDED Phase 88.9-52 (R4 C1, accessibility once-over A2, owner 2026-11-18): the TITLE
    // half is gone. The page's own h1 now wraps in full at every width, CHOSEN OVER (a) the
    // two-line clamp with tap-to-expand kept (REJECTED: with text at 200% the h1 is 60px, two
    // lines at 375 hold about 16 to 20 characters, and the only sign that more exists was an
    // ellipsis) and (b) a visible expand button like the description's (REJECTED: a page
    // title is the one line that says where you are; nobody should have to ask for it).
    // The titleExpanded / titleOverflows state, the title's overflow observer and its
    // media-query onClick went with it. The DESCRIPTION half below is unchanged.
    const [descExpanded, setDescExpanded] = useState(false);

    // 88-33 Task 9 (UAT row 326): the expand affordances render only when the
    // clamped text ACTUALLY overflows — measured post-layout, not assumed.
    // Perf hygiene (r2/r3 triage): measure only while clamped (an expanded
    // block never overflows its own height, and measuring it would flap
    // observer -> setState -> reflow), and equality-guard the setState so the
    // ResizeObserver can never loop.
    // CALLBACK refs held in STATE, not useRef: the clamped blocks mount LATER
    // than the game data lands (the loading flag flips in a separate commit),
    // so a plain ref object would be null at the only dep-driven effect re-run
    // and the affordance would never appear — a real mount-timing bug the test
    // suite caught. Node-in-state makes node attachment itself a dependency.
    // AMENDED Phase 88.9-52 (R4 C1): this now serves the description only; the title's twin
    // node, flag and observer were removed with its clamp (see the amended EVT-09 marker above).
    const [descNode, setDescNode] = useState(null);
    const [descOverflows, setDescOverflows] = useState(false);

    useEffect(() => {
        if (!descNode || descExpanded) return;
        const measure = () => {
            const overflows = descNode.scrollHeight > descNode.clientHeight;
            setDescOverflows(prev => (prev === overflows ? prev : overflows));
        };
        measure();
        if (typeof ResizeObserver === 'undefined') return;
        const ro = new ResizeObserver(measure);
        ro.observe(descNode);
        return () => ro.disconnect();
    }, [descNode, descExpanded, game?.description]);

    // 88-33 Task 9 (UAT row 334): Esc collapses the expanded description on the
    // MAIN page. Bail conditions (r1/r3 triage): a dialog is open (the modal
    // owns Esc), the event originates in an editable control, or something
    // upstream already handled it.
    useEffect(() => {
        if (!descExpanded) return;
        const onKeyDown = (event) => {
            if (event.key !== 'Escape' || event.defaultPrevented) return;
            const target = event.target;
            if (
                target &&
                (target.tagName === 'INPUT' ||
                    target.tagName === 'TEXTAREA' ||
                    target.isContentEditable)
            ) {
                return;
            }
            if (document.querySelector('[role="dialog"]')) return;
            setDescExpanded(false);
        };
        document.addEventListener('keydown', onKeyDown);
        return () => document.removeEventListener('keydown', onKeyDown);
    }, [descExpanded]);

    // Session filtering and pagination state
    const [visibleSessions, setVisibleSessions] = useState(3);
    const [filteredEvents, setFilteredEvents] = useState([]);
    const [showFilters, setShowFilters] = useState(false);
    const [filters, setFilters] = useState({
        dateFrom: '',
        dateTo: '',
        playerWon: '',
        playerPicked: '',
        playerParticipated: '',
        minDuration: '',
        maxDuration: '',
        minPlayers: '',
        maxScore: '',
        sortBy: 'date_desc' // date_desc, date_asc, score_desc, score_asc, duration_desc, duration_asc
    });
    
    // Review form state
    const [reviewForm, setReviewForm] = useState({
        rating: 2.5, // Default to 2.5 (middle of 0-5 scale)
        review_text: '',
        is_recommended: true
    });

    // Phase 71.1 GAMP-09: unified scope resolver. Plan 01's backend caller-self-row
    // contract guarantees that for a game-only caller, `groupMembers` includes
    // their own row with UserGroup === null. For group members, the row's
    // UserGroup contains { role, joined_at }. For 'none', the caller never
    // reaches the success path — backend returns 403 — but we keep the branch
    // defensively.
    const resolveUserScope = (rosterArray, callerUuid) => {
        if (!Array.isArray(rosterArray) || !callerUuid) return { role: null, scope: 'none' };
        // Phase 87.3-04 (D-04): key on the nested member UUID, not the sub. The
        // caller-self-row contract guarantees the caller's `id` (UUID) is present.
        const caller = rosterArray.find(m => m.id === callerUuid);
        if (!caller) return { role: null, scope: 'none' };
        if (caller.UserGroup && caller.UserGroup.role) {
            const r = caller.UserGroup.role;
            return { role: r, scope: r === 'pending' ? 'pending' : 'group-member' };
        }
        // caller present but UserGroup is null → game-only
        return { role: null, scope: 'game-only' };
    };

    // Tracks which entity the page last finished loading, so the selfUuid dep
    // re-run below (identity resolving AFTER the first fetch) refreshes data
    // WITHOUT flashing the whole page back to the full loading state. A real
    // param change (different game/event) still gets the full loading screen.
    // AMENDED Phase 88.6.1-74 (wave 8 CI gate): "finished loading" reads "settled, or (event view)
    // its primary record is on screen" — the event view stamps it at the primary's success too. The
    // key derivation below is unchanged: the CI trail's second navigation was Next's hydration
    // replaceState of the same URL, never a search-params rewrite.
    const loadedEntityKeyRef = useRef(null);
    const entityKey = `${game_id}|${group_id}|${event_id}`;
    // 88.6.1-74: the event view's <h1> (RF1's focusTarget) and the replacement screen's title (the
    // C12 guards' target: E1 / "Event not found" through renderEventMessageState, "Game not found").
    const eventTitleRef = useRef(null);
    const withdrawalTitleRef = useRef(null);
    // 88.6.1-74 (review r2 #86): the event id on screen, read by the user-triggered brings writes'
    // cross-event check.
    const currentEventIdRef = useRef(null);
    useEffect(() => {
        currentEventIdRef.current = event_id;
    });
    // 88.6.1-74: stamp / clear one side read's state for THIS run's key (functional updates).
    const stampRead = (read) => {
        setReadLoadedFor((prev) => (prev[read] === entityKey ? prev : { ...prev, [read]: entityKey }));
        setSectionLoadError((prev) => (prev[read] === null ? prev : { ...prev, [read]: null }));
    };
    // At a side block's end: never-loaded failures go to their section notices.
    const recordNeverLoaded = (failures) => {
        const reads = Object.keys(failures);
        if (reads.length === 0) return;
        setSectionLoadError((prev) => {
            const next = { ...prev };
            for (const read of reads) next[read] = failures[read];
            return next;
        });
    };
    // 88.6.1-25 (RESEARCH M-1.2): per-run generation for fetchEventOnly. The fetch effect below can
    // run several times for one link (mount, user resolves, identity resolves, a new event id), so
    // a run that is no longer the newest applies NOTHING: no state write after any await, no
    // `loading` clear, no entity stamp. eventErrorGenRef records which run set `eventError`, so the
    // sign-in redirect acts only on the newest run's answer.
    const eventFetchGenRef = useRef(0);
    const eventErrorGenRef = useRef(0);
    // 88.6.1-74 (carry-in, contract C4): the game view's per-run generation, plan 25's
    // eventFetchGenRef shape. Each view's run also bumps the OTHER view's counter (review r2 #84).
    const gameFetchGenRef = useRef(0);
    // 88.6.1-74: the game view's <h1> (RF1's focusTarget), filled by attachGameTitle.
    const gameTitleRef = useRef(null);
    // The event id the clean-slate reset last cleared Recommended Games for (see the DECISION at
    // the reset in fetchEventOnly).
    const suggestionsClearedForEventRef = useRef(null);

    useEffect(() => {
        // 88.6.1-25 (AC-6): a rejected event or game id makes no request at all. Without this,
        // a rejected game id (nulled) beside a valid event id would fall into the event fetch.
        if (eventIdRejected || gameIdRejected) return;
        if (game_id) {
            fetchGameData();
        } else if (event_id) {
            fetchEventOnly();
        }
        // Phase 87.3-04: selfUuid is in the dep array so the is-me/scope derives
        // inside fetchGameData/fetchEventOnly re-run once identity resolves (they
        // are gated on selfUuid and skipped while it is still undefined).
    }, [game_id, group_id, event_id, user?.sub, selfUuid, eventIdRejected, gameIdRejected]);

    // Fetch game suggestions for event-only view.
    // Phase 71.1-02 Blocker 1 fix: gate on effectiveGroupId (URL-or-derived)
    // so game-only callers loading /gameDetail?event_id=X without a URL
    // group_id still get suggestions once the event response loads.
    // [AMENDED Phase 88.6.1-25 (D-41)] "URL-or-derived" now reads: the guarded URL hint first (so
    // the fetch can start before the event loads), then the event's own group once it has loaded.
    // getEventSuggestions is event-scoped: the group decides only WHETHER to ask, so the effect keys
    // on `hasGroup`, not on which group; otherwise the hint giving way to the event's group would
    // ask twice (review r2 #140).
    const hasGroup = Boolean(effectiveGroupId);
    useEffect(() => {
        // 88.6.1-25 (AC-6): this effect reads event_id on its own, so a rejected game id beside a
        // valid event id must stop it too, or that URL would still make a request.
        if (gameIdRejected) return;
        if (!event_id || !hasGroup) return;
        // 88.6.1-25 (retention rule): an answer for an event the page has moved past is dropped, so
        // a superseded event's suggestions never land on the next event's screen.
        let superseded = false;
        const fetchSuggestions = async () => {
            try {
                const data = await suggestionsAPI.getEventSuggestions(event_id);
                if (superseded) return;
                if (Array.isArray(data)) {
                    setEventSuggestions(data);
                } else if (data && Array.isArray(data.suggestions)) {
                    setEventSuggestions(data.suggestions);
                    if (data.player_count) setSuggestionsPlayerCount(data.player_count);
                } else {
                    setEventSuggestions([]);
                }
            } catch {
                if (!superseded) setEventSuggestions([]);
            }
        };
        fetchSuggestions();
        return () => {
            superseded = true;
        };
    }, [event_id, hasGroup, gameIdRejected]);

    // Scroll to ballot section when #vote hash is in URL (from notification links)
    useEffect(() => {
        if (typeof window !== 'undefined' && window.location.hash === '#vote') {
            // Small delay to ensure BallotSection has rendered
            const timer = setTimeout(() => {
                const voteSection = document.getElementById('vote');
                if (voteSection) {
                    voteSection.scrollIntoView({ behavior: 'smooth', block: 'start' });
                }
            }, 500);
            return () => clearTimeout(timer);
        }
    }, []);

    // Phase 65-02 EVT-02 followup: refetch the bringers set so the 🎲
    // indicator on the participant strip + See-all modal stays in sync when
    // RSVP changes (backend hard-deletes EventBring rows when RSVP flips to
    // 'no' or 'maybe' — see routes/rsvp.js). Used both on initial mount and
    // from the RsvpSection onRsvpChange callback below.
    // 88.6.1-25 (review r2 #29): the helper RETURNS the Set and writes nothing itself. Each caller
    // writes the result: the initial event load only after its own current-generation check, so a
    // superseded event's brings are never painted onto the next event's strip.
    // [AMENDED Phase 88.6.1-74] On failure it returns `null` (the previous set stays on screen,
    // contract C1) and hands the thrown error to `onError`; the non-array SHAPE fallback still
    // yields an empty set. The user-triggered callers write through writeUserBringers below.
    /* DECISION Phase 88.6.1-74 (C1, side reads): CHOSEN — a failed side read keeps the value on
       screen and is a failed refresh shown by RF1 only when THAT read had loaded for this key (its
       own `readLoadedFor` entry at run start — identity arrives after the first fetch in production,
       so several side reads first run on run 2 or 3); a read that has not loaded for this key never
       shows RF1 (P-2). CHOSEN (owner ruling D8-r2, 2026-10-13, and its follow-up, 2026-10-15):
       every side read that failed and never loaded shows plan 70's SectionLoadFailedNotice with the
       owner's ratified line (a coded failure: the register sentence for its code, through
       `fallbackMessage`, never `byCode`) where its false state sat — reviews and sessions: the
       count and the empty-state sentence hidden; event roster: the Participants card's place; RSVP
       list: inside the Participants card, no `No reply` pills, no event-view ballot; brings: below
       it; game RSVP fan-out: under the Upcoming heading, no upcoming ballot; game roster: the CTA's
       slot, one notice for every member-only control it gates. `Add Review` and `Show Filters &
       Sort` stay visible beside their notices — CHOSEN over hiding them, because hiding a working
       control because a read failed is a larger change than the ruling asks for, and the notice's
       Retry sits beside them. The ballots are the one control removed while a notice shows: their
       gate would state something false ("RSVP to vote" to someone who replied).
       CHOSEN, game view: the group reads are the access gate for the group content (`GET
       /games/:id` is group-agnostic, periodictabletopbackend_v2/Sonnet/routes/games.js, anchor
       `router.get('/:id'`): their access or gone answer withdraws that content and the member-only
       state — never RF1, never the full banner over the catalog game — EXCEPT `unauthorized`, which
       takes the primary-401 path (the full banner's sign-in line): a 401 says the session ended, not
       that this user may not see the group, and a silent withdrawal would show a member a
       non-member's page with no pointer to sign in and no tab-return re-attempt (review r2 #311).
       The withdrawal hides the content on screen only; the `GET /games/:id` payload still carries
       every group's reviews, a BE fix routed outside this phase (review r2 #317, Routed finding 6).
       CHOSEN, event view (review r2 #316): the roster's OWN access or gone answer resets only the
       roster-derived member state (`groupMembers`, `groupMembersByUserId`, `userRole`, `userScope`,
       the roster's key) and keeps the event with no error — the game view's standard for the same
       server answer, `unauthorized` excepted as there (review r3 M-01: a roster 401 is an ordinary
       side failure — RF1 when the roster had loaded, the error stored so the tab-return re-attempt
       arms). Measured path: a participant whose only participations in the group are on cancelled
       events (the roster's game-only branch counts non-cancelled events only; the event read admits
       a participant on any status).
       REJECTED (a): resetting to empty — it wrote a false empty state over true data (Prohibition
       2). REJECTED (b): a side failure deciding an access state — P-2: only the primary read does
       that; the scoped exceptions above never produce E1, a redirect or a banner (save the game
       view's `unauthorized`). REJECTED (c): reporting a failure of a read that has not loaded for
       this key through RF1 — only a read that loaded for this key can be "earlier". REJECTED (d):
       storing a side read's ApiError itself, which plan 70's C10 asks for at a PRIMARY read — a
       roster or sessions 403 would reach useRetainedContent as an access answer and silence RF1
       over an event / game that is still on screen. A non-access side failure is stored code-less;
       a session that really expired is caught by the next Retry's primary read. REJECTED (e): the
       full banner over a game this user may see — a false statement, and a game-only caller (403
       from the group reads on every run) would lose the page. REJECTED (f): keeping `userRole` /
       `userScope` / `groupMembers` after a group (or event roster) access answer under Phase
       87.3-04's rule — that rule covers an unresolved identity, not a server answer; keeping them
       shows member-only actions that will fail. REJECTED (g): the fetch run's brings write inside
       this helper, ahead of the run's generation check — an older same-key run's answer could
       overwrite a newer one's (#85); and a strict id compare against the raw URL `event_id` — an
       upper-case UUID in the URL blocks every user-triggered write (#86). REJECTED (h) (owner
       ruling D8-r2): silence for a never-loaded side failure — the page said `Reviews (0)` / "Be
       the first" or `Game Sessions (0)` for a failure; hiding the count with no notice — the same
       silence; the compact identity notice — its sentence is the identity line; an optional text
       prop on the compact branch — plan 70's call. Changing this is a decision, not a cleanup. */
    const refreshBringersSet = async (eventId, onError) => {
        try {
            const brings = await eventBringsAPI.getEventBrings(eventId);
            const bSet = new Set();
            if (Array.isArray(brings)) {
                for (const b of brings) {
                    if (b?.User?.id) bSet.add(b.User.id);
                }
            }
            return bSet;
        } catch (error) {
            // DECISION Phase 88.6.1-74 (C1, side reads): a failure keeps the previous set.
            onError?.(error);
            return null;
        }
    };
    // 88.6.1-74 (review r2 #86): a user-triggered brings refresh writes only a Set (never the
    // failure value — a null would throw at `bringersSet.has`) and only for the event on screen,
    // compared case-insensitively (a URL may carry an upper-case UUID the server returns
    // lower-case). On the game view (`handleEventUpdated`) no event is on screen, so the write is
    // blocked — harmless, `bringersSet` is read only in the event view. A Set clears the brings
    // section notice (the dice are loaded now); a failure changes nothing.
    const writeUserBringers = (eventId, bSet) => {
        if (!(bSet instanceof Set)) return;
        const onScreen = currentEventIdRef.current;
        if (!onScreen || String(eventId).toLowerCase() !== String(onScreen).toLowerCase()) return;
        setBringersSet(bSet);
        setSectionLoadError((prev) => (prev.brings === null ? prev : { ...prev, brings: null }));
    };

    // 88.6.1-74 (review r2 #310): the event view's ONE per-key reset, shared by the new-key clear and
    // the C10 drop. Side reads no longer overwrite on failure, so without it a new event would
    // inherit the previous one's side data, and an event whose access returns would show the
    // pre-drop roster, RSVP pills and brings as current. It never touches `eventError`,
    // the sign-in decision (plan 25's per-code dispatch owns them), `effectiveGroupId` or the
    // suggestions (the suggestions effect does not re-run on the same key).
    const clearEventKeyData = () => {
        setUserRole(null);
        setUserScope('none');
        setGroupMembers([]);
        setGroupMembersByUserId({});
        setParticipants([]);
        setRsvpByUserId({});
        setEventRsvpStatuses({});
        setBringersSet(new Set());
        setEventSideError(null);
        setReadLoadedFor({});
        setSectionLoadError((prev) => ({ ...prev, roster: null, rsvpList: null, brings: null }));
    };

    const fetchEventOnly = async () => {
        // 88.6.1-25: this run's generation, taken before the first await (see eventFetchGenRef).
        const gen = ++eventFetchGenRef.current;
        // 88.6.1-74 (review r2 #84): an event run supersedes any in-flight game run too.
        gameFetchGenRef.current += 1;
        const isCurrentRun = () => gen === eventFetchGenRef.current;
        // 88.6.1-74: PRIMARY rules only (the eventError clear on success, C2); the side reads decide
        // from their own run-start keys (the per-read rule, review r1 D12), read ONCE here.
        const isRefresh = loadedFor === entityKey;
        const readsAtStart = readLoadedFor;
        // 88.6.1-74 (M2-01): a run for a DIFFERENT key forgets which game key last answered; a
        // same-key run keeps it (see gameAnsweredFor).
        setGameAnsweredFor((k) => (k === entityKey ? k : null));
        // Identity-only re-run (selfUuid resolved after first load of the SAME
        // event): refresh in place — no full-page loading flash (#1/#18).
        if (loadedEntityKeyRef.current !== entityKey) {
            setLoading(true);
            // 88.6.1-25 (retention rule, review r2 #30): a DIFFERENT event starts from a clean slate,
            // so a failure there never shows the previous event and a roster 403 there never keeps the
            // previous event's role or roster. Phase 87.3-04's "never downgrade to 'none'" protects the
            // SAME event's scope during an identity re-run, which keeps the same entity key and never
            // reaches this reset; 'none' is the initial value. The group id resets to the guarded URL
            // hint, NOT null, so the suggestions fetch can still start before the event loads.
            setSingleEvent(null);
            setLoadedFor(null);
            setEventError(null);
            // 88.9-40: the decision resets with the entity; the latch is NEVER touched here (this block
            // runs on every first load, so clearing it would delete the latch before the 401 — T-88.9-136).
            signIn.resetDecision();
            clearEventKeyData();
            // DECISION Phase 88.6.1-25 (retention rule, amended by the wave 4 CI gate, run 38878098281):
            // Recommended Games is cleared only when the EVENT ID changes, NOT on every run that reaches
            // this reset. The reset also runs for the SAME event whenever identity resolves before the
            // first load has stamped the entity key (the newest run is the only one that stamps), and the
            // suggestions effect keys on the event, not identity, so it never asks again: clearing here
            // on every run hid the section for real users whenever suggestions landed before identity.
            // A superseded event's late answer is still dropped by the suggestions effect's own cleanup
            // flag, which is what keeps the different-event half of the rule. Moving this clear back to
            // every run is a regression, not a tidy-up.
            if (suggestionsClearedForEventRef.current !== event_id) {
                suggestionsClearedForEventRef.current = event_id;
                setEventSuggestions([]);
                setSuggestionsPlayerCount(null);
            }
            setEffectiveGroupId(group_id || null);
        }
        // 88.6.1-74: each side read's recorded failure, by read name (the per-read rule at the end).
        const sideFailures = {};
        try {
            // 88.6.1-25 (D-01, RESEARCH P-2): ONLY the getEvent rejection decides the page state, so it
            // has its own try. The roster, RSVP and bring fetches below keep their own soft catches: a
            // members 403 or 500 after a good event leaves the event rendered.
            let eventData;
            try {
                eventData = await eventsAPI.getEvent(event_id);
            } catch (error) {
                logger.info('Error fetching event:', errCtx(error));
                if (!isCurrentRun()) return;
                eventErrorGenRef.current = gen;
                const code = error instanceof ApiError ? error.code : 'unknown';
                // TERMINAL answers clear any event still on screen, so neither the no-access state nor
                // the redirect loader can sit under a retained event (Prohibition 1); every other code
                // keeps a retained event of the same entity, under RF1 (88.6.1-74). The membership
                // test is plan 70's ONE predicate (contract C10), which replaced the wave-4 local
                // four-code list: it adds `gone`, `not_provisioned`, the three restore-link 410s and
                // `token_invalid`, which reach the E3 banner with the register's line.
                if (isAccessOrGoneError({ showError: true, code })) {
                    setSingleEvent(null);
                    setLoadedFor(null);
                    clearEventKeyData();
                }
                // An answer the backend sends only to an AUTHENTICATED caller proves the session, so it
                // clears the sign-in latch (review r2 #305). Never a 401, network, 5xx, 429 or unknown.
                if (code === 'forbidden' || code === 'not_found' || code === 'account_deleted') {
                    signIn.clearLatch();
                }
                // D-02: re-check identity so useSelfIdentity's own effect routes to the goodbye
                // logout, even from a tab whose self row was cached before the deletion.
                if (code === 'account_deleted') {
                    setIdentityRecheckPending(true);
                    const settle = () => setIdentityRecheckPending(false);
                    Promise.resolve(selfIdentityQuery?.refetch?.()).then(settle, settle);
                }
                setEventError(
                    error instanceof Error ? error : new Error("The event request didn't complete.")
                );
                // 88.6.1-70 contract C4: the run this retry ran ended failed.
                return { isError: true };
            }
            if (!isCurrentRun()) return;
            // 88.6.1-74 (C2): a FIRST run clears the error on the primary success; a refresh clears
            // it at its clean end, so the notice never disappears and reappears inside one Retry.
            if (!isRefresh) setEventError(null);
            signIn.markSessionProven();
            setSingleEvent(eventData);
            setLoadedFor(entityKey);
            // DECISION Phase 88.6.1-74 (wave 8 CI gate, run 39026336968): the event view stamps the
            // settled key HERE, at the primary's success, as well as in the finally — CHOSEN OVER
            // stamping only at the run's end. The event view renders its record from this point (the
            // `!game_id && singleEvent` branch sits BEFORE the loader gate), so a same-key re-run that
            // starts while this run's side reads are still out (identity resolving after the first
            // load, the most common real refresh) must refresh in place; with the end-only stamp it
            // found no settled run, took the new-key reset below and cleared the event on screen, and a
            // failed refresh then showed the full banner instead of RF1. REJECTED: re-keying on the
            // raw URL instead of the validated ids (the CI trail's second same-document navigation was
            // Next's own hydration replaceState of the SAME URL, not a rewrite — nothing re-keyed);
            // gating the reset on the `loadedFor` state (a render-time closure value; this ref is
            // written synchronously). The game view keeps the end-only stamp: its record renders only
            // after the loader gate, i.e. after the run's finally. Moving this back to the finally
            // alone is a regression, not a tidy-up.
            loadedEntityKeyRef.current = entityKey;

            // Backend GET /events/:event_id flattens EventParticipations via
            // formatEventWithCustomParticipants — each row is { user_id (UUID),
            // username, email, score, faction, is_new_player, placement,
            // is_guest, is_custom }. Custom participants have user_id === null.
            setParticipants(Array.isArray(eventData.EventParticipations) ? eventData.EventParticipations : []);

            // Phase 71.1-02 Blocker 1 fix (defense in depth): if the URL didn't
            // include group_id (e.g. a stale QR-join "Go to event" link from
            // before the landing-page fix shipped), derive it from the event
            // response. The URL group_id is a hint, not the source of truth.
            // Without this, game-only callers loading a bare /gameDetail?event_id=X
            // URL would skip the groupMembers fetch entirely and render with
            // userScope='none' (no participants strip, no Leave kebab).
            // [AMENDED Phase 88.6.1-25 (D-41)] "a hint, not the source of truth" is now TRUE in
            // code: the event's own group comes first and the URL value is only the fallback.
            // DECISION Phase 88.6.1-25 (D-41): CHOSEN — on the event view the event's own group wins;
            // the URL group_id is only a hint (this comment's own words) and a fallback.
            // REJECTED (a): URL-first, the Phase 71.1-02 precedence. A stale or hand-edited link
            // fetched ANOTHER group's roster, whose 403 was swallowed so the caller silently rendered
            // as scope 'none', and it pointed cancel, edit, BringSummary and the guest invite at the
            // wrong group. REJECTED (b): ignoring the URL entirely. The guarded URL hint still seeds
            // effectiveGroupId, so the suggestions fetch can start before the event loads.
            // Putting the URL first again is a decision, not a cleanup.
            const derivedGroupId = eventData?.group_id || eventData?.Group?.id || group_id;
            // (88-33 Task 9, UAT row 371 / T-88-33-02: the debug console.log that
            // printed the derived group UUID here is deleted — info disclosure.)
            setEffectiveGroupId(derivedGroupId || null);

            if (derivedGroupId && user?.sub) {
                try {
                    // Fetch group members — used for current-user role + per-row
                    // role badge in the See-all modal. Members come back as User
                    // objects with id (UUID), user_id (Auth0 string), and
                    // UserGroup.role attached via the through-table.
                    const fetchedGroupMembers = await groupsAPI.getGroupMembers(derivedGroupId);
                    if (!isCurrentRun()) return;
                    if (Array.isArray(fetchedGroupMembers)) {
                        // Phase 71.1 GAMP-09: derive both userRole + userScope via
                        // unified resolver. Plan 71.1-01's caller-self-row contract
                        // guarantees the caller's row is present (with UserGroup=null
                        // for game-only callers).
                        // Phase 87.3-04: gate the is-me scope derive on identity
                        // resolution — while selfUuid is unresolved leave userScope
                        // at its prior/default value (loading/indeterminate), NEVER
                        // downgrade to 'none'. The fetch effect's selfUuid dep re-runs
                        // this flow once identity resolves.
                        // AMENDED Phase 88.6.1-74 (roster access answer): the rule covers an UNRESOLVED
                        // identity only. The roster's own access or gone answer and the primary read's
                        // C10 drop are server answers, so they return userRole / userScope /
                        // groupMembers to their initial values; see DECISION Phase 88.6.1-74 (C1, side
                        // reads).
                        if (selfUuid) {
                            const { role, scope } = resolveUserScope(fetchedGroupMembers, selfUuid);
                            setUserRole(role);
                            setUserScope(scope);
                        }
                        // Cache the roster so handleLeaveEvent can resolve the
                        // caller's User.id UUID without a second fetch.
                        setGroupMembers(fetchedGroupMembers);
                        // Build map keyed by User.id (UUID) since EventParticipation
                        // rows expose user_id-as-UUID after the flatten step.
                        const byId = {};
                        for (const m of fetchedGroupMembers) {
                            if (m.id) byId[m.id] = m;
                        }
                        setGroupMembersByUserId(byId);
                        stampRead('roster');
                    }
                } catch (error) {
                    // 88.6.1-25 (P-2): the roster's own catch; the event stays rendered and the page
                    // state is not touched.
                    // AMENDED 2026-10-19 (88.6.1 code review A-48): this catch moved INSIDE the side-read
                    // block, OVER the outer catch it used to be, so a roster failure falls through to the
                    // RSVP-list and brings reads instead of skipping them — skipped, the RSVP list was
                    // never attempted, `rsvpList` never recorded, and the event-view ballot told a viewer
                    // who had said Yes to "RSVP Yes or Maybe to vote". Each side read now has its own catch.
                    logger.info('Error fetching event members:', errCtx(error));
                    if (!isCurrentRun()) return undefined;
                    const rosterCode = error instanceof ApiError ? error.code : 'unknown';
                    if (rosterCode !== 'unauthorized' && isAccessOrGoneError({ showError: true, code: rosterCode })) {
                        // DECISION Phase 88.6.1-74 (C1, side reads) — review r2 #316: the roster's OWN access
                        // or gone answer resets only the roster-derived member state and keeps the event; no
                        // error of any kind. Its `unauthorized` is an ordinary side failure (review r3 M-01).
                        setGroupMembers([]);
                        setGroupMembersByUserId({});
                        setUserRole(null);
                        setUserScope('none');
                        setReadLoadedFor((prev) => {
                            if (!('roster' in prev)) return prev;
                            const next = { ...prev };
                            delete next.roster;
                            return next;
                        });
                        setSectionLoadError((prev) => (prev.roster === null ? prev : { ...prev, roster: null }));
                    } else {
                        // DECISION Phase 88.6.1-74 (C1, side reads): record the roster failure.
                        sideFailures.roster = error;
                    }
                }
                // Fetch RSVP status — both for the current viewer (already
                // wired into RsvpSection) and as a per-participant map keyed
                // by the nested User.id UUID for the strip + See-all chips (D-04).
                try {
                    const rsvpData = await rsvpAPI.getEventRsvps(event_id);
                    if (!isCurrentRun()) return;
                    // Phase 87.3-04: my-RSVP derive gated on identity resolution
                    // (nested User.id vs selfUuid). Re-runs when selfUuid resolves.
                    if (selfUuid) {
                        const myRsvp = (rsvpData.rsvps || []).find(r => r.User?.id === selfUuid);
                        setEventRsvpStatuses({ [event_id]: myRsvp?.status || null });
                    }
                    // Phase 87.3-04 (D-07): key on the nested User.id UUID (build
                    // side) so the modal lookup (roster member.id, also a UUID) is
                    // a UUID-to-UUID join — no sub/UUID mixed key anywhere.
                    const byUserId = {};
                    for (const r of (rsvpData.rsvps || [])) {
                        if (r.User?.id) byUserId[r.User.id] = r.status;
                    }
                    setRsvpByUserId(byUserId);
                    stampRead('rsvpList');
                } catch (error) {
                    // DECISION Phase 88.6.1-74 (C1, side reads): keep the values; record the failure.
                    if (!isCurrentRun()) return undefined;
                    sideFailures.rsvpList = error;
                }

                // Fetch event brings to flag participants who are bringing a
                // game (small bringersSet of User.id UUIDs). Written only by the
                // current run (88.6.1-25, review r2 #29).
                let bringsError = null;
                const bSet = await refreshBringersSet(event_id, (error) => { bringsError = error; });
                if (!isCurrentRun()) return undefined;
                if (bSet === null) {
                    // DECISION Phase 88.6.1-74 (C1, side reads): a failure writes nothing.
                    sideFailures.brings = bringsError;
                } else {
                    setBringersSet(bSet);
                    stampRead('brings');
                }
            }
        } finally {
            // A superseded run neither clears `loading` nor stamps the entity (RESEARCH M-1.2).
            if (isCurrentRun()) {
                loadedEntityKeyRef.current = entityKey;
                setLoading(false);
            }
        }
        if (!isCurrentRun()) return undefined;
        // 88.6.1-74 — the per-read rule (DECISION Phase 88.6.1-74 (C1, side reads)): a recorded
        // failure of a read that had loaded for this key at run start is a failed refresh, shown by
        // RF1 through ONE code-less Error (P-2 under C10); a failure of a read that had not loaded
        // goes to that read's section notice (owner ruling D8-r2) and the run ends like a clean one.
        const failedReads = Object.keys(sideFailures);
        const neverLoaded = {};
        for (const read of failedReads) {
            if (readsAtStart[read] !== entityKey) neverLoaded[read] = sideFailures[read];
        }
        recordNeverLoaded(neverLoaded);
        if (failedReads.some((read) => readsAtStart[read] === entityKey)) {
            setEventSideError(new Error("An event side read didn't complete."));
            return { isError: true };
        }
        setEventError(null);
        setEventSideError(null);
        // 88.6.1-70 contract C4: a clean end resolves `{ isError: false }`; a superseded run
        // resolves `undefined` (it wrote nothing).
        return { isError: false };
    };

    // (88-33 Task 5: the 65-02 "clean up the second-click confirm timer on unmount"
    // effect that lived here is gone with the hand-rolled timer — useConfirmAction
    // performs the same unmount cleanup internally (its "Unmount cleanup" block; that code has
    // since left KebabMenu).)

    // Phase 65-02: cancel-event handler invoked from the kebab menu.
    // Single click cancels and redirects — no modal, no second confirm. The
    // kebab placement IS the friction. Phase 61 MAIL-05 handles the
    // cancellation email gate inside the backend DELETE handler.
    const handleCancelEvent = async () => {
        if (!user?.sub || !singleEvent?.id) return;
        // The ref MIRRORS `cancellingEvent` — see the invariant at its declaration. It is read
        // SYNCHRONOUSLY because the second activation runs the PREVIOUS render's closure, where
        // the state flag is still false; a state-only guard here is byte-equivalent to the item
        // gate it is meant to back up. The state term is KEPT beside it, matching the recorded
        // belt-and-braces in `restore/group/[token]/page.tsx` (`handleTakeOver`'s
        // `if (acceptingRef.current) return;`).
        if (cancellingRef.current || cancellingEvent) return;
        cancellingRef.current = true;
        setCancellingEvent(true);
        try {
            await eventsAPI.deleteEvent(singleEvent.id);
            // 88.6.1-25 (AC-7, D-41): the EVENT's group, never the URL value, which a bare link
            // omits (this pushed the literal `id=null`); Home when no group is known.
            router.push(effectiveGroupId ? `/groupHomePage?id=${effectiveGroupId}` : '/');
        } catch (err) {
            logger.info('Error cancelling event:', errCtx(err));
            /* DECISION Phase 88-25 (Req 14 / T-88-25-01): failure copy is DERIVED from
               `ApiError.code` via getFetchErrorMessage, chosen OVER the `err.message || '…'`
               idiom every toast on this page used. `ApiError.message` is whatever the backend
               sent — down to a literal `HTTP error! status: 500` when a route returns no body
               (api.ts extractErrorMessage) — so the shipped idiom painted raw upstream text at
               the user. Same ASVS V7 ruling 88-19 applied to `ErrorFallback`. See the marker on
               getFetchErrorMessage for why this is a mechanism and not a string sweep. */
            toast.error(
                getFetchErrorMessage(err, {
                    fallback: "We couldn't cancel this event. Please try again.",
                    byCode: { forbidden: 'Only group owners and admins can cancel an event.' },
                })
            );
            cancellingRef.current = false;
            setCancellingEvent(false);
        }
    };

    // Phase 71.1 GAMP-04: game-only-participant self-leave handler.
    // Single click commits (kebab placement IS the friction, matching the
    // cancel-event pattern). Resolves caller's User.id UUID from groupMembers
    // — Plan 71.1-01's caller-self-row contract guarantees the row is in the
    // response with UserGroup=null for game-only callers. Backend authz
    // (Plan 01 widening) accepts self-leave when caller's User.id matches
    // participationUserId.
    const handleLeaveEvent = async () => {
        if (!user?.sub || !singleEvent?.id) return;
        // Phase 87.3-04: identity must be resolved before we can resolve the
        // caller's own roster row. Unresolved = indeterminate (try again), never
        // a wrong "not in roster" that would swallow the leave action.
        if (!selfUuid) {
            toast.error('Still loading your account — please try again in a moment.');
            return;
        }

        const myDbUser = (groupMembers || []).find(m => m.id === selfUuid);
        if (!myDbUser?.id) {
            logger.info('[handleLeaveEvent] Caller row missing from groupMembers — backend contract violation. Plan 71.1-01 should always inject caller-self row for game-only scope.', {
                callerUuid: selfUuid,
                groupMembersLength: (groupMembers || []).length,
            });
            toast.error("Couldn't leave event. Please refresh and try again.");
            return;
        }

        // Taken AFTER all three pre-checks above — they are bare `return`s outside any `try`,
        // and one of them is a designed retry path, so a latch above them would never release.
        if (leavingRef.current || leavingEvent) return;
        leavingRef.current = true;
        setLeavingEvent(true);
        try {
            await eventsAPI.leaveEvent(singleEvent.id, myDbUser.id);
            // Redirect to home — the event is gone from their UpcomingEvents anyway.
            router.push('/');
        } catch (err) {
            logger.info('[handleLeaveEvent] DELETE failed:', errCtx(err));
            toast.error(
                getFetchErrorMessage(err, {
                    fallback: "We couldn't take you off this event. Please try again.",
                })
            );
            leavingRef.current = false;
            setLeavingEvent(false);
        }
    };

    // Phase 65-02: open the Share-Game-QR modal. Mirrors the EventDayModal
    // handleShowGameQR pattern (loading state + error swallow).
    /* DECISION Phase 88.6.1-47 (D-35): CHOSEN — the pressed control stays focusable
       (`aria-disabled`) and a synchronous ref latch (`qrLoadingRef`) refuses a second press,
       released beside the loading reset in the `finally`; the in-flight cue is rule 1's kept label
       with the house spinner, heard as the ", loading" busy suffix (Phase 88.9-46 B29; copy row E6
       and its constant module retired). REJECTED — (a) the native attribute: it drops
       focus off the control the user just pressed, and the QR dialog then records no opener to
       return focus to (W014 case 1); (b) a state-only guard: a second press in the same tick reads
       the previous render's `false` and sends a second request. The look follows the owner's
       accent answer recorded by plan 88.6.1-22: answer 2Q (2026-10-16), the gated accent colour
       pair on the accent rule's `aria-disabled` state — no colour, opacity or disabled utility at
       this call site. Putting the native attribute back is a decision, not a cleanup. */
    const handleShowGameQR = async () => {
        if (qrLoadingRef.current) return;
        if (!singleEvent?.id) return;
        qrLoadingRef.current = true;
        setQrLoading(true);
        try {
            const data = await eventsAPI.getEventInviteToken(singleEvent.id);
            // DECISION Phase 89.6-28 (R-C10): an empty invite_url takes the existing failure arm OVER opening a QR box that encodes nothing.
            if (typeof data?.invite_url !== 'string' || data.invite_url === '') throw new Error('The invite read returned no invite_url');
            setGameInviteUrl(data.invite_url);
            setShowGameQR(true);
        } catch (err) {
            // AMENDED Phase 88.9-65 (X34): warn, matching its Home twin (owner F1, 2026-11-07); was info.
            logger.warn('Failed to get game invite token:', errCtx(err));
            toast.error(
                getFetchErrorMessage(err, {
                    fallback: "We couldn't build the share code. Please try again.",
                })
            );
        } finally {
            qrLoadingRef.current = false;
            setQrLoading(false);
        }
    };

    /* DECISION Phase 88-33 Task 5 (fork 7, RULED 2026-08-17) — AMENDMENT, D-39 house style.
       The hand-rolled second-click handler below is CONVERGED onto `useConfirmAction`
       (two-tap tier): the hook now owns the armed id, the 3s revert window, cross-target
       re-arm safety and the SR announcement; the divergent click-again armed copy this
       control carried (deliberately not spelled out here, so a convergence gate cannot
       match this comment) converges onto the fleet default. The 65-02 EVT-08 INTERACTION — an inline
       second click, never a modal — is preserved exactly; only the implementation moved.
       Reopened by: owner walk 2026-08-13 (affordance-prominence rows) -> fork 7 ruling
       2026-08-17. ORIGINAL MARKER, verbatim: "Phase 65-02 EVT-08 frontend:
       second-click-confirm Remove handler. First click arms a 3s revert timer. Second
       click within the window calls eventsAPI.removeParticipation (Plan 65-01 backend)
       which hard-destroys the EventParticipation row and writes an audit-log row; a
       subsequent QR re-join is silent (no welcome email) per EVT-08."
       Re-hand-rolling this, or promoting it to a ConfirmDialog, is a decision, not a
       cleanup. */
    const performRemoveParticipation = async (targetUserDbId, opts) => {
        // targetUserDbId is User.id (UUID) post-flatten — the value the DELETE
        // endpoint expects. Custom participants have user_id === null and the
        // Remove button is hidden for them at render time.
        if (!targetUserDbId) return;
        // Runs synchronously inside the committing tap, so this arms before the await (X36a).
        const settle = participantRemoveFocus.arm({ from: opts?.from ?? null });
        setRemovingParticipantId(targetUserDbId);
        try {
            await eventsAPI.removeParticipation(singleEvent.id, targetUserDbId);
            // Optimistically drop the row. No toast (per CONTEXT decision).
            setParticipants(prev => prev.filter(p => p.user_id !== targetUserDbId));
        } catch (err) {
            logger.info('Failed to remove participant:', errCtx(err));
            toast.error(
                getFetchErrorMessage(err, {
                    fallback: "We couldn't remove them from this event. Please try again.",
                    byCode: { forbidden: 'Only group owners and admins can remove someone.' },
                })
            );
        } finally {
            setRemovingParticipantId(null);
            settle();
        }
    };

    // Two-tap tier (fork 7): persistent inline row button, so D-07's auto-closing-menu
    // limit does not bite. Dialog-tier copy authored anyway (superset config) so a
    // retier stays the one-word edit.
    /* DECISION Phase 88.9-65 (X36a, once-over R3, veto open): a committing Remove takes Button busy (gated ink, delayed held spinner) and its name gains , removing, chosen OVER no in-flight sign and OVER a label swap; the 65-02 EVT-08 two-tap is unchanged. Focus recovery is armed with the pressed Remove (from, 88.6.1 A-74) as the Friends Remove, landing on the dialog title, chosen OVER no arm (WebKit drops focus to body) and OVER a copy of the Friends neighbour resolver (duplication) and OVER landing on the next row's control through a shared helper lifted from the Friends page (owner 2026-11-14, Q6 A). */
    const [removingParticipantId, setRemovingParticipantId] = useState(null);
    const participantRemoveFocus = useFocusRecovery();
    const removeParticipantGate = useConfirmAction({
        tier: 'two-tap',
        title: 'Remove this participant?',
        body: 'They are removed from this event for everyone. A QR re-join is silent.',
        confirmLabel: 'Remove',
        onConfirm: (targetUserDbId, ctx) => performRemoveParticipation(targetUserDbId, ctx),
    });

    // 88.6.1-74 (contract C3): the game view's per-key reset — every value a game key owns, back to
    // its `useState` initial value. Never `gameAnsweredFor` (the primary-access and group-401 paths
    // call this AFTER the answer; a reset there would hold the loader over their banner), and never
    // `userRole` / `userScope` / `groupMembers` (Phase 87.3-04's unresolved-identity rule; a GROUP
    // read's access answer resets those itself).
    const clearGameKeyData = () => {
        setGame(null);
        setEvents([]);
        setGameViewGroupName(null);
        setEventRsvpStatuses({});
        setReviews([]);
        setUserReview(null);
        setReviewForm({ rating: 2.5, review_text: '', is_recommended: true });
        setGameError(null);
        setLoadedFor(null);
        setReadLoadedFor({});
        setSectionLoadError((prev) => ({ ...prev, groupEvents: null, fanOut: null, reviews: null, gameRoster: null }));
    };

    // 88.6.1-74 (review r1 D16, the group-access truth): a group read's access or gone answer
    // withdraws the GROUP content and the member-only state in one current-generation step, and
    // keeps the catalog game, `loadedFor` and `loadedEntityKeyRef` — never clearGameKeyData(), which
    // would clear the game. DECISION Phase 88.6.1-74 (C1, side reads).
    const withdrawGroupContent = () => {
        setEvents([]);
        setGameViewGroupName(null);
        setEventRsvpStatuses({});
        setReviews([]);
        setUserReview(null);
        setReviewForm({ rating: 2.5, review_text: '', is_recommended: true });
        setGroupMembers([]);
        setUserRole(null);
        setUserScope('none');
        setReadLoadedFor({});
        setSectionLoadError((prev) => ({ ...prev, groupEvents: null, fanOut: null, reviews: null, gameRoster: null }));
    };

    const fetchGameData = async () => {
        if (!game_id) return undefined;
        // 88.6.1-74 (carry-in, contract C4, review r2 #84): this run's generation, taken before the
        // first await. A run that is no longer the newest writes NOTHING after any await and its
        // finally does nothing. A run of EITHER view supersedes the other view's in-flight run (both
        // write `loadedFor`, `loadedEntityKeyRef` and `loading`), so this bumps the event view's
        // counter too. No start-of-run `gameError` clear (C2): the error stays until the newest run
        // succeeds.
        const gen = ++gameFetchGenRef.current;
        eventFetchGenRef.current += 1;
        const isCurrentRun = () => gen === gameFetchGenRef.current;
        // PRIMARY rules only (the first-run clear below); a side read's refresh is its own key.
        const isRefresh = loadedFor === entityKey;
        const readsAtStart = readLoadedFor;
        // 88.6.1-74 (M2-01): a run for a DIFFERENT key forgets which game key last answered; a
        // same-key run keeps it, so an identity re-run shows no loader flash.
        setGameAnsweredFor((k) => (k === entityKey ? k : null));

        // Identity-only re-run (selfUuid resolved after first load of the SAME
        // game): refresh in place — no full-page loading flash (#1/#18).
        // 88.6.1-74 (C3): a NEW key starts from a clean slate, so game B never shows game A.
        if (loadedEntityKeyRef.current !== entityKey) {
            setLoading(true);
            clearGameKeyData();
            // 88.9-40 (SESSION-01): C3's clean slate now covers the sign-in decision too.
            signIn.resetDecision();
        }
        /* DECISION Phase 88.9-52 (A-31): a run proves the session (clears this path's sign-in latch)
           only when its game read answered AND no group read answered 401, decided in the finally
           below — chosen OVER clearing the latch at the game read's own success (88.9-40: a later
           group read's 401 in the same run then found the latch clear and redirected again, on
           every return, with no bound) and OVER moving the call beside the last clean write (that
           misses the two clean early returns — a group read's 403 that withdraws the group content,
           and a failed refresh — where the game read did prove the session and a kept latch would
           turn the person's next real expiry into a banner instead of sign-in). Review r2 #311 is
           kept: a group read's 401 still takes the primary-401 path; with the latch set that path
           is the sign-in banner, never a second redirect. The event view does not loop (its roster
           401 is a side failure, review r3 M-01) and is unchanged. Changing this is a decision, not
           a cleanup. */
        let gameReadAnswered = false;
        let sawUnauthorized = false;
        try {
            // Fetch game details using gamesAPI which includes proper API URL and auth
            let gameData;
            try {
                gameData = await gamesAPI.getGame(game_id);
            } catch (error) {
                logger.info('Error fetching game data:', errCtx(error));
                if (!isCurrentRun()) return undefined;
                /* DECISION Phase 88-25 (Req 14 / T-88-25-02): a failed load is TRACKED and rendered as
                   the shared fetch-error treatment, chosen OVER the silent `console.error` this
                   shipped with. `game` stays null after a swallowed failure, so the render fell
                   through to the "Game not found" dead end below — a 500 or a dropped connection was
                   reported to the person as a definitive statement that the game does not exist, with
                   no retry and only a back-link. Empty and failed are different facts (UI-SPEC 9.2);
                   a `not_found` code still reaches the not-found branch, which is the one case where
                   that copy is TRUE.

                   Keep the ERROR object, not a flattened string: useFetchErrorState reads
                   `ApiError.code` off it.
                   AMENDED Phase 88.6.1-74 (AC-29 / RF1, owner ruling 2026-10-05): the PRIMARY failure is
                   still tracked exactly as above. A failed REFRESH keeps the game and its lists and is
                   shown by RF1 (RefreshFailedNotice, between the breadcrumb and the game card). The
                   start-of-run `gameError` clear is gone: it hid the notice at the press (contract C2).
                   A side failure of a read that has not loaded for this key is no longer tracked here:
                   it rendered nothing, and RF1's "earlier" sentence would be false over data that never
                   loaded (named trade-off: that case loses this state's tab-return re-attempt; Task 3's
                   section notices re-arm it per read). `getGame`'s access or gone answers (plan 70's
                   isAccessOrGoneError) drop the game (C10), and a side read's failure is stored
                   code-less (P-2 / C11); a group read's access answer is not tracked at all — it
                   withdraws the group content and keeps the game — except its `unauthorized`, which is
                   tracked as the primary 401 is (review r2 #311). A run of either view supersedes the
                   other view's in-flight run (the cross-view generation bump), chosen over a key-compare
                   guard on `setLoadedFor` alone, which would let the stale run's other writes land
                   (review r2 #84). Changing this is a decision, not a cleanup. */
                const code = error instanceof ApiError ? error.code : 'unknown';
                if (isAccessOrGoneError({ showError: true, code })) {
                    // C10: an access or gone answer drops the game; the ApiError itself is stored so
                    // the full banner reads its code.
                    clearGameKeyData();
                    setGameError(error);
                } else {
                    setGameError(
                        error instanceof Error ? error : new Error("The game request didn't complete.")
                    );
                }
                return { isError: true };
            }
            if (!isCurrentRun()) return undefined;
            setGame(gameData);
            // 88.9-40 (SESSION-01): a game read that succeeded proves the session (clears this path's latch).
            // AMENDED Phase 88.9-52 (A-31): only once the run ends with no 401 from a group read — the
            // call now sits in the finally (see the DECISION above the try).
            gameReadAnswered = true;
            setLoadedFor(entityKey);
            // A first run (or a full banner's Try again) gives way to the content at once.
            if (!isRefresh) setGameError(null);

            // 88.6.1-74: each side read's recorded failure, by read name (the per-read rule below).
            const sideFailures = {};
            // DECISION Phase 88.6.1-74 (C1, side reads): ONE line logs a review or roster failure,
            // as the side catch did before each read got its own catch (the roster must still run
            // after a reviews failure, so `Add Review` and the member actions are decided by it).
            const logSideFailure = (error) => {
                logger.info('Error fetching game details:', errCtx(error));
            };
            // DECISION Phase 88.6.1-74 (C1, side reads): a GROUP read's answer is classified on its
            // thrown ApiError FIRST (C11's scoped exception): a 401 takes the primary-401 path (review
            // r2 #311); any other access or gone answer withdraws the group content and ends the run
            // clean (no error of any kind); anything else returns null and is recorded for its read.
            const answerGroupRead = (error) => {
                const code = error instanceof ApiError ? error.code : 'unknown';
                if (code === 'unauthorized') {
                    sawUnauthorized = true;
                    clearGameKeyData();
                    setGameError(error);
                    return { isError: true };
                }
                if (isAccessOrGoneError({ showError: true, code })) {
                    withdrawGroupContent();
                    setGameError(null);
                    return { isError: false };
                }
                return null;
            };
            // Only fetch events, reviews, and role when group_id is available
            if (group_id) {
                // Fetch events for this game in this group
                // Use eventsAPI.getGroupEvents which automatically includes Authorization header
                let eventsData;
                let eventsFailed = false;
                try {
                    eventsData = await eventsAPI.getGroupEvents(group_id);
                } catch (error) {
                    // AMENDED Phase 88.9-65 (X34): warn, matching its Home twin (owner F1, 2026-11-07); was info.
                    logger.warn('Error fetching events:', errCtx(error));
                    if (!isCurrentRun()) return undefined;
                    // DECISION Phase 88.6.1-74 (C1, side reads): no empty-list write; the access
                    // answer first, then the failure is recorded and the fan-out skipped.
                    const answered = answerGroupRead(error);
                    if (answered) return answered;
                    sideFailures.groupEvents = error;
                    eventsFailed = true;
                }
                if (!isCurrentRun()) return undefined;

                if (!eventsFailed) {
                    // Ensure eventsData is an array before filtering
                    if (!Array.isArray(eventsData)) {
                        /* DECISION Phase 88.6-18 (AC-2, T-84-01): this conversion carries a SHAPE
                           DESCRIPTOR of the received value, never the value — chosen OVER passing
                           `eventsData` through as `logger.info`'s ctx the way the other ten
                           conversions pass `errCtx(err)`. There is no caught error here; the second
                           argument WAS the response payload, which is exactly the shape
                           `logger.ts`'s T-84-01 rule forbids reaching the Sentry payload. Re-adding
                           the payload "so the log is useful" is a decision, not a fix.
                           Level is `logger.info` and NOT `logger.warn` for the reason AC-2's owner
                           amendment of 2026-09-13 records: `logger.warn` is `Sentry.captureMessage`,
                           an EVENT, and under `replaysOnErrorSampleRate: 1.0` an event flushes the
                           Session Replay buffer. The severity lives in the message, not the channel.
                           AMENDED Phase 88.9-65 (X34, from the owner's F1 ruling, veto open): the 1.0 premise is stale, the rate is 0.1 (sentry.client.config.js ("replaysOnErrorSampleRate: 0.1,")). This shape line stays info; the share-code and group-nights catches warn like their Home twins, chosen OVER breadcrumbs that reach Sentry only beside a later event. */
                        logger.info('Events data is not an array:', { received: eventsData === null ? 'null' : typeof eventsData });
                        eventsData = [];
                    }

                    const gameEvents = eventsData.filter(event => event.game_id === game_id);
                    setEvents(gameEvents);
                    // 88.9-52 (W35): any night of THIS group names it (not only this game's nights).
                    const namedNight = eventsData.find(
                        (event) => event?.Group?.id === group_id && typeof event.Group.name === 'string' && event.Group.name
                    );
                    setGameViewGroupName(namedNight ? namedNight.Group.name : null);
                    stampRead('groupEvents');

                    // Fetch RSVP statuses for each event (for BallotSection).
                    // Phase 87.3-04: gate on identity resolution — this whole
                    // per-event my-RSVP derive keys on selfUuid vs nested User.id.
                    // While selfUuid is unresolved, skip it (indeterminate); the
                    // fetch effect's selfUuid dep re-runs this once identity resolves.
                    //
                    // 88-33 Task 7 step 1c (owner-ruled 2026-08-20): the fan-out is
                    // scoped to the UPCOMING partition only — history cards render the
                    // session record without RSVP/ballot UI (see the DECISION marker at
                    // the history render), so fetching per-event RSVP for all history
                    // was an N+1 over deep history with zero readers (r1#15/r3#18).
                    // Same partition predicate as the render's useMemo split.
                    const rsvpFanoutNow = new Date();
                    const upcomingGameEvents = gameEvents.filter(evt =>
                        evt.status !== 'cancelled' &&
                        evt.start_date &&
                        new Date(evt.start_date) > rsvpFanoutNow
                    );
                    if (selfUuid && upcomingGameEvents.length > 0) {
                        // DECISION Phase 88.6.1-74 (C1, side reads): a failed per-event read keeps its
                        // previous value (never a null write); the fan-out stamps only when every
                        // per-event request in it succeeded.
                        const rsvpStatusMap = {};
                        const failedIds = [];
                        let fanOutError = null;
                        await Promise.all(upcomingGameEvents.map(async (evt) => {
                            try {
                                const rsvpData = await rsvpAPI.getEventRsvps(evt.id);
                                const myRsvp = (rsvpData.rsvps || []).find(r => r.User?.id === selfUuid);
                                rsvpStatusMap[evt.id] = myRsvp?.status || null;
                            } catch (error) {
                                failedIds.push(evt.id);
                                if (!fanOutError) fanOutError = error;
                            }
                        }));
                        if (!isCurrentRun()) return undefined;
                        setEventRsvpStatuses((prev) => {
                            const next = { ...rsvpStatusMap };
                            for (const id of failedIds) next[id] = prev[id] ?? null;
                            return next;
                        });
                        if (failedIds.length > 0) sideFailures.fanOut = fanOutError;
                        else stampRead('fanOut');
                    }
                }

                // Fetch reviews for this game in this group
                // Use gameReviewsAPI.getGameReviews which automatically includes Authorization header
                // The 3rd arg is the caller's own identity (is-me review marker):
                // send selfUuid. This runs inside the selfUuid-keyed fetch effect
                // (deps at L303), so it re-fires with the resolved UUID once
                // identity lands; before then it sends null (is-me indeterminate).
                let reviewsData;
                let reviewsFailed = false;
                try {
                    reviewsData = await gameReviewsAPI.getGameReviews(game_id, group_id, selfUuid || null);
                } catch (error) {
                    logSideFailure(error);
                    if (!isCurrentRun()) return undefined;
                    const answered = answerGroupRead(error);
                    if (answered) return answered;
                    sideFailures.reviews = error;
                    reviewsFailed = true;
                }
                if (!isCurrentRun()) return undefined;
                if (!reviewsFailed) {
                    setReviews(Array.isArray(reviewsData) ? reviewsData : []);
                    stampRead('reviews');
                }

                // Find current user's review + derive role.
                // Phase 87.3-04 (D-01): the per-page usersAPI.getUser(user.sub)
                // self-fetch is REMOVED — selfUuid now comes from the shared
                // useSelfIdentity() hook. `user?.sub` here only gates "logged in".
                if (user?.sub) {
                    // Get user's role in the group
                    // Use groupsAPI.getGroupMembers which automatically includes Authorization header
                    let fetchedGroupMembers;
                    let rosterFailed = false;
                    try {
                        fetchedGroupMembers = await groupsAPI.getGroupMembers(group_id);
                    } catch (error) {
                        logSideFailure(error);
                        if (!isCurrentRun()) return undefined;
                        const answered = answerGroupRead(error);
                        if (answered) return answered;
                        sideFailures.gameRoster = error;
                        rosterFailed = true;
                    }
                    if (!isCurrentRun()) return undefined;
                    if (!rosterFailed && Array.isArray(fetchedGroupMembers)) {
                        setGroupMembers(fetchedGroupMembers);
                        // Phase 87.3-04: gate the scope derive on identity —
                        // unresolved selfUuid stays indeterminate (never 'none').
                        // AMENDED Phase 88.6.1-74 (group access answer): the rule covers an UNRESOLVED
                        // identity only; a group read's access or gone answer is a server answer, so
                        // the withdrawal resets userRole / userScope / groupMembers to their initial
                        // values (what a fresh load by that user shows); see DECISION Phase 88.6.1-74
                        // (C1, side reads).
                        if (selfUuid) {
                            const { role, scope } = resolveUserScope(fetchedGroupMembers, selfUuid);
                            setUserRole(role);
                            setUserScope(scope);
                        }
                        stampRead('gameRoster');
                    }

                    // Phase 87.3-04 (this file ("const isUserReview = !!selfUuid && review.User?.id === selfUuid;") sibling / Req 4): own-review detection
                    // keys on nested User.id vs selfUuid. Gated on resolution so an
                    // unresolved identity reads as "no own review yet" (loading),
                    // never mislabels someone else's review as mine.
                    if (selfUuid) {
                        const myReview = Array.isArray(reviewsData) ? reviewsData.find(r => r.User?.id === selfUuid) : null;
                        if (myReview) {
                            setUserReview(myReview);
                            // DECISION quick-260930-w9v: the saved rating is converted to a number here and a
                            // stored 0 is kept, chosen over Number(...) || 2.5. The API sends the DECIMAL column
                            // as a string; the review form before Phase 70 was a number input that accepted 0,
                            // and || 2.5 would show such a review as 2.5 stars and resave it as 2.5 on a
                            // text-only edit. Only a missing or non-numeric rating takes the 2.5 default.
                            // StarRatingPicker converts too; both are deliberate.
                            const savedRating = Number(myReview.rating);
                            setReviewForm({
                                rating: myReview.rating != null && Number.isFinite(savedRating) ? savedRating : 2.5,
                                review_text: myReview.review_text || '',
                                is_recommended: myReview.is_recommended !== false
                            });
                        }
                    }
                }
            }
            if (!isCurrentRun()) return undefined;
            // 88.6.1-74 — the per-read rule (DECISION Phase 88.6.1-74 (C1, side reads)): a recorded
            // failure of a read that had loaded for this key at run start is a failed refresh, shown
            // by RF1 through the code-less 88-25 fallback (P-2 under C10); a failure of a read that
            // had not loaded goes to its section notice (owner ruling D8-r2), and the run ends clean.
            const failedReads = Object.keys(sideFailures);
            const neverLoaded = {};
            for (const read of failedReads) {
                if (readsAtStart[read] !== entityKey) neverLoaded[read] = sideFailures[read];
            }
            recordNeverLoaded(neverLoaded);
            if (failedReads.some((read) => readsAtStart[read] === entityKey)) {
                setGameError(new Error("The game request didn't complete."));
                return { isError: true };
            }
            setGameError(null);
            return { isError: false };
        } finally {
            if (isCurrentRun()) {
                loadedEntityKeyRef.current = entityKey;
                setGameAnsweredFor(entityKey);
                setLoading(false);
                // 88.9-52 (A-31): the newest run only, and only when no group read answered 401 (a fan-out read's 401 is a side failure and does not count).
                if (gameReadAnswered && !sawUnauthorized) signIn.markSessionProven();
            }
        }
    };

    /* Adapter onto the shared fetch-error pair, matching the shipped 88-14/88-18 shape. `refetch`
       must be STABLE — the hook puts it in a useCallback dep AND in its refocus-recovery effect
       deps — and `fetchGameData` is re-declared every render, hence the ref hop. */
    const fetchGameDataRef = useRef(null);
    useEffect(() => {
        fetchGameDataRef.current = fetchGameData;
    });
    const retryGameData = useCallback(() => fetchGameDataRef.current?.(), []);
    // 88.6.1-74 (plan 25's hand-off, review r2 #139): the hook re-fetches on every visible
    // `visibilitychange` while armed, and a 404 is a final answer, so `not_found` never arms it.
    // Every other code stays armed (access can be granted, a session renewed). Nothing on screen
    // changes: "Game not found" renders from `!game`, and the banner gate already excludes it.
    const gameErrorArmedCode = gameError instanceof ApiError ? gameError.code : 'unknown';
    const gameErrorArmed = Boolean(gameError) && gameErrorArmedCode !== 'not_found';
    const gameErrorState = useFetchErrorState({
        isError: gameErrorArmed,
        error: gameError,
        refetch: retryGameData,
    });
    // 88.6.1-74 (contract C10): the game view's `retained`, plan 70's hook over `loadedFor`.
    const gameRetained = useRetainedContent(loadedFor === entityKey, gameErrorState);
    // 88.6.1-74: ONE composed ref for both game titles — RF1's focus target and the title-overflow
    // observer's node.
    // AMENDED Phase 88.9-52 (R4 C1): the overflow observer is gone with the title clamp, so this
    // is RF1's focus target only. The callback is kept (not swapped for the bare ref object) so
    // both title arms keep one stable ref identity.
    const attachGameTitle = useCallback((node) => {
        gameTitleRef.current = node;
    }, []);

    // 88.6.1-25 (AC-5): the event view's adapter, copied from the game view's above (the same ref hop,
    // because fetchEventOnly is re-declared every render and the hook needs a STABLE refetch). A
    // same-event retry does NOT clear `eventError` first, so the banner stays mounted (its own
    // retrying state) until the retry settles instead of flashing "Event not found".
    const fetchEventOnlyRef = useRef(null);
    useEffect(() => {
        fetchEventOnlyRef.current = fetchEventOnly;
    });
    const retryEventOnly = useCallback(() => fetchEventOnlyRef.current?.(), []);
    // 88.6.1-25 (review r2 #139): the hook re-fetches on every visible `visibilitychange` while it is
    // armed, so it is armed only for answers that can CHANGE. Not for a 404 (final), and not for a 401
    // whose redirect or held loader owns the screen; `forbidden` stays armed (access can be granted)
    // and so does `account_deleted` (gate (iii)'s fallthrough reads this state). Kept separate from the
    // terminal-code list in fetchEventOnly, so replacing that list does not touch this predicate.
    const eventErrorArmedCode = eventError instanceof ApiError ? eventError.code : 'unknown';
    const eventErrorArmed =
        Boolean(eventError) &&
        eventErrorArmedCode !== 'not_found' &&
        !(eventErrorArmedCode === 'unauthorized' && signIn.decision !== 'declined');
    const eventErrorState = useFetchErrorState({
        // 88.6.1-74: plan 25's armed predicate over `eventError`, OR a side-read failure of a read
        // that had loaded (code-less, P-2). Plan 25's gates read `eventError` itself for the access
        // states, so a side failure never reaches E1 or the redirect.
        isError: eventErrorArmed || Boolean(eventSideError),
        error: eventError || eventSideError,
        refetch: retryEventOnly,
    });
    // 88.6.1-74 (contract C10): the event view's `retained` — plan 70's hook over the success-only
    // `loadedFor`, so an access or gone answer is never a refresh failure.
    const eventRetained = useRetainedContent(loadedFor === entityKey, eventErrorState);

    // 88.6.1-74 (owner ruling D8-r2 and its follow-up): one state per never-loaded side read, each
    // over its own stored error with the view's retry adapter, so a section notice's Retry re-runs
    // the page fetch and its tab-return re-attempt arms while it shows. A code-less failure shows
    // the ratified line (`fallbackMessage`); a coded one shows the register sentence. No `byCode`.
    const reviewsLoadState = useFetchErrorState(
        { isError: Boolean(sectionLoadError.reviews), error: sectionLoadError.reviews, refetch: retryGameData },
        { fallbackMessage: REVIEWS_LOAD_FAILED }
    );
    const sessionsLoadState = useFetchErrorState(
        { isError: Boolean(sectionLoadError.groupEvents), error: sectionLoadError.groupEvents, refetch: retryGameData },
        { fallbackMessage: SESSIONS_LOAD_FAILED }
    );
    const myRsvpsLoadState = useFetchErrorState(
        { isError: Boolean(sectionLoadError.fanOut), error: sectionLoadError.fanOut, refetch: retryGameData },
        { fallbackMessage: MY_RSVPS_LOAD_FAILED }
    );
    const groupRoleLoadState = useFetchErrorState(
        { isError: Boolean(sectionLoadError.gameRoster), error: sectionLoadError.gameRoster, refetch: retryGameData },
        { fallbackMessage: GROUP_ROLE_LOAD_FAILED }
    );
    const rosterLoadState = useFetchErrorState(
        { isError: Boolean(sectionLoadError.roster), error: sectionLoadError.roster, refetch: retryEventOnly },
        { fallbackMessage: ROSTER_LOAD_FAILED }
    );
    const repliesLoadState = useFetchErrorState(
        { isError: Boolean(sectionLoadError.rsvpList), error: sectionLoadError.rsvpList, refetch: retryEventOnly },
        { fallbackMessage: REPLIES_LOAD_FAILED }
    );
    const bringsLoadState = useFetchErrorState(
        { isError: Boolean(sectionLoadError.brings), error: sectionLoadError.brings, refetch: retryEventOnly },
        { fallbackMessage: BRINGS_LOAD_FAILED }
    );
    // 88.6.1-74 (review r1 D16): true while any GROUP read (the group events, the reviews, the
    // roster) has loaded for this key — the group-content guard's `retained`.
    const groupContentRetained = GROUP_CONTENT_READS.some((read) => readLoadedFor[read] === entityKey);

    // DECISION Phase 88.6.1-25 (D-01): CHOSEN — a latched `window.location.replace` to sign-in on ANY
    // 401 from the event fetch, decided only after `useUser` has settled and only for the CURRENT
    // fetch generation, with the per-event latch written BEFORE navigating and read fail-closed.
    // REJECTED (a): redirect only when the app sees no session (a stale session would get a banner
    // whose old remedy was false). REJECTED (b): `withPageAuthRequired` on the whole page (wider than
    // the phase). REJECTED (c): assigning `window.location.href` (Back would return to a page that
    // redirects again). REJECTED (d): a return address read from the query (an open redirect; SPEC
    // Constraint). REJECTED (e): deciding inside the fetch's catch (it cannot wait for the session to
    // settle; that is the SPEC's concurrency backstop race). PREMISE (RESEARCH MC-6): session storage
    // belongs to the tab, so the latch survives the same-tab round trip through Auth0; the signed-out
    // phone e2e (e2e/event-link-signed-out.spec.ts) measures it in Chromium and owner check A on iOS.
    // WHY NO LOOP (review r2 #305): 401 -> latch -> sign-in -> a 403 / 404 / 410 or a good load
    // clears it -> a later 401 redirects once more -> a 401 on return finds the latch and gets the
    // banner. Only an answer that proves the session clears the latch; a 401 never does.
    // Removing the latch or the auth-settled gate is a decision, not a cleanup.
    // AMENDED Phase 88.9-40 (owner ruling SESSION-01, register page 9 / 88.9-PICKS-B9.json, 2026-11-07):
    // the latch, its fail-closed storage and the sign-in URL now live in the shared guard —
    // src/lib/hooks/useSignInRedirect.ts ("DECISION Phase 88.9-40 (SESSION-01, owner ruling") and
    // src/lib/signIn.ts — keyed per path + search under the ngauth prefix (one key per event link, as
    // before), chosen OVER the per-event key in this file (one rule for every protected page).
    // REJECTED (b) re-tested at the width SESSION-01 now IS: the latch is still chosen OVER
    // withPageAuthRequired, which redirects only a visitor with no user (a live cookie with a rejected
    // token would 401 here with no way out), uses location.assign (REJECTED (c)'s Back trap) and has
    // no latch. The game view now takes the same answer arm: a 401 from the game read redirects once.
    // No signed-out arm on this page: a signed-out visitor's read 401s through the proxy, and
    // e2e/event-link-signed-out.spec.ts pins that a bad id, a 403 and a 500 render their own screens
    // with no sign-in request. The per-event clean slate (88.6.1-25 retention rule) is kept: a new
    // event or game resets the decision with resetDecision(), which never touches the latch.
    useEffect(() => {
        if (authLoading || !event_id) return;
        if (!(eventError instanceof ApiError) || eventError.code !== 'unauthorized') return;
        // A newer run is in flight: its answer, not this one, decides.
        if (eventErrorGenRef.current !== eventFetchGenRef.current) return;
        if (signIn.decision !== 'idle') return;
        // The shared guard reads and writes the latch fail-closed, then replaces — or declines to the
        // banner when the latch is already set (back from sign-in) or storage failed.
        signIn.requestSignIn();
    }, [eventError, authLoading, event_id, signIn.decision, signIn.requestSignIn]);

    /* DECISION Phase 88.6.1-47 (H6 / D-04 / D-05): CHOSEN — arm the shared `useFocusRecovery`
       hook (plan 88.6.1-04) at the confirmed delete. The dialog's own restore returns focus to the
       opener (the row's Delete or its kebab trigger), and when the refetch then removes that
       session's card, focus goes to the heading of the list that held it: `Upcoming (N)` while
       that section survives, else `Game Sessions (N)`, which is always rendered. No heading is
       minted and no `tabIndex` is written in markup (D-05): the hook adds the attribute itself.
       REJECTED — (a) focusing at the end of `performDeleteEvent`: the refetch commits later, so it
       would focus too early and then lose focus again (RESEARCH M-2.1 fact 2); (b) awaiting the
       refetch before closing: the gate closes only after `onConfirm` resolves, so it would hold
       the dialog open through the reload; (c) a per-consumer close handler on the dialog
       (`DECISION Phase 88.6-44`, no per-consumer `onCloseAutoFocus`). No `from` is passed: this
       runs as the dialog's `onConfirm`, which receives no event, and the closing dialog's restore
       is the primitive's, which the hook follows (its consumer contract, point 5). */
    const upcomingHeadingRef = useRef(null);
    const sessionsHeadingRef = useRef(null);
    const sessionFocus = useFocusRecovery({ fallback: sessionsHeadingRef });

    // Runs ONLY after the dialog gate below has been explicitly confirmed.
    const performDeleteEvent = async (event_id) => {
        const inUpcoming = upcomingEvents.some((e) => e.id === event_id);
        const settle = sessionFocus.arm({ preferred: () => (inUpcoming ? upcomingHeadingRef.current : null) });
        try {
            await eventsAPI.deleteEvent(event_id);
            // Refresh events after deletion
            fetchGameData();
        } catch (error) {
            logger.info('Error deleting event:', errCtx(error));
            // The shipped copy stated the owner/admin rule unconditionally, so a network blip
            // was reported as a permissions problem. It is now the `forbidden` branch only.
            toast.error(
                getFetchErrorMessage(error, {
                    fallback: "We couldn't delete this session. Please try again.",
                    byCode: { forbidden: 'Only group owners and admins can delete a session.' },
                })
            );
            // Re-thrown so the gate stays OPEN on failure (useConfirmAction's
            // contract) — swallowing it here would close the dialog and read as
            // "deleted" when the DELETE was refused.
            throw error;
        } finally {
            // Releases the focus arm (H6) when this host's own work ends; the refetch above is
            // un-awaited on purpose and the hook still acts when it commits.
            settle();
        }
    };

    /* DECISION Phase 88-11 (D-09/D-40, Req 11, UI-SPEC §11.2): session delete is on the
       DIALOG tier, replacing the native browser confirm that shipped here. (The literal
       call is not written out anywhere in this file, comment included — Req 11's CI gate is
       a plain grep and does not exempt comments.) Chosen OVER two-tap,
       which is the cheaper gate and is what the phone affordance's host (KebabMenu) already
       supports: a play record is SHARED data — the scores and who was there vanish for
       everyone, which is a consequence the label "Delete" cannot convey, and D-09's rule
       ("does it need explaining?") therefore puts it on a dialog. The kebab additionally
       cannot host two-tap at all (D-07: the menu unmounts the armed trigger). Retiering this
       is a one-word edit by design — but it is a decision, not a simplification. */
    // DECISION Phase 88.9-56 (owner ruling R-C3a, 88.9-RULINGS.md, 2026-11-10, 'hear'): every confirm dialog's pending
    // confirm carries the house spinner and a heard verb derived from its own confirmLabel (Q6(b)), chosen OVER the
    // default-off that left this gate silent while its write ran (ConfirmDialog's busy is pending AND a suffix; plan
    // 88.9-45 converted only the two gates whose swap words were ratified copy rows). The visible verb never changes;
    // the verb is heard only; the spinner leaves with the dialog on success (the close is the completion feedback).
    const deleteSessionGate = useConfirmAction({
        tier: 'dialog',
        title: 'Delete this session?',
        body: 'The play record, scores and who was there are deleted for everyone.',
        confirmLabel: 'Delete',
        busySuffix: ', deleting',
        onConfirm: (event_id) => performDeleteEvent(event_id),
    });

    const handleDeleteEvent = (event_id) => {
        if (!user?.sub) return;
        deleteSessionGate.trigger(event_id);
    };

    const handleEditEvent = (event) => {
        setEditingEvent(event);
        setEditEventModal(true);
    };

    // DECISION Phase 88.6.1-68 (one close owner) — refresh only; see the marker at the event-view Edit mount.
    const handleEventUpdated = () => {
        // Capture editingEvent.id before clearing — needed for refreshBringersSet
        // so the 🎲 indicators on the strip + See-all modal drop the removed
        // user immediately (same pattern as Phase 65-02 RSVP-flip-deletes-brings).
        // AMENDED Phase 88.6.1-68: the handler no longer clears editingEvent; the capture stays
        // because this closure's event is the one that was updated, even if a later Edit has
        // opened another.
        const updatedEventId = editingEvent?.id;
        fetchGameData(); // Refresh the event data
        // Phase 71.1-02: bump every per-event refresh signal so child
        // components that hold private state (RsvpSection, BallotSection) and
        // parent-owned derived state (bringersSet) all reflect the cascade.
        setBallotRefreshKey(k => k + 1);
        setRsvpRefreshKey(k => k + 1);
        setBringRefreshKey(k => k + 1);
        if (updatedEventId) refreshBringersSet(updatedEventId).then((bSet) => writeUserBringers(updatedEventId, bSet));
    };

    const handleReviewSubmit = async (e) => {
        e.preventDefault();
        // D-02 guard-before-write: the review body sends selfUuid, so fail loud
        // (no send) if identity has not resolved rather than posting a stale sub.
        if (!user?.sub || !game_id || !group_id) return;
        if (!selfUuid) {
            // ML-02/ML-03 pattern: identity still resolving is user-recoverable —
            // tell them instead of silently swallowing the submit click.
            toast.error('Still loading your account — please try again in a moment.');
            return;
        }

        // CLIENT-side validation is checked BEFORE the try. It used to `throw` into the same
        // catch that handled the network failure, so its own message reached the user only via
        // the `error.message` interpolation this plan removed — moving it out is what lets the
        // catch stop interpolating without losing a real, locally-authored message.
        const ratingValue = parseFloat(reviewForm.rating);
        if (isNaN(ratingValue) || ratingValue < 0 || ratingValue > 5) {
            toast.error('Pick a rating between 0 and 5 stars.');
            return;
        }

        try {
            // Round to nearest 0.5 increment
            const roundedRating = Math.round(ratingValue * 2) / 2;

            // Use gameReviewsAPI.submitReview which automatically includes Authorization header
            const data = await gameReviewsAPI.submitReview({
                user_id: selfUuid,
                group_id: group_id,
                game_id: game_id,
                rating: roundedRating,
                review_text: reviewForm.review_text,
                is_recommended: reviewForm.is_recommended
            });
            
            // Update user review state
            setUserReview(data);
            setShowReviewForm(false);
            
            // Refresh reviews
            fetchGameData();
        } catch (error) {
            logger.info('Error submitting review:', errCtx(error));
            toast.error(
                getFetchErrorMessage(error, {
                    fallback: "We couldn't save your review. Please try again.",
                })
            );
        }
    };


    // R-C5 (88.9-56): ratings are stored on a 0-5 scale. drawnRating is the half-star value the
    // glyphs draw (3.7 draws 3.5); the stars and their spoken label both read it, so they agree.
    const clampRating = (rating) => Math.max(0, Math.min(5, Number(rating) || 0));
    const drawnRating = (rating) => Math.floor(clampRating(rating) * 2) / 2;

    const renderStars = (rating) => {
        const drawn = drawnRating(rating);
        const fullStars = Math.floor(drawn);
        const hasHalfStar = drawn % 1 === 0.5;
        const emptyStars = 5 - fullStars - (hasHalfStar ? 1 : 0);
        return '★'.repeat(fullStars) + (hasHalfStar ? '½' : '') + '☆'.repeat(emptyStars);
    };

    /* DECISION Phase 88-33 Task 7 step 1b (fork G, owner-ruled 2026-08-20; supersedes fork B's
       filter-out mechanism): the mixed-route events SPLIT into an Upcoming section (rendered
       ABOVE Game Sessions, RSVP/Ballot/BringSummary intact) and a history-only Game Sessions
       list — chosen OVER (a) filtering the shared per-event map down to history-only, which
       would have silently deleted the game view's ONLY interactive RSVP/voting/bring UI for
       future events (those components render inside this map; the only other mount is the
       event_id view), and OVER (b) a BE-side filter, rejected because the shared route also
       feeds RSVP/Ballot, which need future events. Owner's words: "upcoming games should be at
       the top in their own section, then a history section of all the previous games played."
       Memoized: this is a ~2500-line component — an inline sort/partition on every render is a
       churn hazard (r2/r3 triage). Partition contract matches 88-34 Task 2's BE sweep:
       upcoming = start_date > now && status !== 'cancelled'; history = start_date <= now &&
       status !== 'cancelled', sorted start_date DESC. Collapsing the two sections back into
       one filtered list is a decision, not a cleanup. */
    const { upcomingEvents, historyEvents } = useMemo(() => {
        const now = new Date();
        const upcoming = [];
        const history = [];
        for (const evt of events) {
            if (evt.status === 'cancelled') continue;
            if (evt.start_date && new Date(evt.start_date) > now) upcoming.push(evt);
            else history.push(evt);
        }
        upcoming.sort((a, b) => new Date(a.start_date) - new Date(b.start_date));
        history.sort((a, b) => new Date(b.start_date) - new Date(a.start_date));
        return { upcomingEvents: upcoming, historyEvents: history };
    }, [events]);

    // Filter and sort events — the user-facing filters apply to the HISTORY
    // partition only (Game Sessions is history-only post-split; the Upcoming
    // section has no filters).
    useEffect(() => {
        let filtered = [...historyEvents];
        
        // Date range filter
        /* DECISION Phase 88.9-52 (R4-A2): From and To are CALENDAR DAYS in the viewer's zone, the zone
           each session card prints its date in, bounded by the house date-only helpers, chosen OVER
           new Date(value) (UTC midnight) with a browser-local setHours end: west of UTC that ended
           the To day at 07:59 UTC of the day itself, so the filter dropped the To date's own
           sessions (the Profile override printed a day early for the same reason). A value that is
           not a YYYY-MM-DD day (a five-digit year) bounds nothing, where the old parse bounded
           by whatever the engine made of it. The zone is a dependency of this effect. Going back to new Date on these two strings is
           a decision, not a cleanup. */
        const fromDate = dateOnlyDayStart(filters.dateFrom, timezone);
        if (fromDate) {
            filtered = filtered.filter(event => new Date(event.start_date) >= fromDate);
        }
        const toDate = dateOnlyDayEnd(filters.dateTo, timezone); // the whole To day is included
        if (toDate) {
            filtered = filtered.filter(event => new Date(event.start_date) <= toDate);
        }
        
        // Player won filter
        if (filters.playerWon) {
            filtered = filtered.filter(event => 
                event.Winner && event.Winner.username?.toLowerCase().includes(filters.playerWon.toLowerCase())
            );
        }
        
        // Player picked filter
        if (filters.playerPicked) {
            filtered = filtered.filter(event => 
                event.PickedBy && event.PickedBy.username?.toLowerCase().includes(filters.playerPicked.toLowerCase())
            );
        }
        
        // Player participated filter
        if (filters.playerParticipated) {
            filtered = filtered.filter(event => 
                event.EventParticipations?.some(p => 
                    p.User?.username?.toLowerCase().includes(filters.playerParticipated.toLowerCase())
                )
            );
        }
        
        // Duration filters
        if (filters.minDuration) {
            const minDur = parseInt(filters.minDuration);
            filtered = filtered.filter(event => event.duration_minutes >= minDur);
        }
        if (filters.maxDuration) {
            const maxDur = parseInt(filters.maxDuration);
            filtered = filtered.filter(event => event.duration_minutes <= maxDur);
        }
        
        // Player count filter
        if (filters.minPlayers) {
            const minPlayers = parseInt(filters.minPlayers);
            filtered = filtered.filter(event => 
                event.EventParticipations?.length >= minPlayers
            );
        }
        
        // Max score filter (sessions with at least one player scoring >= this value)
        if (filters.maxScore) {
            const minScore = parseFloat(filters.maxScore);
            filtered = filtered.filter(event => 
                event.EventParticipations?.some(p => p.score !== null && parseFloat(p.score) >= minScore)
            );
        }
        
        // Sorting
        switch (filters.sortBy) {
            case 'date_desc':
                filtered.sort((a, b) => new Date(b.start_date) - new Date(a.start_date));
                break;
            case 'date_asc':
                filtered.sort((a, b) => new Date(a.start_date) - new Date(b.start_date));
                break;
            case 'score_desc':
                filtered.sort((a, b) => {
                    const maxScoreA = Math.max(...(a.EventParticipations?.map(p => parseFloat(p.score) || 0) || [0]));
                    const maxScoreB = Math.max(...(b.EventParticipations?.map(p => parseFloat(p.score) || 0) || [0]));
                    return maxScoreB - maxScoreA;
                });
                break;
            case 'score_asc':
                filtered.sort((a, b) => {
                    const maxScoreA = Math.max(...(a.EventParticipations?.map(p => parseFloat(p.score) || 0) || [0]));
                    const maxScoreB = Math.max(...(b.EventParticipations?.map(p => parseFloat(p.score) || 0) || [0]));
                    return maxScoreA - maxScoreB;
                });
                break;
            case 'duration_desc':
                filtered.sort((a, b) => (b.duration_minutes || 0) - (a.duration_minutes || 0));
                break;
            case 'duration_asc':
                filtered.sort((a, b) => (a.duration_minutes || 0) - (b.duration_minutes || 0));
                break;
        }
        
        setFilteredEvents(filtered);
        setVisibleSessions(3); // Reset visible count when filters change
    }, [historyEvents, filters, timezone]);

    const handleFilterChange = (key, value) => {
        setFilters(prev => ({ ...prev, [key]: value }));
    };

    const clearFilters = () => {
        setFilters({
            dateFrom: '',
            dateTo: '',
            playerWon: '',
            playerPicked: '',
            playerParticipated: '',
            minDuration: '',
            maxDuration: '',
            minPlayers: '',
            maxScore: '',
            sortBy: 'date_desc'
        });
    };

    const showMoreSessions = () => {
        setVisibleSessions(prev => prev + 3);
    };

    const displayedEvents = filteredEvents.slice(0, visibleSessions);

    // 88.6.1-52 (D-25, E5; review #212, #59): the Sessions date range is backwards only when BOTH
    // values are complete dates — the YYYY-MM-DD shape with exactly four year digits, and not
    // earlier than 1000-01-01 — and the To string sorts before the From string. Under that guard
    // string order really is date order; a bare `filters.dateTo < filters.dateFrom` is not: a
    // five-digit year sorts by its first character, and Chrome's progressive year values
    // (0002-…, 0020-…, 0202-…) while a desktop year is typed sort before any real year, so the
    // alert would fire mid-entry. Equal dates are valid ("on or after").
    // `new Date(...)` is deliberately not used: `new Date('10000-01-01')` is not an ISO date
    // string, so what it parses to depends on the engine, and it would hide the five-digit case
    // only by accident.
    const isCompleteSessionDate = (value) => /^\d{4}-\d{2}-\d{2}$/.test(value) && value >= '1000-01-01';
    const sessionDateRangeInverted =
        isCompleteSessionDate(filters.dateFrom) &&
        isCompleteSessionDate(filters.dateTo) &&
        filters.dateTo < filters.dateFrom;

    // Shared per-event card renderer for the Upcoming and Game Sessions sections
    // (88-33 Task 7 step 1b — the card is defined ONCE; `interactive` controls
    // whether the RSVP/Ballot/BringSummary surfaces mount, see the marker there).
    const renderSessionCard = (event, index, { interactive }) => (
                            <div key={event.id} className={`pl-4 py-2 ${index > 0 ? 'border-t-2 border-line-strong pt-4' : ''}`} style={{ borderLeft: '4px solid var(--color-btn-primary-bg)' }}>
                                {/* DECISION Phase 89.6-29 (game-rows): the session row and its date line are .bb-row, so the three-dot menu or the Edit / Delete pair moves under the date and winner when they do not fit whole, chosen OVER holding the date line on one unbreakable line (the page scrolled sideways, 370px at 320 / 200%) and OVER shrinking the text. GR (owner, 2026-11-22: 'A row stays a row while everything in it fits whole. When it does not, items stack.'). Sessions come first on this page (pick OW-1 note). Changing this is a decision, not a cleanup. */}
                                <div className="bb-row items-start justify-between gap-4 mb-2">
                                    <div className="bb-row-text">
                                        <div className="bb-row items-center gap-3 mb-2">
                                            <p className="font-bold text-content-primary">
                                                {formatDate(event.start_date, timezone)}
                                            </p>
                                            {event.duration_minutes && (
                                                <span className="text-sm text-content-secondary">
                                                    • {formatDuration(event.duration_minutes)}
                                                </span>
                                            )}
                                        </div>
                                        {/* D-03 / R2 #171: the Group-Win line below goes 600 -> 400.
                                            The weight was not the differentiator here — the ✓ glyph
                                            is a NON-COLOUR cue and it stays, beside the success
                                            colour token. */}
                                        {event.is_group_win ? (
                                            <p className="text-sm text-content-status-success mb-1">
                                                ✓ Group Win
                                            </p>
                                        ) : event.Winner && (
                                            <p className="text-sm text-content-secondary mb-1">
                                                Winner: <span className="text-content-link">
                                                    {event.Winner.is_custom ? (
                                                        <>{event.Winner.username || event.Winner.name || 'Unknown'}{' '}<span className="text-xs text-content-muted ml-0.5">(Guest)</span></>
                                                    ) : (
                                                        <ClickableMemberName userId={event.Winner.id} username={event.Winner.username || 'Unknown'} />
                                                    )}
                                                </span>
                                            </p>
                                        )}
                                        {/* DECISION Phase 88.6.1-52 (R10 / AC-31, shared rule 12): CHOSEN — `whitespace-pre-line` +
                                            `wrap-anywhere`, the ONE pair decided for all five typed-text sites so plans 88.6.1-29,
                                            88.6.1-38 and 88.6.1-52 agree; the value stays a React text child.
                                            REJECTED (a): `whitespace-pre-wrap` — it keeps runs of spaces and leading indentation,
                                            which a comment or a review does not need, and the five sites must not diverge.
                                            REJECTED (b): the `break-word` wrap utility for this site. This paragraph sits in a
                                            `flex-1` item with no `min-w-0` (the card's left column), and only `overflow-wrap: anywhere`
                                            lowers the min-content width that a flex item's `min-width: auto` resolves to; `break-word`
                                            would still let one long pasted string widen the whole card past a 375px screen.
                                            REJECTED (c): splitting the text on newlines into separate elements, or injecting it as
                                            HTML (SPEC Constraint: user-entered text is rendered as text).
                                            CHOSEN as well (owner ruling #115, 2026-10-13): each value passes through plan 88.6.1-84's
                                            shared `collapseBlankLines`, so a run of three or more breaks renders as one blank line,
                                            OVER rendering every break as typed (a flood of blank lines pushes the card off a phone
                                            screen) and OVER a server cap (it would change stored text); the stored text is
                                            untouched, and all five sites call the same helper. Dropping either class or the helper
                                            call is a decision, not a cleanup.
                                            AMENDED Phase 89.6-29 (game-rows): the left column is now .bb-row-text, which still sets no min-width, so REJECTED (b)'s reason holds unchanged. */}
                                        {event.comments && (
                                            <p className="text-content-secondary mt-1 text-sm italic whitespace-pre-line wrap-anywhere">{collapseBlankLines(event.comments)}</p>
                                        )}
                                    </div>
                                    {/* DECISION Phase 88-11 (D-40, F-6c/F-6d): ONE role gate wraps BOTH
                                        breakpoint renderings — chosen OVER duplicating the
                                        `userRole === 'owner' || userRole === 'admin'` test inside each
                                        branch. Splitting the gate is what lets the two drift, and a
                                        phone-only leak would be invisible to a desktop walkthrough; the
                                        gate must keep mirroring the backend's owner/admin 403 on
                                        PUT/DELETE /events/:id for both. Collapsing the two renderings
                                        back into one always-visible cluster is a decision, not a
                                        cleanup — the solid primary/danger pair is exactly the hierarchy
                                        inversion F-6c recorded. */}
                                    {(userRole === 'owner' || userRole === 'admin') && (
                                        <>
                                            {/* Phone: collapse both actions into the shipped kebab,
                                                matching ScheduleList/ManageMembers, so the date, winner
                                                and comment reclaim the full row width (F-6d). */}
                                            <div className="md:hidden bb-row-end">
                                                <KebabMenu
                                                    ariaLabel="Session actions"
                                                    items={[
                                                        {
                                                            label: 'Edit',
                                                            onClick: () => handleEditEvent(event),
                                                        },
                                                        {
                                                            label: 'Delete',
                                                            onClick: () => handleDeleteEvent(event.id),
                                                            danger: true,
                                                            // D-40 + D-07: explicitly NOT the two-tap tier.
                                                            // The menu unmounts the armed item on the first
                                                            // click, so the second tap could never reach it —
                                                            // this Delete routes to the dialog tier instead.
                                                            twoTap: false,
                                                        },
                                                    ]}
                                                />
                                            </div>
                                            {/* Desktop: still visible, demoted to ghost so they stop
                                                outranking the plain-text content they act on (F-6c).
                                                AMENDED Phase 88.9-65 (X49, owner 2026-11-13): Delete takes the danger ink, as its phone twin (the kebab item) already paints it; the ghost weight F-6c gave both is kept (no fill), through Button's ghost-danger variant, chosen OVER a per-site colour class. */}
                                            <div className="hidden md:flex gap-2 bb-row-end">
                                                {/* 88.6-18 (AC-3): `px-3 py-1 text-sm` DELETED from
                                                    both — every one of the three is dead against the
                                                    unlayered `.btn` rule, which declares its own
                                                    `font-size` and `padding`. They are the tree's only
                                                    two entries on `btnCensus`'s TYPED_BUTTON roster and
                                                    that entry goes with them. The ghost DEMOTION these
                                                    two carry (F-6c) is unchanged — it is the variant,
                                                    not the size. */}
                                                <Button
                                                    variant="ghost"
                                                    onClick={() => handleEditEvent(event)}
                                                    title="Edit this session"
                                                >
                                                    Edit
                                                </Button>
                                                <Button
                                                    variant="ghostDanger"
                                                    onClick={() => handleDeleteEvent(event.id)}
                                                    title="Delete this session"
                                                >
                                                    Delete
                                                </Button>
                                            </div>
                                        </>
                                    )}
                                </div>
                                {event.EventParticipations && event.EventParticipations.length > 0 && (
                                    <div className="text-sm mt-3 pt-2 border-t border-line">
                                        <p className="font-bold mb-2 text-content-primary">Participants:</p>
                                        {/* 88.9-52 (W35): one chip per line on a phone (the X47 look, as shipped); from md
                                            the chips sit side by side and wrap, where one per line left a wide card
                                            mostly empty. Same 8px gap both ways. */}
                                        <div className="flex flex-col gap-2 md:flex-row md:flex-wrap">
                                            {event.EventParticipations.map((participation, idx) => (
                                                <div key={idx} className="flex items-center gap-2 flex-wrap">
                                                    {/* DECISION Phase 88.9-65 (X47): the chip wraps by piece on the card ground, chosen OVER the one-line row (a squeezed piece wrapped inside itself and kept its width: the gap the owner saw) and OVER the muted ground; no new colour.
                                                        Pills are the 88.9-63 family (Guest amber, New Player neutral, faction violet), measured on the card with src/lib/wcag.ts, word on fill / fill against the card: amber 5.6360 / 1.2580 light, 5.6471 / 1.9692 dark; violet 5.9744 / 1.4596, 7.7691 / 1.5107; neutral 7.3453 / 1.4261, 6.9642 / 1.5231. The name is 600 like the two names 63 moved, wraps and is never cut; Score and placement never break.
                                                        AMENDED Phase 89.6-29 (game-rows): the name piece is a small house row written with child variants, because the name is ClickableMemberName's own element and takes no class from here: its first item (the name) has a 0px basis and may grow, every item is held to the chip, and the items wrap. So the (Guest) tag or the friend control stays beside the name while the name's longest word fits beside it and moves under the name when it does not, and one word wider than the chip breaks inside the chip. Chosen OVER the one-line name piece (its items could not shrink below the longest word: at 320 / 200% the tag painted 21px outside the chip, a 17-letter word pushed the page 120px sideways, and the 24px friend control was squeezed to 17px beside a long name at normal text) and OVER wrapping alone with no basis (the control dropped under a long name even where it fits beside it). The typed-in name is a span so the rule reaches it. */}
                                                    <span className="flex flex-wrap items-center gap-x-2 gap-y-1 max-w-full px-3 py-1 rounded-sm border border-line bg-surface-card text-content-primary">
                                                        <span className="inline-flex flex-wrap items-center gap-1 min-w-0 font-semibold break-words [&>*]:max-w-full [&>:first-child]:flex-[1_1_0px]">
                                                            {participation.is_custom ? (
                                                                <><span>{participation.User?.username || participation.username || 'Unknown'}</span><span className="text-xs text-content-secondary ml-1">(Guest)</span></>
                                                            ) : (
                                                                // Phase 87.3-06: SANCTIONED flat read. Past-events participation
                                                                // rows come through formatEventWithCustomParticipants (events.js),
                                                                // which replaces EventParticipations with flat entries
                                                                // `{ user_id: ep.User?.id }` — already the Users.id UUID, with NO
                                                                // nested User to source from. The dead `participation.User?.user_id`
                                                                // prefix is dropped; `participation.user_id` here is UUID-keyed
                                                                // (unlike every other flat user_id site) and is allowlisted in the
                                                                // plan-06 residue grep.
                                                                <ClickableMemberName userId={participation.user_id} username={participation.User?.username || participation.username || 'Unknown'} />
                                                            )}
                                                        </span>
                                                        {participation.is_guest && (
                                                            <Pill tone="amber">Guest</Pill>
                                                        )}
                                                        {/* D-16 (88.6-18): `text-content-link` on `bg-surface-muted`
                                                            measures 3.9909, below AA. As a BADGE the "New Player" chip
                                                            below takes `text-content-accent` (4.7121) rather than
                                                            `text-content-secondary` — D-16 distinguishes the two badges
                                                            from its four other sites on exactly that basis.
                                                            AMENDED Phase 88.9-65 (X47 + 63 hand-off b): on the card ground New Player takes the neutral pill pair; the accent ink was priced on the muted ground, where the X17a family melts.
                                                            AMENDED Phase 89.6-30 (N04): owner pick N04 = B (2026-11-22, after holding the card: 'I feel that they are off, but I'm not well versed enough to say why or for what reason'): every tag beside a name renders through src/components/ui/Pill.tsx ("export const PILL_BOX") in one 20px box at regular weight, the reply tag last, and You is written (You) in plain grey words. [New Player is the neutral tag at 400 and its no-break is the block's; the faction is free text, so it is the block's wrap form: whole words, held to the chip.] */}
                                                        {participation.is_new_player && (
                                                            <Pill tone="neutral">New Player</Pill>
                                                        )}
                                                        {participation.faction && (
                                                            <Pill tone="violet" wrap>{participation.faction}</Pill>
                                                        )}
                                                        {/* 88.9-65 (X50): one formatter prints the score (57, not 57.00), and a
                                                            participant with no score shows no Score piece (an absent score
                                                            printed a bare label before). */}
                                                        {formatScore(participation.score) !== null && (
                                                            <span className="text-xs text-content-secondary whitespace-nowrap">
                                                                Score: {formatScore(participation.score)}
                                                            </span>
                                                        )}
                                                        {participation.placement && (
                                                            <span className="text-xs text-content-secondary whitespace-nowrap">
                                                                #{participation.placement}
                                                            </span>
                                                        )}
                                                    </span>
                                                    {participation.is_guest && (userRole === 'owner' || userRole === 'admin') && participation.user_id && (
                                                        <GuestInviteButton groupId={group_id} userId={participation.user_id} guestName={participation.username} />
                                                    )}
                                                </div>
                                            ))}
                                        </div>
                                    </div>
                                )}
                                {/* DECISION Phase 88-33 Task 7 step 1c (owner-ruled 2026-08-20, resolving
                                    triage A2 as a FIX): HISTORY cards are pure session records —
                                    RsvpSection/BallotSection/BringSummary mount ONLY on
                                    Upcoming-partition cards (`interactive`). Chosen OVER rendering
                                    read-only RSVP/ballot strips on history: nobody consults RSVP
                                    intent after the night happened (owner: "I don't really care who
                                    RSVPed or not on games that has already happened. I only care who
                                    was there"), and fetching it for all history is the N+1 the
                                    scoped fan-out in fetchGameData kills at its cause. The event_id
                                    single-event view keeps its full record view (out of scope).
                                    Re-mounting these on history cards is a decision, not a
                                    consistency cleanup. */}
                                {interactive && (
                                    <>
                                        {/* RSVP Section - interactive for future events */}
                                        <RsvpSection
                                            key={`${event.id}-${rsvpRefreshKey}`}
                                            eventId={event.id}
                                            self={self}
                                            eventDate={event.start_date}
                                            onRsvpChange={(status) => {
                                                const prevStatus = eventRsvpStatuses[event.id];
                                                setEventRsvpStatuses(prev => ({ ...prev, [event.id]: status }));
                                                // NO rsvpByUserId patch here: that map is
                                                // single-event data (fetched/read only by the
                                                // event view's strip + See-all) — a per-user
                                                // write from the multi-event view would flatten
                                                // per-event state into a map with no event
                                                // dimension (plan-10 review #2).
                                                // DECISION quick-261021-ffb: opens on the CHANGE to Yes only, CHOSEN over every Yes tap (owner 2026-10-21); a Yes gets
                                                // back in through the Bringing section's control — see the marker in BringSummary.js. Changing this is a decision, not a cleanup.
                                                if (status === 'yes' && prevStatus !== 'yes') {
                                                    setBringPickerEventId(event.id);
                                                    setShowBringPicker(true);
                                                }
                                                setBringRefreshKey(k => k + 1);
                                            }}
                                        />
                                        {/* Ballot Section - game voting */}
                                        {/* 88.6.1-74 (D8-r2 follow-up): no ballot while my RSVPs never
                                            loaded — its gate would tell someone who replied to RSVP. */}
                                        {!myRsvpsLoadState.showError && (
                                            <BallotSection
                                                eventId={event.id}
                                                eventDate={event.start_date}
                                                userRole={userRole}
                                                userRsvpStatus={eventRsvpStatuses[event.id] || null}
                                            />
                                        )}
                                        {/* Bring Summary - who is bringing which games */}
                                        <BringSummary
                                            eventId={event.id}
                                            groupId={group_id}
                                            self={self}
                                            refreshKey={bringRefreshKey}
                                            userRsvpStatus={eventRsvpStatuses[event.id] || null}
                                            onEditClick={() => { setBringPickerEventId(event.id); setShowBringPicker(true); }}
                                        />
                                    </>
                                )}
                            </div>
    );

    /* DECISION Phase 88.6.1-74 (C12, focus when a view is withdrawn): CHOSEN — plan 70's shared
       RetainedContentFocusGuard, once per view's `retained` value, rendered as the LAST child, under
       ONE stable key, of the root `div` of every return from the first early return on. React matches
       a keyed child by its key, not its index, so the guards stay ONE instance through the switch from
       a view to a withdrawal screen and see `retained` flip. The target is the replacement screen's
       title (`withdrawalTitleRef`: E1 / "Event not found" in renderEventMessageState, "Game not
       found" in renderGameNotFound), else plan 04's floor (`main h1`, else `main`) — both view
       headings leave with their views (review r2 #338).
       REJECTED (a): a guard inside each view's return — it unmounts with the view and never sees
       the flip, so focus falls to <body>. REJECTED (b): wrapping the early-return chain in an inner
       render function under one outer fragment — a whole-region re-indent of a megafile and a diff
       nobody can review. REJECTED (c): eventTitleRef / gameTitleRef as the target — gone with the
       view; the ref is null by then. REJECTED (d): the guards as the FIRST child (round 1's shape) —
       React runs the guard's componentDidUpdate before a later sibling's ref attaches, so the title
       ref is still null and focus lands on bare `main`. REJECTED (e): keeping the one-commit "Game
       not found" frame after an in-page key change and keeping the target off it (round 2's shape) —
       the frame is gone instead (the loader gate below, review r3 L-02).
       AMENDED 2026-10-19 (88.6.1 code review A-56): the two full-banner screens — the event banner
       (iii) and the game view's failed-load banner, the screens access answers withdraw to most —
       now carry the target too, on the banner's box (`withdrawalTitleRef` on the wrapper `div`;
       focusElement gives it tabindex -1), so focus lands on the banner that says what happened and
       offers Try again, OVER bare `main` (what it was). REJECTED: a ref on the banner's own title —
       it is a span inside FetchErrorBanner, which takes no title ref, and widening a shared primitive
       for one page is out of proportion; a visually hidden h2 repeating the title — a second copy of
       words the banner's live region already speaks.
       The game view's guard (`gameRetained`) is the fragment's second child, on the same target.
       A THIRD guard, for the group content (`groupContentRetained`, aimed at the game title), sits
       INSIDE the game view as its root's FIRST child: a group withdrawal keeps the game view, so an
       outer guard never sees a flip, and it may sit first because its target is already mounted.
       THE INVARIANT: every return from the first early return on keeps a `div` root whose LAST child
       is {retainedFocusGuards}, with the same key. A return added without it, with another root
       element, or with the guards ahead of a sibling silently remounts them or reads a null target
       on that transition, and focus falls to <body> or bare `main` there. Declared here, above the
       rejected-id gates (the first early returns) and above the two helpers that render it — a
       constant declared below those gates is read before its initialisation on a rejected-id URL.
       Changing this is a decision, not a cleanup. */
    const retainedFocusGuards = (
        <Fragment key="retained-focus-guards">
            <RetainedContentFocusGuard retained={eventRetained} focusTarget={withdrawalTitleRef} />
            <RetainedContentFocusGuard retained={gameRetained} focusTarget={withdrawalTitleRef} />
        </Fragment>
    );

    // 88.6.1-25 (Requirement 1): the ONE layout for the event view's message screens ("Event not
    // found" and, from task 2, no access), so the two cannot drift. Component-local because it renders
    // a Link; declared above the first gate that calls it.
    function renderEventMessageState(title, detail) {
        return (
            <div className="flex items-center justify-center min-h-screen">
                <div className="text-center max-w-md mx-auto px-6">
                    {/* DECISION Phase 88.6.1-25 (message-screen heading): CHOSEN — the title is an h2 at
                        the `heading` size, so a screen reader's heading navigation finds it. REJECTED:
                        an h1 (PAGE_SURFACES in typeScaleTouchedSurfaces.test.ts lists this file and forces
                        every h1 here to the 30/700 Display rung, a look change in a non-look phase).
                        REJECTED: keeping the heading-styled paragraph (its only recorded reason was the
                        heading-count pin, which is bookkeeping; the pin moved with this, review r2 #180). */}
                    <Heading ref={withdrawalTitleRef} level={2} size="heading" className="text-content-primary mb-2">{title}</Heading>
                    <p className="text-content-secondary mb-6">{detail}</p>
                    <Link href="/" className="text-content-link hover:underline inline-flex min-h-11 items-center md:min-h-0 focus:outline-hidden focus-visible:focus-ring rounded-sm px-1 -mx-1">
                        ← Back to Home
                    </Link>
                </div>
                {retainedFocusGuards}
            </div>
        );
    }

    // DECISION Phase 88.6.1-25 (SPEC phone-first floor): the five back links on this page's message
    // screens (the event helper above, "No game selected", and the three below) carry the phone-scoped
    // floor `min-h-11 md:min-h-0` and the house focus ring (Button.tsx, the same string).
    // CHOSEN: the phone-scoped floor (plan 21's WR-503 choice, the UpcomingEventsCard.js idiom).
    // CHOSEN: plan 21's Req 7 ring for recovery controls, because these five are recovery controls on
    // dead-end screens and keyboard focus on them must be as visible as on the banner's Try again.
    // REJECTED (a): an all-widths floor (a desktop look change this phase declined). REJECTED (b):
    // negative-margin compensation (the 44px target would overlap the line above it). REJECTED (c):
    // flooring only the event helper's link (four identical sibling links left under the floor, with
    // no owner). The words are unchanged.
    // AMENDED Phase 89.6-46: owner pick O-1 = B, 2026-11-22 ('Two-colour ring, 2px: a thin inner band plus a darker outer
    // ring'); DECISION Phase 89.6-46 (ring-game-4): the five links take G1 rounded-sm and G2 side room paid back by a
    // negative margin (px-1 -mx-1) OVER a square ring tight on the words — measured radius 0 and ink to ring L2 R2 on
    // S22-no-game in every census cell (rule 10). The pay-back is HORIZONTAL only; REJECTED (b) above is the vertical
    // compensation of the 44px floor and still stands. Changing this is a decision, not a cleanup.
    // The "Game not found" screen: a MOVE of the branch that sat after the 88-25 game gate, now also
    // reached by a rejected game id (no request made, so `userScope` is still 'none' and the
    // scope-aware link below reads Home).
    function renderGameNotFound() {
        return (
            <div className="flex items-center justify-center min-h-screen">
                <div className="text-center">
                    <p ref={withdrawalTitleRef} className="text-content-status-error mb-4">Game not found</p>
                    {/* Phase 71.1 GAMP-11: scope-aware fallback — game-only/none
                        callers fall through to "← Back to Home" since the group
                        page would 403. Group-member/pending see the group link
                        as before. */}
                    {group_id ? (
                        (userScope === 'group-member' || userScope === 'pending') ? (
                            <Link href={`/groupHomePage?id=${group_id}`} className="text-content-link hover:underline inline-flex min-h-11 items-center md:min-h-0 focus:outline-hidden focus-visible:focus-ring rounded-sm px-1 -mx-1">
                                ← Back to Group
                            </Link>
                        ) : (
                            <Link href="/" className="text-content-link hover:underline inline-flex min-h-11 items-center md:min-h-0 focus:outline-hidden focus-visible:focus-ring rounded-sm px-1 -mx-1">
                                ← Back to Home
                            </Link>
                        )
                    ) : (
                        <Link href="/" className="text-content-link hover:underline inline-flex min-h-11 items-center md:min-h-0 focus:outline-hidden focus-visible:focus-ring rounded-sm px-1 -mx-1">
                            ← Back to Home
                        </Link>
                    )}
                </div>
                {retainedFocusGuards}
            </div>
        );
    }

    // 88.6.1-25 (AC-6): the rejected-id gates come FIRST, event then game, above "No game selected"
    // (a rejected id is nulled, so that branch or the loader would otherwise catch it; `loading` starts
    // true and nothing clears it once the fetch effect returns early).
    if (eventIdRejected) return renderEventMessageState(EVENT_NOT_FOUND_TITLE, EVENT_NOT_FOUND_DETAIL);
    if (gameIdRejected) return renderGameNotFound();

    if (!game_id && !event_id) {
        return (
            <div className="flex items-center justify-center min-h-screen">
                <div className="text-center">
                    <p className="text-content-secondary mb-4">No game selected</p>
                    <Link href="/" className="text-content-link hover:underline inline-flex min-h-11 items-center md:min-h-0 focus:outline-hidden focus-visible:focus-ring rounded-sm px-1 -mx-1">
                        ← Back to Home
                    </Link>
                </div>
                {retainedFocusGuards}
            </div>
        );
    }

    // Event-only view (no game_id, e.g. events with ballot voting)
    if (!game_id && singleEvent) {
        return (
            /* DECISION Phase 88 (DEF-88-24-01, owner ruling 2026-08-05): `p-3 md:p-6`, moved
               together with the game-view wrapper below — the full rationale lives at that
               site. Both branches of this ONE route were bare `p-6`; converging only the one
               the deferral happened to cite by line number would have made the phone gutter
               depend on whether the URL carried a game_id, which nobody would read as
               intentional. This is also the branch `/gameDetail?event_id=…&group_id=…`
               actually renders, so it is the one the padding-budget e2e loads.
               NAV-01 (88.9-36): capped together with the game view — see this file ("DECISION Phase 88.9-36 NAV-01").
               AMENDED Phase 89.6-15 (O-M1-sites): the pair is now the px edge tokens, p-edge-card md:p-edge-wide (owner pick O-M1 = D, 2026-11-22: 'Edges stay thin (16px page edge, 12px card edge)'), the same 12px / 24px at normal text that no longer doubles at 200% text. */
            <div className="p-edge-card md:p-edge-wide max-w-7xl mx-auto">
                {/* DECISION Phase 88.6.1-52 (D-46 / R7-M7): this breadcrumb and the game view's below
                    reach the house standard. CHOSEN (a): the house focus ring on both links, per
                    site (`DECISION Phase 88.3-17`, which chose per-site OVER a global
                    `a:focus-visible` rule) — 2px ring + 2px offset sits 4px outside the link, inside
                    the pill's 12px/8px padding and clear of a separator's 8px side margin, so on a
                    one-line pill it never paints over adjacent text. REJECTED: the inset form (that
                    is for flush strips and tight boxes; every breadcrumb in the app uses the outset
                    form). CHOSEN (b): `aria-hidden` on the `>` separators — they are decoration; a
                    screen reader read "greater than" between crumbs; they look the same. CHOSEN
                    (c): `min-w-0` on the nav — inert under today's block parent, kept so a future
                    flex parent cannot let `min-width: auto` beat `max-w-full` and re-open UAT3-D1.
                    This DEPARTS FROM the UAT3-D1 close-out marker in `groupHomePage/page.js`
                    ("deliberately NOT added … add it if one ever becomes one"); SPEC Requirement 11
                    (R7-M7) rules the change, and plan 88.6.1-55 amends that marker in place. These
                    four links plus Profile's Home link (plan 88.6.1-53) are the five D-46 counted.
                    Removing the ring, the attribute or the cap is a decision, not a cleanup.
                    AMENDED Phase 89.6-29 (game-crumbs): same cause plan 20 measured on the planning page: the
                    JSX joins Home, the separator and the name with no space, so the crumbs were one run
                    that broke inside a word at 320 / 200%. Each crumb is now a .bb-crumbs item with its
                    separator inside it, chosen OVER inline text (the glued run) and OVER adding spaces (a
                    separator could end a line apart from its crumb); applies to this nav and the
                    game-view twin. GR (owner, 2026-11-22: 'A row stays a row while everything in it fits
                    whole. When it does not, items stack.'). A div and spans OVER an ol and li: what a
                    screen reader hears stays byte-identical (spoken output is Phase 89.8's, SPEC A7).
                    Each separator's left space is the block's 0.5rem column gap (mr-2 where it was
                    mx-2), so crumbs that fit on one line sit where they sat; a crumb that does not fit
                    moves to the next line as a unit, 4px lower than a wrapped text line was (the block's
                    row gap). Each link's rounded-sm px-1 -mx-1 gives its ring a 4px gutter at no cost in
                    width.
                    DECISION Phase 89.6-46 (ring-night-2): the group crumb (here and in the game view) adds
                    box-decoration-clone, so a group name that wraps keeps that gutter on every line, OVER the
                    unwrapped form, whose wrapped name read ink to ring L2 R2 on R05-event and R05-game at 320 x 568 /
                    200% (owner pick O-1 B, 2026-11-22; rule 10). Home never wraps and is left as it was. One line at
                    normal text, so nothing moves there. Changing this is a decision, not a cleanup. */}
                <nav aria-label="Breadcrumb" className="mb-4 text-sm bg-surface-elevated px-edge-card py-2 rounded-lg inline-block max-w-full wrap-break-word min-w-0">
                    <div className="bb-crumbs">
                        <span>
                            <Link href="/" className="rounded-sm px-1 -mx-1 text-content-link hover:text-content-link-hover transition-colors focus:outline-hidden focus-visible:focus-ring">Home</Link>
                        </span>
                        {effectiveGroupId && singleEvent?.Group?.name && (
                            /* Phase 71.1-02 Blocker 2 fix: only render the group
                               segment when we actually have a group name. The
                               previous fallback to the literal word "group"
                               rendered as "Game night with group" — confusing UI.
                               Backend GET /:event_id now includes Group eagerly
                               (Plan 71.1-02 Blocker 2 backend fix), so this should
                               always populate; the truthy check here is defense-
                               in-depth so old data paths can never display the
                               literal-word fallback. */
                            <span>
                                <span aria-hidden="true" className="text-content-muted mr-2">{'>'}</span>
                                {(userScope === 'group-member' || userScope === 'pending') ? (
                                    <Link href={`/groupHomePage?id=${effectiveGroupId}`} className="rounded-sm px-1 -mx-1 box-decoration-clone text-content-link hover:text-content-link-hover transition-colors focus:outline-hidden focus-visible:focus-ring">
                                        {singleEvent.Group.name}
                                    </Link>
                                ) : (
                                    /* Phase 71.1 GAMP-11: game-only / none — render group
                                       name as static text (no link). Per CONTEXT: "Group
                                       name is shown as context but is not a link — they
                                       can't navigate to a group page they don't belong
                                       to." */
                                    <span className="text-content-secondary">
                                        Game night with {singleEvent.Group.name}
                                    </span>
                                )}
                            </span>
                        )}
                        <span>
                            <span aria-hidden="true" className="text-content-muted mr-2">{'>'}</span>
                            {/* D-03 / R2 #171 (T-88.6-138, same shape as plan 17's breadcrumb): the
                                weight was the ONLY thing marking the current page, so 700 is KEPT as the
                                hierarchy outcome AND the distinction gains a PROGRAMMATIC cue. Without
                                `aria-current` this would have been a visual-weight-only signal. */}
                            <span aria-current="page" className="text-content-primary font-bold">{singleEvent.title || 'Game Night'}</span>
                        </span>
                    </div>
                </nav>

                {/* Phase 62-02: nudge banner so users without a profile TZ
                    notice before they read or edit the event time. */}
                <TimezoneNudgeBanner />

                {/* D-08 (Phase 87.3-04): non-blocking degrade notice on PERMANENT
                    identity-resolution failure. Placed above the scope-gated
                    Participants/RSVP surface (userScope defaults to 'none' when
                    selfUuid can't resolve, hiding those sections) so the failure
                    surfaces loudly-but-small instead of silently. */}
                <FetchErrorBanner state={selfIdentityErrorState} compact />

                {/* DECISION Phase 88.6.1-74 (AC-29 / RF1, event view): CHOSEN — plan 70's shared
                    RefreshFailedNotice, mounted unconditionally here, beside the event it qualifies and
                    below the identity notice. `retained` comes from plan 70's useRetainedContent over
                    the success-only `loadedFor` (C10: an access or gone answer is never RF1); the focus
                    target is the event heading. REJECTED (a): above the breadcrumb or the timezone
                    nudge — farther from the content, and it pushes the RSVP further down at 375px.
                    REJECTED (b): the full E3 banner over the retained event — it hides what is still
                    true, and C6 forbids both forms for one state. REJECTED (c): silence — the owner
                    ruling of 2026-10-05. REJECTED (d): the floor's `main h1` instead of an explicit
                    target — the same element today, but a heading added above would move focus to the
                    top of the page. The access answers (C10) clear the event before this branch can
                    render. Moving or removing this is a decision, not a cleanup. */}
                <RefreshFailedNotice state={eventErrorState} retained={eventRetained} focusTarget={eventTitleRef} className="mb-4" />

                {/* DECISION Phase 88-24 (SPEC Req 2, owner ruling 2026-08-05 = option-a):
                    the `p-3 md:p-6` on the `.card` below — and on all 28 `.card` call sites
                    app-wide — is DELIBERATELY RETAINED, not leftover. Req 2's wording is
                    "`.card` padding overrides removed or promoted to explicit card variants";
                    read as "delete the `p-*`" it does the OPPOSITE of what it intends.

                    Why: `.card` is a layered `@utility` (globals.css, `DECISION Phase 87.8
                    (D-01)`) that declares its own `padding: 1.5rem`. 87.8 moved it to
                    `@utility` PRECISELY so a consumer's padding utility wins. So deleting the
                    `p-3 md:p-6` here does not "clean up" anything — it silently restores 24px
                    at phone width, DOUBLE the ratified 12px top-level-card rung, on every card
                    at once, and blows `e2e/padding-budget.spec.ts`'s <=75px phone budget.

                    Chosen OVER two alternatives: (a) deleting the overrides and re-tuning
                    `@utility card`'s own padding to `0.75rem` + a `md` variant — rejected
                    because `@utility` cannot express a breakpoint without duplicating the
                    block, and it would move every card in one unreviewable step; (b) leaving
                    the three shipped idioms (`p-3 md:p-6`, `p-4 md:p-6`, bare `p-6`) alone —
                    rejected by the owner on 2026-08-05, who accepted the visible ~12px phone
                    tightening on the bare-`p-6` cards in exchange for one idiom app-wide.

                    Removing this utility is a DECISION (it changes rendered padding), not a
                    cleanup. `padding-budget.spec.ts` now covers this surface so the regression
                    fails CI rather than shipping.
                    AMENDED Phase 89.6-15 (O-M1-sites): the pair is now the px edge tokens, p-edge-card md:p-edge-wide (owner pick O-M1 = D, 2026-11-22: 'Edges stay thin (16px page edge, 12px card edge)'), the same 12px / 24px at normal text that no longer doubles at 200% text. The trap above still stands. */}
                <div className="card p-edge-card md:p-edge-wide mb-6">
                    {/* Phase 65-02 EVT-01 + Phase 71.1 GAMP-10: header row with
                        title + scope-aware kebab actions menu. Single-click
                        commits inside the dropdown — kebab placement IS the
                        friction (no second modal, no typed confirm).
                        - owner/admin (group-member scope): Cancel event
                        - game-only scope: Leave event
                        - pending or none: no kebab at all (matches prior pending behavior) */}
                    <div className="flex justify-between items-start gap-3 mb-2">
                        <Heading ref={eventTitleRef} level={1} size="display" className="text-content-primary">{singleEvent.title || 'Game Night'}</Heading>
                        {/* DECISION Phase 88.6-18 (D-12): the second, hand-rolled kebab that lived
                            here CONVERGES onto the shared `KebabMenu` component this file already
                            imports and renders one screen over. It shipped the same dropdown-role
                            markup plan 16 just dropped from the component — a duplicate ARIA
                            contract with a second owner. Re-implementing the post-plan-16 markup in
                            place is NOT a peer option: duplication is rejected by the house tenet,
                            and the dead-state fence forecloses it anyway, because the hand-rolled
                            open state is what the swap deletes.
                            THE OUTER GATE IS KEPT EXPLICITLY (review D56) rather than leaning on
                            plan 16's zero-items-renders-no-trigger rule: that rule is a TEST
                            CONTRACT, not an authorization gate, and keeping the wrapper is cheaper
                            than depending on it. `KebabMenu` maps its `items` UNCONDITIONALLY, so a
                            gate not written into the array is a LEAKED action — and the backend
                            accepts self-leave for any matching `User.id`, so a leaked Leave item
                            does not fail, it SUCCEEDS.
                            The trigger's own size, geometry and ⋮ glyph are DELETED, not converged:
                            the glyph is ICON sizing, stays out of the type scale, and is now
                            `KebabMenu`'s (the trigger's own `text-2xl` glyph sizing and its ⋮ glyph in
                            `KebabMenu.js`, owned by plan 16). This file
                            adds no geometry of its own.

                            DECISION Phase 88.6-18 (D24): both destructive items carry plan 16's
                            opt-in per-item `keepOpen` flag, so the menu stays open for the whole
                            request and "Cancelling…" / "Leaving…" stays readable — exactly
                            today's behaviour, because the hand-rolled menu closed only from its
                            CATCH blocks and its success paths were a `router.push`. Owner ruling
                            2026-09-09 (D24 c). REJECTED, same date: arm (b), a plain swap closing
                            the menu on activation, which would have hidden the in-flight label
                            entirely; and arm (a), re-implementing the markup here, REJECTED-by-tenet
                            as duplication. ONE DELTA IS DISCLOSED rather than hidden, on the FAILURE
                            path only: the menu now stays open with the item re-enabled plus the
                            error toast, where the hand-rolled menu closed. Retry in place.

                            DECISION Phase 88.6-18 (D3): the in-flight gate on both items is plan
                            16's per-item `ariaDisabled` flag and NEVER its native `disabled` key.
                            REJECTED — the NATIVE attribute (`KebabMenu.js` renders `item.disabled`
                            as the real attribute): `keepOpen` deliberately keeps these items mounted
                            AND FOCUSED for the whole request, and a natively-disabled focused element
                            blurs to `<body>`, which is exactly the state this menu's container-bound
                            Escape cannot see — keyboard dismissal would degrade to tabbing the whole
                            document, and it would ship silently green, because jsdom fires no
                            focusout on a disabled item. Two shipped markers carry the split verbatim:
                            the control being ACTED ON gets `aria-disabled`, a control nobody is
                            standing on may stay natively disabled
                            (`src/app/components/NextGameNightCard.tsx`'s pressed RSVP control,
                            `aria-disabled={isFlight`; `src/app/components/EmailAddressSection.tsx`,
                            `the control being ACTED ON gets`).
                            REJECTED — passing NO gate at all and letting the handler latch be the
                            whole guard: it deletes the busy affordance that ships today
                            (`KebabMenu.js`'s per-item `ariaDisabled` rendering, `'aria-disabled': true`) and the programmatic busy state assistive tech
                            depends on, leaving a destructive item looking fully live while a DELETE
                            is in flight.
                            Neither item is `twoTap`: single-tap commit is the Phase 65-02 decision
                            recorded above — the kebab PLACEMENT is the friction — and adding a
                            confirm here would be a behaviour change, not a hardening.
                            AMENDED Phase 88.9-23 (owner pick F9b, 88.9-PICKS-B5.json, 2026-11-07): both
                            items are now twoTap + keepOpen with the delayed enable, chosen OVER the
                            single-tap commit above — one capture tap on Cancel event hard-deleted the
                            walk DB's ballot night with every RSVP, vote and option (2026-11-07 ~12:03 AM
                            Pacific). D24 c holds: the menu stays open and Cancelling… / Leaving… stays
                            readable after the commit.
                            AMENDED Phase 88.9-46 (owner pick O16a + Q3, 88.9-PICKS-B9.json, 2026-11-08): rule 1
                            ends the in-flight WORD on both items — the label stays Cancel event / Leave
                            event with the house spinner (KebabMenu's per-item busy flag) and the in-flight
                            word moves into the heard name (Cancel event, cancelling / Leave event, leaving),
                            chosen OVER the shipped swap to the in-flight word (D24 c, 2026-09-09: the items
                            read Cancelling… / Leaving…); keepOpen and the D3 ariaDisabled rule are kept, so
                            the menu still stays open and focused for the whole request. */}
                        {((userScope === 'group-member' && (userRole === 'owner' || userRole === 'admin')) || userScope === 'game-only') && (
                            <KebabMenu
                                ariaLabel="Event actions"
                                items={[
                                    ...(userScope === 'group-member' && (userRole === 'owner' || userRole === 'admin')
                                        ? [{
                                            label: 'Cancel event',
                                            onClick: handleCancelEvent,
                                            ariaDisabled: cancellingEvent,
                                            busy: cancellingEvent,
                                            busySuffix: ', cancelling',
                                            danger: true,
                                            twoTap: true,
                                            keepOpen: true,
                                        }]
                                        : []),
                                    ...(userScope === 'game-only'
                                        ? [{
                                            label: 'Leave event',
                                            onClick: handleLeaveEvent,
                                            ariaDisabled: leavingEvent,
                                            busy: leavingEvent,
                                            busySuffix: ', leaving',
                                            danger: true,
                                            twoTap: true,
                                            keepOpen: true,
                                        }]
                                        : []),
                                ]}
                            />
                        )}
                    </div>
                    <div className="text-content-secondary space-y-1">
                        {/* Phase 84 PRIM-05: render event start in the viewer's
                            profile TZ via the consolidated datetime layer.
                            formatLongDate is golden-pinned byte-for-byte against
                            the prior bespoke long-form header call. */}
                        <p>
                            {formatLongDate(singleEvent.start_date, timezone)}
                            {' at '}
                            {formatTime(singleEvent.start_date, timezone)}
                        </p>
                        {singleEvent.duration_minutes && <p>Duration: {singleEvent.duration_minutes} minutes</p>}
                        {singleEvent.location && <p>Location: {singleEvent.location}</p>}
                        {singleEvent.notes && <p className="mt-2 text-content-muted">{singleEvent.notes}</p>}
                    </div>
                </div>

                {/* Phase 65-02 EVT-02 + EVT-03 + Phase 71.1 GAMP-02/10:
                    participant compact strip + Share Game QR button. Visible
                    to all group members AND game-only participants (the
                    co-attendee read is part of GAMP-02). The compact strip
                    shows the first 5 participants; "See all (N)" opens a
                    modal with the full list and the Remove control (admins
                    only). The Share Game QR button stays group-member-only
                    per CONTEXT (admin/owner-initiated invites only — not
                    surfaced to game-only callers).
                    AMENDED Phase 88.9-65 (X42, orchestrator decision, veto open): Share Game QR only before the night starts (hasStarted, as the calendar popup and RSVP controls), chosen OVER an ungated button reachable from an old link; a started night shows heading and chips.
                    AMENDED Phase 89.6-28 (X42, D-04 / SPEC A2, owner 2026-11-19 'they should follow the same rule, agreed.' and P-5 2026-11-22 'people might want to join still'): the button shows until the night is over (isNightNotOver: before the start, or still running by D47's window), chosen OVER hiding it at the start; RSVP keeps hasStarted (P-5 No change). */}
                {(userScope === 'group-member' || userScope === 'game-only') && userRole !== 'pending' && participants.length > 0 && (
                    <div className="card p-edge-card md:p-edge-wide mb-6">
                        <div className="bb-row items-center mb-3">
                            <Heading level={2} size="heading" className="bb-row-text text-content-primary">
                                Participants ({participants.length})
                            </Heading>
                            {userScope === 'group-member' && isNightNotOver(singleEvent, Date.now()) && (
                                <div className="bb-row-end">
                                <Button
                                    variant="accent"
                                    onClick={handleShowGameQR}
                                    aria-disabled={qrLoading || undefined}
                                    /* DECISION Phase 88.3-18 (owner ruling on Req 12 UAT test 4 /
                                       11c(c), 2026-08-28): `btn-secondary` -> `btn-accent`, the
                                       SAME treatment as the byte-identical twin in
                                       `EventDayModal.js` (`handleShowGameQR(e, event)`) — same recipe, same QR path, same
                                       title, same label. The owner ruled on the modal instance;
                                       this one moved with it because shipping the SAME-NAMED
                                       control in two treatments is exactly the consistency debt
                                       the milestone tenet forbids leaving un-owned. REJECTED:
                                       leaving this on `.btn-secondary` and deferring it to 88.6's
                                       `Button` migration — the divergence would have been live
                                       through the owner's final re-check. This is a CONSISTENCY
                                       CALL the planner made, not something the owner asked for, so
                                       it is on his re-check list as its own vetoable line; the
                                       revert is one word.
                                       `shrink-0` is KEPT — it is flex-row sizing, not treatment;
                                       dropping it lets this button squeeze against the
                                       "Participants (N)" heading in its `justify-between` row.
                                       Ground is the white `.card` that opens the Participants section, so 5.0216 as above.
                                       Full marker at the `.btn-accent` rule in `globals.css`.
                                       APPENDED 88.6-18 (D23): the amber treatment is unchanged and
                                       its spelling moved onto the `Button` primitive's accent
                                       variant. `shrink-0` is the ONLY retained className; the six
                                       weight/size/layout utilities that sat beside it were all dead
                                       against the unlayered `.btn` rule and are deleted. The
                                       per-site focus string is gone too — the ring now has ONE home,
                                       the cva base (owner ruling 2026-09-15, A-2 arm A).
                                       NEITHER spelling of this control's treatment is QUOTED in this
                                       marker, and that is a receipt constraint rather than style:
                                       `tokenContrast.test.ts` test 47 counts BOTH the legacy class
                                       pair and the primitive prop in this file's RAW source, so a
                                       comment naming either one reds the very gate it documents.
                                       Measured 2026-09-16 — the first draft of this line quoted the
                                       prop and took the count to 2. [AMENDED Phase 88.6.2-21 (W059): test 47's file-level count now reads comment-stripped code, so a comment naming a spelling no longer moves it; the spellings stay described because the slice locator and balloon guard still read raw text and other suites read this file raw (C-8).]
                                       AMENDED Phase 89.6-19 (participants): the row is the house row (GR, owner 2026-11-22): the heading keeps its words whole and Share Game QR moves under it when both do not fit, so the no-shrink class above is retired; the end box keeps the button at its natural width while it fits. Changing this is a decision, not a cleanup. */
                                    title="Share Game QR"
                                    busy={qrLoading}
                                    busySuffix=", loading"
                                >
                                    {/* Decorative — the visible label names the button. Same pair
                                        as the twin's decorative `<svg` in `EventDayModal.js`. While the
                                        code loads the label is kept and the name reads ", loading"
                                        (rule 1, 88.9-46 B29 — the same word 88.9-45 gave the twin). */}
                                    <svg className="w-3.5 h-3.5" aria-hidden="true" focusable="false" fill="none" stroke="currentColor" viewBox="0 0 24 24" strokeWidth={2}>
                                        <path strokeLinecap="round" strokeLinejoin="round" d="M3.75 4.875c0-.621.504-1.125 1.125-1.125h4.5c.621 0 1.125.504 1.125 1.125v4.5c0 .621-.504 1.125-1.125 1.125h-4.5A1.125 1.125 0 013.75 9.375v-4.5zM3.75 14.625c0-.621.504-1.125 1.125-1.125h4.5c.621 0 1.125.504 1.125 1.125v4.5c0 .621-.504 1.125-1.125 1.125h-4.5a1.125 1.125 0 01-1.125-1.125v-4.5zM13.5 4.875c0-.621.504-1.125 1.125-1.125h4.5c.621 0 1.125.504 1.125 1.125v4.5c0 .621-.504 1.125-1.125 1.125h-4.5A1.125 1.125 0 0113.5 9.375v-4.5z" />
                                        <path strokeLinecap="round" strokeLinejoin="round" d="M6.75 6.75h.75v.75h-.75v-.75zM6.75 16.5h.75v.75h-.75v-.75zM16.5 6.75h.75v.75H16.5v-.75zM13.5 13.5h.75v.75h-.75v-.75zM13.5 19.5h.75v.75h-.75v-.75zM19.5 13.5h.75v.75h-.75v-.75zM19.5 19.5h.75v.75h-.75v-.75zM16.5 16.5h.75v.75H16.5v-.75z" />
                                    </svg>
                                    Share Game QR
                                </Button>
                                </div>
                            )}
                        </div>
                        <div className="flex flex-wrap gap-2">
                            {participants.slice(0, 5).map((p, idx) => {
                                const member = p.user_id ? groupMembersByUserId[p.user_id] : null;
                                // Phase 87.3-04: derive the member DB UUID (not the
                                // sub) and look up the RSVP chip on the UUID-keyed map.
                                const memberUuid = member?.id;
                                const role = member?.UserGroup?.role;
                                const status = memberUuid ? rsvpByUserId[memberUuid] : null;
                                const isBringing = p.user_id && bringersSet.has(p.user_id);
                                return (
                                    /* DECISION Phase 88-33 Task 2 (UAT row 520): keyed on the
                                       EventParticipation row id, chosen OVER the shipped
                                       `p.user_id || custom-${p.username}` fallback. Two guests may
                                       legitimately share a display name (fork 3 RULED duplicates
                                       allowed, and the backend accepts them), and the name-derived
                                       key made React duplicate/omit rows outright. Reverting to a
                                       name key is a decision to re-break same-named guests. */
                                    <ParticipantChip
                                        key={p.id ?? p.user_id ?? `row-${idx}`}
                                        participant={p}
                                        rsvpStatus={status}
                                        rsvpUnavailable={repliesLoadState.showError}
                                        nightStarted={hasStarted(singleEvent, Date.now())}
                                        role={role}
                                        isBringing={isBringing}
                                        viewerScope={userScope}
                                        /* Req 15: the invite lives on the STRIP as well as
                                           the See-all modal, deliberately. The modal alone
                                           would not close the dead end — "See all" only
                                           renders past 5 participants, so a 4-person game
                                           night with a guest would still have nowhere to
                                           click. The strip alone would strand guests 6+.
                                           Dropping either surface re-opens the gap for one
                                           half of the events on the app. */
                                        canInvite={canInviteGuest(p, userRole)}
                                        /* effectiveGroupId, NOT the URL group_id: this view
                                           is reachable as a bare /gameDetail?event_id=X (old
                                           QR "Go to event" links), where group_id is null and
                                           the id is derived from the event response. */
                                        groupId={effectiveGroupId}
                                    />
                                );
                            })}
                        </div>
                        {/* DECISION Phase 89.6-46 (ring-night-1): shared focus-ring utility, G1 rounded-sm and G2 side room paid
                            back by a negative margin (px-1 -mx-1) OVER the browser's own outline plan 13 missed — measured
                            not-house on R05-event in every census cell (owner pick O-1 B, 2026-11-22; rule 10). Changing this
                            is a decision, not a cleanup. */}
                        {participants.length > 5 && (
                            <button
                                type="button"
                                onClick={() => setShowAllParticipants(true)}
                                className="mt-3 text-sm text-content-link hover:text-content-link-hover rounded-sm px-1 -mx-1 focus:outline-hidden focus-visible:focus-ring"
                            >
                                See all ({participants.length}) →
                            </button>
                        )}
                        {/* 88.6.1-74 (owner ruling D8-r2 follow-up, E17 / E18): the RSVP list's and
                            the brings' never-loaded notices, inside the card they qualify. */}
                        <SectionLoadFailedNotice state={repliesLoadState} className="mt-3" />
                        <SectionLoadFailedNotice state={bringsLoadState} className="mt-3" />
                    </div>
                )}

                {/* 88.6.1-74 (owner ruling D8-r2, E16): the roster's never-loaded notice stands where
                    the Participants card sits (absent while the roster never loaded). */}
                <SectionLoadFailedNotice state={rosterLoadState} className="mb-6" />

                <div className="space-y-4">
                    <RsvpSection
                        key={`rsvp-${rsvpRefreshKey}`}
                        /* DECISION Phase 88.9-35 (B1a): see the BallotSection mount below — the single-event host passes its page ground.
                           AMENDED Phase 89.6-38 (host-ground): owner pick O-1 = B, 2026-11-22 ('Two-colour ring, 2px: a thin inner band plus a darker outer ring; passes all 96') made the halo inert; the host-ground key is retired, so this site passes or reads no ground. */
                        eventId={singleEvent.id}
                        self={self}
                        eventDate={singleEvent.start_date}
                        onRsvpChange={(status) => {
                            const prevStatus = eventRsvpStatuses[singleEvent.id];
                            setEventRsvpStatuses(prev => ({ ...prev, [singleEvent.id]: status }));
                            // Keep the participant-strip / See-all chips in sync
                            // with the caller's own RSVP — rsvpByUserId is what
                            // they read, and it otherwise stays stale until a
                            // full refetch. Gate on selfUuid per the D-04 async-
                            // resolution rule: unresolved = indeterminate, skip;
                            // the next refetch reconciles.
                            if (selfUuid) {
                                setRsvpByUserId(prev => ({ ...prev, [selfUuid]: status }));
                            }
                            // DECISION quick-261021-ffb: opens on the CHANGE to Yes only, CHOSEN over every Yes tap (owner 2026-10-21); a Yes gets
                            // back in through the Bringing section's control — see the marker in BringSummary.js. Changing this is a decision, not a cleanup.
                            if (status === 'yes' && prevStatus !== 'yes') {
                                setBringPickerEventId(singleEvent.id);
                                setShowBringPicker(true);
                            }
                            setBringRefreshKey(k => k + 1);
                            // Phase 65-02 EVT-02 followup: keep the 🎲
                            // indicator on the strip + See-all modal in sync.
                            // Backend deletes EventBring rows when RSVP flips
                            // to 'no'/'maybe', so the local set must refresh.
                            refreshBringersSet(singleEvent.id).then((bSet) => writeUserBringers(singleEvent.id, bSet));
                        }}
                    />
                    {/* 88.6.1-74 (owner ruling D8-r2 follow-up): no ballot while the RSVP list never
                        loaded — its gate would tell someone who said yes to RSVP. */}
                    {!repliesLoadState.showError && (
                        <BallotSection
                            key={ballotRefreshKey}
                            /* DECISION Phase 88.9-35 (B1a): the single-event view mounts RSVP and the ballot on the PAGE ground, so this host passes page; the list mounts sit inside event cards and keep the card default — passing page there is a decision, not a cleanup.
                               AMENDED Phase 89.6-38 (host-ground): owner pick O-1 = B, 2026-11-22 ('Two-colour ring, 2px: a thin inner band plus a darker outer ring; passes all 96') made the halo inert; the host-ground key is retired, so this site passes or reads no ground. */
                            eventId={singleEvent.id}
                            eventDate={singleEvent.start_date}
                            userRole={userRole}
                            userRsvpStatus={eventRsvpStatuses[singleEvent.id] || null}
                        />
                    )}
                    <BringSummary
                        eventId={singleEvent.id}
                        groupId={effectiveGroupId}
                        self={self}
                        refreshKey={bringRefreshKey}
                        userRsvpStatus={eventRsvpStatuses[singleEvent.id] || null}
                        onEditClick={() => { setBringPickerEventId(singleEvent.id); setShowBringPicker(true); }}
                    />
                </div>

                {/* Recommended Games Section */}
                {eventSuggestions.length > 0 && (
                    <div className="card p-edge-card md:p-edge-wide mt-6">
                        <Heading level={2} size="heading" className="text-content-primary mb-1">Recommended Games</Heading>
                        {suggestionsPlayerCount && (
                            <p className="text-sm text-content-muted mb-4">
                                Games from your group that work for {suggestionsPlayerCount} players
                            </p>
                        )}
                        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                            {eventSuggestions.slice(0, 6).map((game) => (
                                <GameSuggestionCard
                                    key={game.id}
                                    game={game}
                                    // 88.6.1-25 (D-03, D-41): the event's group, not the URL value.
                                    onClick={() => router.push(`/gameDetail?game_id=${game.id}&group_id=${effectiveGroupId}`)}
                                />
                            ))}
                        </div>
                    </div>
                )}

                {(userRole === 'owner' || userRole === 'admin') && (
                    <div className="mt-4 flex gap-2">
                        <Button
                            variant="primary"
                            onClick={() => { setEditingEvent(singleEvent); setEditEventModal(true); }}
                        >
                            Edit Event
                        </Button>
                    </div>
                )}

                {editEventModal && editingEvent && (
                    <CreateEvent
                        // 88.6.1-25 (AC-7, D-41): the event's group, never null from a bare link.
                        group_id={effectiveGroupId}
                        modal={editEventModal}
                        modaltoggle={() => { setEditEventModal(false); setEditingEvent(null); }}
                        // DECISION Phase 88.6.1-68 (one close owner): this host's created-callback only
                        // refreshes; the close after a success is CreateEvent's own modaltoggle(), which
                        // plan 88.6.1-81 calls only while the press's dialog session is still open.
                        // REJECTED: the host closing here too (what shipped: an older update's late
                        // success closed, and at this conditional mount unmounted, an Edit dialog the
                        // person had reopened, with whatever they had typed). The ordinary path is
                        // unchanged (the callback refreshes, then CreateEvent toasts and closes).
                        // Re-adding a close here is a decision, not a cleanup.
                        onEventCreated={() => {
                            // Phase 71.1-02: bump RSVP / brings refresh signals in
                            // addition to the existing ballot bump so the cascade
                            // (Edit Event removing a participant deletes their
                            // RSVP / EventBring / EventBallotVote rows on the
                            // backend) is visible without a manual page refresh.
                            const updatedEventId = singleEvent?.id;
                            fetchEventOnly();
                            setBallotRefreshKey(k => k + 1);
                            setRsvpRefreshKey(k => k + 1);
                            setBringRefreshKey(k => k + 1);
                            if (updatedEventId) refreshBringersSet(updatedEventId).then((bSet) => writeUserBringers(updatedEventId, bSet));
                        }}
                        editingEvent={editingEvent}
                        user={user}
                    />
                )}

                {/* Phase 65-02 EVT-02: See-all participants modal. Renders the
                    full participant list with role badge, RSVP status, and
                    bringing-game indicator. Owner/admin sees a Remove button
                    on each row (other than themselves) wired to the EVT-08
                    second-click confirm flow. */}
                {/* DECISION Phase 88-20 (SPEC Req 9): hosted on the shared <Modal>. The
                    hand-rolled backdrop + `stopPropagation` pair is DELETED rather than
                    ported — Modal owns outside-dismiss, and with it this list finally gets
                    the focus trap, Esc and focus-restore it never had. The nameless close
                    glyph goes with it: <Modal.Header> renders its own labelled Close
                    (SPEC Req 4), so porting the old one would ship two.

                    The `{showAllParticipants && …}` guard is dropped rather than kept beside
                    `open=`: two sources of truth for one dialog's open-ness is how a later
                    edit changes one and not the other. Radix renders nothing when closed.

                    `max-h-[60vh]` on the inner scroller is DROPPED, not preserved: the
                    content surface is already capped at 90vh and <Modal.Body> is the fleet's
                    single scrolling region, so a second inner cap would leave this list
                    shorter than every other migrated modal for no reason. `space-y-2` moves
                    onto the Body; the `-mx-1 px-1` bleed went with the hand-padded shell it
                    was compensating for. (AMENDED 2026-10-24, 88.6.2-33: the cap is 90dvh now, src/app/components/Modal.tsx ("flex max-h-[90dvh] w-[calc(100%-1.5rem)]"))

                    THE PHASE 65-02 EVT-08 TWO-TAP REMOVE RENDERS INSIDE THIS LIST AND IS
                    UNCHANGED — see its handler marker further up. It is now inside a focus
                    trap, which is where it always should have been. Promoting it to a
                    ConfirmDialog because it happens to sit in a dialog now would re-open an
                    owner ruling: the inline second click IS the friction, and a modal on top
                    of a modal is worse on a phone. That is a decision, not a cleanup.

                    88-33 Task 5 amendment (fork 7): "UNCHANGED" now refers to the
                    INTERACTION — the implementation converged onto useConfirmAction
                    (see the amended handler marker); it is still an inline second
                    click, never a modal. */}
                {/* DECISION Phase 89.6-04 (close-cancels): closing the Participants dialog cancels the
                    Remove gate silently, chosen OVER leaving the gate to its own Escape disarm, whose
                    cancel words sit in page-level receipt state and would come back in the reopened
                    dialog's region for up to 4 s. Changing this is a decision, not a cleanup. */}
                <Modal
                    open={showAllParticipants}
                    onClose={() => {
                        removeParticipantGate.cancel();
                        setShowAllParticipants(false);
                    }}
                >
                    <Modal.Header>Participants ({participants.length})</Modal.Header>
                    <Modal.Body className="space-y-2">
                        {participants.map((p, idx) => {
                            const member = p.user_id ? groupMembersByUserId[p.user_id] : null;
                            // Phase 87.3-04: the per-member identity is the DB
                            // UUID (member.id) — feeds ALL FOUR downstream uses
                            // (chip lookup, isCurrentUser, getFriendshipStatus
                            // arg, ClickableMemberName userId) so none is left
                            // sub-shaped against the UUID-keyed provider/routes.
                            const memberUuid = member?.id;
                            const role = member?.UserGroup?.role;
                            const status = memberUuid ? rsvpByUserId[memberUuid] : null;
                            const isBringing = p.user_id && bringersSet.has(p.user_id);
                            const isCurrentUser = !!memberUuid && memberUuid === selfUuid;
                            const canRemove = (userRole === 'owner' || userRole === 'admin')
                                && !!p.user_id // hide for custom guests (no DB user)
                                && !isCurrentUser;
                            // Req 15: same gate object the strip chip uses, so the two
                            // surfaces cannot disagree about who is invitable.
                            const canInvite = canInviteGuest(p, userRole);
                            // 88-33 Task 5 (fork 7): armed state now comes from the gate.
                            const isConfirming = removeParticipantGate.isArmed(p.user_id);
                            // Phase 76 SOCL-06: compute friendship status at the modal call site so the
                            // trailing-slot affordance matches the per-row relationship. SOCL-06 is a
                            // DESKTOP-ONLY bug per CONTEXT — mobile participants modal is already correct
                            // (no hover model; existing inline indicators from ClickableMemberName stay
                            // intact). The Self "You" pill is the one dual-viewport exception CONTEXT
                            // calls out: "visible on both mobile and desktop, not just hover".
                            //
                            // Per-state behavior:
                            //   Self      → 'You' pill on BOTH viewports + route name through plain <span>
                            //               (ClickableMemberName already renders plain <span> for self, so
                            //               the short-circuit is byte-equivalent and avoids a context lookup).
                            //               AMENDED Phase 89.6-30 (N04): owner pick N04 = B (2026-11-22, after holding the card: 'I feel that they are off, but I'm not well versed enough to say why or for what reason'): every tag beside a name renders through src/components/ui/Pill.tsx ("export const PILL_BOX") in one 20px box at regular weight, the reply tag last, and You is written (You) in plain grey words. [The viewer's row reads (You) in plain grey words right after the name, at both widths; the blue You tag is gone.]
                            //   accepted  → 'Friend' pill on DESKTOP ONLY (hidden md:inline-flex) + keep
                            //               name rendering through ClickableMemberName, which draws the
                            //               phone's md:hidden Friend pill right after the name.
                            //               AMENDED Phase 88.9-52 (R19, owner 2026-11-17: A, and "friend
                            //               should come first"): the phone indicator is the same green pill
                            //               (was ticked text) and on BOTH widths Friend comes BEFORE the
                            //               RSVP pill (the desktop pill sat after it), chosen OVER the
                            //               SOCL-06 split. One pill shows per width, so Friend is said once.
                            //   pending_* → unchanged. ClickableMemberName provides desktop hover popover +
                            //               mobile inline indicator.
                            //   none      → unchanged. ClickableMemberName provides 'Add friend' on hover.
                            /* DECISION Phase 88.9-52 (R4-A1, round-3 capture): the friendship read keys on the
                               roster id, else on the participant row's own user id (the flat Users.id the
                               event read sends), so a GUEST who is an accepted friend shows the Friend pill
                               here as on the game page's session rows, chosen OVER the roster id alone (a
                               guest is not on the roster, so the row read 'unknown' and showed no Friend
                               beside rows that did) and OVER routing the guest's name through
                               ClickableMemberName (that would also put the + add-friend control and its
                               popover on every non-roster row, a new action nobody ruled; the name stays the
                               plain text the fallback below draws). A typed-in name has no account and stays
                               'unknown'. Because no ClickableMemberName draws a phone pill on such a row, its
                               one Friend pill below shows at every width. Keying this back on the roster
                               alone is a decision, not a cleanup.
                               AMENDED Phase 88.9-52 (R4 D3, owner 2026-11-18): same controls as elsewhere, his words. The
                               route this marker REJECTED is now CHOSEN, by the owner: every named person on
                               this list who has an account (the roster member, and the guest, by the same
                               friendUuid) goes through ClickableMemberName, the control the session rows
                               use, so a guest who is not yet a friend gets the add-friend control here too,
                               exactly as on the session rows. It supersedes the plain-text guest name and
                               the page pill shown at every width: the name control now draws the phone's
                               Friend pill on a guest row as it does on a member row (4px after the name),
                               so the page's own pill below is the desktop twin on EVERY row and R4 B5's 2px
                               phone pull is dead and removed. Still plain text: a typed-in name (no
                               account, nobody to befriend), the viewer's own row, and a row with no user
                               id at all. The friendship read still keys on friendUuid (unchanged). */
                            const friendUuid = memberUuid || (!p.is_custom && p.user_id) || null;
                            const friendStatus = friendUuid ? getFriendshipStatus(friendUuid) : 'unknown';
                            const isSelfRow = friendStatus === 'self' || isCurrentUser;
                            return (
                                <div
                                    /* Row-id key — see the DECISION marker on the strip's
                                       ParticipantChip above (88-33 Task 2, UAT row 520). */
                                    key={p.id ?? p.user_id ?? `row-${idx}`}
                                    /* 88-33 Task 6 layout (fork 2 / UAT rows 390+573, folded per the
                                       row's own routing note): `flex-wrap` lets the action cluster
                                       DROP TO ITS OWN ROW when the name is long — so an armed
                                       two-tap's wider label pushes the buttons down instead of
                                       squeezing the name into truncation. */
                                    className="flex flex-wrap items-center justify-between gap-3 px-3 py-2 rounded-sm border border-line bg-surface-card"
                                >
                                    {/* INLINE flow (not flex): pills ride after the LAST WORD of the
                                        name like text; the name wraps IN FULL — display never
                                        truncates a person's name (fork 2's agreed direction). */}
                                    <div className="min-w-0 flex-1 basis-48 space-x-1.5 break-words">
                                        {/* DECISION Phase 88.9-63 (X16, owner at N04, 2026-11-11: D): sentence-case
                                            pills, no letter-spacing, and 600 names, chosen OVER C (smaller pills);
                                            600 is an owner-ruled exception to UI-SPEC §4.5. It covers every person,
                                            role and RSVP pill on this page (RsvpStatusPill, the Participants chip and
                                            this row) and the two participant name spans; the pill weights are kept.
                                            The fills are the X17a pill family (the marker is in globals.css at the
                                            pill tokens), so no pill here carries a raw palette step, a dark arm of
                                            its own or an edge. Bringing capitals back on one pill is a decision,
                                            not a cleanup.
                                            AMENDED Phase 89.6-30 (N04): owner pick N04 = B (2026-11-22, after holding the card: 'I feel that they are off, but I'm not well versed enough to say why or for what reason'): every tag beside a name renders through src/components/ui/Pill.tsx ("export const PILL_BOX") in one 20px box at regular weight, the reply tag last, and You is written (You) in plain grey words. [The pill weights are no longer kept: every tag is 400, set by the block. The names stay 600, and sentence case and no letter-spacing stand.] */}
                                        <span className="text-content-primary font-semibold">
                                            {p.is_custom ? (
                                                <>{p.username || 'Guest'}{' '}<span className="text-xs text-content-muted ml-0.5">(Guest)</span></>
                                            ) : isSelfRow ? (
                                                // Self renders as a plain span on both viewports.
                                                // ClickableMemberName already returns a plain <span> for
                                                // status === 'self' (no popover, no indicator) so this
                                                // short-circuit is byte-equivalent on both mobile + desktop.
                                                // Phase 76 SOCL-06: "You" pill — visible on BOTH viewports per
                                                // CONTEXT D-SOCL-06: "visible on both mobile and desktop, not
                                                // just hover". Blue fill matches the existing role-pill family
                                                // (Owner=purple, Admin=blue) while staying distinguishable from
                                                // Owner's purple. Self is a viewer-perspective indicator, not a
                                                // role, but the visual family is the closest existing pattern.
                                                // AMENDED Phase 89.6-30 (N04): owner pick N04 = B (2026-11-22, after holding the card: 'I feel that they are off, but I'm not well versed enough to say why or for what reason'): every tag beside a name renders through src/components/ui/Pill.tsx ("export const PILL_BOX") in one 20px box at regular weight, the reply tag last, and You is written (You) in plain grey words. [The blue You tag that sat after the reply tag is deleted; the note above moved here with it. The viewer still sees it at both widths, as SOCL-06 asked: the words (You) follow the name, a real space apart.]
                                                <><span>{p.username || 'Unknown'}</span>{' '}<span className="text-xs font-normal text-content-muted">(You)</span></>
                                            ) : friendUuid ? (
                                                // R4 D3 (88.9-52): keyed on friendUuid, so a guest with an
                                                // account takes this arm too (it was memberUuid: roster only).
                                                // Stranger / pending / accepted all route through
                                                // ClickableMemberName. For accepted on mobile it draws the
                                                // md:hidden green Friend pill (R19, 88.9-52; ticked text
                                                // before that). For accepted on desktop ClickableMemberName
                                                // renders only the plain name — the desktop-only 'Friend'
                                                // pill below gives desktop its read-only indicator.
                                                <ClickableMemberName userId={friendUuid} username={p.username || 'Unknown'} />
                                            ) : (
                                                // No user id at all on the row. (Until 88.9-52 R4 D3 this arm
                                                // also took every person not on the roster: a guest, or any
                                                // row seen by a game-only viewer. Those have an id and now
                                                // take the arm above.)
                                                // Render plain text — same fallback as before.
                                                <span>{p.username || 'Unknown'}</span>
                                            )}
                                        </span>
                                        {!isSelfRow && friendStatus === 'accepted' && (
                                            // Phase 76 SOCL-06: "Friend" pill — DESKTOP ONLY
                                            // (hidden md:inline-flex). The phone's twin is the md:hidden
                                            // Friend pill ClickableMemberName draws after the name above.
                                            // R19 (88.9-52, owner 2026-11-17): it sits BEFORE the RSVP pill,
                                            // the phone's order; the marker is at the per-state list above.
                                            // History: emerald was picked to echo the
                                            // text-status-success used by that mobile inline indicator for
                                            // continuity; that indicator was the ticked text R19 replaced.
                                            // AMENDED Phase 88.9-52 (R4-A1): desktop only on a ROSTER row. A row
                                            // with no roster member (a guest) has a plain-text name and no phone
                                            // twin, so there this pill shows at every width (marker at friendUuid
                                            // above); Friend is still drawn, and said, once per row.
                                            // Both display arms are whole class names (Tailwind v4 emits nothing
                                            // for a built one); the pill's look is written once.
                                            // AMENDED Phase 88.9-52 (R4 B5, the round-4 re-shoot: at 375 the pill
                                            // sat 6px after a guest's name and 4px after a member's): below md the
                                            // guest arm pulls 2px back (max-md:-ms-0.5), so it sits 4px after the
                                            // name, where ClickableMemberName puts a member's phone pill (its ml-1).
                                            // The 6px is this line's own item spacing (space-x-1.5). From md every
                                            // row draws THIS pill, 6px after the name, so the pull is phone only.
                                            // Chosen OVER moving the member pill to 6px (R19's picked look, and
                                            // the component's gap on every other surface).
                                            // AMENDED Phase 88.9-52 (R4 D3, owner 2026-11-18): both lines above
                                            // (R4-A1's every-width arm and R4 B5's pull) are SUPERSEDED. A guest's
                                            // name now goes through the name control like a member's, which draws
                                            // the phone pill 4px after the name itself, so this pill is the
                                            // desktop twin on every row: one class string, no guest arm, no pull.
                                            // One Friend per row at every width.
                                            // Phase 89.6-30 (N04): the block's own display is replaced by the
                                            // two display classes passed here (tailwind-merge keeps the later
                                            // one), so a phone never shows this twin.
                                            // AMENDED Phase 89.6-44 (owner ruling TC-A, 2026-11-27): this line is INLINE
                                            // flow, so each of its tags (this one, Owner, Admin, Guest and the
                                            // reply tag) is drawn in the block's line-tall box (inText; the marker
                                            // is at src/components/ui/Pill.tsx ("DECISION Phase 89.6-44 (TC-A, tag centring)")).
                                            // The two display classes moved to the box (lineClassName): a hidden
                                            // box hides the tag. The line's item spacing lands on the boxes.
                                            <Pill tone="emerald" inText lineClassName="hidden md:inline-flex">Friend</Pill>
                                        )}
                                        {role === 'owner' && (
                                            <Pill tone="violet" inText>Owner</Pill>
                                        )}
                                        {role === 'admin' && (
                                            <Pill tone="blue" inText>Admin</Pill>
                                        )}
                                        {/* Phase 71.1 GAMP-12: render Guest badge for is_guest=true rows
                                            when viewer is a full group member. Skips render for game-only
                                            viewers (they are guests themselves; redundant on their own row,
                                            and on co-attendee rows the badge isn't load-bearing for their
                                            flow). Tells admins/owners who joined via game-invite QR so they
                                            can decide who to onboard via admin-initiated invite. */}
                                        {p.is_guest && userScope === 'group-member' && (
                                            <Pill tone="amber" inText title="Joined via game-invite QR (not a group member)">Guest</Pill>
                                        )}
                                        {/* DECISION Phase 89.6-30 (reply-last): the reply tag is the LAST tag (owner pick N04 = B, 2026-11-22) and the die stays after it, chosen OVER moving the die before the tags: the die is a picture with its own name, not a tag, and the pick orders tags. (You) is regular weight inside the name span OVER inheriting the name's 600: the pick says plain grey words. Changing this is a decision, not a cleanup. */}
                                        {!repliesLoadState.showError && <RsvpStatusPill inText status={status} nightStarted={hasStarted(singleEvent, Date.now())} />}
                                        {isBringing && (
                                            <span role="img" title="Bringing a game" className="text-sm" aria-label="Bringing a game">🎲</span>
                                        )}
                                    </div>
                                    {(canInvite || canRemove) && (
                                    /* ml-auto: stays right-aligned when it drops to its own row.
                                       DECISION Phase 89.6-19 (participants): Invite and Remove wrap as whole buttons when the row cannot hold both (GR), chosen OVER the no-shrink box that pushed them past the dialog (CI run 45641026757: the dialog scrolled sideways 35px at 320 / 200%). Changing this is a decision, not a cleanup. */
                                    <div className="flex flex-wrap items-center gap-2 ml-auto">
                                        {/* Req 15: the invite sits BEFORE Remove, not after.
                                            Both act on the same guest row, and putting the
                                            constructive action first keeps the destructive
                                            one at the outer edge where the two-tap expects
                                            it — swapping them puts "Remove" under the thumb
                                            that was reaching for "Invite". */}
                                        {canInvite && (
                                            <GuestInviteButton groupId={effectiveGroupId} userId={p.user_id} guestName={p.username} />
                                        )}
                                        {canRemove && (
                                            /* 88-33 Task 5 (fork 7): converged onto the gate —
                                               fleet armed copy via labelFor, 44px floor
                                               (min-h-11 — this control sat at ~26px), and
                                               destructive resting prominence (status-error
                                               box, was muted border-line). The accessible
                                               name names the TARGET, not a bare 'Remove'. */
                                            /* DECISION Phase 88.6-18 (D-09): this control and the
                                               GuestInviteButton above are the phase's ONLY two
                                               `size="sm"` consumers (UI-SPEC §3.3 caps the rung
                                               at exactly these two); a third is a decision, not a
                                               cleanup.
                                               CHANGED: size rung (`size="sm"`), label size
                                               (12 -> 14, forced by `.btn`'s unlayered
                                               `font-size: .875rem`) and radius (`rounded-sm` ->
                                               `.btn`'s 8px). Both are UI-SPEC §1.2 delta V-8 and
                                               are sanctioned by the SPEC amendment "size and
                                               label size; interaction and order unchanged".
                                               UNCHANGED: the Phase 65-02 EVT-08 two-tap
                                               interaction and its `useConfirmAction` wiring, the
                                               invite-before-remove ORDER above, the height
                                               (`min-h-11` moved to the cva base, same 44px) and
                                               the horizontal padding (`px-2` -> `.btn-sm`'s 8px,
                                               byte-identical).
                                               `border border-status-error` is KEPT and is ALIVE
                                               only because plan 05's W19 move layered `.btn`'s
                                               `border: none` reset. `variant="ghost"` because
                                               this control carries no fill today and a bare
                                               `.btn` NEVER maps to `variant="primary"`
                                               (UI-SPEC §3.2). The armed branch's hover is spelled
                                               `enabled-hover:` so `tailwind-merge` sees it as
                                               conflicting with ghost's base token rather than
                                               stacking a second background. */
                                            <Button
                                                size="sm"
                                                variant="ghost"
                                                {...removeParticipantGate.triggerProps(
                                                    p.user_id,
                                                    p.username || 'this participant',
                                                    `Remove ${p.username || 'this participant'} from this event`
                                                )}
                                                /* 88.9-65 (X36a): while the DELETE is out the name keeps the
                                                   person and gains the removing suffix (owner ratified
                                                   2026-11-14). The aria-label above overrides Button's
                                                   sr-only suffix, so the suffix is spelled here too. */
                                                {...(removingParticipantId === p.user_id
                                                    ? { 'aria-label': `Remove ${p.username || 'this participant'} from this event, removing` }
                                                    : {})}
                                                busy={removingParticipantId === p.user_id}
                                                busySuffix=", removing"
                                                className={`border shrink-0 ${
                                                    isConfirming
                                                        ? 'bg-status-error-subtle border-status-error text-content-status-error font-semibold'
                                                        : 'border-status-error text-content-status-error enabled-hover:bg-status-error-subtle'
                                                }`}
                                            >
                                                {/* X69 width (88.9-67): from the arm the label holds the widest of
                                                    Wait (3), (2), (1) and Tap again (R13, 88.9-52: the short visible words,
                                                    so at 375 the armed control stays on the name's line); at rest nothing
                                                    is reserved. */}
                                                <ReservedLabel reserve={removeParticipantGate.reserveFor(p.user_id)}>
                                                    {removeParticipantGate.labelFor(p.user_id, 'Remove')}
                                                </ReservedLabel>
                                            </Button>
                                        )}
                                    </div>
                                    )}
                                </div>
                            );
                        })}
                        {/* 88-33 Task 9 (UAT row 530 FE half, mini-formula tier): honest
                            disclosure of the removal boundary — the 65-02 Remove works only
                            on member rows; guests (no DB user) and your own row go through
                            Edit Event. The remove-any-participant CAPABILITY is a recorded
                            backlog item (needs a new BE delete path), not this phase.
                            AMENDED Phase 88.9-52 (W24, owner ruling R14): the sentence opens Names added by hand, OVER Guests: a guest who has an account does show Remove (only a typed-in name and your own row do not), so the old word contradicted the list above it. */}
                        {(userRole === 'owner' || userRole === 'admin') && (
                            <p className="text-content-muted text-sm">
                                Names added by hand and your own row are removed via Edit Event.
                            </p>
                        )}
                        {/* 88-33 Task 5: the armed-state live region MUST live INSIDE this
                            dialog — Radix aria-hides everything outside an open modal, so a
                            page-level mount would leave the two-tap arm silently
                            unannounced exactly where the control renders. Mounted after
                            the list, sr-only, empty-first (StatusRegion contract). */}
                        {removeParticipantGate.statusNode}
                    </Modal.Body>
                </Modal>

                {/* Phase 65-02 EVT-03: Share Game QR modal — same component +
                    contract used by EventDayModal. Open to all members. */}
                <QRCodeModal
                    isOpen={showGameQR}
                    onClose={() => setShowGameQR(false)}
                    url={gameInviteUrl}
                    title="Game Night Invite QR"
                />

                {/* Phase 65-02 EVT-07: BringGamePicker mount fix. Previously
                    only mounted in the BGG-game branch — clicking RSVP=Yes in
                    the single-event view set state but no modal existed in
                    the DOM, so it never opened. Now mounted alongside the
                    edit-event modal and the Share-QR modal. */}
                <BringGamePicker
                    isOpen={showBringPicker}
                    onClose={() => { setShowBringPicker(false); setBringPickerEventId(null); }}
                    eventId={bringPickerEventId}
                    self={self}
                    onSave={() => {
                        setBringRefreshKey(k => k + 1);
                        // Phase 65-02 EVT-02 followup: show 🎲 immediately
                        // after picking a game without waiting for a remount.
                        if (bringPickerEventId) refreshBringersSet(bringPickerEventId).then((bSet) => writeUserBringers(bringPickerEventId, bSet));
                    }}
                />
                {retainedFocusGuards}
            </div>
        );
    }

    /* DECISION Phase 88.6.1-25 (D-01 / D-02 / AC-2..AC-5): the event view's failure gates, in this
       ORDER, mirroring DECISION Phase 88-25 for the game view below (keep the error object, take the
       copy from its code, check a failure BEFORE "Event not found"). Each answer the event fetch can
       get has its own screen: (i) the loader while a 401's sign-in redirect is pending or under way,
       or while a 410's identity recheck runs; (ii) a 403 is the no-access screen; (iii) every other
       failure, a declined 401 included, is the shared banner with Try again; (iv) only a real 404
       (or a rejected id, gated earlier) reaches "Event not found". REJECTED: classifying in
       fetchEventOnly's old single catch, which also caught the roster fetch, so a members 403 after
       a good event would have become the no-access screen (RESEARCH P-2). Reordering these is a
       decision, not a cleanup.
       AMENDED Phase 88.6.1-74 (AC-29 / RF1, owner ruling 2026-10-05): a transient failure on a
       same-event refresh now shows RF1 INSIDE the event view (the event stays). The access answers
       still drop the event first (C10), now classified by plan 70's isAccessOrGoneError instead of
       the four-code list, so the six widened codes (`gone`, `not_provisioned`, the restore-link
       410s, `token_invalid`) land on (iii) with the register's line. The gates below are unchanged. */
    const eventErrorCode = eventError instanceof ApiError ? eventError.code : null;
    // (i) A 401 holds the loader while the sign-in decision is pending and while redirecting, so
    // "Event not found" never paints for a frame before navigation (RESEARCH P-5); only a declined
    // redirect (latch already set, or storage failed) falls through to the banner.
    const holdEventLoader =
        !game_id && eventErrorCode === 'unauthorized' && signIn.decision !== 'declined';
    // (i) D-02: a 410 holds the loader ONLY while the recheck this run started is in flight, or while
    // the identity query itself reports the deleted account (its effect is routing to goodbye). Any
    // other settled outcome falls through to the banner, so the loader is never a dead end (r2 #31).
    const holdAccountDeletedLoader =
        !game_id &&
        eventErrorCode === 'account_deleted' &&
        (identityRecheckPending || selfIdentityErrorState.code === 'account_deleted');

    // The shared loader (both views) reads copy row E4 and is a labelled status, RouteFallback's
    // contract (role="status" + aria-label), so the loader that holds the redirect is announced.
    // AMENDED Phase 88.9-65 (X35): a status mounted holding its words is not announced; the region below speaks them. AMENDED Phase 88.9-69 (X35): RouteFallback no longer carries that contract either.
    // 88.6.1-74 (review r3 L-02, M2-01): the loader also covers a game key whose game read has not
    // answered in this visit's run, so an in-page key change never paints "Game not found" or a
    // stale game view for one commit. See the AMENDED line on the DECISION Phase 88-25 gate below.
    const gameKeyUnanswered = Boolean(game_id) && gameAnsweredFor !== entityKey;
    // 88.9-40: `signIn.holding` is the game view's redirect frame (the event view's is holdEventLoader).
    // 88.9-52 (A-40): the hook's hold is armed only once the session read has settled, and the game
    // fetch does not wait for it, so a game read that answered 401 FIRST painted the load-failed
    // banner for the frames before the loader and the redirect. The loader holds through that gap;
    // once the session settles the hook decides (redirect, or the banner when the latch is set).
    const holdGameLoader =
        Boolean(game_id) && authLoading && gameError instanceof ApiError && gameError.code === 'unauthorized';
    if (loading || holdEventLoader || holdAccountDeletedLoader || gameKeyUnanswered || signIn.holding || holdGameLoader) {
        return (
            <div className="flex items-center justify-center min-h-screen">
                <p className="text-content-secondary">{PAGE_LOADING_LABEL}</p>
                <StatusRegion settleOnMount className="sr-only" message={PAGE_LOADING_HEARD} />
                {retainedFocusGuards}
            </div>
        );
    }

    // (ii) AC-3: the same helper as "Event not found", so the reused Back to Home link (D-33 row 18)
    // and the layout cannot drift. The terminal arm already cleared any retained event.
    if (!game_id && eventError && eventErrorState.code === 'forbidden') {
        return renderEventMessageState(EVENT_NO_ACCESS_TITLE, EVENT_NO_ACCESS_DETAIL);
    }

    // (iii) AC-5: every other failure, inside the same two wrappers as the game view's banner.
    if (!game_id && !singleEvent && eventErrorState.showError && eventErrorState.code !== 'not_found') {
        return (
            <div className="flex items-center justify-center min-h-screen">
                {/* A-56 (88.6.1 code review): the banner's box is the withdrawal target (the
                    DECISION Phase 88.6.1-74 (C12) marker, AMENDED 2026-10-19). */}
                <div ref={withdrawalTitleRef} className="w-full max-w-md px-6">
                    <FetchErrorBanner
                        state={eventErrorState}
                        thing={EVENT_LOAD_FAILED_THING}
                        // A quoted literal on purpose: loggerCtxShape.test.ts (test 5) gates every reportContext.
                        reportContext="Game detail page — event fetch"
                    />
                </div>
                {retainedFocusGuards}
            </div>
        );
    }

    // POLL-04 (D-SMS-LINK-04): friendly "Event not found" state for SMS
    // links whose event_id was cancelled/deleted between text-send and
    // tap. Distinct from the "Game not found" branch below — the user
    // arrived via /gameDetail?event_id=X expecting an event, so we tell
    // them the event is gone (not the game) and link back to userHome.
    // [AMENDED Phase 88.6.1-25 (D-01 / AC-4)] This gate now receives ONLY a real 404 (a rejected
    // event id is answered by the earlier gate with the same screen); every other failure is
    // classified above it, so the sentence is true whenever it shows.
    if (event_id && !singleEvent) {
        return renderEventMessageState(EVENT_NOT_FOUND_TITLE, EVENT_NOT_FOUND_DETAIL);
    }

    /* DECISION Phase 88-25 (Req 14 / T-88-25-02): a FAILED game load is checked BEFORE the
       "Game not found" branch below. Ordering is load-bearing — a failed fetch also leaves `game`
       null, so flipping these tells someone whose request merely failed that the game does not
       exist, which is a false statement and a dead end with no retry. `not_found` is deliberately
       NOT routed here: a real 404 IS "Game not found", and that branch keeps the scope-aware
       back-link 71.1 GAMP-11 put there.
       AMENDED Phase 88.6.1-74 (key-change frame, review r3 L-02): the shared loader above also
       covers a key whose game read has not answered in this visit's run, so neither branch below
       renders in the one commit after an in-page key change. REJECTED: keeping that frame and
       keeping the focus target off it (round 2's shape) — the page said a game that exists was not
       found, and the target needed a two-way rule. */
    if (!game && gameErrorState.showError && gameErrorState.code !== 'not_found') {
        return (
            <div className="flex items-center justify-center min-h-screen">
                {/* A-56: the banner's box is the withdrawal target (see the event banner above). */}
                <div ref={withdrawalTitleRef} className="w-full max-w-md px-6">
                    <FetchErrorBanner
                        state={gameErrorState}
                        thing="this game"
                        reportContext="Game detail page — game/session fetch"
                    />
                </div>
                {retainedFocusGuards}
            </div>
        );
    }

    if (!game) {
        return renderGameNotFound();
    }

    return (
        // POLL-02: FriendshipStatusProvider lifted to root layout — no longer
        // mounted here. The shared receivedRequests / accept/decline mutators
        // come from the root provider so NotificationBell + friends/page +
        // ClickableMemberName all read from one source of truth.

        /* DECISION Phase 88 (DEF-88-24-01, owner ruling 2026-08-05): this page wrapper is
           `p-3 md:p-6`, NOT a bare `p-6`. Chosen OVER leaving the bare `p-6` that shipped
           here, and over loosening e2e/padding-budget.spec.ts's 75px ceiling.

           Why: at 375px a bare `p-6` spends 48px — 24 per side — before any card inside it
           has spent anything. With 88-24's `.card` convergence that put gameDetail's measured
           padding chain at a predicted 72 of the 75px budget, i.e. passing on 3px of headroom,
           on the app's busiest detail page. It was also the largest of four different page
           gutters shipping across four page wrappers (24 / 12 / 16 / 16). `p-3 md:p-6` is
           userProfile's wrapper verbatim and the ratified 12px phone / 24px desktop rung, so
           this converges rather than inventing a fifth value. Desktop geometry is unchanged.

           88-24 deliberately did NOT make this change — it is not a `.card` site, so it sat
           outside that plan's charter and outside the owner's Task 1 ruling, and it is a
           VISIBLE 12px phone change. It was escalated as DEF-88-24-01 and the owner ruled:
           "You can correct the padding." The sibling wrapper on the event-only branch above
           carries the same value for the same reason — the two must move together or one
           gameDetail URL renders a 24px gutter and another a 12px one.

           Restoring `p-6` is a DECISION (it re-tightens the budget to ~72/75 and re-splits the
           two branches), not a cleanup.
           AMENDED Phase 89.6-15 (O-M1-sites): the pair is now the px edge tokens, p-edge-card md:p-edge-wide (owner pick O-M1 = D, 2026-11-22: 'Edges stay thin (16px page edge, 12px card edge)'), the same 12px / 24px at normal text that no longer doubles at 200% text.

           DECISION Phase 88.9-36 NAV-01 (owner ruling (a), chat 2026-11-07 1:08 PM Pacific): this
           root and the event-view root cap at 7xl (1280px), centred, which WAS the same box as the header nav
           (the nav is now src/app/Header.js ("w-full max-w-[100rem] mx-auto px-4 h-full"), see X5c below), chosen OVER the shipped 6xl
           (1152px) cap, which stopped 64px inside the header and footer box on each side at wide
           screens. Narrowing it again is a decision, not a cleanup.
           DECISION Phase 88.9-59 (X5c, owner at the 88.9-51 glance 2026-11-11: it looks better at 1280; it should look
           fine if the header is at 1600 and the page is 1280): this body stays max-w-7xl (1280) under the 1600 header and
           footer, chosen OVER matching the header's 1600: a single-column page reads better at 1280. Widening it is a
           decision, not a cleanup. Orchestrator default; the owner may overrule from the 1600 picture. */
        <div className="p-edge-card md:p-edge-wide max-w-7xl mx-auto">
            {/* DECISION Phase 88.6.1-74 (C12, focus when a view is withdrawn): the group-content guard. */}
            <RetainedContentFocusGuard retained={groupContentRetained} focusTarget={gameTitleRef} />
            {/* Breadcrumbs */}
            {/* Same ring, hidden separators and `min-w-0` as the event-view breadcrumb — `DECISION Phase 88.6.1-52 (D-46 / R7-M7)`.
                The crumbs are .bb-crumbs items here too: the game-crumbs amendment of that marker has the why. */}
            <nav aria-label="Breadcrumb" className="mb-4 text-sm bg-surface-elevated px-edge-card py-2 rounded-lg inline-block max-w-full wrap-break-word min-w-0">
                <div className="bb-crumbs">
                    <span>
                        <Link href="/" className="rounded-sm px-1 -mx-1 text-content-link hover:text-content-link-hover transition-colors focus:outline-hidden focus-visible:focus-ring">Home</Link>
                    </span>
                    {group_id && (
                        <span>
                            <span aria-hidden="true" className="text-content-muted mr-2">{'>'}</span>
                            {(userScope === 'group-member' || userScope === 'pending') ? (
                                /* Group-context (game_id present) view: group-members
                                   see the link with the group name (or generic "Group"
                                   while loading — graceful, not load-bearing for the
                                   game-only flow).
                                   DECISION Phase 88.9-52 (W35): on this view the name comes from the
                                   group-nights answer this view already reads (each night carries its
                                   Group), chosen OVER the shipped singleEvent read alone (always empty
                                   here, so the crumb always said "Group") and OVER a new group read
                                   for one word. A group with no night at all still reads "Group". */
                                <Link href={`/groupHomePage?id=${group_id}`} className="rounded-sm px-1 -mx-1 box-decoration-clone text-content-link hover:text-content-link-hover transition-colors focus:outline-hidden focus-visible:focus-ring">
                                    {singleEvent?.Group?.name || gameViewGroupName || 'Group'}
                                </Link>
                            ) : singleEvent?.Group?.name ? (
                                /* Phase 71.1 GAMP-11 + Blocker 2 fix: render the
                                   static-text breadcrumb only when we have an actual
                                   group name. Suppress the literal "group" word
                                   fallback to avoid "Game night with group" UI. */
                                <span className="text-content-secondary">
                                    Game night with {singleEvent.Group.name}
                                </span>
                            ) : null}
                        </span>
                    )}
                    <span>
                        <span aria-hidden="true" className="text-content-muted mr-2">{'>'}</span>
                        {/* D-03 / R2 #171 (T-88.6-138): the current-page twin of the single-event
                            breadcrumb above — 700 kept as hierarchy, `aria-current` added so the
                            distinction is not weight-only. */}
                        <span aria-current="page" className="text-content-primary font-bold">{game.name}</span>
                    </span>
                </div>
            </nav>

            {/* DECISION Phase 88.6.1-74 (AC-29 / RF1, game view): CHOSEN — plan 70's shared
                RefreshFailedNotice between the breadcrumb and the game card: above the content it
                qualifies, beside the title focus returns to. REJECTED (a): inside the game card above
                the title — the card's padding and its DECISION Phase 88-24 idiom are not this plan's
                to change. REJECTED (b): below the CTA — it qualifies the whole page, and at 375px it
                would sit below the first screen. REJECTED (c): the full banner over the retained game
                (C6 forbids both forms for one state). Moving or removing this is a decision, not a
                cleanup. */}
            <RefreshFailedNotice state={gameErrorState} retained={gameRetained} focusTarget={gameTitleRef} className="mb-4" />

            {/* Game Details */}
            <div className="card p-edge-card md:p-edge-wide mb-6">
                {game.is_custom ? (
                    /* Custom game: show available details */
                    <div>
                        {/* Phase 65-03 EVT-04: BGG link on game name. Custom games
                            almost always have null bgg_id — fallback renders plain text. */}
                        {/* Phase 76 EVT-09: mobile-only line-clamp + one-shot expand.
                            First mobile tap expands; subsequent taps fall through to
                            the BGG <a> (when bgg_id present).
                            88-33 Task 9 (row 326 twin, r1 triage): the tap fires only when
                            the title ACTUALLY overflows, and a visually-hidden-until-focused
                            button gives keyboard users the same expand (the tap was
                            pointer-only; role="button" on an h1 wrapping a link is invalid).
                            The ONE-SHOT semantics (expand only, no re-collapse) are Phase 76's
                            recorded design and are preserved.
                            AMENDED Phase 88.9-52 (R4 C1, accessibility once-over A2, owner
                            2026-11-18: large text exists because small text blurs together for
                            some people, so cutting text to keep a layout tidy defeats the
                            setting): BOTH of the above are superseded. The title wraps in full
                            at every width; there is no clamp, no tap-to-expand and no button.
                            CHOSEN OVER keeping the two-line clamp (REJECTED: at 200% text two
                            lines at 375 hold about 16 to 20 characters, and the expand was a
                            tap nothing on screen announced plus a button that only showed on
                            keyboard focus) and OVER a visible expand button (REJECTED: a page
                            title should not need asking for). A word longer than the line
                            breaks only when it cannot fit, by the Heading primitive's own
                            overflow-wrap token, so nothing scrolls sideways at 320 / 200%.
                            Every tap on a linked title now goes straight to the BGG link.
                            Re-adding a clamp here is a decision, not a cleanup. */}
                        {/* DECISION Phase 89.6-46 (ring-game-1): the linked game title (here and in the BGG-game twin below) takes the
                            shared focus-ring utility, G1 rounded-sm and G2 side room paid back by a negative margin on every
                            line (px-1 -mx-1 box-decoration-clone) OVER the browser's own outline plan 13 missed — measured
                            not-house on R05-game in every census cell (owner pick O-1 B, 2026-11-22; rule 10). Changing this is
                            a decision, not a cleanup. */}
                        {/* RESEARCH §C.5 corrects D-04: this is NOT a size-less heading. It is
                            an h1 already at `text-3xl`, i.e. already at Display 30, so the
                            migration is a SPELLING move with no size change. Treating it as the
                            "size-less → Body 16" row would shrink a page title by 14px.
                            `font-bold` deletes — it comes from the primitive's base. */}
                        <Heading
                            level={1}
                            size="display"
                            ref={attachGameTitle}
                            id="game-title"
                            tabIndex={-1}
                            className="text-content-primary mb-2"
                        >
                            {game.bgg_id ? (
                                <a
                                    href={`https://boardgamegeek.com/boardgame/${game.bgg_id}`}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="text-content-primary hover:text-content-link hover:underline rounded-sm px-1 -mx-1 box-decoration-clone focus:outline-hidden focus-visible:focus-ring"
                                >
                                    {game.name}
                                </a>
                            ) : (
                                game.name
                            )}
                        </Heading>
                        {game.theme && (
                            <p className="text-content-secondary mb-2">Theme: {game.theme}</p>
                        )}
                        <p className="text-sm text-content-muted">Custom Game</p>
                    </div>
                ) : (
                    /* BGG game: show full detail view */
                    /* DECISION Phase 89.6-29 (game-card): the picture stacks above the details when the title
                       column would be squeezed, chosen OVER a smaller title (GR: nothing shrunk) and OVER
                       dropping the picture (it identifies the game; sessions still come first below).
                       Measured: at 768 wide and 200% text the 12rem picture left the title a column so
                       narrow that 'Imperium:' broke inside the word (CI runs 45910881979 and 45913099717).
                       The row is the house .bb-columns block: from md up the details column takes the
                       block's own 18rem basis, so it wraps under the picture when 18rem no longer fits
                       beside it. Normal text does not move: the gap stays gap-6, the picture keeps the
                       browser's default flex (flex-initial, so the block's basis never sizes it), and on
                       phones the column keeps flex-1 in the stacked layout. GR (owner, 2026-11-22: 'A row
                       stays a row while everything in it fits whole. When it does not, items stack.').
                       Changing this is a decision, not a cleanup. */
                    <div className="bb-columns flex-col md:flex-row gap-6">
                        <SafeImage
                            src={game.image_url}
                            alt={game.name}
                            className="flex-initial w-full max-w-xs mx-auto h-auto md:mx-0 md:w-48 md:h-48 md:max-w-none object-cover rounded-lg"
                        />
                        <div className="max-md:flex-1 min-w-0">
                            {/* Phase 65-03 EVT-04: BGG link on game name. Subtle —
                                link color + underline only on hover; no separate button,
                                no chip, no external-link icon. Fallback to plain text
                                when bgg_id is null (rare on this branch). */}
                            {/* Phase 76 EVT-09: mobile-only line-clamp + one-shot expand.
                                First mobile tap expands; subsequent taps fall through to
                                the BGG <a>. Desktop renders full text + native link click.
                                88-33 Task 9: overflow-gated + keyboard path — see the
                                custom-branch twin's comment above; same treatment.
                                AMENDED Phase 88.9-52 (R4 C1, owner 2026-11-18): superseded, as
                                in the custom-branch twin above: the title wraps in full, with
                                no clamp, no tap-to-expand and no button (the clamp and a
                                visible expand button were both REJECTED there, with the why). */}
                            {/* RESEARCH §C.5, same correction as the custom-game twin above:
                                already an h1 at Display 30, so no size change. */}
                            <Heading
                                level={1}
                                size="display"
                                ref={attachGameTitle}
                                id="game-title"
                                tabIndex={-1}
                                className="text-content-primary mb-2"
                            >
                                {game.bgg_id ? (
                                    <a
                                        href={`https://boardgamegeek.com/boardgame/${game.bgg_id}`}
                                        target="_blank"
                                        rel="noopener noreferrer"
                                        className="text-content-primary hover:text-content-link hover:underline rounded-sm px-1 -mx-1 box-decoration-clone focus:outline-hidden focus-visible:focus-ring"
                                    >
                                        {game.name}
                                    </a>
                                ) : (
                                    game.name
                                )}
                            </Heading>
                            {game.year_published && (
                                <p className="text-content-secondary mb-2">Published: {game.year_published}</p>
                            )}
                            {game.theme && (
                                <p className="text-content-secondary mb-2">Theme: {game.theme}</p>
                            )}
                            {game.min_players && game.max_players && (
                                <p className="text-content-secondary mb-2">
                                    Players: {game.min_players} - {game.max_players}
                                </p>
                            )}
                            {game.playing_time && (
                                <p className="text-content-secondary mb-2">Playing Time: {game.playing_time} minutes</p>
                            )}
                            {game.description && (
                                /* Phase 76 EVT-09: mobile-only line-clamp + inline expand. Desktop (md:) renders full text exactly as before.
                                   88-33 Task 9 (UAT row 326): the toggle renders only when the clamped
                                   paragraph ACTUALLY overflows (or is currently expanded — it must stay
                                   reachable to collapse), with aria-expanded/aria-controls disclosure
                                   semantics.
                                   AMENDED Phase 89.6-29 (OW-1): the three-line clamp stays on phones, owner pick
                                   OW-1 = A, 2026-11-22: 'The game page shows game sessions. When people are going
                                   to these pages, they are going to mainly see the game sessions. Their score and
                                   who won, etc. The game description is only there because a person might
                                   remember the name and picture, but forget what the game was about or how it is
                                   played. It's a reminder, not the intent of the page.' Chosen OVER showing the
                                   whole text at large text (the recommendation he declined). It is exception A10
                                   of the large-text cut check (SPEC A10); the whole text stays one tap away, and
                                   Show More is held at the 44px floor (min-h-11). The 88.9-52 rule against
                                   cutting text to keep a layout tidy is met by that one tap. Changing this is a
                                   decision, not a cleanup.
                                   DECISION Phase 89.6-46 (ring-game-2): Show More takes the shared focus-ring utility OVER
                                   the browser's own outline plan 13 missed — measured not-house on R05-game in five census
                                   cells (it is md:hidden, so not at 768 / 200%) (owner pick O-1 B, 2026-11-22; rule 10). Its
                                   rounded-sm px-1 -mx-1 was already there. Changing this is a decision, not a cleanup. */
                                <div className="mt-4">
                                    <p
                                        ref={setDescNode}
                                        id="game-description"
                                        className={`text-content-secondary ${descExpanded ? '' : 'line-clamp-3 md:line-clamp-none'}`}
                                    >
                                        {game.description}
                                    </p>
                                    {(descOverflows || descExpanded) && (
                                        <button
                                            type="button"
                                            onClick={() => setDescExpanded((v) => !v)}
                                            aria-expanded={descExpanded}
                                            aria-controls="game-description"
                                            className="md:hidden mt-1 inline-flex min-h-11 items-center text-sm text-content-link hover:text-content-link-hover rounded-sm px-1 -mx-1 focus:outline-hidden focus-visible:focus-ring"
                                        >
                                            {descExpanded ? 'Show Less' : 'Show More'}
                                        </button>
                                    )}
                                </div>
                            )}
                        </div>
                    </div>
                )}

                {/* Phase 65-03 EVT-05: "Plan a game night with this" CTA. Visible to
                    non-pending group members when group_id is in the URL. Opens the
                    CreateEvent modal pre-filled with the current game (and date if
                    ?date= is in the URL). */}
                {/* DECISION Phase 88-11 (D-38, F-6a): the CTA lives INSIDE the game card,
                    below BOTH the custom-game and BGG render branches — chosen OVER leaving
                    it right-aligned above the card (its shipped position), which read as an
                    unanchored floating control at 375px, and OVER a full-width-in-place fix,
                    which the owner rejected as the weaker of the two. Its placement AFTER
                    the `game.is_custom` ternary is load-bearing: moving it inside either
                    branch renders it twice for one game and never for the other. Relocating
                    it back above the card is a decision, not a cleanup. */}
                {group_id && userRole && userRole !== 'pending' && (
                    <div className="mt-6 pt-4 border-t border-line flex justify-end">
                        <Button
                            variant="primary"
                            onClick={() => setShowCreateEvent(true)}
                            className="w-full sm:w-auto"
                        >
                            Plan a game night with this
                        </Button>
                    </div>
                )}
                {/* 88.6.1-74 (owner ruling D8-r2 follow-up, GD4): the roster's never-loaded notice in
                    the CTA's slot — one notice for every member-only control the roster gates. */}
                {group_id && <SectionLoadFailedNotice state={groupRoleLoadState} className="mt-6" />}
            </div>

            {/* DECISION Phase 88-33 Task 7 step 1b rider (owner-RATIFIED 2026-08-21 at phase
                close): fork G's split section — future events of this game render HERE with
                their interactive RSVP/Ballot/Bring surfaces; the Game Sessions card below is
                history-only. When the upcoming partition is empty the whole section is
                OMITTED, chosen OVER always rendering the header with an empty-state line —
                most games have nothing scheduled most of the time, and a permanent
                "Upcoming (0)" shell would push real content down on every game page
                (worst at phone width). The section appearing IS the signal. Adding an
                always-on empty state here is a decision, not a completeness fix. */}
            {upcomingEvents.length > 0 && (
                <div className="card p-edge-card md:p-edge-wide mb-6">
                    <Heading ref={upcomingHeadingRef} level={2} size="heading" className="w-full text-content-primary mb-4">
                        Upcoming ({upcomingEvents.length})
                    </Heading>
                    {/* 88.6.1-74 (owner ruling D8-r2 follow-up, GD3): the RSVP fan-out's notice. */}
                    <SectionLoadFailedNotice state={myRsvpsLoadState} className="mb-4" />
                    <div className="space-y-0">
                        {upcomingEvents.map((event, index) => renderSessionCard(event, index, { interactive: true }))}
                    </div>
                </div>
            )}

            {/* Game Sessions */}
            <div className="card p-edge-card md:p-edge-wide mb-6">
                {/* DECISION Phase 88-11 (D-39, F-6b): the count is CONDITIONAL — "(7)" at rest,
                    "(3 of 7)" only while a filter is actually hiding sessions. Chosen OVER the
                    shipped unconditional "N of M", which rendered "1 of 1" with no filter active
                    and spent ~10 characters of a 375px header line saying nothing. The "of" is
                    the signal that filtering is on; restoring it unconditionally removes that
                    signal. The header also stacks (`flex-col sm:flex-row`) so the title and the
                    ~150px filter button stop colliding at phone width. NOTE (updated 2026-08-05):
                    the Reviews header below has the same shape and WAS the one deliberate
                    non-convergence here. The owner reopened that exemption (DEF-88-24-02) and
                    converged it, so both headers are now 20/700 — the marker there records the
                    reopening. This marker's OWN subject (the conditional count and the stacking)
                    is untouched by that ruling and still stands. */}
                <div className={showFilters
                    ? "flex flex-col sm:flex-row sm:justify-between sm:items-center gap-3 mb-0 sm:mb-4"
                    : "flex flex-col sm:flex-row sm:justify-between sm:items-center gap-3 mb-4"}>
                    <Heading ref={sessionsHeadingRef} level={2} size="heading" className="w-full text-content-primary">
                        {/* Post-split (Task 7 step 1b): counts key on the HISTORY partition —
                            keying on raw `events` would show "3 of 5" with no filter active
                            whenever upcoming events exist. */}
                        Game Sessions{/* 88.6.1-74 (owner ruling D8-r2): no count while the sessions never loaded. */}
                        {sessionsLoadState.showError
                            ? ''
                            : ` (${filteredEvents.length === historyEvents.length
                                ? historyEvents.length
                                : `${filteredEvents.length} of ${historyEvents.length}`})`}
                    </Heading>
                    {/* DECISION Phase 88.6.1-47 (D-44): CHOSEN — this toggle is a DISCLOSURE
                        (`aria-expanded`), not a pressed toggle: D-44 rules that it shows and hides a
                        panel. `aria-controls` is present ONLY while the panel is mounted, the house
                        form (`DECISION Phase 88.6-16 (D-12)` in `KebabMenu.js`, the conditional
                        spread). The arrow glyphs are hidden from assistive tech so the name is the
                        words alone. REJECTED — (a) `aria-pressed`; (b) a permanent `aria-controls`,
                        which would name an absent element while closed; (c) rendering the panel
                        always and toggling `hidden` (KebabMenu's recorded rejected alternative: it
                        changes what the card contains while closed). The visible label swap stays:
                        those are existing words (D-31). Size unchanged (`min-h-11` from the cva
                        base, D-21's delta here is 0).

                        DECISION Phase 88.9-36 G2a (owner pick G2a, 88.9-PICKS-B6.json item G2): below
                        640px, while the panel is open, the toggle sheds its bottom corners
                        (src/app/globals.css (".btn-fuse-bottom {")), this row drops its 16px bottom
                        margin and the panel drops its top edge and top radius, so the toggle reads as
                        the panel's header — chosen OVER the house bottom sheet G2b (my read) and
                        chips G2c. From 640px the shipped detached shape stays, chosen OVER fusing at
                        every width: there the toggle is auto-width at the row's right end, so a panel
                        without its top edge would stand open beside it (the pick was rendered at 375
                        only; the owner confirms the wide shape at the 88.9-51 glance). Closed, nothing
                        changes. */}
                    <Button
                        variant="secondary"
                        onClick={() => setShowFilters(!showFilters)}
                        aria-expanded={showFilters}
                        {...(showFilters ? { 'aria-controls': SESSION_FILTERS_PANEL_ID } : {})}
                        /* 88.9-52 (W33): sm:shrink-0 + sm:whitespace-nowrap — the heading beside it is
                           w-full, so from 640 the auto-width toggle was shrunk until "Show Filters &
                           Sort" broke in two with the row half empty. Below 640 it is full width. */
                        className={showFilters ? "w-full sm:w-auto sm:shrink-0 sm:whitespace-nowrap btn-fuse-bottom" : "w-full sm:w-auto sm:shrink-0 sm:whitespace-nowrap"}
                    >
                        {showFilters ? (
                            <>
                                <span>Hide Filters</span>
                                <span aria-hidden="true">▲</span>
                            </>
                        ) : (
                            <>
                                <span>Show Filters & Sort</span>
                                <span aria-hidden="true">▼</span>
                            </>
                        )}
                    </Button>
                </div>
                
                {/* Filters and Sorting */}
                {showFilters && (
                <div id={SESSION_FILTERS_PANEL_ID} className="mb-6 p-4 bg-surface-page rounded-b-lg rounded-t-none sm:rounded-t-lg border border-line border-t-0 sm:border-t">
                    <div className="flex justify-between items-center mb-3">
                        {/* DECISION Phase 88-24 (Req 2 / UI-SPEC §4.1): 16/700, NOT the
                            20/700 Heading role — chosen OVER the literal reading of Task 3's
                            "section headings and card titles -> text-xl", which is what a
                            later reader will "correct" this to. This h3 is nested INSIDE the
                            "Game Sessions" h2's card (the Game Sessions card above), so promoting it to 20px flattens
                            a real two-level hierarchy into one visual level. Same rung, same
                            reasoning, and deliberately the same VALUE as the sub-heading rung
                            88-19 established on userProfile (see that file's header marker) —
                            so the two busiest surfaces in the app agree. It had no explicit
                            size at all before this plan, which is why it reads as a
                            near-no-op diff; the WEIGHT is the change (§4.2 states 600 as a
                            prohibition and D-01 gives it exactly one home, the Button
                            primitive). */}
                        <Heading level={3} size="body" className="text-content-primary">Filter & Sort Sessions</Heading>
                        <button
                            onClick={clearFilters}
                            className="text-sm text-content-link hover:text-content-link-hover"
                        >
                            Clear All
                        </button>
                    </div>
                    
                    {/* DECISION Phase 88-20 (Req 1 / UI-SPEC §8.2 + DEF-88-10-01): all ten
                        session filters render through the `Input`/`SelectControl` PRIMITIVES
                        with NO size class of their own — chosen OVER swapping each shipped
                        `text-sm` for a local `text-base`, which reaches the same 16px today
                        and then drifts the moment someone "tidies" one control back down.
                        The primitive is the single place the iOS focus-zoom floor is written,
                        and it deliberately carries no breakpoint variant (see its own marker).
                        Ten controls at 12px on the app's busiest detail page were the
                        second-largest Req 1 cluster; every one of them zoomed the page on tap.

                        Each label is now `htmlFor`-associated to a matching control `id` —
                        these are the ten DEF-88-10-01 sites (a screen reader announced "edit
                        blank" for the whole panel, WCAG 4.1.2 A). Association is chosen OVER
                        an `aria-label` per control precisely because the visible text and the
                        accessible name then cannot drift apart. Do not re-inline a size class
                        here, and do not drop an `id`: both are decisions, not cleanups. */}
                    <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                        {/* Date Range */}
                        {/* DECISION Phase 88.6-47 (todo 2026-09-21, "date range inputs allow end before
                            start"): the two bounds below are DERIVED from the sibling's current value, and
                            each passes `undefined` when its sibling is empty so an unset field places no
                            bound at all — this filter starts empty on both ends, and an empty-string bound
                            is a REAL bound of nothing that some engines treat as rejecting every value.

                            These are NATIVE attributes, which is the point: iOS and Android date pickers
                            honour `min`/`max` by greying out unreachable days, and a picker is the surface
                            the owner was actually using when he reported this. `Input.tsx` spreads
                            `...props` straight onto the element (the composition-contract note in its
                            docblock), so no primitive changes.

                            THE BOUNDS ARE TWO-SIDED ON PURPOSE. A one-sided `min` on the To control would
                            trap a user who set To first: with From unbounded he could still pick an
                            inverted pair, and with To bounded he could not fix it from the other end.
                            Both directions are bounded so neither edit order dead-ends.

                            WHAT THIS DOES NOT DO, stated rather than left to be discovered: it is a picker
                            affordance, not validation. A typed value in a desktop text entry can still
                            violate the bound, and on THIS surface the consequence is a silently empty
                            result list with no explanation — the filter performs no fetch, so nothing
                            surfaces.
                            REJECTED — an inline error message for the typed path. The string would be NEW
                            visible copy, the phase's P1 contract forbids minting it, and neither register
                            holds a reusable one: UI-SPEC §6.3's 17 rows are all fetch-failure or
                            save-success strings, and `useFetchErrorState.ts`'s `MESSAGE_BY_CODE` is exhaustive over
                            `FetchErrorCode` — every entry is an API-failure message and this filter calls
                            no API. Routed to Phase 88.9 with the proposed string named on a row in
                            `.planning/deferred/phase-88.6.md`, so the owner ratifies it in the look phase
                            rather than an executor minting it mid-sweep.
                            [AMENDED Phase 88.6.1-52 (D-25, E5)] The REJECTED paragraph's only reason —
                            the 88.6 copy contract forbade minting the string — no longer holds: row E5
                            was ratified on 2026-10-04 (D-30) and now ships on To Date (see
                            `DECISION Phase 88.6.1-52 (D-25 / E5)` below). The WHAT THIS DOES NOT DO
                            paragraph's typed-path gap is closed by it. The bounds are unchanged. */}
                        <div>
                            <label htmlFor="session-filter-date-from" className="block text-sm text-content-secondary mb-1">From Date</label>
                            <Input
                                id="session-filter-date-from"
                                type="date"
                                value={filters.dateFrom}
                                max={filters.dateTo || undefined}
                                onChange={(e) => handleFilterChange('dateFrom', e.target.value)}
                            />
                        </div>
                        {/* DECISION Phase 88.6.1-52 (D-25 / E5): CHOSEN — the house `FormField` on To Date
                            only, with `labelClassName` holding today's exact label classes (no look
                            change at rest) and `error` set to copy row E5 only while the range is
                            backwards. The error sits on To because the ratified sentence names To. It
                            is a `role="alert"` line inserted with its text, which D-42 rules is
                            announced on insertion. REJECTED — (a) converting all ten session filters
                            to `FormField` (no defect behind it; `DECISION Phase 88-20`'s htmlFor/id
                            association is already met); (b) a second error on From (one condition,
                            one message); (c) clamping or correcting the typed date (it would silently
                            change what the person typed); (d) a raw string compare of the two values
                            (wrong for years of five or more digits, and it alerts while a desktop
                            year is being typed — hence the complete-date guard on
                            `sessionDateRangeInverted`). The two-sided native bounds above stay.
                            Removing the message is a decision, not a cleanup. */}
                        <FormField
                            label="To Date"
                            labelClassName="block text-sm text-content-secondary mb-1"
                            error={sessionDateRangeInverted ? SESSION_DATE_RANGE_ERROR : undefined}
                        >
                            <Input
                                id="session-filter-date-to"
                                type="date"
                                value={filters.dateTo}
                                min={filters.dateFrom || undefined}
                                onChange={(e) => handleFilterChange('dateTo', e.target.value)}
                            />
                        </FormField>

                        {/* Player Filters */}
                        <div>
                            <label htmlFor="session-filter-player-won" className="block text-sm text-content-secondary mb-1">Player Won</label>
                            <Input
                                id="session-filter-player-won"
                                type="text"
                                value={filters.playerWon}
                                onChange={(e) => handleFilterChange('playerWon', e.target.value)}
                                placeholder="Player name..."
                            />
                        </div>
                        <div>
                            <label htmlFor="session-filter-player-picked" className="block text-sm text-content-secondary mb-1">Player Picked</label>
                            <Input
                                id="session-filter-player-picked"
                                type="text"
                                value={filters.playerPicked}
                                onChange={(e) => handleFilterChange('playerPicked', e.target.value)}
                                placeholder="Player name..."
                            />
                        </div>
                        <div>
                            <label htmlFor="session-filter-player-participated" className="block text-sm text-content-secondary mb-1">Player Participated</label>
                            <Input
                                id="session-filter-player-participated"
                                type="text"
                                value={filters.playerParticipated}
                                onChange={(e) => handleFilterChange('playerParticipated', e.target.value)}
                                placeholder="Player name..."
                            />
                        </div>

                        {/* Duration Filters */}
                        <div>
                            <label htmlFor="session-filter-min-duration" className="block text-sm text-content-secondary mb-1">Min Duration (min)</label>
                            <Input
                                id="session-filter-min-duration"
                                type="number"
                                value={filters.minDuration}
                                onChange={(e) => handleFilterChange('minDuration', e.target.value)}
                                placeholder="0"
                            />
                        </div>
                        <div>
                            <label htmlFor="session-filter-max-duration" className="block text-sm text-content-secondary mb-1">Max Duration (min)</label>
                            <Input
                                id="session-filter-max-duration"
                                type="number"
                                value={filters.maxDuration}
                                onChange={(e) => handleFilterChange('maxDuration', e.target.value)}
                                placeholder="∞"
                            />
                        </div>

                        {/* Player Count */}
                        <div>
                            <label htmlFor="session-filter-min-players" className="block text-sm text-content-secondary mb-1">Min Players</label>
                            <Input
                                id="session-filter-min-players"
                                type="number"
                                value={filters.minPlayers}
                                onChange={(e) => handleFilterChange('minPlayers', e.target.value)}
                                placeholder="0"
                            />
                        </div>

                        {/* Max Score */}
                        <div>
                            <label htmlFor="session-filter-min-score" className="block text-sm text-content-secondary mb-1">Min Score</label>
                            <Input
                                id="session-filter-min-score"
                                type="number"
                                step="0.01"
                                value={filters.maxScore}
                                onChange={(e) => handleFilterChange('maxScore', e.target.value)}
                                placeholder="0"
                            />
                        </div>

                        {/* Sort By */}
                        <div>
                            <label htmlFor="session-filter-sort-by" className="block text-sm text-content-secondary mb-1">Sort By</label>
                            <SelectControl
                                id="session-filter-sort-by"
                                value={filters.sortBy}
                                onChange={(e) => handleFilterChange('sortBy', e.target.value)}
                            >
                                <option value="date_desc">Date (Newest First)</option>
                                <option value="date_asc">Date (Oldest First)</option>
                                <option value="score_desc">Highest Score</option>
                                <option value="score_asc">Lowest Score</option>
                                <option value="duration_desc">Longest Duration</option>
                                <option value="duration_asc">Shortest Duration</option>
                            </SelectControl>
                        </div>
                    </div>
                </div>
                )}
                
                {/* 88.6.1-74 (owner ruling D8-r2, GD2): the sessions' never-loaded notice stands where
                    the empty-state sentence stood. */}
                <SectionLoadFailedNotice state={sessionsLoadState} />
                {displayedEvents.length > 0 ? (
                    <div className="space-y-0">
                        {/* DECISION Phase 87.7 (Plan 08, R5): the separator below carries NO top
                            margin, deliberately, and re-adding one is a visual change rather than a
                            fix. Under Tailwind v3 this className ended in an mt-4 that never
                            rendered: v3 emitted
                              .space-y-0>:not([hidden])~:not([hidden]) { margin-top: 0 }
                            at specificity (0,3,0), unlayered, which beat .mt-4's (0,1,0) and forced
                            the margin to 0 on every child after the first. v4 emits
                              :where(.space-y-0>:not(:last-child)) { margin-block: 0 }
                            — :where() contributes ZERO specificity, so the same .mt-4 now WINS and
                            each card after the first would gain 16px it never had. The mt-4 was
                            removed to keep this list rendering exactly as it did on v3 (R2). The
                            separator's visual weight comes from border-t-2 + pt-4, which is
                            unchanged and always did the work. Whether these cards SHOULD be spaced
                            further apart is a design question and belongs to Phase 88. */}
                        {displayedEvents.map((event, index) => renderSessionCard(event, index, { interactive: false }))}
                    </div>
                ) : (
                    /* D2 mini-formula (ruled 2026-08-15) + the r1 discriminator fix: the
                       empty-vs-filtered split keys on the HISTORY partition (pre-user-filters),
                       NEVER the raw fetch — a group with only a future event has events.length
                       > 0 but genuinely no history, and must get the ruled empty copy, not
                       'No sessions match your filters.'. */
                    !sessionsLoadState.showError && (
                        <p className="text-content-muted text-sm">
                            {historyEvents.length === 0
                                ? "No game sessions yet — they'll show up here after your group plays this game."
                                : 'No sessions match your filters.'}
                        </p>
                    )
                )}
                
                {/* Show More Button */}
                {filteredEvents.length > visibleSessions && (
                    <div className="mt-4 text-center">
                        <Button
                            variant="primary"
                            onClick={showMoreSessions}
                        >
                            Show {Math.min(3, filteredEvents.length - visibleSessions)} More Sessions
                        </Button>
                    </div>
                )}
            </div>

            {/* Reviews Section */}
            <div className="card p-edge-card md:p-edge-wide">
                {/* D-08 (Phase 87.3-04): non-blocking degrade notice on PERMANENT
                    identity-resolution failure — own-review edit/delete gate on
                    selfUuid, so surface (never silently hide) when it can't resolve. */}
                <FetchErrorBanner state={selfIdentityErrorState} compact />
                {/* DECISION Phase 88-11 (D-39) — AMENDED 2026-08-05: the exemption this marker
                    created has been REOPENED BY THE OWNER and closed. The original ruling is
                    kept below verbatim, because a reopening has to be visible AS a reopening —
                    otherwise the next reader cannot tell a sanctioned convergence from a
                    bulldozed one, which is the exact failure this marker existed to prevent.

                    ORIGINAL RULING (88-11, superseded): this header was LEFT AS IT SHIPS — same
                    justify-between shape and same 24px heading as the sessions header above,
                    which WAS restacked and retyped that phase. The similarity was known and the
                    divergence was deliberate: the owner walked both at 375px and ruled Reviews
                    fine, because "Reviews (3)" plus a short "Add Review" button fits the line
                    that "Game Sessions (3 of 7)" plus a ~150px filter control did not. It closed
                    "A consistency sweep that converges this one onto the sessions treatment is
                    reopening an owner ruling, not tidying an oversight."

                    AMENDMENT — post-plan owner ruling, 2026-08-05, via DEF-88-24-02. The owner
                    reopened D-39 himself and converged it: "make it match the same size as all
                    other headings." So this h2 is now `text-xl font-bold` (20/700) — the same
                    rung as every other h2 on this surface (Participants, Recommended Games, Game
                    Sessions) and inside UI-SPEC §4.1's 14/16/20/30 working set. D-39's stated
                    reason was line-fitting at 375px, and the convergence moves that in the SAFE
                    direction: a 20px heading fits the line more easily than 24px, never less.

                    What this is NOT: a sweep overriding a ruling. 88-24's type sweep correctly
                    REFUSED to take it and escalated instead (see the amended 88-24 marker
                    below); the owner then ruled. Reverting to `text-2xl` now reopens HIS
                    convergence AND puts a fifth size back in a 4-size working set. Pinned in
                    src/app/typeScaleTouchedSurfaces.test.ts.

                    AMENDED Phase 89.6-29 (game-rows): the row is .bb-row; at normal text the heading and Add Review sit as before, and Add Review moves under the heading when both do not fit whole (GR, owner 2026-11-22). The 20px ruling is untouched. */}
                {/* DECISION Phase 88-24 (Req 2) — CLOSED 2026-08-05 by the owner ruling above.
                    Kept as the evidence trail for how that ruling was reached. ORIGINAL: the
                    type-scale sweep SAW this heading and LEFT IT. `text-2xl` (24) is outside
                    §4.1's 4-size working set, so on the letter of Req 2 it should have been
                    `text-xl` — but converging it was precisely the "consistency sweep onto the
                    sessions treatment" the D-39 marker ruled out, and 88-24 had no mandate to
                    reopen an owner ruling from 88-11. It was recorded as DEF-88-24-02 so the
                    conflict carried an OWNER rather than being silently "fixed" away by a later
                    gate. That escalation is what produced the ruling above: the deferral worked
                    exactly as designed, and is now RESOLVED. */}
                {/* Phase 89.6-29 (game-rows): the house row; the decision is the game-rows marker at the session card. */}
                <div className="bb-row items-center gap-x-0 mb-4">
                    <Heading level={2} size="heading" className="bb-row-text text-content-primary">Reviews{reviewsLoadState.showError ? '' : ` (${reviews.length})`}</Heading>
                    {user && !userReview && userRole && userRole !== 'pending' && (
                        <div className="bb-row-end">
                            <Button
                                variant="primary"
                                onClick={() => setShowReviewForm(true)}
                            >
                                Add Review
                            </Button>
                        </div>
                    )}
                </div>

                {/* User's Review (if exists) */}
                {userReview && (
                    <div className="border-l-4 border-btn-primary pl-4 py-2 mb-4 relative">
                        {/* Phase 89.6-29 (game-rows): the house row; the decision is the game-rows marker at the session card. */}
                        <div className="bb-row items-start justify-between gap-x-0 mb-2">
                            <div className="bb-row-text">
                                <p className="font-bold text-content-primary">
                                    {userReview.User?.id ? (
                                        <ClickableMemberName userId={userReview.User.id} username={userReview.User.username || 'You'} />
                                    ) : (
                                        userReview.User?.username || 'You'
                                    )} <span className="text-xs font-normal text-content-muted">(You)</span>
                                </p>
                                <p className="text-sm text-content-secondary">
                                    {formatDate(userReview.createdAt, timezone)}
                                </p>
                            </div>
                            <div className="bb-row-end block text-right">
                                {/* DECISION Phase 88.9-56 (owner ruling R-C5, 2026-11-10; the DEC-2 / R-P2 ink of plan 88.9-44), for this star
                                    paragraph and the other reviews' one below: the rating ink is yellow-800 in light and yellow-500 in dark —
                                    written here in prose, never as the class pair, so the miniPicks count of the class literal stays exact
                                    (6.85 light / 7.22 dark on the card, 88.9-RULINGS.md Q7 ADDENDUM), chosen OVER the shipped raw yellow
                                    (2.94 light at rest on the same ground, plan 44's measurement) and OVER waiting for a consistency phase
                                    (Phase 91 is a backend phase); the star glyphs are ONE role img leaf labelled Rated n out of 5 on the
                                    half-star value they draw, chosen OVER five star characters read aloud and OVER an sr-only sibling (iOS
                                    VoiceOver speaks a labelled leaf; a hidden sibling is a separate swipe stop or nothing, measured
                                    2026-10-20). Changing the pair or the leaf is a decision, not a cleanup. */}
                                <p className="text-yellow-800 dark:text-yellow-500 text-xl">
                                    <span role="img" aria-label={`Rated ${drawnRating(userReview.rating)} out of 5`}>{renderStars(userReview.rating)}</span>
                                </p>
                                {userReview.is_recommended && (
                                    <p className="text-sm text-content-status-success">✓ Recommended</p>
                                )}
                                {/* DECISION Phase 89.6-46 (ring-game-3): shared focus-ring utility, G1 rounded-sm and G2 side room
                                    paid back by a negative margin (px-1 -mx-1) OVER the browser's own outline plan 13 missed —
                                    measured not-house on R05-game in every census cell (owner pick O-1 B, 2026-11-22; rule 10).
                                    Changing this is a decision, not a cleanup. */}
                                <button
                                    onClick={() => setShowReviewForm(true)}
                                    className="text-content-link hover:text-content-link-hover text-sm mt-1 rounded-sm px-1 -mx-1 focus:outline-hidden focus-visible:focus-ring"
                                >
                                    Edit
                                </button>
                            </div>
                        </div>
                        {/* R10: same class pair, same `collapseBlankLines` call and reasons as `DECISION Phase 88.6.1-52 (R10 / AC-31, shared rule 12)` at the session card's comments line. */}
                        {userReview.review_text && (
                            <p className="text-content-secondary mt-2 whitespace-pre-line wrap-anywhere">{collapseBlankLines(userReview.review_text)}</p>
                        )}
                    </div>
                )}

                {/* Other Reviews */}
                {/* 88.6.1-74 (owner ruling D8-r2, GD1): the reviews' never-loaded notice stands where
                    "No reviews yet" stood. */}
                <SectionLoadFailedNotice state={reviewsLoadState} />
                {reviews.length > 0 ? (
                    <div className="space-y-4">
                        {reviews
                            .filter(r => !userReview || r.id !== userReview.id)
                            .map((review) => {
                                // Phase 87.3-04 (Req 4 — THE :1892 bug fix): compare
                                // the nested review author UUID to the resolved self
                                // UUID. Previously `=== user?.sub` (UUID-vs-sub) was
                                // ALWAYS false, so own-review affordances never rendered.
                                const isUserReview = !!selfUuid && review.User?.id === selfUuid;
                                return (
                                    <div key={review.id} className="border-l-4 border-line pl-4 py-2">
                                        {/* Phase 89.6-29 (game-rows): the house row; the decision is the game-rows marker at the session card. */}
                                        <div className="bb-row items-start justify-between gap-x-0 mb-2">
                                            <div className="bb-row-text">
                                                <div className="bb-row items-center gap-2">
                                                    <p className="font-bold text-content-primary max-w-full wrap-break-word">
                                                        {review.User?.id ? (
                                                            <ClickableMemberName userId={review.User.id} username={review.User.username || 'Unknown'} />
                                                        ) : (
                                                            <span>{review.User?.username || 'Unknown'}</span>
                                                        )}
                                                    </p>
                                                    {isUserReview && (
                                                        <span className="text-xs font-normal text-content-muted">(You)</span>
                                                    )}
                                                </div>
                                                <p className="text-sm text-content-secondary">
                                                    {formatDate(review.createdAt, timezone)}
                                                </p>
                                            </div>
                                            <div className="bb-row-end block text-right">
                                                <p className="text-yellow-800 dark:text-yellow-500 text-xl">
                                                    <span role="img" aria-label={`Rated ${drawnRating(review.rating)} out of 5`}>{renderStars(review.rating)}</span>
                                                </p>
                                                {review.is_recommended && (
                                                    <p className="text-sm text-content-status-success">✓ Recommended</p>
                                                )}
                                            </div>
                                        </div>
                                        {/* R10: same class pair, same `collapseBlankLines` call and reasons as `DECISION Phase 88.6.1-52 (R10 / AC-31, shared rule 12)` at the session card's comments line. */}
                                        {review.review_text && (
                                            <p className="text-content-secondary mt-2 whitespace-pre-line wrap-anywhere">{collapseBlankLines(review.review_text)}</p>
                                        )}
                                    </div>
                                );
                            })}
                    </div>
                ) : (
                    // D2 mini-formula rider (Rule 2, same-class as the 4 ruled sites):
                    // muted + text-sm, no "!", state + path.
                    !reviewsLoadState.showError && (
                        <p className="text-content-muted text-sm">No reviews yet. Be the first to review this game.</p>
                    )
                )}
            </div>

            {/* Review Modal */}
            {/* DECISION Phase 88-20 (SPEC Req 9): hosted on the shared <Modal>, the last of
                the phase's hand-rolled overlays. This one had the worst of the old shell:
                its close glyph carried NO accessible name at all (the participants modal at
                least had an `aria-label`), so a screen-reader user had no announced way out
                of a form. <Modal.Header> supplies a named Close, plus the focus trap, Esc
                and focus-restore this dialog never had.

                `className="max-w-md"` preserves the shipped width rather than snapping to
                the `default` (max-w-lg) preset — the same call BringGamePicker,
                FeedbackForm, FriendInvitePanel and ManageMembers already made, so this is
                the fleet's existing idiom for a max-w-md dialog, not a one-off. At 375px it
                changes nothing either way (the primitive's phone gutter governs).

                The submit button stays INSIDE the <form>, in the Body, rather than becoming
                a <Modal.Footer>: a footer button lives outside the form element and would
                need a `form="…"` association to submit at all. Trading working native
                submission for footer symmetry is a decision, not a cleanup. */}
            <Modal open={showReviewForm} onClose={() => setShowReviewForm(false)} className="max-w-md">
                <Modal.Header>{userReview ? 'Edit Your Review' : 'Write a Review'}</Modal.Header>
                <Modal.Body>
                    <form onSubmit={handleReviewSubmit} className="space-y-4">
                        <div>
                            {/* DECISION Phase 88-20 (DEF-88-10-01, site 11 of 11): this is a
                                plain <span>, NOT a <label> — chosen OVER `htmlFor`, which has
                                nothing to point at. StarRatingPicker renders a
                                `role="radiogroup"` of ten half-star radios, so a `htmlFor`
                                would have to name ONE radio and would mislabel it. The group's
                                accessible name already comes from its own `ariaLabel` below,
                                which is why this was the lowest-severity of the eleven sites:
                                the control was named, the <label> was redundant rather than
                                missing. Left as a <label> it is an orphan that axe reports and
                                that a reader "fixes" by wiring it to the wrong element.
                                Turning this back into a <label> is a decision, not a cleanup. */}
                            <span className="block text-sm text-content-primary mb-1">
                                Rating
                            </span>
                            <StarRatingPicker
                                value={reviewForm.rating || 0}
                                onChange={(newRating) => setReviewForm({...reviewForm, rating: newRating})}
                                ariaLabel="Game rating"
                            />
                        </div>
                        <div>
                            <label htmlFor="review_text" className="block text-sm text-content-primary mb-1">
                                Review
                            </label>
                            <Textarea
                                id="review_text"
                                /* Phase 88.6-45 (R7 house rule, `Input.tsx`'s `HOUSE RULE (88-33 Task 8, fork 5` docblock): `name` beside `id` on both review
                                   controls, found by the composed audit (`textarea#review_text[name=?]` / `input#recommended[name=?]:
                                   missing name attribute`). The handlers read `e.target.value` / `.checked`, so inert to behaviour. */
                                name="review_text"
                                value={reviewForm.review_text}
                                onChange={(e) => setReviewForm({...reviewForm, review_text: e.target.value})}
                                rows="4"
                                placeholder="Share your thoughts about this game..."
                            />
                        </div>
                        {/* DECISION Phase 89.6-29 (review-dialog, recommend row): the checkbox and its label are
                            the house row (.bb-row, the label .bb-row-text), so the label moves under the
                            checkbox when its longest word no longer fits beside it, chosen OVER the plain
                            flex row it was (at 320 wide and 200% text the word "Recommended" in quotes is
                            wider than the room beside the checkbox, and the dialog's content scrolled
                            sideways by 5px) and OVER breaking the word or holding the label small. GR
                            (owner, 2026-11-22: 'A row stays a row while everything in it fits whole. When
                            it does not, items stack.'). items-center and gap-x-0 keep normal text where it
                            was (the checkbox keeps its own mr-2). Changing this is a decision, not a
                            cleanup. */}
                        <div className="bb-row items-center gap-x-0">
                            {/* DECISION Phase 88-20 (Req 1): the recommend checkbox stays a NATIVE
                                <input>, deliberately NOT routed through the `Input` primitive like
                                its ten filter siblings. The primitive carries `block w-full p-2`,
                                which would stretch a checkbox across the dialog. It is also outside
                                Req 1's actual charter: iOS focus-zoom fires on TEXT-ENTRY controls
                                below 16px, and a checkbox has no text to size. Sweeping this one
                                onto the primitive "for consistency" breaks the layout. */}
                            <input
                                type="checkbox"
                                id="recommended"
                                name="recommended"
                                checked={reviewForm.is_recommended}
                                onChange={(e) => setReviewForm({...reviewForm, is_recommended: e.target.checked})}
                                className="mr-2"
                            />
                            <label htmlFor="recommended" className="bb-row-text text-sm text-content-secondary cursor-pointer">
                                ✓ Mark as recommended (shows a "Recommended" badge on your review)
                            </label>
                        </div>
                        <Button
                            type="submit"
                            variant="primary"
                        >
                            {userReview ? 'Update Review' : 'Submit Review'}
                        </Button>
                    </form>
                </Modal.Body>
            </Modal>

            {/* Session-delete gate (D-09 dialog tier). Rendered UNCONDITIONALLY and
                exactly once for the whole list: the hook owns which session is armed, so
                a per-row copy would mount one dialog per visible session. `statusNode`
                is likewise mounted once and always — a conditionally-mounted live region
                announces nothing. */}
            <ConfirmDialog {...deleteSessionGate.dialogProps} />
            {deleteSessionGate.statusNode}

            {/* 88-33 Task 5 (fork 7): see-all Remove gate. Two-tap renders a null
                dialog by design (88-05) — mounted anyway so a retier stays the
                one-word edit. Its statusNode is deliberately NOT here: it must
                render INSIDE the participants Modal (see the mount there), because
                Radix aria-hides page-level content while that dialog is open. */}
            <ConfirmDialog {...removeParticipantGate.dialogProps} />

            {/* Edit Event Modal */}
            {editEventModal && (
                <CreateEvent
                    group_id={group_id}
                    modal={editEventModal}
                    modaltoggle={() => {
                        setEditEventModal(false);
                        setEditingEvent(null);
                    }}
                    onEventCreated={handleEventUpdated}
                    editingEvent={editingEvent}
                    user={user}
                />
            )}

            {/* Phase 65-03 EVT-05: "Plan a game night with this" Create Event Modal.
                Distinct from editEventModal above (which targets editingEvent). This
                instance always launches in create mode with the current game and
                (optionally) the ?date= URL param pre-filled. */}
            {showCreateEvent && (
                <CreateEvent
                    group_id={group_id}
                    modal={showCreateEvent}
                    modaltoggle={() => setShowCreateEvent(false)}
                    // DECISION Phase 88.6.1-68 (one close owner) — refresh only; see the marker at the event-view Edit mount.
                    onEventCreated={() => {
                        // Refresh sessions list so the brand-new event shows up.
                        fetchGameData();
                    }}
                    editingEvent={null}
                    user={user}
                    prefillDate={dateParam}
                    prefillGameId={game?.id}
                    prefillGameName={game?.name}
                    userRole={userRole}
                    /* Phase 65-03 EVT-05 fix: when ?date= is in the URL,
                       open the visual picker in day-mode focused on that
                       date so the prefill is immediately obvious. Without
                       a date, omit the prop and let CreateEvent default
                       to week-mode (the original behavior). */
                    initialVisualView={dateParam ? 'day' : undefined}
                />
            )}

            {/* Bring Game Picker Modal */}
            <BringGamePicker
                isOpen={showBringPicker}
                onClose={() => { setShowBringPicker(false); setBringPickerEventId(null); }}
                eventId={bringPickerEventId}
                self={self}
                onSave={() => setBringRefreshKey(k => k + 1)}
            />
            {retainedFocusGuards}
        </div>
    );
}
