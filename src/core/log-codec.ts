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

export function parseReviewLogJsonl(raw: string, report?: { invalid: number; legacy: number }): ReviewLogEntry[] {
  const entries: ReviewLogEntry[] = [];
  for (const line of raw.split('\n')) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    try {
      const value: unknown = JSON.parse(trimmed);
      if (isReviewLogEntry(value)) entries.push(value);
      else if (report && value && typeof value === 'object' && !('cardId' in value)
        && isReviewLogEntry({ ...value, cardId: 'legacy' })) report.legacy++;
      else if (report) report.invalid++;
    } catch {
      if (report) report.invalid++;
    }
  }
  return entries;
}

export interface ReviewHistory {
  entries: ReviewLogEntry[];
  files: number;
  failed: number;
  invalid: number;
  legacy: number;
  duplicates: number;
  conflicts: number;
}

export function mergeReviewLogs(
  shards: readonly (readonly ReviewLogEntry[])[], report?: Pick<ReviewHistory, 'duplicates' | 'conflicts'>,
): ReviewLogEntry[] {
  const conflicts = new Set<string>();
  const unique = new Map<string, ReviewLogEntry>();
  for (const shard of shards) {
    for (const entry of shard) {
      const key = Date.parse(entry.ts) + '\0' + entry.cardId;
      if (conflicts.has(key)) continue;
      const prior = unique.get(key);
      if (!prior) unique.set(key, entry);
      else if (prior.rating !== entry.rating || prior.state !== entry.state) {
        unique.delete(key);
        conflicts.add(key);
        if (report) report.conflicts++;
      } else if (report) report.duplicates++;
    }
  }
  return [...unique.values()].sort((a, b) => Date.parse(a.ts) - Date.parse(b.ts));
}
