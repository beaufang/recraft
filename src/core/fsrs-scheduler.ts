import {
  DEFAULT_MAXIMUM_INTERVAL,
  Rating,
  S_MIN,
  State,
  dateChrono,
  defaultLearningSteps,
  defaultRelearningSteps,
  defineScheduler,
  schedulerDesiredRetentionMiddleware,
  schedulerFuzzingMiddleware,
  schedulerLearningStepsMiddleware,
  schedulerMaximumIntervalMiddleware,
  schedulerMonotonicIntervalMiddleware,
  schedulerScheduledDaysMiddleware,
  schedulerStatsMiddleware,
  type Grade,
  type StepUnit,
} from 'ts-fsrs';
import { FSRS6Model, migrateFSRS6Parameters } from 'ts-fsrs/models/fsrs-6';
import {
  DEFAULT_SETTINGS,
  FSRS_LEARNING_STATES,
  type FsrsCardState,
  type FsrsLearningState,
  type ReviewGrade,
} from './types';

export const MIN_FSRS_STABILITY = S_MIN;

const fsrs6SchedulerDefinition = defineScheduler({
  model: FSRS6Model,
  chrono: dateChrono,
}).use(
  schedulerDesiredRetentionMiddleware,
  schedulerFuzzingMiddleware,
  schedulerStatsMiddleware,
  schedulerScheduledDaysMiddleware,
  schedulerLearningStepsMiddleware,
  schedulerMaximumIntervalMiddleware,
  schedulerMonotonicIntervalMiddleware,
);

export interface SchedulerOptions {
  readonly desiredRetention?: number;
  readonly maximumInterval?: number;
  readonly enableFuzz?: boolean;
  readonly enableShortTerm?: boolean;
  readonly learningSteps?: readonly string[];
  readonly relearningSteps?: readonly string[];
  readonly customWeights?: readonly number[] | null;
  readonly leechThreshold?: number;
  readonly leechStep?: number;
}

export type DifficultyBand = 'easy' | 'fair' | 'hard';

/** A coarse reading of the FSRS difficulty (1–10, higher is harder) in the bands a reader can act on. */
export function difficultyBand(difficulty: number): DifficultyBand {
  if (!Number.isFinite(difficulty)) return 'fair';
  if (difficulty < 4) return 'easy';
  return difficulty > 7 ? 'hard' : 'fair';
}

export type IntervalUnit = 'minute' | 'hour' | 'day' | 'month' | 'year';

/** The time until a card is due again, split so each surface can phrase it in its own words. */
export interface Interval {
  readonly amount: number;
  readonly unit: IntervalUnit;
}

export interface ReviewOutcome {
  readonly grade: ReviewGrade;
  readonly nextState: FsrsCardState;
  readonly elapsedDays: number;
  readonly scheduledDays: number;
  readonly interval: Interval;
  readonly isLeech: boolean;
}

const VALID_STEP_UNIT = /^\d+(?:[mhd])$/;

function parseStepUnits(steps: readonly string[] | undefined, fallback: readonly StepUnit[]): StepUnit[] {
  if (!steps) {
    return Array.from(fallback);
  }
  const valid = steps.filter((step): step is StepUnit => VALID_STEP_UNIT.test(step));
  return valid.length > 0 ? valid : Array.from(fallback);
}

function toTsFsrsState(state: FsrsLearningState): State {
  switch (state) {
    case 'new':
      return State.New;
    case 'learning':
      return State.Learning;
    case 'review':
      return State.Review;
    case 'relearning':
      return State.Relearning;
  }
}

function fromTsFsrsState(state: State): FsrsLearningState {
  switch (state) {
    case State.New:
      return 'new';
    case State.Learning:
      return 'learning';
    case State.Review:
      return 'review';
    case State.Relearning:
      return 'relearning';
  }
}

function toTsFsrsGrade(grade: ReviewGrade): Grade {
  switch (grade) {
    case 1:
      return Rating.Again;
    case 2:
      return Rating.Hard;
    case 3:
      return Rating.Good;
    case 4:
      return Rating.Easy;
  }
}

function roundMetric(value: number): number {
  return Math.round(value * 100) / 100;
}

function roundStability(value: number, state: FsrsLearningState): number {
  const rounded = Math.round(value * 10_000) / 10_000;
  if (state === 'new') {
    return Math.max(0, rounded);
  }
  return Math.max(MIN_FSRS_STABILITY, rounded);
}

function roundDifficulty(value: number, state: FsrsLearningState): number {
  const rounded = roundMetric(value);
  const min = state === 'new' ? 0 : 1;
  return Math.min(10, Math.max(min, rounded));
}

