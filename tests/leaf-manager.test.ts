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

function host() {
  const attached = new Set<WorkspaceLeaf>([source]);
  function newLeaf() {
    const leaf = { parent: {}, openFile: vi.fn(), view: new MarkdownView(source) } as unknown as WorkspaceLeaf;
    attached.add(leaf);
    return leaf;
  }
  const workspace = {
    getLeaf: vi.fn(newLeaf), createLeafBySplit: vi.fn(newLeaf), setActiveLeaf: vi.fn(),
    iterateAllLeaves: (fn: (leaf: WorkspaceLeaf) => void) => attached.forEach(fn),
  };
  const manager = new RecraftLeafManager({ workspace } as unknown as App);
  return { workspace, manager, attached };
}

afterEach(() => { platform.isMobile = false; });

describe('RecraftLeafManager', () => {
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
});
