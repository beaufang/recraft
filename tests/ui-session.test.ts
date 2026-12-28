import { describe, expect, it } from 'vitest';
import { buildReviewQueue, DEFAULT_SETTINGS, matchesScopeRule } from '../src/core';
import { makeKeyPointKeys, sessionPool, sessionProgress } from '../src/ui/session';
import { createScopeId, parseScopeFields } from '../src/ui/scopes';
import { card, now, review, scope } from './core-fixtures';

const all = { kind: 'all' } as const;
const due = new Date(now.getTime() + 60_000);
const step = review({ state: 'learning', due: due.toISOString(), learningStep: 1 });
const learner = card('Short', { fsrs: step, tags: ['focus'] });
const reviewed = new Map([[learner.path, step]]);

describe('review session', () => {
  it('keys checks by text and duplicate occurrence through edits and reordering', () => {
    const keys = makeKeyPointKeys(['A', 'B', 'A']);
    const hits = new Set([keys[0], keys[2]]);
    expect(keys[0]).not.toEqual(keys[2]);
    expect(makeKeyPointKeys(['B', 'A', 'A']).map(key => hits.has(key))).toEqual([false, true, true]);
    expect(makeKeyPointKeys(['A', 'B', 'C']).map(key => hits.has(key))).toEqual([true, false, false]);
  });

  it('waits for an exact step and never resurrects a remotely deleted learning step', () => {
    const cards = [card('New'), learner];
    const pool = sessionPool(cards, DEFAULT_SETTINGS, all, now, reviewed, new Map());
    expect(pool.ready.map(item => item.card.title)).toEqual(['New']);
    expect(pool.waiting[0]?.fsrs?.learningStep).toBe(1);
    const later = sessionPool(cards, DEFAULT_SETTINGS, all, due, reviewed, new Map());
    expect(later.waiting).toEqual([]);
    expect(later.ready[0]?.card.fsrs?.learningStep).toBe(1);

    const stepDeletedRemotely = card('Short', { fsrs: { ...step, learningStep: undefined } });
    const afterRemoteDelete = sessionPool([stepDeletedRemotely], DEFAULT_SETTINGS, all, due, reviewed, new Map());
    expect(afterRemoteDelete.ready[0]?.card.fsrs?.learningStep).toBeUndefined();
  });

  it('uses the new state after a remote review and never brings a paused step forward', () => {
    const changed = card('Short', { fsrs: { ...step, lastReview: now.toISOString(), learningStep: undefined } });
    expect(sessionPool([changed], DEFAULT_SETTINGS, all, due, reviewed, new Map())
      .ready[0]?.card.fsrs?.learningStep).toBeUndefined();
    const paused = { ...DEFAULT_SETTINGS, savedScopes: [scope('s', { tags: ['focus'] }, { paused: true })] };
    expect(sessionPool([learner], paused, all, now, reviewed, new Map()).waiting).toEqual([]);
    expect(sessionPool([learner], DEFAULT_SETTINGS, { kind: 'tag', tag: 'other' }, now, reviewed, new Map())
      .waiting).toEqual([]);
    expect(sessionPool([learner], { ...DEFAULT_SETTINGS, vacationMode: true }, all, now, reviewed, new Map())
      .waiting).toEqual([]);
  });

  it('honors a new star even when the original session order put that card last', () => {
    const first = card('A');
    const starred = card('Z', { priority: 'high' });
    const order = new Map([[first.path, 0], [starred.path, 1]]);
    const pool = sessionPool([first, starred], DEFAULT_SETTINGS, all, now, reviewed, order);
    expect(pool.ready.map(item => item.card)).toEqual([starred, first]);
  });

  it('does not continually push an interleaved new card back as reviews are completed', () => {
    const cards = [card('A', { fsrs: review() }), card('B', { fsrs: review() }), card('New')];
    const settings = { ...DEFAULT_SETTINGS, newCardInterleaveRatio: 1 };
    const order = new Map(buildReviewQueue(cards, settings, now).items.map((item, i) => [item.card.path, i]));
    const pool = sessionPool(cards.slice(1), settings, all, now, new Map(), order);
    expect(pool.ready.map(item => item.card.title)).toEqual(['New', 'B']);
  });

  it('measures progress against the displayed time or available cards within the budget', () => {
    expect(sessionProgress({ kind: 'count', limit: 10 }, 5, 12, 0).ratio).toBe(0.5);
    expect(sessionProgress({ kind: 'minutes', limit: 5 }, 12, 8, 150_000).ratio).toBe(0.5);
    expect(sessionProgress({ kind: 'unlimited' }, 2, 6, 0).ratio).toBe(0.25);
    expect(sessionProgress({ kind: 'unlimited' }, 0, 0, 0).ratio).toBe(0);
    expect(sessionProgress({ kind: 'count', limit: 10 }, 1, 0, 0)).toEqual({ ratio: 1, counter: '1 / 1' });
    expect(sessionProgress({ kind: 'count', limit: 9 }, 4, 1, 0)).toEqual({ ratio: 0.8, counter: '4 / 5' });
  });
});

describe('scope editor', () => {
  it('keeps spaces, nested tags and equals signs in property values', () => {
    const rule = parseScopeFields('[[Topic A]]，[[B]]', '#api, #ui', 'Cards/', 'type=example\nquery = id=42');
    expect(matchesScopeRule(card('Cards/Example', {
      links: ['Topic A'], tags: ['api/tools'], properties: { type: 'example', query: 'id=42' },
    }), rule)).toBe(true);
  });
  it('rejects broken property filters instead of making a scope global', () => {
    for (const input of ['key', '=value', 'type =  ']) expect(() => parseScopeFields('', '', '', input)).toThrow();
  });
  it('generates unique non-empty scope ids safely', () => {
    const first = createScopeId();
    const second = createScopeId();
    expect(first.length).toBeGreaterThan(8);
    expect(second.length).toBeGreaterThan(8);
    expect(first).not.toBe(second);
  });
});
