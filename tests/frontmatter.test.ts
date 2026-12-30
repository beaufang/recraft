import type { App, TFile } from 'obsidian';
import { describe, expect, it, vi } from 'vitest';
import {
  CardConflictError, commitCardReview, extractCardProperties, readCardFrontmatter, readLatestCardFrontmatter, readLatestCardStatus, readUnregisteredCard, restoreCardSchedulingState, writeCardDueDate, writeCardId, writeCardSchedulingState, writeCardStatus,
} from '../src/obsidian/frontmatter';
import { readCardRecord, scanCardFile } from '../src/obsidian/indexer';
import {
  applyReview, buildReviewQueue, DEFAULT_SETTINGS, MIN_FSRS_STABILITY,
  parseCardLog, planSmoothReschedule, previewReview, serializeCardLogEntry, summarizeTopics,
} from '../src/core';

const file = { path: 'Notes/Q.md', basename: 'Q' } as TFile;
const scheduled = {
  sr_id: 'card-1', sr_status: 'paused', sr_state: 'review', sr_due: '2026-02-01T00:00:00Z', sr_reps: 5,
  sr_stability: 8.17, sr_difficulty: 7.2, sr_last_review: '2026-01-01T00:00:00Z', sr_lapses: 2,
  sr_retention: 0.95, sr_note: ' revise ', question: ' why? ', categories: ['[[Topic]]'],
};

function host(frontmatter: Record<string, unknown>) {
  const processFrontMatter = vi.fn(async (_file: TFile, change: (fm: Record<string, unknown>) => void) =>
    change(frontmatter));
  const app = {
    fileManager: { processFrontMatter },
    metadataCache: { getFirstLinkpathDest: (target: string) => target === 'Alias' ? { path: 'Private/A.md' } : null,
      getFileCache: () => ({ frontmatter, links: [{ link: 'Body#heading' }] }) },
  } as unknown as App;
  return { app, processFrontMatter };
}

