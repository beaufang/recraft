import { Component, Notice } from 'obsidian';
import { useEffect, useLayoutEffect, useMemo, useState } from 'preact/hooks';
import {
  buildReviewQueue, isBudgetReached, type CardRecord, type FsrsCardState, type ReviewGrade, type ReviewOutcome,
} from '../../core';
import type { SessionOptions, WorkspaceProps } from '../host';
import { sessionPool, sessionProgress } from '../session';
import { useShortcuts } from '../useShortcuts';
import { markdownProps, useCardContent } from './CardContent';
import { Icon } from './Icon';
import { MarkdownBlock } from './MarkdownBlock';
import { ReviewCard } from './ReviewCard';

interface Props extends WorkspaceProps {
  options: SessionOptions;
  home: () => void;
}

/** Why the leech prompt is up: the lapse count crossed a reminder, or the card was forgotten twice this session. */
interface LeechPrompt {
  readonly card: CardRecord;
  readonly lapses: number;
  readonly reason: 'lapses' | 'session';
}

interface LastRating {
  readonly card: CardRecord;
  readonly previousFsrs: FsrsCardState | null;
  readonly previousMapFsrs: FsrsCardState | undefined;
  readonly expected: FsrsCardState;
  readonly grade: ReviewGrade;
  readonly previousMisses: number;
}

const gradeLabels: Record<ReviewGrade, string> = { 1: '忘了', 2: '模糊', 3: '记得', 4: '轻松' };

function LeechQuestion({ props, card }: { props: WorkspaceProps; card: CardRecord }) {
  const parsed = useCardContent(props, card);
  const text = parsed && !parsed.questionFromTitle ? parsed.question : card.title;
  return <div class="recraft-milestone-quote">
    <MarkdownBlock {...markdownProps(props, card.path)} markdown={text} />
  </div>;
}

