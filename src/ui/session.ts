import {
  buildReviewQueue, matchesAdHocScope, resolveCardPolicy, type AdHocScope,
  type CardRecord, type FsrsCardState, type RecraftSettings, type SessionBudget,
} from '../core';

export function sessionPool(
  cards: readonly CardRecord[], settings: RecraftSettings, scope: AdHocScope, now: Date,
  reviewed: ReadonlyMap<string, FsrsCardState>, order: ReadonlyMap<string, number>,
) {
  const waiting: CardRecord[] = [];
  const available: CardRecord[] = [];
  for (const record of cards) {
    if (record.status !== 'active') continue;
    const local = reviewed.get(record.path);
    // The learning step is session-only. A later synced review supersedes it.
    const sameReview = local && record.fsrs?.lastReview === local.lastReview && record.fsrs.due === local.due;
    if (sameReview && local.state === 'review') continue;
    const card = sameReview ? { ...record, fsrs: local } : record;
    if ((card.fsrs?.state === 'learning' || card.fsrs?.state === 'relearning')
      && Date.parse(card.fsrs.due) > now.getTime()) {
      if (matchesAdHocScope(card, scope, settings.savedScopes)
        && !resolveCardPolicy(card, settings, { activeScope: scope }).isPausedByScope) waiting.push(card);
    } else available.push(card);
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
