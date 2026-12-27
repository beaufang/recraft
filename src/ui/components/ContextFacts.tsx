import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks';
import { computeRetrievability, difficultyBand, type CardRecord } from '../../core';
import type { WorkspaceProps } from '../host';
import { formatDifficulty } from '../format';
import { Icon } from './Icon';
import { MarkdownBlock } from './MarkdownBlock';

function SourceExcerpt({ path, host, app, contextRevision }: Pick<WorkspaceProps, 'app' | 'host' | 'contextRevision'> & {
  path: string;
}) {
  const [text, setText] = useState<string | null>(null);
  useEffect(() => {
    let active = true;
    void host.readSourceExcerpt(path).then(value => { if (active) setText(value); });
    return () => { active = false; };
  }, [host, path, contextRevision]);
  return text ? <MarkdownBlock app={app} markdown={text} sourcePath={path} className="recraft-excerpt" /> : null;
}

export function ContextFacts({ app, host, card, settings, retention, contextRevision, expanded }: WorkspaceProps & {
  card: CardRecord;
  retention: number; expanded: boolean;
}) {
  const panel = useRef<HTMLElement>(null);
  const labelId = useId();
  useLayoutEffect(() => {
    const el = panel.current;
    const canvas = el?.closest('.recraft-canvas');
    if (!expanded || !el || !canvas || !el.closest('.is-phone')) return;
    // Only scroll the reading pane. Leave the toggle reachable above a long source list.
    const facts = el.getBoundingClientRect();
    const viewport = canvas.getBoundingClientRect();
    const delta = Math.min(facts.bottom - viewport.bottom + 16, facts.top - viewport.top - 72);
    if (delta > 0) canvas.scrollTop += delta;
  }, [expanded]);
  const links = useMemo(() => host.resolveContextLinks(card.path), [host, card.path, contextRevision]);
  const { fsrs } = card;
  const percent = (value: number) => Number((value * 100).toFixed(2)) + '%';
  let recall = '—';
  if (fsrs && !card.fsrsError) {
    try {
      recall = percent(computeRetrievability(fsrs, new Date(), settings));
    } catch {
      recall = '暂不可用';
    }
  }
  return <aside ref={panel} class={'recraft-facts' + (expanded ? ' is-open' : '')} aria-labelledby={labelId}>
    <span hidden id={labelId}>卡片脉络</span>
    {(['outgoing', 'backlink'] as const).map(relation => {
      const subset = links.filter(link => link.relation === relation);
      if (!subset.length) return null;
      return <section key={relation}>
        <div class="recraft-caption"><Icon name={relation === 'outgoing' ? 'link-2' : 'corner-up-left'} />
          {relation === 'outgoing' ? '来源笔记' : '反向链接'} · {subset.length}
        </div>
        {subset.map((link, index) => <div class="recraft-source" key={link.path}>
          <button title={link.path} onClick={() => void host.openContextNote(link.path)}>
            <span>{link.title}</span><Icon name="arrow-up-right" />
          </button>
          {relation === 'outgoing' && index < 2 && <SourceExcerpt
            app={app} host={host} path={link.path} contextRevision={contextRevision} />}
        </div>)}
      </section>;
    })}
    <section>
      <div class="recraft-caption"><Icon name="activity" />记忆状态</div>
      <dl>
        {fsrs && <>
          <div title="预计记忆保持率从 100% 降至 90% 所需的天数"><dt>稳定度</dt><dd>{Number(fsrs.stability.toPrecision(3))} 天</dd></div>
          <div title="FSRS 评估的卡片固有回忆难度"><dt>难度</dt><dd>{formatDifficulty(difficultyBand(fsrs.difficulty))}</dd></div>
          <div title="算法推算此刻能成功回忆的概率"><dt>可提取率</dt><dd>{recall}</dd></div>
          <div><dt>复习 / 遗忘</dt><dd>{fsrs.reps} / {fsrs.lapses}</dd></div>
        </>}
        <div title="期望到达下次复习日时的记忆保持率"><dt>目标保持率</dt><dd>{percent(retention)}</dd></div>
      </dl>
      {!fsrs && <p class="recraft-muted">首次评分后显示稳定度和难度。</p>}
    </section>
  </aside>;
}
