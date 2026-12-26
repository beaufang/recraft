import { Modal, Notice, Setting, type App, type TFile } from 'obsidian';
import type { RecraftSettings } from '../../core';
import { createAtomicCardFile, extractSourceNoteMetadata } from '../../obsidian';

interface CreateCardOptions {
  settings: RecraftSettings;
  initialSelection?: string;
  sourceFile?: TFile | null;
  onCreated?: (file: TFile) => void;
}

export class CreateCardModal extends Modal {
  constructor(app: App, private readonly options: CreateCardOptions) {
    super(app);
  }

  onOpen(): void {
    this.modalEl.addClass('recraft-create');
    this.setTitle('新建卡片');
    const { settings, initialSelection, sourceFile, onCreated } = this.options;
    const source = extractSourceNoteMetadata(this.app, sourceFile ?? null);
    const hasMetadata = !!(source.categories.length || source.tags.length);
    let inherit = hasMetadata;
    let append = !!sourceFile;
    let open = false;
    let folder = settings.defaultCardFolder;
    let status: 'draft' | 'active' = 'active';
    const field = (label: string, parent = this.contentEl) => new Setting(parent).setName(label);
    const group = (label: string) => {
      const details = this.contentEl.createEl('details');
      details.createEl('summary', { text: label });
      return details;
    };
    const area = (label: string, placeholder: string, parent = this.contentEl, value = '') => {
      let input!: HTMLTextAreaElement;
      field(label, parent).setClass('recraft-field').addTextArea(text => {
        input = text.inputEl;
        text.setValue(value).setPlaceholder(placeholder);
        input.rows = label === '答案或解析' ? 5 : 2;
        input.setAttribute('aria-label', label);
      });
      return input;
    };
    const question = area('问题', '想在复习时问自己什么？');
    const answer = area('答案或解析', '写下核心答案，可使用 Markdown', this.contentEl, initialSelection);
    const extras = group('添加提示与自查要点');
    const hint = area('提示', '给自己一条线索', extras);
    const points = area('自查要点', '每行一条，揭晓后可以逐项勾选', extras);
    const options = group('保存位置与其他选项');
    field('目标文件夹', options).addText(text => text.setValue(folder).onChange(value => { folder = value; }));
    if (hasMetadata) field('继承来源的分类和标签', options)
      .addToggle(toggle => toggle.setValue(inherit).onChange(value => { inherit = value; }));
    if (sourceFile) field('关联来源笔记 · ' + sourceFile.basename, options)
      .addToggle(toggle => toggle.setValue(append).onChange(value => { append = value; }));
    field('创建后打开卡片', options).addToggle(toggle => toggle.onChange(value => { open = value; }));
    const actions = field('创建后').setClass('recraft-create-actions');
    actions.addDropdown(dropdown => dropdown.addOptions({ active: '进入复习', draft: '保留为草稿' })
      .setValue(status).onChange(value => { status = value === 'draft' ? 'draft' : 'active'; }));
    actions.addButton(button => button.setButtonText('取消').onClick(() => this.close()));
    actions.addButton(button => button.setButtonText('创建卡片').setCta().onClick(async () => {
      if (!question.value.trim()) {
        new Notice('请先填写问题。');
        question.focus();
        return;
      }
      button.setDisabled(true);
      let file: TFile;
      try {
        file = await createAtomicCardFile(this.app, settings, {
          question: question.value, answer: answer.value, hint: hint.value,
          keyPoints: points.value.split(/\r?\n/), folder, status,
          categories: inherit ? source.categories : [], tags: inherit ? source.tags : [],
          sourceTitle: append ? source.sourceTitle : null,
        });
      } catch (error) {
        button.setDisabled(false);
        new Notice('未能创建卡片。' + (error instanceof Error ? error.message : String(error)));
        return;
      }
      this.close();
      new Notice('已创建卡片「' + file.basename + '」。');
      onCreated?.(file);
      if (open) await this.app.workspace.getLeaf('tab').openFile(file);
    }));
    question.focus();
  }

  onClose(): void {
    this.contentEl.empty();
  }
}
