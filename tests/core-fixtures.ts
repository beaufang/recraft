import type { CardRecord, FsrsCardState, SavedScope, ScopeRule } from '../src/core';

export const now = new Date(2026, 11, 26, 10);
export const today = new Date(2026, 11, 26, 4);

export function review(overrides: Partial<FsrsCardState> = {}): FsrsCardState {
  return {
    state: 'review',
    due: new Date(today.getTime() - 1).toISOString(),
    stability: 10,
    difficulty: 5,
    lastReview: new Date(now.getTime() - 10 * 86_400_000).toISOString(),
    reps: 5,
    lapses: 0,
    ...overrides,
  };
}

export function card(title: string, overrides: Partial<CardRecord> = {}): CardRecord {
  return {
    title, path: title + '.md', status: 'active', fsrs: null, tags: [], links: [], ...overrides,
  };
}

export function scope(id: string, rule: ScopeRule, overrides: Partial<SavedScope> = {}): SavedScope {
  return { id, name: id, rule, priority: 'normal', paused: false, ...overrides };
}
