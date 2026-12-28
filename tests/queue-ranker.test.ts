import { describe, expect, it } from 'vitest';
import { buildReviewQueue, DEFAULT_SETTINGS, isBudgetReached } from '../src/core';
import { card, now, review, scope, today } from './core-fixtures';

const settings = {
  ...DEFAULT_SETTINGS,
  savedScopes: [
    scope('focus', { tags: ['focus'] }, { priority: 'high' }),
    scope('later', { tags: ['later'] }, { priority: 'low' }),
    scope('hold', { tags: ['hold'] }, { paused: true }),
  ],
};
const step = card('step', { fsrs: review({ state: 'learning', due: now.toISOString() }) });
const due = card('due', { fsrs: review({ due: today.toISOString() }) });
const overdue = card('overdue', { fsrs: review() });
const fresh = card('fresh');

describe('review queue', () => {
  it('places due steps first by time, excludes future steps and reviews, and counts all tiers', () => {
    const future = new Date(now.getTime() + 60_000).toISOString();
    const queue = buildReviewQueue([
      due, fresh, step, overdue,
      card('past', { fsrs: review({ state: 'relearning' }) }),
      card('later', { fsrs: review({ state: 'learning', due: future }) }),
      card('tomorrow', { fsrs: review({ due: new Date(2026, 11, 27, 4).toISOString() }) }),
    ], settings, now);
    expect(queue.items.map(item => item.card.title)).toEqual(['past', 'step', 'overdue', 'due', 'fresh']);
    expect(queue.items[0]).toMatchObject({ isShortTermDue: true, isNew: false });
    expect(queue.items.at(-1)).toMatchObject({ isShortTermDue: false, isNew: true });
    expect(queue).toMatchObject({ shortTermCount: 2, dueReviewCount: 2, newCardCount: 1, overdueReviewCount: 1 });
  });

  it('peaks near the target and still gives forgotten cards a positive score', () => {
    const ancient = card('ancient', {
      tags: ['later'], fsrs: review({ lastReview: new Date(2015, 0, 1).toISOString(), stability: 1 }),
    });
    const focused = card('focused', { tags: ['focus'], fsrs: review() });
    const justSeen = card('just seen', { fsrs: review({ lastReview: now.toISOString() }) });
    const { items } = buildReviewQueue([ancient, justSeen, due, focused], settings, now);
    expect(items.map(item => item.card.title)).toEqual(['focused', 'due', 'just seen', 'ancient']);
    expect(items[0]).toMatchObject({ retrievability: 0.9, effectiveRetention: 0.9, urgencyScore: 1.6 });
    expect(items[1]?.urgencyScore).toBeCloseTo(1);
    expect(items[2]?.urgencyScore).toBeCloseTo(0.5);
    expect(items[3]?.urgencyScore).toBeGreaterThan(0);
  });

  it('uses the effective target, breaking equal scores by due time and then path', () => {
    const { items } = buildReviewQueue([
      due, overdue, card('a', { fsrs: review() }), card('b', { fsrs: review(), retentionOverride: 0.8 }),
    ], settings, now);
    expect(items.map(item => item.card.title)).toEqual(['a', 'overdue', 'due', 'b']);
    expect(items.at(-1)?.urgencyScore).toBeCloseTo(0.5);
  });

  it('interleaves ranked new cards only after review cards and appends leftovers', () => {
    const cards = [
      ...['a', 'b', 'c', 'd'].map(title => card(title, { fsrs: review() })),
      step, fresh, card('z', { tags: ['focus'] }), card('aa', { tags: ['later'] }),
      card('e', { fsrs: review({ state: 'new', due: new Date(2027, 0, 1).toISOString() }) }),
    ];
    const titles = (ratio: number) => buildReviewQueue(cards, { ...settings, newCardInterleaveRatio: ratio }, now)
      .items.map(item => item.card.title);
    expect(titles(2)).toEqual(['step', 'a', 'b', 'z', 'c', 'd', 'e', 'fresh', 'aa']);
    expect(titles(0)).toEqual(['step', 'a', 'b', 'c', 'd', 'z', 'e', 'fresh', 'aa']);
  });

  it('filters by lifecycle, session exclusions and pause policy, including overlapping topics', () => {
    const shared = card('shared', { tags: ['hold', 'focus'] });
    const cards = [shared, due, fresh, card('paused', { status: 'paused' }),
      ...(['draft', 'rewrite', 'graduated'] as const).map(status => card(status, { status }))];
    const global = buildReviewQueue(cards, settings, now, { excludePaths: new Set([due.path]) });
    expect(global.pausedCount).toBe(2);
    expect(global.items.map(item => item.card)).toEqual([fresh]);
    const options = { scope: { kind: 'saved', scopeId: 'focus' } } as const;
    expect(buildReviewQueue(cards, settings, now, options).items.map(item => item.card)).toEqual([shared]);
    expect(buildReviewQueue(cards, { ...settings, vacationMode: true }, now, options).items).toEqual([]);
    expect(buildReviewQueue(cards, settings, now, { scope: { kind: 'saved', scopeId: 'hold' } }).items).toEqual([]);
  });

  it('allocates limited slots to eligible stars without changing FSRS targets or scope priority', () => {
    const star = card('z', { priority: 'high', tags: ['later'], fsrs: review() });
    const other = card('a', { tags: ['focus'], fsrs: review() });
    const cards = [other, star, fresh, card('starred new', { priority: 'high' }),
      card('future', { priority: 'high', fsrs: review({ due: new Date(2027, 0, 1).toISOString() }) }),
      card('paused', { priority: 'high', tags: ['hold'] }), card('draft', { priority: 'high', status: 'draft' })];
    const queue = buildReviewQueue(cards, settings, now, { budget: { kind: 'count', limit: 1 } });
    expect(queue.items.map(item => item.card)).toEqual([star]);
    expect(queue.items[0]).toMatchObject({ effectiveRetention: 0.9, priority: 'low' });
    expect(queue).toMatchObject({ dueReviewCount: 2, newCardCount: 2 });
    expect(buildReviewQueue(cards, settings, now).items.map(item => item.card.title))
      .toEqual(['z', 'starred new', 'a', 'fresh']);
  });

  it('keeps due learning steps first and respects existing urgency among starred cards', () => {
    const star = card('star', { priority: 'high', fsrs: review() });
    const learn = card('learn', { priority: 'high', fsrs: step.fsrs });
    const focus = card('focus', { priority: 'high', fsrs: review(), tags: ['focus'] });
    const queue = buildReviewQueue([star, due, learn, focus, step], settings, now);
    expect(queue.items.map(item => item.card)).toEqual([learn, step, focus, star, due]);
  });

  it('applies only count budgets at build time without shrinking pool totals', () => {
    const cards = [step, due, overdue, fresh];
    const queue = buildReviewQueue(cards, settings, now, { budget: { kind: 'count', limit: 2 } });
    expect(queue.items.map(item => item.card)).toEqual([step, overdue]);
    expect(queue).toMatchObject({ dueReviewCount: 2, newCardCount: 1, overdueReviewCount: 1, shortTermCount: 1 });
    expect(buildReviewQueue(cards, settings, now, { budget: { kind: 'count', limit: 0 } }).items).toHaveLength(0);
    expect(buildReviewQueue(cards, settings, now, { budget: { kind: 'minutes', limit: 1 } }).items).toHaveLength(4);
  });
});

describe('session budget', () => {
  it('stops at the exact time or count limit, and never for unlimited', () => {
    const minute = { kind: 'minutes', limit: 1 } as const;
    expect(isBudgetReached(minute, 10, now, new Date(now.getTime() + 59_999))).toBe(false);
    expect(isBudgetReached(minute, 0, now, new Date(now.getTime() + 60_000))).toBe(true);
    expect(isBudgetReached({ kind: 'count', limit: 3 }, 2, today, now)).toBe(false);
    expect(isBudgetReached({ kind: 'count', limit: 3 }, 3, today, now)).toBe(true);
    expect(isBudgetReached({ kind: 'unlimited' }, 100, today, now)).toBe(false);
  });
});
