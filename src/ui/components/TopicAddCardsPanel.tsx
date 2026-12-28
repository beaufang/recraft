import { useMemo, useState } from 'preact/hooks';
import {
  buildTopicCardSeed, matchesScopeRule, normalizeFolderPrefix, planTopicCardAssignment, projectKey, projectName,
  type TopicCardAssignment,
} from '../../core';
import type { TopicAddTarget, WorkspaceProps } from '../host';
import { statuses } from './CardActions';
import { Icon } from './Icon';

function isBlockedFolder(folder: string, excludedFolders: readonly string[]): boolean {
  const segments = normalizeFolderPrefix(folder).split('/').filter(Boolean);
  if (!segments.length || segments.some(part => part === '.' || part === '..')) return true;
  const lower = segments.join('/').toLowerCase();
  return excludedFolders.some(raw => {
    const prefix = normalizeFolderPrefix(raw).toLowerCase();
    return prefix.length > 0 && (lower === prefix || lower.startsWith(prefix + '/'));
  });
}

function describeSeed(target: TopicAddTarget): string[] {
  const formatProject = target.projectValue
    ? (name: string) => projectKey(name) === projectKey(target.projectValue!) ? target.projectValue! : name
    : undefined;
  const seed = buildTopicCardSeed(target.rule, formatProject);
  const parts: string[] = [];
  if (seed.projects?.length) parts.push('项目 ' + projectName(seed.projects[0]!));
  if (seed.links?.length) parts.push('双链 ' + seed.links[0]!);
  if (seed.tags?.length) parts.push('标签 #' + seed.tags[0]!);
  for (const [key, value] of Object.entries(seed.properties ?? {})) parts.push(`属性 ${key}=${value}`);
  if (seed.folder) parts.push(`目录 ${seed.folder}/`);
  return parts;
}

