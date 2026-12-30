import type { App, Setting } from 'obsidian';
import { FSRS6_DEFAULT_WEIGHTS } from 'ts-fsrs/models/fsrs-6';
import { describe, expect, it, vi } from 'vitest';
import { DEFAULT_SETTINGS } from '../src/core';
import { mergeSettings, RecraftSettingTab, type RecraftSettingsHost } from '../src/settings';

vi.mock('obsidian', () => ({ PluginSettingTab: class {}, Notice: class { constructor(public message: string) {} } }));

describe('mergeSettings', () => {
  it('discards unknown keys and invalid values for every setting', () => {
    expect(mergeSettings(null)).toEqual(DEFAULT_SETTINGS);
    expect(mergeSettings({
      deviceId: 'never-sync', excludedFolders: [false], defaultCardFolder: '  ', desiredRetention: 0.99,
      maximumInterval: -1, enableFuzz: 'false', enableShortTerm: null, learningSteps: ['0m', '3s'],
      relearningSteps: false, dayRolloverHour: 24, leechThreshold: 0, leechStep: 1.5,
      vacationMode: 'true', vacationStartedAt: 'bad', dailyRescheduleCap: NaN, newCardInterleaveRatio: -1,
      customWeights: [0, 1], headingAliases: { question: 7, keyPoints: [{}] }, savedScopes: {},
    })).toEqual(DEFAULT_SETTINGS);
  });

  it('keeps startup auto-open off for legacy and non-boolean settings', () => {
    for (const raw of [undefined, null, 1, 'true', false]) {
      expect(mergeSettings({ openOnStartup: raw }).openOnStartup).toBe(false);
    }
    expect(mergeSettings({ openOnStartup: true }).openOnStartup).toBe(true);
  });

  it('keeps project disclosure off for legacy and non-boolean settings', () => {
    for (const raw of [undefined, null, 1, 'true', false]) {
      expect(mergeSettings({ currentProject: 'Example', copyCurrentProject: raw }).copyCurrentProject).toBe(false);
    }
    expect(mergeSettings({ copyCurrentProject: true }).copyCurrentProject).toBe(true);
  });

  it('keeps hideLogProperty on by default and only turns off on explicit false', () => {
    for (const raw of [undefined, null, 1, 'false', true]) {
      expect(mergeSettings({ hideLogProperty: raw }).hideLogProperty).toBe(true);
    }
    expect(mergeSettings({ hideLogProperty: false }).hideLogProperty).toBe(false);
  });

  it('preserves valid bounds and sanitizes lists and aliases individually', () => {
    const settings = mergeSettings({
      excludedFolders: [' Secret ', 1, ''], defaultCardFolder: ' My cards ', desiredRetention: 0.97,
      maximumInterval: 90, enableFuzz: false, enableShortTerm: false,
      learningSteps: [' 5m ', 'bad', '2h'], relearningSteps: ['1d'], dayRolloverHour: 0,
      leechThreshold: 1, leechStep: 3, vacationMode: true, vacationStartedAt: '2026-01-01T00:00:00Z',
      dailyRescheduleCap: 1, newCardInterleaveRatio: 0, customWeights: FSRS6_DEFAULT_WEIGHTS,
      headingAliases: { question: [' Ask ', false], hint: [], keyPoints: [' List '], answer: [' Reply '] },
    });
    expect(settings).toEqual({
      openOnStartup: false,
      hideLogProperty: true,
      projectField: 'project', currentProject: '', copyCurrentProject: false, favorites: [],
      swipeLeft: 'reveal', swipeRight: 'hint', browseSwipe: 'normal', previousWeights: null,
      cardTemplate: 'simple', defaultCardStatus: 'active', inheritSourceMetadata: true, linkSource: true,
      excludedFolders: ['Secret'], defaultCardFolder: 'My cards', desiredRetention: 0.97,
      maximumInterval: 90, enableFuzz: false, enableShortTerm: false, learningSteps: ['5m', '2h'],
      relearningSteps: ['1d'], dayRolloverHour: 0, leechThreshold: 1, leechStep: 3, vacationMode: true,
      vacationStartedAt: '2026-01-01T00:00:00Z', dailyRescheduleCap: 1, newCardInterleaveRatio: 0,
      customWeights: FSRS6_DEFAULT_WEIGHTS, savedScopes: [],
      headingAliases: { question: ['Ask'], hint: DEFAULT_SETTINGS.headingAliases.hint,
        keyPoints: ['List'], answer: ['Reply'] },
    });
    expect(mergeSettings(settings)).toEqual(settings);
    expect(mergeSettings({ excludedFolders: [], desiredRetention: 0.7, dayRolloverHour: 23 }))
      .toMatchObject({ excludedFolders: [], desiredRetention: 0.7, dayRolloverHour: 23 });
  });

  it('keeps touch preferences and rollback weights, but rejects unsupported actions', () => {
    const options = { swipeLeft: 'skip', swipeRight: 'expand', browseSwipe: 'reverse', previousWeights: FSRS6_DEFAULT_WEIGHTS };
    expect(mergeSettings(options)).toMatchObject(options);
    expect(mergeSettings({ swipeLeft: 'grade', swipeRight: 'delete', browseSwipe: 'unknown', previousWeights: [1] }))
      .toMatchObject({ swipeLeft: 'reveal', swipeRight: 'hint', browseSwipe: 'normal', previousWeights: null });
  });

  it('rejects out-of-range model weights and invalid or stale vacation timestamps', () => {
    expect(mergeSettings({ customWeights: Array(21).fill(999) }).customWeights).toBeNull();
    expect(mergeSettings({ vacationMode: true, vacationStartedAt: 'not-a-date' }).vacationStartedAt).toBeNull();
    expect(mergeSettings({ vacationStartedAt: '2025-03-03' }).vacationStartedAt).toBeNull();
  });

  it('cleans scope rules, defaults invalid policies and deduplicates ids', () => {
    const scope = { id: ' work ', name: ' Work ', paused: true, priority: 'high', desiredRetention: 0.95,
      rule: { links: [' [[MOC]] ', false], tags: [' #abc ', ''], pathPrefixes: [' Work/ '],
        properties: { ' Level ': ' 3 ', wrong: 3, empty: ' ' } } };
    expect(mergeSettings({ savedScopes: [
      null, { ...scope, id: '' }, { ...scope, name: ' ' }, scope, scope,
      { id: 'all', name: 'All', rule: {}, paused: 'yes', priority: 'extreme', desiredRetention: 2 },
    ] }).savedScopes).toEqual([
      { id: 'work', name: 'Work', paused: true, priority: 'high', desiredRetention: 0.95,
        rule: { links: ['[[MOC]]'], tags: ['#abc'], pathPrefixes: ['Work/'], properties: { Level: '3' } } },
      { id: 'all', name: 'All', rule: {}, paused: false, priority: 'normal' },
    ]);
  });

  it('does not convert damaged filters to a global pause', () => {
    const savedScopes = [null, [], { typo: 1 }, { tags: [false] }, { properties: { a: null } }]
      .map((rule, index) => ({ id: String(index), name: 'Work', rule, paused: true }));
    expect(mergeSettings({ savedScopes }).savedScopes).toEqual([]);
  });
});

