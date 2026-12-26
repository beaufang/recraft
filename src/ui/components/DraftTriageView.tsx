import { useState } from 'preact/hooks';
import type { CardStatus } from '../../core';
import type { WorkspaceProps } from '../host';
import { markdownProps, RewriteForm, Sections, Topics, useCardContent } from './CardContent';
import { MarkdownBlock } from './MarkdownBlock';

export function DraftTriageView(props: WorkspaceProps) {
  const drafts = props.cards.filter(item => item.status === 'draft');
  const card = drafts[0];
  const parsed = useCardContent(props, card);
  const [writing, setWriting] = useState<string>();
  const [busy, setBusy] = useState(false);
  const { host, app } = props;
  if (!card) return <section class="recraft-empty">
    <h2>草稿已审完</h2>
    <button onClick={() => void host.copyAiSpec()}>复制 AI 制卡规范</button>
  </section>;

  const change = (status: CardStatus, note?: string) => {
    if (busy) return;
    setBusy(true);
    void host.updateCardStatus(card.path, status, note, {
      status: card.status, ...(status === 'active' ? { note: card.note ?? '' } : {}),
    }).then(ok => {
      if (ok) setWriting(undefined);
    }).finally(() => setBusy(false));
  };
  const block = markdownProps(props, card.path);
  return <section key={card.path} class="recraft-column recraft-triage">
    <div class="recraft-row recraft-between recraft-caption">{card.title}<span class="recraft-pill">待审 {drafts.length} 张</span></div>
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
  </section>;
}
