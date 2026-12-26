import { useState } from 'preact/hooks';
import type { WorkspaceProps } from '../host';
import { statuses } from './CardGallery';
import { Icon } from './Icon';

/**
 * The page behind the hub's one-line reminders. Notes that lack an identity are chosen here, one or many,
 * and registered together; a card that shares an identity can be looked at and split off.
 */
export function IdentityPanel({ host, close }: WorkspaceProps & { close: () => void }) {
  const unregistered = host.getUnregisteredCards();
  const conflicts = host.getIdConflicts();
  const [selected, setSelected] = useState<readonly string[]>([]);
  const [busy, setBusy] = useState(false);
  // Only notes still listed can be chosen, so a note fixed elsewhere drops out of the selection by itself.
  const chosen = selected.filter(path => unregistered.some(note => note.path === path));
  const all = unregistered.length > 0 && chosen.length === unregistered.length;
  const conflicted = conflicts.reduce((sum, group) => sum + group.cards.length, 0);
  function toggle(path: string) {
    // Works from the previous selection, not from this render's, so quick clicks in a row all count.
    setSelected(previous => {
      const kept = previous.filter(item => unregistered.some(note => note.path === item));
      return kept.includes(path) ? kept.filter(item => item !== path) : [...kept, path];
    });
  }
  async function register() {
    setBusy(true);
    try {
      await host.registerCards(chosen);
      setSelected([]);
      // Everything listed was registered: there is nothing left to do here.
      if (all && !conflicts.length) close();
    } finally {
      setBusy(false);
    }
  }
  async function split(path: string) {
    setBusy(true);
    try {
      await host.renewCardId(path);
    } finally {
      setBusy(false);
    }
  }
  return <section class="recraft-column recraft-panel">
    <div class="recraft-subhead">
      <button type="button" class="recraft-back" disabled={busy} onClick={close}>
        <Icon name="arrow-left" />返回
      </button>
    </div>
    <h2>缺少 ID 的笔记</h2>
    {unregistered.length ? <>
      <p>这些笔记有卡片状态但没有 ID，暂不参与复习。勾选要登记的笔记，或打开原笔记修改、删除。</p>
      <label class="recraft-row recraft-pick-label">
        <input type="checkbox" checked={all}
          onChange={() => setSelected(all ? [] : unregistered.map(note => note.path))} />全选
      </label>
      {unregistered.map(note => <div key={note.path} class="recraft-row recraft-between recraft-pick">
        <label class="recraft-row recraft-pick-label">
          <input type="checkbox" checked={chosen.includes(note.path)} onChange={() => toggle(note.path)} disabled={busy} />
          <span>{note.path}</span><span class="recraft-muted">{statuses[note.status]}</span>
        </label>
        <button onClick={() => void host.openCardForEdit(note.path)}>打开</button>
      </div>)}
    </> : <p>没有缺少 ID 的笔记。</p>}
    {!!conflicts.length && <>
      <h2>ID 重复的卡片</h2>
      <p>{conflicted} 张卡片的 ID 与另一张重复，复习记录会混在一起。复制出来的那一张应作为新卡片。</p>
      {conflicts.map(group => <div key={group.id} class="recraft-note-rows">
        <span class="recraft-muted">{group.id}</span>
        {group.cards.map(card => <div key={card.path} class="recraft-row recraft-between">
          <span>{card.path}</span>
          <span class="recraft-row">
            <button onClick={() => void host.openCardForEdit(card.path)}>打开</button>
            <button disabled={busy} onClick={() => void split(card.path)}>作为新卡片</button>
          </span>
        </div>)}
      </div>)}
    </>}
    <div class="recraft-row recraft-actions">
      {unregistered.length > 0 && <button class="mod-cta" disabled={busy || !chosen.length} onClick={() => void register()}>
        {busy ? '正在登记…' : chosen.length ? `为选中的 ${chosen.length} 篇补上 ID` : '补上 ID'}
      </button>}
      <button disabled={busy} onClick={close}>返回</button>
    </div>
  </section>;
}
