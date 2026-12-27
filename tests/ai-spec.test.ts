import { afterEach, expect, it, vi } from 'vitest';
import { DEFAULT_SETTINGS, parseCardMarkdown } from '../src/core';
import { buildCardSpec, copyAiCardSpecToClipboard } from '../src/obsidian/ai-spec';

afterEach(() => { vi.unstubAllGlobals(); });

function example(text: string) {
  const markdown = text.split('~~~markdown\n')[1]!.split('\n~~~')[0]!;
  expect(markdown.match(/^sr_.+$/gm)).toEqual(['sr_id: "<为这张卡新生成的 UUID>"', 'sr_status: draft']);
  return markdown;
}

it('copies a self-contained prompt with a simple, parseable draft even when manual cards start active', async () => {
  const writeText = vi.fn(async (_: string) => {});
  vi.stubGlobal('navigator', { clipboard: { writeText } });
  expect(await copyAiCardSpecToClipboard(DEFAULT_SETTINGS, 'prompt')).toBe(true);
  const prompt = writeText.mock.calls[0]![0];
  expect(prompt).toContain('一卡一问');
  expect(prompt).toContain('不编造');
  expect(prompt).toContain('合并重复问题');
  expect(prompt).toContain('同名文件不要覆盖');
  expect(prompt).toContain('保留原 sr_id、sr_status');
  expect(prompt).toContain('清单');
  const parsed = parseCardMarkdown(example(prompt), { fallbackTitle: 'Missing' });
  expect(parsed.question).toContain('怎样检查');
  expect(parsed.sections[0]?.content).toContain('先合上书');
  expect(parsed.hint).toBeNull();
  expect(parsed.keyPoints).toEqual([]);
});

it.each(['prompt', 'format'] as const)('only includes the current project by explicit opt-in in %s', async mode => {
  const settings = { ...DEFAULT_SETTINGS, currentProject: '[[Example "A"]]', projectField: 'topic',
    defaultCardFolder: 'HiddenFolder', excludedFolders: ['HiddenPath'], favorites: ['project:other'] };
  const text = buildCardSpec(settings, mode);
  expect(text).not.toMatch(/Example|HiddenFolder|HiddenPath|project:other/);
  expect(text).toContain('topic');
  expect(example(text)).not.toContain('topic:');
  const writeText = vi.fn(async (_: string) => {});
  vi.stubGlobal('navigator', { clipboard: { writeText } });
  await copyAiCardSpecToClipboard({ ...settings, copyCurrentProject: true }, mode);
  const optIn = writeText.mock.calls[0]![0];
  expect(example(optIn)).toContain('topic:\n  - ' + JSON.stringify(settings.currentProject));
  expect(optIn).not.toMatch(/HiddenFolder|HiddenPath|project:other/);
  expect(buildCardSpec({ ...settings, copyCurrentProject: true, currentProject: '' }, mode)).toBe(text);
});

it.each(['prompt', 'format'] as const)('uses the first configured headings for a layered card in %s', mode => {
  const headingAliases = { question: ['Question', 'Ask'], hint: ['Clue'], keyPoints: ['Checklist'], answer: ['Answer'] };
  const text = buildCardSpec({ ...DEFAULT_SETTINGS, headingAliases, cardTemplate: 'layered' }, mode);
  const md = example(text);
  expect(md.match(/^## .+$/gm)).toEqual(['## Question', '## Clue', '## Checklist', '## Answer']);
  const parsed = parseCardMarkdown(md, { fallbackTitle: 'Missing', headingAliases });
  expect(parsed.questionFromTitle).toBe(false);
  expect(parsed.hint).toBeTruthy();
  expect(parsed.keyPoints).toHaveLength(2);
  expect(parsed.sections).toHaveLength(1);
  if (mode === 'format') expect(text).not.toMatch(/如何选题|交付方式|重读|合上书/);
});

it('reports clipboard denial without rejecting the command', async () => {
  vi.stubGlobal('navigator', { clipboard: { writeText: vi.fn().mockRejectedValue(new Error('denied')) } });
  expect(await copyAiCardSpecToClipboard(DEFAULT_SETTINGS, 'prompt')).toBe(false);
});
