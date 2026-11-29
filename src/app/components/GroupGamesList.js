'use client';
import { useState, useMemo, useId, useRef } from 'react';
import Link from 'next/link';
import SafeImage from './SafeImage';
import { formatDate } from '../../lib/dateUtils';
import { useTimezone } from '../components/TimezoneProvider';
import { EmptyState } from '../../components/ui/EmptyState';
import { Button } from '../../components/ui/Button';
import { Heading } from '../../components/ui/Heading';
import { SelectControl } from '../../components/ui/Input';
import { FetchErrorBanner, RefreshFailedNotice } from '../../components/ui/FetchErrorBanner';
import { StatusRegion } from '../../components/ui/StatusRegion';

// The section's heading, and the refresh notice's spoken section name (copy row P78b, close ruling P-78).
// DECISION Phase 88.9-31 (owner pick T1, 88.9-PICKS-B7B.json): Play history over the shipped section name; the section is play-session history (DECISION Phase 88-18 (E-25) agrees). The constant NAME is kept on purpose so its four uses and copy row P78b's code anchor stay byte-identical; renaming it is a decision, not a cleanup.
const GROUP_GAMES_TITLE = 'Play history';

const SORT_ASCENDING_LABEL = 'Sort order: ascending';
const SORT_DESCENDING_LABEL = 'Sort order: descending';

