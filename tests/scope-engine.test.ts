import { describe, expect, it } from 'vitest';
import {
  DEFAULT_SETTINGS, matchesAdHocScope, matchesScopeRule, resolveCardPolicy, summarizeTopics,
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
  it('counts each active card once per topic, including ancestor tags and basename matches', () => {
    const topics = summarizeTopics([
      voice,
      card('due', { fsrs: review(), links: ['note', '[[Note]]'], tags: ['work', '#WORK/agent'] }),
      card('step', { fsrs: review({ state: 'learning' }), tags: ['work'] }),
      card('later', { fsrs: review({ due: new Date(2027, 0, 1).toISOString() }), tags: ['work'] }),
      card('draft', { status: 'draft', tags: ['draft-only'] }),
    ], settings, now);
    expect(topics.map(t => [t.kind, t.id, t.dueCount, t.activeCount, t.newCount])).toEqual([
      ['saved', 'voice', 2, 4, 1],
      ['tag', 'work', 2, 4, 1],
      ['link', 'note', 1, 2, 1],
      ['saved', 'notes', 1, 2, 1],
      ['tag', 'work/agent', 1, 2, 1],
      ['link', 'folder/note', 0, 1, 1],
      ['saved', 'other', 0, 0, 0],
    ]);
    expect(topics[0]).toMatchObject({ paused: true, priority: 'low', desiredRetention: 0.95 });
  });
});
