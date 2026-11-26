import { h, clear } from './dom';
import { toast } from './ctx';
import type { ShellApi, TabId } from './ctx';
import { mountAirportPage } from './pages/AirportPage';
import { mountLightingPage } from './pages/LightingPage';
import { mountRoutePage } from './pages/RoutePage';
import { mountCockpitPage } from './pages/CockpitPage';
import { mountInspectionPage } from './pages/InspectionPage';
import { mountSettingsPage } from './pages/SettingsPage';

const TABS: { id: TabId; label: string; icon: string }[] = [
  { id: 'airport', label: '机场档案', icon: '🛬' },
  { id: 'lighting', label: '灯光布设', icon: '💡' },
  { id: 'route', label: '进近航线', icon: '🛤️' },
  { id: 'cockpit', label: '驾驶舱视景', icon: '✈️' },
  { id: 'inspection', label: '校验飞行', icon: '📈' },
  { id: 'settings', label: '设置', icon: '⚙️' },
];

export function startShell(app: HTMLElement): void {
  const fpsPill = h('span', { class: 'fps-pill' }, 'FPS —');
  const nav = h('nav', { class: 'nav' });
  const pageHost = h('main', { class: 'page' });

  const shell = h('div', { class: 'shell' },
    h('header', { class: 'topbar' },
      h('div', { class: 'brand' }, h('span', { class: 'logo' }, 'A'), '助航灯光视景推演', h('small', null, 'AFVL · TypeScript + Babylon.js')),
      nav,
      h('div', { class: 'top-right' }, fpsPill),
    ),
    pageHost,
  );
  clear(app);
  app.appendChild(shell);

  let cleanup: (() => void) | void;
  let current: TabId = 'airport';

  const api: ShellApi = {
    go: (tab) => {
      location.hash = `#/${tab}`;
    },
    refresh: () => mount(current),
    toast,
    setFps: (f) => {
      if (f == null) {
        fpsPill.textContent = 'FPS —';
        fpsPill.className = 'fps-pill';
        return;
      }
      fpsPill.textContent = `${f} FPS`;
      fpsPill.className = `fps-pill ${f >= 50 ? 'good' : f >= 30 ? 'mid' : 'bad'}`;
    },
  };

  function tabFromHash(): TabId {
    const m = location.hash.match(/^#\/?(airport|lighting|route|cockpit|inspection|settings)/);
    return (m?.[1] as TabId) || 'airport';
  }

  function mount(tab: TabId): void {
    current = tab;
    cleanup?.();
    cleanup = undefined;
    clear(pageHost);
    api.setFps(null);
    for (const b of nav.querySelectorAll('button')) b.classList.toggle('active', (b as HTMLElement).dataset.tab === tab);
    try {
      switch (tab) {
        case 'airport': cleanup = mountAirportPage(pageHost, api); break;
        case 'lighting': cleanup = mountLightingPage(pageHost, api); break;
        case 'route': cleanup = mountRoutePage(pageHost, api); break;
        case 'cockpit': cleanup = mountCockpitPage(pageHost, api); break;
        case 'inspection': cleanup = mountInspectionPage(pageHost, api); break;
        case 'settings': cleanup = mountSettingsPage(pageHost, api); break;
      }
    } catch (e) {
      console.error(e);
      pageHost.appendChild(h('div', { class: 'empty-hint' }, '页面挂载异常：' + (e as Error).message));
    }
  }

  for (const t of TABS) {
    const b = h('button', {
      dataset: { tab: t.id },
      onClick: () => api.go(t.id),
    }, h('span', { style: 'margin-right:6px' }, t.icon), t.label) as HTMLButtonElement;
    nav.appendChild(b);
  }

  window.addEventListener('hashchange', () => mount(tabFromHash()));
  mount(tabFromHash());
}
