import { useState } from 'preact/hooks';
import { hasFilters, type SavedScope } from '../../core';
import { createScopeId, parseScopeFields, priorities } from '../scopes';
import { Icon } from './Icon';

export function SavedScopeEditor({ scope, save, close }: {
  scope?: SavedScope; save: (scope: SavedScope) => Promise<void>; close: () => void;
}) {
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const rule = scope?.rule;
  const [filtered, setFiltered] = useState(hasFilters(rule ?? {}));
  const [retention, setRetention] = useState(filtered ? String(scope?.desiredRetention ?? '') : '');
  function submit(form: HTMLFormElement) {
    const data = new FormData(form);
    const field = (name: string) => {
      const value = data.get(name);
      return typeof value === 'string' ? value.trim() : '';
    };
    const name = field('name');
    if (!name) return setError('请填写范围名称。');
    const retentionRaw = field('retention');
    let desiredRetention: number | undefined;
    if (retentionRaw) {
      const parsedRetention = Number(retentionRaw);
      if (!Number.isFinite(parsedRetention) || parsedRetention < 0.7 || parsedRetention > 0.97) {
        return setError('目标保持率需在 0.70 到 0.97 之间。');
      }
      desiredRetention = parsedRetention;
    }
    const priority = field('priority');
    try {
      const result: SavedScope = {
        id: scope?.id ?? createScopeId(), name,
        rule: parseScopeFields(field('links'), field('tags'), field('paths'), field('properties'), field('projects')),
        priority: priority === 'high' || priority === 'low' ? priority : 'normal',
        desiredRetention,
        paused: data.has('paused'),
      };
      setError('');
      setBusy(true);
      void save(result).finally(() => setBusy(false));
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    }
  }
  return <form class="recraft-column recraft-panel recraft-scope" onInput={event => {
    const data = new FormData(event.currentTarget);
    const active = ['projects', 'links', 'tags', 'paths', 'properties'].some(key => {
      const value = data.get(key);
      return typeof value === 'string' && /[^\s,，]/.test(value);
    });
    setFiltered(active);
    if (!active) setRetention('');
  }} onSubmit={event => {
    event.preventDefault();
    submit(event.currentTarget);
  }}>
    <div class="recraft-subhead">
      <button type="button" class="recraft-back" onClick={close}><Icon name="arrow-left" />返回</button>
    </div>
    <h2>{scope ? '编辑范围' : '新建范围'}</h2>
    <label>名称<input autoFocus name="name" placeholder="例如：系统设计面试" required defaultValue={scope?.name} /></label>
    <div class="recraft-muted">同类条件用逗号分隔，匹配任一项即可。不同类条件需同时满足。留空则包含全部卡片。</div>
    <label>项目<input name="projects" placeholder="项目名或 [[项目笔记]]" defaultValue={rule?.projects?.join(', ')} /></label>
    <div class="recraft-pair">
      <label>双链<input name="links" placeholder="[[项目 A]], [[项目 B]]" defaultValue={rule?.links?.join(', ')} /></label>
      <label>标签<input name="tags" placeholder="#架构, #设计" defaultValue={rule?.tags?.join(', ')} /></label>
    </div>
    <label>路径前缀<input name="paths" placeholder="Cards/" defaultValue={rule?.pathPrefixes?.join(', ')} /></label>
    <label>属性（每行一条，全部匹配）<textarea name="properties" placeholder="type=concept"
      defaultValue={Object.entries(rule?.properties ?? {}).map(pair => pair.join('=')).join('\n')} /></label>
    <label>项目<input name="projects" placeholder="项目名或 [[项目笔记]]" defaultValue={rule?.projects?.join(', ')} /></label>
    <div class="recraft-pair">
      <label>优先级
        <div class="recraft-select">
          <select name="priority">
            {Object.entries(priorities).map(([key, label]) => <option selected={key === (scope?.priority ?? 'normal')} key={key} value={key}>{label}</option>)}
          </select>
          <Icon name="chevron-down" />
        </div>
      </label>
      <label>目标保持率（可选，0.70–0.97）<input name="retention" type="number" min="0.7" max="0.97"
        step="any" value={retention} disabled={!filtered} placeholder={filtered ? '0.90' : '先填写上方条件'}
        onInput={event => setRetention(event.currentTarget.value)} /></label>
    </div>
    {!filtered && <div class="recraft-muted">至少填写一项筛选条件才能单独设置保持率，留空时沿用全局设置。</div>}
    <label class="recraft-row"><input type="checkbox" name="paused" defaultChecked={scope?.paused} />暂停范围</label>
    {error && <div role="alert">{error}</div>}
    <div class="recraft-row">
      <button class="mod-cta" disabled={busy}>保存范围</button>
      <button type="button" onClick={close}>取消</button>
    </div>
  </form>;
}
