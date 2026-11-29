import { expect, type Locator, type Page } from '@playwright/test';

import { blend, contrastRatio, deltaLStar, lStar, parseHex } from '../../src/lib/wcag';

/**
 * Phase 88.3 plan 01 — the Playwright half of the contrast toolkit (Gate C, plan 12).
 *
 * WHY IT LIVES UNDER `e2e/support/` AND NOT NEXT TO THE SPECS. Same reason as its only
 * sibling, e2e/support/diagnostics.ts ("NOT NEXT TO THE SPECS. Playwright"): Playwright's default `testMatch` collects only files whose
 * basename ends in `.spec` or `.test`, so a module named `contrast.ts` is importable without
 * ever being enumerated as a suite. `npx playwright test --list` is the proof — the case
 * count must not move when this file lands. (Measured for this plan: 131 tests in 16 files
 * before, 131 tests in 16 files after.)
 *
 * SECURITY (threat T-88.3-01) — the standing rule for probe modules, restated verbatim in
 * intent from e2e/support/diagnostics.ts ("SECURITY (threat T-88.1-60)"). This module reads COLOURS and element TAG/CLASS NAMES
 * only. No cookies, no storage, no headers, no `.auth/` content ever enters a returned
 * object or an attachment. Anything a probe returns can end up in a Playwright artifact that
 * GitHub Actions retains, so the returned shape is the security boundary, not the caller.
 *
 * ---------------------------------------------------------------------------------------
 * DECISION Phase 88.3 (OQ-2): the maths is reached by a RELATIVE path, not the `@/` alias.
 * ---------------------------------------------------------------------------------------
 * CHOSEN: a relative import of `src/lib/wcag` two directories up.
 *
 * REJECTED: the tsconfig path-alias form of the same import — `@/` followed by `lib/wcag`.
 * (Written apart on purpose: the acceptance gate for this plan greps that alias token and
 * requires ZERO occurrences in this file, so spelling it whole here would red the gate that
 * exists to keep it out. Do not "tidy" the two halves back together.)
 *
 * WHY. No file under `e2e/` imports from `src/` today — `grep -rn "from '@/" e2e/` and
 * `from '../src` both returned nothing before this plan, so Playwright's RUNTIME resolution
 * of tsconfig `paths` has zero precedent in this repo. `88.3-RESEARCH.md` A1 records the
 * "Playwright 1.60 honours tsconfig paths" claim as ASSUMED, at LOW confidence, and notes
 * that the only place it could be disproved is CI. That is the failure shape this repo keeps
 * paying for: a thing that compiles under `tsc` and fails to resolve in the browser runner,
 * discovered by a red CI run rather than locally. A relative path removes the dependency
 * entirely rather than betting on it, and src/lib/wcag.ts is deliberately import-free so
 * Playwright's transpiler never pulls a transitive module behind it.
 *
 * Switching this to the alias is a decision, not a cleanup — and it is one that cannot be
 * verified on a laptop.
 */

export { blend, contrastRatio, deltaLStar, lStar, parseHex };

/** One rung of the background walk. Colours and identity only — see the SECURITY note. */
export interface GroundLevel {
  tagName: string;
  /** `class` attribute, with SVG's `SVGAnimatedString` normalised to a string. */
  className: string;
  /** The raw computed `background-color`, exactly as Chromium returned it. */
  backgroundColor: string;
  /** True when the computed alpha is 0 — i.e. this rung paints nothing. */
  transparent: boolean;
}

export interface GroundResolution {
  /**
   * The computed `background-color` of the first rung that actually paints, as the raw
   * browser string (`rgb(...)` / `rgba(...)`). `null` when the whole chain was transparent.
   */
  color: string | null;
  /** Index into `levels` of the rung that resolved, or `-1` if none did. */
  resolvedAt: number;
  /** Tag of the element the walk terminated on, for diagnosis. */
  terminatedAt: string;
  /** Why the walk stopped — `body`, `fixed`, `resolved`, or `root`. */
  stoppedBecause: 'body' | 'fixed' | 'resolved' | 'root';
  levels: GroundLevel[];
}

/**
 * Walk from `anchor` up through its ancestors and return the first element that actually
 * paints a background, together with the full chain that was walked.
 *
 * WHY A WALK AT ALL. `getComputedStyle(el).backgroundColor` returns `rgba(0, 0, 0, 0)` for a
 * transparent element — NOT the colour a user sees through it. A naive read on a transparent
 * element would measure text against black and report a confidently wrong ratio.
 *
 * Structurally the same shape as the shipped `measurePaddingChain`
 * (e2e/padding-budget.spec.ts ("async function measurePaddingChain(anchor: Locator)")), and deliberately so — its three properties are
 * copied in intent, not just in style:
 *   - the `document.body` STOP, so the walk terminates;
 *   - the `position: fixed` BREAK (`DECISION Phase 87.8-12` at e2e/padding-budget.spec.ts ("the chain STOPS at a position:fixed boundary")). A fixed element's
 *     containing block is the viewport, so an in-flow ancestor underneath a modal overlay is
 *     not what the user sees behind the modal. A modal's ground is the fixed box, not
 *     `<body>`. Walking past it measures a surface that is not on screen at that point;
 *   - the SVG `className` normalisation (e2e/padding-budget.spec.ts ("SVG elements expose className as SVGAnimatedString")), because SVG elements expose
 *     `className` as an `SVGAnimatedString` and `String(...)` of one is useless in a report.
 *
 * The chain is returned alongside the answer because the breakdown is what makes a red run
 * self-diagnosing without a re-run (e2e/padding-budget.spec.ts ("function describeChain(surface: string")). It is NOT optional
 * output — do not trim it to just the colour.
 *
 * READ-ONLY: no scroll, no click, no style write. A probe that changed the page would
 * measure a state the assertion never saw.
 */
