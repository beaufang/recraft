import { useMemo, useRef, useState } from 'preact/hooks';
import { matchesAdHocScope, type AdHocScope, type CardRecord } from '../../core';
import type { WorkspaceProps } from '../host';
import { useShortcuts } from '../useShortcuts';
import { markdownProps, Sections, useCardContent } from './CardContent';
import { Icon } from './Icon';
import { MarkdownBlock } from './MarkdownBlock';

const statuses = { active: '复习中', draft: '草稿', paused: '已暂停', rewrite: '待修订', graduated: '已毕业' };

export function BrowseView(props: WorkspaceProps & { home: () => void }) {
  const { cards, settings, home } = props;
  const [status, setStatus] = useState('');
  const [topic, setTopic] = useState('');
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
  const list = useMemo(() => cards.filter(card => (!status || card.status === status)
    && (!scope || matchesAdHocScope(card, scope, settings.savedScopes)))
    .sort((a, b) => a.path.localeCompare(b.path, 'zh-CN')), [cards, scope, status, settings.savedScopes]);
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
      <button onClick={home} aria-label="返回主页"><Icon name="arrow-left" />返回主页</button>
      <div class="recraft-caption"><Icon name="book-open" />快速浏览</div>
      <span class="recraft-pill">不评分 · 不改进度</span>
      <div class="recraft-row recraft-filters-browse">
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
            {Object.entries(statuses).map(([id, name]) => <option key={id} value={id}>{name}</option>)}
          </select>
          <Icon name="chevron-down" />
        </div>
        <button class="recraft-outline recraft-original" aria-keyshortcuts="O" disabled={!current}
          onClick={openOriginal}>
          <Icon name="file-text" />查看原文<kbd>O</kbd>
        </button>
      </div>
    </header>
    {current ? <BrowseCard key={JSON.stringify([current.path, topic, status])} {...props}
      card={current} index={index} count={list.length} move={move} openOriginal={openOriginal} />
      : <section class="recraft-empty">
        <h2>{cards.length ? '没有符合条件的卡片' : '还没有卡片'}</h2>
        {cards.length > 0 && <button class="mod-cta" onClick={() => {
          setStatus(''); setTopic(''); setPath('');
        }}>查看全部卡片</button>}
        <button onClick={home}>返回主页</button>
      </section>}
  </main>;
}

function BrowseCard(props: WorkspaceProps & {
  card: CardRecord; index: number; count: number; move: (step: number) => void; openOriginal: () => void;
}) {
  const { card, index, count, move } = props;
  const parsed = useCardContent(props, card);
  const [revealed, setRevealed] = useState(false);
  const touch = useRef<{ x: number; y: number } | null>(null);
  const block = markdownProps(props, card.path);
  const flip = () => setRevealed(value => !value);
  useShortcuts(props, key => {
    if (key === 'arrowleft') move(-1);
    else if (key === 'arrowright') move(1);
    else if (key === 'o') props.openOriginal();
    else if (key === 'a' && parsed) setRevealed(true);
    else if ((key === ' ' || key === 'enter') && parsed) flip();
    else return false;
    return true;
  });

  return <div class={'recraft-review ' + (revealed ? 'is-revealed' : 'is-recalling')}>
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
        <div class="recraft-caption recraft-meta" aria-live="polite">
          {index + 1} / {count}<span>{statuses[card.status]}</span>
        </div>
        {parsed ? <>
          <MarkdownBlock {...block} markdown={parsed.question} className="recraft-question" />
          {revealed && <section class="recraft-analysis">
            {parsed.keyPoints.length > 0 && <MarkdownBlock {...block}
              markdown={parsed.keyPoints.map(point => '- ' + point).join('\n')} />}
            <Sections app={props.app} host={props.host} path={card.path} items={parsed.sections} />
            {!parsed.sections.length && !parsed.keyPoints.length && <p class="recraft-muted">这张卡还没有答案。</p>}
          </section>}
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
