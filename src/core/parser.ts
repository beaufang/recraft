import {
  DEFAULT_HEADING_ALIASES,
  type HeadingAliases,
  type ParsedCard,
  type RevealSection,
} from './types';

export interface ParseCardOptions {
  readonly fallbackTitle: string;
  readonly questionOverride?: string;
  readonly headingAliases?: HeadingAliases;
}

interface RawBlock {
  readonly heading: string | null;
  readonly content: string;
}

interface FenceState {
  readonly char: '`' | '~';
  readonly length: number;
}

function stripFrontmatter(markdown: string): string {
  const normalized = markdown.replace(/\r\n/g, '\n');
  if (!normalized.startsWith('---\n')) {
    return normalized;
  }
  const closingIndex = normalized.indexOf('\n---', 4);
  if (closingIndex === -1) {
    return normalized;
  }
  const afterClosing = closingIndex + 4;
  if (afterClosing < normalized.length && normalized[afterClosing] !== '\n') {
    return normalized;
  }
  return normalized.slice(afterClosing).replace(/^\n+/, '');
}

function nextFenceState(line: string, current: FenceState | null): FenceState | null {
  const trimmed = line.trimStart();
  const match = /^(`{3,}|~{3,})/.exec(trimmed);
  if (!match?.[1]) {
    return current;
  }
  const token = match[1];
  const char = token[0] as '`' | '~';
  const rest = trimmed.slice(token.length);
  if (!current) {
    if (char === '`' && rest.includes('`')) {
      return null;
    }
    return { char, length: token.length };
  }
  if (current.char === char && token.length >= current.length && rest.trim() === '') {
    return null;
  }
  return current;
}

function isThematicBreak(line: string): boolean {
  return /^\s*---+\s*$/.test(line);
}

function normalizeHeading(text: string): string {
  return text.trim().toLowerCase().replace(/\s+/g, ' ');
}

function matchesAlias(heading: string, aliases: readonly string[]): boolean {
  const normalized = normalizeHeading(heading);
  return aliases.some(alias => normalizeHeading(alias) === normalized);
}

export function containsQuestionBoundary(markdown: string, questionAliases: readonly string[]): boolean {
  const text = markdown.replace(/\r\n/g, '\n');
  void questionAliases;
  return !!splitByFirstHorizontalRule(text)
    || splitByH2(text).some(block => block.heading !== null);
}

export function demoteQuestionHeadings(question: string): string {
  let fence: FenceState | null = null;
  const lines: string[] = [];
  for (const line of question.split(/\r?\n/)) {
    const updated = nextFenceState(line, fence);
    const fenceChanged = updated !== fence;
    fence = updated;
    if (fenceChanged || fence) {
      lines.push(line);
    } else if (isThematicBreak(line)) {
      lines.push('***');
    } else {
      lines.push(line.replace(/^##(?=\s)/, '###'));
    }
  }
  if (fence) {
    lines.push(fence.char.repeat(fence.length));
  }
  return lines.join('\n');
}

function splitByH2(markdown: string): RawBlock[] {
  const lines = markdown.split('\n');
  const blocks: RawBlock[] = [];
  let currentHeading: string | null = null;
  let buffer: string[] = [];
  let fence: FenceState | null = null;

  const flush = (): void => {
    const content = buffer.join('\n').trim();
    if (currentHeading !== null || content.length > 0) {
      blocks.push({ heading: currentHeading, content });
    }
    buffer = [];
  };

  for (const line of lines) {
    const updatedFence = nextFenceState(line, fence);
    const fenceChanged = updatedFence !== fence;
    fence = updatedFence;
    if (fenceChanged || fence) {
      buffer.push(line);
      continue;
    }

    const h2 = /^##\s+(.+?)\s*#*\s*$/.exec(line);
    if (h2?.[1]) {
      flush();
      currentHeading = h2[1].trim();
      continue;
    }
    buffer.push(line);
  }
  flush();
  return blocks;
}

function splitByFirstHorizontalRule(markdown: string): { before: string; after: string } | null {
  const lines = markdown.split('\n');
  let fence: FenceState | null = null;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i] ?? '';
    const updatedFence = nextFenceState(line, fence);
    const fenceChanged = updatedFence !== fence;
    fence = updatedFence;
    if (fenceChanged || fence) {
      continue;
    }
    if (isThematicBreak(line)) {
      return {
        before: lines.slice(0, i).join('\n').trim(),
        after: lines.slice(i + 1).join('\n').trim(),
      };
    }
  }
  return null;
}

function extractLeadingH1(markdown: string): { h1: string; rest: string } | null {
  const lines = markdown.split('\n');
  let fence: FenceState | null = null;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i] ?? '';
    const updatedFence = nextFenceState(line, fence);
    const fenceChanged = updatedFence !== fence;
    fence = updatedFence;
    if (fenceChanged || fence) {
      continue;
    }
    if (line.trim() === '') {
      continue;
    }
    const match = /^#\s+(.+?)\s*#*\s*$/.exec(line);
    if (match?.[1]) {
      const rest = [...lines.slice(0, i), ...lines.slice(i + 1)].join('\n').trim();
      return { h1: match[1].trim(), rest };
    }
    return null;
  }
  return null;
}