export async function resolveGroundColor(anchor: Locator): Promise<GroundResolution> {
  return anchor.evaluate((start: Element): GroundResolution => {
    // Re-declared inside the callback: this function is serialised into the browser and
    // cannot close over module scope (the constraint `diagnostics.ts` records).
    const alphaOf = (color: string): number => {
      const match = /^rgba?\(\s*([^)]*)\)$/i.exec(color.trim());
      if (!match) return color.trim().toLowerCase() === 'transparent' ? 0 : 1;
      const parts = match[1]
        .replace(/\//g, ' ')
        .split(/[\s,]+/)
        .filter((part) => part.length > 0);
      if (parts.length < 4) return 1;
      const alpha = Number(parts[3].endsWith('%') ? Number(parts[3].slice(0, -1)) / 100 : parts[3]);
      return Number.isFinite(alpha) ? alpha : 1;
    };

    const levels: GroundLevel[] = [];
    let node: Element | null = start;
    let outermost: Element = start;
    let resolvedAt = -1;
    let color: string | null = null;
    let stoppedBecause: GroundResolution['stoppedBecause'] = 'root';

    while (node) {
      const style = getComputedStyle(node);
      const backgroundColor = style.backgroundColor;
      const transparent = alphaOf(backgroundColor) === 0;
      levels.push({
        tagName: node.tagName.toLowerCase(),
        // SVG elements expose className as SVGAnimatedString — normalise.
        className:
          typeof node.className === 'string' ? node.className : String(node.getAttribute('class') ?? ''),
        backgroundColor,
        transparent,
      });
      outermost = node;

      if (!transparent) {
        resolvedAt = levels.length - 1;
        color = backgroundColor;
        stoppedBecause = 'resolved';
        break;
      }
      if (node === document.body) {
        stoppedBecause = 'body';
        break;
      }
      if (style.position === 'fixed') {
        stoppedBecause = 'fixed';
        break;
      }
      node = node.parentElement;
    }

    return {
      color,
      resolvedAt,
      terminatedAt: outermost.tagName.toLowerCase(),
      stoppedBecause,
      levels,
    };
  });
}

/** Render one rung the way e2e/padding-budget.spec.ts ("function describeChain(surface: string") renders a padding level. */
function renderLevel(level: GroundLevel, index: number, resolvedAt: number): string {
  const marker = index === resolvedAt ? ' <== resolved ground' : '';
  return `  <${level.tagName}${level.className ? ` class="${level.className}"` : ''}> background-color=${level.backgroundColor}${level.transparent ? ' (transparent)' : ''}${marker}`;
}

/**
 * Failure message: which surface, what ground was resolved, and the full walked chain.
 *
 * Same contract as `describeChain` (e2e/padding-budget.spec.ts ("function describeChain(surface: string")) — a contrast failure
 * that says only "expected 4.2 to be at least 4.5" cannot be acted on, because the argument
 * is always about WHICH ground was measured.
 */
export function describeGround(label: string, ground: GroundResolution): string {
  const breakdown = ground.levels.map((level, index) => renderLevel(level, index, ground.resolvedAt)).join('\n');
  return (
    `${label}: resolved ground = ${ground.color ?? 'NONE (the entire chain is transparent)'}\n` +
    `  walk stopped at <${ground.terminatedAt}> because: ${ground.stoppedBecause}\n` +
    `Ancestor chain, innermost first:\n${breakdown}`
  );
}

/**
 * Vacuity-guard message, in the `vacuityMessage` style
 * (e2e/padding-budget.spec.ts ("function vacuityMessage(surface: string") / e2e/tailwind-v4-styles.spec.ts ("every assertion below would pass vacuously")).
 *
 * Two ways a contrast assertion goes vacuous, and neither is a CSS failure:
 *   1. NOTHING RESOLVED — every rung was transparent, so there is no ground to measure
 *      against and any ratio computed here would be against a colour nobody painted;
 *   2. A ONE-RUNG CHAIN — the locator landed on `<body>` itself or on a detached node, so
 *      the "ancestor walk" never walked.
 * Both mean the ANCHOR is wrong. Fix the locator; do not touch the tokens.
 */
export function vacuityGround(label: string, ground: GroundResolution): string {
  return (
    `${label}: the background walk produced ${ground.levels.length} rung(s) and resolved ` +
    `${ground.color === null ? 'NO opaque ground' : `a ground at rung ${ground.resolvedAt}`} ` +
    `(stopped because: ${ground.stoppedBecause}). Fewer than 2 rungs, or no resolved ground, means ` +
    `the locator did not find the intended element — it may have landed on <body> itself or on a ` +
    `detached node — so every contrast assertion below would be vacuous. This is a failure of the ` +
    `LOCATOR, not of the colour tokens: fix the anchor, do not touch globals.css.`
  );
}

/* =========================================================================================
 * Phase 88.3 plan 12 — the rendered half (Gate C).
 *
 * Everything below this line is what e2e/contrast.spec.ts needs in order to force a
 * theme, prove it landed, resolve a REAL ground and turn a computed-style string into a
 * number. It lives here rather than in the spec so the spec stays a list of surfaces and
 * floors.
 *
 * SECURITY, restated because this half returns more than the half above (threat
 * T-88.3-56, the standing rule from e2e/support/diagnostics.ts ("SECURITY (threat T-88.1-60)")): every shape returned from
 * this module carries COLOURS and element TAG/CLASS NAMES only. No cookies, no storage
 * contents, no headers, no `.auth/` content, no URLs. What a probe returns is the security
 * boundary — a Playwright attachment is retained by GitHub Actions, so a field added here
 * is a field published there.
 *
 * -----------------------------------------------------------------------------------------
 * DECISION Phase 88.3 (Req 11): this gate asserts RATIOS and DELTA-L*, never a hex.
 * -----------------------------------------------------------------------------------------
 * CHOSEN: floor discipline. Every assertion in Gate C compares a MEASURED ratio or a
 * measured lightness delta against the SPEC's floor. No assertion pins a colour value.
 *
 * REJECTED: pinning the computed colour strings themselves, and screenshot baselines.
 *
 * WHY. It is the same goal e2e/tailwind-v4-styles.spec.ts ("DECISION Phase 87.7 Plan 10 (assertion shape)") had when it banned pinned
 * pixel values: a future re-tint that still clears its floor must not churn this file. A
 * ratio IS a value — that is the narrow exception being taken here, and it is taken
 * deliberately rather than by omission — but it is the value the requirement is written
 * in, so an assertion on it can only fail when the requirement fails. A hex assertion
 * fails whenever anyone changes a colour, including changes that improve it.
 * Screenshot baselines were already ruled out for this reason by 87.7 D-12, and Req 12's
 * owner phone UAT owns "does it look right"; this file owns "does it clear the floor".
 *
 * Turning any floor below into an equality, or adding a hex literal, is a decision, not a
 * cleanup.
 *
 * -----------------------------------------------------------------------------------------
 * AMENDED Phase 88.3.1-W (AMENDMENT W / PLAN-REVIEW Defect 5, owner-ruled "fix it"
 * 2026-08-30). The block above is kept VERBATIM and still governs every other assertion in
 * Gate C. This amendment carves out exactly one narrow class, and names its boundary.
 * -----------------------------------------------------------------------------------------
 * WHAT IS CARVED OUT: the two AMENDMENT W tests in `contrast.spec.ts` ("the PRESET's own
 * values are what render") assert GROUND IDENTITY — the rendered ground of
 * `E2E_PRESET_ONLY_GROUP_ID` must EQUAL the `blue` preset's `light` / `dark` value. That is
 * an equality on a colour, which the block above forbids by default.
 *
 * WHY IT IS TAKEN ANYWAY, on the block's OWN logic rather than against it. Its test is "is
 * this the value the requirement is written in?" — that is why a ratio was allowed as the
 * narrow exception. SPEC Req 4's requirement here is not legibility; it is that the frontend
 * resolves `color_preset` THROUGH src/lib/groupColourPresets.ts rather than reading
 * `background_color`. A floor cannot see that difference: a wrong resolver, a stale table
 * or a legacy-hex fallback can all clear any lightness floor while the requirement fails.
 * The value IS the requirement in this one case, so an equality on it can only fail when the
 * requirement fails — which is precisely the block's own standard.
 *
 * AND THE CHURN OBJECTION IS DISSOLVED, NOT ACCEPTED. The expected value is IMPORTED from
 * src/lib/groupColourPresets.ts (relative path, same D-OQ-2 reasoning as this file's
 * `wcag` import) and converted with `parseHex`. There is NO hex literal in the spec. A
 * future palette re-tune moves the assertion with the palette and churns nothing — the
 * failure mode the block above was written to prevent cannot occur here.
 *
 * WHAT IS NOT CHANGED, said plainly so this is not read as a general licence: every ratio and
 * every delta-L* assertion in Gate C stays floor-based, including the ones in the very tests
 * this amendment adds a sibling to. Screenshot baselines stay rejected (87.7 D-12). Adding a
 * hex LITERAL anywhere in `contrast.spec.ts` is still forbidden by the block above, and this
 * amendment is not authority for a second equality — a new one needs the same argument made
 * again, in writing.
 * ======================================================================================= */

