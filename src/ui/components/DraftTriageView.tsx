import { useState } from 'preact/hooks';
import type { CardRecord, CardStatus } from '../../core';
import { formatCreated } from '../format';
import type { WorkspaceProps } from '../host';
import { useShortcuts } from '../useShortcuts';
import { markdownProps, RewriteForm, Sections, Topics, useCardContent, useParsedCards } from './CardContent';
import { Icon } from './Icon';
import { MarkdownBlock } from './MarkdownBlock';

/** The first line of a question, without the markup a list row cannot show. */
function headline(question: string): string {
  return question.split('\n').find(line => line.trim())?.replace(/[*`#>]/g, '').trim() ?? '';
}

export function DraftTriageView(props: WorkspaceProps) {
  const { host, app } = props;
  const drafts = props.cards.filter(item => item.status === 'draft');
  const parsedOf = useParsedCards(props, drafts);
  const [layout, setLayout] = useState<'single' | 'list'>('single');
  const [viewing, setViewing] = useState<string>();
  const [selected, setSelected] = useState<readonly string[]>([]);
  const [writing, setWriting] = useState<string>();
  const [busy, setBusy] = useState(false);
  // A draft without a question cannot be decided here yet, so it waits at the end of the line.
  const unready = (item: CardRecord) => parsedOf(item.path)?.questionFromTitle === true;
  const ordered = [...drafts].sort((a, b) => Number(unready(a)) - Number(unready(b)));
  const card = ordered.find(item => item.path === viewing) ?? ordered.find(item => !unready(item)) ?? ordered[0];
  const parsed = useCardContent(props, card);
  const following = card ? ordered[(ordered.indexOf(card) + 1) % ordered.length] : undefined;
  const decidable = ordered.filter(item => !unready(item));
  // Only drafts still listed can be chosen, so one decided elsewhere drops out of the selection by itself.
  const chosen = selected.filter(path => decidable.some(item => item.path === path));
  const all = decidable.length > 0 && chosen.length === decidable.length;
  const canApprove = Boolean(card && !busy && parsed && !parsed.questionFromTitle);

  function changeCard(target: CardRecord, status: CardStatus, note?: string) {
    if (busy) return;
    setBusy(true);
    void host.updateCardStatus(target.path, status, note, {
      status: target.status, ...(status === 'active' ? { note: target.note ?? '' } : {}),
    }).then(ok => {
      if (ok) setWriting(undefined);
    }).finally(() => setBusy(false));
  }

  useShortcuts(props, key => {
    if (!card || layout !== 'single' || busy || writing) return false;
    if (key === 'enter' && canApprove) { changeCard(card, 'active'); return true; }
    if (key === 'r') { setWriting(card.path); return true; }
    if (key === 'g') { changeCard(card, 'graduated'); return true; }
    if (key === 'e') { void host.openCardForEdit(card.path); return true; }
    if ((key === 'arrowright' || key === 'n') && following && ordered.length > 1) {
      setViewing(following.path);
      return true;
    }
    return false;
  });

  if (!card) return <section class="recraft-empty">
    <div class="recraft-milestone">
      <div class="recraft-milestone-icon"><Icon name="check-circle-2" /></div>
      <h2>草稿已审完</h2>
      <p>可以复制制卡规范交给外部 AI 生成新卡片，或直接开始复习。</p>
      <div class="recraft-row recraft-milestone-actions">
        <button class="recraft-outline" onClick={() => void host.copyAiSpec()}>
          <Icon name="clipboard-copy" />复制 AI 制卡规范
        </button>
      </div>
    </div>
  </section>;

  // Closures below cannot see the guard, so they work with a name that is known to be set.
  const current: CardRecord = card;
  const change = (status: CardStatus, note?: string) => changeCard(current, status, note);
  async function apply(status: 'active' | 'graduated') {
    if (busy) return;
    setBusy(true);
    try {
      for (const path of chosen) {
        const item = drafts.find(draft => draft.path === path);
        if (item) await host.updateCardStatus(path, status, undefined, { status: item.status, note: item.note ?? '' });
      }
      setSelected([]);
    } finally {
      setBusy(false);
    }
  }
  const block = markdownProps(props, card.path);
  return <section key={card.path} class="recraft-column recraft-triage">
    <div class="recraft-row recraft-between recraft-caption">
      <span>{layout === 'single' ? card.title : '草稿'}</span>
      <div class="recraft-row">
        <div class="recraft-layout" role="group" aria-label="浏览方式">
          <button aria-pressed={layout === 'single'} onClick={() => setLayout('single')}>单卡</button>
          <button aria-pressed={layout === 'list'} onClick={() => setLayout('list')}>列表</button>
        </div>
        <span class="recraft-pill">待审 {drafts.length} 张</span>
        {layout === 'single' && following && ordered.length > 1 &&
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
            <input type="checkbox" checked={chosen.includes(item.path)} disabled={busy || waiting}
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
        <button disabled={busy || !chosen.length} onClick={() => void apply('graduated')}>归档</button>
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
            <button aria-keyshortcuts="G" disabled={busy} onClick={() => change('graduated')}>归档<kbd>G</kbd></button>
            <button aria-keyshortcuts="E" onClick={() => void host.openCardForEdit(card.path)}>编辑原卡<kbd>E</kbd></button>
          </div>}
      </div>
    </>}
  </section>;
}
