/**
 * WHAT THIS EXISTS TO CATCH
 * =========================
 * DECISION Phase 88.5 (adversarial code review 2026-09-01, owner ruling a): a status
 * tap in `RsvpSection` is STATUS-ONLY — `submitRsvp(eventId, status)`, no third
 * argument. The previous `note || null` forwarding silently WIPED a member's saved
 * note whenever the local `note` state was stale-empty (identity unresolved when the
 * RSVP fetch landed, or a failed fetch): `'' || null` became an explicit clear that
 * POST /rsvp honoured. With the key absent, the backend preserves the saved note.
 *
 * The pins below are the mechanical form of that ruling:
 *
 *  1. ARITY-2 STATUS TAP. A future "normalize the args" refactor re-adding a third
 *     argument re-opens the wipe — `mock.calls[0]` must have length 2, mirroring the
 *     same pin on the hero (`NextGameNightCard.test.tsx`, "NOTE-LESS, and pinned").
 *
 *  2. EXPLICIT-CLEAR SURVIVES. `handleSaveNote` is the SOLE note writer and still
 *     sends `note || null`, so clearing the textarea and pressing Save note must send
 *     an explicit `null` — the backend's clear semantics depend on the key being
 *     PRESENT there.
 */
import type * as React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, render, screen, cleanup, waitFor, fireEvent, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { SPINNER_MIN_MS } from '@/components/ui/useDelayedSpinner'; // R-C3b (88.9-56): the hold budget
import { BUSY_HELD_CLASSES, BUSY_SPINNER_CLASSES } from '@/components/ui/Button';

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { formatDateTime } from '@/lib/datetime';
import { expectFocusRing, expectRingGround } from '@/test-utils/focusRingAssert';

// The respondent list is not under test; a passthrough keeps the render light and
// avoids the popover's own context requirements. It renders the name with no class and records
// the props it is handed, so a test can read what RsvpSection forwards; the real component's own
// ring is pinned in its own test files. AMENDED Phase 89.6-38 (host-ground): it no longer imports
// the retired host-ground map (O-1 = B (2026-11-22) made the halo inert and plan 89.6-38 retired the host-ground key).
const cmnProps = vi.hoisted(() => ({ seen: [] as Array<Record<string, unknown>> }));
vi.mock('./ClickableMemberName', () => ({
  default: (props: { children?: React.ReactNode; username?: string }) => {
    cmnProps.seen.push(props as Record<string, unknown>);
    return <span>{props.children ?? props.username}</span>;
  },
}));

// `rsvpAPI` MUST be mocked: the component fires `getEventRsvps` on mount, and an
// unmocked `rsvpAPI` reaches the real `apiFetch` (a real jsdom fetch). The spread
// keeps every other export real.
vi.mock('@/lib/api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/api')>();
  return {
    ...actual,
    rsvpAPI: {
      ...actual.rsvpAPI,
      getEventRsvps: vi.fn(),
      submitRsvp: vi.fn(),
    },
  };
});

// Phase 88.6-57 (CR-301): the profile timezone, MUTABLE per test. `null` is exactly what the
// real `useTimezone()` returns with no provider mounted (`TimezoneProvider.js`'s context
// default), so every case that does not set it renders as it did before this mock existed.
const tzState = vi.hoisted(() => ({ timezone: null as string | null }));
vi.mock('./TimezoneProvider', () => ({
  useTimezone: () => ({ timezone: tzState.timezone, setTimezone: () => {} }),
}));

import { rsvpAPI } from '@/lib/api';
import RsvpSectionUntyped from './RsvpSection';
import { statusConfig } from './rsvpStatusConfig';

// RsvpSection is still `.js` (mid-TS-migration), so TS infers its props as `{}`.
// Typed here from the component's own JSDoc; delete this cast when the component
// converts.
const RsvpSection = RsvpSectionUntyped as unknown as React.ComponentType<{
  eventId: string;
  self?: { id: string };
  eventDate?: string;
  onRsvpChange?: (status: string) => void;
}>;

type Mock = ReturnType<typeof vi.fn>;
const getEventRsvps = rsvpAPI.getEventRsvps as unknown as Mock;
const submitRsvp = rsvpAPI.submitRsvp as unknown as Mock;

const SELF_UUID = '11111111-1111-4111-8111-111111111111';
const EVENT_ID = 'evt-rsvp-args';
// Far future so `isPastEvent` is false and the buttons render.
const EVENT_DATE = '2099-01-01T00:00:00Z';

const withOwnRsvp = (status: string, note: string | null) => ({
  rsvps: [
    {
      id: 'rsvp-own',
      event_id: EVENT_ID,
      user_id: SELF_UUID,
      status,
      note,
      User: { id: SELF_UUID, username: 'me' },
    },
  ],
  summary: { yes: 1, maybe: 0, no: 0 },
});

const renderSection = () =>
  render(
    <RsvpSection
      eventId={EVENT_ID}
      self={{ id: SELF_UUID }}
      eventDate={EVENT_DATE}
      onRsvpChange={vi.fn()}
    />
  );

beforeEach(() => {
  getEventRsvps.mockResolvedValue(withOwnRsvp('yes', 'running late, start without me'));
  submitRsvp.mockImplementation((_id: string, status: string) =>
    Promise.resolve({ id: 'rsvp-own', status, note: 'running late, start without me' })
  );
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  tzState.timezone = null;
});

describe('RsvpSection status tap is status-only (owner ruling a, 2026-09-01)', () => {
  it('sends exactly (eventId, status) on a status tap — no note argument, ever', async () => {
    const user = userEvent.setup();
    renderSection();

    const noButton = await screen.findByRole('button', {
      name: statusConfig.no.buttonText,
    });
    await user.click(noButton);

    await waitFor(() => expect(submitRsvp).toHaveBeenCalledTimes(1));
    expect(submitRsvp).toHaveBeenCalledWith(EVENT_ID, 'no');
    // ARITY-2, pinned: a third `note` argument would re-open the wipe the backend's
    // key-presence fix closed. Mirrors the hero's pin.
    expect(submitRsvp.mock.calls[0]).toHaveLength(2);
  });

  it('a typed-but-unsaved draft SURVIVES a status tap — not saved, but never erased', async () => {
    const user = userEvent.setup();
    // Stateful mocks mirroring the real backend: a submit updates the status the
    // subsequent refetch reports (otherwise the refetch would reset selectedStatus
    // to the fixture's original and the Save-note assertion below tests nothing).
    let serverStatus = 'yes';
    submitRsvp.mockImplementation((_id: string, status: string) => {
      serverStatus = status;
      return Promise.resolve({
        id: 'rsvp-own',
        status,
        note: 'running late, start without me',
      });
    });
    getEventRsvps.mockImplementation(() =>
      Promise.resolve(withOwnRsvp(serverStatus, 'running late, start without me'))
    );
    renderSection();

    const textarea = await screen.findByPlaceholderText('Add a note (optional)');
    await waitFor(() =>
      expect(textarea).toHaveValue('running late, start without me')
    );

    // Type a new draft over the saved note, then change status WITHOUT saving.
    await user.clear(textarea);
    await user.type(textarea, 'actually bringing snacks');
    await user.click(
      screen.getByRole('button', { name: statusConfig.no.buttonText })
    );
    await waitFor(() => expect(submitRsvp).toHaveBeenCalledTimes(1));

    // The round-2 HIGH: the response echo and the post-tap refetch both used to
    // repaint the box with the server's OLD note. The draft must still be here.
    await waitFor(() => expect(getEventRsvps).toHaveBeenCalledTimes(2));
    expect(textarea).toHaveValue('actually bringing snacks');

    // And Save note then persists exactly that draft (DR0's carried requirement).
    await user.click(screen.getByRole('button', { name: 'Save note' }));
    await waitFor(() => expect(submitRsvp).toHaveBeenCalledTimes(2));
    expect(submitRsvp).toHaveBeenNthCalledWith(2, EVENT_ID, 'no', 'actually bringing snacks');
  });

  it('an event switch on the SAME instance re-syncs the new event note despite a stale draft', async () => {
    // The remedy-skeptic objection, pinned: gameDetail keys this component by refresh
    // counter, not event id, so ?event_id=A -> B re-renders the SAME instance. A
    // draft typed under A must not block B's saved note from hydrating.
    const user = userEvent.setup();
    getEventRsvps.mockImplementation((id: string) =>
      Promise.resolve(
        id === 'evt-B'
          ? withOwnRsvp('yes', 'note for event B')
          : withOwnRsvp('yes', 'running late, start without me')
      )
    );

    const { rerender } = render(
      <RsvpSection eventId={EVENT_ID} self={{ id: SELF_UUID }} eventDate={EVENT_DATE} />
    );
    const textarea = await screen.findByPlaceholderText('Add a note (optional)');
    await waitFor(() =>
      expect(textarea).toHaveValue('running late, start without me')
    );
    await user.clear(textarea);
    await user.type(textarea, 'unsaved draft for A');

    rerender(
      <RsvpSection eventId="evt-B" self={{ id: SELF_UUID }} eventDate={EVENT_DATE} />
    );
    await waitFor(() => expect(textarea).toHaveValue('note for event B'));
  });

  it('Save note still sends an explicit null when the textarea is cleared', async () => {
    const user = userEvent.setup();
    renderSection();

    // The saved note is hydrated into the textarea once the own RSVP resolves.
    const textarea = await screen.findByPlaceholderText('Add a note (optional)');
    await waitFor(() =>
      expect(textarea).toHaveValue('running late, start without me')
    );

    await user.clear(textarea);
    await user.click(screen.getByRole('button', { name: 'Save note' }));

    await waitFor(() => expect(submitRsvp).toHaveBeenCalledTimes(1));
    // Explicit clear: the key must be PRESENT with null — this is the one path
    // allowed (and required) to write the note.
    expect(submitRsvp).toHaveBeenCalledWith(EVENT_ID, 'yes', null);
  });
});

