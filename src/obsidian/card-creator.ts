import type { App, TFile } from 'obsidian';
import type { RecraftSettings } from '../core';
import { isExcludedVaultPath, normalizeVaultPath } from './paths';

export interface AtomicCardDraft {
  readonly question: string;
  readonly answer: string;
  readonly hint?: string;
  readonly keyPoints?: readonly string[];
  readonly created?: string;
  readonly status?: 'draft' | 'active';
  readonly categories?: readonly string[];
  readonly tags?: readonly string[];
  readonly sourceTitle?: string | null;
}

export interface CreateCardInput extends AtomicCardDraft {
  readonly title?: string;
  readonly folder?: string;
}

export function sanitizeCardFilename(title: string): string {
  const clean = title.replace(/[\\/:*?"<>|#[\]^]/g, '').replace(/\s+/g, ' ').replace(/^[. ]+/, '');
  return Array.from(clean).slice(0, 120).join('').replace(/[. ]+$/, '') || 'Untitled card';
}

function strings(value: unknown): string[] {
  const items: unknown[] = Array.isArray(value) ? value : [value];
  return items.filter((item): item is string => typeof item === 'string')
    .map(item => item.trim()).filter(Boolean);
}

export function buildAtomicCardMarkdown(draft: AtomicCardDraft): string {
  const question = draft.question.trim();
  const multiline = /[\r\n]/.test(question);
  const hint = draft.hint?.trim();
  const points = strings(draft.keyPoints);
  const created = draft.created?.trim() || new Date().toISOString();
  const yaml = ['---', 'created: ' + JSON.stringify(created), 'sr_status: ' + (draft.status ?? 'draft')];
  for (const field of ['categories', 'tags'] as const) {
    const items = strings(draft[field]);
    if (items.length) yaml.push(field + ':', ...items.map(item => '  - ' + JSON.stringify(item)));
  }

  const blocks = [
    [...yaml, '---'].join('\n'),
    multiline ? '## 问题\n' + question : '# ' + question,
  ];
  if (hint) blocks.push('## 提示\n' + hint);
  if (points.length) blocks.push('## 要点\n' + points.map(point => '- ' + point).join('\n'));
  const answer = draft.answer.trim();
  if (answer) blocks.push(multiline || hint || points.length ? '## 解析\n' + answer : answer);
  if (draft.sourceTitle?.trim()) blocks.push('来源：[[' + draft.sourceTitle.trim() + ']]');
  return blocks.join('\n\n') + '\n';
}

export function extractSourceNoteMetadata(app: App, file: TFile | null): {
  categories: string[]; tags: string[]; sourceTitle: string | null;
} {
  const fm: Record<string, unknown> | undefined = file
    ? app.metadataCache.getFileCache(file)?.frontmatter : undefined;
  return {
    categories: strings(fm?.categories),
    tags: strings(fm?.tags),
    sourceTitle: file?.basename ?? null,
  };
}

export async function createAtomicCardFile(
  app: App, settings: RecraftSettings, input: CreateCardInput,
): Promise<TFile> {
  const folder = normalizeVaultPath(input.folder?.trim() || settings.defaultCardFolder)
    .split('/').map(part => part.trim()).filter(Boolean);
  if (folder.some(part => part === '.' || part === '..')) throw new Error('Invalid card folder path.');
  const name = sanitizeCardFilename(input.title?.trim() || input.question.split(/\r?\n/)[0] || '');
  const base = [...folder, name].join('/');
  let path = base + '.md';
  for (let suffix = 2; ; suffix++) {
    if (isExcludedVaultPath(path, settings.excludedFolders)) {
      throw new Error('Cannot create a card in an excluded folder: ' + path);
    }
    if (!app.vault.getAbstractFileByPath(path)) break;
    path = `${base} ${suffix}.md`;
  }

  let parent = '';
  for (const part of folder) {
    parent = parent ? parent + '/' + part : part;
    if (!app.vault.getAbstractFileByPath(parent)) await app.vault.createFolder(parent);
  }
  return app.vault.create(path, buildAtomicCardMarkdown(input));
}
