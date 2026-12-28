import { MarkdownView, type App, type TFile, type WorkspaceLeaf } from 'obsidian';

/**
 * Adds a native view header action button on flashcard Markdown notes so the user
 * can open a split-pane Recraft preview right beside the editor.
 */
export class NotePreviewActions {
  private readonly buttons = new WeakMap<MarkdownView, HTMLElement>();
  private readonly tracked = new Set<HTMLElement>();

  constructor(
    private readonly app: App,
    private readonly isCard: (path: string) => boolean,
    private readonly onPreview: (file: TFile, leaf: WorkspaceLeaf) => void,
  ) {}

  syncView(view: MarkdownView): void {
    const previous = this.buttons.get(view);
    if (previous && previous.isConnected === false) {
      this.buttons.delete(view);
      this.tracked.delete(previous);
    }
    const existing = this.buttons.get(view);
    const file = view.file;
    const eligible = !!file && this.isCard(file.path);
    if (eligible && !existing) {
      if (typeof view.addAction !== 'function') return;
      const button = view.addAction('layers', '分栏预览闪卡', () => {
        const current = view.file;
        if (current && this.isCard(current.path)) this.onPreview(current, view.leaf);
      });
      button.addClass?.('recraft-note-preview-action');
      this.buttons.set(view, button);
      this.tracked.add(button);
    } else if (!eligible && existing) {
      existing.remove();
      this.buttons.delete(view);
      this.tracked.delete(existing);
    }
  }

  syncAll(): void {
    if (typeof this.app.workspace.iterateAllLeaves !== 'function') return;
    this.app.workspace.iterateAllLeaves(leaf => {
      if (leaf.view instanceof MarkdownView) this.syncView(leaf.view);
    });
  }

  destroy(): void {
    for (const button of this.tracked) button.remove();
    this.tracked.clear();
  }
}