function extractChecklistItems(markdown: string): string[] {
  const lines = markdown.split('\n');
  const items: string[] = [];
  let fence: FenceState | null = null;

  for (const line of lines) {
    const updatedFence = nextFenceState(line, fence);
    const fenceChanged = updatedFence !== fence;
    fence = updatedFence;
    if (fenceChanged || fence) {
      continue;
    }
    const bullet = /^\s*(?:[-*+]|\d+[.)])\s+(?:\[[ xX]\]\s+)?(.+)$/.exec(line);
    if (bullet?.[1]) {
      items.push(bullet[1].trim());
    }
  }
  return items;
}

function classifyAnswerBlocks(
  answerMarkdown: string,
  aliases: HeadingAliases,
): { hint: string | null; keyPoints: string[]; sections: RevealSection[] } {
  const rawBlocks = splitByH2(answerMarkdown);
  const hints: string[] = [];
  const keyPoints: string[] = [];
  const sections: RevealSection[] = [];

  for (const block of rawBlocks) {
    if (block.heading !== null && matchesAlias(block.heading, aliases.hint)) {
      if (block.content) {
        hints.push(block.content);
      }
      continue;
    }
    if (block.heading !== null && matchesAlias(block.heading, aliases.keyPoints)) {
      const items = extractChecklistItems(block.content);
      if (items.length > 0) {
        keyPoints.push(...items);
      } else if (block.content) {
        sections.push({ heading: block.heading, content: block.content });
      }
      continue;
    }
    if (block.heading !== null && matchesAlias(block.heading, aliases.answer)) {
      if (block.content) {
        sections.push({ heading: null, content: block.content });
      }
      continue;
    }
    if (block.content) {
      sections.push({ heading: block.heading, content: block.content });
    }
  }

  return {
    hint: hints.length > 0 ? hints.join('\n\n') : null,
    keyPoints,
    sections,
  };
}

export function parseCardMarkdown(markdown: string, options: ParseCardOptions): ParsedCard {
  const aliases = options.headingAliases ?? DEFAULT_HEADING_ALIASES;
  const body = stripFrontmatter(markdown).trim();
  const ruleSplit = splitByFirstHorizontalRule(body);
  const questionSearchBlocks = splitByH2(ruleSplit ? ruleSplit.before : body);

  const explicitQuestionIndex = questionSearchBlocks.findIndex(
    block => block.heading !== null && matchesAlias(block.heading, aliases.question),
  );

  if (explicitQuestionIndex !== -1) {
    const questionBlock = questionSearchBlocks[explicitQuestionIndex];
    const remainingBeforeRule = questionSearchBlocks.filter((_, index) => index !== explicitQuestionIndex);
    const answerParts = [
      ...remainingBeforeRule.map(block => (block.heading ? `## ${block.heading}\n${block.content}` : block.content)),
      ...(ruleSplit?.after ? [ruleSplit.after] : []),
    ];
    const answerMarkdown = answerParts.join('\n\n');
    const classified = classifyAnswerBlocks(answerMarkdown, aliases);
    return {
      question: options.questionOverride?.trim() || questionBlock?.content || options.fallbackTitle,
      hint: classified.hint,
      keyPoints: classified.keyPoints,
      sections: classified.sections,
      hasExplicitSplit: true,
      questionFromTitle: !(options.questionOverride?.trim() || questionBlock?.content?.trim()),
    };
  }

  if (ruleSplit && ruleSplit.before.length > 0) {
    const classified = classifyAnswerBlocks(ruleSplit.after, aliases);
    return {
      question: options.questionOverride?.trim() || ruleSplit.before,
      hint: classified.hint,
      keyPoints: classified.keyPoints,
      sections: classified.sections,
      hasExplicitSplit: true,
      questionFromTitle: !(options.questionOverride?.trim() || ruleSplit.before.trim()),
    };
  }

  const leadingH1 = extractLeadingH1(body);
  const question = options.questionOverride?.trim() || leadingH1?.h1 || options.fallbackTitle;
  const answerBody = leadingH1 ? leadingH1.rest : body;
  const classified = classifyAnswerBlocks(answerBody, aliases);

  return {
    question,
    hint: classified.hint,
    keyPoints: classified.keyPoints,
    sections: classified.sections,
    hasExplicitSplit: false,
    questionFromTitle: false,
  };
}
