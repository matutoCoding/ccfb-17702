import './styles.css';
import { startShell } from './ui/shell';
import { store } from './core/store';
import { runSelfTest } from './core/selftest';
import * as papi from './core/papi';
import { createDefaultProject } from './core/sampleData';
import { buildPapiCenter, buildPapiUnitGeoms } from './core/lights';

async function boot(): Promise<void> {
  await store.ready;
  const app = document.getElementById('app');
  if (!app) throw new Error('缺少 #app 容器');
  startShell(app);
}

boot();

// 自动化/控制台验收入口
if (typeof window !== 'undefined') {
  const w = window as unknown as Record<string, unknown>;
  w.__AFVL_SELFTEST__ = runSelfTest;
  w.__AFVL_STORE__ = store;
  // 稳定的 PAPI 几何真值 API：evaluate(observer, units) 等
  w.__AFVL__ = {
    papi,
    store,
    createDefaultProject,
    /** 用当前工程的真实 PAPI 布设，求某几何仰角/距离机位的真值 */
    papiTruthAtElevation: (elevationDeg: number, rangeM = 2200) => {
      const proj = store.project;
      const center = buildPapiCenter(proj.airport, proj.lighting);
      const obs = papi.observerAtCenterElevation(center, rangeM, elevationDeg);
      return papi.evaluatePapi(obs, buildPapiUnitGeoms(proj.airport, proj.lighting));
    },
    /** 关键验收：3°→2白，3.5°→3白（恰好多一白灯） */
    acceptance: () => {
      const on = (w.__AFVL__ as { papiTruthAtElevation: (a: number) => { whiteCount: number; redCount: number } }).papiTruthAtElevation(3);
      const high = (w.__AFVL__ as { papiTruthAtElevation: (a: number) => { whiteCount: number; redCount: number } }).papiTruthAtElevation(3.5);
      return {
        onPath: { white: on.whiteCount, red: on.redCount },
        plus05: { white: high.whiteCount, red: high.redCount },
        pass: on.whiteCount === 2 && on.redCount === 2 && high.whiteCount === 3 && high.redCount === 1,
      };
    },
  };
}
