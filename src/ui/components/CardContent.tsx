import { Icon } from './Icon';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks';
import { parseCardMarkdown, type CardRecord, type ParsedCard, type RevealSection } from '../../core';
import type { WorkspaceProps } from '../host';
import { MarkdownBlock } from './MarkdownBlock';

export type ParsedOf = (path: string) => ParsedCard | null | undefined;

/** Reads card bodies a few files at a time and caches by revision so editing one note re-reads only that card. */
export function useParsedCards({ host, contentRevision, settings }: WorkspaceProps, list: readonly CardRecord[]): ParsedOf {
  const cache = useRef(new Map<string, { revision: number; parsed: ParsedCard | null }>());
  const [, refresh] = useState(0);
  const key = list.map(item => item.path).join('\n') + '\n' + contentRevision + '\n' + settings.headingAliases.question.join('\n');
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      for (let i = 0; i < list.length && !cancelled; i += 6) {
        await Promise.all(list.slice(i, i + 6).map(async item => {
          const revision = host.getCardRevision(item.path);
          if (cache.current.get(item.path)?.revision === revision) return;
          const source = await host.readCardMarkdown(item.path);
          if (cancelled) return;
          cache.current.set(item.path, { revision, parsed: source === null ? null
            : parseCardMarkdown(source, { fallbackTitle: item.title, questionOverride: item.questionOverride, headingAliases: settings.headingAliases }) });
        }));
        if (!cancelled) refresh(value => value + 1);
      }
    })();
    return () => { cancelled = true; };
  }, [key, host, settings.headingAliases]);
  return path => cache.current.get(path)?.parsed;
}

export function useCardContent(
  { host, contentRevision, settings }: WorkspaceProps, card?: CardRecord,
) {
  const [source, setSource] = useState<{ path: string; text: string | null }>();
  const path = card?.path;
  useEffect(() => {
    if (!path) return;
    let current = true;
    void host.readCardMarkdown(path).then(text => {
      if (current) setSource({ path, text });
    });
    return () => { current = false; };
  }, [host, path, contentRevision]);

  return useMemo(() => {
    if (!card || source?.path !== card.path) return undefined;
    if (source.text === null) return null;
    return parseCardMarkdown(source.text, {
      fallbackTitle: card.title, questionOverride: card.questionOverride, headingAliases: settings.headingAliases,
    });
  }, [source, card, settings.headingAliases]);
}

export function markdownProps({ app, host }: Pick<WorkspaceProps, 'app' | 'host'>, sourcePath: string) {
  return { app, sourcePath, onOpenInternalLink: (href: string) => void host.openInternalLink(href, sourcePath) };
}

export function Sections({ app, host, path, items }: Pick<WorkspaceProps, 'app' | 'host'> & {
  path: string; items: readonly RevealSection[];
}) {
  return <>{items.map(({ heading, content }, index) =>
    <MarkdownBlock key={index} {...markdownProps({ app, host }, path)}
      markdown={heading ? '## ' + heading + '\n' + content : content} />
  )}</>;
}

export function Topics({ card }: { card: CardRecord }) {
  return <div class="recraft-row recraft-tags">
    {card.links.map(link => <span class="recraft-caption" key={'link:' + link}><Icon name="link-2" />{link}</span>)}
    {card.tags.map(tag => <span class="recraft-caption" key={'tag:' + tag}><Icon name="hash" />{tag}</span>)}
  </div>;
}

export function RewriteForm({ save, cancel, busy }: {
  save: (note: string) => void; cancel: () => void; busy: boolean;
}) {
  const [note, setNote] = useState('');
  const input = useRef<HTMLInputElement>(null);
  useLayoutEffect(() => input.current?.focus(), []);
  return <form class="recraft-row recraft-rewrite" onSubmit={event => {
    event.preventDefault();
    if (!busy) save(note.trim());
  }}>
    <input type="text" ref={input} aria-label="修订批注" placeholder="哪里需要改？可留空"
      value={note} onInput={event => setNote(event.currentTarget.value)}
      onKeyDown={event => { if (!event.isComposing && event.key === 'Escape') cancel(); }} />
    <button class="mod-cta" disabled={busy}>转入待改</button>
    <button type="button" disabled={busy} onClick={cancel}>取消</button>
  </form>;
}
