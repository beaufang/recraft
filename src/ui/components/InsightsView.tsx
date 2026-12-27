import { useEffect, useMemo, useState } from 'preact/hooks';
import {
  dayDate, indexHistory, insights, MIN_RECALL_SAMPLE, type CardRecord, type HistoryRow,
  type InsightReport, type Period, type ReviewHistory,
} from '../../core';
import type { WorkspaceProps } from '../host';
import { CardAnswer } from './CardGallery';
import { statuses } from './CardActions';
import { markdownProps, RewriteForm, useCardContent, useParsedCards } from './CardContent';
import { dateLabel, duration, InsightChart, percent } from './InsightChart';
import { Icon } from './Icon';
import { MarkdownBlock } from './MarkdownBlock';
import { TrainingPanel } from './TrainingPanel';

const pages = ['趋势', '主题', '日历', '历史'] as const;
type Page = typeof pages[number];
type ReportProps = { report: InsightReport; workspace: WorkspaceProps };
const grades = ['', '忘了', '模糊', '记得', '轻松'];
const stages = { new: '初学', learning: '学习', review: '复习', relearning: '重学' };

function DifficultCard({ workspace, item }: { workspace: WorkspaceProps; item: InsightReport['difficult'][number] }) {
  const { card } = item;
  const parsed = useCardContent(workspace, card);
  const [open, setOpen] = useState(false);
  const [writing, setWriting] = useState(false);
  const [busy, setBusy] = useState(false);
  function markForRewrite(note: string) {
    if (busy || card.status !== 'active') return;
    setBusy(true);
    void workspace.host.updateCardStatus(card.path, 'rewrite', note || undefined, {
      id: card.id, status: card.status, note: card.note ?? '',
    }).then(saved => { if (saved) setWriting(false); }).finally(() => setBusy(false));
  }
  return <div class="rc-case">
    <button onClick={() => setOpen(!open)} aria-expanded={open}>
      {parsed ? <MarkdownBlock {...markdownProps(workspace, card.path)} markdown={parsed.question} />
        : <span>{card.title}</span>}<Icon name={open ? 'chevron-up' : 'chevron-down'} />
    </button>
    <small>{statuses[card.status]} · {item.attempts} 次长期复习中忘了 {item.missed} 次</small>
    {open && <section>
      {parsed ? <CardAnswer parsed={parsed} path={card.path} host={workspace.host} app={workspace.app} />
        : <p>暂时无法读取卡片。</p>}
      {writing && card.status === 'active'
        ? <RewriteForm busy={busy} save={markForRewrite} cancel={() => setWriting(false)} />
        : <div class="recraft-row rc-case-edit">
          <button class="recraft-outline" onClick={() => void workspace.host.openCardForEdit(card.path)}>
            <Icon name="square-pen" />编辑原卡
          </button>
          {card.status === 'active' && <button onClick={() => setWriting(true)}>标待改</button>}
        </div>}
    </section>}
  </div>;
}

function Difficult({ report, workspace }: ReportProps) {
  const [limit, setLimit] = useState(3);
  return <section>
    <h2>反复遗忘的卡片</h2>
    {!report.difficult.length && <p>本期没有在长期复习中忘记两次以上的卡片。</p>}
    {report.difficult.slice(0, limit).map(item => <DifficultCard key={item.card.id} item={item} workspace={workspace} />)}
    {limit < report.difficult.length && <button onClick={() => setLimit(limit + 10)}>查看更多</button>}
  </section>;
}

