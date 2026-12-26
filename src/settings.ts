import { Notice, PluginSettingTab, Setting, type App, type Plugin } from 'obsidian';
import { checkFSRS6Parameters } from 'ts-fsrs/models/fsrs-6';
import { DEFAULT_SETTINGS, type HeadingAliases, type RecraftSettings, type SavedScope, type ScopeRule } from './core';
import { copyAiCardSpecToClipboard } from './obsidian/ai-spec';

export interface RecraftSettingsHost extends Plugin {
  settings: RecraftSettings;
  saveSettings(): Promise<void>;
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

function parseRule(raw: unknown): ScopeRule | null {
  if (!isRecord(raw)) return null;
  const rule: Partial<Record<'links' | 'tags' | 'pathPrefixes', string[]>> = {};
  for (const key of ['links', 'tags', 'pathPrefixes'] as const) {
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
    !['links', 'tags', 'pathPrefixes', 'properties'].includes(key))) return null;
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
    excludedFolders: folders.length || (Array.isArray(source.excludedFolders) && !source.excludedFolders.length)
      ? folders : defaults.excludedFolders,
    defaultCardFolder: trimmed(source.defaultCardFolder) || defaults.defaultCardFolder,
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
    customWeights: weights(source.customWeights, relearningSteps.length, enableShortTerm),
    headingAliases: {
      question: aliasList('question'), hint: aliasList('hint'),
      keyPoints: aliasList('keyPoints'), answer: aliasList('answer'),
    },
    savedScopes: savedScopes(source.savedScopes),
  };
}

export class RecraftSettingTab extends PluginSettingTab {
  constructor(app: App, private readonly plugin: RecraftSettingsHost) {
    super(app, plugin);
  }

  private async savePatch(patch: Partial<RecraftSettings>): Promise<void> {
    this.plugin.settings = mergeSettings({ ...this.plugin.settings, ...patch });
    await this.plugin.saveSettings();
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
    const { settings } = plugin;
    const row = (name: string, desc: string, render: (setting: Setting) => void) => ({ name, desc, render });
    const group = (heading: string, ...items: ReturnType<typeof row>[]) => ({
      type: 'group' as const, heading, items,
    });
    const field = (name: string, desc: string, value: string, change: (input: string) => Promise<void>) =>
      row(name, desc, setting => { setting.addText(text => text.setValue(value).onChange(change)); });
    const toggle = (name: string, desc: string, value: boolean, change: (input: boolean) => Promise<void>) =>
      row(name, desc, setting => { setting.addToggle(control => control.setValue(value).onChange(change)); });
    const numberField = (key: NumericKey, name: string, desc: string) =>
      field(name, desc, String(settings[key]), async input => {
        const value = parseNumber(key, Number(input));
        if (input.trim() && value !== undefined) await this.savePatch({ [key]: value });
      });
    const stepField = (key: 'learningSteps' | 'relearningSteps', name: string) =>
      field(name, 'Comma-separated intervals in minutes, hours or days, such as 1m, 10m, 1h.',
        settings[key].join(', '), async input => {
          const items = strings(input.split(','));
          if (items.length && items.every(validStep)) await this.savePatch({ [key]: items });
        });
    const aliasField = (key: keyof HeadingAliases, name: string) =>
      field(name, 'Comma-separated headings without the leading hashes.',
        settings.headingAliases[key].join(', '), input =>
          this.savePatch({ headingAliases: { ...plugin.settings.headingAliases, [key]: input.split(',') } }));

    return [
      group('Discovery & privacy',
        field('Excluded folders', 'Comma-separated vault paths to ignore.',
          settings.excludedFolders.join(', '), input => this.savePatch({ excludedFolders: strings(input.split(',')) })),
        field('Default folder for new cards', 'Destination for cards created from a selection.',
          settings.defaultCardFolder, input => this.savePatch({ defaultCardFolder: input })),
      ),
      group('FSRS-6 scheduling',
        numberField('desiredRetention', 'Global desired retention', 'Target recall probability from 0.70 to 0.97.'),
        numberField('dayRolloverHour', 'Day rollover hour', 'Local hour from 0 to 23 when the study day starts.'),
        toggle('Enable short-term steps', 'Use learning and relearning intervals before regular reviews.',
          settings.enableShortTerm, value => this.savePatch({ enableShortTerm: value })),
        stepField('learningSteps', 'Learning steps'),
        stepField('relearningSteps', 'Relearning steps'),
        toggle('Enable interval fuzz', 'Vary intervals slightly to spread reviews across days.',
          settings.enableFuzz, value => this.savePatch({ enableFuzz: value })),
      ),
      group('Adult rhythm & leeches',
        toggle('Global vacation mode', 'Pause the review queue without changing card history.',
          settings.vacationMode, value => this.savePatch({
            vacationMode: value, vacationStartedAt: value ? new Date().toISOString() : null,
          })),
        numberField('dailyRescheduleCap', 'Daily smooth reschedule cap', 'Maximum overdue cards moved to each day.'),
        numberField('newCardInterleaveRatio', 'New card interleave ratio',
          'Reviews per new card. Use 0 to place new cards last.'),
        numberField('leechThreshold', 'Leech threshold', 'Number of lapses before the first reminder.'),
        numberField('leechStep', 'Leech reminder step', 'Additional lapses between reminders.'),
      ),
      group('Markdown headings',
        aliasField('question', 'Question aliases'),
        aliasField('hint', 'Hint aliases'),
        aliasField('keyPoints', 'Key points aliases'),
        aliasField('answer', 'Answer aliases'),
      ),
      group('External AI workflow',
        row('Card authoring specification', 'Copy the Markdown instructions for an external AI assistant.',
          setting => {
            setting.addButton(button => button.setButtonText('Copy specification').onClick(async () => {
              const copied = await copyAiCardSpecToClipboard();
              new Notice(copied ? 'Card specification copied.' : 'Could not copy the card specification.');
            }));
          }),
      ),
    ];
  }
}