export function isValidFsrsCardState(fsrs: FsrsCardState): boolean {
  if (!Number.isFinite(Date.parse(fsrs.due)) || !Number.isFinite(Date.parse(fsrs.lastReview))) {
    return false;
  }
  if (!(FSRS_LEARNING_STATES as readonly string[]).includes(fsrs.state)) {
    return false;
  }
  const minStability = fsrs.state === 'new' ? 0 : MIN_FSRS_STABILITY;
  const minDifficulty = fsrs.state === 'new' ? 0 : 1;
  return Number.isFinite(fsrs.stability) && fsrs.stability >= minStability
    && Number.isFinite(fsrs.difficulty) && fsrs.difficulty >= minDifficulty && fsrs.difficulty <= 10
    && Number.isSafeInteger(fsrs.reps) && fsrs.reps >= 0
    && Number.isSafeInteger(fsrs.lapses) && fsrs.lapses >= 0
    && (fsrs.learningStep === undefined || (Number.isSafeInteger(fsrs.learningStep) && fsrs.learningStep >= 0));
}

export function isSameFsrsState(a: FsrsCardState | null, b: FsrsCardState | null): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  return a.due === b.due
    && a.lastReview === b.lastReview
    && a.state === b.state
    && a.stability === b.stability
    && a.difficulty === b.difficulty
    && a.reps === b.reps
    && a.lapses === b.lapses
    && (a.learningStep ?? 0) === (b.learningStep ?? 0);
}

export function splitInterval(from: Date, to: Date): Interval {
  const diffMs = Math.max(0, to.getTime() - from.getTime());
  const minutes = Math.round(diffMs / 60_000);
  if (minutes < 60) return { amount: Math.max(1, minutes), unit: 'minute' };
  const hours = Math.round(diffMs / 3_600_000);
  if (hours < 24) return { amount: hours, unit: 'hour' };
  const days = Math.round(diffMs / 86_400_000);
  if (days < 30) return { amount: days, unit: 'day' };
  if (days < 365) return { amount: Math.round((days / 30) * 10) / 10, unit: 'month' };
  return { amount: Math.round((days / 365) * 10) / 10, unit: 'year' };
}

function buildScheduler(options: SchedulerOptions = {}) {
  const enableShortTerm = options.enableShortTerm ?? true;
  const learningSteps = parseStepUnits(options.learningSteps, defaultLearningSteps);
  const relearningSteps = parseStepUnits(options.relearningSteps, defaultRelearningSteps);
  const weights = migrateFSRS6Parameters(
    options.customWeights ? Array.from(options.customWeights) : undefined,
  );

  return fsrs6SchedulerDefinition.create({
    config: {
      fractionalDays: false,
      weights,
      enableShortTerm,
      numRelearningSteps: relearningSteps.length,
      desiredRetention: options.desiredRetention ?? 0.9,
      learningSteps,
      relearningSteps,
      allowModelOverride: false,
      enableFuzz: options.enableFuzz ?? true,
      maximumInterval: options.maximumInterval ?? DEFAULT_MAXIMUM_INTERVAL,
      clearStatsOnForget: false,
    },
  });
}

function toSchedulerCard(
  scheduler: ReturnType<typeof buildScheduler>,
  fsrs: FsrsCardState | null,
  cardId: string,
  now: Date,
) {
  if (!fsrs) {
    return scheduler.newCard({ now, cardId });
  }
  const dueAt = new Date(fsrs.due);
  const lastReviewAt = fsrs.lastReview ? new Date(fsrs.lastReview) : null;
  const base = scheduler.newCard({ now: dueAt, cardId });
  return {
    ...base,
    cardId,
    dueAt,
    lastReviewAt,
    stability: fsrs.stability,
    difficulty: fsrs.difficulty,
    reps: fsrs.reps,
    lapses: fsrs.lapses,
    state: toTsFsrsState(fsrs.state),
    learningStep: fsrs.learningStep ?? 0,
  };
}

