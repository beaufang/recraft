import { describe, expect, it } from 'vitest';
import {
  buildTopicCardSeed, DEFAULT_SETTINGS, matchesAdHocScope, matchesScopeRule, planTopicCardAssignment,
  resolveCardPolicy, resolveScopeRule, summarizeTopics,
} from '../src/core';
import { card, now, review, scope } from './core-fixtures';

const voice = card('Voice', {
  path: 'Projects/Voice.md',
  links: ['[[Folder/Note.md#Intro|Alias]]'],
  tags: ['#Work/Agent'],
  properties: { Owner: 'Alice Brown', teams: ['Core', 'Voice Platform'] },
});
const savedScopes = [
  scope('voice', { tags: ['work'] }, { priority: 'low', desiredRetention: 0.95, paused: true }),
  scope('notes', { links: ['note'] }, { priority: 'high', desiredRetention: 0.82 }),
  scope('other', { tags: ['unrelated'] }, { desiredRetention: 0.99 }),
];
const settings = { ...DEFAULT_SETTINGS, savedScopes };

describe('scope matching', () => {
  it('accepts a normalized path or basename, keeping aliases and other folders distinct', () => {
    for (const link of ['NOTE', 'folder/Note', '[[Folder/Note|Any]]']) {
      expect(matchesScopeRule(voice, { links: [link] })).toBe(true);
    }
    expect(matchesScopeRule(voice, { links: ['Alias', 'Elsewhere/Note'] })).toBe(false);
  });

  it('matches a tag or an ancestor on a slash boundary only', () => {
    expect(matchesScopeRule(voice, { tags: ['#WORK'] })).toBe(true);
    expect(matchesScopeRule(voice, { tags: ['work/agent'] })).toBe(true);
    expect(matchesScopeRule(voice, { tags: ['wor', 'work/age', 'workshop'] })).toBe(false);
    expect(matchesScopeRule(card('a', { tags: ['workshop'] }), { tags: ['work'] })).toBe(false);
  });

  it('requires all dimensions and all property pairs but accepts any entry in each array', () => {
    const rule = {
      links: ['missing', 'note'], tags: ['other', 'work'], pathPrefixes: ['Archive/', 'projects/'],
      properties: { owner: 'ALICE', teams: 'platform' },
    };
    expect(matchesScopeRule(voice, rule)).toBe(true);
    expect(matchesScopeRule(voice, { ...rule, pathPrefixes: ['Archive/'] })).toBe(false);
    expect(matchesScopeRule(voice, { pathPrefixes: ['Projects'] })).toBe(true);
    expect(matchesScopeRule(voice, { pathPrefixes: ['/Projects\\'] })).toBe(true);
    expect(matchesScopeRule(card('x', { path: 'ProjectsArchive/Voice.md' }), { pathPrefixes: ['Projects'] })).toBe(false);
    expect(matchesScopeRule(voice, { pathPrefixes: ['/', '  '] })).toBe(false);
    expect(matchesScopeRule(voice, { ...rule, tags: ['other'] })).toBe(false);
    expect(matchesScopeRule(voice, { ...rule, links: ['missing'] })).toBe(false);
    expect(matchesScopeRule(voice, { ...rule, properties: { owner: 'Alice', teams: 'other' } })).toBe(false);
    expect(matchesScopeRule(voice, { properties: { missing: 'x' } })).toBe(false);
    expect(matchesScopeRule(card('a'), { properties: { owner: 'Alice' } })).toBe(false);
    expect(matchesScopeRule(voice, {})).toBe(true);
    expect(matchesScopeRule(voice, { tags: [], links: [], pathPrefixes: [], properties: {} })).toBe(true);
  });

  it('resolves explicit topic references and fails closed on a missing saved scope', () => {
    expect(matchesAdHocScope(voice, { kind: 'all' }, [])).toBe(true);
    expect(matchesAdHocScope(voice, { kind: 'saved', scopeId: 'notes' }, savedScopes)).toBe(true);
    expect(matchesAdHocScope(voice, { kind: 'saved', scopeId: 'gone' }, savedScopes)).toBe(false);
    expect(matchesAdHocScope(voice, { kind: 'link', target: 'NOTE' }, [])).toBe(true);
    expect(matchesAdHocScope(voice, { kind: 'tag', tag: 'work' }, [])).toBe(true);
  });
});

