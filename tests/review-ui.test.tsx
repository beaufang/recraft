import { Window } from 'happy-dom';
import type { App, TFile } from 'obsidian';
import { render } from 'preact';
import { act } from 'preact/test-utils';
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import { applyReview, DEFAULT_SETTINGS, previewReview, type CardRecord } from '../src/core';
import { commitCardReview, readCardFrontmatter } from '../src/obsidian/frontmatter';
import { BrowseView } from '../src/ui/components/BrowseView';
import { ReviewSessionView } from '../src/ui/components/ReviewSessionView';
import { SavedScopeEditor } from '../src/ui/components/SavedScopeEditor';
import { SmoothReschedulePanel } from '../src/ui/components/SmoothReschedulePanel';
import { HubView } from '../src/ui/components/HubView';
import type { RecraftViewHost, SubmitReviewInput, WorkspaceProps } from '../src/ui/host';
import { card, review, scope } from './core-fixtures';

vi.mock('../src/core', async importOriginal => {
  const core = await importOriginal<typeof import('../src/core')>();
  return { ...core, previewReview: vi.fn(core.previewReview) };
});

vi.mock('obsidian', () => ({
  setIcon: vi.fn(),
  ItemView: class {},
  Component: class {
    cleanups: (() => void)[] = [];
    load() {}
    registerInterval(id: number) { this.cleanups.push(() => window.clearInterval(id)); }
    registerDomEvent(doc: Document, type: string, fn: EventListener, capture: boolean) {
      doc.addEventListener(type, fn, capture);
      this.cleanups.push(() => doc.removeEventListener(type, fn, capture));
    }
    unload() { this.cleanups.forEach(fn => fn()); }
  },
}));
vi.mock('../src/obsidian', () => ({
  MarkdownHost: class {
    async render(text: string, el: HTMLElement) { el.textContent = text; }
    clear() {}
  },
}));

const dom = new Window();
vi.stubGlobal('window', dom);
for (const name of ['document', 'Element', 'Node', 'HTMLElement', 'KeyboardEvent', 'Event', 'FormData'] as const) {
  vi.stubGlobal(name, dom[name]);
}
Object.assign(Node.prototype, { instanceOf(this: Node, type: typeof Element) { return this instanceof type; } });
Object.assign(HTMLElement.prototype, {
  createDiv(this: HTMLElement) { return this.appendChild(document.createElement('div')); },
});

const root = document.body;
const button = (label: string) => [...root.querySelectorAll('button')].find(b => b.textContent?.includes(label))!;
const key = (value: string) => document.dispatchEvent(new KeyboardEvent('keydown', { key: value }));
afterEach(() => { render(null, root); });
afterAll(() => {
  dom.close();
  vi.unstubAllGlobals();
});

function fixture() {
  const file = { path: 'Test.md' } as TFile;
  const fm: Record<string, unknown> = { sr_status: 'active' };
  const leaf = { view: { containerEl: root } };
  const app = {
    workspace: { getActiveViewOfType: () => ({ leaf }) },
    fileManager: { processFrontMatter: async (_: TFile, update: (data: typeof fm) => void) => update(fm) },
  } as unknown as App;
  const submitReview = vi.fn(async (input: SubmitReviewInput) => {
    const { outcome } = await commitCardReview(app, file, input.previous, current =>
      applyReview(current.fsrs, file.path, input.grade, new Date()));
    return outcome;
  });
  const readCardMarkdown = vi.fn(async () => '# Test\n\n## 提示\nhint\n\n## 解析\nsecret');
  const openCardForEdit = vi.fn();
  const openInternalLink = vi.fn();
  const host = {
    getViewLeaf: () => leaf, readCardMarkdown, submitReview, openCardForEdit, openInternalLink, resolveContextLinks: () => [],
  } as unknown as RecraftViewHost;
  const record = () => card('Test', readCardFrontmatter(fm)!);
  const props: WorkspaceProps = {
    app, host, settings: DEFAULT_SETTINGS, contentRevision: 0, contextRevision: 0, cards: [record()],
  };
  async function session(item: CardRecord = record()) {
    await act(() => {
      render(<ReviewSessionView {...props} cards={[item]} home={vi.fn()}
        options={{ scope: { kind: 'all' }, label: 'Test', budget: { kind: 'unlimited' } }} />, root);
    });
    await act(async () => { await Promise.resolve(); });
  }
  const remote = (time: Date) => commitCardReview(app, file, null, () => applyReview(null, file.path, 3, time));
  return { fm, props, session, remote, submitReview, openCardForEdit, openInternalLink, readCardMarkdown };
}

