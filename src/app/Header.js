'use client'
import { useState, useEffect, useRef } from 'react';
import Link from 'next/link'
import { useUser } from '@auth0/nextjs-auth0/client';
import DieLogo from './components/DieLogo';
import NotificationBell from './components/NotificationBell';
import ThemeToggle from './components/ThemeToggle';
import { useUnreadNotificationCount } from './components/UnreadNotificationProvider';
import FeedbackButton from './components/FeedbackButton';
import { iconTextSize } from '@/components/ui/Icon';

// Copy row H5 ("Name of the top navigation bar"), owner-ratified 2026-10-04 (D-30): the name of
// the one primary-navigation landmark. breadcrumbNavOverflow.test.ts resolves the nav by this name.
const MAIN_NAV_LABEL = 'Main';

// DECISION Phase 89.6-26 (O-M4-icons): the Toggle menu button holds a 44px box at every text size and
// its icon follows text to 32px through inline min() sizes, chosen OVER the rem padding and w-6 icon
// that doubled the box to 88px at 200% (a 44px floor never needs 88) and OVER a fixed 24px icon (the
// owner picked an icon that grows). The dot scales with the icon. Changing this is a decision, not a
// cleanup.
// The four sizes, from plan 89.6-06's formula (src/components/ui/Icon.tsx ("export function iconTextSize")):
// the icon is 24px at 100% and 32px from 133% up; the padding is what is left of 44px around it (10px,
// then 6px); the dot is the icon x 10 / 24 (10px, then about 13.3px), on the icon's top-right corner
// (1px in, as built) but never closer than 2px to the box edge, so its 2px halo stays inside the box
// (6px at 100%, 2px at the cap). Inline styles, because Tailwind v4 emits no class for an interpolated
// value. At any text size above 100% the halo covers part of the button's 4px inset focus band at the
// top-right corner while the button has keyboard focus (overlap = max(0, 4 + 2 - inset) px: about 1px
// at 106%, 4px at the cap): review M121, an owner look ruling, recorded and not changed here.
const MENU_ICON_SIZE = iconTextSize(24);
const MENU_DOT_SIZE = `calc(${MENU_ICON_SIZE} * 10 / 24)`;
const MENU_DOT_INSET = `max(2px, calc((44px - ${MENU_ICON_SIZE}) / 2 + 1px - ${MENU_DOT_SIZE} / 2))`;
const MENU_BUTTON_PADDING = `calc((44px - ${MENU_ICON_SIZE}) / 2)`;

