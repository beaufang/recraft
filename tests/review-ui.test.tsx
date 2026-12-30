import { Window } from 'happy-dom';
import type { App, TFile } from 'obsidian';
import { render } from 'preact';
import { act } from 'preact/test-utils';
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import {
  applyReview, DEFAULT_SETTINGS, indexHistory, previewReview, serializeCardLogEntry, type CardRecord, type IdConflict,
  type RecraftSettings, type ReviewOutcome, type SavedScope, type UnregisteredCard,
} from '../src/core';
import { commitCardReview, readCardFrontmatter } from '../src/obsidian/frontmatter';
import { App as RecraftApp } from '../src/ui/App';
import { orderCards } from '../src/ui/components/useBrowseCards';
import { BrowseView } from '../src/ui/components/BrowseView';
import { TrainingPanel } from '../src/ui/components/TrainingPanel';
import { IdentityPanel } from '../src/ui/components/IdentityPanel';
import { ReviewSessionView } from '../src/ui/components/ReviewSessionView';
import { SavedScopeEditor } from '../src/ui/components/SavedScopeEditor';
import { SmoothReschedulePanel } from '../src/ui/components/SmoothReschedulePanel';
import { HubView } from '../src/ui/components/HubView';
import { DraftTriageView } from '../src/ui/components/DraftTriageView';
import type { RecraftViewHost, SubmitReviewInput, WorkspaceProps } from '../src/ui/host';
import { card, review, scope } from './core-fixtures';

vi.mock('../src/core', async importOriginal => {
  const core = await importOriginal<typeof import('../src/core')>();
  return { ...core, previewReview: vi.fn(core.previewReview) };
});

// The native menu keeps its items so tests can pick one without a real window.
const { FakeMenu } = vi.hoisted(() => {
  interface FakeItem {
    title: string;
    warning: boolean;
    click?: () => void;
    setTitle(title: string): FakeItem;
    setIcon(): FakeItem;
    setWarning(warning: boolean): FakeItem;
    onClick(fn: () => void): FakeItem;
  }
  class FakeMenu {
    static last: FakeMenu | undefined;
    items: FakeItem[] = [];
    constructor() { FakeMenu.last = this; }
    addItem(cb: (item: FakeItem) => void) {
      const item: FakeItem = {
        title: '', warning: false,
        setTitle(title) { this.title = title; return this; },
        setIcon() { return this; },
        setWarning(warning) { this.warning = warning; return this; },
        onClick(fn) { this.click = fn; return this; },
      };
      this.items.push(item);
      cb(item);
      return item;
    }
    showAtMouseEvent() {}
    showAtPosition() {}
  }
  return { FakeMenu };
});

