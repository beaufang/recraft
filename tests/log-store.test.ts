import type { App } from 'obsidian';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ReviewLogEntry } from '../src/core';
import { getOrCreateDeviceId, ReviewLogStore } from '../src/obsidian/log-store';

const { requireApiVersion } = vi.hoisted(() => ({ requireApiVersion: vi.fn(() => true) }));
vi.mock('obsidian', () => ({ requireApiVersion }));

const entry: ReviewLogEntry = {
  cardId: 'card-1', cardPath: 'Card.md', ts: '2026-01-02T12:00:00Z', rating: 3, state: 'review',
  elapsedDays: 2, scheduledDays: 6,
};
const logs = '.config/plugins/recraft/logs';

function host(stored: unknown = 'dev-123') {
  const folders = new Set<string>();
  const files = new Map<string, string>();
  const adapter = {
    exists: async (path: string) => folders.has(path) || files.has(path),
    mkdir: vi.fn(async (path: string) => { folders.add(path); }),
    append: vi.fn(async (path: string, line: string) => { files.set(path, (files.get(path) ?? '') + line); }),
    write: async (path: string, content: string) => { files.set(path, content); },
    read: async (path: string) => files.get(path) ?? '',
    list: async () => ({ files: [...files.keys()], folders: [] }),
  };
  const saveLocalStorage = vi.fn((_: string, id: string) => { stored = id; });
  const app = {
    loadLocalStorage: () => stored, saveLocalStorage, vault: { configDir: '.config', adapter },
  } as unknown as App;
  return { app, adapter, files, folders, saveLocalStorage, store: new ReviewLogStore(app) };
}

afterEach(() => {
  vi.unstubAllGlobals();
  requireApiVersion.mockReturnValue(true);
});

describe('device-local review logs', () => {
  it.each([null, 3, '../escape', 'abc', 'x'.repeat(65)])('replaces invalid id %s once', invalid => {
    const { app, saveLocalStorage } = host(invalid);
    const id = getOrCreateDeviceId(app);
    expect(id).toMatch(/^dev-[a-zA-Z0-9_-]+$/);
    expect(getOrCreateDeviceId(app)).toBe(id);
    expect(saveLocalStorage).toHaveBeenCalledExactlyOnceWith('recraft-device-id', id);
  });

  it('migrates the legacy device id once and keeps writing to the same shard', () => {
    const { store, saveLocalStorage } = host(null);
    const getItem = vi.fn(() => 'legacy-1');
    vi.stubGlobal('window', { localStorage: { getItem } });
    expect(store.getLogFilePath()).toBe(logs + '/legacy-1.jsonl');
    expect(store.getLogFilePath()).toBe(logs + '/legacy-1.jsonl');
    expect(saveLocalStorage).toHaveBeenCalledExactlyOnceWith('recraft-device-id', 'legacy-1');
    expect(getItem).toHaveBeenCalledExactlyOnceWith('recraft-device-id');
  });

  it('uses the configured directory, plugin id and valid existing device id', () => {
    const { app, saveLocalStorage } = host('A_b-1');
    expect(new ReviewLogStore(app, 'test').getLogFilePath()).toBe('.config/plugins/test/logs/A_b-1.jsonl');
    expect(saveLocalStorage).not.toHaveBeenCalled();
  });

  it('persists locally before Obsidian 1.8.7 even without crypto.randomUUID', () => {
    const { app, saveLocalStorage } = host();
    requireApiVersion.mockReturnValue(false);
    const local = new Map<string, string>();
    vi.stubGlobal('window', { localStorage: { getItem: local.get.bind(local), setItem: local.set.bind(local) } });
    vi.stubGlobal('crypto', undefined);
    const id = getOrCreateDeviceId(app);
    expect(id).toMatch(/^dev-[0-9a-f]{32}$/);
    expect(getOrCreateDeviceId(app)).toBe(id);
    expect(saveLocalStorage).not.toHaveBeenCalled();
  });

  it('does not create a missing directory while reading, then creates parents and appends JSONL', async () => {
    const { store, folders, files } = host();
    expect(await store.readAllMerged()).toEqual([]);
    expect(folders.size).toBe(0);
    expect(await store.append(entry)).toBe(true);
    expect([...folders]).toEqual(['.config', '.config/plugins', '.config/plugins/recraft', logs]);
    expect(files.get(logs + '/dev-123.jsonl')).toBe(JSON.stringify(entry) + '\n');
  });

  it('merges multiple devices chronologically and ignores duplicate or malformed records', async () => {
    const { store, files } = host();
    await store.append(entry);
    const earlier = { ...entry, ts: '2025-12-31T12:00:00Z' };
    files.set(logs + '/other.jsonl', [JSON.stringify(entry), 'broken', JSON.stringify(earlier)].join('\n'));
    files.set(logs + '/data.json', JSON.stringify({ ...entry, cardPath: 'Other.md' }));
    expect(await store.readAllMerged()).toEqual([earlier, entry]);
    expect(await store.readHistory()).toMatchObject({ files: 2, duplicates: 1, invalid: 1, legacy: 0, failed: 0 });
  });

  it('serializes overlapping fallback writes when append is unavailable', async () => {
    const { store, adapter } = host();
    Reflect.deleteProperty(adapter, 'append');
    const other = { ...entry, cardId: 'card-2', cardPath: 'Other.md' };
    expect(await Promise.all([store.append(entry), store.append(other)])).toEqual([true, true]);
    expect(await store.readAllMerged()).toEqual([entry, other]);
  });

  it('survives a failed append and accepts the next review', async () => {
    const { store, adapter } = host();
    adapter.append.mockRejectedValueOnce(new Error('Read only'));
    expect(await store.append(entry)).toBe(false);
    expect(await store.append(entry)).toBe(true);
    expect(await store.readAllMerged()).toEqual([entry]);
  });

  it('removes only the matching last entry from the device shard on undo', async () => {
    const { store } = host();
    const second = { ...entry, ts: '2026-01-03T12:00:00Z', rating: 1 as const };
    await store.append(entry);
    await store.append(second);
    expect(await store.removeLastMatching(second.ts, second.cardId)).toBe(true);
    expect(await store.readAllMerged()).toEqual([entry]);
    expect(await store.removeLastMatching(second.ts, second.cardId)).toBe(false);
  });
});
