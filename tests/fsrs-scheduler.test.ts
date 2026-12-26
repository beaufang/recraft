import { describe, expect, it } from 'vitest';
import {
  applyReview,
  computeRetrievability,
  getStudyDayStart,
  isCardDue,
  isCardOverdue,
  difficultyBand,
  previewReview,
  splitInterval,
  type FsrsCardState,
} from '../src/core';
import { review } from './core-fixtures';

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

  it.each([
    [4, 2, false],
    [5, 2, true],
    [4, 0, true],
    [6, 3, true],
  ] as const)('steps leech warnings from %i lapses with step %i', (lapses, leechStep, expected) => {
    const state = review({ lapses });
    const options = { enableFuzz: false, leechThreshold: 4, leechStep };
    const outcome = applyReview(state, 'leech', 1, baseNow, options);
    expect(outcome.nextState.lapses).toBe(lapses + 1);
    expect(outcome.isLeech).toBe(expected);
    expect(previewReview(state, 'leech', baseNow, options)[1]).toEqual(outcome);
  });

  it('defaults to two lapses per warning and never warns without another lapse', () => {
    expect(applyReview(review({ lapses: 4 }), 'a', 1, baseNow).isLeech).toBe(false);
    expect(applyReview(review({ lapses: 5 }), 'b', 1, baseNow).isLeech).toBe(true);
    expect(applyReview(review({ lapses: 6 }), 'c', 3, baseNow).isLeech).toBe(false);
  });

  it('anchors to the previous local date until the exact rollover, across years', () => {
    const before = new Date(2027, 0, 1, 3, 59, 59, 999);
    expect(getStudyDayStart(before, 4)).toEqual(new Date(2026, 11, 31, 4));
    expect(before.getMilliseconds()).toBe(999);
    const at = new Date(2027, 0, 1, 4);
    expect(getStudyDayStart(at, 4)).toEqual(at);
    expect(getStudyDayStart(before, 0)).toEqual(new Date(2027, 0, 1));
  });

  it('only marks reviews strictly before this study day as overdue', () => {
    const morning = new Date(2026, 11, 26, 9);
    const boundary = new Date(2026, 11, 26, 4);
    const old = review({ due: new Date(boundary.getTime() - 1).toISOString() });
    expect(isCardOverdue(old, morning)).toBe(true);
    expect(isCardOverdue(old, morning, 3)).toBe(false);
    expect(isCardOverdue(review({ due: boundary.toISOString() }), morning)).toBe(false);
    expect(isCardOverdue(review({ due: morning.toISOString() }), morning)).toBe(false);
    expect(isCardOverdue(review({ due: 'bad' }), morning)).toBe(false);
    expect(isCardOverdue(null, morning)).toBe(false);
    for (const state of ['new', 'learning', 'relearning'] as const) {
      expect(isCardOverdue({ ...old, state }, morning)).toBe(false);
    }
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

describe('splitInterval', () => {
  const from = new Date(2026, 11, 26, 8, 0, 0);
  const at = (minutes: number) => new Date(from.getTime() + minutes * 60_000);

  it('picks the largest unit that keeps the amount readable', () => {
    expect(splitInterval(from, at(0))).toEqual({ amount: 1, unit: 'minute' });
    expect(splitInterval(from, at(45))).toEqual({ amount: 45, unit: 'minute' });
    expect(splitInterval(from, at(3 * 60))).toEqual({ amount: 3, unit: 'hour' });
    expect(splitInterval(from, at(20 * 1440))).toEqual({ amount: 20, unit: 'day' });
    expect(splitInterval(from, at(45 * 1440))).toEqual({ amount: 1.5, unit: 'month' });
    expect(splitInterval(from, at(400 * 1440))).toEqual({ amount: 1.1, unit: 'year' });
  });
});

describe('difficultyBand', () => {
  it('reads the FSRS difficulty in three bands', () => {
    expect(difficultyBand(1)).toBe('easy');
    expect(difficultyBand(3.99)).toBe('easy');
    expect(difficultyBand(4)).toBe('fair');
    expect(difficultyBand(7)).toBe('fair');
    expect(difficultyBand(7.01)).toBe('hard');
    expect(difficultyBand(10)).toBe('hard');
    expect(difficultyBand(Number.NaN)).toBe('fair');
  });
});
