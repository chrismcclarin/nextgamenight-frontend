'use client';
import { useState, useEffect, useCallback, useRef } from 'react';
import { useSearchParams, useRouter } from 'next/navigation';
import Link from 'next/link';
import { useUser as Auth } from '@auth0/nextjs-auth0/client';
import CreateEvent from '../components/createEvent';
import ManageMembers from '../components/ManageMembers';
import { listsAPI, groupsAPI, eventsAPI, API_BASE_URL } from '../../lib/api';
import GroupGamesList from '../components/GroupGamesList';
import { safeBgImageStyle } from '../../lib/safeBgImageStyle';
import { useBgImageFailed } from '../../lib/hooks/useBgImageFailed';
import { revealTabInStrip, useScrollEdges } from '../../lib/hooks/useScrollEdges';
import {
    getTextStyle,
    getSubtitleStyle,
    groupInkVars,
    resolveGroupGround,
    storedGroupColour,
    isDarkBackground,
    themedTextStyleVars,
} from '../../lib/colorUtils';
import { cn } from '../../lib/cn';
import SafeImage from '../components/SafeImage';
import EventCalendar from '../components/EventCalendar';
import { CalendarLoadingCard } from '../components/CalendarLoadingCard';
import PendingMemberBanner from '../components/PendingMemberBanner';
import GroupLibrary from '../components/GroupLibrary';
import { Icon } from '../../components/ui/Icon';
import GroupSettings from '../components/GroupSettings';
import { useSelfIdentity } from '../../lib/hooks/useSelfIdentity';
import { selfIdentityErrorSource } from '../../lib/hooks/selfIdentityErrorSource';
import { useFetchErrorState } from '../../components/ui/useFetchErrorState';
import { FetchErrorBanner, RefreshFailedNotice, RetainedContentFocusGuard, useRetainedContent } from '../../components/ui/FetchErrorBanner';
import { Button } from '../../components/ui/Button';
import { Heading } from '../../components/ui/Heading';
import { logger, errCtx } from '../../lib/logger';
import { useSignInRedirect } from '../../lib/hooks/useSignInRedirect';
import { ErrorFallback } from '../../components/ui/ErrorFallback';
import { CentredPageFrame } from '../../components/ui/CentredPageFrame';
import { StatusRegion } from '../../components/ui/StatusRegion';

// The resolved outcome of one games load: the shape plan 88.6.1-21's banner reads
// (`classifyRetryResult`) to announce a failed retry, and the shape plan 88.6.1-71 reuses for the
// page's members and events fetches (88.6.1-70 contract C4). A skipped or superseded run resolves
// nothing (unknown, never announced).
const LOAD_OK = Object.freeze({ isError: false });
const LOAD_FAILED = Object.freeze({ isError: true });

// Copy rows G7 / G8, ratified by the owner on 2026-10-05 (revision lap 3, recorded as D-47): one
// constant per string, so a copy scan finds each byte for byte. CALENDAR_TITLE is the calendar's
// existing title, hoisted so the calendar and the events failure arm's heading cannot drift apart.
// AMENDED Phase 88.9-49 (owner ruling BANNER-01 short, register 51.13, 2026-11-07): each constant holds the thing and FetchErrorBanner composes the title, chosen OVER one whole-title constant per string; the copy rows pin the noun plus the thing attribute.
const GROUP_LOAD_FAILED_THING = 'this group';
// DECISION Phase 88.9-52 (R3, owner 2026-11-16: we have to remember to update the hidden headings if we modify the title): the page's name is ONE constant, read by the screen-reader-only heading on the banner-only screens (the frame's srHeading; marker at src/components/ui/CentredPageFrame.tsx ("DECISION Phase 88.9-52 (A-04 / A-38)")) and by the word the visible level-1 title and the breadcrumb crumb show when the group's own name has not arrived (with a name, both show the name), chosen OVER the same word typed at each site, which drifts silently. Renaming the page is one edit here.
const GROUP_PAGE_NAME = 'Group';
const GROUP_EVENTS_LOAD_FAILED_THING = "this group's events";
const CALENDAR_TITLE = "Calendar";
// Copy row P78c (close ruling P-78, owner 2026-10-17): the members notice's spoken section name — the member list has no heading of its own.
const MEMBERS_SECTION_NAME = 'Members';

