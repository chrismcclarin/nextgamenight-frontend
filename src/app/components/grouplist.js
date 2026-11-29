// src/components/GroupList.js
'use client'
import { useState, useEffect, useRef, useCallback } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import GroupSettings from './GroupSettings';
import { useUser as Auth } from '@auth0/nextjs-auth0/client';
import { groupsAPI } from '../../lib/api';
import {
  getTextStyle,
  groupInkVars,
  resolveGroupGround,
  storedGroupColour,
  themedTextStyleVars,
} from '../../lib/colorUtils';
import { safeBgImageStyle } from '../../lib/safeBgImageStyle';
import { useBgImageFailed } from '../../lib/hooks/useBgImageFailed';
import { formatDate } from '../../lib/dateUtils';
import { useTimezone } from '../components/TimezoneProvider';
import SafeImage from './SafeImage';
import MemberChipStack from './MemberChipStack';
import { useSelfIdentity } from '../../lib/hooks/useSelfIdentity';
import { selfIdentityErrorSource } from '../../lib/hooks/selfIdentityErrorSource';
import { useFetchErrorState } from '../../components/ui/useFetchErrorState';
import { useFocusRecovery } from '../../components/ui/useFocusRecovery';
import { FetchErrorBanner, RefreshFailedNotice, RetainedContentFocusGuard, useRetainedContent } from '../../components/ui/FetchErrorBanner';
import { EmptyState } from '../../components/ui/EmptyState';
import { Button } from '../../components/ui/Button';
import { Heading } from '../../components/ui/Heading';
import { Icon } from '../../components/ui/Icon';
import { logger, errCtx } from '../../lib/logger';

/* DECISION Phase 88.6.1-54 (D-19, D-52, copy rows H1/H2, D-33 row 13): each group card's
   gear and Invite button are named after THAT card's group, so a screen-reader or Voice
   Control user hears N different controls instead of N identical ones.
   CHOSEN:
   - the names are built per card from `group.name` by the two functions below: "Customize
     {group}" (copy row H1) and "Invite member to {group}" (copy row H2). The name is trimmed at
     both ends and is never truncated or escaped by hand; React writes the attribute as text.
   - an empty, whitespace-only or non-string name falls back to today's words, "Customize group"
     and "Invite member to group" (D-33 row 13: no new words, D-31).
   - the gear's ONLY name source is its `title` (owner ruling 2026-10-05, D-52: the desktop hover
     tooltip stays and now shows the name), with its glyph in an `aria-hidden` span so the title
     is what names it. Invite has visible text and is named by its `aria-label` alone.
   REJECTED:
   (a) `aria-describedby` pointing at the card heading: a skippable hint, and the names would
       stay identical in the rotor and in Voice Control (D-19);
   (b) naming the gear by `aria-label` and dropping its `title` (this plan's first draft): the
       owner kept the hover tooltip (D-52);
   (c) `aria-label` AND `title` together: the title becomes the description and the name can be
       read twice (the swatch rule in GroupSettings.js, round-3 #30);
   (d) leaving the glyph exposed: the emoji, not the title, becomes the gear's name;
   (e) truncating long names (SPEC edge R6 encoding: untruncated);
   (f) the copy table's alternate "Settings for {group}" (H1 was ratified as proposed, D-30);
   (g) bare template literals at the two sites with no fallback, which give an empty name the
       bare word "Customize".
   NOTE: Sentry's click selector strings copy a clicked control's `aria-label` / `title`. Plan
   88.6.1-76's scrubber keeps only the static prefix ("Customize ", "Invite member to ") and
   redacts the rest, so its prefix list must follow any change to these two templates.
   Changing this is a decision, not a cleanup. */
const CUSTOMIZE_GROUP_FALLBACK = 'Customize group';
const INVITE_MEMBER_FALLBACK = 'Invite member to group';
const groupNameForLabel = (name) => (typeof name === 'string' ? name.trim() : '');
const customizeGroupLabel = (name) => {
  const n = groupNameForLabel(name);
  return n ? `Customize ${n}` : CUSTOMIZE_GROUP_FALLBACK;
};
const inviteMemberLabel = (name) => {
  const n = groupNameForLabel(name);
  return n ? `Invite member to ${n}` : INVITE_MEMBER_FALLBACK;
};

// DECISION 88.6.1 code review CR-6 / A-22 (owner ratified 2026-10-19): this section's RF1 notice
// passes the spoken-only `sectionName` (close ruling P-78's prop, FetchErrorBanner.tsx), so the
// notices that share its page are told apart by ear — in the region and in the Retry's
// description, never visibly. The name is the owner's ratified word, chosen OVER the section's
// visible heading (the review's lead): the ruling fixed short names per page.
// Changing it is a copy change (copyTable886_1.test.ts), not a cleanup.
const GROUPS_SECTION_NAME = 'Groups';

// The outcome plan 21's `classifyRetryResult` reads from a retry's own result (plan 55's names and shape).
const LOAD_OK = Object.freeze({ isError: false });
const LOAD_FAILED = Object.freeze({ isError: true });

