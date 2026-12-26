import { requireApiVersion, type App, type DataAdapter } from 'obsidian';
import { mergeReviewLogs, parseReviewLogJsonl, serializeReviewLogEntry, type ReviewHistory, type ReviewLogEntry } from '../core';

const DEVICE_KEY = 'recraft-device-id';

export function getOrCreateDeviceId(app: App): string {
  const valid = (value: unknown): value is string => typeof value === 'string' && /^[a-zA-Z0-9_-]{4,64}$/.test(value);
  if (requireApiVersion('1.8.7')) {
    const stored: unknown = app.loadLocalStorage(DEVICE_KEY);
    if (valid(stored)) return stored;
  }
  const legacy = typeof window !== 'undefined' ? window.localStorage.getItem(DEVICE_KEY) : null;
  if (valid(legacy)) {
    if (requireApiVersion('1.8.7')) app.saveLocalStorage(DEVICE_KEY, legacy);
    return legacy;
  }

  const random = typeof crypto !== 'undefined' ? crypto.randomUUID?.() : undefined;
  const id = 'dev-' + (random ?? Array.from({ length: 32 }, () =>
    Math.floor(Math.random() * 16).toString(16)).join(''));
  if (requireApiVersion('1.8.7')) {
    app.saveLocalStorage(DEVICE_KEY, id);
  } else {
    window.localStorage.setItem(DEVICE_KEY, id);
  }
  return id;
}

async function ensureDirectory(adapter: DataAdapter, directory: string): Promise<void> {
  if (await adapter.exists(directory)) return;
  const parentEnd = directory.lastIndexOf('/');
  if (parentEnd > 0) await ensureDirectory(adapter, directory.slice(0, parentEnd));
  await adapter.mkdir(directory);
}

export class ReviewLogStore {
  private readonly directory: string;
  private pending = Promise.resolve(true);

  constructor(private readonly app: App, pluginId = 'recraft') {
    this.directory = `${app.vault.configDir}/plugins/${pluginId}/logs`;
  }

  getLogFilePath(): string {
    return `${this.directory}/${getOrCreateDeviceId(this.app)}.jsonl`;
  }

  append(entry: ReviewLogEntry): Promise<boolean> {
    // Serialize first-use directory creation and the read/write fallback.
    this.pending = this.pending.then(async () => {
      const { adapter } = this.app.vault;
      const path = this.getLogFilePath();
      const line = serializeReviewLogEntry(entry) + '\n';
      await ensureDirectory(adapter, this.directory);
      if (typeof adapter.append === 'function') {
        await adapter.append(path, line);
      } else {
        const previous = await adapter.exists(path) ? await adapter.read(path) : '';
        await adapter.write(path, previous + line);
      }
      return true;
    }).catch(() => false);
    return this.pending;
  }

  removeLastMatching(ts: string, cardId: string): Promise<boolean> {
    this.pending = this.pending.then(async () => {
      const { adapter } = this.app.vault;
      const path = this.getLogFilePath();
      if (!await adapter.exists(path)) return false;
      const content = await adapter.read(path);
      const lines = content.split(/\r?\n/);
      let removed = false;
      for (let i = lines.length - 1; i >= 0; i--) {
        const raw = lines[i]?.trim();
        if (!raw) continue;
        try {
          const parsed = JSON.parse(raw) as { ts?: unknown; cardId?: unknown };
          if (parsed.ts === ts && parsed.cardId === cardId) {
            lines.splice(i, 1);
            removed = true;
            break;
          }
        } catch {
          // Ignore malformed lines while scanning backwards.
        }
      }
      if (!removed) return false;
      const next = lines.filter(line => line.trim().length > 0).join('\n');
      await adapter.write(path, next ? next + '\n' : '');
      return true;
    }).catch(() => false);
    return this.pending;
  }

  async readAllMerged(): Promise<ReviewLogEntry[]> {
    return (await this.readHistory()).entries;
  }

  async readHistory(): Promise<ReviewHistory> {
    await this.pending;
    const { adapter } = this.app.vault;
    const report: ReviewHistory = { files: 0, failed: 0, invalid: 0, legacy: 0, conflicts: 0, duplicates: 0, entries: [] };
    if (!await adapter.exists(this.directory)) return report;
    const { files } = await adapter.list(this.directory);
    const shards: ReviewLogEntry[][] = [];
    for (const path of files.sort()) {
      if (!path.endsWith('.jsonl')) continue;
      report.files++;
      try {
        shards.push(parseReviewLogJsonl(await adapter.read(path), report));
      } catch {
        report.failed++;
      }
    }
    report.entries = mergeReviewLogs(shards, report);
    return report;
  }
}
