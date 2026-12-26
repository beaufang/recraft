import { Icon } from './Icon';
import { Component } from 'obsidian';
import { useEffect, useState } from 'preact/hooks';
import type { ComponentChildren } from 'preact';
import {
  buildReviewQueue, resolveCardPolicy, summarizeTopics, type SavedScope, type SessionBudget,
} from '../../core';
import type { SessionOptions, WorkspaceProps, WorkspaceTab } from '../host';
import { createScopeId, priorities } from '../scopes';

const budgets: [string, SessionBudget][] = [
  ['5 分钟', { kind: 'minutes', limit: 5 }], ['10 分钟', { kind: 'minutes', limit: 10 }],
  ['10 张', { kind: 'count', limit: 10 }], ['20 张', { kind: 'count', limit: 20 }],
  ['不限', { kind: 'unlimited' }],
];

interface Props extends WorkspaceProps {
  tab: WorkspaceTab;
  navigate: (tab: WorkspaceTab) => void;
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

function Dashboard({ cards, host, settings, start, editScope, reschedule, navigate }: Props) {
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
  const vacation = settings.vacationMode;
  const queue = buildReviewQueue(cards, { ...settings, vacationMode: false }, now);
  const topics = summarizeTopics(cards, settings, now);
  const { savedScopes } = settings;
  const savedTopics = new Set(savedScopes.flatMap(({ rule }) => {
    if (rule.pathPrefixes?.length || Object.keys(rule.properties ?? {}).length) return [];
    const targets = [...(rule.links ?? []).map(link => 'link:' + link.replace(/^\[\[|\]\]$/g, '')),
      ...(rule.tags ?? []).map(tag => 'tag:' + tag.replace(/^#/, ''))];
    return targets.length === 1 ? targets.map(target => target.toLowerCase()) : [];
  }));
  const ready = queue.items.length;
  const waiting = !ready && cards.some(card => !card.fsrsError && card.status === 'active' &&
    !resolveCardPolicy(card, settings).isPausedByScope &&
    (card.fsrs?.state === 'learning' || card.fsrs?.state === 'relearning'));
  const visible = topics.filter(t => (filter === 'all' || filter === t.kind)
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
        <span>到期 <b>{queue.dueReviewCount}</b></span>
        <span>短期巩固 <b>{queue.shortTermCount}</b></span>
        <span>新卡 <b>{queue.newCardCount}</b></span>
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
    {!!damaged.length && <section class="recraft-note">
      以下卡片的调度信息需要修复，已暂时移出复习队列。
      {damaged.map(card => <div key={card.path} class="recraft-row recraft-between">
        <span>{card.path}</span><button onClick={() => void host.openCardForEdit(card.path)}>打开修复</button>
      </div>)}
    </section>}
    <section>
      <div class="recraft-row recraft-between recraft-section-title">
        <h2>按主题复习</h2>
        <div class="recraft-row">
          {(topics.length > 6 || query) && <input type="search" aria-label="搜索主题" placeholder="搜索主题" value={query}
            onInput={e => setQuery(e.currentTarget.value)} />}
          <button onClick={() => editScope()}><Icon name="plus" />新建范围</button>
        </div>
      </div>
      {(topics.length > 6 || filter !== 'all') && <div class="recraft-row recraft-filters">
        {([['all', '全部'], ['saved', '已保存'], ['link', '双链'], ['tag', '标签']] as const).map(([id, label]) =>
          <button key={id} aria-pressed={id === filter} onClick={() => { setFilter(id); setExpanded(false); }}>{label}</button>)}
      </div>}
      {!visible.length && <p class="recraft-muted">{topics.length ? '没有匹配的主题。' : '卡片里的双链和标签会自动汇集在这里。'}</p>}
      <div class="recraft-topics">
        {visible.slice(0, expanded ? undefined : 6).map(({ kind, id, label, dueCount, newCount, activeCount, desiredRetention }) => {
          const scope = kind === 'saved' ? savedScopes.find(item => item.id === id) : undefined;
          const name = kind === 'link' ? '[[' + label + ']]' : kind === 'tag' ? '#' + label : label;
          const saved = savedTopics.has(kind + ':' + id);
          const count = dueCount + newCount;
          return <article class="recraft-topic" key={kind + ':' + id}>
            <button class="recraft-topic-open" disabled={vacation || scope?.paused || !count}
              onClick={() => start({ label: name, budget,
                scope: kind === 'link' ? { kind, target: label } : kind === 'tag' ? { kind, tag: label } : { kind, scopeId: id } })}>
              <span class="recraft-topic-name"><Icon name={scope ? 'bookmark' : kind === 'link' ? 'link-2' : 'hash'} />
                <strong>{label}</strong></span>
              <span class="recraft-topic-info">
                {scope?.paused ? '已暂停' : count ? count + ' 张待复习' : '暂无到期'} · 共 {activeCount} 张
              </span>
              {scope && <span class="recraft-muted">{priorities[scope.priority]}
                {desiredRetention && ' · 目标 ' + Number((desiredRetention * 100).toFixed(2)) + '%'}</span>}
            </button>
            {scope ? <div class="recraft-row recraft-manage">
              {deleting === id ? <>
                <button onClick={() => { replace(savedScopes.filter(item => item.id !== id)); setDeleting(undefined); }}>确认删除范围</button>
                <button onClick={() => setDeleting(undefined)}>取消</button>
              </> : <>
                <button onClick={() => replace(savedScopes.map(item => item.id === id
                  ? { ...scope, paused: !scope.paused } : item))}>{scope.paused ? '恢复' : '暂停'}</button>
                <button onClick={() => editScope(scope)}>编辑</button>
                <button aria-label="删除范围" onClick={() => setDeleting(id)}><Icon name="trash-2" /></button>
              </>}
            </div> : <button class="recraft-bookmark" aria-label={saved ? '已保存' : '保存为复习范围'} disabled={saved}
              onClick={() => replace([...savedScopes, {
                id: createScopeId(), name, rule: kind === 'link' ? { links: [label] } : { tags: [label] },
                priority: 'normal', paused: false,
              }])}><Icon name={saved ? 'bookmark-check' : 'bookmark-plus'} /></button>}
          </article>;
        })}
      </div>
      {visible.length > 6 && <button onClick={() => setExpanded(!expanded)}>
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