const GroupList = ({
  onGroupSelect,
  onCreateGroup,
  user,
  onGroupSettingsUpdated,
  refreshTrigger,
  // Plan 88.9-42 (O22d / SESSION-02): optional. `onGroupsUnauthorized` reports a BOOLEAN — "the
  // groups load ended with code unauthorized" — up to the home page, which owns the ONE
  // page-level session banner; `sessionBannerShown` comes back down while that banner shows.
  onGroupsUnauthorized,
  sessionBannerShown = false,
}) => {
  const router = useRouter();
  const { user: authUser } = Auth();
  const { timezone } = useTimezone();
  // Phase 87.3-05 (PR-B): resolve the caller's own Users.id UUID via the shared
  // identity primitive. Every is-me compare below keys on the nested member.id
  // (UUID) vs selfUuid — never the flat member.user_id vs sub compare (which
  // flips value at PR-C). selfUuid resolves ASYNC, so role derivation runs in its own effect
  // gated on resolution (D-04 async-resolution constraint).
  const { selfUuid, query: selfIdentityQuery } = useSelfIdentity();
  // X6 (88.9-60): the shared picture-load probe, called once here; each card asks it below.
  const bgImageFailed = useBgImageFailed();
  // AC-29 (88.6.1-63): an identity failure counts only with no row held; an access answer over a held row is told by this view's own data requests instead, deliberately; the rule and its reasons live in selfIdentityErrorSource.ts.
  const selfIdentityErrorState = useFetchErrorState(selfIdentityErrorSource(selfIdentityQuery, selfUuid));
  const [groups, setGroups] = useState([]);
  // From Phase 88.6.1-41 on, `loading` means only "a groups request is in flight"; the render
  // reads it solely for the cards wrapper's `aria-busy`. The first-load gate is `hasLoaded` below.
  const [loading, setLoading] = useState(true);
  /* DECISION Phase 88.6.1-41 (D-37, Req 9): the home list blanks only on the FIRST load for the
     signed-in identity, and a refresh changes it in place.
     CHOSEN:
     - "Loading groups..." is keyed on `hasLoaded`, a has-loaded flag for the CURRENT identity: the
       identity whose latest request SETTLED (success or failure), compared against the identity
       now resolved, so a change of signed-in identity is a first load again (88.6.1-70 contract
       C3, the same first-load-only rule D-09a gives Manage Members);
     - a refresh keeps the SAME card nodes mounted, with `aria-busy` on the cards wrapper only;
     - a failed refresh keeps what loaded: the cards, or the empty-state sentence of a list that
       loaded empty (D-50, owner ruling Y). The full groups banner renders only while nothing has
       loaded for this identity (`groupsRetained`, a has-loaded flag, never a row count). The
       shared RF1 notice that qualifies retained content is mounted by plan 88.6.1-77;
     - the groups error is cleared on a SUCCESSFUL result, so a pressed retry keeps its banner up
       until the result is known (88.6.1-70 contract C2);
     - a generation guard bumped at the START of every fetch, and checked by every post-await write.
       This is the `QuickSuggestions.js` staleness idiom, which bumps in an effect cleanup; here
       three of the callers are handlers (the retry, `onUpdate`, `onGroupDeleted`), not an effect.
     REJECTED, each so it is not re-proposed as a tidy-up:
     (a) keying the loader on the row count: a user with no groups would blank on every refresh;
     (b) a visible "Updating" line: D-09 grants one to Browse Games only, and no ratified string
         exists for this surface (D-31);
     (c) `aria-busy` on the scroll div: it also holds the alert banner (RESEARCH A3);
     (d) dimming the cards while busy: a look item, Phase 88.9 per D-09;
     (e) clearing the error at refresh start: it unmounts a pressed retry mid-flight;
     (f) the full banner above retained cards (the D-09a clause D-37 inherits, AMENDED by D-51,
         the RF1 convergence the owner ratified 2026-10-05): a "couldn't load" banner over loaded
         cards contradicts itself;
     (g) a row count in the retained rule: the owner ruled 2026-10-05 (D-50, ruling Y) that a list
         that loaded EMPTY is retained content; the full banner there throws away what the last
         good read found and hints at groups the user cannot see;
     (h) a plain has-loaded boolean: after a change of signed-in identity the previous identity's
         cards, with their gear and Invite controls, would stay on screen until the new list lands.
     Changing this is a decision, not a cleanup. */
  const [groupsSettledFor, setGroupsSettledFor] = useState(null);
  const hasLoaded = groupsSettledFor === selfUuid;
  const generationRef = useRef(0);
  // The identity whose cards are on screen. Written only by a SUCCESSFUL result (88.6.1-70
  // contract C3), never inferred from the row count.
  const [groupsLoadedFor, setGroupsLoadedFor] = useState(null);
  // Req 5 (H7/H8): see the DECISION Phase 88.6.1-41 (D-04, D-05, H7/H8) marker at
  // armIfFocusInList below. "Your Groups" is the fallback; each card and its title block are
  // tracked by group id through callback refs (never by the group-card test id).
  const groupsHeadingRef = useRef(null);
  const cardNodesRef = useRef(new Map());
  const cardTitleNodesRef = useRef(new Map());
  const listFocus = useFocusRecovery({ fallback: groupsHeadingRef });
  const [settingsGroup, setSettingsGroup] = useState(null);
  const [userRoles, setUserRoles] = useState({});
  /* DECISION Phase 88-18 (Req 6 / T-88-18-01): the getUserGroups failure is tracked as its own
     state rather than being flattened into `setGroups([])`. That flatten is what made a failed
     request render "No groups yet" — telling someone who may well own several groups that they
     have none, on the app's landing surface. Empty and failed are different facts on different
     surfaces (UI-SPEC 9.2). This is separate from `selfIdentityErrorState` above: that one is
     the identity-resolution degrade (D-08/D-11), this one is the groups request itself. Do not
     merge them, and do not go back to `setGroups([])` on catch. */
  const [groupsError, setGroupsError] = useState(null);

  // selfUuid resolves ASYNC after this mount effect's first run, so it is in the
  // dependency array per the async-resolution rule — the fetch re-fires (and the
  // list populates) once identity resolves, instead of silently no-oping forever.
  useEffect(() => {
    if (user) {
      fetchGroups();
    }
  }, [user, refreshTrigger, selfUuid]); // selfUuid gates the getUserGroups sender below

  // Derive per-group self role reactively off the resolved UUID. Kept separate
  // from the group fetch so an unresolved selfUuid never stores a wrong "no
  // role" derive — the effect re-runs (and roles populate) once identity
  // resolves. selfUuid is in the dependency array per the async-resolution rule.
  useEffect(() => {
    if (!selfUuid) return;
    const roles = {};
    groups.forEach(group => {
      if (group.Users && Array.isArray(group.Users)) {
        const userMember = group.Users.find(u => u.id === selfUuid);
        if (userMember) {
          // Role is in UserGroup object from the through relationship
          roles[group.id] = userMember.UserGroup?.role || 'member';
        }
      }
    });
    setUserRoles(roles);
  }, [groups, selfUuid]);

  /* DECISION Phase 88.6.1-41 (D-04, D-05, H7/H8): focus when a refresh removes the control a
     keyboard or screen-reader user stands on.
     CHOSEN:
     - plan 88.6.1-04's ONE shared hook (`useFocusRecovery`), armed at the APPLY: synchronously,
       immediately before the state writes that may remove the focused node, and only when focus
       is inside one of this list's CARDS (#204); settled right after those writes;
     - preferred = the title block of the card that held focus, when that card survives;
       fallback = "Your Groups"; plan 04's page floor after that;
     - a card the apply only MOVES (#46: the list GET has no ORDER BY, so a settings save can
       reorder) keeps its focused control through React DOM's own commit-time restore: the commit
       that moves a node re-focuses the element that held focus before it when that element is
       still in the document (`restoreSelection`, called from `resetAfterCommit`, in react-dom and
       in the copy Next bundles). Measured by grouplist.focus.test.tsx F8, green with no host code;
     - H8 rides on plan 88.6.1-20's dialog close restore to the gear (D-07), which D-37 keeps
       connected through the refresh.
     REJECTED, each so it is not re-proposed as a tidy-up:
     (a) arming at refresh start or in onUpdate / onGroupDeleted. Focus is then inside the closing
         settings dialog — its Save is aria-disabled while saving and keeps focus
         (src/app/components/GroupSettings.js ("onClick={handleSave} aria-disabled={saving || undefined}"))
         — and a watched-null arm disarms on the dialog's own removal. An arm held
         across the network wait would also pull focus into
         this list from an unrelated removal elsewhere (the bell's nggroups:refresh);
     (b) "Your Groups" for every case: after D-37 a stack or gear removal leaves its card
         standing, and jumping to the list head loses the user's place on a phone;
     (c) an in-component restore in MemberChipStack: D-04, and it has no target left;
     (d) a static tabIndex on the heading: plan 04's focusElement adds tabindex="-1" on first use,
         so no markup edit is needed (how long it stays is plan 88.6.1-04's tabindex-lifetime
         rule, not restated here);
     (e) reading the group-card test id at runtime: DECISION Phase 88.6-47 keeps it inert;
     (f) handling the reorder inside plan 04's hook: its still-connected rule cannot tell a moved
         node from a blank-area click, so every host would get focus pulled back after a
         deliberate click on blank space;
     (g) arming on any focus inside the list root: the full banner's Try again would arm a second
         hook beside plan 21's, and the landing would then rest on observer creation order;
     (h) a host-local re-focus of the moved control after the commit (what the plan specified for
         #46): React DOM has already re-focused it by the time any effect runs, so that code
         could never act. Measured, not assumed: F8 is green on the tree before this marker.
     Plan 04's contract (1) says "at the START of the action". For a refresh the action that
     removes is the apply, and arming there keeps the contract's purpose: armed while the node is
     live, before the removal commits. No `from` is passed: there is no event in hand, and the
     arm runs only after a live focused element was found inside a card, which is the hook's
     own seed. Changing this is a decision, not a cleanup. */
  const armIfFocusInList = () => {
    const active = document.activeElement;
    if (!active) return null;
    let focusedGroupId = null;
    for (const [groupId, cardNode] of cardNodesRef.current) {
      if (cardNode.contains(active)) {
        focusedGroupId = groupId;
        break;
      }
    }
    if (focusedGroupId === null) return null;
    return listFocus.arm({ preferred: () => cardTitleNodesRef.current.get(focusedGroupId) ?? null });
  };

  const fetchGroups = async () => {
    // Mount-fire gate: wait for the caller's own Users.id UUID to resolve. This
    // guard IS the resolution gate (paired with selfUuid in the effect deps).
    if (!selfUuid) return;
    // D-37 (edge R9 ordering, latest wins): see the DECISION Phase 88.6.1-41 (D-37) marker above.
    const generation = ++generationRef.current;
    const requestedFor = selfUuid;

    try {
      setLoading(true);
      // Use groupsAPI.getUserGroups which automatically includes Authorization header
      const groupsData = await groupsAPI.getUserGroups(selfUuid);
      if (generation !== generationRef.current) return;
      // Req 5: armed at the APPLY, before the writes that may remove the focused node.
      const settle = armIfFocusInList();
      setGroups(groupsData || []);
      setGroupsLoadedFor(requestedFor);
      // Cleared on SUCCESS, not at refresh start (88.6.1-70 contract C2).
      setGroupsError(null);
      settle?.();
      return LOAD_OK;
    } catch (error) {
      // A DEVELOPER log, deliberately NOT routed through `getFetchErrorMessage`: this line is
      // diagnostic only and never reaches a person. The user-facing copy for this failure comes
      // from `groupsErrorState` below, which is why the ERROR OBJECT is kept rather than a
      // flattened string. AC-2 (owner ruling 2026-09-09, LEVEL amended 2026-09-13) moved the
      // channel to the house logger at `info` — a Sentry BREADCRUMB, not an event. The ctx goes
      // through `errCtx`, never a `.message` read written out here: `fetchErrorTreatment`'s R1
      // scan matches ONE PHYSICAL LINE and its user-facing-sink pattern ends in a bare
      // `message:` arm, so spelling the key at the call site reds a gate this line never touched.
      logger.info('Error fetching groups:', errCtx(error));
      if (generation !== generationRef.current) return;
      // Keep the ERROR object, not a flattened string: useFetchErrorState reads
      // `ApiError.code` off it to pick the right user-facing copy.
      setGroupsError(
        error instanceof Error ? error : new Error("The groups request didn't complete.")
      );
      return LOAD_FAILED;
    } finally {
      // Only the latest request clears the busy flag and records the settle.
      if (generation === generationRef.current) {
        setLoading(false);
        setGroupsSettledFor(requestedFor);
      }
    }
  };

  // Adapter onto the shared fetch-error pair, matching the 88-14 friends-page
  // pattern: the hook documents that it reads ONLY isError/error/refetch (its docblock, anchor
  // "only `isError`/`error`/`refetch` are read"). `retry` must be stable — the hook puts it in a
  // useCallback dep AND in its refocus-recovery effect deps.
  const fetchGroupsRef = useRef(null);
  useEffect(() => {
    fetchGroupsRef.current = fetchGroups;
  });
  const retryGroups = useCallback(() => fetchGroupsRef.current?.(), []);
  const groupsErrorState = useFetchErrorState({
    isError: Boolean(groupsError),
    error: groupsError,
    refetch: retryGroups,
  });
  // D-37 / D-50 / D-51: something loaded for the CURRENT identity, success only. A has-loaded
  // flag and never a row count (88.6.1-70 contract C3), so a list that loaded EMPTY is retained
  // content too. The flag goes through plan 70's retained-content hook (contract C10, the marker
  // below); the render below reads only these two names.
  /* DECISION Phase 88.6.1-77 (C10, access or gone): an answer saying the viewer may no longer
     see the list, or that it is gone, is never a refresh failure.
     CHOSEN: `retained` comes from plan 70's `useRetainedContent` on plan 41's has-loaded flag —
     the one predicate for every 401 / 403 / 404 / 410 form, remembered until the next success —
     so such an answer withdraws the cards (and a loaded-empty list's sentence) for the full
     banner's register line, and the RF1 notice never offers a Retry for it.
     REJECTED: (a) plan 41's bare has-loaded flag here — a 401 after a session expired mid-visit
     would keep the cards under the notice's "showing what loaded earlier" with a Retry that
     cannot fix a sign-in, while the register line names the remedy; (b) a local list of codes
     (contract C10: one predicate in plan 70's module; a local list drifts the day a code is
     added — plan 70's map fails the build instead); (c) special-casing only 401 because the list
     route answers 403 only for another user's id — the predicate is phase-wide and a narrower
     local rule is a second standard.
     Changing this is a decision, not a cleanup. */
  const groupsRetained = useRetainedContent(groupsLoadedFor === selfUuid, groupsErrorState);
  // The full groups banner holds the list's place only while nothing is retained (contract C6).
  const groupsBannerShown = groupsErrorState.showError && !groupsRetained;
  /* DECISION Phase 88.9-42 O22d: GroupList reports a BOOLEAN, chosen OVER passing its error-state
     object (useFetchErrorState returns a new literal each render,
     src/components/ui/useFetchErrorState.ts ("return { showError, message, code, retry, retryFailed };")
     — storing it in parent state is one deps edit from a render loop, and the snapshot goes
     stale). The cleanup lowers the parent's flag on unmount. */
  const groupsUnauthorized = groupsErrorState.showError && groupsErrorState.code === 'unauthorized';
  useEffect(() => {
    if (!onGroupsUnauthorized) return undefined;
    onGroupsUnauthorized(groupsUnauthorized);
    return () => onGroupsUnauthorized(false);
  }, [groupsUnauthorized, onGroupsUnauthorized]);

  const handleGroupClick = (group, e) => {
    // Navigate to group page instead of opening modal
    e?.preventDefault();
    router.push(`/groupHomePage?id=${encodeURIComponent(group.id)}`);
  };

  // WR-03: on TERMINAL identity-resolution failure, fetchGroups early-returns on
  // `!selfUuid` BEFORE its try/finally, so `loading` never clears — the spinner
  // below would hang forever and the in-list degrade banner further down is
  // unreachable beneath that loading return. Surface the compact degrade notice
  // HERE instead (banner where the list would be), mirroring the
  // groupHomePage/friends identity-error pattern. The header shell is kept so the
  // error state looks intentional, not a broken half-render.
  // AMENDED Phase 88.6.1-41 (AC-29): with a RETAINED identity a failed self refetch no longer
  // replaces a working list. A failed refetch keeps the query's data, so `selfUuid` stays
  // defined; this shell is for a terminal failure with NO id, and the compact notice in the
  // list below carries the retained case.
  // AMENDED Phase 88.6.1-63 (AC-29): the held-row case no longer shows the compact notice either,
  // because after a non-access failure its sentence is false while every control works from the
  // held row, and an access answer is told by the list's own request (C10). The no-row rule now
  // lives in selfIdentityErrorSource.ts, so this condition reads the error state alone.
  if (selfIdentityErrorState.showError) {
    return (
      <div className="w-full bg-surface-page rounded-card surface-flat-phone md:p-edge-page flex flex-col h-full">
        {/* 88.9-52 (W2 / W18): the same wrapping header row as the main return below; see its marker. */}
        <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 mb-4 pb-3 border-b border-line">
          <Heading level={2} size="heading" className="text-content-primary shrink-0 max-w-full">Your Groups</Heading>
          {onCreateGroup && (
            /* DECISION Phase 87.8 (D-13/D-14/AF-2): SPEC R4 re-census names this the home surface's primary CTA (error-state render branch of the same CTA below). Per-CTA `min-h-11` (44px) chosen OVER a global `.btn` floor (rejected, AF-2); 44px OVER Material's 48dp (declined, D-14). Global `.btn` sizing is Phase 88's (DEF-1). No `min-w-11`: wide text button.  ——— AMENDED Phase 88-28 (D-36), original reasoning above KEPT AS HISTORY: the global-floor question this marker parks with Phase 88 (DEF-1) IS NOW ANSWERED, and the answer is a SPLIT, not a yes or a no. TAKEN: a PHONE-ONLY floor — unlayered `.btn { min-height: 2.75rem }` inside `@media (width < 48rem)` in globals.css, with an unlayered `.btn-compact` opt-out authored AFTER it (so it wins) and applied to the two `w-8 h-8` steppers in `BrowseMoreModal.js`. That opt-out is precisely what the "would distort ~15 compact/icon sites" objection above bought: the objection was correct, and it shaped the fix rather than blocking it. STILL REJECTED: the ALL-VIEWPORT floor, for that same reason. CONSEQUENCE, and the reason this line must not be tidied away: desktop `.btn` still renders ~37px and will until the Button-primitive migration reaches it (residual census, plan 88-31). So this per-CTA `min-h-11` is NOT made redundant by the global rule — below `md` the two agree, at `md`+ this is the ONLY thing holding the CTA at 44px. Deleting it because "there is a floor now" would silently shrink this control on desktop. That is a decision, not a cleanup.  ——— AMENDED Phase 88.6 (D-09), original reasoning above KEPT AS HISTORY: the desktop half is now ANSWERED, and again by a split. TAKEN: `min-h-11` on the `Button` primitive's cva base (`src/components/ui/Button.tsx`), which reaches every viewport width. STILL REJECTED: the ALL-VIEWPORT floor on the `.btn` CLASS — `globals.css`'s `@media (width < 48rem)` rule is unwidened (src/app/globals.css ("or promoting the floor to all"), reasoning at src/app/globals.css ("DECISION Phase 88-01 (D-36, UI-SPEC")), because square-by-design controls wear `.btn` and a class-level floor would deform them. That is why both halves of this marker are still literally true: the rejection is about a rule on the CLASS; the new floor is on the PRIMITIVE, which only opted-in elements get. CONSEQUENCE: this per-CTA `min-h-11` becomes redundant ONLY once this element is a `<Button>`. Until this file's own migration sweep lands, deleting it still shrinks this control on desktop. When the sweep does land, dropping it is correct and is part of that commit — not a separate cleanup, and not something to do from here. ——— AMENDED Phase 88.9-52 (R4 C2, owner 2026-11-18), everything above KEPT AS HISTORY: the `.btn-compact` opt-out this marker names is RETIRED (src/app/globals.css ("the stepper opt-out is RETIRED")). Its only two wearers, the BrowseMoreModal player-count steppers, are 44x44 squares now, chosen OVER keeping them at 32x32 (REJECTED: two small targets 4px apart; this marker family only ever weighed a 32x44 lozenge, never a 44 square). NOTHING about THIS control changes: the phone floor on `.btn` stands, the all-viewport floor on the `.btn` class stays rejected as recorded (its "would distort compact sites" reason no longer has a subject, and re-asking it is a decision nobody has made), and this control keeps the height it had. */
            <Button
              variant="primary"
              onClick={onCreateGroup}
              aria-label="Create new group"
              data-tutorial="create-group-btn"
            >
              + Create New Group
            </Button>
          )}
        </div>
        {/* Plan 88.9-42 (SESSION-02): while the home page's session banner shows, this shell keeps
            its header row and the compact notice yields — one sentence for a dead session. */}
        {!sessionBannerShown && (
          <div className="py-8 px-4">
            <FetchErrorBanner state={selfIdentityErrorState} compact />
          </div>
        )}
      </div>
    );
  }

  if (!hasLoaded) {
    return (
      <div className="w-full bg-surface-page rounded-card surface-flat-phone md:p-edge-page flex flex-col h-full">
        <div className="text-center py-8 px-4 text-content-muted">Loading groups...</div>
      </div>
    );
  }

  return (
    // POLL-02: FriendshipStatusProvider lifted to root layout — no longer
    // mounted here, since the nested instance was shadowing root state and
    // breaking friend-state sync between NotificationBell and friends page.
    //
    // DECISION Phase 87.8 (D-02/D-03): level assignment for the home chain — this
    // wrapper and the scrolling list div below are STRUCTURAL WRAPPERS (scroll
    // plumbing), flattened at phone via surface-flat-phone; the group card inside
    // is the depth-2 surface and the only element the user perceives as a surface.
    // Chosen OVER giving each nesting level its own ladder value, which would have
    // kept the chain at 44px per side and defeated the 75px budget. The same
    // flatten is applied to the loading/error-state renders of this wrapper so the
    // surface does not jump 16px when it transitions states. That is a decision,
    // not a cleanup.
    // AMENDED Phase 89.6-15 (O-M1-sites): the two wrappers' desktop 16px is now the page edge
    // token (md:p-edge-page, owner pick O-M1 = D, 2026-11-22: 'Edges stay thin (16px page edge,
    // 12px card edge)'), the same 16px at normal text that no longer doubles at 200% text; the
    // phone flatten above is unchanged.
    //
    // DECISION Phase 88.9-59 (X5b, owner 2026-11-11: A, lets make the groups wider): this root and
    // the two early-return roots fill the home column, chosen OVER the 400px desktop cap (60px
    // dead). Column width: src/app/userHome/UserHomePage.js ("DECISION Phase 88.9-42 F4b"). A cap
    // back here is a decision, not a cleanup.
    // AMENDED Phase 89.6-16 (home-ring): 'the list fills it' is now true: the scroll area keeps 4px
    // of ring room and pulls itself out by the same amount, card 428 in a 460 column (register
    // H-01, owner 'Fix later').
    //
    // DECISION Phase 89.6-16 (home-ring): the panel does not clip, so the Create button's focus ring
    // is drawn whole at the panel edge where the phone flatten leaves no padding, chosen OVER an
    // inset ring on the button (it would sit on the label at 200%) and OVER padding the header row
    // (a 4px move at normal text). The same holds for the two early-return roots above. Changing
    // this is a decision, not a cleanup.
    <div className="w-full bg-surface-page rounded-card surface-flat-phone md:p-edge-page flex flex-col h-full">
      {/* DECISION Phase 88.9-52 (W2 / W18, after-build look page, no objection from the owner
          2026-11-16): the header row wraps. When the heading and the Create button do not fit on one
          line with a 12px gap, the button drops under the heading, chosen OVER the one-line row,
          where the heading shrank instead: at 200% text it broke two letters per line (Yo / ur / Gr
          / ou / ps; the Heading base is wrap-anywhere and a flex item may shrink to one letter), and
          at 768 it sat 2px from the button. shrink-0 keeps the heading at its words' width;
          max-w-full lets wrap-anywhere still act if one line is wider than the whole column.
          ARITHMETIC from the 2026-11-16 captures, not a rendered read: heading 119px + gap 12 +
          button 168 = 299; the column is 428 at 1280 and 343 at 375 (one line, as before) and 291 at
          768 (the button drops). Changing this is a decision, not a cleanup.
          AMENDED Phase 89.6-16 (home-columns): the Create label may now wrap inside its button instead of
          being cut at the panel edge (register R5-09, GR); at normal text it stays one line at every
          measured width. The no-wrap class is gone from both Create buttons. */}
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 mb-4 pb-3 border-b border-line">
        <Heading ref={groupsHeadingRef} level={2} size="heading" className="text-content-primary shrink-0 max-w-full">Your Groups</Heading>
        {onCreateGroup && (
          /* DECISION Phase 87.8 (D-13/D-14/AF-2): SPEC R4 re-census names this the home surface's primary CTA. Per-CTA `min-h-11` (44px) chosen OVER a global `.btn` min-height floor (rejected — would distort ~15 compact/icon `.btn` sites, AF-2); 44px OVER Material's 48dp (declined, D-14). Global `.btn` sizing is Phase 88's (DEF-1). No `min-w-11`: wide text button.  ——— AMENDED Phase 88-28 (D-36), original reasoning above KEPT AS HISTORY: the global-floor question this marker parks with Phase 88 (DEF-1) IS NOW ANSWERED, and the answer is a SPLIT, not a yes or a no. TAKEN: a PHONE-ONLY floor — unlayered `.btn { min-height: 2.75rem }` inside `@media (width < 48rem)` in globals.css, with an unlayered `.btn-compact` opt-out authored AFTER it (so it wins) and applied to the two `w-8 h-8` steppers in `BrowseMoreModal.js`. That opt-out is precisely what the "would distort ~15 compact/icon sites" objection above bought: the objection was correct, and it shaped the fix rather than blocking it. STILL REJECTED: the ALL-VIEWPORT floor, for that same reason. CONSEQUENCE, and the reason this line must not be tidied away: desktop `.btn` still renders ~37px and will until the Button-primitive migration reaches it (residual census, plan 88-31). So this per-CTA `min-h-11` is NOT made redundant by the global rule — below `md` the two agree, at `md`+ this is the ONLY thing holding the CTA at 44px. Deleting it because "there is a floor now" would silently shrink this control on desktop. That is a decision, not a cleanup.  ——— AMENDED Phase 88.6 (D-09), original reasoning above KEPT AS HISTORY: the desktop half is now ANSWERED, and again by a split. TAKEN: `min-h-11` on the `Button` primitive's cva base (`src/components/ui/Button.tsx`), which reaches every viewport width. STILL REJECTED: the ALL-VIEWPORT floor on the `.btn` CLASS — `globals.css`'s `@media (width < 48rem)` rule is unwidened (src/app/globals.css ("or promoting the floor to all"), reasoning at src/app/globals.css ("DECISION Phase 88-01 (D-36, UI-SPEC")), because square-by-design controls wear `.btn` and a class-level floor would deform them. That is why both halves of this marker are still literally true: the rejection is about a rule on the CLASS; the new floor is on the PRIMITIVE, which only opted-in elements get. CONSEQUENCE: this per-CTA `min-h-11` becomes redundant ONLY once this element is a `<Button>`. Until this file's own migration sweep lands, deleting it still shrinks this control on desktop. When the sweep does land, dropping it is correct and is part of that commit — not a separate cleanup, and not something to do from here. ——— AMENDED Phase 88.9-52 (R4 C2, owner 2026-11-18), everything above KEPT AS HISTORY: the `.btn-compact` opt-out this marker names is RETIRED (src/app/globals.css ("the stepper opt-out is RETIRED")). Its only two wearers, the BrowseMoreModal player-count steppers, are 44x44 squares now, chosen OVER keeping them at 32x32 (REJECTED: two small targets 4px apart; this marker family only ever weighed a 32x44 lozenge, never a 44 square). NOTHING about THIS control changes: the phone floor on `.btn` stands, the all-viewport floor on the `.btn` class stays rejected as recorded (its "would distort compact sites" reason no longer has a subject, and re-asking it is a decision nobody has made), and this control keeps the height it had. */
          <Button
            variant="primary"
            onClick={onCreateGroup}
            aria-label="Create new group"
            data-tutorial="create-group-btn"
          >
            + Create New Group
          </Button>
        )}
      </div>

      {/* DECISION Phase 88.6.1-63 (AC-29): CHOSEN — the identity shell (the early return above)
          is the list's one identity notice, and it shows whenever identity failed with no row
          held. REJECTED — keeping a second compact identity mount here: this return renders only
          once the list has loaded, which needs a resolved identity id, and the no-row rule never
          reports a failure while that id is held, so the mount could never render (a dead element
          under a comment saying it shows). D-08's intent, never failing silently, is kept by the
          shell. */}

      {/* DECISION Phase 88.6.1-77 (C12, focus when the list is withdrawn): focus never falls to
          the page body when an access or gone answer withdraws the cards.
          CHOSEN: plan 70's shared guard, placed beside the RF1 notice outside the scroll area,
          handed "Your Groups" — so when an access or gone answer withdraws the cards while a card
          control holds focus, pressed or not (the hook's tab-return re-attempt presses nothing),
          focus lands on the heading the notice and plan 41's apply-time arm also land on; never
          the page body. ONE guard, in the main return only: contract C12's position rule (2) is
          met because the only flip that switches this component to another return (the
          first-load return, or the identity shell) is a change of signed-in identity, and that is
          a different identity query (`useSelfIdentity` keys it per Auth0 subject), which this app
          reaches only through a page load; within a session every flip (access or gone, by Retry
          or by tab return) keeps the main return, so the guard is one instance.
          REJECTED: (a) the guard inside the scroll area or the cards wrapper — it would unmount
          with the cards it watches; (b) relying on plan 41's apply-time arm — it arms in the
          success path only, and a withdrawal is a failure; (c) focus code written in this file
          (D-04: one shared mechanism; plan 70 owns it); (d) the floor as the landing — the home
          page has no h1, and `main` is the top of the page, far from the list on a phone.
          Changing this is a decision, not a cleanup. */}
      <RetainedContentFocusGuard retained={groupsRetained} focusTarget={groupsHeadingRef} />

      {/* DECISION Phase 88.6.1-77 (AC-29 / RF1, owner ruling 2026-10-05): a failed REFRESH of
          the home list says so with plan 88.6.1-70's shared notice.
          CHOSEN: a failed REFRESH keeps what loaded — the cards, or the "No groups yet" of a list
          that loaded empty (D-50, ruling Y) — and shows the shared RefreshFailedNotice and its
          Retry, gated by `groupsRetained` (a has-loaded flag, never a row count). It sits between
          the header block and the scrolling list: OUTSIDE the scroll area (on a phone that area
          is capped at 60vh, and a notice inside it scrolls away with the card the user acted on)
          and OUTSIDE the cards wrapper that carries `aria-busy` (a busy element must not contain
          a live region, RESEARCH M-3.1 A3). Focus after a successful Retry goes to "Your Groups"
          through plan 70's retry recovery on the notice (`focusTarget={groupsHeadingRef}`)
          ALONE — plan 41's apply-time arm covers only a card that holds focus and never fires
          for the notice's Retry, which sits in no card.
          REJECTED: (a) the full banner above retained content (the earlier D-09a / D-37
          arrangement) — D-51, ratified 2026-10-05; (b) the notice inside the scroll area, above
          the cards — it scrolls out of view on a phone; (c) inside the `aria-busy` wrapper (A3);
          (d) a sentence or notice written in this file — one constant ships everywhere (contract
          C7); (e) the floor (`main`) as the Retry landing — the home page has no h1, and `main`
          is the top of the page, far from the list on a phone; (f) the full banner over a list
          that loaded empty — D-50: the owner ruled a loaded-empty list is retained content.
          Changing this is a decision, not a cleanup. */}
      <RefreshFailedNotice state={groupsErrorState} retained={groupsRetained} focusTarget={groupsHeadingRef} className="mb-4" sectionName={GROUPS_SECTION_NAME} />

      {/* 88.9-52 (W22): max-md:pt-0.5 leaves the 2px a hovered card lifts by (hover:-translate-y-0.5);
          below md this scroll area has no padding and cut the first card's lifted top edge. */}
      {/* DECISION Phase 89.6-46 (ring-home-1): BP-5 scroll-p-2 OVER a bare scroll region — measured: the
          ring of a card control the browser scrolls to the area's edge on focus (the card title, the
          members line, Invite member, the settings gear) was cut 4px at the bottom by this scroll area
          (ring census, R01 family: 375 x 667, 320 x 568 and 768 x 1024 at 200%, the 215 zoom; plan 89.6-49 close run 46246689710). The padding only
          moves where a focused control lands; nothing moves at rest (owner pick O-1 B, 2026-11-22; rule 10). Changing this is a decision, not a cleanup. */}
      <div className="flex-1 overflow-y-auto surface-flat-phone md:py-edge-page md:px-[4px] md:-mx-[4px] max-md:pt-0.5 pb-8 flex flex-col gap-4 max-md:max-h-[60vh] scroll-p-2">
        {/* D-37 / D-50 / D-51: three mutually exclusive slots, chosen OVER the exclusive ternary
            that put the full banner in place of retained cards (see DECISION Phase 88.6.1-41
            (D-37, Req 9) above). The banner holds the list's place only while nothing loaded. */}
        {/* DECISION Phase 88.9-42 O22d / SESSION-02: while the home page's session banner shows, this
            list renders neither its banner nor its empty state, chosen OVER hiding the banner alone
            (the EmptyState would then claim no groups after a failure — the DECISION Phase 88-18 bug). */}
        {groupsBannerShown && !sessionBannerShown && (
          <FetchErrorBanner
            state={groupsErrorState}
            thing="your groups"
            reportContext="Your groups list (home page)"
          />
        )}
        {!groupsBannerShown && !sessionBannerShown && groups.length === 0 && (
          /* DECISION Phase 88-18 (Req 6): this EmptyState's CTA is rendered IN ADDITION to the
             identical header button above, not instead of it — the opposite call to
             OpenPollsList/PromptScheduleManager, which suppress theirs. The difference is where
             the button lives: those two sit directly above the list body and read as a duplicate
             a finger-width away, whereas this one is persistent panel chrome in the bordered
             "Your Groups" header and is present in every state, including the error state.
             Removing the header button when empty would make the panel header change shape.
             The `data-tutorial="create-group-btn"` hook is DELIBERATELY not copied here — that
             selector must resolve to one element. */
          <EmptyState
            icon="Users"
            heading="No groups yet"
            body="A group is your people plus the games you play. Make one and invite them."
            action={
              onCreateGroup ? (
                /* DECISION Phase 89.6-46 (ring-home-2): G4 focus-ring-inset OVER the outset ring its
                   container cuts — measured: at 320 x 568 / 200% this button fills the list's scroll
                   area, which cut its outset ring 4px left and right (ring census R01-empty). The
                   header's Create button keeps the outset ring (nothing cuts it). min-h-11 repeats the Button
                   base on purpose: it is the ring census's narrowing token for this row (alone, the inset
                   token is a strict subset of the Tabs primitive's row and is never credited; the ledger
                   disambiguation names this button's stop) (owner pick O-1 B, 2026-11-22; rule 10). Changing this is a decision, not a cleanup. */
                <Button
                  variant="primary"
                  onClick={onCreateGroup}
                  aria-label="Create new group"
                  className="min-h-11 focus-visible:focus-ring-inset"
                >
                  + Create New Group
                </Button>
              ) : undefined
            }
          />
        )}
        {!groupsBannerShown && groups.length > 0 && (
          // aria-busy sits on this wrapper, never on the scroll div that also holds the alert
          // banner (RESEARCH M-3.1, A3). It reproduces the scroll div's column gap, so the
          // layout is unchanged; the map body below is deliberately not re-indented.
          <div className="flex flex-col gap-4" aria-busy={loading || undefined}>
          {groups.map((group) => {
            // Get users from the group (Users array from backend)
            const groupUsers = group.Users || [];
            const lastEvent = group.Events?.[0]; // First event from the included events
            const lastGame = lastEvent?.Game;

            // Get user role - check both userRoles state and directly from group.Users
            let userRole = userRoles[group.id];
            if (!userRole && group.Users && selfUuid) {
              const userMember = group.Users.find(u => u.id === selfUuid);
              userRole = userMember?.UserGroup?.role || userMember?.role;
            }
            const canEdit = userRole === 'owner' || userRole === 'admin';
            /*
             * DECISION Phase 88.3 (D-09, cascade fix): the card's ground is a
             * MUTUALLY EXCLUSIVE ternary — the themed surface class and its
             * hover class live ONLY in the no-colour branch, the tint pair ONLY
             * in the has-colour branch. Chosen OVER stacking the tint classes
             * alongside an always-present `bg-surface-card hover:bg-surface-hover`.
             *
             * WHY (compile-verified on this tree, tailwindcss@4.3.3): in
             * `@layer utilities` the emitted order is
             * `.bg-[var(--group-ground-light)]` (line 1426) <
             * `.bg-surface-card` (1543) < `.bg-surface-hover` (1558) <
             * `.hover:bg-surface-hover:hover` (2347) <
             * `.dark:bg-[var(--group-ground)]` (2894). Same property, same
             * specificity — source order wins — so stacking them renders the
             * WHITE card surface in light mode for every coloured group, and
             * only the `dark:` arm would work. Today's inline `style`
             * background hides this, because an inline style beats any class;
             * the moment the mechanism becomes a class the two cannot coexist.
             * The hover class is half of it: leaving it always-present would
             * flip a coloured card to the white hover surface on hover.
             *
             * ALSO REJECTED: gating on `bgColor` alone. `ground` is gated on
             * the TINT succeeding (T-88.3-43) so a malformed legacy hex
             * withholds BOTH custom properties together, never just the light
             * one. This is a decision, not a cleanup.
             */
            /*
             * AMENDED Phase 88.3.1 (plan 08, AMENDMENT J) — the D-09 marker above is
             * KEPT VERBATIM and every word of its Tailwind source-order reasoning
             * still holds. Two mechanical facts under it changed, and a marker whose
             * mechanism no longer matches the line beneath it is worse than none:
             *
             *  1. `bgColor` IS GONE. It was
             *     `resolveGroupBackgroundColor(group.background_color)`, and the
             *     sentence "ALSO REJECTED: gating on `bgColor` alone" now reads
             *     against `cardGround` below. The rejection is UNCHANGED in substance
             *     — this card still refuses to emit one ground without the other.
             *  2. THE HAND-WRITTEN `tinted ? … : null` GATE IS GONE, and that is the
             *     point rather than a loss: T-88.3-43 stopped being a gate each of six
             *     callers writes and became a property of THE RESOLVER'S
             *     RETURN TYPE (`{dark, light, …}` or `null`, never half a pair). The
             *     two locals below are destructured from one object, so they cannot
             *     drift apart. `groupColourRendering.test.ts` test 9 moved with it.
             *
             * The ACCESSOR is `storedGroupColour(group)`, never `group.background_color`:
             * plan 88.3.1-05 migrates every coloured group to
             * `color_preset='<id>', background_color=NULL`, so reading the legacy
             * column alone would render every migrated group UNCOLOURED — a failure
             * with a fully green suite. REJECTED: a per-site `group.color_preset ??
             * group.background_color` ternary (six copies of one rule; project tenet).
             * This is a decision, not a cleanup.
             */
            const cardGround = resolveGroupGround(storedGroupColour(group));
            const ground = cardGround?.dark ?? null;
            const tinted = cardGround?.light ?? null;
            const bgImage = group.background_image_url;
            // Wave-12 review follow-up (owner-ruled fix, 2026-08-21): gate the
            // overlay AND the white-text treatment on the VALIDATED style, not
            // the raw string. safeBgImageStyle drops relative/invalid URLs
            // (FSEC-03), so a truthy-but-invalid value used to render the 0.7
            // dim + white text over NO image — a solid near-black card (the
            // walk's /bgg-logo.png black-card mystery). Invalid URLs now
            // degrade to the plain color card.
            /* W49 REFERENCE SHAPE (FSEC-03) — plans 27 and 40 converge four other
               `hasBackgroundImage` sites onto THIS one, so it is labelled here rather than
               re-derived there. The rule: every text treatment derives from the VALIDATED
               `safeBgImageStyle` result, NEVER from the raw `background_image_url`. A URL the
               allowlist rejects paints no image, so that card IS a plain coloured card and must
               get its colour-card ink; keying off the raw string renders the 0.7 dim and white
               text over nothing — a solid near-black card, which is the walkthrough's
               /bgg-logo.png mystery. Copy the two lines below, not the intent.
               AMENDED Phase 88.9-60 (X6, owner F1): also false when the picture fails to load (src/lib/hooks/useBgImageFailed.ts); derivation unchanged.
               The second copied line now carries the probe term: the flag reads this card paints
               a picture that has not failed to load. */
            const bgImageStyle = safeBgImageStyle(bgImage);
            const hasBgImage = !!bgImageStyle && !bgImageFailed(bgImageStyle);
            // The text treatment forks in the CSS cascade, exactly like the
            // ground above: the DARK half is computed against the stored hex,
            // the LIGHT half against the rendered tint. No `useTheme` — see the
            // shipped DECISION at EventScheduler.tsx (plan 15, Req 8).
            /*
             * DECISION Phase 88.3-cr (CR-02, code-adversarial-review
             * 2026-08-27): the DARK arm is computed on `ground`, not on the
             * stored hex, and the LIGHT arm on `tinted`, not on
             * `tinted || <stored hex>` — mirroring the shipped shape at
             * `groupHomePage/page.js`, which gates BOTH the ground and the
             * text style on the tint succeeding. Gating only the ground was
             * the exact asymmetry the T-88.3-43 marker above warns about:
             * a stored value that `resolveGroupBackgroundColor` passes
             * through but `lightTintGroupBackgroundColor` rejects (anything
             * not a 6-digit hex) would drop the card back to the themed
             * surface while the text treatment was still computed against
             * the malformed string — `getBrightness` returns 255 for it, so
             * the dark arm painted the light-ground pole on a DARK themed
             * card. Unreachable for new writes (the backend validator is
             * `^#[0-9A-Fa-f]{6}$`), which is why this is a consistency fix
             * rather than a bug fix — but "withhold both grounds together"
             * has to mean the text too, or the marker is only half true.
             * REJECTED: leaving the stored hex in and widening the tint
             * validator instead. A decision, not a cleanup.
             *
             * AMENDED Phase 88.3.1 (plan 08), everything above KEPT AS HISTORY:
             * the two function names this marker cites —
             * `resolveGroupBackgroundColor` and the tint — are no longer CALLED
             * in this file. Both moved INSIDE the resolver, which returns
             * `{dark, light, …}` or `null`. The CONTROL is unchanged and is now
             * structural: `ground` and `tinted` are destructured from one
             * object, so the asymmetry described above cannot be written here
             * any more. The two `getTextStyle` calls below are deliberately
             * still fed `ground` / `tinted` — this is NOT dead code superseded
             * by the card ink, it is the LEGACY and BACKGROUND-IMAGE fallback
             * the ink pair's `var(…, …)` chain resolves to (see the Req 8
             * marker on the "Last Game" row), and it is the live path for every
             * production group until BE PR-2's remap runs.
             */
            const cardTextDark = getTextStyle(hasBgImage, ground);
            const cardTextVars = themedTextStyleVars(
              cardTextDark,
              getTextStyle(hasBgImage, tinted),
            );
            const cardTextBold = !!cardTextDark.fontWeight;
            const profilePic = group.profile_picture_url;

            return (
              /* DECISION Phase 88.6-21 (W42/W62b, SPEC A11y mandate): the KEYBOARD target is the
                 TITLE BLOCK below, not this card. The card keeps a pointer-only `onClick`;
                 `role="button"` / `tabIndex` / `onKeyDown` moved onto the title `<div>` (NO
                 aria-label — see the note there). This is EventDayModal's H1 remedy (its
                 `AMENDED Phase 88.3 code-adversarial-review run 3 (H1` paragraph) applied
                 VERBATIM, not a second similar-looking fix.

                 WHAT WAS MEASURED HERE BEFORE THE FIX (2026-09-16, at FE `5a648e4`), because the
                 88.5 marker below says there is no axe pin on this list to catch either half:
                   - the card was `role="button" tabIndex={0}` with an Enter/Space `onKeyDown`, and
                     it CONTAINED four interactive descendants — `MemberChipStack`'s stack trigger,
                     its per-member `ClickableMemberName` triggers and `Show less`, the native
                     "Invite Member" `<button>` and the native settings cog `<button>`;
                   - all four were FOCUSABLE, but Enter or Space on the two native buttons ALSO
                     fired this card's `onKeyDown` and navigated away: their `onClick` handlers
                     call `stopPropagation`, which stops the synthetic CLICK, and nothing stopped
                     the KEYDOWN that bubbled here first. Invite and the cog were keyboard-
                     UNREACHABLE in effect — you could focus them and not use them;
                   - and `role="button"` is children-presentational, so assistive technology never
                     exposed any of the four at all (WCAG 4.1.2).

                 REJECTED: converting this card to a real `<button>` — it contains interactive
                 descendants, so that is invalid HTML and a different defect.
                 REJECTED: a `target !== currentTarget` guard on the card's own `onKeyDown` — it
                 fixes the hijack and leaves every descendant hidden from AT, which is the half
                 88.9's chip-adoption widening is blocked on.
                 The markers below (the NESTED-INTERACTIVE paragraph of the `DECISION Phase 88.5
                 (SPEC Req 5, UI-SPEC 6.5)` marker) describe the pre-fix shape as deliberate; what
                 changed is this phase's A11y mandate plus 88.9's blocked dependency, named here
                 rather than overridden silently. A decision, not a cleanup. */
              /* DECISION Phase 88.6-47 (row 4 of the 2026-09-17 CI e2e red): the keyboard-target
                 move recorded in the marker ABOVE silently re-pointed a Gate C locator two plans
                 later, and nothing caught it for ~25 plans. `e2e/contrast.spec.ts`'s `fixtureCard`
                 walked the group-name heading UP to the nearest ancestor div carrying a button
                 role; after FE `f696732` that ancestor is the TITLE BLOCK below, which carries no
                 shadow utility, so the resting-shadow pin computed `none` and its failure message
                 accused `--shadow-sm` of a revert. The token was intact in both themes the whole
                 time (light: the declaration under
                 src/app/globals.css ("AMENDED Phase 88.6-05 (N1), the reasoning above KEPT AS HISTORY");
                 dark: the one under src/app/globals.css ("AMENDED Phase 88.6-05 (N1): the DARK half")).

                 `data-testid="group-card"` exists so that the CARD — not whichever descendant
                 happens to carry a button role next — is what Gate C measures. It is inert at
                 runtime: no class, no role, no handler, no pixel, which is what keeps it inside P6.

                 REJECTED: an XPath scoped on the `rounded-card` CLASS. It has the same property
                 that produced this defect — it survives only until someone renames or moves the
                 class, at which point Gate C measures a different element and blames a token again
                 — and the spec file's own selector policy avoids class and id selectors. A contract
                 attribute is the one shape a restructure cannot silently re-point.
                 Pinned by `groupColourRendering.test.ts` test 32, EXACTLY once and on the tag that
                 carries `shadow-theme-sm`. Deleting this attribute reds that pin and Gate C.
                 Owner ruling 2026-09-21, decision (1): default stands. */
              /* DECISION Phase 88.9-31 B2a (owner pick B2a, 88.9-PICKS-B1.json, 2026-11-04; census R047 B078
                 R048): a tinted card declares --group-halo on its host and its three controls take the
                 group-halo ring-offset key, chosen OVER the card halo on a tint (band against the tint,
                 UI-SPEC R2-63) — the same one-variable idiom as the group page header. Each control spells
                 one FULL literal per arm (the 88.9 halo fleet rule), never one arm's halo interpolated for
                 both. Dropping the host pair empties the key to its card fallback, a decision, not a cleanup.
                 AMENDED Phase 89.6-13: owner pick O-1 = B retired the halo, so the arms were identical and
                 collapsed into one literal; the collapse IS this decision. The host's --group-halo pair
                 stays for plan 89.6-38, which owns the hostGround halo key that still reads it.
                 AMENDED Phase 89.6-38 (host-ground): the key is retired with its file, so nothing reads the
                 pair any more; its removal is handed to plan 89.6-34 (found-new in the 89.6-38 SUMMARY). */
              /* DECISION Phase 89.6-15 (O-M1-sites): the Home group card's edges are the px edge tokens
                 (owner pick O-M1 = D, 2026-11-22: 'Edges stay thin (16px page edge, 12px card edge)'; HR-9,
                 SPEC A9: every card and bar), chosen OVER rem padding that doubles at 200% text and takes a
                 phone's width from the group name. The extra left room is the accent border's width on top
                 of the token, kept as a calc on the token, not a new rem value. Pixel-identical at normal
                 text. Changing this is a decision, not a cleanup. */
              <div
                key={group.id}
                ref={(node) => {
                  if (node) cardNodesRef.current.set(group.id, node);
                  else cardNodesRef.current.delete(group.id);
                }}
                data-testid="group-card"
                className={`rounded-card p-edge-card pl-edge-page md:p-edge-wide md:pl-[calc(var(--spacing-edge-wide)_+_4px)] shadow-theme-sm cursor-pointer transition-all duration-200 border border-line border-l-4 border-l-accent relative hover:-translate-y-0.5 hover:shadow-theme-md hover:border-l-accent-hover active:opacity-75 ${tinted ? 'bg-[var(--group-ground-light)] dark:bg-[var(--group-ground)] [--group-halo:var(--group-ground-light)] dark:[--group-halo:var(--group-ground)]' : 'bg-surface-card hover:bg-surface-hover'}`}
                onClick={(e) => handleGroupClick(group, e)}
                style={{
                  ...(tinted && {
                    '--group-ground': ground,
                    '--group-ground-light': tinted,
                  }),
                  /*
                   * DECISION Phase 88.3.1 (SPEC Req 4 / UI-SPEC 3.3): the CARD ink
                   * pair rides in the SAME style object as the two grounds, chosen
                   * OVER emitting it on the "Last Game" row that consumes it.
                   * WHY: the ink and the ground must turn on and off together, and
                   * `groupColourRendering.test.ts` test 9 can only assert that when
                   * both live in one expression. `hasBackgroundImage` is passed
                   * EXPLICITLY and is the VALIDATED flag (`!!bgImageStyle`, wave-12
                   * owner ruling / FSEC-03) — this is a `.js` file, so a forgotten
                   * option would silently default to `false`, the UNSAFE direction:
                   * a preset's tinted ink painted over a user's photograph.
                   * REJECTED: `!!bgImage`, the raw URL — a URL the allowlist rejects
                   * paints no image, so that card IS a plain coloured card and must
                   * get its ink. A decision, not a cleanup.
                   *
                   * AMENDED Phase 88.9-27 (owner pick O02d1, 88.9-PICKS-B9.json,
                   * 2026-11-07): on the image arm the card title and the stats row
                   * fall back to the --t-* channel's O02d1 values (white, 1.5px
                   * black outline painted first via --t-paint, no shadow), chosen
                   * OVER the heavy blurred shadow + 0.5px stroke; the ink stays off
                   * on an image.
                   * AMENDED Phase 88.9-60 (X7): the image arm is T11 (2px, 700, 0.03em).
                   */
                  ...groupInkVars(cardGround, {
                    surface: 'card',
                    hasBackgroundImage: hasBgImage,
                  }),
                  ...cardTextVars,
                  ...(hasBgImage ? bgImageStyle : null),
                  backgroundSize: 'cover',
                  backgroundPosition: 'center',
                }}
              >
                {/* DECISION Phase 88.9-27 (owner ruling O21b, chat 2026-11-07 6:18 PM Pacific; pick O02d1,
                    88.9-PICKS-B9.json): no photo dim on the home card, chosen OVER the overlay-token wash that
                    DECISION Phase 88-27 (D-32 bucket D) put here - the title and Last Game row carry O02d1's own
                    outline (2px since 88.9-60 X7), so the photo is shown undimmed. The bg-overlay token itself stays (the tutorial
                    scrim uses it). Re-adding a dim is a decision, not a cleanup. */}
                <div className="relative z-1">
                  {/* 87.8-13 walkthrough F-8: single row at ALL widths — the old
                      max-[480px] column-stack dropped the players pill to its own
                      right-justified line under a left-aligned card (owner call).
                      Long names still coexist with the pill: min-w-0 + wrap.
                      AMENDED Phase 88.9-52 (W2, after-build look page): the single row stands at
                      100% text at every measured width; the row may now WRAP, and the title block
                      has a 6rem basis, so at enlarged text the pill drops under the title, chosen
                      OVER the title breaking two letters per line beside it (W / ee / ke / nd at
                      200% on a 1280 window). The dropped pill sits at the LEFT, under the title
                      (the row's gap replaces the pill's ml-2), not right-justified as in the
                      stack F-8 removed. ARITHMETIC, not a rendered read: 6rem + 8px gap + the
                      73px pill = 177px at 100%, under the narrowest measured card (201px at 768);
                      at 200% it is 354px against a 234px card.
                      AMENDED Phase 89.6-16 (home-title): now on bb-row; the pill still drops to the
                      LEFT (ml-0), and the title also moves under the icon before it breaks. */}
                  {/* DECISION Phase 89.6-16 (home-title): GR, the governing rule (owner, 2026-11-22: 'A row
                      stays a row while everything in it fits whole. When it does not, items stack. Nothing
                      is squeezed, shrunk, cut or broken to avoid stacking. Scrolling down is fine;
                      scrolling sideways is not.'): the card title row is a bb-row; the players pill moves
                      under the title first, then the title moves under the group icon, before any word
                      breaks; the focusable hugs its words (ring geometry G3) inside a growing wrapper,
                      chosen OVER a shrinkable title beside the icon (it broke 'Weekend' at 320 / 200% with
                      an icon) and OVER w-fit on the focusable alone (a two-word title would drop under the
                      icon at normal text). Changing this is a decision, not a cleanup. */}
                  <div className="bb-row items-center gap-2 mb-3">
                    <div className="bb-row-text flex flex-wrap items-center gap-2">
                      {profilePic && (
                        <div className="w-10 h-10 rounded-full bg-surface-muted flex items-center justify-center text-2xl shrink-0 overflow-hidden">
                          {profilePic.startsWith('http') || profilePic.startsWith('/') ? (
                            <SafeImage
                              src={profilePic}
                              alt={group.name}
                              fallbackIcon="👥"
                              className="w-full h-full object-cover"
                            />
                          ) : (
                            <span>{profilePic}</span>
                          )}
                        </div>
                      )}
                      {/* The inline `color`/`textShadow`/`WebkitTextStroke` keys
                          are GONE on purpose: an inline declaration beats a
                          `dark:` class, so the fork only works if they are
                          absent rather than merely overridden. `text-content-primary`
                          is gone for the same reason it was always redundant here
                          — the no-colour half of the fork already resolves to
                          `var(--color-content-primary)`. */}
                      <div className="flex-1 max-w-full">
                        <div
                          ref={(node) => {
                            if (node) cardTitleNodesRef.current.set(group.id, node);
                            else cardTitleNodesRef.current.delete(group.id);
                          }}
                          role="button"
                          tabIndex={0}
                          /* NO aria-label, deliberately — the EventDayModal remedy this applies
                             carries the same rejection verbatim (EventDayModal's note, anchor "NO
                             aria-label, deliberately (88.3 code-adversarial-review run 4"): on a
                             role="button" an explicit label REPLACES the name computed from the
                             subtree, and the subtree here IS the group name. Computing it means a
                             quote-bearing name like `Bob's "Board" Crew` arrives intact with no
                             escaping question to get wrong. Pinned by keyboardOperability.test.tsx
                             (role plus name, never an attribute read). */
                          onKeyDown={(e) => {
                            if (e.key === 'Enter' || e.key === ' ') {
                              e.preventDefault();
                              e.stopPropagation();
                              handleGroupClick(group, e);
                            }
                          }}
                          className="w-fit max-w-full rounded-sm focus:outline-hidden focus-visible:focus-ring"
                        >
                          {/* DECISION Phase 88.6-21 (W42, D-04): this heading sits INSIDE the
                              `role="button"` block above, and that costs a real property rather than
                              nothing. ARIA's children-presentational rule applies to `role="button"`,
                              so the subtree is flattened and this heading is NOT exposed as a heading
                              to assistive technology — group names are not reachable by heading
                              navigation on the home surface. `typeScaleTouchedSurfaces.test.ts`'s
                              `EXPECTED_LEVELS` pin for this file is therefore a SOURCE-TAG pin: green
                              says the tag and its level survived the migration, never that the
                              heading is announced.

                              CONSIDERED AND REJECTED HERE: inverting the nesting so the HEADING
                              WRAPS the control (`<Heading level={3}><div role="button">…`), which
                              WOULD expose it — the button's name still computes from its subtree, so
                              nothing else changes. Rejected for THIS plan because the SPEC's
                              instruction is to apply the EventDayModal H1 remedy verbatim and that
                              remedy nests the title inside the control; inverting it here alone would
                              fork one interaction idiom into two across a family Phase 88.9 widens
                              (EventDayModal's twin is plan 27's, CalendarListView's EventRow a third).
                              It is worth doing for the WHOLE family at once, and it is registered as
                              an owner-facing residual in `.planning/deferred/phase-88.6.md` rather
                              than left implied. Inverting it here is a decision, not a cleanup. */}
                          <Heading
                            level={3}
                            size="heading"
                            className="[color:var(--t-color-l)] dark:[color:var(--t-color)] [text-shadow:var(--t-shadow-l)] dark:[text-shadow:var(--t-shadow)] [-webkit-text-stroke:var(--t-stroke-l)] dark:[-webkit-text-stroke:var(--t-stroke)] [paint-order:var(--t-paint-l,normal)] dark:[paint-order:var(--t-paint,normal)] [letter-spacing:var(--t-track-l,normal)] dark:[letter-spacing:var(--t-track,normal)]"
                          >
                            {group.name}
                          </Heading>
                        </div>
                      </div>
                    </div>
                    {/* DECISION Phase 88-22 (D-28): the players pill does NOT take
                        the group's text style, unlike its three siblings in this
                        card. It paints its OWN surface (`bg-btn-primary`), so it
                        must use that surface's paired token — the group style is
                        computed against the CARD's ground, and applying it inline
                        beat `text-btn-primary-text` and put slate text on purple
                        for any colourless group. Chosen OVER keeping the sibling
                        symmetry. Re-adding the inline style is a decision, not a
                        cleanup. */}
                    {/* DECISION Phase 88.6-21 (D-03 / UI-SPEC §4.5 pill-ink row): this pill's
                        ink goes 600 -> 700, not 600 -> 400. REJECTED: §4.5's other outcome,
                        "400 + a colour token" — this is a 12px label sitting in its OWN fill
                        (`bg-btn-primary`), where 400 at that size on a saturated ground reads as
                        a smudge; the weight is doing legibility work, not hierarchy signalling.
                        Same call, same reason, as the `getRoleBadge` pill in `ManageMembers.js`
                        (plan 88.6-19). The SIZE stays at 12: §4.2 names badge labels as a Caption
                        role, so this is not a sub-12px fold site. A decision, not a cleanup. */}
                    <span
                      className="bb-row-end ml-0 bg-btn-primary text-btn-primary-text px-2.5 py-0.5 rounded-xl text-xs font-bold shrink-0"
                    >
                      {groupUsers.length} {groupUsers.length === 1 ? 'player' : 'players'}
                    </span>
                  </div>

                {/*
                 * DECISION Phase 88.5 (SPEC Req 5, UI-SPEC 6.5): the members render as an
                 * expandable INITIALS-CHIP STACK, chosen OVER keeping the wrapped row of
                 * name pills that shipped here (owner ruling 2026-08-25 — the pills ate the
                 * card's vertical budget on a 375px phone and long usernames wrapped the row
                 * to three lines). The self-exclusion filter, the 4-chip truncation and the
                 * `+N` arithmetic all moved INSIDE `MemberChipStack`, deliberately: it derives
                 * `+N` from the self-filtered array rather than carrying the shipped raw-length
                 * form (member count minus five), which is correct only on the unstated premise
                 * that the viewer is in the list and understates by one while `selfUuid` is
                 * still resolving. Re-inlining any of it here is a decision, not a cleanup.
                 *
                 * NESTED-INTERACTIVE — THIS CHANGE MATERIALLY WORSENS A KNOWN DEFERRED DEFECT,
                 * AND THAT IS RECORDED RATHER THAN ABSORBED. This card is itself a
                 * `role="button"` with its own Enter/Space handler (`:359-370`), and
                 * `.planning/deferred/phase-88.6.md` already owns that as an open a11y item
                 * (same shape as 88.3 code-review H1). The stack adds TWO more interactive
                 * descendants to it (the collapsed stack trigger and `Show less`) on top of the
                 * per-member triggers that were already here. The STRUCTURAL remedy — move the
                 * keyboard target onto the title block and leave pointer `onClick` on the card
                 * — is Phase 88.6's and was deliberately NOT attempted here, because it rewrites
                 * this card's whole interaction model mid-phase.
                 *
                 * This phase's floor instead: every new descendant guards its OWN activation
                 * with `stopPropagation` on BOTH `onClick` and `onKeyDown` (and `preventDefault`
                 * on Space, whose default on a non-button is page scroll), and the guard is
                 * PINNED — `keyboardOperability.test.tsx` tests 8-11 and
                 * `MemberChipStack.test.tsx` tests 22-25 / 35-36 fail if any of it is removed.
                 *
                 * The stack trigger is a `role="button"` SPAN, matching the shipped
                 * `ClickableMemberName` idiom used elsewhere inside this same card (its own
                 * 87.8 D-13 / D-14 / AF-2 markers). NOT because a span dodges
                 * axe's `nested-interactive` rule — it does not: axe keys on ARIA role and
                 * focusability, so a `role="button" tabIndex={0}` span is exactly as
                 * nested-interactive as a native `<button>` would be, and there is no axe pin on
                 * the home group list today to catch either. The span is chosen for IDIOM
                 * CONSISTENCY with the shipped pattern, and the rule violation is the
                 * pre-existing, 88.6-owned condition named above.
                 *
                 * ——— AMENDED Phase 88.6-21 (W42), everything above KEPT AS HISTORY ———
                 *
                 * THE 88.6-OWNED CONDITION THIS MARKER PARKS IS NOW CLOSED, and two of its
                 * sentences are consequently no longer true of the tree. Recorded rather than
                 * rewritten, because the reasoning above is the record of why the floor was the
                 * right interim answer.
                 *
                 *   - "This card is itself a `role="button"` with its own Enter/Space handler
                 *     (`:359-370`)" — IT IS NOT, as of this plan. The keyboard target moved onto
                 *     the TITLE BLOCK (the `role="button"` div wrapping the group-name `Heading`
                 *     above); the card keeps a pointer-only `onClick`. That is the STRUCTURAL
                 *     remedy this marker says was "deliberately NOT attempted here" — it is
                 *     EventDayModal's H1 remedy applied verbatim, and Phase 88.9's chip-adoption
                 *     widening was explicitly blocked on it.
                 *   - "there is no axe pin on the home group list today to catch either" — THERE
                 *     IS ONE NOW. `keyboardOperability.test.tsx` audits the fully-mounted card
                 *     (active `userRole`, `canEdit` true, so Invite, the cog and this stack are
                 *     all present) with `nested-interactive` and `aria-allowed-role` explicitly in
                 *     the ruleset. That pin is what stops a future edit from re-nesting.
                 *
                 * WHAT SURVIVES UNCHANGED, and must: every descendant still guards its OWN
                 * activation with `stopPropagation` on BOTH `onClick` and `onKeyDown` (plus
                 * `preventDefault` on Space). The card no longer has a key handler to steal from,
                 * so the guards look redundant — they are not. They are what keeps the card's
                 * pointer `onClick` from firing on a descendant click, and `keyboardOperability`
                 * tests 8-11 and `MemberChipStack.test.tsx` 22-25 / 35-36 still fail without them.
                 * Removing them is a decision, not a cleanup.
                 *
                 * `tinted` is gated on `!hasBgImage`, and that gate is LOAD-BEARING (verified
                 * 2026-09-01, `colorUtils.js` `groupInkVars`, its background-IMAGE arm). The
                 * tinted chip arm paints `bg-white/85` and
                 * takes its initials from `var(--group-ink-l, var(--t-color-l))`. On a card with
                 * a background PHOTO `groupInkVars` returns `{}`, so that chain falls through to
                 * `--t-color-l`, which `getTextStyle`'s image branch sets to WHITE — white
                 * initials on a white chip. The neutral arm is opaque and isolates the chip from
                 * the photograph without needing any ink derivation, so a photo card takes it.
                 * UI-SPEC 6.5.4 groups "tinted / photo" into one arm; its stated fallback
                 * mechanism is wrong for the photo half, and its CONCLUSION (the chip must be
                 * legible against the photograph) is what this gate preserves. Removing the
                 * `!hasBgImage` half makes chips invisible on photo cards.
                 */}
                <MemberChipStack
                  members={groupUsers}
                  selfUuid={selfUuid}
                  tinted={!!tinted && !hasBgImage}
                />

                {/* 87.8-13 walkthrough F-9: name + date on ONE line (owner call —
                    the stacked date read as a stray row). flex-wrap keeps long
                    game names graceful: the date wraps as a unit, never mid-text. */}
                {/* DECISION Phase 88.3 (R2-6): on a TINTED card this row uses
                    `text-content-primary` for both spans, chosen OVER today's
                    `text-content-secondary` / `text-content-muted`.

                    WHY, measured against the eight t = 0.70 tints:
                    `text-content-secondary` (warm-600) 3.4-3.6:1 and
                    `text-content-muted` (warm-550) 2.8-3.0:1 both FAIL 4.5:1 —
                    only `#374151`-and-darker clears it, and
                    `text-content-primary` is the token that does. The
                    uncoloured card is untouched: its ground is the themed
                    surface those two tokens were designed against, so keeping
                    them there is correct and converging the two would be the
                    error. REJECTED: leaving today's tokens on a tinted ground.
                    This is a decision, not a cleanup.

                    ——— AMENDED Phase 88.3-18 (owner ruling 1c, 2026-08-28),
                    everything above KEPT AS HISTORY ———

                    THE MEASURED BASIS ABOVE IS NOW FALSE IN ONE CLAUSE, AND THE
                    DECISION STILL STANDS. Ruling 1c moved the ink ramp:
                    `text-content-secondary` warm-600 -> **warm-700 `#4a3d32`**
                    and `text-content-muted` warm-550 -> **warm-600** (`--warm-550`
                    is retired). warm-700 is DARKER than the `#374151` this marker
                    named as the threshold (L* 26.8020 vs 27.2607), so measured
                    2026-08-28 against the same eight t = 0.70 tints with
                    `src/lib/wcag.ts`:
                      - `text-content-secondary` (warm-700) **5.43-5.75:1 — now
                        CLEARS 4.5** (was 3.4-3.6 at warm-600);
                      - `text-content-muted` (warm-600) **3.41-3.61:1 — still
                        FAILS** (was 2.8-3.0 at warm-550);
                      - `text-content-primary` (warm-900) 9.32-9.87:1, unchanged.
                    So the sentence "only `#374151`-and-darker clears it, and
                    `text-content-primary` is the token that does" is no longer
                    exclusively true — secondary clears it too now.

                    THE DECISION IS **NOT RE-OPENED** BY THIS PLAN. Tinted rows keep
                    `text-content-primary`. This is stated explicitly because a
                    future reader who finds a marker whose stated reason no longer
                    holds will otherwise assume the choice was superseded and
                    "restore" secondary here. Moving these rows to
                    `text-content-secondary` on the strength of the new 5.43-5.75
                    figures is a DECISION — it wants its own owner ruling and its
                    own look on a phone — not a cleanup.

                    ——— AMENDED Phase 88.3.1 (plan 88.3.1-08, 2026-08-29),
                    everything above KEPT VERBATIM AS HISTORY ———

                    THE SENTENCE ABOVE SAYS "THE DECISION IS NOT RE-OPENED BY THIS
                    PLAN." **Plan 88.3.1-08 RE-OPENS IT, DELIBERATELY.** Written here
                    rather than only in a plan document, because a silent reversal of
                    a marker that says "not re-opened" is precisely the bulldoze
                    CLAUDE.md's Evidence Rule exists to stop.

                      - WHO: plan `88.3.1-08`, wave 5 of Phase 88.3.1.
                      - AUTHORITY: SPEC Req 8 (the three ground-darkness ink sites)
                        and UI-SPEC 3.5, which names THIS row as site 1 of 3.
                      - WHY THE PREMISE EXPIRED: every argument above — 88.3's and
                        88.3-18's alike — is a contest between THEME TOKENS measured
                        against eight DARK stored presets. Phase 88.3.1 ships a
                        two-value palette whose LIGHT surfaces (L* ~88.2-88.6) are
                        real stored renderings, so "which warm-N token wins on a pale
                        tint" is no longer the question being asked. The row does not
                        move from primary to secondary; it leaves the theme-token
                        ramp ENTIRELY for the per-preset, per-theme ink.
                      - WHAT SURVIVES: the reasoning above still governs the
                        UNCOLOURED arm, which is untouched (`text-content-secondary`
                        on the row, `text-content-muted` on the date,
                        `text-content-primary` on the label). Converging the two arms
                        remains rejected, for the reason 88.3 gave: the uncoloured
                        card sits on the themed surface those tokens were designed
                        against.
                      - IF YOU ARE HERE TO "RESTORE" `text-content-primary` ON THE
                        TINTED ARM: that is a decision requiring an owner ruling, not
                        a cleanup. See the DECISION marker directly below. */}
                <div className={`border-t border-line pt-3 [text-shadow:var(--t-shadow-l)] dark:[text-shadow:var(--t-shadow)] [-webkit-text-stroke:var(--t-stroke-l)] dark:[-webkit-text-stroke:var(--t-stroke)] [paint-order:var(--t-paint-l,normal)] dark:[paint-order:var(--t-paint,normal)] [letter-spacing:var(--t-track-l,normal)] dark:[letter-spacing:var(--t-track,normal)] ${cardTextBold ? 'font-bold' : ''}`}>
                  {/* DECISION Phase 88.3.1 (SPEC Req 8, site 1 of 3 — UI-SPEC 3.5). This block
                      REPLACES the 88.3-cr M1 LIMIT block (2026-08-28), which is closed, not lost:
                      that LIMIT said these two rows take the THEME token on the tinted arm rather
                      than a ground-derived value, that it holds only because all eight shipped
                      presets are dark, and that a stored LIGHT hex would paint near-white on light
                      in dark mode. Registered at `.planning/deferred/phase-88.6.md` ("[tint/dark-mode
                      LIMIT] grouplist.js Last Game rows") and cross-referenced from
                      `phase-88.3.1.md`. Phase 88.3.1 is the phase that makes a LIGHT stored value
                      real, so it is the phase that closes it.

                      CHOSEN: on the tinted arm both spans read the CARD INK PAIR out of the
                      cascade — `--group-ink` / `--group-ink-l` for the row, the 85% muted rung
                      `--group-ink-muted` / `--group-ink-muted-l` for the 12px date — exactly as the
                      card title `Heading` (its `[color:var(--t-color-l)] dark:[color:var(--t-color)]`
                      class) already forks on `--t-color`. The ink is STORED per preset
                      per theme and is selected by the SAME `dark:` fork that selects the ground, so
                      the pole is a function of the RENDERED ground by construction. Req 8's failure
                      mode — a pole chosen by "does this group have a colour" — cannot occur here.
                      Measured 2026-08-29 with `src/lib/wcag.ts` across the sixteen shipped
                      surfaces: the primary ink reads 8.00-8.08:1 and the 85% muted rung
                      5.52-6.28:1 (min 5.5239 on violet light, max 6.2835 on amber/green dark).
                      Both are REDUCTIONS from the outgoing `text-content-primary`, which reads
                      13.27-13.39:1 light / 10.65-14.53:1 dark on those same bands — traded
                      deliberately for the tinted ink, and both well over the 4.5:1 AA floor.

                      REJECTED: keeping the theme token (`text-content-primary` /
                      `text-content-secondary` / `text-content-muted`) on the tinted arm. It was
                      correct only while every shipped preset was dark and stops being correct the
                      moment a light surface exists; on a legacy LIGHT stored hex in dark mode it
                      paints near-white on near-white, about 1.1:1.

                      THE `var(…, …)` FALLBACK IS LOAD-BEARING, not defensive noise. `groupInkVars`
                      returns `{}` for the LEGACY / custom-hex arm (colorUtils AMENDMENT 3) and for
                      the background-image arm (AMENDMENT 7), so on those cards `--group-ink*` is
                      undefined. Without the fallback the declaration would be invalid at
                      computed-value time and `color` would INHERIT the page's theme text colour —
                      which is ground-blind, i.e. the exact defect this marker closes, surviving on
                      the one arm that is LIVE for the whole window before BE PR-2's remap runs.
                      `var(--t-color-l)` / `var(--t-color)` is the card's own `getTextStyle` output,
                      computed against the rendered ground, and it is emitted on this card's root in
                      every one of those cases. Verified 2026-08-29 that tailwindcss@4.3.3 in this
                      tree compiles the nested-fallback arbitrary value and its `dark:` variant.

                      AMENDED Phase 88.9-27 (owner by chat 2026-11-08, RULINGS Q2 add-on): in DARK
                      mode the secondary row and date take the title's --t-* pole treatment, chosen
                      OVER the preset inkDark / mutedDark so a coloured card carries ONE treatment in
                      dark as it already reads in light; LIGHT keeps the preset inks (W50 F10 keep).
                      Reverting the dark arm to the preset inks is a decision, not a cleanup. On the
                      IMAGE arm (owner ruling 88.9-RULINGS.md R-P4, 2026-11-08) the secondary row and
                      date take the title's O02d1 outline treatment in both themes, coloured or not,
                      chosen OVER content tokens / preset inks under no dim (white on a white photo
                      measured 1.00:1); this is a third arm, not a convergence - the uncoloured
                      no-image arm keeps its content tokens. */}
                  <div className={`flex flex-wrap items-baseline gap-x-2 text-sm ${hasBgImage ? '[color:var(--t-color-l)] [text-shadow:var(--t-shadow-l)] [-webkit-text-stroke:var(--t-stroke-l)] [paint-order:var(--t-paint-l,normal)] dark:[color:var(--t-color)] dark:[-webkit-text-stroke:var(--t-stroke)] dark:[text-shadow:var(--t-shadow)] dark:[paint-order:var(--t-paint,normal)] [letter-spacing:var(--t-track-l,normal)] dark:[letter-spacing:var(--t-track,normal)]' : tinted ? '[color:var(--group-ink-l,var(--t-color-l))] dark:[color:var(--t-color)] dark:[text-shadow:var(--t-shadow)] dark:[-webkit-text-stroke:var(--t-stroke)]' : 'text-content-secondary'}`}>
                    {/* DECISION Phase 88.3.1: the `Last Game:` LABEL moves WITH the row on the
                        tinted arm — it drops its class and inherits the row's ink — chosen so a
                        coloured card reads in ONE ink instead of two.
                        REJECTED (a): keeping `text-content-primary` here unconditionally, which is
                        what shipped; on a tinted card that renders a two-tone row against the new
                        ink. This is an AESTHETIC call, not a contrast one, and the numbers say so:
                        both readings clear 4.5:1 comfortably (warm-900 13.3:1 on the light band,
                        warm-50 10.65-14.53:1 on the dark band), so a future reader knows the choice
                        was made on looks and can re-make it on looks.
                        REJECTED (b): dropping the class outright. That would also re-tone the
                        UNCOLOURED card, where the shipped look is deliberately a primary label on a
                        secondary row and nobody has complained about it — an unasked visual change
                        on a surface outside this phase. Hence the ternary rather than a deletion.
                        AMENDED Phase 88.9-27 (owner ruling 88.9-RULINGS.md R-P4, 2026-11-08): the
                        label also drops its class on a photo card and inherits the row's O02d1
                        outline treatment, chosen OVER the primary label under a black outline;
                        REJECTED (b) still holds for the uncoloured no-image card. */}
                    <span><strong className={hasBgImage || tinted ? undefined : 'text-content-primary'}>Last Game:</strong> {lastGame?.name || 'None'}</span>
                    <span className={`text-xs ${hasBgImage ? '[color:var(--t-color-l)] [text-shadow:var(--t-shadow-l)] [-webkit-text-stroke:var(--t-stroke-l)] [paint-order:var(--t-paint-l,normal)] dark:[color:var(--t-color)] dark:[-webkit-text-stroke:var(--t-stroke)] dark:[text-shadow:var(--t-shadow)] dark:[paint-order:var(--t-paint,normal)] [letter-spacing:var(--t-track-l,normal)] dark:[letter-spacing:var(--t-track,normal)]' : tinted ? '[color:var(--group-ink-muted-l,var(--t-color-l))] dark:[color:var(--t-color)] dark:[text-shadow:var(--t-shadow)] dark:[-webkit-text-stroke:var(--t-stroke)]' : 'text-content-muted'}`}>
                      {formatDate(lastEvent?.start_date || lastEvent?.createdAt, timezone)}
                    </span>
                  </div>
                </div>

                  {/* Action Buttons */}
                  <div className="flex gap-2 mt-3 relative z-2">
                    {/* Phase 69 CONTEXT D-INV-03: any active member can invite
                        (FriendInvitePanel exposes QR + link to all roles); only
                        the Reset invite link button inside FriendInvitePanel is
                        admin-only (D-INV-02). The settings cog below stays
                        admin-gated via `canEdit`. AMENDED Phase 88.6.1-54 (plan 27,
                        R14 / W015): that FriendInvitePanel reset was never rendered (no
                        mount passed the flag) and plan 88.6.1-27 deleted it; the
                        invite-link reset lives in Manage Members. */}
                    {userRole && userRole !== 'pending' && (
                      /* DECISION Phase 87.8 (D-13/D-14/AF-2): SPEC R4 re-census — per-card primary CTA on the walked home surface. Per-CTA `min-h-11` (44px) chosen OVER a global `.btn` floor (rejected, AF-2); 44px OVER Material's 48dp (declined, D-14). Global `.btn` sizing is Phase 88's (DEF-1). No `min-w-11`: `flex-1` full-row width.  ——— AMENDED Phase 88-28 (D-36), original reasoning above KEPT AS HISTORY: the global-floor question this marker parks with Phase 88 (DEF-1) IS NOW ANSWERED, and the answer is a SPLIT, not a yes or a no. TAKEN: a PHONE-ONLY floor — unlayered `.btn { min-height: 2.75rem }` inside `@media (width < 48rem)` in globals.css, with an unlayered `.btn-compact` opt-out authored AFTER it (so it wins) and applied to the two `w-8 h-8` steppers in `BrowseMoreModal.js`. That opt-out is precisely what the "would distort ~15 compact/icon sites" objection above bought: the objection was correct, and it shaped the fix rather than blocking it. STILL REJECTED: the ALL-VIEWPORT floor, for that same reason. CONSEQUENCE, and the reason this line must not be tidied away: desktop `.btn` still renders ~37px and will until the Button-primitive migration reaches it (residual census, plan 88-31). So this per-CTA `min-h-11` is NOT made redundant by the global rule — below `md` the two agree, at `md`+ this is the ONLY thing holding the CTA at 44px. Deleting it because "there is a floor now" would silently shrink this control on desktop. That is a decision, not a cleanup.  ——— AMENDED Phase 88.6 (D-09), original reasoning above KEPT AS HISTORY: the desktop half is now ANSWERED, and again by a split. TAKEN: `min-h-11` on the `Button` primitive's cva base (`src/components/ui/Button.tsx`), which reaches every viewport width. STILL REJECTED: the ALL-VIEWPORT floor on the `.btn` CLASS — `globals.css`'s `@media (width < 48rem)` rule is unwidened (src/app/globals.css ("or promoting the floor to all"), reasoning at src/app/globals.css ("DECISION Phase 88-01 (D-36, UI-SPEC")), because square-by-design controls wear `.btn` and a class-level floor would deform them. That is why both halves of this marker are still literally true: the rejection is about a rule on the CLASS; the new floor is on the PRIMITIVE, which only opted-in elements get. CONSEQUENCE: this per-CTA `min-h-11` becomes redundant ONLY once this element is a `<Button>`. Until this file's own migration sweep lands, deleting it still shrinks this control on desktop. When the sweep does land, dropping it is correct and is part of that commit — not a separate cleanup, and not something to do from here. ——— AMENDED Phase 88.9-52 (R4 C2, owner 2026-11-18), everything above KEPT AS HISTORY: the `.btn-compact` opt-out this marker names is RETIRED (src/app/globals.css ("the stepper opt-out is RETIRED")). Its only two wearers, the BrowseMoreModal player-count steppers, are 44x44 squares now, chosen OVER keeping them at 32x32 (REJECTED: two small targets 4px apart; this marker family only ever weighed a 32x44 lozenge, never a 44 square). NOTHING about THIS control changes: the phone floor on `.btn` stands, the all-viewport floor on the `.btn` class stays rejected as recorded (its "would distort compact sites" reason no longer has a subject, and re-asking it is a decision nobody has made), and this control keeps the height it had. */
                      <Button
                        variant="primary"
                        className={
                          tinted
                            ? 'flex-1 shadow-theme-md enabled-hover:shadow-theme-lg'
                            : 'flex-1 shadow-theme-md enabled-hover:shadow-theme-lg'
                        }
                        onClick={(e) => {
                          e.stopPropagation();
                          if (onGroupSelect) {
                            onGroupSelect(group);
                          }
                        }}
                        aria-label={inviteMemberLabel(group.name)}
                      >
                        Invite Member
                      </Button>
                    )}
                    {canEdit && (
                      /* DECISION Phase 88.3-16 (owner ruling 2, research-checked 2026-08-27):
                         the cog takes plan 14's secondary-control recipe as plain utilities —
                         `bg-btn-secondary dark:bg-surface-elevated` (warm-200 fill in light
                         [AMENDED 88.3-18: the token now resolves to **warm-100** — see the AMENDED
                         block below]; dark restored byte-identical to what shipped)
                         plus `border border-line-control`
                         (warm-300). Req 12 test 7 named this control: in light it was #ffffff on a
                         white card with no edge at all.

                         IT TAKES A BORDER WHILE MANAGE MEMBERS TAKES A RING, and that difference is
                         deliberate rather than drift: this element does NOT carry `.btn`, so the
                         unlayered `.btn { border: none }` reset never reaches it and an ordinary
                         border utility works; `groupHomePage/page.js`'s Manage Members IS a `.btn`
                         and can only get an edge through `box-shadow`. Both resolve to the SAME
                         `--color-border-control` token, so the two render identically despite the
                         different mechanism. No `dark:border-0` is needed or wanted —
                         `--color-border-control` is declared `transparent` in the `.dark` block
                         (`globals.css`), so the border self-cancels there. D-35 requires the colour
                         in the same class string as the width, which `border border-line-control`
                         satisfies.

                         THIS ELEMENT SITS ON TWO GROUNDS, and the earlier "it is white on white"
                         reading was only half true. Its parent is the group card above, whose
                         className is `tinted ? 'bg-[var(--group-ground-light)] …' : 'bg-surface-card
                         …'` — so for every COLOURED group the cog's light ground is the tint. Both
                         measured 2026-08-27 with `src/lib/wcag.ts`:
                           - on the WHITE (uncoloured) card: fill warm-200 vs #ffffff = 1.306, ring
                             warm-300 vs the fill = 1.222, ring vs the white card = 1.595;
                           - on the eight t = 0.70 tints: fill 1.395 (Forest) - 1.477 (Wine), ring
                             1.141-1.209. SEVEN of the eight fill pairings land ABOVE the 1.40 fill
                             band top (only Forest, 1.395, is inside it). That is DISCLOSURE, not a
                             failure: the band bounds a fill against its ground for legibility and
                             more separation is not a defect. Nothing landed below the 1.05 floor, so
                             the reserved `bg-white/80` wash substitution was not triggered.

                         THE DIRECTION OF TRAVEL, stated because it is the uncomfortable half:
                         today's white cog reads ~1.82-1.93 against the tint; the warm-200 fill reads
                         ~1.39-1.48. So on a COLOURED card this change LOWERS the cog's separation
                         from its ground (~1.88 -> ~1.44) while RAISING it on the white card the
                         owner's complaint was actually about, and on the tint the border is an inner
                         edge rather than a boundary. That trade is the point of one recipe.

                         ——— AMENDED Phase 88.3-18 (owner ruling 1c + the cog ruling, 2026-08-28),
                         everything above KEPT AS HISTORY ———

                         THE COG GOT NO DEDICATED CHANGE, BUT IT DID MOVE — and that difference is
                         recorded rather than blurred. It wears `bg-btn-secondary`, and ruling 1c
                         moved `--color-btn-secondary-bg` warm-200 -> **warm-100** (the page vacated
                         warm-100; see the `.btn-secondary` marker in `globals.css` for why that is
                         not a reverted fix). So the cog's fill followed the shared token.
                         HUMAN-UAT test 4 recorded "we will leave the cog as is for now"; **owner
                         ruling 2026-08-28 is option A, "A, keep" — the cog rides the shared
                         token.** REJECTED: pinning the cog to its own private frozen token, which
                         would fork ONE recipe into two for a single control with no owner ruling
                         behind it. So "as is" means "not singled out", NOT "did not move".

                         AMENDED FIGURES, all re-derived 2026-08-28 with `src/lib/wcag.ts`:
                           - on the WHITE (uncoloured) card: fill warm-100 vs #ffffff = **1.1330**
                             (was 1.306), ring warm-300 vs the fill = **1.4081** (was 1.222). Ring
                             vs the white card = 1.595 is **UNCHANGED** — the card did not move, so
                             that one figure above is still live rather than restated.
                           - on the eight t = 0.70 tints: fill **1.6073 (Forest) - 1.7019 (Wine)**
                             (was 1.395-1.477); ring vs the tints **1.141-1.209, UNCHANGED** (the
                             ring token held at warm-300). **ALL EIGHT** fill pairings now land
                             ABOVE the 1.40 band top, where seven of eight already did. Still
                             DISCLOSURE, not a failure, for the reason stated above: the band bounds
                             a fill against its ground for legibility, and more separation is not a
                             defect. Nothing approaches the 1.05 floor, so the reserved
                             `bg-white/80` wash substitution is STILL not triggered — re-tested at
                             warm-100.

                         AMENDED DIRECTION OF TRAVEL, and it INVERTS on one ground: the warm-100
                         fill reads ~1.61-1.70 against the tints, so on a COLOURED card this now
                         RAISES the cog's separation relative to plan 16 (~1.88 -> ~1.65 against
                         the original white cog, rather than ~1.88 -> ~1.44). On the WHITE card the
                         direction FLIPS the other way — 1.306 -> **1.1330**, LESS separation, not
                         more — which is the opposite of what the paragraph above claimed for
                         warm-200. That asymmetry (flatter on white, stronger on every colour) is
                         the entire content of the owner's final-re-check line item for this
                         control.

                         NOT A GATE A ROW, DELIBERATELY. These eight tint figures live HERE and in
                         plan 18's ledger F only. `tokenContrast.test.ts` has no cog-vs-tint
                         assertion and gains none, so the Gate A row count is unchanged. If a future
                         phase decides these pairings deserve mechanical protection, adding that row
                         must also update this marker, plan 18's truths block, ROADMAP:1074/:1136
                         and the plan's task 3(g) template in the SAME commit.

                         REJECTED:
                           - FORKING THE COG'S OWN className on `tinted` (keep `bg-surface-elevated`
                             when tinted, take `bg-btn-secondary` only in the null branch). It is
                             legal here — the cog is not part of the card's exclusion ternary that
                             Gate B test 3 pins — but it makes ONE control render two different
                             recipes on one screen, and there is no owner ruling for that.
                           - the `bg-white/80` WASH Manage Members takes. Held in reserve by the
                             STOP rule above; not needed, because no tinted pairing fell below 1.05.
                           - a >= 3:1 neutral border (`border-line-strong` / warm-500) — 0 of 13
                             shipped systems do it; see the survey.

                         TARGET SIZE — disclosed, deliberately NOT fixed here (owner ruling
                         2026-08-27). `px-3 py-1 text-sm` around a single emoji glyph is ~28px tall
                         on a phone, under the project's 44x44 floor (CLAUDE.md, Phone-Forward
                         Design). It is not a `.btn`, so D-36's phone-only `.btn { min-height:
                         2.75rem }` does not reach it, and the 87.8 D-13/D-14 markers in this file
                         cover the two `btn btn-primary` CTAs, not this. The recorded fix is the
                         per-CTA `min-h-11` pattern (D-13); adding it here reflows the card header,
                         which is a layout change nobody has looked at on a phone. PHASE 88.6 owns
                         it under the `Button` migration (entry in `.planning/deferred/phase-88.6.md`).

                         AMENDED Phase 88.6-40 (W40) — THE PARAGRAPH ABOVE IS KEPT AS HISTORY, AND
                         TWO OF ITS CLAIMS ARE SUPERSEDED RATHER THAN REPEATED.

                         (a) OWNERSHIP DISCHARGED. `min-h-11 min-w-11` is now declared on this
                         button's existing `className` — a PLAIN-UTILITY addition under the D-13
                         per-control pattern, deliberately NOT the `Button` migration the sentence
                         above anticipated. `groupColourRendering.test.ts` anchors its cog pins on
                         `aria-label="Customize group"` and on the `className` expression
                         immediately preceding it (`bg-btn-secondary`, `dark:bg-surface-elevated`,
                         `border border-line-control`, plus a no-unprefixed-`bg-surface-elevated`
                         rule); a migration or a restructure would red those, a utility addition
                         does not. If one of them ever reds, the ELEMENT is wrong, never the
                         assertion. Phase 88.9's emoji-to-SVG gear item is a DIFFERENT and LATER
                         decision on this same control and is deliberately NOT folded in — this
                         class addition is one 88.9 can carry over unchanged.

                         (b) THE GEOMETRY CLAIM ABOVE IS WRONG AND IS CORRECTED, NOT PROPAGATED.
                         "~28px tall … adding it here reflows the card header" was true of the
                         control's INTRINSIC box and of nothing else. Re-derived at this commit:
                         this button is not in the card HEADER at all — it is a stretch child of
                         the Action Buttons row (`flex gap-2 mt-3 relative z-2`, no `items-*`)
                         whose sibling CTA is a `<Button>`, and the primitive's cva base carries
                         `min-h-11` at EVERY viewport width (88.6 D-09), under a gate
                         (`userRole && userRole !== 'pending'`) that strictly contains this
                         button's own `canEdit` gate. So the row already lays this control out
                         44px TALL, at every width — the real deficit is WIDTH (~40px: a `text-sm`
                         glyph plus `px-3`), which is what `min-w-11` closes. The only layout
                         delta from this addition is a few px of row width absorbed by the
                         `flex-1` sibling; there is no header reflow to look at.

                         `min-h-11` IS STILL DECLARED, and not as decoration: it is what makes the
                         44px height a PROPERTY OF THIS CONTROL rather than a side effect of a
                         sibling's presence. Both are optional in the row — this one on `canEdit`,
                         the CTA on a role gate — so a card rendering the cog without the CTA
                         would otherwise fall back to the intrinsic ~28px. (A note for whoever
                         reads this next: a plan-era claim that `Button`'s `size: default` variant
                         declares no min-height is STALE — the floor moved to the cva BASE in
                         88.6 D-09. It is the base, not the size variant, that holds the sibling
                         at 44px.)

                         AMENDED Phase 88.6.1-54 (D-19, D-52), everything above KEPT AS HISTORY:
                         the anchor named in (a) moved WITH the label, by decision. The gear's
                         name is now computed per card (copy row H1) and carried by its `title`
                         alone (D-52: the owner kept the hover tooltip; no `aria-label`), so
                         `groupColourRendering.test.ts` test 19 and `controlSizeFloor.test.tsx`'s
                         `homeCardCog` subject both anchor on the opening-tag text
                         `title={customizeGroupLabel(group.name)}`. Both were re-anchored in the
                         same commit as the label change, with no assertion weakened. The glyph
                         sits in an `aria-hidden` span so the title is the name; unwrapping it
                         makes the emoji the gear's name, and any later glyph (88.9's SVG item)
                         must stay hidden the same way. The rule that a red class pin means the
                         ELEMENT is wrong, never the assertion, still stands. Renaming
                         `customizeGroupLabel` or its argument, or moving the name back to an
                         `aria-label`, reds both scans, and that is intended.

                         Any of this is a decision, not a cleanup.

                         AMENDED Phase 88.9-31 (owner pick F5b, 88.9-PICKS-B5.json): the glyph is the
                         lucide Settings SVG, aria-hidden as required above, chosen OVER the emoji (it
                         renders per-platform and is not stroke-controllable); the title stays the name.

                         AMENDED Phase 88.9-58 (X60 Sb + De3): fill now #e3dad1 (1.3802 on the card); edge
                         warm-400 (1.6734 on the fill, 2.3096 on the card).
                         The edge class is the secondary button's own (the line-btn-secondary border
                         utility), no longer the shared control edge named in the paragraphs above:
                         this control wears the secondary fill, so it takes the secondary edge. Dark is
                         unchanged (that token is transparent there, like the shared one).
                         ON A COLOURED CARD, measured 2026-11-15 with `src/lib/wcag.ts` against the
                         eight preset light grounds the card paints today: the new fill reads
                         **1.0191-1.0287** (warm-100 read 1.1842-1.1954), UNDER the 1.05 fill floor
                         this marker names, on all eight. The fill is about as light as the tint and
                         differs from it in hue only. The edge carries the boundary there: warm-400
                         reads **1.7053-1.7214** on the tints (the shared warm-300 edge read
                         1.1780-1.1891). The reserved white-wash substitution above was NOT taken here,
                         on purpose: plan 88.9-59 (owner fix X8) repaints this gear's fill in both arms
                         before this branch merges, and swapping the fill twice in two plans would be a
                         look change with no ruling. If 88.9-59 does not land, this figure is an open
                         look finding for the owner, not a settled state.

                         DECISION Phase 88.9-59 (X8, owner pick G2): own token pair, white icon, the fill as
                         its edge; AMENDS the 88.3-18 private-token rejection (an owner ruling now stands
                         behind the gear's own token) and, for this ruling only, the 88.6-40 pin rule (the
                         class pins moved with the pick, in the same plan). Chosen OVER the secondary recipe
                         (a cream control beside Invite) and OVER G3. Ring and halos unchanged (computed
                         numbers: ring 7.7948 on the white card and 5.7553-5.8098 on the eight light halos;
                         8.2958 on the dark card and 6.7656-9.2279 on the eight dark halos). Glyph, hidden
                         wrapper, title stay (F5b, D-52). The group-page gear is not ruled and stays
                         neutral. Going back is a decision, not a cleanup.
                         AMENDED Phase 89.6-17 (O-9b): ruled B on 2026-11-22; the group-page gear now wears this pair (src/app/groupHomePage/page.js ("size={20} followText")).
                         THE 88.9-58 SENTENCE ABOVE IS CLOSED: 88.9-59 landed. The repainted fill, measured
                         2026-11-15 with `src/lib/wcag.ts` on every ground the card paints: **7.7948** on
                         the white card and **5.7553-5.8098** on the eight preset light grounds; in dark
                         **1.7767** on the card and **1.4490 (green) - 1.9763 (rose)** on the eight preset
                         dark grounds. All eighteen clear the 1.05 fill floor this marker names, so the
                         reserved white-wash substitution stays untaken and is no longer owed. The edge is
                         the fill itself: the border is transparent, kept only so the box stays 46 x 44, and
                         the fill paints under it. Hover: 1.4467 against rest in light (darker), 1.2981 in
                         dark (lighter). These grounds are measured here, not pinned (the 88.3-18 NOT A GATE
                         A ROW note above stands); the icon, hover and ring floors are pinned in
                         src/app/tokenContrast.test.ts ("anti-vacuity: (5 pairs + 8 preset halos) x 2 themes").
                         AMENDED Phase 88.9-52 (W4): in DARK the edge is painted in Invite's blue
                         (purple-600, the primary fill key), chosen OVER the fill as its own edge
                         there (a hovered dark card lightens to within 1.45 of the G2 fill and the box
                         nearly vanished) and OVER the strong line (2.79 on the hovered card; the
                         REJECTED list above keeps it out). The edge reads 2.45 on the card, 1.99 on
                         the hovered card and 2.00-2.72 on the eight preset grounds. The G2 fill pair
                         does not move; light keeps the transparent edge.
                         AMENDED Phase 89.6-16 (home-gear): owner pick O-M4 = Fixed+ ('The box stays
                         44px, and the icon inside grows with the text up to 32px'): the 46 x 44 box is
                         held in CSS px at every text size and the icon follows the text, chosen OVER
                         the rem box that doubled at 200% and was cut by its card edge;
                         pixel-identical at normal text. The box is centred on the row (self-center),
                         chosen OVER the row's stretch, which made it as tall as a wrapped Invite Member
                         beside it (46 x 58 at 187 wide, 46 x 116 at 320 / 200%: CI 45619950831). */
                      <button
                        className="inline-flex items-center justify-center self-center min-h-[44px] min-w-[46px] p-0 bg-btn-gear hover:bg-btn-gear-hover text-btn-primary-text border border-transparent dark:border-btn-primary rounded-btn active:opacity-75 text-sm shrink-0 focus:outline-hidden focus-visible:focus-ring"
                        onClick={(e) => {
                          e.stopPropagation();
                          setSettingsGroup(group);
                        }}
                        title={customizeGroupLabel(group.name)}
                      >
                        <Icon name="Settings" size={20} followText />
                      </button>
                    )}
                  </div>
                </div>
              </div>
            );
          })}
          </div>
        )}
      </div>
      
      {settingsGroup && (
        <GroupSettings
          group={settingsGroup}
          user={authUser}
          userRole={userRoles[settingsGroup.id] || (selfUuid && settingsGroup.Users?.find(u => u.id === selfUuid)?.UserGroup?.role)}
          onClose={() => setSettingsGroup(null)}
          onUpdate={() => {
            fetchGroups();
            setSettingsGroup(null);
            // Notify parent to refresh calendar
            if (onGroupSettingsUpdated) {
              onGroupSettingsUpdated();
            }
          }}
          onGroupDeleted={() => {
            fetchGroups();
            setSettingsGroup(null);
            // Notify parent to refresh calendar
            if (onGroupSettingsUpdated) {
              onGroupSettingsUpdated();
            }
          }}
          // DECISION Phase 88.2 AF-6: navigate to the group's home page, chosen
          // OVER mounting a second ManageMembers instance here (that modal is
          // imported in exactly one place — duplicating 650 lines and its member
          // refetch lifecycle onto a surface this phase does not otherwise touch),
          // and OVER leaving the prop absent, which renders BOTH transfer
          // affordances in GroupSettings permanently greyed out and leaves
          // SPEC-REQ-5's route-to-transfer unmet on the home page. Cost, weighed
          // and accepted: one extra tap — the owner lands on the group page and
          // opens Manage Members there instead of going straight into the modal.
          // This also revives the pre-existing "Open Manage Members to transfer"
          // button, dead on this surface since it shipped for the same reason.
          onOpenManageMembers={() => {
            // Read the id BEFORE clearing the state — the setter and the push are
            // in the same handler, and reading settingsGroup.id after it is the
            // kind of thing that survives review and breaks on a refactor.
            const id = settingsGroup.id;
            setSettingsGroup(null);
            router.push(`/groupHomePage?id=${id}`);
          }}
        />
      )}
    </div>
  );
};

export default GroupList;