import {
  DEFAULT_MAXIMUM_INTERVAL,
  Rating,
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
import type { FsrsCardState, FsrsLearningState, ReviewGrade } from './types';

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
}

export interface ReviewOutcome {
  readonly grade: ReviewGrade;
  readonly nextState: FsrsCardState;
  readonly elapsedDays: number;
  readonly scheduledDays: number;
  readonly intervalLabel: string;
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

export function formatIntervalLabel(from: Date, to: Date): string {
  const diffMs = Math.max(0, to.getTime() - from.getTime());
  const minutes = Math.round(diffMs / 60_000);
  if (minutes < 60) {
    return `${Math.max(1, minutes)}m`;
  }
  const hours = Math.round(diffMs / 3_600_000);
  if (hours < 24) {
    return `${hours}h`;
  }
  const days = Math.round(diffMs / 86_400_000);
  if (days < 30) {
    return `${days}d`;
  }
  if (days < 365) {
    const months = Math.round((days / 30) * 10) / 10;
    return `${months}mo`;
  }
  const years = Math.round((days / 365) * 10) / 10;
  return `${years}y`;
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
  leechThreshold: number,
): ReviewOutcome {
  const { card } = scheduled;
  const elapsedDays = previousLastReview
    ? Math.max(0, (now.getTime() - new Date(previousLastReview).getTime()) / 86_400_000)
    : 0;
  const nextState: FsrsCardState = {
    due: card.dueAt.toISOString(),
    state: fromTsFsrsState(card.state),
    stability: roundMetric(card.stability),
    difficulty: roundMetric(card.difficulty),
    reps: card.reps,
    lapses: card.lapses,
    lastReview: now.toISOString(),
    learningStep: card.learningStep,
  };
  const isLeech = card.lapses > previousLapses && card.lapses >= leechThreshold;

  return {
    grade,
    nextState,
    elapsedDays: roundMetric(elapsedDays),
    scheduledDays: roundMetric(card.scheduledDays),
    intervalLabel: formatIntervalLabel(now, card.dueAt),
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
  const threshold = options.leechThreshold ?? 4;
  const previousLapses = fsrs?.lapses ?? 0;
  const previousLastReview = fsrs?.lastReview ?? null;

  const outcomes = {} as Record<ReviewGrade, ReviewOutcome>;
  for (const grade of [1, 2, 3, 4] as const) {
    const result = scheduler.review({
      card: inputCard,
      grade: toTsFsrsGrade(grade),
      now,
    });
    outcomes[grade] = buildOutcome(grade, previousLapses, previousLastReview, now, result, threshold);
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
    options.leechThreshold ?? 4,
  );
}

export function computeRetrievability(
  fsrs: FsrsCardState | null,
  now: Date,
  options: SchedulerOptions = {},
): number {
  if (!fsrs || fsrs.state === 'new' || fsrs.stability <= 0) {
    return 0;
  }
  const scheduler = buildScheduler(options);
  const elapsedDays = Math.max(0, (now.getTime() - new Date(fsrs.lastReview).getTime()) / 86_400_000);
  return roundMetric(
    scheduler.model.forgettingCurve(
      { stability: fsrs.stability, difficulty: fsrs.difficulty },
      elapsedDays,
    ),
  );
}

export function getStudyDayBoundary(now: Date, dayRolloverHour: number): Date {
  const boundary = new Date(now);
  boundary.setHours(dayRolloverHour, 0, 0, 0);
  if (now.getTime() >= boundary.getTime()) {
    boundary.setDate(boundary.getDate() + 1);
  }
  return boundary;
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
