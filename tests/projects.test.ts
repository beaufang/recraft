import type { App, TFile } from 'obsidian';
import { describe, expect, it, vi } from 'vitest';
import {
  buildReviewQueue, DEFAULT_SETTINGS, indexHistory, matchesScopeRule, projectScope, summarizeTopics,
} from '../src/core';
import { buildCardRecordFromFrontmatter } from '../src/obsidian/indexer';
import { createTemplateCard, createTemplateCardForTopic } from '../src/obsidian/card-creator';
import { applyTopicAssignmentToFrontmatter, moveCardToFolder, writeCardStatus } from '../src/obsidian/frontmatter';
import { mergeSettings } from '../src/settings';
import { card, now, scope } from './core-fixtures';

vi.mock('obsidian', () => ({ PluginSettingTab: class {} }));

describe('project membership', () => {
  const file = { path: 'Cards/Test.md', basename: 'Test' } as TFile;
  const fm = { sr_id: 'test', sr_status: 'active' };
  const app = { metadataCache: {
    getFirstLinkpathDest: (name: string) => name === 'Notes/Plan' ? { path: 'Notes/Plan.md' } : null,
    fileToLinktext: () => 'Plan',
  } } as unknown as App;
  it('normalizes text, aliases and lists, omits excluded targets and respects the chosen field', () => {
    const parsed = buildCardRecordFromFrontmatter(app, file, {
      ...fm, project: ['Plan', '[[Notes/Plan#Heading|Alias]]', '[[Other]]', '[[Private/Data]]', null, ' '],
    }, DEFAULT_SETTINGS, '')!;
    expect(parsed.projects).toEqual(['Plan', 'Other']);
    expect(parsed.projectValues).toEqual(['[[Plan]]', '[[Other]]']);
    expect(matchesScopeRule(parsed, { projects: ['[[plan]]'] })).toBe(true);
    expect(matchesScopeRule(parsed, { projects: ['Pla'] })).toBe(false);
    expect(buildCardRecordFromFrontmatter(app, file, { ...fm, project: 'Plan', topic: 'Side' },
      { ...DEFAULT_SETTINGS, projectField: 'topic' }, '')?.projects).toEqual(['Side']);
  });
  it('never expands an empty, paused or narrower project to the global pool', () => {
    const cards = [card('A', { projects: ['Plan', 'Other'], tags: ['systems'] }),
      card('B', { projects: ['Plan B'], links: ['Plan'] }), card('C', { projects: ['Plan'], status: 'draft' })];
    const settings = mergeSettings({ savedScopes: [scope('p', { projects: ['Plan'] }, { paused: true })],
      favorites: ['project:plan', 'project:plan'], projectField: 'sr_id' });
    expect(settings.projectField).toBe('project');
    expect(settings.favorites).toEqual(['project:plan']);
    const queue = (name: string) => buildReviewQueue(cards, settings, now, { scope: projectScope(name, settings.savedScopes) });
    expect(queue('Plan').items).toEqual([]);
    expect(queue('Missing').items).toEqual([]);
    expect(queue('Plan B').items.map(item => item.card.title)).toEqual(['B']);
    expect(matchesScopeRule(cards[0]!, { projects: ['Other'], tags: ['systems'] })).toBe(true);
    expect(matchesScopeRule(cards[0]!, { projects: ['Other'], tags: ['no'] })).toBe(false);
    const topics = summarizeTopics(cards, settings, now).filter(t => t.origin === 'project');
    expect(topics).toHaveLength(3);
    expect(topics.find(t => t.id === 'p')).toMatchObject({ activeCount: 1, paused: true });
    expect(indexHistory(cards, [], settings, now).topics.get('project:other')?.ids).toEqual(new Set(['id-A']));
  });
  it('adds the current project to templates and lets an explicit project take precedence', async () => {
    const create = vi.fn(async (path: string, text: string) => ({ path, text }));
    const vault = { getAbstractFileByPath: () => null, createFolder: vi.fn(), create };
    const host = { vault } as unknown as App;
    const settings = { ...DEFAULT_SETTINGS, currentProject: '[[Plan]]', projectField: 'topic' };
    await createTemplateCard(host, settings, 'selected text');
    await createTemplateCard(host, settings, '', null, '[[Other]]');
    expect(create.mock.calls[0]![1]).toContain('topic:\n  - "[[Plan]]"');
    expect(create.mock.calls[1]![1]).toContain('topic:\n  - "[[Other]]"');
    expect(create.mock.calls[1]![1]).not.toContain('Plan');
  });
  it('inherits valid source projects before the default and supports a deliberate unassigned card', async () => {
    const create = vi.fn(async (path: string, text: string) => ({ path, text }));
    const vault = { getAbstractFileByPath: () => null, createFolder: vi.fn(), create };
    const host = { vault, metadataCache: { ...app.metadataCache, getFileCache: () => ({
      frontmatter: { topic: ['[[Notes/Plan|Alias]]', 'Plan', 'Text', '[[Private/Data]]', '[[Lock.mdenc]]'] },
    }) } } as unknown as App;
    const settings = { ...DEFAULT_SETTINGS, currentProject: 'Default', projectField: 'topic' };
    await createTemplateCard(host, settings, 'from source', file);
    await createTemplateCard(host, settings, 'explicit', file, 'Other');
    await createTemplateCard(host, settings, 'unassigned', file, '');
    await createTemplateCard(host, { ...settings, inheritSourceMetadata: false }, 'fallback', file);
    const notes = create.mock.calls.map(([, text]) => text);
    expect(notes[0]).toContain('topic:\n  - "[[Plan]]"\n  - "Text"\n---');
    expect(notes[0]).not.toMatch(/Private|mdenc|Default/);
    expect(notes[1]).toContain('topic:\n  - "Other"');
    expect(notes[1]).not.toMatch(/Plan|Default/);
    expect(notes[2]).not.toContain('topic:');
    expect(notes[3]).toContain('topic:\n  - "Default"');
  });

  it('rejects a replacement file even if its status and note still match', async () => {
    const host = { fileManager: { processFrontMatter: async (_: TFile, update: (data: typeof fm) => void) =>
      update(fm) } } as unknown as App;
    await expect(writeCardStatus(host, file, 'paused', undefined, { id: 'other', status: 'active' })).rejects.toThrow();
    expect(fm.sr_status).toBe('active');
  });

  it('creates topic cards with tags, links, properties and folder without forcing unrelated currentProject', async () => {
    const create = vi.fn(async (path: string, text: string) => ({ path, text }));
    const createFolder = vi.fn();
    const vault = { getAbstractFileByPath: () => null, createFolder, create };
    const host = { vault } as unknown as App;
    const settings = { ...DEFAULT_SETTINGS, currentProject: '[[Default]]' };
    await createTemplateCardForTopic(host, settings, {
      tags: ['systems'],
      links: ['[[Guide]]'],
      folder: 'Cards/Systems',
      properties: { type: 'concept', tags: 'extra' },
    });
    const [createdPath, content] = create.mock.calls[0]!;
    expect(createdPath).toMatch(/^Cards\/Systems\/闪卡 /);
    expect(content).toContain('categories:\n  - "[[Guide]]"');
    expect(content).toContain('tags:\n  - "systems"\n  - "extra"');
    expect(content).toContain('type: "concept"');
    expect(content).not.toContain('Default');
    expect(createFolder).toHaveBeenCalledWith('Cards/Systems');
  });

  it('appends topic attributes without overwriting existing values and moves cards safely', async () => {
    const data: Record<string, unknown> = {
      sr_id: 'c1', sr_status: 'active', tags: 'existing', Type: 'draft', project: 'Old',
    };
    const changed = applyTopicAssignmentToFrontmatter(data, {
      alreadyMatches: false,
      projects: ['[[Plan]]'],
      links: ['[[Guide]]'],
      tags: ['systems', 'existing'],
      properties: { type: 'concept', owner: 'Alice' },
    }, 'project');
    expect(changed).toBe(true);
    expect(data).toEqual({
      sr_id: 'c1',
      sr_status: 'active',
      tags: ['existing', 'systems'],
      Type: ['draft', 'concept'],
      project: ['Old', '[[Plan]]'],
      categories: ['[[Guide]]'],
      owner: 'Alice',
    });

    const renameFile = vi.fn();
    const createFolder = vi.fn();
    const existing = new Set(['Cards/Arch/Test.md']);
    const host = {
      vault: {
        getAbstractFileByPath: (path: string) => existing.has(path) ? ({ path } as TFile) : null,
        createFolder,
      },
      fileManager: { renameFile },
    } as unknown as App;
    const moved = await moveCardToFolder(host, file, 'Cards/Arch', ['Private']);
    expect(moved).toBe('Cards/Arch/Test 2.md');
    expect(createFolder).toHaveBeenCalledWith('Cards/Arch');
    expect(renameFile).toHaveBeenCalledWith(file, 'Cards/Arch/Test 2.md');
    await expect(moveCardToFolder(host, file, 'Private/Secret', ['Private'])).rejects.toThrow();
  });
});
