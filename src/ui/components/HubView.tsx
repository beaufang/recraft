import { CreationTools, useProjects, type Projects } from './CreationTools';
import { Icon } from './Icon';
import { Component } from 'obsidian';
import { useEffect, useId, useState } from 'preact/hooks';
import type { ComponentChildren } from 'preact';
import {
  buildTopicCardSeed, mirroredTopic, projectKey, projectName, resolveScopeRule, buildReviewQueue, resolveCardPolicy,
  summarizeTopics, type AdHocScope, type SavedScope, type SessionBudget, type TopicSummary,
} from '../../core';
import type { BrowseFilter, SessionOptions, TopicAddTarget, WorkspaceProps, WorkspaceTab } from '../host';
import { showMenu } from '../menu';
import { createScopeId } from '../scopes';

const budgets: [string, SessionBudget][] = [
  ['5 分钟', { kind: 'minutes', limit: 5 }], ['10 分钟', { kind: 'minutes', limit: 10 }],
  ['10 张', { kind: 'count', limit: 10 }], ['20 张', { kind: 'count', limit: 20 }],
  ['不限', { kind: 'unlimited' }],
];

interface Props extends WorkspaceProps {
  tab: WorkspaceTab;
  navigate: (tab: WorkspaceTab, filter?: BrowseFilter) => void;
  start: (options: SessionOptions) => void;
  editScope: (scope?: SavedScope) => void;
  addCards?: (target: TopicAddTarget) => void;
  reschedule: () => void;
  identity: () => void;
  children?: ComponentChildren;
}

export function WorkspaceHeader({ cards, tab, navigate, tools, className }: Pick<WorkspaceProps, 'cards'> & {
  tools: ComponentChildren;
  tab: WorkspaceTab;
  navigate: (tab: WorkspaceTab, filter?: BrowseFilter) => void;
  className?: string;
}) {
  const navLabel = useId();
  const tabs = [
    ['hub', '复习', 'layers', 0, ''],
    ['browse', '浏览', 'book-open', 0, ''],
    ['insights', '洞察', 'chart-no-axes-combined', 0, ''],
    ['drafts', '草稿', 'inbox', cards.filter(card => card.status === 'draft').length, 'is-draft'],
    ['rewrite', '待改', 'pencil-line', cards.filter(card => card.status === 'rewrite').length, 'is-warn'],
  ] as const;
  return <header class={'recraft-head recraft-row recraft-between' + (className ? ' ' + className : '')}>
    <span hidden id={navLabel}>工作台</span>
    <nav class="recraft-row" aria-labelledby={navLabel}>
      {tabs.map(([id, label, icon, count, tone]) => <button key={id} aria-current={tab === id ? 'page' : undefined}
        onClick={() => navigate(id)}><Icon name={icon} />{label}{count > 0 && <small class={tone || undefined}>{count}</small>}</button>)}
    </nav>
    {tools}
  </header>;
}

export function HubView(props: Props) {
  const { cards, tab, navigate, children } = props;
  const projects = useProjects(props);
  return <main class="recraft-stage recraft-column" key={tab}>
    <WorkspaceHeader cards={cards} tab={tab} navigate={navigate} tools={<CreationTools {...props} projects={projects} />} />
    {children ?? <Dashboard {...props} projects={projects} />}
  </main>;
}

const origins = { project: '项目', tag: '标签分组', link: '来源笔记', custom: '自定义范围' } as const;

function topicScope(topic: TopicSummary): AdHocScope {
  if (topic.kind === 'saved') return { kind: 'saved', scopeId: topic.id };
  if (topic.kind === 'project') return { kind: 'project', project: topic.label };
  return topic.origin === 'link' ? { kind: 'link', target: topic.label } : { kind: 'tag', tag: topic.label };
}

function topicName(topic: TopicSummary): string {
  if (topic.kind === 'saved' || topic.kind === 'project') return topic.label;
  return topic.origin === 'link' ? '[[' + topic.label + ']]' : '#' + topic.label;
}

