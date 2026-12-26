import { Component, MarkdownRenderer, type App } from 'obsidian';

export class MarkdownHost {
  private child: Component | null = null;

  constructor(private readonly app: App) {}

  async render(markdown: string, container: HTMLElement, sourcePath: string): Promise<void> {
    this.clear(container);
    const component = new Component();
    component.load();
    this.child = component;
    await MarkdownRenderer.render(this.app, markdown, container, sourcePath, component);
  }

  clear(container?: HTMLElement): void {
    if (this.child) {
      this.child.unload();
      this.child = null;
    }
    if (container) {
      container.empty();
    }
  }
}