// ---------------------------------------------------------------------------------------
// Phase 88.6-29 — W43 / W44.
//
// WHAT THIS EXISTS TO CATCH
// -------------------------
//  3. AN UNLABELLED NOTE FIELD. A placeholder is not a persistent accessible name: it
//     disappears the moment the user types, and not every AT exposes it as a name at all.
//
//  4. A SILENTLY TRUNCATING NOTE FIELD. The 501st keystroke was discarded by a JS gate with
//     no attribute-level limit, so the limit was invisible to AT and the counter simply froze.
//
//  5. AN UNNAMED TRIO. Three buttons reading "Going / Maybe / Can't" with no group role and no
//     label naming the event — on a page that renders one of these per upcoming event.
//     PRESENCE of an aria-label does not catch this: the bug satisfies "a label exists". The
//     CONTENT is asserted, in both the present-date and the absent-date arm.
//
//  6. FOCUS DROPPED TO <body> MID-SUBMIT. The pressed button was natively `disabled` while its
//     own request was in flight, which removes it from the focus order.
//
//  7. AN IN-FLIGHT BUTTON WITH NO ACCESSIBLE NAME AT ALL. The spinner REPLACED the button's
//     whole content, so the control the user just activated announced as nothing for the round
//     trip. The natural wrong fix — an `aria-label` on the spinner — leaves the button named
//     "loading"; the pin below is on the BUTTON's own name.
//
//  8. A TRIO UNDER THE 44px FLOOR. `text-sm` + `py-2` computes to about 36px. This is the
//     SOURCE half only: jsdom performs no layout, so the rendered box is measured by the phone
//     lane arm in `e2e/touch-targets.spec.ts`. Neither substitutes for the other.
//
//  9. A CONDITIONALLY MOUNTED FAILURE. CORRECTED Phase 88.6.1-38 (D-42): a conditional mount is
//     unreliable for a POLITE / status region, whose changes are announced and whose mount is
//     not; an inserted role="alert" that arrives with its text IS announced. The failure region
//     is still pinned ALWAYS MOUNTED, for two other reasons: node identity (the text lands in the
//     node that was already there), and the clear-at-start that makes an identical repeated
//     failure re-announce. The paragraph it replaced was silent because it had no live role at
//     all. PRESENCE-IN-THE-INITIAL-RENDER is asserted SEPARATELY from the text landing in it —
//     one combined assertion cannot tell the two implementations apart.
//
// 10. A SILENT SUCCESS, AND ONLY-THE-FIRST-SUCCESS. Same pair the hero's W45(a) arms pin
//     (`NextGameNightCard.test.tsx`): node identity across two consecutive saves, plus the
//     in-flight-empty window that proves the clear happened at the START of the handler.
const NOTE_SAVED_COPY = 'Note saved';

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

const statusButton = (status: 'yes' | 'maybe' | 'no') =>
  screen.getByRole('button', { name: statusConfig[status].buttonText });

// The test address of the E11 limit region (plan 88.6.1-38). A single-element status-role query
// cannot address one of THREE polite regions, so the limit region carries a test id and the
// visible note-save region is "the one status region that is not it".
const NOTE_LIMIT_TESTID = 'rsvp-note-limit-status';

// The polite OUTCOME region (the "Note saved" line), excluding the E11 limit region. Asserts that
// exactly one such region exists, so a duplicate cannot slip past a single-element query.
const outcomeStatus = () => {
  const regions = screen
    .getAllByRole('status')
    .filter((el) => el.getAttribute('data-testid') !== NOTE_LIMIT_TESTID);
  expect(regions).toHaveLength(1);
  return regions[0];
};

describe('RsvpSection W43 — the note field has a real name and a UA-enforced limit', () => {
  it('the textarea carries an id, a name and an ASSOCIATED label', async () => {
    renderSection();
    const textarea = (await screen.findByLabelText(
      'Add a note (optional)'
    )) as HTMLTextAreaElement;

    expect(textarea.tagName).toBe('TEXTAREA');
    expect(textarea.id).not.toBe('');
    expect(textarea.getAttribute('name')).not.toBeNull();
    // The association is a real label[for], not an aria-label: `findByLabelText` above matches
    // either, so the element is checked directly.
    const label = document.querySelector(`label[for="${CSS.escape(textarea.id)}"]`);
    expect(label).not.toBeNull();
    expect(textarea.getAttribute('aria-label')).toBeNull();
  });

  it('the limit is an ATTRIBUTE and the counter is reachable from the field', async () => {
    renderSection();
    const textarea = (await screen.findByLabelText(
      'Add a note (optional)'
    )) as HTMLTextAreaElement;

    expect(textarea.maxLength).toBe(500);
    const describedBy = textarea.getAttribute('aria-describedby');
    expect(describedBy).not.toBeNull();
    const counter = document.getElementById(describedBy as string);
    expect(counter).not.toBeNull();
    expect(counter?.textContent).toMatch(/\/500$/);
  });

  it('ids are PER INSTANCE — two RsvpSections on one page do not collide', async () => {
    render(
      <>
        <RsvpSection eventId={EVENT_ID} self={{ id: SELF_UUID }} eventDate={EVENT_DATE} />
        <RsvpSection eventId="evt-B" self={{ id: SELF_UUID }} eventDate={EVENT_DATE} />
      </>
    );
    const boxes = await screen.findAllByLabelText('Add a note (optional)');
    expect(boxes).toHaveLength(2);
    expect((boxes[0] as HTMLTextAreaElement).id).not.toBe((boxes[1] as HTMLTextAreaElement).id);
  });
});

