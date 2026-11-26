import type { DistributionProfile } from '../core/types';

function setupCanvas(canvas: HTMLCanvasElement, cssHeight = 260): { ctx: CanvasRenderingContext2D; w: number; h: number } {
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const w = canvas.clientWidth || canvas.parentElement?.clientWidth || 600;
  const h = canvas.clientHeight || cssHeight;
  canvas.width = Math.round(w * dpr);
  canvas.height = Math.round(h * dpr);
  canvas.style.height = `${h}px`;
  const ctx = canvas.getContext('2d')!;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, w, h);
  return { ctx, w, h };
}

export interface LineSeries {
  name: string;
  color: string;
  points: { x: number; y: number }[];
  step?: boolean;
  width?: number;
}

export function drawLineChart(
  canvas: HTMLCanvasElement,
  opts: {
    series: LineSeries[];
    xLabel?: string;
    yLabel?: string;
    height?: number;
    yMin?: number;
    yMax?: number;
    xReverse?: boolean;
    hLines?: number[];
  },
): void {
  const { ctx, w, h } = setupCanvas(canvas, opts.height ?? 280);
  const padL = 52;
  const padR = 16;
  const padT = 16;
  const padB = 48;
  const pw = w - padL - padR;
  const ph = h - padT - padB;

  const allX = opts.series.flatMap((s) => s.points.map((p) => p.x));
  const allY = opts.series.flatMap((s) => s.points.map((p) => p.y));
  if (allX.length === 0) {
    ctx.fillStyle = '#5f739a';
    ctx.font = '13px sans-serif';
    ctx.fillText('暂无数据', w / 2 - 30, h / 2);
    return;
  }
  let xmin = Math.min(...allX);
  let xmax = Math.max(...allX);
  let ymin = opts.yMin ?? Math.min(0, ...allY);
  let ymax = opts.yMax ?? Math.max(1, ...allY);
  if (xmin === xmax) xmax = xmin + 1;
  if (ymin === ymax) {
    const c = ymin;
    const half = Math.max(1, Math.abs(c) * 0.15);
    ymin = opts.yMin ?? c - half;
    ymax = opts.yMax ?? c + half;
  } else if (opts.yMin == null && opts.yMax == null) {
    const pad = (ymax - ymin) * 0.08;
    ymin -= pad;
    ymax += pad;
  }

  const X = (x: number) => padL + ((x - xmin) / (xmax - xmin)) * pw;
  const Y = (y: number) => padT + ph - ((y - ymin) / (ymax - ymin)) * ph;

  // 网格 + y 刻度
  ctx.strokeStyle = 'rgba(36,54,86,0.7)';
  ctx.fillStyle = '#8ea3c8';
  ctx.font = '11px ui-monospace, monospace';
  ctx.lineWidth = 1;
  const ticks = 5;
  for (let i = 0; i <= ticks; i++) {
    const yv = ymin + ((ymax - ymin) * i) / ticks;
    const yy = Y(yv);
    ctx.beginPath();
    ctx.moveTo(padL, yy);
    ctx.lineTo(padL + pw, yy);
    ctx.stroke();
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    ctx.fillText(formatNum(yv), padL - 7, yy);
  }
  // x 刻度
  for (let i = 0; i <= 6; i++) {
    const xv = xmin + ((xmax - xmin) * i) / 6;
    const xx = X(xv);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    ctx.fillText(formatNum(xv), xx, padT + ph + 7);
  }
  // 参考水平线
  if (opts.hLines) {
    for (const hv of opts.hLines) {
      if (hv < ymin || hv > ymax) continue;
      ctx.strokeStyle = 'rgba(255,194,75,0.5)';
      ctx.setLineDash([5, 4]);
      ctx.beginPath();
      ctx.moveTo(padL, Y(hv));
      ctx.lineTo(padL + pw, Y(hv));
      ctx.stroke();
      ctx.setLineDash([]);
    }
  }
  // 轴标签
  ctx.fillStyle = '#5f739a';
  ctx.font = '12px sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'alphabetic';
  if (opts.xLabel) ctx.fillText(opts.xLabel, padL + pw / 2, h - 10);
  if (opts.yLabel) {
    ctx.save();
    ctx.translate(13, padT + ph / 2);
    ctx.rotate(-Math.PI / 2);
    ctx.fillText(opts.yLabel, 0, 0);
    ctx.restore();
  }

  // 曲线
  for (const s of opts.series) {
    if (s.points.length === 0) continue;
    ctx.strokeStyle = s.color;
    ctx.lineWidth = s.width ?? 2;
    ctx.lineJoin = 'round';
    ctx.beginPath();
    s.points.forEach((p, i) => {
      const xx = X(p.x);
      const yy = Y(p.y);
      if (i === 0) ctx.moveTo(xx, yy);
      else if (s.step) {
        const prev = s.points[i - 1];
        ctx.lineTo(xx, Y(prev.y));
        ctx.lineTo(xx, yy);
      } else ctx.lineTo(xx, yy);
    });
    ctx.stroke();
    // 点
    ctx.fillStyle = s.color;
    for (const p of s.points) {
      ctx.beginPath();
      ctx.arc(X(p.x), Y(p.y), 2.4, 0, Math.PI * 2);
      ctx.fill();
    }
  }
}

