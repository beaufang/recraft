import { ItemView, type WorkspaceLeaf } from 'obsidian';
import { render } from 'preact';
import type { CardRecord, RecraftSettings } from '../../core';
import { App } from '../App';

export const RECRAFT_VIEW_TYPE = 'recraft-workspace-view';

export interface RecraftViewHost {
  getSettings(): RecraftSettings;
  getCards(): readonly CardRecord[];
}

export class RecraftView extends ItemView {
  private mountEl: HTMLElement | null = null;

  constructor(leaf: WorkspaceLeaf, private readonly host: RecraftViewHost) {
    super(leaf);
  }

  getViewType(): string {
    return RECRAFT_VIEW_TYPE;
  }

  getDisplayText(): string {
    return 'Recraft';
  }

  getIcon(): string {
    return 'layers';
  }

  async onOpen(): Promise<void> {
    this.contentEl.empty();
    this.mountEl = this.contentEl.createDiv({ cls: 'recraft-view-mount' });
    this.renderView();
    await Promise.resolve();
  }

  async onClose(): Promise<void> {
    if (this.mountEl) {
      render(null, this.mountEl);
      this.mountEl = null;
    }
    this.contentEl.empty();
    await Promise.resolve();
  }

  renderView(): void {
    if (!this.mountEl) {
      return;
    }
    render(
      <App
        app={this.app}
        cards={this.host.getCards()}
        settings={this.host.getSettings()}
        now={new Date()}
      />,
      this.mountEl,
    );
  }
}
