import { PluginSettingTab, Setting, type App, type Plugin } from 'obsidian';
import { DEFAULT_SETTINGS, type RecraftSettings } from './core';

export interface RecraftSettingsHost extends Plugin {
  settings: RecraftSettings;
  saveSettings(): Promise<void>;
}

export function mergeSettings(raw: unknown): RecraftSettings {
  if (!raw || typeof raw !== 'object') {
    return { ...DEFAULT_SETTINGS };
  }
  const source = raw as Partial<RecraftSettings>;
  return {
    ...DEFAULT_SETTINGS,
    ...source,
    excludedFolders: Array.isArray(source.excludedFolders)
      ? source.excludedFolders.filter((item): item is string => typeof item === 'string')
      : DEFAULT_SETTINGS.excludedFolders,
    learningSteps: Array.isArray(source.learningSteps)
      ? source.learningSteps.filter((item): item is string => typeof item === 'string')
      : DEFAULT_SETTINGS.learningSteps,
    relearningSteps: Array.isArray(source.relearningSteps)
      ? source.relearningSteps.filter((item): item is string => typeof item === 'string')
      : DEFAULT_SETTINGS.relearningSteps,
    headingAliases: {
      ...DEFAULT_SETTINGS.headingAliases,
      ...(source.headingAliases ?? {}),
    },
    savedScopes: Array.isArray(source.savedScopes) ? source.savedScopes : DEFAULT_SETTINGS.savedScopes,
  };
}

export class RecraftSettingTab extends PluginSettingTab {
  constructor(app: App, private readonly plugin: RecraftSettingsHost) {
    super(app, plugin);
  }

  display(): void {
    const { containerEl } = this;
    containerEl.empty();

    new Setting(containerEl).setName('Discovery & privacy').setHeading();

    new Setting(containerEl)
      .setName('Excluded folders')
      .setDesc('Comma-separated vault paths ignored by Recraft (e.g. Private, Templates).')
      .addText(text =>
        text
          .setPlaceholder('Private, Templates')
          .setValue(this.plugin.settings.excludedFolders.join(', '))
          .onChange(async value => {
            const folders = value
              .split(',')
              .map(item => item.trim())
              .filter(Boolean);
            this.plugin.settings = { ...this.plugin.settings, excludedFolders: folders };
            await this.plugin.saveSettings();
          }),
      );

    new Setting(containerEl)
      .setName('Default folder for new cards')
      .setDesc('Target folder when creating atomic cards from a selection.')
      .addText(text =>
        text
          .setPlaceholder('Cards')
          .setValue(this.plugin.settings.defaultCardFolder)
          .onChange(async value => {
            this.plugin.settings = { ...this.plugin.settings, defaultCardFolder: value.trim() || 'Cards' };
            await this.plugin.saveSettings();
          }),
      );

    new Setting(containerEl).setName('FSRS-6 scheduling').setHeading();

    new Setting(containerEl)
      .setName('Global desired retention')
      .setDesc('Target recall probability between 0.70 and 0.97 (default 0.90).')
      .addText(text =>
        text
          .setPlaceholder('0.90')
          .setValue(String(this.plugin.settings.desiredRetention))
          .onChange(async value => {
            const parsed = Number.parseFloat(value);
            if (!Number.isFinite(parsed) || parsed < 0.7 || parsed > 0.97) {
              return;
            }
            this.plugin.settings = { ...this.plugin.settings, desiredRetention: parsed };
            await this.plugin.saveSettings();
          }),
      );

    new Setting(containerEl)
      .setName('Day rollover hour')
      .setDesc('Local hour (0-23) when a new study day starts (default 4).')
      .addText(text =>
        text
          .setPlaceholder('4')
          .setValue(String(this.plugin.settings.dayRolloverHour))
          .onChange(async value => {
            const parsed = Number.parseInt(value, 10);
            if (!Number.isInteger(parsed) || parsed < 0 || parsed > 23) {
              return;
            }
            this.plugin.settings = { ...this.plugin.settings, dayRolloverHour: parsed };
            await this.plugin.saveSettings();
          }),
      );
  }
}
