import type { CardRecord } from './types';

export const MAX_CARD_ID_LENGTH = 64;

/** Fills the given bytes with random values; the host passes `crypto.getRandomValues`. */
export type RandomBytes = (bytes: Uint8Array) => Uint8Array;

/**
 * Any non-empty string of at most 64 characters is a valid identity. How it was made is the writer's business:
 * the plugin, an external AI and a hand-edited template all get the same treatment.
 */
export function normalizeCardId(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const id = value.trim();
  return id.length > 0 && id.length <= MAX_CARD_ID_LENGTH ? id : null;
}

/** A random UUID: always a string to YAML, and a shape every tool and model already knows. */
export function generateCardId(random: RandomBytes): string {
  const bytes = random(new Uint8Array(16));
  bytes[6] = ((bytes[6] ?? 0) & 0x0f) | 0x40;
  bytes[8] = ((bytes[8] ?? 0) & 0x3f) | 0x80;
  const hex = Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

/** Cards that share one identity, oldest first so a copy is the last row of its group. */
export interface IdConflict {
  readonly id: string;
  readonly cards: readonly CardRecord[];
}

export function findIdConflicts(cards: Iterable<CardRecord>): IdConflict[] {
  const groups = new Map<string, CardRecord[]>();
  for (const card of cards) {
    const group = groups.get(card.id);
    if (group) group.push(card);
    else groups.set(card.id, [card]);
  }
  return [...groups].filter(([, group]) => group.length > 1).map(([id, group]) => ({
    id,
    cards: [...group].sort((a, b) => (a.createdAt ?? 0) - (b.createdAt ?? 0) || a.path.localeCompare(b.path)),
  }));
}
