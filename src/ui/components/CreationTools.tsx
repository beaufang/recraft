import { FuzzySuggestModal } from 'obsidian';
import { useId, useMemo } from 'preact/hooks';
import { projectKey, projectName } from '../../core';
import type { WorkspaceProps } from '../host';
import { showMenu } from '../menu';
import { Icon } from './Icon';

export function useProjects({ cards, settings }: WorkspaceProps) {
  return useMemo(() => {
    const values = new Map<string, string>();
    const totals = new Map<string, number>();
    function remember(value: string) {
      const key = projectKey(value);
      if (projectName(value) && (!values.has(key) || value.startsWith('[['))) values.set(key, value);
    }
    for (const card of cards) {
      for (const value of card.projectValues ?? card.projects ?? []) {
        remember(value);
        const key = projectKey(value);
        totals.set(key, (totals.get(key) ?? 0) + 1);
      }
    }
    for (const scope of settings.savedScopes) scope.rule.projects?.forEach(remember);
    remember(settings.currentProject);
    const starred = (value: string) => settings.favorites.includes(projectKey(value));
    const choices = [...values.values()].sort((a, b) => Number(starred(b)) - Number(starred(a))
      || projectName(a).localeCompare(projectName(b)));
    return { values, totals, choices, starred };
  }, [cards, settings]);
}

export type Projects = ReturnType<typeof useProjects>;

export function CreationTools({ app, host, settings, projects, context }: Pick<WorkspaceProps, 'app' | 'host' | 'settings'> & {
  projects: Projects;
  context?: string;
}) {
  const copyLabel = useId();
  const newLabel = useId();
  const { choices, starred } = projects;
  const target = context || settings.currentProject;
  const name = projectName(target);
  const title = name ? '为「' + name + '」新建卡片' : '新建卡片';
  const clear = () => void host.updateSettings({ currentProject: '' });
  function search() {
    class ProjectPicker extends FuzzySuggestModal<string> {
      getItems() { return choices; }
      getItemText(value: string) { return projectName(value); }
      onChooseItem(value: string) { host.createCard(value); }
    }
    const picker = new ProjectPicker(app);
    picker.setPlaceholder('搜索项目，选择后立即新建卡片');
    picker.open();
  }
  const copyOptions = [
    { title: '复制 AI 制卡提示词', icon: 'clipboard-copy', onClick: () => void host.copyAiSpec() },
    { title: '复制 Markdown 格式规范', icon: 'file-code', onClick: () => void host.copyAiSpec('format') },
  ];
  const projectOptions = [
    { title: '新建普通卡片（不关联项目）', icon: 'plus', onClick: () => host.createCard('') },
    ...choices.slice(0, 5).map(value => ({
      title: '为「' + projectName(value) + '」新建', icon: starred(value) ? 'star' : 'folder',
      onClick: () => host.createCard(value),
    })),
    { title: '搜索项目…', icon: 'search', onClick: search },
    ...(settings.currentProject ? [{ title: '取消默认制卡项目', icon: 'folder-minus', onClick: clear }] : []),
  ];
  return <div class={'recraft-row recraft-create-tools' + (name && !context ? ' has-default' : '')}>
    <button class="recraft-compact-create" aria-label="新建与制卡选项" aria-haspopup="menu"
      onClick={event => showMenu(event.currentTarget, event, [
        { title, icon: 'plus', onClick: () => host.createCard(context) },
        ...(choices.length ? projectOptions : []), ...copyOptions,
      ])}><Icon name="plus" /></button>
    <span hidden id={copyLabel}>外部 AI 制卡</span>
    <div class="recraft-copy-tools" role="group" aria-labelledby={copyLabel}>
      <button class="recraft-tool" aria-label="复制 AI 制卡提示词" title="复制 AI 制卡提示词"
        onClick={() => void host.copyAiSpec()}>
        <Icon name="clipboard-copy" /><span>复制 AI 制卡提示词</span>
      </button>
      <button class="recraft-copy-more" aria-label="更多复制选项" aria-haspopup="menu" onClick={event =>
        showMenu(event.currentTarget, event, copyOptions)}><Icon name="chevron-down" /></button>
    </div>
    {name && <div class="recraft-destination" title={(context ? '浏览中的项目' : '默认制卡项目') + ' · ' + name}>
      <Icon name="folder" /><span>{name}</span>
      {!context && <button aria-label="取消默认制卡项目" title="取消默认制卡项目" onClick={clear}><Icon name="x" /></button>}
    </div>}
    <span hidden id={newLabel}>新建卡片</span>
    <div class="recraft-new" role="group" aria-labelledby={newLabel}>
      <button class="recraft-outline" aria-label={title} title={title} onClick={() => host.createCard(context)}>
        <Icon name="plus" /><span>新建卡片</span>
      </button>
      {choices.length > 0 && <button class="recraft-outline recraft-new-more" aria-label="选择制卡项目"
        title="选择制卡项目" aria-haspopup="menu" onClick={event => showMenu(event.currentTarget, event, projectOptions)}><Icon name="chevron-down" /></button>}
    </div>
  </div>;
}
