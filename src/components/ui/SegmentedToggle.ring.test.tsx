import * as React from 'react';
import { render, screen, cleanup } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { SegmentedToggle } from './SegmentedToggle';
import { expectFocusRing } from '@/test-utils/focusRingAssert';

afterEach(() => cleanup());

// 89.6-46 (ring-segmented-1): the census read the joined (square) corners of every segment, so the
// house ring drew square corners there in every cell (the Browse More sort pair, D23 and
// D23-loading; the calendar Month | List switch). Each joined corner rounds only while its segment
// holds keyboard focus; the pill's own full ends and the resting joints are unchanged.
describe('SegmentedToggle ring', () => {
  it('each segment keeps the house ring, and its joined corners round to 4px only while it holds keyboard focus (89.6-46 ring pin)', () => {
    render(
      <SegmentedToggle
        label="Calendar view"
        options={[
          { value: 'month', label: 'Month' },
          { value: 'week', label: 'Week' },
          { value: 'list', label: 'List' },
        ]}
        value="month"
        onChange={() => undefined}
      />
    );
    const [first, middle, last] = screen.getAllByRole('button').map((b) => b.className.split(/\s+/));
    for (const tokens of [first, middle, last]) expectFocusRing(tokens, 'a segment');
    expect(first, 'the first segment: full left end, focus-only right corners').toEqual(expect.arrayContaining(['rounded-l-full', 'focus-visible:rounded-r-sm']));
    expect(middle, 'a middle segment: focus-only corners on all four').toContain('focus-visible:rounded-sm');
    expect(last, 'the last segment: full right end, focus-only left corners').toEqual(expect.arrayContaining(['rounded-r-full', 'focus-visible:rounded-l-sm']));
    for (const tokens of [first, middle, last]) {
      expect(tokens, 'no segment rounds its joints at rest').not.toEqual(expect.arrayContaining(['rounded-sm']));
      expect(tokens).not.toContain('rounded-r-sm');
      expect(tokens).not.toContain('rounded-l-sm');
    }
  });
});
