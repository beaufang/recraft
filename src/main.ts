import { runOptimizer } from './obsidian/optimizer';
import { Platform, MarkdownView, Notice, Plugin, TFile, type WorkspaceLeaf } from 'obsidian';
import {
  applyReview, DEFAULT_SETTINGS, findIdConflicts, isCardOverdue, matchesAdHocScope, planTopicCardAssignment, projectKey,
  resolveCardPolicy, type CardRecord, type CardStatus, type IdConflict, type RecraftSettings, type ReschedulePlan,
  type ReviewOutcome, type ScopeRule, type TopicCardSeed, type UnregisteredCard,
} from './core';
import {
  buildCardRecordFromFrontmatter, CardConflictError, commitCardReview, copyAiCardSpecToClipboard, createTemplateCard,
  createTemplateCardForTopic, type CardSpecMode, moveCardToFolder, NotePreviewActions,
  projectForNote, extractLinkSubpath, isExcludedVaultPath, readLatestCardFrontmatter, readLatestCardStatus, resolveInternalLink,
  restoreCardSchedulingState, type ExpectedCardStatus, newCardId, RecraftLeafManager, readSourceExcerpt, resolveCardContextLinks,
  scanCardFile, scanVaultCards, writeCardDueDate, writeCardId, writeCardPriority, writeCardStatus, writeTopicAssignment,
} from './obsidian';
import { RecraftSettingTab, mergeSettings } from './settings';
import {
  RECRAFT_VIEW_TYPE, RecraftView, type AddCardsToTopicOptions, type AddCardsToTopicResult, type NavigationRequest,
  type RecraftViewHost, type SubmitReviewInput, type UndoReviewInput, type WorkspaceTab,
} from './ui';

export default class RecraftPlugin extends Plugin {
  settings: RecraftSettings = { ...DEFAULT_SETTINGS };
  private readonly cardMap = new Map<string, CardRecord>();
  private readonly unregistered = new Map<string, UnregisteredCard>();
  private idConflicts: readonly IdConflict[] = [];
  private readonly fileRevisions = new Map<string, number>();
  private contentRevision = 0;
  private contextRevision = 0;
  private refreshQueued = false;
  private pendingSettings = Promise.resolve(true);
  private readonly leafManager = new RecraftLeafManager(this.app);
  private readonly previewActions = new NotePreviewActions(
    this.app,
    path => this.cardMap.get(path),
    card => void this.toggleCardPriority(card),
    (file, leaf) => void this.previewCard(file, leaf),
  );

  async onload(): Promise<void> {
    this.settings = mergeSettings(await this.loadData());
    this.syncBodyClasses();
    this.registerView(RECRAFT_VIEW_TYPE, leaf => new RecraftView(leaf, this.createHost(leaf)));
    this.addRibbonIcon('layers', 'Open review workspace', () => void this.activateView());
    this.registerCommands();
    this.addSettingTab(new RecraftSettingTab(this.app, this));
    this.app.workspace.onLayoutReady(() => {
      this.syncBodyClasses();
      this.rebuildIndex();
      this.previewActions.syncAll();
      if (this.settings.openOnStartup) void this.activateView();
    });
    this.registerEvent(this.app.workspace.on('window-open', (_win, win) => {
      win.document?.body?.classList.toggle('recraft-hide-log-property', this.settings.hideLogProperty);
    }));
    this.registerEvent(this.app.workspace.on('active-leaf-change', leaf => {
      if (leaf?.view instanceof MarkdownView) this.previewActions.syncView(leaf.view);
    }));
    this.registerEvent(this.app.workspace.on('file-open', () => this.previewActions.syncAll()));
    this.registerEvent(this.app.workspace.on('layout-change', () => this.previewActions.syncAll()));
    this.registerEvent(this.app.metadataCache.on('changed', file => {
      this.bumpFileRevision(file.path);
      this.refreshFile(file, true);
    }));
    this.registerEvent(this.app.metadataCache.on('resolve', file => {
      this.contextRevision++;
      if (this.cardMap.has(file.path)) this.refreshFile(file);
      else this.refreshOpenViews();
    }));
    this.registerEvent(this.app.vault.on('modify', file => {
      this.bumpFileRevision(file.path);
      if (this.cardMap.has(file.path)) {
        this.contentRevision++;
        this.refreshOpenViews();
      }
    }));
    this.registerEvent(this.app.vault.on('delete', file => {
      this.fileRevisions.delete(file.path);
      this.forget(file.path);
      this.contextRevision++;
      this.refreshOpenViews();
    }));
    this.registerEvent(this.app.vault.on('rename', (file, oldPath) => {
      this.contextRevision++;
      this.fileRevisions.delete(oldPath);
      this.forget(oldPath);
      if (file instanceof TFile) {
        this.bumpFileRevision(file.path);
        this.refreshFile(file);
      } else this.refreshOpenViews();
    }));
  }