function Week({ report, day, choose }: { report: InsightReport; day?: number; choose: (i: number) => void }) {
  const counts = report.week.map(cards => cards.length);
  const peak = Math.max(...counts);
  const total = counts.reduce((a, b) => a + b, 0);
  const { timed, duration: ms } = report.stats;
  return <>
    <p>预计到期 <strong>{total} 张</strong>{total > 0 && timed >= 20 && ' · 约 ' + duration(ms * total / timed)}</p>
    <div class="rc-week">
      {counts.map((n, i) => <button key={i} onClick={() => choose(i)} aria-pressed={i === day}
        aria-label={dateLabel(report.today + i) + ' 到期 ' + n + ' 张'}>
        {day !== undefined && <small>{dateLabel(report.today + i)}</small>}
        <strong>{n}</strong>
        <svg viewBox="0 0 24 90" preserveAspectRatio="none" aria-hidden="true">
          <rect x="1" y="2" width="22" height="88" rx="4" class="rc-bar-track" />
          {n > 0 ? <rect x="1" y={90 - Math.max(6, 88 * n / (peak || 1))} width="22"
            height={Math.max(6, 88 * n / (peak || 1))} rx="4"
            class={day === i || day === undefined && n === peak ? 'rc-high' : ''} />
            : <rect x="3" y="86" width="18" height="3" rx="1.5" class="rc-bar-zero" />}
        </svg>
        <small>{i === 0 ? '今天' : '周' + '日一二三四五六'[dayDate(report.today + i).getDay()]}</small>
      </button>)}
    </div>
  </>;
}

function formatTopicLabel(name: string): { icon: string; label: string } {
  if (name.startsWith('[[') && name.endsWith(']]')) return { icon: 'link-2', label: name.slice(2, -2) };
  if (name.startsWith('#')) return { icon: 'hash', label: name.slice(1) };
  return { icon: 'bookmark', label: name };
}

function Topics({ report, workspace, selected, select, focus }: ReportProps & {
  selected: string; select: (key: string) => void; focus: () => void;
}) {
  const [limit, setLimit] = useState(8);
  const [query, setQuery] = useState('');
  const filtered = report.comparison.filter(t => t.name.toLowerCase().includes(query.trim().toLowerCase()));
  const active = report.comparison.find(t => t.key === selected);
  if (!active) return <p class="rc-quiet">为卡片添加标签、双链或保存复习范围后，即可按主题比较。</p>;
  const activeInfo = formatTopicLabel(active.name);
  return <>
    {report.comparison.length > 8 && <label class="recraft-search">
      <Icon name="search" />
      <input type="search" placeholder="搜索主题" aria-label="搜索主题"
        value={query} onInput={e => { setQuery(e.currentTarget.value); setLimit(8); }} />
    </label>}
    <div class="rc-matrix">
      <div><span>主题</span><span>记录用时</span><span>长期保持率</span></div>
      {filtered.slice(0, limit).map(t => {
        const info = formatTopicLabel(t.name);
        return <button key={t.key} aria-pressed={selected === t.key} title={t.name} onClick={() => select(t.key)}>
          <span class="rc-topic-cell"><Icon name={info.icon} /><strong>{info.label}</strong></span>
          <span>{t.timed ? duration(t.duration) : '—'}</span>
          <span>{t.reviews >= MIN_RECALL_SAMPLE ? <>
            <progress max="1" value={t.retention!} />{percent(t.retention!)}</> : '样本少'}</span>
        </button>;
      })}
      {!filtered.length && <p>未找到主题。</p>}
    </div>
    {filtered.length > limit && <button class="rc-more-btn" onClick={() => setLimit(limit + 25)}>显示更多主题</button>}
    <section class="rc-panel">
      <div class="recraft-row recraft-between"><h2>{activeInfo.label}</h2><button onClick={focus}>查看趋势<Icon name="arrow-right" /></button></div>
      <p>长期复习 {active.reviews} 次，成功回忆 {active.recalled} 次。多主题卡片会分别计入。</p>
      <div class="rc-split">
        <section><h2>当前记忆稳定度</h2>
          {report.stability.reduce((a, b) => a + b, 0) > 0 ? <>
            <p>长期复习中的 {report.stability.reduce((a, b) => a + b, 0)} 张卡片</p>
            {report.stability.map((n, i) => <div class="rc-dist" key={i}>
              <span>{['不足 3 天', '3 至不足 7 天', '7 至不足 30 天', '30 天及以上'][i]}</span>
              <progress max={Math.max(1, ...report.stability)} value={n} />{n} 张
            </div>)}
          </> : <p>当前无处于长期复习状态的卡片（历史记录可能来自已毕业或暂缓卡片）。</p>}
        </section>
        <Difficult key={selected} report={report} workspace={workspace} />
      </div>
    </section>
  </>;
}

