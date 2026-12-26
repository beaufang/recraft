import { useMemo, useRef, useState } from 'preact/hooks';
import type { AdHocScope, CardRecord } from '../../core';
import type { BrowseFilter, WorkspaceProps } from '../host';
import { useShortcuts } from '../useShortcuts';
import { markdownProps, useCardContent } from './CardContent';
import { formatCreated } from '../format';
import { Icon } from './Icon';
import { MarkdownBlock } from './MarkdownBlock';
import { CardAnswer, CardGallery, statuses } from './CardGallery';
import { buckets, sortNames, useBrowseCards, type SortField } from './useBrowseCards';

export function BrowseView(props: WorkspaceProps & { home: () => void; initialFilter?: BrowseFilter }) {
  const { cards, settings, home, initialFilter } = props;
  const [status, setStatus] = useState<string>(initialFilter?.status ?? '');
  const [topic, setTopic] = useState(initialFilter?.topic ?? '');
  const [layout, setLayout] = useState<'cards' | 'list'>('cards');
  const [single, setSingle] = useState(false);
  const [filtering, setFiltering] = useState(!!initialFilter);
  const [folder, setFolder] = useState('');
  const [query, setQuery] = useState('');
  const [sort, setSort] = useState<SortField>('created');
  const [descending, setDescending] = useState(true);
  const [path, setPath] = useState('');
  const topics = useMemo(() => {
    const result = new Map<string, { label: string; scope: AdHocScope }>();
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
  }, [cards, settings.savedScopes]);
  const scope = topics.get(topic)?.scope;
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
  const { list, searching } = useBrowseCards(props, { scope, status, folder, query, sort, descending });
  const count = [scope, status, folder].filter(Boolean).length;
  function clearFilters() {
    setStatus('');
    setTopic('');
    setFolder('');
    setQuery('');
    setPath('');
  }
  const index = Math.max(0, list.findIndex(card => card.path === path));
  const current = list[index];
  function openOriginal() {
    if (current) void props.host.openOriginal(current.path);
  }
  function move(step: number) {
    const next = list[index + step];
    if (next) setPath(next.path);
  }
  return <main class="recraft-session recraft-browser">
    <header class="recraft-row recraft-browse-head">
      <button onClick={single ? () => setSingle(false) : home}>
        <Icon name="arrow-left" />返回
      </button>
      <div class="recraft-layout" role="group" aria-label="浏览方式">
        {([['cards', '卡片', 'layout-grid'], ['list', '列表', 'list'], ['single', '单卡', 'square']] as const)
          .map(([id, label, icon]) => <button key={id} aria-pressed={single ? id === 'single' : id === layout}
            disabled={id === 'single' && !current} onClick={() => {
              if (id !== 'single') setLayout(id);
              setSingle(id === 'single');
            }}><Icon name={icon} />{label}</button>)}
      </div>
      <div class="recraft-row recraft-filters-browse">
        <label class="recraft-search">
          <Icon name="search" />
          <input type="search" aria-label="搜索问题、文件名或标签" title="搜索问题、文件名或标签" placeholder="搜索卡片"
            value={query} onInput={event => { setQuery(event.currentTarget.value); setPath(''); }} />
        </label>
        <button class="recraft-outline recraft-filter-toggle" aria-expanded={filtering}
          onClick={() => setFiltering(!filtering)}><Icon name="sliders-horizontal" />筛选{count > 0 && ' ' + count}</button>
        <div class="recraft-select recraft-sort">
          <Icon name="arrow-up-down" />
          <select aria-label="排序依据" value={sort} onChange={event => {
            const value = event.currentTarget.value as SortField;
            setSort(value);
            setDescending(value === 'created' || value === 'modified');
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
            {Object.entries(buckets).map(([id, name]) => <option key={id} value={id}>{name}</option>)}
            {Object.entries(statuses).map(([id, name]) => <option key={id} value={id}>{name}</option>)}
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
        <button class="recraft-clear" disabled={!count && !query} onClick={clearFilters}>清除</button>
      </div>}
    </header>
    {current && <CardGallery {...props} key={JSON.stringify([topic, status, folder, query])} list={list}
      hidden={single} layout={layout} open={selected => { setPath(selected); setSingle(true); }} />}
    {current ? single && <BrowseCard key={JSON.stringify([current.path, topic, status, folder, query])} {...props}
      card={current} index={index} count={list.length} move={move} openOriginal={openOriginal} back={() => setSingle(false)} />
      : searching ? <section class="recraft-empty" role="status">正在搜索…</section>
      : <section class="recraft-empty">
        <h2>{cards.length ? '没有符合条件的卡片' : '还没有卡片'}</h2>
        {cards.length > 0 && <button class="mod-cta" onClick={clearFilters}>查看全部卡片</button>}
        <button onClick={home}>返回</button>
      </section>}
  </main>;
}

function BrowseCard(props: WorkspaceProps & {
  card: CardRecord; index: number; count: number; move: (step: number) => void; openOriginal: () => void; back: () => void;
}) {
  const { card, index, count, move } = props;
  const parsed = useCardContent(props, card);
  const [revealed, setRevealed] = useState(false);
  const touch = useRef<{ x: number; y: number } | null>(null);
  const block = markdownProps(props, card.path);
  const created = formatCreated(card.createdAt, new Date());
  const flip = () => setRevealed(value => !value);
  useShortcuts(props, key => {
    if (key === 'arrowleft') move(-1);
    else if (key === 'arrowright') move(1);
    else if (key === 'escape') props.back();
    else if (key === 'o') props.openOriginal();
    else if (key === 'a' && parsed) setRevealed(true);
    else if ((key === ' ' || key === 'enter') && parsed) flip();
    else return false;
    return true;
  });

  return <div class={'recraft-review is-browsing ' + (revealed ? 'is-revealed' : 'is-recalling')}>
    <div class="recraft-canvas" onTouchStart={event => {
      const start = event.touches[0];
      const target = event.target as Node;
      touch.current = start && event.touches.length === 1 && !(target.instanceOf(Element)
        && target.closest('a, button, input, pre, table, video, audio'))
        ? { x: start.clientX, y: start.clientY } : null;
    }} onTouchCancel={() => { touch.current = null; }} onTouchEnd={event => {
      const start = touch.current;
      touch.current = null;
      const end = event.changedTouches[0];
      if (!start || !end || event.touches.length) return;
      const dx = end.clientX - start.x;
      const dy = end.clientY - start.y;
      if (Math.abs(dx) >= 60 && Math.abs(dx) > 1.6 * Math.abs(dy)) move(dx < 0 ? 1 : -1);
    }}>
      <article class="recraft-reading">
        <div class="recraft-meta-row">
          <div class="recraft-caption recraft-meta" aria-live="polite">
            {index + 1} / {count}<span>{statuses[card.status]}</span>
            {created && <span>创建于 {created.label}</span>}
          </div>
          <button class="recraft-outline recraft-original" aria-keyshortcuts="O" onClick={props.openOriginal}>
            <Icon name="file-text" />查看原文<kbd>O</kbd>
          </button>
        </div>
        {parsed ? <>
          <MarkdownBlock {...block} markdown={parsed.question} className="recraft-question" />
          {revealed && <CardAnswer parsed={parsed} path={card.path} host={props.host} app={props.app} />}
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
  </div>;
}
