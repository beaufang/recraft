import { checkFSRS6Parameters, migrateFSRS6Parameters } from 'ts-fsrs/models/fsrs-6';
import type { HistoryRow } from './insights';
import type { RecraftSettings } from './types';

export interface TrainingPoint { grade: number; delta: number; day: number }
export interface TrainingData {
  sequences: TrainingPoint[][];
  cutoff: number;
  training: number;
  validation: number;
  skipped: number;
  ready: boolean;
}

export const MIN_TRAIN = 500;
export const MIN_VALIDATE = 100;

export function prepareTraining(rows: readonly HistoryRow[]): TrainingData {
  const groups = new Map<string, HistoryRow[]>();
  for (const row of rows) {
    const group = groups.get(row.card.id) ?? [];
    group.push(row);
    groups.set(row.card.id, group);
  }
  const sequences: TrainingPoint[][] = [];
  const days: number[] = [];
  let skipped = 0;
  // Replaying an incomplete series as if it began with a new card biases initial stability.
  for (const group of groups.values()) {
    const { card, entry } = group[0]!;
    const last = group[group.length - 1]!;
    if (group.length > 1024 || card.fsrsError || !card.fsrs || entry.state !== 'new' || group.length !== card.fsrs.reps
      || Date.parse(card.fsrs.lastReview) !== Date.parse(last.entry.ts)
      || group.some((row, i) => i && (row.entry.state === 'new' ||
        Math.abs((Date.parse(row.entry.ts) - Date.parse(group[i - 1]!.entry.ts)) / 86400000 - row.entry.elapsedDays) > 0.011))) {
      skipped++;
      continue;
    }
    const points = group.map(({ day, entry }, i) => ({
      day, grade: entry.rating, delta: i ? day - group[i - 1]!.day : 0,
    }));
    if (!points.some(p => p.delta > 0)) continue;
    sequences.push(points);
    for (const point of points) if (point.delta > 0) days.push(point.day);
  }
  days.sort((a, b) => a - b);
  // Never split one study day across sets. Pick the nearest eligible boundary to 80%.
  let split = days.length;
  for (let i = MIN_TRAIN; i <= days.length - MIN_VALIDATE; i++) {
    if (days[i] !== days[i - 1] && (split === days.length
      || Math.abs(i - days.length * 0.8) < Math.abs(split - days.length * 0.8))) split = i;
  }
  const cutoff = days[split] ?? Infinity;
  const training = days.filter(day => day < cutoff).length;
  const validation = days.length - training;
  return { sequences, cutoff, training, validation, skipped,
    ready: training >= MIN_TRAIN && validation >= MIN_VALIDATE };
}

export interface FitRequest {
  data: TrainingData;
  weights: number[];
  shortTerm: boolean;
  steps: number;
}

export interface FitResult { weights: number[]; baseline: number; candidate: number }

export function fitRequest(data: TrainingData, settings: RecraftSettings): FitRequest {
  return { data, weights: Array.from(migrateFSRS6Parameters(settings.customWeights ? [...settings.customWeights] : undefined)),
    shortTerm: settings.enableShortTerm, steps: settings.relearningSteps.length };
}

export function validateFit(result: FitResult, request: FitRequest): FitResult {
  const { baseline, candidate, weights } = result;
  if (!Number.isFinite(baseline) || baseline < 0 || !Number.isFinite(candidate) || candidate < 0
    || weights.length !== 21 || !weights.every(Number.isFinite)) throw new Error('Invalid fit');
  checkFSRS6Parameters(weights, request.steps, request.shortTerm);
  return result;
}
