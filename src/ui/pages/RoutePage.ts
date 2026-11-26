import { store } from '../../core/store';
import type { ShellApi } from '../ctx';
import { h, card, btn, numberField, selectField, pickFile, downloadText } from '../dom';
import { buildGeneratedTrack, buildSampleDeviationTrack, parseTrack, decisionPoint } from '../../core/trajectory';
import { thresholdElevation, thresholdX } from '../../core/geometry';
import { drawLineChart } from '../charts';
import type { TrackPoint } from '../../core/types';

export function mountRoutePage(root: HTMLElement, api: ShellApi): () => void {
  const p = store.project;
  const route = p.route;
  const topCanvas = h('canvas', { style: 'height:300px' }) as HTMLCanvasElement;
  const profCanvas = h('canvas', { style: 'height:300px' }) as HTMLCanvasElement;
  const metrics = h('div', { class: 'stat-grid' });

  function getTracks(): { ideal: TrackPoint[]; active: TrackPoint[]; name: string } {
    const ideal = buildGeneratedTrack(p.airport, route).points;
    if (route.activeSource === 'imported' && route.importedTrack) {
      return { ideal, active: route.importedTrack.points, name: route.importedTrack.name };
    }
    return { ideal, active: ideal, name: '理想下滑道' };
  }

  function draw(): void {
    const { ideal, active } = getTracks();
    const tx = thresholdX(p.airport.runway);
    const tz = thresholdElevation(p.airport.runway);
    const toTop = (pts: TrackPoint[]) => pts.map((q) => ({ x: q.x, y: q.y }));
    const toProf = (pts: TrackPoint[]) =>
      pts.map((q) => ({ x: Math.max(-300, tx - q.x), y: q.z - tz }));

    drawLineChart(topCanvas, {
      series: [
        { name: '理想', color: '#46d6ff', points: toTop(ideal) },
        ...(active !== ideal ? [{ name: '实际/导入', color: '#ffc24b', points: toTop(active) }] : []),
      ],
      xLabel: '纵向 x (m，入口为 ' + tx + ')', yLabel: '侧向 y (m)', height: 300,
    });
    drawLineChart(profCanvas, {
      series: [
        { name: '理想剖面', color: '#46d6ff', points: toProf(ideal) },
        ...(active !== ideal ? [{ name: '实际剖面', color: '#ffc24b', points: toProf(active) }] : []),
      ],
      xLabel: '距入口距离 (m)', yLabel: '相对入口高 (m)', height: 300,
      hLines: [route.decisionHeightM],
    });

    // 偏差统计
    let maxLat = 0;
    let maxVert = 0;
    const idealAt = (x: number) => tz + route.thresholdCrossingHeightM + Math.tan((route.glideSlopeDeg * Math.PI) / 180) * (tx - x);
    for (const q of active) {
      maxLat = Math.max(maxLat, Math.abs(q.y));
      maxVert = Math.max(maxVert, Math.abs(q.z - idealAt(q.x)));
    }
    const dp = decisionPoint(p.airport, route);
    metrics.innerHTML = '';
    const stats = [
      ['航迹点数', String(active.length), 'cyan'],
      ['最大侧向偏差', maxLat.toFixed(1) + ' m', maxLat > 60 ? 'bad' : maxLat > 25 ? 'warn' : 'good'],
      ['最大垂直偏差', maxVert.toFixed(1) + ' m', maxVert > 30 ? 'bad' : maxVert > 12 ? 'warn' : 'good'],
      ['决断点距入口', Math.max(0, tx - dp.x).toFixed(0) + ' m', ''],
      ['决断高 DH', route.decisionHeightM + ' m', 'warn'],
      ['入口飞越高 TCH', route.thresholdCrossingHeightM + ' m', ''],
    ] as const;
    for (const [label, value, tone] of stats) {
      metrics.appendChild(h('div', { class: 'stat' }, h('div', { class: 'stat-label' }, label), h('div', { class: `stat-value ${tone}` }, value)));
    }
  }
  setTimeout(draw, 30);
  const ro = new ResizeObserver(() => draw());
  ro.observe(topCanvas);
  ro.observe(profCanvas);

  function commit(): void {
    store.update(() => {});
    draw();
  }

  const genCard = card('下滑道生成参数',
    h('div', { class: 'row wrap' },
      numberField({ label: '下滑角', value: route.glideSlopeDeg, step: 0.1, min: 1.5, max: 6, unit: '°', onChange: (v) => { route.glideSlopeDeg = v; commit(); } }),
      numberField({ label: '决断高 DH', value: route.decisionHeightM, step: 5, unit: 'm', onChange: (v) => { route.decisionHeightM = v; commit(); } }),
      numberField({ label: '入口飞越高 TCH', value: route.thresholdCrossingHeightM, step: 1, unit: 'm', onChange: (v) => { route.thresholdCrossingHeightM = v; commit(); } }),
    ),
    h('div', { class: 'row wrap' },
      numberField({ label: '最后进近长度', value: route.finalLengthM, step: 500, unit: 'm', onChange: (v) => { route.finalLengthM = v; commit(); } }),
      numberField({ label: '采样间隔', value: route.sampleSpacingM, step: 10, min: 10, unit: 'm', onChange: (v) => { route.sampleSpacingM = v; commit(); } }),
    ),
    h('div', { class: 'muted small' }, '几何关系：z(x)=入口标高+TCH+tan(下滑角)·(入口x−x)；DH 决定决断点位置。'),
  );

  const ioCard = card('航迹来源 / 手飞偏差轨迹',
    selectField({
      label: '当前使用航迹', value: route.activeSource,
      options: [{ value: 'generated', label: '生成的理想下滑道' }, { value: 'imported', label: route.importedTrack ? '导入/样例偏差轨迹' : '导入轨迹（暂无）' }],
      onChange: (v) => { route.activeSource = v; commit(); },
    }),
    h('div', { class: 'btn-row' },
      btn('生成样例手飞偏差轨迹', () => {
        route.importedTrack = buildSampleDeviationTrack(p.airport, route);
        route.activeSource = 'imported';
        commit();
        api.toast('已生成一条确定性手飞偏差轨迹', 'ok');
      }, { primary: true }),
      btn('导入 JSON/CSV 轨迹', async () => {
        const f = await pickFile('.json,.csv');
        if (!f) return;
        try {
          const fmt = f.name.toLowerCase().endsWith('.csv') ? 'csv' : 'json';
          const tr = parseTrack({ text: f.text, format: fmt, name: f.name }, p.airport);
          route.importedTrack = tr;
          route.activeSource = 'imported';
          commit();
          api.toast(`已导入轨迹「${tr.name}」 ${tr.points.length} 点`, 'ok');
        } catch (e) {
          api.toast('轨迹导入失败：' + (e as Error).message, 'err');
        }
      }),
      btn('下载轨迹模板 CSV', () => {
        downloadText('track-template.csv', 'distanceM,lateralM,heightAglM\n12000,0,645\n6000,120,330\n3000,-40,172\n1000,18,68\n200,0,25\n', 'text/csv');
      }),
      btn('导出当前航迹 JSON', () => {
        const { active, name } = getTracks();
        downloadText('track.json', JSON.stringify({ name, points: active }, null, 2));
      }),
    ),
    h('div', { class: 'muted small' },
      'CSV 支持 distanceM,lateralM,heightAglM（入口前距离/侧偏/相对入口高），或绝对 x,y,z 表头。'),
  );

  const chartsCard = card('航迹俯视与垂直剖面',
    metrics,
    h('div', { class: 'ctrl-label mt12' }, '俯视（x 纵向 / y 侧向）'),
    topCanvas,
    h('div', { class: 'ctrl-label mt12' }, '垂直剖面（琥珀色虚线为 DH）'),
    profCanvas,
  );

  root.appendChild(h('div', { class: 'page-grid grid-28' },
    h('div', { class: 'scroll-col' }, genCard, ioCard),
    h('div', { class: 'scroll-col' }, chartsCard),
  ));

  return () => ro.disconnect();
}
