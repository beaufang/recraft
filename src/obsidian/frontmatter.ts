import type { App, TFile } from 'obsidian';
import {
  CARD_STATUSES,
  FSRS_LEARNING_STATES,
  generateCardId,
  isSameFsrsState,
  isValidFsrsCardState,
  MIN_FSRS_STABILITY,
  normalizeCardId,
  type CardStatus,
  type FsrsCardState,
  type FsrsLearningState,
  type ReviewOutcome,
} from '../core';

export class CardConflictError extends Error {
  constructor(message = 'Review changed.') {
    super(message);
    this.name = 'CardConflictError';
  }
}

export const SR_KEYS = {
  id: 'sr_id',
  status: 'sr_status',
  due: 'sr_due',
  state: 'sr_state',
  stability: 'sr_stability',
  difficulty: 'sr_difficulty',
  reps: 'sr_reps',
  lapses: 'sr_lapses',
  lastReview: 'sr_last_review',
  learningStep: 'sr_learning_step',
  note: 'sr_note',
  retention: 'sr_retention',
  question: 'question',
} as const;

export interface ParsedFrontmatterCard {
  /** `sr_id`. A card without one is not parsed at all: see `readUnregisteredCard`. */
  readonly id: string;
  readonly status: CardStatus;
  readonly fsrs: FsrsCardState | null;
  readonly fsrsError?: string;
  readonly note?: string;
  readonly retentionOverride?: number;
  readonly questionOverride?: string;
}

function isCardStatus(value: unknown): value is CardStatus {
  return typeof value === 'string' && (CARD_STATUSES as readonly string[]).includes(value);
}

function isFsrsLearningState(value: unknown): value is FsrsLearningState {
  return typeof value === 'string' && (FSRS_LEARNING_STATES as readonly string[]).includes(value);
}

function asFiniteNumber(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function asIsoString(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const iso = value.trim();
  if (!/^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})?)?$/.test(iso)
    || !Number.isFinite(Date.parse(iso))) return null;
  // Date.parse accepts impossible dates such as February 30 by rolling them forward.
  const date = iso.slice(0, 10);
  return new Date(date).toISOString().startsWith(date) ? iso : null;
}