describe('card policy', () => {
  it('keeps the global retention for an unfiltered saved scope', () => {
    const all = scope('all', { tags: [], properties: {} }, { desiredRetention: 0.99 });
    expect(resolveCardPolicy(voice, { ...settings, savedScopes: [all] })).toMatchObject({
      matchedScopeIds: ['all'], effectiveRetention: settings.desiredRetention,
    });
  });

  it('selects maximum priority and retention independently, with a single-card override', () => {
    expect(resolveCardPolicy(voice, settings)).toEqual({
      effectiveRetention: 0.95, priority: 'high', isPausedByScope: true, matchedScopeIds: ['voice', 'notes'],
    });
    expect(resolveCardPolicy({ ...voice, retentionOverride: 0.75 }, settings).effectiveRetention).toBe(0.75);
    expect(resolveCardPolicy({ ...voice, links: [] }, settings).priority).toBe('low');
    expect(resolveCardPolicy({ ...voice, tags: [] }, settings).effectiveRetention).toBe(0.82);
    expect(resolveCardPolicy(card('a'), settings)).toEqual({
      effectiveRetention: settings.desiredRetention, priority: 'normal', isPausedByScope: false, matchedScopeIds: [],
    });
  });

  it('honors the selected pause, while other pauses only block global sessions', () => {
    expect(resolveCardPolicy(voice, settings, { activeScope: { kind: 'all' } }).isPausedByScope).toBe(true);
    expect(resolveCardPolicy(voice, settings, { activeScope: { kind: 'saved', scopeId: 'voice' } }).isPausedByScope).toBe(true);
    expect(resolveCardPolicy(voice, settings, { activeScope: { kind: 'saved', scopeId: 'notes' } }).isPausedByScope).toBe(false);
    expect(resolveCardPolicy(voice, settings, { activeScope: { kind: 'tag', tag: 'work' } }).isPausedByScope).toBe(false);
  });

  it('only overrides vacation explicitly and leaves normal scope pauses in force', () => {
    const vacation = { ...settings, vacationMode: true };
    const activeScope = { kind: 'link', target: 'note' } as const;
    expect(resolveCardPolicy(voice, vacation, { activeScope }).isPausedByScope).toBe(true);
    expect(resolveCardPolicy(voice, vacation, { activeScope, ignoreGlobalVacation: true }).isPausedByScope).toBe(false);
    expect(resolveCardPolicy(voice, vacation, { ignoreGlobalVacation: true }).isPausedByScope).toBe(true);
  });
});

