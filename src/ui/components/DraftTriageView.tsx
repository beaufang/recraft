import { useEffect, useId, useState } from 'preact/hooks';
import type { CardRecord, CardStatus } from '../../core';
import { formatCreated } from '../format';
import type { WorkspaceProps } from '../host';
import { showMenu } from '../menu';
import { useShortcuts } from '../useShortcuts';
import { markdownProps, RewriteForm, Sections, Topics, useCardContent, useParsedCards } from './CardContent';
import { EmptyState } from './EmptyState';
import { Icon } from './Icon';
import { MarkdownBlock } from './MarkdownBlock';

/** The first line of a question, without the markup a list row cannot show. */
function headline(question: string): string {
  return question.split('\n').find(line => line.trim())?.replace(/[*`#>]/g, '').trim() ?? '';
}

interface TriageUndo {
  readonly label: string;
  readonly items: readonly { path: string; id: string; toStatus: CardStatus; previousNote: string; note: string }[];
}

export function DraftTriageView(props: WorkspaceProps) {
  const { host, app } = props;
  const layoutLabel = useId();
  const drafts = props.cards.filter(item => item.status === 'draft');
  const parsedOf = useParsedCards(props, drafts);
  const [layout, setLayout] = useState<'single' | 'list'>('single');
  const [viewing, setViewing] = useState<string>();
  const [selected, setSelected] = useState<readonly string[]>([]);
  const [writing, setWriting] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [undo, setUndo] = useState<TriageUndo>();
  useEffect(() => {
    if (!undo) return;
    const id = window.setTimeout(() => setUndo(undefined), 8000);
    return () => window.clearTimeout(id);
  }, [undo]);
  // A draft without a question cannot be decided here yet, so it waits at the end of the line.
  const unready = (item: CardRecord) => parsedOf(item.path)?.questionFromTitle === true;
  const ordered = [...drafts].sort((a, b) => Number(unready(a)) - Number(unready(b)));
  const card = ordered.find(item => item.path === viewing) ?? ordered.find(item => !unready(item)) ?? ordered[0];
  const parsed = useCardContent(props, card);
  const currentIndex = card ? ordered.indexOf(card) : -1;
  const previous = currentIndex >= 0 && ordered.length > 1
    ? ordered[(currentIndex - 1 + ordered.length) % ordered.length] : undefined;
  const following = currentIndex >= 0 && ordered.length > 1
    ? ordered[(currentIndex + 1) % ordered.length] : undefined;
  const decidable = ordered.filter(item => parsedOf(item.path)?.questionFromTitle === false);
  // Only drafts still listed can be chosen, so one decided elsewhere drops out of the selection by itself.
  const chosen = selected.filter(path => decidable.some(item => item.path === path));
  const all = decidable.length > 0 && chosen.length === decidable.length;
  const canApprove = Boolean(card && !busy && parsed && !parsed.questionFromTitle);
  const actionLabels: Record<CardStatus, string> = {
    active: '已加入复习', graduated: '已毕业', rewrite: '已标待改', paused: '已暂缓', draft: '已恢复草稿',
  };

  function changeCard(target: CardRecord, status: CardStatus, note?: string) {
    if (busy) return;
    setBusy(true);
    void host.updateCardStatus(target.path, status, note?.trim() || undefined, {
      id: target.id, status: target.status, note: target.note ?? '',
    }).then(ok => {
      if (ok) {
        setWriting(undefined);
        setUndo({
          label: actionLabels[status],
          items: [{ path: target.path, id: target.id, previousNote: target.note ?? '',
            toStatus: status, note: status === 'active' ? '' : (note?.trim() || target.note || '') }],
        });
      }
    }).finally(() => setBusy(false));
  }

  function revertUndo() {
    if (!undo || busy) return;
    const snapshot = undo;
    setBusy(true);
    void (async () => {
      for (const item of snapshot.items) {
        await host.updateCardStatus(item.path, 'draft', item.previousNote, {
          id: item.id, status: item.toStatus, note: item.note,
        });
      }
      setUndo(undefined);
    })().finally(() => setBusy(false));
  }

  useShortcuts(props, key => {
    if (busy || writing) return false;
    if (key === 'z' && undo) { revertUndo(); return true; }
    if (!card || layout !== 'single') return false;
    if (key === 'enter' && canApprove) { changeCard(card, 'active'); return true; }
    if (key === 'r') { setWriting(card.path); return true; }
    if (key === 'g') { changeCard(card, 'graduated'); return true; }
    if (key === 'e') { void host.openCardForEdit(card.path); return true; }
    if ((key === 'arrowleft' || key === 'p') && previous) {
      setViewing(previous.path);
      return true;
    }
    if ((key === 'arrowright' || key === 'n') && following) {
      setViewing(following.path);
      return true;
    }
    return false;
  });

  const undoBanner = undo ? <div class="recraft-undo-bar" role="status">
    <span>{undo.label}（{undo.items.length} 张）</span>
    <button disabled={busy} aria-keyshortcuts="Z" onClick={revertUndo}>
      <Icon name="undo-2" />撤销<kbd>Z</kbd>
    </button>
  </div> : null;

  if (!card) return <EmptyState icon="check-circle-2" title="草稿已审完"
    description="把提示词和学习材料一起发给外部 AI，生成新草稿。">
    {undoBanner}
    <button class="recraft-outline" onClick={() => void host.copyAiSpec()}>
      <Icon name="clipboard-copy" />复制 AI 制卡提示词
    </button>
  </EmptyState>;

  // Closures below cannot see the guard, so they work with a name that is known to be set.
  const current: CardRecord = card;
  const change = (status: CardStatus, note?: string) => changeCard(current, status, note);
  async function apply(status: 'active' | 'graduated') {
    if (busy) return;
    setBusy(true);
    const updated: TriageUndo['items'][number][] = [];
    try {
      for (const path of chosen) {
        const item = drafts.find(draft => draft.path === path);
        if (item && await host.updateCardStatus(path, status, undefined, { id: item.id, status: item.status, note: item.note ?? '' })) {
          updated.push({ path: item.path, id: item.id, previousNote: item.note ?? '',
            toStatus: status, note: status === 'active' ? '' : (item.note ?? '') });
        }
      }
      if (updated.length) setUndo({ label: actionLabels[status], items: updated });
      setSelected([]);
    } finally {
      setBusy(false);
    }
  }
  const edit = () => void host.openCardForEdit(card.path);
  const graduate = () => change('graduated');
  const block = markdownProps(props, card.path);
  return <section key={card.path} class={'recraft-column recraft-triage' + (layout === 'single' ? ' is-single' : '')}>
    <div class="recraft-row recraft-between recraft-caption">
      <span>{layout === 'single' ? card.title : '草稿'}</span>
      <div class="recraft-row">
        {undoBanner}
        <span hidden id={layoutLabel}>浏览方式</span>
        <div class="recraft-layout" role="group" aria-labelledby={layoutLabel}>
          <button aria-pressed={layout === 'list'} onClick={() => setLayout('list')}>列表</button>
          <button aria-pressed={layout === 'single'} onClick={() => setLayout('single')}>单卡</button>
        </div>
        <span class="recraft-pill is-draft">待审 {drafts.length} 张</span>
        {layout === 'single' && previous &&
          <button aria-keyshortcuts="ArrowLeft" onClick={() => setViewing(previous.path)}>
            <Icon name="chevron-left" />上一张<kbd>←</kbd>
          </button>}
        {layout === 'single' && following &&
          <button aria-keyshortcuts="ArrowRight" onClick={() => setViewing(following.path)}>
            下一张<kbd>→</kbd><Icon name="chevron-right" />
          </button>}
      </div>
    </div>
    {layout === 'list' ? <>
      <label class="recraft-row recraft-pick-label">
        <input type="checkbox" checked={all} disabled={busy}
          onChange={() => setSelected(all ? [] : decidable.map(item => item.path))} />全选
      </label>
      {ordered.map(item => {
        const waiting = unready(item);
        const created = formatCreated(item.createdAt, new Date());
        const title = waiting ? item.title : headline(parsedOf(item.path)?.question ?? '') || item.title;
        return <div key={item.path} class="recraft-row recraft-between recraft-pick">
          <label class="recraft-pick-check" aria-label={'选择草稿：' + title}>
            <input type="checkbox" checked={chosen.includes(item.path)} disabled={busy || !parsedOf(item.path) || waiting}
              // Works from the previous selection, not from this render's, so quick clicks in a row all count.
              onChange={() => setSelected(previous => {
                const kept = previous.filter(path => decidable.some(entry => entry.path === path));
                return kept.includes(item.path) ? kept.filter(path => path !== item.path) : [...kept, item.path];
              })} />
          </label>
          <button class="recraft-pick-text" disabled={busy}
            onClick={() => { setViewing(item.path); setLayout('single'); }}>
            {title}
          </button>
          {waiting && <span class="recraft-muted recraft-pick-meta">尚未填写问题</span>}
          {created && <span class="recraft-muted recraft-pick-meta">{created.label}</span>}
        </div>;
      })}
      <div class="recraft-row recraft-actions">
        <button class="mod-cta" disabled={busy || !chosen.length} onClick={() => void apply('active')}>
          {busy ? '正在处理…' : chosen.length ? `将选中的 ${chosen.length} 张加入复习` : '加入复习'}
        </button>
        <button disabled={busy || !chosen.length} onClick={() => void apply('graduated')}>毕业</button>
      </div>
    </> : <>
      {parsed ? <>
        <MarkdownBlock {...block} className="recraft-question" markdown={parsed.question} />
        {parsed.questionFromTitle && <p class="recraft-muted">这张草稿还没有问题，先编辑原卡补上问题，再加入复习。</p>}
        {parsed.hint && <MarkdownBlock {...block} markdown={'## 提示\n' + parsed.hint} />}
        {!!parsed.keyPoints.length && <MarkdownBlock {...block}
          markdown={'## 要点\n' + parsed.keyPoints.map(point => '- ' + point).join('\n')} />}
        <Sections app={app} host={host} path={card.path} items={parsed.sections} />
        <Topics card={card} />
      </> : <p>{parsed === null ? '无法读取草稿，请检查原笔记。' : '正在读取…'}</p>}
      <div class="recraft-actions">
        {writing === card.path
          ? <RewriteForm save={note => change('rewrite', note)} busy={busy} cancel={() => setWriting(undefined)} />
          : <div class="recraft-row">
            <button class="mod-cta" aria-keyshortcuts="Enter" disabled={!canApprove} onClick={() => change('active')}>
              加入复习<kbd>Enter</kbd>
            </button>
            <button aria-keyshortcuts="R" disabled={busy} onClick={() => setWriting(card.path)}>标待改<kbd>R</kbd></button>
            <button class="recraft-draft-secondary" title="保留笔记，退出复习" aria-keyshortcuts="G"
              disabled={busy} onClick={graduate}>毕业<kbd>G</kbd></button>
            <button class="recraft-draft-secondary" aria-keyshortcuts="E" onClick={edit}>编辑原卡<kbd>E</kbd></button>
            <button class="recraft-draft-more" aria-label="更多草稿操作" aria-haspopup="menu" disabled={busy}
              onClick={event => showMenu(event.currentTarget, event, [
                { title: '编辑原卡', icon: 'square-pen', onClick: edit },
                { title: '毕业 · 保留笔记，退出复习', icon: 'archive', onClick: graduate },
              ])}><Icon name="ellipsis" /></button>
          </div>}
      </div>
    </>}
  </section>;
}
