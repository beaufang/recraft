import { Icon } from './Icon';
import { Component } from 'obsidian';
import { useEffect, useState } from 'preact/hooks';
import type { ComponentChildren } from 'preact';
import {
  buildReviewQueue, resolveCardPolicy, summarizeTopics, type AdHocScope, type SavedScope, type SessionBudget,
  type TopicSummary,
} from '../../core';
import type { BrowseFilter, SessionOptions, WorkspaceProps, WorkspaceTab } from '../host';
import { statuses } from './CardGallery';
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
const originIcons = { tag: 'hash', link: 'link-2', custom: 'bookmark' } as const;

function topicScope(topic: TopicSummary): AdHocScope {
  if (topic.kind === 'saved') return { kind: 'saved', scopeId: topic.id };
  return topic.origin === 'link' ? { kind: 'link', target: topic.label } : { kind: 'tag', tag: topic.label };
}

function topicName(topic: TopicSummary): string {
  if (topic.kind === 'saved') return topic.label;
  return topic.origin === 'link' ? '[[' + topic.label + ']]' : '#' + topic.label;
}

function Dashboard({ cards, host, settings, start, editScope, reschedule, navigate }: Props) {
  const [filter, setFilter] = useState('all');
  const [query, setQuery] = useState('');
  const [expanded, setExpanded] = useState(false);
  const [budget, setBudget] = useState<SessionBudget>(budgets[2]![1]);
  const [deleting, setDeleting] = useState<string>();
  const [fixing, setFixing] = useState(false);
  const [showUnregistered, setShowUnregistered] = useState(false);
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
  async function fix(action: () => Promise<unknown>) {
    setFixing(true);
    try {
      await action();
    } finally {
      setFixing(false);
    }
  }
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
          <button key={status} onClick={() => navigate('browse', { status })}>
            {label}<b>{count}</b><Icon name="chevron-right" />
          </button>)}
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
    {!!unregistered.length && <section class="recraft-note">
      <div class="recraft-row recraft-between">
        <span>{unregistered.length} 篇笔记有卡片状态但缺少 ID，暂不参与复习</span>
        {unregistered.length > 1 && <button disabled={fixing}
          onClick={() => void fix(() => host.registerCards(unregistered.map(note => note.path)))}>全部补上 ID</button>}
      </div>
      <div class="recraft-note-rows">
        {unregistered.slice(0, showUnregistered ? undefined : 6).map(note => <div key={note.path} class="recraft-row recraft-between">
          <span class="recraft-row">{note.path}<span class="recraft-muted">{statuses[note.status]}</span></span>
          <span class="recraft-row">
            <button onClick={() => void host.openCardForEdit(note.path)}>打开</button>
            <button disabled={fixing} onClick={() => void fix(() => host.registerCards([note.path]))}>补上 ID</button>
          </span>
        </div>)}
        {unregistered.length > 6 && <button onClick={() => setShowUnregistered(!showUnregistered)}>
          {showUnregistered ? '收起' : '查看全部 ' + unregistered.length + ' 篇'}<Icon name={showUnregistered ? 'chevron-up' : 'chevron-down'} />
        </button>}
      </div>
    </section>}
    {!!conflicts.length && <section class="recraft-note">
      {conflicted} 张卡片的 ID 与另一张重复，复习记录会混在一起。复制出来的那一张应作为新卡片。
      {conflicts.map(group => <div key={group.id} class="recraft-note-rows">
        <span class="recraft-muted">{group.id}</span>
        {group.cards.map(card => <div key={card.path} class="recraft-row recraft-between">
          <span>{card.path}</span>
          <span class="recraft-row">
            <button onClick={() => void host.openCardForEdit(card.path)}>打开</button>
            <button disabled={fixing} onClick={() => void fix(() => host.renewCardId(card.path))}>作为新卡片</button>
          </span>
        </div>)}
      </div>)}
    </section>}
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
          return <article key={topic.kind + ':' + topic.id}
            class={'recraft-topic' + (saved ? ' is-saved' : '') + (topic.paused ? ' is-paused' : '')
              + (topic.priority === 'high' ? ' is-priority' : '')}>
            <div class="recraft-topic-head">
              <Icon name={originIcons[topic.origin]} /><strong>{topic.label}</strong>
              {saved && <span class="recraft-pill">已保存</span>}
              {topic.paused && <span class="recraft-pill is-paused">已暂停</span>}
            </div>
            <div class="recraft-topic-sub">
              <span>{origins[topic.origin]}</span>
              {topic.mergedTags?.map(tag => <span class="recraft-tag" key={tag}>#{tag}</span>)}
            </div>
            <p class="recraft-topic-stat"><b>{due}</b> 张待复习<span>共 {topic.activeCount} 张</span></p>
            <div class={'recraft-topic-foot' + (deleting === topic.id ? ' is-confirming' : '')}>
              {deleting === topic.id ? <>
                <span class="recraft-topic-confirm">删除「{topic.label}」？</span>
                <button onClick={() => { replace(savedScopes.filter(item => item.id !== topic.id)); setDeleting(undefined); }}>
                  确认删除
                </button>
                <button onClick={() => setDeleting(undefined)}>取消</button>
              </> : <>
                {vacation ? <span class="recraft-topic-quiet">假期中</span>
                  : topic.paused ? <button class="recraft-topic-start" onClick={() => setPaused(false)}>
                    <Icon name="play" />恢复复习</button>
                  : due ? <button class="recraft-topic-start"
                    onClick={() => start({ label: topicName(topic), budget, scope: topicScope(topic) })}>
                    开始复习<Icon name="arrow-right" /></button>
                  : <span class="recraft-topic-quiet">今天不用复习</span>}
                <button class="recraft-topic-link" onClick={browse}>浏览</button>
                <button class="recraft-topic-more" aria-label={'更多操作：' + topic.label}
                  onClick={event => showMenu(event.currentTarget, event, saved ? [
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
                  }])}><Icon name="ellipsis" /></button>
              </>}
            </div>
          </article>;
        })}
      </div>
      {visible.length > 6 && !query && <button onClick={() => setExpanded(!expanded)}>
        {expanded ? '收起' : '查看全部 ' + visible.length + ' 个主题'}<Icon name={expanded ? 'chevron-up' : 'chevron-down'} />
      </button>}
    </section>
    <section class="recraft-inboxes">
      {(['drafts', 'rewrite'] as const).map(tab => {
        const draft = tab === 'drafts';
        const list = cards.filter(c => c.status === (draft ? 'draft' : 'rewrite'));
        return <button key={tab} class="recraft-inbox" onClick={() => navigate(tab)}>
          <span class="recraft-row"><Icon name={draft ? 'inbox' : 'pencil-line'} />
            <strong>{draft ? '草稿待审' : '待修订'}</strong><small>{list.length}</small><Icon name="chevron-right" /></span>
          <span class="recraft-inbox-text">{list[0]?.title ?? (draft ? '没有待审的草稿' : '没有待修订的卡片')}</span>
          {list[0]?.note && <span class="recraft-muted">{list[0].note}</span>}
        </button>;
      })}
    </section>
  </>;
}
