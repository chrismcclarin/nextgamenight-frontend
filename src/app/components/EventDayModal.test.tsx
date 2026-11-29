// Phase 88.3 code-adversarial-review run 3, H1 (owner ruling (a), 2026-08-28).
// The day-modal event row contains a native "Share Game QR" <button>. When the
// row's keyboard handler lived on the CARD (2c37a4e), Enter on that button
// bubbled up, was preventDefault()ed, and navigated to the event instead of
// opening the QR — and `role="button"` on the card hid the nested button from
// AT. These tests pin the corrected shape: the TITLE BLOCK is the keyboard
// target; the Share button is its own, exposed control.
import * as React from 'react';
import { render, screen, cleanup, act, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { expectFocusRing, expectRingGround } from '@/test-utils/focusRingAssert';

const h = vi.hoisted(() => ({
  getEventInviteToken: vi.fn(),
}));

vi.mock('@/lib/api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/api')>();
  return {
    ...actual,
    eventsAPI: { ...actual.eventsAPI, getEventInviteToken: h.getEventInviteToken },
  };
});

vi.mock('@/app/components/TimezoneProvider', () => ({
  useTimezone: () => ({ timezone: 'America/New_York', setTimezone: vi.fn() }),
}));

// Phase 88.6-27 (W16): the two channels the QR failure now uses. Spied rather than stubbed
// away, because WHICH channel carries what is the assertion.
const toastSpies = vi.hoisted(() => ({ error: vi.fn() }));
// AMENDED Phase 88.9-38 (owner ruling F1 / O-05, F1-2 = b): warn is spied beside info — the
// token failure now files a warning event, and info is asserted unused.
const loggerSpies = vi.hoisted(() => ({ info: vi.fn(), warn: vi.fn() }));
vi.mock('sonner', () => ({ toast: { error: toastSpies.error } }));
vi.mock('@/lib/logger', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/logger')>();
  // `errCtx` is the REAL one: the ctx shape assertion below is about what the call site
  // passes, and stubbing the helper would assert the stub instead.
  return { ...actual, logger: { ...actual.logger, info: loggerSpies.info, warn: loggerSpies.warn } };
});

// 88.6.1-47: the stub still renders nothing (every older test is unchanged by it), but it now
// records the props it was last rendered with, so the latest-press-wins arms can read WHICH
// invite URL reached the QR dialog and whether it is open. Default export only, as before.
const qrProps = vi.hoisted(() => ({ current: null as null | { isOpen?: boolean; url?: string } }));
vi.mock('@/app/components/QRCodeModal', () => ({
  default: (props: { isOpen?: boolean; url?: string }) => {
    qrProps.current = props;
    return null;
  },
}));
vi.mock('@/app/components/TimezoneNudgeBanner', () => ({ default: () => null }));

import EventDayModal from './EventDayModal';

const future = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
const upcomingEvent = {
  id: 'evt-1',
  start_date: future.toISOString(),
  duration_minutes: 90,
  Game: { name: 'Catan' },
  Group: { name: 'Tuesday Crew', background_color: null },
};
const selectedDay = { date: future, events: [upcomingEvent] };
// The row's accessible name is computed from content (no aria-label): game, group AND time.
const rowName = /Catan.*Tuesday Crew.*\d{1,2}:\d{2}/;

