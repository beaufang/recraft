import { Notice, Plugin, TFile, type WorkspaceLeaf } from 'obsidian';
import {
  applyReview, DEFAULT_SETTINGS, type CardRecord, type CardStatus, type RecraftSettings,
  type ReschedulePlan, type ReviewOutcome,
} from './core';
import {
  CardConflictError, commitCardReview, copyAiCardSpecToClipboard, isExcludedVaultPath,
  readCardRecord, RecraftLeafManager, resolveCardContextLinks, ReviewLogStore, scanVaultCards,
  writeCardDueDate, writeCardStatus,
} from './obsidian';
import { RecraftSettingTab, mergeSettings } from './settings';
import {
  CreateCardModal, RECRAFT_VIEW_TYPE, RecraftView, type NavigationRequest, type RecraftViewHost,
  type SubmitReviewInput, type WorkspaceTab,
} from './ui';

export default class RecraftPlugin extends Plugin {
  settings: RecraftSettings = { ...DEFAULT_SETTINGS };
  private readonly cardMap = new Map<string, CardRecord>();
  private contentRevision = 0;
  private readonly logStore = new ReviewLogStore(this.app, this.manifest.id);
  private readonly leafManager = new RecraftLeafManager(this.app);

  async onload(): Promise<void> {
    this.settings = mergeSettings(await this.loadData());
    this.registerView(RECRAFT_VIEW_TYPE, leaf => new RecraftView(leaf, this.createHost(leaf)));
    this.addRibbonIcon('layers', 'Open review workspace', () => void this.activateView());
    this.registerCommands();
    this.addSettingTab(new RecraftSettingTab(this.app, this));
    this.app.workspace.onLayoutReady(() => this.rebuildIndex());
    this.registerEvent(this.app.metadataCache.on('changed', file => {
      this.contentRevision++;
      this.refreshFile(file);
    }));
    this.registerEvent(this.app.vault.on('modify', file => {
      if (this.cardMap.has(file.path)) {
        this.contentRevision++;
        this.refreshOpenViews();
      }
    }));
    this.registerEvent(this.app.vault.on('delete', file => {
      if (this.cardMap.delete(file.path)) this.refreshOpenViews();
    }));
    this.registerEvent(this.app.vault.on('rename', (file, oldPath) => {
      if (file instanceof TFile) {
        this.cardMap.delete(oldPath);
        this.refreshFile(file);
      }
    }));
  }

  onunload(): void {
    this.leafManager.reset();
  }

  private registerCommands(): void {
    const navigate = (id: string, name: string, tab?: WorkspaceTab, panel?: NavigationRequest['panel']) =>
      this.addCommand({ id, name, callback: () => void this.activateView(tab, panel) });
    navigate('open-workspace', 'Open review workspace');
    navigate('smooth-reschedule', 'Preview smooth rescheduling', 'hub', 'reschedule');
    navigate('create-saved-scope', 'Create saved review scope', 'hub', 'scope');
    navigate('start-review', 'Start global review', 'review');
    navigate('review-drafts', 'Review draft cards', 'drafts');
    navigate('open-rewrite-queue', 'Open revision queue', 'rewrite');
    this.addCommand({ id: 'create-card', name: 'Create flashcard', callback: () => this.createCard() });
    this.addCommand({
      id: 'create-card-from-selection', name: 'Create flashcard from selection',
      editorCheckCallback: (checking, editor, view) => {
        const text = editor.getSelection();
        if (!text.trim()) return false;
        if (!checking) this.createCard(text, view.file);
        return true;
      },
    });
    this.registerEvent(this.app.workspace.on('editor-menu', (menu, editor, view) => {
      const text = editor.getSelection();
      if (text.trim()) menu.addItem(item => item.setTitle('Create flashcard from selection')
        .setIcon('layers').onClick(() => this.createCard(text, view.file)));
    }));
    this.addCommand({
      id: 'enroll-current-note', name: 'Add current note as card',
      checkCallback: checking => {
        const file = this.app.workspace.getActiveFile();
        if (!file) return false;
        if (!checking) {
          void this.updateCardStatus(file.path, 'active').then(ok => {
            if (ok) new Notice('已将「' + file.basename + '」加入复习。');
          });
        }
        return true;
      },
    });
    this.addCommand({ id: 'copy-ai-spec', name: 'Copy AI card specification', callback: () => void this.copyAiSpec() });
    this.addCommand({ id: 'toggle-vacation-mode', name: 'Toggle vacation mode', callback: () => {
      const vacationMode = !this.settings.vacationMode;
      void this.updateSettings({ vacationMode, vacationStartedAt: vacationMode ? new Date().toISOString() : null });
    } });
  }

