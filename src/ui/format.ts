import { type DifficultyBand, type Interval, type IntervalUnit } from '../core';

const intervalUnits: Record<IntervalUnit, string> = {
  minute: '分钟', hour: '小时', day: '天', month: '个月', year: '年',
};

export function formatInterval(interval: Interval): string {
  return `${interval.amount} ${intervalUnits[interval.unit]}`;
}

const difficultyBands: Record<DifficultyBand, string> = { easy: '容易', fair: '适中', hard: '较难' };

export function formatDifficulty(band: DifficultyBand): string {
  return difficultyBands[band];
}

/** When a card was created, the way a person would say it: a time today, a date this year, a full date before. */
export function formatCreated(timestamp: number | undefined, now: Date): { label: string; iso: string } | null {
  if (timestamp === undefined || !Number.isFinite(timestamp)) return null;
  const date = new Date(timestamp);
  const today = date.getFullYear() === now.getFullYear() && date.getMonth() === now.getMonth()
    && date.getDate() === now.getDate();
  const label = today
    ? '今天 ' + date.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', hour12: false })
    : date.toLocaleDateString('zh-CN', date.getFullYear() === now.getFullYear()
      ? { month: 'long', day: 'numeric' } : { year: 'numeric', month: 'long', day: 'numeric' });
  return { label, iso: date.toISOString() };
}
