import { useState } from 'preact/hooks';
import type { CardRecord, CardStatus } from '../../core';
import type { RecraftViewHost } from '../host';
import { showMenu } from '../menu';
import { Icon } from './Icon';

export const statuses = { active: '复习中', draft: '草稿', paused: '暂缓', rewrite: '待改', graduated: '已毕业' };
export const transitions = [
  ['rewrite', '标待改', 'pencil-line'], ['paused', '暂缓', 'pause'], ['graduated', '毕业', 'archive'],
] as const;

export function changeStatus(host: RecraftViewHost, card: CardRecord, status: CardStatus) {
  return host.updateCardStatus(card.path, status, undefined, {
    id: card.id, status: card.status, note: card.note ?? '',
  });
}

export function CardStar({ card, host, disabled }: {
  card: CardRecord; host: RecraftViewHost; disabled?: boolean;
}) {
  const [saving, setSaving] = useState(false);
  return <button class="recraft-star" aria-pressed={card.priority === 'high'}
    aria-label={card.priority ? '取消重点' : '标记重点'} disabled={disabled || saving} onClick={() => {
      setSaving(true);
      void host.toggleCardPriority(card).finally(() => setSaving(false));
    }}><Icon name="star" /></button>;
}

export function CardActions({ card, host, ready, exclude }: {
  card: CardRecord; host: RecraftViewHost; ready: boolean; exclude?: readonly ('edit' | 'original')[];
}) {
  const [busy, setBusy] = useState(false);
  function change(status: CardStatus) {
    if (busy) return;
    setBusy(true);
    void changeStatus(host, card, status).finally(() => setBusy(false));
  }
  return <button disabled={busy} aria-label="更多操作" title="更多操作" onClick={event => showMenu(event.currentTarget, event, [
    ...(card.status !== 'active' && ready ? [{ title: card.status === 'draft' ? '加入复习' : '恢复复习',
      icon: 'play', onClick: () => change('active') }] : []),
    ...transitions.filter(([status]) => status !== card.status)
      .map(([status, title, icon]) => ({ title, icon, onClick: () => change(status) })),
    ...(!exclude?.includes('edit') ? [{ title: '编辑原卡', icon: 'square-pen', onClick: () => void host.openCardForEdit(card.path) }] : []),
    ...(!exclude?.includes('original') ? [{ title: '查看原文', icon: 'file-text', onClick: () => void host.openOriginal(card.path) }] : []),
  ])}><Icon name="ellipsis" /></button>;
}
