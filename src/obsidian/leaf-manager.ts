import { MarkdownView, Platform, type App, type TFile, type WorkspaceLeaf } from 'obsidian';

export class RecraftLeafManager {
  private companion: WorkspaceLeaf | null = null;

  constructor(private readonly app: App) {}

  private getCompanion(source?: WorkspaceLeaf | null): WorkspaceLeaf {
    const { workspace } = this.app;
    const leaf = this.companion;
    if (leaf && leaf !== source && leaf.parent != null) {
      let attached = false;
      workspace.iterateAllLeaves(candidate => {
        if (candidate === leaf) attached = true;
      });
      if (attached) return leaf;
    }
    this.companion = Platform.isMobile
      ? workspace.getLeaf('tab')
      : source ? workspace.createLeafBySplit(source, 'vertical') : workspace.getLeaf('split', 'vertical');
    return this.companion;
  }

  async openCardForEdit(file: TFile, sourceLeaf?: WorkspaceLeaf | null): Promise<WorkspaceLeaf | null> {
    const leaf = this.getCompanion(sourceLeaf);
    await leaf.openFile(file, { active: true, state: { mode: 'source' } });
    this.app.workspace.setActiveLeaf(leaf, { focus: true });
    if (leaf.view instanceof MarkdownView) leaf.view.editor.focus();
    return leaf;
  }

  async openContextNote(
    file: TFile, sourceLeaf?: WorkspaceLeaf | null, subpath?: string,
  ): Promise<WorkspaceLeaf | null> {
    const leaf = this.getCompanion(sourceLeaf);
    await leaf.openFile(file, {
      active: Platform.isMobile,
      ...(subpath ? { eState: { subpath } } : {}),
    });
    if (!Platform.isMobile && sourceLeaf && sourceLeaf.parent != null) {
      this.app.workspace.setActiveLeaf(sourceLeaf, { focus: true });
    }
    return leaf;
  }

  reset(): void {
    this.companion = null;
  }
}
