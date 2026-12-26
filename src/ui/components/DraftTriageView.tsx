import { useEffect, useRef, useState } from 'preact/hooks';
import { parseCardMarkdown, type CardRecord, type CardStatus, type ParsedCard } from '../../core';
import { formatCreated } from '../format';
import type { WorkspaceProps } from '../host';
import { markdownProps, RewriteForm, Sections, Topics, useCardContent } from './CardContent';
import { Icon } from './Icon';
import { MarkdownBlock } from './MarkdownBlock';

type ParsedOf = (path: string) => ParsedCard | null | undefined;

/** Every draft's content, read a few files at a time and kept by revision so an edit re-reads one card, not all. */
function useParsedCards({ host, contentRevision, settings }: WorkspaceProps, paths: readonly string[]): ParsedOf {
  const cache = useRef(new Map<string, { revision: number; parsed: ParsedCard | null }>());
  const [, refresh] = useState(0);
  const key = paths.join('\n') + '\n' + contentRevision + '\n' + settings.headingAliases.question.join('\n');
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      for (let i = 0; i < paths.length && !cancelled; i += 6) {
        await Promise.all(paths.slice(i, i + 6).map(async path => {
          const revision = host.getCardRevision(path);
          if (cache.current.get(path)?.revision === revision) return;
          const source = await host.readCardMarkdown(path);
          if (cancelled) return;
          cache.current.set(path, { revision, parsed: source === null ? null
            : parseCardMarkdown(source, { fallbackTitle: '', headingAliases: settings.headingAliases }) });
        }));
        if (!cancelled) refresh(value => value + 1);
      }
    })();
    return () => { cancelled = true; };
  }, [key, host, settings.headingAliases]);
  return path => cache.current.get(path)?.parsed;
}

/** The first line of a question, without the markup a list row cannot show. */
function headline(question: string): string {
  return question.split('\n').find(line => line.trim())?.replace(/[*`#>]/g, '').trim() ?? '';
}

export function DraftTriageView(props: WorkspaceProps) {
  const { host, app } = props;
  const drafts = props.cards.filter(item => item.status === 'draft');
  const parsedOf = useParsedCards(props, drafts.map(item => item.path));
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

  if (!card) return <section class="recraft-empty">
    <h2>草稿已审完</h2>
    <button onClick={() => void host.copyAiSpec()}>复制 AI 制卡规范</button>
  </section>;

  // Closures below cannot see the guard, so they work with a name that is known to be set.
  const current: CardRecord = card;
  function change(status: CardStatus, note?: string) {
    if (busy) return;
    setBusy(true);
    void host.updateCardStatus(current.path, status, note, {
      status: current.status, ...(status === 'active' ? { note: current.note ?? '' } : {}),
    }).then(ok => {
      if (ok) setWriting(undefined);
    }).finally(() => setBusy(false));
  }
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
          <button onClick={() => setViewing(following.path)}>下一张<Icon name="chevron-right" /></button>}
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
        return <div key={item.path} class="recraft-row recraft-between recraft-pick">
          <label class="recraft-row recraft-pick-label">
            <input type="checkbox" checked={chosen.includes(item.path)} disabled={busy || waiting}
              // Works from the previous selection, not from this render's, so quick clicks in a row all count.
              onChange={() => setSelected(previous => {
                const kept = previous.filter(path => decidable.some(item => item.path === path));
                return kept.includes(item.path) ? kept.filter(path => path !== item.path) : [...kept, item.path];
              })} />
            <button class="recraft-pick-text" disabled={busy}
              onClick={() => { setViewing(item.path); setLayout('single'); }}>
              {waiting ? item.title : headline(parsedOf(item.path)?.question ?? item.title)}
            </button>
            {waiting && <span class="recraft-muted">尚未填写问题</span>}
            {created && <span class="recraft-muted">{created.label}</span>}
          </label>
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
            <button class="mod-cta" disabled={busy || !parsed || parsed.questionFromTitle} onClick={() => change('active')}>加入复习</button>
            <button disabled={busy} onClick={() => setWriting(card.path)}>标待改</button>
            <button disabled={busy} onClick={() => change('graduated')}>归档</button>
            <button onClick={() => void host.openCardForEdit(card.path)}>编辑原卡</button>
          </div>}
      </div>
    </>}
  </section>;
}
