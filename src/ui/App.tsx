import type { App as ObsidianApp } from 'obsidian';
import { isCardDue, type CardRecord, type RecraftSettings } from '../core';

export interface AppProps {
  readonly app: ObsidianApp;
  readonly cards: readonly CardRecord[];
  readonly settings: RecraftSettings;
  readonly now: Date;
}

export function App({ cards, settings, now }: AppProps) {
  const dueCount = cards.filter(
    card => card.status === 'active' && isCardDue(card.fsrs, now, settings.dayRolloverHour),
  ).length;
  const draftCount = cards.filter(card => card.status === 'draft').length;
  const rewriteCount = cards.filter(card => card.status === 'rewrite').length;

  return (
    <div class="recraft-root">
      <div class="recraft-progress-track">
        <div class="recraft-progress-fill" />
      </div>
      <main class="recraft-stage">
        <header class="recraft-zen-header">
          <div>
            <h1 class="recraft-title">Recraft</h1>
            <p class="recraft-subtitle">沉静专注的活知识间隔复习工作台（FSRS-6）</p>
          </div>
        </header>

        <section class="recraft-metrics" aria-label="卡片队列概览">
          <div class="recraft-metric">
            <span class="recraft-metric-value">{dueCount}</span>
            <span class="recraft-metric-label">今日待复习</span>
          </div>
          <div class="recraft-metric">
            <span class="recraft-metric-value">{draftCount}</span>
            <span class="recraft-metric-label">草稿待审（draft）</span>
          </div>
          <div class="recraft-metric">
            <span class="recraft-metric-value">{rewriteCount}</span>
            <span class="recraft-metric-label">待修订（rewrite）</span>
          </div>
        </section>

        {cards.length === 0 ? (
          <div class="recraft-empty">
            <p>当前库中尚无 Recraft 闪卡。</p>
            <p>在任意笔记的 Frontmatter 中添加 sr_status: active（或 draft）即可开始。</p>
          </div>
        ) : null}
      </main>
    </div>
  );
}