/** A colour normalised out of whatever Chromium serialised, plus the raw string. */
export interface NormalisedColor {
  /** Exactly what `getComputedStyle` returned, kept for failure messages. */
  raw: string;
  /**
   * The opaque channels as `rgb(r, g, b)` — a form the parser src/lib/wcag.ts ("function parseHex") accepts.
   * `null` when the raw value is not a colour at all (e.g. a `box-shadow` string).
   */
  css: string | null;
  /** 0-1. `null` when `css` is `null`. */
  alpha: number | null;
}

/** One rung of the ground walk, with its colour normalised. */
export interface ProbeLevel extends GroundLevel {
  color: NormalisedColor;
}

/**
 * One layer of a computed box-shadow list (Phase 89.6-14). Chromium serialises each layer as
 * colour, then the lengths, then the inset keyword; the colour is whatever remains once the
 * keyword and the px lengths are taken out, normalised by probeElement's one normaliser.
 */
export interface ShadowLayer {
  inset: boolean;
  /** x, y, blur, spread, in px, in the order they were written. */
  lengths: number[];
  colour: NormalisedColor;
}

export interface ElementProbe {
  /** Requested properties (longhand or custom property), normalised where they are colours. */
  computed: Record<string, NormalisedColor>;
  /**
   * Phase 89.6-14: present only when box-shadow was among the wanted properties. Every layer of
   * the list, in list order (the first is painted on top). A focused control may carry several:
   * Tailwind's empty slots, an inset underline band, a drop shadow, the ring's band.
   */
  shadowLayers?: ShadowLayer[];
  levels: ProbeLevel[];
  resolvedAt: number;
  /** Index of the first FULLY OPAQUE rung, or -1 when the walk never found one. */
  opaqueAt: number;
  terminatedAt: string;
  stoppedBecause: GroundResolution['stoppedBecause'];
}

/**
 * ONE browser-side probe, used by every read in this module.
 *
 * WHY ONE FUNCTION AND NOT SEVERAL. A Playwright `evaluate` callback is serialised into
 * the page and cannot close over module scope (the constraint `diagnostics.ts` records),
 * so any helper it needs must be re-declared inside it. Three separate probes would mean
 * three copies of the colour normaliser — and the plan requires the SAME normalisation at
 * every call site, because a ratio computed from a differently-parsed string is a number
 * nobody can defend. One probe, one normaliser.
 *
 * NORMALISATION, and why it is a canvas round-trip rather than a regex. Tailwind v4
 * compiles `color-mix()`-based utilities (including slash-opacity on a theme colour), and
 * Chromium is free to serialise the computed result as `oklab(...)`, `oklch(...)` or
 * `color(srgb ...)` rather than `rgba(...)`. `parseHex` understands hex and `rgb()/rgba()`
 * only — by design; it is the token-layer parser. Painting the value into a 1x1 canvas and
 * reading `getImageData` converts ANY CSS colour Chromium can parse into sRGB channels
 * plus alpha, uniformly, with no format list to keep in sync. `CSS.supports('color', v)`
 * runs FIRST because an invalid or empty value would otherwise leave `fillStyle` at its
 * default black and silently produce a confident, wrong number.
 *
 * READ-ONLY: no scroll, no click, no style write.
 */
