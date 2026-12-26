import { Component, ItemView } from 'obsidian';
import { useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks';
import {
  computeRetrievability, isSameFsrsState, previewReview, resolveCardPolicy, type CardRecord,
  type CardStatus, type ReviewGrade, type ReviewOutcome,
} from '../../core';
import { makeKeyPointKeys } from '../session';
import type { WorkspaceProps } from '../host';
import { MarkdownBlock } from './MarkdownBlock';
import { markdownProps, RewriteForm, Sections, useCardContent } from './CardContent';

interface Props extends WorkspaceProps {
  card: CardRecord;
  counter: string;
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
    else if (key === 'h' && parsed?.hint) setHint(!hint);
    else if (key === 'e') edit();
    else if (key === 'r') setWriting(true);
    else {
      const value = grades.find(item => String(item) === key);
      if (!value || !canRate) return false;
      grade(value);
    }
    return true;
  });

  return <>
    <header class="recraft-row recraft-between recraft-topbar">
      <button onClick={home}>← 返回主页</button>
      <span>{counter}</span>
      <div class="recraft-row">
        <button disabled={busy} onClick={edit}>编辑 <kbd>E</kbd></button>
        <details class="recraft-more">
          <summary>更多</summary>
          <div onClick={event => { event.currentTarget.closest('details')?.removeAttribute('open'); }}>
            <button class="recraft-desktop" disabled={busy} onClick={() => setWriting(true)}>标待改 <kbd>R</kbd></button>
            <button disabled={busy} onClick={() => change('paused')}>暂缓</button>
            <button disabled={busy} onClick={() => change('graduated')}>毕业</button>
          </div>
        </details>
      </div>
    </header>
    <div class="recraft-canvas">
      <article class="recraft-column recraft-reading">
        {parsed ? <>
          <MarkdownBlock {...block} className="recraft-question" markdown={parsed.question} />
          {hint && parsed.hint && <MarkdownBlock {...block} className="recraft-note" markdown={parsed.hint} />}
          {revealed && <>
            {!!points.length && <section>
              <p class="recraft-muted" aria-live="polite">已自查命中 {pointKeys.filter(key => hits.has(key)).length} / {points.length}</p>
              {pointKeys.map((key, i) => <label key={key} class="recraft-check">
                <input type="checkbox" checked={hits.has(key)} onChange={() => {
                  const next = new Set(hits);
                  if (!next.delete(key)) next.add(key);
                  setHits(next);
                }} />
                <MarkdownBlock {...block} markdown={points[i]!} />
              </label>)}
            </section>}
            <Sections app={app} host={host} path={path} items={sections.slice(0, visible)} />
            {!sections.length && !points.length && <p class="recraft-muted">暂无答案，可编辑原卡补充。</p>}
            <ContextFacts {...props} retention={effectiveRetention} />
          </>}
        </> : <p class="recraft-muted">{parsed === null ? '无法读取卡片，请检查原笔记。' : '正在读取…'}</p>}
      </article>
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
          <div class="recraft-row recraft-controls">
            {parsed?.hint && !revealed && <button onClick={() => setHint(!hint)}>
              {hint ? '收起提示' : '显示提示'} <kbd>H</kbd>
            </button>}
            {parsed && (!revealed || visible < sections.length) &&
              <button class={revealed ? '' : 'mod-cta'} onClick={reveal}>
                {!revealed ? points.length ? '揭晓要点' : '揭晓答案' : visible ? '展开下一段' : '继续查看解析'} <kbd>Space</kbd>
              </button>}
            {revealed && sections.length > 1 && visible < sections.length &&
              <button onClick={() => setVisible(sections.length)}>全部展开</button>}
            <button class="recraft-mobile" disabled={busy} onClick={() => setWriting(true)}>标待改</button>
          </div>
          {parsed && preview && <div class="recraft-ratings">
            {grades.map(value => <button key={value} disabled={!canRate} onClick={() => grade(value)}>
              <span><kbd>{value}</kbd> {gradeNames[value]}</span>
              <small>{preview[value].intervalLabel}</small>
            </button>)}
          </div>}
        </>}
    </footer>
  </>;
}

function ContextFacts({ host, card, settings, retention, contextRevision }: Props & { retention: number }) {
  const [expanded, setExpanded] = useState(false);
  const links = useMemo(() => expanded ? host.resolveContextLinks(card.path) : [],
    [expanded, host, card.path, contextRevision]);
  const { fsrs } = card;
  const percent = (value: number) => Number((value * 100).toFixed(2)) + '%';
  let recall = '—';
  let failed = false;
  if (expanded && fsrs) {
    try {
      recall = percent(computeRetrievability(fsrs, new Date(), settings));
    } catch {
      failed = true;
    }
  }
  return <details class="recraft-facts" onToggle={event => setExpanded(event.currentTarget.open)}>
    <summary>来源、反链与记忆状态</summary>
    {expanded && <>
      {(['outgoing', 'backlink'] as const).map(relation => <div key={relation} class="recraft-row">
        {relation === 'outgoing' ? '来源笔记' : '反向链接'}
        {links.filter(link => link.relation === relation).map(link =>
          <button key={link.path} title={link.path} onClick={() => void host.openContextNote(link.path)}>
            [[{link.title}]]
          </button>)}
        {!links.some(link => link.relation === relation) && ' · 暂无'}
      </div>)}
      <div class="recraft-row">
        <span>稳定度 S {fsrs?.stability ?? '—'}</span>
        <span>难度 D {fsrs?.difficulty ?? '—'}</span>
        <span>可提取率 R {recall}</span>
        <span>复习/遗忘 {fsrs?.reps ?? 0} / {fsrs?.lapses ?? 0}</span>
        {failed && <span>无法计算记忆状态。<button onClick={() => void host.openCardForEdit(card.path)}>编辑原卡</button></span>}
        <span>目标保持率 {percent(retention)}</span>
      </div>
    </>}
  </details>;
}
