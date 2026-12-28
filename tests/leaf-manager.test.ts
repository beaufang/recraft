import { MarkdownView, type App, type TFile, type WorkspaceLeaf } from 'obsidian';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { RecraftLeafManager } from '../src/obsidian/leaf-manager';

const platform = vi.hoisted(() => ({ isMobile: false }));
vi.mock('obsidian', () => ({
  Platform: platform,
  MarkdownView: class { editor = { focus: vi.fn() }; },
}));

const source = { parent: {} } as WorkspaceLeaf;
const card = { path: 'Q.md' } as TFile;
const linked = { path: 'Source.md' } as TFile;

function host(width = 960) {
  const browser = { parent: {}, view: { containerEl: { clientWidth: width } } };
  const attached = new Set<WorkspaceLeaf>([source]);
  function newLeaf() {
    const view = Object.assign(new MarkdownView(source), { containerEl: { clientWidth: 480 } });
    const leaf = {
      parent: {}, getViewState: () => ({}), view,
      openFile: vi.fn((file: TFile) => { Object.assign(view, { file }); }),
    } as unknown as WorkspaceLeaf;
    attached.add(leaf);
    return leaf;
  }
  const recraftLeaves: WorkspaceLeaf[] = [];
  const workspace = {
    getLeaf: vi.fn(() => Object.assign(newLeaf(), { parent: browser.parent })), revealLeaf: vi.fn(),
    getLeavesOfType: vi.fn(() => recraftLeaves),
    createLeafBySplit: vi.fn(newLeaf), setActiveLeaf: vi.fn(),
    iterateAllLeaves: (fn: (leaf: WorkspaceLeaf) => void) => attached.forEach(fn),
  };
  const manager = new RecraftLeafManager({ workspace } as unknown as App);
  return { workspace, manager, attached, browser, origin: browser as unknown as WorkspaceLeaf, recraftLeaves };
}

afterEach(() => { platform.isMobile = false; });