function historyHeadline(question: string): string {
  return question.split('\n').find(line => line.trim())?.replace(/[*`#>]/g, '').trim() ?? '';
}

function History({ rows, workspace }: { rows: readonly HistoryRow[]; workspace: WorkspaceProps }) {
  const [filter, setFilter] = useState(0);
  const [limit, setLimit] = useState(30);
  const [query, setQuery] = useState('');
  const data = rows.filter(({ entry, card }) => (!filter || entry.rating === filter) &&
    card.path.toLowerCase().includes(query.toLowerCase().trim())).reverse();
  const visibleRows = data.slice(0, limit);
  const visibleCards = useMemo(() => {
    const unique = new Map<string, CardRecord>();
    for (const row of visibleRows) unique.set(row.card.path, row.card);
    return [...unique.values()];
  }, [visibleRows]);
  const parsedOf = useParsedCards(workspace, visibleCards);
  return <section>
    <div class="recraft-row">
      <label class="recraft-search">
        <Icon name="search" />
        <input aria-label="按文件名查找记录" type="search" placeholder="搜索文件名" value={query}
          onInput={e => { setQuery(e.currentTarget.value); setLimit(30); }} />
      </label>
      <div class="recraft-select">
        <select aria-label="筛选评分" value={filter} onChange={e => { setFilter(Number(e.currentTarget.value)); setLimit(30); }}>
          {grades.map((s, i) => <option key={i} value={i}>{s || '全部评分'}</option>)}
        </select>
        <Icon name="chevron-down" />
      </div>
      <small>共 {data.length} 条</small>
    </div>
    {!data.length && <p class="rc-quiet">没有符合条件的评分记录。</p>}
    {visibleRows.map(({ card, entry }) => {
      const parsed = parsedOf(card.path);
      const q = parsed && !parsed.questionFromTitle ? historyHeadline(parsed.question) : '';
      return <button class="rc-record" key={entry.ts + card.id}
        onClick={() => void workspace.host.openOriginal(card.path)}>
        <span>{q || card.title}<small>{q && q !== card.title ? card.title + ' · ' : ''}{new Date(entry.ts).toLocaleString()} · {stages[entry.state]}</small></span>
        <span><span class={'rc-grade-tag is-g' + entry.rating}>{grades[entry.rating]}</span>
          <small>{entry.durationMs === undefined ? '未计时' : duration(entry.durationMs)}</small></span>
        <Icon name="file-text" />
      </button>;
    })}
    {data.length > limit && <button class="rc-more-btn" onClick={() => setLimit(limit + 30)}>加载更多记录</button>}
  </section>;
}

function DueList({ cards, workspace }: { cards: CardRecord[]; workspace: WorkspaceProps }) {
  const [limit, setLimit] = useState(8);
  return <div class="rc-due-list">
    {cards.slice(0, limit).map(card => <button class="recraft-outline" key={card.id}
      onClick={() => void workspace.host.openOriginal(card.path)}>{card.title}<Icon name="arrow-up-right" /></button>)}
    {cards.length > limit && <button onClick={() => setLimit(limit + 20)}>更多到期卡</button>}
  </div>;
}

function Calendar({ report, workspace, day, choose, view }: ReportProps & {
  day: number; choose: (i: number) => void; view: (day: number) => void;
}) {
  const { dates, week, today, stats } = report;
  const max = Math.max(1, ...dates.map(d => d.rows.length));
  const offset = (dayDate(dates[0]!.day).getDay() + 6) % 7;
  const selected = week[day]!;
  return <>
    <section class="rc-panel">
      <h2>未来 7 天</h2>
      <Week report={report} day={day} choose={choose} />
      <p>按当前排期计算，今天含积压。未计入新卡、暂缓卡片和后续重学。</p>
      <div class="recraft-note">
        {dateLabel(today + day)} · 到期 {selected.length} 张
        {selected.length > 0 && stats.timed >= 20 && ' · 约 ' + duration(selected.length * stats.duration / stats.timed)}
        <DueList key={day} cards={selected} workspace={workspace} />
      </div>
    </section>
    <section>
      <div class="recraft-row recraft-between">
        <h2>复习足迹</h2>
        <span class="rc-legend" aria-hidden="true">少 <i /><i class="rc-heat-1" /><i class="rc-heat-2" /><i class="rc-heat-3" /><i class="rc-heat-4" /> 多</span>
      </div>
      <p>{dateLabel(dates[0]!.day)} – {dateLabel(today)} · 共复习 {stats.days} 天。选择日期查看评分明细。</p>
      <div class="rc-calendar">
        {Array.from('一二三四五六日', d => <span key={d}>周{d}</span>)}
        {Array.from({ length: offset }, (_, i) => <span key={i} />)}
        {dates.map(({ day, rows }) => {
          const date = dayDate(day);
          const label = dateLabel(day) + ' · ' + rows.length + ' 次评分';
          return <button key={day} aria-label={label} title={label} onClick={() => view(day)}
            class={'rc-heat-' + Math.ceil(4 * rows.length / max) + (day === today ? ' is-today' : '')}>{date.getDate() === 1
              ? date.getMonth() + 1 + '月' : date.getDate()}</button>;
        })}
      </div>
    </section>
  </>;
}

export function InsightsView(workspace: WorkspaceProps) {
  const { cards, host, settings } = workspace;
  const [load, reload] = useState(0);
  const [source, setSource] = useState<{ history: ReviewHistory; now: Date } | null>();
  const [period, setPeriod] = useState<Period>(30);
  const [page, setPage] = useState<Page>('趋势');
  const [topic, setTopic] = useState('');
  const [chosen, setChosen] = useState('');
  const [day, setDay] = useState(0);
  const [detail, setDetail] = useState<number>();
  const [fullHistory, setFullHistory] = useState(false);
  const exclusions = JSON.stringify(settings.excludedFolders);
  useEffect(() => {
    let live = true;
    setSource(undefined);
    void host.readHistory().then(history => {
      if (live) setSource({ history, now: new Date() });
    }, () => { if (live) setSource(null); });
    return () => { live = false; };
  }, [load, host, exclusions]);
  const index = useMemo(() => source && indexHistory(cards, source.history.entries, settings, source.now),
    [cards, source, settings]);
  const selected = index?.topics.has(topic) ? topic : '';
  const all = useMemo(() => index && insights(index, period, ''), [index, period]);
  const compare = index?.topics.has(chosen) ? chosen : selected || all?.comparison[0]?.key || '';
  const key = page === '主题' ? compare : selected;
  const report = useMemo(() => index && key ? insights(index, period, key) : all, [all, index, period, key]);
  function navigate(next: Page) {
    setDetail(undefined);
    setFullHistory(false);
    setPage(next);
    if (next === '主题') setChosen(selected);
  }
  const refresh = () => reload(v => v + 1);
  if (!source || !report || !index) return <div role="status" class="rc-quiet">{source === null
    ? <>暂时无法读取复习记录。<button onClick={refresh}>重试</button></> : '正在整理复习记录…'}</div>;
  const { history } = source;
  const showAll = page === '历史' && fullHistory && detail === undefined;
  const warnings = history.failed + history.legacy + history.invalid + history.conflicts + index.unmatched + index.future;
  const fromDay = detail === undefined ? undefined : report.dates.find(d => d.day === detail);
  return <section class="rc-insights recraft-column">
    <div class="recraft-row recraft-between rc-insights-bar">
      <div class="rc-pages">{pages.map(p => <button key={p} aria-pressed={page === p} onClick={() => navigate(p)}>{p}</button>)}</div>
      <div class="recraft-row">
        {page !== '主题' && <div class="recraft-select">
          <select value={selected} aria-label="洞察主题" onChange={event => setTopic(event.currentTarget.value)}>
            <option value="">全部主题</option>
            {report.comparison.map(t => <option key={t.key} value={t.key}>{formatTopicLabel(t.name).label}</option>)}
          </select>
          <Icon name="chevron-down" />
        </div>}
        <div class="rc-segments">{([7, 30, 90] as const).map(d =>
          <button key={d} aria-pressed={!showAll && period === d} onClick={() => {
            setPeriod(d); setDetail(undefined); setFullHistory(false);
          }}>{d} 天</button>)}
          {page === '历史' && <button aria-pressed={showAll} onClick={() => {
            setFullHistory(true); setDetail(undefined);
          }}>全部</button>}
        </div>
        <button aria-label="刷新复习记录" title="刷新复习记录" onClick={refresh}><Icon name="refresh-cw" /></button>
      </div>
    </div>
    {settings.vacationMode && <p class="recraft-note">假期中，未来排期已暂停。历史记录仍可查看。</p>}
    {page === '趋势' && <>
      <InsightChart key={period + key} report={report} />
      <div class="rc-split">
        <Difficult report={report} workspace={workspace} />
        <section>
          <div class="recraft-row recraft-between"><h2>未来 7 天</h2>
            <button onClick={() => navigate('日历')}>看日历<Icon name="arrow-right" /></button>
          </div>
          <Week report={report} choose={i => { setDay(i); navigate('日历'); }} />
        </section>
      </div>
    </>}
    {page === '主题' && <Topics report={report} workspace={workspace} selected={compare} select={setChosen}
      focus={() => { setTopic(compare); navigate('趋势'); }} />}
    {page === '日历' && <Calendar report={report} workspace={workspace} day={day} choose={setDay}
      view={d => { setPage('历史'); setDetail(d); }} />}
    {page === '历史' && <>
      {fromDay && <div class="recraft-row"><strong>{dateLabel(fromDay.day)}</strong>
        <button onClick={() => navigate('日历')}>返回日历</button>
        <button onClick={() => setDetail(undefined)}>查看本期全部</button></div>}
      <History rows={showAll ? index.rows.filter(r => !selected || index.topics.get(selected)?.ids.has(r.card.id))
        : fromDay?.rows ?? report.current} workspace={workspace} />
    </>}
    <details class="rc-detail">
      <summary>统计口径与数据质量 <span>{warnings ? '有记录未计入' : history.files + ' 个日志文件'}</span></summary>
      <p>本地 {settings.dayRolloverHour} 点换日。仅统计当前能按唯一身份匹配的卡片，按当前主题归类。保持率只看长期复习，除「忘了」外均计为成功，与前一等长时段比较。</p>
      <p>用时排除无计时和超过 10 分钟的评分。满 20 条有效计时后，按平均用时估算未来负担。</p>
      {history.legacy > 0 && <p>旧版记录没有卡片 ID，无法确认与当前同名笔记的关系，已保留原文件并跳过统计。</p>}
      <p>合计 {index.rows.length} 条有效评分 · 重复 {history.duplicates} · 旧版无身份 {history.legacy} · 格式错误 {history.invalid} · 冲突 {history.conflicts}
        {' '}· 无法匹配 {index.unmatched} · 未来时间 {index.future} · 未读文件 {history.failed}</p>
    </details>
    <TrainingPanel key={load} index={index} host={host} settings={settings} incomplete={history.failed > 0} />
  </section>;
}