describe('live review workspace', () => {
  it('only exposes context and grading after reveal, and lets the reader recall again without writing', async () => {
    const { session, readCardMarkdown, submitReview, fm } = fixture();
    readCardMarkdown.mockResolvedValue('Question\n\n---\n\n## 要点\n- first\n- second\n\n## 解析\nsecret');
    await session();
    expect(root.querySelector('.recraft-facts')).toBeNull();
    await act(() => button('全部展开').click());
    expect(root.textContent).toContain('secret');
    expect(root.querySelector('.recraft-facts')).toBeTruthy();
    await act(() => root.querySelector<HTMLInputElement>('.recraft-check input')!.click());
    await act(() => button('收起答案').click());
    expect(root.textContent).not.toContain('secret');
    expect(root.querySelector('.recraft-facts')).toBeNull();
    await act(() => { key('3'); key(' '); });
    expect(root.querySelector<HTMLInputElement>('.recraft-check input')?.checked).toBe(true);
    expect(root.textContent).not.toContain('secret');
    expect(submitReview).not.toHaveBeenCalled();
    expect(fm).toEqual({ sr_status: 'active' });
  });

  it('skips only for this session without rating or consuming the review budget', async () => {
    const { session, submitReview, fm } = fixture();
    await session();
    await act(() => button('跳过').click());
    expect(root.textContent).toContain('已处理 0 张 · 跳过 1 张');
    expect(submitReview).not.toHaveBeenCalled();
    expect(fm).toEqual({ sr_status: 'active' });
    await act(() => { render(null, root); });
    await session();
    expect(button('揭晓答案')).toBeTruthy();
  });

  it('uses the selected budget for topic cards and respects vacation mode', async () => {
    const { props } = fixture();
    const start = vi.fn();
    const cards = [card('Topic', { tags: ['systems'] })];
    const hub = (vacationMode: boolean) => render(<HubView {...props} cards={cards}
      settings={{ ...props.settings, vacationMode }} tab="hub" navigate={vi.fn()} start={start}
      editScope={vi.fn()} reschedule={vi.fn()} />, root);
    await act(() => { hub(false); });
    await act(() => button('5 分钟').click());
    await act(() => button('systems').click());
    expect(start).toHaveBeenCalledWith(expect.objectContaining({
      budget: { kind: 'minutes', limit: 5 }, scope: { kind: 'tag', tag: 'systems' },
    }));
    await act(() => { hub(true); });
    expect(button('systems').disabled).toBe(true);
    expect(button('开始复习')).toBeUndefined();
  });

  it('removes a revealed card moved to waiting remotely until explicitly selected for early review', async () => {
    const { fm, session, remote, submitReview } = fixture();
    await session();
    await act(() => button('揭晓答案').click());
    expect(root.querySelectorAll('.recraft-ratings button')).toHaveLength(4);
    await remote(new Date());
    await session();
    expect(root.querySelector('.recraft-ratings')).toBeNull();
    await act(() => { key('3'); });
    expect(submitReview).not.toHaveBeenCalled();
    expect(fm.sr_reps).toBe(1);
    await act(() => button('提前巩固').click());
    await act(async () => { await Promise.resolve(); });
    expect(button('揭晓答案')).toBeTruthy();
    expect(root.querySelector('.recraft-ratings')).toBeNull();
  });

  it('locks a revealed snapshot when a remote rating leaves the card due, including shortcuts', async () => {
    const { fm, session, remote, submitReview } = fixture();
    await session();
    await act(() => { key(' '); });
    expect(root.textContent).toContain('secret');
    await remote(new Date(Date.now() - 11 * 60_000));
    await session();
    expect(root.textContent).toContain('这张卡已在其他设备更新');
    const ratings = [...root.querySelectorAll<HTMLButtonElement>('.recraft-ratings button')];
    expect(ratings).toHaveLength(4);
    for (const [i, rating] of ratings.entries()) {
      expect(rating.disabled).toBe(true);
      rating.click();
      key(String(i + 1));
    }
    expect(submitReview).not.toHaveBeenCalled();
    expect(fm.sr_reps).toBe(1);
    await act(() => button('刷新队列').click());
    expect(root.querySelector('.recraft-topbar')?.textContent).toContain('0 张');
    expect(root.querySelector('.recraft-ratings')).toBeNull();
  });

  it('routes internal markdown clicks through the host with their card source', async () => {
    const { session, openInternalLink } = fixture();
    await session();
    const link = document.createElement('a');
    link.className = 'internal-link';
    link.dataset.href = 'Private/Secret#fragment';
    root.querySelector('.recraft-question')!.append(link);
    link.click();
    expect(openInternalLink).toHaveBeenCalledExactlyOnceWith('Private/Secret#fragment', 'Test.md');
  });

  it('keeps the view usable and blocks rating when the scheduler cannot preview', async () => {
    const { session, openCardForEdit, submitReview } = fixture();
    await session();
    vi.mocked(previewReview).mockImplementationOnce(() => { throw new Error('Invalid schedule'); });
    await act(() => { key(' '); });
    expect(root.textContent).toContain('调度信息需要修复');
    key('3');
    expect(submitReview).not.toHaveBeenCalled();
    button('编辑原卡').click();
    expect(openCardForEdit).toHaveBeenCalledWith('Test.md');
  });

  it('keeps secondary actions in More, mobile rewrite and keyboard controls available', async () => {
    const { session, openCardForEdit, props, readCardMarkdown } = fixture();
    await session();
    expect(root.querySelector('details.recraft-more[open]')).toBeNull();
    expect(root.querySelectorAll('details.recraft-more button')).toHaveLength(3);
    expect(root.querySelector('footer .recraft-mobile')?.textContent).toBe('标待改');
    await act(() => { key('e'); key('h'); });
    expect(openCardForEdit).toHaveBeenCalledWith('Test.md');
    expect(root.textContent).toContain('hint');
    props.contextRevision++;
    await session();
    expect(readCardMarkdown).toHaveBeenCalledTimes(1);
    await act(() => { key('r'); });
    expect(root.querySelector('input[aria-label="修订批注"]')).toBeTruthy();
  });

  it('offers repair for corrupt cards and suppresses empty-scope retention in the hub', async () => {
    const { props, openCardForEdit } = fixture();
    const savedScopes = [scope('All', {}, { desiredRetention: 0.95 })];
    await act(() => {
      render(<HubView {...props} cards={[card('Damaged', { fsrsError: 'invalid' })]}
        settings={{ ...DEFAULT_SETTINGS, savedScopes }} tab="hub" navigate={vi.fn()} start={vi.fn()}
        editScope={vi.fn()} reschedule={vi.fn()} />, root);
    });
    expect(root.textContent).not.toContain('目标 95%');
    button('打开修复').click();
    expect(openCardForEdit).toHaveBeenCalledWith('Damaged.md');
  });

  it('clears and disables retention when the last filter is removed', async () => {
    await act(() => {
      render(<SavedScopeEditor scope={scope('Work', { tags: ['work'] }, { desiredRetention: 0.95 })}
        save={vi.fn()} close={vi.fn()} />, root);
    });
    const tags = root.querySelector<HTMLInputElement>('input[name=tags]')!;
    const retention = root.querySelector<HTMLInputElement>('input[name=retention]')!;
    expect(retention.value).toBe('0.95');
    await act(() => {
      tags.value = '';
      tags.dispatchEvent(new Event('input', { bubbles: true }));
    });
    expect(retention.value).toBe('');
    expect(retention.disabled).toBe(true);
    expect(root.textContent).toContain('至少填写一项筛选条件');
  });

  it('blocks rating when only remote sr_learning_step changes on an open card', async () => {
    const { fm, session, submitReview } = fixture();
    const initial = applyReview(null, 'Test.md', 3, new Date(Date.now() - 20 * 60_000), { enableFuzz: false }).nextState;
    Object.assign(fm, {
      sr_status: 'active', sr_due: initial.due, sr_state: initial.state, sr_stability: initial.stability,
      sr_difficulty: initial.difficulty, sr_reps: initial.reps, sr_lapses: initial.lapses,
      sr_last_review: initial.lastReview, sr_learning_step: 0,
    });
    await session();
    await act(() => { key(' '); });
    expect(root.querySelectorAll('.recraft-ratings button')).toHaveLength(4);
    fm.sr_learning_step = 1;
    await session();
    expect(root.textContent).toContain('这张卡已在其他设备更新');
    const ratings = [...root.querySelectorAll<HTMLButtonElement>('.recraft-ratings button')];
    expect(ratings.every(item => item.disabled)).toBe(true);
    await act(() => { key('3'); });
    expect(submitReview).not.toHaveBeenCalled();
  });

  it('shows inline repair controls when the active card becomes corrupted and wakes waiting cards after skipping', async () => {
    vi.useFakeTimers();
    let tick: (() => void) | undefined;
    const setIntervalSpy = vi.spyOn(window, 'setInterval').mockImplementation(((fn: unknown) => {
      tick = typeof fn === 'function' ? () => { (fn as () => void)(); } : undefined;
      return 1;
    }) as unknown as typeof window.setInterval);
    const clearIntervalSpy = vi.spyOn(window, 'clearInterval').mockImplementation(() => {});
    try {
      const { props, openCardForEdit } = fixture();
      const wakeDue = new Date(Date.now() + 2_000).toISOString();
      const waitingCard = card('Waiting', {
        fsrs: review({ state: 'learning', due: wakeDue, learningStep: 1 }),
      });
      const renderSession = async (cards: CardRecord[]) => {
        await act(() => {
          render(<ReviewSessionView {...props} cards={cards} home={vi.fn()}
            options={{ scope: { kind: 'all' }, label: 'Test', budget: { kind: 'unlimited' } }} />, root);
        });
        await act(async () => { await Promise.resolve(); });
      };
      await renderSession([card('Test'), waitingCard]);
      expect(button('揭晓答案')).toBeTruthy();
      await renderSession([card('Test', { fsrsError: 'Invalid FSRS scheduling metadata' }), waitingCard]);
      expect(root.textContent).toContain('当前卡片的调度信息已损坏');
      expect(root.textContent).not.toContain('本轮已结束');
      expect(setIntervalSpy).not.toHaveBeenCalled();
      button('打开修复').click();
      expect(openCardForEdit).toHaveBeenCalledWith('Test.md');
      await act(() => button('继续下一张').click());
      expect(root.textContent).toContain('还有 1 张稍后巩固');
      expect(setIntervalSpy).toHaveBeenCalledTimes(1);
      expect(tick).toBeDefined();
      vi.setSystemTime(new Date(Date.now() + 3_000));
      await act(() => { tick?.(); });
      await act(async () => { await Promise.resolve(); });
      expect(root.textContent).toContain('揭晓答案');
    } finally {
      setIntervalSpy.mockRestore();
      clearIntervalSpy.mockRestore();
      vi.useRealTimers();
    }
  });

  it('blocks rating when remote deletes sr_learning_step after a local learning review', async () => {
    const { fm, session, submitReview } = fixture();
    const initial = applyReview(null, 'Test.md', 3, new Date(Date.now() - 20 * 60_000), { enableFuzz: false }).nextState;
    Object.assign(fm, {
      sr_status: 'active', sr_due: initial.due, sr_state: initial.state, sr_stability: initial.stability,
      sr_difficulty: initial.difficulty, sr_reps: initial.reps, sr_lapses: initial.lapses,
      sr_last_review: initial.lastReview, sr_learning_step: 1,
    });
    await session();
    await act(() => { key(' '); });
    expect(root.querySelectorAll('.recraft-ratings button')).toHaveLength(4);
    delete fm.sr_learning_step;
    await session();
    expect(root.textContent).toContain('这张卡已在其他设备更新');
    const ratings = [...root.querySelectorAll<HTMLButtonElement>('.recraft-ratings button')];
    expect(ratings.every(item => item.disabled)).toBe(true);
    await act(() => { key('3'); });
    expect(submitReview).not.toHaveBeenCalled();
  });

  it('tracks updated default dailyRescheduleCap until the user enters a custom value', async () => {
    const { props } = fixture();
    const overdue = [1, 2, 3, 4].map(i => card(`Overdue ${i}`, {
      fsrs: review({ due: '2025-01-01T00:00:00Z' }),
    }));
    await act(() => {
      render(<SmoothReschedulePanel {...props} cards={overdue}
        settings={{ ...DEFAULT_SETTINGS, dailyRescheduleCap: 4 }} close={vi.fn()} />, root);
    });
    expect(root.textContent).toContain('将 4 张分到 1 天');
    await act(() => {
      render(<SmoothReschedulePanel {...props} cards={overdue}
        settings={{ ...DEFAULT_SETTINGS, dailyRescheduleCap: 1 }} close={vi.fn()} />, root);
    });
    expect(root.textContent).toContain('将 4 张分到 4 天');
    const input = root.querySelector<HTMLInputElement>('input[type="number"]')!;
    await act(() => {
      input.value = '2';
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    expect(root.textContent).toContain('将 4 张分到 2 天');
  });
});

describe('quick browsing', () => {
  it('A expands every section in review without submitting a grade', async () => {
    const { session, readCardMarkdown, submitReview } = fixture();
    readCardMarkdown.mockResolvedValue('Q\n\n---\n\n## 要点\n- item\n## 解析\none\n## 示例\ntwo');
    await session();
    await act(() => { key('A'); });
    expect(root.textContent).toContain('one');
    expect(root.textContent).toContain('two');
    expect(submitReview).not.toHaveBeenCalled();
  });

  it('opens the current original before and after reveal without changing the card or grading', async () => {
    const { props, submitReview } = fixture();
    const openOriginal = vi.fn();
    const cards = [card('First'), card('Second', { path: 'Notes/Second.md' })];
    await act(async () => {
      render(<BrowseView {...props} cards={cards} host={{ ...props.host, openOriginal }} home={vi.fn()} />, root);
    });
    await act(async () => { await Promise.resolve(); });
    await act(() => button('查看原文').click());
    expect(openOriginal).toHaveBeenCalledWith('First.md');
    expect(root.textContent).not.toContain('secret');
    await act(() => { key('ArrowRight'); });
    await act(async () => { await Promise.resolve(); });
    await act(() => { key(' '); });
    await act(() => { key('O'); });
    expect(openOriginal).toHaveBeenLastCalledWith('Notes/Second.md');
    expect(root.textContent).toContain('2 / 2');
    expect(root.textContent).toContain('secret');
    expect(submitReview).not.toHaveBeenCalled();
  });

  it('browses future, paused and draft cards under vacation without scheduling or writing', async () => {
    const { props, submitReview, readCardMarkdown } = fixture();
    const updateCardStatus = vi.fn();
    const cards = [card('A', { fsrs: review({ due: '2099-01-01T00:00:00Z' }) }),
      card('B', { status: 'paused' }), card('C', { status: 'draft' })];
    readCardMarkdown.mockImplementation(async () => '# Test\n\n## 答案\nsecret');
    vi.mocked(previewReview).mockClear();
    await act(async () => {
      render(<BrowseView {...props} cards={cards} host={{ ...props.host, updateCardStatus }}
        settings={{ ...props.settings, vacationMode: true }} home={vi.fn()} />, root);
    });
    await act(async () => { await Promise.resolve(); });
    expect(root.textContent).toContain('1 / 3');
    expect(root.textContent).not.toContain('secret');
    await act(() => { key(' '); });
    expect(root.textContent).toContain('secret');
    expect(root.querySelector('.recraft-ratings')).toBeNull();
    await act(() => { key('3'); key('r'); key('ArrowRight'); });
    expect(root.textContent).toContain('2 / 3');
    expect(root.textContent).not.toContain('secret');
    await act(() => button('下一张').click());
    await act(async () => { await Promise.resolve(); });
    expect(root.textContent).toContain('3 / 3');
    await act(() => { key('a'); });
    expect(root.textContent).toContain('secret');
    await act(() => { key('ArrowLeft'); });
    expect(root.textContent).not.toContain('secret');
    expect(previewReview).not.toHaveBeenCalled();
    expect(submitReview).not.toHaveBeenCalled();
    expect(updateCardStatus).not.toHaveBeenCalled();
  });
});
