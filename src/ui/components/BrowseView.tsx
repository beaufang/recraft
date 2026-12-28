import { Component } from 'obsidian';
import { useSwipe } from '../useSwipe';
import { useId, useMemo, useState, useRef, useLayoutEffect } from 'preact/hooks';
import { buildReviewQueue, mirroredTopic, projectKey, projectScope, resolveCardPolicy, type AdHocScope, type CardRecord } from '../../core';
import type { BrowseFilter, SessionOptions, WorkspaceProps, WorkspaceTab } from '../host';
import { useShortcuts } from '../useShortcuts';
import { markdownProps, useCardContent } from './CardContent';
import { formatCreated } from '../format';
import { WorkspaceHeader } from './HubView';
import { CreationTools, useProjects } from './CreationTools';
import { Icon } from './Icon';
import { MarkdownBlock } from './MarkdownBlock';
import { CardAnswer, CardGallery } from './CardGallery';
import { buckets, sortNames, useBrowseCards, type SortField } from './useBrowseCards';
import { CardActions, CardStar, statuses } from './CardActions';
import { ContextFacts } from './ContextFacts';
import { EmptyState } from './EmptyState';

export interface BrowseMemory {
  matches?: ReadonlySet<string>;
  topic?: string; status?: string; folder?: string; query?: string; sort?: SortField; descending?: boolean;
  onlyHigh?: boolean; filtering?: boolean; fullText?: boolean; layout?: 'cards' | 'list'; path?: string; single?: boolean; keep?: boolean;
}