export async function probeElement(anchor: Locator, props: string[] = ['color']): Promise<ElementProbe> {
  return anchor.evaluate((start: Element, wanted: string[]): ElementProbe => {
    // Re-declared inside the callback — see the WHY note above.
    const normalise = (value: string): NormalisedColor => {
      const raw = value ?? '';
      const trimmed = raw.trim();
      if (trimmed.length === 0 || !CSS.supports('color', trimmed)) {
        return { raw, css: null, alpha: null };
      }
      const canvas = document.createElement('canvas');
      canvas.width = 1;
      canvas.height = 1;
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      if (!ctx) return { raw, css: null, alpha: null };
      ctx.clearRect(0, 0, 1, 1);
      ctx.fillStyle = trimmed;
      ctx.fillRect(0, 0, 1, 1);
      const data = ctx.getImageData(0, 0, 1, 1).data;
      return {
        raw,
        css: `rgb(${data[0]}, ${data[1]}, ${data[2]})`,
        alpha: data[3] / 255,
      };
    };

    const style = getComputedStyle(start);
    const computed: Record<string, NormalisedColor> = {};
    for (const prop of wanted) {
      computed[prop] = normalise(
        prop.startsWith('--') ? style.getPropertyValue(prop) : style.getPropertyValue(prop)
      );
    }

    // Phase 89.6-14: the box-shadow list split into layers, on commas outside parentheses, each
    // layer's colour through the SAME normaliser as every other colour this probe returns.
    let shadowLayers: ShadowLayer[] | undefined;
    if (wanted.includes('box-shadow')) {
      shadowLayers = [];
      const list = style.getPropertyValue('box-shadow').trim();
      if (list !== '' && list !== 'none') {
        const parts: string[] = [];
        let depth = 0;
        let current = '';
        for (const ch of list) {
          if (ch === '(') depth += 1;
          if (ch === ')') depth -= 1;
          if (ch === ',' && depth === 0) {
            parts.push(current);
            current = '';
          } else {
            current += ch;
          }
        }
        parts.push(current);
        const lengthPattern = /(-?\d*\.?\d+)px/g;
        for (const part of parts) {
          const inset = /\binset\b/.test(part);
          const lengths = Array.from(part.matchAll(lengthPattern), (m) => Number.parseFloat(m[1]));
          const colour = part.replace(/\binset\b/, '').replace(lengthPattern, '').trim();
          shadowLayers.push({ inset, lengths, colour: normalise(colour) });
        }
      }
    }

    const levels: ProbeLevel[] = [];
    let node: Element | null = start;
    let outermost: Element = start;
    let resolvedAt = -1;
    let opaqueAt = -1;
    let stoppedBecause: GroundResolution['stoppedBecause'] = 'root';

    while (node) {
      const nodeStyle = getComputedStyle(node);
      const color = normalise(nodeStyle.backgroundColor);
      const alpha = color.alpha ?? 0;
      levels.push({
        tagName: node.tagName.toLowerCase(),
        // SVG elements expose className as SVGAnimatedString — normalise.
        className:
          typeof node.className === 'string' ? node.className : String(node.getAttribute('class') ?? ''),
        backgroundColor: color.raw,
        transparent: alpha === 0,
        color,
      });
      outermost = node;

      if (alpha > 0 && resolvedAt === -1) resolvedAt = levels.length - 1;
      if (alpha === 1) {
        opaqueAt = levels.length - 1;
        stoppedBecause = 'resolved';
        break;
      }
      if (node === document.body) {
        stoppedBecause = 'body';
        break;
      }
      // Same `position: fixed` BREAK as `resolveGroundColor` above and
      // `measurePaddingChain` (e2e/padding-budget.spec.ts ("if (style.position === 'fixed') break;")): a fixed element's containing
      // block is the viewport, so an in-flow ancestor underneath a modal is not what the
      // user sees behind the modal.
      if (nodeStyle.position === 'fixed') {
        stoppedBecause = 'fixed';
        break;
      }
      node = node.parentElement;
    }

    return {
      computed,
      ...(shadowLayers ? { shadowLayers } : {}),
      levels,
      resolvedAt,
      opaqueAt,
      terminatedAt: outermost.tagName.toLowerCase(),
      stoppedBecause,
    };
  }, props);
}

/** The `GroundResolution` shape `describeGround` / `vacuityGround` above already speak. */
export function groundResolutionOf(probe: ElementProbe): GroundResolution {
  return {
    color: probe.resolvedAt >= 0 ? probe.levels[probe.resolvedAt].backgroundColor : null,
    resolvedAt: probe.resolvedAt,
    terminatedAt: probe.terminatedAt,
    stoppedBecause: probe.stoppedBecause,
    levels: probe.levels.map(({ tagName, className, backgroundColor, transparent }) => ({
      tagName,
      className,
      backgroundColor,
      transparent,
    })),
  };
}

/**
 * The ground a human actually sees, as an OPAQUE `rgb(...)` string.
 *
 * WHY IT COMPOSITES rather than returning the first painting rung. `resolveGroundColor`
 * above stops at the first rung with a non-zero alpha, which is the right answer for the
 * common case and the WRONG one for a translucent wash — the src/app/components/LandingPage.js ("dark:bg-white/20 dark:hover:bg-white/30") button's
 * `bg-white/20` over the dark hero is exactly that, and it is UI-SPEC §11 OI-7, "the one value
 * not computable from tokens". A ratio computed against `rgba(255,255,255,0.2)` would be a
 * ratio against a colour nobody painted. So the walk continues to the first FULLY opaque
 * rung and blends the translucent rungs back down onto it, outermost first, with the same
 * `blend` the token gate uses.
 *
 * `from` selects the innermost rung to composite. `0` (the default) INCLUDES the element's
 * own background, which is what a text colour sits on. `1` EXCLUDES it — the ground just
 * OUTSIDE the element's border box, which is where a non-inset focus ring is painted. That
 * distinction is not cosmetic: see `focusRingMeasurement`.
 *
 * Returns `null` when the chain never reached an opaque rung — the caller must fail loudly
 * rather than pick a number (see `vacuityGround`).
 */
export function compositeGround(probe: ElementProbe, from = 0): string | null {
  if (probe.opaqueAt < 0 || from > probe.opaqueAt) return null;
  let result = probe.levels[probe.opaqueAt].color.css;
  if (!result) return null;
  for (let i = probe.opaqueAt - 1; i >= from; i -= 1) {
    const layer = probe.levels[i].color;
    if (!layer.css || layer.alpha === null || layer.alpha === 0) continue;
    const blended = blend(layer.css, layer.alpha, result);
    if (!blended) return null;
    result = blended;
  }
  return result;
}

/**
 * Throw with the RAW computed string when a value did not survive normalisation.
 *
 * The vacuity rule for this gate: a NaN must never reach a ratio, an L* or an alpha
 * comparison, where it could pass or fail for a reason that has nothing to do with the
 * requirement. Every unparsed read stops the test HERE, naming what came back.
 */
function requireColor(label: string, value: NormalisedColor | undefined): string {
  if (!value || value.css === null) {
    throw new Error(
      `${label}: the computed value did not normalise to a colour. Raw computed-style string: ` +
        `${JSON.stringify(value?.raw ?? '(property absent)')}. This is a PROBE failure, not a ` +
        `contrast failure — do not "fix" it by relaxing a floor.`
    );
  }
  return value.css;
}

export interface Measurement {
  ratio: number;
  /** The foreground, opaque, as `rgb(...)`. */
  fg: string;
  /** The composited ground, opaque, as `rgb(...)`. */
  ground: string;
  probe: ElementProbe;
  resolution: GroundResolution;
}

/**
 * Contrast of one computed property against the element's composited ground.
 *
 * `property` defaults to `color`; pass a border longhand (`border-top-color`) or a custom
 * property when the requirement is about something other than text.
 */
