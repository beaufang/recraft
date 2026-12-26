import { afterEach, expect, it, vi } from 'vitest';
import { AI_CARD_SPEC_PROMPT, copyAiCardSpecToClipboard } from '../src/obsidian/ai-spec';

afterEach(() => { vi.unstubAllGlobals(); });

it('copies the external authoring contract with one draft field and progressive headings', async () => {
  const writeText = vi.fn(async () => {});
  vi.stubGlobal('navigator', { clipboard: { writeText } });
  expect(await copyAiCardSpecToClipboard()).toBe(true);
  expect(writeText).toHaveBeenCalledExactlyOnceWith(AI_CARD_SPEC_PROMPT);
  expect(AI_CARD_SPEC_PROMPT).toContain('sr_learning_step');
  expect(AI_CARD_SPEC_PROMPT.match(/^sr_.+$/gm)).toEqual(['sr_status: draft']);
  for (const heading of ['提示', '要点', '解析', '实战案例']) {
    expect(AI_CARD_SPEC_PROMPT).toContain('\n## ' + heading);
  }
});

it('reports clipboard denial without rejecting the command', async () => {
  vi.stubGlobal('navigator', { clipboard: { writeText: vi.fn().mockRejectedValue(new Error('denied')) } });
  expect(await copyAiCardSpecToClipboard()).toBe(false);
});
