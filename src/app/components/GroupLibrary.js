'use client';

import { useState, useEffect, useRef, useMemo, useCallback } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { groupsAPI } from '../../lib/api';
import SafeImage from './SafeImage';
import { EmptyState } from '../../components/ui/EmptyState';
import { Button } from '../../components/ui/Button';
import { useFetchErrorState } from '../../components/ui/useFetchErrorState';
import { FetchErrorBanner } from '../../components/ui/FetchErrorBanner';
import { Input, SelectControl } from '../../components/ui/Input';
import { revealTabInStrip } from '../../lib/hooks/useScrollEdges';
import { logger, errCtx } from '@/lib/logger';

const OWNER_FILTER_LABEL = 'Filter by owner';

export default function GroupLibrary({ groupId }) {
  const router = useRouter();
  const [games, setGames] = useState([]);
  const [members, setMembers] = useState([]);
  const [loading, setLoading] = useState(true);
  const [expandedId, setExpandedId] = useState(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedOwner, setSelectedOwner] = useState(null);
  const [sortBy, setSortBy] = useState('name');
  const [showAllOwners, setShowAllOwners] = useState(false);
  /* DECISION Phase 88-18 (Req 6 / T-88-18-01): the library fetch failure is tracked as its own
     state instead of being swallowed by the `console.error` it used to be. Before this, a failed
     `getGroupLibrary` left `games` at [] and fell straight through to the empty-library copy —
     the surface told the group its shelf was bare when the request had failed. Empty and failed
     are different facts on different surfaces (UI-SPEC 9.2). Do not collapse them back. */
  const [libraryError, setLibraryError] = useState(null);
  const loaded = useRef(false);
  const mounted = useRef(true);
  // The owner chip bar, and its keyboard reveal: see ring-library-1 at the bar.
  const chipBarRef = useRef(null);
  const revealChipByKeyboard = (e) => {
    const chip = e.currentTarget;
    let byKeyboard = false;
    try { byKeyboard = chip.matches(':focus-visible'); } catch { byKeyboard = false; }
    if (byKeyboard && chipBarRef.current) revealTabInStrip(chipBarRef.current, chip);
  };

  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  // Hoisted out of the mount effect so the error banner's Retry can re-run the
  // very same fetch (the hook needs a stable callable, not an effect body).
  const fetchLibrary = useCallback(async () => {
    if (!groupId) return;
    try {
      setLoading(true);
      setLibraryError(null);
      const data = await groupsAPI.getGroupLibrary(groupId);
      if (!mounted.current) return;
      setGames(data.games || []);
      setMembers(data.members || []);
      loaded.current = true;
    } catch (error) {
      // AC-2 WIDENED (owner 2026-09-09) x D2 (owner 2026-09-13): a library-fetch failure is NOT
      // an AC-16 (a) site, so this takes `logger.info` — a Sentry BREADCRUMB. `logger.error`
      // is REJECTED here: it is `Sentry.captureException`, an EVENT, which would buy Session
      // Replay volume the ROADMAP `:28` convert-on-touch gate never asked for. `logger.warn` is
      // not a cheaper middle arm — it is `Sentry.captureMessage`, also an event. The message
      // string is byte-identical to the `console.error` it replaces, and `errCtx` bounds the
      // payload to the error's name and message (T-84-01); the raw `Error` is never passed as
      // `logger.info`'s second argument, whose type is `Record<string, unknown>`
      // (`logger.ts:31`) — a mistake `npm run typecheck` cannot see in a `.js` file.
      logger.info('Error fetching group library:', errCtx(error));
      if (!mounted.current) return;
      // Keep the ERROR object, not a flattened string: useFetchErrorState reads
      // `ApiError.code` off it to pick the right user-facing copy.
      setLibraryError(
        error instanceof Error ? error : new Error("The group library request didn't complete.")
      );
    } finally {
      if (mounted.current) setLoading(false);
    }
  }, [groupId]);

  useEffect(() => {
    if (!groupId || loaded.current) return;
    fetchLibrary();
  }, [groupId, fetchLibrary]);

  // Retry must clear the once-only guard, or the refetch silently no-ops.
  const retryLibrary = useCallback(() => {
    loaded.current = false;
    return fetchLibrary();
  }, [fetchLibrary]);

  const libraryErrorState = useFetchErrorState({
    isError: Boolean(libraryError),
    error: libraryError,
    refetch: retryLibrary,
  });

  // Filtering + sorting (derived, not modifying source data)
  const filteredGames = useMemo(() => {
    let result = [...games];

    // Filter by owner
    if (selectedOwner) {
      result = result.filter(game =>
        game.owners.some(o => o.user_id === selectedOwner)
      );
    }

    // Filter by search
    if (searchQuery.trim()) {
      const q = searchQuery.trim().toLowerCase();
      result = result.filter(game =>
        game.name.toLowerCase().includes(q)
      );
    }

    // Sort
    result.sort((a, b) => {
      switch (sortBy) {
        case 'name':
          return (a.name || '').localeCompare(b.name || '');
        case 'players': {
          const aVal = a.min_players;
          const bVal = b.min_players;
          if (aVal == null && bVal == null) return (a.name || '').localeCompare(b.name || '');
          if (aVal == null) return 1;
          if (bVal == null) return -1;
          return aVal - bVal || (a.name || '').localeCompare(b.name || '');
        }
        case 'time': {
          const aVal = a.playing_time;
          const bVal = b.playing_time;
          if (aVal == null && bVal == null) return (a.name || '').localeCompare(b.name || '');
          if (aVal == null) return 1;
          if (bVal == null) return -1;
          return aVal - bVal || (a.name || '').localeCompare(b.name || '');
        }
        case 'complexity': {
          const aVal = a.weight;
          const bVal = b.weight;
          if (aVal == null && bVal == null) return (a.name || '').localeCompare(b.name || '');
          if (aVal == null) return 1;
          if (bVal == null) return -1;
          return aVal - bVal || (a.name || '').localeCompare(b.name || '');
        }
        default:
          return 0;
      }
    });

    return result;
  }, [games, selectedOwner, searchQuery, sortBy]);

  const clearFilters = () => {
    setSearchQuery('');
    setSelectedOwner(null);
    setSortBy('name');
  };

  const hasActiveFilters = searchQuery.trim() || selectedOwner || sortBy !== 'name';

  // Loading skeleton
  if (loading) {
    return (
      <div className="mt-4 space-y-3">
        {[...Array(5)].map((_, i) => (
          <div key={i} className="flex items-center gap-3 p-edge-card bg-surface-page rounded-card animate-pulse">
            <div className="w-10 h-10 bg-surface-muted rounded-sm" />
            <div className="flex-1 space-y-2">
              <div className="h-4 bg-surface-muted rounded-sm w-1/3" />
              <div className="h-3 bg-surface-muted rounded-sm w-1/2" />
            </div>
          </div>
        ))}
      </div>
    );
  }

  // The library FAILED to load — a different fact from an empty library, and it
  // is checked first so the empty copy can never stand in for a failure.
  if (libraryErrorState.showError) {
    return (
      <div className="mt-4">
        <FetchErrorBanner
          state={libraryErrorState}
          thing="this library"
          reportContext="Group library (group home page)"
        />
      </div>
    );
  }

  // Empty library (no games at all) — Req 6 / UI-SPEC 9.2.
  if (games.length === 0) {
    return (
      <div className="mt-4 bg-surface-page rounded-card">
        <EmptyState
          icon="Library"
          heading="This library is empty"
          body="Games your group owns show up here. Add a few from your profile to get started."
          action={
            <Button asChild variant="primary" className="min-h-11">
              <Link href="/userProfile">Add games</Link>
            </Button>
          }
        />
      </div>
    );
  }

  return (
    <div className="mt-4">
      {/* Search bar */}
      <div className="mb-3">
        <Input
          id="group-library-search"
          name="group-library-search"
          aria-label="Search games"
          type="text"
          placeholder="Search games..."
          value={searchQuery}
          onChange={(e) => setSearchQuery(e.target.value)}
        />
      </div>

      {/* Sort dropdown + game count */}
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <label className="flex flex-wrap items-center gap-2">
          <span className="text-sm text-content-secondary">Sort:</span>
          {/* `w-auto`: inline beside its "Sort:" span on a toolbar row — same shape as
              GroupGamesList's sort select. See the marker there.
              AMENDED Phase 89.6-42 (O-M3): owner pick O-M3 = A+, 2026-11-22 ("Keep the drop-downs.
              When one does not fit beside its label it drops to its own row"): w-auto is the
              select's natural width up to max-w-full; the label and the row wrap only when the
              select or the count does not fit, as GroupGamesList's sort row does after plan
              89.6-17. Nothing is squeezed (no item may shrink below its words), and at normal
              text nothing moves: the row's gap only sets a minimum between two items that sit
              far apart. */}
          <SelectControl
            id="group-library-sort"
            name="group-library-sort"
            value={sortBy}
            onChange={(e) => setSortBy(e.target.value)}
            className="w-auto max-w-full"
          >
            <option value="name">Name (A-Z)</option>
            <option value="players">Player Count</option>
            <option value="time">Play Time</option>
            <option value="complexity">Complexity</option>
          </SelectControl>
        </label>
        <span className="text-sm text-content-muted">
          {filteredGames.length} {filteredGames.length === 1 ? 'game' : 'games'}
        </span>
      </div>

      {/* Owner chip bar.

          DECISION Phase 88.6-32 (§4.5, the pill/chip-ink row): both chip shapes below take
          **700**, not 400. 400 was REJECTED — these are filled pills (`bg-btn-primary` when
          selected, `bg-surface-muted` otherwise) and the ink has to hold against its own fill,
          which is the same reason §4.5 gives for `UpcomingCountPill.tsx` and
          `MemberChipStack.tsx`. The 500 they carried is a prohibition outside the `Button`
          label (§4.2), so leaving it was never an option; the choice was 400 or 700.

          DECISION Phase 88.6.1-48 (D-21 / D-44): the chips are PRESSED toggles and carry
          `aria-pressed`, read from the same comparison each fill ternary reads. `All` is a
          ONE-WAY toggle (pressing it while pressed changes nothing). Accepted: it reports a true
          state, and its pressed state is the only non-colour cue that no owner filter is active.
          REJECTED: a radio group (the D-20 icon-picker pattern). A member chip is TWO-way
          (pressing the selected member returns to All), and a radio cannot be un-checked by
          activating it; a radio group would also bring roving-tabindex keyboard work (D-43) to a
          row that needs none.
          FLOOR as in the Profile Days row: phone-scoped `min-h-11 md:min-h-0`, plus
          `min-w-11 md:min-w-0` because `All` and short usernames are under 44px wide; both sit in
          the static part of each className, so pressed and unpressed both carry them.
          The bar's `-mt-1 pt-1` is the focus ring's top inset (#211): `overflow-x-auto` makes the
          bar clip in both axes, and the chips' ring draws 4px outside them. Chosen over `pt-1`
          alone, REJECTED because it shifts the chips down 4px at every width; the pair mirrors the
          bar's own `-mx-1 px-1` and moves nothing. Removing `pt-1` cuts off the ring's top edge
          again; removing only `-mt-1` shifts the chips 4px.
          The bar is a named group (#210, owner 2026-10-13): role="group" with
          `aria-label={OWNER_FILTER_LABEL}` (the ratified words, screen-reader only). Chosen over
          leaving the row unnamed (the pressed state said WHO was picked, nothing said WHAT the
          chips do) and over a visible label above the chips (a look change no ruling made). The
          Days row's `aria-labelledby` form was not copied because this bar has no visible text to
          point at. Changing any of this is a decision, not a cleanup.
          AMENDED Phase 89.6-42 (chip-cap): each member chip is capped at the bar's window
          (max-w-full) and its name may break inside it (wrap-break-word). Chosen OVER a chip
          wider than the window (measured at 320 wide with 200% text: a 30-letter username made
          one chip 529px in a 304px window, so that name could not be read without scrolling
          sideways inside the bar) and OVER cutting the name (P1: text is never cut to fit). A
          chip that fits its window is unchanged at every size, the bar still scrolls sideways
          between chips, and the All chip needs no cap.
          AMENDED Phase 89.6-46: owner pick O-1 = B, 2026-11-22 ('Two-colour ring, 2px: a thin inner
          band plus a darker outer ring'); a chip reached by keyboard while partly outside the bar is
          brought into view by the shared strip helper (ring-library-1 below); the bar's insets above
          are unchanged. */}
      {/* DECISION Phase 89.6-46 (ring-library-1): a chip that takes KEYBOARD focus while partly outside the bar is brought into view by the one shared strip helper (src/lib/hooks/useScrollEdges.ts ("export function revealTabInStrip(")), OVER BP-5 scroll-p-2 on the bar (the route's form; measured no effect: the browser scrolls a focused chip only when it is wholly hidden, so a chip 5 to 113px past the edge kept its ring cut with 0, 4 and 8px of scroll padding alike) and OVER scrolling on every focus (a tap on a part-hidden chip would scroll the bar at normal text: the D70 textarea finding) — measured cut right 9 on E2E Owner at 320 x 568 / 200%, clippedBy this bar, every census cell on R07-library (owner pick O-1 B, 2026-11-22; rule 10). The :focus-visible test is what keeps a tap unchanged: a button matches it after keyboard input, not after a tap or click (measured: a tap on a part-hidden chip leaves the bar where it was). Changing this is a decision, not a cleanup. */}
      <div ref={chipBarRef} role="group" aria-label={OWNER_FILTER_LABEL} className="mb-4 -mt-1 pt-1 overflow-x-auto flex gap-2 pb-1 -mx-1 px-1">
        <button
          aria-pressed={selectedOwner === null}
          onClick={() => setSelectedOwner(null)}
          onFocus={revealChipByKeyboard}
          className={`shrink-0 px-3 py-1 min-h-11 md:min-h-0 min-w-11 md:min-w-0 rounded-full text-sm font-bold active:opacity-75 transition-colors focus:outline-hidden focus-visible:focus-ring ${
            selectedOwner === null
              ? 'bg-btn-primary text-btn-primary-text'
              : 'bg-surface-muted text-content-secondary hover:text-content-primary'
          }`}
        >
          All
        </button>
        {members.map((member) => (
          <button
            key={member.user_id}
            aria-pressed={selectedOwner === member.user_id}
            onClick={() => setSelectedOwner(member.user_id === selectedOwner ? null : member.user_id)}
            onFocus={revealChipByKeyboard}
            className={`shrink-0 max-w-full wrap-break-word px-3 py-1 min-h-11 md:min-h-0 min-w-11 md:min-w-0 rounded-full text-sm font-bold active:opacity-75 transition-colors focus:outline-hidden focus-visible:focus-ring ${
              selectedOwner === member.user_id
                ? 'bg-btn-primary text-btn-primary-text'
                : 'bg-surface-muted text-content-secondary hover:text-content-primary'
            }`}
          >
            {member.username}
          </button>
        ))}
      </div>

      {/* Filter/search returns 0 results */}
      {filteredGames.length === 0 && hasActiveFilters && (
        <div className="text-center py-8 bg-surface-page rounded-card border border-line">
          <p className="text-content-secondary mb-3">No games found</p>
          <button
            onClick={clearFilters}
            // DECISION Phase 89.6-46 (ring-library-2): G2 side room paid back by a negative margin, with G1 rounded-sm (rounded-sm px-1 -mx-1, the house form) OVER a ring tight on the words — measured radius 0, ink to ring 2px left and right, every census cell on S14-library-no-match (owner pick O-1 B, 2026-11-22; rule 10). Changing this is a decision, not a cleanup.
            className="text-content-link hover:text-content-link-hover active:opacity-75 text-sm focus:outline-hidden focus-visible:focus-ring rounded-sm px-1 -mx-1"
          >
            Clear filters
          </button>
        </div>
      )}

      {/* Game list */}
      <div className="space-y-1">
        {filteredGames.map((game) => {
          const isExpanded = expandedId === game.id;
          const ownerCount = game.owners?.length || 0;

          // Build metadata segments, skipping nulls
          const metaParts = [];
          if (game.min_players != null || game.max_players != null) {
            if (game.min_players != null && game.max_players != null) {
              metaParts.push(`${game.min_players}-${game.max_players} players`);
            } else if (game.min_players != null) {
              metaParts.push(`${game.min_players}+ players`);
            } else {
              metaParts.push(`Up to ${game.max_players} players`);
            }
          }
          if (game.playing_time != null) {
            metaParts.push(`${game.playing_time} min`);
          }
          if (game.weight != null) {
            metaParts.push(`${game.weight.toFixed(1)} weight`);
          }

          return (
            <div key={game.id} className="bb-media border border-line rounded-card overflow-hidden">
              {/* Collapsed row.
                  DECISION Phase 89.6-42 (S2): owner first look 2026-11-22, S2 = Drop ("the Play history rule"):
                  the row's 2.5rem picture is not drawn while the row's inside is under 13.25rem
                  (picture 2.5rem + gap 0.75rem + a 10rem words column), the sum GroupGamesList's
                  R4 C3 drop uses
                  (src/app/components/GroupGamesList.js ("DECISION Phase 88.9-52 (R4 C3")); the game
                  name beside it is its text twin. Chosen OVER the picture on its own line (the owner
                  ruled Drop) and OVER a smaller picture (P1: nothing is shrunk to fit). The row's
                  edge is the card edge token (12px at every text size; it was 0.75rem, the same 12px
                  at normal text), so at 320 wide with 200% text the row's inside is 262px against a
                  424px threshold.
                  THE CONTAINER IS THE CARD BOX ABOVE, NOT THIS BUTTON, and the threshold is written
                  against it as 13.25rem + 24px (the 24px is this button's two 12px edges, so it is
                  the same line as "the row's inside under 13.25rem"; a changed edge changes that
                  number). Chosen OVER the button as the container, measured 2026-11-26 in Chromium:
                  a button that is a query container reads a rem threshold again only when its own
                  box changes size, so with a px edge a change of text size alone left the picture
                  drawn (341px of row, text 16px to 32px: still drawn; one pixel of width later:
                  gone), while a plain box reads it again at once. A page loaded at the large size
                  was right either way; this keeps it right when the size changes on an open page.
                  The words column and the count keep their R4 D2 wrap rules: the
                  bb-media row and text blocks are NOT used here, because their 10rem basis would
                  move the words at 320 with normal text, a change nobody picked. Normal text is
                  unchanged at 320 and 375; at 768 with 200% text the picture stays. Changing this
                  is a decision, not a cleanup. */}
              <button
                onClick={() => setExpandedId(isExpanded ? null : game.id)}
                aria-expanded={isExpanded}
                aria-controls={`library-row-${game.id}`}
                // DECISION Phase 89.6-46 (ring-library-3): G1, the card's inner corner (card radius less its 1px border, 11px) only while the row holds keyboard focus, OVER a square ring and OVER the menu's 4px rounded-sm: the card clips the row to its 11px inner curve, and screenshots at 375 x 667 (dark, 8x) showed the inset ring's corners shaved by that curve at 0 and 4px and whole at 11px — measured radius 0, ring corner 0, every census cell on R07-library and R07-library-open (owner pick O-1 B, 2026-11-22; rule 10). At rest the row is square as before. Changing this is a decision, not a cleanup.
                className="w-full flex flex-wrap items-center gap-x-3 gap-y-1 p-edge-card hover:bg-surface-hover active:opacity-75 transition-colors text-left focus:outline-hidden focus-visible:focus-ring-inset focus-visible:rounded-[calc(var(--radius-card)_-_1px)]"
                style={{ minHeight: '56px' }}
              >
                <SafeImage
                  src={game.thumbnail_url || game.image_url}
                  alt={game.name}
                  className="w-10 h-10 rounded-sm object-cover shrink-0 @max-[calc(13.25rem_+_24px)]:hidden"
                />
                <div className="flex-1 max-w-full">
                  {/* §4.5 HIERARCHY outcome: 500 -> 700. This is the row's one primary string. It is a
                      `<p>`, not an `<hN>`, so the A1 heading-`truncate` ruling does not reach it
                      and `truncate` stays — these are 40px-tall list rows, not cards.
                      AMENDED Phase 88.9-52 (R4 D2, owner 2026-11-18): the game name wraps in full, by
                      whole words, with no line limit; truncate is REMOVED. The owner ruled that the
                      no-cut rule reaches this line too, heading or not, and a list row gives way to
                      it: text is not cut to keep a layout tidy, because enlarged text is the setting
                      a cut defeats. The row may WRAP, the Friends-row form
                      (src/app/friends/page.js ("AMENDED Phase 88.9-52 (R4 B1, the round-4 re-shoot")):
                      the words column's floor is its longest word (flex-1 with the automatic
                      minimum, capped at the row by max-w-full) in place of min-w-0, and its
                      NEIGHBOURS move first: the words drop under the 2.5rem picture, and the owner
                      count, kept to the right (ml-auto) and on one line, drops under the words.
                      The sum at 320 wide with text at 200%: the row's inside is 206px (320 - 64
                      page - 2 - 48 row padding), the picture and its gap take 104 and the count
                      with its gap about 130, which left the name nothing; Weekend at 28px bold is
                      about 136px. Stacked, the name has the whole 206. REJECTED: wrap-anywhere or keeping min-w-0 (one
                      letter per line, the owner's We/eke/nd W/arr/iors); a fixed rem floor (it
                      stacks a short name at ordinary text); shrinking the picture; letting the
                      count wrap inside itself. NOT DECIDED HERE, the owner's call: not drawing the
                      picture at large text (his Play history ruling, R4 C3) in place of stacking.
                      AMENDED Phase 89.6-42 (S2): decided 2026-11-22, the owner's S2 = Drop: the
                      picture is not drawn at large text (see the Phase 89.6-42 S2 decision at the
                      row); the words and count rules above stand.
                      At ordinary text with an ordinary name nothing moves.
                      The facts line below (players, minutes, weight) is the SECOND cut on this
                      row, routed under the same ruling: it wraps in full too. It is the only
                      place those facts are shown (the open row lists owners), so the cut hid
                      facts, not decoration. */}
                  <p className="font-bold text-content-primary wrap-break-word text-sm">{game.name}</p>
                  {metaParts.length > 0 && (
                    <p className="text-xs text-content-muted wrap-break-word">{metaParts.join(' \u00B7 ')}</p>
                  )}
                </div>
                <span className="ml-auto text-xs text-content-muted shrink-0 whitespace-nowrap">
                  {ownerCount} {ownerCount === 1 ? 'owner' : 'owners'}
                </span>
              </button>

              {/* Expanded section.
                  DECISION Phase 89.6-42 (library-open): P1 ("MUST NOT cap, shrink or cut text"): the
                  open row reveals by grid rows (0fr to 1fr) instead of a fixed 10rem max-height,
                  which cut a long owner list at 200% text, and each owner button is capped to the
                  row so a name wider than the row breaks inside it instead of being cut; chosen
                  OVER a larger fixed height (still a cap) and OVER dropping the open and close
                  motion (where the browser interpolates grid rows the 200ms ease is kept; elsewhere
                  it opens at once). Normal text: the open and closed states are unchanged.
                  The row button carries aria-expanded and aria-controls, since a closed row's
                  content is no longer in the accessibility tree. A closed row is inert (removed
                  from the Tab order and the accessibility tree while it stays mounted for the
                  motion), the house form of the R3-D phone menu in Header.js; a focusable invisible
                  control fails focus-visible. Chosen OVER the hidden attribute (it would cut the
                  close motion) and OVER a conditional mount (the same, and it resets the owner
                  list's show-all state).
                  Closed, the content is also visibility hidden (the invisible class): it draws
                  nothing, which keeps it out of the Tab order and the accessibility tree in a
                  browser without inert too, and it is how the large-text read tells text that is
                  not shown from text that is cut (measured 2026-11-26: with inert alone the read
                  listed every closed row's owners and its game link as cut, in every cell).
                  Visibility is part of the 200ms transition, so it switches at the END of the
                  close and at the START of the open: the motion is kept. Changing this is a
                  decision, not a cleanup. */}
              <div
                id={`library-row-${game.id}`}
                inert={isExpanded ? undefined : ''}
                className={`grid transition-all duration-200 ease-in-out ${
                  isExpanded ? 'grid-rows-[1fr] opacity-100' : 'grid-rows-[0fr] opacity-0 invisible'
                }`}
              >
                <div className="overflow-hidden">
                <div className="px-edge-card pb-3 pt-2 border-t border-line bg-surface-page">
                  <OwnerList
                    owners={game.owners || []}
                    showAll={showAllOwners && expandedId === game.id}
                    onToggleShowAll={() => setShowAllOwners(prev => !prev)}
                    onSelectOwner={(userId) => setSelectedOwner(userId)}
                  />
                  <button
                    onClick={(e) => {
                      e.stopPropagation();
                      router.push(`/gameDetail?game_id=${encodeURIComponent(game.id)}&group_id=${encodeURIComponent(groupId)}`);
                    }}
                    // DECISION Phase 89.6-46 (ring-library-4): G2 side room paid back by a negative margin, with G1 rounded-sm (rounded-sm px-1 -mx-1) OVER a ring tight on the words — measured radius 0, ink to ring 2px left and right, every census cell on R07-library-open (owner pick O-1 B, 2026-11-22; rule 10). Changing this is a decision, not a cleanup.
                    className="mt-2 text-sm text-content-link hover:text-content-link-hover active:opacity-75 focus:outline-hidden focus-visible:focus-ring rounded-sm px-1 -mx-1"
                  >
                    View game
                  </button>
                </div>
                </div>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

function OwnerList({ owners, showAll, onToggleShowAll, onSelectOwner }) {
  if (!owners || owners.length === 0) return null;

  const VISIBLE_LIMIT = 3;
  const hasMore = owners.length > VISIBLE_LIMIT;
  const visibleOwners = showAll ? owners : owners.slice(0, VISIBLE_LIMIT);
  const remaining = owners.length - VISIBLE_LIMIT;

  return (
    <p className="text-sm text-content-secondary wrap-break-word">
      <span className="text-content-muted">Owned by </span>
      {visibleOwners.map((owner, i) => (
        <span key={owner.user_id}>
          {i > 0 && ', '}
          <button
            onClick={(e) => {
              e.stopPropagation();
              onSelectOwner(owner.user_id);
            }}
            // DECISION Phase 89.6-46 (ring-library-5): G2 side room paid back by a negative margin, with G1 rounded-sm (rounded-sm px-1 -mx-1; the cap widens by the same 8px, max-w-[calc(100%+0.5rem)], so a capped long name keeps its room) OVER a ring tight on the words — measured radius 0, ink to ring 2px, every census cell on R07-library-open (owner pick O-1 B, 2026-11-22; rule 10). Changing this is a decision, not a cleanup.
            className="max-w-[calc(100%+0.5rem)] text-content-link hover:text-content-link-hover hover:underline active:opacity-75 focus:outline-hidden focus-visible:focus-ring rounded-sm px-1 -mx-1"
          >
            {owner.username}
          </button>
        </span>
      ))}
      {hasMore && !showAll && (
        <button
          onClick={(e) => {
            e.stopPropagation();
            onToggleShowAll();
          }}
          // DECISION Phase 89.6-46 (ring-library-6): G1 rounded-sm only, OVER the G2 house form here: with px-1 (ml-1 turned into padding) its box overlapped the owner name before it by 4px, since both need 4px of side room and their gap is ml-1, 4px (CI run 46291133403, the large-text sweep: overlap of E2E Ben and and 1 more at the 215 x 466 zoom on R07-library-open); a wider gap would move the words 4px at normal text, so the G2 part is an owner look item in the ledger — measured radius 0, ink to ring 2px, every census cell on R07-library-open (owner pick O-1 B, 2026-11-22; rule 10). Changing this is a decision, not a cleanup.
          className="max-w-full text-content-link hover:text-content-link-hover hover:underline active:opacity-75 ml-1 focus:outline-hidden focus-visible:focus-ring rounded-sm"
        >
          and {remaining} more
        </button>
      )}
    </p>
  );
}
