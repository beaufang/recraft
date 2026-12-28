import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { isCardDue, parseCardMarkdown, studyDay, type CardRecord, type CardStatus, type ParsedCard } from '../../core';
import type { WorkspaceProps } from '../host';
import { formatCreated } from '../format';
import { showMenu } from '../menu';
import { useShortcuts } from '../useShortcuts';
import { markdownProps, Sections, useCardContent } from './CardContent';
import { Icon } from './Icon';
import { MarkdownBlock } from './MarkdownBlock';
import { CardActions, CardStar, changeStatus, statuses, transitions } from './CardActions';
import type { SortField } from './useBrowseCards';

export function memoryLabel(card: CardRecord, now: Date, hour: number) {
  if (card.fsrsError) return '需修复';
  if (card.status !== 'active') return '';
  const state = card.fsrs;
  if (!state || state.state === 'new') return '新卡';
  const days = studyDay(new Date(state.due), hour) - studyDay(now, hour);
  if (isCardDue(state, now, hour)) return days < 0 ? '逾期 ' + -days + ' 天' : '今天到期';
  return days > 0 ? days + ' 天后' : '稍后巩固';
}

export function CardAnswer({ parsed, path, host, app }: Pick<WorkspaceProps, 'host' | 'app'> & {
  parsed: ParsedCard; path: string;
}) {
  return <section class="recraft-analysis">
    {parsed.keyPoints.length > 0 && <MarkdownBlock {...markdownProps({ app, host }, path)}
      markdown={parsed.keyPoints.map(point => '- ' + point).join('\n')} />}
    <Sections app={app} host={host} path={path} items={parsed.sections} />
    {!parsed.sections.length && !parsed.keyPoints.length && <p class="recraft-muted">这张卡还没有答案。</p>}
  </section>;
}

const batch = 20;
const track = 4;

/** Spans 4px grid tracks for a tile of the given height; equal values are skipped so nothing re-enters. */
function fitTile(tile: HTMLElement, height: number): void {
  if (height <= 0) return;
  const span = String(Math.ceil(height / track));
  if (span !== tile.style.getPropertyValue('--rc-span')) tile.style.setProperty('--rc-span', span);
}

interface GalleryProps extends WorkspaceProps {
  now: Date;
  list: readonly CardRecord[];
  layout: 'cards' | 'list';
  hidden: boolean;
  eligible: number;
  review: () => void;
  searching: boolean;
  cursor: string;
  focus: (path: string) => void;
  sort: SortField;
  descending: boolean;
  order: (field: SortField) => void;
  open: (path: string) => void;
}

