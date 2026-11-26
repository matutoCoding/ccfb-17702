/** 跨页面的轻量 UI 上下文 */

export type TabId = 'airport' | 'lighting' | 'route' | 'cockpit' | 'inspection' | 'settings';

export interface ShellApi {
  go: (tab: TabId) => void;
  /** 用当前数据重新挂载本页（导入/加载方案后） */
  refresh: () => void;
  toast: (msg: string, kind?: 'info' | 'ok' | 'err', ms?: number) => void;
  setFps: (fps: number | null) => void;
}

let toastWrap: HTMLElement | null = null;
export function ensureToastWrap(): HTMLElement {
  if (!toastWrap) {
    toastWrap = document.createElement('div');
    toastWrap.className = 'toast-wrap';
    document.body.appendChild(toastWrap);
  }
  return toastWrap;
}

export function toast(msg: string, kind: 'info' | 'ok' | 'err' = 'info', ms = 3200): void {
  const wrap = ensureToastWrap();
  const el = document.createElement('div');
  el.className = `toast ${kind === 'err' ? 'err' : kind === 'ok' ? 'ok' : ''}`;
  el.textContent = msg;
  wrap.appendChild(el);
  setTimeout(() => {
    el.style.opacity = '0';
    el.style.transition = 'opacity .3s';
    setTimeout(() => el.remove(), 320);
  }, ms);
}
