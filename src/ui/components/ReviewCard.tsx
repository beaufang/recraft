import type { ComponentChildren } from 'preact';
import { useSwipe } from '../useSwipe';
import { useShortcuts } from '../useShortcuts';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks';
import {
  isSameFsrsState, previewReview, resolveCardPolicy, type CardRecord,
  type CardStatus, type ReviewGrade, type ReviewOutcome,
} from '../../core';
import { formatInterval } from '../format';
import { showMenu } from '../menu';
import { makeKeyPointKeys } from '../session';
import type { WorkspaceProps } from '../host';
import { CardStar } from './CardActions';
import { ContextFacts } from './ContextFacts';
import { Icon } from './Icon';
import { MarkdownBlock } from './MarkdownBlock';
import { markdownProps, RewriteForm, Sections, useCardContent } from './CardContent';

interface Props extends WorkspaceProps {
  card: CardRecord;
  counter: string;
  showContext: boolean;
  setShowContext: (open: boolean) => void;
  scopeLabel: string;
  undoBanner?: ComponentChildren;
  skip: () => void;
  /** The card has no question of its own; the session takes it out of the queue. */
  blank: () => void;
  busy: boolean;
  writing: boolean;
  setWriting: (value: boolean) => void;
  setBusy: (value: boolean) => void;
  advance: (card: CardRecord, result?: ReviewOutcome) => void;
  home: () => void;
  refresh: () => void;
}

const grades = [1, 2, 3, 4] as const;
const gradeNames = { 1: '忘了', 2: '模糊', 3: '记得', 4: '轻松' };