export function BrowseView(props: WorkspaceProps & {
  home: () => void;
  memory?: BrowseMemory;
  start?: (options: SessionOptions) => void;
  navigate?: (tab: WorkspaceTab, filter?: BrowseFilter) => void;
}) {
  const { cards, settings, home, memory = {} } = props;
  const layoutLabel = useId();
  const [status, setStatus] = useState(memory.status ?? '');
  const [topic, setTopic] = useState(memory.topic ?? '');
  const [layout, setLayout] = useState<'cards' | 'list'>(memory.layout ?? 'cards');
  const [single, setSingle] = useState(memory.single ?? false);
  const [keep, setKeep] = useState(memory.keep ?? false);
  const [filtering, setFiltering] = useState(memory.filtering ?? false);
  const [folder, setFolder] = useState(memory.folder ?? '');
  const [query, setQuery] = useState(memory.query ?? '');
  const [onlyHigh, setOnlyHigh] = useState(memory.onlyHigh ?? false);
  const [fullText, setFullText] = useState(memory.fullText ?? false);
  const [sort, setSort] = useState<SortField>(memory.sort ?? 'due');
  const [descending, setDescending] = useState(memory.descending ?? false);
  const [path, setPath] = useState(memory.path ?? '');
  const search = useRef<HTMLInputElement>(null);
  const [now, setNow] = useState(() => new Date());
  useLayoutEffect(() => {
    const timer = new Component();
    timer.load();
    timer.registerInterval(window.setInterval(() => setNow(new Date()), 30_000));
    return () => timer.unload();
  }, []);
  useLayoutEffect(() => {
    Object.assign(memory, { topic, status, layout, single, keep, filtering, folder, query, sort, descending, fullText, onlyHigh, path });
  });
  useShortcuts(props, key => {
    if (single) return false;
    if (key === '/') search.current?.focus();
    else if (key === 'escape' && query) setQuery('');
    else return false;
    return true;
  });
  const topics = useMemo(() => {
    const result = new Map<string, { label: string; scope: AdHocScope }>();
    const projects = new Map<string, string>();
    for (const card of cards) for (const project of card.projects ?? []) projects.set(project.toLowerCase(), project);
    if (topic.startsWith('project:')) projects.set(topic.slice(8).toLowerCase(), topic.slice(8));
    for (const project of projects.values()) {
      result.set('project:' + project, { label: '项目 · ' + project, scope: projectScope(project, settings.savedScopes) });
    }
    for (const item of settings.savedScopes) {
      result.set('saved:' + item.id, { label: item.name, scope: { kind: 'saved', scopeId: item.id } });
    }
    for (const card of cards) {
      for (const tag of card.tags) result.set('tag:' + tag, { label: '#' + tag, scope: { kind: 'tag', tag } });
      for (const target of card.links) {
        result.set('link:' + target, { label: '[[' + target + ']]', scope: { kind: 'link', target } });
      }
    }
    return result;
  }, [cards, settings.savedScopes, topic]);
  const scope = useMemo(() => topics.get(topic)?.scope
    ?? (topic ? { kind: 'saved' as const, scopeId: '' } : undefined), [topic, topics]);
  const creationProjects = useProjects(props);
  const saved = topic.startsWith('saved:') ? settings.savedScopes.find(item => item.id === topic.slice(6)) : undefined;
  const project = topic.startsWith('project:') ? topic.slice(8)
    : saved && mirroredTopic(saved.rule)?.origin === 'project' ? saved.rule.projects?.[0] : undefined;
  // A project note can open an empty browser before its first card exists.
  const context = project ? creationProjects.values.get(projectKey(project)) ?? '[[' + project + ']]' : undefined;
  const tools = <CreationTools {...props} projects={creationProjects} context={context} />;
  const folders = useMemo(() => {
    const paths = new Set<string>();
    for (const card of cards) {
      if (!card.path.includes('/')) paths.add('/');
      for (let i = card.path.indexOf('/'); i >= 0; i = card.path.indexOf('/', i + 1)) {
        paths.add(card.path.slice(0, i + 1));
      }
    }
    return [...paths].sort();
  }, [cards]);
  const { list, searching } = useBrowseCards(props, { scope, status, folder, query, onlyHigh, fullText, sort, descending }, memory.matches, now);
  useLayoutEffect(() => {
    if (!searching) memory.matches = query.trim() ? new Set(list.map(card => card.path)) : undefined;
  }, [list, searching, query]);
  const eligible = useMemo(() => searching ? [] : buildReviewQueue(list, settings, now, { scope }).items,
    [list, settings, scope, searching, now]);
  function review() {
    if (!eligible.length || searching) return;
    props.start?.({ scope: scope ?? { kind: 'all' }, label: topics.get(topic)?.label ?? '筛选结果',
      selection: new Map(eligible.map(({ card }) => [card.path, card.id])), budget: { kind: 'unlimited' } });
  }
  const chips = [
    { label: topic && (topics.get(topic)?.label ?? '范围已移除'), remove: () => setTopic('') },
    { label: status && Object.entries({ ...buckets, ...statuses }).find(([id]) => id === status)?.[1], remove: () => setStatus('') },
    { label: folder === '/' ? '根目录' : folder, remove: () => setFolder('') },
    { label: onlyHigh ? '仅看重点' : '', remove: () => setOnlyHigh(false) },
    { label: fullText ? '含答案和提示' : '', remove: () => setFullText(false) },
    { label: query.trim(), remove: () => setQuery('') },
  ].filter(chip => chip.label);
  function order(field: SortField) {
    setDescending(sort === field ? !descending : field === 'created' || field === 'modified');
    setSort(field);
  }
  const count = [scope, status, folder, onlyHigh, fullText].filter(Boolean).length;
  function clearFilters() {
    setOnlyHigh(false);
    setFullText(false);
    setStatus('');
    setTopic('');
    setFolder('');
    setQuery('');
    setPath('');
  }
  const index = Math.max(0, list.findIndex(card => card.path === path));
  const current = list[index];
  useLayoutEffect(() => {
    if (single && !current) setSingle(false);
  }, [single, current]);
  function openOriginal() {
    if (current) void props.host.openOriginal(current.path);
  }
  function move(step: number) {
    const next = list[index + step];
    if (next) setPath(next.path);
  }
  return <main class="recraft-session recraft-browser">
    {!single && props.navigate && <WorkspaceHeader cards={cards} tab="browse" navigate={props.navigate} tools={tools} className="recraft-browser-nav" />}
    {!single && cards.length > 0 && <header class="recraft-row recraft-browse-head">
      {!props.navigate && <button onClick={home}>
        <Icon name="arrow-left" />返回
      </button>}
      <span hidden id={layoutLabel}>浏览方式</span>
      <div class="recraft-layout" role="group" aria-labelledby={layoutLabel}>
        {([['cards', '卡片', 'layout-grid'], ['list', '列表', 'list'], ['single', '单卡', 'square']] as const)
          .map(([id, label, icon]) => <button key={id} aria-pressed={single ? id === 'single' : id === layout}
            disabled={id === 'single' && !current} onClick={() => {
              if (id !== 'single') setLayout(id);
              else setPath(current?.path ?? '');
              setSingle(id === 'single');
            }}><Icon name={icon} />{label}</button>)}
      </div>
      {props.navigate && tools}
      <div class="recraft-row recraft-filters-browse">
        <label class="recraft-search">
          <Icon name="search" />
          <input type="search" aria-label="搜索问题、文件名或标签" title="搜索问题、文件名或标签" ref={search} placeholder="搜索卡片  /"
            onKeyDown={event => {
              if (event.key === 'Escape' && !event.isComposing) {
                event.preventDefault();
                event.stopPropagation();
                setQuery('');
                event.currentTarget.blur();
              }
            }}
            value={query} onInput={event => { setQuery(event.currentTarget.value); setPath(''); }} />
        </label>
        <button class="recraft-outline recraft-filter-toggle" aria-expanded={filtering}
          onClick={() => setFiltering(!filtering)}><Icon name="sliders-horizontal" />筛选{count > 0 && ' ' + count}</button>
        <div class="recraft-select recraft-sort-compact">
          <select aria-label="排序方式" value={sort + (descending ? '-' : '+')} onChange={event => {
            const value = event.currentTarget.value;
            setSort(value.slice(0, -1) as SortField);
            setDescending(value.endsWith('-'));
          }}>
            {Object.entries(sortNames).flatMap(([id, name]) => [
              <option value={id + '+'}>{name} ↑</option>, <option value={id + '-'}>{name} ↓</option>,
            ])}
          </select>
          <Icon name="chevron-down" />
        </div>
        <div class="recraft-select recraft-sort">
          <Icon name="arrow-up-down" />
          <select aria-label="排序依据" value={sort} onChange={event => {
            const value = event.currentTarget.value as SortField;
            order(value);
          }}>
            {Object.entries(sortNames).map(([id, name]) => <option key={id} value={id}>{name}</option>)}
          </select>
          <Icon name="chevron-down" />
        </div>
        <button class="recraft-outline recraft-direction" aria-label={descending ? '降序，切换为升序' : '升序，切换为降序'}
          onClick={() => setDescending(!descending)}>
          <Icon name={descending ? 'arrow-down' : 'arrow-up'} />
        </button>
      </div>
      {filtering && <div class="recraft-row recraft-filters-browse recraft-filter-panel">
        <div class="recraft-select">
          <select aria-label="浏览主题" value={scope ? topic : ''} onChange={e => {
            setTopic(e.currentTarget.value); setPath('');
          }}>
            <option value="">全部主题</option>
            {Array.from(topics, ([id, item]) => <option key={id} value={id}>{item.label}</option>)}
          </select>
          <Icon name="chevron-down" />
        </div>
        <div class="recraft-select">
          <select aria-label="卡片状态" value={status} onChange={e => {
            setStatus(e.currentTarget.value); setPath('');
          }}>
            <option value="">全部状态</option>
            <optgroup label="复习状态">
              {Object.entries(buckets).map(([id, name]) => <option key={id} value={id}>{name}</option>)}
            </optgroup>
            <optgroup label="生命周期">
              {Object.entries(statuses).map(([id, name]) => <option key={id} value={id}>{name}</option>)}
            </optgroup>
          </select>
          <Icon name="chevron-down" />
        </div>
        <div class="recraft-select">
          <select aria-label="所在目录" value={folder} onChange={event => {
            setFolder(event.currentTarget.value); setPath('');
          }}>
            <option value="">全部目录</option>
            {folders.map(value => <option key={value} value={value}>{value === '/' ? '根目录' : value}</option>)}
          </select>
          <Icon name="chevron-down" />
        </div>
        <label class="recraft-row recraft-only-high"><input type="checkbox" checked={onlyHigh}
          onChange={e => { setOnlyHigh(e.currentTarget.checked); setPath(''); }} />仅看重点</label>
        <label class="recraft-row recraft-fulltext"><input type="checkbox" checked={fullText}
          onChange={e => setFullText(e.currentTarget.checked)} />搜索答案和提示</label>
        {chips.length > 0 && <button class="recraft-clear" onClick={clearFilters}>清除全部</button>}
      </div>}
      {((!filtering && chips.length > 0) || searching) && <div class="recraft-row recraft-chips">
        {!filtering && chips.map(chip => <button title={chip.label} onClick={chip.remove}><span>{chip.label}</span><Icon name="x" /></button>)}
        {!filtering && chips.length > 0 && <button class="recraft-clear" onClick={clearFilters}>清除全部</button>}
        {searching && <span role="status">正在搜索…</span>}
      </div>}
    </header>}
    <CardGallery {...props} now={now} list={list} sort={sort} order={order} descending={descending}
      cursor={path} focus={setPath} searching={searching} review={review} eligible={props.start ? eligible.length : 0}
      hidden={single} layout={layout} open={selected => { setPath(selected); setSingle(true); }} />
    {current ? single && <BrowseCard key={current.path} {...props} keep={keep} setKeep={setKeep}
      card={current} index={index} count={list.length} move={move} openOriginal={openOriginal} back={() => setSingle(false)} />
      : !searching && <EmptyState icon={cards.length ? 'search-x' : 'layers'}
        title={cards.length ? '没有符合条件的卡片' : '还没有卡片'}
        description={cards.length ? '试试调整搜索词或清除当前筛选条件。' : '新建一张问答卡，保存为 Markdown 笔记，可随时编辑。'}>
        {cards.length > 0 ? <button class="mod-cta" onClick={clearFilters}>清除筛选</button>
          : <button class="mod-cta" onClick={() => props.host.createCard()}><Icon name="plus" />新建卡片</button>}
        <button class="recraft-outline" onClick={home}>返回</button>
      </EmptyState>}
  </main>;
}