describe('EventDayModal — nested Share Game QR button vs the keyboard-operable row (88.3 H1)', () => {
  beforeEach(() => {
    h.getEventInviteToken.mockReset();
    h.getEventInviteToken.mockResolvedValue({ invite_url: 'https://example.test/i/abc' });
  });
  afterEach(cleanup);

  function renderModal() {
    const onEventClick = vi.fn();
    render(<EventDayModal selectedDay={selectedDay} onClose={vi.fn()} onEventClick={onEventClick} />);
    return { onEventClick };
  }

  it('exposes BOTH controls to AT: the row (by its label) and the nested Share button', () => {
    renderModal();
    expect(screen.getByRole('button', { name: rowName })).toBeTruthy();
    expect(screen.getByRole('button', { name: /share game qr/i })).toBeTruthy();
  });

  it('Enter on "Share Game QR" fetches the invite token and does NOT open the event', async () => {
    const { onEventClick } = renderModal();
    const user = userEvent.setup();
    const share = screen.getByRole('button', { name: /share game qr/i });
    share.focus();
    expect(document.activeElement).toBe(share);
    await act(async () => { await user.keyboard('{Enter}'); });
    expect(h.getEventInviteToken).toHaveBeenCalledTimes(1);
    expect(h.getEventInviteToken).toHaveBeenCalledWith('evt-1');
    expect(onEventClick).not.toHaveBeenCalled();
  });

  it('Space on "Share Game QR" likewise does NOT open the event', async () => {
    const { onEventClick } = renderModal();
    const user = userEvent.setup();
    screen.getByRole('button', { name: /share game qr/i }).focus();
    await act(async () => { await user.keyboard(' '); });
    expect(onEventClick).not.toHaveBeenCalled();
  });

  it('Enter on the row (title block) opens the event and does NOT fetch a QR', async () => {
    const { onEventClick } = renderModal();
    const user = userEvent.setup();
    screen.getByRole('button', { name: rowName }).focus();
    await act(async () => { await user.keyboard('{Enter}'); });
    expect(onEventClick).toHaveBeenCalledTimes(1);
    expect(onEventClick).toHaveBeenCalledWith(upcomingEvent);
    expect(h.getEventInviteToken).not.toHaveBeenCalled();
  });

  it('the Share button is NOT a descendant of the role="button" row (children-presentational guard)', () => {
    renderModal();
    const row = screen.getByRole('button', { name: rowName });
    const share = screen.getByRole('button', { name: /share game qr/i });
    expect(row.contains(share)).toBe(false);
  });
});