export function CardGallery(props: GalleryProps) {
  const { list, layout, hidden } = props;
  const [limit, setLimit] = useState(batch);
  const [expand, setExpand] = useState(false);
  const [exceptions, setExceptions] = useState<Set<string>>(() => new Set());
  const scroller = useRef<HTMLDivElement>(null);
  const more = useRef<HTMLButtonElement>(null);
  const position = useRef(0);
  const collection = useRef<HTMLDivElement>(null);
  const [checked, setChecked] = useState<CardRecord[]>([]);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [undoItems, setUndoItems] = useState<{ path: string; id: string; fromStatus: CardStatus; toStatus: CardStatus; note: string }[]>([]);
  const selected = new Map(checked.map(item => [item.path, item]));
  const chosen = list.filter(card => selected.get(card.path)?.id === card.id);
  useEffect(() => {
    if (layout !== 'list' || hidden) setChecked([]);
    else if (!props.searching) setChecked(items => {
      if (!items.length) return items;
      const live = new Map(list.map(card => [card.path, card]));
      return items.filter(item => {
        const card = live.get(item.path);
        return card?.id === item.id && card.status === item.status;
      });
    });
  }, [layout, hidden, list, props.searching]);
  useEffect(() => {
    if (!message) return;
    const id = window.setTimeout(() => { setMessage(''); setUndoItems([]); }, undoItems.length ? 8000 : 4000);
    return () => window.clearTimeout(id);
  }, [message, undoItems]);

  async function apply(status: CardStatus) {
    if (busy || props.searching) return;
    setBusy(true);
    let changed = 0;
    let failed = 0;
    let skipped = 0;
    const reverted: { path: string; id: string; fromStatus: CardStatus; toStatus: CardStatus; note: string }[] = [];
    try {
      for (const card of chosen) {
        const before = selected.get(card.path);
        if (!before || before.status === status) continue;
        if (status === 'active') {
          const source = await props.host.readCardMarkdown(before.path);
          const parsed = source === null ? null : parseCardMarkdown(source, {
            fallbackTitle: before.title, questionOverride: before.questionOverride,
            headingAliases: props.settings.headingAliases,
          });
          if (!parsed || parsed.questionFromTitle) {
            skipped++;
            continue;
          }
        }
        if (await changeStatus(props.host, before, status)) {
          changed++;
          reverted.push({ path: before.path, id: before.id, fromStatus: before.status, toStatus: status, note: before.note ?? '' });
        } else failed++;
      }
      const notes = [
        changed > 0 ? '已处理 ' + changed + ' 张' : '',
        skipped > 0 ? skipped + ' 张缺少问题，未加入复习' : '',
        failed > 0 ? failed + ' 张未更改，请核对后重试' : '',
      ].filter(Boolean);
      setUndoItems(reverted);
      setMessage(notes.join('，') || '状态已是最新');
      setChecked([]);
    } finally {
      setBusy(false);
    }
  }

  async function undoBatch() {
    if (busy || !undoItems.length) return;
    setBusy(true);
    let restored = 0;
    try {
      for (const item of undoItems) {
        if (await props.host.updateCardStatus(item.path, item.fromStatus, item.note || undefined, {
          id: item.id, status: item.toStatus, note: item.toStatus === 'active' ? '' : item.note,
        })) restored++;
      }
      setUndoItems([]);
      setMessage(restored ? '已撤销 ' + restored + ' 张卡片的状态更改' : '未能撤销，请检查卡片状态');
    } finally {
      setBusy(false);
    }
  }
  const index = list.findIndex(card => card.path === props.cursor);
  const visible = Math.max(limit, index + 1);
  const moreAvailable = visible < list.length;
  const dateField = props.sort === 'modified' ? 'modified' : 'created';
  function heading(field: SortField, label: string) {
    return <button onClick={() => props.order(field)}>{label}
      {props.sort === field && <Icon name={props.descending ? 'arrow-down' : 'arrow-up'} />}</button>;
  }

  function toggleAll() {
    setExpand(!expand);
    setExceptions(new Set());
  }
  useShortcuts(props, key => {
    if (hidden || !list.length) return false;
    if (key === 'a') toggleAll();
    else if (key === 'j' || key === 'k' || key === 'arrowdown' || key === 'arrowup') {
      const step = key === 'j' || key === 'arrowdown' ? 1 : -1;
      const next = list[Math.min(list.length - 1, Math.max(0, index + step))];
      if (next) props.focus(next.path);
    } else if (key === ' ' && props.cursor && index >= 0) toggle(props.cursor);
    else if (key === 'enter' && index >= 0) props.open(props.cursor);
    else return false;
    return true;
  });

  useLayoutEffect(() => {
    const el = scroller.current;
    if (el && !hidden) el.scrollTop = position.current;
  }, [hidden]);

  useLayoutEffect(() => {
    if (hidden || index < 0) return;
    const tile = collection.current?.children[index] as HTMLElement | undefined;
    tile?.focus({ preventScroll: true });
    tile?.scrollIntoView?.({ block: 'nearest' });
  }, [hidden, props.cursor, layout]);

  // Tile spans follow DOM changes before paint: mounting, revealing and Markdown rendering.
  // Writing them from a ResizeObserver callback resized the collection while its notifications
  // were still being delivered, which the browser reports as an observer loop on every mount.
  useLayoutEffect(() => {
    const el = collection.current;
    if (!el || layout !== 'cards' || typeof MutationObserver === 'undefined') return;
    const measure = () => {
      const tiles = Array.from(el.children) as HTMLElement[];
      const heights = tiles.map(tile => tile.offsetHeight);
      tiles.forEach((tile, index) => fitTile(tile, heights[index] ?? 0));
    };
    measure();
    const observer = new MutationObserver(measure);
    observer.observe(el, { childList: true, subtree: true });
    return () => observer.disconnect();
  }, [layout]);

  useEffect(() => {
    const el = scroller.current;
    const button = more.current;
    if (hidden || !el || !button || typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver(entries => {
      if (entries.some(entry => entry.isIntersecting)) setLimit(visible + batch);
    }, { root: el, rootMargin: '320px' });
    observer.observe(button);
    return () => observer.disconnect();
  }, [hidden, moreAvailable, visible]);

  function toggle(path: string) {
    setExceptions(previous => {
      const next = new Set(previous);
      if (!next.delete(path)) next.add(path);
      return next;
    });
  }

  const actions: [CardStatus, string, string][] = transitions.filter(([status]) =>
    chosen.some(card => card.status !== status)).map(([status, title, icon]) => [status, title, icon]);
  const inactive = chosen.filter(card => card.status !== 'active');
  if (inactive.length) actions.unshift(['active', inactive.every(card => card.status === 'draft') ? '加入复习' : '恢复复习', 'play']);

  return <>
    <div hidden={hidden || !list.length} class="recraft-gallery">
      <div class="recraft-row recraft-between recraft-gallery-summary">
        <span>共 {list.length} 张</span>
        {!!props.eligible && <button class="recraft-quick-review" onClick={props.review}>
          <Icon name="play" />可复习 {props.eligible} 张</button>}
        <button aria-keyshortcuts="A" onClick={toggleAll}>
          <Icon name={expand ? 'chevrons-down-up' : 'chevrons-up-down'} />{expand ? '全部收起' : '全部展开'}<kbd>A</kbd>
        </button>
      </div>
      <div class="recraft-gallery-scroll" ref={scroller} onScroll={event => {
        if (!hidden) position.current = event.currentTarget.scrollTop;
      }}>
        {layout === 'list' && <div class="recraft-list-head">
          <input type="checkbox" aria-label="选择全部结果" disabled={busy || props.searching}
            checked={chosen.length === list.length} onChange={() => {
              setChecked(chosen.length === list.length ? [] : [...list]);
              setMessage('');
            }} />
          {heading('name', '问题')}{heading('status', '状态')}{heading('due', '记忆状态')}
          {heading(dateField, dateField === 'modified' ? '修改时间' : '创建时间')}
        </div>}
        <div ref={collection} class={'recraft-collection is-' + layout}>
          {list.slice(0, visible).map(card => <GalleryItem key={card.path} {...props} card={card}
            selected={selected.get(card.path)?.id === card.id} disabled={busy || props.searching}
            choose={() => {
              setMessage('');
              setChecked(items => selected.has(card.path) ? items.filter(c => c.path !== card.path) : [...items, card]);
            }}
            contentRevision={props.host.getCardRevision(card.path)} revealed={expand !== exceptions.has(card.path)}
            toggle={() => toggle(card.path)} open={() => {
              position.current = scroller.current?.scrollTop ?? 0;
              props.open(card.path);
            }} />)}
        </div>
        {moreAvailable && <button class="recraft-load-more" ref={more} onClick={() => setLimit(visible + batch)}>
          加载更多
        </button>}
      </div>
    </div>
    {!hidden && layout === 'list' && (chosen.length > 0 || busy ? <div class="recraft-row recraft-batch">
      <label class="recraft-row recraft-batch-select">
        <input type="checkbox" aria-label="切换全选" disabled={busy || props.searching}
          checked={chosen.length === list.length} onChange={() => {
            setChecked(chosen.length === list.length ? [] : [...list]);
            setMessage('');
            setUndoItems([]);
          }} />
        <span>{busy ? '处理中…' : '已选 ' + chosen.length + ' 张'}</span>
      </label>
      {actions.map(([status, label]) => <button class="recraft-batch-action recraft-batch-direct"
        disabled={busy || props.searching} key={status} onClick={() => void apply(status)}>{label}</button>)}
      <button class="recraft-batch-action recraft-batch-menu" disabled={busy || props.searching} aria-haspopup="menu"
        onClick={event => showMenu(event.currentTarget, event, actions.map(([status, title, icon]) => ({
          title, icon, onClick: () => void apply(status),
        })))}>更改状态<Icon name="chevron-down" /></button>
      <button disabled={busy} onClick={() => setChecked([])}>取消</button>
    </div> : message && <div class="recraft-row recraft-batch is-status" role="status" aria-live="polite">
      <span>{message}</span>
      {undoItems.length > 0 && <button class="recraft-batch-action" disabled={busy} onClick={() => void undoBatch()}>
        <Icon name="undo-2" />撤销
      </button>}
      <button aria-label="关闭提示" onClick={() => { setMessage(''); setUndoItems([]); }}><Icon name="x" /></button>
    </div>)}
  </>;
}

function GalleryItem(props: WorkspaceProps & {
  now: Date; sort: SortField; selected: boolean; disabled: boolean; choose: () => void;
  card: CardRecord; layout: GalleryProps['layout']; revealed: boolean; toggle: () => void; open: () => void;
}) {
  const { card, host, app, layout, revealed, toggle, open, now } = props;
  const parsed = useCardContent(props, card);
  const tile = useRef<HTMLElement>(null);
  const folder = card.path.split('/').slice(-2, -1)[0];
  const memory = memoryLabel(card, now, props.settings.dayRolloverHour);
  const modified = props.sort === 'modified';
  const created = layout === 'list' || modified || props.sort === 'created'
    ? formatCreated(modified ? card.modifiedAt : card.createdAt, now) : null;

  // Size changes that come without a DOM mutation, such as an image that finishes loading.
  useLayoutEffect(() => {
    const el = tile.current;
    if (!el || layout !== 'cards' || typeof ResizeObserver === 'undefined') return;
    // Pane resizing can change the column count. Wait until resize delivery has
    // finished before changing grid spans, including in a detached window.
    const win = el.ownerDocument.defaultView;
    if (!win) return;
    let frame: number | undefined;
    const observer = new ResizeObserver(() => {
      if (frame !== undefined) return;
      frame = win.requestAnimationFrame(() => {
        frame = undefined;
        fitTile(el, el.offsetHeight);
      });
    });
    observer.observe(el, { box: 'border-box' });
    return () => {
      observer.disconnect();
      if (frame !== undefined) win.cancelAnimationFrame(frame);
    };
  }, [layout]);

  const status = <span class={'recraft-status is-' + card.status} title={statuses[card.status]}>{statuses[card.status]}</span>;
  const facts = <>
    {(layout === 'list' || !created) && <span class="recraft-memory">{memory}</span>}
    {created && <time class="recraft-tile-time" dateTime={created.iso} title={modified ? '修改时间' : '创建时间'}>
      <Icon name="clock" />{created.label}</time>}
  </>;
  return <article ref={tile} tabIndex={-1} class="recraft-tile">
    <div class="recraft-tile-body">
      {layout === 'list' && <label class="recraft-tile-select">
        <input type="checkbox" aria-label={'选择 ' + card.title}
          checked={props.selected} disabled={props.disabled} onChange={props.choose} />
      </label>}
      {layout === 'list' ? <>{status}{facts}</> : <div class="recraft-tile-meta">
        {status}
        <span class="recraft-tile-facts">
          <span class="recraft-tile-tag" title={card.tags.join(' · ') || card.path}>
            <Icon name={card.tags[0] ? 'hash' : 'folder'} /><span>{card.tags[0] || folder || '根目录'}</span>
          </span>
          {facts}
        </span>
      </div>}
      <div class="recraft-tile-question">
        {parsed?.questionFromTitle ? card.title : parsed ? <MarkdownBlock {...markdownProps(props, card.path)} markdown={parsed.question} />
          : <span class="recraft-muted">{parsed === null ? '无法读取卡片' : '正在读取…'}</span>}
      </div>
      {card.status === 'rewrite' && card.note && <div class="recraft-reason">{card.note}</div>}
      {parsed && revealed && <CardAnswer parsed={parsed} path={card.path} app={app} host={host} />}
      <div class="recraft-tile-actions">
        <button class="recraft-tile-flip" aria-expanded={revealed} aria-label={revealed ? '收起答案' : '看答案'}
          disabled={!parsed} onClick={toggle}>
          <Icon name={revealed ? 'chevron-up' : 'chevron-down'} /><span>{revealed ? '收起' : '看答案'}</span>
        </button>
        <CardStar card={card} host={host} disabled={props.disabled} />
        <button class="recraft-tile-open" aria-label="单卡浏览" title="单卡浏览" onClick={event => {
          const selection = event.currentTarget.ownerDocument.getSelection();
          if (selection && !selection.isCollapsed) return;
          open();
        }}>
          <Icon name="maximize-2" />
        </button>
        <button class="recraft-tile-source" aria-label="查看原文" title="查看原文" onClick={() => void host.openOriginal(card.path)}>
          <Icon name="file-text" />
        </button>
        <CardActions host={host} card={card} ready={!!parsed && !parsed.questionFromTitle} />
      </div>
    </div>
  </article>;
}
