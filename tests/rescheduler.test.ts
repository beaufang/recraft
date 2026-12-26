import { describe, expect, it } from 'vitest';
import { DEFAULT_SETTINGS, planSmoothReschedule } from '../src/core';
import { card, now, review, scope, today } from './core-fixtures';

const settings = {
  ...DEFAULT_SETTINGS,
  dailyRescheduleCap: 2,
  savedScopes: [
    scope('focus', { tags: ['focus'] }, { priority: 'high' }),
    scope('later', { tags: ['later'] }, { priority: 'low' }),
    scope('hold', { tags: ['hold'] }, { paused: true }),
  ],
};
const old = card('old', { fsrs: review() });

describe('smooth reschedule', () => {
  it('selects active, unpaused overdue reviews only and keeps the original state intact', () => {
    const cards = [
      old,
      card('paused', { status: 'paused', fsrs: review() }),
      card('hold', { tags: ['hold'], fsrs: review() }),
      card('today', { fsrs: review({ due: today.toISOString() }) }),
      card('future', { fsrs: review({ due: new Date(2027, 0, 1).toISOString() }) }),
      card('lazy'),
      card('damaged', { fsrs: review(), fsrsError: 'invalid' }),
      ...(['learning', 'relearning', 'new'] as const).map(state => card(state, { fsrs: review({ state }) })),
    ];
    const original = structuredClone(cards);
    const plan = planSmoothReschedule(cards, settings, now);
    expect(plan.moves).toEqual([{
      cardPath: old.path, title: old.title, priority: 'normal', previousDue: old.fsrs?.due,
      nextDue: today.toISOString(), dayOffset: 0,
    }]);
    expect(cards).toEqual(original);
    expect(plan).toMatchObject({ totalOverdue: 1, totalDays: 1, dailyCap: 2 });
  });

  it('orders by focus first and then target proximity, respecting the daily cap', () => {
    const cards = [
      card('low', { tags: ['later'], fsrs: review() }),
      old,
      card('far', { tags: ['focus'], fsrs: review({ stability: 0.1 }) }),
      card('near', { tags: ['focus'], fsrs: review() }),
      card('off-target', { retentionOverride: 0.75, fsrs: review() }),
    ];
    const plan = planSmoothReschedule(cards, settings, now);
    expect(plan.buckets.map(bucket => bucket.cards.map(move => move.title))).toEqual([
      ['near', 'far'], ['old', 'off-target'], ['low'],
    ]);
    expect(plan.moves.map(move => move.dayOffset)).toEqual([0, 0, 1, 1, 2]);
    expect(plan.moves).toEqual(plan.buckets.flatMap(bucket => bucket.cards));
    expect(plan).toMatchObject({ totalOverdue: 5, dailyCap: 2, totalDays: 3 });
  });

  it('clamps the cap and uses local calendar anchors before rollover across a year boundary', () => {
    const before = new Date(2027, 0, 1, 5, 59);
    const plan = planSmoothReschedule([old, card('b', { fsrs: review() })],
      { ...settings, dayRolloverHour: 6 }, before, { dailyCap: 0 });
    expect(plan.dailyCap).toBe(1);
    expect(plan.buckets.map(bucket => bucket.dateLabel)).toEqual(['2026-12-31', '2027-01-01']);
    expect(plan.moves.map(move => move.nextDue)).toEqual([
      new Date(2026, 11, 31, 6).toISOString(), new Date(2027, 0, 1, 6).toISOString(),
    ]);
  });

  it('applies explicit topic rules and yields an empty plan on vacation', () => {
    const shared = card('shared', { tags: ['hold', 'focus'], fsrs: review() });
    const options = { scope: { kind: 'tag', tag: 'focus' } } as const;
    expect(planSmoothReschedule([old, shared], settings, now, options).moves.map(m => m.title)).toEqual(['shared']);
    expect(planSmoothReschedule([old, shared], { ...settings, vacationMode: true }, now, options)).toEqual({
      scope: options.scope, moves: [], buckets: [], totalDays: 0, dailyCap: 2, totalOverdue: 0,
    });
  });

  it('retains the local rollover hour on consecutive days across spring clock changes', () => {
    const before = new Date(2027, 2, 13, 12);
    const plan = planSmoothReschedule([old, card('b', { fsrs: review() })], settings, before, { dailyCap: 1 });
    expect(plan.moves.map(move => move.nextDue)).toEqual([
      new Date(2027, 2, 13, 4).toISOString(), new Date(2027, 2, 14, 4).toISOString(),
    ]);
  });
});
