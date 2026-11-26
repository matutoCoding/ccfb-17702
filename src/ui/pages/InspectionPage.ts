import { store } from '../../core/store';
import type { ShellApi } from '../ctx';
import { h, card, btn, checkField, selectField, downloadText } from '../dom';
import { runInspection, papiAngleSweep, type InspectionResult } from '../../core/inspection';
import { drawLineChart, drawHeatmap, type LineSeries } from '../charts';

const KIND_META: { key: string; label: string; color: string }[] = [
  { key: 'approach', label: '进近灯', color: '#46d6ff' },
  { key: 'threshold', label: '入口灯', color: '#19ff7a' },
  { key: 'edge', label: '边灯', color: '#eaf2ff' },
  { key: 'centerline', label: '中线灯', color: '#ffc24b' },
  { key: 'tdz', label: '接地带', color: '#c792ff' },
  { key: 'papi', label: 'PAPI', color: '#ff7a6b' },
];

export function mountInspectionPage(root: HTMLElement, api: ShellApi): () => void {
  const p = store.project;
  let result: InspectionResult | null = null;
  let useOcclusion = true;
  let heatMetric: 'papiWhite' | 'totalVisible' | 'approach' = 'papiWhite';

  const distInput = h('input', { type: 'text', value: p.inspection.distancesM.join(',') }) as HTMLInputElement;
  const hInput = h('input', { type: 'text', value: p.inspection.heightOffsetsM.join(',') }) as HTMLInputElement;
  const latInput = h('input', { type: 'text', value: p.inspection.lateralOffsetsM.join(',') }) as HTMLInputElement;

  const status = h('div', { class: 'muted small' }, '点击“开始校验计算”。');
  const summary = h('div', { class: 'stat-grid' });
  const visCanvas = h('canvas', { style: 'height:320px' }) as HTMLCanvasElement;
  const papiCanvas = h('canvas', { style: 'height:320px' }) as HTMLCanvasElement;
  const heatCanvas = h('canvas', { style: 'height:340px' }) as HTMLCanvasElement;
  const tableWrap = h('div', { class: 'table-wrap' });

  function parseList(el: HTMLInputElement): number[] {
    return el.value.split(/[,\s]+/).map(Number).filter((n) => Number.isFinite(n));
  }

  function doRun(): void {
    p.inspection.distancesM = parseList(distInput);
    p.inspection.heightOffsetsM = parseList(hInput);
    p.inspection.lateralOffsetsM = parseList(latInput);
    if (!p.inspection.distancesM.length || !p.inspection.heightOffsetsM.length) {
      api.toast('距离与高度网格不能为空', 'err');
      return;
    }
    status.textContent = '校验计算中…';
    setTimeout(() => {
      try {
        const t0 = performance.now();
        result = runInspection(p, { useOcclusion });
        const ms = (performance.now() - t0).toFixed(0);
        status.innerHTML = '';
        status.appendChild(h('span', { class: 'badge badge-ok' }, `完成 ${result.samples.length} 个机位 · ${ms} ms · σ=${result.sigma.toFixed(5)}/m · 灯 ${result.lampCount} 盏`));
        drawAll();
        api.toast('校验飞行计算完成', 'ok');
      } catch (e) {
        console.error(e);
        status.textContent = '计算失败：' + (e as Error).message;
        api.toast((e as Error).message, 'err');
      }
    }, 30);
  }

  function drawAll(): void {
    if (!result) return;
    // 可见数-距离曲线（零高度/侧偏）
    const series: LineSeries[] = KIND_META.map((km) => ({
      name: km.label,
      color: km.color,
      points: result!.samples
        .filter((s) => s.heightOffsetM === 0 && s.lateralM === 0)
        .sort((a, b) => a.distanceM - b.distanceM)
        .map((s) => ({ x: s.distanceM, y: s.byKind[km.key]?.visible ?? (km.key === 'papi' ? s.papiWhite : 0) })),
    }));
    drawLineChart(visCanvas, { series, xLabel: '距入口距离 (m)', yLabel: '可见灯数', height: 320 });

    // PAPI 仰角阶梯
    const sweep = papiAngleSweep(p, 3000, 0.05);
    drawLineChart(papiCanvas, {
      series: [{ name: '白灯数', color: '#ffd9a0', points: sweep.map((q) => ({ x: q.angleDeg, y: q.whiteCount })), step: true, width: 2.5 }],
      xLabel: '几何仰角 (°)', yLabel: '白灯数', height: 320, yMin: 0, yMax: 4, hLines: [2, 3],
    });

    drawHeat();
    drawTable();
    drawSummary();
  }

  function drawHeat(): void {
    if (!result) return;
    const cols = p.inspection.distancesM;
    const rows = p.inspection.heightOffsetsM;
    const values = rows.map((hv) =>
      cols.map((dv) => {
        const s = result!.samples.find((x) => x.distanceM === dv && x.heightOffsetM === hv && x.lateralM === 0);
        if (!s) return 0;
        if (heatMetric === 'papiWhite') return s.papiWhite;
        if (heatMetric === 'totalVisible') return s.totalVisible;
        return s.byKind.approach?.visible ?? 0;
      }),
    );
    drawHeatmap(heatCanvas, {
      rows, cols, values,
      label: heatMetric === 'totalVisible' ? undefined : (v) => String(v),
    });
  }

  function drawSummary(): void {
    if (!result) return;
    const zero = result.samples.filter((s) => s.heightOffsetM === 0 && s.lateralM === 0);
    const avgVis = zero.length ? zero.reduce((a, s) => a + s.totalVisible, 0) / zero.length : 0;
    const blocked = result.samples.reduce((a, s) => a + s.blockedLamps, 0);
    const stats: [string, string, string][] = [
      ['校验机位', String(result.samples.length), 'cyan'],
      ['标准下滑平均可见灯', avgVis.toFixed(0), 'good'],
      ['遮挡灯次（含重复机位）', String(blocked), blocked ? 'warn' : 'good'],
      ['能见度', p.environment.visibilityM + ' m', ''],
    ];
    summary.innerHTML = '';
    for (const [label, value, tone] of stats) {
      summary.appendChild(h('div', { class: 'stat' }, h('div', { class: 'stat-label' }, label), h('div', { class: `stat-value ${tone}` }, value)));
    }
  }

  function drawTable(): void {
    if (!result) return;
    tableWrap.innerHTML = '';
    const table = h('table', { class: 'data' });
    const thead = h('thead', null, h('tr', null,
      h('th', null, '距离m'), h('th', { class: 'num' }, '高差m'), h('th', { class: 'num' }, '侧偏m'),
      h('th', { class: 'num' }, '仰角°'), h('th', null, 'PAPI'),
      ...KIND_META.filter((k) => k.key !== 'papi').map((k) => h('th', { class: 'num' }, k.label)),
      h('th', { class: 'num' }, '总可见'), h('th', { class: 'num' }, '被挡'),
    ));
    const tbody = h('tbody');
    for (const s of result.samples.slice(0, 400)) {
      tbody.appendChild(h('tr', null,
        h('td', { class: 'mono' }, s.distanceM),
        h('td', { class: 'num mono' }, s.heightOffsetM),
        h('td', { class: 'num mono' }, s.lateralM),
        h('td', { class: 'num mono' }, s.centerElevationDeg.toFixed(2)),
        h('td', null, h('span', { class: `badge badge-${s.papiWhite === 2 ? 'ok' : s.papiWhite >= 3 ? 'info' : 'warn'}` }, s.papiReadout)),
        ...KIND_META.filter((k) => k.key !== 'papi').map((k) => h('td', { class: 'num mono' }, `${s.byKind[k.key]?.visible ?? 0}/${s.byKind[k.key]?.total ?? 0}`)),
        h('td', { class: 'num mono' }, String(s.totalVisible)),
        h('td', { class: 'num mono' }, String(s.blockedLamps)),
      ));
    }
    table.appendChild(thead);
    table.appendChild(tbody);
    tableWrap.appendChild(table);
  }

  function exportCsv(): void {
    if (!result) return api.toast('请先计算', 'err');
    const header = ['distance', 'heightOffset', 'lateral', 'elevDeg', 'papiWhite', 'papiReadout', ...KIND_META.filter((k) => k.key !== 'papi').map((k) => k.key + 'Visible'), 'totalVisible', 'blocked'];
    const rows = result.samples.map((s) => [
      s.distanceM, s.heightOffsetM, s.lateralM, s.centerElevationDeg.toFixed(4), s.papiWhite, `"${s.papiReadout}"`,
      ...KIND_META.filter((k) => k.key !== 'papi').map((k) => s.byKind[k.key]?.visible ?? 0),
      s.totalVisible, s.blockedLamps,
    ].join(','));
    downloadText('flight-inspection.csv', [header.join(','), ...rows].join('\n'), 'text/csv');
  }

  const configCard = card('校验网格与可见性模型',
    h('label', { class: 'ctrl' }, h('span', { class: 'ctrl-label' }, '距离网格 m（逗号分隔）'), distInput),
    h('label', { class: 'ctrl' }, h('span', { class: 'ctrl-label' }, '高度偏差网格 m'), hInput),
    h('label', { class: 'ctrl' }, h('span', { class: 'ctrl-label' }, '侧向偏离网格 m'), latInput),
    checkField('启用障碍物遮挡求交', useOcclusion, (v) => (useOcclusion = v)),
    h('div', { class: 'btn-row' },
      btn('开始校验计算', doRun, { primary: true }),
      btn('导出 CSV', exportCsv),
    ),
    status,
    h('div', { class: 'muted small' }, '可见性：Allard 照度 E=I·D(离轴角)/d²·exp(−σd)，低于照度阈值判不可见；故障灯与几何遮挡计入。'),
  );

  const chartsCard = card('各灯种可见数量 vs 距离（标准下滑道、零侧偏）', visCanvas,
    h('div', { class: 'legend' }, KIND_META.map((k) => h('span', null, h('i', { class: 'key', style: `background:${k.color}` }), k.label))));

  const papiCard = card('PAPI 白灯数 vs 几何仰角（真值阶梯：3°→2 白，3.5°→3 白）', papiCanvas);

  const heatCard = card('可见性热力图（距离 × 高度偏差，零侧偏）',
    selectField({
      label: '热力指标', value: heatMetric,
      options: [
        { value: 'papiWhite', label: 'PAPI 白灯数' },
        { value: 'totalVisible', label: '可见灯总数' },
        { value: 'approach', label: '进近灯可见数' },
      ],
      onChange: (v) => { heatMetric = v; drawHeat(); },
    }),
    heatCanvas,
  );

  const tableCard = card('校验记录（最多显示 400 行，CSV 导出全量）', tableWrap);

  root.appendChild(h('div', { class: 'page-grid grid-28' },
    h('div', { class: 'scroll-col' }, configCard, summary),
    h('div', { class: 'scroll-col' }, chartsCard, papiCard, heatCard, tableCard),
  ));

  // 初次自动跑一次，便于直接看到曲线
  setTimeout(doRun, 120);
  const ro = new ResizeObserver(() => { if (result) drawAll(); });
  [visCanvas, papiCanvas, heatCanvas].forEach((c) => ro.observe(c));
  return () => ro.disconnect();
}
