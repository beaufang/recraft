import { TFile, type App } from 'obsidian';
import { describe, expect, it, vi } from 'vitest';
import { DEFAULT_SETTINGS } from '../src/core';
import { resolveCardContextLinks } from '../src/obsidian/context-resolver';

vi.mock('obsidian', () => ({ TFile: class {} }));

function note(path: string): TFile {
  return Object.assign(new TFile(), { path, basename: path.split('/').pop()?.replace(/\.md$/, '') });
}

describe('resolveCardContextLinks', () => {
  it('resolves body and property targets, prefers outgoing and filters both directions', () => {
    const card = note('Cards/Q.md');
    const files = [
      card, note('Z.md'), note('A.md'), note('B/Shared.md'), note('A/Shared.md'), note('Back.md'),
      note('Private/Secret.md'), note('Private/Hidden.md'), note('Locked.mdenc'), note('Incoming.mdenc'),
    ];
    const getFirstLinkpathDest = vi.fn((target: string) => files.find(f => f.basename === target) ?? null);
    const app = {
      metadataCache: {
        getFileCache: () => ({
          links: ['Z#part', 'Secret', 'Locked.mdenc', 'Unresolved', 'Q'].map(link => ({ link })),
          frontmatter: { up: '[[A|alias]]', topics: ['[[Z]]', '[[A#part]]'], sr_note: '[[Back]]' },
        }),
        getFirstLinkpathDest,
        resolvedLinks: {
          ...Object.fromEntries(files.map(f => [f.path, { [card.path]: 1 }])),
          'Folder.md': { [card.path]: 1 }, 'Other.md': { 'Not Q.md': 1 },
        },
      },
      vault: { getAbstractFileByPath: (path: string) => files.find(f => f.path === path) ?? { path } },
    } as unknown as App;
    expect(resolveCardContextLinks(app, card, DEFAULT_SETTINGS)).toEqual([
      { title: 'A', path: 'A.md', relation: 'outgoing' },
      { title: 'Z', path: 'Z.md', relation: 'outgoing' },
      { title: 'Back', path: 'Back.md', relation: 'backlink' },
      { title: 'Shared', path: 'A/Shared.md', relation: 'backlink' },
      { title: 'Shared', path: 'B/Shared.md', relation: 'backlink' },
    ]);
    expect(getFirstLinkpathDest).toHaveBeenCalledWith('A', card.path);
    expect(getFirstLinkpathDest).not.toHaveBeenCalledWith('Back', card.path);
  });

  it('does not inspect the cache for an excluded card', () => {
    expect(resolveCardContextLinks({} as App, note('Private/Source.md'), DEFAULT_SETTINGS)).toEqual([]);
  });
});
