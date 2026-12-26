import { useRef } from 'preact/hooks';
import type { TargetedTouchEvent } from 'preact';

export function useSwipe(action: (left: boolean) => void) {
  const origin = useRef<{ x: number; y: number } | null>(null);
  const cancel = () => { origin.current = null; };
  return {
    onTouchStart(event: TargetedTouchEvent<HTMLElement>) {
      cancel();
      const target = event.target as Node;
      const start = event.touches[0];
      if (!start || event.touches.length !== 1 || !target.instanceOf(Element)
        || target.closest('a, button, input, textarea, select, label, summary, pre, table, video, audio, [contenteditable]')
        || target.ownerDocument.getSelection()?.isCollapsed === false) return;
      origin.current = { x: start.clientX, y: start.clientY };
    },
    onTouchCancel: cancel,
    onTouchMove(event: TargetedTouchEvent<HTMLElement>) {
      const start = origin.current;
      const point = event.touches[0];
      if (!start || !point || event.touches.length !== 1) return cancel();
      const dy = Math.abs(point.clientY - start.y);
      if (dy > 12 && dy > Math.abs(point.clientX - start.x)) cancel();
    },
    onTouchEnd(event: TargetedTouchEvent<HTMLElement>) {
      const start = origin.current;
      cancel();
      const end = event.changedTouches[0];
      if (!start || !end || event.touches.length || event.defaultPrevented) return;
      const dx = end.clientX - start.x;
      const dy = end.clientY - start.y;
      if (Math.abs(dx) >= 60 && Math.abs(dx) > 1.6 * Math.abs(dy)) action(dx < 0);
    },
  };
}
