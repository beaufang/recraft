import type { App, TFile } from 'obsidian';
import { describe, expect, it, vi } from 'vitest';
import { DEFAULT_SETTINGS, parseCardMarkdown } from '../src/core';
import {
  buildAtomicCardMarkdown, createAtomicCardFile, extractSourceNoteMetadata, sanitizeCardFilename,
} from '../src/obsidian/card-creator';

const draft = { question: ' Why? ', answer: ' Because. ', created: '2026-12-25' };
const parse = (markdown: string) => parseCardMarkdown(markdown, { fallbackTitle: 'Missing' });

function mockVault(existing: string[] = []) {
  const paths = new Set(existing);
  const vault = {
    getAbstractFileByPath: (path: string) => paths.has(path) ? { path } : null,
    createFolder: vi.fn(async (path: string) => { paths.add(path); }),
    create: vi.fn(async (path: string, content: string) => ({ path, content })),
  };
  return { app: { vault } as unknown as App, vault };
}

describe('atomic card creation', () => {
  it('sanitizes paths and Obsidian characters, preserving Unicode', () => {
    expect(sanitizeCardFilename(' .文\\/:*?"<>|#[]^   字 . ')).toBe('文 字');
    expect(sanitizeCardFilename(' ... #?')).toBe('Untitled card');
    expect(sanitizeCardFilename('a'.repeat(130))).toBe('a'.repeat(120));
  });

  it('produces a plain single-question card with only lazy scheduling metadata', () => {
    const md = buildAtomicCardMarkdown(draft);
    expect(md).toBe('---\ncreated: "2026-12-25"\nsr_status: draft\n---\n\n# Why?\n\nBecause.\n');
    expect(parse(md)).toMatchObject({ question: 'Why?', sections: [{ heading: null, content: 'Because.' }] });
  });

  it('quotes YAML control characters and separates hints, checklists and sources', () => {
    const md = buildAtomicCardMarkdown({
      ...draft, status: 'active', tags: ['#a: "quote"', 'a\nb'], categories: ['[[Topic]]'],
      hint: ' Think ', keyPoints: [' One ', '', 'Two'], sourceTitle: 'Source',
    });
    expect(md).toContain('categories:\n  - "[[Topic]]"');
    expect(md).toContain('  - "#a: \\"quote\\""\n  - "a\\nb"');
    expect(md.match(/^sr_.+$/gm)).toEqual(['sr_status: active']);
    expect(parse(md)).toMatchObject({
      hint: 'Think', keyPoints: ['One', 'Two'],
      sections: [{ heading: '解析', content: 'Because.\n\n来源：[[Source]]' }],
    });
  });

  it('round-trips a multiline question with a code fence', () => {
    const question = 'Why?\n~~~ts\n---\n## not a heading\n~~~';
    const md = buildAtomicCardMarkdown({ ...draft, question });
    expect(md).toContain('## 问题\n' + question);
    expect(parse(md)).toMatchObject({ question, sections: [{ heading: '解析', content: 'Because.' }] });
  });

  it('extracts only source frontmatter categories and tags', () => {
    const app = { metadataCache: { getFileCache: () => ({
      frontmatter: { categories: ' [[Root]] ', tags: [' tag ', 7, ''] },
    }) } } as unknown as App;
    expect(extractSourceNoteMetadata(app, { basename: 'Source' } as TFile))
      .toEqual({ categories: ['[[Root]]'], tags: ['tag'], sourceTitle: 'Source' });
    expect(extractSourceNoteMetadata(app, null)).toEqual({ categories: [], tags: [], sourceTitle: null });
  });

  it('creates nested directories and uses the default folder for blank input', async () => {
    const { app, vault } = mockVault(['Notes']);
    const settings = { ...DEFAULT_SETTINGS, defaultCardFolder: 'Notes/A/B' };
    const file = await createAtomicCardFile(app, settings, { ...draft, folder: ' ' });
    expect(vault.createFolder.mock.calls).toEqual([['Notes/A'], ['Notes/A/B']]);
    expect(file.path).toBe('Notes/A/B/Why.md');
    expect(vault.create).toHaveBeenCalledWith(file.path, buildAtomicCardMarkdown(draft));
  });

  it('increments the suffix through multiple filename collisions', async () => {
    const { app, vault } = mockVault(['Cards', 'Cards/Name.md', 'Cards/Name 2.md']);
    const file = await createAtomicCardFile(app, DEFAULT_SETTINGS, { ...draft, title: 'Name' });
    expect(file.path).toBe('Cards/Name 3.md');
    expect(vault.createFolder).not.toHaveBeenCalled();
  });

  it.each(['private/child', 'Templates\\sub', '/Private//sub', 'Other/../Private'])(
    'rejects %s before creating any directories', async folder => {
      const { app, vault } = mockVault();
      await expect(createAtomicCardFile(app, DEFAULT_SETTINGS, { ...draft, folder })).rejects.toThrow(/folder/);
      expect(vault.createFolder).not.toHaveBeenCalled();
      expect(vault.create).not.toHaveBeenCalled();
    },
  );
});
