import { getStudyDayStart } from './fsrs-scheduler';
import { projectKey, linkTarget, mirroredTopic, resolveCardPolicy, tagName } from './scope-engine';
import type { CardRecord, RecraftSettings, ReviewLogEntry } from './types';

export const MIN_RECALL_SAMPLE = 20;
export type Period = 7 | 30 | 90;

// Use local calendar dates instead of dividing elapsed milliseconds across DST boundaries.
export function studyDay(time: Date, hour: number): number {
  const date = getStudyDayStart(time, hour);
  return Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / 86400000;
}

export function dayDate(day: number): Date {
  const utc = new Date(day * 86400000);
  return new Date(utc.getUTCFullYear(), utc.getUTCMonth(), utc.getUTCDate(), 12);
}

export interface HistoryRow {
  card: CardRecord;
  entry: ReviewLogEntry;
  day: number;
}

export interface TopicGroup {
  key: string;
  name: string;
  ids: Set<string>;
}

export function indexHistory(cards: readonly CardRecord[], entries: readonly ReviewLogEntry[],
  settings: RecraftSettings, now: Date) {
  const today = studyDay(now, settings.dayRolloverHour);
  const unique = new Map<string, CardRecord | null>();
  for (const card of cards) unique.set(card.id, unique.has(card.id) ? null : card);
  const rows: HistoryRow[] = [];
  let unmatched = 0;
  let future = 0;
  for (const entry of entries) {
    const card = unique.get(entry.cardId);
    if (!card) { unmatched++; continue; }
    const date = new Date(entry.ts);
    if (date > now) { future++; continue; }
    rows.push({ card, entry, day: studyDay(date, settings.dayRolloverHour) });
  }
  const topics = new Map<string, TopicGroup>();
  const savedNames = new Map(settings.savedScopes.map(s => [s.id, s.name]));
  const mirrored = new Set(settings.savedScopes.map(s => mirroredTopic(s.rule)?.key));
  const tags = new Set(cards.flatMap(c => c.tags.map(t => tagName(t).toLowerCase())));
  const links = new Set(cards.flatMap(c => c.links.map(t => linkTarget(t).toLowerCase())));
  const scheduled: { card: CardRecord; index: number }[] = [];
  const inventory: CardRecord[] = [];
  for (const card of unique.values()) {
    if (!card) continue;
    inventory.push(card);
    const policy = resolveCardPolicy(card, settings);
    function add(key: string, name: string, id: string) {
      if (mirrored.has(key)) return;
      let group = topics.get(key);
      if (!group) {
        group = { key, name, ids: new Set() };
        topics.set(key, group);
      }
      group.ids.add(id);
    }
    for (const id of policy.matchedScopeIds) add('saved:' + id, savedNames.get(id)!, card.id);
    for (const name of card.projects ?? []) add(projectKey(name), '项目 · ' + name, card.id);
    for (const raw of card.tags) {
      let tag = tagName(raw);
      while (tag) {
        if (tags.has(tag.toLowerCase())) add('tag:' + tag.toLowerCase(), '#' + tag, card.id);
        const slash = tag.lastIndexOf('/');
        if (slash < 0) break;
        tag = tag.slice(0, slash);
      }
    }
    for (const raw of card.links) {
      const link = linkTarget(raw);
      if (!link) continue;
      add('link:' + link.toLowerCase(), '[[' + link + ']]', card.id);
      const file = link.slice(link.lastIndexOf('/') + 1);
      if (file !== link && links.has(file.toLowerCase())) add('link:' + file.toLowerCase(), '[[' + file + ']]', card.id);
    }
    if (card.status !== 'active' || !card.fsrs || card.fsrs.state === 'new' || card.fsrsError || policy.isPausedByScope) continue;
    const index = Math.max(0, studyDay(new Date(card.fsrs.due), settings.dayRolloverHour) - today);
    if (index < 7) scheduled.push({ card, index });
  }
  scheduled.sort((a, b) => Date.parse(a.card.fsrs!.due) - Date.parse(b.card.fsrs!.due));
  return { today, rows, inventory, topics, scheduled, unmatched, future };
}

export type HistoryIndex = ReturnType<typeof indexHistory>;

export function summarize(rows: readonly HistoryRow[]) {
  let reviews = 0, recalled = 0, duration = 0, timed = 0;
  const dates = new Set<number>();
  for (const { entry, day } of rows) {
    dates.add(day);
    if (entry.state === 'review') {
      reviews++;
      if (entry.rating > 1) recalled++;
    }
    // Long idle periods (e.g. a phone was put away) should not dominate the forecast.
    if (entry.durationMs !== undefined && entry.durationMs > 0 && entry.durationMs <= 600000) {
      duration += entry.durationMs;
      timed++;
    }
  }
  return { count: rows.length, reviews, recalled, timed, duration, days: dates.size,
    retention: reviews ? recalled / reviews : null };
}

export function insights(index: HistoryIndex, period: Period, topicKey: string) {
  const { today, rows, scheduled, inventory, topics } = index;
  const ids = topics.get(topicKey)?.ids;
  const includes = (card: CardRecord) => !topicKey || ids?.has(card.id);
  const previous: HistoryRow[] = [];
  const current: HistoryRow[] = [];
  const byCard = new Map<string, HistoryRow[]>();
  const dates = Array.from({ length: period }, (_, i) => ({ day: today - period + 1 + i, rows: [] as HistoryRow[] }));
  for (const row of rows) {
    if (row.day <= today - period * 2) continue;
    if (row.day > today - period) {
      const group = byCard.get(row.card.id) ?? [];
      group.push(row);
      byCard.set(row.card.id, group);
    }
    if (!includes(row.card)) continue;
    if (row.day <= today - period) previous.push(row);
    else {
      current.push(row);
      dates[row.day - today + period - 1]!.rows.push(row);
    }
  }
  const comparison = [...topics.values()].map(topic => {
    const subset: HistoryRow[] = [];
    for (const id of topic.ids) for (const row of byCard.get(id) ?? []) subset.push(row);
    return { ...topic, ...summarize(subset) };
  }).sort((a, b) => b.duration - a.duration || b.count - a.count || a.name.localeCompare(b.name));
  const size = period === 7 ? 1 : period === 30 ? 3 : 6;
  const series = Array.from({ length: period / size }, (_, i) => {
    const start = today - period + 1 + i * size;
    return { start, end: start + size - 1, ...summarize(dates.slice(i * size, (i + 1) * size).flatMap(d => d.rows)) };
  });
  const stability = [0, 0, 0, 0];
  for (const card of inventory) {
    if (!includes(card) || card.status !== 'active' || card.fsrs?.state !== 'review' || card.fsrsError) continue;
    const s = card.fsrs.stability;
    stability[s < 3 ? 0 : s < 7 ? 1 : s < 30 ? 2 : 3]!++;
  }
  const difficult = [...byCard.values()].filter(group => includes(group[0]!.card)).map(group => {
    const stats = summarize(group);
    return { card: group[0]!.card, attempts: stats.reviews, missed: stats.reviews - stats.recalled };
  }).filter(x => x.missed >= 2).sort((a, b) => b.missed - a.missed || a.attempts - b.attempts);
  const week = Array.from({ length: 7 }, () => [] as CardRecord[]);
  for (const { card, index: i } of scheduled) if (includes(card)) week[i]!.push(card);
  return { today, comparison, current, dates, series, week, stability, difficult,
    stats: summarize(current), previous: summarize(previous) };
}

export type InsightReport = ReturnType<typeof insights>;