function BrowseCard(props: WorkspaceProps & {
  keep: boolean; setKeep: (keep: boolean) => void;
  card: CardRecord; index: number; count: number; move: (step: number) => void; openOriginal: () => void; back: () => void;
}) {
  const { card, index, count, move } = props;
  const parsed = useCardContent(props, card);
  const [revealed, setRevealed] = useState(props.keep);
  const [hint, setHint] = useState(false);
  const [context, setContext] = useState(false);
  const edit = () => void props.host.openCardForEdit(card.path);
  const swipe = useSwipe(left => {
    const direction = props.settings.browseSwipe;
    if (direction !== 'off') move(left === (direction === 'normal') ? 1 : -1);
  });
  const block = markdownProps(props, card.path);
  const created = formatCreated(card.createdAt, new Date());
  const flip = () => setRevealed(value => !value);
  useShortcuts(props, key => {
    if (key === 'arrowleft') move(-1);
    else if (key === 'arrowright') move(1);
    else if (key === 'escape') props.back();
    else if (key === 'e') edit();
    else if (key === 'h' && parsed?.hint) setHint(!hint);
    else if (key === 'o') props.openOriginal();
    else if (key === 'a' && parsed) setRevealed(true);
    else if ((key === ' ' || key === 'enter') && parsed) flip();
    else return false;
    return true;
  });

  return <>
    <header class="recraft-row recraft-topbar recraft-single-head">
      <button onClick={props.back} aria-label="返回列表"><Icon name="arrow-left" /><span>返回列表</span></button>
      <span class="recraft-counter" aria-live="polite">{index + 1} / {count}</span>
      <div class="recraft-row">
        <CardStar card={card} host={props.host} />
        <button aria-keyshortcuts="O" aria-label="查看原文" title="查看原文 (O)" onClick={props.openOriginal}>
          <Icon name="file-text" /><span>查看原文</span><kbd>O</kbd>
        </button>
        <button onClick={edit} aria-label="编辑原卡" title="编辑原卡 (E)">
          <Icon name="square-pen" /><span>编辑</span><kbd>E</kbd>
        </button>
        <CardActions card={card} host={props.host} ready={!!parsed && !parsed.questionFromTitle} exclude={['edit', 'original']} />
      </div>
    </header>
    <div class={'recraft-review is-browsing ' + (revealed ? 'is-revealed' : 'is-recalling')}>
    <div class="recraft-canvas" {...swipe}>
      <article class="recraft-reading">
        <div class="recraft-meta-row">
          <div class="recraft-caption recraft-meta" aria-live="polite">
            <span>{statuses[card.status]}</span>
            {created && <span>创建于 {created.label}</span>}
          </div>
          <label class="recraft-row recraft-keep"><input type="checkbox" checked={props.keep} onChange={e => {
            props.setKeep(e.currentTarget.checked);
            if (e.currentTarget.checked) setRevealed(true);
          }} />保持展开</label>
        </div>
        {parsed ? <>
          <MarkdownBlock {...block} markdown={parsed.question} className="recraft-question" />
          {parsed.hint && (!revealed || hint) && <button class="recraft-outline recraft-browse-hint-btn" aria-pressed={hint} aria-expanded={hint}
            onClick={() => setHint(!hint)}>
            <Icon name="lightbulb" />{hint ? '收起提示' : '看提示'}<kbd>H</kbd></button>}
          {parsed.hint && hint && <div class="recraft-hint">
            <Icon name="lightbulb" /><MarkdownBlock {...block} markdown={parsed.hint} />
          </div>}
          {revealed && <CardAnswer parsed={parsed} path={card.path} host={props.host} app={props.app} />}
          {revealed && <button class="recraft-outline recraft-browse-context-btn" aria-expanded={context}
            onClick={() => setContext(!context)}>
            <Icon name="network" />来源与记忆状态<Icon name={context ? 'chevron-up' : 'chevron-down'} /></button>}
          {revealed && context && <ContextFacts {...props}
            retention={resolveCardPolicy(card, props.settings).effectiveRetention} />}
        </> : <p>{parsed === null ? '无法读取卡片，请切换到下一张。' : '正在读取…'}</p>}
      </article>
    </div>
    <footer class="recraft-browse-actions">
      <button class="recraft-outline" aria-keyshortcuts="ArrowLeft" disabled={!index} onClick={() => move(-1)}>
        <Icon name="chevron-left" />上一张
      </button>
      <button class="mod-cta" aria-keyshortcuts="Space A" disabled={!parsed} onClick={flip} aria-expanded={revealed}>
        {revealed ? '收起答案' : '显示答案'}<kbd>Space</kbd>
      </button>
      <button class="recraft-outline" aria-keyshortcuts="ArrowRight" disabled={index + 1 === count} onClick={() => move(1)}>
        下一张<Icon name="chevron-right" />
      </button>
    </footer>
    </div>
  </>;
}
