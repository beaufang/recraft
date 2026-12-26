import { Icon } from './Icon';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks';
import { parseCardMarkdown, type CardRecord, type RevealSection } from '../../core';
import type { WorkspaceProps } from '../host';
import { MarkdownBlock } from './MarkdownBlock';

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
    <button class="mod-cta" disabled={busy}>转入待修订</button>
    <button type="button" disabled={busy} onClick={cancel}>取消</button>
  </form>;
}
