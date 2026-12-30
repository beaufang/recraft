import { TFile, type App, type Command, type PluginManifest, type WorkspaceLeaf } from 'obsidian';
import { describe, expect, it, vi } from 'vitest';
import { parseCardLog, planSmoothReschedule } from '../src/core';
import { sessionPool } from '../src/ui/session';
import { scope } from './core-fixtures';
import RecraftPlugin from '../src/main';
import type { RecraftViewHost } from '../src/ui';

const notice = vi.hoisted(() => vi.fn());
vi.mock('obsidian', () => ({
  Plugin: class {
    constructor(public app: App, public manifest: PluginManifest) {}
    loadData = async () => null;
    saveData = vi.fn(async () => {});
    registerView = vi.fn();
    addRibbonIcon = vi.fn();
    addCommand = vi.fn();
    registerEvent = vi.fn();
    addSettingTab = vi.fn();
  },
  PluginSettingTab: class {}, MarkdownView: class {}, TFile: class {}, Platform: { isMobile: false },
  Notice: class { constructor(message: string) { notice(message); } },
  requireApiVersion: () => true,
}));
// The plugin schedules view refreshes on the next frame; node has no frames, so the next tick stands in.
vi.stubGlobal('window', { requestAnimationFrame: (run: () => void) => setTimeout(run, 0) });

vi.mock('../src/ui', () => ({
  RECRAFT_VIEW_TYPE: 'workspace',
  RecraftView: class {
    constructor(public leaf: WorkspaceLeaf, public host: RecraftViewHost) {}
    renderView = vi.fn();
    navigateTo = vi.fn();
  },
}));

async function setup(options: { separateCache?: boolean; initial?: Record<string, unknown> } = {}) {
  const file = { path: 'Cards/Test.md', basename: 'Test' };
  const diskFm: Record<string, unknown> = { sr_id: 'card-1', sr_status: 'active', ...options.initial };
  const cacheFm: Record<string, unknown> = options.separateCache ? { ...diskFm } : diskFm;
  const processFrontMatter = vi.fn(async (_file: unknown, update: (data: typeof diskFm) => void) => update(diskFm));
  const append = vi.fn();
  const listeners = new Map<string, (...args: unknown[]) => void>();
  const on = (name: string, fn: (...args: unknown[]) => void) => listeners.set(name, fn);
  const emit = (name: string, ...args: unknown[]) => listeners.get(name)!(...args);
  const leaves: WorkspaceLeaf[] = [];
  const getMarkdownFiles = vi.fn(() => [file]);
  const active = vi.fn<() => { file: { path: string } } | null>(() => null);
  const openFile = vi.fn();
  const setActiveLeaf = vi.fn();
  const dest = { path: 'Notes/Public.md', basename: 'Public' };
  const getFirstLinkpathDest = vi.fn((name: string) =>
    name === 'Secret' ? { path: 'Private/Secret.md' } : name === 'Public' ? dest : null);
  const app = {
    vault: {
      configDir: '.config', on, adapter: { exists: () => true, append },
      getMarkdownFiles, getFileByPath: (path: string) => path === dest.path ? dest : file, read: async () => '# Test',
    },
    workspace: {
      on: vi.fn(), onLayoutReady: (ready: () => void) => ready(), getLeavesOfType: () => leaves, getActiveViewOfType: active,
      createLeafBySplit: () => ({ openFile }), setActiveLeaf,
      getActiveFile: () => ({ path: 'Private/Secret.md' }),
    },
    metadataCache: { on, getFirstLinkpathDest, getFileCache: (candidate: unknown) => candidate === file ? { frontmatter: cacheFm } : null },
    fileManager: { processFrontMatter }, loadLocalStorage: () => 'device-1',
  } as unknown as App;
  const plugin = new RecraftPlugin(app, { id: 'recraft' } as PluginManifest);
  await plugin.onload();
  const factory = vi.mocked(plugin.registerView).mock.calls[0]![1];
  const leaf = { parent: {} } as WorkspaceLeaf;
  const view = factory(leaf);
  Object.assign(leaf, { view });
  leaves.push(leaf);
  const { host, renderView } = view as unknown as { host: RecraftViewHost; renderView: () => void };
  const commands = vi.mocked(plugin.addCommand).mock.calls.map(([command]) => command);
  const input = { cardPath: file.path, grade: 3 as const, previous: null, effectiveRetention: 0.9, durationMs: 500 };
  return { commands, processFrontMatter, append, input, host, diskFm, cacheFm, active, file, plugin,
    getMarkdownFiles, emit, renderView, openFile, setActiveLeaf, getFirstLinkpathDest, leaf, dest };
}