  onunload(): void {
    this.syncBodyClasses(false);
    this.previewActions.destroy();
    this.leafManager.reset();
  }

  private syncBodyClasses(hide = this.settings.hideLogProperty): void {
    const docs = new Set<Document>();
    const rootDoc = this.app.workspace.containerEl?.ownerDocument;
    if (rootDoc) docs.add(rootDoc);
    if (typeof this.app.workspace.iterateAllLeaves === 'function') {
      this.app.workspace.iterateAllLeaves(leaf => {
        const doc = leaf.view?.containerEl?.ownerDocument;
        if (doc) docs.add(doc);
      });
    }
    for (const doc of docs) {
      doc.body?.classList.toggle('recraft-hide-log-property', hide);
    }
  }

  private registerCommands(): void {
    const navigate = (id: string, name: string, tab?: WorkspaceTab, panel?: NavigationRequest['panel']) =>
      this.addCommand({ id, name, callback: () => void this.activateView(tab, panel) });
    navigate('open-workspace', 'Open review workspace');
    navigate('smooth-reschedule', 'Preview smooth rescheduling', 'hub', 'reschedule');
    navigate('create-saved-scope', 'Create saved review scope', 'hub', 'scope');
    navigate('learning-insights', 'Open learning insights', 'insights');
    navigate('browse-cards', 'Browse cards without scheduling', 'browse');
    navigate('start-review', 'Start global review', 'review');
    navigate('review-drafts', 'Review draft cards', 'drafts');
    navigate('open-rewrite-queue', 'Open revision queue', 'rewrite');
    const actions = [
      ['create', 'Create flashcard for this project', '为此项目新建闪卡', 'plus'],
      ['browse', 'Browse cards for this project', '浏览此项目闪卡', 'book-open'],
      ['review', 'Review cards for this project', '复习此项目闪卡', 'layers'],
      ['current', 'Set current note as default flashcard project', '设为默认制卡项目', 'folder-check'],
    ] as const;
    for (const [action, name] of actions) {
      this.addCommand({ id: 'project-' + action, name, checkCallback: checking => {
        const file = this.app.workspace.getActiveViewOfType(MarkdownView)?.file;
        if (!file || isExcludedVaultPath(file.path, this.settings.excludedFolders)) return false;
        if (!checking) this.projectAction(file, action);
        return true;
      } });
    }
    this.registerEvent(this.app.workspace.on('file-menu', (menu, file) => {
      if (!(file instanceof TFile) || file.extension !== 'md' || isExcludedVaultPath(file.path, this.settings.excludedFolders)) return;
      if (this.cardMap.has(file.path)) {
        menu.addItem(item => item.setTitle('预览闪卡').setIcon('layers')
          .setSection('recraft').onClick(() => void this.previewCard(file, this.leafForFile(file))));
      }
      for (const [action, , title, icon] of actions) menu.addItem(item => item.setTitle(title).setIcon(icon)
        .setSection('recraft').onClick(() => this.projectAction(file, action)));
    }));
    this.addCommand({
      id: 'preview-current-card', name: 'Preview current flashcard',
      checkCallback: checking => {
        const view = this.app.workspace.getActiveViewOfType(MarkdownView);
        const file = view?.file;
        if (!file || !this.cardMap.has(file.path)) return false;
        if (!checking) void this.previewCard(file, view.leaf);
        return true;
      },
    });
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
      if (text.trim()) menu.addItem(item => item.setTitle('从选中文字新建闪卡')
        .setIcon('layers').onClick(() => this.createCard(text, view.file)));
      const file = view.file;
      if (file && this.cardMap.has(file.path)) {
        const leaf = view instanceof MarkdownView ? view.leaf : this.leafForFile(file);
        menu.addItem(item => item.setTitle('预览闪卡').setIcon('layers')
          .setSection('recraft').onClick(() => void this.previewCard(file, leaf)));
      }
    }));
    this.addCommand({
      id: 'enroll-current-note', name: 'Add current note as card',
      checkCallback: checking => {
        const view = this.app.workspace.getActiveViewOfType(MarkdownView);
        const file = view?.file ?? null;
        if (!file || isExcludedVaultPath(file.path, this.settings.excludedFolders)) return false;
        if (!checking) {
          const current = readLatestCardFrontmatter(this.app, file);
          if (current?.status === 'rewrite' || this.cardMap.get(file.path)?.status === 'rewrite') {
            new Notice('该卡片处于待改状态，请在待改队列中完成修订恢复。');
            return true;
          }
          // A note that only calls itself a card gets its identity from this action.
          void this.updateCardStatus(file.path, 'active', undefined, {
            status: readLatestCardStatus(this.app, file), note: current?.note ?? '',
          }).then(ok => {
            if (ok) new Notice('已将「' + file.basename + '」加入复习。');
          });
        }
        return true;
      },
    });
    this.addCommand({ id: 'copy-ai-spec', name: 'Copy AI flashcard prompt', callback: () => this.copyAiSpec() });
    this.addCommand({ id: 'copy-card-format', name: 'Copy Markdown flashcard format', callback: () => this.copyAiSpec('format') });
    this.addCommand({ id: 'toggle-vacation-mode', name: 'Toggle vacation mode', callback: () => {
      const vacationMode = !this.settings.vacationMode;
      void this.updateSettings({ vacationMode, vacationStartedAt: vacationMode ? new Date().toISOString() : null });
    } });
  }

  private projectAction(file: TFile, action: 'create' | 'browse' | 'review' | 'current') {
    if (!this.fileFor(file.path)) return;
    const project = projectForNote(this.app, file);
    const link = '[[' + project + ']]';
    if (action === 'create') this.createCard('', undefined, link);
    else if (action === 'current') {
      void this.updateSettings({ currentProject: link }).then(ok => {
        if (ok) new Notice('已设为默认制卡项目「' + project + '」。');
      });
    } else void this.activateView(action, undefined, project);
  }

  private createHost(leaf: WorkspaceLeaf): RecraftViewHost {
    return {
      train: Platform.isMobile ? undefined : runOptimizer,
      getSettings: () => this.settings,
      updateSettings: patch => this.updateSettings(patch),
      getCards: () => [...this.cardMap.values()],
      getContentRevision: () => this.contentRevision,
      getCardRevision: path => this.fileRevisions.get(path) ?? 0,
      getContextRevision: () => this.contextRevision,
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
      readSourceExcerpt: path => readSourceExcerpt(this.app, path, this.settings),
      resolveContextLinks: path => {
        const file = this.fileFor(path);
        return file ? resolveCardContextLinks(this.app, file, this.settings) : [];
      },
      submitReview: input => this.submitReview(input),
      undoReview: input => this.undoReview(input),
      toggleCardPriority: card => this.toggleCardPriority(card),
      updateCardStatus: (path, status, note, expected) => this.updateCardStatus(path, status, note, expected),
      applySmoothReschedule: plan => this.applySmoothReschedule(plan),
      openCardForEdit: path => this.openNote(path, leaf, 'edit'),
      openInternalLink: async (href, sourcePath) => {
        const dest = resolveInternalLink(this.app, href, sourcePath, this.settings.excludedFolders);
        if (dest === undefined) new Notice('目标笔记位于排除目录，已阻止打开。');
        else if (!dest) new Notice('未找到目标笔记。');
        else await this.openNote(dest, leaf, 'context', extractLinkSubpath(href));
      },
      openContextNote: path => this.openNote(path, leaf, 'context'),
      openOriginal: path => this.openNote(path, leaf, 'original'),
      createCard: project => this.createCard('', undefined, project),
      createCardForTopic: seed => this.createCardForTopic(seed),
      addCardsToTopic: (paths, rule, options) => this.addCardsToTopic(paths, rule, options),
      copyAiSpec: mode => this.copyAiSpec(mode),
      getUnregisteredCards: () => [...this.unregistered.values()].sort((a, b) => a.path.localeCompare(b.path)),
      getIdConflicts: () => this.idConflicts,
      registerCards: paths => this.registerCards(paths),
      renewCardId: path => this.renewCardId(path),
    };
  }

  private fileFor(path: string): TFile | null {
    if (isExcludedVaultPath(path, this.settings.excludedFolders)) return null;
    return this.app.vault.getFileByPath(path);
  }

  private async openNote(
    target: string | TFile, leaf: WorkspaceLeaf, action: 'edit' | 'context' | 'original', subpath?: string,
  ): Promise<void> {
    const file = typeof target === 'string' ? this.fileFor(target) : target;
    if (!file) {
      new Notice('笔记已移除或位于排除目录。');
      return;
    }
    try {
      if (action === 'edit') await this.leafManager.openCardForEdit(file, leaf);
      else if (action === 'original') await this.leafManager.openOriginal(file, leaf);
      else await this.leafManager.openContextNote(file, leaf, subpath);
    } catch {
      new Notice('暂时无法打开笔记。');
    }
  }

  private createCard(initialSelection?: string, sourceFile?: TFile | null, project?: string): void {
    if (sourceFile && !this.fileFor(sourceFile.path)) {
      new Notice('来源位于排除目录，未提取内容。');
      return;
    }
    this.runCardCreation(() => createTemplateCard(this.app, this.settings, initialSelection, sourceFile, project));
  }

  private createCardForTopic(seed: TopicCardSeed): void {
    this.runCardCreation(() => createTemplateCardForTopic(this.app, this.settings, seed));
  }

  private creating = false;

  private runCardCreation(create: () => Promise<TFile>): void {
    if (this.creating) return;
    this.creating = true;
    void this.openCreatedCard(create).finally(() => { this.creating = false; });
  }

  private async openCreatedCard(create: () => Promise<TFile>): Promise<void> {
    let created: TFile | undefined;
    try {
      const settings = this.settings;
      created = await create();
      const leaf = this.app.workspace.getLeaf('tab');
      await leaf.openFile(created, { active: true, state: { mode: 'source' } });
      if (!(leaf.view instanceof MarkdownView) || leaf.view.file !== created) return;
      const editor = leaf.view.editor;
      const line = editor.getValue().split('\n').indexOf('## ' + settings.headingAliases.question[0]);
      if (line >= 0) editor.setCursor({ line: line + 1, ch: 0 });
      editor.focus();
    } catch (error) {
      new Notice(created ? '卡片已创建，请手动打开 ' + created.path
        : '未能创建卡片。' + (error instanceof Error ? error.message : String(error)));
    }
  }

  private async addCardsToTopic(
    paths: readonly string[], rule: ScopeRule, options?: AddCardsToTopicOptions,
  ): Promise<AddCardsToTopicResult> {
    const projectValues = new Map<string, string>();
    for (const item of this.cardMap.values()) {
      for (const value of item.projectValues ?? item.projects ?? []) {
        const key = projectKey(value);
        if (!projectValues.has(key) || value.startsWith('[[')) projectValues.set(key, value);
      }
    }
    if (options?.projectValue) projectValues.set(projectKey(options.projectValue), options.projectValue);
    const formatProject = (name: string) => projectValues.get(projectKey(name)) ?? name;

    let added = 0;
    let moved = 0;
    let skipped = 0;
    let failed = 0;
    for (const path of paths) {
      const file = this.fileFor(path);
      const card = this.cardMap.get(path);
      if (!file || !card) {
        failed++;
        continue;
      }
      const plan = planTopicCardAssignment(card, rule, formatProject);
      if (plan.alreadyMatches) {
        skipped++;
        continue;
      }
      if (plan.targetFolder && !options?.allowMove) {
        skipped++;
        continue;
      }
      try {
        const needsFrontmatter = plan.projects.length > 0 || plan.tags.length > 0
          || plan.links.length > 0 || Object.keys(plan.properties).length > 0;
        if (needsFrontmatter) {
          await writeTopicAssignment(this.app, file, plan, this.settings.projectField);
        }
        if (plan.targetFolder && options?.allowMove) {
          const previousPath = file.path;
          const nextPath = await moveCardToFolder(this.app, file, plan.targetFolder, this.settings.excludedFolders);
          if (nextPath !== previousPath) moved++;
        }
        added++;
      } catch {
        failed++;
      }
    }
    if (added > 0 && moved > 0) new Notice(`已将 ${added} 张卡片加入主题（其中 ${moved} 张已移入目标目录）。`);
    else if (added > 0) new Notice(`已将 ${added} 张卡片加入主题。`);
    else if (failed > 0) new Notice('未能添加卡片，请检查目标目录或笔记权限。');
    else new Notice('所选卡片已在该主题中，无需更改。');
    this.refreshOpenViews();
    return { added, moved, skipped, failed };
  }

  private leafForFile(file: TFile): WorkspaceLeaf | null {
    const active = this.app.workspace.getActiveViewOfType(MarkdownView);
    if (active?.file === file) return active.leaf;
    let found: WorkspaceLeaf | null = null;
    if (typeof this.app.workspace.iterateAllLeaves === 'function') {
      this.app.workspace.iterateAllLeaves(leaf => {
        if (!found && leaf.view instanceof MarkdownView && leaf.view.file === file) found = leaf;
      });
    }
    return found;
  }

  private async previewCard(file: TFile, sourceLeaf: WorkspaceLeaf | null): Promise<void> {
    if (!this.cardMap.has(file.path)) {
      new Notice('该笔记不是已登记的闪卡，无法预览。');
      return;
    }
    const leaf = this.leafManager.openPreviewLeaf(sourceLeaf, RECRAFT_VIEW_TYPE);
    if (!(leaf.view instanceof RecraftView)) {
      await leaf.setViewState({ type: RECRAFT_VIEW_TYPE, active: true });
    }
    await this.app.workspace.revealLeaf(leaf);
    if (leaf.view instanceof RecraftView) {
      leaf.view.navigateTo('browse', undefined, undefined, file.path);
    }
  }

  async copyAiSpec(mode: CardSpecMode = 'prompt'): Promise<void> {
    await this.pendingSettings;
    const settings = this.settings;
    const copied = await copyAiCardSpecToClipboard(settings, mode);
    const label = mode === 'prompt' ? 'AI 制卡提示词' : 'Markdown 格式规范';
    const included = settings.copyCurrentProject && settings.currentProject ? '，已包含默认制卡项目' : '';
    new Notice(copied ? '已复制 ' + label + included + '。' : '无法复制，请检查剪贴板权限。');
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
      const { outcome, current, rawLog } = await commitCardReview(this.app, file, previous, disk => {
        if (disk.id !== card.id) throw new CardConflictError();
        return applyReview(disk.fsrs, card.id, grade, now, {
          ...this.settings, desiredRetention: disk.retentionOverride ?? effectiveRetention,
        });
      }, durationMs);
      this.cardMap.set(cardPath, { ...card, ...current, fsrs: outcome.nextState, rawLog });
      this.refreshOpenViews();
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

  private async undoReview(input: UndoReviewInput): Promise<boolean> {
    const { cardPath, cardId, previous, expected } = input;
    const file = this.fileFor(cardPath);
    const card = this.cardMap.get(cardPath);
    if (!file || !card || card.id !== cardId) {
      new Notice('卡片已变更，无法撤销刚才的评分。');
      return false;
    }
    try {
      const rawLog = await restoreCardSchedulingState(this.app, file, previous, expected);
      this.cardMap.set(cardPath, { ...card, fsrs: previous, rawLog });
      this.refreshOpenViews();
      return true;
    } catch (error) {
      if (error instanceof CardConflictError) {
        new Notice('该卡片已在别处更新，无法撤销。');
        this.refreshFile(file);
      } else {
        new Notice('未能撤销评分，请重试。');
      }
      return false;
    }
  }

  private async toggleCardPriority(card: CardRecord): Promise<void> {
    const file = this.fileFor(card.path);
    if (!file) {
      new Notice('笔记已移除或位于排除目录，未更改重点标记。');
      return;
    }
    try {
      await writeCardPriority(this.app, file, card);
      const current = this.cardMap.get(file.path);
      if (current?.id === card.id) {
        this.cardMap.set(file.path, { ...current, priority: card.priority ? undefined : 'high' });
        this.refreshOpenViews();
      }
    } catch (error) {
      if (error instanceof CardConflictError) {
        this.refreshFile(file);
        new Notice('卡片或重点标记已在别处更新，已刷新。');
      } else new Notice('未能更新重点标记，请重试。');
    }
  }

  private async updateCardStatus(
    path: string, status: CardStatus, note?: string, expected?: ExpectedCardStatus,
  ): Promise<boolean> {
    const file = this.fileFor(path);
    if (!file) {
      new Notice('这篇笔记已移除、位于排除目录或并非 Markdown 文件，未更改状态。');
      return false;
    }
    try {
      // Only a note the index does not know as a card needs an identity; the write itself re-checks the disk.
      if (!expected?.id && !this.cardMap.get(path)) await writeCardId(this.app, file, newCardId());
      const written = await writeCardStatus(this.app, file, status, note, expected);
      const card = this.cardMap.get(path)
        ?? (written && { path, title: file.basename, tags: [], links: [], ...written });
      if (card) {
        this.cardMap.set(path, { ...card, status, note: written?.note });
        this.unregistered.delete(path);
        this.rebuildConflicts();
      }
      this.refreshOpenViews();
      return true;
    } catch (error) {
      if (error instanceof CardConflictError) {
        this.refreshFile(file);
        new Notice('卡片状态或批注已在别处更新，已刷新。');
      } else new Notice('未能更新卡片状态，请重试。');
      return false;
    }
  }

  /** Gives every listed note an identity. The user asks for this from the hub; it never happens on sight. */
  private async registerCards(paths: readonly string[]): Promise<number> {
    let registered = 0;
    for (const path of paths) {
      const file = this.fileFor(path);
      if (!file) continue;
      try {
        if (await writeCardId(this.app, file, newCardId())) registered++;
      } catch {
        // A note that cannot be written now must not stop the others.
      }
    }
    new Notice(registered ? `已为 ${registered} 篇笔记登记 ID。` : '未能登记 ID，请检查这些笔记是否可写。');
    return registered;
  }

  /** Splits a card that shares its identity with another file into a card of its own. */
  private async renewCardId(path: string): Promise<boolean> {
    const file = this.fileFor(path);
    if (!file) {
      new Notice('这篇笔记已移除或位于排除目录，未更改 ID。');
      return false;
    }
    try {
      const id = newCardId();
      await writeCardId(this.app, file, id, true);
      const current = this.cardMap.get(file.path);
      if (current) {
        this.cardMap.set(file.path, { ...current, id, rawLog: undefined });
        this.rebuildConflicts();
        this.refreshOpenViews();
      }
      new Notice('已为「' + file.basename + '」生成新的 ID，它现在是一张独立的卡片。');
      return true;
    } catch {
      new Notice('未能更新 ID，请重试。');
      return false;
    }
  }

  private async applySmoothReschedule(plan: ReschedulePlan): Promise<number> {
    if (this.settings.vacationMode) {
      new Notice('假期中，已暂停调整到期日。');
      return 0;
    }
    const scope = plan.scope ?? { kind: 'all' };
    let applied = 0;
    for (const move of plan.moves) {
      const file = this.fileFor(move.cardPath);
      const card = this.cardMap.get(move.cardPath);
      if (!file || card?.status !== 'active' || card.fsrsError || card.fsrs?.due !== move.previousDue
        || !isCardOverdue(card.fsrs, new Date(), this.settings.dayRolloverHour)
        || !matchesAdHocScope(card, scope, this.settings.savedScopes)
        || resolveCardPolicy(card, this.settings, { activeScope: scope }).isPausedByScope) continue;
      try {
        const pathBeforeRead = file.path;
        const revBeforeRead = this.fileRevisions.get(pathBeforeRead) ?? 0;
        const mtimeBeforeRead = file.stat?.mtime;
        const bodyMarkdown = await this.app.vault.read(file);
        const updated: { record: CardRecord | null } = { record: null };
        await writeCardDueDate(this.app, file, move.nextDue, move.previousDue, (current, fm) => {
          if (this.settings.vacationMode || current.status !== 'active' || current.fsrsError) {
            return false;
          }
          if (file.path !== pathBeforeRead
            || (this.fileRevisions.get(pathBeforeRead) ?? 0) !== revBeforeRead
            || file.stat?.mtime !== mtimeBeforeRead) {
            return false;
          }
          const candidate = buildCardRecordFromFrontmatter(this.app, file, fm, this.settings, bodyMarkdown);
          if (!candidate || candidate.status !== 'active' || candidate.fsrsError || !candidate.fsrs) {
            return false;
          }
          const eligible = isCardOverdue(candidate.fsrs, new Date(), this.settings.dayRolloverHour)
            && matchesAdHocScope(candidate, scope, this.settings.savedScopes)
            && !resolveCardPolicy(candidate, this.settings, { activeScope: scope }).isPausedByScope;
          if (eligible) {
            updated.record = { ...candidate, fsrs: { ...candidate.fsrs, due: move.nextDue } };
          }
          return eligible;
        });
        if (updated.record && !isExcludedVaultPath(file.path, this.settings.excludedFolders)
          && this.cardMap.has(file.path)) {
          this.cardMap.set(
            file.path,
            updated.record.path === file.path
              ? updated.record
              : { ...updated.record, path: file.path, title: file.basename },
          );
        }
        applied++;
      } catch {
        // A synced change or an unavailable note should not block unrelated moves.
      }
    }
    this.refreshOpenViews();
    new Notice('已调整 ' + applied + ' / ' + plan.moves.length + ' 张。已变更或无法写入的卡片会跳过。');
    return applied;
  }

  updateSettings(patch: Partial<RecraftSettings>): Promise<boolean> {
    this.pendingSettings = this.pendingSettings.then(async () => {
      const previous = this.settings.excludedFolders;
      const next = mergeSettings({ ...this.settings, ...patch });
      try {
        await this.saveData(next);
      } catch {
        this.refreshOpenViews();
        new Notice('设置未保存，请重试。');
        return false;
      }
      const projectChanged = this.settings.projectField !== next.projectField;
      this.settings = next;
      this.syncBodyClasses();
      if (projectChanged || previous.length !== next.excludedFolders.length
        || previous.some((folder, i) => folder !== next.excludedFolders[i])) {
        this.contextRevision++;
        this.rebuildIndex();
      } else this.refreshOpenViews();
      return true;
    });
    return this.pendingSettings;
  }

  private bumpFileRevision(path: string): void {
    this.fileRevisions.set(path, (this.fileRevisions.get(path) ?? 0) + 1);
  }

  private rebuildIndex(): void {
    this.cardMap.clear();
    this.unregistered.clear();
    const scan = scanVaultCards(this.app, this.settings);
    for (const card of scan.cards) this.cardMap.set(card.path, card);
    for (const note of scan.unregistered) this.unregistered.set(note.path, note);
    this.rebuildConflicts();
    this.refreshOpenViews();
  }

  private refreshFile(file: TFile, contentChanged = false): void {
    const scan = scanCardFile(this.app, file, this.settings);
    if (contentChanged) {
      if (!scan && !this.cardMap.has(file.path) && !this.unregistered.has(file.path)) return;
      this.contentRevision++;
    }
    this.cardMap.delete(file.path);
    this.unregistered.delete(file.path);
    if (scan?.kind === 'card') this.cardMap.set(file.path, scan.card);
    else if (scan?.kind === 'unregistered') this.unregistered.set(file.path, scan.note);
    this.rebuildConflicts();
    this.refreshOpenViews();
  }

  /** Forgets a path that was deleted or moved away, then regroups the identities that remain. */
  private forget(path: string): void {
    this.cardMap.delete(path);
    this.unregistered.delete(path);
    this.rebuildConflicts();
  }

  /** Cheap enough to run after every index change: it only groups the cards by identity. */
  private rebuildConflicts(): void {
    this.idConflicts = findIdConflicts(this.cardMap.values());
  }

  /** At most one render per frame: a cold start emits a burst of cache events, one per card. */
  private refreshOpenViews(): void {
    if (this.refreshQueued) return;
    this.refreshQueued = true;
    const frame = (run: () => void) => {
      if (typeof window.requestAnimationFrame === 'function') window.requestAnimationFrame(run);
      else window.setTimeout(run, 0);
    };
    frame(() => {
      this.refreshQueued = false;
      this.previewActions.syncAll();
      for (const leaf of this.app.workspace.getLeavesOfType(RECRAFT_VIEW_TYPE)) {
        if (leaf.view instanceof RecraftView) leaf.view.renderView();
      }
    });
  }

  private async activateView(tab?: WorkspaceTab, panel?: NavigationRequest['panel'], project?: string): Promise<void> {
    const existing = this.app.workspace.getLeavesOfType(RECRAFT_VIEW_TYPE)[0];
    const leaf = existing ?? this.app.workspace.getLeaf('tab');
    if (!existing) await leaf.setViewState({ type: RECRAFT_VIEW_TYPE, active: true });
    await this.app.workspace.revealLeaf(leaf);
    if (tab && leaf.view instanceof RecraftView) leaf.view.navigateTo(tab, panel, project);
  }
}
