export function normalizeVaultPath(path: string): string {
  return path.replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
}

export function isExcludedVaultPath(path: string, excludedFolders: readonly string[]): boolean {
  const normalized = normalizeVaultPath(path);
  if (!normalized.toLowerCase().endsWith('.md')) {
    return true;
  }
  return isExcludedLinkPath(normalized, excludedFolders);
}

export function isExcludedLinkPath(path: string, excludedFolders: readonly string[]): boolean {
  const normalized = normalizeVaultPath(path).replace(/^(?:\.{1,2}\/)+/, '');
  if (/\.mdenc$/i.test(normalized)) {
    return true;
  }
  for (const folder of excludedFolders) {
    const prefix = normalizeVaultPath(folder);
    if (!prefix) {
      continue;
    }
    const lowerPath = normalized.toLowerCase();
    const lowerPrefix = prefix.toLowerCase();
    if (lowerPath === lowerPrefix || lowerPath.startsWith(`${lowerPrefix}/`)) {
      return true;
    }
  }
  return false;
}