/** A saved scope built on more than one thing writes each part the way it would be linked. */
function scopeRuleParts(rule: SavedScope['rule']): string[] {
  return [
    ...(rule.projects ?? []).map(name => '项目 · ' + name),
    ...(rule.links ?? []).map(link => '[[' + link + ']]'),
    ...(rule.tags ?? []).map(tag => '#' + tag),
    ...(rule.pathPrefixes ?? []),
    ...Object.entries(rule.properties ?? {}).map(([key, value]) => key + ': ' + String(value)),
  ];
}

/**
 * What groups a topic's cards, in one line: it tells a tag from a note from a custom rule at a glance.
 */
function topicSource(topic: TopicSummary, saved: SavedScope | undefined): string {
  const parts = saved && topic.origin === 'custom' ? scopeRuleParts(saved.rule)
    : topic.mergedTags?.map(tag => '#' + tag) ?? [];
  const lead = !parts.length ? '' : topic.origin === 'custom' ? ' · ' : ' · 含 ';
  return origins[topic.origin] + lead + parts.join(' ');
}

/** The face shows a name, not link syntax; the brackets and the hash live on in the tooltip. */
function bareName(label: string): string {
  return label.replace(/^\[\[(.*)\]\]$/, '$1').replace(/^#/, '');
}

function Dashboard({ cards, host, settings, start, editScope, addCards, reschedule, identity, navigate, projects }: Props & { projects: Projects }) {
  const healthLabel = useId();
  const [filter, setFilter] = useState('all');
  const [query, setQuery] = useState('');
  const [expanded, setExpanded] = useState(false);
  const [budgetIndex, setBudgetIndex] = useState(2);
  const [budgetLabel, budget] = budgets[budgetIndex]!;
  const [deleting, setDeleting] = useState<string>();
  const [, refresh] = useState(0);
  useEffect(() => {
    const timer = new Component();
    timer.load();
    timer.registerInterval(window.setInterval(() => refresh(value => value + 1), 30_000));
    return () => timer.unload();
  }, []);
  const now = new Date();
  const damaged = cards.filter(card => card.fsrsError);
  const unregistered = host.getUnregisteredCards();
  const conflicts = host.getIdConflicts();
  const conflicted = conflicts.reduce((sum, group) => sum + group.cards.length, 0);
  const vacation = settings.vacationMode;
  const queue = buildReviewQueue(cards, { ...settings, vacationMode: false }, now);
  const topics = summarizeTopics(cards, settings, now, filter === 'tag');
  const { savedScopes } = settings;
  const ready = queue.items.length;
  const available = budget.kind === 'count' ? Math.min(ready, budget.limit) : ready;
  const waiting = !ready && cards.some(card => !card.fsrsError && card.status === 'active' &&
    !resolveCardPolicy(card, settings).isPausedByScope &&
    (card.fsrs?.state === 'learning' || card.fsrs?.state === 'relearning'));
  const favoriteKey = (topic: TopicSummary) => {
    const saved = topic.kind === 'saved' && savedScopes.find(s => s.id === topic.id);
    return (saved && mirroredTopic(saved.rule)?.key) || topic.kind + ':' + topic.id;
  };
  const favorite = (topic: TopicSummary) => settings.favorites.includes(favoriteKey(topic));
  const current = projectName(settings.currentProject);
  const { totals: projectTotals } = projects;
  const projectValue = (name: string) => projects.values.get(projectKey(name)) ?? name;
  // A project link also participates in explicit link rules. Prefer the project tile in All.
  const visible = topics.filter(t => {
    if (!t.label.toLowerCase().includes(query.trim().toLowerCase())) return false;
    if (filter === 'favorite') return favorite(t);
    if (filter !== 'all') return t.origin === filter;
    return t.kind !== 'link' || !projectTotals.has(projectKey(t.label)) || favorite(t);
  })
    .sort((a, b) => Number(favorite(b)) - Number(favorite(a)) || Number(b.kind === 'saved') - Number(a.kind === 'saved')
      || b.dueCount + b.newCount - a.dueCount - a.newCount);
  function toggleVacation() {
    void host.updateSettings({ vacationMode: !vacation, vacationStartedAt: vacation ? null : new Date().toISOString() });
  }
  function replace(scopes: readonly SavedScope[]) {
    void host.updateSettings({ savedScopes: scopes });
  }
  const hasHealth = unregistered.length > 0 || conflicts.length > 0 || damaged.length > 0;
  return <>
    <section class="recraft-launch">
      <div class="recraft-row recraft-between recraft-launch-head">
        <span class="recraft-caption"><Icon name="sun" />
          {now.toLocaleDateString('zh-CN', { month: 'long', day: 'numeric' })} · {now.toLocaleDateString('zh-CN', { weekday: 'long' })}
        </span>
        {!vacation && <button class="recraft-quiet" aria-label="复习选项" aria-haspopup="menu"
          onClick={event => showMenu(event.currentTarget, event, [
            { title: '开启假期模式', icon: 'pause-circle', onClick: toggleVacation },
          ])}><Icon name="ellipsis" /></button>}
      </div>
      <h1>{vacation ? '复习已暂停' : ready ? '今日聚焦' : !cards.length ? '从第一张卡片开始' :
        waiting ? '稍后再巩固' : '今天的复习已完成'}</h1>
      {vacation ? <p>假期中，所有到期排期与记忆记录都会安全保留，随时可恢复。</p> : ready ? <div class="recraft-counts">
        {([['due', '到期', queue.dueReviewCount], ['short', '短期巩固', queue.shortTermCount],
          ['new', '新卡', queue.newCardCount]] as const).map(([status, label, count]) =>
          <button key={status} disabled={!count} title={count ? '浏览' + label + '卡片' : undefined}
            onClick={() => navigate('browse', { status })}>{label}<b>{count}</b>{count > 0 && <Icon name="chevron-right" />}</button>)}
      </div> : <p>{!cards.length ? '新建问答卡，或在笔记里选中文字制卡。卡片保存为 Markdown 笔记，可随时编辑。' :
        waiting ? '短期复习还未到时间，也可以提前巩固。' : '没有到期的卡片，可以整理草稿或添加新卡。'}</p>}
      <div class="recraft-row recraft-between recraft-start">
        {vacation ? <button class="mod-cta" onClick={toggleVacation}><Icon name="play" />恢复复习</button>
          : ready || waiting ? <>
            <button class="recraft-outline recraft-budget" aria-haspopup="menu"
              onClick={event => showMenu(event.currentTarget, event, budgets.map(([title], index) => ({
                title, icon: index === budgetIndex ? 'check' : undefined, onClick: () => setBudgetIndex(index),
              })))}>本轮上限 · {budgetLabel}<Icon name="chevron-down" /></button>
            <button class="mod-cta" onClick={() => start({ scope: { kind: 'all' }, budget, label: '全部主题' })}>
              {ready ? '开始复习 · ' + available + ' 张' : '查看巩固队列'}<Icon name="arrow-right" />
            </button>
          </> : <button class="mod-cta" onClick={() => host.createCard()}><Icon name="plus" />新建卡片</button>}
      </div>
    </section>
    {(queue.overdueReviewCount > 0 || hasHealth) && <div class="recraft-notices">
      {queue.overdueReviewCount > 0 && <div class="recraft-row recraft-between recraft-note">
        <span>前几天还有 {queue.overdueReviewCount} 张待复习{vacation ? '（退出假期后可分摊）' : ''}</span>
        <button disabled={vacation} title={vacation ? '退出假期模式后可分摊到未来几天' : undefined} onClick={reschedule}>
          分摊到未来几天<Icon name="arrow-right" />
        </button>
      </div>}
      {hasHealth && <>
        <span hidden id={healthLabel}>卡片库检查提醒</span>
        <section class="recraft-health" aria-labelledby={healthLabel}>
        {!!unregistered.length && <div class="recraft-health-row">
          <span>{unregistered.length} 篇笔记有卡片状态但缺少 ID，暂不参与复习</span>
          <button onClick={identity}>处理<Icon name="arrow-right" /></button>
        </div>}
        {!!conflicts.length && <div class="recraft-health-row">
          <span>{conflicted} 张卡片的 ID 与另一张重复</span>
          <button onClick={identity}>处理<Icon name="arrow-right" /></button>
        </div>}
        {!!damaged.length && <div class="recraft-health-row">
          <div class="recraft-health-damaged">
            <p>以下卡片的调度信息需要修复，已暂时移出复习队列：</p>
            {damaged.map(card => <div key={card.path} class="recraft-row recraft-between">
              <span>{card.path}</span>
              <button onClick={() => void host.openCardForEdit(card.path)}>打开修复<Icon name="arrow-up-right" /></button>
            </div>)}
          </div>
        </div>}
      </section>
      </>}
    </div>}
    <section>
      <div class="recraft-row recraft-between recraft-section-title">
        <h2>复习范围</h2>
        <div class="recraft-row recraft-topic-tools">
          <label class="recraft-search">
            <Icon name="search" />
            <input type="search" aria-label="搜索主题" placeholder="搜索主题" value={query}
              onInput={e => setQuery(e.currentTarget.value)} />
          </label>
          <button onClick={() => editScope()}><Icon name="plus" />新建范围</button>
        </div>
      </div>
      {(topics.length > 0 || filter !== 'all') && <div class="recraft-row recraft-filters">
        {([['all', '全部'], ['favorite', '收藏'], ['project', '项目'], ['link', '双链'], ['tag', '标签'], ['custom', '自定义']] as const).map(([id, label]) =>
          <button key={id} aria-pressed={id === filter} onClick={() => { setFilter(id); setExpanded(false); }}>{label}</button>)}
      </div>}
      {!visible.length && <p class="recraft-muted">{topics.length ? '没有匹配的主题。' : '卡片里的项目、双链和标签会自动汇集在这里。'}</p>}
      <div class="recraft-topics">
        {visible.slice(0, expanded || query ? undefined : 6).map(topic => {
          const saved = topic.kind === 'saved' ? savedScopes.find(item => item.id === topic.id) : undefined;
          const project = topic.origin === 'project' ? projectName(saved?.rule.projects?.[0] ?? topic.label) : '';
          const isDefault = !!project && projectKey(project) === projectKey(current);
          const key = favoriteKey(topic);
          const starred = favorite(topic);
          const due = topic.dueCount + topic.newCount;
          const browse = () => navigate('browse', {
            topic: topic.kind + ':' + (saved ? topic.id : topic.label), ...(!project ? { status: 'active' as const } : {}),
          });
          const setPaused = (paused: boolean) => replace(savedScopes.map(item =>
            item.id === topic.id ? { ...item, paused } : item));
          const source = topicSource(topic, saved);
          const scope = topicScope(topic);
          const rule = resolveScopeRule(scope, savedScopes) ?? {};
          const formatProject = (name: string) => projectValue(name);
          const createInTopic = () => {
            if (project && topic.origin === 'project') host.createCard(projectValue(project));
            else if (host.createCardForTopic) host.createCardForTopic(buildTopicCardSeed(rule, formatProject));
            else host.createCard();
          };
          const openAddExisting = () => addCards?.({
            label: bareName(topic.label),
            scope,
            rule,
            projectValue: project ? projectValue(project) : undefined,
          });
          return <article key={topic.kind + ':' + topic.id}
            class={'recraft-topic' + (topic.paused ? ' is-paused' : '')
              + (topic.priority === 'high' ? ' is-priority' : '')}>
            <div class="recraft-topic-head">
              <strong title={source}>{bareName(topic.label)}</strong>
              {topic.paused && <span class="recraft-pill is-paused">已暂停</span>}
              <button class="recraft-star" aria-pressed={starred} aria-label={(starred ? '取消收藏' : '收藏') + topic.label}
                onClick={() => void host.updateSettings({ favorites: starred
                  ? settings.favorites.filter(value => value !== key) : [...settings.favorites, key] })}>
                <Icon name="star" />
              </button>
              <button class="recraft-topic-add" aria-label={'往「' + bareName(topic.label) + '」添加卡片'}
                title="往此主题添加卡片" aria-haspopup="menu"
                onClick={event => showMenu(event.currentTarget, event, [
                  { title: '新建卡片到此主题', icon: 'plus', onClick: createInTopic },
                  { title: '添加已有卡片到此主题', icon: 'list-plus', onClick: openAddExisting },
                ])}><Icon name="plus" /></button>
              <button class="recraft-topic-more" aria-label={'更多操作：' + topic.label}
                onClick={event => showMenu(event.currentTarget, event, [
                  project ? {
                    title: isDefault ? '取消默认制卡项目' : '设为默认制卡项目', icon: isDefault ? 'folder-minus' : 'folder-check',
                    onClick: () => void host.updateSettings({ currentProject: isDefault ? '' : projectValue(project) }),
                  } : { title: '浏览卡片', icon: 'book-open', onClick: browse },
                  ...(saved ? [
                    { title: topic.paused ? '恢复范围' : '暂停范围', icon: topic.paused ? 'play' : 'pause',
                      onClick: () => setPaused(!topic.paused) },
                    { title: '编辑', icon: 'pencil-line', onClick: () => editScope(saved) },
                    { title: '删除范围', icon: 'trash-2', warning: true, onClick: () => setDeleting(topic.id) },
                  ] : [{
                    title: '保存为复习范围', icon: 'bookmark-plus',
                    onClick: () => replace([...savedScopes, {
                      id: createScopeId(), name: topicName(topic),
                      rule: project ? { projects: [project] } : topic.origin === 'link' ? { links: [topic.label] } : { tags: [topic.label] },
                      priority: 'normal', paused: false,
                    }]),
                  }]),
                ])}><Icon name="ellipsis" /></button>
            </div>
            <p class="recraft-topic-src">{source}</p>
            <div class={'recraft-topic-foot' + (project && deleting !== topic.id ? ' is-project' : '')}>
              {deleting === topic.id ? <>
                <span class="recraft-topic-confirm">删除「{bareName(topic.label)}」？</span>
                <div class="recraft-row recraft-topic-confirm-actions">
                  <button class="recraft-danger" onClick={() => { replace(savedScopes.filter(item => item.id !== topic.id)); setDeleting(undefined); }}>
                    确认删除
                  </button>
                  <button onClick={() => setDeleting(undefined)}>取消</button>
                </div>
              </> : <>
                <p class="recraft-topic-stat"><b class={due ? 'is-due' : undefined}>{due}</b> 张待复习
                  <span class="recraft-topic-total">共 {project ? projectTotals.get(projectKey(project)) ?? 0 : topic.activeCount} 张</span></p>
                <div class="recraft-topic-actions">
                  {!vacation && topic.paused
                    ? <button class="recraft-topic-start" onClick={() => setPaused(false)}>恢复复习<Icon name="arrow-right" /></button>
                    : !vacation && due ? <button class="recraft-topic-start"
                      onClick={() => start({ label: topicName(topic), budget, scope: topicScope(topic) })}>
                      复习此主题<Icon name="arrow-right" /></button>
                    : null}
                  {(project || vacation || (!topic.paused && !due)) &&
                    <button class="recraft-topic-link" onClick={browse}>浏览</button>}
                  {project && <button class="recraft-topic-create" aria-label={'为「' + project + '」新建卡片'}
                    onClick={() => host.createCard(projectValue(project))}><Icon name="plus" />新建</button>}
                </div>
              </>}
            </div>
          </article>;
        })}
      </div>
      {visible.length > 6 && !query && <button onClick={() => setExpanded(!expanded)}>
        {expanded ? '收起' : '查看全部 ' + visible.length + ' 个主题'}<Icon name={expanded ? 'chevron-up' : 'chevron-down'} />
      </button>}
    </section>
  </>;
}