export function TopicAddCardsPanel({ cards, host, settings, target, close }: WorkspaceProps & {
  target: TopicAddTarget;
  close: () => void;
}) {
  const [query, setQuery] = useState('');
  const [selected, setSelected] = useState<readonly string[]>([]);
  const [confirmMove, setConfirmMove] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const formatProject = useMemo(() => (
    target.projectValue
      ? (name: string) => projectKey(name) === projectKey(target.projectValue!) ? target.projectValue! : name
      : undefined
  ), [target.projectValue]);

  const candidates = useMemo(() => cards
    .filter(card => !matchesScopeRule(card, target.rule))
    .sort((a, b) => Number(a.status !== 'active') - Number(b.status !== 'active')
      || a.title.localeCompare(b.title) || a.path.localeCompare(b.path)), [cards, target.rule]);

  const plans = useMemo(() => {
    const map = new Map<string, TopicCardAssignment>();
    for (const card of candidates) map.set(card.path, planTopicCardAssignment(card, target.rule, formatProject));
    return map;
  }, [candidates, target.rule, formatProject]);

  const visible = useMemo(() => {
    const needle = query.trim().toLowerCase();
    if (!needle) return candidates;
    return candidates.filter(card =>
      card.title.toLowerCase().includes(needle)
      || card.path.toLowerCase().includes(needle)
      || card.tags.some(tag => tag.toLowerCase().includes(needle))
      || (card.projects ?? []).some(project => project.toLowerCase().includes(needle)));
  }, [candidates, query]);

  const candidatePaths = useMemo(() => new Set(candidates.map(card => card.path)), [candidates]);
  const chosen = selected.filter(path => candidatePaths.has(path));
  const visibleSelected = visible.length > 0 && visible.every(card => chosen.includes(card.path));
  const targetFolder = target.rule.pathPrefixes?.map(normalizeFolderPrefix).find(Boolean) ?? '';
  const folderBlocked = !!targetFolder && isBlockedFolder(targetFolder, settings.excludedFolders);
  const selectedMoving = chosen.filter(path => Boolean(plans.get(path)?.targetFolder));
  const seedParts = useMemo(() => describeSeed(target), [target]);

  function toggle(path: string) {
    setError('');
    setSelected(previous => {
      const kept = previous.filter(item => candidatePaths.has(item));
      return kept.includes(path) ? kept.filter(item => item !== path) : [...kept, path];
    });
  }

  function toggleVisible() {
    setError('');
    if (visibleSelected) {
      const visibleSet = new Set(visible.map(card => card.path));
      setSelected(previous => previous.filter(item => !visibleSet.has(item)));
    } else {
      setSelected(previous => {
        const next = new Set(previous.filter(item => candidatePaths.has(item)));
        for (const card of visible) next.add(card.path);
        return [...next];
      });
    }
  }

  function createNew() {
    if (target.scope.kind === 'project' && target.projectValue) {
      host.createCard(target.projectValue);
    } else {
      host.createCardForTopic?.(buildTopicCardSeed(target.rule, formatProject));
    }
  }

  async function submit() {
    if (!chosen.length || busy || !host.addCardsToTopic) return;
    if (selectedMoving.length > 0 && (folderBlocked || !confirmMove)) return;
    setBusy(true);
    setError('');
    try {
      const result = await host.addCardsToTopic(chosen, target.rule, {
        allowMove: selectedMoving.length > 0 && confirmMove,
        projectValue: target.projectValue,
      });
      setSelected([]);
      setConfirmMove(false);
      if (result.added > 0 && result.failed === 0) close();
      else if (result.failed > 0) setError(`已加入 ${result.added} 张，另有 ${result.failed} 张未能写入，请检查笔记状态。`);
    } finally {
      setBusy(false);
    }
  }

  const submitDisabled = busy || !chosen.length || !host.addCardsToTopic
    || (selectedMoving.length > 0 && (folderBlocked || !confirmMove));

  return <section class="recraft-column recraft-panel recraft-topic-picker">
    <div class="recraft-subhead">
      <button type="button" class="recraft-back" disabled={busy} onClick={close}>
        <Icon name="arrow-left" />返回
      </button>
    </div>
    <h2>向「{target.label}」添加已有卡片</h2>
    {seedParts.length > 0 && <p>将为选中的卡片补齐归属条件：{seedParts.join(' · ')}。</p>}
    {targetFolder && folderBlocked && <div role="alert">
      目标目录「{targetFolder}/」位于排除目录或路径无效，无法将其他目录的卡片移入。
    </div>}
    {targetFolder && !folderBlocked && (selectedMoving.length > 0 ? <div class="recraft-health">
      <p>提示：已选中的 {selectedMoving.length} 张卡片不在目录「{targetFolder}/」中，确认加入时会将这些文件移动到「{targetFolder}/」（Obsidian 会自动更新双链）。</p>
      <label class="recraft-row recraft-pick-label">
        <input type="checkbox" checked={confirmMove} disabled={busy}
          onChange={event => setConfirmMove(event.currentTarget.checked)} />
        <span>确认同时将这 {selectedMoving.length} 张卡片移动到「{targetFolder}/」</span>
      </label>
    </div> : <p class="recraft-note">
      提示：此主题要求卡片位于「{targetFolder}/」目录；若选择其他目录的卡片，加入前会提示你确认移动文件。
    </p>)}
    {candidates.length > 0 ? <>
      <div class="recraft-row recraft-between recraft-topic-picker-bar">
        <label class="recraft-search recraft-topic-picker-search">
          <Icon name="search" />
          <input type="search" aria-label="搜索已有卡片" placeholder="搜索卡片标题、路径或标签"
            value={query} onInput={event => setQuery(event.currentTarget.value)} />
        </label>
        <label class="recraft-row recraft-pick-label recraft-topic-picker-all">
          <input type="checkbox" checked={visibleSelected} disabled={busy || !visible.length} onChange={toggleVisible} />
          <span>全选当前 {visible.length} 张</span>
        </label>
      </div>
      {visible.length > 0 ? <div class="recraft-topic-picker-list">
        {visible.map(card => {
          const plan = plans.get(card.path);
          return <div key={card.path} class="recraft-row recraft-between recraft-pick">
            <label class="recraft-row recraft-pick-label">
              <input type="checkbox" checked={chosen.includes(card.path)} disabled={busy}
                onChange={() => toggle(card.path)} />
              <span class="recraft-topic-picker-main">
                <strong>{card.title}</strong>
                <span class="recraft-muted">{card.path}</span>
              </span>
            </label>
            <span class="recraft-row recraft-pick-meta">
              {plan?.targetFolder && <span class="recraft-pill is-warn">移至 {plan.targetFolder}/</span>}
              <span class="recraft-pill is-neutral">{statuses[card.status]}</span>
            </span>
          </div>;
        })}
      </div> : <p class="recraft-muted">没有匹配「{query.trim()}」的候选卡片。</p>}
    </> : <p class="recraft-muted">所有已有卡片都已属于这个主题，可以直接新建一张卡片。</p>}
    {error && <div role="alert">{error}</div>}
    <div class="recraft-row recraft-actions">
      {candidates.length > 0 && <button class="mod-cta" disabled={submitDisabled} onClick={() => void submit()}>
        {busy ? '正在添加…' : chosen.length
          ? (selectedMoving.length ? `加入并移动 ${chosen.length} 张卡片` : `加入选中的 ${chosen.length} 张卡片`)
          : '加入此主题'}
      </button>}
      <button type="button" class="recraft-outline" disabled={busy} onClick={createNew}>
        <Icon name="plus" />新建卡片到此主题
      </button>
      <button type="button" disabled={busy} onClick={close}>返回</button>
    </div>
  </section>;
}
