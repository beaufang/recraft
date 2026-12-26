import type { App, TFile } from 'obsidian';
import { describe, expect, it, vi } from 'vitest';
import {
  extractCardProperties, readCardFrontmatter, readLatestCardFrontmatter, writeCardDueDate, writeCardSchedulingState, writeCardStatus,
} from '../src/obsidian/frontmatter';
import { readCardRecord } from '../src/obsidian/indexer';
import { DEFAULT_SETTINGS } from '../src/core';

const file = { path: 'Notes/Q.md', basename: 'Q' } as TFile;
const scheduled = {
  sr_status: 'paused', sr_state: 'review', sr_due: '2026-02-01T00:00:00Z', sr_reps: 5,
  sr_stability: 8.17, sr_difficulty: 7.2, sr_last_review: '2026-01-01T00:00:00Z', sr_lapses: 2,
  sr_retention: 0.95, sr_note: ' revise ', question: ' why? ', categories: ['[[Topic]]'],
};

function host(frontmatter: Record<string, unknown>) {
  const processFrontMatter = vi.fn(async (_file: TFile, change: (fm: Record<string, unknown>) => void) =>
    change(frontmatter));
  const app = {
    fileManager: { processFrontMatter },
    metadataCache: { getFileCache: () => ({ frontmatter, links: [{ link: 'Body#heading' }] }) },
  } as unknown as App;
  return { app, processFrontMatter };
}

describe('card frontmatter', () => {
  it('requires a recognized status and treats incomplete scheduling as new', () => {
    expect(readCardFrontmatter(undefined)).toBeNull();
    expect(readCardFrontmatter({ sr_status: 'archived' })).toBeNull();
    expect(readCardFrontmatter({ sr_status: 'active' })?.fsrs).toBeNull();
    expect(readCardFrontmatter({ ...scheduled, sr_due: 'broken' })?.fsrs).toBeNull();
    expect(readCardFrontmatter({ ...scheduled, sr_stability: Infinity })?.fsrs).toBeNull();
    expect(readCardFrontmatter({ ...scheduled, sr_retention: 1 })?.retentionOverride).toBeUndefined();
  });

  it('reads complete state and refreshes from cache on each call', () => {
    const fm = { ...scheduled };
    const { app } = host(fm);
    expect(readLatestCardFrontmatter(app, file)).toEqual({
      status: 'paused', note: 'revise', questionOverride: 'why?', retentionOverride: 0.95,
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
  });
});
