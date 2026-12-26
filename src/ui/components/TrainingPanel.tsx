import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import {
  fitRequest, MIN_TRAIN, MIN_VALIDATE, prepareTraining, type FitResult, type HistoryIndex,
} from '../../core';
import type { WorkspaceProps } from '../host';

export function TrainingPanel({ index, host, settings, incomplete }: Pick<WorkspaceProps, 'host' | 'settings'> & {
  index: HistoryIndex; incomplete: boolean;
}) {
  const [opened, setOpened] = useState(false);
  const data = useMemo(() => opened && host.train ? prepareTraining(index.rows) : null, [opened, host, index]);
  const [busy, setBusy] = useState(false);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState('');
  const [result, setResult] = useState<FitResult>();
  const job = useRef<AbortController | null>(null);
  const model = settings.customWeights;
  const signature = JSON.stringify([settings.enableShortTerm, settings.relearningSteps.length,
    settings.dayRolloverHour, model]);
  useEffect(() => {
    job.current?.abort();
    setResult(undefined);
  }, [signature]);
  useEffect(() => () => job.current?.abort(), []);
  async function train() {
    if (!host.train || !data?.ready || incomplete || busy) return;
    const controller = new AbortController();
    job.current = controller;
    setBusy(true);
    setResult(undefined);
    setMessage('');
    try {
      const result = await host.train(fitRequest(data, settings), controller.signal);
      if (!controller.signal.aborted) setResult(result);
    } catch {
      setMessage(controller.signal.aborted ? '训练已取消。' : '本地训练未完成，请检查历史记录或稍后重试。');
    } finally {
      setBusy(false);
    }
  }
  async function apply(weights: readonly number[] | null) {
    if (saving || busy) return;
    if (weights && weights !== settings.previousWeights && (!data?.ready || incomplete ||
      !result || result.candidate >= result.baseline || result.weights !== weights)) return;
    setSaving(true);
    const ok = await host.updateSettings({ customWeights: weights, previousWeights: model });
    setSaving(false);
    if (ok) {
      setResult(undefined);
      setMessage(weights ? '已应用，下一次评分起生效。' : '已恢复默认参数。');
    } else setMessage('未能保存，当前参数未变。');
  }
  const better = data?.ready && !incomplete && result && result.candidate < result.baseline;
  return <details class="rc-detail" onToggle={event => setOpened(event.currentTarget.open)}>
    <summary>FSRS-6 个性化 <span>{model ? '已启用' : '默认参数'}</span></summary>
    {host.train ? <>
      <p>使用全库历史在本机训练。较新的学习日留作验证，预测误差降低后才可应用。仅影响后续评分，不改写现有到期日。</p>
      {data && <p>训练 {data.training} 次（至少 {MIN_TRAIN}） · 验证 {data.validation} 次（至少 {MIN_VALIDATE}） · 跳过 {data.skipped} 张历史不完整或过长的卡片</p>}
      {incomplete ? <p>部分日志无法读取，请同步后刷新再训练。</p>
        : !data?.ready && <p>仅计算跨学习日的复习，样本不足时继续使用当前参数。</p>}
      {result && <section class="recraft-note">
        <strong>{better ? '验证集预测误差降低' : '保留当前参数'}</strong>
        <p>对数损失 · 当前 {result.baseline.toFixed(5)} · 候选 {result.candidate.toFixed(5)}</p>
        <details><summary>查看 21 个候选权重</summary>{result.weights.map(w => w.toFixed(5)).join(' · ')}</details>
        {better && <button class="mod-cta" disabled={saving} onClick={() => void apply(result.weights)}>确认应用到后续复习</button>}
      </section>}
      <div class="recraft-row">
        {busy ? <button class="recraft-outline" onClick={() => job.current?.abort()}>训练中 · 取消</button>
          : <button disabled={!data?.ready || incomplete || saving} class="recraft-outline" onClick={() => void train()}>在本机训练</button>}
        {settings.previousWeights && <button disabled={busy || saving} onClick={() => void apply(settings.previousWeights)}>恢复上次参数</button>}
        {model && <button disabled={busy || saving} onClick={() => void apply(null)}>恢复默认参数</button>}
      </div>
      <span role="status">{message}</span>
    </> : <p>请在桌面端训练。同步插件设置后，手机会使用相同的权重。</p>}
  </details>;
}
