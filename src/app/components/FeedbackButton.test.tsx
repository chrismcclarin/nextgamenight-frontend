// Phase 88.6.1 plan 33 — the Send-feedback dialog (FeedbackButton.js, floating variant, the
// instance that hosts the dialog at the layout root).
//
// What this file pins, by describe:
//   1. the failure region (W019, Req 8, D-22, D-42) — one assertive region, mounted EMPTY
//      whenever the form renders, the SAME node carries the failure line afterwards, and an
//      identical second failure is a real text change on that node (the R8 backstop).
//   2. the pressed Submit (D-35, Req 4 and 5) — it stays focusable while it sends (aria-disabled
//      plus a ref latch), refuses a second press, keeps native disabled for the validity half
//      only, and a successful send hands focus to the thank-you line; the field states its own
//      minimum to assistive technology.
//   3. the success timer and late outcomes (W017, Req 11) — closing the dialog clears the 2 s
//      timer and detaches an in-flight send, so neither the old timer nor a late outcome
//      touches a re-opened dialog, and the re-opened dialog is usable at once.
//
// Comment rule for this file: line comments only. A block comment holding a backtick or the
// closing token makes vite:oxc collect ZERO tests while reporting green (FE-TESTING-CONVENTIONS
// CF-9). After every run, read this file's test count and treat 0 as a failure.
import * as React from 'react';
import { render, screen, cleanup, waitFor, within, fireEvent, act } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { expectFocusRingInset } from '@/test-utils/focusRingAssert';

vi.mock('@auth0/nextjs-auth0/client', () => ({
  useUser: () => ({ user: { sub: 'auth0|self', name: 'Self', email: 'self@example.test' }, isLoading: false }),
}));

vi.mock('next/navigation', () => ({
  usePathname: () => '/groupHomePage',
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
}));

// ApiError and plan 07's CSRF predicate stay REAL (C-3): only the writer is replaced.
vi.mock('@/lib/api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/api')>();
  return {
    ...actual,
    feedbackAPI: {
      ...actual.feedbackAPI,
      submitGitHubFeedback: vi.fn(),
    },
  };
});

vi.mock('@sentry/nextjs', () => ({ captureException: vi.fn() }));

import * as Sentry from '@sentry/nextjs';
import { feedbackAPI, ApiError } from '@/lib/api';
import FeedbackButton from './FeedbackButton';
import { FeedbackModalProvider, useFeedbackModal } from './FeedbackModalProvider';

const writer = () => vi.mocked(feedbackAPI.submitGitHubFeedback);

const INTERNAL_LINE = 'Something went wrong on our end. Please try again shortly.';
const UPSTREAM = 'the backend said something quotable';
const FIRST_MESSAGE = 'Something went wrong on this page.';