vi.mock('obsidian', () => ({
  setIcon: vi.fn(),
  FuzzySuggestModal: class {},
  Notice: class { constructor(public message: string) {} },
  ItemView: class {},
  Menu: FakeMenu,
  Component: class {
    cleanups: (() => void)[] = [];
    load() {}
    registerInterval(id: number) { this.cleanups.push(() => globalThis.clearInterval(id)); }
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
  setCssProps(this: HTMLElement, values: Record<string, string>) {
    for (const [key, value] of Object.entries(values)) this.style.setProperty(key, value);
  },
  createDiv(this: HTMLElement) { return this.appendChild(document.createElement('div')); },
});

const root = document.body;
const button = (label: string) => [...root.querySelectorAll('button')].find(b => b.textContent?.includes(label))!;
const topicCard = (label: string) => [...root.querySelectorAll('.recraft-topic')].find(node => node.textContent?.includes(label))!;
const menuItem = (title: string) => FakeMenu.last!.items.find(item => item.title === title)!;
const key = (value: string) => document.dispatchEvent(new KeyboardEvent('keydown', { key: value }));
afterEach(async () => { await act(() => { render(null, root); }); });
afterAll(() => {
  dom.close();
  vi.unstubAllGlobals();
});

function fixture() {
  const file = { path: 'Test.md' } as TFile;
  const fm: Record<string, unknown> = { sr_id: 'card-1', sr_status: 'active' };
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
  const readCardMarkdown = vi.fn(async (_path: string) => '# Test\n\n## 提示\nhint\n\n## 解析\nsecret');
  const openCardForEdit = vi.fn();
  const openInternalLink = vi.fn();
  const host = {
    getViewLeaf: () => leaf, getCardRevision: () => 0, readCardMarkdown, submitReview, openCardForEdit, openInternalLink, resolveContextLinks: () => [],
    updateCardStatus: vi.fn(async () => true),
    getUnregisteredCards: vi.fn((): UnregisteredCard[] => []), getIdConflicts: vi.fn((): IdConflict[] => []),
    registerCards: vi.fn(async () => 0), renewCardId: vi.fn(async () => true),
  } as unknown as RecraftViewHost;
  const updateSettings = vi.fn(async (_patch: Partial<RecraftSettings>) => true);
  (host as unknown as { updateSettings: typeof updateSettings }).updateSettings = updateSettings;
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
  const updateCardStatus = host.updateCardStatus as unknown as ReturnType<typeof vi.fn>;
  return {
    fm, props, session, remote, submitReview, openCardForEdit, openInternalLink, readCardMarkdown, updateSettings, updateCardStatus, host,
  };
}

describe('live review workspace', () => {
  it('only exposes context and grading after reveal, and lets the reader recall again without writing', async () => {
    const { session, readCardMarkdown, submitReview, fm } = fixture();
    readCardMarkdown.mockResolvedValue('Question\n\n---\n\n## 要点\n- first\n- second\n\n## 解析\nsecret');
    await session();
    expect(root.querySelector('.recraft-facts')).toBeNull();
    await act(() => button('全部展开').click());
    expect(root.textContent).toContain('secret');
    expect(root.querySelector('.recraft-facts')).toBeNull();
    await act(() => button('来源与记忆状态').click());
    expect(root.querySelector('.recraft-facts')).toBeTruthy();
    await act(() => root.querySelector<HTMLInputElement>('.recraft-check input')!.click());
    await act(() => button('收起答案').click());
    expect(root.textContent).not.toContain('secret');
    expect(root.querySelector('.recraft-facts')).toBeNull();
    await act(() => { key('3'); key(' '); });
    expect(root.querySelector<HTMLInputElement>('.recraft-check input')?.checked).toBe(true);
    expect(root.textContent).not.toContain('secret');
    expect(submitReview).not.toHaveBeenCalled();
    expect(fm).toEqual({ sr_id: 'card-1', sr_status: 'active' });
  });

  it('explains a leech with its lapse count, moves it to rewrite on R and continues on Enter', async () => {
    const { props, submitReview, updateCardStatus } = fixture();
    const cards = [card('First'), card('Second', { path: 'Second.md' })];
    await act(() => {
      render(<ReviewSessionView {...props} cards={cards} home={vi.fn()}
        options={{ scope: { kind: 'all' }, label: 'Test', budget: { kind: 'unlimited' } }} />, root);
    });
    const flush = () => act(async () => { await new Promise(resolve => setTimeout(resolve, 0)); });
    await flush();
    const forgotten = applyReview(null, 'First.md', 1, new Date()).nextState;
    const outcome: ReviewOutcome = { grade: 1, elapsedDays: 0, scheduledDays: 0, interval: { amount: 10, unit: 'minute' }, isLeech: true,
      nextState: forgotten };
    await act(() => button('揭晓答案').click());
    await flush();
    submitReview.mockResolvedValueOnce({ ...outcome, nextState: { ...forgotten, lapses: 4 } });
    await act(() => button('忘了').click());
    await flush();
    expect(root.textContent).toContain('这张卡已经忘了 4 次');
    expect(root.textContent).toContain('换个问法');
    await act(() => { key('r'); });
    await flush();
    expect(updateCardStatus).toHaveBeenCalledWith(cards[0]!.path, 'rewrite', undefined, { status: 'active' });
    expect(root.textContent).not.toContain('这张卡已经忘了');
    // The next card renders first; its content arrives a tick later.
    await flush();
    await act(() => button('揭晓答案').click());
    await flush();
    submitReview.mockResolvedValueOnce({ ...outcome, nextState: { ...forgotten, lapses: 5 } });
    await act(() => button('忘了').click());
    await flush();
    expect(root.textContent).toContain('这张卡已经忘了 5 次');
    await act(() => { key('Enter'); });
    expect(root.textContent).not.toContain('这张卡已经忘了');
    expect(updateCardStatus).toHaveBeenCalledTimes(1);
  });

  it('sends an active card without a question back to the drafts instead of reviewing it', async () => {
    const { session, readCardMarkdown, updateCardStatus, submitReview } = fixture();
    readCardMarkdown.mockResolvedValue('# 闪卡 20261226-170517\n\n## 问题\n\n---\n\n## 解析\nsecret');
    await session();
    expect(updateCardStatus).toHaveBeenCalledWith('Test.md', 'draft', '还没有问题', { status: 'active' });
    expect(button('揭晓答案')).toBeUndefined();
    expect(root.textContent).toContain('本轮已结束');
    expect(submitReview).not.toHaveBeenCalled();
  });

  it('keeps a draft without a question out of the review queue until it is written', async () => {
    const { props, readCardMarkdown } = fixture();
    readCardMarkdown.mockResolvedValue('## 问题\n\n---\n\n## 解析\nsecret');
    await act(() => { render(<DraftTriageView {...props} cards={[card('Blank', { status: 'draft' })]} />, root); });
    await act(async () => { await Promise.resolve(); });
    expect(root.textContent).toContain('还没有问题');
    expect(button('加入复习').disabled).toBe(true);
  });

  it('lets a draft without a question wait at the end of the line and skips to the next draft', async () => {
    const { props, readCardMarkdown } = fixture();
    readCardMarkdown.mockImplementation(async (path: string) => path === 'Blank.md'
      ? '## 问题\n\n---\n\n## 解析\nsecret' : '# Ready question?');
    const drafts = [card('Blank', { status: 'draft' }), card('Ready', { status: 'draft' })];
    // Reads land in stages: every draft first, then the one on screen.
    const settle = async () => {
      for (let round = 0; round < 3; round++) await act(async () => { await new Promise(resolve => setTimeout(resolve, 0)); });
    };
    await act(() => { render(<DraftTriageView {...props} cards={drafts} />, root); });
    await settle();
    // The draft that can be decided comes first; the one still waiting for its question is last.
    expect(root.textContent).toContain('Ready question?');
    expect(button('加入复习').disabled).toBe(false);
    await act(() => { button('下一张').click(); });
    await settle();
    expect(root.textContent).toContain('这张草稿还没有问题');
    expect(button('加入复习').disabled).toBe(true);
    // Skipping changes nothing: the draft is still a draft.
    await act(() => { button('下一张').click(); });
    await settle();
    expect(root.textContent).toContain('Ready question?');
  });

  it('restores a draft with its original note after approving the last card', async () => {
    const { props, updateCardStatus } = fixture();
    const flush = () => act(async () => { await Promise.resolve(); });
    const draft = card('Last', { status: 'draft', note: 'original' });
    await act(() => { render(<DraftTriageView {...props} cards={[draft]} />, root); });
    await flush();
    await act(() => button('加入复习').click());
    await flush();
    await act(() => { render(<DraftTriageView {...props} cards={[]} />, root); });
    await act(() => button('撤销').click());
    await flush();
    expect(updateCardStatus).toHaveBeenLastCalledWith('Last.md', 'draft', 'original',
      { id: 'id-Last', status: 'active', note: '' });
  });

  it('lists drafts for choosing and applies one decision to all of them', async () => {
    const { props, readCardMarkdown, updateCardStatus } = fixture();
    readCardMarkdown.mockImplementation(async (path: string) => path === 'Blank.md'
      ? '## 问题\n\n---\n\n## 解析\nsecret' : '# Question ' + path + '?');
    const drafts = [card('Blank', { status: 'draft' }), card('Ready', { status: 'draft', createdAt: Date.now() }),
      card('Other', { status: 'draft' })];
    // Reads land in stages: every draft first, then the one on screen.
    const settle = async () => {
      for (let round = 0; round < 3; round++) await act(async () => { await new Promise(resolve => setTimeout(resolve, 0)); });
    };
    await act(() => { render(<DraftTriageView {...props} cards={drafts} />, root); });
    await settle();
    await act(() => { button('列表').click(); });
    // Each row says what the draft asks and when it was made; one without a question says so instead.
    const rows = [...root.querySelectorAll('.recraft-pick')].map(node => node.textContent);
    expect(rows).toEqual([
      expect.stringMatching(/^Question Ready\.md\?今天 \d{2}:\d{2}$/), expect.stringContaining('Question Other.md?'),
      'Blank尚未填写问题',
    ]);
    const pick = () => [...root.querySelectorAll<HTMLInputElement>('.recraft-pick input')];
    // A draft without a question cannot be chosen.
    expect(pick()[2]!.disabled).toBe(true);
    expect(button('加入复习').disabled).toBe(true);
    await act(() => { pick()[0]!.click(); pick()[1]!.click(); });
    await act(() => { button('将选中的 2 张加入复习').click(); });
    await settle();
    expect(updateCardStatus).toHaveBeenCalledTimes(2);
    expect(updateCardStatus).toHaveBeenCalledWith('Ready.md', 'active', undefined, { id: 'id-Ready', status: 'draft', note: '' });
    expect(updateCardStatus).toHaveBeenCalledWith('Other.md', 'active', undefined, { id: 'id-Other', status: 'draft', note: '' });
    // A row opens that draft alone.
    await act(() => { button('Question Ready.md?').click(); });
    expect(root.querySelector('.recraft-pick')).toBeNull();
    await settle();
    expect(root.textContent).toContain('Question Ready.md?');
  });

  it('skips only for this session without rating or consuming the review budget', async () => {
    const { session, submitReview, fm } = fixture();
    await session();
    await act(() => button('跳过').click());
    expect(root.textContent).toContain('已处理 0 张 · 跳过 1 张');
    expect(submitReview).not.toHaveBeenCalled();
    expect(fm).toEqual({ sr_id: 'card-1', sr_status: 'active' });
    await act(() => { render(null, root); });
    await session();
    expect(button('揭晓答案')).toBeTruthy();
  });

  function hub(cards: CardRecord[], savedScopes: readonly SavedScope[] = []) {
    const { props, updateSettings } = fixture();
    const start = vi.fn();
    const navigate = vi.fn();
    const editScope = vi.fn();
    const show = (patch: Partial<typeof props.settings> = {}) => render(<HubView {...props} cards={cards}
      settings={{ ...props.settings, savedScopes, ...patch }} tab="hub" navigate={navigate} start={start}
      editScope={editScope} reschedule={vi.fn()} identity={vi.fn()} />, root);
    return { show, start, navigate, editScope, updateSettings };
  }

  it('starts a topic with the selected budget and goes quiet on vacation', async () => {
    const view = hub([card('Topic', { tags: ['systems'] })]);
    await act(() => { view.show(); });
    expect(button('开始复习 · 1 张')).toBeTruthy();
    expect(button('到期').disabled).toBe(true);
    await act(() => button('本轮上限').click());
    await act(() => { menuItem('5 分钟').click!(); });
    await act(() => [...topicCard('systems').querySelectorAll('button')].find(b => b.textContent === '复习此主题')!.click());
    expect(view.start).toHaveBeenCalledWith(expect.objectContaining({
      label: '#systems', budget: { kind: 'minutes', limit: 5 }, scope: { kind: 'tag', tag: 'systems' },
    }));
    await act(() => { view.show({ vacationMode: true }); });
    expect(topicCard('systems').querySelector('.recraft-topic-start')).toBeNull();
    expect([...topicCard('systems').querySelectorAll('button')].some(b => b.textContent === '浏览')).toBe(true);
  });

  it('says what groups a topic on a line of its own and keeps one height with or without anything due', async () => {
    const later = new Date(2027, 0, 1).toISOString();
    const view = hub([
      card('a', { links: ['Plan'], tags: ['systems'], fsrs: review({ due: later }) }),
      card('b', { links: ['Plan'], tags: ['systems'], fsrs: review({ due: later }) }),
      card('c', { tags: ['systems'] }),
    ]);
    await act(() => { view.show(); });
    expect(root.querySelectorAll('.recraft-topic')).toHaveLength(2);
    const idle = topicCard('Plan');
    expect(idle.children).toHaveLength(3);
    expect(idle.querySelector('strong')?.textContent).toBe('Plan');
    expect(idle.querySelector('.recraft-topic-src')?.textContent).toBe('来源笔记');
    expect(root.querySelector('.recraft-tag')).toBeNull();
    expect(idle.querySelector('.recraft-topic-stat')?.textContent).toBe('0 张待复习共 2 张');
    expect(idle.querySelector('.recraft-topic-total')?.textContent).toBe('共 2 张');
    expect(idle.querySelector('.recraft-topic-stat b')?.classList.contains('is-due')).toBe(false);
    expect(idle.querySelector('.recraft-topic-start')).toBeNull();
    await act(() => [...idle.querySelectorAll('button')].find(b => b.textContent === '浏览')!.click());
    expect(view.navigate).toHaveBeenCalledWith('browse', { topic: 'link:Plan', status: 'active' });
    const due = topicCard('systems');
    expect(due.children).toHaveLength(3);
    expect(due.querySelector('.recraft-topic-src')?.textContent).toBe('标签分组');
    expect(due.querySelector('.recraft-topic-start')?.textContent).toBe('复习此主题');
    expect(due.querySelector('.recraft-topic-stat b')?.classList.contains('is-due')).toBe(true);
    expect([...due.querySelectorAll('button')].some(b => b.textContent === '浏览')).toBe(false);
    // The face offers a start instead, so browsing stays one menu step away.
    await act(() => due.querySelector<HTMLButtonElement>('.recraft-topic-more')!.click());
    await act(() => { menuItem('浏览卡片').click!(); });
    expect(view.navigate).toHaveBeenCalledWith('browse', { topic: 'tag:systems', status: 'active' });
    // A tag held entirely by one note folds into that note and is named on its line.
    const merged = hub([card('a', { links: ['Plan'], tags: ['systems'] })]);
    await act(() => { merged.show(); });
    expect(root.querySelectorAll('.recraft-topic')).toHaveLength(1);
    expect(topicCard('Plan').querySelector('.recraft-topic-src')?.textContent).toBe('来源笔记 · 含 #systems');
  });

  it('explains a custom scope on the line under its name, because the name alone cannot', async () => {
    const view = hub([card('a', { links: ['Plan'], tags: ['systems'] })], [{
      id: 'scope-1', name: '面试准备', rule: { links: ['Plan'], tags: ['systems'] }, priority: 'normal', paused: false,
    }]);
    await act(() => { view.show(); });
    const face = topicCard('面试准备');
    expect(face.querySelector('strong')?.textContent).toBe('面试准备');
    expect(face.querySelector('.recraft-topic-src')?.textContent).toBe('自定义范围 · [[Plan]] #systems');
    expect(face.children).toHaveLength(3);
    expect(face.querySelector('.recraft-topic-stat b')?.classList.contains('is-due')).toBe(true);
    expect([...face.querySelectorAll('button')].some(b => b.textContent === '复习此主题')).toBe(true);
  });

  it('saves a topic in place instead of adding a duplicate card, then pauses and resumes it', async () => {
    const cards = [card('a', { links: ['Plan'], tags: ['systems'] })];
    const view = hub(cards);
    await act(() => { view.show(); });
    await act(() => topicCard('Plan').querySelector<HTMLButtonElement>('.recraft-topic-more')!.click());
    await act(() => { menuItem('保存为复习范围').click!(); });
    const savedScopes = view.updateSettings.mock.calls[0]![0].savedScopes as SavedScope[];
    expect(savedScopes).toEqual([expect.objectContaining({ name: '[[Plan]]', rule: { links: ['Plan'] }, paused: false })]);
    await act(() => { view.show({ savedScopes }); });
    const scoped = hub(cards, savedScopes);
    await act(() => { scoped.show(); });
    expect(root.querySelectorAll('.recraft-topic')).toHaveLength(1);
    expect(topicCard('Plan').querySelector('strong')?.textContent).toBe('Plan');
    expect(topicCard('Plan').querySelector('.recraft-topic-src')?.textContent).toBe('来源笔记 · 含 #systems');
    expect(topicCard('Plan').textContent).not.toContain('已保存');
    await act(() => topicCard('Plan').querySelector<HTMLButtonElement>('.recraft-topic-more')!.click());
    expect(menuItem('保存为复习范围')).toBeUndefined();
    expect(menuItem('删除范围').warning).toBe(true);
    await act(() => { menuItem('暂停范围').click!(); });
    expect(scoped.updateSettings).toHaveBeenCalledWith({ savedScopes: [expect.objectContaining({ paused: true })] });
    await act(() => { scoped.show({ savedScopes: [{ ...savedScopes[0]!, paused: true }] }); });
    expect(topicCard('Plan').textContent).toContain('已暂停');
    expect(topicCard('Plan').querySelector('.recraft-topic-start')?.textContent).toBe('恢复复习');
    await act(() => { topicCard('Plan').querySelector<HTMLButtonElement>('.recraft-topic-more')!.click(); });
    await act(() => { menuItem('编辑').click!(); });
    expect(scoped.editScope).toHaveBeenCalledWith(expect.objectContaining({ id: savedScopes[0]!.id, paused: true }));
    await act(() => { menuItem('删除范围').click!(); });
    expect(topicCard('Plan').textContent).toContain('确认删除');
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
    expect(root.querySelector('.recraft-counter')?.textContent).toBe('0 / 1');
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
    const more = root.querySelector<HTMLButtonElement>('button[aria-label="更多操作"]')!;
    expect(more).toBeTruthy();
    await act(() => { more.click(); });
    expect(FakeMenu.last!.items.map(item => item.title)).toEqual(['标待改 (R)', '暂缓', '毕业']);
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

  it('keeps Space local to the checklist and allows expanding with A', async () => {
    const { session, readCardMarkdown } = fixture();
    readCardMarkdown.mockResolvedValue('Q\n\n---\n\n## 要点\n- first\n\n## 解析\nanswer');
    await session();
    await act(() => { key(' '); });
    const box = root.querySelector<HTMLInputElement>('.recraft-check input')!;
    await act(() => { box.focus(); box.click(); });
    const space = new KeyboardEvent('keydown', { key: ' ', bubbles: true, cancelable: true });
    await act(() => { box.dispatchEvent(space); });
    expect(space.defaultPrevented).toBe(false);
    expect(root.querySelector('.recraft-analysis')).toBeNull();
    await act(() => { box.dispatchEvent(new KeyboardEvent('keydown', { key: 'a', bubbles: true })); });
    expect(root.querySelector('.recraft-analysis')?.textContent).toContain('answer');
    expect(box.checked).toBe(true);
  });

  it('ignores repeat taps at the reveal position without delaying a deliberate rating elsewhere', async () => {
    const { session, submitReview } = fixture();
    await session();
    const tap = (target: Element, clientX: number) => act(() => {
      target.dispatchEvent(new dom.MouseEvent('click', { detail: 1, clientX, clientY: 700, bubbles: true }) as unknown as MouseEvent);
    });
    await tap(root.querySelector('.recraft-dock-primary')!, 215);
    const ratings = root.querySelectorAll('.recraft-ratings button');
    await tap(ratings[2]!, 218);
    expect(submitReview).not.toHaveBeenCalled();
    await tap(ratings[0]!, 60);
    expect(submitReview).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ grade: 1 }));
  });

  it('keeps rapid key-point checks intact and adds calibration state when all points are checked', async () => {
    const { session, readCardMarkdown } = fixture();
    readCardMarkdown.mockResolvedValue('Q\n\n---\n\n## 要点\n- first\n- second\n\n## 解析\nanswer');
    await session();
    await act(() => button('全部展开').click());
    const boxes = [...root.querySelectorAll<HTMLInputElement>('.recraft-check input')];
    expect(boxes).toHaveLength(2);
    await act(() => { boxes[0]!.click(); boxes[1]!.click(); });
    expect(root.textContent).toContain('命中 2 / 2');
    expect(root.querySelector('.recraft-ratings')?.classList.contains('is-all-hit')).toBe(true);
  });

  it('separates waiting steps from ready work and extends by the available count', async () => {
    const { props } = fixture();
    const cards = [card('First'), card('Second'), card('Third', { priority: 'high' })];
    const host = { ...props.host, submitReview: async (input: SubmitReviewInput) => {
      const result = applyReview(input.previous, input.cardPath, input.grade, new Date());
      const i = cards.findIndex(c => c.path === input.cardPath);
      cards[i] = { ...cards[i]!, fsrs: result.nextState };
      return result;
    } };
    const display = () => act(async () => {
      render(<ReviewSessionView {...props} host={host} cards={[...cards]} home={vi.fn()}
        options={{ scope: { kind: 'all' }, label: 'Test', budget: { kind: 'count', limit: 1 } }} />, root);
      await Promise.resolve();
    });
    await display();
    await act(async () => { await Promise.resolve(); });
    await act(() => button('揭晓答案').click());
    await act(async () => { key('3'); await Promise.resolve(); });
    await display();
    expect(root.querySelector('.recraft-counter')?.textContent).toBe('1 / 1');
    expect(cards.filter(c => c.fsrs).map(c => c.title)).toEqual(['Third']);
    expect(root.textContent).toContain('另有 1 张稍后巩固');
    await act(async () => { button('再来 2 张').click(); await Promise.resolve(); });
    expect(root.querySelector('.recraft-counter')?.textContent).toBe('1 / 3');
    await act(async () => { await Promise.resolve(); });
    await act(() => button('揭晓答案').click());
    await act(async () => { key('4'); await Promise.resolve(); });
    await display();
    expect(root.querySelector('.recraft-counter')?.textContent).toBe('2 / 3');
    expect(root.querySelector<HTMLProgressElement>('progress')?.value).toBeCloseTo(2 / 3);
  });

  it('undoes the last rating with Z and brings the card back without losing session progress integrity', async () => {
    const { props, submitReview } = fixture();
    const undoReview = vi.fn(async () => true);
    const cards = [card('First'), card('Second', { path: 'Second.md' })];
    await act(() => {
      render(<ReviewSessionView {...props} host={{ ...props.host, undoReview }} cards={cards} home={vi.fn()}
        options={{ scope: { kind: 'all' }, label: 'Test', budget: { kind: 'unlimited' } }} />, root);
    });
    const flush = () => act(async () => { await new Promise(resolve => setTimeout(resolve, 0)); });
    await flush();
    await act(() => button('揭晓答案').click());
    await flush();
    await act(() => button('记得').click());
    await flush();
    expect(submitReview).toHaveBeenCalledTimes(1);
    expect(root.textContent).toContain('已记为「记得」');
    await act(() => { key('z'); });
    await flush();
    expect(undoReview).toHaveBeenCalledTimes(1);
    expect(root.textContent).not.toContain('已记为「记得」');
    expect(root.querySelector('.recraft-counter')?.textContent).toBe('0 / 2');
  });

  it('renders plain-body drafts without blank rows, avoids nested button inside label, and supports triage shortcuts', async () => {
    const { props, readCardMarkdown, updateCardStatus, openCardForEdit } = fixture();
    readCardMarkdown.mockResolvedValue('只有一段普通笔记内容，没有显式标题。');
    const drafts = [card('PlainNote', { status: 'draft' })];
    const settle = async () => {
      for (let round = 0; round < 3; round++) await act(async () => { await new Promise(resolve => setTimeout(resolve, 0)); });
    };
    await act(() => { render(<DraftTriageView {...props} cards={drafts} />, root); });
    await settle();
    await act(() => { button('列表').click(); });
    expect(root.querySelector('label button')).toBeNull();
    expect(root.querySelector('.recraft-pick-text')?.textContent).toBe('PlainNote');
    await act(() => { button('PlainNote').click(); });
    await settle();
    await act(() => { key('e'); });
    expect(openCardForEdit).toHaveBeenCalledWith('PlainNote.md');
    await act(() => { key('Enter'); });
    await settle();
    expect(updateCardStatus).toHaveBeenCalledWith('PlainNote.md', 'active', undefined, { id: 'id-PlainNote', status: 'draft', note: '' });
  });

  it('offers repair for corrupt cards and suppresses empty-scope retention in the hub', async () => {
    const { props, openCardForEdit } = fixture();
    const savedScopes = [scope('All', {}, { desiredRetention: 0.95 })];
    await act(() => {
      render(<HubView {...props} cards={[card('Damaged', { fsrsError: 'invalid' })]}
        settings={{ ...DEFAULT_SETTINGS, savedScopes }} tab="hub" navigate={vi.fn()} start={vi.fn()}
        editScope={vi.fn()} reschedule={vi.fn()} identity={vi.fn()} />, root);
    });
    expect(root.textContent).not.toContain('目标 95%');
    // The tabs above lead to the drafts and the rewrites; the hub no longer repeats them as cards.
    expect(root.querySelector('.recraft-inbox')).toBeNull();
    expect(root.textContent).not.toContain('草稿待审');
    button('打开修复').click();
    expect(openCardForEdit).toHaveBeenCalledWith('Damaged.md');
  });

  it('keeps the hub to one line about notes without an identity and sends the reader to a page to act', async () => {
    const { props, host } = fixture();
    vi.mocked(host.getUnregisteredCards).mockReturnValue([
      { path: 'Cards/B.md', title: 'B', status: 'draft' }, { path: 'Cards/A.md', title: 'A', status: 'active' },
    ]);
    const identity = vi.fn();
    await act(() => {
      render(<HubView {...props} tab="hub" navigate={vi.fn()} start={vi.fn()} editScope={vi.fn()} reschedule={vi.fn()}
        identity={identity} />, root);
    });
    expect(root.textContent).toContain('2 篇笔记有卡片状态但缺少 ID，暂不参与复习');
    expect(root.textContent).not.toContain('Cards/A.md');
    expect(host.registerCards).not.toHaveBeenCalled();
    await act(() => { button('处理').click(); });
    expect(identity).toHaveBeenCalledTimes(1);
  });

  it('chooses notes without an identity on their own page and registers them together', async () => {
    const { props, host, openCardForEdit } = fixture();
    vi.mocked(host.getUnregisteredCards).mockReturnValue([
      { path: 'Cards/B.md', title: 'B', status: 'draft' }, { path: 'Cards/A.md', title: 'A', status: 'active' },
    ]);
    const close = vi.fn();
    await act(() => { render(<IdentityPanel {...props} close={close} />, root); });
    const pick = () => [...root.querySelectorAll<HTMLInputElement>('.recraft-pick input')];
    const settle = () => act(async () => { await new Promise(resolve => setTimeout(resolve, 0)); });
    expect([...root.querySelectorAll('.recraft-pick')].map(node => node.textContent)).toEqual([
      'Cards/B.md草稿打开', 'Cards/A.md复习中打开',
    ]);
    expect(button('补上 ID').disabled).toBe(true);
    await act(() => { pick()[1]!.click(); });
    expect(button('为选中的 1 篇补上 ID').disabled).toBe(false);
    // Select all covers the rest.
    await act(() => { root.querySelector<HTMLInputElement>('.recraft-panel > label input')!.click(); });
    await act(() => { button('为选中的 2 篇补上 ID').click(); });
    expect(host.registerCards).toHaveBeenCalledExactlyOnceWith(['Cards/B.md', 'Cards/A.md']);
    // Everything listed was registered, so the page closes by itself.
    await settle();
    expect(close).toHaveBeenCalledTimes(1);
    await act(() => { pick()[0]!.closest('.recraft-pick')!.querySelector('button')!.click(); });
    expect(openCardForEdit).toHaveBeenCalledWith('Cards/B.md');
  });

  it('shows cards that share an identity on the same page and keeps it open while they remain', async () => {
    const { props, host, openCardForEdit } = fixture();
    vi.mocked(host.getUnregisteredCards).mockReturnValue([{ path: 'Cards/B.md', title: 'B', status: 'draft' }]);
    vi.mocked(host.getIdConflicts).mockReturnValue([
      { id: 'twin', cards: [card('Original'), card('Copy', { path: 'Cards/Copy.md' })] },
    ]);
    const close = vi.fn();
    await act(() => { render(<IdentityPanel {...props} close={close} />, root); });
    expect(root.textContent).toContain('2 张卡片的 ID 与另一张重复');
    expect(root.textContent).toContain('twin');
    // Either twin can be looked at first: the copy is the last row of its group.
    const open = [...root.querySelectorAll<HTMLButtonElement>('button')].filter(node => node.textContent === '打开');
    expect(open).toHaveLength(3);
    await act(() => { open[2]!.click(); });
    expect(openCardForEdit).toHaveBeenCalledWith('Cards/Copy.md');
    await act(() => { button('作为新卡片').click(); });
    expect(host.renewCardId).toHaveBeenCalledExactlyOnceWith('Original.md');
    // Registering the last note leaves a conflict to settle, so the page stays.
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 0)); });
    await act(() => { root.querySelector<HTMLInputElement>('.recraft-panel > label input')!.click(); });
    await act(() => { button('为选中的 1 篇补上 ID').click(); });
    expect(host.registerCards).toHaveBeenCalledExactlyOnceWith(['Cards/B.md']);
    expect(close).not.toHaveBeenCalled();
  });

  it('clears and disables retention when the last filter is removed and keeps one project field', async () => {
    const save = vi.fn(async () => {});
    await act(() => {
      render(<SavedScopeEditor scope={scope('Work', { tags: ['work'] }, { desiredRetention: 0.95 })}
        save={save} close={vi.fn()} />, root);
    });
    expect(root.querySelectorAll('input[name=projects]')).toHaveLength(1);
    const tags = root.querySelector<HTMLInputElement>('input[name=tags]')!;
    const retention = root.querySelector<HTMLInputElement>('input[name=retention]')!;
    expect(retention.value).toBe('95');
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
    await act(() => button('单卡').click());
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

  it('keeps the question in place while a single card is revealed', async () => {
    const { props } = fixture();
    await act(async () => {
      render(<BrowseView {...props} cards={[card('Steady')]} host={props.host} home={vi.fn()} />, root);
    });
    await act(async () => { await Promise.resolve(); });
    await act(() => button('单卡').click());
    await act(async () => { await Promise.resolve(); });
    expect(root.querySelector('.recraft-review')?.className).toBe('recraft-review is-browsing is-recalling');
    await act(() => button('显示答案').click());
    expect(root.querySelector('.recraft-review')?.className).toBe('recraft-review is-browsing is-revealed');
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
    await act(() => button('单卡').click());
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

it('keeps one-off project creation separate from the default and the browser filter', async () => {
  const { props, updateSettings } = fixture();
  const createCard = vi.fn();
  const host = { ...props.host, createCard };
  const cards = [card('A', { projects: ['Plan', 'Side'], projectValues: ['[[Plan]]', 'Side'], links: ['Plan', 'Side'] })];
  const show = (currentProject: string) => render(<RecraftApp {...props} host={host} cards={cards}
    settings={{ ...props.settings, currentProject, favorites: ['project:side'] }} />, root);
  const click = (selector: string) => act(() => root.querySelector<HTMLButtonElement>(selector)!.click());
  await act(() => { show(''); });
  expect(root.textContent).not.toContain('新卡关联');
  expect(root.querySelector('.recraft-destination')).toBeNull();
  await click('[aria-label="更多操作：Plan"]');
  await act(() => { menuItem('设为默认制卡项目').click!(); });
  expect(updateSettings).toHaveBeenCalledWith({ currentProject: '[[Plan]]' });
  await act(() => { show('[[Plan]]'); });
  expect(root.querySelector('.recraft-destination')?.textContent).toBe('Plan');
  await click('.recraft-new button');
  expect(createCard).toHaveBeenLastCalledWith(undefined);
  await click('.recraft-new-more');
  expect(FakeMenu.last!.items[1]!.title).toBe('为「Side」新建');
  await act(() => { menuItem('新建普通卡片（不关联项目）').click!(); });
  expect(createCard).toHaveBeenLastCalledWith('');
  await act(() => { menuItem('为「Side」新建').click!(); });
  expect(createCard).toHaveBeenLastCalledWith('Side');
  await click('[aria-label="取消默认制卡项目"]');
  expect(updateSettings).toHaveBeenLastCalledWith({ currentProject: '' });
  const side = topicCard('Side');
  expect(side.querySelector('.recraft-topic-start')).toBeTruthy();
  await act(() => side.querySelector<HTMLButtonElement>('.recraft-topic-create')!.click());
  expect(createCard).toHaveBeenLastCalledWith('Side');
  await act(() => side.querySelector<HTMLButtonElement>('.recraft-topic-link')!.click());
  expect(root.querySelector('.recraft-destination')?.textContent).toBe('Side');
  await click('.recraft-new button');
  expect(createCard).toHaveBeenLastCalledWith('Side');
  await click('.recraft-chips .recraft-clear');
  await click('.recraft-new button');
  expect(createCard).toHaveBeenLastCalledWith(undefined);
  expect(updateSettings).toHaveBeenCalledTimes(2);
});

it('uses the project of a renamed single-project scope but never guesses for mixed scopes', async () => {
  const { props } = fixture();
  const createCard = vi.fn();
  const host = { ...props.host, createCard };
  const settings = { ...props.settings, currentProject: 'Default', savedScopes: [
    scope('one', { projects: ['[[Plan]]'] }), scope('mix', { projects: ['Plan', 'Side'] }),
  ] };
  for (const [topic, expected] of [['saved:one', '[[Plan]]'], ['saved:mix', undefined], ['project:New', '[[New]]']] as const) {
    await act(() => { render(<BrowseView key={topic} {...props} settings={settings} host={host} memory={{ topic }}
      home={vi.fn()} navigate={vi.fn()} />, root); });
    await act(() => root.querySelector<HTMLButtonElement>('.recraft-new button')!.click());
    expect(createCard).toHaveBeenLastCalledWith(expected);
  }
});

it('copies the full prompt by default and exposes the short format through the native menu', async () => {
  const { props } = fixture();
  const copyAiSpec = vi.fn(async () => {});
  await act(() => { render(<RecraftApp {...props} host={{ ...props.host, copyAiSpec }} />, root); });
  await act(() => button('复制 AI 制卡提示词').click());
  expect(copyAiSpec).toHaveBeenCalledExactlyOnceWith();
  await act(() => root.querySelector<HTMLButtonElement>('[aria-label="更多复制选项"]')!.click());
  await act(() => { menuItem('复制 Markdown 格式规范').click!(); });
  expect(copyAiSpec).toHaveBeenLastCalledWith('format');
});

describe('card gallery and list', () => {
  const flush = () => act(async () => { await Promise.resolve(); });
  const tiles = () => [...root.querySelectorAll('.recraft-tile')];

  it('offers creation instead of filtering an empty library', async () => {
    const { props } = fixture();
    const createCard = vi.fn();
    await act(() => { render(<BrowseView {...props} host={{ ...props.host, createCard }} cards={[]} home={vi.fn()} />, root); });
    expect(root.querySelector('input[type=search]')).toBeNull();
    await act(() => button('新建卡片').click());
    expect(createCard).toHaveBeenCalledTimes(1);
  });

  it('routes each dashboard total to its exact queue subset and disables empty buckets', async () => {
    const { props, submitReview } = fixture();
    const cards = [
      card('Due', { fsrs: review({ due: '2020-01-01T00:00:00Z' }) }),
      card('Later', { fsrs: review({ due: '2099-01-01T00:00:00Z' }) }),
      card('New', { tags: ['systems'] }), card('Draft', { status: 'draft' }),
    ];
    await act(() => { render(<RecraftApp {...props} cards={cards} />, root); });
    expect(button('短期巩固').disabled).toBe(true);
    for (const [label, filter, count] of [['到期', 'due', 1], ['新卡', 'new', 1]] as const) {
      await act(() => button(label).click());
      await flush();
      expect(root.querySelector('.recraft-chips')?.textContent).toContain(label);
      expect(tiles()).toHaveLength(count);
      await act(() => button('筛选').click());
      expect(root.querySelector<HTMLSelectElement>('select[aria-label="卡片状态"]')?.value).toBe(filter);
      await act(() => button('复习').click());
    }
    // A due topic offers a start on its face, so browsing goes through its menu.
    await act(() => topicCard('systems').querySelector<HTMLButtonElement>('.recraft-topic-more')!.click());
    await act(() => { menuItem('浏览卡片').click!(); });
    await flush();
    expect(tiles()).toHaveLength(1);
    expect(root.querySelector('.recraft-chips')?.textContent).toContain('#systems');
    await act(() => button('筛选').click());
    expect(root.querySelector<HTMLSelectElement>('select[aria-label="浏览主题"]')?.value).toBe('tag:systems');
    expect(submitReview).not.toHaveBeenCalled();
  });

  it('switches from the wall to the list and a selected single card, keeping local reveals and position', async () => {
    const { props, submitReview, readCardMarkdown } = fixture();
    readCardMarkdown.mockImplementation(async (path?: string) => '# ' + path + '\n\n## 答案\nsecret');
    const cards = [card('First'), card('Second'), card('Third')];
    await act(() => { render(<BrowseView {...props} cards={cards} home={vi.fn()} />, root); });
    await flush();
    expect(tiles()).toHaveLength(3);
    expect(root.textContent).not.toContain('secret');
    await act(() => tiles()[1]!.querySelector<HTMLButtonElement>('.recraft-tile-flip')!.click());
    await act(() => button('列表').click());
    expect(root.querySelectorAll('.is-list .recraft-analysis')).toHaveLength(1);
    const scroller = root.querySelector<HTMLElement>('.recraft-gallery-scroll')!;
    scroller.scrollTop = 84;
    await act(() => tiles()[1]!.querySelector<HTMLButtonElement>('.recraft-tile-open')!.click());
    await flush();
    expect(root.querySelector('.recraft-question')?.textContent).toBe('Second.md');
    expect(root.querySelector('.recraft-review .recraft-analysis')).toBeNull();
    await act(() => { key('Escape'); });
    expect(scroller.scrollTop).toBe(84);
    expect(root.querySelectorAll('.is-list .recraft-analysis')).toHaveLength(1);
    await act(() => button('全部展开').click());
    expect(root.querySelectorAll('.recraft-analysis')).toHaveLength(3);
    await act(() => button('全部收起').click());
    expect(root.textContent).not.toContain('secret');
    expect(submitReview).not.toHaveBeenCalled();
  });

  it('limits the A shortcut to the visible layout and ignores typing in search', async () => {
    const { props } = fixture();
    await act(() => { render(<BrowseView {...props} cards={[card('A'), card('B')]} home={vi.fn()} />, root); });
    await flush();
    const answers = () => root.querySelectorAll('.recraft-gallery .recraft-analysis');
    await act(() => {
      root.querySelector('input[type=search]')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'a', bubbles: true }));
    });
    expect(answers()).toHaveLength(0);
    await act(() => { key('a'); });
    expect(answers()).toHaveLength(2);
    await act(() => button('单卡').click());
    await flush();
    await act(() => { key('a'); });
    expect(root.querySelector('.recraft-review .recraft-analysis')).not.toBeNull();
    await act(() => button('列表').click());
    expect(answers()).toHaveLength(2);
    await act(() => { key('a'); });
    expect(answers()).toHaveLength(0);
  });

  it('filters question text, excluding answer-only hits, and clears filters', async () => {
    const { props, readCardMarkdown } = fixture();
    readCardMarkdown.mockImplementation(async (path?: string) => path === 'A.md'
      ? '# Unique question\n\nAnswer' : '# Other\n\nunique answer');
    await act(() => { render(<BrowseView {...props} cards={[card('A'), card('B')]} home={vi.fn()} />, root); });
    await flush();
    const input = root.querySelector<HTMLInputElement>('input[type=search]')!;
    await act(() => {
      input.value = 'unique';
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 230)); });
    await flush();
    expect(tiles()).toHaveLength(1);
    expect(tiles()[0]?.textContent).toContain('Unique question');
    await act(() => {
      input.value = 'other';
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    expect(tiles()).toHaveLength(1);
    expect(tiles()[0]?.textContent).toContain('Unique question');
    expect(root.querySelector('[role="status"]')?.textContent).toContain('正在搜索');
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 230)); });
    await flush();
    expect(tiles()).toHaveLength(1);
    expect(tiles()[0]?.textContent).toContain('Other');
    await act(() => button('筛选').click());
    await act(() => button('清除').click());
    expect(tiles()).toHaveLength(2);
  });

  it('searches answer text on demand, keeps it across tabs and gates the exact review snapshot', async () => {
    const { props, readCardMarkdown } = fixture();
    const cards = [card('A'), card('B'), card('C', { status: 'draft' }), card('D', { fsrs: review({ due: '2099-01-01' }) })];
    readCardMarkdown.mockImplementation(async path => '# ' + path + '\n\n## 解析\n' + (path === 'B.md' ? 'other' : 'needle'));
    await act(() => { render(<RecraftApp {...props} cards={cards} />, root); });
    await act(() => button('浏览').click());
    await act(() => button('筛选').click());
    const input = root.querySelector<HTMLInputElement>('input[type=search]')!;
    await act(() => {
      root.querySelector<HTMLInputElement>('.recraft-fulltext input')!.click();
      input.value = 'needle';
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    expect(root.querySelector('.recraft-quick-review')).toBeNull();
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 240)); });
    expect(tiles()).toHaveLength(3);
    await act(() => button('复习 1 张').click());
    await flush();
    expect(root.querySelector('.recraft-question')?.textContent).toContain('A.md');
    await act(() => root.querySelector<HTMLButtonElement>('[aria-label="本轮跳过，不评分"]')!.click());
    expect(root.textContent).toContain('本轮已结束');
    await act(() => button('返回').click());
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 240)); });
    expect(root.querySelector<HTMLInputElement>('input[type=search]')?.value).toBe('needle');
    expect(tiles()).toHaveLength(3);
    expect(props.host.updateSettings).not.toHaveBeenCalled();
  });

  it('tracks the keyboard cursor across single-card navigation, keeps answers and shows hints', async () => {
    const { props } = fixture();
    await act(() => { render(<BrowseView {...props} cards={[card('A'), card('B')]} home={vi.fn()} />, root); });
    await flush();
    await act(() => { key('j'); });
    await act(() => { key(' '); });
    expect(tiles()[0]?.textContent).toContain('secret');
    await act(() => { key('Enter'); });
    await flush();
    expect(root.querySelector('.recraft-browse-head')).toBeNull();
    await act(() => { key('h'); });
    expect(root.querySelector('.recraft-hint')?.textContent).toContain('hint');
    await act(() => root.querySelector<HTMLInputElement>('.recraft-keep input')!.click());
    await act(() => { key('ArrowRight'); });
    await flush();
    expect(root.querySelector('.recraft-review .recraft-analysis')?.textContent).toContain('secret');
    await act(() => { key('e'); });
    expect(props.host.openCardForEdit).toHaveBeenCalledWith('B.md');
    await act(() => { key('Escape'); });
    expect(document.activeElement).toBe(tiles()[1]);
    await act(() => { key('/'); });
    expect(document.activeElement).toBe(root.querySelector('input[type=search]'));
  });

  it('batch changes only checked cards, with identity, status and note guards', async () => {
    const { props } = fixture();
    const cards = [card('A'), card('B', { status: 'rewrite', note: 'fix' }), card('C')];
    await act(() => { render(<BrowseView {...props} cards={cards} home={vi.fn()} />, root); });
    await act(() => button('列表').click());
    for (const tile of tiles().slice(0, 2)) await act(() => tile.querySelector('input')!.click());
    await act(() => button('暂缓').click());
    await flush();
    expect(vi.mocked(props.host.updateCardStatus).mock.calls).toEqual([
      ['A.md', 'paused', undefined, { id: 'id-A', status: 'active', note: '' }],
      ['B.md', 'paused', undefined, { id: 'id-B', status: 'rewrite', note: 'fix' }],
    ]);
    expect(root.querySelector('.recraft-batch.is-status')?.textContent).toContain('已处理 2 张');
    await act(() => root.querySelector<HTMLButtonElement>('.recraft-batch.is-status .recraft-batch-action')!.click());
    await flush();
    expect(vi.mocked(props.host.updateCardStatus).mock.calls.slice(2)).toEqual([
      ['A.md', 'active', undefined, { id: 'id-A', status: 'paused', note: '' }],
      ['B.md', 'rewrite', 'fix', { id: 'id-B', status: 'paused', note: 'fix' }],
    ]);
    expect(props.host.submitReview).not.toHaveBeenCalled();
  });

  it('batch activates ready non-active cards and skips drafts without an explicit question', async () => {
    const { props, readCardMarkdown } = fixture();
    readCardMarkdown.mockImplementation(async path => path === 'Blank.md'
      ? '## 问题\n\n---\n\n## 解析\nsecret' : '明确问题\n\n---\n答案');
    const cards = [card('Ready', { status: 'draft' }), card('Blank', { status: 'draft' })];
    await act(() => { render(<BrowseView {...props} cards={cards} home={vi.fn()} />, root); });
    await flush();
    await act(() => button('列表').click());
    for (const tile of tiles()) await act(() => tile.querySelector('input')!.click());
    await act(() => button('更改状态').click());
    await act(() => { menuItem('加入复习').click!(); });
    await flush();
    expect(vi.mocked(props.host.updateCardStatus).mock.calls).toEqual([
      ['Ready.md', 'active', undefined, { id: 'id-Ready', status: 'draft', note: '' }],
    ]);
    expect(root.querySelector('.recraft-batch.is-status')?.textContent).toContain('已处理 1 张，1 张缺少问题，未加入复习');
  });

  it('keeps undo available when the last result leaves the filtered list', async () => {
    const { props, updateCardStatus } = fixture();
    const home = vi.fn();
    const show = (cards: CardRecord[]) => render(<BrowseView {...props} cards={cards} home={home} />, root);
    await act(() => { show([card('Last')]); });
    await act(() => button('列表').click());
    await act(() => tiles()[0]!.querySelector('input')!.click());
    await act(() => button('暂缓').click());
    await flush();
    await act(() => { show([]); });
    expect(root.querySelector('.recraft-empty')).toBeTruthy();
    await act(() => button('撤销').click());
    await flush();
    expect(updateCardStatus).toHaveBeenLastCalledWith('Last.md', 'active', undefined,
      { id: 'id-Last', status: 'paused', note: '' });
  });

  it('loads only the first batch of cards and avoids rereading when switching layouts', async () => {
    const { props, readCardMarkdown } = fixture();
    const cards = Array.from({ length: 54 }, (_, i) => card('Card' + i));
    await act(() => { render(<BrowseView {...props} cards={cards} home={vi.fn()} />, root); });
    await flush();
    expect(readCardMarkdown).toHaveBeenCalledTimes(20);
    await act(() => button('列表').click());
    expect(readCardMarkdown).toHaveBeenCalledTimes(20);
    await act(() => button('加载更多').click());
    await flush();
    expect(readCardMarkdown).toHaveBeenCalledTimes(40);
  });

  it('says when each card was created, on its tile and in the single view', async () => {
    const { props } = fixture();
    const now = new Date();
    const time = now.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', hour12: false });
    const january = new Date(2026, 0, 5);
    const date = january.toLocaleDateString('zh-CN', january.getFullYear() === now.getFullYear()
      ? { month: 'long', day: 'numeric' } : { year: 'numeric', month: 'long', day: 'numeric' });
    const cards = [card('Fresh', { createdAt: now.getTime() }), card('Old', { createdAt: january.getTime() })];
    await act(() => { render(<BrowseView {...props} cards={cards} home={vi.fn()} />, root); });
    const sort = root.querySelector<HTMLSelectElement>('select[aria-label="排序依据"]')!;
    await act(() => { sort.value = 'created'; sort.dispatchEvent(new Event('change', { bubbles: true })); });
    expect(root.textContent).toContain('今天 ' + time);
    expect(root.textContent).toContain(date);
    await act(() => { root.querySelector<HTMLButtonElement>('[aria-label="单卡浏览"]')!.click(); });
    expect(root.textContent).toContain('创建于 今天 ' + time);
  });

  it('orders names naturally, supports both date directions and keeps unscheduled cards last', () => {
    const a = card('A10', { createdAt: 1, modifiedAt: 12, fsrs: review({ due: '2027-03-02' }) });
    const b = card('A2', { createdAt: 2, modifiedAt: 9, fsrs: review({ due: '2027-02-02' }) });
    const c = card('A1');
    expect(orderCards([a, b], 'name', false)).toEqual([b, a]);
    expect(orderCards([a, b], 'created', true)).toEqual([b, a]);
    expect(orderCards([a, b], 'modified', true)).toEqual([a, b]);
    expect(orderCards([c, a, b], 'due', false)).toEqual([b, a, c]);
    expect(orderCards([c, b, a], 'due', true)).toEqual([a, b, c]);
  });
});
describe('insights and touch workflows', () => {
  const flush = () => act(async () => { await Promise.resolve(); });
  function swipe(el: Element, dx: number, dy = 0) {
    const point = { clientX: 130, clientY: 90 };
    el.dispatchEvent(Object.assign(new Event('touchstart', { bubbles: true }), { touches: [point] }));
    const end = { clientX: 130 + dx, clientY: 90 + dy };
    el.dispatchEvent(Object.assign(new Event('touchmove', { bubbles: true }), { touches: [end] }));
    el.dispatchEvent(Object.assign(new Event('touchend', { bubbles: true }), { touches: [], changedTouches: [end] }));
  }

  it('never grades by gesture and ignores vertical scroll and interactive controls', async () => {
    const { session, submitReview } = fixture();
    await session();
    await flush();
    const area = root.querySelector('.recraft-reading')!;
    await act(() => swipe(area, -95, 120));
    expect(root.textContent).not.toContain('secret');
    await act(() => swipe(area, 80));
    expect(root.querySelector('.recraft-hint')).not.toBeNull();
    await act(() => swipe(area, -90));
    expect(root.textContent).toContain('secret');
    await act(() => swipe(area.querySelector('button')!, 100));
    expect(root.textContent).toContain('secret');
    await act(() => swipe(area, 100));
    expect(root.textContent).not.toContain('secret');
    expect(submitReview).not.toHaveBeenCalled();
  });

  it('reverses or disables touch navigation without affecting normal browsing', async () => {
    const { props } = fixture();
    const cards = [card('A'), card('B')];
    const mount = (mode: 'reverse' | 'off') => act(() => {
      render(<BrowseView {...props} settings={{ ...props.settings, browseSwipe: mode }} cards={cards} home={vi.fn()} />, root);
    });
    await mount('reverse');
    await act(() => button('单卡').click());
    await act(() => swipe(root.querySelector('.recraft-canvas')!, 120));
    expect(root.textContent).toContain('2 / 2');
    await mount('off');
    await act(() => swipe(root.querySelector('.recraft-canvas')!, 120));
    expect(root.textContent).toContain('2 / 2');
    await act(() => button('上一张').click());
    expect(root.textContent).toContain('1 / 2');
  });

  it('marks a difficult active card for revision only on explicit save, never from history alone', async () => {
    const { props, host, updateCardStatus, submitReview } = fixture();
    const rawLog = [1, 2, 3].map(i => serializeCardLogEntry({
      rating: 1, state: 'review', elapsedDays: 1, scheduledDays: 2, durationMs: 2000,
      ts: new Date(Date.now() - i * 86400000).toISOString(),
    })).join(';');
    const cards = [{ ...props.cards[0]!, fsrs: review(), rawLog }];
    await act(() => { render(<RecraftApp {...props} cards={cards} host={host} />, root); });
    await act(() => button('洞察').click());
    await flush();
    await act(() => root.querySelector<HTMLButtonElement>('.rc-case > button')!.click());
    await act(() => button('标待改').click());
    const input = root.querySelector<HTMLInputElement>('.rc-case input')!;
    await act(() => {
      input.value = '补充案例';
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    expect(updateCardStatus).not.toHaveBeenCalled();
    await act(() => button('转入待改').click());
    await flush();
    expect(updateCardStatus).toHaveBeenCalledExactlyOnceWith('Test.md', 'rewrite', '补充案例',
      { id: 'card-1', status: 'active', note: '' });
    expect(submitReview).not.toHaveBeenCalled();
  });

  it('reads history lazily from card sr_log, drills into a calendar day and opens the current path without writes', async () => {
    const { props, submitReview, updateSettings, host } = fixture();
    const openOriginal = vi.fn();
    const rawLog = [
      ...Array.from({ length: 24 }, (_, i) => serializeCardLogEntry({
        rating: 3, state: 'review', elapsedDays: 1, scheduledDays: 2, durationMs: 2000,
        ts: new Date(Date.now() - i * 86400000).toISOString(),
      })),
      'corrupted-segment',
    ].join(';');
    const cards = [{ ...props.cards[0]!, fsrs: review(), rawLog }];
    await act(() => {
      render(<RecraftApp {...props} cards={cards} host={{ ...host, openOriginal }} />, root);
    });
    await act(() => button('洞察').click());
    await flush();
    expect(root.querySelector('.rc-metrics')?.textContent).toContain('100.0%');
    expect(root.querySelectorAll('.rc-point')).toHaveLength(10);
    expect(root.textContent).not.toContain('格式错误');
    expect(root.textContent).not.toContain('统计口径');
    await act(() => button('7 天').click());
    expect(root.textContent).toContain('满 20 次');
    await act(() => button('日历').click());
    expect(root.textContent).not.toContain('个性化复习节奏');
    await act(() => root.querySelector<HTMLButtonElement>('.rc-calendar button:last-child')!.click());
    expect(root.querySelectorAll('.rc-record')).toHaveLength(1);
    expect(root.textContent).not.toContain('个性化复习节奏');
    await act(() => root.querySelector<HTMLButtonElement>('.rc-record')!.click());
    expect(openOriginal).toHaveBeenCalledWith(props.cards[0]!.path);
    expect(submitReview).not.toHaveBeenCalled();
    expect(updateSettings).not.toHaveBeenCalled();
  });
});

describe('personalization controls', () => {
  const now = new Date(2026, 3, 10, 12);
  const cards = Array.from({ length: 100 }, (_, i) => card('train' + i, {
    fsrs: review({ lastReview: now.toISOString(), reps: 7 }),
  }));
  const series = Array.from({ length: 7 }, (_, i) => cards.map(c => ({
    cardId: c.id, ts: new Date(now.getTime() - (6 - i) * 86400000).toISOString(),
    state: i === 0 ? 'new' as const : 'review' as const, elapsedDays: i ? 1 : 0, scheduledDays: 1, rating: 3 as const,
  }))).flat();
  const index = indexHistory(cards, series, DEFAULT_SETTINGS, now);

  it('hides personalization on mobile and shows quiet progress while accumulating on desktop', async () => {
    const { props, host } = fixture();
    await act(() => {
      render(<TrainingPanel {...props} index={index} host={{ ...host, train: undefined }} />, root);
    });
    expect(root.textContent).toBe('');

    const sparse = indexHistory(cards.slice(0, 20), series.filter(e => cards.slice(0, 20).some(c => c.id === e.cardId)),
      DEFAULT_SETTINGS, now);
    await act(() => {
      render(<TrainingPanel {...props} index={sparse} host={{ ...host, train: vi.fn() }} />, root);
    });
    expect(root.textContent).toContain('120 / 600 次跨日复习');
    expect(root.textContent).not.toContain('跳过');
    expect(button('开始分析')).toBeUndefined();

    // Even with >= 600 cross-day reviews, if they all fall on a single study day so no split exists, avoid showing 600 / 600.
    const sameDayCards = Array.from({ length: 620 }, (_, i) => card('same' + i, {
      fsrs: review({ lastReview: now.toISOString(), reps: 2 }),
    }));
    const sameDayLogs = sameDayCards.flatMap(c => [
      { cardId: c.id, ts: new Date(now.getTime() - 86400000).toISOString(), state: 'new' as const, elapsedDays: 0, scheduledDays: 1, rating: 3 as const },
      { cardId: c.id, ts: now.toISOString(), state: 'review' as const, elapsedDays: 1, scheduledDays: 4, rating: 3 as const },
    ]);
    const concentrated = indexHistory(sameDayCards, sameDayLogs, DEFAULT_SETTINGS, now);
    await act(() => {
      render(<TrainingPanel {...props} index={concentrated} host={{ ...host, train: vi.fn() }} />, root);
    });
    expect(root.textContent).toContain('已积累 620 次跨日复习');
    expect(root.textContent).toContain('不同学习日');
    expect(root.textContent).not.toContain('600 / 600');
  });

  it('keeps training local until an improved candidate is explicitly accepted, hides technical metrics behind a toggle, and offers rollback', async () => {
    const { props, host, updateSettings } = fixture();
    const weights = Array.from({ length: 21 }, () => .5);
    const train = vi.fn(async () => ({ baseline: .51, candidate: .52, weights }));
    const mount = (customWeights: number[] | null, previousWeights: number[] | null = null) => act(() => {
      render(<TrainingPanel {...props} settings={{ ...props.settings, customWeights, previousWeights }} index={index}
        host={{ ...host, train }} />, root);
    });
    await mount(null);
    await act(async () => { button('开始分析').click(); });
    expect(root.textContent).toContain('当前参数已足够贴合你的复习节奏');
    expect(button('应用新参数')).toBeUndefined();
    expect(root.textContent).not.toContain('对数损失');
    await act(() => { button('知道了').click(); });

    train.mockResolvedValueOnce({ baseline: .50, candidate: .47, weights });
    await act(async () => { button('开始分析').click(); });
    expect(updateSettings).not.toHaveBeenCalled();
    expect(root.textContent).toContain('新参数更贴合你的记忆节奏');
    expect(root.textContent).toContain('预测误差降低 6.0%');
    expect(root.textContent).not.toContain('21 项候选权重');
    await act(() => { button('查看技术细节').click(); });
    expect(root.textContent).toContain('对数损失：当前 0.50000 → 候选 0.47000');
    expect(root.textContent).toContain('21 项候选权重');
    await act(async () => { button('应用新参数').click(); });
    expect(updateSettings).toHaveBeenCalledWith({ customWeights: weights, previousWeights: null });

    await mount(weights, null);
    expect(root.textContent).toContain('已启用');
    await act(async () => { button('恢复默认').click(); });
    expect(updateSettings).toHaveBeenLastCalledWith({ customWeights: null, previousWeights: weights });

    await mount(null, weights);
    await act(async () => { button('恢复上次参数').click(); });
    expect(updateSettings).toHaveBeenLastCalledWith({ customWeights: weights, previousWeights: null });
  });

  it('aborts a running training worker on navigation', async () => {
    const { props, host } = fixture();
    const train = vi.fn((_request: unknown, _signal: AbortSignal) => new Promise<never>(() => {}));
    await act(() => {
      render(<TrainingPanel {...props} host={{ ...host, train }} index={index} />, root);
    });
    await act(() => button('开始分析').click());
    expect(train).toHaveBeenCalledOnce();
    const signal = train.mock.calls[0]![1];
    await act(() => render(null, root));
    expect(signal.aborted).toBe(true);
  });
});

describe('Obsidian hover tooltip hygiene', () => {
  it('names navigation and group containers via aria-labelledby instead of aria-label', async () => {
    const { props } = fixture();
    await act(() => {
      render(<HubView {...props} tab="hub" navigate={vi.fn()} start={vi.fn()} editScope={vi.fn()}
        reschedule={vi.fn()} identity={vi.fn()} />, root);
    });
    const nav = root.querySelector('nav');
    expect(nav?.hasAttribute('aria-label')).toBe(false);
    const navLabelId = nav?.getAttribute('aria-labelledby');
    expect(navLabelId).toBeTruthy();
    expect(root.querySelector(`[id="${navLabelId}"]`)?.textContent).toBe('工作台');
    expect(root.querySelector('nav[aria-label], div[aria-label], section[aria-label], aside[aria-label]')).toBeNull();
  });
});

describe('topic quick-add and direct card preview', () => {
  it('creates new cards or assigns existing cards for any review topic, with move confirmation for folder scopes', async () => {
    const { props } = fixture();
    const createCardForTopic = vi.fn();
    const addCardsToTopic = vi.fn(async () => ({ added: 1, moved: 1, skipped: 0, failed: 0 }));
    const host = { ...props.host, createCardForTopic, addCardsToTopic };
    const cards = [
      card('Alpha', { path: 'Cards/Arch/Alpha.md', tags: ['systems'] }),
      card('Beta', { path: 'Cards/Beta.md', tags: ['other'] }),
    ];
    const folderScope = scope('arch-dir', { tags: ['systems'], pathPrefixes: ['Cards/Arch'] });
    const settings = { ...props.settings, savedScopes: [folderScope] };

    await act(() => {
      render(<RecraftApp {...props} host={host} cards={cards} settings={settings} />, root);
    });

    // Quick-add menu on a tag topic creates a card seeded with that tag.
    const otherTopic = topicCard('other');
    await act(() => otherTopic.querySelector<HTMLButtonElement>('.recraft-topic-add')!.click());
    await act(() => { menuItem('新建卡片到此主题').click!(); });
    expect(createCardForTopic).toHaveBeenCalledWith({ tags: ['other'] });

    // Quick-add on a folder-based saved scope opens TopicAddCardsPanel and requires move confirmation.
    const archTopic = topicCard('arch-dir');
    await act(() => archTopic.querySelector<HTMLButtonElement>('.recraft-topic-add')!.click());
    await act(() => { menuItem('添加已有卡片到此主题').click!(); });
    expect(root.textContent).toContain('向「arch-dir」添加已有卡片');
    expect(root.textContent).toContain('Beta');
    expect(root.textContent).not.toContain('Alpha');

    const cardCheckbox = [...root.querySelectorAll<HTMLInputElement>('.recraft-topic-picker-list input[type="checkbox"]')][0]!;
    await act(() => { cardCheckbox.click(); });
    expect(root.textContent).toContain('确认同时将这 1 张卡片移动到「Cards/Arch/」');
    const submitBtn = button('加入并移动 1 张卡片');
    expect(submitBtn.disabled).toBe(true);

    const confirmBox = [...root.querySelectorAll<HTMLInputElement>('.recraft-health input[type="checkbox"]')][0]!;
    await act(() => { confirmBox.click(); });
    expect(button('加入并移动 1 张卡片').disabled).toBe(false);

    await act(async () => { button('加入并移动 1 张卡片').click(); });
    expect(addCardsToTopic).toHaveBeenCalledWith(['Cards/Beta.md'], folderScope.rule, {
      allowMove: true,
      projectValue: undefined,
    });
  });

  it('jumps directly to single-card preview when navigated with a cardPath', async () => {
    const { props } = fixture();
    const readCardMarkdown = vi.fn(async (path: string) => `# ${path}\n\n---\n\n## 解析\nanswer`);
    const host = { ...props.host, readCardMarkdown };
    const cards = [card('First', { path: 'Cards/First.md' }), card('Second', { path: 'Cards/Second.md' })];

    await act(() => {
      render(<RecraftApp {...props} host={host} cards={cards}
        navigationRequest={{ tab: 'browse', cardPath: 'Cards/Second.md' }} />, root);
    });
    await act(async () => { await Promise.resolve(); });

    expect(root.querySelector('.recraft-single-head')).toBeTruthy();
    expect(root.querySelector('.recraft-counter')?.textContent).toBe('2 / 2');
    expect(readCardMarkdown).toHaveBeenCalledWith('Cards/Second.md');

    await act(() => button('返回列表').click());
    expect(root.querySelector('.recraft-single-head')).toBeNull();
    expect(root.querySelector('.recraft-browse-head')).toBeTruthy();
  });
});
