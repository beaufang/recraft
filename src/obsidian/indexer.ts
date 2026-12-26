import type { App, CachedMetadata, TFile } from 'obsidian';
import type { CardRecord, RecraftSettings } from '../core';
import { extractCardProperties, readCardFrontmatter } from './frontmatter';
import { isExcludedVaultPath } from './paths';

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

export function scanVaultCards(app: App, settings: RecraftSettings): CardRecord[] {
  const cards: CardRecord[] = [];
  for (const file of app.vault.getMarkdownFiles()) {
    const record = readCardRecord(app, file, settings);
    if (record) {
      cards.push(record);
    }
  }
  return cards;
}

export function readCardRecord(app: App, file: TFile, settings: RecraftSettings): CardRecord | null {
  if (isExcludedVaultPath(file.path, settings.excludedFolders)) {
    return null;
  }
  const cache = app.metadataCache.getFileCache(file);
  const frontmatter = cache?.frontmatter;
  const parsed = readCardFrontmatter(frontmatter);
  if (!parsed) {
    return null;
  }

  const inlineTags = (cache?.tags ?? []).map(item => item.tag);

  return {
    path: file.path,
    title: file.basename,
    status: parsed.status,
    fsrs: parsed.fsrs,
    note: parsed.note,
    retentionOverride: parsed.retentionOverride,
    questionOverride: parsed.questionOverride,
    tags: extractTags(frontmatter, inlineTags),
    links: extractOutgoingLinks(cache),
    properties: extractCardProperties(frontmatter),
  };
}