function GameCard({ game, groupId, sortBy, formatRating, formatPlayerCount, timezone }) {
    return (
        // DECISION Phase 88.3-17 (DEF-88.3-13-04, owner ruling A, 2026-08-27): the whole
        // game card is one <Link>, and it gains the project focus ring. FOUND BY THE
        // GATE, NOT BY THE PLAN: plan 88.3-17 Task 2(A) enumerated five unringed
        // group-page focusables from a hand census and named this file among the
        // "already correct — do not re-ring" set on the strength of its three BUTTONS.
        // The widened five-file scan that same task mandates (test 22 in
        // `groupColourRendering.test.ts`) found a sixth site: this card-sized tab stop,
        // which had no ring at all and therefore painted the browser default — exactly
        // the "readable on some items, and not readable on others" the owner reported
        // page-wide in UAT test 8c. It is ringed here rather than dispositioned PARTIAL
        // because it takes the same idiom as its three sibling buttons with no new
        // mechanism. `ring-offset-2` over `ring-inset`: this is a card in a vertical
        // list with `space-y` between rows, so an outset ring has room and reads as a
        // card outline rather than an inner line at 375px.
        // DECISION Phase 88.9-58 (X14): this whole-card control keeps its own hover wash; the card utility has none (owner 2026-11-11).
        // DECISION Phase 88.9-52 (R4 C3, owner 2026-11-18: "lose the picture at the large text"):
        // the card is a query container, and its picture is not drawn while the card's inside
        // is under 15rem; the words then take the full width. Round 4 found the words column
        // 46px wide beside a 128px picture at 320 with text at 200%, so every word broke
        // mid-word (the owner: large text exists because small text blurs together for some
        // people; cutting it up to keep a layout defeats the setting).
        // THE SUM: picture 4rem (w-16) + gap 1rem (gap-4) + a words column of at least 10rem
        // = 15rem. A container width is the card's inside (its padding and border are outside
        // the number), and rem is the root text size, so the one threshold answers to the
        // screen and the text size together. Worked cases, card = screen less 2rem of page
        // padding, inside = card less 1.5rem of padding and 2px of border:
        //   320 at ordinary text: inside 262px = 16.4rem, picture drawn, words 182px (11.4rem)
        //   375 at ordinary text: inside 317px = 19.8rem, picture drawn, words 237px
        //   320 at 200%: inside 206px = 6.4rem, no picture, words 206px (they had 46px)
        //   375 at 200%: inside 261px = 8.2rem, no picture, words 261px (they had 101px)
        // At ordinary text the picture only goes on a phone under about 298px. From md the page
        // padding is 3rem, the card padding 3rem and the grid has two columns, three from lg
        // (1rem gaps). The tightest ordinary-text case is three columns at exactly 1024:
        // (1024 - 48 - 32) / 3 = 314.7px a card, inside 264.7px = 16.5rem, picture drawn; two
        // columns at 768 give 302px = 18.9rem. So at ordinary text nothing changes anywhere.
        // CHOSEN OVER a viewport breakpoint (it cannot see the text size, and this card sits in
        // columns of different widths), OVER shrinking the picture (at 6.4rem of card even a
        // 2rem picture leaves 3.4rem of words), OVER stacking the picture above the words (the
        // owner ruled: lose it), and OVER a script that measures. The house pattern is the one
        // in src/app/components/CalendarMonthView.js ("const NARROW_CELL = '@max-[14rem]:relative';").
        // NOTHING IS LOST FOR A SCREEN READER: the picture's alt is the game's name, and the
        // same name is the card's heading right beside it, so with the picture drawn the link
        // reads the name twice and without it once. The alt is left as it is (making the
        // picture silent is a change to what is spoken, which nobody has ruled on).
        // The page-level wrap box (src/app/groupHomePage/page.js ("DECISION Phase 88.9-52 (R4-A3, round-3 capture)"))
        // STAYS: it is what lets a single word wider than the whole card (a long theme) break
        // instead of pushing the page sideways, with or without a picture.
        // Changing 15rem, or the picture's size or the gap without it, is a decision, not a cleanup.
        <Link
            href={`/gameDetail?game_id=${encodeURIComponent(game.id)}&group_id=${encodeURIComponent(groupId)}`}
            className="@container block card p-edge-card md:p-edge-wide hover:bg-surface-hover hover:shadow-theme-lg transition-shadow hover:border-line-accent focus:outline-hidden focus-visible:focus-ring"
        >
            <div className="flex items-start gap-4">
                <SafeImage
                    src={game.image_url}
                    alt={game.name}
                    className="w-16 h-16 object-cover rounded-sm @max-[15rem]:hidden"
                />
                <div className="flex-1 min-w-0">
                    {/* A1 (the tracer's ruling, plan 88.6-15, applied here): an
                        `<hN … truncate>` converting to `Heading` DROPS `truncate` and WRAPS.
                        The exception is a site that can show clipping is load-bearing, and
                        this one cannot: the card has no fixed height, it sits in a
                        `grid-cols-1` column at phone width, and the game NAME is the one
                        string that identifies the card — clipping it hides the content the
                        card exists to show. The grid row grows instead, which is the cost the
                        default accepts. Re-adding `truncate` is a decision, not a cleanup. */}
                    {/* DECISION Phase 88.9-31 D7a (owner pick D7a, 88.9-PICKS-B3.json, 2026-11-05): card titles take the body rung (16/700) under the 20/700 section heading, chosen OVER the shared heading rung (20/700 on both, no rank). */}
                    <Heading level={3} size="body" className="text-content-primary mb-1">
                        {game.name}
                    </Heading>
                    <div className="text-sm text-content-secondary space-y-1">
                        <p>
                            Played <span className="text-content-primary">{game.play_count}</span> {game.play_count === 1 ? 'time' : 'times'}
                        </p>
                        <p>
                            Last played: {formatDate(game.last_played, timezone)}
                        </p>
                        {/* DECISION Phase 88.9-56 (owner ruling R-C5, 2026-11-10; the DEC-2 / R-P2 ink of plan 88.9-44): the rating
                            ink is yellow-800 in light and yellow-500 in dark — written here in prose, never as the class pair, so
                            the miniPicks count of the class literal stays exact (6.85 light / 7.22 dark on the card, 88.9-RULINGS.md
                            Q7 ADDENDUM), chosen OVER the shipped raw yellow (2.94 light at rest on the same ground, plan 44's
                            measurement) and OVER waiting for a consistency phase (Phase 91 is a backend phase). The rating here is a
                            number, read as it is, so it takes no label. Changing the pair is a decision, not a cleanup. */}
                        {game.avg_rating && (
                            <p>
                                Rating: <span className="text-yellow-800 dark:text-yellow-500">{formatRating(game.avg_rating)}</span>
                                {game.review_count > 0 && (
                                    <span className="text-content-muted"> ({game.review_count} {game.review_count === 1 ? 'review' : 'reviews'})</span>
                                )}
                            </p>
                        )}
                        {game.theme && (
                            <p className="text-xs text-content-muted">
                                Theme: {game.theme}
                            </p>
                        )}
                        {(game.min_players || game.max_players || sortBy === 'player_count') && (
                            <p className="text-xs text-content-muted">
                                {formatPlayerCount(game)}
                            </p>
                        )}
                    </div>
                </div>
            </div>
        </Link>
    );
}

