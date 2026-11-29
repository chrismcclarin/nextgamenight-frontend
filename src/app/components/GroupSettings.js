'use client';
import { useState, useEffect, useId, useRef } from 'react';
import { useRouter } from 'next/navigation';
import { groupsAPI, API_BASE_URL } from '../../lib/api';
import PromptScheduleReadOnly from './PromptScheduleReadOnly';
import SafeImage from './SafeImage';
import { safeBgImageStyle } from '../../lib/safeBgImageStyle';
import {
  isUnrecognisedStoredColour,
  resolveGroupGround,
  storableGroupHex,
  storedGroupColour,
} from '../../lib/colorUtils';
import { GROUP_COLOUR_PRESETS, PRESET_IDS } from '@/lib/groupColourPresets';
import { logger } from '@/lib/logger';
import { toast } from 'sonner';
import { announceStatus } from '@/components/ui/announcer';
// Relative (not `@/`) so this `.js` component resolves under vitest, matching
// the sibling ManageMembers.js adopter.
import { ConfirmDialog } from '../../components/ui/ConfirmDialog';
import { useConfirmAction } from '../../components/ui/useConfirmAction';
import { getFetchErrorMessage } from '../../components/ui/useFetchErrorState';
import { StatusRegion } from '../../components/ui/StatusRegion';
import { Button } from '../../components/ui/Button';
import { iconTextSize } from '../../components/ui/Icon';
import { Heading } from '../../components/ui/Heading';
import { Modal } from './Modal';
import { Input } from '../../components/ui/Input';
import { useRadioGroup } from '../../components/ui/useRadioGroup';

// The column template of the two pickers (Phase 89.6-25, H-23): at most four columns, fewer when a
// column would be narrower than the item's own smallest size. The quarter term is the width of one of
// four columns (1.5rem = the three gap-2 gaps); the 0.1px keeps four columns where four fit exactly,
// whatever the browser's rounding of that division. The why is the icon-grid DECISION marker at the icon picker.
function upToFourColumns(itemMin) {
  return `repeat(auto-fill, minmax(max(${itemMin}, calc((100% - 1.5rem) / 4 - 0.1px)), 1fr))`;
}

// The icon tile's emoji size (owner pick O-M4 = Fixed+): 30px at normal text, following the text up to 32px.
const ICON_EMOJI_SIZE = iconTextSize(30);

// Default profile picture options
const DEFAULT_PROFILE_PICTURES = [
  { name: 'Dice', url: '🎲' },
  { name: 'Cards', url: '🃏' },
  { name: 'Trophy', url: '🏆' },
  { name: 'Game', url: '🎮' },
  { name: 'Puzzle', url: '🧩' },
  { name: 'Star', url: '⭐' },
  { name: 'Fire', url: '🔥' },
  { name: 'Rocket', url: '🚀' },
];
// Phase 88.6.1-43: the eight emoji, mapped once at module scope so the radio-group hook sees
// one stable array of values in reading order.
const DEFAULT_PICTURE_URLS = DEFAULT_PROFILE_PICTURES.map((pic) => pic.url);

/*
 * Default background color options.
 *
 * DECISION Phase 88-22 (D-27, Req 2): these eight values stay RAW, chosen OVER
 * converting them to semantic tokens like every other component file.
 *
 * WHY. They are not styling — they are the product's curated palette DATA. Each
 * one is PERSISTED to `Groups.background_color` and later fed back through the
 * brightness algorithm in lib/colorUtils.js to compute text contrast. A
 * `var(--color-*)` reference cannot be stored in a database column, cannot be
 * parsed by `getBrightness`, and would fail the backend's `^#[0-9A-Fa-f]{6}$`
 * validator (middleware/validators.js). The palette being all-dark is
 * deliberate — this app is dark-first (88-CONTEXT), not drift.
 *
 * CONSEQUENCE for Req 2's grep gate (plan 88-29): this file needs a SCOPED
 * allowlist entry naming this array, not a bare one. Converting these is a
 * decision — and a cross-stack one — not a cleanup.
 *
 * ——— AMENDED Phase 88.3.1 (D-04 / D-07, UI-SPEC 7.2). Everything above is KEPT
 * AS HISTORY, deliberately: it is the record of what shipped, and one of its
 * claims is the claim a future reader would otherwise trust.
 *
 * WHAT STILL HOLDS, with four values per preset instead of one. The palette stays
 * RAW hex and D-27's reason is unchanged: the id is PERSISTED to
 * `Groups.color_preset` and validated server-side; the grounds and inks are fed to
 * `getBrightness` and to WCAG contrast maths, which need a NUMBER at runtime; and
 * they are emitted as CSS custom properties per rendered group, i.e. they are the
 * VALUE a token would hold, not a reference to one. A `var(--color-*)` reference
 * can be none of those three things.
 *
 * WHAT CHANGED (i) — WHERE THE TABLE LIVES. It is now `src/lib/groupColourPresets.ts`,
 * because it is DATA with two consumers (this picker and `resolveGroupGround` in
 * `lib/colorUtils.js`) plus an id-only copy on the backend, not one component's
 * private constant. `rawColorValues.test.ts` gained the new module's exemption in
 * plan 88.3.1-03 and LOST this file's in plan 88.3.1-07 — the commit that actually
 * emptied the array — because that list is deliberately non-monotonic (its test 4).
 *
 * WHAT CHANGED (ii) — THE SUPERSEDED CLAIM. The sentence above beginning "The
 * palette being all-dark…" is NO LONGER TRUE and must not be carried forward.
 * Every preset now carries a LIGHT SURFACE (CIE L* 88.2-88.6) as well as a dark
 * band (L* 12-25), and light mode paints the light one. The eight near-black
 * values above measured ΔE2000 1.62 apart once rendered for light mode — sub-JND,
 * which is why the owner could not tell swatches 1/2/3 or 7/8 apart on his phone
 * (88.3 UAT test 9a, the finding that created this phase). The replacement
 * measures 10.48 light / 10.32 dark.
 *
 * REJECTED: keeping the array in this file and hanging a second column off it. The
 * backend validator and the plan-05 migration both need the ids, and a constant
 * inside a React component cannot be the source of truth for a database column.
 * Changing this is a decision, not a cleanup.
 */

