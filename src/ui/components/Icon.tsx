import { setIcon } from 'obsidian';
import { useLayoutEffect, useRef } from 'preact/hooks';

export function Icon({ name }: { name: string }) {
  const ref = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    if (ref.current) setIcon(ref.current, name);
  }, [name]);
  return <span class="recraft-icon" ref={ref} aria-hidden="true" />;
}
