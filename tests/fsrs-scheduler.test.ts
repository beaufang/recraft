import { describe, expect, it } from 'vitest';
import {
  applyReview,
  computeRetrievability,
  isCardDue,
  previewReview,
  type FsrsCardState,
} from '../src/core';

describe('fsrs-scheduler (FSRS-6)', () => {
  const baseNow = new Date('2026-12-26T09:00:00.000Z');

  it('schedules a brand-new lazy card across all four ratings', () => {
    const preview = previewReview(null, 'card-1', baseNow, { enableFuzz: false });

    expect(preview[1].nextState.reps).toBe(1);
    expect(preview[3].nextState.reps).toBe(1);
    expect(preview[4].nextState.stability).toBeGreaterThan(preview[1].nextState.stability);
    expect(new Date(preview[4].nextState.due).getTime()).toBeGreaterThan(
      new Date(preview[1].nextState.due).getTime(),
    );
  });

  it('computes retrievability and flags leeches when lapses cross threshold', () => {
    const mature: FsrsCardState = {
      due: '2026-12-26T00:00:00.000Z',
      state: 'review',
      stability: 10,
      difficulty: 6.5,
      reps: 6,
      lapses: 3,
      lastReview: '2026-12-16T09:00:00.000Z',
    };

    const r = computeRetrievability(mature, baseNow);
    expect(r).toBeGreaterThan(0.8);
    expect(r).toBeLessThan(0.95);

    const forgotten = applyReview(mature, 'card-leech', 1, baseNow, {
      enableFuzz: false,
      leechThreshold: 4,
    });
    expect(forgotten.nextState.lapses).toBe(4);
    expect(forgotten.isLeech).toBe(true);
  });

  it('respects study day rollover for review cards and exact timestamps for learning cards', () => {
    const reviewDueTonight: FsrsCardState = {
      due: new Date(2026, 11, 26, 23, 30, 0).toISOString(),
      state: 'review',
      stability: 4,
      difficulty: 5,
      reps: 2,
      lapses: 0,
      lastReview: new Date(2026, 11, 22, 23, 30, 0).toISOString(),
    };
    const morning = new Date(2026, 11, 26, 8, 30, 0);
    expect(isCardDue(reviewDueTonight, morning, 4)).toBe(true);

    const learningInTenMin: FsrsCardState = {
      ...reviewDueTonight,
      state: 'learning',
      due: new Date(2026, 11, 26, 8, 40, 0).toISOString(),
    };
    expect(isCardDue(learningInTenMin, morning, 4)).toBe(false);
    expect(isCardDue(learningInTenMin, new Date(2026, 11, 26, 8, 41, 0), 4)).toBe(true);
  });
});