describe('RsvpSection W44 — the status trio is a named group that keeps focus and its own name', () => {
  it('exposes role=group with a label naming the EVENT — content asserted, not presence', async () => {
    renderSection();
    await screen.findByRole('button', { name: statusConfig.no.buttonText });

    const when = formatDateTime(EVENT_DATE);
    // Guard the fixture itself: an empty `when` would make the assertion below vacuous.
    expect(when).not.toBe('');
    const group = screen.getByRole('group');
    expect(group).toHaveAttribute('aria-label', `RSVP for ${when}`);
  });

  // Phase 88.6-57 (CR-301, 88.6-REVIEW.md): the page shows every event time in the PROFILE
  // zone (`useTimezone()`), so the group's name must speak the same zone — the port from
  // `NextGameNightCard` dropped it and the label spoke the BROWSER zone. UTC+14 is a zone no
  // CI or dev machine runs in, so the two renderings below cannot coincide by accident.
  it('speaks the event time in the PROFILE timezone, not the browser zone (CR-301)', async () => {
    tzState.timezone = 'Pacific/Kiritimati';
    renderSection();
    await screen.findByRole('button', { name: statusConfig.no.buttonText });

    const profileWhen = formatDateTime(EVENT_DATE, 'Pacific/Kiritimati');
    const browserWhen = formatDateTime(EVENT_DATE);
    // Guard the fixture: identical renderings would make both assertions vacuous.
    expect(profileWhen).not.toBe(browserWhen);
    const name = screen.getByRole('group').getAttribute('aria-label');
    expect(name).toBe(`RSVP for ${profileWhen}`);
    expect(name).not.toBe(`RSVP for ${browserWhen}`);
  });

  it('falls back to a generic phrase when eventDate is absent — never undefined, Invalid Date or the id', async () => {
    render(<RsvpSection eventId={EVENT_ID} self={{ id: SELF_UUID }} />);
    await screen.findByRole('button', { name: statusConfig.no.buttonText });

    const name = screen.getByRole('group').getAttribute('aria-label') as string;
    expect(name).toBe('RSVP for this event');
    expect(name).not.toMatch(/undefined/i);
    expect(name).not.toMatch(/invalid date/i);
    expect(name).not.toContain(EVENT_ID);
  });

  it('aria-pressed reflects the selected status', async () => {
    renderSection();
    await waitFor(() =>
      expect(statusButton('yes')).toHaveAttribute('aria-pressed', 'true')
    );
    expect(statusButton('maybe')).toHaveAttribute('aria-pressed', 'false');
    expect(statusButton('no')).toHaveAttribute('aria-pressed', 'false');
  });

  it('the PRESSED button keeps focus and the OTHER two go natively disabled', async () => {
    const user = userEvent.setup();
    const write = deferred<unknown>();
    submitRsvp.mockReturnValue(write.promise);
    renderSection();

    const no = await screen.findByRole('button', { name: statusConfig.no.buttonText });
    await user.click(no);

    // In flight: the tapped control is still IN the focus order and still focused.
    expect(no).toHaveAttribute('aria-disabled', 'true');
    expect(no).not.toBeDisabled();
    expect(document.activeElement).toBe(no);
    // Nobody is standing on the other two, so they lose interactivity outright.
    expect(statusButton('yes')).toBeDisabled();
    expect(statusButton('maybe')).toBeDisabled();

    await act(async () => {
      write.resolve({ id: 'rsvp-own', status: 'no', note: null });
      await write.promise;
    });
  });

  it("the IN-FLIGHT button's OWN accessible name is `<status text>, saving`", async () => {
    const user = userEvent.setup();
    const write = deferred<unknown>();
    submitRsvp.mockReturnValue(write.promise);
    renderSection();

    const no = await screen.findByRole('button', { name: statusConfig.no.buttonText });
    await user.click(no);

    // The NAME is on the button. An aria-label on the spinner satisfies "the spinner has a
    // name" and leaves this query finding nothing.
    expect(
      screen.getByRole('button', { name: `${statusConfig.no.buttonText}, saving` })
    ).toBe(no);

    await act(async () => {
      write.resolve({ id: 'rsvp-own', status: 'no', note: null });
      await write.promise;
    });
  });

  // rule 1 + R-C3b (88.9-56): the in-flight trio keeps its status word; the delayed spinner joins it
  // after the appear delay, and because the trio stays mounted the spinner finishes its hold.
  it("rule 1 + R-C3b (88.9): an in-flight RSVP button keeps its visible status word, shows the delayed spinner beside it, is still named '<status text>, saving', and holds the spinner after the write lands", async () => {
    const visibleText = (el: HTMLElement): string | null => {
      const clone = el.cloneNode(true) as HTMLElement;
      clone.querySelectorAll('.sr-only').forEach((node) => node.remove());
      return clone.textContent;
    };
    const user = userEvent.setup();
    const write = deferred<unknown>();
    submitRsvp.mockReturnValue(write.promise);
    renderSection();

    const no = await screen.findByRole('button', { name: statusConfig.no.buttonText });
    await user.click(no);
    expect(visibleText(no)).toBe(statusConfig.no.buttonText);
    expect(no).toHaveAccessibleName(statusConfig.no.buttonText + ', saving');
    expect(no).toHaveAttribute('aria-disabled', 'true');
    expect(no.querySelectorAll('[data-slot="spinner"]')).toHaveLength(0);
    await waitFor(() => expect(no.querySelectorAll('[data-slot="spinner"]')).toHaveLength(1));
    expect(visibleText(no)).toBe(statusConfig.no.buttonText);

    await act(async () => {
      write.resolve({ id: 'rsvp-own', status: 'no', note: null });
      await write.promise;
    });
    // The hold: the write has landed and the button is live again, the spinner is still there.
    expect(no.querySelectorAll('[data-slot="spinner"]')).toHaveLength(1);
    expect(no).not.toHaveAttribute('aria-disabled');
    await waitFor(() => expect(no.querySelectorAll('[data-slot="spinner"]')).toHaveLength(0), {
      timeout: SPINNER_MIN_MS + 1500,
    });
  });

  it('the 44px floor is on the button class list (SOURCE half — the phone lane measures the box)', async () => {
    renderSection();
    await screen.findByRole('button', { name: statusConfig.no.buttonText });

    for (const status of ['yes', 'maybe', 'no'] as const) {
      const button = statusButton(status);
      expect(button.className).toMatch(/(^|\s)min-h-11(\s|$)/);
      // The floor REPLACES the vertical padding; restoring the pairing is the recorded
      // prohibition (`NextGameNightCard.tsx:502-506`).
      expect(button.className).not.toMatch(/(^|\s)(py-|p-)\d/);
      // The trio stays a BARE button: no `.btn`, and its three survivals are intact.
      expect(button.className).not.toMatch(/(^|\s)btn(\s|-|$)/);
      expect(button.className).toContain('first:rounded-l-[inherit]');
      expect(button.className).toContain('last:rounded-r-[inherit]');
    }
    expect(statusButton('maybe').className).toMatch(/border-l\b/);
    expect(statusButton('yes').className).toMatch(/border-2/);
  });
});

describe('RsvpSection W44 — the Save-note button takes the same split', () => {
  it('uses aria-disabled (never native disabled) and its busy string ADDS to the name', async () => {
    const user = userEvent.setup();
    renderSection();
    const save = await screen.findByRole('button', { name: 'Save note' });

    const write = deferred<unknown>();
    submitRsvp.mockReturnValue(write.promise);
    await user.click(save);

    expect(save).toHaveAttribute('aria-disabled', 'true');
    expect(save).not.toBeDisabled();
    expect(document.activeElement).toBe(save);
    // ADDITIVE, not a replacement: a bare "Saving..." swap would make this query fail and
    // `getByRole('button', { name: 'Saving...' })` succeed instead.
    expect(screen.getByRole('button', { name: 'Save note, saving' })).toBe(save);

    await act(async () => {
      write.resolve({ id: 'rsvp-own', status: 'yes', note: null });
      await write.promise;
    });
  });
});

describe('RsvpSection W44/P3 — the outcome regions', () => {
  it('the FAILURE region is present in the INITIAL render, before any failure', async () => {
    renderSection();
    await screen.findByRole('button', { name: statusConfig.no.buttonText });

    // Presence, asserted on its own. A conditionally-mounted <p> passes the content assertion
    // below and fails this one.
    const failure = screen.getByRole('alert');
    expect(failure).toBeInTheDocument();
    expect(failure.textContent?.trim()).toBe('');
  });

  it('the failure TEXT lands in that same already-mounted region', async () => {
    const user = userEvent.setup();
    renderSection();
    const no = await screen.findByRole('button', { name: statusConfig.no.buttonText });

    const failure = screen.getByRole('alert');
    submitRsvp.mockRejectedValue(new Error('network down'));
    await user.click(no);

    await waitFor(() =>
      expect(failure.textContent).toContain('Could not save your response')
    );
    // The SAME node — never remounted.
    expect(screen.getByRole('alert')).toBe(failure);
  });

  it('announces EVERY note save, proven by NODE IDENTITY across two consecutive saves', async () => {
    const user = userEvent.setup();
    renderSection();
    await screen.findByRole('button', { name: 'Save note' });

    // Captured ONCE and never re-queried: re-querying would pass against a region that is
    // unmounted and remounted per announcement, which is the defect being pinned.
    const region = outcomeStatus();
    expect(region.textContent?.trim()).toBe('');

    await user.click(screen.getByRole('button', { name: 'Save note' }));
    await waitFor(() => expect(region.textContent?.trim()).toBe(NOTE_SAVED_COPY));
    expect(outcomeStatus()).toBe(region);
    // E2a (88.9-35): the note regions are heard-only; the visible half is the counter-row span
    expect(region).toHaveClass('sr-only');

    // SECOND save, deferred so the in-flight window is observable: the region must be EMPTY
    // while the second request is still in flight, which is what proves the clear happened at
    // the START of the handler rather than only alongside the set.
    const write = deferred<unknown>();
    submitRsvp.mockReturnValue(write.promise);
    await user.click(screen.getByRole('button', { name: 'Save note' }));
    expect(region.textContent?.trim()).toBe('');

    // D-22 (plan 88.6.1-38): the empty in-flight window is visually hidden...
    expect(region).toHaveClass('sr-only');

    await act(async () => {
      write.resolve({ id: 'rsvp-own', status: 'yes', note: null });
      await write.promise;
    });

    await waitFor(() => expect(region.textContent?.trim()).toBe(NOTE_SAVED_COPY));
    expect(outcomeStatus()).toBe(region);
    // E2a (88.9-35): the note regions are heard-only; the visible half is the counter-row span
    expect(region).toHaveClass('sr-only');
  });

  it('success and failure CLEAR EACH OTHER — the two regions cannot contradict', async () => {
    const user = userEvent.setup();
    renderSection();
    await screen.findByRole('button', { name: 'Save note' });

    const success = outcomeStatus();
    const failure = screen.getByRole('alert');

    // POSITIVE settle signal first: a success actually lands before the absence is asserted.
    await user.click(screen.getByRole('button', { name: 'Save note' }));
    await waitFor(() => expect(success.textContent?.trim()).toBe(NOTE_SAVED_COPY));

    submitRsvp.mockRejectedValue(new Error('network down'));
    await user.click(screen.getByRole('button', { name: 'Save note' }));
    await waitFor(() => expect(failure.textContent?.trim()).not.toBe(''));
    expect(success.textContent?.trim()).toBe('');
    // E2a (88.9-35): the note regions are heard-only; the visible half is the counter-row span
    expect(success).toHaveClass('sr-only');
    expect(failure).toHaveClass('sr-only');

    submitRsvp.mockResolvedValue({ id: 'rsvp-own', status: 'yes', note: null });
    await user.click(screen.getByRole('button', { name: 'Save note' }));
    await waitFor(() => expect(success.textContent?.trim()).toBe(NOTE_SAVED_COPY));
    expect(failure.textContent?.trim()).toBe('');
    // E2a (88.9-35): the note regions are heard-only; the visible half is the counter-row span
    expect(failure).toHaveClass('sr-only');
    expect(success).toHaveClass('sr-only');
  });
});

