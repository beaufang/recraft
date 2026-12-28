import { isCardDue } from './fsrs-scheduler';
import type {
  AdHocScope, CardRecord, FocusPriority, RecraftSettings, SavedScope, ScopeRule, TopicCardAssignment, TopicCardSeed,
  TopicOrigin, TopicSummary,
} from './types';

export function linkTarget(raw: string): string {
  return raw.trim().replace(/^!?\[\[|\]\]$/g, '').replace(/[|#].*$/, '')
    .trim().replace(/\\/g, '/').replace(/\.md$/i, '');
}

export function formatWikilink(raw: string): string {
  const target = linkTarget(raw);
  return target ? '[[' + target + ']]' : '';
}

export function normalizeFolderPrefix(raw: string): string {
  return raw.trim().replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
}

export function projectName(raw: string): string {
  const value = raw.trim();
  return value.startsWith('[[') ? linkTarget(value) : value;
}

export function projectKey(raw: string): string {
  return 'project:' + projectName(raw).toLowerCase();
}

export function projectScope(project: string, scopes: readonly SavedScope[]): AdHocScope {
  const saved = scopes.find(scope => mirroredTopic(scope.rule)?.key === projectKey(project));
  return saved ? { kind: 'saved', scopeId: saved.id } : { kind: 'project', project };
}

function matchesProject(card: CardRecord, name: string): boolean {
  return !!projectName(name) && !!card.projects?.some(value => projectKey(value) === projectKey(name));
}

export function tagName(raw: string): string {
  return raw.trim().replace(/^#/, '').replace(/\/+$/, '');
}

function basename(path: string): string {
  return path.slice(path.lastIndexOf('/') + 1);
}

// A qualified rule disambiguates notes that share a basename.
function matchesLink(card: CardRecord, target: string): boolean {
  const query = linkTarget(target).toLowerCase();
  return !!query && card.links.some(raw => {
    const path = linkTarget(raw).toLowerCase();
    return path === query || basename(path) === query;
  });
}

function matchesTag(card: CardRecord, tag: string): boolean {
  const query = tagName(tag).toLowerCase();
  return !!query && card.tags.some(raw => {
    const value = tagName(raw).toLowerCase();
    return value === query || value.startsWith(query + '/');
  });
}

function normalizePathSegment(raw: string): string {
  return normalizeFolderPrefix(raw).toLowerCase();
}

function matchesPathPrefix(cardPath: string, prefixes: readonly string[]): boolean {
  const path = normalizePathSegment(cardPath);
  return prefixes.some(rawPrefix => {
    const prefix = normalizePathSegment(rawPrefix);
    return prefix.length > 0 && (path === prefix || path.startsWith(prefix + '/'));
  });
}

function matchesProperty(card: CardRecord, key: string, expected: string): boolean {
  const normalizedKey = key.trim().toLowerCase();
  const query = expected.trim().toLowerCase();
  return Object.entries(card.properties ?? {}).some(([name, value]) => name.toLowerCase() === normalizedKey
    && (typeof value === 'string' ? [value] : value).some(item => item.toLowerCase().includes(query)));
}

export function matchesScopeRule(card: CardRecord, rule: ScopeRule): boolean {
  if (rule.projects?.length && !rule.projects.some(name => matchesProject(card, name))) return false;
  if (rule.links?.length && !rule.links.some(link => matchesLink(card, link))) return false;
  if (rule.tags?.length && !rule.tags.some(tag => matchesTag(card, tag))) return false;
  if (rule.pathPrefixes?.length && !matchesPathPrefix(card.path, rule.pathPrefixes)) return false;
  if (!rule.properties) return true;
  return Object.entries(rule.properties).every(([key, expected]) => matchesProperty(card, key, expected));
}

export function resolveScopeRule(scope: AdHocScope, savedScopes: readonly SavedScope[]): ScopeRule | null {
  switch (scope.kind) {
    case 'project': return { projects: [scope.project] };
    case 'tag': return { tags: [scope.tag] };
    case 'link': return { links: [scope.target] };
    case 'saved': return savedScopes.find(item => item.id === scope.scopeId)?.rule ?? null;
    case 'all': return {};
  }
}

function isWritablePropertyKey(key: string): boolean {
  const lower = key.trim().toLowerCase();
  return !!lower && !lower.startsWith('sr_') && lower !== 'created';
}

export function buildTopicCardSeed(
  rule: ScopeRule,
  formatProject?: (name: string) => string,
): TopicCardSeed {
  const rawProject = rule.projects?.find(item => projectName(item));
  const rawTag = rule.tags?.map(tagName).find(Boolean);
  const rawLink = rule.links?.map(formatWikilink).find(Boolean);
  const folder = rule.pathPrefixes?.map(normalizeFolderPrefix).find(Boolean);
  const properties: Record<string, string> = {};
  for (const [key, value] of Object.entries(rule.properties ?? {})) {
    const trimmedKey = key.trim();
    const trimmedValue = value.trim();
    if (isWritablePropertyKey(trimmedKey) && trimmedValue) properties[trimmedKey] = trimmedValue;
  }
  return {
    ...(rawProject ? { projects: [formatProject ? formatProject(rawProject) : rawProject.trim()] } : {}),
    ...(rawTag ? { tags: [rawTag] } : {}),
    ...(rawLink ? { links: [rawLink] } : {}),
    ...(folder ? { folder } : {}),
    ...(Object.keys(properties).length ? { properties } : {}),
  };
}

export function planTopicCardAssignment(
  card: CardRecord,
  rule: ScopeRule,
  formatProject?: (name: string) => string,
): TopicCardAssignment {
  if (matchesScopeRule(card, rule)) {
    return { alreadyMatches: true, projects: [], tags: [], links: [], properties: {} };
  }
  const projects: string[] = [];
  if (rule.projects?.length && !rule.projects.some(name => matchesProject(card, name))) {
    const first = rule.projects.find(item => projectName(item));
    if (first) projects.push(formatProject ? formatProject(first) : first.trim());
  }
  const tags: string[] = [];
  if (rule.tags?.length && !rule.tags.some(tag => matchesTag(card, tag))) {
    const first = rule.tags.map(tagName).find(Boolean);
    if (first) tags.push(first);
  }
  const links: string[] = [];
  if (rule.links?.length && !rule.links.some(link => matchesLink(card, link))) {
    const first = rule.links.map(formatWikilink).find(Boolean);
    if (first) links.push(first);
  }
  const properties: Record<string, string> = {};
  for (const [key, expected] of Object.entries(rule.properties ?? {})) {
    const trimmedKey = key.trim();
    const trimmedExpected = expected.trim();
    if (!isWritablePropertyKey(trimmedKey) || !trimmedExpected) continue;
    if (!matchesProperty(card, trimmedKey, trimmedExpected)) {
      properties[trimmedKey] = trimmedExpected;
    }
  }
  const targetFolder = rule.pathPrefixes?.length && !matchesPathPrefix(card.path, rule.pathPrefixes)
    ? rule.pathPrefixes.map(normalizeFolderPrefix).find(Boolean)
    : undefined;
  return {
    alreadyMatches: false,
    projects,
    tags,
    links,
    properties,
    ...(targetFolder ? { targetFolder } : {}),
  };
}

export function matchesAdHocScope(
  card: CardRecord,
  scope: AdHocScope,
  savedScopes: readonly SavedScope[],
): boolean {
  switch (scope.kind) {
    case 'project': return matchesProject(card, scope.project);
    case 'all': return true;
    case 'saved': return savedScopes.some(s => s.id === scope.scopeId && matchesScopeRule(card, s.rule));
    case 'link': return matchesLink(card, scope.target);
    case 'tag': return matchesTag(card, scope.tag);
  }
}

export const FOCUS_WEIGHT: Readonly<Record<FocusPriority, number>> = {
  high: 1.6, normal: 1, low: 0.65,
};

export function hasFilters(rule: ScopeRule): boolean {
  return !!(rule.projects?.length || rule.links?.length || rule.tags?.length || rule.pathPrefixes?.length
    || Object.keys(rule.properties ?? {}).length);
}

/**
 * The global pool honors every matching pause. An explicit topic honors only
 * its own pause. Vacation still applies unless the caller explicitly opts out.
 */
export function resolveCardPolicy(
  card: CardRecord,
  settings: RecraftSettings,
  options: { ignoreGlobalVacation?: boolean; activeScope?: AdHocScope } = {},
) {
  const { activeScope } = options;
  const matchedScopeIds: string[] = [];
  let priority: FocusPriority | undefined;
  let retention: number | undefined;
  let isPausedByScope = settings.vacationMode && !options.ignoreGlobalVacation;
  for (const scope of settings.savedScopes) {
    if (!matchesScopeRule(card, scope.rule)) continue;
    matchedScopeIds.push(scope.id);
    if (!priority || FOCUS_WEIGHT[scope.priority] > FOCUS_WEIGHT[priority]) priority = scope.priority;
    // An empty rule can pause or prioritize all cards, but has no topic-specific retention.
    if (scope.desiredRetention !== undefined && hasFilters(scope.rule)) {
      retention = Math.max(retention ?? 0, scope.desiredRetention);
    }
    if (scope.paused && (!activeScope || activeScope.kind === 'all'
      || (activeScope.kind === 'saved' && scope.id === activeScope.scopeId))) {
      isPausedByScope = true;
    }
  }
  return {
    effectiveRetention: card.retentionOverride ?? retention ?? settings.desiredRetention,
    priority: priority ?? 'normal',
    isPausedByScope,
    matchedScopeIds,
  };
}

interface Tally {
  activeCount: number;
  dueCount: number;
  newCount: number;
  /** Paths of the active cards counted into this topic. */
  members: Set<string>;
}

type Discovered = Tally & { kind: 'link' | 'tag' | 'project'; id: string; label?: string };

function tally(): Tally {
  return { activeCount: 0, dueCount: 0, newCount: 0, members: new Set() };
}

/** A saved scope built on exactly one tag or note stands in for that topic instead of duplicating it. */
export function mirroredTopic(rule: ScopeRule): { origin: TopicOrigin; key: string } | undefined {
  const present = (['projects', 'links', 'tags', 'pathPrefixes'] as const).filter(key => rule[key]?.length);
  if (Object.keys(rule.properties ?? {}).length || present.length !== 1) return undefined;
  const key = present[0]!;
  const values = rule[key]!;
  if (values.length !== 1) return undefined;
  if (key === 'projects') return { origin: 'project', key: projectKey(values[0]!) };
  if (key === 'tags') return { origin: 'tag', key: 'tag:' + tagName(values[0]!).toLowerCase() };
  return key === 'links' ? { origin: 'link', key: 'link:' + linkTarget(values[0]!).toLowerCase() } : undefined;
}

function contains(superset: ReadonlySet<string>, subset: ReadonlySet<string>): boolean {
  for (const path of subset) if (!superset.has(path)) return false;
  return true;
}

function withoutMembers<T extends { members: Set<string> }>({ members: _members, ...rest }: T) {
  return rest;
}

/** Counts describe the active inventory even when a topic or the whole vault is paused. */
export function summarizeTopics(
  cards: readonly CardRecord[],
  settings: RecraftSettings,
  now: Date,
  showAllTags = false,
): TopicSummary[] {
  const saved = settings.savedScopes.map(scope => {
    const mirror = mirroredTopic(scope.rule);
    return {
      kind: 'saved' as const, id: scope.id, label: scope.name, origin: mirror?.origin ?? 'custom' as const,
      mirrorKey: mirror?.key, paused: scope.paused, priority: scope.priority,
      desiredRetention: hasFilters(scope.rule) ? scope.desiredRetention : undefined, ...tally(),
    };
  });
  // Keep counts for implicit ancestors/basenames, but only display observed topics.
  const discovered = new Map<string, Discovered>();

  for (const card of cards) {
    for (const name of card.projects ?? []) {
      const key = projectKey(name);
      if (!discovered.has(key)) discovered.set(key, { kind: 'project', id: name.toLowerCase(), label: name, ...tally() });
    }
    if (card.fsrsError || card.status !== 'active') continue;
    const isNew = !card.fsrs || card.fsrs.state === 'new';
    const due = !isNew && isCardDue(card.fsrs, now, settings.dayRolloverHour);
    function count(topic: Tally): void {
      topic.activeCount++;
      topic.members.add(card.path);
      if (isNew) topic.newCount++;
      if (due) topic.dueCount++;
    }
    settings.savedScopes.forEach((scope, index) => {
      const topic = saved[index];
      if (topic && matchesScopeRule(card, scope.rule)) count(topic);
    });

    const seen = new Set<string>();
    function discover(kind: 'link' | 'tag' | 'project', value: string, observed: boolean): void {
      if (!value) return;
      const id = value.toLowerCase();
      const key = kind + ':' + id;
      let topic = discovered.get(key);
      if (!topic) {
        topic = { kind, id, ...tally() };
        discovered.set(key, topic);
      }
      if (observed) topic.label ??= value;
      if (!seen.has(key)) count(topic);
      seen.add(key);
    }
    for (const name of card.projects ?? []) discover('project', name, true);
    for (const raw of card.links) {
      const path = linkTarget(raw);
      discover('link', path, true);
      if (path.includes('/')) discover('link', basename(path), false);
    }
    for (const raw of card.tags) {
      const tag = tagName(raw);
      discover('tag', tag, true);
      for (let end = tag.lastIndexOf('/'); end > 0; end = tag.lastIndexOf('/', end - 1)) {
        discover('tag', tag.slice(0, end), false);
      }
    }
  }

  const projects: Discovered[] = [];
  const notes: Discovered[] = [];
  const tags: Discovered[] = [];
  // Tag labels shown as chips on the note topic that already holds all of their cards.
  const merged = new Map<string, string[]>();
  for (const topic of discovered.values()) {
    if (!topic.label) continue;
    // A saved scope already represents this tag or note.
    if (saved.some(scope => scope.mirrorKey === topic.kind + ':' + topic.id)) continue;
    if (topic.kind === 'project') {
      projects.push(topic);
      continue;
    }
    if (topic.kind === 'link') {
      notes.push(topic);
      continue;
    }
    // Every card carrying this tag also links to one note, so the tag adds nothing on its own.
    const host = [...notes, ...saved.filter(scope => scope.origin === 'link')]
      .filter(note => contains(note.members, topic.members))
      .sort((a, b) => a.members.size - b.members.size)[0];
    if (host && !showAllTags && !settings.favorites.includes('tag:' + topic.id)) merged.set(host.id, [...(merged.get(host.id) ?? []), topic.label]);
    else tags.push(topic);
  }
  const chips = (id: string) => (merged.has(id) ? { mergedTags: merged.get(id) } : {});
  const topics: TopicSummary[] = [
    ...saved.map(({ mirrorKey: _mirrorKey, members: _members, ...scope }) => ({ ...scope, ...chips(scope.id) })),
    ...projects.map(project => ({
      ...withoutMembers(project), label: project.label!, kind: 'project' as const, origin: 'project' as const,
      priority: 'normal' as const, paused: false,
    })),
    ...notes.map(note => ({
      ...withoutMembers(note), label: note.label!, kind: 'link' as const, origin: 'link' as const,
      priority: 'normal' as const, paused: false, ...chips(note.id),
    })),
    ...tags.map(tag => ({
      ...withoutMembers(tag), label: tag.label!, kind: 'tag' as const, origin: 'tag' as const,
      priority: 'normal' as const, paused: false,
    })),
  ];
  return topics.sort((a, b) => b.dueCount - a.dueCount || b.activeCount - a.activeCount
    || a.label.localeCompare(b.label));
}
