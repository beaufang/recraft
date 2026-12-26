import { describe, expect, it } from 'vitest';
import { mergeReviewLogs, parseReviewLogJsonl, serializeReviewLogEntry, type ReviewLogEntry } from '../src/core';

const entry: ReviewLogEntry = {
  ts: '2026-12-26T09:00:00.000Z', cardPath: '复习/Voice.md', rating: 3, state: 'review',
  elapsedDays: 3.5, scheduledDays: 7, durationMs: 1200,
};

describe('review log codec', () => {
  it('round trips Unicode and escaped characters without any physical line breaks', () => {
    const special = { ...entry, cardPath: '卡片/"A"\nB.md' };
    const line = serializeReviewLogEntry(special);
    expect(line).not.toMatch(/[\r\n]/);
    expect(parseReviewLogJsonl(line)).toEqual([special]);
  });

  it('skips blank, truncated and structurally invalid lines while recovering later entries', () => {
    const later = { ...entry, ts: '2026-12-27T00:00:00Z', durationMs: undefined };
    const invalid = [
      { ts: 'invalid' }, { cardPath: '' }, { rating: 0 }, { rating: 1.5 }, { state: 'other' },
      { elapsedDays: '2' }, { scheduledDays: null }, { durationMs: -1 },
    ].map(fields => JSON.stringify({ ...entry, ...fields }));
    const raw = [
      '\uFEFF' + serializeReviewLogEntry(entry), '', '  ', 'null', '[]', '{}', '{"ts":', ...invalid,
      serializeReviewLogEntry(later), 'garbage',
    ].join('\r\n');
    expect(parseReviewLogJsonl(raw)).toEqual([entry, later]);
    expect(parseReviewLogJsonl('')).toEqual([]);
  });

  it('deduplicates by timestamp and path across shards and sorts by actual time', () => {
    const earlier = { ...entry, ts: '2026-12-26T13:00:00+08:00' };
    const sameTime = { ...entry, cardPath: 'Other.md' };
    const shard = [entry, earlier];
    expect(mergeReviewLogs([shard, [], [sameTime, entry, earlier]])).toEqual([earlier, entry, sameTime]);
    expect(shard).toEqual([entry, earlier]);
    expect(mergeReviewLogs([])).toEqual([]);
  });
});