// ---------------------------------------------------------------------------------------
// Phase 88.6.1-38 — D-22 / W029.
//
// 14. A VISIBLE OUTCOME FLUSH ON THE COUNT BANNER (W029, WR-301). The two outcome regions sat in
//     a display-contents wrapper whose comment reasoned from Tailwind v3's adjacent-sibling
//     selector. Under v4.3.3 the stack rule sets margin-block-end on every child but the last,
//     so a visible "Could not save..." or "Note saved" line got 16px above and 0px below. The
//     fix makes both regions DIRECT children of the stack on the D-22 prop (srOnlyWhenEmpty)
//     with no margin utility. jsdom performs no layout, so these pins are the STRUCTURE half;
//     the 375px geometry is e2e/rsvp-section-outcome-spacing.spec.ts in the phone project.
const MARGIN_UTILITY = /(^|\s)m[tbylrx]?-\d/;

describe('RsvpSection D-22 / W029 — the outcome regions sit directly in the spaced stack', () => {
  it('both regions are direct children of the stack, no contents wrapper, and neither is its last child', async () => {
    renderSection();
    const group = await screen.findByRole('group', { name: /^RSVP for / });

    const stack = group.parentElement as HTMLElement;
    const failure = screen.getByRole('alert');
    const success = outcomeStatus();
    expect(failure.parentElement).toBe(stack);
    expect(success.parentElement).toBe(stack);
    expect(stack.querySelector('.contents')).toBeNull();
    // The stack rule gives every child BUT the last its 16px bottom margin; a region as the last
    // child would hand the visible last child that margin instead.
    const last = stack.lastElementChild as HTMLElement;
    expect(last.getAttribute('role')).not.toBe('status');
    expect(last.getAttribute('role')).not.toBe('alert');
  });

  it('idle: both regions are empty, visually hidden, and carry no margin utility', async () => {
    renderSection();
    // POSITIVE settle signal first (the loaded trio), then the empty-state assertions.
    await screen.findByRole('button', { name: statusConfig.no.buttonText });

    const failure = screen.getByRole('alert');
    const success = outcomeStatus();
    for (const region of [failure, success]) {
      expect(region.textContent).toBe('');
      expect(region).toHaveClass('sr-only');
      expect(region.className).not.toMatch(MARGIN_UTILITY);
    }
  });

  it('failure arm: the failure line lands visible in the SAME node, with no margin utility', async () => {
    const user = userEvent.setup();
    renderSection();
    const no = await screen.findByRole('button', { name: statusConfig.no.buttonText });

    const failure = screen.getByRole('alert');
    const success = outcomeStatus();
    submitRsvp.mockRejectedValue(new Error('network down'));
    await user.click(no);

    await waitFor(() =>
      expect(failure.textContent).toBe('Could not save your response. Please try again.')
    );
    expect(screen.getByRole('alert')).toBe(failure);
    expect(failure).not.toHaveClass('sr-only');
    expect(failure.className).not.toMatch(MARGIN_UTILITY);
    expect(success.textContent).toBe('');
    expect(success).toHaveClass('sr-only');
  });
});

// ---------------------------------------------------------------------------------------
// Phase 88.6.1-38 — AC-25, copy row E11.
//
// 15. A SILENT CAP. At 500 characters the note field stops taking input and a screen-reader user
//     heard nothing. An always-mounted, always-sr-only polite region now announces copy row E11
//     when the user's OWN typing reaches 500: silent at 499, cleared below 500, re-announced on a
//     re-reach (same node), never set from hydrated data, cleared on an event switch and by every
//     hydration of the note (a save the server stored trimmed must not leave a stale E11 under
//     the cap). A note that LOADS at the cap is told on entry by the counter, the field's
//     accessible description since Phase 88.6-29 (W43); cases 7 and 8 pin that tie by its
//     COMPUTED description.
//
// Copy row E11 (88.6.1-COPY-TABLE.html), shipped with the straight apostrophe U+0027 (D-32 R8).
const NOTE_LIMIT_COPY = "You've reached the 500-character limit.";

const limitRegion = () => screen.getByTestId(NOTE_LIMIT_TESTID);

const noteBox = async () =>
  (await screen.findByLabelText('Add a note (optional)')) as HTMLTextAreaElement;

// Records only TEXT mutations (childList or characterData) under `el`.
function watchText(el: HTMLElement) {
  const seen: MutationRecord[] = [];
  const observer = new MutationObserver((records) => {
    seen.push(...records);
  });
  observer.observe(el, { childList: true, characterData: true, subtree: true });
  return {
    count: () => {
      seen.push(...observer.takeRecords());
      return seen.filter((r) => r.type === 'childList' || r.type === 'characterData').length;
    },
    reset: () => {
      observer.takeRecords();
      seen.length = 0;
    },
    stop: () => observer.disconnect(),
  };
}

// Brings the box to 500 by the user's own typing: 499 set in one change, then one keystroke.
async function reachCap(user: ReturnType<typeof userEvent.setup>, box: HTMLTextAreaElement, last = 'b') {
  fireEvent.change(box, { target: { value: 'a'.repeat(499) } });
  await user.type(box, last);
  expect(box.value).toHaveLength(500);
}

