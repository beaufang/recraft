import { TFile, type App } from 'obsidian';
import type { ContextLink, RecraftSettings } from '../core';
import { extractOutgoingLinks, resolveInternalLink } from './indexer';
import { isExcludedVaultPath } from './paths';

export function resolveCardContextLinks(
  app: App, file: TFile, settings: RecraftSettings,
): ContextLink[] {
  const { metadataCache, vault } = app;
  const { excludedFolders } = settings;
  if (isExcludedVaultPath(file.path, excludedFolders)) return [];

  const links = new Map<string, ContextLink>();
  function add(candidate: TFile | null, relation: ContextLink['relation']): void {
    if (!candidate || candidate.path === file.path || links.has(candidate.path)
      || isExcludedVaultPath(candidate.path, excludedFolders)) return;
    links.set(candidate.path, { path: candidate.path, title: candidate.basename, relation });
  }

  for (const target of extractOutgoingLinks(metadataCache.getFileCache(file))) {
    add(resolveInternalLink(app, target, file.path, excludedFolders) ?? null, 'outgoing');
  }
  for (const [path, targets] of Object.entries(metadataCache.resolvedLinks)) {
    if (!targets[file.path] || links.has(path) || isExcludedVaultPath(path, excludedFolders)) continue;
    const source = vault.getAbstractFileByPath(path);
    if (source instanceof TFile) add(source, 'backlink');
  }
  return [...links.values()].sort((a, b) =>
    a.relation === b.relation
      ? a.title.localeCompare(b.title) || a.path.localeCompare(b.path)
      : a.relation === 'outgoing' ? -1 : 1,
  );
}

// Only preview short, plain paragraphs. Never transclude embeds, active markup or another card.
export async function readSourceExcerpt(app: App, path: string, settings: RecraftSettings): Promise<string | null> {
  if (isExcludedVaultPath(path, settings.excludedFolders)) return null;
  const file = app.vault.getFileByPath(path);
  if (!file || file.stat.size > 512_000) return null;
  const cache = app.metadataCache.getFileCache(file);
  const pos = cache?.sections?.find(section => section.type === 'paragraph')?.position;
  if (!pos || cache?.frontmatter?.sr_status) return null;
  const modified = file.stat.mtime;
  try {
    const markdown = await app.vault.cachedRead(file);
    if (file.path !== path || file.stat.mtime !== modified || /^sr_status:/m.test(markdown)) return null;
    const paragraph = markdown.slice(pos.start.offset, pos.end.offset).trim();
    if (!paragraph || !/^[\p{L}\p{N}，。！？、：；“”‘’（）《》\s.,;!?-]+$/u.test(paragraph)) return null;
    const line = paragraph.replace(/\s+/g, ' ');
    return line.length > 100 ? line.slice(0, 100) + '…' : line;
  } catch {
    return null;
  }
}
