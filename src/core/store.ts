import type { Project } from './types';
import { createDefaultProject } from './sampleData';
import { idb, type SchemeRecord } from './db';

type Listener = (p: Project) => void;

const AUTOSAVE_KEY = 'autosave-project-v1';

class Store {
  project: Project = createDefaultProject();
  private listeners = new Set<Listener>();
  private saveTimer: ReturnType<typeof setTimeout> | null = null;
  ready: Promise<void>;

  constructor() {
    this.ready = this.hydrate();
  }

  private async hydrate(): Promise<void> {
    try {
      const saved = await idb.kvGet<Project>(AUTOSAVE_KEY);
      if (saved && saved.schemaVersion === 1 && saved.airport && saved.lighting) {
        // 与默认值做浅合并，避免旧数据缺字段
        const d = createDefaultProject();
        this.project = {
          ...d,
          ...saved,
          airport: { ...d.airport, ...saved.airport, runway: { ...d.airport.runway, ...saved.airport?.runway } },
          environment: { ...d.environment, ...saved.environment },
          view: { ...d.view, ...saved.view },
          route: { ...d.route, ...saved.route },
          inspection: { ...d.inspection, ...saved.inspection },
          lighting: {
            ...d.lighting,
            ...saved.lighting,
            types: { ...d.lighting.types, ...saved.lighting?.types },
            papi: { ...d.lighting.papi, ...saved.lighting?.papi },
          },
        };
        this.emit();
      }
    } catch (e) {
      console.warn('[store] 读取自动保存失败，使用样例数据', e);
    }
  }

  subscribe(fn: Listener): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  private emit(): void {
    for (const fn of this.listeners) fn(this.project);
  }

  /** 在 draft 上直接修改，随后通知并防抖持久化 */
  update(mutator: (draft: Project) => void, opts: { silent?: boolean } = {}): void {
    mutator(this.project);
    if (!opts.silent) this.emit();
    this.scheduleSave();
  }

  /** 替换整个工程（加载方案/导入） */
  replace(next: Project): void {
    this.project = next;
    this.emit();
    this.scheduleSave(true);
  }

  private scheduleSave(immediate = false): void {
    if (this.saveTimer) clearTimeout(this.saveTimer);
    const run = () => {
      idb.kvSet(AUTOSAVE_KEY, this.project).catch((e) => console.warn('[store] 自动保存失败', e));
    };
    if (immediate) run();
    else this.saveTimer = setTimeout(run, 400);
  }

  async saveScheme(name: string, id?: string): Promise<SchemeRecord> {
    const now = Date.now();
    const existing = id ? await idb.getScheme(id) : undefined;
    const rec: SchemeRecord = {
      id: id ?? `scheme-${now}-${Math.round(Math.random() * 1e6)}`,
      name,
      createdAt: existing?.createdAt ?? now,
      updatedAt: now,
      project: structuredClone(this.project),
    };
    await idb.putScheme(rec);
    return rec;
  }

  listSchemes(): Promise<SchemeRecord[]> {
    return idb.getAllSchemes().then((rs) => rs.sort((a, b) => b.updatedAt - a.updatedAt));
  }

  async loadScheme(id: string): Promise<boolean> {
    const rec = await idb.getScheme(id);
    if (!rec) return false;
    this.replace(rec.project as Project);
    return true;
  }

  deleteScheme(id: string): Promise<void> {
    return idb.deleteScheme(id);
  }

  resetSample(): void {
    this.replace(createDefaultProject());
  }
}

export const store = new Store();

// 暴露给自动化校验 / 控制台
if (typeof window !== 'undefined') {
  (window as unknown as { __AFVL_STORE__?: unknown }).__AFVL_STORE__ = store;
}
