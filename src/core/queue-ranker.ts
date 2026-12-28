import { createRetrievabilityCalculator, isCardDue, isCardOverdue } from './fsrs-scheduler';
import { FOCUS_WEIGHT, matchesAdHocScope, resolveCardPolicy } from './scope-engine';
import type {
  AdHocScope, CardRecord, QueueBuildResult, QueuedCard, RecraftSettings, SessionBudget,
} from './types';

export function isBudgetReached(
  budget: SessionBudget,
  completedCount: number,
  startedAt: Date,
  now: Date,
): boolean {
  switch (budget.kind) {
    case 'unlimited': return false;
    case 'count': return completedCount >= Math.floor(budget.limit);
    case 'minutes': return now.getTime() - startedAt.getTime() >= budget.limit * 60_000;
  }
}

// Lorentzian peak: 1 at target, 0.5 at ±10 percentage points, always positive.
function criticalRetrievabilityUrgency(retrievability: number, target: number): number {
  return 1 / (1 + ((retrievability - target) / 0.1) ** 2);
}

function byDueThenPath(a: QueuedCard, b: QueuedCard): number {
  return Date.parse(a.card.fsrs!.due) - Date.parse(b.card.fsrs!.due)
    || a.card.path.localeCompare(b.card.path);
}

// Due learning steps are time-sensitive. Within each tier, reserve the first slots for starred cards.
export function compareQueuePriority(a: QueuedCard, b: QueuedCard): number {
  return Number(b.isShortTermDue) - Number(a.isShortTermDue)
    || Number(b.card.priority === 'high') - Number(a.card.priority === 'high');
}

export function buildReviewQueue(
  cards: readonly CardRecord[],
  settings: RecraftSettings,
  now: Date,
  options: { scope?: AdHocScope; budget?: SessionBudget; excludePaths?: ReadonlySet<string> } = {},
): QueueBuildResult {
  const { scope = { kind: 'all' }, budget, excludePaths } = options;
  const shortTerm: QueuedCard[] = [];
  const reviews: QueuedCard[] = [];
  const newCards: QueuedCard[] = [];
  const recall = createRetrievabilityCalculator(now, settings);
  let pausedCount = 0;
  let overdueReviewCount = 0;

  for (const card of cards) {
    if (excludePaths?.has(card.path) || !matchesAdHocScope(card, scope, settings.savedScopes)) continue;
    if (card.status === 'paused') pausedCount++;
    if (card.fsrsError || card.status !== 'active') continue;
    const { effectiveRetention, priority, isPausedByScope } = resolveCardPolicy(card, settings, { activeScope: scope });
    if (isPausedByScope) {
      pausedCount++;
      continue;
    }
    const isNew = !card.fsrs || card.fsrs.state === 'new';
    if (!isNew && !isCardDue(card.fsrs, now, settings.dayRolloverHour)) continue;
    const isShortTermDue = card.fsrs?.state === 'learning' || card.fsrs?.state === 'relearning';
    const retrievability = recall(card.fsrs);
    const urgencyScore = FOCUS_WEIGHT[priority] * (isNew ? 1
      : criticalRetrievabilityUrgency(retrievability, effectiveRetention));
    const item = { card, effectiveRetention, priority, isNew, isShortTermDue, retrievability, urgencyScore };
    if (isNew) newCards.push(item);
    else if (isShortTermDue) shortTerm.push(item);
    else {
      reviews.push(item);
      if (isCardOverdue(card.fsrs, now, settings.dayRolloverHour)) overdueReviewCount++;
    }
  }

  shortTerm.sort(byDueThenPath);
  reviews.sort((a, b) => b.urgencyScore - a.urgencyScore || byDueThenPath(a, b));
  newCards.sort((a, b) => FOCUS_WEIGHT[b.priority] - FOCUS_WEIGHT[a.priority]
    || a.card.title.localeCompare(b.card.title) || a.card.path.localeCompare(b.card.path));

  const items = [...shortTerm];
  const ratio = Math.floor(settings.newCardInterleaveRatio);
  let nextNew = 0;
  for (const [index, item] of reviews.entries()) {
    items.push(item);
    const candidate = newCards[nextNew];
    if (candidate && ratio > 0 && (index + 1) % ratio === 0) {
      items.push(candidate);
      nextNew++;
    }
  }
  const pool = items.concat(newCards.slice(nextNew));
  // Stable sort preserves urgency and interleaving among peers.
  if (pool.some(item => item.card.priority)) pool.sort(compareQueuePriority);
  return {
    items: budget?.kind === 'count' ? pool.slice(0, Math.max(0, budget.limit)) : pool,
    dueReviewCount: reviews.length,
    shortTermCount: shortTerm.length,
    newCardCount: newCards.length,
    overdueReviewCount,
    pausedCount,
  };
}
