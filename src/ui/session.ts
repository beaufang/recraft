import {
  buildReviewQueue, compareQueuePriority, isSameFsrsState, matchesAdHocScope, resolveCardPolicy, type AdHocScope,
  type CardRecord, type FsrsCardState, type RecraftSettings, type SessionBudget,
} from '../core';

export function makeKeyPointKeys(points: readonly string[]): string[] {
  const counts = new Map<string, number>();
  return points.map(point => {
    const occurrence = counts.get(point) ?? 0;
    counts.set(point, occurrence + 1);
    return point + '\0' + occurrence;
  });
}

export function sessionPool(
  cards: readonly CardRecord[], settings: RecraftSettings, scope: AdHocScope, now: Date,
  reviewed: ReadonlyMap<string, FsrsCardState>, order: ReadonlyMap<string, number>,
) {
  const waiting: CardRecord[] = [];
  const available: CardRecord[] = [];
  for (const record of cards) {
    if (record.fsrsError || record.status !== 'active') continue;
    const local = reviewed.get(record.path);
    // Keep a card graduated in this session out until a newer synced review supersedes it.
    if (local && local.state === 'review' && isSameFsrsState(record.fsrs, local)) continue;
    if ((record.fsrs?.state === 'learning' || record.fsrs?.state === 'relearning')
      && Date.parse(record.fsrs.due) > now.getTime()) {
      if (matchesAdHocScope(record, scope, settings.savedScopes)
        && !resolveCardPolicy(record, settings, { activeScope: scope }).isPausedByScope) waiting.push(record);
    } else available.push(record);
  }
  // Preserve interleaving across ratings, while prioritizing newly due steps.
  const ready = buildReviewQueue(available, settings, now, { scope }).items.slice();
  ready.sort((a, b) => {
    const priority = compareQueuePriority(a, b);
    if (priority || a.isShortTermDue) return priority;
    return (order.get(a.card.path) ?? order.size) - (order.get(b.card.path) ?? order.size);
  });
  waiting.sort((a, b) => Date.parse(a.fsrs!.due) - Date.parse(b.fsrs!.due));
  return { ready, waiting };
}

/** A future learning step joins the count only when it becomes actionable. */
export function sessionProgress(budget: SessionBudget, done: number, ready: number, elapsed: number) {
  if (budget.kind === 'minutes') {
    const remaining = Math.max(0, budget.limit * 60_000 - Math.max(0, elapsed));
    return {
      ratio: 1 - remaining / (budget.limit * 60_000),
      counter: done + ' 张 · 剩余 ' + Math.ceil(remaining / 60_000) + ' 分钟',
    };
  }
  const total = budget.kind === 'count' ? Math.min(budget.limit, done + ready) : done + ready;
  return {
    ratio: total ? Math.min(1, done / total) : 0,
    counter: total ? done + ' / ' + total : '已处理 ' + done + ' 张',
  };
}