describe('RsvpSection AC-25 — the note announces its 500-character limit (E11)', () => {
  it('R8 empty: all three regions are present and empty in the first post-load render; one assertive region', async () => {
    renderSection();
    await screen.findByRole('button', { name: 'Save note' });

    const limit = limitRegion();
    expect(limit).toHaveAttribute('role', 'status');
    expect(limit).toHaveAttribute('aria-live', 'polite');
    expect(limit).toHaveClass('sr-only');
    expect(limit.textContent).toBe('');
    expect(outcomeStatus().textContent).toBe('');
    // R8 adjacency: the card has exactly ONE assertive region, the failure region.
    expect(screen.getAllByRole('alert')).toHaveLength(1);
    expect(screen.getByRole('alert').textContent).toBe('');
    // None is nested in another.
    expect(limit.closest('[role="alert"]')).toBeNull();
    expect(outcomeStatus().contains(limit)).toBe(false);
  });

  it('R8 boundary: empty at 499; the E11 string at 500, on the SAME node, straight apostrophe', async () => {
    const user = userEvent.setup();
    renderSection();
    const box = await noteBox();
    const limit = limitRegion();

    fireEvent.change(box, { target: { value: 'a'.repeat(499) } });
    expect(box.value).toHaveLength(499);
    expect(limit.textContent).toBe('');

    await user.type(box, 'b');
    expect(box.value).toHaveLength(500);
    expect(limit.textContent).toBe(NOTE_LIMIT_COPY);
    expect(limitRegion()).toBe(limit);
    expect(limit.textContent).not.toContain('’');
    // Heard-only: it never becomes visible.
    expect(limit).toHaveClass('sr-only');
  });

  it('R8 idempotency (held out): a re-reach re-announces on the same node; a keystroke at the cap does not', async () => {
    const user = userEvent.setup();
    renderSection();
    const box = await noteBox();
    const limit = limitRegion();
    await reachCap(user, box);
    expect(limit.textContent).toBe(NOTE_LIMIT_COPY);

    const watch = watchText(limit);
    await user.type(box, '{Backspace}');
    expect(box.value).toHaveLength(499);
    expect(limit.textContent).toBe('');

    watch.reset();
    await user.type(box, 'c');
    expect(box.value).toHaveLength(500);
    expect(limit.textContent).toBe(NOTE_LIMIT_COPY);
    expect(watch.count()).toBeGreaterThanOrEqual(1);
    expect(limitRegion()).toBe(limit);

    // A further keystroke at the cap: the UA (or the <= 500 gate) drops it, and nothing new is
    // announced, because the user was told when they reached it.
    watch.reset();
    await user.type(box, 'd');
    expect(box.value).toHaveLength(500);
    expect(watch.count()).toBe(0);
    expect(limit.textContent).toBe(NOTE_LIMIT_COPY);
    watch.stop();
  });

  it('hydration: a saved 500-character note announces nothing on load, nor on a keystroke at the cap', async () => {
    const user = userEvent.setup();
    getEventRsvps.mockResolvedValue(withOwnRsvp('yes', 'a'.repeat(500)));
    renderSection();
    const box = await noteBox();
    // POSITIVE signal first: the saved note has hydrated the box.
    await waitFor(() => expect(box.value).toHaveLength(500));
    const limit = limitRegion();
    expect(limit.textContent).toBe('');

    await user.type(box, 'x');
    expect(box.value).toHaveLength(500);
    expect(limit.textContent).toBe('');
  });

  it('event switch: a limit reached on the previous event is cleared by the effect while the new fetch is pending', async () => {
    const user = userEvent.setup();
    const { rerender } = renderSection();
    const box = await noteBox();
    const limit = limitRegion();
    await reachCap(user, box);
    expect(limit.textContent).toBe(NOTE_LIMIT_COPY);

    const pending = deferred<ReturnType<typeof withOwnRsvp>>();
    getEventRsvps.mockImplementation((id: string) =>
      id === 'evt-switch'
        ? pending.promise
        : Promise.resolve(withOwnRsvp('yes', 'running late, start without me'))
    );
    rerender(
      <RsvpSection
        eventId="evt-switch"
        self={{ id: SELF_UUID }}
        eventDate={EVENT_DATE}
        onRsvpChange={vi.fn()}
      />
    );
    // POSITIVE signal: the new event's fetch was issued. It is still pending, so only the
    // event-switch effect can have cleared the region here.
    await waitFor(() => expect(getEventRsvps).toHaveBeenCalledWith('evt-switch'));
    expect(limit.textContent).toBe('');
    expect(limitRegion()).toBe(limit);

    await act(async () => {
      pending.resolve(withOwnRsvp('yes', 'the other event note'));
      await pending.promise;
    });
    await waitFor(() => expect(box.value).toBe('the other event note'));
    expect(limit.textContent).toBe('');
  });

  it('not conflated: Save note leaves E11 standing in flight; after the save the rehydrate clears it on the same node', async () => {
    const user = userEvent.setup();
    renderSection();
    const box = await noteBox();
    const limit = limitRegion();
    await reachCap(user, box);
    const typed = box.value;
    expect(limit.textContent).toBe(NOTE_LIMIT_COPY);

    const write = deferred<unknown>();
    submitRsvp.mockReturnValueOnce(write.promise);
    // The post-save fetch returns the saved 500-character note (the suite default is a persistent
    // mock and would rehydrate the 30-character fixture note instead).
    getEventRsvps.mockResolvedValueOnce(withOwnRsvp('yes', typed));
    await user.click(screen.getByRole('button', { name: 'Save note' }));

    // In flight: Save note's clear-at-start does not touch the limit region.
    expect(limit.textContent).toBe(NOTE_LIMIT_COPY);

    await act(async () => {
      write.resolve({ id: 'rsvp-own', status: 'yes', note: typed });
      await write.promise;
    });
    // POSITIVE signal first: the save landed.
    await waitFor(() => expect(outcomeStatus().textContent).toBe(NOTE_SAVED_COPY));
    expect(screen.getByRole('alert').textContent).toBe('');
    expect(limit.textContent).toBe('');
    expect(limitRegion()).toBe(limit);
  });

  // Owner principle 2026-10-05 (what a sighted person can tell, a screen-reader user is told):
  // confirm-only pin of the Phase 88.6-29 (W43) tie — the counter is the field's description.
  it('case 7: a note that LOADS at the cap is told on entry — the computed description is 500/500, and the counter is not live', async () => {
    const user = userEvent.setup();
    getEventRsvps.mockResolvedValue(withOwnRsvp('yes', 'a'.repeat(500)));
    renderSection();
    const box = await noteBox();
    await waitFor(() => expect(box.value).toHaveLength(500));

    expect(box).toHaveAccessibleDescription('500/500');
    const counter = document.getElementById(box.getAttribute('aria-describedby') ?? '');
    expect(counter).not.toBeNull();
    expect(counter?.getAttribute('role')).toBeNull();
    // A description that is also a live region would speak on every keystroke.
    expect(
      counter?.closest('[aria-live], [role="status"], [role="alert"], [role="log"]')
    ).toBeNull();

    await user.type(box, 'x');
    expect(box).toHaveAccessibleDescription('500/500');
  });

  // Owner principle 2026-10-05: confirm-only pin of the Phase 88.6-29 (W43) tie.
  it('case 8: a short note — the description follows the count (30/500, then 31/500)', async () => {
    const user = userEvent.setup();
    renderSection();
    const box = await noteBox();
    await waitFor(() => expect(box.value).toBe('running late, start without me'));

    expect(box).toHaveAccessibleDescription('30/500');
    await user.type(box, 'x');
    expect(box).toHaveAccessibleDescription('31/500');
  });

  it('case 9 (held out): after a save the server stored trimmed to 499, the next reach to 500 re-announces', async () => {
    const user = userEvent.setup();
    renderSection();
    const box = await noteBox();
    const limit = limitRegion();
    // 500 characters whose last one is a space.
    await reachCap(user, box, ' ');
    expect(limit.textContent).toBe(NOTE_LIMIT_COPY);

    // The backend trims the note before storing it (validators.js, body('note') .trim()).
    getEventRsvps.mockResolvedValueOnce(withOwnRsvp('yes', 'a'.repeat(499)));
    await user.click(screen.getByRole('button', { name: 'Save note' }));
    // POSITIVE signal first: the trimmed echo has hydrated the box.
    await waitFor(() => expect(box.value).toHaveLength(499));
    await waitFor(() => expect(outcomeStatus().textContent).toBe(NOTE_SAVED_COPY));
    expect(limit.textContent).toBe('');

    const watch = watchText(limit);
    await user.type(box, 'z');
    expect(box.value).toHaveLength(500);
    expect(limitRegion()).toBe(limit);
    expect(limit.textContent).toBe(NOTE_LIMIT_COPY);
    expect(watch.count()).toBeGreaterThanOrEqual(1);
    watch.stop();
  });
});

// ---------------------------------------------------------------------------------------
// Phase 88.6.1-38 — R10 / AC-31 (shared rule 12), the respondent note.
//
// 16. A MEMBER'S NOTE LOSES ITS LINE BREAKS. The respondent note span collapsed typed newlines and
//     had no wrap rule for a long unbroken string. It now carries the two literal classes every
//     R10 site uses (whitespace-pre-line, wrap-anywhere), stays a React text child, and renders
//     through the shared collapseBlankLines (owner ruling #115): single and double breaks as
//     typed, a run of three or more as one blank line. jsdom pins the classes and the rendered
//     textContent; the 375px layout half is plan 88.6.1-52's all-sites spec.
const OTHER_UUID = '22222222-2222-4222-8222-222222222222';

