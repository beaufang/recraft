import { useState } from 'preact/hooks';
import type { ComponentChildren } from 'preact';
import {
  buildReviewQueue, summarizeTopics, type SavedScope, type SessionBudget,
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
  const drafts = cards.filter(card => card.status === 'draft').length;
  const rewrites = cards.filter(card => card.status === 'rewrite').length;
  return <main class="recraft-stage recraft-column" key={tab}>
    <header>
      <div class="recraft-row recraft-between">
        <h1>Recraft</h1>
        <div class="recraft-row">
          <button onClick={() => host.openCreateCardModal()}>新建卡片</button>
          <button onClick={() => void host.copyAiSpec()}>复制 AI 规范</button>
        </div>
      </div>
      <nav class="recraft-row">
        <button aria-current={tab === 'hub' ? 'page' : undefined} onClick={() => navigate('hub')}>复习主页</button>
        <button aria-current={tab === 'drafts' ? 'page' : undefined} onClick={() => navigate('drafts')}>草稿审阅 ({drafts})</button>
        <button aria-current={tab === 'rewrite' ? 'page' : undefined} onClick={() => navigate('rewrite')}>待修订 ({rewrites})</button>
      </nav>
    </header>
    {children ?? <Dashboard {...props} drafts={drafts} rewrites={rewrites} />}
  </main>;
}

function Dashboard({ cards, host, settings, start, editScope, reschedule, drafts, rewrites }:
  Props & { drafts: number; rewrites: number }) {
  const [budget, setBudget] = useState<SessionBudget>(budgets[2]![1]);
  const [deleting, setDeleting] = useState<string>();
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
  const metrics = [
    ['今日到期', queue.dueReviewCount], ['短期巩固', queue.shortTermCount], ['待学新卡', queue.newCardCount],
    ['草稿', drafts], ['待修订', rewrites],
  ];
  function toggleVacation() {
    void host.updateSettings({ vacationMode: !vacation, vacationStartedAt: vacation ? null : new Date().toISOString() });
  }
  function replace(scopes: readonly SavedScope[]) {
    void host.updateSettings({ savedScopes: scopes });
  }
  return <>
    {vacation && <div class="recraft-row recraft-between recraft-note">
      假期中，复习已暂停。卡片历史保持不变。
      <button onClick={toggleVacation}>恢复复习</button>
    </div>}
    {!!damaged.length && <section class="recraft-note">
      以下卡片的调度信息需要修复，已暂时移出复习队列。
      {damaged.map(card => <div key={card.path} class="recraft-row recraft-between">
        <span>{card.path}</span>
        <button onClick={() => void host.openCardForEdit(card.path)}>打开修复</button>
      </div>)}
    </section>}
    <dl class="recraft-metrics">{metrics.map(([name, count]) =>
      <div key={name}><dt>{name}</dt><dd>{count}</dd></div>)}</dl>
    <section class="recraft-launch">
      <div class="recraft-row" aria-label="会期预算">{budgets.map(([label, option]) =>
        <button key={label} aria-pressed={option === budget} onClick={() => setBudget(option)}>{label}</button>)}</div>
      <button class="mod-cta" disabled={vacation}
        onClick={() => start({ scope: { kind: 'all' }, budget, label: '全局混合' })}>开始全局混合会期</button>
      {!cards.length && <p class="recraft-muted">新建卡片，或在笔记属性中设置 sr_status 为 active 或 draft。</p>}
    </section>
    {queue.overdueReviewCount > 0 &&
      <div class={'recraft-row recraft-between ' + (queue.overdueReviewCount > settings.dailyRescheduleCap
        ? 'recraft-note' : 'recraft-muted')}>
        前几天还有 {queue.overdueReviewCount} 张待复习
        <button disabled={vacation} onClick={reschedule}>平滑摊薄</button>
      </div>}
    <section>
      <div class="recraft-row recraft-between">
        <h2>已保存的范围</h2><button onClick={() => editScope()}>+ 新建范围</button>
      </div>
      {!savedScopes.length && <p class="recraft-muted">按双链、标签、目录或属性组合出常用的复习范围。</p>}
      {savedScopes.map(scope => {
        const topic = topics.find(item => item.kind === 'saved' && item.id === scope.id);
        return <article key={scope.id} class="recraft-item">
          <div class="recraft-row"><strong>{scope.name}</strong>
            <span class="recraft-pill">{priorities[scope.priority]}</span>
            {topic?.desiredRetention && <span>目标 {Number((topic.desiredRetention * 100).toFixed(2))}%</span>}
            {scope.paused && '已暂停'}
          </div>
          {topic && <div class="recraft-muted">到期 {topic.dueCount} · 新卡 {topic.newCount} · 在池 {topic.activeCount}</div>}
          <div class="recraft-row">
            <button disabled={vacation || scope.paused} onClick={() =>
              start({ scope: { kind: 'saved', scopeId: scope.id }, label: scope.name, budget })}>进入复习</button>
            <button onClick={() => replace(savedScopes.map(item => item.id === scope.id
              ? { ...scope, paused: !scope.paused } : item))}>{scope.paused ? '恢复' : '暂停'}</button>
            <button onClick={() => editScope(scope)}>编辑</button>
            {deleting === scope.id ? <>
              <button onClick={() => replace(savedScopes.filter(item => item.id !== scope.id))}>确认删除范围</button>
              <button onClick={() => setDeleting(undefined)}>取消</button>
            </> : <button onClick={() => setDeleting(scope.id)}>删除</button>}
          </div>
        </article>;
      })}
    </section>
    {(['link', 'tag'] as const).map(kind => {
      const list = topics.filter(item => item.kind === kind);
      return <section key={kind}>
        <h2>{kind === 'link' ? '[[双链 / Categories]]' : '#标签'}</h2>
        {!list.length && <p class="recraft-muted">暂无主题</p>}
        {list.map(({ id, label, dueCount, newCount }) => {
          const name = kind === 'link' ? '[[' + label + ']]' : '#' + label;
          const rule = kind === 'link' ? { links: [label] } : { tags: [label] };
          const saved = savedTopics.has(kind + ':' + id);
          return <article key={id} class="recraft-row recraft-between recraft-item">
            <div><strong>{name}</strong><div class="recraft-muted">到期 {dueCount} · 新卡 {newCount}</div></div>
            <div class="recraft-row">
              <button disabled={vacation} onClick={() => start({ label: name, budget,
                scope: kind === 'link' ? { kind, target: label } : { kind, tag: label } })}>只刷此主题</button>
              <button disabled={saved} onClick={() => replace([...savedScopes, {
                id: createScopeId(), name, rule, priority: 'normal', paused: false,
              }])}>{saved ? '已保存' : '保存为 Scope'}</button>
            </div>
          </article>;
        })}
      </section>;
    })}
    <label class="recraft-row recraft-muted">
      <input type="checkbox" checked={vacation} onChange={toggleVacation} />全局假期模式
    </label>
  </>;
}