export async function ratioAgainstGround(
  anchor: Locator,
  label: string,
  property = 'color'
): Promise<Measurement> {
  const probe = await probeElement(anchor, [property]);
  const fg = requireColor(`${label} — computed ${property}`, probe.computed[property]);
  const ground = compositeGround(probe);
  if (ground === null) {
    throw new Error(
      `${label}: the background walk never reached a fully opaque rung, so there is no ground to ` +
        `measure against.\n${describeGround(label, groundResolutionOf(probe))}`
    );
  }
  const ratio = contrastRatio(fg, ground);
  if (ratio === null) {
    throw new Error(`${label}: could not compute a ratio from fg=${fg} ground=${ground}.`);
  }
  return { ratio, fg, ground, probe, resolution: groundResolutionOf(probe) };
}

/**
 * CIE L* of an element's own DECLARED ground (Req 9's `L* >= 75` floor, SPEC amended
 * 2026-08-25 to a t = 0.70 tint; it was 85).
 *
 * READ THIS BEFORE TRUSTING THE NUMBER: it resolves the ground the same way
 * `resolveGroundColor` does — by walking ANCESTORS. It therefore CANNOT see a
 * dim overlay, and never could: `groupHomePage/page.js`'s dim is an absolutely-positioned
 * SIBLING-ORDER CHILD of the header, not an ancestor of anything. That is not a gap in
 * this helper, it is what the DOM is. The overlay is verified separately and explicitly,
 * in the spec (surfaces 8 and 9), by reading the overlay element's OWN computed
 * `background-color` alpha. Both halves ship; neither substitutes for the other, and
 * calling this "the rendered pixel with the dim applied" would be a false claim.
 */
export async function lStarOfGround(anchor: Locator, label: string): Promise<{ value: number; ground: string; probe: ElementProbe }> {
  const probe = await probeElement(anchor, []);
  const ground = compositeGround(probe);
  if (ground === null) {
    throw new Error(
      `${label}: the background walk never reached a fully opaque rung, so there is no ground ` +
        `lightness to report.\n${describeGround(label, groundResolutionOf(probe))}`
    );
  }
  const value = lStar(ground);
  if (value === null) throw new Error(`${label}: could not compute L* from ground=${ground}.`);
  return { value, ground, probe };
}

/**
 * Force LIGHT mode for the whole context, before the app's first paint.
 *
 * `addInitScript`, NOT a post-load `page.evaluate`, and NOT Playwright's media-emulation
 * API. (That API's name is deliberately not spelled here: this plan's acceptance gate greps
 * this file for it and requires ZERO occurrences, so naming it would red the gate that
 * exists to keep it out. Same "written apart on purpose" idiom as the `@/` alias note at the
 * top of this file — do not "tidy" the two halves back together.)
 *   - MEDIA EMULATION cannot switch this app's theme AT ALL. `ThemeProvider.js` passes
 *     `attribute="class"`, `defaultTheme="dark"`, `storageKey="theme"`; `globals.css`
 *     declares ZERO `prefers-color-scheme` rules and the dark variant is a
 *     `@custom-variant dark` class selector. The media query is not wired to anything.
 *   - a post-load `evaluate` is too late. e2e/auth.setup.ts calls
 *     `storageState({ path: AUTH_FILE })`, which BAKES localStorage into `.auth/user.json`;
 *     next-themes reads that stored key on mount, so by the time a post-load script ran the
 *     page would already have applied the stored value and painted. An init script runs
 *     before any page script on every navigation, so the write lands first.
 *
 * This is a hope until `assertTheme` proves it — see there.
 */
export async function forceLightMode(page: Page): Promise<void> {
  await page.addInitScript(() => {
    window.localStorage.setItem('theme', 'light');
  });
}

/**
 * Assert the theme BEFORE any style is read. Mandatory, not defensive.
 *
 * Mirrors the D-11 pre-assertion marker at e2e/tailwind-v4-styles.spec.ts ("D-11, and this ordering is not negotiable"): a style
 * assertion that ran in the wrong theme is meaningless, and its failure would be
 * misdiagnosed as a colour bug in whichever theme the reader assumed was active. This
 * assertion is also the thing that converts `88.3-RESEARCH.md`'s UNVERIFIED assumption A2
 * — that the init-script write beats the baked `storageState` — from a hope into a red
 * test (threat T-88.3-55).
 */
export async function assertTheme(page: Page, theme: 'light' | 'dark'): Promise<void> {
  const pattern = theme === 'light' ? /light/ : /dark/;
  await expect(
    page.locator('html'),
    `theme pre-assertion: expected <html> to carry the "${theme}" class before any style is read. ` +
      `If this fails, every contrast assertion below would have measured the WRONG THEME.`
  ).toHaveClass(pattern);
}

/**
 * Give an element a REAL keyboard focus, so `:focus-visible` matches.
 *
 * Both halves are load-bearing. `locator.focus()` alone is programmatic focus, and
 * Chromium only matches `:focus-visible` on programmatic focus when the user's most recent
 * interaction was a KEYBOARD one — hence the `Tab` press first, purely to set that
 * modality. Without it the ring rules never apply and the computed outline style comes back
 * none, which focusRingMeasurement (correctly) turns into a no-outline throw. A bare `:focus`
 * variant would not help: src/components/ui/Button.tsx ("'focus:outline-hidden focus-visible:focus-ring'") and src/components/ui/Input.tsx ("focus:outline-hidden focus-visible:border-input") both use `focus-visible:`
 * deliberately, so that pointer and programmatic focus do NOT draw a ring.
 */
export async function focusByKeyboard(page: Page, anchor: Locator): Promise<void> {
  await page.keyboard.press('Tab');
  await anchor.focus();
}

