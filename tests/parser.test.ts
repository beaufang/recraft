import { describe, expect, it } from 'vitest';
import { parseCardMarkdown } from '../src/core';

describe('parseCardMarkdown', () => {
  it('parses evergreen note with H1 question and progressive reveal sections', () => {
    const md = [
      '---',
      'sr_status: active',
      'categories:',
      '  - "[[Agent]]"',
      '---',
      '',
      '# 为什么 Tool Calling 的可靠性不能只靠 Prompt？',
      '',
      '## 提示',
      '思考软约束与硬约束的边界。',
      '',
      '## 要点',
      '- Prompt 只是概率性软约束',
      '- 需要 Runtime 强校验与状态机门禁',
      '- 工具返回后需要结果校验',
      '',
      '## 解析',
      '系统可靠性属于工程约束问题。',
      '',
      '## 实战案例',
      '见 [[Agent 工具调用可靠性设计]]。',
    ].join('\n');

    const parsed = parseCardMarkdown(md, { fallbackTitle: 'Fallback' });
    expect(parsed.hasExplicitSplit).toBe(false);
    expect(parsed.question).toBe('为什么 Tool Calling 的可靠性不能只靠 Prompt？');
    expect(parsed.hint).toBe('思考软约束与硬约束的边界。');
    expect(parsed.keyPoints).toEqual([
      'Prompt 只是概率性软约束',
      '需要 Runtime 强校验与状态机门禁',
      '工具返回后需要结果校验',
    ]);
    expect(parsed.sections).toEqual([
      { heading: '解析', content: '系统可靠性属于工程约束问题。' },
      { heading: '实战案例', content: '见 [[Agent 工具调用可靠性设计]]。' },
    ]);
  });

  it('ignores horizontal rules and headings inside fenced code blocks', () => {
    const md = [
      '## 问题',
      '下面 YAML 与脚本有什么隐患？',
      '```yaml',
      '---',
      '## Not a heading',
      'timeout: 500',
      '```',
      '',
      '## 答案',
      '固定 500ms 静音阈值会在中文停顿时误抢话。',
    ].join('\n');

    const parsed = parseCardMarkdown(md, { fallbackTitle: 'Fallback' });
    expect(parsed.hasExplicitSplit).toBe(true);
    expect(parsed.question).toContain('```yaml');
    expect(parsed.question).toContain('## Not a heading');
    expect(parsed.sections).toEqual([
      { heading: null, content: '固定 500ms 静音阈值会在中文停顿时误抢话。' },
    ]);
  });

  it('supports horizontal rule split and question frontmatter override', () => {
    const md = [
      '什么是背压（Backpressure）？',
      '',
      '---',
      '',
      '当下游消费慢于上游生产时，向上游反馈降速的流控机制。',
    ].join('\n');

    const split = parseCardMarkdown(md, { fallbackTitle: 'Backpressure' });
    expect(split.hasExplicitSplit).toBe(true);
    expect(split.question).toBe('什么是背压（Backpressure）？');
    expect(split.sections[0]?.content).toContain('流控机制');

    const overridden = parseCardMarkdown('仅正文回答。', {
      fallbackTitle: '文件名',
      questionOverride: '自定义提问？',
    });
    expect(overridden.question).toBe('自定义提问？');
  });
});