function isCount(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

const schedulingKeys = [
  SR_KEYS.due, SR_KEYS.state, SR_KEYS.stability, SR_KEYS.difficulty,
  SR_KEYS.reps, SR_KEYS.lapses, SR_KEYS.lastReview, SR_KEYS.learningStep,
];

export function readCardFrontmatter(
  frontmatter: Record<string, unknown> | undefined,
): ParsedFrontmatterCard | null {
  if (!frontmatter) {
    return null;
  }
  const rawStatus = frontmatter[SR_KEYS.status];
  if (!isCardStatus(rawStatus)) {
    return null;
  }
  const id = normalizeCardId(frontmatter[SR_KEYS.id]);
  if (!id) {
    return null;
  }

  const due = asIsoString(frontmatter[SR_KEYS.due]);
  const state = frontmatter[SR_KEYS.state];
  const stability = asFiniteNumber(frontmatter[SR_KEYS.stability]);
  const difficulty = asFiniteNumber(frontmatter[SR_KEYS.difficulty]);
  const reps = frontmatter[SR_KEYS.reps];
  const lapses = frontmatter[SR_KEYS.lapses];
  const lastReview = asIsoString(frontmatter[SR_KEYS.lastReview]);
  const step = frontmatter[SR_KEYS.learningStep];
  const hasSchedule = schedulingKeys.some(key => frontmatter[key] != null);
  const shortTerm = state === 'learning' || state === 'relearning';
  const fsrs: FsrsCardState | null =
    due !== null && lastReview !== null && isFsrsLearningState(state)
    && stability !== null && (state === 'new' ? stability >= 0 : stability >= MIN_FSRS_STABILITY)
    && difficulty !== null && difficulty >= (state === 'new' ? 0 : 1) && difficulty <= 10
    && isCount(reps) && isCount(lapses) && (step == null || isCount(step))
      ? { due, state, stability, difficulty, reps, lapses, lastReview,
        ...(shortTerm && step != null ? { learningStep: step } : {}) }
      : null;

  const rawNote = frontmatter[SR_KEYS.note];
  const rawRetention = asFiniteNumber(frontmatter[SR_KEYS.retention]);
  const rawQuestion = frontmatter[SR_KEYS.question];

  return {
    id,
    status: rawStatus,
    fsrs,
    fsrsError: hasSchedule && !fsrs ? 'Invalid FSRS scheduling metadata' : undefined,
    note: typeof rawNote === 'string' && rawNote.trim().length > 0 ? rawNote.trim() : undefined,
    retentionOverride:
      rawRetention !== null && rawRetention > 0.5 && rawRetention < 1 ? rawRetention : undefined,
    questionOverride:
      typeof rawQuestion === 'string' && rawQuestion.trim().length > 0 ? rawQuestion.trim() : undefined,
  };
}

/** The status of a note that calls itself a card but has no usable `sr_id`; null when the note is not one. */
export function readUnregisteredCard(frontmatter: Record<string, unknown> | undefined): CardStatus | null {
  const status = frontmatter?.[SR_KEYS.status];
  return isCardStatus(status) && !normalizeCardId(frontmatter?.[SR_KEYS.id]) ? status : null;
}

export function newCardId(): string {
  return generateCardId(bytes => crypto.getRandomValues(bytes));
}

/**
 * Gives a note its identity. Only an explicit user action may call this. Without `force` an existing `sr_id` is
 * kept and false is returned; with it the id is replaced, which is how a copied card becomes a card of its own.
 */
export async function writeCardId(app: App, file: TFile, id: string, force = false): Promise<boolean> {
  let written = false;
  await app.fileManager.processFrontMatter(file, (fm: Record<string, unknown>) => {
    if (!force && normalizeCardId(fm[SR_KEYS.id])) return;
    fm[SR_KEYS.id] = id;
    written = true;
  });
  return written;
}

function setSchedule(fm: Record<string, unknown>, nextState: FsrsCardState): void {
  if (!isValidFsrsCardState(nextState)) {
    throw new Error('Refusing to persist invalid FSRS scheduling state.');
  }
  fm[SR_KEYS.due] = nextState.due;
  fm[SR_KEYS.state] = nextState.state;
  fm[SR_KEYS.stability] = nextState.stability;
  fm[SR_KEYS.difficulty] = nextState.difficulty;
  fm[SR_KEYS.reps] = nextState.reps;
  fm[SR_KEYS.lapses] = nextState.lapses;
  fm[SR_KEYS.lastReview] = nextState.lastReview;
  if (nextState.state === 'learning' || nextState.state === 'relearning') {
    fm[SR_KEYS.learningStep] = nextState.learningStep ?? 0;
  } else {
    delete fm[SR_KEYS.learningStep];
  }
}

function checkSchedule(current: ParsedFrontmatterCard | null, expected?: FsrsCardState | null): void {
  if (!current) throw new CardConflictError('Not a card.');
  if (current?.fsrsError) throw new CardConflictError('Corrupted scheduling metadata.');
  if (expected !== undefined && (current?.status !== 'active' || !isSameFsrsState(current.fsrs, expected))) {
    throw new CardConflictError();
  }
}

export async function writeCardSchedulingState(
  app: App,
  file: TFile,
  nextState: FsrsCardState,
  status: CardStatus = 'active',
  expected?: FsrsCardState | null,
): Promise<void> {
  await app.fileManager.processFrontMatter(file, (fm: Record<string, unknown>) => {
    checkSchedule(readCardFrontmatter(fm), expected);
    fm[SR_KEYS.status] = status;
    setSchedule(fm, nextState);
  });
}

export async function restoreCardSchedulingState(
  app: App,
  file: TFile,
  previous: FsrsCardState | null,
  expected: FsrsCardState,
): Promise<void> {
  await app.fileManager.processFrontMatter(file, (fm: Record<string, unknown>) => {
    checkSchedule(readCardFrontmatter(fm), expected);
    if (previous) {
      setSchedule(fm, previous);
    } else {
      for (const key of schedulingKeys) delete fm[key];
    }
  });
}

export async function commitCardReview(
  app: App,
  file: TFile,
  expected: FsrsCardState | null,
  compute: (current: ParsedFrontmatterCard) => ReviewOutcome,
): Promise<{ outcome: ReviewOutcome; current: ParsedFrontmatterCard }> {
  let result: { outcome: ReviewOutcome; current: ParsedFrontmatterCard } | null = null;
  await app.fileManager.processFrontMatter(file, (fm: Record<string, unknown>) => {
    const current = readCardFrontmatter(fm);
    if (!current) throw new CardConflictError();
    checkSchedule(current, expected);
    const outcome = compute(current);
    setSchedule(fm, outcome.nextState);
    result = { outcome, current };
  });
  if (!result) {
    throw new CardConflictError();
  }
  return result;
}

export interface ExpectedCardStatus {
  readonly id?: string;
  readonly status?: CardStatus | null;
  readonly note?: string;
}

export async function writeCardStatus(
  app: App,
  file: TFile,
  status: CardStatus,
  note?: string,
  expected?: ExpectedCardStatus,
): Promise<ParsedFrontmatterCard | null> {
  let written: ParsedFrontmatterCard | null = null;
  await app.fileManager.processFrontMatter(file, (fm: Record<string, unknown>) => {
    const current = readCardFrontmatter(fm);
    if (expected?.id !== undefined && current?.id !== expected.id) throw new CardConflictError();
    if (expected?.status !== undefined && (current?.status ?? null) !== expected.status) {
      throw new CardConflictError('Card status changed.');
    }
    if (expected?.note !== undefined && (current?.note ?? '') !== expected.note.trim()) {
      throw new CardConflictError('Card note changed.');
    }
    fm[SR_KEYS.status] = status;
    // Omitted notes are preserved. Undo can explicitly restore the previous note, including an empty one.
    if (status === 'active' || note?.trim() === '') {
      delete fm[SR_KEYS.note];
    } else if (note !== undefined) {
      fm[SR_KEYS.note] = note.trim();
    }
    // Null when the note still has no identity; the caller decides whether that is an error.
    written = readCardFrontmatter(fm);
  });
  return written;
}

export function readLatestCardFrontmatter(app: App, file: TFile): ParsedFrontmatterCard | null {
  return readCardFrontmatter(app.metadataCache.getFileCache(file)?.frontmatter);
}

/** The status a note declares, whether or not it has an identity yet. */
export function readLatestCardStatus(app: App, file: TFile): CardStatus | null {
  const frontmatter = app.metadataCache.getFileCache(file)?.frontmatter;
  return readCardFrontmatter(frontmatter)?.status ?? readUnregisteredCard(frontmatter);
}

export async function writeCardDueDate(
  app: App,
  file: TFile,
  nextDue: string,
  expectedDue?: string,
  canApply?: (current: ParsedFrontmatterCard, frontmatter: Record<string, unknown>) => boolean,
): Promise<void> {
  await app.fileManager.processFrontMatter(file, (fm: Record<string, unknown>) => {
    const current = readCardFrontmatter(fm);
    checkSchedule(current);
    if (expectedDue !== undefined && (current?.status !== 'active' || current.fsrs?.state !== 'review'
      || current.fsrs.due !== expectedDue)) throw new CardConflictError('Due date changed.');
    if (canApply && (!current || !canApply(current, fm))) {
      throw new CardConflictError('Reschedule cancelled.');
    }
    fm[SR_KEYS.due] = nextDue;
  });
}

function scalarText(value: unknown): string {
  if (typeof value === 'string') return value.trim();
  return typeof value === 'boolean' || (typeof value === 'number' && Number.isFinite(value))
    ? String(value) : '';
}

export function extractCardProperties(
  frontmatter: Record<string, unknown> | undefined,
): Record<string, string | readonly string[]> {
  const entries: [string, string | string[]][] = [];
  for (const [key, value] of Object.entries(frontmatter ?? {})) {
    if (key === 'position' || key.startsWith('sr_')) continue;
    if (Array.isArray(value)) {
      const items = value.map(scalarText).filter(Boolean);
      if (items.length) entries.push([key, items]);
    } else {
      const item = scalarText(value);
      if (item) entries.push([key, item]);
    }
  }
  return Object.fromEntries(entries);
}