  private createHost(leaf: WorkspaceLeaf): RecraftViewHost {
    return {
      getSettings: () => this.settings,
      updateSettings: patch => this.updateSettings(patch),
      getCards: () => [...this.cardMap.values()],
      getContentRevision: () => this.contentRevision,
      getViewLeaf: () => leaf,
      readCardMarkdown: async path => {
        const file = this.fileFor(path);
        if (!file) return null;
        try {
          return await this.app.vault.read(file);
        } catch {
          return null;
        }
      },
      resolveContextLinks: path => {
        const file = this.fileFor(path);
        return file ? resolveCardContextLinks(this.app, file, this.settings) : [];
      },
      submitReview: input => this.submitReview(input),
      updateCardStatus: (path, status, note) => this.updateCardStatus(path, status, note),
      applySmoothReschedule: plan => this.applySmoothReschedule(plan),
      openCardForEdit: path => this.openNote(path, leaf, true),
      openContextNote: path => this.openNote(path, leaf, false),
      openCreateCardModal: () => this.createCard(),
      copyAiSpec: () => this.copyAiSpec(),
    };
  }

  private fileFor(path: string): TFile | null {
    if (isExcludedVaultPath(path, this.settings.excludedFolders)) return null;
    return this.app.vault.getFileByPath(path);
  }

  private async openNote(path: string, leaf: WorkspaceLeaf, edit: boolean): Promise<void> {
    const file = this.fileFor(path);
    if (!file) {
      new Notice('笔记已移除或位于排除目录。');
      return;
    }
    try {
      if (edit) await this.leafManager.openCardForEdit(file, leaf);
      else await this.leafManager.openContextNote(file, leaf);
    } catch {
      new Notice('暂时无法打开笔记。');
    }
  }

  private createCard(initialSelection?: string, sourceFile?: TFile | null): void {
    if (sourceFile && !this.fileFor(sourceFile.path)) {
      new Notice('来源位于排除目录，未提取内容。');
      return;
    }
    new CreateCardModal(this.app, { settings: this.settings, initialSelection, sourceFile,
      onCreated: file => this.refreshFile(file) }).open();
  }

  private async copyAiSpec(): Promise<void> {
    const copied = await copyAiCardSpecToClipboard();
    new Notice(copied ? '已复制 AI 制卡规范。' : '无法复制，请检查剪贴板权限。');
  }

  private async submitReview(input: SubmitReviewInput): Promise<ReviewOutcome | null> {
    const { cardPath, previous, effectiveRetention, grade, durationMs } = input;
    const file = this.fileFor(cardPath);
    const card = this.cardMap.get(cardPath);
    if (!file || !card) {
      new Notice('复习状态已变化，请核对后重新评分。');
      if (file) this.refreshFile(file);
      return null;
    }
    const now = new Date();
    try {
      const { outcome, current } = await commitCardReview(this.app, file, previous, disk => {
        const state = disk.fsrs && { ...disk.fsrs, learningStep: previous?.learningStep };
        return applyReview(state, cardPath, grade, now, {
          ...this.settings, desiredRetention: disk.retentionOverride ?? effectiveRetention,
        });
      });
      this.cardMap.set(cardPath, { ...card, ...current, fsrs: outcome.nextState });
      this.refreshOpenViews();
      const logged = await this.logStore.append({
        ts: now.toISOString(), cardPath, rating: grade, state: current.fsrs?.state ?? 'new',
        elapsedDays: outcome.elapsedDays, scheduledDays: outcome.scheduledDays, durationMs,
      });
      if (!logged) new Notice('评分已保存，本次未能追加复习日志。');
      return outcome;
    } catch (error) {
      if (error instanceof CardConflictError) {
        new Notice('复习状态已变化，请核对后重新评分。');
        this.refreshFile(file);
      } else {
        new Notice('未能保存评分，请检查卡片状态后重试。');
      }
      return null;
    }
  }