// Phase 88.6-27 — W16 (D-31, UI-SPEC §12 A-4): the silent QR failure now SPEAKS, and the
// speaking is cancelled-generation guarded.
//
// Before this plan `handleShowGameQR` failed with `console.error` only: a user tapped
// "Share Game QR", nothing happened, and nothing told them why. Two halves are pinned here,
// and the second is the one with a trap in it.
describe('EventDayModal — W16: the QR failure speaks, and stops speaking after unmount', () => {
  beforeEach(() => {
    h.getEventInviteToken.mockReset();
    toastSpies.error.mockClear();
    loggerSpies.info.mockClear();
    loggerSpies.warn.mockClear();
  });
  afterEach(cleanup);

  it('a failed token fetch fires a ratified toast AND reports through the house logger', async () => {
    h.getEventInviteToken.mockRejectedValue(new Error('boom'));
    render(<EventDayModal selectedDay={selectedDay} onClose={vi.fn()} onEventClick={vi.fn()} />);
    const user = userEvent.setup();

    await act(async () => {
      await user.click(screen.getByRole('button', { name: /share game qr/i }));
    });

    expect(toastSpies.error).toHaveBeenCalledTimes(1);
    // The RATIFIED `unknown` string, from `getFetchErrorMessage` with no fallback — no new copy
    // is authored at this site. Asserted as non-empty prose rather than as a literal, so the
    // ratified wording can be re-ruled without reding a test that is about the CHANNEL.
    const [message] = toastSpies.error.mock.calls[0];
    expect(typeof message).toBe('string');
    expect((message as string).length).toBeGreaterThan(0);

    // The developer half: `logger.warn` (a Sentry warning event — owner ruling F1 / O-05,
    // F1-2 = b, 2026-11-07, superseding the 2026-09-13 info breadcrumb), with the error's NAME
    // and MESSAGE in the ctx object and the raw `Error` never passed. `checkJs: false` means
    // typecheck cannot catch that mistake in a `.js` file, which is why it is asserted here.
    expect(loggerSpies.warn).toHaveBeenCalledTimes(1);
    expect(loggerSpies.info).not.toHaveBeenCalled();
    const [msg, ctx] = loggerSpies.warn.mock.calls[0];
    expect(msg).toBe('Failed to get game invite token');
    expect(ctx).toEqual({ name: 'Error', message: 'boom' });
    expect(ctx).not.toBeInstanceOf(Error);
  });

  it('a rejection that settles AFTER the modal is gone fires NO toast', async () => {
    // THE MECHANISM THIS PINS, stated because the intuitive guard does not work: the component
    // IS unmounted by its host (`EventCalendar.js:242`), and the toast lands anyway because
    // `toast.error` is a module-level imperative call reached from the SURVIVING promise
    // continuation. A comparison against `selectedDay` or any component state is unreachable
    // post-unmount. Only the unmount-invalidated ref stops it.
    let rejectIt: (err: unknown) => void = () => {};
    h.getEventInviteToken.mockReturnValue(
      new Promise((_resolve, reject) => {
        rejectIt = reject;
      })
    );
    const { unmount } = render(
      <EventDayModal selectedDay={selectedDay} onClose={vi.fn()} onEventClick={vi.fn()} />
    );
    const user = userEvent.setup();
    await act(async () => {
      await user.click(screen.getByRole('button', { name: /share game qr/i }));
    });
    expect(h.getEventInviteToken).toHaveBeenCalledTimes(1);

    unmount();
    await act(async () => {
      rejectIt(new Error('late'));
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(toastSpies.error).not.toHaveBeenCalled();
    // ...and the developer log STILL fires: a developer log is not context, so it is
    // deliberately outside the guard. Asserting it is what stops a future "fix" from moving the
    // whole catch inside the ref check and silently losing the report.
    expect(loggerSpies.warn).toHaveBeenCalledTimes(1);
    expect(loggerSpies.info).not.toHaveBeenCalled();
  });
});

// ---------------------------------------------------------------------------
// Phase 88.6-44 (R7 / AC-7, UI-SPEC §7.5) — the composed axe audit, after this surface's LAST
// migration commit. Ordering confirmed at execution: `git log -1 -- EventDayModal.js` is
// `a41df05` (plan 88.6-41's W49 convergence, an ancestor of HEAD), NOT plan 27's sweep commit —
// so the tree audited here is the final migrated one. THIS SURFACE HAS NO `matchMedia` FORK:
// neither `EventDayModal.js` nor anything it renders calls `matchMedia` (`QRCodeModal` and
// `TimezoneNudgeBanner` are stubbed above; neither calls it either) — measured 2026-09-22. One
// tree, one run per rule set, no resize. This surface has no form controls, so there is no
// house-rule check here.
// ---------------------------------------------------------------------------
import { axe } from 'vitest-axe';

const WCAG_412 = { runOnly: { type: 'tag' as const, values: ['wcag412'] } };
const HEADING_ORDER = { runOnly: { type: 'rule' as const, values: ['heading-order'] } };

/** A real trigger + the consumer's shape (`EventCalendar.js:362`: `{selectedDay && <EventDayModal …>}`). */
function AuditHost() {
  const [day, setDay] = React.useState<typeof selectedDay | null>(null);
  return (
    <>
      <button type="button" onClick={() => setDay(selectedDay)}>
        Open day
      </button>
      {day && <EventDayModal selectedDay={day} onClose={() => setDay(null)} onEventClick={vi.fn()} />}
    </>
  );
}

describe('EventDayModal — R7 composed axe audit + focus contract (88.6-44)', () => {
  beforeEach(() => {
    h.getEventInviteToken.mockReset();
    h.getEventInviteToken.mockResolvedValue({ invite_url: 'https://example.test/i/abc' });
  });
  afterEach(cleanup);

  it('1. the POPULATED day (an event row) passes WCAG 4.1.2 and heading-order', async () => {
    render(<EventDayModal selectedDay={selectedDay} onClose={vi.fn()} onEventClick={vi.fn()} />);
    await screen.findByRole('button', { name: rowName });
    const dialog = screen.getByRole('dialog');
    expect(await axe(dialog, WCAG_412)).toHaveNoViolations();
    expect(await axe(dialog, HEADING_ORDER)).toHaveNoViolations();
  });

  it('2. the EMPTY day and the "+ New event" (group calendar) branches pass the same two rules', async () => {
    // JS component: `onCreateEventOnDay = null` infers as `null | undefined`; cast to pass the
    // callback the group calendar passes (the createGroup.test / formLabels.audit idiom).
    const EventDayModalAny = EventDayModal as unknown as React.ComponentType<Record<string, unknown>>;
    render(
      <EventDayModalAny
        selectedDay={{ date: future, events: [] }}
        onClose={vi.fn()}
        onEventClick={vi.fn()}
        onCreateEventOnDay={vi.fn()}
      />
    );
    await screen.findByText('No events on this day.');
    await screen.findByRole('button', { name: '+ New event on this day' });
    const dialog = screen.getByRole('dialog');
    expect(await axe(dialog, WCAG_412)).toHaveNoViolations();
    expect(await axe(dialog, HEADING_ORDER)).toHaveNoViolations();
  });

  it('3. focus: on OPEN the header Close control (no initialFocusRef is passed); on CLOSE the NAMED trigger', async () => {
    const user = userEvent.setup();
    render(<AuditHost />);
    const trigger = screen.getByRole('button', { name: 'Open day' });
    trigger.focus();
    await user.click(trigger);
    const dialog = await screen.findByRole('dialog');
    await screen.findByRole('button', { name: rowName });
    // DERIVED BEFORE WRITING: `EventDayModal.js` passes no `initialFocusRef`, so `Modal.tsx`'s
    // documented default stands — the first focusable node, `<Modal.Header>`'s
    // `DialogClose aria-label="Close"`. Opening on Close rather than on the first event row is
    // ACCEPTED (recorded in 88.6-44-SUMMARY.md). NAMED target; containment is the second check.
    const close = screen.getByRole('button', { name: 'Close' });
    await waitFor(() => expect(document.activeElement).toBe(close));
    expect(dialog.contains(document.activeElement)).toBe(true);

    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    // NAMED identity, never "not body".
    await waitFor(() => expect(document.activeElement).toBe(trigger));
  });
});

// ---------------------------------------------------------------------------
// 88.6.1-47 (D-35 / AC-12, copy row E6, W023): the day dialog's Share Game QR is a PRESSED
// control. While its row's request is in flight it keeps focus (aria-disabled, never the native
// attribute) and reads the E6 label; a second press on THAT row sends nothing; and the LATEST
// press wins — this dialog holds ONE QR state and the QR dialog's title never names the event,
// so only the newest request may write the URL, open the QR, clear the loading state or toast.
// Focus itself is confirm-only in jsdom (C-11: jsdom never blurs a disabled element); the
// page twin's real-browser proof is e2e/share-game-qr-pending.spec.ts.
// ---------------------------------------------------------------------------
describe('EventDayModal — Share Game QR in flight + the 80dvh cap (88.6.1-47)', () => {
  // Rule 1 (88.9-45): the label stays; the busy suffix joins the NAME while the QR loads.
  const BUSY = 'Share Game QR, loading';
  const secondEvent = { ...upcomingEvent, id: 'evt-2', Game: { name: 'Azul' } };
  const twoEventDay = { date: future, events: [upcomingEvent, secondEvent] };

  // One controlled promise per event id: resolve or reject each request on its own.
  let pending: Record<string, { resolve: (v: unknown) => void; reject: (r: unknown) => void }>;

  beforeEach(() => {
    h.getEventInviteToken.mockReset();
    toastSpies.error.mockClear();
    loggerSpies.info.mockClear();
    loggerSpies.warn.mockClear();
    qrProps.current = null;
    pending = {};
    h.getEventInviteToken.mockImplementation(
      (id: string) =>
        new Promise((resolve, reject) => {
          pending[id] = { resolve, reject };
        })
    );
  });
  afterEach(cleanup);

  function renderDay(day: typeof selectedDay) {
    const onEventClick = vi.fn();
    render(<EventDayModal selectedDay={day} onClose={vi.fn()} onEventClick={onEventClick} />);
    return { onEventClick };
  }

  it('EQ1 rule 1 (88.9): Share Game QR keeps its label + spinner while busy; two presses with no render flush send ONE request; the pressed node is aria-disabled and never opens the event', async () => {
    const { onEventClick } = renderDay(selectedDay);
    const share = screen.getByRole('button', { name: 'Share Game QR' });
    share.focus();

    // Both presses inside ONE act: the second reads the previous render's state, so only the
    // synchronous per-row guard can refuse it.
    await act(async () => {
      share.click();
      share.click();
    });

    expect(h.getEventInviteToken).toHaveBeenCalledTimes(1);
    expect(h.getEventInviteToken).toHaveBeenCalledWith('evt-1');
    const loading = screen.getByRole('button', { name: BUSY });
    expect(loading).toBe(share);
    expect(loading).toHaveTextContent('Share Game QR');
    await waitFor(() => expect(loading.querySelectorAll('[data-slot="spinner"]')).toHaveLength(1)); // AMENDED Phase 88.9-54 (R-C3b): waits for the 200 ms appear
    expect(loading).toHaveAttribute('aria-disabled', 'true');
    expect(loading.hasAttribute('disabled')).toBe(false);
    // Confirm-only in jsdom (see the describe comment).
    expect(document.activeElement).toBe(share);
    // A refused press still stops at the button: the card's pointer handler never ran.
    expect(onEventClick).not.toHaveBeenCalled();
  });

  it('EQ2: a press on ANOTHER row while one loads goes through, and the QR that opens is the event pressed LAST, whatever order the responses arrive in', async () => {
    const { onEventClick } = renderDay(twoEventDay);
    const [share1, share2] = screen.getAllByRole('button', { name: 'Share Game QR' });

    await act(async () => {
      share1.click();
    });
    await act(async () => {
      share2.click();
    });

    expect(h.getEventInviteToken).toHaveBeenCalledTimes(2);
    expect(h.getEventInviteToken.mock.calls.map((call) => call[0])).toEqual(['evt-1', 'evt-2']);
    expect(share2).toHaveAccessibleName(BUSY);
    expect(share2).toHaveAttribute('aria-disabled', 'true');
    // The superseded row reads idle again.
    expect(share1).toHaveAccessibleName('Share Game QR');
    expect(share1).not.toHaveAttribute('aria-disabled');
    expect(onEventClick).not.toHaveBeenCalled();

    // The NEWEST request resolves first, the superseded one LAST.
    await act(async () => {
      pending['evt-2'].resolve({ invite_url: 'https://example.test/i/evt-2' });
    });
    await waitFor(() => expect(qrProps.current?.isOpen).toBe(true));
    expect(qrProps.current?.url).toBe('https://example.test/i/evt-2');

    await act(async () => {
      pending['evt-1'].resolve({ invite_url: 'https://example.test/i/evt-1' });
      await Promise.resolve();
      await Promise.resolve();
    });
    // Still evt-2's QR after the late response landed.
    expect(qrProps.current?.isOpen).toBe(true);
    expect(qrProps.current?.url).toBe('https://example.test/i/evt-2');
    expect(screen.queryByRole('button', { name: BUSY })).toBeNull();
  });

  it('EQ3 (control): a failed request toasts, releases the row, and the next press sends a second request', async () => {
    renderDay(selectedDay);
    const share = screen.getByRole('button', { name: 'Share Game QR' });

    await act(async () => {
      share.click();
    });
    expect(h.getEventInviteToken).toHaveBeenCalledTimes(1);

    await act(async () => {
      pending['evt-1'].reject(new Error('boom'));
    });

    await waitFor(() => expect(toastSpies.error).toHaveBeenCalledTimes(1));
    expect(share).toHaveAccessibleName('Share Game QR');
    expect(share).not.toHaveAttribute('aria-disabled');

    await act(async () => {
      share.click();
    });
    expect(h.getEventInviteToken).toHaveBeenCalledTimes(2);
  });

  it('EQ4: a SUPERSEDED request that fails writes nothing: no toast, and the newest row keeps its in-flight state', async () => {
    renderDay(twoEventDay);
    const [share1, share2] = screen.getAllByRole('button', { name: 'Share Game QR' });

    await act(async () => {
      share1.click();
    });
    await act(async () => {
      share2.click();
    });
    expect(h.getEventInviteToken).toHaveBeenCalledTimes(2);

    await act(async () => {
      pending['evt-1'].reject(new Error('superseded'));
    });

    // POSITIVE signal first (P-6): the developer log fires for every failure, newest or not, so
    // it proves the superseded rejection has settled before anything is read as absent.
    await waitFor(() => expect(loggerSpies.warn).toHaveBeenCalledTimes(1));
    expect(loggerSpies.info).not.toHaveBeenCalled();
    expect(loggerSpies.warn.mock.calls[0][1]).toEqual({ name: 'Error', message: 'superseded' });
    expect(share2).toHaveAccessibleName(BUSY);
    expect(share2).toHaveAttribute('aria-disabled', 'true');
    expect(toastSpies.error).not.toHaveBeenCalled();

    await act(async () => {
      pending['evt-2'].resolve({ invite_url: 'https://example.test/i/evt-2' });
    });
    await waitFor(() => expect(qrProps.current?.isOpen).toBe(true));
    expect(qrProps.current?.url).toBe('https://example.test/i/evt-2');
  });

  it('W1 (W023): the day dialog caps at 80dvh, the dynamic-viewport unit, and the call site wins the merge', () => {
    renderDay(selectedDay);
    const classes = screen.getByRole('dialog').className.split(/\s+/);
    expect(classes).toContain('max-h-[80dvh]');
    expect(classes).not.toContain('max-h-[80vh]');
    expect(classes).not.toContain('max-h-[90dvh]');
  });
});

// 88.9-39 (owner picks F3b for W56, F2c for W57, B2a for R014 / B025): the round-2 day-modal rulings.
describe('EventDayModal — round-2 look (88.9-39)', () => {
  beforeEach(() => {
    h.getEventInviteToken.mockReset();
    h.getEventInviteToken.mockResolvedValue({ invite_url: 'https://example.test/i/abc' });
  });
  afterEach(cleanup);

  function renderEvents(events: unknown[]) {
    render(<EventDayModal selectedDay={{ date: future, events }} onClose={vi.fn()} onEventClick={vi.fn()} />);
  }
  const classesOf = (el: Element) => el.className.split(/\s+/).filter(Boolean);

  it('F3b (88.9): 8px between the tag and the picture, and no picture slot when the night has none', () => {
    const withPicture = { ...upcomingEvent, id: 'evt-pic', Game: { name: 'Catan', image_url: 'https://example.test/catan.jpg' } };
    renderEvents([withPicture]);
    // The container holding the tag column and the picture is the justify-between flex row.
    const container = screen.getByText('Upcoming').closest('.justify-between') as HTMLElement;
    expect(container, 'the tag column and the picture share one justify-between row').not.toBeNull();
    expect(classesOf(container), '8px between the tag column and the picture').toContain('gap-2');
    expect(document.querySelectorAll('.w-16.h-16'), 'one picture for a night with one').toHaveLength(1);
    cleanup();

    // The existing fixture has no image_url: NO slot, not a default glyph (R2E4 empty).
    renderEvents([upcomingEvent]);
    expect(document.querySelectorAll('.w-16.h-16'), 'no picture slot for a night with no picture').toHaveLength(0);
  });

  // AMENDED Phase 88.9-61 (X26, owner 2026-11-12: yes, remove the completed tag): the Completed
  // half of this pin left. A completed night that is still future-dated reads Upcoming like any
  // other future night; only Cancelled reaches the muted pair.
  it('W57 / X26 (88.9): a cancelled night is tagged Cancelled; a completed future night is tagged Upcoming like any future night', () => {
    const cancelled = { ...upcomingEvent, id: 'evt-cancelled', status: 'cancelled', Game: { name: 'Azul' } };
    const completed = { ...upcomingEvent, id: 'evt-completed', status: 'completed', Game: { name: 'Codenames' } };
    renderEvents([cancelled, completed]);
    const cancelledTag = screen.getByText('Cancelled');
    expect(classesOf(cancelledTag), 'Cancelled: the muted fill').toContain('bg-surface-muted');
    expect(classesOf(cancelledTag), 'Cancelled: the secondary ink').toContain('text-content-secondary');
    // MED-80: the tag DESCRIBES the row (aria-describedby), adding to the computed name, never replacing it.
    expect(screen.getByRole('button', { name: /Azul.*Tuesday Crew/ })).toHaveAccessibleDescription('Cancelled');
    // X26: no surface says Completed. The completed future night wears the success Upcoming tag.
    expect(screen.queryByText('Completed'), 'no Completed tag anywhere').toBeNull();
    const codenamesRow = screen.getByRole('button', { name: /Codenames.*Tuesday Crew/ });
    expect(codenamesRow).toHaveAccessibleDescription('Upcoming');
    const upcomingTags = screen.getAllByText('Upcoming');
    expect(upcomingTags, 'exactly the completed future night is tagged Upcoming').toHaveLength(1);
    expect(classesOf(upcomingTags[0])).toContain('bg-status-success-subtle');
    expect(classesOf(upcomingTags[0])).toContain('text-content-status-success');
    cleanup();

    // A scheduled night keeps the shipped Upcoming tag on the success pair (W31 honoured).
    renderEvents([upcomingEvent]);
    const upcoming = screen.getByText('Upcoming');
    expect(classesOf(upcoming)).toContain('bg-status-success-subtle');
    expect(classesOf(upcoming)).toContain('text-content-status-success');
    expect(screen.queryByText(/^(Cancelled|Completed)$/)).toBeNull();
    expect(screen.getByRole('button', { name: rowName })).toHaveAccessibleDescription('Upcoming');
  });

  it('B2a (88.9): on a tinted night the row and Share Game QR take the group-ground halo', () => {
    const tinted = { ...upcomingEvent, id: 'evt-tinted', Group: { name: 'Tuesday Crew', background_color: '#722f37' } };
    renderEvents([tinted]);
    const row = screen.getByRole('button', { name: rowName });
    const card = row.closest('.rounded-lg') as HTMLElement;
    expect(card, 'the row sits inside the event card').not.toBeNull();
    expect(card.style.getPropertyValue('--group-ground'), 'the fixture is tinted').toBe('#722f37');
    expect(classesOf(card)).toContain('[--group-halo:var(--group-ground-light)]');
    expect(classesOf(card)).toContain('dark:[--group-halo:var(--group-ground)]');
    expectRingGround(classesOf(row), 'group', 'the row');
    const share = screen.getByRole('button', { name: 'Share Game QR' });
    expectRingGround(classesOf(share), 'group', 'Share Game QR');
    expect(classesOf(share), 'no dark: utility on the Button').not.toContain('dark:focus-visible:ring-offset-surface-group-halo');
    cleanup();

    // The untinted arm: the key's fallback (the card ground) — no --group-halo set on the card.
    renderEvents([upcomingEvent]);
    const plainCard = screen.getByRole('button', { name: rowName }).closest('.rounded-lg') as HTMLElement;
    expect(plainCard.className).not.toContain('--group-halo');
    expect(plainCard.style.getPropertyValue('--group-ground')).toBe('');
  });

  it('the event row keeps side room between its words and the ring, paid back by a negative margin (89.6-46 ring pin)', () => {
    renderEvents([upcomingEvent]);
    const row = screen.getByRole('button', { name: rowName });
    expectFocusRing(classesOf(row), 'the row');
    // G2: see the ring-day-1 marker in EventDayModal.js.
    for (const token of ['rounded-sm', 'px-1', '-mx-1']) expect(classesOf(row)).toContain(token);
  });
});

// 89.6-28 X42 (D-04, SPEC A2): the row's Share Game QR follows the night page's rule, shown until the
// night is OVER (isNightNotOver), not hidden at the start. The start and length are staged from
// the pinned instant, never seeded dates.
describe('89.6-28 X42 — Share Game QR until the night is over', () => {
  const PIN = new Date('2026-05-10T20:00:00Z');
  const MIN = 60 * 1000;
  beforeEach(() => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.setSystemTime(PIN);
    h.getEventInviteToken.mockReset();
  });
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  function renderStarted(minutesAgo: number, duration: number | null) {
    const start = new Date(PIN.getTime() - minutesAgo * MIN);
    const event = { ...upcomingEvent, id: 'evt-x42', start_date: start.toISOString(), duration_minutes: duration };
    render(<EventDayModal selectedDay={{ date: start, events: [event] }} onClose={vi.fn()} onEventClick={vi.fn()} />);
  }

  it('is present one hour after the start of a 120-minute night', () => {
    renderStarted(60, 120);
    expect(screen.getByRole('button', { name: 'Share Game QR' })).toBeInTheDocument();
  });

  it('is absent 121 minutes after the start of a 120-minute night', () => {
    renderStarted(121, 120);
    expect(screen.getByRole('button', { name: rowName })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Share Game QR' })).toBeNull();
  });

  it('with no stored length is present seven hours after the start (the eight-hour default)', () => {
    renderStarted(7 * 60, null);
    expect(screen.getByRole('button', { name: 'Share Game QR' })).toBeInTheDocument();
  });

  it('with no stored length is absent eight hours and one minute after the start', () => {
    renderStarted(8 * 60 + 1, null);
    expect(screen.getByRole('button', { name: rowName })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Share Game QR' })).toBeNull();
  });
});

// 89.6-28 R-C10: a read that resolves with no invite_url opens no QR box (it would encode nothing);
// the existing failure arm runs instead, its toast and its log, with no new copy.
describe('89.6-28 R-C10 — an empty invite_url opens no QR box', () => {
  beforeEach(() => {
    h.getEventInviteToken.mockReset();
    toastSpies.error.mockClear();
    loggerSpies.warn.mockClear();
    qrProps.current = null;
  });
  afterEach(cleanup);

  it.each([
    ['undefined', {}],
    ["''", { invite_url: '' }],
  ])('invite_url %s: no QR dialog opens and the failure toast shows', async (_label, data) => {
    h.getEventInviteToken.mockResolvedValue(data);
    render(<EventDayModal selectedDay={selectedDay} onClose={vi.fn()} onEventClick={vi.fn()} />);
    const user = userEvent.setup();
    await act(async () => {
      await user.click(screen.getByRole('button', { name: 'Share Game QR' }));
    });
    expect(toastSpies.error).toHaveBeenCalledTimes(1);
    expect(loggerSpies.warn).toHaveBeenCalledWith('Failed to get game invite token', expect.any(Object));
    expect(qrProps.current?.isOpen).toBe(false);
  });
});
