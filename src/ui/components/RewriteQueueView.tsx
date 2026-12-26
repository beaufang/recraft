import type { WorkspaceProps } from '../host';
import { Topics } from './CardContent';

export function RewriteQueueView({ cards, host }: WorkspaceProps) {
  const queue = cards.filter(card => card.status === 'rewrite');
  if (!queue.length) return <p class="recraft-empty">目前没有待修订的卡片。</p>;
  return <section>{queue.map(card => <article key={card.path} class="recraft-item">
    <strong>{card.title}</strong>
    {card.note && <p class="recraft-note">{card.note}</p>}
    <div class="recraft-muted">遗忘 {card.fsrs?.lapses ?? 0} 次</div>
    <Topics card={card} />
    <div class="recraft-row">
      <button onClick={() => void host.openCardForEdit(card.path)}>分栏编辑修订</button>
      <button onClick={() => void host.updateCardStatus(card.path, 'active', undefined,
        { status: card.status, note: card.note ?? '' })}>修订完成 → 恢复复习</button>
      <button onClick={() => void host.updateCardStatus(card.path, 'graduated', undefined,
        { status: card.status })}>归档毕业</button>
    </div>
  </article>)}</section>;
}
