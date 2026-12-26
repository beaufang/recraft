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
    this.setTitle('新建卡片');
    const { settings, initialSelection, sourceFile, onCreated } = this.options;
    const source = extractSourceNoteMetadata(this.app, sourceFile ?? null);
    const hasMetadata = !!(source.categories.length || source.tags.length);
    let inherit = hasMetadata;
    let append = !!sourceFile;
    let open = false;
    let folder = settings.defaultCardFolder;
    let status: 'draft' | 'active' = 'active';
    const field = (label: string) => new Setting(this.contentEl).setName(label);
    const area = (label: string, value = '') => {
      let input!: HTMLTextAreaElement;
      field(label).addTextArea(text => {
        input = text.inputEl;
        text.setValue(value);
        input.rows = label === '答案或解析' ? 5 : 2;
        input.setAttribute('aria-label', label);
      });
      return input;
    };
    const question = area('问题');
    const answer = area('答案或解析', initialSelection);
    const hint = area('提示（可选）');
    const points = area('要点（可选，每行一条）');
    field('目标文件夹').addText(text => text.setValue(folder).onChange(value => { folder = value; }));
    field('初始状态').addDropdown(dropdown => dropdown.addOptions({ active: '进入复习', draft: '待审草稿' })
      .setValue(status).onChange(value => { status = value === 'draft' ? 'draft' : 'active'; }));
    if (hasMetadata) field('继承来源的 categories 和 tags')
      .addToggle(toggle => toggle.setValue(inherit).onChange(value => { inherit = value; }));
    if (sourceFile) field('附加来源：[[' + sourceFile.basename + ']]')
      .addToggle(toggle => toggle.setValue(append).onChange(value => { append = value; }));
    field('创建后打开卡片').addToggle(toggle => toggle.onChange(value => { open = value; }));
    new Setting(this.contentEl).addButton(button => button.setButtonText('创建').setCta().onClick(async () => {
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