export function ReviewSessionView(props: Props) {
  const { settings, host, home, options } = props;
  const cards = useMemo(() => options.selection
    ? props.cards.filter(card => options.selection?.get(card.path) === card.id) : props.cards, [props.cards, options.selection]);
  const { scope } = options;
  const [start] = useState(() => new Date());
  const [now, setNow] = useState(start);
  const [queueTime, setQueueTime] = useState(start);
  const [budget, setBudget] = useState(options.budget);
  const [skipped, setSkipped] = useState<ReadonlySet<string>>(() => new Set());
  const [done, setDone] = useState(0);
  const [refresh, setRefresh] = useState(0);
  const [showContext, setShowContext] = useState(false);
  const [ended, setEnded] = useState(false);
  const [leech, setLeech] = useState<LeechPrompt>();
  const [lastRating, setLastRating] = useState<LastRating>();
  const [manualEarlyPath, setManualEarlyPath] = useState<string | null>(null);
  const [current, setCurrent] = useState<CardRecord>();
  const [busy, setBusy] = useState(false);
  const [writingPath, setWritingPath] = useState<string>();
  const [order] = useState(() => new Map(buildReviewQueue(cards, settings, start, { scope }).items
    .map(({ card }, index) => [card.path, index])));
  const [reviewed] = useState(() => new Map<string, FsrsCardState>());
  const [again] = useState(() => new Map<string, number>());
  const pool = useMemo(() => sessionPool(cards.filter(item => !skipped.has(item.path)),
    settings, scope, queueTime, reviewed, order), [cards, skipped, settings, scope, queueTime, reviewed, order]);
  const extra = Math.min(5, pool.ready.length);
  const reached = isBudgetReached(budget, done, start, now);
  const next = pool.ready[0]?.card;
  const pending = pool.waiting[0];
  const wakeAt = pending?.fsrs ? Date.parse(pending.fsrs.due) : Infinity;
  const selected = pool.ready.find(item => item.card.path === current?.path)?.card
    ?? (current && manualEarlyPath === current.path ? pool.waiting.find(item => item.path === current.path) : undefined);
  const liveCurrent = current ? cards.find(item => item.path === current.path) : undefined;
  const corrupted = !busy && liveCurrent?.fsrsError ? liveCurrent : undefined;
  const card = busy ? current : corrupted ? undefined : selected ?? next;
  const writing = !!card && writingPath === card.path;
  // Let an in-flight rating or dictated note finish when the time budget expires.
  const complete = ended || (reached && !busy && !writing) || (!corrupted && !card && !pending);
  const active = !leech && !corrupted && !complete && !!card;
  const ready = pool.ready.length + Number(!!manualEarlyPath && pool.waiting.some(item => item.path === manualEarlyPath));
  const { ratio, counter } = sessionProgress(budget, done, ready, now.getTime() - start.getTime());

  useLayoutEffect(() => {
    if (!busy && !corrupted && current !== card) {
      if (current?.path !== card?.path) setManualEarlyPath(null);
      setCurrent(card);
    }
  }, [busy, corrupted, current, card]);
  useEffect(() => {
    if (complete || leech || corrupted || (budget.kind !== 'minutes' && (card || !pending))) return;
    const timer = new Component();
    timer.load();
    timer.registerInterval(window.setInterval(() => {
      const tick = new Date();
      if (budget.kind === 'minutes') setNow(tick);
      if (tick.getTime() >= wakeAt) setQueueTime(tick);
    }, 1000));
    return () => timer.unload();
  }, [complete, leech, !!corrupted, budget, !!card, wakeAt]);

  useEffect(() => {
    if (!lastRating) return;
    const id = window.setTimeout(() => setLastRating(undefined), 8000);
    return () => window.clearTimeout(id);
  }, [lastRating]);

  function advance(previous: CardRecord, result?: ReviewOutcome) {
    if (result) {
      const previousMapFsrs = reviewed.get(previous.path);
      const previousMisses = again.get(previous.path) ?? 0;
      reviewed.set(previous.path, result.nextState);
      const misses = previousMisses + Number(result.grade === 1);
      again.set(previous.path, misses);
      if (host.undoReview) {
        setLastRating({
          card: previous,
          previousFsrs: previous.fsrs,
          previousMapFsrs,
          expected: result.nextState,
          grade: result.grade,
          previousMisses,
        });
      }
      if (result.isLeech) setLeech({ card: previous, lapses: result.nextState.lapses, reason: 'lapses' });
      else if (result.grade === 1 && misses === 2) setLeech({ card: previous, lapses: result.nextState.lapses, reason: 'session' });
    } else {
      setLastRating(undefined);
    }
    setWritingPath(undefined);
    setManualEarlyPath(null);
    setCurrent(undefined);
    setDone(value => value + 1);
    const updated = new Date();
    setNow(updated);
    setQueueTime(updated);
  }

  function undoLast() {
    if (!lastRating || !host.undoReview || busy || writing) return;
    const snapshot = lastRating;
    setBusy(true);
    void host.undoReview({
      cardPath: snapshot.card.path,
      cardId: snapshot.card.id,
      previous: snapshot.previousFsrs,
      expected: snapshot.expected,
    }).then(ok => {
      if (!ok) return;
      if (snapshot.previousMapFsrs) reviewed.set(snapshot.card.path, snapshot.previousMapFsrs);
      else reviewed.delete(snapshot.card.path);
      again.set(snapshot.card.path, snapshot.previousMisses);
      setLastRating(undefined);
      setLeech(undefined);
      setEnded(false);
      setDone(value => Math.max(0, value - 1));
      setCurrent({ ...snapshot.card, fsrs: snapshot.previousFsrs });
      setRefresh(value => value + 1);
      setQueueTime(new Date());
      new Notice('已撤销上一张评分。');
    }).finally(() => setBusy(false));
  }

  // A card without a question cannot be reviewed: it goes back to the drafts and the session moves on.
  function blankQuestion(previous: CardRecord) {
    setSkipped(paths => new Set(paths).add(previous.path));
    setManualEarlyPath(null);
    setCurrent(undefined);
    setQueueTime(new Date());
    if (previous.status !== 'active') return;
    void host.updateCardStatus(previous.path, 'draft', '还没有问题', { status: previous.status }).then(ok => {
      if (ok) new Notice(`「${previous.title}」还没有问题，已移回草稿待审。`);
    });
  }

  function moveToRewrite() {
    if (!leech || busy) return;
    setBusy(true);
    void host.updateCardStatus(leech.card.path, 'rewrite', undefined, { status: leech.card.status }).then(ok => {
      setBusy(false);
      if (ok) {
        setLeech(undefined);
        setLastRating(undefined);
      }
    }, () => setBusy(false));
  }

  // The prompt owns the keys while it is up: R moves the card, Enter or Space keeps reviewing; Z undoes last rating.
  useShortcuts(props, key => {
    if (busy || writing) return false;
    if (key === 'z' && lastRating && host.undoReview) { undoLast(); return true; }
    if (!leech) return false;
    if (key === 'r') { moveToRewrite(); return true; }
    if (key === 'enter' || key === ' ') { setLeech(undefined); return true; }
    return false;
  });

  const elapsedMinutes = Math.max(1, Math.round((now.getTime() - start.getTime()) / 60_000));
  const undoBanner = lastRating && host.undoReview ? <div class="recraft-undo-bar" role="status">
    <span>已记为「{gradeLabels[lastRating.grade]}」</span>
    <button disabled={busy} aria-keyshortcuts="Z" onClick={undoLast}>
      <Icon name="undo-2" />撤销<kbd>Z</kbd>
    </button>
  </div> : null;

  return <main class="recraft-session">
    <progress aria-label="会期进度" class="recraft-progress" max={1} value={ratio} />
    {active && card ? <ReviewCard key={done + ':' + refresh + ':' + card.path} {...props} card={card}
      refresh={() => {
        setWritingPath(undefined);
        setManualEarlyPath(null);
        setCurrent(undefined);
        setRefresh(value => value + 1);
        setQueueTime(new Date());
      }}
      blank={() => blankQuestion(card)}
      skip={() => {
        setSkipped(paths => new Set(paths).add(card.path));
        setManualEarlyPath(null);
        setCurrent(undefined);
        setQueueTime(new Date());
      }}
      scopeLabel={options.label}
      counter={counter} showContext={showContext} setShowContext={setShowContext}
      undoBanner={undoBanner}
      writing={writing} setWriting={open => setWritingPath(open ? card.path : undefined)}
      advance={advance} busy={busy} setBusy={setBusy} /> : <>
      <header class="recraft-row recraft-topbar">
        <button disabled={busy} onClick={home} aria-label="返回"><Icon name="arrow-left" /><span>返回</span></button>
        <span class="recraft-session-name">{options.label}</span>
        <span class="recraft-counter">{counter}</span>
        {undoBanner}
      </header>
      <section class="recraft-empty">
        <div class="recraft-milestone">
          {corrupted ? <>
            <div class="recraft-milestone-icon is-warn"><Icon name="alert-triangle" /></div>
            <h2>当前卡片的调度信息已损坏</h2>
            <p class="recraft-milestone-title">{corrupted.title}</p>
            <p class="recraft-muted">已暂停评分并保留原始数据，请打开原笔记修复顶部属性。</p>
            <div class="recraft-row recraft-milestone-actions">
              <button class="mod-cta" onClick={() => void host.openCardForEdit(corrupted.path)}>打开修复</button>
              <button class="recraft-outline" onClick={() => {
                setWritingPath(undefined);
                setManualEarlyPath(null);
                setCurrent(undefined);
                setQueueTime(new Date());
              }}>继续下一张</button>
            </div>
          </> : leech ? <>
            <div class="recraft-milestone-icon is-warn"><Icon name="refresh-cw" /></div>
            <h2>{leech.reason === 'lapses' ? `这张卡已经忘了 ${leech.lapses} 次` : '这张卡本轮又忘了两次'}</h2>
            <LeechQuestion props={props} card={leech.card} />
            <p class="recraft-muted">通常是因为问题太宽或答案太长，换个问法往往比硬背有效。</p>
            <div class="recraft-row recraft-milestone-actions">
              <button class="mod-cta" disabled={busy} aria-keyshortcuts="R" onClick={moveToRewrite}>
                <Icon name="pencil-line" />转入待改<kbd>R</kbd>
              </button>
              <button class="recraft-outline" disabled={busy} aria-keyshortcuts="Enter Space" onClick={() => setLeech(undefined)}>
                继续复习<kbd>Enter</kbd>
              </button>
            </div>
          </> : complete ? <>
            <div class="recraft-milestone-icon"><Icon name="check-circle-2" /></div>
            <h2>{settings.vacationMode ? '假期中，复习已暂停' : reached ? '已达成本轮目标' : '本轮已结束'}</h2>
            {pending && <p>另有 {pool.waiting.length} 张稍后巩固</p>}
            <p>本轮已处理 {done} 张{skipped.size > 0 && ' · 跳过 ' + skipped.size + ' 张'}{done > 0 && ' · 用时约 ' + elapsedMinutes + ' 分钟'}</p>
            <div class="recraft-row recraft-milestone-actions">
              {extra > 0 && <button class="mod-cta" onClick={() => {
                setBudget({ kind: 'count', limit: done + extra });
                const updated = new Date();
                setNow(updated);
                setQueueTime(updated);
                setEnded(false);
              }}>再来 {extra} 张</button>}
              <button class={extra > 0 ? 'recraft-outline' : 'mod-cta'} onClick={home}>返回</button>
            </div>
          </> : pending && <>
            <div class="recraft-milestone-icon"><Icon name="clock" /></div>
            <h2>还有 {pool.waiting.length} 张稍后巩固</h2>
            <p>下一张将在 {new Date(pending.fsrs!.due).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' })} 到期。</p>
            <div class="recraft-row recraft-milestone-actions">
              <button class="mod-cta" onClick={() => setEnded(true)}>结束本轮</button>
              <button class="recraft-outline" onClick={() => {
                setManualEarlyPath(pending.path);
                setCurrent(pending);
              }}>提前巩固</button>
            </div>
          </>}
        </div>
      </section>
    </>}
  </main>;
}