// The viewer's own row carries no note, so the textarea never holds the value under test; a
// second respondent, Pat, carries it.
const withOtherNote = (note: string) => ({
  rsvps: [
    {
      id: 'rsvp-own',
      event_id: EVENT_ID,
      user_id: SELF_UUID,
      status: 'yes',
      note: null,
      User: { id: SELF_UUID, username: 'me' },
    },
    {
      id: 'rsvp-pat',
      event_id: EVENT_ID,
      user_id: OTHER_UUID,
      status: 'yes',
      note,
      User: { id: OTHER_UUID, username: 'Pat' },
    },
  ],
  summary: { yes: 2, maybe: 0, no: 0 },
});

// Every SPAN whose own textContent equals the RENDERED note value.
const spansWithText = (text: string) =>
  Array.from(document.querySelectorAll('span')).filter((el) => el.textContent === text);

async function renderOtherNote(note: string) {
  getEventRsvps.mockResolvedValue(withOtherNote(note));
  renderSection();
  // POSITIVE signal: the respondent list has rendered.
  await screen.findByText('Pat');
}

describe('RsvpSection R10 / AC-31 — the respondent note keeps its typed lines and never renders as markup', () => {
  it('a typed newline survives, and the span carries whitespace-pre-line and wrap-anywhere', async () => {
    const note = 'Line one\nLine two';
    await renderOtherNote(note);

    const spans = spansWithText(note);
    expect(spans).toHaveLength(1);
    expect(spans[0]).toHaveClass('whitespace-pre-line', 'wrap-anywhere');
    expect(spans[0].textContent).toContain('\n');
  });

  it('encoding (AC-31 pin): <b>x</b> renders as seven literal characters and no b element exists in the row', async () => {
    const note = '<b>x</b>';
    await renderOtherNote(note);

    const spans = spansWithText(note);
    expect(spans).toHaveLength(1);
    const row = spans[0].parentElement as HTMLElement;
    expect(row.textContent).toContain('<b>x</b>');
    expect(row.querySelector('b')).toBeNull();
  });

  it('R10 empty (held out): three spaces render as typed and three newlines as one blank line, both classes', async () => {
    await renderOtherNote('   ');
    const spaces = spansWithText('   ');
    expect(spaces).toHaveLength(1);
    expect(spaces[0]).toHaveClass('whitespace-pre-line', 'wrap-anywhere');
    cleanup();

    await renderOtherNote('\n\n\n');
    const breaks = spansWithText('\n\n');
    expect(breaks).toHaveLength(1);
    expect(breaks[0]).toHaveClass('whitespace-pre-line', 'wrap-anywhere');
  });

  it('flood (owner ruling #115): Top, 5000 newlines, Bottom renders exactly one blank line between the words', async () => {
    await renderOtherNote('Top' + '\n'.repeat(5000) + 'Bottom');

    const spans = spansWithText('Top\n\nBottom');
    expect(spans).toHaveLength(1);
    expect(spans[0]).toHaveClass('whitespace-pre-line', 'wrap-anywhere');
  });
});

// ---------------------------------------------------------------------------------------
// Phase 88.6-29 — W60 / W61.
//
// 11. KEYSTROKES LOST TO THEIR OWN SAVE (W60). `handleSaveNote` cleared `noteDirty`
//     unconditionally after the submit await but BEFORE the follow-up `fetchRsvps`, so a
//     keystroke typed during that round trip lost its dirty flag and the (correct) gated
//     re-syncs repainted the server's value over it. Written RED against the unfixed code.
//
// 12. A SUPERSEDED RESPONSE APPLIED (W61). Four polarities, because three of them can be
//     satisfied by a guard that is wrong in the opposite direction: a superseded response is
//     discarded, a CURRENT one is still applied (the negative control — a guard that discards
//     everything is not a guard), a superseded REJECTION renders no banner, and a response
//     landing after unmount writes nothing.
//
// 13. AN UNDER-GUARDED HANDLER FETCH. `fetchRsvps` is called from THREE places; a literal copy
//     of the port's effect-local `let cancelled` guards ONE of them and leaves the two handler
//     fetches unguarded with nothing to show for it. The staleness arms below drive through a
//     HANDLER-initiated fetch on purpose — the mount-effect route cannot see that mistake.
const STALE_SUMMARY = { yes: 9, maybe: 0, no: 0 };

const withSummary = (summary: { yes: number; maybe: number; no: number }, note: string) => ({
  rsvps: [
    {
      id: 'rsvp-own',
      event_id: EVENT_ID,
      user_id: SELF_UUID,
      status: 'yes',
      note,
      User: { id: SELF_UUID, username: 'me' },
    },
  ],
  summary,
});

describe('RsvpSection W60 — keystrokes typed DURING a save survive it', () => {
  it('a draft typed while the save is in flight is NOT repainted by the follow-up re-sync', async () => {
    const user = userEvent.setup();
    renderSection();

    const textarea = await screen.findByPlaceholderText('Add a note (optional)');
    await waitFor(() => expect(textarea).toHaveValue('running late, start without me'));

    await user.clear(textarea);
    await user.type(textarea, 'bringing dice');

    // The save leaves, and the user keeps typing before it lands.
    const write = deferred<unknown>();
    submitRsvp.mockReturnValue(write.promise);
    await user.click(screen.getByRole('button', { name: 'Save note' }));
    await user.type(textarea, ' and snacks');
    expect(textarea).toHaveValue('bringing dice and snacks');

    await act(async () => {
      write.resolve({ id: 'rsvp-own', status: 'yes', note: 'bringing dice' });
      await write.promise;
    });

    // POSITIVE settle signal before the persistence claim: the follow-up re-sync has actually
    // run, so this is not satisfied on the first tick.
    await waitFor(() => expect(getEventRsvps).toHaveBeenCalledTimes(2));
    expect(textarea).toHaveValue('bringing dice and snacks');
  });
});

