import { Menu } from 'obsidian';

export interface MenuEntry {
  readonly title: string;
  readonly icon?: string;
  readonly warning?: boolean;
  /** Information, not an action: shown but never clickable. */
  readonly disabled?: boolean;
  readonly onClick?: () => void;
}

/**
 * Obsidian's own menu: it escapes card borders, traps focus and becomes a sheet on phones.
 * A keyboard-triggered click carries no coordinates, so fall back to the anchor's corner.
 */
export function showMenu(anchor: HTMLElement, event: MouseEvent | undefined, entries: readonly MenuEntry[]): void {
  const menu = new Menu();
  for (const entry of entries) {
    menu.addItem(item => {
      item.setTitle(entry.title);
      if (entry.icon) item.setIcon(entry.icon);
      if (entry.warning) item.setWarning(true);
      if (entry.disabled) item.setDisabled(true);
      if (entry.onClick) item.onClick(entry.onClick);
    });
  }
  if (event && (event.clientX || event.clientY)) menu.showAtMouseEvent(event);
  else {
    const rect = anchor.getBoundingClientRect();
    menu.showAtPosition({ x: rect.left, y: rect.bottom + 4 });
  }
}