export function drawHeatmap(
  canvas: HTMLCanvasElement,
  opts: { rows: number[]; cols: number[]; values: number[][]; colorLow?: string; colorHigh?: string; label?: (v: number) => string },
): void {
  const { ctx, w, h } = setupCanvas(canvas, 300);
  const padL = 70;
  const padB = 46;
  const padT = 10;
  const padR = 14;
  const pw = w - padL - padR;
  const ph = h - padT - padB;
  const nr = opts.rows.length;
  const nc = opts.cols.length;
  const cw = pw / nc;
  const ch = ph / nr;
  let vmin = Infinity;
  let vmax = -Infinity;
  for (const row of opts.values) for (const v of row) {
    vmin = Math.min(vmin, v);
    vmax = Math.max(vmax, v);
  }
  if (!Number.isFinite(vmin)) {
    vmin = 0;
    vmax = 1;
  }
  if (vmin === vmax) vmax = vmin + 1;

  for (let r = 0; r < nr; r++) {
    for (let c = 0; c < nc; c++) {
      const v = opts.values[r][c];
      const t = (v - vmin) / (vmax - vmin);
      // 红 -> 黄 -> 绿
      const hue = t * 130;
      ctx.fillStyle = `hsl(${hue}, 70%, ${28 + t * 18}%)`;
      ctx.fillRect(padL + c * cw + 1, padT + r * ch + 1, cw - 2, ch - 2);
      if (cw > 34 && ch > 20) {
        ctx.fillStyle = '#eaf2ff';
        ctx.font = '11px ui-monospace, monospace';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(opts.label ? opts.label(v) : String(v), padL + c * cw + cw / 2, padT + r * ch + ch / 2);
      }
    }
  }
  ctx.fillStyle = '#8ea3c8';
  ctx.font = '11px ui-monospace, monospace';
  ctx.textAlign = 'right';
  ctx.textBaseline = 'middle';
  opts.rows.forEach((rv, r) => ctx.fillText(formatNum(rv), padL - 7, padT + r * ch + ch / 2));
  ctx.textAlign = 'center';
  ctx.textBaseline = 'top';
  opts.cols.forEach((cv, c) => {
    if (nc > 10 && c % 2 === 1) return;
    ctx.fillText(formatNum(cv), padL + c * cw + cw / 2, padT + ph + 7);
  });
  ctx.fillStyle = '#5f739a';
  ctx.font = '12px sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'alphabetic';
  ctx.fillText('距入口距离 (m) →', padL + pw / 2, h - 8);
  ctx.save();
  ctx.translate(14, padT + ph / 2);
  ctx.rotate(-Math.PI / 2);
  ctx.fillText('高度偏差 (m)', 0, 0);
  ctx.restore();
}

export function drawDistribution(canvas: HTMLCanvasElement, profile: DistributionProfile, color = '#46d6ff'): void {
  const { ctx, w, h } = setupCanvas(canvas, 110);
  const padL = 34;
  const padR = 8;
  const padT = 8;
  const padB = 20;
  const pw = w - padL - padR;
  const ph = h - padT - padB;
  const maxA = 60;
  const X = (a: number) => padL + (Math.min(a, maxA) / maxA) * pw;
  const Y = (f: number) => padT + ph - f * ph;
  ctx.strokeStyle = 'rgba(36,54,86,.8)';
  ctx.fillStyle = '#5f739a';
  ctx.font = '10px ui-monospace, monospace';
  for (let f = 0; f <= 1; f += 0.5) {
    ctx.beginPath();
    ctx.moveTo(padL, Y(f));
    ctx.lineTo(padL + pw, Y(f));
    ctx.stroke();
    ctx.textAlign = 'right';
    ctx.fillText(f.toFixed(1), padL - 4, Y(f) + 3);
  }
  ctx.textAlign = 'center';
  for (let a = 0; a <= maxA; a += 15) ctx.fillText(`${a}°`, X(a), padT + ph + 12);

  ctx.beginPath();
  profile.points.forEach((p, i) => {
    const xx = X(p.angleDeg);
    const yy = Y(p.factor);
    if (i === 0) ctx.moveTo(xx, yy);
    else ctx.lineTo(xx, yy);
  });
  ctx.strokeStyle = color;
  ctx.lineWidth = 2;
  ctx.stroke();
  ctx.lineTo(X(profile.points[profile.points.length - 1].angleDeg), Y(0));
  ctx.lineTo(X(0), Y(0));
  ctx.closePath();
  ctx.fillStyle = color + '22';
  ctx.fill();
}

function formatNum(v: number): string {
  if (!Number.isFinite(v)) return '∞';
  if (Math.abs(v) >= 1000) return (v / 1000).toFixed(v % 1000 === 0 ? 0 : 1) + 'k';
  if (Math.abs(v) >= 10) return v.toFixed(0);
  return v.toFixed(1);
}
