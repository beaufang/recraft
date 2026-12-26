import { FSRS_LEARNING_STATES, type ReviewLogEntry } from './types';

export function serializeReviewLogEntry(entry: ReviewLogEntry): string {
  return JSON.stringify(entry);
}

function isNonNegativeNumber(value: unknown): boolean {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0;
}

function isReviewLogEntry(value: unknown): value is ReviewLogEntry {
  if (!value || typeof value !== 'object') return false;
  const entry = value as Record<string, unknown>;
  return typeof entry.ts === 'string' && Number.isFinite(Date.parse(entry.ts))
    && typeof entry.cardId === 'string' && entry.cardId.trim().length > 0
    && typeof entry.cardPath === 'string' && entry.cardPath.trim().length > 0
    && typeof entry.rating === 'number' && [1, 2, 3, 4].includes(entry.rating)
    && FSRS_LEARNING_STATES.some(state => state === entry.state)
    && isNonNegativeNumber(entry.elapsedDays)
    && isNonNegativeNumber(entry.scheduledDays)
    && (entry.durationMs === undefined || isNonNegativeNumber(entry.durationMs));
}

export function parseReviewLogJsonl(raw: string): ReviewLogEntry[] {
  const entries: ReviewLogEntry[] = [];
  for (const line of raw.split('\n')) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    try {
      const value: unknown = JSON.parse(trimmed);
      if (isReviewLogEntry(value)) entries.push(value);
    } catch {
      // A truncated or corrupt line must not hide subsequent reviews.
    }
  }
  return entries;
}

export function mergeReviewLogs(shards: readonly (readonly ReviewLogEntry[])[]): ReviewLogEntry[] {
  const unique = new Map<string, ReviewLogEntry>();
  for (const shard of shards) {
    for (const entry of shard) {
      const key = entry.ts + '\0' + entry.cardId;
      if (!unique.has(key)) unique.set(key, entry);
    }
  }
  return [...unique.values()].sort((a, b) => Date.parse(a.ts) - Date.parse(b.ts));
}
