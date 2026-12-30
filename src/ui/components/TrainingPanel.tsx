import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import {
  fitRequest, MIN_TRAIN, MIN_VALIDATE, prepareTraining, type FitResult, type HistoryIndex,
} from '../../core';
import type { WorkspaceProps } from '../host';
import { Icon } from './Icon';

const TARGET_SAMPLES = MIN_TRAIN + MIN_VALIDATE;

function improvementLabel(result: FitResult): string {
  const gain = result.baseline > 0 ? ((result.baseline - result.candidate) / result.baseline) * 100 : 0;
  return gain >= 0.1 ? `验证集预测误差降低 ${gain.toFixed(1)}%` : '验证集预测误差略有降低';
}

export function TrainingPanel({ index, host, settings }: Pick<WorkspaceProps, 'host' | 'settings'> & {
  index: HistoryIndex;
}) {
  const data = useMemo(() => host.train ? prepareTraining(index.rows) : null, [host, index]);
  const [busy, setBusy] = useState(false);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState('');
  const [result, setResult] = useState<FitResult>();
  const [showTech, setShowTech] = useState(false);
  const job = useRef<AbortController | null>(null);
  const model = settings.customWeights;
  const signature = JSON.stringify([settings.enableShortTerm, settings.relearningSteps.length,
    settings.dayRolloverHour, model]);
  useEffect(() => {
    job.current?.abort();
    setResult(undefined);
    setShowTech(false);
  }, [signature]);
  useEffect(() => () => job.current?.abort(), []);

  if (!host.train || !data) return null;

  const total = data.training + data.validation;
  const better = data.ready && result !== undefined && result.candidate < result.baseline;

  async function train() {
    if (!host.train || !data?.ready || busy) return;
    const controller = new AbortController();
    job.current = controller;
    setBusy(true);
    setResult(undefined);
    setShowTech(false);
    setMessage('');
    try {
      const next = await host.train(fitRequest(data, settings), controller.signal);
      if (!controller.signal.aborted) setResult(next);
    } catch {
      setMessage(controller.signal.aborted ? '已取消分析。' : '本次分析未完成，请稍后重试。');
    } finally {
      setBusy(false);
    }
  }

  async function apply(weights: readonly number[] | null) {
    if (saving || busy) return;
    if (weights && weights !== settings.previousWeights && (!data?.ready ||
      !result || result.candidate >= result.baseline || result.weights !== weights)) return;
    setSaving(true);
    const ok = await host.updateSettings({ customWeights: weights, previousWeights: model });
    setSaving(false);
    if (ok) {
      setResult(undefined);
      setShowTech(false);
      setMessage(weights ? '已应用新参数，下一次评分起生效。' : '已恢复默认参数。');
    } else setMessage('未能保存，当前参数未变。');
  }

  if (!data.ready && !model && !settings.previousWeights) {
    const needMoreDays = total >= TARGET_SAMPLES;
    return <section class="rc-model is-quiet">
      <div class="recraft-row recraft-between rc-model-head">
        <span class="rc-model-title"><Icon name="sliders-horizontal" /><strong>个性化复习节奏</strong></span>
        <span class="rc-model-meta">
          {needMoreDays ? `已积累 ${total} 次跨日复习` : `${total} / ${TARGET_SAMPLES} 次跨日复习`}
        </span>
      </div>
      {!needMoreDays && <progress class="rc-model-bar" max={TARGET_SAMPLES} value={total} />}
      <p>{needMoreDays
        ? '记录集中在少数学习日，积累更多不同学习日的复习后即可开始分析。'
        : '积累足够复习记录后，可根据你的真实回忆曲线微调后续排期。'}</p>
    </section>;
  }

  const badge = model ? { text: '已启用', cls: 'recraft-pill' }
    : data.ready ? { text: '可优化', cls: 'recraft-pill' }
    : { text: '默认参数', cls: 'recraft-pill is-neutral' };

  const summary = busy
    ? '正在根据你的历史回忆记录分析更合适的间隔参数…'
    : model
      ? '正在使用根据你回忆曲线微调的 FSRS-6 参数，仅影响后续排期。'
      : data.ready
        ? `已积累 ${total} 次跨日复习，可根据你的回忆表现优化后续排期，随时可恢复默认。`
        : '当前使用默认 FSRS-6 参数，可随时恢复上次优化结果。';

  return <section class="rc-panel rc-model">
    <div class="recraft-row recraft-between rc-model-head">
      <div class="recraft-row">
        <span class="rc-model-title"><Icon name="sliders-horizontal" /><h2>个性化复习节奏</h2></span>
        <span class={badge.cls}>{badge.text}</span>
      </div>
      <div class="recraft-row rc-model-actions">
        {busy
          ? <button class="recraft-outline" onClick={() => job.current?.abort()}>取消分析</button>
          : data.ready && !result && <button class="recraft-outline" disabled={saving} onClick={() => void train()}>
            {model ? '重新分析' : '开始分析'}
          </button>}
        {!busy && model && <button disabled={saving} onClick={() => void apply(null)}>恢复默认</button>}
        {!busy && !model && settings.previousWeights && <button class="recraft-outline" disabled={saving}
          onClick={() => void apply(settings.previousWeights)}>恢复上次参数</button>}
      </div>
    </div>
    {!result && <p>{summary}</p>}
    {result && <div class="rc-model-result">
      <strong>{better ? '新参数更贴合你的记忆节奏' : '当前参数已足够贴合你的复习节奏'}</strong>
      <p>{better
        ? `${improvementLabel(result)}，基于近期学习日验证。仅影响后续评分，随时可恢复默认。`
        : '本次分析未发现明显更优的参数组合，继续沿用当前配置即可。'}</p>
      <div class="recraft-row rc-model-actions">
        {better && <button class="mod-cta" disabled={saving} onClick={() => void apply(result.weights)}>应用新参数</button>}
        <button class="recraft-outline" disabled={saving} onClick={() => { setResult(undefined); setShowTech(false); }}>
          {better ? '暂不应用' : '知道了'}
        </button>
      </div>
      <button class="rc-model-tech-toggle" aria-expanded={showTech} onClick={() => setShowTech(!showTech)}>
        {showTech ? '收起技术细节' : '查看技术细节'}<Icon name={showTech ? 'chevron-up' : 'chevron-down'} />
      </button>
      {showTech && <div class="rc-model-tech">
        <span>对数损失：当前 {result.baseline.toFixed(5)} → 候选 {result.candidate.toFixed(5)}</span>
        <span class="rc-model-weights">21 项候选权重：{result.weights.map(w => w.toFixed(5)).join(' · ')}</span>
      </div>}
    </div>}
    {message && <p class="rc-model-status" role="status">{message}</p>}
  </section>;
}
