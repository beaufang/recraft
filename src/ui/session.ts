import {
  buildReviewQueue, isSameFsrsState, matchesAdHocScope, resolveCardPolicy, type AdHocScope,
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
    if (a.isShortTermDue || b.isShortTermDue) return Number(b.isShortTermDue) - Number(a.isShortTermDue);
    return (order.get(a.card.path) ?? order.size) - (order.get(b.card.path) ?? order.size);
  });
  waiting.sort((a, b) => Date.parse(a.fsrs!.due) - Date.parse(b.fsrs!.due));
  return { ready, waiting };
}

export function sessionProgress(budget: SessionBudget, done: number, remaining: number, elapsed: number) {
  if (budget.kind === 'minutes') return Math.min(1, elapsed / (budget.limit * 60_000));
  if (budget.kind === 'count') return Math.min(1, done / budget.limit);
  return done / Math.max(1, done + remaining);
}

export function extendBudget(done: number): SessionBudget {
  return { kind: 'count', limit: done + 5 };
}