export default function GroupSettings({ group, user, onClose, onUpdate, userRole, onGroupDeleted, onOpenManageMembers }) {
  const router = useRouter();
  const [profilePictureUrl, setProfilePictureUrl] = useState(group.profile_picture_url || '');
  // '' means "no colour chosen", which is a real state: models/Group.js still
  // DEFAULTS the column to white, so most groups arrive carrying white without
  // anyone having picked it. Seeding the picker with that value made every save
  // re-persist it, which is what manufactured the D-28 white cards in the first
  // place. resolveGroupBackgroundColor treats stored white as unset.
  /*
   * DECISION Phase 88.3 (D-09 / Pitfall 7): this line stays
   * `resolveGroupBackgroundColor`. It is NOT an oversight that the phase which
   * moved every OTHER `resolveGroupBackgroundColor` call onto
   * `lightTintGroupBackgroundColor` left this one alone. THIS MARKER IS A
   * SECURITY CONTROL, NOT DOCUMENTATION.
   *
   * WHY, in plain words: this seeds the FORM STATE, and `handleSave` below
   * persists that same state as `background_color`. Route it through the tint
   * and the very next save writes the RENDERED tint into
   * `Groups.background_color` — permanently destroying the group's identity
   * colour, irreversibly, because the original hex cannot be recovered from the
   * tint. Every subsequent save would tint the tint.
   *
   * REJECTED: a blanket "replace every `resolveGroupBackgroundColor` call"
   * sweep, which is exactly the shape of change that would do it. The tint is a
   * RENDERING transform; the stored hex is the group's IDENTITY. The two render
   * sites in this file (the preview and the eight picker swatches) DO take the
   * tint — they paint, they do not persist.
   *
   * Pinned by `src/app/groupColourRendering.test.ts` test 1, which was
   * demonstrated red by routing this line through the tint. Changing it is a
   * decision, not a cleanup.
   *
   * ——— AMENDED Phase 88.3.1 (AMENDMENT E / D-01). Everything above is KEPT AS
   * HISTORY and the control it describes is UNCHANGED — only the accessor moved.
   *
   * THE RULE IS THE SAME: this line reads a STORED value and never a RENDERED
   * one. What changed is that there are now TWO stored columns. Plan 88.3.1-05
   * migrates groups to `color_preset = '<id>'` with `background_color = NULL`, so
   * a seed that read the legacy column alone would open this picker showing NO
   * colour for a migrated group — and saving any unrelated setting would then send
   * both columns null and WIPE that group's colour. That is the same
   * data-destruction class the marker above was written against, arriving through
   * a different door.
   *
   * `storedGroupColour(group)` (`lib/colorUtils.js`) is the one accessor all seven
   * sites ask: `color_preset ?? background_color`, trimmed. `??` and NOT `||`,
   * deliberately. **CORRECTED 2026-08-30 (code review #18): the reason given here
   * was stale.** It said "the backend validator still accepts `''` and
   * whitespace" — it does not; plan 88.3.1-02's `customSanitizer`
   * (`middleware/validators.js:136-142`) collapses `''` and whitespace-only to
   * `null` before validation, so an empty `color_preset` is not API-reachable.
   * `??` is still right for the reason that holds: it keeps "column present but
   * explicitly null" distinct from "column absent", and it is defence-in-depth
   * against a hand-written DB row or a future writer that bypasses the API.
   * It is a pure COLUMN CHOICE: it reads, it does not
   * transform, and it is not the resolver.
   *
   * STILL REJECTED, verbatim and for the same reason: routing this line through
   * `lightTintGroupBackgroundColor`, and equally through `resolveGroupGround`.
   * Both are RENDERING transforms and their output must never approach form
   * state. The preview and the eight swatches below DO call the resolver — they
   * paint, they do not persist. Tests 1 and 2 were RE-POINTED to this seed in
   * plan 88.3.1-07 and demonstrated red against it. A decision, not a cleanup.
   */
  const [backgroundColor, setBackgroundColor] = useState(storedGroupColour(group) || '');
  const [backgroundImageUrl, setBackgroundImageUrl] = useState(group.background_image_url || '');
  const [customPictureUrl, setCustomPictureUrl] = useState('');
  const [customBackgroundUrl, setCustomBackgroundUrl] = useState('');
  const [saving, setSaving] = useState(false);
  // Phase 88.6.1-43 (D-35): the in-flight latches for the two pressed controls that keep focus
  // while they work. REFS, not the state flags: `setSaving(true)` does not land before a second
  // synchronous press dispatches. See the marker above the leave-confirm buttons.
  const saveInFlightRef = useRef(false);
  const leaveInFlightRef = useRef(false);

  // Plan 69-04 Leave Group state
  const [showLeaveConfirm, setShowLeaveConfirm] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const [leaveError, setLeaveError] = useState('');
  // Stable id for the leave-confirm failure's live region, so the Confirm control can name it
  // with `aria-describedby`. `useId` and not a literal — matched to plan 88.6-19's arm in
  // `ManageMembers.js`, where the same reasoning is recorded: this component can be mounted
  // more than once in a tree and a duplicate id would make the reference ambiguous.
  const leaveErrorId = useId();
  // Phase 88.6.1-43: the id the default-icon radio group is named by (its visible
  // "Choose a default icon:" paragraph). `useId` for the same reason as `leaveErrorId` above.
  const iconChoiceLabelId = useId();

  // Plan 69-04: derive isOnlyMember from a one-time members fetch.
  // The Group object passed to GroupSettings doesn't reliably include
  // member_count (only /invite-preview returns it), and Users[] varies
  // by callsite. Fetching once on mount keeps the gate accurate without
  // requiring callers to plumb member counts down.
  const [memberCount, setMemberCount] = useState(null);
  useEffect(() => {
    let cancelled = false;
    if (!group?.id) return;
    (async () => {
      try {
        const members = await groupsAPI.getGroupMembers(group.id);
        if (!cancelled && Array.isArray(members)) {
          setMemberCount(members.length);
        }
      } catch (e) {
        // If the fetch fails, fall back to "unknown" — leave button stays
        // visible for non-owners (the backend's /leave endpoint is the
        // ultimate source of truth and will reject last-member-leaves with
        // its own error if that case ever materializes).
        if (!cancelled) setMemberCount(null);
      }
    })();
    return () => { cancelled = true; };
  }, [group?.id]);

  const isOnlyMember = memberCount !== null && memberCount <= 1;

  // Phase 88.2 / SPEC-REQ-5, D-06: the delete blast radius comes from the
  // dedicated owner-only endpoint and is fetched WHEN THE DANGER ZONE RENDERS,
  // not when the owner clicks — so the numbers are already on screen before the
  // decision is made, with no spinner in the middle of a destructive flow.
  //
  // The counts are NEVER derived on the client (not from getGroupMembers, not
  // from an event list). A client-side count risks stating a number that is
  // simply false — telling the owner "4 events" while deleting 37 — at the exact
  // moment accuracy matters most. The server counts; we render what it says.
  const [deletionImpact, setDeletionImpact] = useState(null);
  useEffect(() => {
    let cancelled = false;
    // Only the owner ever sees the Danger Zone, so only the owner fetches. A
    // non-owner request would 403 anyway (the endpoint is owner-gated
    // server-side) — this keeps us from asking.
    if (userRole === 'owner' && group?.id) {
      (async () => {
        try {
          const impact = await groupsAPI.getDeletionImpact(group.id);
          if (!cancelled) setDeletionImpact(impact);
        } catch (e) {
          // Degrade to copy WITHOUT the numbers — never to a disabled delete
          // button. The backend is the authority on whether a delete may
          // proceed, and SPEC-REQ-6 forbids this phase adding any new gate. The
          // recoverability sentence still renders unconditionally below.
          if (!cancelled) setDeletionImpact(null);
        }
      })();
    }
    return () => { cancelled = true; };
    // PRIMITIVES ONLY in the dep array, matching the members effect above.
    // `group` is an object prop: depending on it re-fires this effect on any
    // parent re-render that rebuilds the object, re-issuing the request over and
    // over on a destructive-decision surface. `group?.id` is the identity that
    // actually matters.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [group?.id, userRole]);

  // The window is a fixed 30 by the phase's constraints and is not per-group
  // configurable, so this fallback carries no accuracy risk — unlike the counts,
  // the constant cannot disagree with the server. It exists so the recoverability
  // claim still renders when the impact fetch fails.
  const recoveryDays = deletionImpact?.recovery_window_days ?? 30;

  // Code-review M-5 (owner-approved 2026-07-27): the recovery promise must be
  // attributed to the OTHER members — the deleter is deliberately sent no email
  // (SPEC-REQ-8), so "you have 30 days to change your mind" was false, and for
  // a sole-member group flatly so (nobody receives a link at all). Prefer the
  // server's member count; fall back to the roster fetch; when both are unknown
  // the multi-member wording renders (accurate for the typical group).
  const knownMemberCount = deletionImpact?.member_count ?? memberCount;
  const isSoleMemberDelete = knownMemberCount !== null && knownMemberCount <= 1;

  // The live preview is a RENDER site: it goes through THE resolver, so it shows
  // exactly what the card will paint — the preset's light surface in light mode,
  // its dark band in dark mode. T-88.3-43's "both grounds or neither" gate is no
  // longer hand-written here: `resolveGroupGround` returns an object carrying both
  // or `null`, never half a pair, so the ternaries below gate on the object.
  const previewGround = resolveGroupGround(backgroundColor);

  const handleSave = async () => {
    if (saveInFlightRef.current) return;
    if (!user?.sub) return;
    saveInFlightRef.current = true;
    try {
      setSaving(true);
      /*
       * The two colour columns are MUTUALLY EXCLUSIVE (CONTEXT D-01, UI-SPEC
       * 4.1). Which one carries the value is derived from the form state, and
       * `PRESET_IDS` — the shared table's derived id list, the same source the
       * backend's allowlist is copied from — is what decides. Deliberately NOT a
       * hand-rolled hex regex (a second, drifting definition of "is this a
       * preset") and deliberately NOT `resolveGroupGround`: the resolver is a
       * RENDER transform and its output must never approach a payload. That is
       * the whole subject of the security-control marker on the seed above.
       *
       * null, not '' — the validator accepts both, but null is what "no colour"
       * means and it keeps the column from re-acquiring white.
       */
      /*
       * DECISION Phase 88.3.1 (code review #8/#12/#15, 2026-08-30): NORMALISE THE
       * PRESET ID, AND FILTER THE LEGACY COLUMN — never forward form state raw.
       *
       * Lower-casing first closes a divergence the review found: `resolveGroupGround`
       * lower-cases before the palette lookup ("a case or whitespace difference must
       * not silently demote a preset group to the legacy arm"), so a stored `'Blue'`
       * RENDERS correctly — but `PRESET_IDS.includes('Blue')` was false, so it fell
       * through to `background_color`, failed the backend's six-hex-digit rule and
       * 400'd. The renderer tolerated the drift; the save path turned it into a
       * permanently unsaveable group. The two now agree on what a preset id is.
       *
       * `storableGroupHex` is the other half: the non-preset arm may only ever
       * persist a real six-digit hex. It returns null for stored white (which the
       * model still defaults to, and which re-persisting is what manufactured the
       * D-28 white cards), and null for any unrecognised string — so poly-repo skew
       * degrades to "renders uncoloured", the graceful outcome the M23 marker
       * describes, instead of blocking every setting on the group.
       *
       * REJECTED: an inline `/^#[0-9A-Fa-f]{6}$/` test in this handler. The filter
       * lives in `colorUtils.js` so the save path names no pattern, no colour and no
       * transform — `groupColourRendering.test.ts` test 1(b) enforces exactly that,
       * and a regex here would put a second, drifting definition of "is this a
       * storable colour" one file away from the first.
       * ALSO REJECTED: normalising at the SEED instead. Tests 1(a) and 2 anchor on
       * `useState(storedGroupColour(group)` and the seed is deliberately a raw read;
       * filtering on the way OUT keeps the picker showing what is actually stored
       * while still refusing to persist it. A decision, not a cleanup.
       */
      const normalisedColourChoice =
        typeof backgroundColor === 'string' ? backgroundColor.trim().toLowerCase() : '';
      const chosenPreset = PRESET_IDS.includes(normalisedColourChoice) ? normalisedColourChoice : null;
      const settings = {
        profile_picture_url: profilePictureUrl || null,
        color_preset: chosenPreset,
        background_color: chosenPreset ? null : storableGroupHex(backgroundColor),
        background_image_url: backgroundImageUrl || null,
      };

      /*
       * DECISION Phase 88.3.1 (code review round 2, M1 — 2026-08-31): A COLOUR THIS
       * CLIENT DOES NOT UNDERSTAND IS PRESERVED, NOT OVERWRITTEN.
       *
       * Deleting both keys means the route's `if (x !== undefined)` destructure
       * (`routes/groups.js`) never touches either colour column, so an unrelated save —
       * a profile emoji, a background image — leaves the stored colour exactly as it
       * was. Every other field on this form still saves normally.
       *
       * This CORRECTS the round-1 fix, which nulled the column instead and was worse
       * than the bug it replaced: the original 400 blocked the save but PRESERVED the
       * value; nulling destroyed it silently behind a success toast. It was also the
       * client-side twin of a decision the backend had already rejected in writing —
       * "REJECTED (2) server-side nulling of the loser ... silently destroying a value
       * the user did not clear".
       *
       * REJECTED: keeping `color_preset: null` while dropping only `background_color`.
       * The unrecognised value may be sitting in EITHER column (a ninth preset id lives
       * in `color_preset`), so nulling either one is the same data loss through the
       * other door. Both go, or neither.
       */
      if (isUnrecognisedStoredColour(backgroundColor)) {
        delete settings.color_preset;
        delete settings.background_color;
        logger.warn('group colour left untouched — the stored value is not recognised by this client', {
          group_id: group.id,
          stored_colour: String(storedGroupColour(group) ?? '').slice(0, 32),
        });
      }
      
      const saved = await groupsAPI.updateGroupSettings(group.id, settings);

      /*
       * DECISION Phase 88.3.1 (code-review F1, owner ruling 2026-08-30):
       * CONFIRM THE SERVER UNDERSTOOD `color_preset` BEFORE CALLING THE SAVE DONE.
       *
       * The two columns are mutually exclusive, so a preset save ALWAYS sends
       * `background_color: null`. A backend that predates plan 88.3.1-02 has no
       * `color_preset` in its destructure and no arm for it in the validator: it
       * drops the field on the floor, writes the null, and returns 200. The group
       * is silently uncoloured, the old hex is unrecoverable, and nothing on this
       * side could tell — the response used to be discarded here.
       *
       * The recorded merge order (BE PR-1 -> FE -> BE PR-2) is what PREVENTS that
       * window. This guard is the second layer, for the case discipline cannot
       * cover: a Railway instance still serving the old build while the new one
       * boots. `res.json(group)` returns the Sequelize row, so the key is present
       * on any backend that has the column and absent on any that does not —
       * `'color_preset' in saved` is a capability probe, not a value check
       * (`null` is a legitimate saved value, so a truthiness test would be wrong).
       *
       * ONLY the preset arm is guarded. A legacy-hex or cleared save is valid
       * against BOTH backends and must keep working through the expand window —
       * gating those too would break the very compatibility this phase needs.
       *
       * WHAT THIS DOES NOT DO, stated so nobody assumes otherwise: it does not
       * PREVENT the wipe, because a single PUT cannot probe first. It converts a
       * silent irreversible loss into a visible, retryable one, keeps the modal
       * open so the user's other pending edits survive, and logs the prior stored
       * value so the colour can be restored by hand. REJECTED: auto-restoring by
       * firing a second PUT with the old hex — that is a write issued on a
       * failure path against a server we have just established we do not
       * understand, and it needs its own owner ruling, not a silent add.
       */
      if (chosenPreset && !(saved && typeof saved === 'object' && 'color_preset' in saved)) {
        /*
         * `logger.warn`, NOT `logger.error` (code review round 2, M2/M3 — 2026-08-31).
         * `logger.error(msg, err)` is `Sentry.captureException(err ?? new Error(msg))`
         * (`logger.ts`), so passing a context OBJECT as `err` made Sentry capture a
         * non-Error and render "Object captured as exception with keys: …", burying the
         * message in `extra.msg`. `warn(msg, ctx)` is the API shaped for structured
         * context — `captureMessage` at `warning` level with `ctx` as `extra` — which is
         * what a manual-recovery record has to be: queryable by field.
         * REJECTED: `logger.error(msg, new Error(msg))` plus a second `logger.warn` for
         * the context. That restores error severity but emits TWO Sentry events for one
         * occurrence, and splits the recovery fields away from the alert.
         * The stored value is `storedGroupColour(group)` — the AUTHORITATIVE column
         * (`color_preset ?? background_color`), not `background_color` alone (M3): on a
         * skewed group the colour being lost lives in the preset column, so logging the
         * legacy one recorded the wrong value on the one path that exists for recovery.
         */
        logger.warn('group settings saved against a backend with no color_preset column', {
          group_id: group.id,
          attempted_preset: chosenPreset,
          previous_stored_colour: storedGroupColour(group),
        });
        toast.error('Colour not saved — the server needs updating. Try again in a few minutes.');
        return;
      }

      /* DECISION Phase 88.9-24 (owner pick O16a, 88.9-PICKS-B9.json, 2026-11-07; save-feedback rule 2;
         owner ruling 88.9-RULINGS.md R-F1 (2026-11-08)): a successful settings save fires NO success
         toast — the modal closes and onUpdate refreshes the group page — the outcome is still spoken
         once by the root announcer (src/components/ui/announcer.ts) — chosen OVER the Req 12 receipt
         (88-UI-SPEC §6.2) this line carried. The store outlives the unmount, so the old toast-first
         ORDER is no longer load-bearing; the call keeps the toast's place anyway. Errors still toast
         (rule 5). Restoring it is a decision, not a cleanup. */
      announceStatus('Settings saved');
      if (onUpdate) onUpdate();
      if (onClose) onClose();
    } catch (error) {
      logger.error('Error updating group settings', error);
      /* DECISION Phase 88.6-20 (R1 / UI-SPEC §6.2, mutation arm): the save failure reads the
         RATIFIED register instead of authoring its own sentence. `getFetchErrorMessage(error)`
         with NO fallback, so the register's own `unknown` string answers a generic failure and
         no copy is minted here (P1).

         THE REASON THIS SITE IS NOT OPTIONAL: it is the ONLY place a 403 on settings-save can
         be turned into `MESSAGE_BY_CODE.forbidden`, and a 403 here is genuinely reachable — an
         owner or admin whose role was changed server-side after this modal rendered still has
         the Save button in front of them. The retired string ("Failed to update group settings.
         Please try again.") reported that as a generic failure.

         This is a MUTATION inside an open modal, so §6.2 routes it to the toast and the user's
         context does not move. REJECTED: an inline banner in the modal body — the modal CLOSES
         on success and this failure keeps it open, but the failure is not tied to any one field,
         so a banner would put a page-level treatment on an action-level failure. */
      toast.error(getFetchErrorMessage(error));
    } finally {
      saveInFlightRef.current = false;
      setSaving(false);
    }
  };

  const handleSelectDefaultPicture = (emoji) => {
    setProfilePictureUrl(emoji);
    setCustomPictureUrl('');
  };

  // Phase 88.6.1-43 (D-20 / D-43): the eight default-icon tiles are one radio group. Checking a
  // tile only sets local form state, so selection-follows-focus is safe; Save Changes persists.
  // The marker above the grid in the render below records the choice and what it rejected.
  const iconRadio = useRadioGroup({
    values: DEFAULT_PICTURE_URLS,
    checked: profilePictureUrl,
    onCheck: handleSelectDefaultPicture,
    labelledBy: iconChoiceLabelId,
  });

  /*
   * DECISION Phase 88.3.1 (D-06): TAPPING THE ALREADY-SELECTED SWATCH CLEARS IT.
   * Owner, verbatim: "if you tap the color again, it de-selects and you go back
   * to default color."
   *
   * Eight swatches stay eight, no extra chrome is added, and `aria-pressed` —
   * which has declared these buttons a TOGGLE since 88.3 — becomes honest, because
   * until now the toggle only went one way. It also makes the cleared state
   * REACHABLE: CONTEXT D-01's "both columns null" was a save shape the UI had no
   * path to, i.e. a dead branch.
   *
   * CORRECTED 2026-08-30 (code review #27): the paragraph below described the
   * CLEAR arm's image reset as "the new decision". It is unreachable. `isSelected`
   * requires `!backgroundImageUrl`, so a group that has an image never takes the
   * clear arm — it takes the select arm. `setBackgroundImageUrl('')` on the clear
   * arm is therefore a defensive no-op, not a behaviour. The reset that actually
   * fires is the SELECT arm's, and that half of the reasoning stands unchanged.
   * (Making it reachable would mean dropping `&& !backgroundImageUrl` from
   * `isSelected`, which also changes `aria-pressed`. That is a separate ruling and
   * has not been taken.)
   *
   * The image fields are cleared on BOTH arms, deliberately. On the SELECT arm
   * that is the shipped behaviour (a colour replaces an image). On the CLEAR arm
   * it is the new decision, and the reason is that the live preview is the
   * contract: "no colour" that still showed a background image would be a preview
   * that does not match what the user just asked for.
   *
   * REJECTED — a ninth "None" swatch: SPEC Req 1 says EXACTLY eight.
   * REJECTED — a separate "Clear colour" button: new chrome, and owner ruling
   * R2-2 (marker in the picker below) rejected adding chrome to this picker.
   * Changing this is a decision, not a cleanup.
   */
  const handleSelectDefaultColor = (presetId) => {
    const isSelected = backgroundColor === presetId && !backgroundImageUrl;
    setBackgroundColor(isSelected ? '' : presetId);
    setBackgroundImageUrl('');
    setCustomBackgroundUrl('');
  };

  const handleUseCustomPicture = () => {
    if (customPictureUrl.trim()) {
      setProfilePictureUrl(customPictureUrl.trim());
    }
  };

  const handleUseCustomBackground = () => {
    if (customBackgroundUrl.trim()) {
      setBackgroundImageUrl(customBackgroundUrl.trim());
      setBackgroundColor(''); // Clear the colour when using an image
    }
  };

  const handleLeaveGroup = async () => {
    if (leaveInFlightRef.current) return;
    if (!user?.sub || !group?.id) return;
    leaveInFlightRef.current = true;
    try {
      setLeaving(true);
      setLeaveError('');
      await groupsAPI.leaveGroup(group.id);
      if (onClose) onClose();
      // Plan 69-04: redirect to `/` (the canonical home route hosting Plan
      // 69-03's removedFrom banner) — NOT `/userHome` (no such route exists,
      // see app/page.js → UserHomePage).
      router.push('/');
    } catch (err) {
      /* DECISION Phase 88.6-20 (#101 / D2): `handleLeaveGroup` GAINS A LOGGING CHANNEL, at
         `error` level, chosen OVER the phase's convert-on-touch `logger.info` default.

         WHY IT IS NEEDED AT ALL: this handler had NEITHER `console.error` NOR `logger.error`.
         The raw `err.message` painted into `setLeaveError` below WAS its only channel, and the
         line above this one removes it. Standardising the user-facing string without adding a
         channel would leave a failed leave producing a generic sentence to the user, nothing in
         the console and nothing in Sentry — on an irreversible path.

         WHY `error` AND NOT `info`: D2(ii) makes `logger.info` the convert-on-touch target for
         the ~100 sites that MOVE an existing `console.*` call onto the house logger. This is not
         a move. It is a NET-NEW error channel on a destructive path that has no channel today,
         which is D2's own "kept where an owner ruling requires a Sentry EVENT" case. Shape
         matched to `performDeleteGroup`'s `logger.error` below. A later `logger.info` sweep must
         read this as a decision and not lower it.

         THE ESCALATION CONTEXT, VERIFIED: `queryClient.ts` registers a `QueryCache` only (no
         `MutationCache`) and `sentry.client.config.js` has no `captureConsoleIntegration`, so an
         imperative catch block reaches Sentry ONLY through its own explicit call. */
      logger.error('Error leaving group', err);
      /* DECISION Phase 88.6-20 (R1 / WCAG 4.1.3): the leave failure keeps its message IN THIS
         SECTION and is ANNOUNCED — see the `StatusRegion` in the leave-confirm block below.
         `getFetchErrorMessage(err)` with no fallback, so the ratified register answers.

         REJECTED (the load-bearing half): keep the bare conditional error `<p>` and merely feed
         it `getFetchErrorMessage(err)`. That satisfies "the raw read is gone" while announcing
         NOTHING — a bare conditional `<p>` is never read out, so a screen-reader user who
         confirms Leave Group and hits a failure gets a section that stays open and no reason at
         all, on the one path here that has no undo.
         REJECTED: moving this to a `toast.error`. The section STAYS OPEN on failure and this
         line is its only failure surface.

         MATCHED PAIR with `ManageMembers.js`'s leave-confirm failure (plan 88.6-19, shipped):
         same markup shape, same flow, different surface — in-modal there, in-section here. One
         phase must not ship two standards for one shape, least of all with the weaker one on
         the destructive path. If that arm ever moves, this one moves with it. */
      setLeaveError(getFetchErrorMessage(err));
    } finally {
      leaveInFlightRef.current = false;
      setLeaving(false);
    }
  };

  // Phase 88.2 / SPEC-REQ-7 copy, carried verbatim in MEANING out of the retired
  // native prompt string and into the dialog body. M-5 still holds: recovery is
  // attributed to the OTHER members (the deleter is emailed nothing), and a
  // sole-member group is told plainly that the delete is final. The trailing
  // "Delete this group?" that the old string carried now lives in the dialog
  // TITLE — asking it twice in one dialog reads as a stutter.
  const deleteDialogBody = isSoleMemberDelete ? (
    <p>
      You&apos;re the only member — nobody is emailed a recovery link, so deleting this group is
      final. It is hidden straight away and erased after {recoveryDays} days.
    </p>
  ) : (
    <p>
      This hides the group from every member straight away, and emails them a link to take it over.
      If nobody brings it back within {recoveryDays} days, it is erased.
    </p>
  );

  // D-06 blocker panel, fed by the pre-flight ALREADY fetched above — there is
  // deliberately no second `getDeletionImpact` call for the dialog. Renders only
  // when the fetch succeeded; the degraded path still gets the body copy, which
  // is the half that carries the recoverability claim.
  const deleteImpactPanel = deletionImpact ? (
    <p className="text-sm text-content-secondary">
      <strong className="text-content-primary">{deletionImpact.member_count}</strong> members lose
      access to <strong className="text-content-primary">{deletionImpact.event_count}</strong>{' '}
      events, reviews and history.
    </p>
  ) : null;

  const performDeleteGroup = async () => {
    if (!user?.sub || !group) return;
    try {
      await groupsAPI.deleteGroup(group.id);

      // Close modal and navigate away
      if (onClose) onClose();
      if (onGroupDeleted) {
        onGroupDeleted();
      } else {
        // Navigate to home if no callback provided
        router.push('/');
      }
    } catch (error) {
      logger.error('Error deleting group', error);
      /* DECISION Phase 88.6-20 (R1 / UI-SPEC §6.2, mutation arm): the ratified register, no
         fallback. Same classification as the save catch above — an action failure whose context
         must not move. The raw `error.message` read is gone. */
      toast.error(getFetchErrorMessage(error));
      // Re-thrown so useConfirmAction keeps the gate OPEN on failure (its
      // contract): closing it would leave the owner looking at a Danger Zone
      // with no indication the group is still there.
      throw error;
    }
  };

  /* DECISION Phase 88-13 (D-04, supersedes the stacking half of 88.2 SPEC-REQ-6).
     THIS MARKER REPLACES, AND PRESERVES THE HISTORY OF, the `DECISION Phase 88.2
     SPEC-REQ-6` marker that stood on the old inline delete block.

     WHAT 88.2 RECORDED (kept, because it is still the reasoning that governs this
     surface): the owner chose disclosure over refusal. 88.2 added information —
     the real member/event counts, the real recovery window — and an alternative
     (transfer ownership), and deliberately added NO friction. It rejected two
     alternatives by name: an extra acknowledgement step for many-member groups,
     and "dropping the browser confirmation now that the delete is reversible".
     It then handed the redesigned dialog component to "Phase 88 Req 11".

     WHAT PHASE 88 DECIDED, AND WHY IT IS NOT AN OVERRIDE: Req 11 / D-04 IS that
     handed-off redesign, and it is the later decision. Reading 88.2's second
     rejected alternative literally would forbid the very work it delegated, so
     the reading taken here — owner-ratified through plan review — is the one that
     preserves its INTENT: 88.2 refused to leave this surface with LESS friction
     than it shipped with. So the type-the-group-name gate SURVIVES at full
     strength, now expressed through the shared `typed` tier: the commit control
     stays disabled until an exact match on the group name (D-05, per-object —
     muscle memory cannot carry anyone through it), and the pre-flight counts sit
     above the input. What DIED is only the second, stacked native browser prompt
     that sat behind it: a repeat question that added no information and trained
     reflexive dismissal (D-04). TOTAL FRICTION IS UNCHANGED; what changed is that
     the one remaining gate is styled, focus-trapping and screen-reader-reachable
     instead of a native prompt no assistive-tech user could be given context in.

     STILL ACCEPTED-FOREVER, untouched by this phase: no NEW gate is added, and
     `blocked` is never passed to ConfirmDialog — the backend stays the authority
     on whether a delete may proceed, exactly as 88.2's degraded path requires.

     Weakening the typed gate, re-stacking a second prompt behind it, or adding a
     refusal gate re-litigates 88.2-SPEC.md § Boundaries. That is a decision, not
     a cleanup. */
  // DECISION Phase 88.9-56 (owner ruling R-C3a, 88.9-RULINGS.md, 2026-11-10, 'hear'): every confirm dialog's pending
  // confirm carries the house spinner and a heard verb derived from its own confirmLabel (Q6(b)), chosen OVER the
  // default-off that left this gate silent while its write ran (ConfirmDialog's busy is pending AND a suffix; plan
  // 88.9-45 converted only the two gates whose swap words were ratified copy rows). The visible verb never changes;
  // the verb is heard only; the spinner leaves with the dialog on success (the close is the completion feedback).
  const deleteGate = useConfirmAction({
    tier: 'typed',
    title: `Delete ${group.name}?`,
    body: deleteDialogBody,
    confirmLabel: 'Delete',
    busySuffix: ', deleting',
    expectedPhrase: group.name,
    onConfirm: performDeleteGroup,
  });

  return (
    <>
      {/* DECISION Phase 88-13 (Req 9): hosted on the shared <Modal>, and the old
          hand-rolled `zIndex: 100` is NOT re-created as a bespoke z-index class on
          the Radix content — same call ManageMembers.js and FriendInvitePanel made
          in 88-12/88-15.

          RESOLVED STACKING (verified, not assumed): the `zIndex: 100` existed so this
          surface painted above the group page's other overlays. Radix portals every
          dialog to the END of <body>, so a later-mounted dialog paints above an
          earlier one by DOM order alone — this component mounts only when opened FROM
          the group page, and the delete confirmation mounts later still, so the
          intended order holds with no z-index anywhere. The rejected alternative was
          porting `zIndex: 100` onto <Modal> via className: it re-introduces a bespoke
          tier the rest of the fleet does not have, for an ordering the portal already
          guarantees, and a hand-set tier is exactly what starts a z-index arms race.

          The backdrop onClick + stopPropagation pair is likewise gone rather than
          ported — it existed only to stop the overlay's own close firing through the
          card, which Radix's outside-interaction handling makes moot. Re-adding
          either is a decision, not a cleanup. */}
      <Modal open onClose={onClose} className="max-w-2xl">
        <Modal.Header>Customize Group</Modal.Header>
        <Modal.Body>

        {/* DECISION Phase 88.6-20 (D57): NO in-component role gating is added to the Profile
            Picture or Background sections below. Rejected BECAUSE PLAN 88.6-21 OWNS THE ENTRY
            GATE, and a second authority check inside this modal would be a divergent one.

            STATED HONESTLY, because the wording matters: this is NOT a claim that no member
            entry point remains. At HEAD (verified 2026-09-16) `groupHomePage/page.js` gates the
            kebab on `{userRole && userRole !== 'pending' && (` — ANY active non-pending member —
            and its single "Group settings" item carries no role condition of its own;
            `grouplist.js`'s cog DOES sit under `canEdit`. The no-member-entry property is what
            PLAN 21 DELIVERS, not what the tree in front of this executor provides. Plans 20 and
            21 are the SAME WAVE, so neither can observe the other's outcome — which is precisely
            why this marker is worded as an ownership decision and never as a fact about the tree.

            The backend is the real authority either way: `isOwnerOrAdmin` refuses a non-admin
            settings write server-side, so the failure mode of the current entry gate is a 403 on
            save — which the save catch above now renders as `MESSAGE_BY_CODE.forbidden` rather
            than as a generic sentence. That is this plan's contribution to the same problem.

            REJECTED: adding `88.6-21` to this plan's `depends_on`. That does not express "check
            first" — it moves this plan out of wave 7 and re-shapes the wave graph to buy a prose
            precondition. Recorded so a later reader does not "fix" it by adding the edge. */}

        {/* Profile Picture Section */}
        <div className="mb-6">
          <Heading level={3} size="heading" className="text-content-primary mb-3">Profile Picture</Heading>
          
          {/* Current Selection Preview */}
          {/* DECISION Phase 89.6-15 (O-M1-sites): the two preview boxes on this tab take the page edge
              token, 16px at every text size (owner pick O-M1 = D, 2026-11-22: 'Edges stay thin (16px
              page edge, 12px card edge)'; HR-9, SPEC A9: every card and bar), chosen OVER rem padding
              that doubles at 200% text. The emoji tiles keep their own padding: a control's padding is
              not an edge (plan 89.6-25 owns their size). Pixel-identical at normal text. */}
          <div className="mb-4 p-edge-page border border-line rounded-lg bg-surface-page">
            <div className="text-center">
              {/* 87.8-13 walkthrough F-4: inline-flex (was inline-block + flex — two
                  competing display utilities; the centering never applied) and
                  overflow-hidden so nothing can spill the circle. */}
              {/* DECISION Phase 88.3 (OI-5): this disc STAYS on `bg-surface-card-hover`
                  and was deliberately excluded from the sunken adoption, chosen OVER
                  converging it with the five nested blocks that took `bg-surface-sunken`.
                  It is an avatar PLACEHOLDER DISC, not a nested block: it must read as a
                  filled shape against its container, and on warm-50 sunken it would be
                  ΔL* 2.3 from the surrounding card and near-invisible, where warm-200
                  gives ΔL* 10.4 and is MORE visible. Phase 88.6's broader sunken adoption
                  across the 176 `bg-surface-card` sites must not re-add it. That is a
                  decision, not a cleanup.
                  AMENDED Phase 88.6-02 (D-15): renamed to `bg-surface-muted`, value byte-equal.
                  The OI-5 exclusion above stands verbatim — only the token's NAME moved, and the
                  ΔL* figures it turns on are unchanged.

                  CONFIRMED Phase 88.6-20: THIS ELEMENT IS THE OI-5 EXCLUSION SITE. The ground
                  survived both the 88.6-02 rename and this plan's full-file sweep — it is still
                  `bg-surface-muted` (warm-200, ΔL* 10.4 against the card) and was deliberately
                  NOT converged onto `bg-surface-sunken` with the nested blocks. Plan 43's sunken
                  sweep must leave it alone; the reason is the two ΔL* figures above, not habit.

                  A LINE-CITE CORRECTION for whoever reads the register next:
                  `.planning/deferred/phase-88.6.md` records the exclusion as
                  "`GroupSettings.js:361` MUST NOT be swept (OI-5)", and this plan's own text
                  additionally asked for a separate one-line comment AT `:361`. There is no
                  second site. `:361` is a STALE line number for THIS disc — the file has moved
                  by hundreds of lines since that entry was written — so the exclusion is
                  recorded once, here, at the element it actually describes rather than twice at
                  two numbers. Anchor on `DEFAULT_PROFILE_PICTURES` / this marker, not on a line. */}
              <div className="inline-flex w-20 h-20 rounded-full bg-surface-muted items-center justify-center text-4xl mb-2 overflow-hidden">
                {profilePictureUrl ? (
                  profilePictureUrl.startsWith('http') || profilePictureUrl.startsWith('/') ? (
                    <SafeImage
                      src={profilePictureUrl}
                      alt="Profile"
                      fallbackIcon="👥"
                      className="w-20 h-20 rounded-full object-cover"
                    />
                  ) : (
                    <span>{profilePictureUrl}</span>
                  )
                ) : (
                  // text-xs: the container's text-4xl is for emoji icons — the
                  // fallback label must not inherit it (F-4).
                  /* DECISION Phase 88.6-20 (D-16, owner ARM A 2026-09-16):
                     `text-content-muted` -> `text-content-secondary` on the "No picture"
                     fallback label, chosen OVER leaving it and OVER moving the disc's ground.

                     MEASURED: `content-muted` on this avatar disc's `bg-surface-muted` ground
                     reads **4.3725** — under WCAG 1.4.3's 4.5:1 for text this size (12px is
                     normal text, not large). `content-secondary` reads **6.9620** on the same
                     ground. The pairing is CERTAIN, not speculative: the ink and the ground are
                     on the same element chain with no intervening branch, which is why the D-16
                     scan classified it `certain` rather than `possible`.

                     REJECTED — moving the disc to a lighter ground. That is the OI-5 exclusion
                     recorded on the marker above, which exists precisely so the disc keeps
                     reading as a filled shape (ΔL* 10.4 vs 2.3). Re-inking the LABEL fixes the
                     text without touching the shape decision.

                     WHY IT IS DONE HERE. This site was found by plan 88.6-09's D-16 scan, is
                     NOT one of D-16's six censused sites, and NO sweep plan declared this file
                     together with `groundInk.test.ts` — so no scheduled plan could close it. The
                     owner authorised this plan to take it (ARM A), including deleting this
                     file's `OFFENDERS` entry in the same commit even though that suite is not in
                     this plan's `files_modified`. Disclosed in the SUMMARY and in WINDOWS as an
                     owner-authorised undeclared-gate edit. */
                  <span className="text-content-secondary text-xs">No picture</span>
                )}
              </div>
              <p className="text-sm text-content-secondary">Current selection</p>
            </div>
          </div>

          {/* Default Options */}
          <div className="mb-4">
            <p id={iconChoiceLabelId} className="text-sm text-content-secondary mb-2">Choose a default icon:</p>
            {/* DECISION Phase 88.6.1-43 (D-20 / D-43, D-33 row 12): a radio group. Chosen: a
                radiogroup named by the visible label above, each tile a radio with its checked
                state, one roving tab stop, and arrow keys that move AND select. Selection
                follows focus safely here because checking a tile only sets form state; nothing
                persists until Save Changes.

                Each tile's name is the shipped name string of its picture, carried by the
                tile's EXISTING title attribute: the owner kept the desktop hover tooltip
                (ruling 2026-10-05). The emoji sits in an aria-hidden span and the tile has no
                aria-label, so the title is its ONLY name source. By HTML-AAM a button with no
                aria-label, no label and a hidden subtree takes its name from its title, and a
                title used as the name is not also the description. The swatch rule further down
                (a title BESIDE an aria-label is read as a second name, round-3 #30) is honoured
                because there is no aria-label here.

                Rejected: aria-pressed (a set-only tile is a one-way toggle, the dishonesty
                DECISION Phase 88.3.1 (D-06) names for the swatches); plain buttons with no state
                (loses the per-tile state AC-19 requires); an aria-label with the title dropped
                (AT-6's recommendation, which loses the tooltip the owner kept); and an
                aria-label beside the kept title (two name sources, the swatch rule's double
                read). The aria-hidden wrapper is load-bearing: remove it and the tile's name
                becomes the emoji glyph.

                Not yet heard on a device: if VoiceOver does not read a tile by its name, that
                goes back to the owner; do not remove the tooltip to fix it. No visible change
                at any width, and the tile size is untouched (D-21: no floor change). Changing
                this is a decision, not a cleanup.

                AMENDED Phase 89.6-25 (icon-grid): the radio group, the names and the kept
                tooltip (ruling 2026-10-05) are unchanged; 'No visible change at any width' now
                holds at normal text only: at large text and on narrow screens the grid drops
                columns and the emoji follows text up to 32px (see the icon-grid DECISION below). */}
            {/* DECISION Phase 89.6-25 (icon-grid): GR, the governing rule (owner, 2026-11-22: 'A row
                stays a row while everything in it fits whole. When it does not, items stack.
                Nothing is squeezed, shrunk, cut or broken to avoid stacking. Scrolling down is
                fine; scrolling sideways is not.'): both pickers hold at most four columns and drop
                to three, two or one when a column would be narrower than its item
                (upToFourColumns: the quarter term keeps four wherever four fit, so normal text is
                unchanged; the item minimum takes over where they do not). Found by the owner on
                his iPhone at 200% Safari zoom (215 wide, root 16px): 'the emoji's we have for group
                icon's were busting out of the boxes'. The tiles are icon-only controls and emoji
                sizes are icon sizes (owner picks O-M4 = Fixed+ and O-6 = Ratify, 2026-11-22), so a
                tile keeps its 16px padding and its emoji follows the text up to 32px. Chosen OVER a
                fixed four (the burst), OVER bb-cluster (tiles hug their content: narrower,
                left-packed tiles at 375 with normal text and a ragged last row) and OVER rem tiles
                (one column of eight 138px tiles at 320 with 200% text). The icon minimum is the
                icon plus 30px, not 32px, so the 62px columns at 320 with normal text keep four
                without resting on a rounding edge. Changing this is a decision, not a cleanup. */}
            <div {...iconRadio.groupProps} className="grid gap-2" style={{ gridTemplateColumns: upToFourColumns(`calc(${ICON_EMOJI_SIZE} + 30px)`) }}>
              {DEFAULT_PROFILE_PICTURES.map((pic, index) => (
                <button
                  key={index}
                  {...iconRadio.getRadioProps(index)}
                  /* DECISION Phase 88.6-20 (D-20 (iv)): this button GAINS the project focus
                     string. It is not scope creep — it is the first thing the ring scan found
                     when `GroupSettings.js` joined `RING_SCAN_FILES` in this same commit, and
                     that is exactly what arming the scan is for.

                     It was the ONE focusable here with no focus ring that the Button migration
                     does not cover: the other eight raw `<button>`s in this file were `.btn`
                     sites and are `<Button>`s now (ring from the primitive's base), and the
                     swatch already carried the string. This one wears its own bespoke classes
                     and never wore `.btn`, so nothing supplied it a ring — a keyboard user
                     tabbing the eight default icons got only the browser default outline, which
                     is the precise failure DEF-88.3-13-04 was reported as ("a blue circle,
                     readable on some items and not on others") and which no contrast probe reads
                     as a failure.

                     It is NOT migrated to `<Button>`: `.btn`'s unlayered `font-size`
                     (globals.css) would kill the `text-3xl` that sizes the emoji, and its
                     padding would resize the tile. §3.2's bare-`<button>` row sanctions leaving
                     such a site bare where a recorded geometry decision forbids `.btn`'s
                     padding; this is that case, recorded here. The ring is added as a utility
                     instead, byte-identical to the string the swatch below and the group-page
                     header CTAs carry.

                     AMENDED Phase 88.6.1-43 (D-20 / D-43): the eight tiles are now one radio
                     group from the shared useRadioGroup hook (role, checked state, roving tab
                     stop and arrow keys come from it; its click handler calls the same
                     handleSelectDefaultPicture this tile used to call itself). They stay bare
                     buttons for this marker's reason, and the ring string is unchanged.

                     AMENDED Phase 89.6-25 (icon-grid): still a bare button for the reason above;
                     its padding is now 16px at every text size and its emoji size follows text up
                     to 32px (owner pick O-M4 = Fixed+); the ring string is as plan 89.6-13 left it.
                     The inline font size beats text-3xl's size; text-3xl stays for its unitless
                     1.2 line height (36px at normal text, as before). */
                  className={`p-[16px] border-2 rounded-lg text-3xl hover:bg-surface-hover transition-colors focus:outline-hidden focus-visible:focus-ring ${
                    profilePictureUrl === pic.url ? 'border-accent bg-surface-muted' : 'border-line'
                  }`}
                  title={pic.name}
                  style={{ fontSize: ICON_EMOJI_SIZE }}
                >
                  <span aria-hidden="true">{pic.url}</span>
                </button>
              ))}
            </div>
          </div>

          {/* Custom URL */}
          <div>
            {/* 88-33 Task 8 (fork 5): real <label htmlFor> + id/name (census class A). */}
            <label htmlFor="group-picture-url" className="block text-sm text-content-secondary mb-2">Or enter a custom image URL:</label>
            <div className="flex gap-2">
              <Input
                id="group-picture-url"
                name="group-picture-url"
                type="text"
                value={customPictureUrl}
                onChange={(e) => setCustomPictureUrl(e.target.value)}
                placeholder="https://example.com/image.jpg"
                className="flex-1"
              />
              <Button variant="primary" size="default" onClick={handleUseCustomPicture}>
                Use
              </Button>
            </div>
          </div>
        </div>

        {/* Background Section */}
        <div className="mb-6">
          <Heading level={3} size="heading" className="text-content-primary mb-3">Background</Heading>
          
          {/* Current Selection Preview */}
          {/* The no-colour branch keeps `bg-surface-card` so "no colour chosen"
              previews what the group will actually look like — the themed card,
              not a white rectangle. The has-colour branch takes the TINT, so
              the preview shows what will actually render in light mode.

              DECISION Phase 88.3 (D-09, cascade fix): mutual exclusion via a
              ternary gated on `previewTinted`, chosen OVER keeping
              `bg-surface-card` always present and appending the tint pair —
              compile-verified, `.bg-[var(--group-ground-light)]` emits BEFORE
              `.bg-surface-card` (1426 vs 1543) at equal specificity, so the
              stacked shape renders white in light mode. ALSO REJECTED: gating
              the ground on `backgroundColor` alone (T-88.3-43). A decision, not
              a cleanup. */}
          <div className={`mb-4 p-edge-page border border-line rounded-lg ${previewGround ? 'bg-[var(--group-ground-light)] dark:bg-[var(--group-ground)]' : 'bg-surface-card'}`} style={{
            ...(previewGround && {
              '--group-ground': previewGround.dark,
              '--group-ground-light': previewGround.light,
            }),
            ...safeBgImageStyle(backgroundImageUrl),
            backgroundSize: 'cover',
            backgroundPosition: 'center',
            minHeight: '100px'
          }}>
            <p className="text-sm text-content-secondary text-center">Preview</p>
          </div>

          {/* Default Colors */}
          <div className="mb-4">
            <p id="group-colour-choice" className="text-sm text-content-secondary mb-2">Choose a default color:</p>
            {/* role="group" + aria-labelledby so assistive tech announces these
                eight as a LABELLED set rather than a bare row of buttons — the
                visible <p> above is already the label, it just was not wired to
                them. */}
            {/* AMENDED Phase 89.6-46 (ring-settings-1): the grid takes -mx-1 px-1 (padding paid back by a negative margin, so its columns and every swatch stay where they were) OVER leaving it bare: the swatches widened 4px each side for their ring room, and where a column is narrower than the swatch cap (320 wide) the outer two then reached 4px past the grid (CI run 46288786327: scrollWidth 274 against clientWidth 270 at 320, e2e/group-settings-danger.spec.ts ("the picker does not force horizontal scroll at 320px either")). Changing this is a decision, not a cleanup. */}
            <div className="grid gap-2 justify-items-center -mx-1 px-1" style={{ gridTemplateColumns: upToFourColumns('2.75rem') }} role="group" aria-labelledby="group-colour-choice">
              {GROUP_COLOUR_PRESETS.map((preset) => {
                /* The swatch is a RENDER site, so it shows the tint: a swatch
                   must preview what you will actually get. The stored value it
                   selects (`handleSelectDefaultColor(color.value)`) is the raw
                   preset, untouched — the tint never reaches form state.

                   DECISION Phase 88.3 (D-09, cascade fix): same mutual-exclusion
                   ternary and same `tinted ? stored : null` ground gating as the
                   other render sites, chosen OVER a stacked className (source
                   order would render the themed surface in light mode) and OVER
                   gating on `color.value` alone (T-88.3-43). A decision, not a
                   cleanup.

                   DECISION Phase 88.3 (R2-2, owner ruling): aria-label +
                   aria-pressed are the FULL accessibility fix here, chosen OVER
                   adding a visible checkmark, disc or text label. The swatch
                   identity is genuinely visible at t = 0.70 — at the
                   previously-ruled 0.87 the eight measured 1.01:1 pairwise and
                   a visible marker would have been mandatory. A decision, not a
                   cleanup.


                   ——— AMENDED Phase 88.3.1 (AMENDMENT G2, owner ruling
                   REVERSED 2026-08-29 after he consulted a colour-blind user).
                   The R2-2 text above is KEPT AS HISTORY, and its measurement
                   expired with this phase: it is anchored to the t = 0.70
                   rendered grounds this phase deletes. THE EIGHT SWATCHES NOW
                   CARRY VISIBLE ONE-WORD LABELS. Owner, verbatim: "I talked with
                   a person who is colorblind. They wished for the colors to have
                   names under them."

                   THE NUMBERS THE LABELS EXIST FOR, from
                   `.planning/research/COLOUR-VISION-DEFICIENCY-AUDIT-2026-08-29.md`:
                   the eight presets measure ΔE2000 10.48 in normal vision but
                   1.04 / 0.73 / 2.38 under protanopia / deuteranopia /
                   tritanopia in light mode (dark: 1.85 / 0.71 / 4.97). The light
                   band is solved to L* 88.2-88.6, so the set's L* spread is 0.35
                   and HUE is the only separating channel — precisely the channel
                   those three conditions take away. `groupColourPresets.test.ts`
                   test 14 pins all six numbers; it is no longer pinning an
                   accepted failure, it is guarding the reason these labels exist.

                   The caption is `aria-hidden` and the button keeps its
                   `aria-label`, so the name is ANNOUNCED EXACTLY ONCE.

                   REJECTED — the stroked-white treatment the same conversation
                   suggested ("white with a black border, because that can be
                   read on any color"). Measured: the caption sits on the CARD,
                   not on the colour, where white is 1.00:1 (it IS the card) and
                   1.26-1.41:1 on the eight light surfaces. That idiom is a
                   perceptual rescue for grounds we CANNOT measure — a user's
                   uploaded photo — and against a KNOWN ground plain
                   `text-content-secondary` beats it outright. Where the friend IS
                   right, this codebase already agrees: `colorUtils.js`'s
                   background-image arm has drawn white-with-a-dark-outline text
                   for exactly that case since before this phase, and
                   `groupInkVars`'s image arm (AMENDMENT 7) protects it.
                   ALSO REJECTED — a check glyph or disc as the CVD mitigation: it
                   says "this one is selected", not "this one is Teal", so it does
                   not address the finding at all.

                   DECISION Phase 88.3-cr (CR-14, code-adversarial-review
                   2026-08-27): SELECTION and FOCUS are now two different
                   affordances, chosen OVER the shipped shape where the SELECTED
                   swatch wore `ring-2 ring-focus-ring` — the app's focus idiom —
                   while the swatch that actually HAD focus showed only the
                   browser default outline. A sighted keyboard user tabbing
                   across the eight saw a permanent "focus ring" on a swatch that
                   was not focused, and no ring on the one that was. Not a WCAG
                   2.4.7 failure (the default outline satisfies it), which is why
                   it is LOW — but it is the app's own vocabulary saying the
                   wrong word.
                     - FOCUS takes the project string, byte-identical to the one
                       the group-page header CTAs and both calendar tiles carry.
                     - SELECTION takes `border-content-primary ring-2
                       ring-content-primary`: a flush, high-contrast frame. Focus
                       stays an OFFSET ring, so the two differ in geometry as
                       well as colour, in both themes.
                   REJECTED — `ring-accent`, the obvious pick and the one the
                   review suggested. MEASURED with `src/lib/wcag.ts` against the
                   rendered t = 0.70 grounds: amber-500 `#f59e0b` scores
                   1.11-1.18:1 against the eight light tints and 2.15:1 against
                   the light card. Both are under WCAG 1.4.11's 3:1 for a state
                   indicator, i.e. a selection ring you cannot see in light mode.
                   The same measurement condemns the OLD `border-accent` — which
                   is exactly why the shipped design needed the focus-ring token
                   to do the visible work, and how the conflation happened.
                   `content-primary` measures 17.97:1 vs the light card,
                   9.32-9.87:1 vs the eight tints, 13.06:1 vs the dark card and
                   12.89-15.47:1 vs the eight raw presets — clear on every
                   ground the swatch can have, in both themes.
                   ALSO REJECTED — distinguishing the two by hue alone. In DARK
                   `--color-focus-ring` is amber-400 and `--color-accent` is
                   amber-500 (1.29:1 apart): an accent selection ring would read
                   as "permanently focused" all over again, one shade off.
                   AMENDED Phase 88.9-22 (owner pick F4b, 88.9-PICKS-B8A.json, 2026-11-07): after F4b the dark ring and accent are both
                   amber-400, 1.00:1 apart, so the rejection stands and is stronger.
                   ALSO REJECTED — a check glyph, which would be the strongest
                   separation available. Owner ruling R2-2 above rejected exactly
                   that, and this finding is not a reason to re-open it: the
                   ruling was about swatch IDENTITY being visible at t = 0.70,
                   and it still is. A decision, not a cleanup.

                   ——— APPENDED Phase 88.6-20 (A10). CR-14's DECISION IS PRESERVED,
                   NOT REVERSED: selection and focus remain two distinct
                   affordances, selection a FLUSH frame and focus an OFFSET ring,
                   and `content-primary` is still the selection colour on exactly
                   the measurements recorded above. ONLY THE CSS SLOT MOVED.

                   WHY IT HAD TO. `ring-2 ring-content-primary` (the selected arm)
                   and `focus-visible:ring-2 focus-visible:ring-focus-ring` (the
                   base classes) both write the SINGLE `--tw-ring-shadow` custom
                   property on the SAME element. A swatch that is both selected
                   and focused therefore shows only the focus ring — CR-14's flush
                   frame is repainted away on the one swatch that has focus, which
                   is the same class of defect CR-14 itself was written against.
                   It was survivable while the resting-vs-selected BORDER delta was
                   3.8172; D-17 (marker below) drops that to 2.1787, so it is not.

                   SELECTION NOW USES `inset-ring-2 inset-ring-content-primary`,
                   which writes `--tw-inset-ring-shadow` — a DIFFERENT variable that
                   composes into the same `box-shadow` alongside the focus ring
                   rather than replacing it. Verified by compiling both utilities
                   through this project's own Tailwind 4.3.3
                   (`package.json:61`): `.inset-ring-2` emits
                   `--tw-inset-ring-shadow: inset 0 0 0 2px ...` and the composite
                   reads `var(--tw-inset-shadow), var(--tw-inset-ring-shadow),
                   var(--tw-ring-offset-shadow), var(--tw-ring-shadow),
                   var(--tw-shadow)`. Not assumed from the docs.

                   THE PROPERTY THAT NOW HOLDS, and the scope it is claimed at: a
                   FOCUSED SELECTED swatch and a FOCUSED UNSELECTED swatch differ
                   by a >= 3:1 NON-BORDER cue, IN THE LIGHT AND DARK THEMES.
                   `content-primary` measured against the eight fills it bands:
                   dark 10.6544-14.5319, light 13.2663-13.3918. "Light and dark" is
                   deliberate wording and is NOT a stand-in for total coverage —
                   see the forced-colors marker below, which is the mode it
                   excludes.

                   `aria-pressed` stays and is unchanged, but it is a PROGRAMMATIC
                   cue. It is not a visual one and must not be cited as the
                   compensating cue anywhere. A decision, not a cleanup. */

                /* DECISION Phase 88.3.1 (D-05): THE SWATCH SHOWS THE CURRENT
                   THEME'S VALUE ONLY — the preset's light surface in light mode,
                   its dark band in dark mode — because that is exactly what the
                   card will render. Owner ruling ("follow recommended"). The
                   mechanism is the shipped one: both custom properties are
                   emitted and the CSS cascade picks, so there is no theme read in
                   JS and no hydration fork.

                   REJECTED — a SPLIT CHIP showing both themes at once: at the
                   44px floor each half is ~22px, the split edge fights the
                   `border-2 ring-2` selection frame, and it reads as "two
                   colours" rather than as one preset.
                   REJECTED — an other-theme DOT in the corner: it collides with
                   owner ruling R2-2 above (no added chrome), and a pale dot on a
                   pale surface is invisible in the theme that needs it.
                   REJECTED — painting the dark band in both themes: it reverses
                   the target of the whole phase and breaks D-09's principle that
                   a swatch must preview what you will actually get.
                   A decision, not a cleanup. */

                /* DECISION Phase 88.3.1 (SPEC Req 7, UI-SPEC 5.1 — swatch
                   geometry). The three classes below are load-bearing and each
                   has a number; without those numbers recorded a future reader
                   deletes them as noise.

                   `max-w-16` (64px) IS REQUIRED. This picker lives inside a
                   `max-w-2xl` Modal — with no cap the desktop grid renders
                   146 x 146px swatches.

                   `aspect-square` IS REQUIRED. A stretched grid item measures
                   72 x 44 at 375px: it clears the touch floor but stops reading
                   as a colour chip.

                   44 IS A FLOOR, NOT A TARGET (CLAUDE.md, Phone-Forward). 64 is
                   the target; `min-w-11 min-h-11` is the line that must never be
                   breached.

                   THE ARITHMETIC, MEASURED in a headless browser against this
                   project's own compiled CSS rather than estimated (the plan and
                   UI-SPEC 5.1 both said "~311px grid / ~71.8px cell / ~58px at
                   320px"; those were estimates and the real Modal chrome makes
                   them wrong in the safe direction). At 375px the Modal is
                   `w-[calc(100%-1.5rem)]` = 351px and ModalBody adds `p-3`, so
                   the grid is 327px wide, the cell pitch is 75.75px, and the row
                   is 4 x 64 + 3 x 8 = 280px — 47px spare across the whole ROW,
                   not per gap. Chip 64.00 x 64.00, grid `scrollWidth` 327 =
                   its width, document `scrollWidth` 375 = the viewport, i.e. no
                   horizontal scroll. At 320px the cap does not bind: grid 272px,
                   chips 62.00 x 62.00, still no overflow.

                   WHY THE CELL WRAPPER IS CENTRED, with the number. The wrapper
                   carries `w-full max-w-16`, so it resolves to 64px inside a
                   75.75px column. MEASURED both ways: without the grid's
                   centring utility the chip sits at offset 0.00 in its column and
                   leaves 11.75px dead at the trailing edge — eight chips hugging
                   the inline start, optically uneven; with it, offset 5.88px,
                   i.e. centred. Plan 88.3.1-10's e2e measures per-swatch boxes
                   and grid `scrollWidth`, and BOTH pass under the misalignment,
                   so nothing downstream catches this.

                   This replaces DEF-88.3-10-01's shipped `p-4`-with-no-content
                   swatch, measured at 75.75 x 36 — under the floor in one axis
                   AND not square, which is the pair of defects the two required
                   classes fix. Grid height, measured, identical in both themes:
                   80px before, 176px after (the captions of AMENDMENT G2 are
                   what the extra 96px buys).

                   REJECTED — a fixed `w-16 h-16`: it stops the chip shrinking on
                   the narrowest phone this project measures.
                   REJECTED — the floor classes alone with no cap, which is the
                   146px desktop chip above. A decision, not a cleanup.

                   AMENDED Phase 89.6-25 (icon-grid): the numbers above stand at
                   normal text (four columns at 375 and 320); where four columns
                   of the swatch's 2.75rem floor do not fit (large text, or the
                   215 and 187 widths of iPhone Safari zoom) the grid drops to
                   fewer, so a swatch never overlaps its neighbour. */

                /* DECISION Phase 88.3.1 (M33 / AMENDMENT D): the RESTING boundary
                   below takes the `-strong` rung of the line token, at THIS ONE
                   SITE. The eight light surfaces sit 1.0277-1.0374:1 from the
                   page — deliberately so (UI-SPEC 2.6) — which means the fill
                   says nothing and the boundary is the only cue that eight
                   tappable controls exist (WCAG 1.4.11 Non-text Contrast). The
                   shared hairline measures 1.7053-1.7214:1 against those eight
                   surfaces, under the 3:1 that `globals.css`'s own marker
                   reserves for CONTROL boundaries; the `-strong` rung measures
                   3.0361-3.0648:1. It passes by 0.036 at its worst (orange),
                   which is why `groupColourPresets.test.ts` test 15 pins BOTH
                   directions — a value change alone would let a future nudge to
                   either token red it silently.

                   REJECTED — moving the shared `--color-border` token, or
                   sweeping the 235 hairline sites with it. `globals.css`'s marker
                   forbids exactly that, and the `-strong` token already exists
                   for this job. A decision, not a cleanup. */
                const swatchGround = resolveGroupGround(preset.name);
                const isSelected = backgroundColor === preset.name && !backgroundImageUrl;
                /*
                 * DECISION Phase 88.3.1 (code-review F2, owner ruling 2026-08-30):
                 * THE DARK-MODE RESTING BOUNDARY IS AN ACCEPTED FAILURE, NOT AN OVERSIGHT.
                 *
                 * `border-line-strong` was chosen for this edge by M33 / AMENDMENT D on a
                 * WCAG 1.4.11 argument — a colour-only control needs 3:1 against the fill it
                 * surrounds. That holds in light mode (3.0361-3.0648, pinned by
                 * `groupColourPresets.test.ts` test 15). It does NOT hold in dark mode: the
                 * token resolves to `--purple-500` `#6b7fa3` there, which reads **2.7912**
                 * against `green`'s dark band. Seven presets pass; `green` does not.
                 *
                 * The owner was shown four measured alternatives that all clear the floor
                 * (`purple-400` 4.02 worst-case, `content-muted` 4.89, `purple-300` 5.95,
                 * `content-secondary` 7.08) and ruled: leave it, record it. So this is a look
                 * decision taken WITH the numbers, and changing it is a decision, not a
                 * cleanup. Test 15b pins the accepted value in both directions, so a drift
                 * further down reds AND a silent fix that would leave this marker lying reds.
                 *
                 * REJECTED: moving `--color-border-strong` itself. It has 27 class usages
                 * across `src` and the `DECISION Phase 88-01 (D-34` marker at its declaration
                 * in `globals.css` records it as the 3:1 control edge ("stays the 3:1 control
                 * edge" … "decision, not a cleanup"). Any future fix is a `dark:` variant HERE, and it
                 * updates test 15b in the same commit.
                 *
                 * ——— AMENDED Phase 88.6-20 (D-17, owner fork 2026-09-08). Every sentence
                 * above is KEPT AS HISTORY: it is the record of the four measured
                 * alternatives and of the ruling that was taken on them. What changed is the
                 * ruling, not the measurements.
                 *
                 * THE 2026-08-30 RULING WAS "leave it, record it". The owner RE-EXAMINED it
                 * on 2026-09-08 against Phase 88.6's zero-remaining doctrine — and against
                 * the fact that the SPEC already names the `dark:` border variant as the
                 * DEFAULT fix for this shape — and ruled the other way: a known fix beats an
                 * accepted failure. The accepted-forever record
                 * (`ACCEPTED-FOREVER-88.3.1-F2`) is RETIRED with that reason, not deleted.
                 *
                 * THE FIX IS `dark:border-content-muted` ON THE SHARED RESTING ARM, for ALL
                 * EIGHT presets. Not green alone: a per-preset branch has no stateable rule,
                 * and "the resting edge takes the muted ink in dark" is one. RE-MEASURED with
                 * `src/lib/wcag.ts` on 2026-09-16, dark `content-muted` `#b8a898` against
                 * each preset's dark band: red 6.1320, orange 6.2258, amber 6.1387, green
                 * 4.8902, teal 5.8049, blue 6.5069, violet 5.8547, rose 6.6699. WORST 4.8902
                 * (green), and every one of the eight is ABOVE its `purple-500` figure
                 * (2.7912-3.8070) — so no preset regresses. Against the dark card itself it
                 * reads 5.9962, up from `purple-500`'s 3.4225.
                 *
                 * REJECTED — `border-purple-400`, the 4.02 alternative named above. `@theme`
                 * exposes only `--color-purple-100/300/700/800/900` (the `@theme` run that
                 * starts at `--color-purple-100` in `globals.css`),
                 * so `border-purple-400` would compile against TAILWIND'S DEFAULT purple
                 * ramp — a colour that is not in this design system at all. Verified by
                 * reading the `@theme` block, not assumed.
                 * REJECTED — widening F2 on the adjacent-colour reading (the border measures
                 * 3.4225 against the CARD, which satisfies one reading of WCAG 1.4.11's own
                 * "adjacent colour"). Defensible, and it leaves an accepted failure on the
                 * record for a fix that costs one class.
                 *
                 * THE COST, DISCLOSED AND NOT FREE: resting-vs-selected BORDER separation
                 * drops from 3.8172 (`purple-500` vs `content-primary`) to 2.1787
                 * (`content-muted` vs `content-primary`). That is acceptable ONLY because
                 * selection stopped riding the border in the same commit — see the A10
                 * marker below. The 2.1787 delta is NOT relied on to convey selection.
                 */
                /* DECISION Phase 88.6-20 (W76): THE CAPTION IS INSIDE ITS OWN TAP TARGET.
                   The `<button>` is now the flex-column CONTAINER holding the colour chip and
                   its caption, and an inner `<span aria-hidden>` is the chip.

                   WHY. The caption used to be a SIBLING of the button, so tapping the visible
                   word did nothing — a 44px control with a label beside it that was not part
                   of it. On a phone that label is the easiest thing to hit and the only thing
                   that names the colour (AMENDMENT G2), which is why it had to move.

                   THE WRAPPER `<div>` IS REPLACED, NOT RETAINED. It carried
                   `flex w-full max-w-16 flex-col items-center gap-1`; the button now does that
                   element's job, so `key={preset.name}` and `flex flex-col items-center gap-1`
                   moved onto the button and `w-full max-w-16` — the 64px sizing pair, carried
                   by BOTH elements before — is owned by the button ALONE afterwards.
                   REJECTED: keeping the `<div>` as an outer sizing wrapper with the button
                   nested inside. That nests a flex column in a flex column, duplicates the
                   sizing pair onto two elements and produces a different 375px geometry. It is
                   pinned here rather than left to inference precisely because "make the button
                   the container", read literally against a SELF-CLOSING button that WAS the
                   chip, paints the caption on the coloured fill and shrinks the square to its
                   content.
                   REJECTED: a `span onClick` shim on the caption. It would create a second
                   activation path with no accessible name and no keyboard handler.

                   MEASURED in Chromium at 375px over this project's compiled stylesheet, as
                   two SEPARATE numbers because they are not the same number and diverge in
                   exactly the failure above — BEFORE: tap target 64.00 x 64.00, visible square
                   64.00 x 64.00 (the same element, which IS the defect). AFTER: see the
                   summary; the square holds at 64.00 x 64.00 and the tap target grows to
                   include the caption. `min-w-11 min-h-11` stays as the floor it always was.

                   `rounded-lg` is on BOTH: the chip needs it to look like a chip, and the
                   button needs it so the offset focus ring keeps its rounded shape now that it
                   traces a taller box. That is preservation, not a new look.

                   The caption keeps `aria-hidden="true"` and the button keeps its single
                   `aria-label`, so the name is still announced EXACTLY ONCE (round-3 #30).
                   `aria-pressed` is unchanged. A decision, not a cleanup.
                   AMENDED Phase 89.6-46: owner pick O-1 = B, 2026-11-22 ('Two-colour ring, 2px: a thin
                   inner band plus a darker outer ring'); the sizing pair becomes
                   w-[calc(100%+0.5rem)] max-w-[4.5rem] with px-1 -mx-1 (ring-settings-1 below): the
                   button's CONTENT box is still the 64px cell above, so the chip and caption do not
                   move, and the border box is 8px wider, paid back by the negative margin. */
                return (
                  <button
                    key={preset.name}
                    onClick={() => handleSelectDefaultColor(preset.name)}
                    // DECISION Phase 89.6-46 (ring-settings-1): G2 side room paid back by a negative margin (px-1 -mx-1, the width and its cap widened by the same 8px so the content box stays the cell) OVER a ring tight on the caption — measured ink to ring 4.33px left and 4.34px right on Orange at the 215 x 466 zoom cell (D07, D07-shell, D07-leave), under 5.5 (owner pick O-1 B, 2026-11-22; rule 10). Changing this is a decision, not a cleanup.
                    className="group flex w-[calc(100%+0.5rem)] max-w-[4.5rem] -mx-1 px-1 min-w-11 min-h-11 flex-col items-center gap-1 rounded-lg focus:outline-hidden focus-visible:focus-ring"
                    // aria-label ONLY — a title alongside it becomes the accessible
                    // description and gets read as a second "Red" (round-3 #30, the
                    // "announced exactly ONCE" acceptance item). Sighted users have
                    // the visible caption below; do not re-add a tooltip.
                    aria-label={preset.label}
                    aria-pressed={isSelected}
                  >
                    <span
                      aria-hidden="true"
                      /* Hover is a BORDER treatment, not whole-element opacity: opacity dims
                         the very border whose 3:1 resting contrast the marker above measured
                         passing by 0.036 at its worst (round-3 #32, WCAG 1.4.11). The hover
                         colour is the selected state's own border, minus the ring.
                         MOVED Phase 88.6-20 (W76): it is `group-hover:` now, not `hover:`,
                         because the pointer is over the BUTTON and the border lives on this
                         span. `grep -rn 'hover:border-content-primary' src e2e` returned
                         exactly ONE hit (this line), so nothing else would have caught its
                         loss — `GroupSettings.test.tsx` now asserts that the element carrying
                         the border also carries the hover rule. */
                      /* DECISION Phase 88.6-20 (A10 + ACCEPT §4 / #152): the SELECTED cue is a
                         flush INSET band plus a forced-colors-only outline, chosen OVER the
                         outer `ring-2 ring-content-primary` it replaces and OVER relying on the
                         inset band alone.

                         SLOT SPLIT, because the two modes erase different things:
                           - LIGHT and DARK carry `inset-ring-2 inset-ring-content-primary`.
                             It writes `--tw-inset-ring-shadow`, which the focus ring's
                             `--tw-ring-shadow` does not touch, so a focused selected swatch
                             keeps its selection cue. That is the whole A10 fix.
                           - `forced-colors: active` DISCARDS box-shadows and flattens borders
                             to system colours, so the inset band is erased there and only the
                             2.1787 border delta would remain. The selected arm therefore also
                             carries an ADDITIVE `forced-colors:` outline in that mode's own
                             idiom (a `Highlight`-coloured outline), following the house
                             treatment recorded at `Button.tsx:82` rather than an invented one.
                             It paints NOTHING outside `forced-colors: active`, so the
                             light/dark cue, the 2.1787 border delta and the focus ring are all
                             byte-unchanged and no measurement in this file moves.

                         REJECTED — relying on the inset ring alone: that mode erases it, and
                         this element is being re-specified from scratch here, so "today's ring
                         is erased identically" is a reason it is not a REGRESSION, not a reason
                         to leave the mode uncovered. Owner ruling 2026-09-14, option (1).
                         REJECTED — a check glyph or disc instead of a band: a VISUAL decision
                         needing the owner and a 375px mockup, and `DECISION Phase 88.3 (R2-2, owner ruling)` above already
                         carries a prior rejection of that shape on different grounds.

                         NOT MEASURED: the `forced-colors: active` box-shadow/border behaviour
                         is asserted from the CSS specification, not from a Windows machine. */
                      className={`w-full aspect-square border-2 rounded-lg group-hover:border-content-primary transition-colors ${
                        isSelected
                          ? 'border-content-primary inset-ring-2 inset-ring-content-primary forced-colors:outline forced-colors:outline-2 forced-colors:outline-[Highlight]'
                          : 'border-line-strong dark:border-content-muted'
                      } ${swatchGround ? 'bg-[var(--group-ground-light)] dark:bg-[var(--group-ground)]' : 'bg-surface-card'}`}
                      style={{
                        ...(swatchGround && {
                          '--group-ground': swatchGround.dark,
                          '--group-ground-light': swatchGround.light,
                        }),
                      }}
                    />
                    <span aria-hidden="true" className="text-xs text-content-secondary">
                      {preset.label}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Custom Background URL */}
          <div>
            {/* 88-33 Task 8 (fork 5): real <label htmlFor> + id/name (census class A). */}
            <label htmlFor="group-background-url" className="block text-sm text-content-secondary mb-2">Or enter a custom background image URL:</label>
            <div className="flex gap-2">
              <Input
                id="group-background-url"
                name="group-background-url"
                type="text"
                value={customBackgroundUrl}
                onChange={(e) => setCustomBackgroundUrl(e.target.value)}
                placeholder="https://example.com/background.jpg"
                className="flex-1"
              />
              <Button variant="primary" size="default" onClick={handleUseCustomBackground}>
                Use
              </Button>
            </div>
          </div>
        </div>

        {/* Prompt Schedules Section (read-only) */}
        <div className="mb-6 pt-6 border-t border-line">
          <PromptScheduleReadOnly
            groupId={group.id}
            groupPageUrl={`/groupHomePage?id=${group.id}`}
          />
        </div>

        {/* Leave Group Section (Plan 69-04, GROUP-04) — role-aware gating.
            Active members only; pending users can't leave (they accept/decline). */}
        {userRole && userRole !== 'pending' && (
          <div className="mb-6 pt-6 border-t border-line">
            <Heading level={3} size="heading" className="text-content-primary mb-3">Leave Group</Heading>
            {userRole === 'owner' && !isOnlyMember && (
              <div className="space-y-3">
                <p className="text-sm text-content-secondary">
                  You are the owner. Transfer ownership to another member before you can leave.
                </p>
                <Button
                  type="button"
                  variant="secondary"
                  size="default"
                  onClick={() => onOpenManageMembers?.()}
                  disabled={!onOpenManageMembers}
                >
                  Open Manage Members to transfer
                </Button>
              </div>
            )}
            {userRole === 'owner' && isOnlyMember && (
              <p className="text-sm text-content-secondary">
                You&apos;re the only member — use Delete Group below to remove the group entirely.
              </p>
            )}
            {userRole !== 'owner' && isOnlyMember && (
              <p className="text-sm text-content-secondary">
                You&apos;re the only member — use Delete Group below to remove the group entirely.
              </p>
            )}
            {userRole !== 'owner' && !isOnlyMember && (
              <>
                {!showLeaveConfirm ? (
                  <Button
                    type="button"
                    variant="danger"
                    size="default"
                    onClick={() => setShowLeaveConfirm(true)}
                  >
                    Leave Group
                  </Button>
                ) : (
                  <div className="space-y-3">
                    <p className="text-sm text-content-primary">
                      Leave <strong>{group?.name}</strong>? You will lose access to events, library, and member-only content.
                    </p>
                    {/* DECISION Phase 88.6-20 (R1 third arm / WCAG 4.1.3): the leave failure is
                        ANNOUNCED. The house `StatusRegion` at `politeness="polite"`, mounted
                        UNCONDITIONALLY with an empty message, and the Confirm control points at
                        it with `aria-describedby`.

                        THE MOUNT IS THE MECHANISM. This replaces `{leaveError && <p …>}` — a
                        bare conditional error paragraph, which is never announced at all. A
                        screen-reader user who confirmed Leave Group and hit a failure got a
                        section that stayed open and no reason, on the one path here that cannot
                        be undone. `{leaveError && <StatusRegion …>}` would be the SAME defect
                        wearing the primitive's name: the region and its text would enter the DOM
                        together, and screen readers announce CHANGES to a live region, not the
                        conditional mount of a new one (`StatusRegion.tsx`'s own contract).

                        REJECTED: keeping the inline `<p>` and merely feeding it
                        `getFetchErrorMessage(err)`. It drops the raw upstream read — this plan's
                        own criterion — while announcing nothing.
                        REJECTED: a `toast.error`. The section stays open on failure and this is
                        its only failure surface, so a toast leaves the person looking at an open
                        confirm with no reason in it.
                        REJECTED: hand-rolling an `aria-live` div. The primitive supplies `role`,
                        `aria-live` AND `aria-atomic` as one contract.

                        WRITTEN IDENTICALLY to plan 88.6-19's shipped arm for the same markup
                        shape in `ManageMembers.js`'s leave-confirm flow — same primitive, same
                        politeness, same empty-first mount, same `aria-describedby`. The two must
                        not diverge; one phase must not ship two standards for one shape.

                        SUPERSEDED IN PART by CORRECTED Phase 88.6.1-43 (Tailwind 4) below.
                        THE ONE DELIBERATE DIFFERENCE, and it is spacing, not mechanism. Plan 19's
                        site sits in a `Modal.Body` with no `space-y`, so it suppresses the empty
                        region's gap with a conditional `mt-4`. THIS site sits inside
                        `<div className="space-y-3">`, where `space-y` puts a 12px `margin-top` on
                        every child after the first — so an always-mounted empty region opens a
                        visible 12px hole in the confirm block whether it carries text or not.
                        `sr-only` while empty is what closes it: the node is NOT unmounted, it
                        stays in the accessibility tree, and React mutates the SAME DOM node's
                        text — which is the mutation the live region announces on. Visible the
                        moment it carries a message, exactly as the owner's visible-when-set
                        ruling requires. REJECTED: `empty:hidden` — `display: none` removes the
                        node from the accessibility tree in several screen readers and would
                        silently restore the very defect this arm fixes.

                        AMENDED Phase 88.6.1-43 (D-22): the sr-only-while-empty shape this marker
                        chose is now the house prop srOnlyWhenEmpty on StatusRegion (one idiom
                        across the app, AC-26), in place of the hand-written class ternary. Same
                        node, same politeness, same aria-describedby, and visible the moment it
                        carries a message.

                        AMENDED Phase 88.6.1-43 (D-42): the premise above (screen readers announce
                        changes to a live region, not the conditional mount of a new one) holds
                        for THIS polite region. It is not a rule for alerts: an inserted assertive
                        alert that arrives with its text IS announced (ARIA 1.2; research AT-4),
                        so the sentence must not be quoted as one.

                        CORRECTED Phase 88.6.1-43 (Tailwind 4): the spacing paragraph above
                        describes Tailwind 3. Under Tailwind 4.3.3 the stack's space-y-3 sets
                        margin-block-end on every child that is NOT the last, and no top margin
                        at all. The region is a middle child: while it is empty the prop takes it
                        out of flow (sr-only is absolutely positioned), so the idle block costs no
                        extra space; a shown message has the stack's 12px between it and the
                        buttons. The REJECTED empty:hidden sentence above still holds.

                        Re-conditioning the mount, or dropping the `aria-describedby`, is a
                        decision, not a cleanup. */}
                    <StatusRegion
                      id={leaveErrorId}
                      politeness="polite"
                      message={leaveError}
                      className="text-content-status-error"
                      srOnlyWhenEmpty
                    />
                    {/* DECISION Phase 88.6.1-43 (W016 rows 10-11, 18-19 / D-35, D-39): the pressed
                        control stays focusable. Chosen: aria-disabled plus a synchronous
                        first-line REF refusal on the control the user pressed (Save Changes with
                        saveInFlightRef, Confirm Leave below with leaveInFlightRef, each released
                        only in its handler's finally), and aria-disabled on the Delete Group
                        opener while its confirm is pending, so the confirm dialog's close
                        restore can land on it (W014 case 1); the opener's refusal of a second
                        open is useConfirmAction's own trigger guard. The leave Cancel beside
                        Confirm Leave KEEPS its native in-flight disabled: it is a sibling nobody
                        pressed (rule of POSITION, DECISION Phase 88.6-22 in FriendInvitePanel.js).
                        The two Manage Members routes keep native disabled too: a capability gate,
                        not in flight (rule of KIND).

                        Rejected: native disabled on the pressed control (it drops out of the
                        focus order mid-request and strands a keyboard user); a see-through
                        utility for the busy look (colour pairs only: the DR-C gated primary pair
                        for Save, D-39's owner-approved gated danger pair for Confirm Leave and
                        Delete Group); and a second latch on the opener (two refusals for one
                        gate). Disclosed visible delta: while working, Save shows the gated
                        primary pair and the two danger controls the gated danger pair, instead
                        of the old 50% wash. MATCHED PAIR: the leave confirm in ManageMembers.js
                        takes the same shape in plan 88.6.1-50. Changing this is a decision, not a
                        cleanup. */}
                    {/* DECISION Phase 89.6-25 (leave-row): GR (owner, 2026-11-22: 'A row stays a row
                        while everything in it fits whole. When it does not, items stack.'): Cancel and
                        Confirm Leave are a bb-cluster, so Confirm Leave moves under Cancel before
                        either label breaks, chosen OVER the plain row (at 320 with 200% text it ran
                        103px out of the dialog sideways, 48px at 375) and OVER F4's full-width stack (that is the dialog footer's pick;
                        this is an inline confirm inside the Body). Changing this is a decision, not a
                        cleanup. */}
                    <div className="bb-cluster gap-3">
                      <Button
                        type="button"
                        variant="secondary"
                        size="default"
                        disabled={leaving}
                        onClick={() => { setShowLeaveConfirm(false); setLeaveError(''); }}
                      >
                        Cancel
                      </Button>
                      {/* DECISION Phase 88.9-45 (rule 1): Confirm Leave and the Delete Group opener keep their
                          labels with the house spinner while busy (named "Confirm Leave, leaving" /
                          "Delete Group, deleting"), chosen OVER the retired Leaving / Deleting swap words. */}
                      <Button
                        type="button"
                        variant="danger"
                        size="default"
                        aria-disabled={leaving || undefined}
                        busy={leaving}
                        busySuffix=", leaving"
                        aria-describedby={leaveErrorId}
                        onClick={handleLeaveGroup}
                      >
                        Confirm Leave
                      </Button>
                    </div>
                  </div>
                )}
              </>
            )}
          </div>
        )}

        {/* Delete Group Section - Owner Only */}
        {userRole === 'owner' && (
          <div className="mb-6 pt-6 border-t border-status-error">
            {/* DECISION Phase 88.6-20 (§4.4 + P6): `text-red-600` -> `text-content-status-error`,
                the destructive INK token. It is not a token-hygiene tidy — it is a WCAG 1.4.3 fix.

                THE DETERMINATION, made by reading `globals.css` rather than assuming (the same
                ambiguity plan 88.6-17 resolved for `bg-purple-900`): `--color-red-600: #dc2626`
                IS declared in the repo's own `@theme` block (`globals.css:306`) — but it is
                Tailwind's default red-600 value re-declared, i.e. a raw palette STEP under
                either reading, not a semantic token. Crucially, a palette step does not follow
                the theme, and THAT is what breaks here.

                MEASURED with `src/lib/wcag.ts`, this heading's ink against the card it sits on:
                  `red-600` #dc2626            light 4.8294   DARK **2.8676**
                  `content-status-error`       light 8.3101   dark  7.2966
                `red-600` is a single fixed value, so the dark card gets the light-mode red:
                2.8676 is under 3:1 — below even the LARGE-text floor, on the heading of the
                destructive section. `content-status-error` is theme-keyed (#991b1b light,
                #fca5a5 dark) and clears 4.5:1 in both. Plan 88.6-17 KEPT its palette steps
                because they were a look call with no measured failure behind them; this one has
                one, so the same determination reaches the opposite action.

                AMENDED Phase 88.9-34 (owner pick O14a, 88.9-PICKS-B8B.json, 2026-11-07): the
                divider above now takes border-status-error (--color-status-error-border), chosen
                OVER the raw red palette step it shipped with (a light-only value that did not
                follow the theme); it is decorative, outside 1.4.11, and the owner ruled the look
                as part of O20c (every passive error surface on the status-error family). */}
            <Heading level={3} size="heading" className="text-content-status-error mb-3">Danger Zone</Heading>

            {/* Phase 88.2 / SPEC-REQ-5: three short beats — blast radius,
                recoverability, the better path — rather than one wall of text,
                because this reads on a 375px phone first.

                Only the NUMBERS are conditional on the impact fetch. The
                recoverability sentence and the emailed-offer clause render
                unconditionally: recovery_window_days arrives in the same response
                as the counts, so gating the whole block on the fetch would leave a
                degraded owner told neither that the delete is final nor that it is
                recoverable — the worst of both, at the moment of decision. */}
            <div className="space-y-2 mb-4 text-sm text-content-secondary">
              {deletionImpact ? (
                <p>
                  Deleting hides this group from everyone straight away. All{' '}
                  <strong className="text-content-primary">{deletionImpact.member_count}</strong> members lose
                  access to its <strong className="text-content-primary">{deletionImpact.event_count}</strong>{' '}
                  events, reviews and history — not just you.
                </p>
              ) : (
                <p>
                  Deleting hides this group from everyone straight away. Every member loses access to its
                  events, reviews and history — not just you.
                </p>
              )}
              {isSoleMemberDelete ? (
                <p>
                  You&apos;re the only member, so there is no one to email a recovery link to — deleting this
                  group is final. Everything is erased at the end of the{' '}
                  <strong className="text-content-primary">{recoveryDays}-day</strong> window.
                </p>
              ) : (
                <p>
                  Every other member is emailed a link to take over the group and bring it all back — they
                  have <strong className="text-content-primary">{recoveryDays} days</strong> before it is
                  erased. You won&apos;t get one of those emails, so if you change your mind, ask another
                  member to use theirs.
                </p>
              )}
              <p>
                If you just want to step away, transfer ownership instead — the group keeps running for
                everyone else.
              </p>
            </div>

            {/* SPEC-REQ-5: the better path gets its own affordance, before the
                destructive one. Same idiom as the Leave Group transfer button
                above; both go dark if a call site forgets the prop. */}
            <Button
              type="button"
              variant="secondary"
              size="default"
              className="w-full sm:w-auto mb-4"
              onClick={() => onOpenManageMembers?.()}
              disabled={!onOpenManageMembers}
            >
              Transfer ownership instead
            </Button>

            {/* One affordance, one gate. The typed confirmation and its Cancel
                now live in <ConfirmDialog> (see the DECISION marker above
                `deleteGate`); this button only opens it. */}
            {/* aria-disabled while pending, never native: see DECISION Phase 88.6.1-43 (W016 rows 10-11, 18-19 / D-35, D-39). */}
            <Button
              type="button"
              variant="danger"
              size="default"
              className="w-full sm:w-auto"
              onClick={() => deleteGate.trigger()}
              aria-disabled={deleteGate.pending || undefined}
              busy={deleteGate.pending}
              busySuffix=", deleting"
            >
              Delete Group
            </Button>
          </div>
        )}

        </Modal.Body>
        <Modal.Footer>
          <Modal.Action variant="secondary" onClick={onClose}>
            Cancel
          </Modal.Action>
          {/* aria-disabled while saving, never native: see DECISION Phase 88.6.1-43 (W016 rows 10-11, 18-19 / D-35, D-39).
              AMENDED Phase 88.9-24 (owner pick O16a, 88.9-PICKS-B9.json, 2026-11-07; save-feedback rule 1): the label no longer swaps while saving — busy keeps it, adds the house Spinner and the sr-only suffix (name "<label>, saving"), chosen OVER the shipped in-flight word swap (it replaced the whole name with a progress word and narrowed the button). The aria-disabled gate and this site's refusal latch are unchanged. */}
          <Modal.Action variant="primary" onClick={handleSave} aria-disabled={saving || undefined} busy={saving}>
            Save Changes
          </Modal.Action>
        </Modal.Footer>
      </Modal>

      {/* Siblings of the Modal, not children: the confirmation is its own dialog
          and must mount AFTER this one to stack above it. Mounted unconditionally
          rather than inside the Danger Zone's conditional — a live region that
          mounts with the gate announces nothing (`statusNode`'s contract in
          useConfirmAction). Silent on the `typed` tier today; still mounted so a
          retier stays a one-word edit. */}
      <ConfirmDialog {...deleteGate.dialogProps} blockerPanel={deleteImpactPanel} />
      {deleteGate.statusNode}
    </>
  );
}