describe('RsvpSection W61 — superseded and post-unmount responses write nothing', () => {
  it('a SUPERSEDED response from a HANDLER-initiated fetch is discarded', async () => {
    const user = userEvent.setup();
    const stale = deferred<unknown>();
    // Call 1 = the mount effect (resolves at once). Call 2 = the fetch `handleStatusClick`
    // awaits — held open. Call 3 = the new event's mount fetch after the switch.
    getEventRsvps
      .mockResolvedValueOnce(withSummary({ yes: 1, maybe: 0, no: 0 }, 'note A'))
      .mockReturnValueOnce(stale.promise)
      .mockResolvedValue(withSummary({ yes: 2, maybe: 0, no: 0 }, 'note B'));

    const { rerender } = render(
      <RsvpSection eventId={EVENT_ID} self={{ id: SELF_UUID }} eventDate={EVENT_DATE} />
    );
    await screen.findByText('1 Yes');

    await user.click(statusButton('no'));
    await waitFor(() => expect(getEventRsvps).toHaveBeenCalledTimes(2));

    // The switch supersedes the in-flight handler fetch.
    rerender(
      <RsvpSection eventId="evt-B" self={{ id: SELF_UUID }} eventDate={EVENT_DATE} />
    );
    await screen.findByText('2 Yes');

    await act(async () => {
      stale.resolve(withSummary(STALE_SUMMARY, 'STALE NOTE'));
      await stale.promise;
    });

    // The stale value never renders, and the fresh one is still standing.
    expect(screen.queryByText('9 Yes')).toBeNull();
    expect(screen.getByText('2 Yes')).toBeInTheDocument();
  });

  it('the CURRENT response IS applied — the negative control', async () => {
    const user = userEvent.setup();
    getEventRsvps
      .mockResolvedValueOnce(withSummary({ yes: 1, maybe: 0, no: 0 }, 'note A'))
      .mockResolvedValue(withSummary({ yes: 4, maybe: 0, no: 0 }, 'note A'));

    renderSection();
    await screen.findByText('1 Yes');

    await user.click(statusButton('no'));
    // A guard that discards everything would leave "1 Yes" standing here for ever.
    await screen.findByText('4 Yes');
  });

  it('a superseded fetch that REJECTS renders NO error banner', async () => {
    const user = userEvent.setup();
    const stale = deferred<unknown>();
    getEventRsvps
      .mockResolvedValueOnce(withSummary({ yes: 1, maybe: 0, no: 0 }, 'note A'))
      .mockReturnValueOnce(stale.promise)
      .mockResolvedValue(withSummary({ yes: 2, maybe: 0, no: 0 }, 'note B'));

    const { rerender } = render(
      <RsvpSection eventId={EVENT_ID} self={{ id: SELF_UUID }} eventDate={EVENT_DATE} />
    );
    await screen.findByText('1 Yes');

    await user.click(statusButton('no'));
    await waitFor(() => expect(getEventRsvps).toHaveBeenCalledTimes(2));

    rerender(
      <RsvpSection eventId="evt-B" self={{ id: SELF_UUID }} eventDate={EVENT_DATE} />
    );
    // POSITIVE settle signal first — the fresh read has landed, so the absence below is
    // observed against the state under test rather than on the first tick.
    await screen.findByText('2 Yes');

    await act(async () => {
      stale.reject(new Error('superseded and failing'));
      await stale.promise.catch(() => {});
    });

    expect(screen.getByRole('alert').textContent?.trim()).toBe('');
    expect(screen.queryByText('Could not load RSVPs')).toBeNull();
  });

  /* THE CLEANUP CLAUSE, PROVEN. The effect cleanup is what bumps the generation, and it fires on
     BOTH an identity change and unmount — one clause, two triggers. Unmount itself has no
     observable signal in React 18 (see the arm below), so the clause is proven here, through the
     trigger that does: a superseded MOUNT fetch must not clear `loading` either, because the
     `finally` is one of the guard's four checkpoints. Unguarded, resolving the superseded read
     renders the loaded card while the fresh read is still in flight. */
  it('a superseded MOUNT fetch does not clear the loading state (the finally checkpoint)', async () => {
    const first = deferred<unknown>();
    const second = deferred<unknown>();
    getEventRsvps.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);

    const { rerender } = render(
      <RsvpSection eventId={EVENT_ID} self={{ id: SELF_UUID }} eventDate={EVENT_DATE} />
    );
    await waitFor(() => expect(getEventRsvps).toHaveBeenCalledTimes(1));

    rerender(
      <RsvpSection eventId="evt-B" self={{ id: SELF_UUID }} eventDate={EVENT_DATE} />
    );
    await waitFor(() => expect(getEventRsvps).toHaveBeenCalledTimes(2));

    await act(async () => {
      first.resolve(withSummary(STALE_SUMMARY, 'STALE NOTE'));
      await first.promise;
    });

    // Still the skeleton: the superseded read cleared neither the data nor the flag.
    expect(screen.getByText('Loading RSVPs...')).toBeInTheDocument();
    expect(screen.queryByText('9 Yes')).toBeNull();

    await act(async () => {
      second.resolve(withSummary({ yes: 2, maybe: 0, no: 0 }, 'note B'));
      await second.promise;
    });
    await screen.findByText('2 Yes');
  });

  /* LABELLED HONESTLY: this arm is NOT discriminating and was measured as such — it is GREEN
     against the pre-fix component. React 18 removed the unmounted-setState warning and an update
     scheduled on an unmounted fiber is bailed out before `scheduleUpdateOnFiber` can warn, so
     "no state write after unmount" has no observable signal from outside the component. It is
     kept as a REGRESSION guard (it would catch a future runtime that reinstates the warning, and
     it catches a resolution path that throws), and the cleanup clause it belongs to is actually
     PROVEN by the arm directly above, which drives the same cleanup through its other trigger. */
  it('a response landing AFTER unmount produces no state write (hygiene arm — see the note above)', async () => {
    const late = deferred<unknown>();
    getEventRsvps.mockReturnValue(late.promise);

    // React 18 removed the "state update on an unmounted component" warning, so the observable
    // signal is the act(...) warning React still emits when an UNGUARDED update is scheduled
    // from outside act. The guard makes the resolution a pure no-op: no update is scheduled at
    // all, so nothing is logged and nothing throws.
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
    const { unmount } = render(
      <RsvpSection eventId={EVENT_ID} self={{ id: SELF_UUID }} eventDate={EVENT_DATE} />
    );
    await waitFor(() => expect(getEventRsvps).toHaveBeenCalledTimes(1));

    unmount();
    late.resolve(withSummary(STALE_SUMMARY, 'note after unmount'));
    // Deliberately NOT wrapped in act(): wrapping it would suppress the very warning this arm
    // reads. Two macrotask turns let the component's own `.then`/`finally` continuations run.
    await late.promise;
    await new Promise((r) => setTimeout(r, 0));
    await new Promise((r) => setTimeout(r, 0));

    const actWarnings = consoleError.mock.calls.filter((call) =>
      String(call[0]).includes('not wrapped in act')
    );
    expect(actWarnings).toEqual([]);
    consoleError.mockRestore();
  });
});

// ---------------------------------------------------------------------------------------
// Plan 88.9-35 (owner picks E2a + E2f2, 88.9-PICKS-B4.json, and B1a, 88.9-PICKS-B1.json).
//
// The note outcome's VISIBLE half moves onto the counter row, between the count and Save note,
// in one slot: success a 16px check and Note saved in success ink, failure the ratified E2f2
// sentence in error ink. The two live regions stay where they are and become heard-only. Save
// note's halo is the ground its HOST paints, card by default, the page when passed.
const NOTE_FAILURE_COPY = "Couldn't save. Try again.";
const counterRow = () => {
  const counter = screen.getByText(/^\d+\/500$/);
  return counter.parentElement as HTMLElement;
};

describe('RsvpSection — round-2 cues (88.9-35)', () => {
  it('E2a/E2f2 (88.9): success and failure render on the counter row and Save note does not move', async () => {
    const user = userEvent.setup();
    renderSection();
    const save = await screen.findByRole('button', { name: 'Save note' });

    const row = counterRow();
    expect(row.children).toHaveLength(2);
    expect(row.lastElementChild).toBe(save);

    submitRsvp.mockRejectedValue(new Error('network down'));
    await user.click(save);
    const failureLine = await within(row).findByText(NOTE_FAILURE_COPY, { exact: true });
    expect(within(row).getAllByText(NOTE_FAILURE_COPY, { exact: true })).toHaveLength(1);
    expect(failureLine).toHaveClass('text-content-status-error');
    expect(failureLine).toHaveClass('ml-2');
    expect(failureLine).toHaveClass('mr-auto');
    expect(failureLine).not.toHaveAttribute('role');
    expect(failureLine).not.toHaveAttribute('aria-live');
    expect(row.children).toHaveLength(3);
    expect(row.children[0].textContent).toMatch(/^\d+\/500$/);
    expect(row.children[1]).toBe(failureLine);
    expect(row.lastElementChild).toBe(save);
    const alert = screen.getByRole('alert');
    expect(alert.textContent).toBe(NOTE_FAILURE_COPY);
    expect(alert).toHaveClass('sr-only');

    submitRsvp.mockResolvedValue({ id: 'rsvp-own', status: 'yes', note: null });
    await user.click(save);
    const words = await within(row).findByText(NOTE_SAVED_COPY, { exact: true });
    const slot = words.parentElement as HTMLElement;
    expect(slot.parentElement).toBe(row);
    expect(slot).toHaveClass('text-content-status-success');
    expect(slot).toHaveClass('ml-2');
    expect(slot).toHaveClass('mr-auto');
    expect(slot).not.toHaveAttribute('role');
    expect(slot).not.toHaveAttribute('aria-live');
    const icon = slot.querySelector('svg');
    expect(icon).not.toBeNull();
    expect(icon).toHaveAttribute('aria-hidden', 'true');
    expect(icon).toHaveAttribute('width', '16');
    expect(within(row).queryByText(NOTE_FAILURE_COPY)).toBeNull();
    expect(row.children).toHaveLength(3);
    expect(row.lastElementChild).toBe(save);
    const polite = outcomeStatus();
    expect(polite.textContent?.trim()).toBe(NOTE_SAVED_COPY);
    expect(polite).toHaveClass('sr-only');
  });

  // 89.6-38 (O-1 B): this it once read the card halo by default and the page halo when the host
  // passed it; with the key retired it guards Save note for the ring and for the absence of any
  // halo token, like its four siblings.
  it('89.6-38 (O-1 B): Save note carries the two-tone ring and no halo token', async () => {
    renderSection();
    const save = await screen.findByRole('button', { name: 'Save note' });
    expectFocusRing(save, 'Save note');
    expectRingGround(save, 'card', 'Save note carries no halo token');
  });
});

