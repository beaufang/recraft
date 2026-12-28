import type { App, TFile } from 'obsidian';
import {
  containsQuestionBoundary, DEFAULT_HEADING_ALIASES, demoteQuestionHeadings, type RecraftSettings, type TopicCardSeed,
} from '../core';
import { isExcludedVaultPath, normalizeVaultPath } from './paths';
import { newCardId } from './frontmatter';
import { readProjectValues } from './indexer';

export interface AtomicCardDraft {
  /** `sr_id`: the caller minted it, so the file is a card from the moment it exists. */
  readonly id: string;
  readonly question: string;
  readonly template?: Pick<RecraftSettings, 'cardTemplate' | 'headingAliases'>;
  readonly questionHeading?: string;
  readonly answer: string;
  readonly hint?: string;
  readonly keyPoints?: readonly string[];
  readonly created?: string;
  readonly status?: 'draft' | 'active';
  readonly project?: { field: string; values: readonly string[] };
  readonly categories?: readonly string[];
  readonly tags?: readonly string[];
  readonly properties?: Readonly<Record<string, string>>;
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

function mergeUnique(base: readonly string[], extra: readonly string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of [...base, ...extra]) {
    const item = raw.trim();
    if (!item) continue;
    const key = item.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(item);
  }
  return out;
}

function formatYamlKey(key: string): string {
  return /^[A-Za-z0-9_-]+$/.test(key) ? key : JSON.stringify(key);
}

export function buildAtomicCardMarkdown(
  draft: AtomicCardDraft, questionHeading = draft.questionHeading, aliases: readonly string[] = [],
): string {
  const question = draft.question.trim();
  const multiline = /[\r\n]/.test(question);
  const hint = draft.hint?.trim();
  const points = strings(draft.keyPoints);
  const answer = draft.answer.trim();
  const heading = questionHeading?.trim() || '问题';
  const questions = [...DEFAULT_HEADING_ALIASES.question, heading, ...aliases];
  const explicit = !!draft.template || multiline || Boolean(hint) || points.length > 0
    || [answer, hint, ...points].some(text => text && containsQuestionBoundary(text, questions));
  const created = draft.created?.trim() || new Date().toISOString();
  const status = question ? draft.status ?? 'draft' : 'draft';
  const yaml = ['---', 'created: ' + JSON.stringify(created), 'sr_id: ' + JSON.stringify(draft.id), 'sr_status: ' + status];
  const projectField = draft.project?.field?.trim() ?? '';
  const projectFieldLower = projectField.toLowerCase();
  const extraProjects: string[] = [];
  const extraCategories: string[] = [];
  const extraTags: string[] = [];
  const extraProperties: [string, string][] = [];
  for (const [rawKey, rawVal] of Object.entries(draft.properties ?? {})) {
    const key = rawKey.trim();
    const val = rawVal.trim();
    const lower = key.toLowerCase();
    if (!key || !val || lower.startsWith('sr_') || lower === 'created') continue;
    if (projectFieldLower && lower === projectFieldLower) extraProjects.push(val);
    else if (lower === 'categories') extraCategories.push(val);
    else if (lower === 'tags') extraTags.push(val.replace(/^#/, ''));
    else extraProperties.push([key, val]);
  }
  const projectValues = mergeUnique(draft.project?.values ?? [], extraProjects);
  if (projectField && projectValues.length) {
    yaml.push(formatYamlKey(projectField) + ':', ...projectValues.map(value => '  - ' + JSON.stringify(value)));
  }
  const categories = mergeUnique(strings(draft.categories), extraCategories);
  if (categories.length) yaml.push('categories:', ...categories.map(item => '  - ' + JSON.stringify(item)));
  const tags = mergeUnique(strings(draft.tags), extraTags);
  if (tags.length) yaml.push('tags:', ...tags.map(item => '  - ' + JSON.stringify(item)));
  for (const [key, val] of extraProperties) {
    yaml.push(formatYamlKey(key) + ': ' + JSON.stringify(val));
  }

  const blocks = [
    [...yaml, '---'].join('\n'),
    explicit ? '## ' + heading + '\n' + demoteQuestionHeadings(question) + '\n\n---' : '# ' + question,
  ];
  if (draft.template) {
    const { cardTemplate, headingAliases } = draft.template;
    if (cardTemplate === 'layered') {
      blocks.push('## ' + headingAliases.hint[0] + '\n', '## ' + headingAliases.keyPoints[0] + '\n');
    }
    blocks.push('## ' + headingAliases.answer[0] + '\n' + answer);
  }
  if (hint) blocks.push('## 提示\n' + hint);
  if (points.length) blocks.push('## 要点\n' + points.map(point => '- ' + point).join('\n'));
  if (answer && !draft.template) blocks.push(explicit || hint || points.length ? '## 解析\n' + answer : answer);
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
  const questions = settings.headingAliases.question;
  const heading = input.questionHeading || questions[0] || '问题';
  return app.vault.create(path, buildAtomicCardMarkdown(input, heading, questions));
}

export async function createTemplateCard(
  app: App, settings: RecraftSettings, selection = '', sourceFile: TFile | null = null,
  project?: string,
): Promise<TFile> {
  if (sourceFile && isExcludedVaultPath(sourceFile.path, settings.excludedFolders)) {
    throw new Error('来源位于排除目录，未提取内容。');
  }
  const source = extractSourceNoteMetadata(app, sourceFile);
  // An explicit empty string means “ordinary card”, even with a saved default.
  const inherited = project === undefined && sourceFile && settings.inheritSourceMetadata
    ? readProjectValues(app, sourceFile, app.metadataCache.getFileCache(sourceFile)?.frontmatter?.[settings.projectField], settings)
    : [];
  const projects = inherited.length ? inherited : strings(project ?? settings.currentProject);
  const now = new Date();
  const stamp = [now.getFullYear(), now.getMonth() + 1, now.getDate(), now.getHours(), now.getMinutes(), now.getSeconds()]
    .map(n => String(n).padStart(2, '0')).join('');
  return createAtomicCardFile(app, settings, {
    id: newCardId(),
    title: '闪卡 ' + stamp.slice(0, 8) + '-' + stamp.slice(8),
    created: now.toISOString(), template: settings, status: settings.defaultCardStatus,
    question: '', answer: selection,
    project: { field: settings.projectField, values: projects },
    categories: settings.inheritSourceMetadata ? source.categories : [],
    tags: settings.inheritSourceMetadata ? source.tags : [],
    sourceTitle: settings.linkSource ? source.sourceTitle : null,
  });
}

export async function createTemplateCardForTopic(
  app: App, settings: RecraftSettings, seed: TopicCardSeed,
): Promise<TFile> {
  const now = new Date();
  const stamp = [now.getFullYear(), now.getMonth() + 1, now.getDate(), now.getHours(), now.getMinutes(), now.getSeconds()]
    .map(n => String(n).padStart(2, '0')).join('');
  return createAtomicCardFile(app, settings, {
    id: newCardId(),
    title: '闪卡 ' + stamp.slice(0, 8) + '-' + stamp.slice(8),
    folder: seed.folder,
    created: now.toISOString(),
    template: settings,
    status: settings.defaultCardStatus,
    question: '',
    answer: '',
    project: { field: settings.projectField, values: strings(seed.projects ?? []) },
    categories: strings(seed.links ?? []),
    tags: strings(seed.tags ?? []),
    properties: seed.properties,
  });
}
