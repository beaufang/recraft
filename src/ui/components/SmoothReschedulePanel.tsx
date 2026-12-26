import { useMemo, useState } from 'preact/hooks';
import { planSmoothReschedule } from '../../core';
import type { WorkspaceProps } from '../host';
import { priorities } from '../scopes';

export function SmoothReschedulePanel({ cards, settings, host, close }: WorkspaceProps & { close: () => void }) {
  const [customCap, setCustomCap] = useState<string | null>(null);
  const cap = customCap ?? String(settings.dailyRescheduleCap);
  const valid = Number.isSafeInteger(Number(cap)) && Number(cap) >= 1;
  const [preview, setPreview] = useState<ReturnType<typeof planSmoothReschedule>>();
  const busy = preview !== undefined;
  const visible = useMemo(() => preview ?? planSmoothReschedule(cards, settings, new Date(),
    { dailyCap: valid ? Number(cap) : settings.dailyRescheduleCap }), [cards, settings, cap, valid, preview]);
  return <section class="recraft-column recraft-panel">
    <h2>平滑摊薄</h2>
    <label>每日舒适上限<input type="number" min="1" step="1" value={cap} disabled={busy}
      onInput={event => setCustomCap(event.currentTarget.value)} /></label>
    <div class="recraft-muted">仅调整逾期卡片的到期日。稳定度 sr_stability 和难度 sr_difficulty 保持不变。</div>
    {valid ? <>
      <strong>将 {visible.totalOverdue} 张分到 {visible.totalDays} 天</strong>
      <div>{visible.buckets.map(bucket => <article key={bucket.dateLabel} class="recraft-item">
        <div class="recraft-row">
          <time>{bucket.dateLabel}</time> · {bucket.cards.length} 张
          {[...new Set(bucket.cards.map(item => item.priority))].map(priority =>
            <span key={priority} class="recraft-pill">{priorities[priority]}</span>)}
        </div>
        <div class="recraft-muted">{bucket.cards.slice(0, 3).map(item => item.title).join('、')}
          {bucket.cards.length > 3 && '…'}</div>
      </article>)}</div>
    </> : <p>请输入大于零的整数。</p>}
    <div class="recraft-row recraft-actions">
      <button class="mod-cta" disabled={settings.vacationMode || busy || !valid || !visible.moves.length} onClick={() => {
        setPreview(visible);
        void host.applySmoothReschedule(visible).then(close).finally(() => setPreview(undefined));
      }}>{busy ? '正在调整…' : '确认调整到期日'}</button>
      <button disabled={busy} onClick={close}>取消</button>
    </div>
  </section>;
}
