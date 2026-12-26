import { Plugin, TFile } from 'obsidian';
import { DEFAULT_SETTINGS, type CardRecord, type RecraftSettings } from './core';
import { readCardRecord, scanVaultCards, writeCardStatus } from './obsidian';
import { RecraftSettingTab, mergeSettings } from './settings';
import { RECRAFT_VIEW_TYPE, RecraftView } from './ui';

export default class RecraftPlugin extends Plugin {
  settings: RecraftSettings = { ...DEFAULT_SETTINGS };
  private cardMap = new Map<string, CardRecord>();

  async onload(): Promise<void> {
    await this.loadSettings();

    this.registerView(RECRAFT_VIEW_TYPE, leaf => new RecraftView(leaf, {
      getSettings: () => this.settings,
      getCards: () => this.getCards(),
    }));

    this.addRibbonIcon('layers', 'Open Recraft', () => {
      void this.activateView();
    });

    this.addCommand({
      id: 'open-workspace',
      name: 'Open review workspace',
      callback: () => {
        void this.activateView();
      },
    });

    this.addCommand({
      id: 'enroll-current-note',
      name: 'Add current note as card',
      checkCallback: checking => {
        const file = this.app.workspace.getActiveFile();
        if (!file) {
          return false;
        }
        if (!checking) {
          void writeCardStatus(this.app, file, 'active');
        }
        return true;
      },
    });

    this.addSettingTab(new RecraftSettingTab(this.app, this));

    this.app.workspace.onLayoutReady(() => {
      this.rebuildIndex();
    });

    this.registerEvent(
      this.app.metadataCache.on('changed', file => {
        this.refreshFile(file);
      }),
    );

    this.registerEvent(
      this.app.vault.on('delete', file => {
        if (file instanceof TFile && this.cardMap.delete(file.path)) {
          this.refreshOpenViews();
        }
      }),
    );

    this.registerEvent(
      this.app.vault.on('rename', (file, oldPath) => {
        if (file instanceof TFile) {
          this.cardMap.delete(oldPath);
          this.refreshFile(file);
        }
      }),
    );
  }

  getCards(): CardRecord[] {
    return Array.from(this.cardMap.values());
  }

  async loadSettings(): Promise<void> {
    const raw: unknown = await this.loadData();
    this.settings = mergeSettings(raw);
  }

  async saveSettings(): Promise<void> {
    await this.saveData(this.settings);
    this.rebuildIndex();
  }

  private rebuildIndex(): void {
    this.cardMap.clear();
    for (const card of scanVaultCards(this.app, this.settings)) {
      this.cardMap.set(card.path, card);
    }
    this.refreshOpenViews();
  }

  private refreshFile(file: TFile): void {
    const record = readCardRecord(this.app, file, this.settings);
    if (record) {
      this.cardMap.set(file.path, record);
    } else {
      this.cardMap.delete(file.path);
    }
    this.refreshOpenViews();
  }

  private refreshOpenViews(): void {
    for (const leaf of this.app.workspace.getLeavesOfType(RECRAFT_VIEW_TYPE)) {
      const view = leaf.view;
      if (view instanceof RecraftView) {
        view.renderView();
      }
    }
  }

  private async activateView(): Promise<void> {
    const existing = this.app.workspace.getLeavesOfType(RECRAFT_VIEW_TYPE)[0];
    const leaf = existing ?? this.app.workspace.getLeaf('tab');
    await leaf.setViewState({ type: RECRAFT_VIEW_TYPE, active: true });
    await this.app.workspace.revealLeaf(leaf);
  }
}