/**
 * @param {Object} [props.errorState=null] - Phase 88-25 (Req 14 / DEF-88-18-01): the OWNER of the
 *   games fetch (`groupHomePage/page.js`) passes its `useFetchErrorState` result here so a failed
 *   load renders the shared error treatment instead of falling through to "no game nights logged
 *   yet". This component does not fetch, so it cannot derive this itself. Same contract as
 *   `UpcomingEventsCard` (88-18).
 * @param {boolean} [props.retained=false] - Plan 88.6.1-56 (AC-29): the page's `useRetainedContent`
 *   result — true while games loaded for THIS group may stay on screen; the component never derives it.
 * @param {Object} [props.focusRef=null] - Plan 88.6.1-56 (C12): the page's ref for the games section,
 *   so the page's focus guard and this component's notice and banner share ONE target; absent, the
 *   component uses its own.
 */
export default function GroupGamesList({ games, groupId, onAddEvent, userRole, members, errorState = null, retained = false, focusRef = null }) {
    const { timezone } = useTimezone();
    const [sortBy, setSortBy] = useState('name');
    const [sortOrder, setSortOrder] = useState('asc');
    // What the sort region below says after a press ('' until the first one) — see the A-34 marker there.
    const [sortAnnouncement, setSortAnnouncement] = useState('');
    // The arrow's press: the reversed order, with the sort region written to match. Called inside the
    // `onClick={() => setSortOrder(` call, which controlSizeFloor.test.tsx anchors on.
    const nextSortOrderAnnounced = () => {
        const next = sortOrder === 'asc' ? 'desc' : 'asc';
        setSortAnnouncement(next === 'asc' ? SORT_ASCENDING_LABEL : SORT_DESCENDING_LABEL);
        return next;
    };
    const [filterOpen, setFilterOpen] = useState(false);
    const [filterWinner, setFilterWinner] = useState('');
    const [filterPicker, setFilterPicker] = useState('');
    // The Filter panel's id, for the toggle's open-only aria-controls (88.6.1-48, D-44). Called
    // here, above both early returns, because hooks run in the same order on every render.
    const filterPanelId = useId();
    const ownFocusRef = useRef(null);
    const gamesFocusRef = focusRef ?? ownFocusRef;

    const sortedGames = useMemo(() => {
        if (!games || games.length === 0) return [];

        const sorted = [...games].sort((a, b) => {
            let cmp = 0;
            switch (sortBy) {
                case 'name':
                    cmp = (a.name || '').localeCompare(b.name || '');
                    break;
                case 'theme': {
                    const aTheme = (a.theme || '').trim().toLowerCase();
                    const bTheme = (b.theme || '').trim().toLowerCase();
                    const aHasTheme = !!a.theme && a.theme.trim() !== '';
                    const bHasTheme = !!b.theme && b.theme.trim() !== '';

                    // Games with no theme always sort last
                    if (!aHasTheme && !bHasTheme) {
                        cmp = (a.name || '').localeCompare(b.name || '');
                        return cmp; // No theme games: always alphabetical, skip direction flip
                    }
                    if (!aHasTheme) return 1;  // a goes last
                    if (!bHasTheme) return -1; // b goes last

                    // Primary: theme name alphabetically
                    cmp = aTheme.localeCompare(bTheme);
                    // Secondary: game name within same theme
                    if (cmp === 0) {
                        cmp = (a.name || '').localeCompare(b.name || '');
                    }
                    return sortOrder === 'asc' ? cmp : -cmp;
                }
                case 'player_count': {
                    const aPlayers = a.min_players;
                    const bPlayers = b.min_players;
                    const aHasPlayers = aPlayers != null && aPlayers > 0;
                    const bHasPlayers = bPlayers != null && bPlayers > 0;

                    // Games with no player data always sort last
                    if (!aHasPlayers && !bHasPlayers) {
                        cmp = (a.name || '').localeCompare(b.name || '');
                        return cmp; // No data games: always alphabetical, skip direction flip
                    }
                    if (!aHasPlayers) return 1;  // a goes last
                    if (!bHasPlayers) return -1; // b goes last

                    // Primary: min_players
                    cmp = aPlayers - bPlayers;
                    // Secondary: game name within same player count
                    if (cmp === 0) {
                        cmp = (a.name || '').localeCompare(b.name || '');
                    }
                    return sortOrder === 'asc' ? cmp : -cmp;
                }
                default:
                    cmp = (a.name || '').localeCompare(b.name || '');
                    break;
            }
            return sortOrder === 'asc' ? cmp : -cmp;
        });

        return sorted;
    }, [games, sortBy, sortOrder]);

    const { winnerOptions, pickerOptions } = useMemo(() => {
        if (!games || games.length === 0) return { winnerOptions: [], pickerOptions: [] };

        const winnerMap = new Map();
        const pickerMap = new Map();

        games.forEach(game => {
            (game.winners || []).forEach(w => {
                const key = w.is_custom ? `custom:${w.username}` : w.user_id;
                const existing = winnerMap.get(key);
                if (existing) {
                    existing.totalCount += w.count;
                } else {
                    winnerMap.set(key, { key, username: w.username, user_id: w.user_id, totalCount: w.count, is_custom: w.is_custom });
                }
            });
            (game.pickers || []).forEach(p => {
                const key = p.is_custom ? `custom:${p.username}` : p.user_id;
                const existing = pickerMap.get(key);
                if (existing) {
                    existing.totalCount += p.count;
                } else {
                    pickerMap.set(key, { key, username: p.username, user_id: p.user_id, totalCount: p.count, is_custom: p.is_custom });
                }
            });
        });

        if (members && Array.isArray(members)) {
            members.forEach(m => {
                if (!winnerMap.has(m.user_id)) {
                    winnerMap.set(m.user_id, { key: m.user_id, username: m.username, user_id: m.user_id, totalCount: 0, is_custom: false });
                }
                if (!pickerMap.has(m.user_id)) {
                    pickerMap.set(m.user_id, { key: m.user_id, username: m.username, user_id: m.user_id, totalCount: 0, is_custom: false });
                }
            });
        }

        const sortByName = (a, b) => (a.username || '').localeCompare(b.username || '');
        return {
            winnerOptions: Array.from(winnerMap.values()).sort(sortByName),
            pickerOptions: Array.from(pickerMap.values()).sort(sortByName),
        };
    }, [games, members]);

    const filteredGames = useMemo(() => {
        let result = sortedGames;

        if (filterWinner) {
            result = result.filter(game => {
                return (game.winners || []).some(w => {
                    if (filterWinner.startsWith('custom:')) {
                        return w.is_custom && w.username === filterWinner.slice(7);
                    }
                    return w.user_id === filterWinner;
                });
            });
        }

        if (filterPicker) {
            result = result.filter(game => {
                return (game.pickers || []).some(p => {
                    if (filterPicker.startsWith('custom:')) {
                        return p.is_custom && p.username === filterPicker.slice(7);
                    }
                    return p.user_id === filterPicker;
                });
            });
        }

        return result;
    }, [sortedGames, filterWinner, filterPicker]);

    const groupedByTheme = useMemo(() => {
        if (sortBy !== 'theme' || filteredGames.length === 0) return [];

        const groups = [];
        let currentKey = null;
        let currentGroup = null;

        for (const game of filteredGames) {
            const hasTheme = !!game.theme && game.theme.trim() !== '';
            const key = hasTheme ? game.theme.trim().toLowerCase() : '__no_theme__';

            if (key !== currentKey) {
                currentGroup = {
                    theme: hasTheme ? game.theme.trim() : 'No Theme',
                    games: [],
                };
                groups.push(currentGroup);
                currentKey = key;
            }
            currentGroup.games.push(game);
        }

        return groups;
    }, [sortBy, filteredGames]);

    const formatRating = (rating) => {
        if (!rating) return 'No ratings';
        return `${parseFloat(rating).toFixed(1)}/5`;
    };

    const formatPlayerCount = (game) => {
        const min = game.min_players;
        const max = game.max_players;
        if (min && max) return `Players: ${min}-${max}`;
        if (min) return `Players: ${min}+`;
        if (max) return `Players: up to ${max}`;
        return 'Players: Unknown';
    };

    const hasGames = Array.isArray(games) && games.length > 0;
    /* DECISION Phase 88.6.1-56 (AC-29 / RF1, D-50 / D-51): CHOSEN — a failed refresh over games
       that loaded for this group keeps them and shows plan 88.6.1-70's refresh notice (copy row
       RF1) above them; a list that loaded EMPTY is retained too (D-50), so the notice sits above
       the empty state; the full banner shows only while nothing is retained (a first load, a group
       switch, an access answer — contract C10); focus after a successful Retry or Try again lands
       on the games section (D-05). The notice is mounted unconditionally (healthy, it is only its
       empty status region), so its region exists before a failure (C8 b).
       REJECTED: (a) the banner in place of the list — what shipped: it hides what the person was
       reading (AC-29); (b) the FULL banner above the retained cards — this plan's earlier fix; its
       could-not-load title is false over cards that loaded (D-51); (c) the compact banner — both of
       its sentences are about personal controls; (d) no notice while data is retained — a failed
       refresh would read as a success (the intent the stale-list test in this component's suite
       recorded); (e) retention keyed on a non-empty list — D-50 rejected it; (f) the retention hook
       inside this component — it unmounts whenever the Library tab shows, losing a remembered
       access answer, so the page computes it; (g) a heading-ref prop added to the shared
       EmptyState for one consumer — its root, whose first readable text is the empty-state
       heading, is the target; (h) the C12 focus guard inside this component — its three branches
       are separate returns, so no spot here survives a withdrawal; the page renders it after this
       component and hands in focusRef. Changing any of these is a decision, not a cleanup. */
    const refreshNotice = errorState ? (
        <RefreshFailedNotice
            state={errorState}
            retained={retained}
            focusTarget={gamesFocusRef}
            className={hasGames ? 'mb-4' : 'mt-8'}
            sectionName={GROUP_GAMES_TITLE}
        />
    ) : null;

    /* DECISION Phase 88-25 (Req 14 / DEF-88-18-01, T-88-18-01): the failed-fetch branch is checked
       BEFORE the empty branch below. That ordering is load-bearing and is the whole fix — an
       errored fetch also has zero games, so flipping these two silently restores the bug where a
       group with years of history was told it had logged nothing. Do not merge them.
       AMENDED Phase 88.6.1-56 (AC-29): the two branches stay separate and failure still comes
       first whenever nothing is retained; with retained games, or a retained empty list, the
       refresh notice renders above them, which is not a merge of the failure and empty branches. */
    if (errorState?.showError && !retained) {
        return (
            <div className="mt-8">
                <Heading ref={gamesFocusRef} level={2} size="heading" className="text-content-primary mb-4">{GROUP_GAMES_TITLE}</Heading>
                {/* DECISION Phase 88.9-49 (BANNER-01, F04): thing keeps the shipped noun this group's games, chosen OVER renaming it after the section's Play history heading (R2-47 renamed the heading only; no copy row rules the banner noun). Owner glance at 88.9-51; renaming it is a copy decision, not a cleanup. */}
                <FetchErrorBanner
                    state={errorState}
                    thing="this group's games"
                    reportContext="Group games list (group home page)"
                    focusTarget={gamesFocusRef}
                />
            </div>
        );
    }

    if (!games || games.length === 0) {
        return (
            /* DECISION Phase 88-18 (E-25): this copy is play-SESSION-HISTORY copy ("No game nights
               logged yet"), chosen by the OWNER over UI-SPEC 9.2's originally-approved row for this
               surface — "No games on the shelf yet" / "Add what the group actually owns — it's what we
               suggest from on game night." / CTA "Add a game". That row described an owned-games
               SHELF, which is not this surface: `GroupGamesList` renders games the group has PLAYED
               (play_count, last_played, winners, pickers), and its CTA `onAddEvent` opens the
               create-EVENT modal (groupHomePage/page.js passes `onAddEvent={toggleEventModal}`).
               `GroupLibrary` is the shelf and carries its own 9.2 row and its own "This library is
               empty" copy. The contract row had been written from this component's NAME, and shipping
               it verbatim would have advertised a feature this surface does not have.

               The owner ruled option-a at the plan's Task 1 checkpoint and approved these exact
               strings; 9.2's row was amended to match, so contract and code now agree. A later phase
               reconciling code against the contract will therefore find no discrepancy — but if an
               older copy of that row surfaces, do NOT "restore" the shelf wording here. That is a
               regression, not a cleanup.

               The `userRole && userRole !== 'pending'` gate is unchanged and stays HERE at the call
               site: `EmptyState.action` is a ReactNode precisely so the primitive never learns about
               roles.

               CLOSED by plan 88-25 (Req 14 / DEF-88-18-01). This paragraph previously read "not done
               here, on purpose": the surface does not fetch, `games` arrived as a prop, and the
               parent's catch did `setGamesList([])`, so a failed request landed in THIS empty branch.
               88-25 took `groupHomePage/page.js` as scheduled, replaced that flattening with a
               tracked `gamesError`, and passes an `errorState` prop checked in the branch ABOVE
               this one. The warning survives the fix: this branch means "nothing here yet" and
               NOTHING else — do not let a failure reach it again. */
            <>
            {refreshNotice}
            <EmptyState
                ref={gamesFocusRef}
                icon="Dices"
                heading="No game nights logged yet"
                body="Log a night you played and the group's history builds up here."
                action={
                    userRole && userRole !== 'pending' ? (
                        /* The per-CTA `min-h-11` is DROPPED here (D-30, same file pass). It
                           became redundant when plan 88.6-06 put `min-h-11` on the `Button`
                           cva base at EVERY viewport (D-09); the 87.8 D-13/D-14 rejection it
                           used to cite is about a floor on the `.btn` CLASS, which stays
                           rejected — square-by-design controls wear that class. This element
                           is a `Button`, so it opted in. The floor is not lost, only relocated. */
                        <Button
                            variant="primary"
                            onClick={onAddEvent}
                        >
                            Log a game night
                        </Button>
                    ) : undefined
                }
            />
            </>
        );
    }

    return (
        <div>
            <Heading ref={gamesFocusRef} level={2} size="heading" className="text-content-primary mt-8 mb-4">{GROUP_GAMES_TITLE}</Heading>
            {refreshNotice}

            {/* Sorting Controls */}
            {/* DECISION Phase 88.9-52 (W10): the row, its left group and the label all wrap and may shrink (flex-wrap, min-w-0), and the select is capped at its row (max-w-full), chosen OVER the one unbreakable line this was: at 375px with doubled text that line was wider than the screen and the whole group page scrolled sideways (measured 643px). At ordinary text size everything fits on one line and nothing here bites; the 88-21 w-auto below stands. gap-2 is the space between wrapped lines and between the left group and Filter. Taking the wraps off is a decision, not a cleanup. AMENDED Phase 89.6-17 (O-M3): owner pick O-M3 = A+, 2026-11-22 ('Keep the drop-downs. When one does not fit beside its label it drops to its own row'): the left group and the label keep their natural width (no min-w-0, HR-2), so the select moves to its own line at its natural width, capped at the row, instead of being squeezed under its chosen label; pixel-identical at 375 normal text. */}
            <div className="mb-6 flex flex-wrap items-center justify-between gap-2 bg-surface-page p-edge-card md:p-edge-page rounded-card">
                <div className="flex flex-wrap items-center gap-2">
                    <label className="flex flex-wrap items-center gap-2">
                        <span className="text-sm text-content-secondary whitespace-nowrap">Sort by:</span>
                        {/* DECISION Phase 88-21 (Req 1): `w-auto` overrides the primitive's
                            `block w-full`. This select sits INLINE beside its "Sort by:" span on
                            one toolbar row, unlike the two filter selects below it which are
                            stacked and genuinely full-width. Taking the primitive default here
                            would push the select onto its own line and break the toolbar. Same
                            override 88-19 used for the reminder-window select.
                            AMENDED Phase 89.6-17 (O-M3): w-auto stands as the select's natural width up to max-w-full; the row wraps only when the select does not fit (A+). */}
                        <SelectControl
                            id="group-games-sort"
                            name="group-games-sort"
                            value={sortBy}
                            onChange={(e) => setSortBy(e.target.value)}
                            className="w-auto max-w-full"
                        >
                            <option value="name">Name</option>
                            <option value="theme">Theme</option>
                            <option value="player_count">Player Count</option>
                        </SelectControl>
                    </label>
                    {/* DECISION Phase 88.6.1-48 (D-31 sort toggle): the owner ruled this on
                        2026-10-05, "Ok and ratified" (wording batch 2, row D: the sort arrow's
                        screen-reader name "Sort order: ascending" / "Sort order: descending",
                        plan 48 option A; the arrow grows to 44px on phones) — string S1.
                        CHOSEN: the name in words from the two hoisted constants above; the glyph in
                        an aria-hidden span; the `title` hover tip kept byte-identical.
                        REJECTED: the hover tip as the name (it tells a phone user to "click", the
                        D-16 class); the arrow glyph as the name (a known screen-reader gap);
                        dropping the `title` the way plan 88.6.1-54 drops the home-card gear's under
                        D-19 (that title repeated its name word for word; this one carries the one
                        fact the name lacks, is the only words a sighted desktop user sees, and the
                        ratified option A keeps it).
                        WHAT A SCREEN READER HEARS: the name ("Sort order: ascending, button"), then
                        the `title` as the accessible description ("Ascending (click to reverse)") —
                        typically straight after the name on NVDA and JAWS, after a pause as a hint
                        on VoiceOver. Whether iPhone VoiceOver speaks the word "click" is measured in
                        the phase's VoiceOver check (plan 88.6.1-57); a heard "click" is a wording
                        question for the owner about the tip's words, never a reason to delete the
                        tip.
                        FLOOR: the arrow sits in Filter's row and the phase's 44x44 rule covers it;
                        phone-scoped `min-h-11 md:min-h-0` like its neighbours, plus
                        `min-w-11 md:min-w-0` because the arrow is under 44px wide.
                        Changing any of this is a decision, not a cleanup. */}
                    <button
                        aria-label={sortOrder === 'asc' ? SORT_ASCENDING_LABEL : SORT_DESCENDING_LABEL}
                        onClick={() => setSortOrder(nextSortOrderAnnounced())}
                        className="px-3 py-2 min-h-11 md:min-h-0 min-w-11 md:min-w-0 border border-line rounded-btn text-sm text-content-primary hover:bg-surface-hover active:opacity-75 focus:outline-hidden focus-visible:focus-ring transition-colors"
                        title={sortOrder === 'asc' ? 'Ascending (click to reverse)' : 'Descending (click to reverse)'}
                    >
                        <span aria-hidden="true">{sortOrder === 'asc' ? '\u2191' : '\u2193'}</span>
                    </button>
                    {/* DECISION 88.6.1 code review A-34: the new order is announced through this polite
                        region, mounted EMPTY and written only by a press, in the ratified S1 words (the
                        two hoisted constants). CHOSEN OVER relying on the button's name swap alone: a
                        label change on the focused control does not announce (UI-SPEC §7.3, restated at
                        FriendInvitePanel.js), so the list re-sorted with no word. No clear-at-start is
                        needed: the two values alternate, so every press changes the text. Removing the
                        region is a decision, not a cleanup. */}
                    <StatusRegion id="group-games-sort-status" className="sr-only" message={sortAnnouncement} />
                </div>
                {/* DECISION Phase 88.6.1-48 (D-21 / D-44): Filter is a DISCLOSURE — it shows and
                    hides a panel — so it carries `aria-expanded` plus an `aria-controls` that is
                    present ONLY while the panel exists, the house rule of DECISION Phase 88.6-16
                    (D-12) and its amendment DECISION Phase 88.6-59. REJECTED: (a) `aria-pressed`,
                    D-21's first wording, superseded by D-44 because "pressed" would misstate a
                    control that opens a panel; (b) an always-present `aria-controls`, a dangling
                    reference while the panel is closed (88.6-59 rejected it by name).
                    The accent fill and the "Filter (n)" name report filters APPLIED;
                    `aria-expanded` reports the panel OPEN. Two facts, kept apart on purpose.
                    FLOOR phone-scoped `min-h-11 md:min-h-0`, in the static part of the className;
                    no `min-w` because Filter is wider than 44px. Changing this is a decision, not
                    a cleanup. */}
                <button
                    aria-expanded={filterOpen}
                    {...(filterOpen ? { 'aria-controls': filterPanelId } : {})}
                    onClick={() => setFilterOpen(prev => !prev)}
                    className={`px-3 py-2 min-h-11 md:min-h-0 border rounded-btn text-sm active:opacity-75 transition-colors focus:outline-hidden focus-visible:focus-ring ${
                        (filterWinner || filterPicker)
                            ? 'border-line-accent bg-surface-muted text-content-accent hover:bg-surface-elevated'
                            : 'border-line text-content-secondary hover:bg-surface-hover'
                    }`}
                >
                    Filter{(filterWinner || filterPicker) ? ` (${(filterWinner ? 1 : 0) + (filterPicker ? 1 : 0)})` : ''}
                </button>
            </div>

            {filterOpen && (
                <div id={filterPanelId} className="mb-6 bg-surface-page p-edge-card md:p-edge-page rounded-card border border-line -mt-3 rounded-t-none">
                    <div className="flex flex-col sm:flex-row gap-3">
                        <label className="flex-1">
                            <span className="text-sm text-content-secondary block mb-1">Winner</span>
                            <SelectControl
                                id="group-games-filter-winner"
                                name="group-games-filter-winner"
                                value={filterWinner}
                                onChange={(e) => setFilterWinner(e.target.value)}
                            >
                                <option value="">All</option>
                                {winnerOptions.map(opt => (
                                    <option key={opt.key} value={opt.key}>
                                        {opt.username}{opt.is_custom ? ' (guest)' : ''} ({opt.totalCount} {opt.totalCount === 1 ? 'win' : 'wins'})
                                    </option>
                                ))}
                            </SelectControl>
                        </label>
                        <label className="flex-1">
                            <span className="text-sm text-content-secondary block mb-1">Picker</span>
                            <SelectControl
                                id="group-games-filter-picker"
                                name="group-games-filter-picker"
                                value={filterPicker}
                                onChange={(e) => setFilterPicker(e.target.value)}
                            >
                                <option value="">All</option>
                                {pickerOptions.map(opt => (
                                    <option key={opt.key} value={opt.key}>
                                        {opt.username}{opt.is_custom ? ' (guest)' : ''} ({opt.totalCount} {opt.totalCount === 1 ? 'pick' : 'picks'})
                                    </option>
                                ))}
                            </SelectControl>
                        </label>
                    </div>
                </div>
            )}

            {/* Filtered count */}
            {(filterWinner || filterPicker) && filteredGames.length > 0 && (
                <p className="text-sm text-content-muted mb-4">
                    Showing {filteredGames.length} of {games.length} {games.length === 1 ? 'game' : 'games'}
                </p>
            )}

            {/* Empty filter state */}
            {(filterWinner || filterPicker) && filteredGames.length === 0 && (
                <div className="text-center py-8 bg-surface-page rounded-card border border-line">
                    <p className="text-content-secondary mb-3">No games match these filters</p>
                    <button
                        onClick={() => { setFilterWinner(''); setFilterPicker(''); }}
                        // DECISION Phase 89.6-46 (ring-games-1): G2 side room paid back by a negative margin, with G1 rounded-sm (rounded-sm px-1 -mx-1, the house form) OVER a ring tight on the words — measured radius 0, ink to ring 2px left and right, every census cell on S13-history-no-match (owner pick O-1 B, 2026-11-22; rule 10). Changing this is a decision, not a cleanup.
                        className="text-content-link hover:text-content-link-hover active:opacity-75 text-sm focus:outline-hidden focus-visible:focus-ring rounded-sm px-1 -mx-1"
                    >
                        Clear filters
                    </button>
                </div>
            )}

            {/* Games Display */}
            {(!(filterWinner || filterPicker) || filteredGames.length > 0) && (
                sortBy === 'theme' ? (
                    /* Theme-grouped layout with dividers */
                    <div>
                        {groupedByTheme.map((group, groupIndex) => (
                            <div key={group.theme}>
                                {/* UI-SPEC §4.5, the ratified EYEBROW role (Caption 12 / 700 / uppercase / tracking),
                                    matching `CalendarListView.js:1009`: BOTH the size and the weight move
                                    here — `text-sm` (14) -> `text-xs` (12) is this role's rung, and 600 ->
                                    700 because 600 is a prohibition outside the `Button` label (§4.2). It
                                    stays a `<div>`: an eyebrow is not a heading, and making it one would
                                    put a level into an outline that deliberately has none here. */}
                                <div className={`text-xs font-bold text-content-secondary uppercase tracking-wider border-b border-line pb-1 mb-3${groupIndex > 0 ? ' mt-6' : ''}`}>
                                    {group.theme}
                                </div>
                                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                                    {group.games.map((game) => (
                                        <GameCard key={game.id} game={game} groupId={groupId} sortBy={sortBy} formatRating={formatRating} formatPlayerCount={formatPlayerCount} timezone={timezone} />
                                    ))}
                                </div>
                            </div>
                        ))}
                    </div>
                ) : (
                    /* Flat grid layout */
                    <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                        {filteredGames.map((game) => (
                            <GameCard key={game.id} game={game} groupId={groupId} sortBy={sortBy} formatRating={formatRating} formatPlayerCount={formatPlayerCount} timezone={timezone} />
                        ))}
                    </div>
                )
            )}
        </div>
    );
}