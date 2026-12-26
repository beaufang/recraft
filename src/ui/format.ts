import { type Interval, type IntervalUnit } from '../core';

const intervalUnits: Record<IntervalUnit, string> = {
  minute: '分钟', hour: '小时', day: '天', month: '个月', year: '年',
};

export function formatInterval(interval: Interval): string {
  return `${interval.amount} ${intervalUnits[interval.unit]}`;
}
