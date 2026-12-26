import { createRetrievabilityCalculator, getStudyDayStart, isCardOverdue } from './fsrs-scheduler';
import { FOCUS_WEIGHT, matchesAdHocScope, resolveCardPolicy } from './scope-engine';
import type {
  AdHocScope, CardRecord, RecraftSettings, RescheduleDayBucket, RescheduleMove, ReschedulePlan,
} from './types';

function localDateLabel(date: Date): string {
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return [date.getFullYear(), month, day].join('-');
}

/** Preview only. Applying a move updates sr_due and leaves the FSRS memory state intact. */
export function planSmoothReschedule(
  cards: readonly CardRecord[],
  settings: RecraftSettings,
  now: Date,
  options: { dailyCap?: number; scope?: AdHocScope } = {},
): ReschedulePlan {
  const { scope = { kind: 'all' }, dailyCap: requested = settings.dailyRescheduleCap } = options;
  const dailyCap = Number.isFinite(requested) ? Math.max(1, Math.floor(requested)) : 1;
  const start = getStudyDayStart(now, settings.dayRolloverHour);
  const recall = createRetrievabilityCalculator(now, settings);
  const overdue = cards.flatMap(card => {
    if (card.fsrsError || card.status !== 'active' || !card.fsrs || !isCardOverdue(card.fsrs, now, settings.dayRolloverHour)
      || !matchesAdHocScope(card, scope, settings.savedScopes)) return [];
    const { priority, effectiveRetention, isPausedByScope } = resolveCardPolicy(card, settings, { activeScope: scope });
    if (isPausedByScope) return [];
    // Within one priority, distance from the peak gives the same order as queue urgency.
    const distance = Math.abs(recall(card.fsrs) - effectiveRetention);
    return [{ cardPath: card.path, title: card.title, previousDue: card.fsrs.due, priority, distance }];
  });
  overdue.sort((a, b) => FOCUS_WEIGHT[b.priority] - FOCUS_WEIGHT[a.priority]
    || a.distance - b.distance || Date.parse(a.previousDue) - Date.parse(b.previousDue)
    || a.cardPath.localeCompare(b.cardPath));

  const buckets: RescheduleDayBucket[] = [];
  for (let i = 0; i < overdue.length; i += dailyCap) {
    const dayOffset = buckets.length;
    // Add local calendar days, not 24-hour durations, across DST changes.
    const anchor = new Date(start.getFullYear(), start.getMonth(), start.getDate() + dayOffset, settings.dayRolloverHour);
    const nextDue = anchor.toISOString();
    const dayCards = overdue.slice(i, i + dailyCap).map(
      ({ cardPath, title, previousDue, priority }): RescheduleMove =>
        ({ cardPath, title, previousDue, priority, dayOffset, nextDue }),
    );
    buckets.push({ dayOffset, dateLabel: localDateLabel(anchor), cards: dayCards });
  }
  return {
    scope,
    moves: buckets.flatMap(bucket => bucket.cards),
    buckets,
    totalOverdue: overdue.length,
    dailyCap,
    totalDays: buckets.length,
  };
}
