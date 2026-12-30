import { describe, expect, it } from 'vitest';
import {
  appendCardLog, collectCardReviewLogs, mergeReviewLogs, parseCardLog, removeLastMatchingCardLog,
  serializeCardLogEntry, type CardLogEntry, type ReviewLogEntry,
} from '../src/core';
import { card, review } from './core-fixtures';

const base: CardLogEntry = {
  ts: '2026-12-26T09:00:00.123Z', rating: 3, state: 'review',
  elapsedDays: 3.5, scheduledDays: 7, durationMs: 1200,
};

describe('card frontmatter sr_log codec', () => {
  it('round trips every learning state, grade and optional duration at millisecond precision', () => {
    const entries: CardLogEntry[] = [
      { ts: '2026-12-20T08:00:00.001Z', rating: 1, state: 'new', elapsedDays: 0, scheduledDays: 0 },
      { ts: '2026-12-20T08:10:00.050Z', rating: 2, state: 'learning', elapsedDays: 0.01, scheduledDays: 1, durationMs: 850 },
      { ts: '2026-12-21T08:10:00.999Z', rating: 3, state: 'review', elapsedDays: 1, scheduledDays: 4.5, durationMs: 0 },
      { ts: '2026-12-25T10:00:00.000Z', rating: 4, state: 'relearning', elapsedDays: 4.08, scheduledDays: 12, durationMs: 3400 },
    ];
    const encoded = entries.map(serializeCardLogEntry).join(';');
    expect(encoded).not.toMatch(/[\r\n]/);
    expect(parseCardLog(encoded, 'card-1')).toEqual(entries.map(item => ({ ...item, cardId: 'card-1' })));
  });

  it('silently skips corrupted segments while preserving valid entries and forward-compatible trailing fields', () => {
    const good1 = serializeCardLogEntry(base);
    const future = `${Date.parse('2026-12-27T09:00:00.000Z')},4,r,1,14,2500,v2meta,extra`;
    const futureNoDuration = `${Date.parse('2026-12-28T09:00:00.000Z')},2,e,1,2,,futureFlag`;
    const corrupted = [
      '', '   ', 'garbage', 'not-ts,3,r,1,2', '1735560658123,5,r,1,2', '1735560658123,0,r,1,2',
      '1735560658123,3,x,1,2', '1735560658123,3,r,-1,2', '1735560658123,3,r,1,NaN',
      '1735560658123,3,r,1,2,-5', '1735560658123,3,r,1',
    ];
    const raw = [good1, ...corrupted, future, futureNoDuration].join(';');

    expect(parseCardLog(raw, 'card-1')).toEqual([
      { ...base, cardId: 'card-1' },
      { ts: '2026-12-27T09:00:00.000Z', cardId: 'card-1', rating: 4, state: 'review', elapsedDays: 1, scheduledDays: 14, durationMs: 2500 },
      { ts: '2026-12-28T09:00:00.000Z', cardId: 'card-1', rating: 2, state: 'relearning', elapsedDays: 1, scheduledDays: 2 },
    ]);
    expect(parseCardLog(null, 'card-1')).toEqual([]);
    expect(parseCardLog(42, 'card-1')).toEqual([]);
    expect(parseCardLog(['bad'], 'card-1')).toEqual([]);

    // Self-healing append drops bad segments, keeps valid & forward-compatible segments verbatim.
    const next: CardLogEntry = { ts: '2026-12-29T09:00:00.000Z', rating: 3, state: 'review', elapsedDays: 1, scheduledDays: 6 };
    const healed = appendCardLog(raw, next);
    expect(healed).toBe([good1, future, futureNoDuration, serializeCardLogEntry(next)].join(';'));
  });

  it('resets unrecoverable values or inert new card residual logs cleanly on append', () => {
    const fresh = serializeCardLogEntry(base);
    expect(appendCardLog('totally-broken;also-broken', base)).toBe(fresh);
    expect(appendCardLog(['not-a-string'], base)).toBe(fresh);
    expect(appendCardLog(12345, base)).toBe(fresh);
    const stale = serializeCardLogEntry({ ...base, ts: '2025-01-01T00:00:00.000Z' });
    expect(appendCardLog(stale, base, true)).toBe(fresh);
  });

  it('removes only the matching trailing entry on undo while healing bad segments', () => {
    const first = serializeCardLogEntry(base);
    const secondEntry: CardLogEntry = { ...base, ts: '2026-12-27T09:00:00.000Z', rating: 1 };
    const second = serializeCardLogEntry(secondEntry);
    expect(removeLastMatchingCardLog(`${first};broken;${second}`, secondEntry.ts)).toBe(first);
    expect(removeLastMatchingCardLog(`${first};${second}`, '2026-12-28T00:00:00.000Z')).toBe(`${first};${second}`);
    expect(removeLastMatchingCardLog(first, base.ts)).toBeUndefined();
    expect(removeLastMatchingCardLog('broken', base.ts)).toBeUndefined();
    expect(removeLastMatchingCardLog(['not-string'], base.ts)).toBeUndefined();
  });

  it('deduplicates, drops contradictory same-moment entries, and ignores inert new card residual logs', () => {
    const entry: ReviewLogEntry = { ...base, cardId: 'id-A' };
    const sameMoment = { ...entry, ts: '2026-12-26T17:00:00.123+08:00' };
    expect(mergeReviewLogs([[entry, sameMoment], [{ ...sameMoment, rating: 1 }]])).toEqual([]);

    const inertWithStale = card('New', { rawLog: serializeCardLogEntry(base), fsrs: null });
    const reviewed = card('Old', { fsrs: review(), rawLog: `${serializeCardLogEntry(base)};${serializeCardLogEntry(base)}` });
    const graduated = card('Done', { status: 'graduated', fsrs: review(), rawLog: serializeCardLogEntry({ ...base, ts: '2026-12-25T09:00:00.000Z' }) });
    expect(collectCardReviewLogs([inertWithStale, reviewed, graduated])).toEqual([
      { ...base, ts: '2026-12-25T09:00:00.000Z', cardId: 'id-Done' },
      { ...base, cardId: 'id-Old' },
    ]);
  });
});
