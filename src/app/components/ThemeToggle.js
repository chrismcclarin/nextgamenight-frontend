'use client'
import { useTheme } from 'next-themes'
import { useState, useEffect } from 'react'
import { iconTextSize } from '@/components/ui/Icon'

// DECISION Phase 89.6-43 (O-M4-desktop): the icon trigger holds a 44px box at every text size with the icon to 32px through inline min() sizes, chosen OVER the rem padding that doubled the box to 72px and OVER the 36px box of the O07a ruling (owner pick DT-2 = 44, 2026-11-23). Changing this is a decision, not a cleanup.
// The icon is 20px at ordinary text and stops at 32px; the padding is what is left of 44px around
// it (12px, then 6px). Inline styles (Tailwind v4 emits no class for an interpolated value); the
// row variant keeps its rem icon, which plan 89.6-26's label alignment rests on. The bell beside it
// is built the same way: src/app/components/NotificationBell.js ("const BELL_PAD").
const THEME_ICON = iconTextSize(20)
const THEME_PAD = `calc((44px - ${THEME_ICON}) / 2)`

export default function ThemeToggle({ className = '', variant = 'icon', label }) {
  const { setTheme, resolvedTheme } = useTheme()
  const [mounted, setMounted] = useState(false)

  useEffect(() => setMounted(true), [])

  // DECISION Phase 88.9-37 O07a (pre-mount box): the placeholder is 36x36, the size of the
  // mounted icon button, chosen OVER the shipped 32x32 placeholder, which swapped for a 36x36
  // button after hydration and shifted the desktop nav 4px on every load (arithmetic from the
  // class strings, not measured). The row variant mounts inside the closed phone menu, so its
  // placeholder size is not visible. Changing it is a decision, not a cleanup.
  // AMENDED Phase 89.6-43 (DT-2): the mounted button is now 44px at every text size (owner pick DT-2 = 44, 2026-11-23), so the placeholder is 44px in CSS px (a rem box would swap 88 for 44 at doubled text).
  if (!mounted) return <div className="w-[44px] h-[44px]" />

  const isDark = resolvedTheme === 'dark'
  const ariaLabel = `Switch to ${isDark ? 'light' : 'dark'} mode`

  // The row variant's glyph is rem-sized; the icon variant's follows the text to 32px (inline).
  const glyphSize = variant === 'row' ? { className: 'w-5 h-5' } : { style: { width: THEME_ICON, height: THEME_ICON } }

  const icon = isDark ? (
    <svg {...glyphSize} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2} aria-hidden="true">
      <path strokeLinecap="round" strokeLinejoin="round" d="M12 3v1m0 16v1m9-9h-1M4 12H3m15.364 6.364l-.707-.707M6.343 6.343l-.707-.707m12.728 0l-.707.707M6.343 17.657l-.707.707M16 12a4 4 0 11-8 0 4 4 0 018 0z" />
    </svg>
  ) : (
    <svg {...glyphSize} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2} aria-hidden="true">
      <path strokeLinecap="round" strokeLinejoin="round" d="M20.354 15.354A9 9 0 018.646 3.646 9.003 9.003 0 0012 21a9.003 9.003 0 008.354-5.646z" />
    </svg>
  )

  if (variant === 'row') {
    // Full-width row hit area — entire surface toggles theme.
    // Mirrors NotificationBell row variant for parity in mobile hamburger.
    // DECISION Phase 88.3 (§10.1): hovers to `bg-surface-header-hover`, NOT the
    // `bg-surface-hover` the other 38 swept sites took — this row sits on the dark
    // header panel under `text-white` (1.06:1 on warm-50 vs 10.48:1 on warm-700).
    // Full reasoning at NotificationBell.js's marker; pinned by name in
    // `surfaceHoverSweep.test.ts` test 4b. Converging it is a decision, not a cleanup.
    // DECISION Phase 89.6-46 (ring-menu-row-1): G1 focus-visible:rounded-sm OVER a square ring — measured radius 0, ring corner 0, clippedBy null, all six census cells (O01, the Theme row) (owner pick O-1 B, 2026-11-22; rule 10). The corner rounds only while the row holds keyboard focus, so the full-bleed row and its square hover ground are unchanged at rest. Changing this is a decision, not a cleanup.
    return (
      <button
        onClick={() => setTheme(isDark ? 'light' : 'dark')}
        className="w-full text-left flex items-center gap-3 px-4 py-3 text-white text-sm hover:bg-surface-header-hover active:opacity-75 transition-colors focus:outline-hidden focus-visible:focus-ring-inset focus-visible:rounded-sm"
        aria-label={ariaLabel}
      >
        {icon}
        {/* Phase 88.3 (Req 8 / §5.9.2): `text-content-muted` dropped — inherits the row's
            `text-white`. Full DECISION marker at `NotificationBell.js`'s row label. */}
        <span className="flex-1">{label || 'Theme'}</span>
      </button>
    )
  }

  // DECISION Phase 88.6-34 (D-11 / D25): this icon variant STAYS A BARE <button> — chosen OVER
  // migrating it to the `Button` primitive, which is what a mechanical R2 sweep would do to the
  // raw-palette hover overlay on the className below. It is the LAST of D-11's seven raw-palette
  // buttons and the only one that resolves bare.
  //
  // WHY THE MIGRATION LOSES — geometry, not taste. Shipped this is `p-2` around a `w-5 h-5` icon
  // = 36x36. A `<Button>` renders against `.btn`'s UNLAYERED `padding: .5rem 1rem`
  // (src/app/globals.css ("UNLAYERED with every other declaration it has today")) plus the cva base's `min-h-11` and `icon`'s `min-h-11 min-w-11` = ~52x44.
  // Its nav sibling src/app/components/NotificationBell.js ("DECISION Phase 88.9-37 O07a") (then `p-1` around the `w-6 h-6` bell, src/app/components/NotificationBell.js ("const BELL_ICON")) is
  // 32x32, wears no `btn`, and NO plan migrates it — so migrating this one alone would widen a
  // 4px sibling difference into ~20px and CREATE a header inconsistency rather than close one.
  // The numbers are ARITHMETIC: this variant lives in src/app/Header.js ("hidden md:flex gap-x-6 items-center") list,
  // so it is display:none at 375px and the phone-only e2e harness can never measure it.
  //
  // WHY NO TOKEN SWAP EITHER. The overlay is TRANSLUCENT, so its rendered colour depends on the
  // ground. Composited over `--color-bg-header` it is #423b36 in light and #312d2c in dark,
  // against `--color-bg-header-hover`'s #4a3d32 / #2d2520 — equal in NEITHER theme, with the
  // deltas running in OPPOSITE directions, so no one flat step closes both. Minting a token is a
  // look decision and is Phase 88.9's.
  //
  // The 36-vs-32 residual is ROUTED to the owner (.planning/deferred/phase-88.6.md,
  // "[look/consistency — OWNER DECISION REQUESTED]"), and the reasoning is rostered in
  // `btnCensus.test.tsx`'s palette roster, which is exact in both directions — deleting that
  // entry without changing this element reds, and changing this element without deleting it reds
  // too. Making this a `<Button>` is a decision, not a cleanup.
  //
  // AMENDED Phase 88.9-37 (owner pick O07a, chat 2026-11-07 6:18 PM Pacific): the bell sibling
  // now pads 6px = 36x36, equal to this toggle (see
  // src/app/components/NotificationBell.js ("DECISION Phase 88.9-37 O07a")); the 36-vs-32
  // residual is CLOSED, O07a chosen OVER O07b (both 44). The stays-bare decision above stands
  // and is stronger: migrating this control alone would now open a 0px match into a ~16px
  // mismatch. The hover-overlay colour finding above is not ruled by O07a (sizes only) and is
  // handed to plan 88.9-51.
  // AMENDED Phase 89.6-43 (DT-2): both boxes are 44 by 44 now (owner pick DT-2 = 44, 2026-11-23, 'DT-2 fine at 44.'); the bell and this toggle still match, at 44.
  //
  // AMENDED Phase 88.9-57 (owner pick N03 B, chat 2026-11-11 10:41 PM Pacific: "icon white →
  // amber-400, NO wash"): the translucent white hover overlay is GONE and this toggle now hovers
  // like the bell beside it (white ink at rest, amber-400 ink on hover, nothing painted behind
  // it), chosen OVER A (keep the never-picked wash) and OVER C (a wash on bell and toggle both).
  // So the hover-overlay colour finding above is CLOSED: there is no overlay left to tokenise.
  // The stays-bare decision and the 36x36 box stand. The dark sun now rests WHITE on both the
  // desktop toggle and the phone menu row (owner 2026-11-14, question A: "A white"), chosen OVER
  // the amber sun it wore since it shipped. It is ONE shared glyph with no colour class of its
  // own, so each variant paints it in its own ink (this button's white and amber hover, the
  // row's white); forking the glyph per variant is a decision, not a cleanup. amber-400 on the
  // header ground reads 9.00 light / 10.76 dark, arithmetic from the globals.css hexes; CI reads
  // the rendered value in e2e/header-main-nav.spec.ts ("async function toggleHoversLikeTheBell(").
  // The btnCensus palette entry for this file is DELETED in the same commit: 0 raw-palette
  // button sites remain here.
  return (
    <button
      onClick={() => setTheme(isDark ? 'light' : 'dark')}
      // Phase 88.3 (Req 7 / UI-SPEC §5.8.2): this icon variant shipped with NO focus-visible
      // ring at all — unlike the row variant above — and fell to the UA outline on the
      // warm-800 header. It now carries the same treatment as the row variant, and inherits
      // the amber-400 `--ring` override scoped to the header subtree at `Header.js`'s
      // container. See the DECISION marker at `NotificationBell.js`'s row label.
      className={`rounded-lg transition-colors text-white hover:text-amber-400 focus:outline-hidden focus-visible:focus-ring-inset ${className}`}
      style={{ padding: THEME_PAD }}
      aria-label={ariaLabel}
      title={ariaLabel}
    >
      {icon}
    </button>
  )
}