/**
 * The focus ring's colours and their ratios against THE GROUNDS THE RING IS ACTUALLY DRAWN ON.
 *
 * ---------------------------------------------------------------------------------------
 * DECISION Phase 88.3 (Req 7): the ring is measured against its ADJACENT ground, which is
 * not always the element's own background.
 * ---------------------------------------------------------------------------------------
 * CHOSEN: three cases, decided from the element's own computed ring variables.
 *   - `ring-inset` -> the ring is painted INSIDE the border box, so its ground is the
 *     element's own composited background (`from = 0`).
 *   - a non-zero `ring-offset-width` -> Tailwind paints an offset ring in its ring offset
 *     colour variable (unset default: white) between the border box and the ring,
 *     so THAT is what the ring sits against — not the element's fill, which the offset
 *     hides.
 *   - otherwise -> the ring is painted immediately outside the border box, on the
 *     ancestor's background (`from = 1`).
 *
 * REJECTED: always measuring against the element's own background.
 *
 * WHY, and it is a measured reason rather than a tidy one. planning:.planning/phases/88.3-light-mode-design-implementation-inserted-2026-07-25/88.3-SPEC.md ("3.63 on the amber-500 primary button") names
 * "the amber-500 primary button" as Req 7's fourth ground at 3.63:1. The shipped
 * `--color-btn-primary` on this tree is a SLATE BLUE, not amber-500 (the hex is deliberately
 * not written here: this file's acceptance gate greps it for six-digit hex literals and
 * requires zero, so quoting the value would red the gate that keeps colour values out of the
 * probe. Read it from `globals.css`). The light ring `purple-700` measures **1.377:1**
 * against that fill. Asserting that number would red a
 * gate over a ground NOBODY SEES: every `.btn` focus site in this app carries
 * `focus-visible:ring-offset-2`, so a 2px white offset ring sits between the button fill
 * and the coloured ring, and the ring's real neighbour is that white. Measuring the fill
 * would be measuring a colour the ring never touches.
 *
 * Collapsing these three cases back into one is a decision, not a cleanup — and it is one
 * that changes what the numbers MEAN, not merely how they are computed.
 *
 * AMENDED Phase 89.6-14 (O-1 B, owner pick 2026-11-22: 'Two-colour ring, 2px: a thin inner
 * band plus a darker outer ring'): the three cases read Tailwind ring variables that no
 * converted control sets. The ring is now an outline over a band; both neighbours are measured:
 * the surface outside (the parent) and the control's own fill, lane R's O-1 rule.
 * (Wording note, same plan: the offset colour variable is named in words above because the
 * plan's e2e gate counts the old ring variables' common prefix and requires none.)
 */

/** What focusRingMeasurement returns for the house ring (Phase 89.6-14). */
export interface RingMeasurement extends Measurement {
  /** 'offset': an opaque outline at a positive offset over a band. 'inset': a transparent outline at a negative offset, two inset bands. */
  ringGroundKind: 'offset' | 'inset';
  /** offset kind: the outline colour. inset kind: the inset layer of spread = outline width. */
  outer: string;
  /** offset kind: the band filling the gap. inset kind: the inset layer of spread = width + |offset|. */
  inner: string;
  outlineWidth: number;
  outlineOffset: number;
  /** The spread of the inner band's layer (2 outset, 4 inset). */
  bandWidth: number;
  /** How far the ring paints outside the border box: offset + width, or the widest outward spread. */
  reach: number;
  /** The control's own composited ground. `ground` is the surface outside it, read from the parent. */
  fill: string;
  /** outer vs inner (C40 asks for 9:1). */
  bandRatio: number;
  /** The better band against `ground`. */
  groundRatio: number;
  /** The better band against `fill`. */
  fillRatio: number;
  /** The raw computed box-shadow, for failure messages. */
  boxShadow: string;
}

/** WCAG technique C40: two bands at least 9:1 apart, so one of them is at least 3:1 on any solid colour. */
export const C40_BAND = 9;

/**
 * Wait for the control's own transitions to finish, so the computed ring is the ring at rest.
 *
 * A control with transition-colors also transitions outline-color: read the instant focus lands,
 * an inset ring's transparent outline is still the text colour at full alpha, and an outset
 * ring's outer colour is still on its way from the text colour. Infinite animations are left out.
 */
export async function settleFocusTransitions(anchor: Locator): Promise<void> {
  await anchor.evaluate((el) =>
    Promise.all(
      el
        .getAnimations()
        .filter((a) => a.effect?.getComputedTiming().iterations !== Infinity)
        .map((a) => a.finished.catch(() => undefined))
    )
  );
}

/**
 * Wait until neither the control (its subtree included) nor any of its ancestors has run a finite
 * animation or transition for two frames in a row (at most about 200 frames).
 *
 * settleFocusTransitions above takes ONE list of the control's animations and waits for each to
 * finish; a transition that is cancelled and replaced while it runs (a hover change restarting a
 * box-shadow transition) rejects its finished promise, which reads as settled while the replacement
 * still runs. This one lists again every frame until two frames are quiet. Its caller is the
 * whole-tree census (Phase 89.6-45, D62), which focuses each control itself; every other caller keeps
 * the single-shot settle.
 */
export async function settleUntilQuiet(anchor: Locator): Promise<void> {
  await anchor.evaluate(async (el) => {
    const frame = (): Promise<void> => new Promise((resolve) => requestAnimationFrame(() => resolve()));
    const finite = (a: Animation): boolean => a.playState === 'running' && a.effect?.getComputedTiming().iterations !== Infinity;
    const running = (): Animation[] => {
      const found = el.getAnimations({ subtree: true }).filter(finite);
      for (let up = el.parentElement; up; up = up.parentElement) found.push(...up.getAnimations().filter(finite));
      return found;
    };
    let quiet = 0;
    for (let rounds = 0; rounds < 200 && quiet < 2; rounds += 1) {
      const now = running();
      if (now.length === 0) quiet += 1;
      else {
        quiet = 0;
        await Promise.all(now.map((a) => a.finished.catch(() => undefined)));
      }
      await frame();
    }
  });
}

/**
 * The two-tone keyboard ring (plan 89.6-12's focus-ring and focus-ring-inset utilities), read from
 * the OUTLINE plus the band layer of the box-shadow list.
 *
 * DECISION Phase 89.6-14 (ring-reader): read the outline and the band and THROW on any other shape,
 * OVER returning a best-effort reading — a reader that accepts the old box-shadow ring passes on the
 * wrong ring. Scope: once bandRatio >= C40_BAND, ratio >= 3 follows on any solid ground, so these
 * reads prove the tokens and the ring's shape, NOT that the ring is visible at a given site (a
 * clipping ancestor or a child background painted over an inset band is not seen here); plan
 * 89.6-31's readRingClip census is the read that shows the ring is whole at each site. Changing
 * this is a decision, not a cleanup.
 *
 * The band is searched for among ALL the box-shadow layers by its geometry, never taken as the
 * first or only layer: a focused control may also carry an inset underline band (the Friends tab),
 * a drop shadow, or Tailwind's empty slots, and those are ignored for the band. An outward spread
 * on any other layer still counts toward reach.
 *
 * WHY THE SURFACE IS READ FROM THE PARENT, ALWAYS. probeElement's ground walk STOPS at the first
 * fully opaque rung. For an opaque-fill control (every filled Button) that rung is the control
 * itself, so compositeGround(probe, 1) is null and a fallback to compositeGround(probe, 0) would
 * return the control's OWN FILL. So this helper probes the parent element and composites from
 * there; the fill is read separately, and both are measured (lane R's O-1 rule: one band at least
 * 3:1 against the ground AND one band at least 3:1 against the fill).
 */
