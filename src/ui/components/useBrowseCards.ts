import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { buildReviewQueue, matchesAdHocScope, parseCardMarkdown, type AdHocScope, type CardRecord } from '../../core';
import type { WorkspaceProps } from '../host';

export const buckets = { due: '到期', short: '短期巩固', new: '新卡' };
export const sortNames = { name: '名称', created: '创建时间', modified: '修改时间', due: '到期时间' };
export type SortField = keyof typeof sortNames;

interface Filters {
  scope?: AdHocScope;
  status: string;
  folder: string;
  query: string;
  sort: SortField;
  descending: boolean;
}

const collator = new Intl.Collator('zh-CN', { numeric: true, sensitivity: 'base' });

function timestamp(card: CardRecord, field: SortField) {
  if (field === 'due') return card.fsrs ? Date.parse(card.fsrs.due) : undefined;
  return field === 'created' ? card.createdAt : card.modifiedAt;
}

export function orderCards(cards: readonly CardRecord[], sort: SortField, descending: boolean) {
  const direction = descending ? -1 : 1;
  return [...cards].sort((a, b) => {
    if (sort === 'name') {
      const delta = collator.compare(a.title, b.title);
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

export function useBrowseCards({ cards, host, settings, contentRevision }: WorkspaceProps, filters: Filters) {
  const { scope, status, folder, sort, descending } = filters;
  const query = filters.query.trim().toLowerCase();
  const pool = useMemo(() => {
    const base = status in buckets
      ? buildReviewQueue(cards, { ...settings, vacationMode: false }, new Date()).items
        .filter(item => (item.isNew ? 'new' : item.isShortTermDue ? 'short' : 'due') === status)
        .map(item => item.card)
      : cards.filter(card => !status || card.status === status);
    return base.filter(card => (!scope || matchesAdHocScope(card, scope, settings.savedScopes))
      && (!folder || (folder === '/' ? !card.path.includes('/') : card.path.startsWith(folder))));
  }, [cards, scope, status, settings, folder]);

  const questions = useRef(new Map<string, { revision: number; text: string }>());
  const [result, setResult] = useState<{ query: string; paths: Set<string> }>();
  useEffect(() => { questions.current.clear(); }, [settings.headingAliases, settings.excludedFolders]);
  useEffect(() => {
    if (!query) {
      setResult(undefined);
      return;
    }
    let cancelled = false;
    const paths = new Set<string>();
    // Index question text on demand. Only six files can be in flight per batch.
    async function search() {
      for (let i = 0; i < pool.length && !cancelled; i += 6) {
        await Promise.all(pool.slice(i, i + 6).map(async card => {
          const { path, tags, links, questionOverride, title } = card;
          if ([path, ...tags, ...links].some(value => value.toLowerCase().includes(query))) {
            paths.add(path);
            return;
          }
          const revision = host.getCardRevision(path);
          let cached = questions.current.get(path);
          if (!cached || cached.revision !== revision) {
            const source = await host.readCardMarkdown(path);
            if (cancelled || source === null) return;
            const parsed = parseCardMarkdown(source, { fallbackTitle: title, questionOverride,
              headingAliases: settings.headingAliases });
            cached = { revision, text: parsed.question.toLowerCase() };
            questions.current.set(path, cached);
          }
          if (cached.text.includes(query)) paths.add(path);
        }));
      }
      if (!cancelled) setResult({ query, paths });
    }
    const id = window.setTimeout(() => void search(), 160);
    return () => { cancelled = true; window.clearTimeout(id); };
  }, [query, pool, host, settings, contentRevision]);
  const searching = !!query && result?.query !== query;
  const list = useMemo(() => {
    if (searching) return [];
    return orderCards(query ? pool.filter(c => result?.paths.has(c.path)) : pool, sort, descending);
  }, [query, pool, result, searching, sort, descending]);
  return { list, searching };
}