beforeEach(() => {
  // A default per test, never a factory default: vi.restoreAllMocks() in afterEach must not be
  // able to strip it between tests.
  writer().mockReset();
  writer().mockResolvedValue({ success: true });
  vi.mocked(Sentry.captureException).mockClear();
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

// The floating instance, opened by its FAB (the icon-only "Send feedback" button).
async function openDialog() {
  const user = userEvent.setup();
  render(
    <FeedbackModalProvider>
      <FeedbackButton label="Send feedback" onOpen={vi.fn()} />
    </FeedbackModalProvider>
  );
  await user.click(screen.getByRole('button', { name: 'Send feedback' }));
  const dialog = await screen.findByRole('dialog', { name: 'Send Feedback' });
  return { user, dialog };
}

const textareaIn = (dialog: HTMLElement) =>
  within(dialog).getByPlaceholderText("Tell us what's on your mind...");

// Every live region inside the dialog, and the rule that none sits inside another.
function liveRegionsIn(dialog: HTMLElement): Element[] {
  return Array.from(dialog.querySelectorAll('[aria-live], [role="alert"], [role="status"]'));
}
function hasNestedLiveRegion(dialog: HTMLElement): boolean {
  return liveRegionsIn(dialog).some((el) => {
    const parent = el.parentElement;
    const outer = parent ? parent.closest('[aria-live], [role="alert"], [role="status"]') : null;
    return outer !== null && dialog.contains(outer);
  });
}

// A send held open until the test settles it. Every test that creates one settles it before it
// ends, so no request outlives its test.
function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

const BOX_CLASSES = [
  'bg-status-error-subtle',
  'border-status-error',
  'text-content-status-error',
  'px-4',
  'py-3',
  'rounded-sm',
  'text-sm',
];

describe('FeedbackButton — the failure region (88.6.1-33, W019)', () => {
  it('R1 (W019, AC-24, D-22, R8 empty and adjacency): one assertive region, empty and visually hidden before the send, the SAME node carries the register line after a failure, and Submit is described by it only then', async () => {
    const { user, dialog } = await openDialog();

    // Before any outcome: exactly one alert in the dialog, mounted and EMPTY, sr-only.
    const alerts = within(dialog).getAllByRole('alert');
    expect(alerts).toHaveLength(1);
    const before = alerts[0];
    expect(before).toHaveTextContent('');
    expect(before.textContent).toBe('');
    expect(before.classList.contains('sr-only')).toBe(true);
    expect(within(dialog).getByRole('button', { name: 'Submit' })).not.toHaveAttribute(
      'aria-describedby'
    );

    writer().mockRejectedValueOnce(new ApiError(UPSTREAM, 'internal', 500, {}));
    await user.type(textareaIn(dialog), FIRST_MESSAGE);
    await user.click(within(dialog).getByRole('button', { name: 'Submit' }));

    // POSITIVE signal first: the register line is on screen.
    await within(dialog).findByText(INTERNAL_LINE);
    const after = within(dialog).getByRole('alert');
    // Node identity (C-6): a change to a mounted region, not the mount of a new one.
    expect(after).toBe(before);
    expect(after).toHaveTextContent(INTERNAL_LINE);
    expect(after.classList.contains('sr-only')).toBe(false);
    for (const cls of BOX_CLASSES) expect(after.classList.contains(cls)).toBe(true);

    // Submit is described by the region while it holds a message.
    const submit = within(dialog).getByRole('button', { name: 'Submit' });
    expect(after.id).not.toBe('');
    expect(submit.getAttribute('aria-describedby')).toBe(after.id);
    expect(document.getElementById(after.id)).toBe(after);

    // The backend's own string never reaches the dialog.
    expect(within(dialog).queryByText(new RegExp(UPSTREAM))).toBeNull();
    expect(dialog.textContent).not.toContain(UPSTREAM);

    // Adjacency: still exactly one alert, and no live region inside another.
    expect(within(dialog).getAllByRole('alert')).toHaveLength(1);
    expect(hasNestedLiveRegion(dialog)).toBe(false);
  });

  it('R2 (R8 idempotency backstop): the same failure twice is a real text change on the SAME region node, so it is announced again', async () => {
    const { user, dialog } = await openDialog();
    const region = within(dialog).getByRole('alert');

    writer().mockRejectedValueOnce(new ApiError(UPSTREAM, 'internal', 500, {}));
    await user.type(textareaIn(dialog), FIRST_MESSAGE);
    await user.click(within(dialog).getByRole('button', { name: 'Submit' }));
    await within(dialog).findByText(INTERNAL_LINE);
    expect(within(dialog).getByRole('alert')).toBe(region);

    const records: MutationRecord[] = [];
    const observer = new MutationObserver((list) => records.push(...list));
    observer.observe(region, { childList: true, characterData: true, subtree: true });
    try {
      writer().mockRejectedValueOnce(new ApiError(UPSTREAM, 'internal', 500, {}));
      await user.click(within(dialog).getByRole('button', { name: 'Submit' }));
      // POSITIVE signal: the observer saw at least one text mutation on the region.
      await waitFor(() => expect(records.length).toBeGreaterThanOrEqual(1));
      await within(dialog).findByText(INTERNAL_LINE);
    } finally {
      observer.disconnect();
    }
    const after = within(dialog).getByRole('alert');
    expect(after).toBe(region);
    expect(after).toHaveTextContent(INTERNAL_LINE);
    expect(writer()).toHaveBeenCalledTimes(2);
  });
});

describe('FeedbackButton — the pressed Submit (88.6.1-33, D-35, Req 4 and 5)', () => {
  const LONG_ENOUGH = 'A message that is long enough.';
  const THANKS = 'Thanks! Your feedback has been submitted.';

  it('G1a rule 1 (88.9): Submit keeps its label + spinner while busy (R4 concurrency), is aria-disabled and NOT natively disabled, and stays so after a second press; it is released when the first send settles', async () => {
    const held = deferred<unknown>();
    writer().mockImplementationOnce(() => held.promise);
    const { user, dialog } = await openDialog();
    await user.type(textareaIn(dialog), LONG_ENOUGH);
    await user.click(within(dialog).getByRole('button', { name: 'Submit' }));

    // Rule 1 (88.9-45): the label stays, the house spinner joins it, the suffix is heard.
    const busy = within(dialog).getByRole('button', { name: 'Submit, submitting' });
    expect(busy).toHaveTextContent('Submit');
    await waitFor(() => expect(busy.querySelectorAll('[data-slot="spinner"]')).toHaveLength(1)); // AMENDED Phase 88.9-54 (R-C3b): waits for the 200 ms appear
    expect(busy).toHaveAttribute('aria-disabled', 'true');
    expect(busy).not.toHaveAttribute('disabled');

    await user.click(busy);
    const stillBusy = within(dialog).getByRole('button', { name: 'Submit, submitting' });
    expect(stillBusy).toHaveAttribute('aria-disabled', 'true');
    expect(stillBusy).not.toHaveAttribute('disabled');

    await act(async () => {
      held.reject(new ApiError('x', 'internal', 500, {}));
    });
    const released = await within(dialog).findByRole('button', { name: 'Submit' });
    expect(released).not.toHaveAttribute('aria-disabled');
    expect(released).toBeEnabled();
    // CONFIRM-ONLY in jsdom (C-11: jsdom never blurs a disabled element, so this would also
    // hold against the native attribute). The real-browser proof is e2e/feedback-submit.spec.ts.
    expect(document.activeElement).toBe(released);
  });

  it('G1b (R4 idempotency, the latch): a forced form submit and a second press while pending send no second request', async () => {
    const held = deferred<unknown>();
    writer().mockImplementationOnce(() => held.promise);
    const { user, dialog } = await openDialog();
    await user.type(textareaIn(dialog), LONG_ENOUGH);
    await user.click(within(dialog).getByRole('button', { name: 'Submit' }));

    const form = dialog.querySelector('form');
    expect(form).not.toBeNull();
    fireEvent.submit(form as HTMLFormElement);
    fireEvent.click(within(dialog).getByRole('button', { name: 'Submit, submitting' }));
    expect(writer()).toHaveBeenCalledTimes(1);

    await act(async () => {
      held.resolve({ success: true });
    });
    await within(dialog).findByText(THANKS);
    expect(writer()).toHaveBeenCalledTimes(1);
  });

  it('G2 (rule of KIND, confirm-only): the validity half stays native — 9 characters disable Submit with no aria-disabled, the 10th enables it', async () => {
    const { user, dialog } = await openDialog();
    await user.type(textareaIn(dialog), '123456789');
    const submit = within(dialog).getByRole('button', { name: 'Submit' });
    expect(submit).toBeDisabled();
    expect(submit).not.toHaveAttribute('aria-disabled');
    await user.type(textareaIn(dialog), '0');
    expect(within(dialog).getByRole('button', { name: 'Submit' })).toBeEnabled();
  });

  it('G3 (Req 5 / AC-14, R5 adjacency and the R5 ordering backstop): focus stays on Submit while the send is held, and moves to the thank-you line only after the success commits', async () => {
    const held = deferred<unknown>();
    writer().mockImplementationOnce(() => held.promise);
    const { user, dialog } = await openDialog();
    await user.type(textareaIn(dialog), LONG_ENOUGH);
    await user.click(within(dialog).getByRole('button', { name: 'Submit' }));

    // Ordering: nothing moves before the outcome.
    expect(document.activeElement).toBe(within(dialog).getByRole('button', { name: 'Submit, submitting' }));

    await act(async () => {
      held.resolve({ success: true });
    });
    // POSITIVE signal: the thank-you line is in the DOM and holds focus.
    await waitFor(() => expect(document.activeElement).toBe(screen.getByText(THANKS)));
    const target = screen.getByText(THANKS);
    expect(document.activeElement).not.toBe(screen.getByRole('dialog'));
    expect(document.activeElement).not.toBe(document.body);
    expect(target.tagName).toBe('P');
  });

  it('G4 (review r2 #189): the textarea is described by the character counter, so the minimum is heard on the field; Submit is not described by the counter', async () => {
    const { dialog } = await openDialog();
    const textarea = within(dialog).getByLabelText('Feedback');
    expect(textarea).toBe(textareaIn(dialog));
    expect(textarea).toHaveAccessibleDescription(/10 minimum/);
    const describedBy = textarea.getAttribute('aria-describedby');
    expect(describedBy).toBeTruthy();
    const counter = document.getElementById(describedBy as string);
    expect(counter).not.toBeNull();
    expect(counter).toHaveTextContent('0 characters (10 minimum)');
    // With no failure shown Submit carries no description at all: the counter's id never lands
    // on it (its description is the failure region's alone, and only while it holds a message).
    expect(within(dialog).getByRole('button', { name: 'Submit' })).not.toHaveAttribute(
      'aria-describedby'
    );
  });
});

// Phase 89.6-25 (owner pick F4, 2026-11-22): Send Feedback's Submit sits in the Body, so its row
// takes the Modal footer's container variant itself: it wraps when it does not fit and stacks full
// width below the 12rem dialog container
describe('FeedbackButton — F4 in the Body (89.6-25)', () => {
  it('89.6-25 F4: the Send Feedback submit row wraps and stacks full width below the 12rem dialog container', async () => {
    const { dialog } = await openDialog();
    const row = within(dialog).getByRole('button', { name: 'Submit' }).parentElement as HTMLElement;
    expect(row).toHaveClass('flex-wrap', 'justify-end', '@max-[12rem]/dialog:flex-col', '@max-[12rem]/dialog:items-stretch');
  });
});

describe('FeedbackButton — the success timer and late outcomes (88.6.1-33, W017)', () => {
  const FIRST = 'A first message, sent before closing.';
  const SECOND = 'A second message, typed after reopening.';
  const THANKS = 'Thanks! Your feedback has been submitted.';

  // The provider's own open state is the positive "closed" signal, read before any absence.
  function Probe() {
    const { isOpen } = useFeedbackModal();
    return <span data-testid="probe">{isOpen ? 'open' : 'closed'}</span>;
  }

  // Fake timers in the FeedbackModals.test.tsx R2 #34 idiom; the caller restores real timers.
  function setup() {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    render(
      <FeedbackModalProvider>
        <Probe />
        <FeedbackButton label="Send feedback" onOpen={vi.fn()} />
      </FeedbackModalProvider>
    );
    const open = async () => {
      await user.click(screen.getByRole('button', { name: 'Send feedback' }));
      const dialog = await screen.findByRole('dialog', { name: 'Send Feedback' });
      expect(screen.getByTestId('probe')).toHaveTextContent('open');
      return dialog;
    };
    const closeWithEscape = async () => {
      await user.keyboard('{Escape}');
      await waitFor(() => expect(screen.getByTestId('probe')).toHaveTextContent('closed'));
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    };
    return { user, open, closeWithEscape };
  }

  it('T1 (W017, R11 concurrency): the 2 s timer of a send made before closing never closes the re-opened dialog or wipes its new draft', async () => {
    try {
      const { user, open, closeWithEscape } = setup();
      let dialog = await open();
      await user.type(textareaIn(dialog), FIRST);
      await user.click(within(dialog).getByRole('button', { name: 'Submit' }));
      await screen.findByText(THANKS);

      await closeWithEscape();
      dialog = await open();
      await user.type(textareaIn(dialog), SECOND);
      await vi.advanceTimersByTimeAsync(3000);

      expect(screen.getByTestId('probe')).toHaveTextContent('open');
      dialog = screen.getByRole('dialog', { name: 'Send Feedback' });
      expect(textareaIn(dialog)).toHaveValue(SECOND);
      expect(screen.queryByText(THANKS)).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it('T2 (confirm-only): left open, the success panel still closes itself after 2 s, and the next open shows an empty form', async () => {
    try {
      const { user, open } = setup();
      let dialog = await open();
      await user.type(textareaIn(dialog), FIRST);
      await user.click(within(dialog).getByRole('button', { name: 'Submit' }));
      await screen.findByText(THANKS);

      await vi.advanceTimersByTimeAsync(2100);
      await waitFor(() => expect(screen.getByTestId('probe')).toHaveTextContent('closed'));

      dialog = await open();
      expect(within(dialog).getByRole('button', { name: 'Submit' })).toBeInTheDocument();
      expect(textareaIn(dialog)).toHaveValue('');
    } finally {
      vi.useRealTimers();
    }
  });

  it('T3a (R11 ordering; Prohibition R1/R9/R11): a send still in flight when the dialog closed shows no busy state in the re-opened dialog, and its late success paints nothing over the new draft', async () => {
    try {
      const held = deferred<unknown>();
      writer().mockImplementationOnce(() => held.promise);
      const { user, open, closeWithEscape } = setup();
      let dialog = await open();
      await user.type(textareaIn(dialog), FIRST);
      await user.click(within(dialog).getByRole('button', { name: 'Submit' }));
      expect(within(dialog).getByRole('button', { name: 'Submit, submitting' })).toBeInTheDocument();

      await closeWithEscape();
      dialog = await open();
      // The old send is still held: the re-opened dialog must not claim to be sending it.
      expect(within(dialog).queryByRole('button', { name: 'Submit, submitting' })).toBeNull();
      const submit = within(dialog).getByRole('button', { name: 'Submit' });
      expect(submit).not.toHaveAttribute('aria-disabled');

      await user.type(textareaIn(dialog), SECOND);
      expect(within(dialog).getByRole('button', { name: 'Submit' })).toBeEnabled();

      await act(async () => {
        held.resolve({ success: true });
      });
      await act(async () => {});
      expect(screen.queryByText(THANKS)).toBeNull();
      expect(textareaIn(dialog)).toHaveValue(SECOND);

      await vi.advanceTimersByTimeAsync(3000);
      expect(screen.getByTestId('probe')).toHaveTextContent('open');
      expect(screen.getByRole('dialog', { name: 'Send Feedback' })).toBeInTheDocument();
    } finally {
      vi.useRealTimers();
    }
  });

  it('T3b: in the re-opened dialog a press sends the new draft, and the stale send settling does not clear the new send busy state', async () => {
    try {
      const first = deferred<unknown>();
      const second = deferred<unknown>();
      writer().mockImplementationOnce(() => first.promise);
      writer().mockImplementationOnce(() => second.promise);
      const { user, open, closeWithEscape } = setup();
      let dialog = await open();
      await user.type(textareaIn(dialog), FIRST);
      await user.click(within(dialog).getByRole('button', { name: 'Submit' }));

      await closeWithEscape();
      dialog = await open();
      await user.type(textareaIn(dialog), SECOND);
      await user.click(within(dialog).getByRole('button', { name: 'Submit' }));

      expect(writer()).toHaveBeenCalledTimes(2);
      expect((writer().mock.calls[1][0] as { text: string }).text).toBe(SECOND);
      expect(within(dialog).getByRole('button', { name: 'Submit, submitting' })).toHaveAttribute(
        'aria-disabled',
        'true'
      );

      // The STALE first send settles; its finally must not release the new send.
      await act(async () => {
        first.resolve({ success: true });
      });
      await act(async () => {});
      expect(within(dialog).getByRole('button', { name: 'Submit, submitting' })).toHaveAttribute(
        'aria-disabled',
        'true'
      );
      expect(screen.queryByText(THANKS)).toBeNull();

      await act(async () => {
        second.resolve({ success: true });
      });
      expect(await screen.findByText(THANKS)).toBeInTheDocument();
    } finally {
      vi.useRealTimers();
    }
  });

  it('T4 (late failure): a send that fails after its dialog closed writes no error into the re-opened dialog, and is still reported to Sentry once', async () => {
    try {
      const held = deferred<unknown>();
      writer().mockImplementationOnce(() => held.promise);
      const { user, open, closeWithEscape } = setup();
      let dialog = await open();
      await user.type(textareaIn(dialog), FIRST);
      await user.click(within(dialog).getByRole('button', { name: 'Submit' }));

      await closeWithEscape();
      dialog = await open();

      await act(async () => {
        held.reject(new ApiError('x', 'internal', 500, {}));
      });
      await act(async () => {});
      // POSITIVE signal first: the stale failure WAS processed (it reached the capture).
      await waitFor(() => expect(Sentry.captureException).toHaveBeenCalledTimes(1));
      const region = within(dialog).getByRole('alert');
      expect(region.textContent).toBe('');
      expect(region.classList.contains('sr-only')).toBe(true);
      expect(Sentry.captureException).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });
});

// 88.9-52 R5 (owner 2026-11-17, pick Always): the floating button is a fixed 56px at every text
// size and sits just above the footer's copyright line everywhere. jsdom performs no layout, so
// these pin the class tokens the size and the position are made of; the rendered numbers are the
// capture's (57px and 104px off the bottom in the mock, 8px above the copyright line).
describe('R5 (88.9-52): the floating feedback button is a fixed size and is raised above the copyright line', () => {
  const renderFab = () => {
    render(
      <FeedbackModalProvider>
        <FeedbackButton label="Send feedback" onOpen={vi.fn()} />
      </FeedbackModalProvider>
    );
    return screen.getByRole('button', { name: 'Send feedback' });
  };
  const tokens = (el: Element) => (el.getAttribute('class') ?? '').split(/\s+/).filter(Boolean);

  it('R5 size: every size, floor and offset on the button is written in px, and its padding is the zero-padding square', () => {
    const fab = renderFab();
    const cls = tokens(fab);
    for (const token of ['w-[56px]', 'h-[56px]', 'min-w-[56px]', 'min-h-[56px]', 'right-[24px]']) {
      expect(cls, token).toContain(token);
    }
    // The unlayered zero-padding class: the 16px side padding .btn carries is in rem and would
    // widen a 56px box to 64px at doubled text.
    expect(cls).toContain('btn-icon-square');
    // No size, floor or inset left on the rem scale (w-14 is 112px at doubled text).
    const remSized = cls.filter((token) => /^(min-)?[wh]-\d/.test(token) || /^(bottom|right)-\d/.test(token));
    expect(remSized).toEqual([]);
    const icon = fab.querySelector('svg');
    expect(tokens(icon as Element)).toEqual(['w-[24px]', 'h-[24px]']);
    // Kept: the position model and the tier (DECISION Phase 87.8 D-09/D-10).
    expect(cls).toContain('fixed');
    expect(cls).toContain('z-30');
  });

  // 88.9-52 R4 C4 (owner 2026-11-18: "When it switches to the menu, we should just let the menu
  // hold the feedback button and lose it on the main screen, like the phone does"). From md the
  // header falls back to its phone-menu form while its strip is under 40rem (R4 S2 / B4 / D5), and
  // while it does the floating button is not drawn; the menu's Send feedback row is the entry.
  // The button cannot read the header's container (it is outside it), so it reads a container
  // of its own that is the same width by construction: a zero-height box fixed across the bottom
  // of the screen. jsdom resolves no container query, so this pins the tokens and holds the
  // width to the header's; the rendered proof is e2e/touch-targets.spec.ts (the R21 and R5 tests).
  it('R4 C4: from md the floating button is not drawn while the header is in its menu form: its own full-width container, switched at the header width', async () => {
    const fab = renderFab();
    const toggle = fab.parentElement as HTMLElement;
    const container = toggle.parentElement as HTMLElement;
    // The DEC-2 wrapper keeps its phone rule and gains the header's condition.
    expect(tokens(toggle)).toEqual(['hidden', 'md:block', 'md:@max-[40rem]/fab:hidden']);
    // The container: fixed across the bottom edge, no height, the button's own tier. Whether or
    // not a browser makes a query container the containing block of a fixed descendant, the
    // button lands in the same place (the box's bottom and right edges are the screen's).
    expect(tokens(container).sort()).toEqual(['@container/fab', 'bottom-0', 'fixed', 'h-0', 'inset-x-0', 'z-30'].sort());
    expect(container.children).toHaveLength(1);
    // The button itself is unchanged (R5).
    expect(tokens(fab)).toEqual(expect.arrayContaining(['fixed', 'z-30', 'right-[24px]', 'bottom-[calc(3rem+8px+env(safe-area-inset-bottom,0px))]']));
    // LOCKSTEP with the header: one width, the one every /header: token carries.
    const { readFileSync } = await import('node:fs');
    const { resolve } = await import('node:path');
    const header = readFileSync(resolve(process.cwd(), 'src/app/Header.js'), 'utf8');
    const headerWidths = new Set(
      [...header.matchAll(/className=(?:"|\{`)[^"`]*?md:@(?:min|max)-\[([^\]]+)\]\/header:/g)].map((m) => m[1]),
    );
    expect(headerWidths.size, 'the header switches at more than one width, or none was found').toBe(1);
    const fabWidth = /^md:@max-\[([^\]]+)\]\/fab:hidden$/.exec(tokens(toggle)[2])?.[1];
    expect(fabWidth).toBe([...headerWidths][0]);
    // The header strip is full width (the same width as a box fixed from edge to edge).
    expect(header).toMatch(/className="w-full h-16 [^"]*@container\/header"/);
  });

  it('R5 position: the bottom offset is the footer copyright line top (3rem) plus an 8px gap plus the safe area', () => {
    const fab = renderFab();
    expect(tokens(fab)).toContain('bottom-[calc(3rem+8px+env(safe-area-inset-bottom,0px))]');
  });

  it('R5 lockstep: the 3rem in the offset is the footer bottom padding, the centring of the line in the link row, and the line itself', async () => {
    const { readFileSync } = await import('node:fs');
    const { resolve } = await import('node:path');
    const footer = readFileSync(resolve(process.cwd(), 'src/app/components/Footer.js'), 'utf8');
    // 1rem: the bottom padding of each footer's inner wrapper (two footers).
    expect(footer.match(/className="max-w-\[100rem\] mx-auto px-4 py-4"/g)?.length).toBe(2);
    // 2.75rem row (the 44px links) around a 1.25rem line (text-sm): (2.75 - 1.25) / 2 = 0.75rem
    // under the line, then the 1.25rem line. 1 + 0.75 + 1.25 = 3rem.
    expect(footer.match(/className="flex flex-col md:flex-row md:flex-wrap items-center justify-between gap-3 text-sm text-content-muted"/g)?.length).toBe(2);
    expect(footer).toContain('className="min-h-11 inline-flex items-center');
    expect(1 + (2.75 - 1.25) / 2 + 1.25).toBe(3);
    // 88.9-52 R4 S1: the 3rem only holds while the copyright is ONE line, so from md it may not
    // break (two footers). When the row breaks instead, the copyright group has the last line to
    // itself: 1rem of padding, the group (the BGG mark's box), the 1.25rem line centred in it.
    // AMENDED Phase 89.6-43 (bgg-floor): the mark's box is the BGG link, at least 44px tall (it was a
    // 2.5rem wrapper). 44px is 2.75rem at ordinary text and fewer rem at any larger text, so the
    // line's top is at most 1 + (2.75 - 1.25) / 2 + 1.25 = 3rem, the 3rem the offset is built on (it
    // was 2.875rem). The group may also wrap (the mark above the copyright, when the two do not fit
    // one line): the copyright is then the group's last line, its top at 1 + 1.25 = 2.25rem.
    expect(footer.match(/className="flex flex-wrap items-center justify-center gap-3 md:ms-auto md:whitespace-nowrap"/g)?.length).toBe(2);
    expect(1 + (2.75 - 1.25) / 2 + 1.25).toBeLessThanOrEqual(3);
    expect(1 + 1.25).toBeLessThanOrEqual(3);
    // The link group stops 8px short of the button's box: 24px inset + 56px + 8px, less the
    // footer's own 1rem side padding (two footers). 24 and 56 are the button's own px classes.
    expect(footer.match(/md:max-w-\[calc\(100%_-_88px_\+_1rem\)\]/g)?.length).toBe(2);
    expect(24 + 56 + 8).toBe(88);
  });
});

// DECISION Phase 89.6-46 (ring-menu-row-3) in FeedbackButton.js: the phone menu row rounds its
// inset ring's corners only while focused.
describe('Phase 89.6-46 — the phone menu Feedback row ring', () => {
  it('the row draws the inset house ring with a 4px corner while focused, and stays square at rest (89.6-46 ring pin)', () => {
    render(<FeedbackButton variant="row" label="Feedback" onOpen={vi.fn()} />);
    const row = screen.getByRole('button', { name: 'Send feedback' });
    const tokens = row.className.split(/\s+/);
    expectFocusRingInset(tokens, 'the menu row');
    expect(tokens, 'the corner rounds while the row holds keyboard focus').toContain('focus-visible:rounded-sm');
    expect(tokens, 'the full-bleed row stays square at rest').not.toContain('rounded-sm');
  });
});