  private async updateCardStatus(path: string, status: CardStatus, note?: string): Promise<boolean> {
    const file = this.fileFor(path);
    if (!file) {
      new Notice('这篇笔记已移除、位于排除目录或并非 Markdown 文件，未更改状态。');
      return false;
    }
    try {
      await writeCardStatus(this.app, file, status, note);
      const card = this.cardMap.get(path) ?? readCardRecord(this.app, file, this.settings)
        ?? { path, title: file.basename, fsrs: null, tags: [], links: [], note: undefined };
      this.cardMap.set(path, { ...card, status,
        note: status === 'active' ? undefined : note?.trim() || card.note });
      this.refreshOpenViews();
      return true;
    } catch {
      new Notice('未能更新卡片状态，请重试。');
      return false;
    }
  }

  private async applySmoothReschedule(plan: ReschedulePlan): Promise<number> {
    let applied = 0;
    for (const move of plan.moves) {
      const file = this.fileFor(move.cardPath);
      const card = this.cardMap.get(move.cardPath);
      if (!file || card?.status !== 'active' || card.fsrs?.due !== move.previousDue) continue;
      try {
        await writeCardDueDate(this.app, file, move.nextDue, move.previousDue);
        this.cardMap.set(file.path, { ...card, fsrs: { ...card.fsrs, due: move.nextDue } });
        applied++;
      } catch {
        // A synced change or an unavailable note should not block unrelated moves.
      }
    }
    this.refreshOpenViews();
    new Notice('已调整 ' + applied + ' / ' + plan.moves.length + ' 张。已变更或无法写入的卡片会跳过。');
    return applied;
  }

  private async updateSettings(patch: Partial<RecraftSettings>): Promise<boolean> {
    const previous = this.settings;
    this.settings = mergeSettings({ ...previous, ...patch });
    try {
      await this.saveSettings();
      return true;
    } catch {
      this.settings = previous;
      this.refreshOpenViews();
      new Notice('设置未保存，请重试。');
      return false;
    }
  }

  async saveSettings(): Promise<void> {
    await this.saveData(this.settings);
    this.rebuildIndex();
  }

  private rebuildIndex(): void {
    this.cardMap.clear();
    for (const card of scanVaultCards(this.app, this.settings)) this.cardMap.set(card.path, card);
    this.refreshOpenViews();
  }

  private refreshFile(file: TFile): void {
    const record = readCardRecord(this.app, file, this.settings);
    if (record) this.cardMap.set(file.path, record);
    else this.cardMap.delete(file.path);
    this.refreshOpenViews();
  }

  private refreshOpenViews(): void {
    for (const leaf of this.app.workspace.getLeavesOfType(RECRAFT_VIEW_TYPE)) {
      if (leaf.view instanceof RecraftView) leaf.view.renderView();
    }
  }

  private async activateView(tab?: WorkspaceTab, panel?: NavigationRequest['panel']): Promise<void> {
    const existing = this.app.workspace.getLeavesOfType(RECRAFT_VIEW_TYPE)[0];
    const leaf = existing ?? this.app.workspace.getLeaf('tab');
    if (!existing) await leaf.setViewState({ type: RECRAFT_VIEW_TYPE, active: true });
    await this.app.workspace.revealLeaf(leaf);
    if (tab && leaf.view instanceof RecraftView) leaf.view.navigateTo(tab, panel);
  }
}