export function ReviewCard(props: Props) {
  const { app, host, card, counter, settings, home, busy, setBusy, advance } = props;
  const { path } = card;
  const [presentedFsrs] = useState(() => card.fsrs);
  const externallyUpdated = card.status !== 'active' || !isSameFsrsState(card.fsrs, presentedFsrs);
  const [started] = useState(Date.now);
  const [hint, setHint] = useState(false);
  const [revealed, setRevealed] = useState(false);
  const [visible, setVisible] = useState(0);
  const [hits, setHits] = useState<Set<string>>(() => new Set());
  const { writing, setWriting } = props;
  // Only a desktop sidebar stays pinned across cards. On a phone it would
  // scroll past the answer to the sources on every reveal.
  const [inlineContext, setInlineContext] = useState(false);
  const showContext = props.showContext || inlineContext;
  const [checking, setChecking] = useState(false);
  const canvas = useRef<HTMLDivElement>(null);
  const lastReveal = useRef<{ x: number; y: number; at: number } | undefined>(undefined);
  const lock = useRef(false);
  const parsed = useCardContent(props, card);
  const questionFromTitle = parsed?.questionFromTitle === true;
  const { blank } = props;
  useEffect(() => { if (questionFromTitle) blank(); }, [questionFromTitle, blank]);
  const points = parsed?.keyPoints ?? [];
  const pointKeys = makeKeyPointKeys(points);
  const hitCount = pointKeys.filter(key => hits.has(key)).length;
  const allPointsHit = points.length > 0 && hitCount === points.length;
  const sections = parsed?.sections ?? [];
  const { effectiveRetention } = resolveCardPolicy(card, settings);
  const preview = useMemo(() => {
    if (!revealed || card.fsrsError) return null;
    try {
      return previewReview(presentedFsrs, path, new Date(), { ...settings, desiredRetention: effectiveRetention });
    } catch {
      return null;
    }
  }, [revealed, card.fsrsError, presentedFsrs, path, settings, effectiveRetention]);
  const canRate = !!preview && !!parsed && !externallyUpdated && !writing && !busy;
  const block = markdownProps(props, path);

  // Keep a short question anchored. For longer cards, expose only the start of
  // the newly requested section, after the dock and Markdown have been laid out.
  const previous = useRef({ revealed, visible, hint });
  useLayoutEffect(() => {
    const before = previous.current;
    previous.current = { revealed, visible, hint };
    const pane = canvas.current;
    if (!pane) return;
    if (before.revealed && !revealed) {
      pane.scrollTop = 0;
      return;
    }
    const target = hint && !before.hint ? pane.querySelector('.recraft-hint')
      : revealed && !before.revealed && points.length ? pane.querySelector('.recraft-points')
      : pane.querySelectorAll('.recraft-analysis > .recraft-markdown-block')[before.visible];
    if (!target) return;
    const expose = () => {
      const viewport = pane.getBoundingClientRect();
      const rect = target.getBoundingClientRect();
      const delta = Math.min(rect.top + Math.min(96, rect.height) - viewport.bottom + 24,
        rect.top - viewport.top - 12);
      if (delta > 0) pane.scrollTop += delta;
    };
    expose();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(() => {
      expose();
      if (target.getBoundingClientRect().height > 0) observer.disconnect();
    });
    observer.observe(target);
    return () => observer.disconnect();
  }, [revealed, visible, hint]);

  function rememberReveal(event?: MouseEvent) {
    lastReveal.current = event?.detail ? { x: event.clientX, y: event.clientY, at: event.timeStamp } : undefined;
  }
  function reveal(event?: MouseEvent) {
    if (!parsed) return;
    rememberReveal(event);
    if (!revealed) {
      setRevealed(true);
      setVisible(points.length ? 0 : 1);
    } else if (visible < sections.length) setVisible(visible + 1);
  }

  function expandAll(event?: MouseEvent) {
    rememberReveal(event);
    setRevealed(true);
    setVisible(sections.length);
  }

  async function commit(action: () => Promise<ReviewOutcome | boolean | null>) {
    if (lock.current || busy) return;
    lock.current = true;
    setBusy(true);
    try {
      const result = await action();
      if (result) advance(card, result === true ? undefined : result);
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  function change(status: CardStatus, note?: string) {
    void commit(() => host.updateCardStatus(path, status, note, {
      status: card.status, ...(status === 'active' ? { note: card.note ?? '' } : {}),
    }));
  }
  function grade(value: ReviewGrade, event?: MouseEvent) {
    if (!canRate) return;
    // A second tap can land on a newly mounted rating at the old reveal position.
    const tap = lastReveal.current;
    if (tap && event?.detail && event.timeStamp - tap.at <= 450
      && Math.hypot(event.clientX - tap.x, event.clientY - tap.y) <= 24) return;
    void commit(() => host.submitReview({
      cardPath: path, grade: value, previous: presentedFsrs, effectiveRetention,
      durationMs: Math.max(0, Date.now() - started),
    }));
  }
  const edit = () => void host.openCardForEdit(path);
  useShortcuts(props, key => {
    if (busy || writing) return false;
    if ((key === ' ' || key === 'enter') && parsed && (!revealed || visible < sections.length)) reveal();
    else if (key === 'a' && parsed) expandAll();
    else if (key === 'h' && parsed?.hint && !revealed) setHint(!hint);
    else if (key === 'e') edit();
    else if (key === 'r') setWriting(true);
    else {
      const value = grades.find(item => String(item) === key);
      if (!value || !canRate) return false;
      grade(value);
    }
    return true;
  });

  const swipe = useSwipe(left => {
    if (!parsed || busy || writing || externallyUpdated || questionFromTitle) return;
    const action = left ? settings.swipeLeft : settings.swipeRight;
    if (action === 'expand') expandAll();
    if (action === 'reveal') reveal();
    if (action === 'skip') props.skip();
    if (action === 'rewrite') setWriting(true);
    if (action === 'hint') {
      if (revealed) collapse();
      else if (parsed.hint) setHint(!hint);
    }
  });
  function collapse() {
    setRevealed(false);
    setVisible(0);
    setHint(false);
    setChecking(false);
    setInlineContext(false);
  }
  const canExpand = visible < sections.length;
  const canExpandAll = sections.length > 0 && (points.length > 0 || sections.length > 1);
  const primaryLabel = !revealed ? points.length ? '揭晓要点' : '揭晓答案' : visible ? '展开下一段' : '展开解析';
  const controls = <div class="recraft-row recraft-controls">
    {!revealed && parsed?.hint && <button class="recraft-outline" aria-pressed={hint} onClick={() => setHint(!hint)}>
      <Icon name="lightbulb" />{hint ? '收起提示' : '看提示'}<kbd>H</kbd>
    </button>}
    {parsed && (!revealed || canExpand) && <button class="mod-cta" onClick={reveal}>
      {primaryLabel}
      {!checking ? <kbd>Space</kbd> : sections.length - visible === 1 && <kbd>A</kbd>}
    </button>}
    {parsed && canExpandAll && (!revealed || sections.length - visible > 1) &&
      <button aria-keyshortcuts="A" onClick={expandAll}>全部展开<kbd>A</kbd></button>}
    {revealed && <button onClick={collapse}>
      <Icon name="eye-off" />收起答案
    </button>}
  </div>;

  const mobileSecondary = <div class="recraft-row recraft-dock-secondary">
    {!revealed && parsed?.hint && <button aria-pressed={hint} onClick={() => setHint(!hint)}>
      <Icon name="lightbulb" />{hint ? '收起提示' : '提示'}
    </button>}
    {parsed && canExpandAll && (!revealed || sections.length - visible > 1) &&
      <button onClick={expandAll}><Icon name="chevrons-down" />全部展开</button>}
    {revealed && <button onClick={collapse}>
      <Icon name="eye-off" />收起答案
    </button>}
    <button class="recraft-mobile" disabled={busy} onClick={() => setWriting(true)}>
      <Icon name="pencil-line" />标待改
    </button>
  </div>;
  const mobilePrimary = parsed && (!revealed || canExpand) ? <button class="mod-cta recraft-dock-primary" onClick={reveal}>
    {primaryLabel}
  </button> : null;

  return <>
    <header class="recraft-row recraft-topbar">
      <button disabled={busy} onClick={home} aria-label="返回"><Icon name="arrow-left" /><span>返回</span></button>
      <span class="recraft-session-name">{props.scopeLabel}</span>
      {props.undoBanner && <div class="recraft-undo-desktop">{props.undoBanner}</div>}
      <span class="recraft-counter">{counter}</span>
      <div class="recraft-row">
        <CardStar card={card} host={host} disabled={busy} />
        <button class="recraft-skip" disabled={busy || writing} onClick={props.skip} aria-label="本轮跳过，不评分">
          <Icon name="skip-forward" /><span>跳过</span>
        </button>
        <button disabled={busy} onClick={edit} aria-label="编辑原卡"><Icon name="square-pen" /><span>编辑</span><kbd>E</kbd></button>
        <button class="recraft-more-btn" disabled={busy} aria-label="更多操作" onClick={event => showMenu(event.currentTarget, event, [
          { title: '标待改 (R)', icon: 'pencil-line', onClick: () => setWriting(true) },
          { title: '暂缓', icon: 'pause', onClick: () => change('paused') },
          { title: '毕业', icon: 'archive', onClick: () => change('graduated') },
        ])}><Icon name="ellipsis" /></button>
      </div>
    </header>
    <div class={'recraft-review ' + (revealed ? 'is-revealed' : 'is-recalling') + (showContext ? ' has-context' : '')}>
      <div ref={canvas} class="recraft-canvas">
        <article class="recraft-reading" {...swipe}>
          {parsed ? <>
            <div class="recraft-caption recraft-meta">
              <Icon name="layers" />{!card.fsrs || card.fsrs.state === 'new' ? '新卡' :
                card.fsrs.state === 'review' ? '复习' : '短期巩固'}
              {card.tags[0] && <span>#{card.tags[0]}</span>}
            </div>
            <MarkdownBlock {...block} className="recraft-question" markdown={parsed.question} />
            {hint && parsed.hint && <div class="recraft-hint">
              <Icon name="lightbulb" /><MarkdownBlock {...block} markdown={parsed.hint} />
            </div>}
            {revealed && <>
              {!!points.length && <section class="recraft-points">
                <div class="recraft-row recraft-between recraft-caption">要点自查
                  <span class="recraft-pill" aria-live="polite">命中 {hitCount} / {points.length}</span>
                </div>
                {pointKeys.map((key, i) => <label key={key} class={'recraft-check' + (hits.has(key) ? ' is-hit' : '')}>
                  <input type="checkbox" onFocus={() => setChecking(true)} onBlur={() => setChecking(false)} checked={hits.has(key)} onChange={() => {
                    setHits(previous => {
                      const next = new Set(previous);
                      if (!next.delete(key)) next.add(key);
                      return next;
                    });
                  }} />
                  <MarkdownBlock {...block} markdown={points[i]!} />
                </label>)}
              </section>}
              {visible > 0 && sections.length > 0 && <div class="recraft-analysis">
                <Sections app={app} host={host} path={path} items={sections.slice(0, visible)} />
              </div>}
              {!sections.length && !points.length && <p class="recraft-muted">暂无答案，可编辑原卡补充。</p>}
            </>}
            {!writing && <div class="recraft-inline">{controls}</div>}
            {revealed && <button class="recraft-context-toggle" aria-expanded={showContext}
              onClick={() => {
                // Match the container query before scrollbar gutters are deducted.
                const width = canvas.current?.closest('.recraft-view-mount')?.getBoundingClientRect().width ?? 0;
                const pin = !showContext && width >= 960;
                props.setShowContext(pin);
                setInlineContext(!showContext && !pin);
              }}>
              <Icon name="network" />来源与记忆状态<Icon name={showContext ? 'chevron-up' : 'chevron-down'} />
            </button>}
          </> : <p class="recraft-muted">{parsed === null ? '无法读取卡片，请检查原笔记。' : '正在读取…'}</p>}
        </article>
        {revealed && showContext && <ContextFacts {...props} retention={effectiveRetention} />}
      </div>
      <footer class="recraft-actions">
        {props.undoBanner && <div class="recraft-undo-mobile">{props.undoBanner}</div>}
        {!busy && (card.fsrsError || (revealed && !preview)
          ? <div class="recraft-row recraft-note" role="status">
            调度信息需要修复，已暂停评分。<button onClick={edit}>编辑原卡</button>
          </div>
          : externallyUpdated && <div class="recraft-row recraft-note" role="status">
            这张卡已在其他设备更新<button onClick={props.refresh}>刷新队列</button>
          </div>)}
        {writing ? <RewriteForm save={note => change('rewrite', note)} cancel={() => setWriting(false)} busy={busy} />
          : <>
            <div class="recraft-dock">{mobileSecondary}</div>
            {parsed && preview && <div class={'recraft-ratings' + (allPointsHit ? ' is-all-hit' : '')}>
              {grades.map(value => <button key={value} disabled={!canRate} onClick={event => grade(value, event)}>
                <span><kbd>{value}</kbd>{gradeNames[value]}</span>
                <small>{formatInterval(preview[value].interval)}</small>
              </button>)}
            </div>}
            {mobilePrimary && <div class="recraft-dock">{mobilePrimary}</div>}
          </>}
      </footer>
    </div>
  </>;
}