describe('RsvpSection — the RSVP name and the gameDetail mounts take their host ground (88.9-50)', () => {
  const PAT_UUID = '33333333-3333-4333-8333-333333333333';
  const patSaysYes = () => ({
    rsvps: [
      {
        id: 'rsvp-pat-yes',
        event_id: EVENT_ID,
        user_id: PAT_UUID,
        status: 'yes',
        note: null,
        User: { id: PAT_UUID, username: 'Pat' },
      },
    ],
    summary: { yes: 1, maybe: 0, no: 0 },
  });

  // 89.6-38 (O-1 B): this it once read which ground RsvpSection forwarded to the RSVP name (page
  // when its host passed page, else card); with the key retired RsvpSection forwards none.
  it('89.6-38 (O-1 B): the RSVP name is handed no host ground', async () => {
    getEventRsvps.mockResolvedValue(patSaysYes());
    cmnProps.seen.length = 0;
    renderSection();
    await screen.findByText('Pat', { exact: true });
    const handed = cmnProps.seen.filter((p) => p.username === 'Pat');
    expect(handed.length, 'the RSVP list mounted the name').toBeGreaterThan(0);
    for (const p of handed) expect(Object.keys(p), 'RsvpSection hands the name no host ground').not.toContain('hostGround');
  });

  // Read with fs and a local comment strip, not the sourceScan import (that would register this
  // unit file as a drift gate). Every gameDetail mount is one self-closing line.
  // AMENDED Phase 88.9-65 (X47): the past-session chip moved from the muted ground to the card
  // ground, so its name passes NO host ground (the default is the card). The pin now holds that
  // all five mounts take the default; it fails on the old source, where the chip passed muted.
  it("R012/R013 mount pin (88.9-50, amended 88.9-65): gameDetail's participation chip sits on the card and passes no host ground", () => {
    const stripComments = (src: string) =>
      src.replace(/\/\*[\s\S]*?\*\/|(^|[^:])\/\/[^\n]*/g, (m, lead) =>
        m.startsWith('/*') ? m.replace(/[^\n]/g, ' ') : (lead ?? ''),
      );
    const source = stripComments(
      readFileSync(resolve(process.cwd(), 'src/app/gameDetail/page.js'), 'utf8'),
    );
    const mounts = source.match(/<ClickableMemberName\b[^>]*\/>/g) ?? [];
    expect(mounts, 'gameDetail mounts five ClickableMemberName names').toHaveLength(5);
    const chip = mounts.filter((m) => m.includes('participation.User?.username || participation.username'));
    expect(chip, 'exactly one mount is the participation chip').toHaveLength(1);
    expect(chip[0], 'the chip name sits on a card-ground chip and takes the default').not.toMatch(/\bhostGround=/);
    const others = mounts.filter((m) => m !== chip[0]);
    expect(others).toHaveLength(4);
    for (const m of others) expect(m, 'card-ground mounts keep the default').not.toMatch(/\bhostGround=/);
    // The chip's own class string names the card ground (the host the default halo matches).
    expect(source, 'the participation chip paints the card ground').toContain(
      'flex flex-wrap items-center gap-x-2 gap-y-1 max-w-full px-3 py-1 rounded-sm border border-line bg-surface-card text-content-primary',
    );
  });
});

// PIX-6 (88.9-52, picture pass): the event view showed Loading RSVPs... in a frame taken while the
// signed-in identity read was failing. The loader is NOT tied to the identity: it ends when the RSVP
// read answers, with or without an identity row. Pinned so a later change cannot make the loader
// wait for a row that a failed identity read never brings.
describe('RsvpSection loader without an identity row (88.9-52: PIX-6)', () => {
  it('PIX-6 (88.9-52): with no identity row the loader ends when the RSVP read answers, and when it fails', async () => {
    getEventRsvps.mockResolvedValue({ rsvps: [], summary: { yes: 0, maybe: 0, no: 0 } });
    render(<RsvpSection eventId={EVENT_ID} self={undefined} eventDate={EVENT_DATE} />);
    expect(screen.getByText('Loading RSVPs...')).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByText('Loading RSVPs...')).toBeNull());
    expect(screen.getByRole('button', { name: 'Yes' })).toBeInTheDocument();
    cleanup();

    getEventRsvps.mockReset();
    getEventRsvps.mockRejectedValue(new Error('boom'));
    render(<RsvpSection eventId={EVENT_ID} self={undefined} eventDate={EVENT_DATE} />);
    await waitFor(() => expect(screen.queryByText('Loading RSVPs...')).toBeNull());
    expect(screen.getByText('Could not load RSVPs')).toBeInTheDocument();
  });
});

// Phase 89.6-47, S4w-raw (owner pick S4-c, 2026-11-23: Same width, spinner only). The trio buttons
// are raw buttons drawn in a map (BusyHold); Save note is a Button and now rides its busy prop.
// jsdom has no layout: classes, DOM shape, name and node are pinned here; the trio's boxes are
// measured in a browser (e2e/busy-button-width.spec.ts ("an RSVP status keeps its size while saving")).
describe('S4w-raw (89.6-47): the RSVP trio and Save note hold their size while saving', () => {
  const tokens = (el: Element) => (el.getAttribute('class') ?? '').split(/\s+/).filter(Boolean);
  const HELD = BUSY_HELD_CLASSES.split(' ');
  const SPINNER = BUSY_SPINNER_CLASSES.split(' ');
  const directSpinners = (el: Element) => Array.from(el.children).filter((child) => child.getAttribute('data-slot') === 'spinner');

  it('S4w-raw (89.6-47): an in-flight status keeps its resting class before the delay; once the spinner shows it carries the held classes, the spinner is a direct child, the name still says saving and the button is the same node', async () => {
    const user = userEvent.setup();
    const write = deferred<unknown>();
    submitRsvp.mockReturnValue(write.promise);
    renderSection();

    const no = await screen.findByRole('button', { name: statusConfig.no.buttonText });
    const restClass = no.className;
    for (const token of HELD) expect(tokens(no), `at rest the button carries ${token}`).not.toContain(token);
    const word = Array.from(no.children).find((child) => child.textContent === statusConfig.no.buttonText);
    expect(word, 'the status word sits in an element child (a bare text node cannot be made transparent)').toBeTruthy();

    await user.click(no);
    expect(no.querySelectorAll('[data-slot="spinner"]')).toHaveLength(0);
    expect(no.className, 'before the spinner shows the class string is the resting one').toBe(restClass);

    await waitFor(() => expect(no.querySelectorAll('[data-slot="spinner"]')).toHaveLength(1));
    for (const token of HELD) expect(tokens(no), `while the spinner shows the button carries ${token}`).toContain(token);
    for (const token of restClass.split(/\s+/).filter(Boolean)) expect(tokens(no), `the resting token ${token} stays`).toContain(token);
    expect(directSpinners(no), 'one spinner, a direct child of the button').toHaveLength(1);
    for (const token of SPINNER) expect(tokens(directSpinners(no)[0]), `the spinner carries ${token}`).toContain(token);
    expect(screen.getByRole('button', { name: statusConfig.no.buttonText + ', saving' }), 'the same DOM node as at rest').toBe(no);
    expect(Array.from(no.children).find((child) => child.textContent === statusConfig.no.buttonText), 'the word is still in the DOM').toBe(word);

    await act(async () => {
      write.resolve({ id: 'rsvp-own', status: 'no', note: null });
      await write.promise;
    });
    await waitFor(() => expect(no.querySelectorAll('[data-slot="spinner"]')).toHaveLength(0), { timeout: SPINNER_MIN_MS + 1500 });
    expect(no.isConnected, 'the trio button is the same node across busy').toBe(true);
    for (const token of HELD) expect(tokens(no), `after the hold the button no longer carries ${token}`).not.toContain(token);
  });

  it('S4w-raw (89.6-47): Save note rides Button busy: one spinner with the shared spinner classes after the delay, named Save note, saving, aria-disabled, and no suffix span of its own', async () => {
    const user = userEvent.setup();
    renderSection();
    const save = await screen.findByRole('button', { name: 'Save note' });
    const write = deferred<unknown>();
    submitRsvp.mockReturnValue(write.promise);
    await user.click(save);

    expect(save).toHaveAttribute('aria-disabled', 'true');
    expect(save).not.toBeDisabled();
    expect(screen.getByRole('button', { name: 'Save note, saving' })).toBe(save);
    await waitFor(() => expect(save.querySelectorAll('[data-slot="spinner"]')).toHaveLength(1));
    expect(directSpinners(save), 'one spinner, a direct child of the button').toHaveLength(1);
    for (const token of SPINNER) expect(tokens(directSpinners(save)[0]), `the spinner carries ${token}`).toContain(token);
    for (const token of HELD) expect(tokens(save), `while the spinner shows the button carries ${token}`).toContain(token);
    // Button draws the heard suffix itself: exactly one sr-only span, and it is Button's.
    const suffixes = Array.from(save.querySelectorAll('.sr-only')).filter((node) => node.textContent === ', saving');
    expect(suffixes, 'one heard suffix, not two').toHaveLength(1);
    expect(save.textContent).toBe('Save note, saving');

    await act(async () => {
      write.resolve({ id: 'rsvp-own', status: 'yes', note: null });
      await write.promise;
    });
  });
});
