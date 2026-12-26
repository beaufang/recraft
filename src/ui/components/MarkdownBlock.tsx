import type { App } from 'obsidian';
import { useEffect, useRef } from 'preact/hooks';
import { MarkdownHost } from '../../obsidian';

export interface MarkdownBlockProps {
  readonly app: App;
  readonly markdown: string;
  readonly sourcePath: string;
  readonly className?: string;
}

export function MarkdownBlock({ app, markdown, sourcePath, className }: MarkdownBlockProps) {
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) {
      return;
    }
    const host = new MarkdownHost(app);
    let cancelled = false;

    void host.render(markdown, container, sourcePath).then(() => {
      if (cancelled) {
        host.clear(container);
      }
    });

    return () => {
      cancelled = true;
      host.clear(container);
    };
  }, [app, markdown, sourcePath]);

  return (
    <div
      ref={containerRef}
      class={className ? `recraft-markdown-block ${className}` : 'recraft-markdown-block'}
    />
  );
}
