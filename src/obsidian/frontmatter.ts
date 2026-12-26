import type { App, TFile } from 'obsidian';
import {
  CARD_STATUSES,
  FSRS_LEARNING_STATES,
  type CardStatus,
  type FsrsCardState,
  type FsrsLearningState,
} from '../core';

export const SR_KEYS = {
  status: 'sr_status',
  due: 'sr_due',
  state: 'sr_state',
  stability: 'sr_stability',
  difficulty: 'sr_difficulty',
  reps: 'sr_reps',
  lapses: 'sr_lapses',
  lastReview: 'sr_last_review',
  note: 'sr_note',
  retention: 'sr_retention',
  question: 'question',
} as const;

export interface ParsedFrontmatterCard {
  readonly status: CardStatus;
  readonly fsrs: FsrsCardState | null;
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
  if (typeof value === 'string' && value.trim().length > 0) {
    const parsed = Date.parse(value);
    if (!Number.isNaN(parsed)) {
      return value.trim();
    }
  }
  return null;
}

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

  const due = asIsoString(frontmatter[SR_KEYS.due]);
  const state = frontmatter[SR_KEYS.state];
  const stability = asFiniteNumber(frontmatter[SR_KEYS.stability]);
  const difficulty = asFiniteNumber(frontmatter[SR_KEYS.difficulty]);
  const reps = asFiniteNumber(frontmatter[SR_KEYS.reps]);
  const lapses = asFiniteNumber(frontmatter[SR_KEYS.lapses]);
  const lastReview = asIsoString(frontmatter[SR_KEYS.lastReview]);

  const fsrs: FsrsCardState | null =
    due !== null
    && isFsrsLearningState(state)
    && stability !== null
    && difficulty !== null
    && reps !== null
    && lapses !== null
    && lastReview !== null
      ? { due, state, stability, difficulty, reps, lapses, lastReview }
      : null;

  const rawNote = frontmatter[SR_KEYS.note];
  const rawRetention = asFiniteNumber(frontmatter[SR_KEYS.retention]);
  const rawQuestion = frontmatter[SR_KEYS.question];

  return {
    status: rawStatus,
    fsrs,
    note: typeof rawNote === 'string' && rawNote.trim().length > 0 ? rawNote.trim() : undefined,
    retentionOverride:
      rawRetention !== null && rawRetention > 0.5 && rawRetention < 1 ? rawRetention : undefined,
    questionOverride:
      typeof rawQuestion === 'string' && rawQuestion.trim().length > 0 ? rawQuestion.trim() : undefined,
  };
}

export async function writeCardSchedulingState(
  app: App,
  file: TFile,
  nextState: FsrsCardState,
  status: CardStatus = 'active',
): Promise<void> {
  await app.fileManager.processFrontMatter(file, (fm: Record<string, unknown>) => {
    fm[SR_KEYS.status] = status;
    fm[SR_KEYS.due] = nextState.due;
    fm[SR_KEYS.state] = nextState.state;
    fm[SR_KEYS.stability] = nextState.stability;
    fm[SR_KEYS.difficulty] = nextState.difficulty;
    fm[SR_KEYS.reps] = nextState.reps;
    fm[SR_KEYS.lapses] = nextState.lapses;
    fm[SR_KEYS.lastReview] = nextState.lastReview;
  });
}

export async function writeCardStatus(
  app: App,
  file: TFile,
  status: CardStatus,
  note?: string,
): Promise<void> {
  await app.fileManager.processFrontMatter(file, (fm: Record<string, unknown>) => {
    fm[SR_KEYS.status] = status;
    if (status === 'rewrite' && note && note.trim().length > 0) {
      fm[SR_KEYS.note] = note.trim();
    } else if (status === 'active') {
      delete fm[SR_KEYS.note];
    }
  });
}
