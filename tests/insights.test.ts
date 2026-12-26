import { describe, expect, it } from 'vitest';
import {
  DEFAULT_SETTINGS as settings, dayDate, fitRequest, indexHistory, insights, mergeReviewLogs, parseReviewLogJsonl,
  prepareTraining, studyDay, validateFit, type ReviewLogEntry,
} from '../src/core';
import { card, now, review, scope } from './core-fixtures';

function event(name: string, time: Date, patch: Partial<ReviewLogEntry> = {}): ReviewLogEntry {
  return { cardId: 'id-' + name, cardPath: 'old/' + name + '.md', ts: time.toISOString(), rating: 3,
    state: 'review', durationMs: 15000, scheduledDays: 1, elapsedDays: 1, ...patch };
}
const ago = (n: number) => new Date(2026, 11, 26 - n, 8);

describe('learning insights', () => {
  it('anchors dates across midnight and year boundaries to local rollover', () => {
    const early = new Date(2027, 0, 1, 3, 59);
    const start = new Date(2027, 0, 1, 4);
    expect(studyDay(early, 4)).toBe(studyDay(start, 4) - 1);
    expect(dayDate(studyDay(early, 4))).toEqual(new Date(2026, 11, 31, 12));
    expect(studyDay(early, 3)).toBe(studyDay(start, 4));
  });

  it('separates learning from recall, filters idle time, and compares disjoint windows', () => {
    const items = [event('a', ago(14)), event('a', ago(7)), event('a', ago(6), { rating: 1 }),
      event('a', ago(5), { rating: 1, durationMs: 620000 }), event('a', ago(4), { state: 'relearning' }),
      event('a', ago(1), { rating: 2, durationMs: undefined }), event('a', now, { state: 'new' })];
    const report = insights(indexHistory([card('a')], items, settings, now), 7, '');
    expect(report.stats).toMatchObject({ count: 5, reviews: 3, recalled: 1, retention: 1 / 3, timed: 3, duration: 45000 });
    expect(report.previous.count).toBe(1);
    expect(report.difficult).toMatchObject([{ attempts: 3, missed: 2 }]);
    expect(report.series[6]?.retention).toBeNull();
    expect(report.dates[0]?.rows).toEqual([expect.objectContaining({ entry: items[2] })]);
  });

  it('does not match by path, count a duplicate identity, or leak a future event', () => {
    const cards = [card('A'), card('B'), card('C', { id: 'id-B' })];
    const index = indexHistory(cards, [event('B', now), event('missing', now, { cardPath: 'A.md' }),
      event('A', ago(-2)), event('A', now)], settings, now);
    expect(index).toMatchObject({ unmatched: 2, future: 1 });
    expect(index.rows.map(r => r.card.title)).toEqual(['A']);
  });

  it('counts a card once globally across tags, links and mirrored scopes', () => {
    const cards = [card('A', { tags: ['Dev/API'], links: ['team/API'] }), card('B', { tags: ['Dev'], links: ['API'] })];
    const index = indexHistory(cards, [event('A', now), event('B', now)], {
      ...settings, savedScopes: [scope('s', { links: ['API'] })],
    }, now);
    expect(index.topics.has('link:api')).toBe(false);
    expect(insights(index, 30, 'saved:s').stats.count).toBe(2);
    expect(insights(index, 30, 'tag:dev').stats.count).toBe(2);
    expect(insights(index, 30, 'tag:dev/api').stats.count).toBe(1);
    expect(insights(index, 30, '').stats.count).toBe(2);
  });

  it('includes backlog today and scheduled steps, respecting pauses and explicit boundaries', () => {
    const cards = [card('A', { fsrs: review() }), card('new'), card('B', { status: 'paused', fsrs: review() }),
      card('C', { fsrs: review({ due: ago(-6).toISOString(), state: 'learning' }) }),
      card('D', { fsrs: review({ due: ago(-7).toISOString() }) }),
      card('E', { tags: ['hold'], fsrs: review() })];
    const config = { ...settings, savedScopes: [scope('pause', { tags: ['hold'] }, { paused: true })] };
    const report = insights(indexHistory(cards, [], config, now), 90, '');
    expect(report.week.map(b => b.length)).toEqual([1, 0, 0, 0, 0, 0, 1]);
    expect(report.stability).toEqual([0, 0, 3, 0]);
    expect(report.series).toHaveLength(15);
    expect(indexHistory(cards, [], { ...config, vacationMode: true }, now).scheduled).toEqual([]);
  });

  it('reports old path-only rows separately and removes contradictory events across time zones', () => {
    const row = event('A', now);
    const report = { invalid: 0, legacy: 0, conflicts: 0, duplicates: 0 };
    const raw = [JSON.stringify(row), JSON.stringify({ ...row, cardId: undefined }), '{'].join('\n');
    expect(parseReviewLogJsonl(raw, report)).toEqual([row]);
    const copy = { ...row, ts: row.ts.replace('Z', '+00:00') };
    expect(mergeReviewLogs([[row, copy], [{ ...copy, rating: 1 }, row]], report)).toEqual([]);
    expect(report).toEqual({ invalid: 1, legacy: 1, conflicts: 1, duplicates: 1 });
  });
});

describe('personalization data', () => {
  function training(size: number) {
    const cards = Array.from({ length: size }, (_, i) => card(String(i), {
      fsrs: review({ reps: 7, lastReview: ago(0).toISOString() }),
    }));
    const logs = Array.from({ length: 7 }, (_, i) => cards.map(c =>
      event(c.title, ago(6 - i), { state: i === 0 ? 'new' : 'review' }))).flat();
    return indexHistory(cards, logs, settings, now).rows;
  }

  it('holds out recent study days and sends only deltas, dates and grades for each card', () => {
    const data = prepareTraining(training(100));
    expect(data).toMatchObject({ training: 500, validation: 100, ready: true, skipped: 0 });
    expect(data.sequences[0]?.map(point => point.delta)).toEqual([0, 1, 1, 1, 1, 1, 1]);
    expect(JSON.stringify(data)).not.toContain('.md');
    expect(prepareTraining(training(99)).ready).toBe(false);
  });

  it('rejects histories with missing first, middle, or last records', () => {
    const rows = training(1);
    for (const index of [0, 3, 6]) expect(prepareTraining(rows.filter((_, i) => i !== index)).skipped).toBe(1);
    rows[2]!.entry = { ...rows[2]!.entry, elapsedDays: 9 };
    expect(prepareTraining(rows).skipped).toBe(1);
  });

  it('rejects invalid model output or non-finite losses', () => {
    const request = fitRequest(prepareTraining([]), settings);
    const result = { weights: request.weights, baseline: .6, candidate: .5 };
    expect(validateFit(result, request)).toEqual(result);
    for (const patch of [{ weights: Array(21).fill(999) }, { weights: [1] }, { candidate: NaN }]) {
      expect(() => validateFit({ ...result, ...patch }, request)).toThrow();
    }
  });
});
