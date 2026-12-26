import type { App } from 'obsidian';
import { useLayoutEffect, useRef } from 'preact/hooks';
import { MarkdownHost } from '../../obsidian';

export interface MarkdownBlockProps {
  readonly app: App;
  readonly markdown: string;
  readonly sourcePath: string;
  readonly className?: string;
  readonly onOpenInternalLink?: (href: string, sourcePath: string) => void;
}

export function MarkdownBlock({ app, markdown, sourcePath, className, onOpenInternalLink }: MarkdownBlockProps) {
  const containerRef = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    // Isolate asynchronous renders so a late completion cannot clear the next card.
    const target = container.createDiv({ cls: 'markdown-rendered' });
    const host = new MarkdownHost(app);
    void host.render(markdown, target, sourcePath).catch(() => {
      target.setText('暂时无法渲染此段内容。');
    });
    return () => {
      host.clear(target);
      target.remove();
    };
  }, [app, markdown, sourcePath]);

  return (
    <div
      ref={containerRef}
      class={'recraft-markdown-block markdown-rendered ' + (className ?? '')}
      onClickCapture={event => {
        const target = event.target as Node | null;
        if (!target?.instanceOf(Element)) return;
        const link = target.closest('a.internal-link');
        const href = link?.getAttribute('data-href') || link?.getAttribute('href');
        if (!href) return;
        event.preventDefault();
        event.stopPropagation();
        onOpenInternalLink?.(href, sourcePath);
      }}
    />
  );
}
