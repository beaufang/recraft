import type { App, Command, PluginManifest, WorkspaceLeaf } from 'obsidian';
import { describe, expect, it, vi } from 'vitest';
import RecraftPlugin from '../src/main';
import type { RecraftViewHost } from '../src/ui';

const notice = vi.hoisted(() => vi.fn());
vi.mock('obsidian', () => ({
  Plugin: class {
    constructor(public app: App, public manifest: PluginManifest) {}
    loadData = async () => null;
    registerView = vi.fn();
    addRibbonIcon = vi.fn();
    addCommand = vi.fn();
    registerEvent = vi.fn();
    addSettingTab = vi.fn();
  },
  PluginSettingTab: class {},
  Notice: class { constructor(message: string) { notice(message); } },
  requireApiVersion: () => true,
}));
vi.mock('../src/ui', () => ({
  RECRAFT_VIEW_TYPE: 'workspace',
  RecraftView: class {
    constructor(public leaf: WorkspaceLeaf, public host: RecraftViewHost) {}
  },
}));

async function setup(options: { separateCache?: boolean } = {}) {
  const file = { path: 'Cards/Test.md', basename: 'Test' };
  const diskFm: Record<string, unknown> = { sr_status: 'active' };
  const cacheFm: Record<string, unknown> = options.separateCache ? { ...diskFm } : diskFm;
  const processFrontMatter = vi.fn(async (_file: unknown, update: (data: typeof diskFm) => void) => update(diskFm));
  const append = vi.fn();
  const app = {
    vault: {
      configDir: '.config', on: vi.fn(), adapter: { exists: () => true, append },
      getMarkdownFiles: () => [file], getFileByPath: () => file, read: async () => '# Test',
    },
    workspace: {
      on: vi.fn(), onLayoutReady: (ready: () => void) => ready(), getLeavesOfType: () => [],
      getActiveFile: () => ({ path: 'Private/Secret.md' }),
    },
    metadataCache: { on: vi.fn(), getFileCache: () => ({ frontmatter: cacheFm }) },
    fileManager: { processFrontMatter }, loadLocalStorage: () => 'device-1',
  } as unknown as App;
  const plugin = new RecraftPlugin(app, { id: 'recraft' } as PluginManifest);
  await plugin.onload();
  const factory = vi.mocked(plugin.registerView).mock.calls[0]![1];
  const { host } = factory({} as WorkspaceLeaf) as unknown as { host: RecraftViewHost };
  const commands = vi.mocked(plugin.addCommand).mock.calls.map(([command]) => command);
  const input = { cardPath: file.path, grade: 3 as const, previous: null, effectiveRetention: 0.9, durationMs: 500 };
  return { commands, processFrontMatter, append, input, host, fm: diskFm, diskFm, cacheFm };
}

describe('plugin host', () => {
  it('indexes and reads without a write, then records exactly one rating and logs it on this device', async () => {
    const { host, processFrontMatter, append, input } = await setup();
    expect(host.getCards()).toHaveLength(1);
    expect(await host.readCardMarkdown(input.cardPath)).toBe('# Test');
    expect(processFrontMatter).not.toHaveBeenCalled();
    expect(append).not.toHaveBeenCalled();
    const outcome = await host.submitReview(input);
    expect(outcome?.nextState.reps).toBe(1);
    expect(host.getCards()[0]?.fsrs).toEqual(outcome?.nextState);
    expect(await host.submitReview(input)).toBeNull();
    expect(processFrontMatter).toHaveBeenCalledTimes(2);
    expect(append).toHaveBeenCalledExactlyOnceWith('.config/plugins/recraft/logs/device-1.jsonl',
      expect.stringContaining('"rating":3'));
  });

  it('allows immediate follow-up rating when MetadataCache lags behind disk processFrontMatter', async () => {
    const { host, append, input, cacheFm, diskFm } = await setup({ separateCache: true });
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
    expect(append).toHaveBeenCalledTimes(2);
  });

  it('rejects a stale rating once on-disk frontmatter changes externally even if cache lags', async () => {
    const { host, append, input, diskFm } = await setup({ separateCache: true });
    diskFm.sr_status = 'paused';
    expect(await host.submitReview(input)).toBeNull();
    expect(diskFm.sr_status).toBe('paused');
    expect(diskFm.sr_reps).toBeUndefined();
    expect(append).not.toHaveBeenCalled();
  });

  it('rejects enrollment and reading of a private note', async () => {
    const { host, commands, processFrontMatter } = await setup();
    const enroll = commands.find((item: Command) => item.id === 'enroll-current-note');
    expect(enroll?.checkCallback?.(false)).toBe(true);
    expect(notice).toHaveBeenCalledWith(expect.stringContaining('排除目录'));
    expect(await host.readCardMarkdown('Private/Secret.md')).toBeNull();
    expect(processFrontMatter).not.toHaveBeenCalled();
  });
});
