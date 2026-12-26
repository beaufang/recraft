import type { App, TFile } from 'obsidian';
import { describe, expect, it, vi } from 'vitest';
import { DEFAULT_SETTINGS, parseCardMarkdown } from '../src/core';
import {
  buildAtomicCardMarkdown, createAtomicCardFile, createTemplateCard, extractSourceNoteMetadata, sanitizeCardFilename,
} from '../src/obsidian/card-creator';

const id = '0b1c2d3e-4f50-4a6b-8c7d-8e9f0a1b2c3d';
const draft = { id, question: ' Why? ', answer: ' Because. ', created: '2026-12-25' };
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
    expect(md).toBe('---\ncreated: "2026-12-25"\nsr_id: "0b1c2d3e-4f50-4a6b-8c7d-8e9f0a1b2c3d"\nsr_status: draft\n---\n\n# Why?\n\nBecause.\n');
    expect(parse(md)).toMatchObject({ question: 'Why?', sections: [{ heading: null, content: 'Because.' }] });
  });

  it.each(['secret A\n\n---\n\nsecret B', '## Question\nNested\n\nSecret'])(
    'keeps the complete answer behind the explicit question boundary for %s', answer => {
      const md = buildAtomicCardMarkdown({ ...draft, answer });
      expect(md).toContain('## 问题\nWhy?\n\n---\n\n## 解析\n');
      const parsed = parse(md);
      expect(parsed.question).toBe('Why?');
      const section = parsed.sections[0]!;
      expect(section.heading === 'Question' ? '## Question\n' + section.content : section.content).toBe(answer);
    },
  );

  it('prevents inline triple-backtick spans, unclosed fences, and alias changes from leaking answers', () => {
    const inlineTicks = 'Q\n```some inline code```';
    const inlineMd = buildAtomicCardMarkdown({ ...draft, question: inlineTicks, answer: 'secret answer' });
    expect(parse(inlineMd)).toMatchObject({
      question: inlineTicks,
      sections: [{ heading: '解析', content: 'secret answer' }],
    });

    const unclosedFence = 'Q\n```ts\nconst x = 1;';
    const unclosedMd = buildAtomicCardMarkdown({ ...draft, question: unclosedFence, answer: 'secret answer' });
    const parsedUnclosed = parse(unclosedMd);
    expect(parsedUnclosed.question).toContain('const x = 1;');
    expect(parsedUnclosed.question).not.toContain('secret answer');
    expect(parsedUnclosed.sections).toEqual([{ heading: '解析', content: 'secret answer' }]);

    const withRule = buildAtomicCardMarkdown({ ...draft, answer: '## Prompt\nsecret A\n\n---\n\nsecret B' });
    const reparsed = parseCardMarkdown(withRule, {
      fallbackTitle: 'Missing',
      headingAliases: { ...DEFAULT_SETTINGS.headingAliases, question: ['Prompt'] },
    });
    expect(reparsed.question).not.toContain('secret A');
    expect(reparsed.sections.map(s => s.content).join('\n')).toContain('secret A');
    expect(reparsed.sections.map(s => s.content).join('\n')).toContain('secret B');

    const withHeadingOnly = buildAtomicCardMarkdown({ ...draft, answer: '## Prompt\nsecret A' });
    const reparsedHeadingOnly = parseCardMarkdown(withHeadingOnly, {
      fallbackTitle: 'Missing',
      headingAliases: { ...DEFAULT_SETTINGS.headingAliases, question: ['Prompt'] },
    });
    expect(reparsedHeadingOnly.question).not.toContain('secret A');
    expect(reparsedHeadingOnly.sections.map(s => s.content).join('\n')).toContain('secret A');

    const withHintAndAnalysis = buildAtomicCardMarkdown({ ...draft, hint: 'think', answer: 'secret A' });
    const reparsedAnalysisAlias = parseCardMarkdown(withHintAndAnalysis, {
      fallbackTitle: 'Missing',
      headingAliases: { ...DEFAULT_SETTINGS.headingAliases, question: ['解析'] },
    });
    expect(reparsedAnalysisAlias.question).not.toContain('secret A');
    expect(reparsedAnalysisAlias.sections.map(s => s.content).join('\n')).toContain('secret A');
  });

  it('preserves fenced boundaries, demotes real question subheadings and protects hints', () => {
    const answer = '```md\n---\n## Question\n```';
    const md = buildAtomicCardMarkdown({ ...draft, answer });
    expect(md).toContain('# Why?\n\n' + answer);
    expect(parse(md)).toMatchObject({ question: 'Why?', sections: [{ content: answer }] });
    const question = 'Why?\n## Part\n' + answer;
    expect(parse(buildAtomicCardMarkdown({ ...draft, question })).question).toBe('Why?\n### Part\n' + answer);
    expect(parse(buildAtomicCardMarkdown({ ...draft, hint: 'Hint\n---\nHint 2' })).question).toBe('Why?');
  });

  it('uses the first configured question alias and detects all active aliases', async () => {
    const { app, vault } = mockVault();
    const headingAliases = { ...DEFAULT_SETTINGS.headingAliases, question: ['Ask', 'Prompt'] };
    await createAtomicCardFile(app, { ...DEFAULT_SETTINGS, headingAliases }, { ...draft, answer: '## Prompt\nSecret' });
    const md = vault.create.mock.calls[0]![1];
    expect(md).toContain('## Ask\nWhy?');
    expect(parseCardMarkdown(md, { fallbackTitle: 'Missing', headingAliases }).question).toBe('Why?');
  });

  it('quotes YAML control characters and separates hints, checklists and sources', () => {
    const md = buildAtomicCardMarkdown({
      ...draft, status: 'active', tags: ['#a: "quote"', 'a\nb'], categories: ['[[Topic]]'],
      hint: ' Think ', keyPoints: [' One ', '', 'Two'], sourceTitle: 'Source',
    });
    expect(md).toContain('categories:\n  - "[[Topic]]"');
    expect(md).toContain('  - "#a: \\"quote\\""\n  - "a\\nb"');
    expect(md.match(/^sr_.+$/gm)).toEqual(['sr_id: "0b1c2d3e-4f50-4a6b-8c7d-8e9f0a1b2c3d"', 'sr_status: active']);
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

describe('native editor templates', () => {
  it('keeps the default status for a card that has a question', () => {
    const md = buildAtomicCardMarkdown({ ...draft, status: 'active' });
    expect(md).toContain('sr_status: active');
    expect(buildAtomicCardMarkdown({ ...draft, status: 'active', question: '  ' })).toContain('sr_status: draft');
  });

  it('keeps selected text on the back even before a question is typed', async () => {
    const { app, vault } = mockVault();
    await createTemplateCard(app, DEFAULT_SETTINGS, '## 问题\nsecret');
    const [path, content] = vault.create.mock.calls[0]!;
    expect(path).toMatch(/^Cards\/闪卡 \d{8}-\d{6}\.md$/);
    // A new card is a card from its first moment: it carries an identity of its own.
    expect(content).toMatch(/^sr_id: "[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}"$/m);
    // Without a question the card waits as a draft, whatever the default status says.
    expect(content).toContain('sr_status: draft');
    expect(content).toContain('## 问题\n\n\n---\n\n## 答案');
    expect(parse(content).question).toBe('Missing');
    expect(parse(content).questionFromTitle).toBe(true);
    expect(parse(content.replace('## 问题\n', '## 问题\nWhy?')).question).toBe('Why?');
    expect(parse(content.replace('## 问题\n', '## 问题\nWhy?')).questionFromTitle).toBe(false);
    expect(parse(content).sections[0]?.content).toBe('secret');
  });

  it('uses the configured template, status, source policy and heading aliases', async () => {
    const { app, vault } = mockVault();
    Object.assign(app, { metadataCache: { getFileCache: () => ({ frontmatter: { tags: ['Work'] } }) } });
    const source = { basename: 'Source', path: 'Source.md' } as TFile;
    const settings = { ...DEFAULT_SETTINGS, cardTemplate: 'layered' as const, defaultCardStatus: 'draft' as const,
      headingAliases: { question: ['Q'], hint: ['Clue'], keyPoints: ['Checklist'], answer: ['A'] } };
    await createTemplateCard(app, settings, 'Answer', source);
    const body = vault.create.mock.calls[0]![1];
    for (const line of ['sr_status: draft', '## Q', '## Clue', '## Checklist', '## A\nAnswer', '[[Source]]', '"Work"']) {
      expect(body).toContain(line);
    }
    await createTemplateCard(app, { ...settings, linkSource: false, inheritSourceMetadata: false }, 'A', source);
    expect(vault.create.mock.calls[1]![1]).not.toMatch(/tags:|Source/);
    const identity = (markdown: string) => markdown.match(/^sr_id: "(.+)"/m)?.[1];
    expect(identity(vault.create.mock.calls[1]![1])).not.toBe(identity(vault.create.mock.calls[0]![1]));
    await expect(createTemplateCard(app, settings, 'A', { path: 'Private/Q.md' } as TFile)).rejects.toThrow();
    expect(vault.create).toHaveBeenCalledTimes(2);
  });
});