function buildOutcome(
  grade: ReviewGrade,
  previousLapses: number,
  previousLastReview: string | null,
  now: Date,
  scheduled: ReturnType<ReturnType<typeof buildScheduler>['review']>,
  options: SchedulerOptions,
): ReviewOutcome {
  const { card } = scheduled;
  const elapsedDays = previousLastReview
    ? Math.max(0, (now.getTime() - new Date(previousLastReview).getTime()) / 86_400_000)
    : 0;
  const nextLearningState = fromTsFsrsState(card.state);
  const nextState: FsrsCardState = {
    due: card.dueAt.toISOString(),
    state: nextLearningState,
    stability: roundStability(card.stability, nextLearningState),
    difficulty: roundDifficulty(card.difficulty, nextLearningState),
    reps: card.reps,
    lapses: card.lapses,
    lastReview: now.toISOString(),
    learningStep: card.learningStep,
  };
  const { leechThreshold = DEFAULT_SETTINGS.leechThreshold, leechStep = DEFAULT_SETTINGS.leechStep } = options;
  const isLeech = card.lapses > previousLapses
    && card.lapses >= leechThreshold
    && (card.lapses - leechThreshold) % Math.max(1, leechStep) === 0;

  return {
    grade,
    nextState,
    elapsedDays: roundMetric(elapsedDays),
    scheduledDays: roundMetric(card.scheduledDays),
    interval: splitInterval(now, card.dueAt),
    isLeech,
  };
}

export function previewReview(
  fsrs: FsrsCardState | null,
  cardId: string,
  now: Date,
  options: SchedulerOptions = {},
): Record<ReviewGrade, ReviewOutcome> {
  const scheduler = buildScheduler(options);
  const inputCard = toSchedulerCard(scheduler, fsrs, cardId, now);
  const previousLapses = fsrs?.lapses ?? 0;
  const previousLastReview = fsrs?.lastReview ?? null;

  const outcomes = {} as Record<ReviewGrade, ReviewOutcome>;
  for (const grade of [1, 2, 3, 4] as const) {
    const result = scheduler.review({
      card: inputCard,
      grade: toTsFsrsGrade(grade),
      now,
    });
    outcomes[grade] = buildOutcome(grade, previousLapses, previousLastReview, now, result, options);
  }
  return outcomes;
}

export function applyReview(
  fsrs: FsrsCardState | null,
  cardId: string,
  grade: ReviewGrade,
  now: Date,
  options: SchedulerOptions = {},
): ReviewOutcome {
  const scheduler = buildScheduler(options);
  const inputCard = toSchedulerCard(scheduler, fsrs, cardId, now);
  const result = scheduler.review({
    card: inputCard,
    grade: toTsFsrsGrade(grade),
    now,
  });
  return buildOutcome(
    grade,
    fsrs?.lapses ?? 0,
    fsrs?.lastReview ?? null,
    now,
    result,
    options,
  );
}

export function computeRetrievability(
  fsrs: FsrsCardState | null,
  now: Date,
  options: SchedulerOptions = {},
): number {
  return createRetrievabilityCalculator(now, options)(fsrs);
}

/** Share one FSRS model across a batch, without caching settings across sessions. */
export function createRetrievabilityCalculator(now: Date, options: SchedulerOptions = {}) {
  let scheduler: ReturnType<typeof buildScheduler> | undefined;
  return (fsrs: FsrsCardState | null): number => {
    if (!fsrs || fsrs.state === 'new' || fsrs.stability <= 0) return 0;
    scheduler ??= buildScheduler(options);
    const elapsedDays = Math.max(0, (now.getTime() - Date.parse(fsrs.lastReview)) / 86_400_000);
    return roundMetric(scheduler.model.forgettingCurve(
      { stability: fsrs.stability, difficulty: fsrs.difficulty },
      elapsedDays,
    ));
  };
}

function localRollover(now: Date, hour: number, offset: number): Date {
  return new Date(now.getFullYear(), now.getMonth(), now.getDate() + offset, hour);
}

export function getStudyDayStart(now: Date, dayRolloverHour: number): Date {
  const today = localRollover(now, dayRolloverHour, 0);
  return now < today ? localRollover(now, dayRolloverHour, -1) : today;
}

export function isCardOverdue(fsrs: FsrsCardState | null, now: Date, dayRolloverHour = 4): boolean {
  return fsrs?.state === 'review' && new Date(fsrs.due) < getStudyDayStart(now, dayRolloverHour);
}

export function getStudyDayBoundary(now: Date, dayRolloverHour: number): Date {
  const today = localRollover(now, dayRolloverHour, 0);
  return now < today ? today : localRollover(now, dayRolloverHour, 1);
}

export function isCardDue(fsrs: FsrsCardState | null, now: Date, dayRolloverHour = 4): boolean {
  if (!fsrs) {
    return true;
  }
  const dueAt = new Date(fsrs.due);
  if (Number.isNaN(dueAt.getTime())) {
    return true;
  }
  if (fsrs.state === 'learning' || fsrs.state === 'relearning') {
    return dueAt.getTime() <= now.getTime();
  }
  const endOfStudyDay = getStudyDayBoundary(now, dayRolloverHour);
  return dueAt.getTime() < endOfStudyDay.getTime();
}
