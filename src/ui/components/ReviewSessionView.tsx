import { Component, Notice } from 'obsidian';
import { useEffect, useLayoutEffect, useMemo, useState } from 'preact/hooks';
import { buildReviewQueue, isBudgetReached, type CardRecord, type FsrsCardState, type ReviewOutcome } from '../../core';
import type { SessionOptions, WorkspaceProps } from '../host';
import { extendBudget, sessionPool, sessionProgress } from '../session';
import { useShortcuts } from '../useShortcuts';
import { Icon } from './Icon';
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

export function ReviewSessionView(props: Props) {
  const { cards, settings, host, home, options } = props;
  const { scope } = options;
  const [start] = useState(() => new Date());
  const [now, setNow] = useState(start);
  const [queueTime, setQueueTime] = useState(start);
  const [budget, setBudget] = useState(options.budget);
  const [skipped, setSkipped] = useState<ReadonlySet<string>>(() => new Set());
  const [done, setDone] = useState(0);
  const [refresh, setRefresh] = useState(0);
  const [ended, setEnded] = useState(false);
  const [leech, setLeech] = useState<LeechPrompt>();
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
  const remaining = pool.ready.length + pool.waiting.length;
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
  const progress = sessionProgress(budget, done, remaining, now.getTime() - start.getTime());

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

  function advance(previous: CardRecord, result?: ReviewOutcome) {
    if (result) {
      reviewed.set(previous.path, result.nextState);
      const misses = (again.get(previous.path) ?? 0) + Number(result.grade === 1);
      again.set(previous.path, misses);
      if (result.isLeech) setLeech({ card: previous, lapses: result.nextState.lapses, reason: 'lapses' });
      else if (result.grade === 1 && misses === 2) setLeech({ card: previous, lapses: result.nextState.lapses, reason: 'session' });
    }
    setWritingPath(undefined);
    setManualEarlyPath(null);
    setCurrent(undefined);
    setDone(value => value + 1);
    const updated = new Date();
    setNow(updated);
    setQueueTime(updated);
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
      if (ok) setLeech(undefined);
    }, () => setBusy(false));
  }

  // The prompt owns the keys while it is up: R moves the card, Enter or Space keeps reviewing.
  useShortcuts(props, key => {
    if (!leech || busy) return false;
    if (key === 'r') { moveToRewrite(); return true; }
    if (key === 'enter' || key === ' ') { setLeech(undefined); return true; }
    return false;
  });

  return <main class="recraft-session">
    <progress aria-label="会期进度" class="recraft-progress" max={1} value={complete ? 1 : progress} />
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
      counter={done + (budget.kind === 'count' ? ' / ' + budget.limit : ' 张') +
        (budget.kind === 'minutes' ? ' · 剩余 ' + Math.ceil(budget.limit * (1 - progress)) + ' 分钟' : '')}
      writing={writing} setWriting={open => setWritingPath(open ? card.path : undefined)}
      advance={advance} busy={busy} setBusy={setBusy} /> :
      <section class="recraft-empty">
        {corrupted ? <>
          <h2>当前卡片的调度信息已损坏</h2>
          <p>{corrupted.title}</p>
          <p class="recraft-muted">已暂停评分并保留原始数据，请打开原笔记修复 Frontmatter。</p>
          <div class="recraft-row">
            <button class="mod-cta" onClick={() => void host.openCardForEdit(corrupted.path)}>打开修复</button>
            <button onClick={() => {
              setWritingPath(undefined);
              setManualEarlyPath(null);
              setCurrent(undefined);
              setQueueTime(new Date());
            }}>继续下一张</button>
          </div>
        </> : leech ? <>
          <h2>{leech.reason === 'lapses' ? `这张卡已经忘了 ${leech.lapses} 次` : '这张卡本轮又忘了两次'}</h2>
          <p>{leech.card.title}</p>
          <p class="recraft-muted">通常是因为问题太宽或答案太长，换个问法往往比硬背有效。</p>
          <div class="recraft-row">
            <button class="recraft-outline" disabled={busy} aria-keyshortcuts="R" onClick={moveToRewrite}>
              <Icon name="pencil-line" />转入待修订<kbd>R</kbd>
            </button>
            <button disabled={busy} aria-keyshortcuts="Enter Space" onClick={() => setLeech(undefined)}>继续复习</button>
          </div>
        </> : complete ? <>
          <h2>{settings.vacationMode ? '假期中，复习已暂停' : reached ? '已达成本轮目标' : '本轮已结束'}</h2>
          <p>本轮已处理 {done} 张{skipped.size > 0 && ' · 跳过 ' + skipped.size + ' 张'}</p>
          {remaining > 0 && <button class="mod-cta" onClick={() => {
            setBudget(extendBudget(done));
            const updated = new Date();
            setNow(updated);
            setQueueTime(updated);
            setEnded(false);
          }}>再来 5 张</button>}
          <button onClick={home}>返回</button>
        </> : pending && <>
          <h2>还有 {pool.waiting.length} 张稍后巩固</h2>
          <p>下一张将在 {new Date(pending.fsrs!.due).toLocaleTimeString()} 到期。</p>
          <div class="recraft-row">
            <button class="mod-cta" onClick={() => {
              setManualEarlyPath(pending.path);
              setCurrent(pending);
            }}>提前巩固</button>
            <button onClick={() => setEnded(true)}>结束本轮</button>
          </div>
        </>}
      </section>}
  </main>;
}