function Header(){
    const { user, error, isLoading } = useUser();
    const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
    const triggerRef = useRef(null);
    const wasOpenRef = useRef(false);
    // The header strip, watched while the menu is open (88.9-52 R4 S2, the effect below).
    const stripRef = useRef(null);

    // MOB-08 (Plan 77-01): mobile hamburger unread-indicator dot.
    // Same totalCount source as the in-menu bell badge — the
    // UnreadNotificationProvider (mounted in app/layout.js) owns the
    // single pending-invites fetch + the friend-request count. Hook is
    // safe to call here even when logged out (provider returns
    // totalCount = 0 in that case); gating the render below on
    // `user && totalCount > 0` handles the logged-out case explicitly.
    const { totalCount } = useUnreadNotificationCount();

    // Escape closes the mobile hamburger menu while it's open.
    // The listener is a document keydown listener attached only while the menu
    // is open and removed on close or unmount. FeedbackButton once carried the
    // same idiom and removed it under DECISION Phase 88-17 (Req 9)
    // (src/app/components/FeedbackButton.js:61, `DECISION Phase 88-17 (Req 9)`)
    // because its modal is a Radix dialog that owns its own Escape; this menu
    // is not a Radix dialog, so it keeps its own listener.
    // Scope-limited per CONTEXT D-01: closes hamburger only — no app-wide
    // escape-sweep event (no current consumers; YAGNI).
    //
    // DECISION Phase 88.6.1-45 (D-08a): CHOSEN — return when the event is
    // already default-prevented, the precedent at src/app/gameDetail/page.js:606
    // (the description-collapse listener, `event.defaultPrevented`). A layer
    // that claimed the Escape owns it: the bell panel's shared useDismissal hook
    // (src/components/ui/useDismissal.ts) default-prevents the Escape it acts
    // on, and so does a Radix dialog that dismisses.
    // WHY it is required, not belt-and-braces: the Next 14 App Router hydrates
    // React on the document itself (the next package's dist/client/app-index.js
    // sets its app element to document), so React's root listener and this one
    // sit on the SAME node; the bell's stopPropagation cannot stop a later
    // listener there. Without this line one Escape with the Invites panel open
    // (`variant="row" label="Invites"`, below in this file) closes the panel AND
    // this menu. Pinned by Header.test.tsx HD-1, which models that order.
    // REJECTED (a): relying on the claiming layer's stopPropagation — true only
    // in a jsdom test, where React's root is a div; false in production.
    // REJECTED (b): registering this listener in the capture phase — it would
    // run BEFORE the bell's React handler and close the menu first, which is
    // the bug.
    // REJECTED (c): copying the precedent's two other bails (an editable
    // target, an open dialog) — this panel holds no editable control, and a
    // Radix dialog that consumes an Escape already default-prevents it, so this
    // one condition covers that case (HD-3).
    // REJECTED (d): a React onKeyDown on the header instead of a document
    // listener — it would miss an Escape pressed while focus is outside the
    // header, and D-08a asked for the bail, not a new listener model.
    // Removing the default-prevented condition, or moving this listener to the
    // capture phase, is a decision, not a cleanup.
    useEffect(() => {
        if (!mobileMenuOpen) return;

        function handleKeyDown(e) {
            if (e.key !== 'Escape' || e.defaultPrevented) return;
            setMobileMenuOpen(false);
        }

        document.addEventListener('keydown', handleKeyDown);
        return () => document.removeEventListener('keydown', handleKeyDown);
    }, [mobileMenuOpen]);

    // Focus restore: when the menu transitions from open → closed,
    // return keyboard focus to the hamburger trigger button.
    // Guard with wasOpenRef so the focus call doesn't fire on initial mount.
    useEffect(() => {
        if (wasOpenRef.current && !mobileMenuOpen) {
            triggerRef.current?.focus();
        }
        wasOpenRef.current = mobileMenuOpen;
    }, [mobileMenuOpen]);

    // DECISION Phase 88.9-52 (R4 S2): an open menu closes when its own button stops being drawn,
    // which is the moment the stylesheet swaps the phone header for the desktop list (the marker
    // on the strip below has the rule). CHOSEN OVER leaving the state open behind a hidden
    // panel, as it was: the dim layer behind the menu is a sibling of the strip, cannot read the
    // strip's width, and so can no longer be hidden by a class of its own; left open it would
    // dim the page and swallow the first click with no menu on screen. CHOSEN OVER a script that
    // works out the width for itself (the R21 marker's rejected script): this reads only what
    // the stylesheet decided, so the 40rem rule lives in one place. The watcher exists only
    // while the menu is open. Focus is not moved: the button it would go back to is not drawn.
    // Removing this while the dim layer has no md class brings that stuck dim layer back.
    // AMENDED Phase 89.6-26 (S-9): checked at 800 x 900, doubled text dropped to normal with the menu
    // open: the menu and the dim layer close, because the strip's h-16 is rem and resizes. The strip's
    // height follows text on purpose; a px height would bring the stuck dim layer back (and plan
    // 89.6-03's 4.5rem toast offsets are derived from it). e2e/chrome-large-text.spec.ts ("S-9 (89.6-26)").
    useEffect(() => {
        if (typeof ResizeObserver === 'undefined' || !mobileMenuOpen) return;
        const strip = stripRef.current;
        const trigger = triggerRef.current;
        if (!strip || !trigger) return;
        const observer = new ResizeObserver(() => {
            if (getComputedStyle(trigger).display === 'none') setMobileMenuOpen(false);
        });
        observer.observe(strip);
        return () => observer.disconnect();
    }, [mobileMenuOpen]);

    // DECISION Phase 88.9-52 (W6, owner at the after-build look page: no logo and no menu until the
    // check finishes): while the session is still being read the header is the real strip with the
    // brand in it, chosen OVER the empty strip this line used to return (a page that shows its own
    // loading card under a blank bar read as broken) and OVER drawing the lists and the menu button
    // early (which links they hold depends on whether someone is signed in, and a signed-in person
    // would see Login flash). So three things wait for the answer, each behind sessionKnown below:
    // the desktop list, the phone menu button and the phone panel. The brand is the same link, in
    // the same one Main landmark, so nothing moves when the rest arrives.
    const sessionKnown = !isLoading;
    if (error) return <div>{error.message}</div>;

    // DECISION Phase 89.6-26 (W2): the header's sign-in entry reads Sign in, the word every banner and
    // link in the app uses (owner ruling W2, 2026-11-22: 'W2) yes'), chosen OVER Login beside Sign in on
    // the same page. Changing this is a decision, not a cleanup.
    const navLinks = user
        ? [
            { href: '/', label: 'Home', isLink: true },
            { href: '/friends', label: 'Friends', isLink: true },
            { href: '/userProfile/', label: 'Profile', isLink: true },
            { href: '/api/auth/logout', label: 'Logout', isLink: false },
          ]
        : [
            { href: '/api/auth/login', label: 'Sign in', isLink: false },
          ];

    return (
        <>
            {/* Dim backdrop — sibling of the header so it sits above the page
                but below the menu in z-order. Rendered unconditionally with
                class-toggle so the fade animation plays on both directions.
                pointer-events-none on closed state ensures it never eats clicks.
                AMENDED Phase 88.9-52 (R4 S2): its md class is gone. From md the menu can now be
                open (a strip under 40rem, the marker on the strip below), and this layer is
                outside the strip, so no class here can follow that rule. It is drawn whenever
                the menu is open, and the menu closes itself when its button stops being drawn
                (this file ("an open menu closes when its own button stops being drawn")). */}
            <div
                className={`fixed inset-0 bg-black/60 backdrop-blur-xs z-40 transition-opacity duration-200 ease-out ${
                    mobileMenuOpen
                        ? 'opacity-100'
                        : 'opacity-0 pointer-events-none'
                }`}
                onClick={() => setMobileMenuOpen(false)}
                aria-hidden="true"
                data-slot="header-menu-dim"
            />

            {/* DECISION Phase 88.3 (Req 7 / UI-SPEC §5.8.2): the focus ring is scoped to
                amber-400 for this whole header subtree — chosen OVER letting Req 7's global
                light-mode ring (purple-700) apply here.

                MEASURED BASIS: the header/nav chrome is DARK IN BOTH THEMES — a deliberate,
                shipped choice (`globals.css` `--color-bg-header`: warm-800 light / warm-900
                dark; `--color-bg-nav`: purple-900; recorded as "intentional, keep" in
                `.planning/research/DESIGN-SYSTEM-REFERENCE-2026.md:613`, `Header vs nav colors`). Against that dark
                ground Req 7's purple-700 ring reads 1.93:1 on warm-800, 1.78:1 on purple-900
                and 1.38:1 on warm-700 (header-hover) — all below WCAG 2.4.11's 3:1 floor. The
                value dark mode already uses, amber-400, reads 9.00 / 8.30 / 6.27 on those same
                three grounds. Everything inside this container inherits it, including the two
                desktop icon-only triggers (NotificationBell / ThemeToggle) that gained their
                first focus-visible ring in this same plan.

                Rejected — overriding `--color-focus-ring` here instead of `--ring`. That shape
                looks like the shipped `src/app/components/EventScheduler.tsx:253` (`THE OVERRIDDEN PROPERTY IS`) precedent but is INERT on
                this chain. That precedent overrides a ONE-hop alias; this ring chain is TWO
                hops (`--color-focus-ring` -> `--ring` -> the emitted `--tw-ring-color`), and
                `--ring: var(--color-focus-ring)` is declared on `:root`, so its `var()` is
                substituted at computed-value time THERE and descendants inherit an
                already-resolved hex. Compiled against this project's own tailwindcss@4.3.3, the
                consumer utility emits `.focus-visible\:ring-focus-ring:focus-visible {
                --tw-ring-color: var(--ring); }` — it reads `--ring`, never
                `--color-focus-ring`. A descendant override of the latter compiles cleanly, goes
                green in every gate that only checks the class string, and changes nothing on
                screen. `darkChromeLegibility.test.ts` test 2 asserts that shape is absent.

                Rejected — a `dark:` variant fix. Useless here: the ground is dark in BOTH
                themes, so there is no light/dark fork to hang the fix on.

                Changing either of these is a decision, not a cleanup.

                AMENDED Phase 88.9-05 (owner pick A3d, 2026-10-31): the amber scope ends at the bell panel — its
                light card section re-scopes --ring to the page ring
                (src/app/components/NotificationBell.js ("DECISION Phase 88.9-05")); the chrome itself keeps amber-400.

                AMENDED Phase 89.6-12 (focus-ring): owner pick O-1 = B, 2026-11-22: this subtree also scopes the
                two-tone pair (amber-400 outside, purple-950 inside), the same values as the dark theme, because
                the header is dark in both themes; the old ring scope stays beside it until plan 89.6-13 converts
                the consumers and removes it.
                AMENDED Phase 89.6-13 (codemod): the old ring scope is removed; the pair is the subtree's only ring scope. */}
            {/* DECISION Phase 88.9-52 (R4 S2, the round-3 capture: at 768px with doubled text the
                40px site name ran straight into Home, and the desktop list ran off the right edge
                of the screen: Profile cut, Logout and the theme switch out of reach): from md the
                desktop list is drawn only while this strip is at least 42rem wide. Under that the
                header is the phone header: the menu button, its panel, and the site name on R21's
                fit rule. The strip is a named query container and four sites read it, each
                keeping its md class: the list (hidden again under 42rem), the menu button and the
                panel (drawn again under 42rem) and the name (its md rung only from 42rem). A
                container max is exclusive and a min inclusive, so the two spellings meet exactly.
                WHY 42rem: the name at its md size (34px logo, 0.625rem gap, 7.87em of 1.25rem)
                and the signed-in list (about 23rem: four words, the bell, the theme switch, five
                1.5rem gaps) need about 35.6rem + 34px of the strip, counting its 2rem of side
                padding; 42rem leaves 6.4rem less 34px between them, 69px at ordinary text and
                172px doubled. At ordinary text the strip is 48rem at md, so md alone still
                decides and nothing changes. The list's width is read off a capture frame, not
                measured in a browser by this change; e2e/touch-targets.spec.ts ("R21 (88.9-52 R4 S2)") is the
                rendered proof and Header.test.tsx (S2 arithmetic) works the sum.
                CHOSEN OVER the R21 clamp or the logo alone beside the list (at 768 doubled the
                list alone is about 740px of a 704px row, so links stay out of reach whatever the
                name does), OVER letting the list wrap (the bar is 4rem tall and the bell and the
                theme switch are 2.25rem each: two lines do not fit), OVER a list that scrolls
                sideways (it would clip the bell's panel), and OVER a script that measures. In the
                phone header every link is in the menu, so every link is reachable.
                The floating feedback button still shows from md (its own md class): at these
                sizes the menu's Send feedback row and the button are both there, on purpose.
                (AMENDED Phase 88.9-52 (R4 C4, owner 2026-11-18): no longer. While this strip is
                under the switch the floating button is not drawn and the menu's row is the one
                entry, as on a phone. The button reads the same width from a box of its own:
                src/app/components/FeedbackButton.js ("HOW IT LEARNS THE HEADER'S STATE, with no script.").)
                Changing 42rem at one site and not the others splits the header: Header.test.tsx
                (S2 tokens) holds the four together.
                AMENDED Phase 88.9-52 (R4 B4, round 4, 2026-11-18): the width is 40.25rem, not 42rem.
                The round-4 re-shoot (r4-m) measured what the lines above estimated: at 200% text
                the list is 745.3px (23.29rem) and the space after the 40px name is the screen
                width less 1178px (22px at 1200, 102px at 1280, 166px at 1344), which is 2rem of
                padding + the 34px logo + 0.625rem + the 9.84rem name + the list: 34px + 35.75rem.
                THE SUM: the list is drawn when the screen is at least md (768px, a media query
                that a larger root text size does not move) and this strip is at least the
                switch (rem of the root, which it does move). The tightest case is the text size
                at which the switch lands exactly on 768px: with the switch at T rem that is a
                root of 768 / T px, and the space after the name there is
                768 - 34 - 35.75 x 768 / T. For 48px: T >= 35.75 x 768 / 686 = 40.03rem. 40.25rem
                is the next quarter step: its tightest case is 51.8px, at text about 119% on a
                768px screen. At 200% the desktop list now returns at 1288px (it was 1344px) with
                110px after the name. REJECTED: 38.5rem, the number the 200% case alone gives
                (1226px / 32): at 125% text it draws the list on a 770px screen with 21px after
                the name. REJECTED: 40rem, which also brings the list back at exactly 1280px
                doubled: its tightest case is 47.5px, half a pixel short. At ordinary text the
                strip is 48rem at md, so md alone still decides and nothing changes.
                Header.test.tsx (S2 arithmetic) works this sum from the measured numbers.
                AMENDED Phase 88.9-52 (R4 D5, owner 2026-11-18): the width is 40rem, not 40.25rem.
                The value R4 B4 rejected is now CHOSEN, by the owner, OVER 40.25rem: with doubled
                text the desktop list is back at exactly a 1280px screen (40 x 32; 40.25rem gave
                1288px, so a 1280 laptop at 200% stayed on the phone menu by 8px). Its price, which
                he accepted: the tightest space after the name is 47.5px in place of 51.8px, half a
                pixel under the 48px R4 B4 asked for, at one text size only (a 19.2px root, text
                at 120%, on a 768px screen: 768 - 34 - 35.75 x 19.2). At 200% and 1280 the space is
                102px. The floating feedback button's own box switches at the same 40rem
                (src/app/components/FeedbackButton.js ("AMENDED Phase 88.9-52 (R4 D5, owner 2026-11-18): 40rem")).
                Header.test.tsx (S2 arithmetic) shows the sum and holds a 47px floor. */}
            <div ref={stripRef} className="w-full h-16 bg-surface-header border-b border-line-strong sticky top-0 z-50 [--focus-ring-outer:var(--amber-400)] [--focus-ring-inner:var(--purple-950)] @container/header">
                {/* DECISION Phase 88.6.1-45 (AC-18, HEADER-NAV-LANDMARK-RULING, copy row H5):
                    CHOSEN — this inner container is the ONE nav landmark, named by
                    MAIN_NAV_LABEL. It is the nearest element that holds BOTH lists — the desktop
                    list and the phone panel sit in different subtrees below it — so one landmark
                    serves both widths, with the brand link and the "Toggle menu" button inside
                    it. A nav is display block like the div it replaced: nothing visible changes.
                    REJECTED (a): one nav per list, both named "Main" — "exactly one" fails and a
                    screen reader lists two identical landmarks.
                    REJECTED (b): a nav around the desktop list only — the phone, the primary
                    surface, would have none.
                    REJECTED (c): making the phone panel the nav — the panel is inert while closed
                    (owner ruling R3-D, below), so at phone width the landmark would leave the
                    accessibility tree with the menu closed, and the desktop list would still need
                    its own.
                    The panel below stays a div (darkChromeLegibility.test.ts test 6 finds it as
                    one) and keeps its inert attribute; the amber ring override stays on the outer
                    container and the panel. breadcrumbNavOverflow.test.ts lists this nav by file
                    and name (NAMED_NAVS).
                    The brand link and the desktop list's links carry no focus utility on purpose
                    for now — they paint the browser's default outline (an indicator is present),
                    and adopting the house ring is a look call routed to Phase 88.9
                    (.planning/deferred/phase-88.9.md, the entry headed "Header brand link and
                    desktop nav links ride the browser's default focus outline").
                    AMENDED Phase 88.9-05 (owner pick A10c, 88.9-PICKS-A.json, 2026-10-31): answered — the
                    brand link and both list links wear the HOUSE offset ring with the header-coloured
                    halo (9.00 light / 10.76 dark), chosen OVER the UA outline (2.51:1 light at 1280)
                    and OVER the fleet no-offset ring-ring (A10a, not picked).
                    AMENDED Phase 89.6-43 (logo-ring): the brand link and both list links draw a
                    4px-rounded ring with 4px side room paid back by a negative margin (rule 10
                    G1 + G2), owner pick O-1 B, 2026-11-22, answering his 'the ring is too close on
                    the right hand side to Night' and 'Why do some rings get rounded corners and
                    others get square corners?'; at ordinary text nothing moves.
                    Splitting, moving or renaming this landmark is a decision, not a cleanup. */}
                <nav aria-label={MAIN_NAV_LABEL} className="w-full max-w-[100rem] mx-auto px-4 h-full">
                    {/* 88.9-52 (R21): this row is the query container the site name measures itself
                        against (its DECISION marker is on the name below). */}
                    <div className="@container flex justify-between items-center h-full">
                        {/* Brand.
                            DECISION Phase 89.6-43 (logo-ring): side room as padding paid back by an equal negative margin,
                            chosen OVER plain padding (it would move the name and push the menu
                            button) and OVER a larger outline offset (the ring would sit further
                            off the logo mark on the left, where it already looked roomier). The
                            link's margin box is what it was, so the name, the logo and every
                            neighbour stay where they were; only the link's own border box is 4px
                            wider a side. e2e/chrome-ring-geometry.spec.ts ("const BRAND_BOX_375")
                            holds both boxes at 375. Changing this is a decision, not a cleanup. */}
                        <Link href="/" className="flex items-center gap-2.5 rounded-sm px-1 -mx-1 text-white hover:opacity-90 transition-opacity focus:outline-hidden focus-visible:focus-ring">
                            <DieLogo size={34} />
                            {/* EXEMPT FROM THE R2 TYPE SWEEP — owner: Phase 88.9 (UI-SPEC §4.3,
                                CONTEXT D-02). `text-lg md:text-xl` is a breakpoint-grown size, and
                                §4.3's general rule says a breakpoint-grown size picks ONE rung. It
                                is NOT applied here: the same §4.3 paragraph routes THIS site — the
                                brand wordmark — to Phase 88.9 as a LOOK CALL, and the routing wins
                                over the general rule. Plan 88.6-34 swept the rest of this file and
                                deliberately left these two classes byte-unchanged. Collapsing them
                                to one rung is 88.9's decision, not a cleanup.
                                AMENDED Phase 88.9-37 (owner pick C100, 88.9-PICKS-B2.json item C10,
                                votes-b2 v11, read 2026-11-05 1:10 PM Pacific; UI-SPEC R2-50): RULED —
                                the pair stays as this wordmark's recorded exception to §4.3's one-rung
                                rule (18 at 375, 20 from md; dark 16.95), chosen OVER C10b (18 at every
                                width, the desktop wordmark shrinks a rung) and C10c (20 at every width,
                                the phone wordmark grows a rung). The exemption is now an owner accept,
                                not a pending look call; collapsing the pair is a decision, not a
                                cleanup.
                                AMENDED Phase 88.9-52 (R21, owner 2026-11-17, pick Fit or logo; his
                                words: "we should at least cap it as large as we can before it creates
                                the line breaks. If that's 18, that's fine."): at enlarged text the
                                name is held at the LARGEST size that keeps it on one line between the
                                logo and the menu button, never below its ordinary 18px, and where
                                18px cannot fit the logo stands alone. At ordinary text nothing
                                changes: C10a's pair above still reads 18 on a phone and 20 from md
                                (the phone rung is now the cap of the fit rule, 1.125rem, in place of
                                the text-lg class; the line height is the same 1.75rem).
                                HOW, with no script measuring: the row above is a query container.
                                The size is clamp(18px, (row - 34px logo - 3.375rem - 8px) / 8,
                                1.125rem): 3.375rem is the gap after the logo (gap-2.5) plus the menu
                                button (p-2.5 round a w-6 icon), both of which grow with text, 8px is
                                the clearance kept before the button, and 8 is the name's width in em
                                (measured 7.87 at this weight and tracking, rounded up). The name
                                never wraps. Under a row of 186px + 3.375rem, which is exactly where
                                that size would pass under 18px (34 + 8 + 18 x 8), the name is
                                visually hidden; it stays in the link, so the home link keeps its
                                name for a screen reader.
                                WHERE EACH STATE HOLDS (computed from the rule; the row is the screen
                                less 2rem): at doubled text the logo stands alone under 358px wide
                                (so at 320), the name is about 20px at 375 (the capture measured 20px
                                as the largest fit there) and reaches its doubled 36px from 502px; at
                                150% the logo stands alone under 315px and the name is 25.5px at 375.
                                From md the menu button is gone and the md rung applies unchanged.
                                REJECTED: the name at its text-scaled size (36px at doubled text: it
                                broke onto 3 lines and spilled out of the bar, capture g); a flat
                                18px cap at every enlarged size (the owner asked for the largest that
                                fits); shrinking under 18px to stay on screen (13px at 320, smaller
                                than at ordinary text); a script that measures the row (a class rule
                                does it). Changing the constants without re-measuring the name, the
                                logo size, the gap or the menu button is a decision, not a cleanup:
                                Header.test.tsx (R21 lockstep) holds them together.
                                AMENDED Phase 88.9-52 (R4 S2): "From md the menu button is gone and
                                the md rung applies unchanged" above is now true only while the
                                strip is at least 40rem wide (ordinary text: always). Under that the
                                menu button is back from md too, so the md rung waits for the same
                                40rem and this fit rule holds the name instead: at 768 with doubled
                                text it is the full doubled 36px on one line, 8px or more before the
                                button. The marker is on the strip:
                                this file ("desktop list is drawn only while this strip is at least 42rem wide").
                                AMENDED Phase 89.6-26 (O-M4-icons): the menu button no longer grows with
                                text (owner pick O-M4 = Fixed+, 2026-11-22), so both rules count it as
                                44px beside the 0.625rem gap; at 100% the sum is the same 54px.
                                Re-measured: at doubled text the name is about 25.6px at 375 and shows
                                at about 18.75px at 320 (it gave way there before); the logo stands
                                alone under about 314px wide. e2e/touch-targets.spec.ts ("R21 (88.9-52)")
                                reads it and Header.test.tsx (R21 lockstep) holds the constants. */}
                            <span className="text-[length:clamp(18px,calc((100cqw_-_34px_-_44px_-_0.625rem_-_8px)_/_8),1.125rem)] leading-7 whitespace-nowrap @max-[calc(230px_+_0.625rem)]:sr-only md:@min-[40rem]/header:text-xl font-bold tracking-tight text-white">
                                Next Game Night
                            </span>
                        </Link>

                        {/* Desktop nav */}
                        {/* DECISION Phase 88.6-34 (D-03 / UI-SPEC §4.5): `font-medium` DELETED —
                            the EMPHASIS outcome (400, with a colour token doing the work), chosen
                            OVER the HIERARCHY outcome (700). 700 would render the entire desktop
                            nav bold, which is not hierarchy but shouting; the nav's separation from
                            the page already comes from `text-white` on the dark header ground, so
                            400 loses nothing. `text-sm` STAYS — Label 14 is the correct rung for a
                            nav label and is already on the scale. Restoring 500 is a decision. */}
                        {/* 88.9-52 R4 S2: hidden again from md while the strip is under 40rem (the marker on the strip). */}
                        {sessionKnown && <ul className="hidden md:flex gap-x-6 items-center text-white text-sm md:@max-[40rem]/header:hidden">
                            {navLinks.map(({ href, label, isLink }, index) => (
                                <li key={label} className="flex items-center gap-x-6">
                                    {isLink ? (
                                        <Link
                                            href={href}
                                            className="rounded-sm px-1 -mx-1 hover:text-accent transition-colors focus:outline-hidden focus-visible:focus-ring"
                                        >
                                            {label}
                                        </Link>
                                    ) : (
                                        <a
                                            href={href}
                                            className="rounded-sm px-1 -mx-1 hover:text-accent transition-colors focus:outline-hidden focus-visible:focus-ring"
                                        >
                                            {label}
                                        </a>
                                    )}
                                    {/* Insert NotificationBell after Profile (second item for logged-in users) */}
                                    {user && label === 'Profile' && (
                                        <NotificationBell user={user} />
                                    )}
                                </li>
                            ))}
                            <li><ThemeToggle /></li>
                        </ul>}

                        {/* Mobile menu button — `relative` parent lets the
                            MOB-08 unread-indicator dot absolutely position
                            over the hamburger icon's top-right corner.

                            DECISION Phase 88-28 (Req 4): `p-2.5` chosen OVER `p-2` (10 + 24 + 10
                            = 44x44, up from 8 + 24 + 8 = 40x40) and OVER the invisible
                            `after:-inset-0.5` hit extension used at `ClickableMemberName` and
                            `GameComboInput`. The pseudo-element technique exists for controls
                            that must stay small TO THE EYE inside a text line; nothing here
                            constrains this button's visible size — it has no background, so
                            growing its padding is invisible — and the extension would leave the
                            button's own box at 40x40, which a `boundingBox()` assertion (plan
                            88-30) would read as still failing. Layout cost is 4px in a
                            `justify-between` row inside an `h-16` header: the icon shifts 2px
                            left of the container's `px-4` edge and nothing reflows.
                            87.8-08 logged this as a "40x40 FAIL" by arithmetic and RESEARCH
                            flagged it as assumption A7 (never measured in a browser); 88-30's
                            e2e is what settles it. Going back to `p-2` is a decision.
                            88.9-52 R4 S2: drawn again from md while the strip is under 40rem (the
                            marker on the strip); inline-block is a button's own display.
                            AMENDED Phase 89.6-26 (O-M4-icons): the box is now a held 44px (padding
                            computed from the icon) and the icon follows text to 32px; at 100% it is
                            the same 10 + 24 + 10. The constants and their marker are at the top of
                            this file ("DECISION Phase 89.6-26 (O-M4-icons)").
                            DECISION Phase 89.6-46 (ring-header-2): G1 rounded-sm OVER a square ring — measured radius 0, ring
                            corner 0, ink to ring 4px, clippedBy null, all six census cells (S01-header) (owner pick O-1 B,
                            2026-11-22; rule 10). The button paints no ground at rest or on hover, so the corner shows only in
                            the ring. Changing this is a decision, not a cleanup. */}
                        {sessionKnown && <button
                            ref={triggerRef}
                            className="relative md:hidden md:@max-[40rem]/header:inline-block text-white hover:text-accent active:opacity-75 transition-colors focus:outline-hidden focus-visible:focus-ring-inset rounded-sm"
                            onClick={() => setMobileMenuOpen(!mobileMenuOpen)}
                            aria-label="Toggle menu"
                            aria-expanded={mobileMenuOpen}
                            style={{ padding: MENU_BUTTON_PADDING }}
                        >
                            <svg style={{ width: MENU_ICON_SIZE, height: MENU_ICON_SIZE }} fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                {mobileMenuOpen ? (
                                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                                ) : (
                                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 6h16M4 12h16M4 18h16" />
                                )}
                            </svg>

                            {/* MOB-08: unread-notification dot.
                                - bg-red-500 matches NotificationBell badge token verbatim.
                                  AMENDED Phase 88.9-01 (M3b): no longer true — the NotificationBell count badges moved to the bg-badge-count token (#b91c1c, they carry a digit); this decorative dot keeps red-500 on purpose (no text, so no text-contrast floor applies).
                                - rounded-full matches the bell badge shape language.
                                - h-2.5 w-2.5 (~10px) reads as a dot, not a numeric badge.
                                - absolute top-1.5 right-1.5 positions inside the button's p-2.5
                                  padding so the dot sits at the hamburger icon's top-right
                                  corner without overflowing the tap surface. Phase 88-28 moved
                                  BOTH together (p-2 -> p-2.5, top-1/right-1 -> top-1.5/right-1.5):
                                  the dot's offset is measured from the button's border box, so
                                  raising the padding without raising the inset would push the
                                  dot 2px further from the icon corner it is meant to sit on.
                                - ring-2 ring-surface-header gives the dot a header-bg halo
                                  so it visually separates from the white hamburger lines
                                  (Slack/Discord/Linear pattern).
                                - aria-hidden because it's decorative; the button's
                                  aria-label "Toggle menu" stays unchanged.
                                  AMENDED 2026-10-19 (88.6.1 code review CR-2 / A-33): the
                                  menu contents did NOT announce the unread state (the
                                  Invites row's name is fixed). The count now reaches
                                  screen readers as the Invites row trigger's description
                                  ("N pending" / "None pending", NotificationBell.js at the
                                  CR-2 DECISION marker), read when the menu is opened.
                                - Inherits md:hidden from the parent button — desktop
                                  renders zero hamburger UI and therefore zero dot.
                                - No animation per CONTEXT D (badge appears/disappears
                                  instantly when count crosses 0).
                                AMENDED Phase 89.6-26 (dot): drawn by the header-dot token (plan
                                89.6-09), value still red-500. Correction: the dot carries meaning
                                (unread), so WCAG 1.4.11 applies; red-500 measures 3.99 light and 4.77
                                dark on the header ground. Its size and inset are now computed from the
                                icon (dot = icon x 10 / 24, on the icon's top-right corner, never closer
                                than 2px to the box edge), so the 88-28 note about moving the inset
                                with the padding is carried by the formula. The earlier bullet's
                                'aria-hidden because it's decorative' is superseded for contrast only:
                                the dot stays aria-hidden because its text equivalent is the Invites
                                row's description, heard once the menu is open (CR-2); the closed
                                button carries no spoken unread cue, a spoken-output gap owned by Phase
                                89.8 (.planning/deferred/phase-89.8.md, review M119). */}
                            {user && totalCount > 0 && (
                                <span
                                    className="absolute rounded-full bg-header-dot ring-2 ring-surface-header"
                                    style={{ top: MENU_DOT_INSET, right: MENU_DOT_INSET, width: MENU_DOT_SIZE, height: MENU_DOT_SIZE }}
                                    aria-hidden="true"
                                />
                            )}
                        </button>}
                    </div>

                    {/* Mobile dropdown — rendered unconditionally with class-toggle so
                        BOTH open and close animations play (mount/unmount strips the
                        element before CSS transition can run, killing the exit animation).
                        pointer-events-none on closed state prevents the off-screen menu
                        from eating clicks on the page below. */}
                    {/* DECISION Phase 88.3 (Req 7 / UI-SPEC §5.8.2): the same amber-400 ring
                        override as the header container above. This panel is a separate
                        subtree root — it is `absolute`-positioned but still a DOM descendant
                        of the header container, so strictly it would inherit; the override is
                        repeated here so the panel keeps a legible ring if it is ever hoisted
                        or portalled out. Same measured basis (purple-700 = 1.93:1 on warm-800,
                        amber-400 = 9.00:1), same two Rejected alternatives: NOT `--color-focus-ring`
                        (inert — `--ring` resolves on `:root`; see the container's marker), and
                        NOT a `dark:` variant (the ground is dark in both themes). That is a
                        decision, not a cleanup.

                        AMENDED Phase 88.9-05 (owner pick A3d, 2026-10-31): the amber scope ends at the bell panel — its
                        light card section re-scopes --ring to the page ring
                        (src/app/components/NotificationBell.js ("DECISION Phase 88.9-05")); the chrome itself keeps amber-400.
                        AMENDED Phase 89.6-12: the phone menu scopes the two-tone pair too.
                        AMENDED Phase 89.6-13 (codemod): the old ring scope is removed; the pair is the subtree's only ring scope.

                        DECISION Phase 88.3 (owner ruling R3-D, 2026-08-25): `inert` while the
                        menu is CLOSED — chosen OVER a conditional mount (Rejected). The comment directly
                        above establishes why this panel renders unconditionally: mount/unmount
                        strips the element before the CSS transition can run, killing the exit
                        animation. But "hidden" here is only `-translate-y-full opacity-0
                        pointer-events-none`, none of which removes anything from the Tab
                        order — so all three rows inside (each carrying `focus:outline-hidden`)
                        stayed keyboard-reachable while invisible, and a keyboard user tabbing
                        past the closed hamburger landed on rows they could not see. `inert`
                        removes the subtree from the a11y tree and the Tab order without
                        touching the mount the exit animation needs; a conditional mount would
                        fix the Tab order by re-breaking the animation. React 18.2.0 here, so
                        the empty-string attribute form is required (React 19 would accept a
                        boolean `inert` prop). That is a decision, not a cleanup.

                        AMENDED Phase 88.9-52 (W6): the panel now waits for the session answer
                        (sessionKnown), with the menu button that opens it. That is NOT the
                        conditional mount R3-D rejected: R3-D is about open and closed, and the exit
                        animation it protects cannot be running while there is no button to have
                        opened the menu. Once the session is known the panel is mounted for good,
                        closed and inert, exactly as before.
                        88.9-52 R4 S2: drawn again from md while the strip is under 40rem (the
                        marker on the strip).

                        DECISION Phase 89.6-26 (menu-scroll): the open menu scrolls inside itself below
                        the strip, chosen OVER a panel taller than the screen (at 320 x 568 with doubled
                        text the settings rows sat below the screen inside the sticky strip, unreachable)
                        and OVER smaller text in the menu (GR: nothing is shrunk to fit). The strip is
                        4rem, so the cap is 100dvh less 4rem; at 100% the panel is shorter than any phone
                        screen and nothing changes. Changing this is a decision, not a cleanup. */}
                    {sessionKnown && <div
                        className={`md:hidden absolute top-16 left-0 right-0 md:@max-[40rem]/header:block bg-surface-header border-t border-line-header border-b border-line-accent shadow-theme-lg max-h-[calc(100dvh_-_4rem)] overflow-y-auto overscroll-contain scroll-p-2 transition-all duration-200 ease-out [--focus-ring-outer:var(--amber-400)] [--focus-ring-inner:var(--purple-950)] ${
                            mobileMenuOpen
                                ? 'translate-y-0 opacity-100'
                                : '-translate-y-full opacity-0 pointer-events-none'
                        }`}
                        inert={mobileMenuOpen ? undefined : ''}
                        data-slot="header-menu-panel"
                    >
                        {/* DECISION Phase 89.6-46 (ring-header-1): G1 focus-visible:rounded-sm OVER a square ring — measured radius 0, ring corner 0, clippedBy null, all six census cells (O01, the menu page links) (owner pick O-1 B, 2026-11-22; rule 10). The corner rounds only while the row holds keyboard focus, so the full-bleed row and its square hover ground are unchanged at rest. Changing this is a decision, not a cleanup. */}
                        <ul className="flex flex-col py-2">
                            {navLinks.map(({ href, label, isLink }) => (
                                <li key={label}>
                                    {isLink ? (
                                        <Link
                                            href={href}
                                            className="block px-4 py-3 text-white hover:text-accent hover:bg-surface-header-hover active:opacity-75 transition-colors focus:outline-hidden focus-visible:focus-ring-inset focus-visible:rounded-sm"
                                            onClick={() => setMobileMenuOpen(false)}
                                        >
                                            {label}
                                        </Link>
                                    ) : (
                                        <a
                                            href={href}
                                            className="block px-4 py-3 text-white hover:text-accent hover:bg-surface-header-hover active:opacity-75 transition-colors focus:outline-hidden focus-visible:focus-ring-inset focus-visible:rounded-sm"
                                            onClick={() => setMobileMenuOpen(false)}
                                        >
                                            {label}
                                        </a>
                                    )}
                                </li>
                            ))}
                        </ul>
                        {/* DECISION Phase 89.6-26 (O-5): one line between the page links and the settings
                            rows (owner pick O-5 = C, 2026-11-22), chosen OVER a line above each settings
                            row (as built), a line between every row and no lines; one wrapper carries it so
                            it is right signed in or out. The lines are decoration (2.28 light, 1.72 dark;
                            WCAG 1.4.11 does not apply). Changing this is a decision, not a cleanup. */}
                        <div className="border-t border-line-header">
                            {/* Mobile notification bell — full-row tap surface (MOB-02 + MOB-03).
                                variant="row" makes the entire button the hit target with
                                press-state via an instant opacity dim (Phase 87.8 D-12
                                converged idiom). Outer div is just a
                                non-interactive container (its border moved to the one wrapper above, 89.6-26 O-5); the inner <button> is the
                                actual tap surface. */}
                            {user && (
                                <div>
                                    <NotificationBell user={user} variant="row" label="Invites" />
                                </div>
                            )}
                            {/* Mobile theme toggle — full-row tap target for parity with Invites row */}
                            <div>
                                <ThemeToggle variant="row" label="Theme" />
                            </div>
                            {/* Mobile feedback entry point (Phase 87.8 D-09) — full-row
                                tap surface for parity with Invites/Theme. Only the
                                TRIGGER lives here: the modal deliberately does NOT
                                render in this dropdown (its computed `translate` would
                                capture a fixed-position overlay as its containing
                                block) — the row drives the modal instance mounted at
                                the layout root via FeedbackModalProvider. onOpen closes
                                this menu in the SAME transition that opens the modal,
                                the close-on-tap idiom the nav links above use. Gated on
                                user like the Invites row — feedback is auth-only. */}
                            {user && (
                                <div>
                                    {/* invokerRef (Phase 88.3-17, owner ruling 6 /
                                        DEF-88.3-12-01): the modal restores focus to
                                        the hamburger toggle, NOT to this row — this
                                        row sits inside the panel R3-D disables in
                                        the same transition `onOpen` fires, and a
                                        control inside a disabled subtree cannot take
                                        focus. R3-D itself is untouched; the full
                                        DECISION marker with both rejected
                                        alternatives is at the row variant's onClick
                                        in FeedbackButton.js. */}
                                    <FeedbackButton
                                        variant="row"
                                        label="Send feedback"
                                        onOpen={() => setMobileMenuOpen(false)}
                                        invokerRef={triggerRef}
                                    />
                                </div>
                            )}
                        </div>
                    </div>}
                </nav>
            </div>
        </>
    );
}

export default Header;
