import { MarkdownView, Platform, type App, type TFile, type WorkspaceLeaf } from 'obsidian';

const MIN_SPLIT_WIDTH = 960;
const MIN_PREVIEW_SPLIT_WIDTH = 600;

interface OriginalPane {
  leaf: WorkspaceLeaf;
  file: TFile;
}

export class RecraftLeafManager {
  private originals = new WeakMap<WorkspaceLeaf, { split?: OriginalPane; tab?: OriginalPane }>();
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

  async openOriginal(file: TFile, source: WorkspaceLeaf): Promise<void> {
    const { workspace } = this.app;
    const panes = this.originals.get(source) ?? {};
    const reusable = (pane?: OriginalPane) => {
      if (!pane) return;
      const { leaf } = pane;
      if (leaf === source || !leaf.parent || leaf.getViewState().pinned
        || !(leaf.view instanceof MarkdownView) || leaf.view.file !== pane.file) return;
      let attached = false;
      workspace.iterateAllLeaves(candidate => { if (candidate === leaf) attached = true; });
      return attached ? leaf : undefined;
    };
    const split = reusable(panes.split);
    const tab = reusable(panes.tab);
    // After splitting, the browser alone may be narrower than the initial threshold.
    const width = source.view.containerEl.clientWidth;
    const alongside = split && split.parent !== source.parent
      && split.view.containerEl.ownerDocument === source.view.containerEl.ownerDocument ? split : undefined;
    const useSplit = !Platform.isMobile && width + (alongside?.view.containerEl.clientWidth ?? 0) >= MIN_SPLIT_WIDTH;
    const target = useSplit
      ? alongside ?? workspace.createLeafBySplit(source, 'vertical')
      : tab?.parent === source.parent ? tab : workspace.getLeaf('tab');
    await target.openFile(file, { active: !useSplit });
    panes[useSplit ? 'split' : 'tab'] = { leaf: target, file };
    this.originals.set(source, panes);
    if (useSplit && source.parent) workspace.setActiveLeaf(source, { focus: true });
    else if (!useSplit) await workspace.revealLeaf(target);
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

  openPreviewLeaf(sourceLeaf: WorkspaceLeaf | null, viewType: string): WorkspaceLeaf {
    const { workspace } = this.app;
    const existing = workspace.getLeavesOfType(viewType);
    const sourceDoc = sourceLeaf?.view?.containerEl?.ownerDocument;
    const sameDoc = (leaf: WorkspaceLeaf) => !sourceDoc || leaf.view?.containerEl?.ownerDocument === sourceDoc;
    const alongside = sourceLeaf
      ? existing.find(leaf => leaf !== sourceLeaf && leaf.parent !== sourceLeaf.parent && sameDoc(leaf))
      : undefined;
    if (alongside) return alongside;
    const width = sourceLeaf?.view?.containerEl?.clientWidth ?? 0;
    const useSplit = !Platform.isMobile && !!sourceLeaf && width >= MIN_PREVIEW_SPLIT_WIDTH;
    if (useSplit) return workspace.createLeafBySplit(sourceLeaf, 'vertical');
    return existing[0] ?? workspace.getLeaf('tab');
  }

  reset(): void {
    this.companion = null;
    this.originals = new WeakMap();
  }
}