describe('topic summaries', () => {
  const library = [
    voice,
    card('due', { fsrs: review(), links: ['note', '[[Note]]'], tags: ['work', '#WORK/agent'] }),
    card('step', { fsrs: review({ state: 'learning' }), tags: ['work'] }),
    card('later', { fsrs: review({ due: new Date(2027, 0, 1).toISOString() }), tags: ['work'] }),
    card('draft', { status: 'draft', tags: ['draft-only'] }),
  ];

  it('counts each active card once per topic, including ancestor tags and basename matches', () => {
    const topics = summarizeTopics(library, DEFAULT_SETTINGS, now);
    expect(topics.map(t => [t.kind, t.origin, t.id, t.dueCount, t.activeCount, t.newCount])).toEqual([
      ['tag', 'tag', 'work', 2, 4, 1],
      ['link', 'link', 'note', 1, 2, 1],
      ['link', 'link', 'folder/note', 0, 1, 1],
    ]);
    // Both cards tagged work/agent also link to the same note, so the tag rides on that note.
    expect(topics[1]!.mergedTags).toEqual(['Work/Agent']);
  });

  it('lets a saved scope stand in for the tag or note it mirrors and keep its own policy', () => {
    const topics = summarizeTopics(library, settings, now);
    expect(topics.map(t => [t.kind, t.origin, t.id, t.dueCount, t.activeCount, t.newCount])).toEqual([
      ['saved', 'tag', 'voice', 2, 4, 1],
      ['saved', 'link', 'notes', 1, 2, 1],
      ['link', 'link', 'folder/note', 0, 1, 1],
      ['saved', 'tag', 'other', 0, 0, 0],
    ]);
    expect(topics[0]).toMatchObject({ paused: true, priority: 'low', desiredRetention: 0.95 });
    expect(topics[1]!.mergedTags).toEqual(['Work/Agent']);
  });

  it('keeps a tag as its own topic while it spans several notes', () => {
    const cards = [
      card('a', { links: ['Plan'], tags: ['systems'] }),
      card('b', { links: ['Plan'], tags: ['systems'] }),
    ];
    expect(summarizeTopics(cards, DEFAULT_SETTINGS, now).map(t => [t.kind, t.label, t.mergedTags])).toEqual([
      ['link', 'Plan', ['systems']],
    ]);
    expect(summarizeTopics([...cards, card('c', { links: ['Other'], tags: ['systems'] })], DEFAULT_SETTINGS, now)
      .map(t => [t.kind, t.label, t.activeCount])).toEqual([['tag', 'systems', 3], ['link', 'Plan', 2], ['link', 'Other', 1]]);
  });

  it('never folds a tag the reader saved, and marks combined filters as custom', () => {
    const savedScopes = [scope('focus', { tags: ['systems'] }), scope('mix', { tags: ['systems'], pathPrefixes: ['Cards/'] })];
    const topics = summarizeTopics([card('a', { path: 'Cards/a.md', links: ['Plan'], tags: ['systems'] })],
      { ...DEFAULT_SETTINGS, savedScopes }, now);
    expect(topics.map(t => [t.kind, t.origin, t.id, t.mergedTags])).toEqual([
      ['saved', 'tag', 'focus', undefined],
      ['saved', 'custom', 'mix', undefined],
      ['link', 'link', 'plan', undefined],
    ]);
  });
});

describe('topic card creation and assignment planning', () => {
  it('resolves rules across all topic kinds and builds creation seeds without reserved keys', () => {
    const custom = scope('mix', {
      projects: ['Plan', 'Side'],
      links: ['Notes/Guide.md#Sec'],
      tags: ['#arch/core/'],
      pathPrefixes: ['\\Cards/Arch/'],
      properties: { type: 'concept', sr_status: 'active', created: '2026-01-01' },
    });
    expect(resolveScopeRule({ kind: 'tag', tag: 'sys' }, [])).toEqual({ tags: ['sys'] });
    expect(resolveScopeRule({ kind: 'link', target: 'Note' }, [])).toEqual({ links: ['Note'] });
    expect(resolveScopeRule({ kind: 'project', project: 'Plan' }, [])).toEqual({ projects: ['Plan'] });
    expect(resolveScopeRule({ kind: 'saved', scopeId: 'mix' }, [custom])).toEqual(custom.rule);
    expect(buildTopicCardSeed(custom.rule, name => '[[' + name + ']]')).toEqual({
      projects: ['[[Plan]]'],
      links: ['[[Notes/Guide]]'],
      tags: ['arch/core'],
      folder: 'Cards/Arch',
      properties: { type: 'concept' },
    });
  });

  it('plans only missing clauses for an existing card and flags folder moves explicitly', () => {
    const rule = {
      projects: ['Plan'],
      links: ['Guide'],
      tags: ['systems'],
      pathPrefixes: ['Cards/Arch'],
      properties: { type: 'concept', level: 'deep' },
    };
    const already = card('In', {
      path: 'Cards/Arch/In.md',
      projects: ['Plan'],
      links: ['Guide'],
      tags: ['systems/io'],
      properties: { Type: 'Core Concept', level: 'deep' },
    });
    expect(planTopicCardAssignment(already, rule)).toEqual({
      alreadyMatches: true, projects: [], tags: [], links: [], properties: {},
    });

    const partial = card('Out', {
      path: 'Cards/Out.md',
      tags: ['systems'],
      properties: { Type: 'concept' },
    });
    expect(planTopicCardAssignment(partial, rule, name => '[[' + name + ']]')).toEqual({
      alreadyMatches: false,
      projects: ['[[Plan]]'],
      links: ['[[Guide]]'],
      tags: [],
      properties: { level: 'deep' },
      targetFolder: 'Cards/Arch',
    });
  });
});