describe('RecraftLeafManager', () => {
  it('reuses a split at 960px, then uses a tab after narrowing without replacing the browser', async () => {
    const { manager, workspace, browser, origin } = host();
    await manager.openOriginal(card, origin);
    const split = workspace.createLeafBySplit.mock.results[0]!.value as WorkspaceLeaf;
    expect(split.openFile).toHaveBeenCalledWith(card, { active: false });
    browser.view.containerEl.clientWidth = 480;
    await manager.openOriginal(linked, origin);
    expect(workspace.createLeafBySplit).toHaveBeenCalledOnce();
    expect(split.openFile).toHaveBeenLastCalledWith(linked, { active: false });
    expect(workspace.setActiveLeaf).toHaveBeenLastCalledWith(origin, { focus: true });
    browser.view.containerEl.clientWidth = 360;
    await manager.openOriginal(card, origin);
    await manager.openOriginal(linked, origin);
    expect(workspace.getLeaf).toHaveBeenCalledExactlyOnceWith('tab');
    expect(workspace.revealLeaf).toHaveBeenCalledTimes(2);
    expect(split.openFile).toHaveBeenCalledTimes(2);
  });

  it.each([[959, false], [1250, true]] as const)('opens a separate tab at %i px, mobile=%s', async (width, mobile) => {
    platform.isMobile = mobile;
    const { manager, workspace, origin } = host(width);
    await manager.openOriginal(card, origin);
    expect(workspace.getLeaf).toHaveBeenCalledWith('tab');
    expect(workspace.createLeafBySplit).not.toHaveBeenCalled();
    expect(workspace.revealLeaf).toHaveBeenCalledOnce();
    expect(workspace.setActiveLeaf).not.toHaveBeenCalled();
  });

  it('keeps review active while browsing and focuses the source editor on edit', async () => {
    const { manager, workspace } = host();
    const pane = await manager.openContextNote(linked, source);
    expect(pane?.openFile).toHaveBeenCalledWith(linked, { active: false });
    expect(workspace.setActiveLeaf).toHaveBeenCalledWith(source, { focus: true });
    expect(await manager.openContextNote(card, source)).toBe(pane);
    expect(await manager.openCardForEdit(card, source)).toBe(pane);
    expect(workspace.createLeafBySplit).toHaveBeenCalledExactlyOnceWith(source, 'vertical');
    expect(pane?.openFile).toHaveBeenLastCalledWith(card, { active: true, state: { mode: 'source' } });
    expect(workspace.setActiveLeaf).toHaveBeenLastCalledWith(pane, { focus: true });
    expect((pane?.view as MarkdownView).editor.focus).toHaveBeenCalledOnce();
  });

  it('replaces a stale companion and clears its reference without closing panes', async () => {
    const { manager, attached } = host();
    const first = await manager.openContextNote(linked, source);
    attached.delete(first!);
    const next = await manager.openContextNote(linked, source);
    expect(next).not.toBe(first);
    manager.reset();
    expect(attached.has(next!)).toBe(true);
    expect(await manager.openContextNote(card, source)).not.toBe(next);
  });

  it('opens a visible tab on mobile without redirecting focus to review', async () => {
    platform.isMobile = true;
    const { manager, workspace } = host();
    const pane = await manager.openContextNote(linked, source);
    expect(workspace.getLeaf).toHaveBeenCalledWith('tab');
    expect(pane?.openFile).toHaveBeenCalledWith(linked, { active: true });
    expect(workspace.setActiveLeaf).not.toHaveBeenCalled();
    expect(await manager.openCardForEdit(card, source)).toBe(pane);
    expect(workspace.createLeafBySplit).not.toHaveBeenCalled();
  });

  it('opens flashcard preview in a vertical split on wide desktop and reuses an alongside Recraft pane', () => {
    const docA = {};
    const docB = {};
    const { manager, workspace, recraftLeaves } = host();
    const noteLeaf = { parent: {}, view: { containerEl: { clientWidth: 1000, ownerDocument: docA } } } as unknown as WorkspaceLeaf;

    const created = manager.openPreviewLeaf(noteLeaf, 'recraft-workspace-view');
    expect(workspace.createLeafBySplit).toHaveBeenCalledExactlyOnceWith(noteLeaf, 'vertical');
    Object.assign(created.view.containerEl, { ownerDocument: docA });
    recraftLeaves.push(created);

    // After splitting, the note pane is narrower than 960px, yet the existing alongside pane is reused.
    (noteLeaf.view.containerEl as { clientWidth: number }).clientWidth = 480;
    expect(manager.openPreviewLeaf(noteLeaf, 'recraft-workspace-view')).toBe(created);
    expect(workspace.createLeafBySplit).toHaveBeenCalledOnce();

    // A note in a Popout window with a different ownerDocument does not jump to the main window pane.
    const popoutLeaf = { parent: {}, view: { containerEl: { clientWidth: 1000, ownerDocument: docB } } } as unknown as WorkspaceLeaf;
    const popoutPreview = manager.openPreviewLeaf(popoutLeaf, 'recraft-workspace-view');
    expect(popoutPreview).not.toBe(created);
    expect(workspace.createLeafBySplit).toHaveBeenCalledTimes(2);
  });

  it('falls back to reusing or opening a tab on narrow screens and mobile', () => {
    const { manager, workspace, recraftLeaves } = host();
    const narrow = { parent: {}, view: { containerEl: { clientWidth: 500 } } } as unknown as WorkspaceLeaf;
    manager.openPreviewLeaf(narrow, 'recraft-workspace-view');
    expect(workspace.getLeaf).toHaveBeenCalledWith('tab');
    expect(workspace.createLeafBySplit).not.toHaveBeenCalled();

    const existing = { parent: narrow.parent, view: { containerEl: { clientWidth: 700 } } } as unknown as WorkspaceLeaf;
    recraftLeaves.push(existing);
    expect(manager.openPreviewLeaf(narrow, 'recraft-workspace-view')).toBe(existing);

    platform.isMobile = true;
    const wide = { parent: {}, view: { containerEl: { clientWidth: 1200 } } } as unknown as WorkspaceLeaf;
    expect(manager.openPreviewLeaf(wide, 'recraft-workspace-view')).toBe(existing);
    expect(workspace.createLeafBySplit).not.toHaveBeenCalled();
  });
});
