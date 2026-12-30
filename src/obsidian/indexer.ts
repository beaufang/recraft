import type { App, CachedMetadata, TFile } from 'obsidian';
import { projectName } from '../core';
import type { CardRecord, RecraftSettings, UnregisteredCard } from '../core';
import { extractCardProperties, readCardFrontmatter, readUnregisteredCard } from './frontmatter';
import { isExcludedLinkPath, isExcludedVaultPath } from './paths';

function extractTags(frontmatter: Record<string, unknown> | undefined, inlineTags: readonly string[]): string[] {
  const result = new Set<string>();
  const fmTags = frontmatter?.['tags'];
  if (Array.isArray(fmTags)) {
    for (const item of fmTags) {
      if (typeof item === 'string' && item.trim()) {
        result.add(item.trim().replace(/^#/, ''));
      }
    }
  } else if (typeof fmTags === 'string' && fmTags.trim()) {
    result.add(fmTags.trim().replace(/^#/, ''));
  }
  for (const tag of inlineTags) {
    result.add(tag.replace(/^#/, ''));
  }
  return Array.from(result);
}

function extractWikilinkTargets(value: unknown, out: Set<string>): void {
  if (typeof value === 'string') {
    const regex = /\[\[([^\]|#]+)(?:[|#][^\]]*)?\]\]/g;
    let match = regex.exec(value);
    while (match !== null) {
      const target = match[1]?.trim();
      if (target) {
        out.add(target);
      }
      match = regex.exec(value);
    }
  } else if (Array.isArray(value)) {
    for (const item of value) {
      extractWikilinkTargets(item, out);
    }
  }
}

export function extractLinkSubpath(href: string): string | undefined {
  const withoutAlias = href.split('|')[0] ?? '';
  const hashIndex = withoutAlias.indexOf('#');
  if (hashIndex === -1) return undefined;
  const subpath = withoutAlias.slice(hashIndex).trim();
  return subpath.length > 1 ? subpath : undefined;
}

// undefined means blocked, null means unresolved but safe to display as a topic.
export function resolveInternalLink(
  app: App, href: string, sourcePath: string, excludedFolders: readonly string[],
): TFile | null | undefined {
  const target = href.replace(/[|#].*$/, '').trim();
  if (!target) {
    if (!extractLinkSubpath(href)) return null;
    if (isExcludedVaultPath(sourcePath, excludedFolders)) return undefined;
    return app.vault.getFileByPath(sourcePath);
  }
  if (isExcludedLinkPath(target, excludedFolders)) return undefined;
  const dest = app.metadataCache.getFirstLinkpathDest(target, sourcePath);
  return dest && isExcludedVaultPath(dest.path, excludedFolders) ? undefined : dest;
}

export function extractOutgoingLinks(cache: CachedMetadata | null): string[] {
  const targets = new Set<string>();
  for (const { link } of cache?.links ?? []) {
    const target = link.replace(/[|#].*$/, '').trim();
    if (target) targets.add(target);
  }
  for (const [key, value] of Object.entries(cache?.frontmatter ?? {})) {
    if (!key.startsWith('sr_') && key !== 'position') extractWikilinkTargets(value, targets);
  }
  return [...targets];
}

export interface VaultCardScan {
  readonly cards: readonly CardRecord[];
  readonly unregistered: readonly UnregisteredCard[];
}

/** What one file is to the plugin: a card, a note that calls itself a card but has no identity, or neither. */
export type CardScan =
  | { readonly kind: 'card'; readonly card: CardRecord }
  | { readonly kind: 'unregistered'; readonly note: UnregisteredCard };

export function scanVaultCards(app: App, settings: RecraftSettings): VaultCardScan {
  const cards: CardRecord[] = [];
  const unregistered: UnregisteredCard[] = [];
  for (const file of app.vault.getMarkdownFiles()) {
    const scan = scanCardFile(app, file, settings);
    if (scan?.kind === 'card') cards.push(scan.card);
    else if (scan?.kind === 'unregistered') unregistered.push(scan.note);
  }
  return { cards, unregistered };
}

function stripInlineCodeSpans(text: string): string {
  let out = '';
  let i = 0;
  while (i < text.length) {
    if (text[i] !== '`') {
      out += text[i];
      i++;
      continue;
    }
    let openEnd = i;
    while (openEnd < text.length && text[openEnd] === '`') openEnd++;
    const tickLen = openEnd - i;
    let search = openEnd;
    let closeStart = -1;
    while (search < text.length) {
      const next = text.indexOf('`', search);
      if (next === -1) break;
      let runEnd = next;
      while (runEnd < text.length && text[runEnd] === '`') runEnd++;
      if (runEnd - next === tickLen) {
        closeStart = next;
        i = runEnd;
        break;
      }
      search = runEnd;
    }
    if (closeStart !== -1) {
      out += ' ';
    } else {
      out += text.slice(i, openEnd);
      i = openEnd;
    }
  }
  return out;
}

function stripFrontmatterAndFences(markdown: string): string {
  const normalized = markdown.replace(/\r\n/g, '\n');
  let body = normalized;
  if (normalized.startsWith('---\n')) {
    const close = normalized.indexOf('\n---', 4);
    if (close !== -1 && (close + 4 === normalized.length || normalized[close + 4] === '\n')) {
      body = normalized.slice(close + 4);
    }
  }
  const kept: string[] = [];
  let fenceChar: '`' | '~' | null = null;
  let fenceLen = 0;
  for (const line of body.split('\n')) {
    const trimmed = line.trimStart();
    const match = /^(`{3,}|~{3,})/.exec(trimmed);
    if (match?.[1]) {
      const token = match[1];
      const char = token[0] as '`' | '~';
      const rest = trimmed.slice(token.length);
      if (!fenceChar) {
        if (!(char === '`' && rest.includes('`'))) {
          fenceChar = char;
          fenceLen = token.length;
          continue;
        }
      } else if (char === fenceChar && token.length >= fenceLen && rest.trim() === '') {
        fenceChar = null;
        fenceLen = 0;
        continue;
      }
    }
    if (!fenceChar) {
      kept.push(line);
    }
  }
  return stripInlineCodeSpans(kept.join('\n'));
}

function extractBodyTagsAndLinks(markdown: string): { tags: string[]; links: string[] } {
  const plain = stripFrontmatterAndFences(markdown);
  const linkSet = new Set<string>();
  extractWikilinkTargets(plain, linkSet);
  const tagSet = new Set<string>();
  const tagRegex = /(?:^|[\s([{"'\u201c\u2018\uff08\u3010])#([\p{L}\p{N}_/-]*[\p{L}_-][\p{L}\p{N}_/-]*)/gu;
  let match = tagRegex.exec(plain);
  while (match !== null) {
    if (match[1]) tagSet.add(match[1]);
    match = tagRegex.exec(plain);
  }
  return { tags: [...tagSet], links: [...linkSet] };
}

export function projectForNote(app: App, file: TFile): string {
  return app.metadataCache.fileToLinktext(file, '', true);
}

export function readProjectValues(app: App, file: TFile, raw: unknown, settings: RecraftSettings): string[] {
  const names = new Map<string, string>();
  for (const value of Array.isArray(raw) ? raw : [raw]) {
    if (typeof value !== 'string') continue;
    const name = projectName(value);
    if (!name) continue;
    const linked = value.trim().startsWith('[[');
    const dest = linked ? resolveInternalLink(app, name, file.path, settings.excludedFolders) : null;
    if (dest === undefined) continue;
    const label = dest ? projectForNote(app, dest) : name;
    const key = label.toLowerCase();
    if (linked || !names.has(key)) names.set(key, linked ? '[[' + label + ']]' : label);
  }
  return [...names.values()];
}

export function buildCardRecordFromFrontmatter(
  app: App,
  file: TFile,
  frontmatter: Record<string, unknown> | undefined,
  settings: RecraftSettings,
  bodyMarkdown?: string,
): CardRecord | null {
  if (isExcludedVaultPath(file.path, settings.excludedFolders)) {
    return null;
  }
  const parsed = readCardFrontmatter(frontmatter);
  if (!parsed) {
    return null;
  }
  let inlineTags: readonly string[];
  let outgoing: readonly string[];
  if (bodyMarkdown !== undefined) {
    const fromBody = extractBodyTagsAndLinks(bodyMarkdown);
    inlineTags = fromBody.tags;
    const linkSet = new Set<string>(fromBody.links);
    for (const [key, value] of Object.entries(frontmatter ?? {})) {
      if (!key.startsWith('sr_') && key !== 'position') extractWikilinkTargets(value, linkSet);
    }
    outgoing = [...linkSet];
  } else {
    const cache = app.metadataCache.getFileCache(file);
    inlineTags = (cache?.tags ?? []).map(item => item.tag);
    outgoing = extractOutgoingLinks(cache ? { ...cache, frontmatter } : { frontmatter });
  }

  const projectValues = readProjectValues(app, file, frontmatter?.[settings.projectField], settings);
  const created = typeof frontmatter?.created === 'string' ? Date.parse(frontmatter.created) : NaN;
  return {
    id: parsed.id,
    path: file.path,
    title: file.basename,
    createdAt: Number.isFinite(created) ? created : file.stat?.ctime,
    modifiedAt: file.stat?.mtime,
    status: parsed.status,
    fsrs: parsed.fsrs,
    fsrsError: parsed.fsrsError,
    rawLog: parsed.rawLog,
    note: parsed.note,
    priority: parsed.priority,
    retentionOverride: parsed.retentionOverride,
    questionOverride: parsed.questionOverride,
    tags: extractTags(frontmatter, inlineTags),
    links: outgoing.filter(target =>
      resolveInternalLink(app, target, file.path, settings.excludedFolders) !== undefined),
    projects: projectValues.map(projectName), projectValues,
    properties: extractCardProperties(frontmatter),
  };
}

export function scanCardFile(app: App, file: TFile, settings: RecraftSettings): CardScan | null {
  if (isExcludedVaultPath(file.path, settings.excludedFolders)) {
    return null;
  }
  const frontmatter = app.metadataCache.getFileCache(file)?.frontmatter;
  // Checked before the record is built: resolving a note's links is the expensive part, and such a note has no record.
  const status = readUnregisteredCard(frontmatter);
  if (status) return { kind: 'unregistered', note: { path: file.path, title: file.basename, status } };
  const card = buildCardRecordFromFrontmatter(app, file, frontmatter, settings);
  return card ? { kind: 'card', card } : null;
}

export function readCardRecord(app: App, file: TFile, settings: RecraftSettings): CardRecord | null {
  const scan = scanCardFile(app, file, settings);
  return scan?.kind === 'card' ? scan.card : null;
}
