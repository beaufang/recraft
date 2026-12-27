import { showMenu } from '../menu';
import { changeStatus } from './CardActions';
import type { WorkspaceProps } from '../host';
import { markdownProps, Topics, useParsedCards } from './CardContent';
import { EmptyState } from './EmptyState';
import { Icon } from './Icon';
import { MarkdownBlock } from './MarkdownBlock';

export function RewriteQueueView(props: WorkspaceProps) {
  const { cards, host, settings } = props;
  const queue = cards.filter(card => card.status === 'rewrite');
  const parsedOf = useParsedCards(props, queue);
  if (!queue.length) return <EmptyState icon="check-circle-2" title="目前没有待改的卡片"
    description="复习时遇到问题太宽或答案过长的卡片，可随时标为待改集中打磨。" />;
  return <section class="recraft-column recraft-panel">
    <div class="recraft-row recraft-between recraft-caption">
      <span>待改队列</span>
      <span class="recraft-pill is-warn">待改 {queue.length} 张</span>
    </div>
    {queue.map(card => {
      const parsed = parsedOf(card.path);
      const lapses = card.fsrs?.lapses ?? 0;
      const graduate = () => void changeStatus(host, card, 'graduated');
      const question = parsed && !parsed.questionFromTitle ? parsed.question : card.title;
      return <article key={card.path} class="recraft-item recraft-rewrite-card">
        <div class="recraft-rewrite-card-meta">
          <span>{card.title}</span>
          {lapses > 0 && <span class={'recraft-pill ' + (lapses >= settings.leechThreshold ? 'is-warn' : 'is-neutral')}>
            遗忘 {lapses} 次
          </span>}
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
            <Icon name="square-pen" /><span class="recraft-edit-split">分栏编辑</span><span class="recraft-edit-tab">编辑原卡</span>
          </button>
          <button class="recraft-outline" onClick={() => void host.updateCardStatus(card.path, 'active', undefined,
            { status: card.status, note: card.note ?? '' })}>
            <Icon name="check" />修订完成
          </button>
          <button class="recraft-graduate" title="保留笔记，退出复习" onClick={graduate}>
            <Icon name="archive" />毕业
          </button>
          <button class="recraft-draft-more" aria-label="更多修订操作" aria-haspopup="menu"
            onClick={event => showMenu(event.currentTarget, event, [
              { title: '毕业 · 保留笔记，退出复习', icon: 'archive', onClick: graduate },
            ])}><Icon name="ellipsis" /></button>
        </div>
      </article>;
    })}
  </section>;
}
