import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import type { CardRecord, ParsedCard } from '../../core';
import type { WorkspaceProps } from '../host';
import { formatCreated } from '../format';
import { useShortcuts } from '../useShortcuts';
import { markdownProps, Sections, useCardContent } from './CardContent';
import { Icon } from './Icon';
import { MarkdownBlock } from './MarkdownBlock';

export const statuses = { active: '复习中', draft: '草稿', paused: '已暂停', rewrite: '待修订', graduated: '已毕业' };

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
  list: readonly CardRecord[];
  layout: 'cards' | 'list';
  hidden: boolean;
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
  const moreAvailable = limit < list.length;

  function toggleAll() {
    setExpand(!expand);
    setExceptions(new Set());
  }
  useShortcuts(props, key => {
    if (hidden || key !== 'a') return false;
    toggleAll();
    return true;
  });

  useLayoutEffect(() => {
    const el = scroller.current;
    if (el && !hidden) el.scrollTop = position.current;
  }, [hidden]);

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
      if (entries.some(entry => entry.isIntersecting)) setLimit(n => n + batch);
    }, { root: el, rootMargin: '320px' });
    observer.observe(button);
    return () => observer.disconnect();
  }, [hidden, moreAvailable, limit]);

  function toggle(path: string) {
    setExceptions(previous => {
      const next = new Set(previous);
      if (!next.delete(path)) next.add(path);
      return next;
    });
  }

  return <div hidden={hidden} class="recraft-gallery">
    <div class="recraft-row recraft-between recraft-gallery-summary">
      <div class="recraft-result-title"><strong>卡片库</strong><span>{list.length} 张</span></div>
      <button aria-keyshortcuts="A" onClick={toggleAll}>
        <Icon name={expand ? 'chevrons-down-up' : 'chevrons-up-down'} />{expand ? '全部收起' : '全部展开'}<kbd>A</kbd>
      </button>
    </div>
    <div class="recraft-gallery-scroll" ref={scroller} onScroll={event => {
      if (!hidden) position.current = event.currentTarget.scrollTop;
    }}>
      <div ref={collection} class={'recraft-collection is-' + layout}>
        {list.slice(0, limit).map(card => <GalleryItem key={card.path} {...props} card={card}
          contentRevision={props.host.getCardRevision(card.path)} revealed={expand !== exceptions.has(card.path)}
          toggle={() => toggle(card.path)} open={() => {
            position.current = scroller.current?.scrollTop ?? 0;
            props.open(card.path);
          }} />)}
      </div>
      {moreAvailable && <button class="recraft-load-more" ref={more} onClick={() => setLimit(n => n + batch)}>
        加载更多
      </button>}
    </div>
  </div>;
}

function GalleryItem(props: WorkspaceProps & {
  card: CardRecord; layout: GalleryProps['layout']; revealed: boolean; toggle: () => void; open: () => void;
}) {
  const { card, host, app, layout, revealed, toggle, open } = props;
  const parsed = useCardContent(props, card);
  const tile = useRef<HTMLElement>(null);
  const folder = card.path.split('/').slice(-2, -1)[0];
  const empty = parsed?.questionFromTitle === true;
  const created = formatCreated(card.createdAt, new Date());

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

  return <article ref={tile} class="recraft-tile">
    <div class="recraft-tile-body">
      <div class="recraft-tile-meta">
        <span class={'recraft-status is-' + card.status}>{statuses[card.status]}</span>
        <span class="recraft-tile-facts">
          <span class="recraft-tile-tag" title={card.tags.join(' · ') || card.path}>
            <Icon name={card.tags[0] ? 'hash' : 'folder'} /><span>{card.tags[0] || folder || '根目录'}</span>
          </span>
          {created && <time class="recraft-tile-time" dateTime={created.iso} title="创建时间">
            <Icon name="clock" />{created.label}</time>}
        </span>
      </div>
      <div class="recraft-tile-question">
        {empty ? <span class="recraft-muted">尚未填写问题</span> : parsed ? <MarkdownBlock {...markdownProps(props, card.path)} markdown={parsed.question} />
          : <span class="recraft-muted">{parsed === null ? '无法读取卡片' : '正在读取…'}</span>}
      </div>
      {parsed && revealed && <CardAnswer parsed={parsed} path={card.path} app={app} host={host} />}
      <div class="recraft-tile-actions">
        <button class="recraft-tile-flip" aria-expanded={revealed} disabled={!parsed} onClick={toggle}>
          <Icon name={revealed ? 'chevron-up' : 'chevron-down'} />{revealed ? '收起' : '看答案'}
        </button>
        <button class="recraft-tile-open" aria-label="单卡浏览" onClick={open}>
          <Icon name="maximize-2" />
        </button>
        <button aria-label="查看原文" onClick={() => void host.openOriginal(card.path)}>
          <Icon name="file-text" />
        </button>
      </div>
    </div>
  </article>;
}
