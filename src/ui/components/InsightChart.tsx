import { useState } from 'preact/hooks';
import { dayDate, MIN_RECALL_SAMPLE, type InsightReport } from '../../core';

export const dateLabel = (day: number) => {
  const date = dayDate(day);
  return (date.getMonth() + 1) + '/' + date.getDate();
};
export const percent = (ratio: number) => (ratio * 100).toFixed(1) + '%';
export const duration = (ms: number) => ms < 60000 ? Math.round(ms / 1000) + ' 秒' : Math.round(ms / 60000) + ' 分钟';
const metrics = ['实际保持率', '复习次数', '记录用时'] as const;
function difference(report: InsightReport) {
  const { stats, previous } = report;
  if (stats.reviews < MIN_RECALL_SAMPLE) return '样本较少';
  if (previous.reviews < MIN_RECALL_SAMPLE) return '上期样本少';
  const delta = (stats.retention! - previous.retention!) * 100;
  return Math.abs(delta) < 0.05 ? '与上期持平' : (delta > 0 ? '↑ ' : '↓ ') + Math.abs(delta).toFixed(1) + ' 个百分点';
}

export function InsightChart({ report }: { report: InsightReport }) {
  const { stats, series } = report;
  const [metric, setMetric] = useState(0);
  const [cursor, setCursor] = useState<number>();
  const labels = [
    [stats.reviews >= MIN_RECALL_SAMPLE ? percent(stats.retention!) : '—', difference(report)],
    [String(stats.count), stats.days + ' 天有复习'],
    [stats.timed ? duration(stats.duration) : '—', stats.timed + ' 条有效计时'],
  ];
  const values = series.map(s => metric === 0 ? s.retention : metric === 1 ? s.count : s.timed ? s.duration : null);
  const samples = values.filter(v => v !== null);
  const high = metric === 0 ? 1 : metric === 1 ? 2 * Math.ceil(Math.max(1, ...samples) / 2) : Math.max(1, ...samples);
  const low = metric === 0 ? Math.max(0, Math.floor(Math.min(.8, ...samples) * 10) / 10) : 0;
  const format = (n: number) => metric === 0 ? percent(n) : metric === 1 ? n + ' 次' : duration(n);
  const x = (i: number) => (i + 0.5) * 100 / values.length;
  const y = (v: number) => 94 - (v - low) * 88 / (high - low);
  const sample = cursor === undefined ? undefined : series[cursor];
  const value = cursor === undefined ? undefined : values[cursor];
  const message = !stats.count ? '这个时间段还没有评分记录。'
    : metric === 0 && stats.reviews < MIN_RECALL_SAMPLE
      ? '长期复习 ' + stats.reviews + ' 次 · 满 ' + MIN_RECALL_SAMPLE + ' 次显示趋势'
      : !samples.length ? '本期没有有效计时。' : samples.length === 1 ? '记录集中在一个时间段，暂时无法比较趋势。' : '';
  return <section class="rc-panel">
    <div class="rc-metrics">
      {metrics.map((name, i) => <button key={name} aria-pressed={metric === i} onClick={() => setMetric(i)}>
        <span>{name}</span><strong>{labels[i]![0]}</strong><small>{labels[i]![1]}</small>
      </button>)}
    </div>
    {message ? <p class="rc-quiet" role="status">{message}</p> : <>
      <div class="rc-plot">
        <div class="rc-scale">{([
          [high, 6], [(high + low) / 2, 50], [low, 94],
        ] as const).map(([v, pos]) => <span key={pos} ref={el => el?.setCssProps({ '--rc-y': pos + '%' })}>{format(v)}</span>)}</div>
        <div class="rc-chart" onPointerLeave={() => setCursor(undefined)}>
          <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
            {[6, 50, 94].map(v => <path key={v} d={'M0 ' + v + 'H100'} class="rc-guide" />)}
            {values.map((v, i) => {
              const prev = values[i - 1];
              if (v === null || prev == null) return null;
              const d = 'M' + x(i - 1) + ' ' + y(prev) + 'L' + x(i) + ' ' + y(v);
              return <g key={i}><path d={d + 'V94H' + x(i - 1) + 'Z'} class="rc-area" /><path d={d} class="rc-line" /></g>;
            })}
          </svg>
          {values.map((v, i) => <button key={i} class="rc-point" aria-pressed={cursor === i}
            ref={el => el?.setCssProps({ '--rc-x': x(i) + '%', '--rc-y': y(v ?? low) + '%', '--rc-w': 100 / values.length + '%' })}
            aria-label={dateLabel(series[i]!.end) + ' ' + (v === null ? '无记录' : format(v))}
            onFocus={() => setCursor(i)} onPointerEnter={() => setCursor(i)} onClick={() => setCursor(i)}
            onBlur={() => setCursor(undefined)}>{v !== null && <span />}</button>)}
        </div>
      </div>
      <div class="rc-dates">{[0, .33, .66, 1].map(p => {
        const idx = Math.round((series.length - 1) * p);
        return <span key={p} ref={el => el?.setCssProps({ '--rc-x': x(idx) + '%' })}>{dateLabel(series[idx]!.end)}</span>;
      })}</div>
      <div class="recraft-row recraft-between recraft-muted">
        <span aria-live="polite">{sample ? dateLabel(sample.start) + ' – ' + dateLabel(sample.end) + ' · ' +
          (value == null ? '无记录' : format(value)) : metric === 0 ? '长期复习中记起 ' + stats.recalled + ' / ' + stats.reviews + ' 次'
          : metric === 1 ? '包含初学与短期巩固' : '不含超过 10 分钟的单次计时'}</span>
        <span>每 {report.dates.length / series.length} 天汇总</span>
      </div>
    </>}
  </section>;
}