export async function focusRingMeasurement(page: Page, anchor: Locator, label: string, options: { focused?: boolean } = {}): Promise<RingMeasurement> {
  // focused (default off, Phase 89.6-45 D62): the caller has already given the control a keyboard
  // focus (the whole-tree census presses Shift, then focuses it), so the reader does not focus it
  // again; focusByKeyboard's Tab would move the focus to the next control first, which closes a
  // panel or menu around this one and scrolls its box. Every other caller leaves it off.
  if (!options.focused) await focusByKeyboard(page, anchor);
  await settleFocusTransitions(anchor);
  const probe = await probeElement(anchor, ['outline-style', 'outline-width', 'outline-offset', 'outline-color', 'box-shadow']);
  const style = (probe.computed['outline-style']?.raw ?? '').trim();
  const width = Number.parseFloat(probe.computed['outline-width']?.raw ?? '') || 0;
  const offset = Number.parseFloat(probe.computed['outline-offset']?.raw ?? '') || 0;
  const colour = probe.computed['outline-color'];
  const boxShadow = probe.computed['box-shadow']?.raw ?? '';
  const layers = probe.shadowLayers ?? [];
  const raw =
    `outline-style ${JSON.stringify(style)}, outline-width ${JSON.stringify(probe.computed['outline-width']?.raw ?? '')}, ` +
    `outline-offset ${JSON.stringify(probe.computed['outline-offset']?.raw ?? '')}, outline-color ${JSON.stringify(colour?.raw ?? '')}; ` +
    `box-shadow ${JSON.stringify(boxShadow)}`;
  const fail = (why: string): never => {
    throw new Error(`${label}: ${why}. Computed: ${raw}.`);
  };

  if (style === 'none' || style === '') fail("no outline: the element did not match :focus-visible, or it still wears the pre-89.6 box-shadow ring");
  if (style === 'auto') fail("the browser's own outline, not the house ring");
  if (offset === 0) fail('offset 0: neither house form');
  if (width < 2) fail('transparent or thin outline');
  const alpha = colour?.alpha ?? 0;
  if (offset > 0 && alpha < 1) fail('transparent or thin outline');
  if (offset < 0 && alpha > 0) fail("inset outline paints over the control's border cue");

  const near = (a: number | undefined, b: number): boolean => a !== undefined && Math.abs(a - b) < 0.01;
  const spreadOnly = (layer: ShadowLayer, spread: number): boolean =>
    layer.lengths.length === 4 && near(layer.lengths[0], 0) && near(layer.lengths[1], 0) && near(layer.lengths[2], 0) && near(layer.lengths[3], spread);

  let ringGroundKind: 'offset' | 'inset';
  let outer: string;
  let inner: string;
  let bandWidth: number;
  if (offset > 0) {
    ringGroundKind = 'offset';
    const band = layers.find((layer) => !layer.inset && spreadOnly(layer, offset));
    if (!band) fail(`outline without its inner band (no outward box-shadow layer 0 0 0 ${offset}px)`);
    const bandLayer = band as ShadowLayer;
    if (bandLayer.colour.alpha !== 1) fail('the inner band is not opaque');
    outer = requireColor(`${label} — outline colour`, colour);
    inner = requireColor(`${label} — inner band colour`, bandLayer.colour);
    bandWidth = bandLayer.lengths[3];
  } else {
    ringGroundKind = 'inset';
    const outerLayer = layers.find((layer) => layer.inset && spreadOnly(layer, width));
    const innerLayer = layers.find((layer) => layer.inset && spreadOnly(layer, width + Math.abs(offset)));
    if (!outerLayer || !innerLayer) {
      fail(`outline without its inner band (needs inset layers 0 0 0 ${width}px and 0 0 0 ${width + Math.abs(offset)}px)`);
    }
    const o = outerLayer as ShadowLayer;
    const i = innerLayer as ShadowLayer;
    if (o.colour.alpha !== 1 || i.colour.alpha !== 1) fail('an inset band is not opaque');
    outer = requireColor(`${label} — outer inset band colour`, o.colour);
    inner = requireColor(`${label} — inner inset band colour`, i.colour);
    bandWidth = i.lengths[3];
  }
  const outward = layers.filter((layer) => !layer.inset).map((layer) => layer.lengths[3] ?? 0);
  const reach = Math.max(0, offset + width, ...outward);

  const parent = await probeElement(anchor.locator('xpath=..'), []);
  const ground = compositeGround(parent, 0);
  if (ground === null) {
    fail(`no opaque surface outside the control.\n${describeGround(`${label} (parent walk)`, groundResolutionOf(parent))}`);
  }
  const fill = compositeGround(probe, 0);
  if (fill === null) {
    fail(`no opaque fill under the control.\n${describeGround(label, groundResolutionOf(probe))}`);
  }
  const ratioOf = (a: string, b: string): number => {
    const r = contrastRatio(a, b);
    if (r === null) throw new Error(`${label}: could not compute a ratio from ${a} on ${b}.`);
    return r;
  };
  const surface = ground as string;
  const own = fill as string;
  const bandRatio = ratioOf(outer, inner);
  const groundRatio = Math.max(ratioOf(outer, surface), ratioOf(inner, surface));
  const fillRatio = Math.max(ratioOf(outer, own), ratioOf(inner, own));
  return {
    ratio: Math.min(groundRatio, fillRatio),
    fg: outer,
    ground: surface,
    probe,
    resolution: groundResolutionOf(probe),
    ringGroundKind,
    outer,
    inner,
    outlineWidth: width,
    outlineOffset: offset,
    bandWidth,
    reach,
    fill: own,
    bandRatio,
    groundRatio,
    fillRatio,
    boxShadow,
  };
}

/** One failure message for a ring read: both bands, both neighbours, the three ratios, the outline and the raw list. */
export function describeRing(label: string, m: RingMeasurement): string {
  return (
    `${label}: ${m.ringGroundKind} ring, outer ${m.outer}, inner ${m.inner}, ground ${m.ground}, fill ${m.fill}; ` +
    `bandRatio ${m.bandRatio.toFixed(3)}:1 (C40 floor ${C40_BAND}), groundRatio ${m.groundRatio.toFixed(3)}:1, ` +
    `fillRatio ${m.fillRatio.toFixed(3)}:1; outline ${m.outlineWidth}px at offset ${m.outlineOffset}px, band ${m.bandWidth}px, ` +
    `reach ${m.reach}px; box-shadow ${m.boxShadow}`
  );
}

