import { Component, ItemView } from 'obsidian';
import { useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks';
import {
  isSameFsrsState, previewReview, resolveCardPolicy, type CardRecord,
  type CardStatus, type ReviewGrade, type ReviewOutcome,
} from '../../core';
import { makeKeyPointKeys } from '../session';
import type { WorkspaceProps } from '../host';
import { ContextFacts } from './ContextFacts';
import { Icon } from './Icon';
import { MarkdownBlock } from './MarkdownBlock';
import { markdownProps, RewriteForm, Sections, useCardContent } from './CardContent';

interface Props extends WorkspaceProps {
  card: CardRecord;
  counter: string;
  scopeLabel: string;
  skip: () => void;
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

function useShortcuts({ app, host }: WorkspaceProps, handle: (key: string) => boolean) {
  const callback = useRef(handle);
  callback.current = handle;
  const leaf = host.getViewLeaf();
  const doc = leaf.view.containerEl.ownerDocument;
  useLayoutEffect(() => {
    const listener = new Component();
    listener.load();
    listener.registerDomEvent(doc, 'keydown', event => {
      if (event.defaultPrevented || event.isComposing || event.repeat || event.ctrlKey || event.metaKey
        || event.altKey || app.workspace.getActiveViewOfType(ItemView)?.leaf !== leaf
        || doc.querySelector('.modal-container, .prompt, dialog[open], [aria-modal="true"]')) return;
      const target = event.target as Node | null;
      const key = event.key.toLowerCase();
      if (target?.instanceOf(Element)) {
        if (target.closest(
          'input, textarea, select, [contenteditable], [role="textbox"], .cm-editor, .menu, .suggestion-container',
        )) return;
        if ((key === ' ' || key === 'enter') && target.closest('button, a[href], summary, [role="button"]')) {
          return;
        }
      }
      if (callback.current(key)) {
        event.preventDefault();
        event.stopPropagation();
      }
    }, true);
    return () => listener.unload();
  }, [app, doc, leaf]);
}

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
  const [showContext, setShowContext] = useState(false);
  const lock = useRef(false);
  const parsed = useCardContent(props, card);
  const points = parsed?.keyPoints ?? [];
  const pointKeys = makeKeyPointKeys(points);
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

  function reveal() {
    if (!parsed) return;
    if (!revealed) {
      setRevealed(true);
      setVisible(points.length ? 0 : 1);
    } else if (visible < sections.length) setVisible(visible + 1);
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
  function grade(value: ReviewGrade) {
    if (!canRate) return;
    void commit(() => host.submitReview({
      cardPath: path, grade: value, previous: presentedFsrs, effectiveRetention,
      durationMs: Math.max(0, Date.now() - started),
    }));
  }
  const edit = () => void host.openCardForEdit(path);
  useShortcuts(props, key => {
    if (busy || writing) return false;
    if ((key === ' ' || key === 'enter') && parsed && (!revealed || visible < sections.length)) reveal();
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

  const canExpand = visible < sections.length;
  const canExpandAll = sections.length > 0 && (points.length > 0 || sections.length > 1);
  const controls = <div class="recraft-row recraft-controls">
    {!revealed && parsed?.hint && <button class="recraft-outline" aria-pressed={hint} onClick={() => setHint(!hint)}>
      <Icon name="lightbulb" />{hint ? '收起提示' : '看提示'}<kbd>H</kbd>
    </button>}
    {parsed && (!revealed || canExpand) && <button class="mod-cta" onClick={reveal}>
      {!revealed ? points.length ? '揭晓要点' : '揭晓答案' : visible ? '展开下一段' : '展开解析'}<kbd>Space</kbd>
    </button>}
    {parsed && canExpandAll && (!revealed || sections.length - visible > 1) &&
      <button onClick={() => { setRevealed(true); setVisible(sections.length); }}>全部展开</button>}
    {revealed && <button onClick={() => { setRevealed(false); setVisible(0); setHint(false); setShowContext(false); }}>
      <Icon name="eye-off" />收起答案
    </button>}
  </div>;

  return <>
    <header class="recraft-row recraft-topbar">
      <button disabled={busy} onClick={home} aria-label="返回主页"><Icon name="arrow-left" /><span>返回主页</span></button>
      <span class="recraft-session-name">{props.scopeLabel}</span>
      <span class="recraft-counter">{counter}</span>
      <div class="recraft-row">
        <button class="recraft-skip" disabled={busy || writing} onClick={props.skip} aria-label="本轮跳过，不评分">
          <Icon name="skip-forward" /><span>跳过</span>
        </button>
        <button disabled={busy} onClick={edit} aria-label="编辑原卡"><Icon name="square-pen" /><span>编辑</span><kbd>E</kbd></button>
        <details class="recraft-more" onFocusOut={event => {
          if (!event.currentTarget.contains(event.relatedTarget as Node | null)) event.currentTarget.open = false;
        }} onKeyDown={event => {
          if (event.key === 'Escape') {
            event.currentTarget.open = false;
            event.currentTarget.querySelector('summary')?.focus();
          }
        }}>
          <summary aria-label="更多操作"><Icon name="ellipsis" /></summary>
          <div onClick={event => { event.currentTarget.closest('details')?.removeAttribute('open'); }}>
            <button disabled={busy} onClick={() => setWriting(true)}><Icon name="pencil-line" />标待改 <kbd>R</kbd></button>
            <button disabled={busy} onClick={() => change('paused')}><Icon name="pause" />暂缓</button>
            <button disabled={busy} onClick={() => change('graduated')}><Icon name="archive" />毕业</button>
          </div>
        </details>
      </div>
    </header>
    <div class={'recraft-review ' + (revealed ? 'is-revealed' : 'is-recalling')}>
      <div class="recraft-canvas">
        <article class="recraft-reading">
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
                  <span class="recraft-pill" aria-live="polite">命中 {pointKeys.filter(key => hits.has(key)).length} / {points.length}</span>
                </div>
                {pointKeys.map((key, i) => <label key={key} class={'recraft-check' + (hits.has(key) ? ' is-hit' : '')}>
                  <input type="checkbox" checked={hits.has(key)} onChange={() => {
                    const next = new Set(hits);
                    if (!next.delete(key)) next.add(key);
                    setHits(next);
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
              onClick={() => setShowContext(!showContext)}>
              <Icon name="network" />来源与记忆状态<Icon name={showContext ? 'chevron-up' : 'chevron-down'} />
            </button>}
          </> : <p class="recraft-muted">{parsed === null ? '无法读取卡片，请检查原笔记。' : '正在读取…'}</p>}
        </article>
        {revealed && <ContextFacts {...props} expanded={showContext} retention={effectiveRetention} />}
      </div>
      <footer class="recraft-actions">
        {!busy && (card.fsrsError || (revealed && !preview)
          ? <div class="recraft-row recraft-note" role="status">
            调度信息需要修复，已暂停评分。<button onClick={edit}>编辑原卡</button>
          </div>
          : externallyUpdated && <div class="recraft-row recraft-note" role="status">
            这张卡已在其他设备更新<button onClick={props.refresh}>刷新队列</button>
          </div>)}
        {writing ? <RewriteForm save={note => change('rewrite', note)} cancel={() => setWriting(false)} busy={busy} />
          : <>
            <div class="recraft-dock">{controls}
              <button class="recraft-mobile" disabled={busy} onClick={() => setWriting(true)}>标待改</button>
            </div>
            {parsed && preview && <div class="recraft-ratings">
              {grades.map(value => <button key={value} disabled={!canRate} onClick={() => grade(value)}>
                <span><kbd>{value}</kbd>{gradeNames[value]}</span>
                <small>{preview[value].intervalLabel.replace(/mo$/, ' 个月').replace(/m$/, ' 分钟')
                  .replace(/h$/, ' 小时').replace(/d$/, ' 天').replace(/y$/, ' 年')}</small>
              </button>)}
            </div>}
          </>}
      </footer>
    </div>
  </>;
}
