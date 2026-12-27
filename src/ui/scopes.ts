import type { FocusPriority, ScopeRule } from '../core';

export const priorities: Record<FocusPriority, string> = { high: '聚焦', normal: '常规', low: '低优' };

export function createScopeId(): string {
  const random = typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
    ? crypto.randomUUID()
    : undefined;
  return random ?? 'scope-' + Array.from({ length: 16 }, () =>
    Math.floor(Math.random() * 16).toString(16)).join('');
}

export function parseScopeFields(links: string, tags: string, paths: string, properties: string, projects = ''): ScopeRule {
  const values = (text: string) => text.split(/[,，\n]/).map(item => item.trim()).filter(Boolean);
  const entries = properties.split(/\r?\n/).filter(line => line.trim()).map(line => {
    const separator = line.indexOf('=');
    const key = line.slice(0, separator).trim();
    const value = line.slice(separator + 1).trim();
    if (separator < 1 || !key || !value) throw new Error('请按 key=value 填写属性，每行一条。');
    return [key, value] as const;
  });
  return {
    ...(projects.trim() ? { projects: values(projects) } : {}),
    links: values(links), tags: values(tags), pathPrefixes: values(paths),
    properties: Object.fromEntries(entries),
  };
}
