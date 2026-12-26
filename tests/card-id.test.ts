import { describe, expect, it } from 'vitest';
import { findIdConflicts, generateCardId, normalizeCardId } from '../src/core';
import { card } from './core-fixtures';

const random = (bytes: Uint8Array) => crypto.getRandomValues(bytes);

describe('card identity', () => {
  it('accepts any short non-empty string and nothing else', () => {
    expect(normalizeCardId(' abc ')).toBe('abc');
    expect(normalizeCardId('x'.repeat(64))).toHaveLength(64);
    for (const invalid of [undefined, null, '', '   ', 42, {}, 'x'.repeat(65)]) {
      expect(normalizeCardId(invalid)).toBeNull();
    }
  });

  it('mints version 4 UUIDs that do not repeat', () => {
    const ids = new Set(Array.from({ length: 500 }, () => generateCardId(random)));
    expect(ids.size).toBe(500);
    for (const id of ids) {
      expect(id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    }
    // The version and variant bits are set whatever the random source returns.
    expect(generateCardId(() => new Uint8Array(16))).toBe('00000000-0000-4000-8000-000000000000');
  });

  it('groups only the cards that share an identity, oldest first', () => {
    const original = card('Original', { id: 'twin', createdAt: 1 });
    const copy = card('Copy', { id: 'twin', createdAt: 2 });
    expect(findIdConflicts([copy, original, card('Alone')])).toEqual([{ id: 'twin', cards: [original, copy] }]);
    expect(findIdConflicts([original, card('Alone')])).toEqual([]);
    expect(findIdConflicts([])).toEqual([]);
  });
});
