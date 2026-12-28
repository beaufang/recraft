import { MarkdownView, type App, type TFile, type WorkspaceLeaf } from 'obsidian';
import type { CardRecord } from '../core';

export class NotePreviewActions {
  private readonly buttons = new Map<MarkdownView, { preview: HTMLElement; star: HTMLElement }>();

  constructor(
    private readonly app: App,
    private readonly getCard: (path: string) => CardRecord | undefined,
    private readonly onPriority: (card: CardRecord) => void,
    private readonly onPreview: (file: TFile, leaf: WorkspaceLeaf) => void,
  ) {}

  syncView(view: MarkdownView): void {
    const card = view.file && this.getCard(view.file.path);
    let actions = this.buttons.get(view);
    if (actions && (!card || !actions.preview.isConnected || !actions.star.isConnected)) {
      actions.preview.remove();
      actions.star.remove();
      this.buttons.delete(view);
      actions = undefined;
    }
    if (!card) return;
    if (!actions) {
      const preview = view.addAction('layers', '分栏预览闪卡', () => {
        const file = view.file;
        if (file && this.getCard(file.path)) this.onPreview(file, view.leaf);
      });
      preview.addClass('recraft-note-preview-action');
      const star = view.addAction('star', '标记重点', () => {
        const current = view.file && this.getCard(view.file.path);
        if (current) this.onPriority(current);
      });
      star.addClass('recraft-star');
      actions = { preview, star };
      this.buttons.set(view, actions);
    }
    actions.star.setAttribute('aria-pressed', String(card.priority === 'high'));
    actions.star.setAttribute('aria-label', card.priority ? '取消重点' : '标记重点');
  }

  syncAll(): void {
    if (typeof this.app.workspace.iterateAllLeaves !== 'function') return;
    for (const [view, { preview, star }] of this.buttons) {
      if (!preview.isConnected && !star.isConnected) this.buttons.delete(view);
    }
    this.app.workspace.iterateAllLeaves(leaf => {
      if (leaf.view instanceof MarkdownView) this.syncView(leaf.view);
    });
  }

  destroy(): void {
    for (const { preview, star } of this.buttons.values()) {
      preview.remove();
      star.remove();
    }
    this.buttons.clear();
  }
}
