import { store } from '../../core/store';
import type { ShellApi } from '../ctx';
import { h, card, btn, slider, numberField, colorField, checkField, selectField, clear } from '../dom';
import { LayoutExperience, type LineSegment } from '../../render/LayoutExperience';
import type { LightKind, LightTypeConfig } from '../../core/types';
import { beamProfile } from '../../core/sampleData';
import { drawDistribution } from '../charts';
import { analyzeOcclusion, obstacleAzimuthSpan } from '../../core/obstacles';
import { thresholdX, thresholdElevation } from '../../core/geometry';
import { toDomain } from '../../render/AirportBuilder';
import { hexToRgb01 } from '../../core/math';

const KIND_ORDER: Exclude<LightKind, 'papi'>[] = ['approach', 'threshold', 'edge', 'centerline', 'tdz'];
const KIND_COLORS: Record<string, string> = {
  approach: '#ffffff', threshold: '#19ff7a', edge: '#eaf2ff', centerline: '#ffffff', tdz: '#cfe0ff', papi: '#ff8a7a',
};

export function mountLightingPage(root: HTMLElement, api: ShellApi): () => void {
  const p = store.project;

  const canvas = h('canvas') as HTMLCanvasElement;
  const viewport = h('div', { class: 'viewport-col' },
    canvas,
    h('div', { class: 'viewport-toolbar' },
      btn('透视', () => exp?.setView('perspective'), { small: true }),
      btn('俯视', () => exp?.setView('top'), { small: true }),
      btn('进近侧', () => exp?.setView('approach'), { small: true }),
    ),
    h('div', { class: 'viewport-caption' }, h('span', { class: 'badge badge-info' }, '左键旋转 · 滚轮缩放 · 点击灯具可切换故障')),
  );

  let exp: LayoutExperience | null = null;
  let cancelled = false;
  // 延迟到 canvas 挂载
  setTimeout(() => {
    if (cancelled || !canvas.isConnected) return;
    try {
      exp = new LayoutExperience(canvas, p);
      exp.onFps = (f) => api.setFps(f);
      exp.onLampClick = (id) => toggleFault(id);
    } catch (e) {
      console.error(e);
      viewport.appendChild(h('div', { class: 'empty-hint', style: 'position:absolute;inset:20px' }, 'WebGL 初始化失败：' + (e as Error).message));
    }
  }, 0);

  function commit(): void {
    store.update(() => {});
    exp?.refreshFailures();
    renderFaultList();
  }

  /** 某灯种的颜色/光强/分布曲线改动后，实时同步到已生成的渲染灯，无需重建场景 */
  function syncKind(kind: Exclude<LightKind, 'papi'>): void {
    const cfg = p.lighting.types[kind];
    if (!exp) return;
    exp.world.lamps.forEach((lamp, i) => {
      if (lamp.kind !== kind) return;
      const rl = exp!.world.renderLights[i];
      rl.color = hexToRgb01(cfg.color);
      rl.intensityCd = cfg.intensityCd;
      rl.distribution = cfg.distribution;
    });
    store.update(() => {});
  }

  function toggleFault(id: string): void {
    const set = new Set(p.lighting.failedIds);
    if (set.has(id)) set.delete(id);
    else set.add(id);
    p.lighting.failedIds = [...set];
    commit();
    api.toast(set.has(id) ? `已设置故障：${id}` : `已恢复：${id}`, set.has(id) ? 'err' : 'ok', 1600);
  }

  // ---------- 各灯种配置卡片 ----------
  function kindCard(kind: Exclude<LightKind, 'papi'>): HTMLElement {
    const cfg: LightTypeConfig = p.lighting.types[kind];
    const distCanvas = h('canvas', { class: 'mini-canvas' }) as HTMLCanvasElement;
    const ta = h('textarea', { rows: 3, class: 'mono small' }) as HTMLTextAreaElement;
    ta.value = cfg.distribution.points.map((pt) => `${pt.angleDeg}:${pt.factor}`).join(', ');
    const draw = () => drawDistribution(distCanvas, cfg.distribution, cfg.color);
    setTimeout(draw, 40);

    const body = h('div', { class: 'card-body' },
      h('div', { class: 'row' },
        checkField(cfg.label + ' 启用', cfg.enabled, (v) => { cfg.enabled = v; store.update(() => {}); api.refresh(); }),
        h('span', { class: 'spacer' }),
        h('span', { class: 'dot-kind', style: `background:${cfg.color}` }),
      ),
      h('div', { class: 'row wrap' },
        colorField('颜色', cfg.color, (v) => { cfg.color = v; syncKind(kind); draw(); }),
        numberField({ label: '峰值光强 cd', value: cfg.intensityCd, step: 500, onChange: (v) => { cfg.intensityCd = v; syncKind(kind); } }),
      ),
      numberField({ label: '间距 m', value: cfg.spacingM, step: 1, min: 1, onChange: (v) => { cfg.spacingM = v; store.update(() => {}); api.refresh(); } }),
      (kind === 'approach' || kind === 'tdz')
        ? numberField({ label: kind === 'approach' ? '进近灯总长 m' : '接地带范围 m', value: cfg.extentM, step: 30, onChange: (v) => { cfg.extentM = v; store.update(() => {}); api.refresh(); } })
        : null,
      h('div', { class: 'row gap-sm wrap' },
        h('span', { class: 'ctrl-label' }, '光强分布：'),
        btn('窄波束', () => { cfg.distribution = beamProfile('narrow'); afterDist(); }, { small: true }),
        btn('跑道型', () => { cfg.distribution = beamProfile('runway'); afterDist(); }, { small: true }),
        btn('宽波束', () => { cfg.distribution = beamProfile('wide'); afterDist(); }, { small: true }),
        btn('全向', () => { cfg.distribution = beamProfile('omnidirectional'); afterDist(); }, { small: true }),
      ),
      distCanvas,
      h('details', null,
        h('summary', { class: 'small muted', style: 'cursor:pointer' }, '高级：编辑 角度:比例 采样点'),
        ta,
        btn('应用曲线', () => {
          try {
            const pts = ta.value.split(/[,\n]+/).map((s) => s.trim()).filter(Boolean).map((s) => {
              const [a, f] = s.split(':').map(Number);
              if (!Number.isFinite(a) || !Number.isFinite(f)) throw new Error('格式错误：' + s);
              return { angleDeg: a, factor: Math.min(1, Math.max(0, f)) };
            }).sort((u, v) => u.angleDeg - v.angleDeg);
            if (pts.length < 2) throw new Error('至少 2 个点');
            cfg.distribution.points = pts;
            commit();
            draw();
            api.toast('光强分布已更新', 'ok');
          } catch (e) {
            api.toast((e as Error).message, 'err');
          }
        }, { small: true }),
      ),
    );
    return card(`${cfg.label} · ${kind}`, body);

    function afterDist(): void {
      ta.value = cfg.distribution.points.map((pt) => `${pt.angleDeg}:${pt.factor}`).join(', ');
      syncKind(kind);
      draw();
    }
  }

  // ---------- PAPI 卡片 ----------
  const papi = p.lighting.papi;
  const papiCard = card('PAPI 精下滑道指示（四灯箱角度 / 过渡带）',
    h('div', { class: 'btn-row' },
      btn('校验型 0.5° 间隔', () => { setAngles([3.75, 3.25, 2.75, 2.25]); }),
      btn('ICAO 20角分间隔', () => { setAngles([3.5, 3.1667, 2.8333, 2.5]); }),
    ),
    h('div', { id: 'papi-angles' }, papi.units.map((u, i) =>
      h('div', { class: 'papi-angle-row', style: 'margin-bottom:6px' },
        h('span', { class: 'mono' }, u.id),
        numberField({ label: '', value: Number(u.angleDeg.toFixed(4)), step: 0.05, onChange: (v) => { u.angleDeg = v; commit(); } }),
        h('span', { class: 'unit' }, '° 过渡宽'),
        numberField({ label: '', value: u.transitionWidthDeg, step: 0.02, min: 0.01, onChange: (v) => { u.transitionWidthDeg = v; commit(); } }),
      ),
    )),
    slider({ label: '统一红白过渡带全宽', min: 0.02, max: 1, step: 0.02, value: papi.units[0].transitionWidthDeg, format: (v) => `${v.toFixed(2)}°`, onInput: (v) => { papi.units.forEach((u) => (u.transitionWidthDeg = v)); commit(); } }),
    h('div', { class: 'row wrap' },
      selectField({ label: '布置侧', value: papi.side, options: [{ value: 'left', label: '左侧' }, { value: 'right', label: '右侧' }], onChange: (v) => { papi.side = v; api.refresh(); } }),
      numberField({ label: '中线横距', value: papi.lateralOffsetM, unit: 'm', onChange: (v) => { papi.lateralOffsetM = v; api.refresh(); } }),
    ),
    h('div', { class: 'row wrap' },
      numberField({ label: '相对入口纵向', value: papi.longitudinalFromThresholdM, unit: 'm', onChange: (v) => { papi.longitudinalFromThresholdM = v; api.refresh(); } }),
      numberField({ label: '灯箱间距', value: papi.unitSpacingM, unit: 'm', onChange: (v) => { papi.unitSpacingM = v; api.refresh(); } }),
      numberField({ label: '安装高度', value: papi.mountHeightM, unit: 'm', onChange: (v) => { papi.mountHeightM = v; api.refresh(); } }),
    ),
    h('div', { class: 'row wrap' },
      colorField('红灯颜色', papi.redColor, (v) => { papi.redColor = v; commit(); }),
      colorField('白灯颜色', papi.whiteColor, (v) => { papi.whiteColor = v; commit(); }),
    ),
    h('div', { class: 'muted small' }, '提示：轨道视景中 PAPI 灯色由当前相机几何仰角实时解算；进入“驾驶舱视景”可看精确判读对照。'),
  );

  function setAngles(a: number[]): void {
    papi.units.forEach((u, i) => (u.angleDeg = a[i]));
    commit();
    api.refresh();
  }

  // ---------- 故障模拟 ----------
  let faultFilter = '';
  const faultListEl = h('div', { class: 'list-scroll' });
  function renderFaultList(): void {
    clear(faultListEl);
    if (!exp) {
      faultListEl.appendChild(h('div', { class: 'muted small' }, '视景加载中…'));
      return;
    }
    const q = faultFilter.trim().toLowerCase();
    const ids = exp.world.lamps.map((l) => l.id).filter((id) => !q || id.toLowerCase().includes(q)).slice(0, 240);
    const failed = new Set(p.lighting.failedIds);
    for (const id of ids) {
      const lamp = exp.world.lamps.find((l) => l.id === id)!;
      const isF = failed.has(id);
      const row = h('label', { class: `fault-item ${isF ? 'faulted' : ''}` },
        (h('input', { type: 'checkbox', checked: isF, onChange: () => toggleFault(id) }) as HTMLInputElement),
        h('span', { class: 'dot-kind', style: `background:${KIND_COLORS[lamp.kind] ?? '#888'}` }),
        h('span', { class: 'mono' }, id),
        h('span', { class: 'spacer' }),
        h('span', { class: 'faint small' }, lamp.kind),
      );
      faultListEl.appendChild(row);
    }
    if (ids.length === 0) faultListEl.appendChild(h('div', { class: 'muted small' }, '无匹配灯具'));
  }
  setTimeout(renderFaultList, 120);

  const faultCard = card('故障模拟（某几盏灯不亮，观察判读影响）',
    h('input', { type: 'text', placeholder: '筛选灯 id，如 papi / edge / ap-c', onInput: (e: Event) => { faultFilter = (e.target as HTMLInputElement).value; renderFaultList(); } }),
    h('div', { class: 'btn-row wrap' },
      btn('PAPI-1 故障', () => toggleFault('papi-0'), { small: true, danger: p.lighting.failedIds.includes('papi-0') }),
      btn('PAPI-2 故障', () => toggleFault('papi-1'), { small: true, danger: p.lighting.failedIds.includes('papi-1') }),
      btn('随机故障 5 盏边灯', () => randomFault('edge', 5), { small: true }),
      btn('随机故障 8 盏进近灯', () => randomFault('approach', 8), { small: true }),
      btn('全部恢复', () => { p.lighting.failedIds = []; commit(); }, { small: true }),
    ),
    h('div', { class: 'small' }, `当前故障 ${p.lighting.failedIds.length} 盏`),
    faultListEl,
  );

  function randomFault(kind: LightKind, n: number): void {
    if (!exp) return;
    const candidates = exp.world.lamps.filter((l) => l.kind === kind).map((l) => l.id);
    const set = new Set(p.lighting.failedIds);
    for (let i = 0; i < n && candidates.length; i++) {
      const id = candidates[Math.floor(Math.random() * candidates.length)];
      set.add(id);
    }
    p.lighting.failedIds = [...set];
    commit();
    api.toast(`已随机设置 ${n} 盏${kind}灯故障`, 'err');
  }

  // ---------- 遮挡分析 ----------
  const tx = thresholdX(p.airport.runway);
  const tz = thresholdElevation(p.airport.runway);
  const obsState = { dist: 2300, lateral: 160, agl: 30 };
  const occSummary = h('div', { class: 'small muted' }, '设置观察点后点击“分析遮挡”。');
  const occList = h('div', { class: 'list-scroll' });
  const polarWrap = h('div', null);

  function runOcclusion(useCamera: boolean): void {
    if (!exp) return;
    let observer;
    if (useCamera) observer = toDomain(exp.camera.position);
    else observer = { x: tx - obsState.dist, y: obsState.lateral, z: tz + obsState.agl };

    const reports = analyzeOcclusion(observer, exp.world.lamps, p.obstacles, exp.world.ground);
    const blocked = reports.filter((r) => r.blocked);
    const segments: LineSegment[] = blocked.map((r) => {
      const lamp = exp!.world.lamps.find((l) => l.id === r.lampId)!;
      return { a: observer, b: lamp.position, color: 'red' as const };
    });
    // PAPI 四条视线
    exp.world.lamps.filter((l) => l.kind === 'papi').forEach((l) => {
      const hit = blocked.find((b) => b.lampId === l.id);
      segments.push({ a: observer, b: l.position, color: hit ? ('red' as const) : ('green' as const) });
    });
    exp.setOcclusion(observer, segments);

    occSummary.innerHTML = '';
    occSummary.appendChild(h('div', null,
      h('span', { class: `badge ${blocked.length ? 'badge-bad' : 'badge-ok'}` }, blocked.length ? `${blocked.length} 盏灯被挡` : '该观察点无灯被挡'),
      h('span', { class: 'muted small', style: 'margin-left:8px' }, `机位 x=${observer.x.toFixed(0)} y=${observer.y.toFixed(0)} z=${observer.z.toFixed(0)}m`),
    ));

    clear(occList);
    const seen = new Set<string>();
    for (const r of blocked.slice(0, 60)) {
      const key = r.hit!.obstacleId + r.lampId;
      if (seen.has(key)) continue;
      seen.add(key);
      occList.appendChild(h('div', { class: 'fault-item faulted' },
        h('span', null, '🚫'),
        h('span', { class: 'mono' }, r.lampId),
        h('span', { class: 'faint' }, '←'),
        h('span', null, `${r.hit!.obstacleName}·${r.hit!.part}`),
        h('span', { class: 'spacer' }),
        h('span', { class: 'faint small' }, `${r.azimuthDeg.toFixed(0)}°`),
      ));
    }
    drawPolar(blocked.map((b) => b.azimuthDeg), observer);
  }

  function drawPolar(azimuths: number[], observer: Vec3Like): void {
    const size = 300;
    const c = size / 2;
    const R = 120;
    const svgNs = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(svgNs, 'svg');
    svg.setAttribute('viewBox', `0 0 ${size} ${size}`);
    svg.setAttribute('class', 'azimuth-svg');
    const el = (name: string, attrs: Record<string, string>) => {
      const e = document.createElementNS(svgNs, name);
      for (const k in attrs) e.setAttribute(k, attrs[k]);
      return e;
    };
    svg.appendChild(el('circle', { cx: String(c), cy: String(c), r: String(R), fill: 'rgba(18,28,48,.6)', stroke: '#243656' }));
    svg.appendChild(el('circle', { cx: String(c), cy: String(c), r: String(R * 0.66), fill: 'none', stroke: '#1b2a45' }));
    svg.appendChild(el('circle', { cx: String(c), cy: String(c), r: String(R * 0.33), fill: 'none', stroke: '#1b2a45' }));
    // 方位约定 atan2(y,x)：0°=+x(着陆方向/右)，用投影 sx=c+R*cos, sy=c-R*sin
    for (let a = -180; a < 180; a += 30) {
      const rad = (a * Math.PI) / 180;
      const x = c + R * Math.cos(rad);
      const y = c - R * Math.sin(rad);
      const t = el('text', { x: String(x), y: String(y + 4), 'text-anchor': 'middle', fill: '#5f739a', 'font-size': '10' });
      t.textContent = `${a}°`;
      svg.appendChild(t);
    }
    // 障碍物张成区间
    if (exp) {
      for (const o of p.obstacles) {
        const span = obstacleAzimuthSpan(observer as never, o, exp.world.ground);
        const rad = (span.centerDeg * Math.PI) / 180;
        const x1 = c + R * 0.2 * Math.cos(rad);
        const y1 = c - R * 0.2 * Math.sin(rad);
        const x2 = c + R * 0.92 * Math.cos(rad);
        const y2 = c - R * 0.92 * Math.sin(rad);
        svg.appendChild(el('line', { x1: String(x1), y1: String(y1), x2: String(x2), y2: String(y2), stroke: 'rgba(255,194,75,.5)', 'stroke-width': '6', 'stroke-linecap': 'round' }));
      }
    }
    // 被挡方位红刻度
    for (const az of azimuths) {
      const rad = (az * Math.PI) / 180;
      svg.appendChild(el('line', {
        x1: String(c + R * 0.35 * Math.cos(rad)), y1: String(c - R * 0.35 * Math.sin(rad)),
        x2: String(c + R * Math.cos(rad)), y2: String(c - R * Math.sin(rad)),
        stroke: '#ff4d4d', 'stroke-width': '2',
      }));
    }
    svg.appendChild(el('circle', { cx: String(c), cy: String(c), r: '5', fill: '#46d6ff' }));
    polarWrap.innerHTML = '';
    polarWrap.appendChild(h('div', { class: 'small muted', style: 'text-align:center' }, `遮挡方位极坐标（红=${azimuths.length} 条被挡视线，黄=障碍物张角）`));
    polarWrap.appendChild(svg);
  }
  type Vec3Like = { x: number; y: number; z: number };

  const occlusionCard = card('障碍物遮挡查询（树木 / 塔吊 → 灯）',
    h('div', { class: 'row wrap' },
      slider({ label: '观察点距入口', min: 100, max: 6000, step: 50, value: obsState.dist, unit: ' m', onInput: (v) => (obsState.dist = v) }),
      slider({ label: '侧向偏离', min: -200, max: 200, step: 5, value: obsState.lateral, unit: ' m', onInput: (v) => (obsState.lateral = v) }),
      slider({ label: '相对入口高', min: 5, max: 400, step: 5, value: obsState.agl, unit: ' m', onInput: (v) => (obsState.agl = v) }),
    ),
    h('div', { class: 'btn-row' },
      btn('分析遮挡', () => runOcclusion(false), { primary: true, small: true }),
      btn('用当前3D相机位置分析', () => runOcclusion(true), { small: true }),
      btn('清除标注', () => exp?.clearOcclusion(), { small: true }),
    ),
    occSummary,
    h('div', { style: 'display:grid;grid-template-columns:1fr 320px;gap:12px' },
      h('div', null, h('div', { class: 'ctrl-label', style: 'margin-bottom:6px' }, '被挡灯具 / 遮挡物'), occList),
      polarWrap,
    ),
  );

  const left = h('div', { class: 'scroll-col' },
    papiCard,
    KIND_ORDER.map(kindCard),
    faultCard,
    occlusionCard,
  );

  root.appendChild(h('div', { class: 'page-grid grid-32' }, left, viewport));

  return () => {
    cancelled = true;
    api.setFps(null);
    exp?.dispose();
    exp = null;
  };
}
