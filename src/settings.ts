import { Notice, PluginSettingTab, Setting, type App, type Plugin, type TextComponent, type TextAreaComponent } from 'obsidian';
import { checkFSRS6Parameters } from 'ts-fsrs/models/fsrs-6';
import { DEFAULT_SETTINGS, SWIPE_ACTIONS, type SwipeAction, type HeadingAliases, type RecraftSettings, type SavedScope, type ScopeRule } from './core';
import type { CardSpecMode } from './obsidian/ai-spec';

export interface RecraftSettingsHost extends Plugin {
  settings: RecraftSettings;
  copyAiSpec(mode?: CardSpecMode): Promise<void>;
  updateSettings(patch: Partial<RecraftSettings>): Promise<boolean>;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

function trimmed(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

function strings(value: unknown): string[] {
  return Array.isArray(value) ? value.map(trimmed).filter(Boolean) : [];
}

function validStep(value: string): boolean {
  return /^[1-9]\d*[mhd]$/.test(value) && Number.isSafeInteger(Number(value.slice(0, -1)));
}

function steps(value: unknown, fallback: readonly string[]): readonly string[] {
  const result = strings(value).filter(validStep);
  return result.length ? result : fallback;
}

function retention(value: unknown): number | undefined {
  return typeof value === 'number' && value >= 0.7 && value <= 0.97 ? value : undefined;
}

const integerBounds = {
  maximumInterval: [1, 36500],
  dayRolloverHour: [0, 23],
  leechThreshold: [1],
  leechStep: [1],
  dailyRescheduleCap: [1],
  newCardInterleaveRatio: [0],
} as const;

type NumericKey = keyof typeof integerBounds | 'desiredRetention';

function parseNumber(key: NumericKey, value: unknown): number | undefined {
  if (key === 'desiredRetention') return retention(value);
  const [min, max = Number.MAX_SAFE_INTEGER] = integerBounds[key];
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= min && value <= max
    ? value : undefined;
}

function weights(value: unknown, stepCount: number, shortTerm: boolean): readonly number[] | null {
  if (!Array.isArray(value) || !value.every((item): item is number => Number.isFinite(item))) return null;
  try {
    return checkFSRS6Parameters(value, stepCount, shortTerm);
  } catch {
    return null;
  }
}

export function validProjectField(name: string): boolean {
  return /^[\p{L}_][\p{L}\p{N}_-]*$/u.test(name)
    && !/^(sr_|__|(?:created|categories|tags|position|aliases|cssclasses|constructor|prototype|question|true|false|null)$)/i.test(name);
}

function parseRule(raw: unknown): ScopeRule | null {
  if (!isRecord(raw)) return null;
  const rule: Partial<Record<'projects' | 'links' | 'tags' | 'pathPrefixes', string[]>> = {};
  for (const key of ['projects', 'links', 'tags', 'pathPrefixes'] as const) {
    if (raw[key] === undefined) continue;
    const values = strings(raw[key]);
    // A malformed filter must not silently become a global pause.
    if (!Array.isArray(raw[key]) || (raw[key].length && !values.length)) return null;
    if (values.length) rule[key] = values;
  }
  if (raw.properties !== undefined) {
    if (!isRecord(raw.properties)) return null;
    const entries = Object.entries(raw.properties)
      .map(([key, value]) => [key.trim(), trimmed(value)] as const)
      .filter(([key, value]) => key && value);
    if (entries.length) return { ...rule, properties: Object.fromEntries(entries) };
    if (Object.keys(raw.properties).length) return null;
  }
  if (!Object.keys(rule).length && Object.keys(raw).some(key =>
    !['projects', 'links', 'tags', 'pathPrefixes', 'properties'].includes(key))) return null;
  return rule;
}

function savedScopes(raw: unknown): SavedScope[] {
  const scopes: SavedScope[] = [];
  const ids = new Set<string>();
  if (!Array.isArray(raw)) return scopes;
  for (const item of raw) {
    if (!isRecord(item)) continue;
    const id = trimmed(item.id);
    const name = trimmed(item.name);
    const rule = parseRule(item.rule);
    if (!id || !name || !rule || ids.has(id)) continue;
    ids.add(id);
    const desiredRetention = retention(item.desiredRetention);
    scopes.push({
      id, name, rule, paused: item.paused === true,
      priority: item.priority === 'high' || item.priority === 'low' ? item.priority : 'normal',
      ...(desiredRetention === undefined ? {} : { desiredRetention }),
    });
  }
  return scopes;
}

export function mergeSettings(raw: unknown): RecraftSettings {
  const source = isRecord(raw) ? raw : {};
  const defaults = DEFAULT_SETTINGS;
  const folders = strings(source.excludedFolders);
  const aliases = isRecord(source.headingAliases) ? source.headingAliases : {};
  function aliasList(key: keyof HeadingAliases): readonly string[] {
    const items = strings(aliases[key]);
    return items.length ? items : defaults.headingAliases[key];
  }
  const enableShortTerm = typeof source.enableShortTerm === 'boolean'
    ? source.enableShortTerm : defaults.enableShortTerm;
  const relearningSteps = steps(source.relearningSteps, defaults.relearningSteps);
  function numeric(key: NumericKey): number {
    return parseNumber(key, source[key]) ?? defaults[key];
  }
  const vacationMode = source.vacationMode === true;
  const started = trimmed(source.vacationStartedAt);
  return {
    openOnStartup: source.openOnStartup === true,
    hideLogProperty: source.hideLogProperty !== false,
    excludedFolders: folders.length || (Array.isArray(source.excludedFolders) && !source.excludedFolders.length)
      ? folders : defaults.excludedFolders,
    defaultCardFolder: trimmed(source.defaultCardFolder) || defaults.defaultCardFolder,
    cardTemplate: source.cardTemplate === 'layered' ? 'layered' : 'simple',
    defaultCardStatus: source.defaultCardStatus === 'draft' ? 'draft' : 'active',
    inheritSourceMetadata: source.inheritSourceMetadata !== false,
    linkSource: source.linkSource !== false,
    desiredRetention: numeric('desiredRetention'),
    maximumInterval: numeric('maximumInterval'),
    enableFuzz: typeof source.enableFuzz === 'boolean' ? source.enableFuzz : defaults.enableFuzz,
    enableShortTerm,
    learningSteps: steps(source.learningSteps, defaults.learningSteps),
    relearningSteps,
    dayRolloverHour: numeric('dayRolloverHour'),
    leechThreshold: numeric('leechThreshold'),
    leechStep: numeric('leechStep'),
    vacationMode,
    vacationStartedAt: vacationMode && Number.isFinite(Date.parse(started)) ? started : null,
    dailyRescheduleCap: numeric('dailyRescheduleCap'),
    newCardInterleaveRatio: numeric('newCardInterleaveRatio'),
    swipeLeft: SWIPE_ACTIONS.find(a => a === source.swipeLeft) ?? defaults.swipeLeft,
    swipeRight: SWIPE_ACTIONS.find(a => a === source.swipeRight) ?? defaults.swipeRight,
    browseSwipe: source.browseSwipe === 'off' || source.browseSwipe === 'reverse' ? source.browseSwipe : 'normal',
    previousWeights: weights(source.previousWeights, relearningSteps.length, enableShortTerm),
    customWeights: weights(source.customWeights, relearningSteps.length, enableShortTerm),
    headingAliases: {
      question: aliasList('question'), hint: aliasList('hint'),
      keyPoints: aliasList('keyPoints'), answer: aliasList('answer'),
    },
    currentProject: trimmed(source.currentProject),
    copyCurrentProject: source.copyCurrentProject === true,
    projectField: validProjectField(trimmed(source.projectField)) ? trimmed(source.projectField) : 'project',
    favorites: [...new Set(strings(source.favorites))],
    savedScopes: savedScopes(source.savedScopes),
  };
}

export class RecraftSettingTab extends PluginSettingTab {
  constructor(app: App, private readonly plugin: RecraftSettingsHost) {
    super(app, plugin);
  }

  private timer?: number;
  private readonly pending = new Map<string, () => Promise<void>>();
  private writes = Promise.resolve();

  private flush(): void {
    if (this.timer !== undefined) window.clearTimeout(this.timer);
    this.timer = undefined;
    for (const save of this.pending.values()) this.writes = this.writes.then(save);
    this.pending.clear();
  }

  hide(): void {
    this.flush();
  }

  // Before Obsidian 1.13, render the same groups through the imperative API.
  display(): void {
    const { containerEl } = this;
    containerEl.empty();
    for (const group of this.getSettingDefinitions()) {
      new Setting(containerEl).setName(group.heading).setHeading();
      for (const item of group.items) {
        item.render(new Setting(containerEl).setName(item.name).setDesc(item.desc));
      }
    }
  }

  getSettingDefinitions() {
    const { plugin } = this;
    const row = (name: string, desc: string, render: (setting: Setting) => void) => ({ name, desc, render });
    const group = (heading: string, ...items: ReturnType<typeof row>[]) => ({
      type: 'group' as const, heading, items,
    });
    const field = (name: string, desc: string, value: () => string,
      patch: (input: string) => Partial<RecraftSettings> | undefined,
      invalidHint?: string, multiline = false) =>
      row(name, desc, setting => {
        const configure = (text: TextComponent | TextAreaComponent) => {
          text.setValue(value()).onChange(input => {
            if (invalidHint) text.inputEl?.classList.toggle('recraft-setting-invalid', !patch(input));
            this.pending.set(name, async () => {
              const change = patch(input);
              if (!change) {
                if (invalidHint) new Notice(invalidHint);
                return;
              }
              text.inputEl?.classList.remove('recraft-setting-invalid');
              if (!await plugin.updateSettings(change) && text.getValue() === input) text.setValue(value());
            });
            if (this.timer !== undefined) window.clearTimeout(this.timer);
            this.timer = window.setTimeout(() => this.flush(), 250);
          });
          text.inputEl?.addEventListener('blur', () => {
            if (invalidHint && !patch(text.getValue())) {
              text.setValue(value());
              text.inputEl?.classList.remove('recraft-setting-invalid');
            }
          });
        };
        if (multiline) setting.addTextArea(text => {
          text.inputEl.addClass('recraft-alias-field');
          text.inputEl.rows = 2;
          configure(text);
        });
        else setting.addText(configure);
      });
    const copySpec = async (mode: CardSpecMode) => {
      this.flush();
      await this.writes;
      await plugin.copyAiSpec(mode);
    };
    const toggle = (name: string, desc: string, value: () => boolean,
      patch: (input: boolean) => Partial<RecraftSettings>) =>
      row(name, desc, setting => {
        setting.addToggle(control => control.setValue(value()).onChange(async input => {
          if (!await plugin.updateSettings(patch(input)) && control.getValue() === input) control.setValue(value());
        }));
      });
    const numberField = (key: NumericKey, name: string, desc: string) => {
      const bounds = key === 'desiredRetention' ? null : integerBounds[key];
      const range = bounds ? (bounds.length > 1 ? `${bounds[0]}–${bounds[1]}` : `不小于 ${bounds[0]}`) : '';
      return field(name, desc, () => String(plugin.settings[key]), input => {
        const value = parseNumber(key, Number(input));
        return input.trim() && value !== undefined ? { [key]: value } : undefined;
      }, `${name}需填写${range}的整数，已保留原值。`);
    };
    const percentSlider = (key: 'desiredRetention', name: string, desc: string) =>
      row(name, desc, setting => {
        const shown = () => Math.round(plugin.settings[key] * 100);
        const hint = (pct: number) => pct >= 93 ? ' · 记忆更牢，复习更密'
          : pct <= 84 ? ' · 轻松省时' : ' · 推荐平衡';
        setting.controlEl.addClass('recraft-percent');
        const label = setting.controlEl.createSpan({ cls: 'recraft-percent-value', text: shown() + '%' + hint(shown()) });
        setting.addSlider(control => control.setLimits(70, 97, 1).setValue(shown()).onChange(async input => {
          const value = parseNumber(key, input / 100);
          if (value !== undefined && await plugin.updateSettings({ [key]: value })) label.textContent = input + '%' + hint(input);
          else control.setValue(shown());
        }));
      });
    const actions: Record<SwipeAction, string> = {
      off: '关闭', reveal: '逐层揭晓', expand: '全部展开', hint: '提示或收起答案', skip: '跳过本轮', rewrite: '打开修订批注',
    };
    const gesture = (key: 'swipeLeft' | 'swipeRight', name: string) =>
      row(name, '在复习题面横滑，不会自动评分。', setting => {
        setting.addDropdown(control => control.addOptions(actions).setValue(plugin.settings[key]).onChange(async input => {
          const value = SWIPE_ACTIONS.find(a => a === input);
          if (value && !await plugin.updateSettings({ [key]: value })) control.setValue(plugin.settings[key]);
        }));
      });
    const stepField = (key: 'learningSteps' | 'relearningSteps', name: string, desc: string) =>
      field(name, desc,
        () => plugin.settings[key].join(', '), input => {
          const items = strings(input.split(','));
          return items.length && items.every(validStep) ? { [key]: items } : undefined;
        }, `${name}格式无效，请使用逗号分隔的 m/h/d 间隔（如 1m, 10m）。`);
    const aliasField = (key: keyof HeadingAliases, name: string) =>
      field(name, '',
        () => plugin.settings.headingAliases[key].join(', '), input =>
          ({ headingAliases: { ...plugin.settings.headingAliases, [key]: input.split(/[,，\n]/) } }), undefined, true);

    return [
      group('工作台',
        toggle('启动时打开 Recraft', '打开库后自动显示 Recraft 工作台。',
          () => plugin.settings.openOnStartup, openOnStartup => ({ openOnStartup })),
        toggle('在属性栏隐藏复习历史', '在笔记属性面板中隐藏 sr_log 字段；切换到源码模式仍可查看。',
          () => plugin.settings.hideLogProperty, hideLogProperty => ({ hideLogProperty })),
      ),
      group('扫描范围',
        field('排除文件夹', '多个库内路径用逗号分隔，其中的笔记不会被识别为卡片或读取为来源。',
          () => plugin.settings.excludedFolders.join(', '), input => ({ excludedFolders: strings(input.split(',')) })),
      ),
      group('新建卡片',
        field('默认保存目录', '新建卡片的默认存放位置，填库内相对路径（例如 Cards）。',
          () => plugin.settings.defaultCardFolder, input => ({ defaultCardFolder: input })),
        row('笔记模板', '新建卡片时使用的结构模板；划词创建时，选中文字会填入答案。', setting => {
          setting.addDropdown(control => control.addOptions({ simple: '问题与答案', layered: '问题、提示、要点与答案' })
            .setValue(plugin.settings.cardTemplate).onChange(async input => {
              const cardTemplate = input === 'layered' ? 'layered' : 'simple';
              if (!await plugin.updateSettings({ cardTemplate })) control.setValue(plugin.settings.cardTemplate);
            }));
        }),
        row('初始状态', '已有问题时使用此状态。手动新建和划词制卡的空白题面先存为草稿。外部 AI 制卡也建议先审阅再加入复习。', setting => {
          setting.addDropdown(control => control.addOptions({ active: '直接加入复习', draft: '先存为草稿' })
            .setValue(plugin.settings.defaultCardStatus).onChange(async input => {
              const defaultCardStatus = input === 'draft' ? 'draft' : 'active';
              if (!await plugin.updateSettings({ defaultCardStatus })) control.setValue(plugin.settings.defaultCardStatus);
            }));
        }),
        field('项目属性名', '用于关联项目的笔记属性名，默认 project，可按库内习惯自定义（例如 projects、项目）。',
          () => plugin.settings.projectField, input => {
            const projectField = input.trim() || 'project';
            if (validProjectField(projectField)) return { projectField };
            new Notice('请输入有效的项目属性名，不能占用内置字段。');
          }),
        field('默认制卡项目', '未指定项目时默认关联的项目，可填项目名或 [[项目笔记]]，留空则不关联。', () => plugin.settings.currentProject,
          input => ({ currentProject: input.trim() })),
        toggle('继承项目、分类和标签', '划词制卡时优先沿用来源笔记的项目，同时继承 categories 和 tags。',
          () => plugin.settings.inheritSourceMetadata, inheritSourceMetadata => ({ inheritSourceMetadata })),
        toggle('附加来源链接', '划词制卡时在答案末尾添加来源笔记双链。',
          () => plugin.settings.linkSource, linkSource => ({ linkSource })),
      ),
      group('复习节奏（FSRS-6）',
        percentSlider('desiredRetention', '目标保持率', '复习时希望还能记住的卡片比例。越高，复习越频繁；90% 适合大多数人。'),
        numberField('dayRolloverHour', '每日刷新时刻', '学习日从本地几点开始（0–23），过了这个时刻，新一天的到期卡才会出现。'),
        toggle('短期学习步骤', '新卡和遗忘卡先经过几分钟到几天的短间隔，再进入常规复习。',
          () => plugin.settings.enableShortTerm, value => ({ enableShortTerm: value })),
        stepField('learningSteps', '学习步骤', '新卡的短期巩固间隔，逗号分隔，支持 m（分）、h（时）、d（天），如 1m, 10m。'),
        stepField('relearningSteps', '重学习步骤', '遗忘后的短期重学间隔，逗号分隔，支持 m（分）、h（时）、d（天），如 10m。'),
        toggle('间隔扰动', '给间隔加一点随机浮动，让复习日期分散开。',
          () => plugin.settings.enableFuzz, value => ({ enableFuzz: value })),
      ),
      group('队列与难卡提醒',
        toggle('假期模式', '暂停复习队列，不改动卡片的历史记录。',
          () => plugin.settings.vacationMode, value => ({
            vacationMode: value, vacationStartedAt: value ? new Date().toISOString() : null,
          })),
        numberField('dailyRescheduleCap', '每日平滑摊薄上限', '平滑摊薄积压的逾期卡时，每一天最多接收几张。'),
        numberField('newCardInterleaveRatio', '新卡穿插比例', '每复习几张旧卡插入一张新卡；填 0 则新卡排在最后。'),
        numberField('leechThreshold', '反复遗忘提醒阈值', '遗忘多少次后第一次提醒换问法。'),
        numberField('leechStep', '反复遗忘提醒间隔', '之后每再遗忘多少次提醒一次。'),
      ),
      group('触屏手势',
        gesture('swipeLeft', '复习时左滑'), gesture('swipeRight', '复习时右滑'),
        row('单卡浏览', '单卡浏览时横滑切卡的方向；关闭后仍可使用底部按钮。', setting => {
          setting.addDropdown(control => control.addOptions({ normal: '左滑下一张', reverse: '右滑下一张', off: '关闭' })
            .setValue(plugin.settings.browseSwipe).onChange(async input => {
              const browseSwipe = input === 'off' || input === 'reverse' ? input : 'normal';
              if (!await plugin.updateSettings({ browseSwipe })) control.setValue(plugin.settings.browseSwipe);
            }));
        }),
      ),
      group('Markdown 标题别名（用逗号或换行分隔，省略 #）',
        aliasField('question', '问题'),
        aliasField('hint', '提示'),
        aliasField('keyPoints', '要点'),
        aliasField('answer', '答案'),
      ),
      group('外部 AI 制卡',
        toggle('复制时包含默认制卡项目', '默认关闭。开启后，复制提示词或格式规范时会附带默认制卡项目，不受浏览筛选影响。',
          () => plugin.settings.copyCurrentProject, copyCurrentProject => ({ copyCurrentProject })),
        row('AI 制卡提示词', '包含选题、去重、文件命名和完整示例。新卡先进入草稿。', setting => {
          setting.addButton(button => button.setButtonText('复制提示词').onClick(() => copySpec('prompt')));
        }),
        row('Markdown 格式规范', '只复制文件格式、属性和模板，适合已有制卡流程。', setting => {
          setting.addButton(button => button.setButtonText('复制格式规范').onClick(() => copySpec('format')));
        }),
      ),
    ];
  }
}