it('updates openOnStartup through the native toggle', async () => {
  const plugin = { settings: DEFAULT_SETTINGS, updateSettings: vi.fn(async patch => {
    plugin.settings = mergeSettings({ ...plugin.settings, ...patch });
    return true;
  }) } as unknown as RecraftSettingsHost;
  const tab = new RecraftSettingTab({} as App, plugin);
  const toggle = tab.getSettingDefinitions().flatMap(group => group.items)
    .find(item => item.name === '启动时打开 Recraft');
  let change: (value: boolean) => Promise<void>;
  const control = {
    setValue: () => control,
    onChange: (fn: typeof change) => { change = fn; },
  };
  toggle?.render({ addToggle: (fn: (value: typeof control) => void) => fn(control) } as unknown as Setting);
  await change!(true);
  expect(plugin.settings.openOnStartup).toBe(true);
  await change!(false);
  expect(plugin.settings.openOnStartup).toBe(false);
  expect(plugin.updateSettings).toHaveBeenCalledTimes(2);
});

it('sets and clears the vacation timestamp through the native toggle', async () => {
  const plugin = { settings: DEFAULT_SETTINGS, updateSettings: vi.fn(async patch => {
    plugin.settings = mergeSettings({ ...plugin.settings, ...patch });
    return true;
  }) } as unknown as RecraftSettingsHost;
  const tab = new RecraftSettingTab({} as App, plugin);
  const toggle = tab.getSettingDefinitions().flatMap(group => group.items)
    .find(item => item.name === '假期模式');
  let change: (value: boolean) => Promise<void>;
  const control = {
    setValue: () => control,
    onChange: (fn: typeof change) => { change = fn; },
  };
  toggle?.render({ addToggle: (fn: (value: typeof control) => void) => fn(control) } as unknown as Setting);
  await change!(true);
  expect(plugin.settings.vacationMode).toBe(true);
  expect(Date.parse(plugin.settings.vacationStartedAt ?? '')).toBeGreaterThan(0);
  await change!(false);
  expect(plugin.settings.vacationStartedAt).toBeNull();
  expect(plugin.updateSettings).toHaveBeenCalledTimes(2);
});

