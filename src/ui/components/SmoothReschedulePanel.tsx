import { useMemo, useState } from 'preact/hooks';
import { planSmoothReschedule } from '../../core';
import type { WorkspaceProps } from '../host';
import { priorities } from '../scopes';
import { Icon } from './Icon';

export function SmoothReschedulePanel({ cards, settings, host, close }: WorkspaceProps & { close: () => void }) {
  const [customCap, setCustomCap] = useState<string | null>(null);
  const cap = customCap ?? String(settings.dailyRescheduleCap);
  const parsedCap = Number(cap);
  const valid = Number.isSafeInteger(parsedCap) && parsedCap >= 1;
  const [preview, setPreview] = useState<ReturnType<typeof planSmoothReschedule>>();
  const busy = preview !== undefined;
  const visible = useMemo(() => preview ?? planSmoothReschedule(cards, settings, new Date(),
    { dailyCap: valid ? parsedCap : settings.dailyRescheduleCap }), [cards, settings, parsedCap, valid, preview]);

  function step(delta: number) {
    const base = valid ? parsedCap : settings.dailyRescheduleCap;
    setCustomCap(String(Math.max(1, base + delta)));
  }

  return <section class="recraft-column recraft-panel">
    <div class="recraft-subhead">
      <button type="button" class="recraft-back" disabled={busy} onClick={close}>
        <Icon name="arrow-left" />返回
      </button>
    </div>
    <h2>平滑摊薄</h2>
    <div class="recraft-field">
      <label htmlFor="recraft-daily-cap">每日舒适上限</label>
      <div class="recraft-stepper">
        <button type="button" class="recraft-outline" aria-label="减少每日上限" disabled={busy || (valid && parsedCap <= 1)}
          onClick={() => step(-1)}><Icon name="minus" /></button>
        <input id="recraft-daily-cap" type="number" min="1" step="1" value={cap} disabled={busy}
          onInput={event => setCustomCap(event.currentTarget.value)} />
        <button type="button" class="recraft-outline" aria-label="增加每日上限" disabled={busy}
          onClick={() => step(1)}><Icon name="plus" /></button>
        <span class="recraft-muted">张 / 天</span>
      </div>
    </div>
    <p>仅顺延逾期卡片的到期日，不影响已积累的记忆稳定度与难度曲线。</p>
    {valid ? <>
      <strong>将 {visible.totalOverdue} 张分到 {visible.totalDays} 天</strong>
      <div>{visible.buckets.map(bucket => <article key={bucket.dateLabel} class="recraft-item">
        <div class="recraft-row">
          <time>{bucket.dateLabel}</time> · {bucket.cards.length} 张
          {[...new Set(bucket.cards.map(item => item.priority))].map(priority =>
            <span key={priority} class={'recraft-pill' + (priority === 'high' ? '' : ' is-neutral')}>
              {priorities[priority]}
            </span>)}
        </div>
        <div class="recraft-muted">{bucket.cards.slice(0, 3).map(item => item.title).join('、')}
          {bucket.cards.length > 3 && '…'}</div>
      </article>)}</div>
    </> : <p role="alert">请输入大于零的整数。</p>}
    <div class="recraft-row recraft-actions">
      <button class="mod-cta" disabled={settings.vacationMode || busy || !valid || !visible.moves.length} onClick={() => {
        setPreview(visible);
        void host.applySmoothReschedule(visible).then(close).finally(() => setPreview(undefined));
      }}>{busy ? '正在调整…' : '确认调整到期日'}</button>
      <button disabled={busy} onClick={close}>取消</button>
    </div>
  </section>;
}
