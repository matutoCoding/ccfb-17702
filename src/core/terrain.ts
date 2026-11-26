import type { ElevationGrid, TerrainConfig } from './types';
import { clamp, lerp, seededRng } from './math';

/** 双线性采样高程网格；越界返回边界值 */
export function sampleGrid(grid: ElevationGrid, x: number, y: number): number {
  const fx = clamp((x - grid.minX) / (grid.maxX - grid.minX), 0, 1) * (grid.cols - 1);
  const fy = clamp((y - grid.minY) / (grid.maxY - grid.minY), 0, 1) * (grid.rows - 1);
  const x0 = Math.floor(fx);
  const y0 = Math.floor(fy);
  const x1 = Math.min(grid.cols - 1, x0 + 1);
  const y1 = Math.min(grid.rows - 1, y0 + 1);
  const tx = fx - x0;
  const ty = fy - y0;
  const h = (ix: number, iy: number) => grid.heights[iy * grid.cols + ix] ?? 0;
  const a = lerp(h(x0, y0), h(x1, y0), tx);
  const b = lerp(h(x0, y1), h(x1, y1), tx);
  return lerp(a, b, ty);
}

/**
 * 取某点地面标高：优先导入网格；否则用程序化起伏。
 * 机场核心区（跑道带）被压平到机场基准标高附近，避免跑道悬空。
 */
export function groundElevation(
  terrain: TerrainConfig,
  airportElevationM: number,
  x: number,
  y: number,
): number {
  if (terrain.source === 'imported' && terrain.grid) {
    return sampleGrid(terrain.grid, x, y);
  }
  // 程序化：远近起伏的丘陵，跑道带压平
  const r = terrain.reliefM;
  const rolling =
    Math.sin(x * 0.0009 + 1.7) * Math.cos(y * 0.0011 - 0.6) * 0.6 +
    Math.sin(x * 0.0023 + y * 0.0017) * 0.25 +
    Math.cos(x * 0.0041 - y * 0.0033) * 0.15;
  const distFromStrip = Math.max(0, Math.abs(y) - 250);
  const flatten = clamp(distFromStrip / 1200, 0, 1);
  const farRise = clamp((-x - 3000) / 6000, 0, 1) * r * 0.8; // 五边远端略高
  const hills = rolling * r * flatten + farRise * flatten;
  return airportElevationM - 4 + hills;
}

/** 生成确定性的测试高程网格（周边山地），中心走廊压平 */
export function createSampleGrid(
  cols = 96,
  rows = 96,
  minX = -9000,
  maxX = 6000,
  minY = -7500,
  maxY = 7500,
  baseElev = 430,
  seed = 20261127,
): ElevationGrid {
  const rng = seededRng(seed);
  // 低频随机控制点 -> 简单双线性上采样，得到连绵山体
  const lowCols = 10;
  const lowRows = 10;
  const low: number[] = [];
  for (let i = 0; i < lowCols * lowRows; i++) low.push((rng() - 0.35) * 260);
  const lowSample = (u: number, v: number): number => {
    const fx = clamp(u, 0, 0.99999) * (lowCols - 1);
    const fy = clamp(v, 0, 0.99999) * (lowRows - 1);
    const x0 = Math.floor(fx);
    const y0 = Math.floor(fy);
    const tx = fx - x0;
    const ty = fy - y0;
    const h = (ix: number, iy: number) => low[iy * lowCols + ix];
    return lerp(lerp(h(x0, y0), h(x0 + 1, y0), tx), lerp(h(x0, y0 + 1), h(x0 + 1, y0 + 1), tx), ty);
  };

  const heights: number[] = new Array(cols * rows);
  for (let j = 0; j < rows; j++) {
    for (let i = 0; i < cols; i++) {
      const u = i / (cols - 1);
      const v = j / (rows - 1);
      const x = lerp(minX, maxX, u);
      const y = lerp(minY, maxY, v);
      let h = baseElev + lowSample(u, v);
      // 跑道/进近走廊压平
      const lateral = Math.max(0, Math.abs(y) - 220);
      const lateralK = clamp(lateral / 1400, 0, 1);
      const alongGuard = x > -6000 && x < 4000 ? 1 : clamp(1 - (Math.abs(x) - 5000) / 4000, 0, 1);
      const flatten = 1 - lateralK * alongGuard;
      const flat = baseElev - 4 + Math.sin(x * 0.01) * 0.4;
      h = lerp(h, flat, clamp(flatten, 0, 1));
      heights[j * cols + i] = h;
    }
  }
  return { cols, rows, minX, maxX, minY, maxY, heights };
}

/**
 * 解析导入的高程数据。支持：
 * 1) JSON ElevationGrid（含 cols/rows/minX.../heights）
 * 2) 二维数组 number[][]（规则网格，覆盖默认范围）
 * 3) CSV 文本（每行若干逗号/空白分隔高程，行=rows）
 */
export function parseElevationImport(
  text: string,
  format: 'json' | 'csv',
  bounds?: { minX: number; maxX: number; minY: number; maxY: number },
): ElevationGrid {
  if (format === 'json') {
    const data = JSON.parse(text);
    if (Array.isArray(data)) {
      const rows = data.length;
      const cols = Array.isArray(data[0]) ? data[0].length : 0;
      if (!rows || !cols) throw new Error('二维数组为空或不规则');
      const heights: number[] = [];
      for (const row of data) for (const v of row) heights.push(Number(v));
      return {
        cols,
        rows,
        minX: bounds?.minX ?? -5000,
        maxX: bounds?.maxX ?? 5000,
        minY: bounds?.minY ?? -5000,
        maxY: bounds?.maxY ?? 5000,
        heights,
      };
    }
    const g = data as ElevationGrid;
    if (!g.cols || !g.rows || !Array.isArray(g.heights)) throw new Error('JSON 缺少 cols/rows/heights');
    return {
      cols: g.cols,
      rows: g.rows,
      minX: g.minX ?? -5000,
      maxX: g.maxX ?? 5000,
      minY: g.minY ?? -5000,
      maxY: g.maxY ?? 5000,
      heights: g.heights.map(Number),
    };
  }
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const matrix = lines.map((l) => l.split(/[,\s;]+/).filter(Boolean).map(Number));
  const rows = matrix.length;
  const cols = matrix[0]?.length ?? 0;
  if (!rows || !cols) throw new Error('CSV 未解析到高程');
  const heights: number[] = [];
  for (const row of matrix) {
    if (row.length !== cols) throw new Error('CSV 行列数不一致');
    for (const v of row) {
      if (!Number.isFinite(v)) throw new Error('CSV 含非数值高程');
      heights.push(v);
    }
  }
  return {
    cols,
    rows,
    minX: bounds?.minX ?? -5000,
    maxX: bounds?.maxX ?? 5000,
    minY: bounds?.minY ?? -5000,
    maxY: bounds?.maxY ?? 5000,
    heights,
  };
}