describe('card frontmatter', () => {
  it('requires a recognized status and permits lazy scheduling only when no state exists', () => {
    expect(readCardFrontmatter(undefined)).toBeNull();
    expect(readCardFrontmatter({ sr_status: 'archived' })).toBeNull();
    expect(readCardFrontmatter({ sr_status: 'active' })).toBeNull();
    expect(readCardFrontmatter({ sr_status: 'active', sr_id: '  ' })).toBeNull();
    expect(readCardFrontmatter({ sr_status: 'active', sr_id: 42 })).toBeNull();
    expect(readCardFrontmatter({ sr_status: 'active', sr_id: 'x'.repeat(65) })).toBeNull();
    expect(readCardFrontmatter({ ...scheduled, sr_id: ' card-1 ' })?.id).toBe('card-1');
    expect(readCardFrontmatter({ ...scheduled, sr_id: 'x'.repeat(64) })?.id).toHaveLength(64);
    expect(readUnregisteredCard({ sr_status: 'draft' })).toBe('draft');
    expect(readUnregisteredCard({ sr_status: 'active', sr_id: 'x'.repeat(65) })).toBe('active');
    expect(readUnregisteredCard(scheduled)).toBeNull();
    expect(readUnregisteredCard({ sr_status: 'archived' })).toBeNull();
    expect(readUnregisteredCard(undefined)).toBeNull();
    expect(readCardFrontmatter({ sr_id: 'card-1', sr_status: 'active', sr_due: null })?.fsrsError).toBeUndefined();
    expect(readCardFrontmatter({ sr_id: 'card-1', sr_status: 'active', sr_learning_step: 0 })?.fsrsError).toBeTruthy();
    expect(readCardFrontmatter({ ...scheduled, sr_due: 'broken' })?.fsrs).toBeNull();
    expect(readCardFrontmatter({ ...scheduled, sr_stability: Infinity })?.fsrs).toBeNull();
    expect(readCardFrontmatter({ ...scheduled, sr_retention: 1 })?.retentionOverride).toBeUndefined();
  });

  it.each([
    { sr_reps: -1 }, { sr_reps: 1.1 }, { sr_reps: Number.MAX_SAFE_INTEGER + 1 },
    { sr_lapses: -1 }, { sr_stability: 0 }, { sr_stability: 0.0005 }, { sr_difficulty: 0 }, { sr_difficulty: 11 },
    { sr_due: '2026-02-30T12:00:00Z' }, { sr_due: '01/01/2026' }, { sr_last_review: undefined },
    { sr_state: 'unknown' }, { sr_state: 'learning', sr_learning_step: -1 },
    { sr_learning_step: 0.5 }, { sr_learning_step: '1' }, { sr_learning_step: Infinity },
  ])('isolates damaged metadata %o without overwriting history', async patch => {
    const fm = { ...scheduled, sr_status: 'active', ...patch };
    const before = { ...fm };
    const { app } = host(fm);
    const record = readCardRecord(app, file, DEFAULT_SETTINGS)!;
    expect(record.fsrs).toBeNull();
    expect(record.fsrsError).toBeTruthy();
    const now = new Date('2026-12-26');
    expect(buildReviewQueue([record], DEFAULT_SETTINGS, now)).toMatchObject({ newCardCount: 0, items: [] });
    expect(summarizeTopics([record], DEFAULT_SETTINGS, now)).toEqual([]);
    expect(planSmoothReschedule([record], DEFAULT_SETTINGS, now).moves).toEqual([]);
    const compute = vi.fn();
    await expect(commitCardReview(app, file, null, compute)).rejects.toThrow('Corrupted scheduling metadata.');
    await expect(writeCardDueDate(app, file, now.toISOString())).rejects.toThrow(CardConflictError);
    expect(compute).not.toHaveBeenCalled();
    expect(fm).toEqual(before);
  });

  it('accepts legacy steps and zero metrics only on new cards, and persists relearning steps', async () => {
    expect(readCardFrontmatter({ ...scheduled, sr_state: 'new', sr_difficulty: 0, sr_stability: 0 })?.fsrs).toBeTruthy();
    const fm = { ...scheduled, sr_state: 'relearning' };
    const { app } = host(fm);
    const state = readCardFrontmatter(fm)!.fsrs!;
    expect(state.learningStep).toBeUndefined();
    await writeCardSchedulingState(app, file, state);
    expect(fm).toHaveProperty('sr_learning_step', 0);
    await writeCardSchedulingState(app, file, { ...state, state: 'review' });
    expect(fm).not.toHaveProperty('sr_learning_step');
  });

  it('never rounds stability below FSRS minimum across repeated Again lapses', async () => {
    const fm: Record<string, unknown> = { sr_id: 'card-1', sr_status: 'active' };
    const { app } = host(fm);
    let now = new Date('2026-12-26T09:00:00.000Z');
    for (let i = 0; i < 10; i++) {
      const current = readCardFrontmatter(fm)!;
      expect(current.fsrsError).toBeUndefined();
      await commitCardReview(app, file, current.fsrs, disk =>
        applyReview(disk.fsrs, file.path, 1, now, { enableFuzz: false }));
      const reread = readCardFrontmatter(fm)!;
      expect(reread.fsrsError).toBeUndefined();
      expect(reread.fsrs?.stability).toBeGreaterThanOrEqual(MIN_FSRS_STABILITY);
      expect(() => previewReview(reread.fsrs, file.path, now, { enableFuzz: false })).not.toThrow();
      now = new Date(Date.parse(reread.fsrs!.due) + 60_000);
    }
  });

  it('rejects commitCardReview when only sr_learning_step changed on disk', async () => {
    const fm: Record<string, unknown> = {
      ...scheduled, sr_status: 'active', sr_state: 'learning', sr_learning_step: 0,
    };
    const { app } = host(fm);
    const snapshot = readCardFrontmatter(fm)!.fsrs!;
    fm.sr_learning_step = 1;
    await expect(commitCardReview(app, file, snapshot, disk =>
      applyReview(disk.fsrs, file.path, 3, new Date('2026-12-26T09:00:00.000Z')))).rejects.toThrow(CardConflictError);
  });

  it('rejects stale notes and status transitions before mutating frontmatter', async () => {
    const fm = { ...scheduled, sr_status: 'rewrite', sr_note: 'remote' };
    const { app } = host(fm);
    await expect(writeCardStatus(app, file, 'active', undefined, { status: 'rewrite', note: 'old' }))
      .rejects.toThrow('Card note changed.');
    await expect(writeCardStatus(app, file, 'graduated', undefined, { status: 'active' }))
      .rejects.toThrow('Card status changed.');
    expect(fm).toMatchObject({ sr_status: 'rewrite', sr_note: 'remote' });
    await writeCardStatus(app, file, 'active', undefined, { status: 'rewrite', note: ' remote ' });
    expect(fm).not.toHaveProperty('sr_note');
  });

  it('restores the original draft note on undo and removes only newly added notes', async () => {
    const fm: Record<string, unknown> = { sr_id: 'card-1', sr_status: 'draft', sr_note: 'original' };
    const { app } = host(fm);
    await writeCardStatus(app, file, 'active');
    await writeCardStatus(app, file, 'draft', 'original', { id: 'card-1', status: 'active', note: '' });
    expect(fm.sr_note).toBe('original');
    await writeCardStatus(app, file, 'rewrite', 'new');
    await writeCardStatus(app, file, 'draft', '', { id: 'card-1', status: 'rewrite', note: 'new' });
    expect(fm).not.toHaveProperty('sr_note');
  });

  it('filters unresolved private paths, encrypted notes and resolved aliases from topics', () => {
    const { app } = host({ sr_id: 'card-1', sr_status: 'active', categories: ['[[Private/Secret]]', '[[Lock.mdenc]]', '[[Alias]]'] });
    const record = readCardRecord(app, file, DEFAULT_SETTINGS)!;
    expect(record.links).toEqual(['Body']);
    expect(summarizeTopics([record], DEFAULT_SETTINGS, new Date()).map(topic => topic.label)).toEqual(['Body']);
  });

  it('reads complete state and refreshes from cache on each call', () => {
    const fm = { ...scheduled };
    const { app } = host(fm);
    expect(readLatestCardFrontmatter(app, file)).toEqual({
      id: 'card-1', status: 'paused', note: 'revise', questionOverride: 'why?', retentionOverride: 0.95,
      fsrs: { state: 'review', reps: 5, lapses: 2, stability: 8.17, difficulty: 7.2,
        due: scheduled.sr_due, lastReview: scheduled.sr_last_review },
    });
    fm.sr_status = 'draft';
    expect(readLatestCardFrontmatter(app, file)?.status).toBe('draft');
  });

  it('atomically changes only sr_due, including for a paused card', async () => {
    const fm = { ...scheduled };
    const { app, processFrontMatter } = host(fm);
    const next = '2026-03-01T00:00:00Z';
    await writeCardDueDate(app, file, next);
    expect(processFrontMatter).toHaveBeenCalledExactlyOnceWith(file, expect.any(Function));
    expect(fm).toEqual({ ...scheduled, sr_due: next });
  });

  it('refuses stale rating and reschedule writes inside the atomic transaction', async () => {
    const fm = { ...scheduled, sr_status: 'active' };
    const { app } = host(fm);
    const previous = readCardFrontmatter(fm)!.fsrs!;
    fm.sr_due = '2026-05-01T00:00:00Z';
    const synced = { ...fm };
    await expect(writeCardSchedulingState(app, file, previous, 'active', previous)).rejects.toThrow();
    await expect(writeCardDueDate(app, file, previous.due, previous.due)).rejects.toThrow();
    expect(fm).toEqual(synced);
  });

  it('trims rewrite notes and removes them when reactivated', async () => {
    const fm = { ...scheduled };
    const { app } = host(fm);
    await writeCardStatus(app, file, 'rewrite', ' fix example ');
    expect(fm.sr_note).toBe('fix example');
    await writeCardStatus(app, file, 'active');
    expect(fm.sr_status).toBe('active');
    expect(fm).not.toHaveProperty('sr_note');
  });

  it('keeps normalized scalars and lists without leaking scheduling or cache metadata', () => {
    expect(extractCardProperties(undefined)).toEqual({});
    expect(extractCardProperties({
      sr_note: '[[Private]]', sr_other: true, position: 1, nested: {}, blank: ' ',
      name: ' topic ', level: 0, done: false, parts: [' one ', 2, true, null, {}, ['nested']],
    })).toEqual({ name: 'topic', level: '0', done: 'false', parts: ['one', '2', 'true'] });
  });

  it('indexes body and arbitrary property links once, skipping sr_* links', () => {
    const { app } = host({ ...scheduled, up: '[[Parent|Alias]]', related: ['[[Body]]', '[[A#part]]'],
      topics: 'See [[A]] and [[B]]', sr_note: '[[Ignored]]', published: true });
    const record = readCardRecord(app, file, DEFAULT_SETTINGS);
    expect(record?.links).toEqual(['Body', 'Topic', 'Parent', 'A', 'B']);
    expect(record?.properties).toMatchObject({ published: 'true', question: 'why?' });
    expect(record?.properties).not.toHaveProperty('sr_status');
    expect(record?.properties).not.toHaveProperty('sr_id');
  });

  it('keeps a note without an identity out of the index and out of every scheduling write', async () => {
    const fm = { sr_status: 'active' };
    const { app, processFrontMatter } = host(fm);
    expect(readCardRecord(app, file, DEFAULT_SETTINGS)).toBeNull();
    expect(scanCardFile(app, file, DEFAULT_SETTINGS))
      .toEqual({ kind: 'unregistered', note: { path: file.path, title: 'Q', status: 'active' } });
    expect(readLatestCardStatus(app, file)).toBe('active');
    await expect(commitCardReview(app, file, null, () => { throw new Error('must not run'); }))
      .rejects.toThrow(CardConflictError);
    await expect(writeCardDueDate(app, file, '2026-03-01T00:00:00Z')).rejects.toThrow(CardConflictError);
    expect(await writeCardStatus(app, file, 'draft')).toBeNull();
    expect(fm).toEqual({ sr_status: 'draft' });
  });

  it('registers a note once and replaces its identity only when forced', async () => {
    const fm: Record<string, unknown> = { sr_status: 'active' };
    const { app, processFrontMatter } = host(fm);
    expect(await writeCardId(app, file, 'card-9')).toBe(true);
    expect(await writeCardId(app, file, 'card-10')).toBe(false);
    expect(processFrontMatter).toHaveBeenCalledTimes(2);
    expect(readCardRecord(app, file, DEFAULT_SETTINGS)?.id).toBe('card-9');
    await writeCardId(app, file, 'card-11', true);
    expect(fm).toEqual({ sr_id: 'card-11', sr_status: 'active' });
    expect(readLatestCardStatus(app, file)).toBe('active');
  });

  it('clears sr_log when forcing a new identity and resets stale sr_log on inert new cards', async () => {
    const stale = serializeCardLogEntry({
      ts: '2025-01-01T00:00:00.000Z', rating: 3, state: 'new', elapsedDays: 0, scheduledDays: 1,
    });
    const fm: Record<string, unknown> = { sr_id: 'card-1', sr_status: 'active', sr_log: stale };
    const { app } = host(fm);
    expect(await writeCardId(app, file, 'card-2', true)).toBe(true);
    expect(fm).toEqual({ sr_id: 'card-2', sr_status: 'active' });

    // A copied note whose scheduling fields were removed manually still carries stale sr_log hidden by CSS.
    fm.sr_log = stale;
    expect(readCardFrontmatter(fm)?.fsrsError).toBeUndefined();
    const t1 = new Date('2026-03-01T10:00:00.123Z');
    const { rawLog } = await commitCardReview(app, file, null, disk =>
      applyReview(disk.fsrs, disk.id, 3, t1, { enableFuzz: false }), 1800);
    expect(parseCardLog(rawLog, 'card-2')).toHaveLength(1);
    expect(parseCardLog(rawLog, 'card-2')[0]).toMatchObject({ ts: t1.toISOString(), rating: 3, state: 'new', durationMs: 1800 });
  });

  it('never blocks reviews for corrupted sr_log, silently heals bad segments, and reverts sr_log on undo', async () => {
    const good = serializeCardLogEntry({
      ts: '2026-01-01T00:00:00.000Z', rating: 3, state: 'new', elapsedDays: 0, scheduledDays: 1, durationMs: 1000,
    });
    const fm: Record<string, unknown> = { ...scheduled, sr_status: 'active', sr_log: `${good};broken-segment` };
    const { app } = host(fm);
    expect(readCardFrontmatter(fm)?.fsrsError).toBeUndefined();
    const before = readCardFrontmatter(fm)!.fsrs!;
    const t2 = new Date('2026-02-02T00:00:00.456Z');
    const { outcome, rawLog } = await commitCardReview(app, file, before, disk =>
      applyReview(disk.fsrs, disk.id, 4, t2, { enableFuzz: false }), 2200);
    expect(fm.sr_log).toBe(rawLog);
    expect(rawLog).not.toContain('broken-segment');
    expect(parseCardLog(rawLog, 'card-1')).toHaveLength(2);

    const restored = await restoreCardSchedulingState(app, file, before, outcome.nextState);
    expect(restored).toBe(good);
    expect(fm.sr_log).toBe(good);

    // Non-string sr_log resets cleanly on next review.
    fm.sr_log = ['corrupted'];
    expect(readCardFrontmatter(fm)?.fsrsError).toBeUndefined();
    const { rawLog: resetLog } = await commitCardReview(app, file, before, disk =>
      applyReview(disk.fsrs, disk.id, 2, t2, { enableFuzz: false }), 900);
    expect(parseCardLog(resetLog, 'card-1')).toHaveLength(1);
    expect(parseCardLog(resetLog, 'card-1')[0]).toMatchObject({ rating: 2, durationMs: 900 });
  });

  it('ignores excluded paths before looking at the frontmatter', () => {
    const { app } = host(scheduled);
    const hidden = { path: 'Private/Q.md', basename: 'Q' } as TFile;
    expect(scanCardFile(app, hidden, DEFAULT_SETTINGS)).toBeNull();
    expect(readCardRecord(app, hidden, DEFAULT_SETTINGS)).toBeNull();
  });

  it('restores prior scheduling state or clears lazy-new fields on undo and rejects stale conflicts', async () => {
    const fm: Record<string, unknown> = { sr_id: 'card-1', sr_status: 'active' };
    const { app } = host(fm);
    const first = applyReview(null, 'card-1', 3, new Date('2026-03-01T10:00:00Z')).nextState;
    await writeCardSchedulingState(app, file, first, 'active', null);
    expect(fm.sr_reps).toBe(1);
    await restoreCardSchedulingState(app, file, null, first);
    expect(fm).toEqual({ sr_id: 'card-1', sr_status: 'active' });

    await writeCardSchedulingState(app, file, first, 'active', null);
    const second = applyReview(first, 'card-1', 3, new Date('2026-03-02T10:00:00Z')).nextState;
    await writeCardSchedulingState(app, file, second, 'active', first);
    await restoreCardSchedulingState(app, file, first, second);
    expect(readCardFrontmatter(fm)?.fsrs).toEqual(first);
    await expect(restoreCardSchedulingState(app, file, null, second)).rejects.toThrow(CardConflictError);
  });
});
