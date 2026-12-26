import type { WorkspaceProps } from '../host';
import { markdownProps, Topics, useParsedCards } from './CardContent';
import { Icon } from './Icon';
import { MarkdownBlock } from './MarkdownBlock';

export function RewriteQueueView(props: WorkspaceProps) {
  const { cards, host, settings } = props;
  const queue = cards.filter(card => card.status === 'rewrite');
  const parsedOf = useParsedCards(props, queue);
  if (!queue.length) return <section class="recraft-empty">
    <Icon name="check-circle-2" />
    <h2>目前没有待修订的卡片</h2>
    <p>复习时遇到问题太宽或答案过长的卡片，可随时标为待修订集中打磨。</p>
  </section>;
  return <section class="recraft-column recraft-panel">
    <div class="recraft-row recraft-between recraft-caption">
      <span>待修订队列</span>
      <span class="recraft-pill is-warn">待改 {queue.length} 张</span>
    </div>
    {queue.map(card => {
      const parsed = parsedOf(card.path);
      const lapses = card.fsrs?.lapses ?? 0;
      const question = parsed && !parsed.questionFromTitle ? parsed.question : card.title;
      return <article key={card.path} class="recraft-item recraft-rewrite-card">
        <div class="recraft-rewrite-card-meta">
          <span>{card.title}</span>
          <span class={'recraft-pill ' + (lapses >= settings.leechThreshold ? 'is-warn' : 'is-neutral')}>
            遗忘 {lapses} 次
          </span>
        </div>
        <div class="recraft-rewrite-card-q">
          <MarkdownBlock {...markdownProps(props, card.path)} markdown={question} />
        </div>
        {card.note && <p class="recraft-rewrite-callout">
          <Icon name="pencil-line" /><span>{card.note}</span>
        </p>}
        {(card.links.length > 0 || card.tags.length > 0) && <Topics card={card} />}
        <div class="recraft-rewrite-card-actions">
          <button class="mod-cta" onClick={() => void host.openCardForEdit(card.path)}>
            <Icon name="square-pen" />分栏编辑修订
          </button>
          <button class="recraft-outline" onClick={() => void host.updateCardStatus(card.path, 'active', undefined,
            { status: card.status, note: card.note ?? '' })}>
            <Icon name="check" />修订完成
          </button>
          <button onClick={() => void host.updateCardStatus(card.path, 'graduated', undefined,
            { status: card.status })}>
            <Icon name="archive" />归档毕业
          </button>
        </div>
      </article>;
    })}
  </section>;
}
