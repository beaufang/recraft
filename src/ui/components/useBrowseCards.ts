import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { buildReviewQueue, matchesAdHocScope, parseCardMarkdown, type AdHocScope, type CardRecord } from '../../core';
import type { WorkspaceProps } from '../host';

export const buckets = { due: '到期', short: '短期巩固', new: '新卡' };
export const sortNames = { name: '问题', status: '状态', created: '创建时间', modified: '修改时间', due: '到期时间' };
export type SortField = keyof typeof sortNames;

interface Filters {
  scope?: AdHocScope;
  status: string;
  folder: string;
  query: string;
  onlyHigh: boolean;
  fullText: boolean;
  sort: SortField;
  descending: boolean;
}

const collator = new Intl.Collator('zh-CN', { numeric: true, sensitivity: 'base' });

function timestamp(card: CardRecord, field: SortField) {
  if (field === 'due') return card.fsrs ? Date.parse(card.fsrs.due) : undefined;
  return field === 'created' ? card.createdAt : card.modifiedAt;
}

export function orderCards(cards: readonly CardRecord[], sort: SortField, descending: boolean, questions?: ReadonlyMap<string, string>) {
  const direction = descending ? -1 : 1;
  return [...cards].sort((a, b) => {
    if (sort === 'name' || sort === 'status') {
      const label = (item: CardRecord) => sort === 'status' ? item.status : questions?.get(item.path) || item.title;
      const delta = collator.compare(label(a), label(b));
      if (delta) return direction * delta;
    } else {
      const left = timestamp(a, sort);
      const right = timestamp(b, sort);
      // Unscheduled cards stay at the end in both directions.
      if (left == null || right == null) return Number(left == null) - Number(right == null)
        || collator.compare(a.path, b.path);
      if (left !== right) return direction * (left - right);
    }
    return collator.compare(a.path, b.path);
  });
}

export function useBrowseCards({ cards, host, settings, contentRevision }: WorkspaceProps, filters: Filters,
  previous: ReadonlySet<string> | undefined, now: Date) {
  const { scope, status, folder, onlyHigh, sort, descending } = filters;
  const query = filters.query.trim().toLowerCase();
  const queueTime = status in buckets ? now : undefined;
  const pool = useMemo(() => {
    const base = queueTime
      ? buildReviewQueue(cards, { ...settings, vacationMode: false }, queueTime, { scope }).items
        .filter(item => (item.isNew ? 'new' : item.isShortTermDue ? 'short' : 'due') === status)
        .map(item => item.card)
      : cards.filter(card => !status || card.status === status);
    return base.filter(card => (!onlyHigh || card.priority === 'high')
      && (!scope || matchesAdHocScope(card, scope, settings.savedScopes))
      && (!folder || (folder === '/' ? !card.path.includes('/') : card.path.startsWith(folder))));
  }, [cards, scope, status, settings, folder, onlyHigh, queueTime]);

  const cache = useRef(new Map<string, { revision: number; question: string; body: string }>());
  const { fullText } = filters;
  const request = useMemo(() => query || sort === 'name' ? { query, pool, fullText, contentRevision, sort } : null,
    [query, pool, fullText, contentRevision, sort]);
  const [result, setResult] = useState<{ request: typeof request; paths: Set<string>; titles: Map<string, string> }>();
  useEffect(() => { cache.current.clear(); }, [settings.headingAliases, settings.excludedFolders]);
  useEffect(() => {
    if (!request) {
      setResult(undefined);
      return;
    }
    let cancelled = false;
    const paths = new Set<string>();
    const titles = new Map<string, string>();
    async function search() {
      for (let i = 0; i < pool.length && !cancelled; i += 6) {
        await Promise.all(pool.slice(i, i + 6).map(async card => {
          const { path, tags, links, questionOverride, title } = card;
          const match = !query || [path, ...tags, ...links, ...(card.projects ?? [])]
            .some(value => value.toLowerCase().includes(query));
          if (match) paths.add(path);
          if (match && sort !== 'name') return;
          const revision = host.getCardRevision(path);
          let cached = cache.current.get(path);
          if (!cached || cached.revision !== revision) {
            const source = await host.readCardMarkdown(path);
            if (cancelled || source === null) return;
            const parsed = parseCardMarkdown(source, { fallbackTitle: title, questionOverride,
              headingAliases: settings.headingAliases });
            cached = { revision, question: parsed.question.toLowerCase(),
              body: [parsed.hint, ...parsed.keyPoints, ...parsed.sections.map(s => s.content)].join('\n').toLowerCase() };
            cache.current.set(path, cached);
          }
          titles.set(path, cached.question);
          if (cached.question.includes(query) || (fullText && cached.body.includes(query))) paths.add(path);
        }));
      }
      if (!cancelled) setResult({ request, paths, titles });
    }
    const id = window.setTimeout(() => void search(), query ? 160 : 0);
    return () => { cancelled = true; window.clearTimeout(id); };
  }, [request, host, settings]);
  const searching = !!request && result?.request !== request;
  const matches = result?.paths ?? previous;
  const list = useMemo(() => orderCards(query && matches ? pool.filter(c => matches.has(c.path)) : pool,
    sort, descending, result?.titles), [query, pool, matches, result, sort, descending]);
  return { list, searching };
}