it('edits the desired retention as a percentage', async () => {
  const plugin = { settings: DEFAULT_SETTINGS, updateSettings: vi.fn(async patch => {
    plugin.settings = mergeSettings({ ...plugin.settings, ...patch });
    return true;
  }) } as unknown as RecraftSettingsHost;
  const tab = new RecraftSettingTab({} as App, plugin);
  const slider = tab.getSettingDefinitions().flatMap(group => group.items).find(item => item.name === '目标保持率');
  const limits: number[] = [];
  let shown = 0;
  let change: (value: number) => Promise<void>;
  const control = {
    setLimits: (min: number, max: number, step: number) => { limits.push(min, max, step); return control; },
    setValue: (value: number) => { shown = value; return control; },
    onChange: (fn: typeof change) => { change = fn; },
  };
  const setting = {
    controlEl: { createSpan: () => ({ textContent: '' }), addClass: () => {} },
    addSlider: (fn: (value: typeof control) => void) => fn(control),
  } as unknown as Setting;
  slider?.render(setting);
  expect(limits).toEqual([70, 97, 1]);
  expect(shown).toBe(90);
  await change!(85);
  expect(plugin.settings.desiredRetention).toBe(0.85);
});

it('reads reused definitions lazily, debounces input, restores failed edits and flushes on hide', async () => {
  vi.useFakeTimers();
  vi.stubGlobal('window', { setTimeout, clearTimeout });
  try {
    const updateSettings = vi.fn().mockResolvedValueOnce(false).mockResolvedValue(true);
    const plugin = { settings: DEFAULT_SETTINGS, updateSettings } as unknown as RecraftSettingsHost;
    const tab = new RecraftSettingTab({} as App, plugin);
    const rows = tab.getSettingDefinitions().flatMap(group => group.items);
    const row = rows.find(item => item.name === '默认保存目录')!;
    let value = '';
    let change: (next: string) => void;
    const control = {
      setValue(next: string) { value = next; return control; },
      getValue: () => value,
      onChange(callback: typeof change) { change = callback; },
    };
    const setting = { addText: (fn: (text: typeof control) => void) => fn(control) } as unknown as Setting;
    row.render(setting);
    expect(value).toBe('Cards');
    plugin.settings = { ...plugin.settings, defaultCardFolder: 'New' };
    row.render(setting);
    expect(value).toBe('New');
    for (const next of ['A', 'AB', 'ABC']) change!(value = next);
    await vi.advanceTimersByTimeAsync(249);
    expect(updateSettings).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(updateSettings).toHaveBeenCalledExactlyOnceWith({ defaultCardFolder: 'ABC' });
    expect(value).toBe('New');
    change!(value = 'Next');
    tab.hide();
    await vi.advanceTimersByTimeAsync(0);
    expect(updateSettings).toHaveBeenLastCalledWith({ defaultCardFolder: 'Next' });
    expect(vi.getTimerCount()).toBe(0);
  } finally {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  }
});