// A groups home page
function GroupHomePage(){
    const { user, error: authError, isLoading: authLoading } = Auth();
    const router = useRouter();
    // X6 (88.9-60): the shared picture-load probe. Called here, above every early return (a hook
    // cannot follow one); the header asks it where the validated style is computed, far below.
    const bgImageFailed = useBgImageFailed();
    // Phase 87.3-05 (PR-B): resolve the caller's own Users.id UUID via the
    // shared identity primitive. The membership/removal gate keys on the nested
    // member.id (UUID) vs selfUuid. CRITICAL: selfUuid resolves ASYNC, so the
    // removal redirect must NOT run until identity resolves — an unresolved
    // selfUuid makes the find miss and would bounce an active member off their
    // own group. Identity-unresolved is a LOADING state, never "removed".
    const { selfUuid, query: selfIdentityQuery } = useSelfIdentity();
    // AC-29 (88.6.1-63): an identity failure counts only with no row held; an access answer over a held row is told by this view's own data requests instead, deliberately; the rule and its reasons live in selfIdentityErrorSource.ts.
    // AMENDED Phase 88.9-52 (P1, owner 2026-11-17): the rule's source is read as three plain values and joins the page-load state below (this file ("DECISION Phase 88.9-52 (P1, owner 2026-11-17: Banner)")); the page keeps no error state of its own for the identity read, because the small notice that state fed is gone from this page.
    const {
        isError: selfIdentityFailed,
        error: selfIdentityFailure,
        refetch: refetchSelfIdentity,
    } = selfIdentityErrorSource(selfIdentityQuery, selfUuid);
    const [Group, setGroup] = useState(null);
    const [UserList, setUserList] = useState(null);
    const [gamesList, setGamesList] = useState([]);
    const [gamesError, setGamesError] = useState(null);
    // Req 9 (88.6.1-55): the number of the newest games request, and the group id whose FIRST
    // games request has settled. See the marker on getGamesForGroup.
    const gamesRunRef = useRef(0);
    const gamesSettledForRef = useRef(null);
    // 88.6.1-56: the newest games run's pending outcome promise (the retry joins it), the group id
    // whose games last LOADED (C3), and the games section's one focus target (C12). See the
    // marker on gamesRetained.
    const gamesInFlightRef = useRef(null);
    const [gamesLoadedFor, setGamesLoadedFor] = useState(null);
    const gamesFocusRef = useRef(null);
    const [eventModal, setEventModal] = useState(false);
    const [memberModal, setMemberModal] = useState(false);
    const [showGroupSettings, setShowGroupSettings] = useState(false);
    const [loading, setLoading] = useState(true);
    const [userRole, setUserRole] = useState(null);
    const [activeTab, setActiveTab] = useState('home');
    // The tab strip's scroll box and which of its ends hide a tab (89.6-17, tab-strip; the hook is
    // plan 89.6-21's, shared with the Friends strip). Two primitive flags: a scroll that flips
    // neither does not re-render this page.
    const tabStripRef = useRef(null);
    const overviewTabRef = useRef(null);
    const libraryTabRef = useRef(null);
    const stripEdges = useScrollEdges(tabStripRef);
    // A pressed tab partly outside the strip is brought fully into view (nearest both ways, so a tab
    // already in view moves nothing), guarded as the Friends strip's pressed-tab scroll is.
    const pressTab = (key, ref) => {
        setActiveTab(key);
        const pressed = ref.current;
        if (pressed && typeof pressed.scrollIntoView === 'function') {
            pressed.scrollIntoView({ block: 'nearest', inline: 'nearest' });
        }
    };
    const focusTab = (e) => {
        if (tabStripRef.current) revealTabInStrip(tabStripRef.current, e.currentTarget);
    };
    // Phase 69-04 paint gate: blocks page render until the membership check
    // resolves. Without this, getGroup()/games/events fetches race the
    // membership lookup and the page paints with partial data before the
    // redirect fires for removed users.
    // AMENDED 2026-10-19 (88.6.1 code review A-57): stored as the group id the check passed FOR
    // (`membershipChecked` is derived below `Router`), so a same-mount switch to another group
    // re-closes the gate instead of painting the new group with the old group's member data.
    const [membershipCheckedFor, setMembershipCheckedFor] = useState(null);

    // Calendar state
    const [groupEvents, setGroupEvents] = useState([]);
    // 88.6.1-71 (Req 9): the members and events loads are tracked like the games load. Each slot
    // keeps its error until its newest run succeeds, the group id its newest success loaded for
    // (88.6.1-70 contract C3 — never a row count), a run counter (newest wins) and the pending
    // run a retry joins (review r2 #81).
    // AMENDED 2026-10-19 (88.6.1 code review A-57): each error is stored with the group id it was
    // read FOR, `{ groupId, failure }` — groupPlanning's `roleRecord` shape (the field is `failure`, not
    // `error`, so `errorEnvelopeReads.test.ts` does not count this internal record as an envelope read) — and read through the
    // derivations below `Router`, so an error and its slot's `retained` value change together on a
    // same-mount group switch (history back/forward): group A's failure can never show as group
    // B's banner. Each setter takes the run's own group id.
    const [membersErrorRecord, setMembersErrorRecord] = useState(null);
    const [eventsErrorRecord, setEventsErrorRecord] = useState(null);
    const [membersLoadedFor, setMembersLoadedFor] = useState(null);
    const [eventsLoadedFor, setEventsLoadedFor] = useState(null);
    const membersRunRef = useRef(0);
    const eventsRunRef = useRef(0);
    const membersInFlightRef = useRef(null);
    const eventsInFlightRef = useRef(null);
    // 88.6.1-89 (close ruling P-79): the group record's own load, tracked in the members load's
    // shape — its error, the group id its newest success loaded for (C3), a run counter and the
    // pending run a retry joins. See the marker on getGroup.
    const [groupErrorRecord, setGroupErrorRecord] = useState(null);
    const [groupLoadedFor, setGroupLoadedFor] = useState(null);
    const groupRunRef = useRef(0);
    const groupInFlightRef = useRef(null);
    // The calendar section's heading: plan 88.6.1-73's `headingRef` on the calendar, and the events
    // failure arm's own heading, so it always names the section heading on screen.
    const calendarHeadingRef = useRef(null);
    const [calendarPrefillDate, setCalendarPrefillDate] = useState(null);
    // CAL-05: track the visual entry mode for the create-event modal.
    // 'day' is set when the user taps an empty day cell or the modal's
    // "+ New event on this day" button — the EventScheduler then opens
    // in its DAY view focused on the tapped date. (Until plan 88.1-16 that day view was
    // react-big-calendar's; the rebuilt scheduler's week and day arms are the same code
    // path parameterized by `days` (7 vs 1) — SPEC Req 2 — so 'day view' is now a prop
    // value on one component, not a second library view.)
    // The "Create Event" header button leaves this at 'week'.
    const [calendarEntryMode, setCalendarEntryMode] = useState('week');
    // Defensive cache-bust key — bumped after a fresh fetch so EventCalendar
    // re-renders even if React batches/dedupes the state update by accident.
    // Mirrors the pattern already used in UserHomePage.
    const [eventsRefreshKey, setEventsRefreshKey] = useState(0);

    const searchParams = useSearchParams();
    const Router = searchParams.get('id');
    // A-57: the per-group reads of the records above — null when the record is another group's.
    const errorFor = (record) => (record && record.groupId === Router ? record.failure : null);
    const membersError = errorFor(membersErrorRecord);
    const eventsError = errorFor(eventsErrorRecord);
    const groupError = errorFor(groupErrorRecord);
    const membershipChecked = membershipCheckedFor !== null && membershipCheckedFor === Router;
    const prefillDate = searchParams.get('date');
    const prefillTime = searchParams.get('time');
    const shouldCreateEvent = searchParams.get('create_event') === 'true';

    // GROUP-05 (Plan 69-04): detect "user is no longer a member" signals and
    // redirect to the home banner consumer at `/?removedFrom=<name>`.
    // AMENDED 2026-10-19 (88.6.1 code review CR-4 / A-69, owner ratified): the param now carries
    // the group's ID (`/?removedFrom=<groupId>`), never its name — the home page reads it as
    // presence only and shows a fixed sentence, so no free text travels in the URL.
    //
    // apiFetch (src/lib/api.js) throws Error(message) only — there's no
    // exposed `.status`, so we match on common 403/404/membership phrases.
    // Defensive: also accepts a `.status` field if a future helper exposes it.
    const isRemovedFromGroupError = (error) => {
        const status = error?.status || error?.response?.status;
        if (status === 403 || status === 404) return true;
        // CONTROL FLOW, not a user-facing read, and rostered as such in
        // `fetchErrorTreatment.test.ts`'s `CONTROL_FLOW_ALLOWED` (its `app/groupHomePage/page.js` entry), whose `why` reads:
        // "isRemovedFromGroupError — routes a removal 403 to a redirect. Never displayed."
        // This line is DELIBERATELY byte-unchanged. A later R1 sweep that "completes" the work by
        // routing it through `getFetchErrorMessage` would turn a deliberate control-flow read into
        // a false offender and break the removed-member redirect. Comment sits ABOVE the line
        // because both that allow-list check and the suite's anti-vacuity companion match with
        // `includes` on the stripped line.
        const msg = (error?.message || '').toLowerCase();
        return (
            msg.includes('not a member') ||
            msg.includes('forbidden') ||
            msg.includes('access denied') ||
            msg.includes('403') ||
            msg.includes('404') ||
            msg.includes('group not found')
        );
    };

    const redirectToHomeAsRemoved = () => {
        // `removed` only if no id is in hand (the page cannot load without `?id=`, so this is a
        // belt for a future caller, not a live path).
        router.push(`/?removedFrom=${encodeURIComponent(Router || 'removed')}`);
    };

    /* DECISION Phase 88.6.1-89 (close ruling P-79, owner 2026-10-17 "reuse"): CHOSEN — the group
       record's load is TRACKED in the members load's shape (its rules and reasons are the DECISION
       block above `getGroupMembers`: newest wins, the error kept until the newest run succeeds,
       each run resolving LOAD_OK / LOAD_FAILED, a retry joining the pending run, LOG FIRST, the
       removal redirect taken by the newest run only), and ONE page-load banner for a failing
       members load or group load, members first, whose Try again re-runs every failing load —
       instead of the silent catch that shipped, which left the page to open under the fallback
       header 'Group' with no word that anything had failed.
       The thrown error is stored as is (C10: wrapping an ApiError turns a 401 into `unknown`).
       ORDER, load-bearing: this run's promise is published BEFORE the first await. One tab return
       reaches retryGroup TWICE in one dispatch (the group's own error state and the page-load
       state each add a visibilitychange listener while erroring, and each calls its refetch
       synchronously), and only a ref already set when the first call suspends lets the second
       join it, so one tab return sends one group request. Moving the assignment below the await
       is a regression, not a tidy-up.
       REJECTED: (a) a second G7 gate for the group record — two banners can swap under a focused
       Try again, and an outage that failed both loads would need two presses; (b) treating any
       failure as a removal — the members block's REJECTED (c), unchanged; (c) an RF1 notice for a
       failed group refresh over a kept header — no ratified words name the header (D-51's list
       names the group page's members and events only), so a non-access failure of a refresh
       after a settings save keeps the header and stays silent, as today — ROUTED to Phase 92
       (`.planning/deferred/phase-92.md`, entry `A failed (non-access) group REFRESH after a
       settings save`), where this page is rewritten; (d) a page-local Promise.race deadline for
       one of three loads — a second timeout mechanism beside the one Phase 93 adds app-wide.
       STATED LIMIT, OWNED BY PHASE 93 (review r2 M1): the first paint now waits on the group load
       as it already waits on the members load, and `lib/api.ts` has no deadline (its comment
       whose sentence reads `NOTHING in this module had one, apiFetch included`), so a request
       that never settles holds the group loading line with no banner and no retry — the same
       exposure the members gate has today. The app-wide deadline is an
       OWNED RESIDUAL of Phase 93
       (`.planning/deferred/phase-93.md`, the apiFetch-timeout entry that api.ts comment names),
       where the group load has been added to that entry.
       The group focus guard is the THIRD child of every top-level fragment so the members guard
       stays the second (the C12 marker's position rule; RetainedContentFocusGuard's Position rule
       in FetchErrorBanner.tsx names this shape).
       Changing this is a decision, not a cleanup. */
    const getGroup = async () => {
        if (!Router) return undefined;
        const run = ++groupRunRef.current;
        const groupId = Router;
        // JOIN: published BEFORE the first await (the ORDER rule above), until the run settles.
        let outcome;
        let finishRun;
        const thisRun = new Promise((resolve) => {
            finishRun = resolve;
        });
        groupInFlightRef.current = thisRun;
        try {
            // Use groupsAPI.getGroup which automatically includes Authorization header
            const data = await groupsAPI.getGroup(Router);
            if (run !== groupRunRef.current) return undefined;
            setGroup(data);
            setGroupErrorRecord(null);
            setGroupLoadedFor(groupId);
            outcome = LOAD_OK;
            return outcome;
        } catch (error) {
            if (run === groupRunRef.current) {
                if (isRemovedFromGroupError(error)) {
                    redirectToHomeAsRemoved();
                    return undefined;
                }
            }
            logger.info('Error fetching group:', errCtx(error));
            if (run !== groupRunRef.current) return undefined;
            setGroupErrorRecord({
                groupId,
                failure: error instanceof Error ? error : new Error("The group request didn't complete."),
            });
            outcome = LOAD_FAILED;
            return outcome;
        } finally {
            finishRun(outcome);
            if (groupInFlightRef.current === thisRun) groupInFlightRef.current = null;
        }
    };

    /* DECISION Phase 88.6.1-71 (Req 9, members load failure — owner ruling 2026-10-05): CHOSEN — a
       members request that fails for any reason but removal, or answers with something that is not
       a list, is TRACKED; on the first load the gate shows the full banner titled from
       GROUP_LOAD_FAILED_THING with Try again, checked BEFORE the group loading line; on a refresh
       the member list is kept (the refresh notice says so).
       REJECTED (a) — emptying the member list and moving on (what shipped): the first load sat on
       the group loading line forever because nothing ever opened the gate, and a failed refresh
       silently erased the member count and the games list's member data.
       REJECTED (b) — the compact notice: its sentence says some personal controls are unavailable,
       which is false here; nothing on the page is.
       REJECTED (c) — treating any failure as a removal: a network blip would bounce an active
       member to the home page; for the newest run the removal redirect stays the FIRST decision in
       both arms, and the redirect call itself is unchanged (an overtaken run never redirects, LOG
       FIRST below).
       ACCESS (plan 88.6.1-70's contract C10): `retained` comes only from `useRetainedContent`, and
       the banner's early return keys on "not retained", not on the paint gate — so an access or
       gone answer the removal redirect does not take (a session that expired, a 410) replaces the
       group's content with the banner even after the page has loaded, and keeps it replaced until
       a load succeeds.
       REJECTED (d) — gating the banner on the paint gate alone: once the page has loaded, the
       notice handed "not retained" shows nothing, and the whole group would stay on screen with no
       failure state.
       Newest wins, the error is cleared only by the newest run's success (so Try again keeps its
       banner, label and focus), and each run resolves LOAD_OK / LOAD_FAILED (plan 88.6.1-70's
       contract C1-C5, C10).
       LOG FIRST (review r2 #80): the catch's existing log line runs BEFORE the superseded return —
       a request that really failed is a real diagnostic even when a newer run has overtaken it,
       the house order (ResponseDashboard's "Logged BEFORE the generation guard on purpose",
       EventCalendar's "Reported REGARDLESS of cancellation"); the removal redirect is taken by the
       newest run only.
       REJECTED (e) — guard before log: every overtaken failure vanishes from the logs, so an
       outage looks smaller than it was.
       JOIN (review r2 #81): Try again and the tab-return re-attempt return the pending run's
       promise instead of starting another (ResponseDashboard's in-flight short-circuit); a direct
       refresh after a write never joins, so a pre-write answer cannot land last.
       REJECTED (f) — a run per tab return: on a phone every app switch would send one more request
       and throw the previous answer away.
       Changing any of these is a decision, not a cleanup. */
    const getGroupMembers = async () => {
        // Gate the membership derive on identity resolution. Until selfUuid is
        // resolved the find below would miss and the redirect-as-removed branch
        // would fire on an active member — so we wait. membershipChecked stays
        // false (page shows "Loading group…"); when selfUuid resolves the effect
        // re-runs (selfUuid is in its deps) and the derive recomputes.
        if (!Router || !user?.sub || !selfUuid) return;
        const run = ++membersRunRef.current;
        const groupId = Router;
        // JOIN: this run's promise is published from its start until it settles, whoever started
        // it, and resolves with the run's own outcome, so a joined retry reads it too (C4).
        let outcome;
        let finishRun;
        const thisRun = new Promise((resolve) => {
            finishRun = resolve;
        });
        membersInFlightRef.current = thisRun;
        try {
            // Use groupsAPI.getGroupMembers which automatically includes Authorization header
            const data = await groupsAPI.getGroupMembers(Router);
            if (run !== membersRunRef.current) return undefined;

            // Ensure data is an array before processing
            if (!Array.isArray(data)) {
                /* DECISION Phase 88.6-21 (AC-2 / T-84-01): this call is RESHAPED, not merely
                   re-channelled. It used to log the rejected member-list payload itself — the
                   response body T-84-01 excludes by name, carrying member PII — and the house
                   logger egresses its ctx to Sentry, so re-channelling it unchanged would have
                   sent that payload out of the browser. A SHAPE DESCRIPTOR goes instead; the
                   payload never does. `logger.warn` is NOT the matching level: it is
                   `Sentry.captureMessage` (`logger.ts`, anchor `Sentry.captureMessage(msg, { level: 'warning'`), an EVENT, and AC-2's amended level
                   (owner 2026-09-13) is `info` — a breadcrumb. Restoring `data` here is one
                   keystroke and is exactly what T-84-01 forbids. */
                logger.info('Group members data is not an array:', {
                    received: data === null ? 'null' : typeof data,
                });
                setMembersErrorRecord({ groupId, failure: new Error("The group members request didn't complete.") });
                outcome = LOAD_FAILED;
                return outcome;
            }

            // GROUP-05: backend's `/groups/:id/users` returns 200 even for
            // non-members (just omits them from the list), so in-list
            // absence is the real removal signal. Redirect BEFORE any
            // setState that would paint the group view, so removed users
            // never see a flash of group content.
            const currentUserMember = data.find(m => m.id === selfUuid);
            if (!currentUserMember || !currentUserMember.UserGroup) {
                redirectToHomeAsRemoved();
                return;
            }

            // Confirmed member — safe to commit member list + role + open
            // the paint gate so the rest of the page renders.
            setUserList(data);
            setUserRole(currentUserMember.UserGroup.role);
            setMembershipCheckedFor(groupId);
            setMembersErrorRecord(null);
            setMembersLoadedFor(groupId);
            outcome = LOAD_OK;
            return outcome;
        } catch (error) {
            if (run === membersRunRef.current) {
                if (isRemovedFromGroupError(error)) {
                    redirectToHomeAsRemoved();
                    return undefined;
                }
            }
            logger.info('Error fetching group members:', errCtx(error));
            if (run !== membersRunRef.current) return undefined;
            setMembersErrorRecord({
                groupId,
                failure: error instanceof Error ? error : new Error("The group members request didn't complete."),
            });
            outcome = LOAD_FAILED;
            return outcome;
        } finally {
            finishRun(outcome);
            if (membersInFlightRef.current === thisRun) membersInFlightRef.current = null;
        }
    };

    /* DECISION Phase 88.6.1-71 (Req 9, events load failure — owner ruling 2026-10-05): CHOSEN — a
       failed events request is TRACKED; on this group's first load the calendar's place shows its
       section heading and the full banner titled from GROUP_EVENTS_LOAD_FAILED_THING, checked BEFORE
       the calendar because a failed request also has zero events — the same heading-plus-banner
       shape as the games section below; on a refresh the events already shown are kept
       (`eventsRetained`, from plan 88.6.1-70's `useRetainedContent` over `eventsLoadedFor`) — an
       events list that loaded EMPTY is kept too (owner ruling Y, 2026-10-05: a list that loaded
       empty is retained content); an access or gone answer is never kept (plan 88.6.1-70's
       contract C10: the banner replaces the calendar until a load succeeds — this fetch has no
       removal arm of its own).
       REJECTED (a) — emptying the events list (what shipped): an empty calendar told the group it
       had no events when the request had failed — the defect `DECISION Phase 88.6-27` closed in
       the calendar's own fetch, still open on this page's.
       REJECTED (b) — a new failure prop on the calendar: it documents its external-events mode as
       parent-owned, and a prop would widen a component two pages mount for a fetch only this page
       owns.
       Focus after a successful Try again goes to the calendar's own heading through `headingRef`
       (plan 88.6.1-73), never the top of the page. Newest wins; error cleared on success; outcome
       resolved; log first and the retry joins a pending run (the members block's two rules and
       reasons, review r2 #80 / #81). A non-member's events request is answered 403 by the
       backend, which the access rule above turns into the banner.
       Changing any of these is a decision, not a cleanup. */
    const fetchGroupEvents = async () => {
        if (!Router || !user?.sub) return;
        const run = ++eventsRunRef.current;
        const groupId = Router;
        // JOIN: published from the run's start until it settles (the members fetch's comment).
        let outcome;
        let finishRun;
        const thisRun = new Promise((resolve) => {
            finishRun = resolve;
        });
        eventsInFlightRef.current = thisRun;
        try {
            const data = await eventsAPI.getGroupEvents(groupId, { includeRsvpSummary: true });
            if (run !== eventsRunRef.current) return undefined;
            setGroupEvents(data || []);
            setEventsErrorRecord(null);
            setEventsLoadedFor(groupId);
            outcome = LOAD_OK;
            return outcome;
        } catch (error) {
            logger.info('Error fetching group events:', errCtx(error));
            if (run !== eventsRunRef.current) return undefined;
            setEventsErrorRecord({
                groupId,
                failure: error instanceof Error ? error : new Error("The group events request didn't complete."),
            });
            outcome = LOAD_FAILED;
            return outcome;
        } finally {
            finishRun(outcome);
            if (eventsInFlightRef.current === thisRun) eventsInFlightRef.current = null;
        }
    };

    /* DECISION Phase 88.6.1-55 (Req 9, D-09a / D-37 precedent): CHOSEN — the page-wide games
       loader shows only until THIS group's first games request settles (a has-settled marker
       keyed by the group id), and only the newest request may write anything.
       REJECTED (a): re-arming the loader on every call — what shipped: every event created from
       this page and every "Try again" on the games banner replaced the WHOLE page (the open
       create-event dialog, the calendar, the scroll position and keyboard focus) with one line,
       for a request about one list.
       REJECTED (b): a flag that never re-arms — this component stays mounted when the page moves
       to another group's id, so the previous group's games would sit under the new group's
       header until the request lands.
       Newest wins: an older request that settles later (an overlapping refresh, or the previous
       group's) writes nothing — no list, no error, no loader, no settled mark, not even the
       removal redirect; the newest run gets the same answer and acts on it. LOG FIRST: the
       catch's log line still runs for an overtaken failure, BEFORE the superseded return — a
       request that really failed is a real diagnostic (the house order this page's members and
       events catches use). REJECTED: guard before log — every overtaken failure vanishes from the
       logs, so an outage looks smaller than it was.
       The error is cleared only by the newest run's SUCCESS, never at the start of a run.
       REJECTED: the start-of-run clear that shipped — it unmounted the games banner the moment
       "Try again" was pressed, so the in-flight label never showed and focus fell off the
       removed button. Each run resolves LOAD_OK, LOAD_FAILED or nothing, so the banner can
       announce a failed retry and never a superseded one.
       No busy line and no dimming: D-09 keeps the visible "Updating…" line to Browse Games, and
       dimming old rows is Phase 88.9's look option.
       Changing any of these is a decision, not a cleanup. */
    const getGamesForGroup = useCallback(async () => {
        // 87.4 Plan 10 (SPEC Req 5 + T-874-10-RACE): gate the games fetch on
        // selfUuid resolution the same way getGroupMembers is (its identity guard, anchor `!selfUuid) return;`). selfUuid
        // resolves ASYNC (after an Auth0-session-load round-trip), so a callback
        // keyed only on user?.sub would close over an unresolved selfUuid on a hard
        // load, send it as undefined, get a 403 from the self-gated lists endpoint,
        // and have the catch below misread that 403 as a removal signal -- bouncing
        // an active member. Gating here (and re-keying selfUuid into the deps) makes
        // the fetch impossible to fire before identity resolves.
        if (!Router || !user?.sub || !selfUuid) return undefined;
        const run = ++gamesRunRef.current;
        const groupId = Router;
        // JOIN: this run's promise is published from its start until it settles, whoever started
        // it, and resolves with the run's own outcome, so a joined retry reads it too (C4).
        let outcome;
        let finishRun;
        const thisRun = new Promise((resolve) => {
            finishRun = resolve;
        });
        gamesInFlightRef.current = thisRun;
        try {
            if (gamesSettledForRef.current !== groupId) setLoading(true);
            const games = await listsAPI.getGroupGames(groupId, selfUuid);
            if (run !== gamesRunRef.current) return undefined;
            setGamesList(games || []);
            setGamesError(null);
            setGamesLoadedFor(groupId);
            outcome = LOAD_OK;
            return outcome;
        } catch (error) {
            // /api/lists/games/:groupId/:userId 403s non-members — treat
            // it as a removal signal and redirect, same as the member-list
            // absence path in getGroupMembers. Only the newest run redirects.
            if (run === gamesRunRef.current) {
                if (isRemovedFromGroupError(error)) {
                    redirectToHomeAsRemoved();
                    return undefined;
                }
            }
            logger.info('Error fetching games:', errCtx(error));
            if (run !== gamesRunRef.current) return undefined;
            /* DECISION Phase 88-25 (Req 14 / DEF-88-18-01, T-88-18-01): a failed games request is
               TRACKED as a failure here and handed to GroupGamesList as an `errorState` prop —
               chosen OVER the `setGamesList([])` this shipped with. GroupGamesList takes `games`
               as a prop and does not fetch, so flattening the failure into an empty array arrived
               at the component as a legitimately-empty list: a group with years of history was
               told "No game nights logged yet" when its request had merely failed. Empty and
               failed are different facts (UI-SPEC 9.2).

               The removal-403 redirect above stays FIRST and is untouched — that path is a real
               403 with a real meaning and must never reach the error banner.

               Keep the ERROR object, not a flattened string: useFetchErrorState reads
               `ApiError.code` off it to pick the right user-facing copy. Do NOT re-add
               `setGamesList([])` here — the stale list is deliberately left alone so a refetch
               failure does not blank a list the person is still looking at.

               AMENDED Phase 88.6.1-55 (AC-29 record): the parent keeps the list on a failed
               refresh and, since this plan, no longer blanks the page while refreshing. But the
               games list component checks its failure branch FIRST and renders the banner in
               place of the cached list, so a failed refresh still hides a list the person was
               looking at. Recorded as this site's AC-29 retained-data shape and handed to plan
               88.6.1-56: the fix lives in the games list component, as an RF1 site (plan
               88.6.1-70's notice above the retained cards).
               AMENDED Phase 88.6.1-56 (AC-29): closed — the games list keeps its cards (or its
               loaded empty state) under plan 88.6.1-70's refresh notice, and the full banner shows
               only while nothing is retained. */
            setGamesError(
                error instanceof Error ? error : new Error("The group games request didn't complete.")
            );
            outcome = LOAD_FAILED;
            return outcome;
        } finally {
            finishRun(outcome);
            if (gamesInFlightRef.current === thisRun) gamesInFlightRef.current = null;
            if (run === gamesRunRef.current) {
                gamesSettledForRef.current = groupId;
                setLoading(false);
            }
        }
    // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [Router, user?.sub, selfUuid]);

    const retryGames = useCallback(() => gamesInFlightRef.current ?? getGamesForGroup(), [getGamesForGroup]);
    // getGamesForGroup is already a useCallback with a stable identity, so it can be handed to
    // the hook directly — no ref hop needed here (unlike groupPlanning's per-render fetches).
    // The hook is handed retryGames, which joins a pending games run instead of starting another
    // (the games DECISION block on gamesRetained).
    const gamesErrorState = useFetchErrorState({
        isError: Boolean(gamesError),
        error: gamesError,
        refetch: retryGames,
    });
    /* DECISION Phase 88.6.1-56 (C3 + C10, games): CHOSEN — a has-loaded state keyed to the group
       id (gamesLoadedFor), set by the newest run's success only, read through plan 88.6.1-70's one
       hook at the page's top level, above every early return.
       REJECTED: (a) a row count — D-09a, and D-50: a list that loaded empty is retained content;
       (b) plan 88.6.1-55's settled-for ref — a ref renders nothing, and it marks a settled FAILURE
       too; (c) the hook inside the games list — it unmounts whenever the Library tab shows, which
       would forget a remembered access answer.
       The loading gate also holds while the settled-for ref differs from the group id. Reading
       that ref at render is deliberate: the effect-time re-arm alone (plan 88.6.1-55's, which
       stays) paints one stale frame of the previous group's kept error under the new group's
       header.
       JOIN (seam pass S7-2): CHOSEN — Try again and the tab-return re-attempt return the pending
       games run's promise (retryGames), the rule the members and events blocks state for this
       page's other two slots (one retry idiom per file, D-30); a direct refresh (the games effect,
       a created event) never joins, so a pre-write answer cannot land last. REJECTED: (f) handing
       the hook the fetch itself, as shipped — a press while a tab-return run is held starts a
       second request that supersedes the held one and throws its answer away, and on a phone
       every app switch plus a press sends one more request.
       C12: CHOSEN — the page owns gamesFocusRef and renders plan 88.6.1-70's focus guard as the
       games list's NEXT sibling. REJECTED: (d) the guard inside the list — its branches are
       separate returns, so no spot there survives a withdrawal; (e) the guard BEFORE the list —
       when a list that loaded EMPTY is withdrawn, only that empty-branch return remounts (its
       fragment is replaced by the first-load branch's div), so React detaches the ref and
       re-attaches it in the commit's layout pass in tree order, where the guard also runs, and an
       earlier guard reads it while it is null; the list branch's heading survives reconciliation
       into the first-load branch, so a withdrawal of the cards cannot show the difference.
       Changing any of these is a decision, not a cleanup. */
    const gamesRetained = useRetainedContent(gamesLoadedFor === Router, gamesErrorState);

    // The members and events fetches are re-created every render, so each reaches the hook through
    // the Friends-shape adapter (`DECISION Phase 88-14`): a ref-held fetch behind a STABLE callback
    // (the hook keys its tab-return listener on `refetch`). The retry JOINS a pending run — it
    // returns that run's promise rather than starting another (the members fetch's DECISION
    // block); the direct callers (a role change, a settings save, a created event) never join.
    const membersFetchRef = useRef(null);
    const eventsFetchRef = useRef(null);
    const groupFetchRef = useRef(null);
    useEffect(() => {
        membersFetchRef.current = getGroupMembers;
        eventsFetchRef.current = fetchGroupEvents;
        groupFetchRef.current = getGroup;
    });
    const retryMembers = useCallback(
        () => membersInFlightRef.current ?? membersFetchRef.current?.(),
        []
    );
    const retryEvents = useCallback(
        () => eventsInFlightRef.current ?? eventsFetchRef.current?.(),
        []
    );
    const retryGroup = useCallback(() => groupInFlightRef.current ?? groupFetchRef.current?.(), []);
    const membersErrorState = useFetchErrorState({
        isError: Boolean(membersError),
        error: membersError,
        refetch: retryMembers,
    });
    const eventsErrorState = useFetchErrorState({
        isError: Boolean(eventsError),
        error: eventsError,
        refetch: retryEvents,
    });
    const groupErrorState = useFetchErrorState({ isError: Boolean(groupError), error: groupError, refetch: retryGroup });
    // 88.6.1-70 contract C10: the ONLY derivation of `retained` on this page — false on a first
    // load, and false after an access or gone answer until the next success.
    const membersRetained = useRetainedContent(membersLoadedFor === Router, membersErrorState);
    const eventsRetained = useRetainedContent(eventsLoadedFor === Router, eventsErrorState);
    const groupRetained = useRetainedContent(groupLoadedFor === Router, groupErrorState);
    // 88.6.1-89 (close ruling P-79): ONE page-load state for the two loads whose failure leaves
    // nothing of the group to show — the members load first, then the group record (the marker
    // on getGroup). Its Try again re-runs every load that is failing, and resolves LOAD_FAILED if
    // any still fails, LOAD_OK when all succeed, else nothing (C4). `membersErrorState` itself is
    // unchanged and still drives the members notice and `membersRetained`.
    const membersBlocking = membersErrorState.showError && !membersRetained;
    const groupBlocking = groupErrorState.showError && !groupRetained;
    /* DECISION Phase 88.9-52 (P1, owner 2026-11-17: Banner): an identity read that failed with NO row
       held, before the membership check has passed, is a THIRD load of the ONE page-load state: the
       page shows its full banner (copy row G7, Try again) because the membership check can never
       run without the row, so nothing of the group can be shown. CHOSEN OVER the small notice under
       the loading line (D-08, what shipped: the line still claimed loading and the notice said only
       that some personal controls were unavailable, when the whole page was) and OVER a banner of
       its own for the identity read (the marker on getGroup, REJECTED (a): two banners can swap
       under a focused Try again, and an outage that failed two loads would need two presses).
       ORDER: members, then the group record, then identity. Identity is LAST on purpose: a kept
       group failure holds its banner through the press (its error stays until its newest run
       succeeds), where the identity query reports pending from the press to its answer
       (node_modules:@tanstack/query-core/build/modern/query.js ("...data === void 0 && {")), so
       with identity first the banner's sentence would change under the pressed control. Members
       and identity cannot both block: the members read is never sent without the row.
       WHILE THE RETRY IS OUT, with identity the only failing load, the page-load state shows
       nothing and the paint gate's loading frame is on screen and heard (A-45); a second failure
       brings the banner back (inserted with its words, so said once), a row lets the membership
       effect run. Focus at the press is caught by the banner's own recovery (the floor), the
       recorded limit for a caller that swaps its banner out for the retry
       (src/components/ui/FetchErrorBanner.tsx ("LIMIT, named honestly: where the CALLER swaps the banner out for the retry")).
       GATED on the membership check: a row that is held never fails by the no-row rule, and a
       page that has painted is not withdrawn by this arm.
       A 401 on the identity read is the page-load state's 401: the sign-in guard below reads it.
       No new words: the title, the register line and the controls are the banner's own.
       Changing any of this is a decision, not a cleanup. */
    const identityBlocking = selfIdentityFailed && !membershipChecked;
    const membersBlockingRef = useRef(false);
    const groupBlockingRef = useRef(false);
    const identityBlockingRef = useRef(false);
    const refetchSelfIdentityRef = useRef(refetchSelfIdentity);
    useEffect(() => {
        membersBlockingRef.current = membersBlocking;
        groupBlockingRef.current = groupBlocking;
        identityBlockingRef.current = identityBlocking;
        refetchSelfIdentityRef.current = refetchSelfIdentity;
    });
    const retryPageLoad = useCallback(async () => {
        // Both retries start in this synchronous turn, before the first await, so each joins a
        // pending run of its own load (the ORDER rule in the marker on getGroup).
        const runs = [];
        if (membersBlockingRef.current) runs.push(retryMembers());
        if (groupBlockingRef.current) runs.push(retryGroup());
        // P1: the identity read's own refetch (what the small notice's Retry called). TanStack's
        // refetch resolves a result carrying `isError`, the shape the two lines below read.
        if (identityBlockingRef.current) runs.push(refetchSelfIdentityRef.current());
        if (runs.length === 0) return undefined;
        const results = await Promise.all(runs);
        if (results.some((result) => result?.isError === true)) return LOAD_FAILED;
        if (results.every((result) => result?.isError === false)) return LOAD_OK;
        return undefined;
    }, [retryMembers, retryGroup]);
    const pageLoadError = membersBlocking ? membersError : groupBlocking ? groupError : identityBlocking ? selfIdentityFailure : null;
    const pageLoadErrorState = useFetchErrorState({
        isError: Boolean(pageLoadError),
        error: pageLoadError,
        refetch: retryPageLoad,
    });
    // DECISION Phase 88.9-40 (SESSION-01 / SESSION-03, K10): a signed-out visitor is sent to sign-in
    // the moment useUser settles, chosen OVER the shipped paint gate that waited on fetches gated on
    // user?.sub and so showed Loading group… forever; a 401 on the group's first load (the page-load
    // state) does the same, and a return with the latch set gets the page-load banner with Sign in,
    // never a second redirect. See src/lib/hooks/useSignInRedirect.ts ("DECISION Phase 88.9-40 (SESSION-01, owner ruling").
    // A useUser() error shows ErrorFallback with Reload — never a redirect, never Loading group….
    const signIn = useSignInRedirect({
        authLoading,
        signedOut: !user,
        authError,
        unauthorized: pageLoadErrorState.showError && pageLoadErrorState.code === 'unauthorized',
        sessionProven: membershipChecked && groupLoadedFor === Router && !pageLoadErrorState.showError,
    });
    // The page-load gate reads the signed-out banner state when the guard declined for a visitor
    // with no session, else the page-load state as before.
    const pageGateState = signIn.signedOutErrorState.showError ? signIn.signedOutErrorState : pageLoadErrorState;
    /* DECISION Phase 88.6.1-71 (C12, focus when content leaves): CHOSEN — plan 88.6.1-70's shared
       guard, one per `retained` value. The members guard is the SECOND child of a fragment in
       every markup return of this component, so ONE instance survives the switch from the page
       to the G7 gate and sees `membersRetained` go from true to false; it has no target (nothing
       of the group survives under G7, so plan 88.6.1-04's floor takes focus). The events guard
       is the calendar slot's NEXT sibling, so it runs after the failure arm's 'Calendar' heading
       has taken `calendarHeadingRef` in the same commit (React runs layout effects and attaches
       refs in one depth-first pass, a subtree before its next sibling).
       REJECTED — (a) the members guard inside the page's return only: it unmounts with the page
       and never fires (plant M2); (b) the events guard before the slot: the ref is still empty
       when it runs, so focus lands on the group's heading, a screen above the section on a phone
       (plant E2); (c) a members target: no element of the group stays on screen under G7;
       (d) focus code of this page's own (D-04).
       AMENDED Phase 88.6.1-89: the group guard is the THIRD child in every return — the fixed-fragment-index placement that RetainedContentFocusGuard's Position rule in FetchErrorBanner.tsx names.
       Changing any of these is a decision, not a cleanup. */
    const membersFocusGuard = <RetainedContentFocusGuard retained={membersRetained} />;
    // 88.6.1-89: the group record's guard, the THIRD child of every top-level fragment (the C12
    // marker above, the marker on getGroup). No target: nothing of the group survives under G7.
    const groupFocusGuard = <RetainedContentFocusGuard retained={groupRetained} />;

    // PR2-L11 (SPEC Req 7): getGroup + fetchGroupEvents do NOT depend on selfUuid,
    // so they live in an effect keyed only on [Router, user?.sub, ...] — they fire
    // once per hard load and are NOT re-fetched when selfUuid resolves later. Prior
    // to the split they shared the selfUuid-gated effect below and double-fetched on
    // every hard load (the async identity resolution re-ran the combined effect).
    useEffect(() => {
        if (Router && user?.sub) {
            getGroup();
            fetchGroupEvents();
        }
        // Auto-open event modal if coming from planning page
        if (shouldCreateEvent && prefillDate && prefillTime) {
            setEventModal(true);
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [Router, user?.sub, shouldCreateEvent, prefillDate, prefillTime]);

    // getGroupMembers self-gates on selfUuid (see its guard); selfUuid is in the
    // deps so the membership derive re-runs once identity resolves. This is the
    // legitimate identity-keyed re-run — kept separate so getGroup/fetchGroupEvents
    // above are not dragged along with it.
    useEffect(() => {
        if (Router && user?.sub) {
            getGroupMembers();
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [Router, user?.sub, selfUuid]);

    // Defer the games fetch until the membership check has confirmed the
    // user belongs to the group. The games endpoint 403s non-members
    // (correctly), but firing it before redirect produces noisy console
    // errors. The redirect-on-403 fallback in getGamesForGroup is still
    // there as a safety net — this gate just prevents the noise on the
    // happy path of "removed user opens a stale URL".
    useEffect(() => {
        // 87.4 Plan 10: also gate the calling effect on selfUuid so it fires only
        // once identity resolves (getGamesForGroup's own guard early-returns until
        // then, and its identity changes when selfUuid lands via the deps above).
        if (Router && user?.sub && selfUuid && membershipChecked) {
            getGamesForGroup();
        }
    }, [Router, user?.sub, selfUuid, membershipChecked, getGamesForGroup]);

    const handleEventCreated = async (newEvent) => {
        // Refresh games list and calendar events after creating new event
        getGamesForGroup();
        await fetchGroupEvents();
        // Bump the defensive refresh key AFTER the fetch resolves so the
        // calendar grid + Upcoming Events card both re-render with the new
        // data, even if groupEvents reference equality is preserved.
        setEventsRefreshKey(prev => prev + 1);
    };

    const toggleEventModal = () => {
        if (eventModal) {
            setCalendarPrefillDate(null); // Clear when closing
            setCalendarEntryMode('week'); // CAL-05: reset to default for next open
        }
        setEventModal(!eventModal);
    };


    // 88.6.1-71 (Req 9, G7): a members load that failed with nothing retained — the first load, or
    // an access or gone answer the removal redirect did not take (C10) — replaces the page with the
    // full banner. Checked BEFORE the paint gate (the members fetch's DECISION block, REJECTED (d)).
    // No focusTarget: this screen has no section, so the floor (`main`, or the group's h1 once the
    // page returns) is the honest target.
    // AMENDED 88.6.1-89 (close ruling P-79): the gate reads the page-load state — the members load
    // OR the group record's load failing with nothing retained, members first — so one banner and
    // one Try again cover both (the marker on getGroup, REJECTED (a)).
    // AMENDED Phase 88.9-52 (P1, owner 2026-11-17): the page-load state also holds an identity read
    // that failed with no row (the P1 marker beside identityBlocking, above).
    // DECISION Phase 88.9-52 (A-45): the three waiting frames below (the redirect hold, the paint gate,
    // Loading games) are HEARD. Each keeps ONE visually hidden polite region as the FIRST child of its
    // wrapper, mounted empty and fed the frame's own visible words after the house dwell (the X35
    // two-node shape, src/app/friends/page.js ("DECISION Phase 88.9-66 (X35, once-over R13)")), chosen
    // OVER a status role on the visible line (a region that mounts holding its words is not announced)
    // and OVER new spoken wording (none was ruled): the words are the visible ones, with one real
    // ellipsis character where the visible line has three dots. The region sits at the same place in
    // all three wrappers ON PURPOSE: React keeps the one region across the frames, so the hold handing
    // over to the paint gate says nothing twice, and Loading games is a change, which is spoken. It is
    // inside the wrapper, so both focus guards stay the 2nd and 3rd children (the C12 position rule).
    // 88.9-40 (SESSION-01 / SESSION-03): the redirect frame. The paint gate's own wrapper and copy,
    // both guards as the 2nd and 3rd children (the 88.6.1-71 C12 position rule). It holds BOTH arms,
    // because the paint gate below opens on a first-load 401 once membership has settled (its
    // `!groupError` clause) and would paint the banner for a frame before the browser navigates.
    if (signIn.holding) {
        return (
            <>
                <div className="p-6 flex flex-col items-center justify-center gap-3 min-h-screen">
                    <StatusRegion settleOnMount className="sr-only" message="Loading group…" />
                    <p className="text-content-secondary">Loading group…</p>
                </div>
                {membersFocusGuard}
                {groupFocusGuard}
            </>
        );
    }
    // 88.9-40: useUser() itself failed (offline, or /api/auth/me answered 5xx). Not signed out — the
    // login route is as unreachable as the page — so Reload, never a redirect. The title is the
    // page's banner title written as a literal (plan 88.9-49 renames the constant and counts its uses).
    if (signIn.sessionError) {
        return (
            <>
                <ErrorFallback title="Couldn't load this group" body="Your session didn't come back. Reload the page, and sign in again if it keeps happening." />
                {membersFocusGuard}
                {groupFocusGuard}
            </>
        );
    }
    if (pageGateState.showError) {
        return (
            <>
                {/* 88.9-66 (X64 / X70): the shared frame; its marker is in src/components/ui/CentredPageFrame.tsx ("ONE frame for a page-replacing banner"). */}
                <CentredPageFrame srHeading={GROUP_PAGE_NAME}>
                    <FetchErrorBanner state={pageGateState} thing={GROUP_LOAD_FAILED_THING} reportContext="Group home page — group and members fetch" />
                </CentredPageFrame>
                {membersFocusGuard}
                {groupFocusGuard}
            </>
        );
    }

    // Phase 69-04 paint gate: don't render the group page until the
    // membership check has confirmed the current user belongs here. This
    // covers two cases — (a) `getGroup` resolves before `getGroupMembers`
    // and `setGroup(data)` would otherwise flash group content for a
    // removed user, (b) the games endpoint 403s in the brief window
    // between mount and redirect.
    // AMENDED 88.6.1-89: the gate also waits for the group record's first load to settle, so a
    // first-load failure is shown by the page-load gate above it and never withdraws a painted page.
    if (!membershipChecked || (groupLoadedFor !== Router && !groupError)) {
        return (
            <>
                <div className="p-6 flex flex-col items-center justify-center gap-3 min-h-screen">
                    <StatusRegion settleOnMount className="sr-only" message="Loading group…" />
                    <p className="text-content-secondary">Loading group…</p>
                    {/* D-08: if identity resolution permanently fails, the membership
                        check can never complete — surface a compact, non-blocking
                        degrade notice instead of an indefinite silent spinner (D-11).
                        AMENDED Phase 88.9-52 (P1, owner 2026-11-17): a failed identity read with no row now shows the page's FULL banner (copy row G7 with Try again, through the page-load gate above this one), chosen OVER the compact notice this comment describes, which is REJECTED here and no longer mounted in this frame: the whole page is blocked, not some personal controls, and the line above it still claimed loading. This frame is now only ever a real wait (identity pending, the membership check, the group's first load). The silent-spinner rule D-08 / D-11 set still holds: the failure is told, by the banner. Putting the notice back is a decision, not a cleanup. */}
                </div>
                {membersFocusGuard}
                {groupFocusGuard}
            </>
        );
    }

    if (loading || gamesSettledForRef.current !== Router) {
        return (
            <>
                <div className="p-6 flex items-center justify-center min-h-screen">
                    <StatusRegion settleOnMount className="sr-only" message="Loading games…" />
                    <p className="text-content-secondary">Loading games...</p>
                </div>
                {membersFocusGuard}
                {groupFocusGuard}
            </>
        );
    }

    // null when the group has no colour of its own — the identity header then
    // keeps its themed surface class instead of an inline override (D-28).
    /*
     * AMENDED Phase 88.3.1 (plan 09, AMENDMENT J): the ACCESSOR is
     * `storedGroupColour(Group)`, never `Group?.background_color`. Plan
     * 88.3.1-05 migrates every coloured group to `color_preset='<id>',
     * background_color=NULL`, so reading the legacy column alone would render
     * every migrated group's header UNCOLOURED — a failure with a fully green
     * suite, because nothing in this tree reads a computed style.
     * REJECTED: a per-site `color_preset ?? background_color` ternary — six
     * copies of one rule (project tenet). A decision, not a cleanup.
     */
    const headerGroundPair = resolveGroupGround(storedGroupColour(Group));

    /*
     * DECISION Phase 88.3 (D-08/D-09): the identity header renders a LIGHT TINT
     * of the group's stored colour in light mode and the stored hex itself in
     * dark, and the UNCOLOURED header stays on `bg-surface-elevated` (white in
     * light) — chosen because the owner's principle for this phase is no dark
     * bands in light mode, for coloured groups AND uncoloured ones alike.
     *
     * REJECTED, both measured in the phase discussion: (H2) a warm-700 band —
     * a dark plinth behind the title, which is the very thing light mode is
     * supposed to stop; and (H3) a nav-blue band — the same objection plus a
     * second identity colour competing with the group's own. Neither survives
     * the "the group's colour IS the identity cue" contract that 87.8 D-03
     * records a few lines below.
     *
     * AND: Phase 88-22's "the header falls back to the THEMED ELEVATED SURFACE"
     * decision at the comment below STANDS. It is NOT reversed by this phase —
     * the tint applies to a group that HAS a colour; the no-colour path is
     * untouched. Re-pinning a hardcoded dark value here would re-open the exact
     * D-28 bug 88-22 closed.
     *
     * `ground` is the raw stored hex GATED ON THE TINT SUCCEEDING (T-88.3-43,
     * the same shape as plan 10's five render sites): there is no second parse
     * and no `parsedHex` local, because `lightTintGroupBackgroundColor`'s own
     * success/failure IS the parse. A legacy non-hex value therefore behaves as
     * "no colour" in BOTH arms — light falls to `bg-surface-elevated`, and
     * `darkArm` below falls to `!ground`, rather than the raw string being
     * truthy in one arm and unusable in the other.
     *
     * Changing any of this is a decision, not a cleanup.
     *
     * AMENDED Phase 88.3.1 (plan 09), the whole block above KEPT AS HISTORY.
     * Everything it decides still stands — the light tint in light mode, the
     * stored value in dark, 88-22's themed fallback for the uncoloured header,
     * and both rejected alternatives (H2's warm-700 plinth, H3's nav-blue band).
     * Two mechanical facts under it moved. (1) `resolveGroupBackgroundColor` and
     * `lightTintGroupBackgroundColor` are no longer CALLED here; both moved
     * inside `resolveGroupGround`, which is now the one place that answers "what
     * ground does this stored value paint". (2) Its "`ground` is the raw stored
     * hex GATED ON THE TINT SUCCEEDING" sentence describes a gate this file no
     * longer writes: T-88.3-43 became a property of the resolver's RETURN TYPE
     * (`{dark, light, …}` or `null`, never half a pair), so the two locals below
     * are destructured from ONE object and cannot drift apart. The CONSEQUENCE
     * the sentence cares about is UNCHANGED and still load-bearing: a value that
     * resolves to nothing behaves as "no colour" in BOTH arms, so `darkArm`
     * below still falls to its `!ground` clause rather than one arm seeing a
     * truthy string the other cannot use.
     */
    const ground = headerGroundPair?.dark ?? null;
    const tinted = headerGroundPair?.light ?? null;
    /*
     * DECISION Phase 88.6-41 (W49 / FSEC-03): ONE image flag, derived from the
     * VALIDATED `safeBgImageStyle` output. This replaces the 88.3.1 plan-09
     * two-flag marker, whose REJECTED arm ("converging `hasHeaderImage` onto the
     * validated style here … converge all of them in one pass with a rendered
     * check") this plan discharged. History, because it records why the
     * divergence shipped: `safeBgImageStyle` drops relative/invalid URLs, so a
     * truthy-but-rejected URL paints NO image — that header IS a plain coloured
     * card and must get its ink. 88.3.1 fixed the INK half with a second flag and
     * left the TITLE treatment raw, because converging it changes what an
     * invalid-URL header paints.
     *
     * THE DECLARATION MOVED, and that is load-bearing, not tidying.
     * `hasHeaderImage` used to sit TWENTY LINES ABOVE the `safeBgImageStyle`
     * call; swapping its right-hand side in place would have been a TDZ
     * "Cannot access 'headerBgImageStyle' before initialization" on EVERY
     * group-home render. It is declared AT the validated style now.
     *
     * Its PAIRED raw-URL gates converged in the SAME commit — the `dark:` 0.15
     * dim's class gate and the inline 0.4 photo dim below. That pair is a SWAP,
     * not a removal: an invalid-URL group WITH a stored colour moves out of the
     * dim marker's case (1) (image -> 0.4, INLINE, both themes) into its case (2)
     * (stored colour, no image -> transparent in light, 0.15 in dark, via the
     * class). The half that ARRIVES is `dark:`-only, which is why the rendered
     * check for it has to observe dark mode. A decision, not a cleanup.
     *
     * AMENDED Phase 88.9-60 (X6, owner F1): also false when the picture fails to load (src/lib/hooks/useBgImageFailed.ts); derivation unchanged.
     */
    const headerBgImageStyle = safeBgImageStyle(Group?.background_image_url);
    const hasHeaderImage = !!headerBgImageStyle && !bgImageFailed(headerBgImageStyle);

    /*
     * `darkArm` — the ground-brightness half of the three header controls' fork.
     * The `!ground` clause is NOT belt-and-braces: `getBrightness(null)` returns
     * `255` by contract (colorUtils.js), so `isDarkBackground(null)` is `false`,
     * and a bare `isDarkBackground(ground)` would silently send the UNCOLOURED
     * header — the app's default and most common case — to the LIGHT arm even in
     * dark theme, where it sits on `bg-surface-elevated` (purple-800). That
     * surface is invisible to the colour value alone, so the null rule is the
     * only thing that can see it. `getTextStyle` already carries the equivalent
     * rule for the TITLE (its `isUnsetBackgroundColor` branch); this is the
     * controls' half of the same rule.
     */
    const darkArm = !ground || isDarkBackground(ground);

    // 88.6-21 (D-31, owner ruling 2026-08-27): the group-settings entry gate. Spelled as the
    // SAME expression `grouplist.js` already ships for the same decision, rather than a second
    // formulation of it. PRESENTATION ONLY — the backend 403 (`routes/groups.js`, anchor `Only owners and admins can update group settings`) is the
    // authorization control; see the marker on the kebab below.
    const canEditGroup = userRole === 'owner' || userRole === 'admin';

    /*
     * The title/subtitle treatment is computed TWICE — once against the stored
     * hex (what dark mode paints) and once against the rendered tint (what
     * light mode paints) — and handed to the cascade as `--t-*` custom
     * properties. An inline `style` cannot itself be forked by a `dark:` class,
     * so the indirection is REQUIRED here, not stylistic (the plan-07 inert-
     * override trap; see `themedTextStyleVars`' own note in colorUtils.js).
     * No `useTheme`: the shipped DECISION at EventScheduler.tsx (plan 15, Req 8)
     * rejected the hook for exactly this problem — hydration fork, theme flash.
     *
     * NOTE for a future reader: at t = 0.70 all eight shipped presets tint to
     * W3C brightness 188-191, so `getTextStyle` takes its `brightness > 180`
     * tier for every one of them and the LIGHT-mode title treatment is CONSTANT
     * across the preset table (UI-SPEC §5.10.2). Do not add per-colour
     * computation back on the strength of that constancy — it is an outcome of
     * the current preset set, and `colorUtils.test.ts` pins the tier per preset
     * so a future light preset reds there first.
     *
     * `--t-weight` / `--t-weight-l` are built HERE rather than in
     * `themedTextStyleVars`, which deliberately omits `fontWeight` because it is
     * spread onto a CONTAINER at `grouplist.js` and `font-weight` inherits. Both
     * consumers here are leaf text elements, so the property cannot bleed.
     *
     * The fallback is the element's OWN base weight (`700` = `font-bold` on the
     * h1, `inherit` on the unstyled `<p>`), NOT a bare `inherit`. Compile-
     * verified against this tree's tailwindcss@4.3.3: `.font-bold` emits at
     * line 1847 of the compiled sheet and `.[font-weight:var(--t-weight-l)]` at
     * 1863 — same property, same specificity, so the ARBITRARY UTILITY WINS.
     * `inherit` is a real value, not an absence: it would beat `font-bold` and
     * silently un-bold the uncoloured header, which is the app's default.
     */
    const themedTextVars = (dark, light, baseWeight) => ({
        ...themedTextStyleVars(dark, light),
        '--t-weight': dark.fontWeight || baseWeight,
        '--t-weight-l': light.fontWeight || baseWeight,
    });
    const headerTitleVars = themedTextVars(
        getTextStyle(hasHeaderImage, ground),
        getTextStyle(hasHeaderImage, tinted),
        '700',
    );
    const headerSubtitleVars = themedTextVars(
        getSubtitleStyle(hasHeaderImage, ground),
        getSubtitleStyle(hasHeaderImage, tinted),
        'inherit',
    );
    /*
     * The eight arbitrary-property utilities that READ the properties above are
     * written out LITERALLY on each of the two elements rather than hoisted into
     * a shared constant. Deliberate, twice over: the drift gate
     * (`groupColourRendering.test.ts`) matches whole `className` EXPRESSIONS, and
     * `typeScaleTouchedSurfaces.test.ts`'s `HEADING_RE` reads the h1's className
     * literal — an interpolated constant is invisible to both, so hoisting would
     * silently disarm two gates. Four utilities are light-arm (unprefixed) and
     * four are `dark:`; the light-arm STROKE and WEIGHT are not optional
     * decoration — without them an image-background header loses its outline in
     * light mode and `font-bold` beats the returned `600`.
     */

    return (
        // POLL-02: FriendshipStatusProvider lifted to root layout — see
        // src/app/layout.js. Nested mount removed so NotificationBell +
        // friends/page consume the same receivedRequests state.
        // The fragment carries the members focus guard as its SECOND child, in every return
        // (the C12 DECISION block at `membersFocusGuard`); the page's markup is not re-indented.
        // The group focus guard is its THIRD child, in every return (88.6.1-89).
        <>
        <div className="p-edge-page md:p-edge-wide max-w-7xl mx-auto">
            {/* DECISION Phase 88.9-59 (X5c, owner at the 88.9-51 glance 2026-11-11: it looks better at 1280; it should look
                fine if the header is at 1600 and the page is 1280): this body stays max-w-7xl (1280) under the 1600 header and
                footer, chosen OVER matching the header's 1600: a single-column page reads better at 1280. Widening it is a
                decision, not a cleanup. Owner-ruled. */}
            {/* Breadcrumbs.
                DECISION Phase 88.3-17 (DEF-88.3-13-04, owner ruling A, 2026-08-27):
                the Home link gains the project focus ring, the same string the tab
                bar below and the header CTAs carry. It is included because the
                owner's finding was PAGE-WIDE — "when tabbing around the screen like
                this it's a blue circle, which is readable on some items, and not
                readable on others" — and a sweep scoped to the calendar would have
                closed the finding on a narrower surface than it was reported on,
                leaving this tab stop still painting the browser default. It is the
                FIRST tab stop on the group page, so it is the first thing that
                default outline paints on. Chosen OVER a global `a:focus-visible`
                rule in `globals.css`: that would repaint every link in the app from
                inside a phase that has no rendered gate on most of them. */}
            {/* DECISION Phase 88.6-21 (#175, owner ruling 2026-09-14, option 2 — label all five
                breadcrumb navs). Without a name, every `<nav>` in the app is announced as the same
                anonymous "navigation" landmark, so a screen-reader user's landmark list cannot
                tell the breadcrumb from the site nav. The other four are plans 17 and 18's; this
                one and `groupPlanning/page.js`'s are this plan's, and the ruling is assigned ONCE
                per nav, so plans 07/41/43 must not re-add it here.

                R2 #171 on the two spans below, each resolving differently:
                  - the HOME LINK's `font-medium` is DELETED. It is §4.5's emphasis case and the
                    emphasis is already carried by `text-content-link` plus the underline-on-hover,
                    so 400 + a colour token is exactly what it becomes, with no delta to look at.
                  - the CURRENT PAGE span KEEPS its weight (600 -> 700 under D-03) AND GAINS
                    `aria-current="page"` (T-88.6-138), matching plans 17 and 18's three
                    breadcrumbs on aria-current. AMENDED Phase 88.9-31 (owner pick C4a,
                    88.9-PICKS-B2.json): the five crumbs did NOT match on weight (the Profile crumb
                    shipped at 400); C4a puts all five at 700, the Profile crumb moved in plan
                    88.9-32. Without the attribute, "you are here" is
                    carried by WEIGHT alone — nothing a screen reader exposes — and R2 #171 is the
                    rule that a weight may not be the sole carrier of information. The weight stays
                    because it is also the sighted cue; the attribute is an addition, not a swap. */}
            {/* DECISION Phase 88.6 close-out (UAT3-D1, owner device check 2026-09-30): `inline-block
                max-w-full` OVER `block` — the pill keeps hugging its text, but is now capped at the
                container, which is the only way `overflow-wrap` can ever break a 40-character name
                (an uncapped inline-block grows to fit the word, so the crumb's `wrap-break-word`
                below was inert — the owner's name ran off a 375px screen). `wrap-break-word` sits on
                the nav because overflow-wrap inherits (groupPlanning's group link additionally
                carries `max-w-[200px] truncate`, so it truncates rather than wraps — by design;
                AMENDED Phase 88.9-52 (R4 D2, owner 2026-11-18): no longer, it wraps in full like this one).
                `min-w-0` is on the nav and KEPT on purpose: it is inert today, because no breadcrumb
                nav is a flex item (every parent is a block div), and it is there so a future flex
                parent cannot let `min-width: auto` beat `max-w-full` and re-open UAT3-D1. Pinned on
                all five navs by `breadcrumbNavOverflow.test.ts` — the overflow tokens (now including
                `min-w-0`), every breadcrumb link's house ring and every separator's `aria-hidden`;
                "tidying" to `block`, dropping `max-w-full` or dropping `min-w-0` is a decision, not a
                cleanup.
                AMENDED Phase 88.6.1-55 (R7-M7): until this phase this marker left `min-w-0` out on
                purpose, as inert, and asked for it to be added if a breadcrumb nav ever became a flex
                item. Nothing guarded that condition (register R7-M7), so the trap is removed instead
                of waited for. Plans 88.6.1-16, -52 and -53 added the token to the other four navs and
                each names this marker as the decision it departs from; this amendment makes the
                record match the code. The separator below is hidden from assistive tech in the same
                plan (D-46), so a screen reader no longer reads "greater than" between the crumbs; it
                looks the same. */}
            {/* DECISION Phase 89.6-17 (group-crumbs, R17): GR (owner, 2026-11-22: 'A row stays a row while
                everything in it fits whole. When it does not, items stack. Nothing is squeezed, shrunk,
                cut or broken to avoid stacking.') and the UI-SPEC's row for this breadcrumb (breadcrumb
                items wrap as units): the crumbs are .bb-crumbs items, and the separator ENDS the Home
                item, so the group name is an item of its own with a whole line to itself when it does
                not fit beside 'Home >'. Measured on the real page (2026-11-26, normal text): Home, the
                separator and the name were one run with no place to wrap, so a 259px first word broke
                in a 264px pill at 320 (195px + 64px) and in a 319px pill at 375 (250px + 9px), though a
                line of its own holds it. Found by the sweep's 320 x 568 normal-text cell (row R07-long).
                Chosen OVER the planning page's shape, the separator inside the crumb AFTER it,
                src/app/groupPlanning/page.js ("DECISION Phase 89.6-20 (planning-crumbs)"): the separator
                (8px) and its margin (8px) sit on that crumb's first line, so the same word needs 275px
                of the 264px and still breaks (arithmetic on the measured widths, not a rendered frame
                of that shape); OVER a break opportunity after the separator in that shape (the separator would
                stand alone on a line above the name); OVER a bare break opportunity in the inline run
                (a long name would still wrap inside itself beside 'Home >', not as a unit); and OVER the
                separator as an item of its own (it could start a line). A div and spans OVER an ol and
                li, and the separator still aria-hidden, so what a screen reader hears is unchanged
                (spoken output is Phase 89.8's, SPEC A7). The separator keeps its 8px before it as its
                own margin and gets its 8px after it from the block's column gap, so a name that fits
                beside 'Home >' is pixel-identical; a name that does not moves to the next line whole,
                and the pill is 4px taller there (the block's row gap). The nav's own tokens above are
                untouched. Pinned by src/app/groupHomePage/groupHomePage.identity.test.tsx ("BH-2 (89.6-17 R17): the crumbs are whole items, the separator ends the Home item, and nothing stands before the name in its own item").
                Changing this is a decision, not a cleanup. */}
            <nav aria-label="Breadcrumb" className="mb-4 text-sm bg-surface-elevated px-edge-card py-2 rounded-lg inline-block max-w-full wrap-break-word min-w-0">
                <div className="bb-crumbs">
                    <span>
                        <Link href="/" className="rounded-sm px-1 -mx-1 text-content-link hover:text-content-link-hover transition-colors focus:outline-hidden focus-visible:focus-ring">Home</Link>
                        <span aria-hidden="true" className="text-content-muted ml-2">{'>'}</span>
                    </span>
                    <span>
                        <span aria-current="page" className="text-content-primary font-bold wrap-break-word">{Group?.name || GROUP_PAGE_NAME}</span>
                    </span>
                </div>
            </nav>

            {/* Header — Phase 69-04 layout: ALWAYS stack title row above
                button row (no md:flex-row). Kebab moves into the title row
                so it sits beside the group name at every breakpoint instead
                of wrapping awkwardly under the buttons at narrow widths. */}
            {/* DECISION Phase 87.8 (D-03): the identity header is EXEMPT from the
                phone flatten rule — it keeps its chrome (background colour/cover
                image, rounded-lg) at phone width, chosen OVER applying the flatten
                rule uniformly. This is the one surface where the group's own colour
                rather than the token palette carries identity (UI-SPEC focal-point
                contract): its background IS its depth cue and the surface's anchor,
                and full-bleeding it deletes that anchor. Padding is depth-2
                (12px phone / 24px desktop) only. Removing this exemption is a decision, not a
                cleanup. */}
            {/* The old hardcoded near-black fallback here was a LOCAL patch of
                the D-28 white-card bug: this one surface pinned a dark value
                because the shared fallback resolved to white. Phase 88-22 fixed
                the shared fallback, so the patch drops and the header falls back
                to the themed elevated surface — which also makes it correct in
                light mode, where a hardcoded near-black header was not. */}
            <div
                className={cn(
                    'mb-6 flex flex-col gap-4 p-edge-card md:p-edge-wide rounded-lg relative overflow-visible',
                    // MUTUALLY EXCLUSIVE, never stacked — `bg-surface-elevated`
                    // lives ONLY in the null branch. Compile-verified against
                    // this tree's tailwindcss@4.3.3: `.bg-[var(--group-ground-light)]`
                    // emits at 1426 and `.bg-surface-elevated` at 1549 — same
                    // property, same specificity, so source order wins and a
                    // stacked themed class would paint a coloured group WHITE in
                    // light mode. The inline `style` background this replaces hid
                    // that, because an inline style beats any class.
                    tinted
                        ? 'bg-[var(--group-ground-light)] dark:bg-[var(--group-ground)] [--group-halo:var(--group-ground-light)] dark:[--group-halo:var(--group-ground)]'
                        : 'bg-surface-elevated',
                )}
                style={{
                    ...(tinted && {
                        '--group-ground': ground,
                        '--group-ground-light': tinted,
                    }),
                    /*
                     * DECISION Phase 88.3.1 (plan 09, SPEC Req 4 / UI-SPEC 3.3): the
                     * CARD ink pair rides in the SAME style object as the two grounds,
                     * chosen OVER emitting it at whichever text element consumes it.
                     * The ink and the ground must turn on and off together, and
                     * `groupColourRendering.test.ts` test 9 can only assert that when
                     * both live in one expression — co-location is what makes the
                     * invariant mechanical instead of conventional.
                     *
                     * `surface: 'card'`, not `'tile'`: UI-SPEC 3.3 puts this header in
                     * the CARD bucket, so it takes the preset's stored per-theme ink
                     * (8.00-8.08:1 on its own ground) rather than the tiles' plain
                     * high-contrast poles. `hasBackgroundImage` is passed EXPLICITLY
                     * and is the VALIDATED flag: this is a `.js` file, so an omitted
                     * option degrades silently to `false` — the UNSAFE direction, a
                     * preset's tinted ink painted over a user's photograph.
                     * AMENDED Phase 88.6-41 (W49): the "REJECTED: the raw
                     * `hasHeaderImage`" note that sat here is retired with its
                     * parent two-flag marker. There is no raw flag left to reject
                     * — `hasHeaderImage` IS `!!headerBgImageStyle` now; see the
                     * marker at its declaration, and tests 29/31.
                     *
                     * KNOWN RESIDUAL, recorded so it is not read as an oversight: the
                     * h1 and its subtitle below still fork on `--t-color*` from
                     * `themedTextStyleVars`, so nothing in THIS file consumes the ink
                     * yet — exactly as at `grouplist.js`'s card title, at
                     * `EventDayModal.js`'s title/subtitle and at
                     * `CalendarListView.js`'s row. All four card TITLES are uniform
                     * today; what plan 08 moved onto the ink were the SPEC Req 8 sites
                     * (a theme-token fork keyed on "has a colour"), and this header
                     * has none — its three controls fork on `darkArm`, which is
                     * already ground-derived. Re-inking the titles is a real open
                     * question, it is a FOUR-SITE family rather than a gap in one
                     * file, and it needs its own look at 375px; registered in
                     * `.planning/deferred/phase-88.6.md`. The channel is wired here so
                     * that change is a className edit, not a re-plumb.
                     *
                     * AMENDED Phase 88.9-27 (owner pick O02d1, 88.9-PICKS-B9.json,
                     * 2026-11-07): on the image arm the h1 and stats line fall back to
                     * the --t-* channel's O02d1 values (white, 1.5px black outline
                     * painted first via --t-paint, no shadow), chosen OVER the heavy
                     * blurred shadow + 0.5px stroke; the ink stays off on an image.
                     * AMENDED Phase 88.9-60 (X7): the image arm is T11 (2px, 700, 0.03em).
                     */
                    ...groupInkVars(headerGroundPair, {
                        surface: 'card',
                        hasBackgroundImage: hasHeaderImage,
                    }),
                    ...(hasHeaderImage ? headerBgImageStyle : null),
                    backgroundSize: 'cover',
                    backgroundPosition: 'center',
                    minHeight: '120px',
                }}
            >
                <div
                    // The dim exists to darken a user-chosen colour or cover
                    // image so the title reads over it. With neither, the header
                    // is on a themed surface that already has its contrast — a
                    // wash there just muddies the token (D-28).
                    //
                    // EXTENDED Phase 88.3 (Req 9, UI-SPEC §5.10.3), original
                    // reasoning above KEPT: the same argument now applies to the
                    // COLOURED header in LIGHT mode. A 15% black dim over the
                    // t = 0.70 tint costs ~11.5 L*, which would drag the rendered
                    // ground below Req 9's own `L* >= 75` acceptance — and that
                    // acceptance is measured on the RENDERED PIXEL, so the dim
                    // would fail the requirement rather than merely dull it. The
                    // dim rescues text from a DARK colour or a photo; on a light
                    // tint it only muddies the ground. So three explicit cases:
                    //   (1) background image -> 0.4, INLINE, both themes;
                    //   (2) stored colour, no image -> transparent in light,
                    //       0.15 in dark, via the class below;
                    //   (3) no colour -> transparent in both themes.
                    //
                    // The 0.15 is `dark:bg-[rgb(0_0_0/0.15)]` and NOT Tailwind's
                    // `dark:bg-black/15` shorthand. Compile-verified on
                    // tailwindcss@4.3.3: the slash form on a theme colour emits
                    // `color-mix(in oklab, var(--color-black) 15%, transparent)`,
                    // which Chromium serialises back as `color(srgb …)`/`oklab(…)`
                    // — not `rgba()`. The bracketed value emits a plain
                    // `rgb(0 0 0/0.15)`, which is what plan 12's rendered-alpha
                    // probe reads. It is also NEVER an inline value: an inline
                    // declaration outranks a `dark:` class, so an inline
                    // `'transparent'` on this property would win in both themes
                    // and silently delete the dark dim. The guard is `tinted`,
                    // not raw `headerBgColor`, so a legacy non-hex colour is
                    // "no colour" here too — same rule as the ground above.
                    //
                    // AMENDED Phase 88.6-41 (W49): both cases now gate on the
                    // VALIDATED `hasHeaderImage`, never the raw URL. The three
                    // cases are UNCHANGED as cases; what changed is which case an
                    // invalid URL lands in. An invalid-URL group WITH a stored
                    // colour was in case (1) (inline 0.4, both themes) and is now
                    // in case (2) (transparent light / `dark:` 0.15). That is a
                    // SWAP, and the arriving half is `dark:`-only — a light-mode
                    // "no 0.4 dim" assertion can never observe it, which is why
                    // the rendered check reads the class in dark mode too.
                    // The class-vs-inline split is PRESERVED exactly: the 0.15
                    // stays a `dark:` class and is never an inline value.
                    //
                    // AMENDED Phase 88.9-27 (owner ruling O21b, chat 2026-11-07 6:18 PM
                    // Pacific, UI-SPEC round-2 (d) O-21; with pick O02d1,
                    // 88.9-PICKS-B9.json): case (1) paints NO dim, chosen OVER the
                    // shipped 0.4 black in both themes - the photo shows at full
                    // strength and the title + stats carry their own outline (2px since 88.9-60 X7).
                    // Cases (2) and (3) are unchanged; the 0.15 stays a dark-only class
                    // and is never inline.
                    className={
                        tinted && !hasHeaderImage
                            ? 'dark:bg-[rgb(0_0_0/0.15)]'
                            : undefined
                    }
                    style={{
                        position: 'absolute',
                        top: 0,
                        left: 0,
                        right: 0,
                        bottom: 0,
                        zIndex: 0,
                        borderRadius: 'inherit',
                    }}
                />
                {/* z-30, not z-10: this row hosts the kebab dropdown, and its z-index
                    is a STACKING CONTEXT for everything inside — the sibling CTA row
                    below is z-20, so at z-10 the open dropdown painted underneath
                    "Manage Members" at phone width (87.8-13 walkthrough F-5). */}
                {/* DECISION Phase 89.6-17 (title-icon): GR (owner, 2026-11-22: 'A row stays a row while
                    everything in it fits whole. When it does not, items stack.') with HR-5: the group icon
                    is not drawn while the row is narrower than picture, gaps, a 7.5rem title and the 44px
                    gear (13rem + 44px on a phone, 14.5rem + 44px from md); the h1 is its text twin.
                    Chosen OVER wrapping the icon onto its own line (a 128px picture alone above the title
                    at 320 / 200%) because the owner ruled Drop for every picture beside words at large
                    text (S2 first look; R4 C3: lose the picture at the large text), and OVER shrinking the
                    icon (P1). The row is a bb-row so the gear moves under the title instead of squeezing
                    it; items-center is kept (bb-row's own alignment is flex-start). min-w-0 stays on the
                    row (a container, not text); the title column carries no min-width (HR-2). Normal
                    text is pixel-identical at 320 and 375 (at 320 / 100% the row is 264px against the
                    252px threshold). Changing this is a decision, not a cleanup. */}
                <div className="bb-row items-center gap-3 md:gap-4 relative z-30 flex-1 min-w-0 @container/group-title">
                    {Group?.profile_picture_url && (
                        <div className="max-md:@max-[calc(13rem_+_44px)]/group-title:hidden md:@max-[calc(14.5rem_+_44px)]/group-title:hidden w-16 h-16 md:w-20 md:h-20 rounded-full bg-surface-card flex items-center justify-center text-2xl md:text-4xl shrink-0 overflow-hidden border-2 md:border-4 border-surface-card shadow-theme-lg">
                            {Group.profile_picture_url.startsWith('http') || Group.profile_picture_url.startsWith('/') ? (
                                <SafeImage
                                    src={Group.profile_picture_url}
                                    alt={Group.name}
                                    fallbackIcon="👥"
                                    className="w-full h-full object-cover"
                                />
                            ) : (
                                <span>{Group.profile_picture_url}</span>
                            )}
                        </div>
                    )}
                    <div className="bb-row-text">
                        {/* DECISION Phase 88-24 (Req 2 / UI-SPEC §4.1): the page title is
                            `text-3xl` at EVERY width, chosen OVER the shipped
                            `text-2xl md:text-3xl`. A heading that grows at a breakpoint is a
                            second type scale — the same reasoning 88-19 recorded when it
                            removed the md:-prefixed heading sizes from userProfile. This is a
                            visible +6px on phone, and it is the intended direction: userProfile
                            (its `<Heading ref={profileHeadingRef} level={1} size="display"` title) and
                            gameDetail (its `level={1}` `size="display"` titles) both already render their h1 at 30px
                            unconditionally, so this surface was the last outlier. `wrap-break-word`
                            is what keeps a long group name safe at 375px and must stay. */}
                        <Heading
                            level={1}
                            size="display"
                            /* `size="display"` IS `text-3xl` + 700 — no rung movement, so no
                               visible delta. The two ARBITRARY `[font-weight:var(--t-weight*)]`
                               declarations STAY and are load-bearing: they are the ground-derived
                               weight `getTextStyle` computes for a title over a photograph, and
                               tailwind-merge does not treat an arbitrary PROPERTY as conflicting
                               with `font-bold`, so both emit exactly as they do today and the
                               later one wins. `wrap-break-word` is dropped for the primitive's
                               own `wrap-anywhere`, the same trade plans 17-19 made on every
                               migrated heading. */
                            className="[color:var(--t-color-l)] dark:[color:var(--t-color)] [text-shadow:var(--t-shadow-l)] dark:[text-shadow:var(--t-shadow)] [-webkit-text-stroke:var(--t-stroke-l)] dark:[-webkit-text-stroke:var(--t-stroke)] [font-weight:var(--t-weight-l)] dark:[font-weight:var(--t-weight)] [paint-order:var(--t-paint-l,normal)] dark:[paint-order:var(--t-paint,normal)] [letter-spacing:var(--t-track-l,normal)] dark:[letter-spacing:var(--t-track,normal)]"
                            style={headerTitleVars}
                        >
                            {Group?.name || GROUP_PAGE_NAME}
                        </Heading>
                        <p
                            className="mt-1 [color:var(--t-color-l)] dark:[color:var(--t-color)] [text-shadow:var(--t-shadow-l)] dark:[text-shadow:var(--t-shadow)] [-webkit-text-stroke:var(--t-stroke-l)] dark:[-webkit-text-stroke:var(--t-stroke)] [font-weight:var(--t-weight-l)] dark:[font-weight:var(--t-weight)] [paint-order:var(--t-paint-l,normal)] dark:[paint-order:var(--t-paint,normal)] [letter-spacing:var(--t-track-l,normal)] dark:[letter-spacing:var(--t-track,normal)]"
                            style={headerSubtitleVars}
                        >
                            {gamesList.length} {gamesList.length === 1 ? 'game' : 'games'} played
                            {UserList && UserList.length > 0 && (
                                <span className="ml-2">• {UserList.length} {UserList.length === 1 ? 'member' : 'members'}</span>
                            )}
                        </p>
                    </div>
                    {/* Kebab lives in the title row at every breakpoint so it
                        sits beside the group name (CONTEXT D-LEAVE-01 entry to
                        GroupSettings). Active members only.

                        ——— AMENDED Phase 88.6-21 (D-31), the line above KEPT AS HISTORY ———

                        "Active members only" IS SUPERSEDED, not contradicted: the entry is now
                        OWNER/ADMIN only. Owner ruling 2026-08-27, phone UAT test 6, option 1. The
                        single item is "Group settings", whose SAVE the backend 403s for anyone
                        else (`routes/groups.js`'s `router.put('/:group_id/settings'` handler, the refusal at anchor `Only owners and admins can update group settings`), so an active
                        member was being offered an action that could only end in a failure toast.
                        The expression matches the one `grouplist.js` already ships for the same
                        decision (`canEdit = userRole === 'owner' || userRole === 'admin'`).

                        THIS GATE IS PRESENTATION ONLY. The BACKEND 403 remains the authorization
                        control and must never be "simplified away" on the strength of this line —
                        a UI gate mistaken for authorization is a real privilege defect
                        (T-88.6-54). The 403's user-facing copy is `MESSAGE_BY_CODE.forbidden`
                        (`useFetchErrorState.ts`, anchor `forbidden: "You don't have access to this.`, already ratified — no new string), routed and
                        asserted by plan 88.6-20 at `GroupSettings.js`'s settings-save catch, not
                        here. That path stays reachable: the role can change after the modal
                        renders (SPEC Edge Coverage, `ordering / R1`).

                        The WRAPPER is the gate, deliberately. Plan 16's
                        zero-items-renders-no-trigger rule still holds as a rule (UI-SPEC §9 / §7.3)
                        but is NOT what is relied on here — in plan 18's own words, so this phase
                        ships one posture on the question, "that rule is a TEST CONTRACT, not an
                        authorization gate, and keeping the wrapper is cheaper than depending on
                        it".

                        IT STRANDS NOBODY. Leave Group lives in Manage Members
                        (`ManageMembers.js`, anchor `{isCurrentUser && !isOwner && (`, rendered for `isCurrentUser && !isOwner`),
                        whose opener sits under the same active-member gate in the CTA row below
                        and is reachable by every active member.

                        The TRIGGER stays swappable — Phase 88.9 owns replacing it with a gear
                        glyph, and this phase changes only what plan 16's component change brings.
                        Widening this gate back to any active member is a decision, not a cleanup.

                        AMENDED Phase 88.6.1-55 (W051, LATENT-AND-DEAD-RULING): until this phase the
                        item list repeated the owner/admin check inside the wrapper. Under the
                        wrapper that inner check could never be false, so it was deleted as dead code
                        (owner ruling 2026-10-03, TIDY). The wrapper stays, because dropping it too
                        would lean on KebabMenu's zero-items rule, which this marker refuses to treat
                        as a gate. REJECTED: leaving the dead arm in place (the 88.6 review's "none
                        needed") — it read as a half-finished refactor.

                        AMENDED Phase 88.9-31 (owner pick F5b, 88.9-PICKS-B5.json, 2026-11-07 1:08 AM
                        Pacific): the swappable trigger is now the gear button below, chosen OVER the
                        one-item kebab; the wrapper and everything this block says about it stand. */}
                    {/* DECISION Phase 88.9-31 F5b (owner pick F5b, 88.9-PICKS-B5.json): a raw bordered
                        button gear (lucide Settings 20px, aria-label Group settings, 44x44,
                        bg-surface-elevated fill and border-line-control edge) chosen OVER the one-item
                        KebabMenu (a menu for one action) and OVER Button variant secondary size icon (on a
                        .btn the border utility and the elevated fill both lose to the unlayered .btn and
                        .btn-secondary rules, Pitfall 2); the home cog is the same raw-button idiom, so both
                        gears are one look. The canEditGroup wrapper stays the gate, per the leaked-action
                        rule in src/app/gameDetail/page.js ("gate not written into the array is a LEAKED action").
                        Changing either is a decision, not a cleanup.
                        AMENDED Phase 88.9-69 (gear hover, 88.9-64 hand-off d): the hover is the secondary pair (light darkens to #cdc1b4, dark lightens to purple-700) by 64's rule, chosen OVER the surface-hover wash (2.35 light, 0 dark). The rest look stands; since 59 X8 the gears share shape, not colour.
                        The two numbers are the old hover's step from rest in L*; the new step is 21.30
                        in light and 10.27 in dark, the icon stays over 7:1 on the hovered fill, and the
                        hovered fill stands at least 1.30 off every preset header ground (the token
                        contrast suite's Gear hover test holds all 18 arms).
                        AMENDED Phase 88.9-52 (W5): in DARK the edge is the card line (purple-700), chosen OVER the control edge, which is transparent there (on the plain header the fill IS the header, 1.00, and on the green header 1.00, so the gear showed as a bare cog) and OVER the strong line (rejected for the home cog as a 3:1 neutral border). 1.45 on the plain header, 1.45-1.98 on the eight preset grounds; the light control edge reads 1.60 and does not move. On hover the fill reaches the edge colour, so the box fills in.
                        AMENDED Phase 89.6-17 (O-9b): owner pick O-9b = B, 2026-11-22 ('The Home gear's look: blue box, white cog'): the gear wears the Home gear's fill, hover, ink and edge tokens, chosen OVER the neutral elevated box; and owner pick O-M4 = Fixed+ ('The box stays 44px, and the icon inside grows with the text up to 32px'): the box is held at its normal-text 44 x 44 in px and the cog follows the text. The 88.9-69 hover pair and the 88.9-52 W5 dark edge above are superseded by the Home pair (measured: step 10.27 L* light, 7.03 dark; icon 6.00 or more; hover 1.88 or more off every flat header ground). 44px, not the Home gear's 46: this gear's own normal-text size is held. Changing it is a decision, not a cleanup. */}
                    {canEditGroup && (
                        <div className="bb-row-end relative z-20">
                            <button
                                type="button"
                                onClick={() => setShowGroupSettings(true)}
                                aria-label="Group settings"
                                // One FULL literal per arm (the 88.9 halo fleet rule cascadeOrder test 12 reads):
                                // the tinted arm's halo is the host's --group-halo, the untinted arm's the elevated
                                // header it sits on.
                                // AMENDED Phase 89.6-13: owner pick O-1 = B retired the halo, so the arms were
                                // identical and collapsed into one literal; the collapse IS this decision.
                                className="inline-flex items-center justify-center min-h-[44px] min-w-[44px] bg-btn-gear hover:bg-btn-gear-hover text-btn-primary-text border border-transparent dark:border-btn-primary rounded-btn active:opacity-75 transition-colors focus:outline-hidden focus-visible:focus-ring"
                            >
                                <Icon name="Settings" size={20} followText />
                            </button>
                        </div>
                    )}
                </div>
                {/* DECISION Phase 88.3 (D-10 / OI-6): all three controls in this row
                    branch on `darkArm = !ground || isDarkBackground(ground)`, where
                    `ground` is the STORED hex gated on the tint parsing (see the ground
                    block above). The `dark:`-prefixed classes are appended only on the
                    dark arm; the light-arm classes are always present. No `useTheme` —
                    the theme half rides the cascade, exactly as the ground does.

                    REJECTED, and both matter:
                      - keying off "the group HAS no colour", which is what shipped. That
                        is why `text-white border-2 border-white/30` over an inline
                        `rgba(255,255,255,0.1)` wash rendered INVISIBLE the moment 88-22
                        made an uncoloured header white in light mode.
                      - a `data-ground` CSS attribute selector. It is a new unlayered-
                        override idiom aimed at a primitive Phase 88.6 is already
                        migrating; revisit it there as a `Button` `onGround`/inverse
                        variant, not here.
                      - a bare `isDarkBackground(ground)` with no null rule — see the
                        `darkArm` comment above for why that is a silent regression.

                    OI-6 (owner-ruled 2026-08-25), fixed here under "converge while you
                    are in the file": the Add-New-Game-Event fill was `var(--amber-600)`
                    with white text — 3.19:1, FAILING in BOTH themes since before this
                    phase, i.e. pre-existing and not caused by Req 9. It is now
                    `var(--amber-700)`, 5.02:1. `amber-800` (7.09:1) was offered and
                    REJECTED by the owner as too dark.

                    THE BORDERS ARE GONE, and that is not a style tidy: `globals.css`'s
                    unlayered `.btn { border: none }` beats every `@layer utilities`
                    border class, so `border-2 border-white/30` (Manage Members),
                    `border-2 border-white/20` (Plan Game Session) and
                    `border-2 border-amber-400/40 hover:border-amber-400/60` (Add New
                    Game Event) rendered NOTHING on this row and had done for as long as
                    `.btn` has been unlayered. Keeping a white border declaration on a
                    control that now sits on a WHITE header would have read as intent to
                    a future editor. A real border/ring model for `.btn` is Phase 88.6's
                    `Button` migration to own; this plan asserts no border ratio.
                    In their place all three carry an AUTHOR FOCUS RING —
                    `focus:outline-hidden focus-visible:ring-2 focus-visible:ring-focus-ring
                    focus-visible:ring-offset-2`. `.btn` defines no `focus-visible` style
                    and there is no global one, so this was the only keyboard affordance
                    missing. It does NOT fork on `darkArm`: `--color-focus-ring` is
                    purple-700 in light and amber-400 in dark, so the token carries the
                    theme itself.

                    NOTE on the inline-boxShadow marker below (preserved verbatim, do not
                    edit it): its "the ring survives as `ring-2 ring-white/15`" is now
                    true in DARK ONLY. On the light arm that ring measures 1.28:1 on the
                    t = 0.70 tint — invisible — so it drops there and the focus ring takes
                    its place. The dark arm keeps it as `dark:ring-2 dark:ring-white/15`:
                    RENDERED-EQUIVALENT to what shipped, not byte-identical.

                    LIMIT, recorded because it is the thing that will break first: the
                    light arm's `text-content-primary` and `hover:bg-surface-hover` are
                    THEME tokens, not ground-derived. They are correct today only because
                    every shipped preset is dark, so `darkArm` is `true` for all eight of
                    `DEFAULT_BACKGROUND_COLORS` — plan 10's `colorUtils.test.ts` pins all
                    eight as `isDarkBackground === true`, so a future LIGHT preset reds
                    that test before it ever reaches this header. If one ships, the
                    upgrade path is the ground-derived pole — `getContrastColor(ground)`
                    handed to CSS as a custom property, the same indirection the title
                    already uses above — NOT a theme-token swap.

                    ——— AMENDED Phase 88.3.1 (plan 09), the LIMIT above KEPT AS HISTORY ———

                    THE LIMIT'S PREMISE NEEDED CORRECTING, NOT ITS CONCLUSION. Its
                    sentence "every shipped preset is dark, so `darkArm` is `true` for
                    all eight of `DEFAULT_BACKGROUND_COLORS`" is false AS WRITTEN after
                    this phase: that array no longer exists, and each preset now carries
                    TWO values — a dark band and a light surface
                    (`lib/groupColourPresets.ts`). Read literally it would send a future
                    reader looking for a light preset that "reaches this header", and
                    there is one in the table.

                    THE CORRECTED PREMISE: every shipped preset's DARK BAND is dark
                    (W3C brightness 32-47, `getBrightness` <= 128 for all eight, pinned
                    by `groupColourPresets.test.ts`), and `ground` is the DARK BAND —
                    `resolveGroupGround(...).dark`. So `darkArm` is still `true` for all
                    eight and the LIMIT still does not fire. The light surface is only
                    ever painted in LIGHT mode, where the light-arm classes are the ones
                    present, so the theme token and the rendered ground still agree.
                    `darkArm` is therefore BYTE-UNCHANGED by this plan — deliberately.

                    THE GUARD IT NAMES SURVIVES. `colorUtils.test.ts`'s dark-ground
                    tripwire was RE-PINNED to `p.dark` by plan 88.3.1-06 rather than
                    deleted, so a future preset whose DARK band stopped being dark still
                    reds there before it ever reaches this header. And the stated upgrade
                    path — a ground-derived pole handed to CSS as a custom property, NOT
                    a theme-token swap — is unchanged and is still the right one.

                    WHAT WOULD ACTUALLY FIRE IT, so the residual is named rather than
                    implied: a LEGACY light stored hex, which resolves through the
                    compatibility path with `ground` = that light hex. SPEC Req 6's
                    migration removes every one of those from the estate, which is why
                    this is a corrected premise and not an open defect.

                    Any of this is a decision, not a cleanup. */}
                <div className="flex flex-col sm:flex-row gap-2 sm:gap-3 relative z-20 w-full shrink-0 items-stretch sm:items-center sm:justify-end">
                    {userRole && userRole !== 'pending' && (
                        /* DECISION Phase 88.3-16 (owner ruling 2, research-checked 2026-08-27):
                           the LIGHT arm of this control now carries an 80% WHITE WASH plus a 1px
                           RING — `bg-white/80 ring-1 dark:ring-0`. Req 12 test 7,
                           verbatim: "I can read the words, but I can't see a button there. All other
                           buttons are readable." Before this it had no bg and no border at all: the
                           resting shadow was its only edge and Req 3 removed it.

                           THIS ELEMENT RENDERS ON TWO GROUNDS and both are measured (2026-08-27,
                           `src/lib/wcag.ts`), because `darkArm` is true for all eight presets so the
                           LIGHT arm is what an UNCOLOURED header gets as well as a tinted one:
                             - on the eight t = 0.70 tints, the composited wash vs the tint measures
                               1.634 (Forest) - 1.716 (Wine), Navy 1.660 — the wash IS the boundary;
                             - on the WHITE uncoloured header the wash composites to white and
                               contributes NOTHING (1.00), so the RING is the only cue there:
                               warm-300 vs #ffffff = 1.595. That is the shipped Geist / Fluent / Ant /
                               shadcn-outline pattern (white fill + a 1.20-1.53 hairline), and it is
                               why the treatment is a wash AND a ring rather than either alone;
                             - ring vs the composited wash: 1.418-1.432, inside the shipped
                               1.20-1.57 neutral-border band;
                             - DISCLOSURE, not a floor: ring vs the raw tint is only 1.141-1.209. The
                               ring is an inner edge ON the wash, not a boundary against the tint.
                               Do not read that number as the tint boundary — the wash's own 1.66 is;
                             - text `text-content-primary` (warm-900) on the composited wash:
                               15.97-16.12. The wash did not hurt the label.

                           HOVER IS A DIFFERENT GROUND and is deliberately left alone.
                           `hover:bg-surface-hover` is (0,2,0) and beats the base `bg-white/80` at
                           (0,1,0), so on hover the fill becomes the OPAQUE `--color-bg-hover`
                           (warm-50), not the wash every number above measures: ring 1.505, text
                           16.949 there. Changing it would repaint a surface the owner has not been
                           asked about, including on the white header. It is emitted inside
                           `@media (hover: hover)`, so it is desktop-only and INERT on the phone lane
                           — it cannot affect the Req 12 phone re-check. If the wash should ever
                           persist under the pointer, the recorded step is `hover:bg-white/90`.
                           AMENDED Phase 88.9-64 (X30): the owner was asked (52-X30, 2026-11-12); light
                           arms now take the secondary hover.

                           REJECTED, and each matters:
                             - a >= 3:1 NEUTRAL BORDER (`border-line-strong` / warm-500). This is the
                               substitution the FIRST version of this plan proposed, and the research
                               check killed it: 0 of 13 shipped systems put a >= 3:1 neutral border on
                               a neutral fill, the shipped band is 1.20-1.57, and warm-500 is 2.3x the
                               strongest shipped neutral border
                               (`LIGHT-MODE-SECONDARY-BUTTONS-SURVEY-2026-08-27.md`). "Measure upward
                               until 3:1" is withdrawn, not deferred.
                             - a BORDER instead of a ring. `.btn { border: none }` is unlayered and
                               eats every border utility on this element (see the D-10 marker above);
                               `ring-*` compiles to `box-shadow`, which that reset cannot defeat.
                               Compile receipt (tailwindcss@4.3.3, 2026-08-27): `.ring-1` emits
                               `box-shadow: var(--tw-inset-shadow), var(--tw-inset-ring-shadow),
                               var(--tw-ring-offset-shadow), var(--tw-ring-shadow), var(--tw-shadow)`
                               — the SAME list `.shadow-theme-md` writes, so the existing
                               `shadow-theme-md` composes with the ring instead of being replaced.
                               `.focus-visible\:ring-2:focus-visible` is (0,2,0) and emits after
                               `.ring-1` (0,1,0), so the FOCUS ring still wins when focused; and
                               `.dark\:ring-0:where(.dark, .dark *)` is (0,1,0) emitted after
                               `.ring-1`, so the dark arm renders byte-equivalent to what shipped.
                               Verified from the emitted CSS, not assumed.
                             - RESTORING THE RESTING SHADOW. Req 3 / OI-2 stands; the owner did not
                               reject the shadow removal, he reported its consequence.
                             - a `data-ground` CSS attribute selector — already rejected at the D-10
                               marker above and still rejected here, for the same reason.
                             - an OPAQUE light-arm FILL (`bg-btn-secondary`, warm-200). This is the
                               recorded NEXT STEP, not a discarded idea: it would make this control
                               consistent with `.btn-secondary` and reads 1.31 on the white header
                               instead of leaning on the ring. Reach for it if the phone re-check
                               still says "no button there".
                               AMENDED Phase 88.3-18 (owner ruling 1c, 2026-08-28): it STAYS a
                               recorded next step — only its numbers move. `--color-btn-secondary-bg`
                               is now **warm-100** (ruling 1c moved the page off that hex; see the
                               `.btn-secondary` marker in `globals.css` for why that is not a
                               reverted fix), so this alternative would read **1.1330** on the white
                               header, not 1.31 — i.e. a WEAKER opaque cue than when this bullet was
                               written. That makes the ring this control actually ships more
                               defensible, not less. Nothing here changed in code.
                               AMENDED Phase 88.9-64 (X9): TAKEN on the image arm only.

                           Phase 88.6's `Button` migration still owns the real border/ring MODEL;
                           this is an interim per-site edge. Changing it is a decision, not a
                           cleanup. */
                        /* ——— AMENDED Phase 88.6-21 (task 2, UI-SPEC §3.2's `btn`-alone-with-token-utilities row), everything
                           above KEPT AS HISTORY ———

                           THIS CONTROL IS NOW A `<Button variant="ghost">`, AND EVERY EDGE
                           TREATMENT THE MARKER ABOVE DESCRIBES SURVIVES IT. `bg-white/80`,
                           `ring-1 ring-line-control`, `dark:ring-0` and the whole dark arm move
                           onto `<Button className>` unchanged and win through `cn`'s
                           tailwind-merge last-wins, exactly as §3.2's `btn`-alone row says. Every
                           ratio measured above is therefore still the shipped ratio.

                           `variant="secondary"` was NOT available: the opaque `bg-btn-secondary`
                           alternative is the RECORDED NEXT STEP priced at 1.1330 in the bullet
                           above, i.e. a WEAKER cue than the ring, and taking it here would have
                           been the rejected arm of ruling 2. `variant="primary"` is forbidden for
                           a bare `.btn` outright (§3.2, "A bare `.btn` NEVER maps to `variant="primary"`").

                           FOUR MECHANICAL CHANGES, each of which touches something this marker
                           states, so each is recorded rather than left to be discovered:

                             1. `hover:bg-surface-hover` is DELETED from the call site. It is not
                                lost — `variant="ghost"` supplies the byte-equal
                                `enabled-hover:bg-surface-hover` from the cva variant map. The
                                spelling had to change: `enabled-hover` excludes `:disabled` and
                                `[aria-disabled]`, and a bare `hover:` left beside it would not
                                de-dupe under tailwind-merge, so both would survive.
                                AMENDED Phase 88.9-64 (X30): the call site sets the hover;
                                tailwind-merge drops the ghost one. Item 2 stands.
                                AMENDED Phase 88.9-52 (R8c, owner 2026-11-17): the ghost variant's hover is no longer the class named in this item. It is `enabled-hover:bg-surface-ghost-hover`, the ghost family's own key:
                                src/components/ui/Button.tsx ("the hover fill is the ghost family's")
                                Nothing changes on this control: its call-site hover (X30, above and at the className below) is kept by that recorded decision and still replaces the ghost one in the merge. The X30 marker's ghost-hover numbers measured the former shared wash.
                             2. `dark:hover:bg-white/20` becomes `dark:enabled-hover:bg-white/20`,
                                and this one is LOAD-BEARING rather than tidy. `enabled-hover`
                                compiles to `&:not(:disabled):not([aria-disabled='true']):hover`
                                — (0,4,0). The dark variant is `:where(.dark, *)`, which is
                                zero-specificity, so the old `dark:hover:` form is (0,2,0) and
                                would now LOSE to the ghost variant's hover in dark mode: the 10%
                                -> 20% white wash would have silently become the light-theme
                                surface token. Verified against the compiled stylesheet, not
                                reasoned from the class names.
                             3. The per-site focus ring is DELETED — `A-2 ARM A` (owner ruling
                                2026-09-15) puts the `.btn` family's ring in `Button.tsx`'s cva
                                base and forbids a second expression of it. `cascadeOrder.test.ts`
                                keeps the half-migration (class string kept, ring dropped) red.
                             4. `px-4 py-2 md:px-6 md:py-3`, `rounded-btn` and `transition-all`
                                are DELETED as dead: `.btn` declares `padding`, `border-radius`
                                and `transition` UNLAYERED (`globals.css`, the unlayered `.btn {` block), so no
                                `@layer utilities` class of any of the three ever painted here.
                                `transition-all` in particular is worth naming: the hover fill
                                DOES transition, from `.btn`'s own
                                `transition: var(--theme-transition)` (the same `.btn {` block —
                                background-color, color, border-color, box-shadow), never from
                                this class.

                           `shadow-theme-md` STAYS and gains NO hover pin: the base emits
                           `enabled-hover:shadow-theme-md`, so hover resolves to the SAME tier it
                           rests at. Measured-safe, and `shadowTier.test.ts` test 8 is the shipped
                           negative control for exactly that. */
                        <Button
                            variant="ghost"
                            onClick={() => setMemberModal(true)}
                            className={
                                // DECISION Phase 89.6-06 (cta-label-wrap): no whitespace-nowrap on this button, chosen
                                // OVER the nowrap this string led with. A Button's text now sits in span.bb-label,
                                // which may shrink to its control; under nowrap the words could not wrap inside it, so
                                // at 320 wide with text at 200% the label ran 66px past the button's right edge and the
                                // page scrolled sideways by 10px (measured 2026-11-24, and red in CI run 45397745120:
                                // e2e/group-home-games-refresh.spec.ts ("R4-A3 (88.9-52)")). Without it the label wraps
                                // as whole words inside the button (GR: a label wraps inside its control, never spills).
                                // Normal text is unchanged: the label is one line at 320, 375, 640 and 1280 wide, and
                                // the button's box is the same before and after. The Create Event button below follows
                                // the same rule. Re-adding nowrap here is a decision, not a cleanup.
                                'text-content-primary bg-white/80 ring-1 ring-line-control dark:ring-0 ' +
                                'shadow-theme-md' +
                                // DECISION Phase 88.9-12 T1 (census B098-B100, owner option (a)): the three
                                // header Buttons fork their halo on `tinted`, the same test that picks the
                                // header ground above. Untinted: the elevated halo, the ground they sit on.
                                // Tinted: NO override, keeping the Button default card halo, chosen OVER a
                                // group-colour halo — the ground is a runtime user hex with no token, and the
                                // card halo clears 3:1 against the ring in both themes (census, halo-approximate).
                                // Adding the elevated halo to the tinted arm too is a decision, not a cleanup.
                                // AMENDED Phase 88.9-31 (owner pick B2a, 88.9-PICKS-B1.json, 2026-11-04): the tinted
                                // arm now takes the group halo (the host's --group-halo is the light tint in light,
                                // the stored ground in dark, through the @theme key surface-group-halo), chosen OVER
                                // the Button default card halo (band against the tint, UI-SPEC R2-66); the untinted
                                // elevated arm is unchanged.
                                // AMENDED Phase 89.6-13 (codemod): owner pick O-1 = B, 2026-11-22 retired the halo,
                                // so both arms emptied and the fork was removed; the three header Buttons take the
                                // focus-ring utility from the Button base on either ground.
                                // The 10% white wash moves from an inline `style` to
                                // `dark:bg-white/10`, because an inline declaration cannot
                                // be forked by a `dark:` class. On a light ground it was
                                // invisible, and it is what made this control disappear.
                                // `backdrop-blur-xs` comes with it: it only ever did
                                // visible work over that translucent wash or an image.
                                // DECISION Phase 88.9-27 (owner ruling 88.9-RULINGS.md R-P4, 2026-11-08; MED-66
                                // option A): on the IMAGE arm Manage Members takes the opaque elevated surface in
                                // dark, chosen OVER the translucent 10% white wash and blur, which over a white
                                // photo leaves white ink at 1.00:1 now that O21b removed the photo dim; warm-50 on
                                // purple-800 is 10.64:1 on any photo. REJECTED: a scrim behind the row (a black
                                // wash drops the light-mode ink it sits under). The image arm is tested BEFORE the
                                // D-10 darkArm fork, which still decides every no-image header. No-image arms keep
                                // the owner-ruled wash byte for byte. Changing this is a decision, not a cleanup.
                                // AMENDED Phase 88.9-64 (X9, owner RULED solid 2026-11-11): the image arm is opaque in
                                // BOTH themes, the secondary button's fill, hover and own edge (dark rest unchanged),
                                // chosen OVER the 80% white wash (on a white photo the ring was the only cue) and OVER
                                // elevated white in light (no token gives it a visible hover). A failed picture is the
                                // no-image arm (88.9-60). No-image arms keep the D-10 / 88.3-16 wash and ring (X31b
                                // dropped).
                                // HOW the image arm wins: its fill, hover and ring-colour classes come after the shared
                                // string above, so tailwind-merge keeps them and drops the wash and the shared ring
                                // colour; the shared string itself is not edited. The dark elevated-surface class is
                                // gone from this arm because the secondary fill is that same purple-800 in dark.
                                // DECISION Phase 88.9-64 (X30 + X31 direction, owner 2026-11-12: let manage members darken
                                // or lighten as needed): every arm hovers by ΔL* at least 4.0 (tokenContrast test 1's
                                // ladder step, pinned X30 (88.9)), label at least 4.5. Light arms DARKEN to the secondary
                                // hover (lightening has at most ΔL* 2.56 of room); dark arms LIGHTEN (photo purple-800 to
                                // purple-700; no photo the D-10 wash, unchanged). Chosen OVER one direction for all arms
                                // and OVER the ghost hover (ΔL* 2.35 or less; 0 on the dark photo arm). This control
                                // becomes the Members tab in Phase 88.9.1 (UI-SPEC R2-79): polish it there. Changing a
                                // direction is a decision, not a cleanup.
                                (hasHeaderImage
                                    ? ' bg-btn-secondary enabled-hover:bg-btn-secondary-hover ring-line-btn-secondary'
                                    : ' enabled-hover:bg-btn-secondary-hover' + (darkArm
                                        ? ' dark:text-white dark:bg-white/10 dark:enabled-hover:bg-white/20 dark:backdrop-blur-xs'
                                        : ''))
                            }
                        >
                            Manage Members
                        </Button>
                    )}
                    {/* DECISION Phase 87.8 (D-13/D-14/AF-2): SPEC R4 re-census names this the groupHomePage primary CTA (~37px: the px/py utilities here are DEAD — unlayered `.btn` padding beats layered utilities). Per-CTA `min-h-11` (44px) chosen OVER a global `.btn` min-height floor (rejected — would distort ~15 compact/icon `.btn` sites, AF-2); 44px OVER Material's 48dp (declined, D-14). Global `.btn` sizing is Phase 88's (DEF-1). No `min-w-11`: wide text link.  ——— AMENDED Phase 88-28 (D-36), original reasoning above KEPT AS HISTORY: the global-floor question this marker parks with Phase 88 (DEF-1) IS NOW ANSWERED, and the answer is a SPLIT, not a yes or a no. TAKEN: a PHONE-ONLY floor — unlayered `.btn { min-height: 2.75rem }` inside `@media (width < 48rem)` in globals.css, with an unlayered `.btn-compact` opt-out authored AFTER it (so it wins) and applied to the two `w-8 h-8` steppers in `BrowseMoreModal.js`. That opt-out is precisely what the "would distort ~15 compact/icon sites" objection above bought: the objection was correct, and it shaped the fix rather than blocking it. STILL REJECTED: the ALL-VIEWPORT floor, for that same reason. CONSEQUENCE, and the reason this line must not be tidied away: desktop `.btn` still renders ~37px and will until the Button-primitive migration reaches it (residual census, plan 88-31). So this per-CTA `min-h-11` is NOT made redundant by the global rule — below `md` the two agree, at `md`+ this is the ONLY thing holding the CTA at 44px. Deleting it because "there is a floor now" would silently shrink this control on desktop. That is a decision, not a cleanup.  ——— AMENDED Phase 88.6 (D-09), original reasoning above KEPT AS HISTORY: the desktop half is now ANSWERED, and again by a split. TAKEN: `min-h-11` on the `Button` primitive's cva base (`src/components/ui/Button.tsx`), which reaches every viewport width. STILL REJECTED: the ALL-VIEWPORT floor on the `.btn` CLASS — `globals.css`'s `@media (width < 48rem)` rule is unwidened (`globals.css`, the `.btn { min-height: 2.75rem; }` rule inside it, reasoning in the D-36 marker above it), because square-by-design controls wear `.btn` and a class-level floor would deform them. That is why both halves of this marker are still literally true: the rejection is about a rule on the CLASS; the new floor is on the PRIMITIVE, which only opted-in elements get. CONSEQUENCE: this per-CTA `min-h-11` becomes redundant ONLY once this element is a `<Button>`. Until this file's own migration sweep lands, deleting it still shrinks this control on desktop. When the sweep does land, dropping it is correct and is part of that commit — not a separate cleanup, and not something to do from here. ——— AMENDED Phase 88.9-52 (R4 C2, owner 2026-11-18), everything above KEPT AS HISTORY: the `.btn-compact` opt-out this marker names is RETIRED (src/app/globals.css ("the stepper opt-out is RETIRED")). Its only two wearers, the BrowseMoreModal player-count steppers, are 44x44 squares now, chosen OVER keeping them at 32x32 (REJECTED: two small targets 4px apart; this marker family only ever weighed a 32x44 lozenge, never a 44 square). NOTHING about THIS control changes: the phone floor on `.btn` stands, the all-viewport floor on the `.btn` class stays rejected as recorded (its "would distort compact sites" reason no longer has a subject, and re-asking it is a decision nobody has made), and this control keeps the height it had. */}
                    {/* DECISION Phase 88.6-21 (task 2, UI-SPEC §3.2 asChild row / §13 correction 4):
                        this is the PURPLE `btn btn-primary` CTA, not the amber one — the SPEC's
                        own §13 correction 4 exists because an earlier reading swapped the two. It
                        becomes `<Button asChild variant="primary">` wrapping the `<Link>`, and the
                        surviving utilities go on `<Button className>`, NEVER on the slotted child:
                        Radix `Slot` concatenates the child's className onto the slot's WITHOUT
                        tailwind-merge, so a utility left on the child cannot win a conflict and can
                        silently double up. `asChild` correctly omits `type` on a slotted anchor.

                        `hover:shadow-xl` is GONE, for two independent reasons that happen to have
                        one fix. It is OFF-TIER — `--shadow-xl` is not declared in `globals.css`, so
                        it fell through to Tailwind's inlined black default rather than the
                        re-tinted project scale (D-14b, `DECISION Phase 87.7`). And it is a BARE
                        `hover:` pin, which re-lifts a gated control and does not de-dupe against
                        the primitive's `enabled-hover:` base token, so both would have survived
                        the merge. The replacement is `enabled-hover:shadow-theme-lg`, which also
                        satisfies §3.4 rule 2: without a pin the base's `enabled-hover:shadow-theme-md`
                        would SHRINK this control's `lg` resting elevation on hover.

                        `min-h-11` DROPS HERE, in the same commit as the migration and never before
                        it — the amended D-36 marker above says this class is the ONLY thing holding
                        the CTA at 44px at `md`+, so dropping it first opens a window with no desktop
                        floor. `Button`'s cva base now supplies that floor at every viewport (D-09).
                        The MARKER stays; only the class goes.

                        `px-4 py-2 md:px-6 md:py-3` are deleted as dead (unlayered `.btn` padding),
                        and the per-site focus ring with them (A-2 ARM A — the ring's one home is
                        the cva base). A decision, not a cleanup. */}
                    {/* AMENDED Phase 89.6-17 (cta-label-wrap): no whitespace-nowrap on this link either,
                        as on Manage Members (this file ("no whitespace-nowrap on this button, chosen")).
                        Under asChild the label is the link's own text, not span.bb-label, and with
                        nowrap it ran past the button at 320 wide with text at 200% (text end 288.5,
                        button edge 264: plan 89.6-06's hand-off); without it the words wrap inside the
                        button, centred. One line at normal text, so nothing moves there. Written above
                        the Button, not inside it: groupColourRendering test 22 finds the asChild host
                        within 1500 characters of its Link. Re-adding nowrap is a decision, not a cleanup. */}
                    <Button
                        asChild
                        variant="primary"
                        /* The inline boxShadow this replaces carried TWO halves: a
                           pure-black drop shadow AND a 2px white ring. Req 3 moves
                           the black half onto the warm `shadow-theme-lg` token —
                           which this element already declared and the inline style
                           was silently overriding — and the ring survives as
                           `ring-2 ring-white/15`, the same 15% white at the same
                           2px. Dropping the ring would still pass 88-29's
                           zero-`rgba(0,0,0` gate while looking wrong. */
                        className={
                            'shadow-theme-lg enabled-hover:shadow-theme-lg ' +
                            'text-center' +
                            (darkArm ? ' dark:ring-2 dark:ring-white/15' : '')
                        }
                    >
                        <Link href={`/groupPlanning?group_id=${Router}`}>
                            Plan Game Session
                        </Link>
                    </Button>
                    {userRole && userRole !== 'pending' && (
                        /* DECISION Phase 88.6-21 (task 2, D-09 / UI-SPEC §3.2 accent row): the
                           amber Create-Event CTA converges onto `<Button variant="accent">` and
                           its inline `style` is DELETED. That inline pair was the SECOND
                           expression of one design decision — the first is `.btn-accent`
                           (`globals.css`, the `.btn-accent {` rule) — which is exactly the routed duplication the
                           `DECISION Phase 88.3-18` marker above `.btn-accent` in `globals.css` (the Share Game QR one) exists to prevent.
                           The OI-6 reasoning the deleted comment carried is KEPT here rather than
                           lost: the fill was `var(--amber-600)`, white on it 3.19:1, a pre-existing
                           AA failure in both themes; `--amber-700` is 5.0216:1; `amber-800` (7.09)
                           was offered and REJECTED by the owner as too dark.

                           BYTE-EQUAL AT REST, MEASURED AT EXECUTION ACROSS ALL THREE TOKENS, not
                           two: `--color-btn-accent-bg` is `var(--amber-700)` in both theme blocks
                           (`globals.css`, `--color-btn-accent-bg: var(--amber-700);` in the light and the `.dark` block), `--color-btn-accent-text` is `#ffffff` in
                           both (anchor `--color-btn-accent-text: #ffffff;`), and `--color-btn-accent-hover` is
                           `var(--amber-800)` in both (anchor `--color-btn-accent-hover: var(--amber-800);`).

                           THE HOVER STATE IS NOT BYTE-EQUAL, AND THAT IS DISCLOSED RATHER THAN
                           SUPPRESSED. Today the amber is an INLINE declaration, which beats every
                           class rule, so the fill is INVARIANT under hover — `.btn` declares no
                           background of its own. After this migration
                           `.btn-accent:hover:not(:disabled):not([aria-disabled='true'])`
                           (`globals.css`, that rule) applies `--color-btn-accent-hover`, and
                           `.btn`'s own unlayered `transition: var(--theme-transition)` (its `.btn {` block)
                           covers background-color — so the control now visibly DARKENS on hover
                           where it previously did not move. It is an ADDED state, not a changed
                           one, and the added state is STRONGER than the rest state it lifts from:
                           white on amber-800 measures 7.0900 (`tokenContrast.test.ts`, anchor `white on amber-800 hover (7.0900)`) against
                           the rest state's 5.0216. Recorded in `88.6-21-SUMMARY.md` for
                           `/gsd-ui-review`. Re-adding an inline fill to suppress it is a decision,
                           not a cleanup.

                           `shadow-theme-lg enabled-hover:shadow-theme-lg` is UI-SPEC §3.4 rule 2
                           and this control is its certain subject: it rests at `lg` with no hover
                           rule today, so the base's `enabled-hover:shadow-theme-md` would have
                           SHRUNK it. The spelling is plan 05's `enabled-hover` variant, never a
                           bare `hover:` — plan 12's hover-pin gate rejects the bare form because it
                           re-lifts the gated controls the variant exists to exclude.

                           DECISION Phase 88.9-64 (X32A, owner 2026-11-13: Create event.): the label
                           matches its dialog's title and submit, chosen OVER the shipped four-word
                           label (N14: it read like Plan Game Session) and OVER GH-02 / T1's New event
                           (superseded; copy row amended by 88.9-52). X31a, owner-accepted 2026-11-12:
                           in dark this button darkens on hover (amber-700 to amber-800, white 7.09)
                           while its neighbours lighten, chosen OVER lightening with them: white on
                           amber-600 is 3.19:1, failing WCAG 1.4.3. Making it lighten is a decision,
                           not a cleanup. */
                        <Button
                            variant="accent"
                            onClick={toggleEventModal}
                            /* Same two-half shadow as the CTA above: black half ->
                               `shadow-theme-lg`, white ring half preserved as
                               `ring-2 ring-white/15`. */
                            className={
                                // 89.6-06 (cta-label-wrap): no whitespace-nowrap, as on Manage Members above
                                // (this file ("DECISION Phase 89.6-06 (cta-label-wrap)")): the label wraps inside
                                // the button instead of running past its edge at large text.
                                'shadow-theme-lg enabled-hover:shadow-theme-lg' +
                                (darkArm ? ' dark:ring-2 dark:ring-white/15' : '')
                            }
                        >
                            Create Event
                        </Button>
                    )}
                </div>
            </div>

            {/* DECISION Phase 88.6.1-71 (AC-29 / RF1, owner ruling 2026-10-05): CHOSEN — a failed
                REFRESH keeps what was on screen and shows plan 88.6.1-70's shared notice + Retry
                (members: here, between the header, which carries the member count it qualifies,
                and the tab strip; events: directly above the calendar it qualifies), each gated by
                its own `retained` from plan 88.6.1-70's `useRetainedContent` over the
                loaded-for-this-group state — so a list that loaded EMPTY is kept under the notice
                (owner ruling Y, 2026-10-05) and an access or gone answer never is (contract C10);
                a failed FIRST load keeps the full banner (the G7 return and the calendar slot's
                failure arm); a removal still redirects first and never shows the notice.
                REJECTED (a) — the full banner above the retained content (the earlier D-09a
                arrangement): the owner ruled the smaller notice for a refresh on 2026-10-05, and
                the orchestrator converged every retained-content site on it.
                REJECTED (b) — a notice written in this page: the same sentence ships at other
                surfaces and must look and speak the same everywhere.
                Focus after a successful Retry: the page's h1 for the members notice (its section's
                own heading, so no focusTarget); the calendar's own 'Calendar' heading for the
                events notice (`headingRef`, plan 88.6.1-73).
                Changing any of these is a decision, not a cleanup. */}
            <RefreshFailedNotice
                state={membersErrorState}
                retained={membersRetained}
                className="mb-4"
                sectionName={MEMBERS_SECTION_NAME}
            />

            {userRole === 'pending' && <PendingMemberBanner groupId={Router} />}

            {/* Tab bar */}
            {/* DECISION Phase 88.6-21 (R2 #171 + a Rule-2 a11y add): these two tabs conveyed their
                ACTIVE state to nobody. They are bare `<button>`s with no `role`, no
                `aria-selected` and no `aria-current`; the active one differs by fill, ink and a
                bottom border, none of which is exposed to assistive technology. They are this
                page's only content switch. `aria-current` is one attribute with ZERO visual delta,
                and it is the same fix plan 88.6-19 made on the friends tab strip, so the two
                surfaces stay one idiom.

                The `font-medium` DELETION is a separate correction and is NOT the fix above: the
                weight sat on BOTH arms, so it never carried the active state at all — it is
                simply §4.5's 500-is-not-a-rung case, and 400 is what a control label is.

                REJECTED: `role="tab"` + `aria-selected` + a `tablist` parent. That is the full
                ARIA tabs pattern and it brings obligations these buttons do not meet — arrow-key
                roving focus, `aria-controls` onto a `role="tabpanel"`. Claiming the pattern
                without the keyboard contract is worse than not claiming it (the same reasoning
                `KebabMenu` records for refusing the menu pattern, 88.6-16 D-12). Adding the full
                pattern is a decision for Phase 88.9, not a cleanup.

                REJECTED: migrating these onto `Button`. They are tab chrome, not buttons — `.btn`
                would impose its own padding, its 44px floor and the elevation pair on a flush tab
                strip, which is a look change (P6). AMENDED Phase 88.9-10 (owner picks A7a + O3a):
                the 44px floor arrives by min-h-11 min-w-11 on these buttons; migrating them onto
                Button stays REJECTED. They wear no `.btn` today and no census counts
                them. AMENDED Phase 88.9-31 (owner pick T1, 88.9-PICKS-B7B.json, 2026-11-07): the
                active tab's radius moves to its two top corners (rounded-t-btn) so its flat bottom
                fuses with the strip line, chosen OVER the shipped four-corner 8px pill; the Button /
                Tabs migration and the ARIA tabs pattern stay REJECTED; the five-tab row is Phase
                88.9.1's. AMENDED Phase 88.9-64 (X37, owner at N18, 2026-11-13: a brief flash of dark
                corners on the tabs): the top radius sits on BOTH arms, so the tab being left keeps its
                corners while its fill fades, chosen OVER dropping the fade (the switch would snap). An
                inactive tab paints no fill, so its radius shows only mid-fade and on its inset focus
                ring (now rounded like the active one's). Moving it back is a decision, not a cleanup.
                AMENDED Phase 89.6-17 (tab-strip): at large text the two tabs can be wider than the
                strip (at 187 wide they are at normal text), so the strip scrolls inside itself with
                plan 89.6-21's edge fade, the house rule at src/components/ui/Tabs.tsx ("the strip SCROLLS at 375px, it does not wrap"),
                chosen OVER wrapping the tabs (a one-line control turned into a block) and OVER letting
                the page scroll sideways (GR). The Friends marker's note that this row neither wraps
                nor scrolls is superseded at large text. A tab reached by keyboard is brought clear of
                the fades by the one shared helper (src/lib/hooks/useScrollEdges.ts ("export function revealTabInStrip(")),
                and no scroll padding is used: plan 89.6-21 measured that scroll-px-8 cut a pressed tab
                wider than the room between the fades. The strip line stays on the outer box, outside
                the scroll box. Each tab is shrink-0: its min-w-11 replaces the automatic minimum width,
                so without it flex squeezed Overview to two lines at 320 and 375 with text at 200% (CI
                run 45739112935) instead of letting the strip scroll; a one-word label stays whole.
                AMENDED Phase 89.6-17 (tab-edge): the selected tab's underline is the tab-indicator
                token (owner pick O-3 = U1, 2026-11-22), a floor fix: purple-600 measured 2.9867 on the
                dark page ground (floor 3.0), purple-500 measures 4.1790; light is unchanged. The
                five-tab structure stays Phase 88.9.1's.
                AMENDED Phase 89.6-46: owner pick O-1 = B, 2026-11-22 ('Two-colour ring, 2px: a thin inner
                band plus a darker outer ring'); while a tab holds keyboard focus its two bottom corners
                round to 4px, so its inset ring has no square corner (ring-group-1 below). At rest the
                bottom stays flat and fused with the strip line (T1 kept). Changing this is a decision,
                not a cleanup. */}
            {/* DECISION Phase 89.6-46 (ring-group-1): G1 rounded-sm on the bottom corners, only while the tab holds keyboard focus (focus-visible:rounded-b-sm), OVER a square ring, and OVER a resting rounded-b-sm or a four-corner focus-visible:rounded-sm, which would curve the flat bottom at rest or shrink the 8px top corners while focused — measured radius 0 (the bottom corners), ring corner 0, clippedBy none, every census cell on R07, R07-emoji, R07-long, R07-library and R07-library-empty (owner pick O-1 B, 2026-11-22; rule 10). Changing this is a decision, not a cleanup. */}
            <div className="relative border-b border-line mb-4">
                <div ref={tabStripRef} className="flex overflow-x-auto">
                    <button
                        ref={overviewTabRef}
                        onFocus={focusTab}
                        onClick={() => pressTab('home', overviewTabRef)}
                        aria-current={activeTab === 'home' ? 'true' : undefined}
                        className={`shrink-0 px-4 py-2 text-sm active:opacity-75 transition-colors focus:outline-hidden focus-visible:focus-ring-inset min-h-11 min-w-11 rounded-t-btn focus-visible:rounded-b-sm ${
                            activeTab === 'home'
                                ? 'text-btn-primary-text bg-btn-primary border-b-2 border-tab-indicator'
                                : 'text-content-secondary hover:text-content-primary'
                        }`}
                    >
                        Overview
                    </button>
                    <button
                        ref={libraryTabRef}
                        onFocus={focusTab}
                        onClick={() => pressTab('library', libraryTabRef)}
                        aria-current={activeTab === 'library' ? 'true' : undefined}
                        className={`shrink-0 px-4 py-2 text-sm active:opacity-75 transition-colors focus:outline-hidden focus-visible:focus-ring-inset min-h-11 min-w-11 rounded-t-btn focus-visible:rounded-b-sm ${
                            activeTab === 'library'
                                ? 'text-btn-primary-text bg-btn-primary border-b-2 border-tab-indicator'
                                : 'text-content-secondary hover:text-content-primary'
                        }`}
                    >
                        Library
                    </button>
                </div>
                {/* The edge fades, copied from the Friends strip (src/app/friends/page.js ("DECISION Phase 89.6-21 (strip-cue)")):
                    one look; nothing renders while both tabs fit, so normal text is unchanged. */}
                {stripEdges.start && (
                    <span aria-hidden="true" data-strip-cue="start" className="pointer-events-none absolute inset-y-0 left-0 w-8 bg-linear-to-r from-surface-page to-transparent" />
                )}
                {stripEdges.end && (
                    <span aria-hidden="true" data-strip-cue="end" className="pointer-events-none absolute inset-y-0 right-0 w-8 bg-linear-to-l from-surface-page to-transparent" />
                )}
            </div>

            {activeTab === 'home' && (
              <>
                {/* Group Calendar. The failure arm is checked FIRST: a failed request also has
                    zero events, so the calendar would read as an empty group (the events fetch's
                    DECISION block); then the first-load line (88.6.1-89).
                    DECISION Phase 88.6.1-89 (close ruling P-80, owner 2026-10-17 "reuse"): CHOSEN —
                    the calendar's own loading card, byte for byte (CalendarLoadingCard, moved out
                    of EventCalendar.js), between the failure arm and the calendar, keyed on
                    eventsLoadedFor (C3, never a row count), so a refresh over loaded events never
                    shows it; in external-events mode the calendar leaves loading to its parent.
                    The section's level-2 Calendar heading is KEPT above the card: both other arms
                    show it (the failure arm's own, the calendar's through headingRef), so a
                    heading-navigating screen-reader user finds the section during the load, and
                    calendarHeadingRef points at a node in every state (review r2 M25).
                    REJECTED: a loading prop on the calendar (the events block's REJECTED (b): it
                    would widen a component two pages mount for a fetch only this page owns); a
                    copy of the card here (two copies of one loader drift); a named export from
                    EventCalendar.js (this page's suite stubs that whole module, so the page could
                    not render the real card under test); the card alone without the section
                    heading (the section would vanish from the outline while it loads).
                    Changing any of these is a decision, not a cleanup.
                    AMENDED Phase 88.9-31 (owner pick N1 / CS-01, 88.9-PICKS-B7A.json, 2026-11-07 12:35 PM
                    Pacific; narrowed by owner ruling R-W5, 88.9-RULINGS.md, 2026-11-08): the first-load
                    arm's Calendar heading is sr-only, chosen OVER a visible heading; it stays the focus
                    target and the outline entry, shown while it holds keyboard focus, so the REJECTED
                    card-alone case stays rejected. The events-failure arm's heading stays VISIBLE over
                    its banner, chosen OVER sr-only, matching EventCalendar's own error-branch headings. */}
                {eventsErrorState.showError && !eventsRetained ? (
                    <div>
                        <Heading ref={calendarHeadingRef} level={2} size="heading" className="text-content-primary mb-4">
                            {CALENDAR_TITLE}
                        </Heading>
                        <FetchErrorBanner
                            state={eventsErrorState}
                            thing={GROUP_EVENTS_LOAD_FAILED_THING}
                            reportContext="Group home page — events fetch"
                            focusTarget={calendarHeadingRef}
                        />
                    </div>
                ) : eventsLoadedFor !== Router ? (
                    <div>
                        <Heading ref={calendarHeadingRef} level={2} size="heading" className="sr-only focus-visible:not-sr-only">
                            {CALENDAR_TITLE}
                        </Heading>
                        <CalendarLoadingCard />
                    </div>
                ) : (
                    <>
                    {/* The events notice: see DECISION Phase 88.6.1-71 (AC-29 / RF1, owner ruling 2026-10-05). */}
                    <RefreshFailedNotice
                        state={eventsErrorState}
                        retained={eventsRetained}
                        focusTarget={calendarHeadingRef}
                        className="mb-4"
                        sectionName={CALENDAR_TITLE}
                    />
                    <EventCalendar
                        refreshKey={eventsRefreshKey}
                        events={groupEvents}
                        variant="compact"
                        title={CALENDAR_TITLE}
                        headingRef={calendarHeadingRef}
                        showListView={true}
                        scope={Router ? `group:${Router}` : 'group'}
                        onEmptyDayClick={userRole && userRole !== 'pending' ? (dateStr) => {
                            // CAL-05: empty-day tap (or EventDayModal's
                            // "+ New event on this day") opens create-event in
                            // visual day-mode focused on the tapped day.
                            setCalendarPrefillDate(dateStr);
                            setCalendarEntryMode('day');
                            setEventModal(true);
                        } : undefined}
                    />
                    </>
                )}
                {/* After the slot, never before it: see DECISION Phase 88.6.1-71 (C12, focus when content leaves). */}
                <RetainedContentFocusGuard retained={eventsRetained} focusTarget={calendarHeadingRef} />

                {/* Play history section (GroupGamesList) */}
                {/* DECISION Phase 88.9-52 (R4-A3, round-3 capture): the list sits in ONE wrap-break-word
                    box, chosen OVER leaving its lines to the default wrap. At 320px with text at 200%
                    the card's words column is about 46px wide (the 4rem picture and the rem gaps and
                    paddings double with the text), a word such as reviews) is wider than that, and it
                    ran past the card and the page edge: the page scrolled sideways by 14px. overflow-wrap
                    inherits, so the box reaches every line of every card, the breadcrumb nav's recorded
                    pattern above; a word breaks only where it would otherwise overflow, so nothing
                    changes at any size where the words fit. REJECTED: the token on this page's root (it
                    would also reach the calendar, where a count that is too wide for its cell would
                    break in two); clipping the page with overflow-x (it hides the words). The box holds
                    the list alone and adds no margin, padding or role. Removing it is a decision, not a
                    cleanup. */}
                <div className="wrap-break-word">
                <GroupGamesList
                    games={gamesList}
                    groupId={Router}
                    onAddEvent={toggleEventModal}
                    userRole={userRole}
                    members={UserList}
                    errorState={gamesErrorState}
                    retained={gamesRetained}
                    focusRef={gamesFocusRef}
                />
                </div>
                {/* After the list, never before it: see DECISION Phase 88.6.1-56 (C3 + C10, games). */}
                <RetainedContentFocusGuard retained={gamesRetained} focusTarget={gamesFocusRef} />
              </>
            )}

            {activeTab === 'library' && (
                <GroupLibrary groupId={Router} />
            )}

            <CreateEvent
                group_id={Router}
                modal={eventModal}
                modaltoggle={() => {
                    setEventModal(false);
                    setCalendarPrefillDate(null); // Clear calendar prefill on close
                    setCalendarEntryMode('week'); // CAL-05: reset to default
                }}
                onEventCreated={handleEventCreated}
                user={user}
                prefillDate={calendarPrefillDate || prefillDate}
                prefillTime={prefillTime}
                userRole={userRole}
                initialVisualView={calendarEntryMode}
            />

            <ManageMembers
                group_id={Router}
                user={user}
                modal={memberModal}
                // X41 (88.9-64): the role this page already holds, for the dialog's first paint only; the
                // dialog's own members read decides once it answers (the X41 marker in ManageMembers.js).
                // The role above is written only for a viewer whose roster row carries a membership, and
                // the loading return above unmounts this dialog until membership is checked for the
                // current group, so another group's role never seeds it.
                viewerRole={userRole}
                /* DECISION Phase 88.6.1-71 (RF1 after the Manage Members dialog closes): CHOSEN — the
                   close re-presents NOTHING; the members notice keeps its one region across the
                   close. Five of this dialog's six member updates refresh the list while it is
                   open, so a failed refresh fills the notice's region behind it — and that fill IS
                   heard: the dialog hides the page through the aria-hidden package's hideOthers,
                   which exempts every aria-live element and keeps its ancestors (the package's
                   index, comment "we should not hide aria-live elements"), and the dialog sets no
                   aria-modal. Measured by RF-8 (the page's link sits under aria-hidden while the
                   region does not).
                   REJECTED — remounting the notice on close (the planned review r2 #236 fix, whose
                   premise was that the region sits under aria-hidden): the region is exposed, so a
                   remount would make a screen reader hear the same sentence twice (plant N).
                   If the dialog ever gains aria-modal or a hide that covers live regions, this
                   choice must be revisited. Changing it is a decision, not a cleanup.
                   AMENDED Phase 88.9-52 (A-47): the sentence above that the dialog sets no
                   aria-modal is FALSE and is withdrawn. This dialog is the house Modal, which sets
                   aria-modal true on its content
                   (src/app/components/Modal.tsx ("This Radix build does not emit aria-modal on Content; set it")).
                   What RF-8 measured still holds (the region is not under aria-hidden). What is NOT
                   measured is whether iOS VoiceOver speaks a live region that sits outside an
                   aria-modal dialog, so "that fill IS heard" is unproven on a phone.
                   DEVICE RESULT 2026-11-16 (owner's iPhone, VoiceOver, production): a polite region
                   outside this open dialog (the root announcer, Role updated) was NOT spoken. So on
                   an iPhone this notice's fill behind the dialog is most likely not heard while the
                   dialog is open (same mechanism; the notice itself was not measured). The dialog's
                   own save outcomes now land inside the dialog
                   (src/components/ui/announcer.ts ("DECISION Phase 88.9-52 (A-47): while a house dialog is open")).
                   Whether the notice must be re-presented on close is OPEN: this marker's own
                   revisit condition is met. No behaviour changed with this note. */
                modaltoggle={() => setMemberModal(false)}
                onMembersUpdated={getGroupMembers}
                group_name={Group?.name || 'this group'}
            />

            {showGroupSettings && Group && (
                <GroupSettings
                    group={Group}
                    user={user}
                    userRole={userRole}
                    onClose={() => setShowGroupSettings(false)}
                    onUpdate={() => {
                        // Re-fetch group settings + members so Settings edits
                        // (profile picture, background, etc.) reflect immediately.
                        getGroup();
                        getGroupMembers();
                        setShowGroupSettings(false);
                    }}
                    onGroupDeleted={() => {
                        setShowGroupSettings(false);
                        router.push('/');
                    }}
                    onOpenManageMembers={() => {
                        setShowGroupSettings(false);
                        setMemberModal(true);
                    }}
                />
            )}
        </div>
        {membersFocusGuard}
        {groupFocusGuard}
        </>
    );
}

export default GroupHomePage;
