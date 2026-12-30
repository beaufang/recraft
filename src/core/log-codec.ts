import type { CardLogEntry, CardRecord, FsrsLearningState, ReviewGrade, ReviewLogEntry } from './types';

const STATE_TO_CODE: Record<FsrsLearningState, string> = {
  new: 'n',
  learning: 'l',
  review: 'r',
  relearning: 'e',
};

const CODE_TO_STATE: Record<string, FsrsLearningState> = {
  n: 'new',
  l: 'learning',
  r: 'review',
  e: 'relearning',
};

const NON_NEGATIVE_NUMBER = /^\d+(?:\.\d+)?$/;
const DIGITS_ONLY = /^\d+$/;
const MAX_EPOCH_MS = 8_640_000_000_000_000;

interface ParsedSegment {
  readonly raw: string;
  readonly tsMs: number;
  readonly entry: CardLogEntry;
}

function parseNonNegativeNumber(raw: string): number | null {
  if (!NON_NEGATIVE_NUMBER.test(raw)) return null;
  const value = Number(raw);
  return Number.isFinite(value) && value >= 0 ? value : null;
}

function parseGrade(raw: string): ReviewGrade | null {
  if (raw === '1') return 1;
  if (raw === '2') return 2;
  if (raw === '3') return 3;
  if (raw === '4') return 4;
  return null;
}

function parseSegment(segment: string): ParsedSegment | null {
  const trimmed = segment.trim();
  if (!trimmed) return null;
  const parts = trimmed.split(',');
  // Accept extra trailing columns so older clients preserve forward-compatible records.
  if (parts.length < 5) return null;
  const rawTs = parts[0]!;
  if (!DIGITS_ONLY.test(rawTs)) return null;
  const tsMs = Number(rawTs);
  if (!Number.isSafeInteger(tsMs) || tsMs < 0 || tsMs > MAX_EPOCH_MS) return null;
  const rating = parseGrade(parts[1]!);
  const state = CODE_TO_STATE[parts[2]!];
  const elapsedDays = parseNonNegativeNumber(parts[3]!);
  const scheduledDays = parseNonNegativeNumber(parts[4]!);
  if (!rating || !state || elapsedDays === null || scheduledDays === null) return null;

  let durationMs: number | undefined;
  if (parts.length >= 6 && parts[5] !== '') {
    const parsedDuration = parseNonNegativeNumber(parts[5]!);
    if (parsedDuration === null) return null;
    durationMs = parsedDuration;
  }

  return {
    raw: trimmed,
    tsMs,
    entry: {
      ts: new Date(tsMs).toISOString(),
      rating,
      state,
      elapsedDays,
      scheduledDays,
      ...(durationMs === undefined ? {} : { durationMs }),
    },
  };
}

function extractValidSegments(raw: string): ParsedSegment[] {
  const valid: ParsedSegment[] = [];
  for (const segment of raw.split(';')) {
    const parsed = parseSegment(segment);
    if (parsed) valid.push(parsed);
  }
  return valid;
}

export function serializeCardLogEntry(entry: CardLogEntry): string {
  const tsMs = Date.parse(entry.ts);
  if (!Number.isSafeInteger(tsMs) || tsMs < 0 || tsMs > MAX_EPOCH_MS) {
    throw new Error('Invalid review log timestamp.');
  }
  const fields = [
    String(tsMs),
    String(entry.rating),
    STATE_TO_CODE[entry.state],
    String(Math.max(0, entry.elapsedDays)),
    String(Math.max(0, entry.scheduledDays)),
  ];
  if (entry.durationMs !== undefined && Number.isFinite(entry.durationMs) && entry.durationMs >= 0) {
    fields.push(String(Math.round(entry.durationMs)));
  }
  return fields.join(',');
}

export function parseCardLog(raw: unknown, cardId: string): ReviewLogEntry[] {
  if (typeof raw !== 'string' || !raw.trim() || !cardId.trim()) return [];
  const entries = extractValidSegments(raw).map(segment => ({ ...segment.entry, cardId }));
  return mergeReviewLogs([entries]);
}

/**
 * Appends a review entry to `sr_log` while silently stripping corrupted segments.
 * Passing `reset = true` (used on an inert new card's first review) discards stale residual history.
 */
export function appendCardLog(raw: unknown, entry: CardLogEntry, reset = false): string {
  const next = serializeCardLogEntry(entry);
  if (reset || typeof raw !== 'string') return next;
  const kept = extractValidSegments(raw).map(segment => segment.raw);
  kept.push(next);
  return kept.join(';');
}

/** Removes the trailing valid log entry when its timestamp matches the undone review, silently dropping bad segments. */
export function removeLastMatchingCardLog(raw: unknown, ts: string): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const target = Date.parse(ts);
  const valid = extractValidSegments(raw);
  if (!valid.length) return undefined;
  if (Number.isFinite(target) && valid[valid.length - 1]!.tsMs === target) {
    valid.pop();
  }
  return valid.length ? valid.map(item => item.raw).join(';') : undefined;
}

export function mergeReviewLogs(shards: readonly (readonly ReviewLogEntry[])[]): ReviewLogEntry[] {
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
      }
    }
  }
  return [...unique.values()].sort((a, b) => Date.parse(a.ts) - Date.parse(b.ts));
}

export function collectCardReviewLogs(cards: readonly CardRecord[]): ReviewLogEntry[] {
  const shards: ReviewLogEntry[][] = [];
  for (const card of cards) {
    if (!card.rawLog) continue;
    // An inert new card has no scheduling fields; ignore any residual copied `sr_log`.
    if (!card.fsrs && !card.fsrsError) continue;
    const entries = parseCardLog(card.rawLog, card.id);
    if (entries.length) shards.push(entries);
  }
  return mergeReviewLogs(shards);
}
