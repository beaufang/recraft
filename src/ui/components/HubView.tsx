import { Icon } from './Icon';
import { Component } from 'obsidian';
import { useEffect, useState } from 'preact/hooks';
import type { ComponentChildren } from 'preact';
import {
  buildReviewQueue, resolveCardPolicy, summarizeTopics, type AdHocScope, type SavedScope, type SessionBudget,
  type TopicSummary,
} from '../../core';
import type { BrowseFilter, SessionOptions, WorkspaceProps, WorkspaceTab } from '../host';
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
  reschedule: () => void;
  identity: () => void;
  children?: ComponentChildren;
}

export function HubView(props: Props) {
  const { cards, tab, navigate, host, children } = props;
  const tabs = [
    ['hub', '复习', 'layers', 0],
    ['browse', '浏览', 'book-open', 0],
    ['drafts', '草稿', 'inbox', cards.filter(card => card.status === 'draft').length],
    ['rewrite', '待修订', 'pencil-line', cards.filter(card => card.status === 'rewrite').length],
  ] as const;
  return <main class="recraft-stage recraft-column" key={tab}>
    <header class="recraft-head recraft-row recraft-between">
      <nav class="recraft-row" aria-label="工作台">
        {tabs.map(([id, label, icon, count]) => <button key={id} aria-current={tab === id ? 'page' : undefined}
          onClick={() => navigate(id)}><Icon name={icon} />{label}{count > 0 && <small>{count}</small>}</button>)}
      </nav>
      <div class="recraft-row">
        <button class="recraft-tool" aria-label="复制 AI 制卡规范" onClick={() => void host.copyAiSpec()}>
          <Icon name="clipboard-copy" /><span>复制制卡规范</span>
        </button>
        <button class="recraft-outline" onClick={() => host.createCard()}><Icon name="plus" />新建卡片</button>
      </div>
    </header>
    {children ?? <Dashboard {...props} />}
  </main>;
}

const origins = { tag: '标签分组', link: '来源笔记', custom: '自定义范围' } as const;

function topicScope(topic: TopicSummary): AdHocScope {
  if (topic.kind === 'saved') return { kind: 'saved', scopeId: topic.id };
  return topic.origin === 'link' ? { kind: 'link', target: topic.label } : { kind: 'tag', tag: topic.label };
}

function topicName(topic: TopicSummary): string {
  if (topic.kind === 'saved') return topic.label;
  return topic.origin === 'link' ? '[[' + topic.label + ']]' : '#' + topic.label;
}

/** A saved scope built on more than one thing writes each part the way it would be linked. */
function scopeRuleParts(rule: SavedScope['rule']): string[] {
  return [
    ...(rule.links ?? []).map(link => '[[' + link + ']]'),
    ...(rule.tags ?? []).map(tag => '#' + tag),
    ...(rule.pathPrefixes ?? []),
    ...Object.entries(rule.properties ?? {}).map(([key, value]) => key + ': ' + String(value)),
  ];
}

/**
 * What groups a topic's cards. It rarely changes, so it stays off the card's face:
 * the name carries it as a tooltip, and the menu repeats it for touch.
 */
function topicSource(topic: TopicSummary, saved: SavedScope | undefined): string {
  const detail = saved && topic.origin === 'custom' ? scopeRuleParts(saved.rule)
    : topic.mergedTags?.map(tag => '#' + tag) ?? [];
  return origins[topic.origin] + '：' + topicName(topic) + (detail.length ? '，含 ' + detail.join(' ') : '');
}

