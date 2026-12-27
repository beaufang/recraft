import { Component, ItemView } from 'obsidian';
import { useLayoutEffect, useRef } from 'preact/hooks';
import type { WorkspaceProps } from './host';

export function useShortcuts({ app, host }: WorkspaceProps, handle: (key: string) => boolean) {
  const callback = useRef(handle);
  callback.current = handle;
  const leaf = host.getViewLeaf();
  const doc = leaf.view.containerEl.ownerDocument;
  useLayoutEffect(() => {
    const listener = new Component();
    listener.load();
    listener.registerDomEvent(doc, 'keydown', event => {
      if (event.defaultPrevented || event.isComposing || event.repeat || event.ctrlKey || event.metaKey
        || event.altKey || app.workspace.getActiveViewOfType(ItemView)?.leaf !== leaf
        || doc.querySelector('.modal-container, .prompt, dialog[open], [aria-modal="true"]')) return;
      const target = event.target as Node | null;
      const key = event.key.toLowerCase();
      if (target?.instanceOf(Element)) {
        const browseToggle = target.closest('.recraft-browser input[type="checkbox"]');
        if (browseToggle && (key === ' ' || key === 'enter')) return;
        const selfCheck = target.closest('.recraft-review .recraft-check input[type="checkbox"]');
        if (selfCheck && (key === ' ' || key === 'enter')) return;
        if (!selfCheck && !browseToggle && target.closest(
          'input, textarea, select, [contenteditable], [role="textbox"], .cm-editor, .menu, .suggestion-container',
        )) return;
        if ((key === ' ' || key === 'enter') && target.closest('button, a[href], summary, [role="button"]')) {
          return;
        }
      }
      if (callback.current(key)) {
        event.preventDefault();
        event.stopPropagation();
      }
    }, true);
    return () => listener.unload();
  }, [app, doc, leaf]);
}
