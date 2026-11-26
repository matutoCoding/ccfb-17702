import { store } from '../../core/store';
import type { ShellApi } from '../ctx';
import { h, card, numberField, btn, pickFile, slider, downloadText } from '../dom';
import { parseElevationImport, createSampleGrid } from '../../core/terrain';

export function mountAirportPage(root: HTMLElement, api: ShellApi): () => void {
  const p = store.project;

  const previewCanvas = h('canvas', { class: 'mini-canvas', style: 'height:420px' }) as HTMLCanvasElement;
  const profileCanvas = h('canvas', { class: 'mini-canvas', style: 'height:180px' }) as HTMLCanvasElement;

  function drawTerrain(): void {
    const grid = p.airport.terrain.grid;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const w = previewCanvas.clientWidth || 600;
    const hgt = 420;
    previewCanvas.width = w * dpr;
    previewCanvas.height = hgt * dpr;
    const ctx = previewCanvas.getContext('2d')!;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = '#0a1120';
    ctx.fillRect(0, 0, w, hgt);

    if (grid) {
      const cw = w / grid.cols;
      const ch = hgt / grid.rows;
      let mn = Infinity;
      let mx = -Infinity;
      for (const v of grid.heights) {
        mn = Math.min(mn, v);
        mx = Math.max(mx, v);
      }
      for (let j = 0; j < grid.rows; j++) {
        for (let i = 0; i < grid.cols; i++) {
          const v = grid.heights[j * grid.cols + i];
          const t = (v - mn) / Math.max(1, mx - mn);
          const hue = 205 - t * 120;
          const light = 12 + t * 30;
          ctx.fillStyle = `hsl(${hue},45%,${light}%)`;
          ctx.fillRect(i * cw, j * ch, cw + 1, ch + 1);
        }
      }
      // 跑道与进近方向叠加（映射 bounds）
      const X = (x: number) => ((x - grid.minX) / (grid.maxX - grid.minX)) * w;
      const Y = (y: number) => hgt - ((y - grid.minY) / (grid.maxY - grid.minY)) * hgt;
      const rw = p.airport.runway;
      ctx.strokeStyle = '#eaf2ff';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(X(0), Y(0));
      ctx.lineTo(X(rw.lengthM), Y(0));
      ctx.stroke();
      ctx.fillStyle = '#46d6ff';
      ctx.beginPath();
      ctx.arc(X(rw.displacedThresholdM), Y(0), 6, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#9fb6dd';
      ctx.font = '12px sans-serif';
      ctx.fillText('● 运行入口', X(rw.displacedThresholdM) + 10, Y(0) - 10);
      ctx.fillText('进近 → 着陆方向', X(-5200), Y(120));
    }
  }

  function drawProfile(): void {
    const c = profileCanvas;
    const dpr = Math.min(2, devicePixelRatio || 1);
    const w = c.clientWidth || 600;
    const hgt = 180;
    c.width = w * dpr;
    c.height = hgt * dpr;
    const ctx = c.getContext('2d')!;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, hgt);
    const rw = p.airport.runway;
    const z0 = rw.startElevationM;
    const z1 = z0 + (rw.longitudinalGradePct / 100) * rw.lengthM;
    const pad = 30;
    const zmin = Math.min(z0, z1) - 4;
    const zmax = Math.max(z0, z1) + 4;
    const X = (x: number) => pad + (x / rw.lengthM) * (w - pad * 2);
    const Y = (z: number) => 20 + (1 - (z - zmin) / (zmax - zmin)) * (hgt - 50);
    ctx.strokeStyle = '#243656';
    ctx.beginPath();
    ctx.moveTo(pad, hgt - 30);
    ctx.lineTo(w - pad, hgt - 30);
    ctx.stroke();
    // 道面
    ctx.strokeStyle = '#8ea3c8';
    ctx.lineWidth = 10;
    ctx.beginPath();
    ctx.moveTo(X(0), Y(z0));
    ctx.lineTo(X(rw.lengthM), Y(z1));
    ctx.stroke();
    // 入口内移段（不可用于着陆）红色虚线段
    ctx.strokeStyle = '#ff8a5c';
    ctx.lineWidth = 4;
    ctx.setLineDash([8, 6]);
    ctx.beginPath();
    ctx.moveTo(X(0), Y(z0) - 8);
    ctx.lineTo(X(rw.displacedThresholdM), Y(z0 + (rw.longitudinalGradePct / 100) * rw.displacedThresholdM) - 8);
    ctx.stroke();
    ctx.setLineDash([]);
    // 入口标记
    ctx.fillStyle = '#46d6ff';
    ctx.beginPath();
    ctx.arc(X(rw.displacedThresholdM), Y(z0 + (rw.longitudinalGradePct / 100) * rw.displacedThresholdM), 6, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#8ea3c8';
    ctx.font = '12px sans-serif';
    ctx.fillText(`纵坡 ${rw.longitudinalGradePct.toFixed(2)}%`, pad, 16);
    ctx.fillText(`内移 ${rw.displacedThresholdM} m`, X(rw.displacedThresholdM) + 10, Y(z0) - 14);
    ctx.fillText(`${rw.lengthM} m`, w - pad - 40, hgt - 12);
  }

  const redraw = () => {
    drawTerrain();
    drawProfile();
  };
  setTimeout(redraw, 30);
  const ro = new ResizeObserver(redraw);
  ro.observe(previewCanvas);

  function mut(fn: () => void) {
    store.update(() => fn());
    redraw();
  }

  const identityCard = card(
    '机场档案',
    h('div', { class: 'row wrap' },
      h('label', { class: 'ctrl', style: 'flex:1;min-width:120px' },
        h('span', { class: 'ctrl-label' }, 'ICAO 代码'),
        (h('input', { type: 'text', value: p.airport.icao, onChange: (e: Event) => mut(() => (p.airport.icao = (e.target as HTMLInputElement).value.toUpperCase())) }) as HTMLInputElement)),
      h('label', { class: 'ctrl', style: 'flex:2;min-width:160px' },
        h('span', { class: 'ctrl-label' }, '机场名称'),
        h('input', { type: 'text', value: p.airport.name, onChange: (e: Event) => mut(() => (p.airport.name = (e.target as HTMLInputElement).value)) })),
      h('label', { class: 'ctrl', style: 'flex:1;min-width:120px' },
        h('span', { class: 'ctrl-label' }, '城市'),
        h('input', { type: 'text', value: p.airport.city, onChange: (e: Event) => mut(() => (p.airport.city = (e.target as HTMLInputElement).value)) })),
    ),
    numberField({ label: '机场基准标高', value: p.airport.elevationM, unit: 'm', onChange: (v) => mut(() => (p.airport.elevationM = v)) }),
  );

  const rw = p.airport.runway;
  const runwayCard = card(
    '跑道（真实尺寸 / 入口内移 / 纵坡 / 道肩）',
    h('div', { class: 'row wrap' },
      h('label', { class: 'ctrl', style: 'flex:1;min-width:120px' },
        h('span', { class: 'ctrl-label' }, '跑道编号'),
        h('input', { type: 'text', value: rw.designation, onChange: (e: Event) => mut(() => (rw.designation = (e.target as HTMLInputElement).value)) })),
      numberField({ label: '跑道长度', value: rw.lengthM, unit: 'm', min: 800, onChange: (v) => mut(() => (rw.lengthM = v)) }),
      numberField({ label: '跑道宽度', value: rw.widthM, unit: 'm', min: 18, onChange: (v) => mut(() => (rw.widthM = v)) }),
    ),
    h('div', { class: 'row wrap' },
      numberField({ label: '入口内移', value: rw.displacedThresholdM, unit: 'm', min: 0, onChange: (v) => mut(() => (rw.displacedThresholdM = v)) }),
      numberField({ label: '道肩宽度(每侧)', value: rw.shoulderWidthM, unit: 'm', min: 0, onChange: (v) => mut(() => (rw.shoulderWidthM = v)) }),
    ),
    h('div', { class: 'row wrap' },
      numberField({ label: '物理端起点标高', value: rw.startElevationM, unit: 'm', onChange: (v) => mut(() => (rw.startElevationM = v)) }),
      numberField({ label: '纵向坡度', value: rw.longitudinalGradePct, step: 0.05, unit: '%', onChange: (v) => mut(() => (rw.longitudinalGradePct = v)) }),
    ),
    h('div', { class: 'muted small' }, `运行入口标高 ${(rw.startElevationM + (rw.longitudinalGradePct / 100) * rw.displacedThresholdM).toFixed(2)} m；着陆可用长度 ${(rw.lengthM - rw.displacedThresholdM).toFixed(0)} m`),
    profileCanvas,
  );

  const terrainCard = card(
    '周边地形 · 高程网格',
    slider({ label: '程序化地形起伏', min: 0, max: 600, step: 10, value: p.airport.terrain.reliefM, unit: ' m', onInput: (v) => mut(() => (p.airport.terrain.reliefM = v)) }),
    h('div', { class: 'btn-row' },
      btn('重新生成测试高程', () => {
        p.airport.terrain.grid = createSampleGrid(96, 96, -9000, 6000, -7500, 7500, p.airport.elevationM, Math.floor(Math.random() * 1e9));
        p.airport.terrain.source = 'procedural';
        store.update(() => {});
        api.toast('已生成新的测试高程网格', 'ok');
        redraw();
      }),
      btn('导入高程 JSON/CSV', async () => {
        const f = await pickFile('.json,.csv,text/csv,application/json');
        if (!f) return;
        try {
          const fmt = f.name.toLowerCase().endsWith('.csv') ? 'csv' : 'json';
          const grid = parseElevationImport(f.text, fmt);
          p.airport.terrain.grid = grid;
          p.airport.terrain.source = 'imported';
          store.update(() => {});
          api.toast(`已导入高程网格 ${grid.cols}×${grid.rows}`, 'ok');
          redraw();
        } catch (e) {
          api.toast('高程导入失败：' + (e as Error).message, 'err');
        }
      }),
      btn('导出当前网格 JSON', () => {
        if (!p.airport.terrain.grid) return api.toast('暂无网格', 'err');
        downloadText('elevation-grid.json', JSON.stringify(p.airport.terrain.grid));
      }),
    ),
    h('div', { class: 'muted small' }, p.airport.terrain.grid
      ? `当前网格 ${p.airport.terrain.grid.cols}×${p.airport.terrain.grid.rows}，范围 x[${p.airport.terrain.grid.minX}, ${p.airport.terrain.grid.maxX}] y[${p.airport.terrain.grid.minY}, ${p.airport.terrain.grid.maxY}] m`
      : '无网格，使用程序化地形'),
  );

  const previewCard = card('地形俯视（高程设色 + 跑道/入口）', previewCanvas);

  root.appendChild(
    h('div', { class: 'page-grid grid-28' },
      h('div', { class: 'scroll-col' }, identityCard, runwayCard, terrainCard),
      h('div', { class: 'scroll-col' }, previewCard),
    ),
  );

  return () => ro.disconnect();
}

// 避免未使用导入告警
void card;