/** The face shows a name, not link syntax; the brackets and the hash live on in the tooltip. */
function bareName(label: string): string {
  return label.replace(/^\[\[(.*)\]\]$/, '$1').replace(/^#/, '');
}

function Dashboard({ cards, host, settings, start, editScope, reschedule, identity, navigate }: Props) {
  const [filter, setFilter] = useState('all');
  const [query, setQuery] = useState('');
  const [expanded, setExpanded] = useState(false);
  const [budget, setBudget] = useState<SessionBudget>(budgets[2]![1]);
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
  const topics = summarizeTopics(cards, settings, now);
  const { savedScopes } = settings;
  const ready = queue.items.length;
  const waiting = !ready && cards.some(card => !card.fsrsError && card.status === 'active' &&
    !resolveCardPolicy(card, settings).isPausedByScope &&
    (card.fsrs?.state === 'learning' || card.fsrs?.state === 'relearning'));
  const visible = topics.filter(t => (filter === 'all' || (filter === 'saved' ? t.kind === 'saved' : t.origin === filter))
    && t.label.toLowerCase().includes(query.trim().toLowerCase()))
    .sort((a, b) => Number(b.kind === 'saved') - Number(a.kind === 'saved')
      || b.dueCount + b.newCount - a.dueCount - a.newCount);
  function toggleVacation() {
    void host.updateSettings({ vacationMode: !vacation, vacationStartedAt: vacation ? null : new Date().toISOString() });
  }
  function replace(scopes: readonly SavedScope[]) {
    void host.updateSettings({ savedScopes: scopes });
  }
  return <>
    <section class="recraft-launch">
      <div class="recraft-row recraft-between">
        <span class="recraft-caption"><Icon name="sun" />
          {now.toLocaleDateString('zh-CN', { month: 'long', day: 'numeric' })} · {now.toLocaleDateString('zh-CN', { weekday: 'long' })}
        </span>
        <button class="recraft-quiet" aria-pressed={vacation} onClick={toggleVacation}>
          <Icon name="pause-circle" />{vacation ? '退出假期' : '假期模式'}
        </button>
      </div>
      <h1>{vacation ? '复习已暂停' : ready ? '今日聚焦' : !cards.length ? '从第一张卡片开始' :
        waiting ? '稍后再巩固' : '今天的复习已完成'}</h1>
      {vacation ? <p>假期中，复习记录会为你保留。</p> : ready ? <div class="recraft-counts">
        {([['due', '到期', queue.dueReviewCount], ['short', '短期巩固', queue.shortTermCount],
          ['new', '新卡', queue.newCardCount]] as const).map(([status, label, count]) =>
          <button key={status} onClick={() => navigate('browse', { status })}>{label}<b>{count}</b></button>)}
      </div> : <p>{!cards.length ? '新建一张问答卡，或在笔记里选中文字创建卡片。' :
        waiting ? '短期复习还未到时间，也可以提前巩固。' : '没有到期的卡片，可以整理草稿或添加新卡。'}</p>}
      <div class="recraft-row recraft-between recraft-start">
        {vacation ? <button class="mod-cta" onClick={toggleVacation}>恢复复习</button>
          : ready || waiting ? <>
            <div class="recraft-switch" role="group" aria-label="本轮复习上限">{budgets.map(([label, option]) =>
              <button key={label} aria-pressed={option === budget} onClick={() => setBudget(option)}>{label}</button>)}</div>
            <button class="mod-cta" onClick={() => start({ scope: { kind: 'all' }, budget, label: '全部主题' })}>
              {ready ? '开始复习' : '查看巩固队列'}<Icon name="arrow-right" />
            </button>
          </> : <button class="mod-cta" onClick={() => host.createCard()}><Icon name="plus" />新建卡片</button>}
      </div>
    </section>
    {queue.overdueReviewCount > 0 && <div class="recraft-row recraft-between recraft-note">
      前几天还有 {queue.overdueReviewCount} 张待复习
      <button disabled={vacation} onClick={reschedule}>分摊到未来几天<Icon name="arrow-right" /></button>
    </div>}
    {!!unregistered.length && <div class="recraft-row recraft-between recraft-note">
      {unregistered.length} 篇笔记有卡片状态但缺少 ID，暂不参与复习
      <button onClick={identity}>处理<Icon name="arrow-right" /></button>
    </div>}
    {!!conflicts.length && <div class="recraft-row recraft-between recraft-note">
      {conflicted} 张卡片的 ID 与另一张重复
      <button onClick={identity}>处理<Icon name="arrow-right" /></button>
    </div>}
    {!!damaged.length && <section class="recraft-note">
      以下卡片的调度信息需要修复，已暂时移出复习队列。
      {damaged.map(card => <div key={card.path} class="recraft-row recraft-between">
        <span>{card.path}</span><button onClick={() => void host.openCardForEdit(card.path)}>打开修复</button>
      </div>)}
    </section>}
    <section>
      <div class="recraft-row recraft-between recraft-section-title">
        <h2>按主题复习</h2>
        <div class="recraft-row recraft-topic-tools">
          <label class="recraft-search">
            <Icon name="search" />
            <input type="search" aria-label="搜索主题" placeholder="搜索主题" value={query}
              onInput={e => setQuery(e.currentTarget.value)} />
          </label>
          <button onClick={() => editScope()}><Icon name="plus" />新建范围</button>
        </div>
      </div>
      {(topics.length > 6 || filter !== 'all') && <div class="recraft-row recraft-filters">
        {([['all', '全部'], ['saved', '已保存'], ['link', '双链'], ['tag', '标签']] as const).map(([id, label]) =>
          <button key={id} aria-pressed={id === filter} onClick={() => { setFilter(id); setExpanded(false); }}>{label}</button>)}
      </div>}
      {!visible.length && <p class="recraft-muted">{topics.length ? '没有匹配的主题。' : '卡片里的双链和标签会自动汇集在这里。'}</p>}
      <div class="recraft-topics">
        {visible.slice(0, expanded || query ? undefined : 6).map(topic => {
          const saved = topic.kind === 'saved' ? savedScopes.find(item => item.id === topic.id) : undefined;
          const due = topic.dueCount + topic.newCount;
          const browse = () => navigate('browse', {
            topic: topic.kind + ':' + (saved ? topic.id : topic.label), status: 'active',
          });
          const setPaused = (paused: boolean) => replace(savedScopes.map(item =>
            item.id === topic.id ? { ...item, paused } : item));
          const source = topicSource(topic, saved);
          return <article key={topic.kind + ':' + topic.id}
            class={'recraft-topic' + (topic.paused ? ' is-paused' : '')
              + (topic.priority === 'high' ? ' is-priority' : '')}>
            <div class="recraft-topic-head">
              <strong title={source}>{bareName(topic.label)}</strong>
              {topic.paused && <span class="recraft-pill is-paused">已暂停</span>}
              <button class="recraft-topic-more" aria-label={'更多操作：' + topic.label}
                onClick={event => showMenu(event.currentTarget, event, [{ title: source, disabled: true },
                  ...(saved ? [
                    { title: topic.paused ? '恢复范围' : '暂停范围', icon: topic.paused ? 'play' : 'pause',
                      onClick: () => setPaused(!topic.paused) },
                    { title: '编辑', icon: 'pencil-line', onClick: () => editScope(saved) },
                    { title: '删除范围', icon: 'trash-2', warning: true, onClick: () => setDeleting(topic.id) },
                  ] : [{
                    title: '保存为复习范围', icon: 'bookmark-plus',
                    onClick: () => replace([...savedScopes, {
                      id: createScopeId(), name: topicName(topic),
                      rule: topic.origin === 'link' ? { links: [topic.label] } : { tags: [topic.label] },
                      priority: 'normal', paused: false,
                    }]),
                  }]),
                ])}><Icon name="ellipsis" /></button>
            </div>
            {/* Only a custom scope explains itself: its name alone cannot say what it holds. */}
            {saved && topic.origin === 'custom' && <div class="recraft-topic-sub">
              <span>{origins.custom}</span>
              {scopeRuleParts(saved.rule).map(part => <span class="recraft-tag" key={part}>{part}</span>)}
            </div>}
            <div class={'recraft-topic-foot' + (deleting === topic.id ? ' is-confirming' : '')}>
              {deleting === topic.id ? <>
                <span class="recraft-topic-confirm">删除「{topic.label}」？</span>
                <div class="recraft-topic-actions">
                  <button onClick={() => { replace(savedScopes.filter(item => item.id !== topic.id)); setDeleting(undefined); }}>
                    确认删除
                  </button>
                  <button onClick={() => setDeleting(undefined)}>取消</button>
                </div>
              </> : <>
                <p class="recraft-topic-stat"><b class={due ? 'is-due' : undefined}>{due}</b> 张待复习
                  <span class="recraft-topic-total">共 {topic.activeCount} 张</span></p>
                <div class="recraft-topic-actions">
                  <button class="recraft-topic-link" onClick={browse}>浏览</button>
                  {/* An idle topic says so with its zero and offers nothing to press; only a due count earns an action. */}
                  {!vacation && (topic.paused
                    ? <button class="recraft-topic-start" onClick={() => setPaused(false)}>恢复复习<Icon name="arrow-right" /></button>
                    : due ? <button class="recraft-topic-start"
                      onClick={() => start({ label: topicName(topic), budget, scope: topicScope(topic) })}>
                      开始复习<Icon name="arrow-right" /></button> : null)}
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