/**
 * Phase 88.9-01 — text ink contrast THROUGH ancestor opacity (the pick tooling's `inkRatio`).
 *
 * WHY IT EXISTS beside `ratioAgainstGround`: that helper reads the computed `color` and ignores
 * `opacity` on the element and its ancestors, so a cell dimmed to 40% would read its full-ink
 * ratio and pass while a reader sees washed-out text. Here the opacity product over the element
 * and every ancestor is taken, and when it is below 1 the effective ink is
 * `blend(ink, opacity, ground)`. Plans 88.9-03 and 88.9-04 use it.
 */
export async function inkRatioThroughOpacity(
  anchor: Locator,
  label: string
): Promise<{ ratio: number; opacity: number; fg: string; effectiveFg: string; ground: string; probe: ElementProbe }> {
  const probe = await probeElement(anchor, ['color']);
  const fg = requireColor(`${label} — computed color`, probe.computed['color']);
  const ground = compositeGround(probe);
  if (ground === null) {
    throw new Error(
      `${label}: the background walk never reached a fully opaque rung, so there is no ground to ` +
        `measure against.\n${describeGround(label, groundResolutionOf(probe))}`
    );
  }
  const opacity = await anchor.evaluate((start: Element): number => {
    let product = 1;
    let current: Element | null = start;
    while (current) {
      const value = Number.parseFloat(getComputedStyle(current).opacity);
      if (!Number.isNaN(value)) product *= value;
      current = current.parentElement;
    }
    return product;
  });
  const effectiveFg = opacity < 1 ? blend(fg, opacity, ground) : fg;
  if (!effectiveFg) throw new Error(`${label}: could not blend ink ${fg} at opacity ${opacity} onto ${ground}.`);
  const ratio = contrastRatio(effectiveFg, ground);
  if (ratio === null) throw new Error(`${label}: could not compute a ratio from ${effectiveFg} on ${ground}.`);
  return { ratio, opacity, fg, effectiveFg, ground, probe };
}

/** Failure message for a ratio floor: the two colours AND the ground chain that produced them. */
export function describeRatio(label: string, floor: number, m: Measurement): string {
  return (
    `${label}: measured ${m.ratio.toFixed(3)}:1 against a floor of ${floor}:1 ` +
    `(foreground ${m.fg} on composited ground ${m.ground}).\n` +
    describeGround(label, m.resolution)
  );
}

/** Failure message for a delta-L* floor between two resolved grounds. */
export function describeDelta(label: string, floor: number, a: string, b: string, measured: number): string {
  return (
    `${label}: measured delta-L* ${measured.toFixed(2)} against a floor of ${floor} ` +
    `(${a} vs ${b}). Two surfaces can clear every contrast floor and still be ` +
    `indistinguishable; only a lightness delta says so (SPEC Req 1).`
  );
}

/**
 * Phase 89.6-14 — the ONE painted-pixel read: the sRGB channels of a single CSS pixel as the
 * browser painted it, at viewport coordinates (x, y).
 *
 * WHY A SCREENSHOT, and why it is decoded IN THE PAGE. A computed style says what a rule asks
 * for; only the painted pixel says which layer won (an opaque outline paints over a border and
 * over an inset box-shadow band, which no computed value shows). The repo carries no PNG
 * decoder (no pngjs, sharp or upng in package.json) and a hand-written inflate would be a
 * second thing to trust, so the 1 x 1 PNG is handed back to the page as a data URL, decoded by
 * an Image, drawn on a detached 1 x 1 canvas and read with getImageData, the same canvas read
 * probeElement's normaliser makes. A data URL never reaches the network, so a spec that aborts
 * and counts every request still counts 0.
 *
 * scale 'css' makes the clip one CSS pixel on any device scale factor (the phone project runs
 * at 2); pass integer coordinates so the pixel does not straddle two painted rows.
 */
export async function samplePaintedPixel(page: Page, x: number, y: number): Promise<[number, number, number]> {
  const shot = await page.screenshot({ clip: { x, y, width: 1, height: 1 }, scale: 'css' });
  const url = `data:image/png;base64,${shot.toString('base64')}`;
  return page.evaluate(async (src: string): Promise<[number, number, number]> => {
    const img = new Image();
    img.src = src;
    await img.decode();
    const canvas = document.createElement('canvas');
    canvas.width = 1;
    canvas.height = 1;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) throw new Error('samplePaintedPixel: the detached canvas gave no 2d context.');
    ctx.drawImage(img, 0, 0, 1, 1);
    const px = ctx.getImageData(0, 0, 1, 1).data;
    return [px[0], px[1], px[2]];
  }, url);
}

/**
 * Phase 89.6-14 — the pixel a border cue paints: 1px above the control's bottom edge, at its
 * horizontal centre (the last pixel row inside the box), read through samplePaintedPixel.
 *
 * The control is scrolled into view first (a clip outside the viewport is an error), and the box
 * is read again after the screenshot: if it moved (a late font or a loading row above shifting the
 * page), the sample is taken again, up to ten times, so the pixel always belongs to the box it was
 * measured from. Throws if the box never holds still.
 */
export async function sampleBottomCentrePixel(
  page: Page,
  anchor: Locator,
  label: string
): Promise<{ pixel: [number, number, number]; x: number; y: number }> {
  const seen: string[] = [];
  for (let attempt = 0; attempt < 10; attempt += 1) {
    await anchor.scrollIntoViewIfNeeded();
    const before = await anchor.boundingBox();
    if (!before) throw new Error(`${label}: the control has no box to sample.`);
    const x = Math.floor(before.x + before.width / 2);
    const y = Math.floor(before.y + before.height) - 1;
    const view = await page.evaluate(() => ({ w: window.innerWidth, h: window.innerHeight }));
    seen.push(`box ${before.x},${before.y} ${before.width}x${before.height} in ${view.w}x${view.h}`);
    if (x < 0 || y < 0 || x >= view.w || y >= view.h) {
      await page.waitForTimeout(200);
      continue;
    }
    const pixel = await samplePaintedPixel(page, x, y);
    const after = await anchor.boundingBox();
    if (after && after.x === before.x && after.y === before.y && after.width === before.width && after.height === before.height) {
      return { pixel, x, y };
    }
    await page.waitForTimeout(200);
  }
  throw new Error(`${label}: the control's box kept moving or stayed outside the viewport, so no painted pixel could be tied to it (${seen.join('; ')}).`);
}