describe('plugin host', () => {
  it('opens or reveals the workspace on layout ready only when openOnStartup is enabled', async () => {
    async function boot(saved: Record<string, unknown> | null, existingLeaves: WorkspaceLeaf[] = []) {
      const setViewState = vi.fn(async () => {});
      const createdLeaf = { setViewState } as unknown as WorkspaceLeaf;
      const getLeaf = vi.fn(() => createdLeaf);
      const revealLeaf = vi.fn(async () => {});
      const app = {
        vault: { configDir: '.config', on: vi.fn(), adapter: { exists: () => true, append: vi.fn() },
          getMarkdownFiles: () => [], getFileByPath: () => null },
        workspace: {
          on: vi.fn(), onLayoutReady: (ready: () => void) => ready(),
          getLeavesOfType: () => existingLeaves, getLeaf, revealLeaf,
        },
        metadataCache: { on: vi.fn(), getFirstLinkpathDest: () => null, getFileCache: () => null },
        fileManager: { processFrontMatter: vi.fn() }, loadLocalStorage: () => 'device-1',
      } as unknown as App;
      const plugin = new RecraftPlugin(app, { id: 'recraft' } as PluginManifest);
      plugin.loadData = async () => saved;
      await plugin.onload();
      await Promise.resolve();
      return { getLeaf, setViewState, revealLeaf, createdLeaf };
    }

    const off = await boot(null);
    expect(off.getLeaf).not.toHaveBeenCalled();
    expect(off.revealLeaf).not.toHaveBeenCalled();

    const opened = await boot({ openOnStartup: true });
    expect(opened.getLeaf).toHaveBeenCalledExactlyOnceWith('tab');
    expect(opened.setViewState).toHaveBeenCalledExactlyOnceWith({ type: 'workspace', active: true });
    expect(opened.revealLeaf).toHaveBeenCalledExactlyOnceWith(opened.createdLeaf);

    const existing = { setViewState: vi.fn() } as unknown as WorkspaceLeaf;
    const revealed = await boot({ openOnStartup: true }, [existing]);
    expect(revealed.getLeaf).not.toHaveBeenCalled();
    expect(revealed.revealLeaf).toHaveBeenCalledExactlyOnceWith(existing);
  });

  it('uses the saved copy preference for commands and workspace, including a pending opt-out', async () => {
    const { plugin, host, commands, processFrontMatter } = await setup();
    const writeText = vi.fn(async (_: string) => {});
    const original = Object.getOwnPropertyDescriptor(navigator, 'clipboard');
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
    try {
      await plugin.updateSettings({ currentProject: '[[Demo]]', copyCurrentProject: true, projectField: 'topic' });
      await commands.find(command => command.id === 'copy-ai-spec')!.callback!();
      expect(writeText.mock.calls[0]![0]).toContain('[[Demo]]');
      expect(writeText.mock.calls[0]![0]).toContain('如何选题');
      const saving = plugin.updateSettings({ copyCurrentProject: false });
      await host.copyAiSpec();
      await saving;
      expect(writeText.mock.calls[1]![0]).not.toContain('[[Demo]]');
      await commands.find(command => command.id === 'copy-card-format')!.callback!();
      const format = writeText.mock.calls[2]![0];
      expect(format).toContain('topic');
      expect(format).not.toMatch(/Demo|如何选题/);
      expect(processFrontMatter).not.toHaveBeenCalled();
    } finally {
      if (original) Object.defineProperty(navigator, 'clipboard', original);
      else Reflect.deleteProperty(navigator, 'clipboard');
    }
  });

  it('writes and removes only sr_priority, guarding against stale clicks and replaced notes', async () => {
    const { host, diskFm } = await setup({ initial: { sr_retention: 0.94, project: 'Project' } });
    const original = { ...diskFm };
    const card = host.getCards()[0]!;
    await host.toggleCardPriority(card);
    expect(diskFm).toEqual({ ...original, sr_priority: 'high' });
    expect(host.getCards()[0]?.priority).toBe('high');
    await host.toggleCardPriority(card);
    expect(diskFm.sr_priority).toBe('high');
    await host.toggleCardPriority(host.getCards()[0]!);
    expect(diskFm).toEqual(original);
    diskFm.sr_id = 'replacement';
    await host.toggleCardPriority(card);
    expect(diskFm).not.toHaveProperty('sr_priority');
  });

  it('indexes and reads without a write, then atomically records rating and sr_log, and reverts both on undo', async () => {
    const { host, processFrontMatter, diskFm, input } = await setup();
    expect(host.getCards()).toHaveLength(1);
    expect(await host.readCardMarkdown(input.cardPath)).toBe('# Test');
    expect(processFrontMatter).not.toHaveBeenCalled();
    const outcome = await host.submitReview(input);
    expect(outcome?.nextState.reps).toBe(1);
    expect(host.getCards()[0]?.fsrs).toEqual(outcome?.nextState);
    expect(typeof diskFm.sr_log).toBe('string');
    expect(host.getCards()[0]?.rawLog).toBe(diskFm.sr_log);
    expect(parseCardLog(diskFm.sr_log, 'card-1')).toEqual([{
      ts: outcome!.nextState.lastReview, cardId: 'card-1', rating: 3, state: 'new',
      elapsedDays: outcome!.elapsedDays, scheduledDays: outcome!.scheduledDays, durationMs: 500,
    }]);
    expect(await host.submitReview(input)).toBeNull();
    expect(processFrontMatter).toHaveBeenCalledTimes(2);
    expect(await host.undoReview!({
      cardPath: input.cardPath, cardId: 'card-1', previous: null, expected: outcome!.nextState,
    })).toBe(true);
    expect(diskFm).not.toHaveProperty('sr_log');
    expect(diskFm).not.toHaveProperty('sr_reps');
    expect(host.getCards()[0]?.rawLog).toBeUndefined();
  });

  it('never attributes a rating to an identity replaced before the atomic write', async () => {
    const { host, diskFm, input } = await setup({ separateCache: true });
    diskFm.sr_id = 'different-card';
    expect(await host.submitReview(input)).toBeNull();
    expect(diskFm.sr_reps).toBeUndefined();
    expect(diskFm.sr_log).toBeUndefined();
  });

  it('allows immediate follow-up rating when MetadataCache lags behind disk processFrontMatter', async () => {
    const { host, input, cacheFm, diskFm } = await setup({ separateCache: true });
    const first = await host.submitReview({ ...input, grade: 1 });
    expect(first?.nextState.state).toBe('learning');
    // Simulate lagged MetadataCache still holding pre-review frontmatter.
    expect(cacheFm.sr_due).toBeUndefined();
    expect(diskFm.sr_due).toBe(first?.nextState.due);
    const second = await host.submitReview({
      ...input, grade: 3, previous: first?.nextState ?? null,
    });
    expect(second?.nextState.reps).toBe(2);
    expect(diskFm.sr_reps).toBe(2);
    expect(parseCardLog(diskFm.sr_log, 'card-1')).toHaveLength(2);
    expect(host.getCards()[0]?.rawLog).toBe(diskFm.sr_log);
  });

  it('rejects a stale rating once on-disk frontmatter changes externally even if cache lags', async () => {
    const { host, input, diskFm } = await setup({ separateCache: true });
    diskFm.sr_status = 'paused';
    expect(await host.submitReview(input)).toBeNull();
    expect(diskFm.sr_status).toBe('paused');
    expect(diskFm.sr_reps).toBeUndefined();
    expect(diskFm.sr_log).toBeUndefined();
  });

  it('graduates after Good in a new session using only the persisted learning step', async () => {
    vi.useFakeTimers();
    try {
      const { host, diskFm, input } = await setup();
      const first = await host.submitReview(input);
      expect(first?.interval).toEqual({ amount: 10, unit: 'minute' });
      expect(diskFm).toMatchObject({ sr_state: 'learning', sr_learning_step: 1, sr_reps: 1 });
      const fresh = await setup({ initial: diskFm });
      const pool = () => sessionPool(fresh.host.getCards(), fresh.host.getSettings(), { kind: 'all' },
        new Date(), new Map(), new Map());
      expect(pool().ready).toEqual([]);
      vi.setSystemTime(new Date(first!.nextState.due));
      const previous = pool().ready[0]!.card.fsrs;
      expect(previous?.learningStep).toBe(1);
      await fresh.host.submitReview({ ...input, previous });
      expect(fresh.diskFm).toMatchObject({ sr_state: 'review', sr_reps: 2 });
      expect(fresh.diskFm).not.toHaveProperty('sr_learning_step');
    } finally {
      vi.useRealTimers();
    }
  });

  it('refreshes a stale rewrite queue without deleting the remote note', async () => {
    const { host, diskFm, input } = await setup({ initial: { sr_status: 'rewrite', sr_note: 'old' } });
    const stale = host.getCards()[0]!;
    diskFm.sr_note = 'remote';
    expect(await host.updateCardStatus(input.cardPath, 'active', undefined, { status: stale.status, note: stale.note }))
      .toBe(false);
    expect(diskFm).toEqual({ sr_id: 'card-1', sr_status: 'rewrite', sr_note: 'remote' });
    expect(host.getCards()[0]?.note).toBe('remote');
    expect(notice).toHaveBeenCalledWith('卡片状态或批注已在别处更新，已刷新。');
  });

  it('serializes settings patches, rolls back failure and only scans when exclusions change', async () => {
    const { plugin, host, getMarkdownFiles } = await setup();
    const original = host.getSettings();
    vi.mocked(plugin.saveData).mockRejectedValueOnce(new Error('read-only'));
    expect(await plugin.updateSettings({ excludedFolders: [] })).toBe(false);
    expect(host.getSettings()).toBe(original);
    expect(notice).toHaveBeenCalledWith('设置未保存，请重试。');
    await Promise.all([host.updateSettings({ enableFuzz: false }), plugin.updateSettings({ defaultCardFolder: 'New' })]);
    expect(host.getSettings()).toMatchObject({ enableFuzz: false, defaultCardFolder: 'New' });
    expect(getMarkdownFiles).toHaveBeenCalledTimes(1);
    await plugin.updateSettings({ excludedFolders: ['Cards'] });
    expect(getMarkdownFiles).toHaveBeenCalledTimes(2);
    expect(host.getCards()).toEqual([]);
  });

  it('rechecks vacation, active scope pauses and overdue eligibility before applying a preview', async () => {
    const initial = { sr_due: '2025-01-02T00:00:00Z', sr_state: 'review', sr_stability: 5, sr_difficulty: 4,
      sr_last_review: '2025-01-01T00:00:00Z', sr_reps: 2, sr_lapses: 0 };
    const { host, diskFm, processFrontMatter } = await setup({ initial });
    const saved = scope('work', { pathPrefixes: ['Cards'] });
    await host.updateSettings({ savedScopes: [saved] });
    const plan = planSmoothReschedule(host.getCards(), host.getSettings(), new Date(),
      { scope: { kind: 'saved', scopeId: 'work' } });
    expect(plan.moves).toHaveLength(1);
    await host.updateSettings({ vacationMode: true });
    expect(await host.applySmoothReschedule(plan)).toBe(0);
    await host.updateSettings({ vacationMode: false, savedScopes: [{ ...saved, paused: true }] });
    expect(await host.applySmoothReschedule(plan)).toBe(0);
    await host.updateSettings({ savedScopes: [saved] });
    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date('2025-01-01T01:00:00Z'));
      expect(await host.applySmoothReschedule(plan)).toBe(0);
    } finally {
      vi.useRealTimers();
    }
    expect(processFrontMatter).not.toHaveBeenCalled();
    expect(diskFm.sr_due).toBe(initial.sr_due);
    expect(await host.applySmoothReschedule(plan)).toBe(1);
    expect(diskFm.sr_due).toBe(plan.moves[0]!.nextDue);
  });

  it('aborts smooth reschedule if vacation mode turns on while processFrontMatter is awaiting', async () => {
    const initial = { sr_due: '2025-01-02T00:00:00Z', sr_state: 'review', sr_stability: 5, sr_difficulty: 4,
      sr_last_review: '2025-01-01T00:00:00Z', sr_reps: 2, sr_lapses: 0 };
    const { host, diskFm, processFrontMatter } = await setup({ initial });
    const plan = planSmoothReschedule(host.getCards(), host.getSettings(), new Date());
    let release!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    processFrontMatter.mockImplementationOnce(async (_file: unknown, update: (data: typeof diskFm) => void) => {
      await gate;
      update(diskFm);
    });
    const run = host.applySmoothReschedule(plan);
    await host.updateSettings({ vacationMode: true });
    release();
    expect(await run).toBe(0);
    expect(diskFm.sr_due).toBe(initial.sr_due);
  });

  it('aborts smooth reschedule if scope property changes on disk or folder becomes excluded mid-flight', async () => {
    const initial = {
      sr_due: '2025-01-02T00:00:00Z', sr_state: 'review', sr_stability: 5, sr_difficulty: 4,
      sr_last_review: '2025-01-01T00:00:00Z', sr_reps: 2, sr_lapses: 0, project: 'Alpha',
    };
    const { host, diskFm, processFrontMatter } = await setup({ initial });
    const alphaScope = scope('alpha', { properties: { project: 'Alpha' } });
    await host.updateSettings({ savedScopes: [alphaScope] });
    const plan = planSmoothReschedule(host.getCards(), host.getSettings(), new Date(),
      { scope: { kind: 'saved', scopeId: 'alpha' } });
    expect(plan.moves).toHaveLength(1);

    // Case 1: on-disk property mutates from Alpha to Beta before callback runs.
    let release1!: () => void;
    const gate1 = new Promise<void>(resolve => { release1 = resolve; });
    processFrontMatter.mockImplementationOnce(async (_file: unknown, update: (data: typeof diskFm) => void) => {
      await gate1;
      update(diskFm);
    });
    const run1 = host.applySmoothReschedule(plan);
    diskFm.project = 'Beta';
    release1();
    expect(await run1).toBe(0);
    expect(diskFm.sr_due).toBe(initial.sr_due);

    // Case 2: card folder gets added to excludedFolders while awaiting processFrontMatter.
    diskFm.project = 'Alpha';
    let release2!: () => void;
    const gate2 = new Promise<void>(resolve => { release2 = resolve; });
    processFrontMatter.mockImplementationOnce(async (_file: unknown, update: (data: typeof diskFm) => void) => {
      await gate2;
      update(diskFm);
    });
    const run2 = host.applySmoothReschedule(plan);
    await host.updateSettings({ excludedFolders: ['Private', 'Templates', 'Cards'] });
    release2();
    expect(await run2).toBe(0);
    expect(diskFm.sr_due).toBe(initial.sr_due);
    expect(host.getCards()).toEqual([]);
  });

  it('reads live body tags/links during smooth reschedule and preserves renamed card path consistency', async () => {
    const initial = {
      sr_due: '2025-01-02T00:00:00Z', sr_state: 'review', sr_stability: 5, sr_difficulty: 4,
      sr_last_review: '2025-01-01T00:00:00Z', sr_reps: 2, sr_lapses: 0,
    };
    let liveBody = '---\nsr_status: active\n---\n# Test\n#alpha [[Alpha]]';
    const file = { path: 'Cards/Test.md', basename: 'Test' };
    const diskFm: Record<string, unknown> = { sr_id: 'card-1', sr_status: 'active', ...initial };
    const processFrontMatter = vi.fn(async (_file: unknown, update: (data: typeof diskFm) => void) => update(diskFm));
    const listeners = new Map<string, (...args: unknown[]) => void>();
    const on = (name: string, fn: (...args: unknown[]) => void) => listeners.set(name, fn);
    const app = {
      vault: {
        configDir: '.config', on, adapter: { exists: () => true, append: vi.fn() },
        getMarkdownFiles: () => [file], getFileByPath: () => file, read: async () => liveBody,
      },
      workspace: {
        on: vi.fn(), onLayoutReady: (ready: () => void) => ready(), getLeavesOfType: () => [],
        getActiveViewOfType: () => null, getActiveFile: () => null,
      },
      metadataCache: {
        on, getFirstLinkpathDest: () => null,
        getFileCache: () => ({ frontmatter: diskFm, tags: [{ tag: '#alpha' }], links: [{ link: 'Alpha' }] }),
      },
      fileManager: { processFrontMatter }, loadLocalStorage: () => 'device-1',
    } as unknown as App;
    const plugin = new RecraftPlugin(app, { id: 'recraft' } as PluginManifest);
    await plugin.onload();
    const factory = vi.mocked(plugin.registerView).mock.calls[0]![1];
    const { host } = factory({ parent: {} } as WorkspaceLeaf) as unknown as { host: RecraftViewHost };
    const tagScope = scope('tag-alpha', { tags: ['alpha'] });
    const linkScope = scope('link-alpha', { links: ['Alpha'] });
    await host.updateSettings({ savedScopes: [tagScope, linkScope] });

    const tagPlan = planSmoothReschedule(host.getCards(), host.getSettings(), new Date(),
      { scope: { kind: 'saved', scopeId: 'tag-alpha' } });
    const linkPlan = planSmoothReschedule(host.getCards(), host.getSettings(), new Date(),
      { scope: { kind: 'saved', scopeId: 'link-alpha' } });
    expect(tagPlan.moves).toHaveLength(1);
    expect(linkPlan.moves).toHaveLength(1);

    // Body loses #alpha and [[Alpha]] while MetadataCache still lags with old tags/links.
    liveBody = '---\nsr_status: active\n---\n# Test\nClean body';
    expect(await host.applySmoothReschedule(tagPlan)).toBe(0);
    expect(await host.applySmoothReschedule(linkPlan)).toBe(0);
    expect(diskFm.sr_due).toBe(initial.sr_due);

    // Multi-backtick and multiline inline code spans must not count as real body tags or links.
    liveBody = '---\nsr_status: active\n---\n# Test\nExample: ``a ` #alpha\n[[Alpha]] b``';
    expect(await host.applySmoothReschedule(tagPlan)).toBe(0);
    expect(await host.applySmoothReschedule(linkPlan)).toBe(0);
    expect(diskFm.sr_due).toBe(initial.sr_due);

    // Body modification occurring after vault.read() but before processFrontMatter callback aborts the write.
    liveBody = '---\nsr_status: active\n---\n# Test\n#alpha [[Alpha]]';
    let releaseModify!: () => void;
    const gateModify = new Promise<void>(resolve => { releaseModify = resolve; });
    processFrontMatter.mockImplementationOnce(async (_file: unknown, update: (data: typeof diskFm) => void) => {
      await gateModify;
      update(diskFm);
    });
    const runModifyRace = host.applySmoothReschedule(tagPlan);
    await Promise.resolve();
    liveBody = '---\nsr_status: active\n---\n# Test\nRemoved';
    listeners.get('modify')?.(file);
    releaseModify();
    expect(await runModifyRace).toBe(0);
    expect(diskFm.sr_due).toBe(initial.sr_due);

    // Rename occurring after callback executes but before processFrontMatter promise resolves.
    liveBody = '---\nsr_status: active\n---\n# Test\n#alpha [[Alpha]]';
    let releaseRename!: () => void;
    const gateRename = new Promise<void>(resolve => { releaseRename = resolve; });
    processFrontMatter.mockImplementationOnce(async (_file: unknown, update: (data: typeof diskFm) => void) => {
      update(diskFm);
      await gateRename;
    });
    const runRename = host.applySmoothReschedule(tagPlan);
    await Promise.resolve();
    const oldPath = file.path;
    file.path = 'Cards/New.md';
    file.basename = 'New';
    // Emulate Obsidian TFile rename event updating cardMap.
    const renameHandler = listeners.get('rename');
    Object.setPrototypeOf(file, (await import('obsidian')).TFile.prototype);
    renameHandler?.(file, oldPath);
    releaseRename();
    expect(await runRename).toBe(1);
    expect(host.getCards()).toHaveLength(1);
    expect(host.getCards()[0]?.path).toBe('Cards/New.md');
    expect(host.getCards()[0]?.title).toBe('New');
  });

  it('refreshes context separately on resolve, deletion or rename of a non-card', async () => {
    const { host, emit, renderView, file } = await setup();
    const other = { path: 'Other.md' };
    const settled = () => new Promise<void>(resolve => setTimeout(resolve, 10));
    emit('changed', other);
    emit('resolve', other);
    expect(host.getContextRevision()).toBe(1);
    await settled();
    expect(renderView).toHaveBeenCalledTimes(1);
    emit('delete', other);
    emit('rename', other, 'Old.md');
    expect(host.getContextRevision()).toBe(3);
    await settled();
    expect(renderView).toHaveBeenCalledTimes(2);
    expect(host.getContentRevision()).toBe(0);
    emit('changed', file);
    expect(host.getContentRevision()).toBe(1);
  });

  it('blocks raw and resolved private links and routes safe subpaths through the companion leaf', async () => {
    const { host, file, openFile, getFirstLinkpathDest, dest, leaf, setActiveLeaf } = await setup();
    notice.mockClear();
    for (const href of ['Private/Secret#title', 'Lock.mdenc#^block', 'Secret']) {
      await host.openInternalLink(href, file.path);
    }
    expect(notice).toHaveBeenCalledTimes(3);
    expect(notice).toHaveBeenCalledWith('目标笔记位于排除目录，已阻止打开。');
    await host.openInternalLink('Missing', file.path);
    expect(openFile).not.toHaveBeenCalled();
    await host.openInternalLink('Public#^paragraph', file.path);
    expect(getFirstLinkpathDest).toHaveBeenCalledWith('Public', file.path);
    expect(openFile).toHaveBeenCalledExactlyOnceWith(dest, { active: false, eState: { subpath: '#^paragraph' } });
    expect(setActiveLeaf).toHaveBeenCalledWith(leaf, { focus: true });
    await host.openInternalLink('Public#Heading|Alias', file.path);
    expect(openFile).toHaveBeenLastCalledWith(dest, { active: false, eState: { subpath: '#Heading' } });
  });

  it('keeps a note without an identity out of the cards and registers it only on request', async () => {
    const { host, diskFm, processFrontMatter, emit, file, input } = await setup({ initial: { sr_id: undefined } });
    expect(host.getCards()).toHaveLength(0);
    expect(host.getUnregisteredCards()).toEqual([{ path: 'Cards/Test.md', title: 'Test', status: 'active' }]);
    expect(await host.submitReview(input)).toBeNull();
    expect(processFrontMatter).not.toHaveBeenCalled();
    expect(await host.registerCards(['Cards/Test.md', 'Private/Secret.md'])).toBe(1);
    expect(diskFm.sr_id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(notice).toHaveBeenCalledWith('已为 1 篇笔记登记 ID。');
    // The MetadataCache catches up with the disk and the card appears.
    emit('changed', file);
    expect(host.getCards()).toHaveLength(1);
    expect(host.getUnregisteredCards()).toEqual([]);
  });

  it('groups cards that share an identity and turns the copy into a card of its own', async () => {
    const files = [{ path: 'Cards/Original.md', basename: 'Original' }, { path: 'Cards/Copy.md', basename: 'Copy' }];
    const frontmatter = new Map<string, Record<string, unknown>>([
      [files[0]!.path, { sr_id: 'twin', sr_status: 'active', created: '2026-01-01', sr_log: '1735560658123,3,n,0,1' }],
      [files[1]!.path, { sr_id: 'twin', sr_status: 'active', created: '2026-01-02', sr_log: '1735560658123,3,n,0,1' }],
    ]);
    const processFrontMatter = vi.fn(async (target: unknown, update: (fm: Record<string, unknown>) => void) =>
      update(frontmatter.get((target as { path: string }).path)!));
    const on = vi.fn();
    const app = {
      vault: { configDir: '.config', on, adapter: { exists: () => true, append: vi.fn() }, getMarkdownFiles: () => files,
        getFileByPath: (path: string) => files.find(item => item.path === path) },
      workspace: { on: vi.fn(), onLayoutReady: (ready: () => void) => ready(), getLeavesOfType: () => [] },
      metadataCache: { on: vi.fn(), getFirstLinkpathDest: () => null,
        getFileCache: (candidate: unknown) => ({ frontmatter: frontmatter.get((candidate as { path: string }).path) }) },
      fileManager: { processFrontMatter }, loadLocalStorage: () => 'device-1',
    } as unknown as App;
    const plugin = new RecraftPlugin(app, { id: 'recraft' } as PluginManifest);
    await plugin.onload();
    const factory = vi.mocked(plugin.registerView).mock.calls[0]![1];
    const { host } = factory({ parent: {} } as WorkspaceLeaf) as unknown as { host: RecraftViewHost };
    expect(host.getCards()).toHaveLength(2);
    expect(host.getIdConflicts())
      .toMatchObject([{ id: 'twin', cards: [{ path: 'Cards/Original.md' }, { path: 'Cards/Copy.md' }] }]);
    expect(await host.renewCardId('Cards/Copy.md')).toBe(true);
    expect(await host.renewCardId('Gone.md')).toBe(false);
    expect(frontmatter.get('Cards/Original.md')!.sr_id).toBe('twin');
    expect(frontmatter.get('Cards/Original.md')!.sr_log).toBe('1735560658123,3,n,0,1');
    expect(frontmatter.get('Cards/Copy.md')!.sr_log).toBeUndefined();
    expect(notice).toHaveBeenCalledWith('已为「Copy」生成新的 ID，它现在是一张独立的卡片。');
    // Moving a note carries its identity along.
    const renewed = frontmatter.get('Cards/Copy.md')!.sr_id;
    const moved = Object.assign(new TFile(), { path: 'Archive/Copy.md', basename: 'Copy' });
    frontmatter.set(moved.path, frontmatter.get('Cards/Copy.md')!);
    const rename = on.mock.calls.find(([name]) => name === 'rename')![1] as (file: unknown, oldPath: string) => void;
    rename(moved, 'Cards/Copy.md');
    expect(host.getCards().map(item => [item.path, item.id]))
      .toEqual([['Cards/Original.md', 'twin'], [moved.path, renewed]]);
    expect(host.getIdConflicts()).toEqual([]);
  });

  it('gives a note its identity when it is added to review from the editor', async () => {
    const { host, commands, active, diskFm, file, processFrontMatter } =
      await setup({ initial: { sr_id: undefined, sr_status: 'draft' } });
    active.mockReturnValue({ file });
    const enroll = commands.find((item: Command) => item.id === 'enroll-current-note')!.checkCallback!;
    expect(host.getUnregisteredCards()).toEqual([{ path: 'Cards/Test.md', title: 'Test', status: 'draft' }]);
    expect(enroll(false)).toBe(true);
    await vi.waitFor(() => expect(host.getCards()).toHaveLength(1));
    expect(diskFm.sr_status).toBe('active');
    expect(diskFm.sr_id).toMatch(/^[0-9a-f-]{36}$/);
    expect(host.getUnregisteredCards()).toEqual([]);
    expect(notice).toHaveBeenCalledWith('已将「Test」加入复习。');
    expect(processFrontMatter).toHaveBeenCalledTimes(2);
  });

  it('requires Markdown focus and rejects private notes and rewrite enrollment', async () => {
    const { host, commands, processFrontMatter, active, diskFm, file } = await setup();
    const enroll = commands.find((item: Command) => item.id === 'enroll-current-note')!.checkCallback!;
    expect(enroll(true)).toBe(false);
    expect(enroll(false)).toBe(false);
    active.mockReturnValue({ file: { path: 'Private/Secret.md' } });
    expect(enroll(true)).toBe(false);
    expect(enroll(false)).toBe(false);
    expect(await host.updateCardStatus('Private/Secret.md', 'active')).toBe(false);
    expect(await host.readCardMarkdown('Private/Secret.md')).toBeNull();
    active.mockReturnValue({ file });
    Object.assign(diskFm, { sr_status: 'rewrite', sr_note: 'keep' });
    expect(enroll(false)).toBe(true);
    expect(notice).toHaveBeenCalledWith('该卡片处于待改状态，请在待改队列中完成修订恢复。');
    expect(diskFm.sr_note).toBe('keep');
    expect(processFrontMatter).not.toHaveBeenCalled();
  });

  it('adds preview action only on flashcard notes, wires menus and command, and cleans up on unload', async () => {
    const { MarkdownView, TFile: MockTFile } = await import('obsidian');
    const { RecraftView } = await import('../src/ui');
    const cardFile = Object.assign(new MockTFile(), { path: 'Cards/Card.md', basename: 'Card', extension: 'md' });
    const plainFile = Object.assign(new MockTFile(), { path: 'Notes/Plain.md', basename: 'Plain', extension: 'md' });
    const cardFm: Record<string, unknown> = { sr_id: 'c-1', sr_status: 'active' };
    const wsListeners = new Map<string, (...args: unknown[]) => void>();
    const actionBtn = { remove: vi.fn(), addClass: vi.fn(), isConnected: true };
    const starBtn = { ...actionBtn, remove: vi.fn(), setAttribute: vi.fn() };
    let headerClick: (() => void) | undefined;
    const mdLeaf = { parent: {}, view: undefined as unknown } as unknown as WorkspaceLeaf;
    const mdView = Object.assign(new MarkdownView(mdLeaf), {
      file: cardFile,
      leaf: mdLeaf,
      containerEl: { clientWidth: 1200, ownerDocument: {} },
      addAction: vi.fn((_icon: string, _title: string, cb: () => void) => {
        if (_icon === 'star') return starBtn;
        headerClick = cb;
        return actionBtn;
      }),
    });
    Object.assign(mdLeaf, { view: mdView });

    const previewLeaf = {
      parent: {},
      view: undefined as unknown,
      setViewState: vi.fn(async () => {
        const view = new RecraftView(previewLeaf, {} as RecraftViewHost);
        Object.assign(previewLeaf, { view });
      }),
    } as unknown as WorkspaceLeaf;
    const revealLeaf = vi.fn(async () => {});
    const createLeafBySplit = vi.fn(() => previewLeaf);
    const allLeaves = [mdLeaf];
    const app = {
      vault: {
        configDir: '.config', on: vi.fn(), adapter: { exists: () => true, append: vi.fn() },
        getMarkdownFiles: () => [cardFile, plainFile],
        getFileByPath: (path: string) => path === cardFile.path ? cardFile : path === plainFile.path ? plainFile : null,
      },
      workspace: {
        on: (name: string, fn: (...args: unknown[]) => void) => wsListeners.set(name, fn),
        onLayoutReady: (ready: () => void) => ready(),
        getLeavesOfType: () => previewLeaf.view ? [previewLeaf] : [],
        getActiveViewOfType: () => mdView,
        iterateAllLeaves: (fn: (leaf: WorkspaceLeaf) => void) => allLeaves.forEach(fn),
        createLeafBySplit,
        revealLeaf,
      },
      metadataCache: {
        on: vi.fn(),
        getFirstLinkpathDest: () => null,
        getFileCache: (target: unknown) => target === cardFile ? { frontmatter: cardFm } : { frontmatter: {} },
      },
      fileManager: { processFrontMatter: vi.fn() },
      loadLocalStorage: () => 'device-1',
    } as unknown as App;
    const plugin = new RecraftPlugin(app, { id: 'recraft' } as PluginManifest);
    await plugin.onload();

    expect(mdView.addAction).toHaveBeenCalledWith('star', '标记重点', expect.any(Function));
    expect(starBtn.setAttribute).toHaveBeenCalledWith('aria-pressed', 'false');
    expect(mdView.addAction).toHaveBeenCalledWith('layers', '分栏预览闪卡', expect.any(Function));
    headerClick!();
    await vi.waitFor(() => expect(createLeafBySplit).toHaveBeenCalledExactlyOnceWith(mdLeaf, 'vertical'));
    await vi.waitFor(() => expect((previewLeaf.view as unknown as { navigateTo: ReturnType<typeof vi.fn> }).navigateTo)
      .toHaveBeenCalledWith('browse', undefined, undefined, 'Cards/Card.md'));
    expect(revealLeaf).toHaveBeenCalledWith(previewLeaf);

    const previewCmd = vi.mocked(plugin.addCommand).mock.calls.map(([cmd]) => cmd)
      .find(cmd => cmd.id === 'preview-current-card')!;
    expect(previewCmd.checkCallback!(true)).toBe(true);

    const fileMenuItems: string[] = [];
    const makeMenu = (out: string[]) => ({
      addItem: (cb: (item: { setTitle: (t: string) => unknown; setIcon: () => unknown; setSection: () => unknown; onClick: () => unknown }) => void) => {
        const item = {
          setTitle(title: string) { out.push(title); return item; },
          setIcon() { return item; },
          setSection() { return item; },
          onClick() { return item; },
        };
        cb(item);
      },
    });
    wsListeners.get('file-menu')!(makeMenu(fileMenuItems), cardFile);
    expect(fileMenuItems).toContain('预览闪卡');

    const plainMenuItems: string[] = [];
    wsListeners.get('file-menu')!(makeMenu(plainMenuItems), plainFile);
    expect(plainMenuItems).not.toContain('预览闪卡');

    // Switching the leaf to a non-card note removes the header button and disables the command.
    mdView.file = plainFile;
    wsListeners.get('active-leaf-change')!(mdLeaf);
    expect(actionBtn.remove).toHaveBeenCalledTimes(1);
    expect(previewCmd.checkCallback!(true)).toBe(false);

    // Switching back restores the header button, and unload cleans it up.
    mdView.file = cardFile;
    wsListeners.get('active-leaf-change')!(mdLeaf);
    expect(mdView.addAction).toHaveBeenCalledTimes(4);
    plugin.onunload();
    expect(actionBtn.remove).toHaveBeenCalledTimes(2);
    expect(starBtn.remove).toHaveBeenCalledTimes(2);
  });

  it('assigns existing cards to a topic and respects explicit move confirmation', async () => {
    const { host, diskFm, file } = await setup();
    const renameFile = vi.fn(async (_file: unknown, dest: string) => { file.path = dest; });
    const createFolder = vi.fn();
    Object.assign(host, {});
    const pluginApp = (host as unknown as { app?: App });
    void pluginApp;
    // Patch rename/createFolder on the mock app through the fileManager/vault used by setup().
    const { plugin, host: h2, diskFm: fm2, file: f2 } = await setup();
    Object.assign(plugin.app.fileManager, { renameFile });
    Object.assign(plugin.app.vault, {
      getAbstractFileByPath: () => null,
      createFolder,
    });
    void host; void diskFm; void file;
    const skipped = await h2.addCardsToTopic!([f2.path], { tags: ['systems'], pathPrefixes: ['Cards/Arch'] }, { allowMove: false });
    expect(skipped).toEqual({ added: 0, moved: 0, skipped: 1, failed: 0 });
    expect(fm2.tags).toBeUndefined();
    expect(renameFile).not.toHaveBeenCalled();

    const applied = await h2.addCardsToTopic!([f2.path], { tags: ['systems'], pathPrefixes: ['Cards/Arch'] }, { allowMove: true });
    expect(applied).toEqual({ added: 1, moved: 1, skipped: 0, failed: 0 });
    expect(fm2.tags).toEqual(['systems']);
    expect(renameFile).toHaveBeenCalledWith(f2, 'Cards/Arch/Test.md');
  });

  it('toggles the hide-sr_log body class across main and popout windows and cleans up on unload', async () => {
    const makeDoc = () => {
      const classes = new Set<string>();
      return {
        classes,
        body: {
          classList: {
            toggle(name: string, force?: boolean) {
              if (force) classes.add(name);
              else classes.delete(name);
              return classes.has(name);
            },
          },
        },
      };
    };
    const mainDoc = makeDoc();
    const popoutDoc = makeDoc();
    const wsListeners = new Map<string, (...args: unknown[]) => void>();
    const leaves = [{ view: { containerEl: { ownerDocument: popoutDoc } } }];
    const app = {
      vault: { configDir: '.config', on: vi.fn(), getMarkdownFiles: () => [], getFileByPath: () => null },
      workspace: {
        containerEl: { ownerDocument: mainDoc },
        on: (name: string, fn: (...args: unknown[]) => void) => wsListeners.set(name, fn),
        onLayoutReady: (ready: () => void) => ready(),
        getLeavesOfType: () => [],
        getActiveViewOfType: () => null,
        iterateAllLeaves: (fn: (leaf: unknown) => void) => leaves.forEach(fn),
      },
      metadataCache: { on: vi.fn(), getFirstLinkpathDest: () => null, getFileCache: () => null },
      fileManager: { processFrontMatter: vi.fn() },
    } as unknown as App;
    const plugin = new RecraftPlugin(app, { id: 'recraft' } as PluginManifest);
    await plugin.onload();
    expect(mainDoc.classes.has('recraft-hide-log-property')).toBe(true);
    expect(popoutDoc.classes.has('recraft-hide-log-property')).toBe(true);

    const latePopout = makeDoc();
    wsListeners.get('window-open')?.({}, { document: latePopout });
    expect(latePopout.classes.has('recraft-hide-log-property')).toBe(true);

    await plugin.updateSettings({ hideLogProperty: false });
    expect(mainDoc.classes.has('recraft-hide-log-property')).toBe(false);
    expect(popoutDoc.classes.has('recraft-hide-log-property')).toBe(false);

    await plugin.updateSettings({ hideLogProperty: true });
    expect(mainDoc.classes.has('recraft-hide-log-property')).toBe(true);
    plugin.onunload();
    expect(mainDoc.classes.has('recraft-hide-log-property')).toBe(false);
    expect(popoutDoc.classes.has('recraft-hide-log-property')).toBe(false);
  });
});
