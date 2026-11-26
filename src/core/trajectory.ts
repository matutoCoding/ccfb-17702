import type { AirportProfile, DeviationTrack, RouteConfig, TrackPoint, Vec3 } from './types';
import { degToRad, seededRng, smoothNoise1 } from './math';
import { thresholdElevation, thresholdX } from './geometry';

/** 按下滑角 + 入口飞越高度生成理想下滑航迹，并给出决断点 */
export function buildGeneratedTrack(airport: AirportProfile, route: RouteConfig): DeviationTrack {
  const rw = airport.runway;
  const tx = thresholdX(rw);
  const tz = thresholdElevation(rw);
  const tan = Math.tan(degToRad(route.glideSlopeDeg));
  const xStart = tx - route.finalLengthM;
  const xEnd = tx + 300;

  const points: TrackPoint[] = [];
  const step = route.sampleSpacingM;
  for (let x = xStart; x <= xEnd + 1e-6; x += step) {
    // 直线下滑：入口处高 TCH，越往远端(x 越小)越高
    const z = tz + route.thresholdCrossingHeightM + tan * (tx - x);
    points.push({ x, y: 0, z });
  }
  const lastX = xEnd;
  points.push({ x: lastX, y: 0, z: tz + route.thresholdCrossingHeightM + tan * (tx - lastX) });
  return { name: `理想 ${route.glideSlopeDeg.toFixed(1)}° 下滑道`, source: 'generated-sample', points };
}

/** 决断点位置（DH 相对入口标高） */
export function decisionPoint(airport: AirportProfile, route: RouteConfig): Vec3 {
  const tz = thresholdElevation(airport.runway);
  const tx = thresholdX(airport.runway);
  const tan = Math.tan(degToRad(route.glideSlopeDeg));
  const x = tx - (route.decisionHeightM - route.thresholdCrossingHeightM) / tan;
  return { x, y: 0, z: tz + route.decisionHeightM };
}

/**
 * 生成一条确定性的“手飞偏差轨迹”：在理想下滑道上叠加横向/垂直偏差，
 * 偏差沿距离平滑变化，模拟飞行员修修正。
 */
export function buildSampleDeviationTrack(airport: AirportProfile, route: RouteConfig): DeviationTrack {
  const ideal = buildGeneratedTrack(airport, route);
  const rng = seededRng(7788);
  const pts = ideal.points.map((p, i) => {
    const dToThr = thresholdX(airport.runway) - p.x; // 入口前距离（可负）
    // 越接近入口偏差总体收敛，但保留一段明显的偏左/偏低再修正
    const closeness = Math.max(0, Math.min(1, dToThr / route.finalLengthM));
    const lateral =
      smoothNoise1(p.x, 3) * 90 * (0.4 + 0.6 * closeness) +
      Math.sin(i * 0.35) * 12 +
      (dToThr > 1500 && dToThr < 4000 ? 60 * Math.sin(((dToThr - 1500) / 2500) * Math.PI) : 0);
    const vertical =
      smoothNoise1(p.x, 11) * 26 * (0.5 + 0.5 * closeness) +
      (dToThr > 800 && dToThr < 2600 ? -18 * Math.sin(((dToThr - 800) / 1800) * Math.PI) : 0) +
      (rng() - 0.5) * 2;
    return { x: p.x, y: p.y + lateral, z: p.z + vertical };
  });
  return { name: '样例手飞偏差轨迹 ZULN-36R', source: 'generated-sample', points: pts };
}

/** 当前应使用的航迹 */
export function selectActiveTrack(route: RouteConfig, airport: AirportProfile): DeviationTrack {
  if (route.activeSource === 'imported' && route.importedTrack && route.importedTrack.points.length >= 2) {
    return route.importedTrack;
  }
  return buildGeneratedTrack(airport, route);
}

export interface ParsedTrackInput {
  text: string;
  format: 'json' | 'csv';
  name?: string;
}

/**
 * 解析导入轨迹。
 * JSON: { name?, points:[{x,y,z}] } 或 [{x,y,z}]
 * CSV 支持表头：
 *   x,y,z（机场局部米制，z 绝对标高）
 *   distanceM,lateralM,heightAglM（入口前距离 / 侧偏 / 相对入口标高的高）
 */
export function parseTrack(
  input: ParsedTrackInput,
  airport: AirportProfile,
): DeviationTrack {
  const tx = thresholdX(airport.runway);
  const tz = thresholdElevation(airport.runway);

  if (input.format === 'json') {
    const data = JSON.parse(input.text);
    const arr: unknown[] = Array.isArray(data) ? data : data.points;
    if (!Array.isArray(arr) || arr.length < 2) throw new Error('轨迹至少需要 2 个点');
    const points: TrackPoint[] = arr.map((raw: any) => {
      if (typeof raw.x === 'number' && typeof raw.y === 'number' && typeof raw.z === 'number') {
        return { x: raw.x, y: raw.y, z: raw.z };
      }
      if (raw.distanceM != null || raw.d != null) {
        const d = Number(raw.distanceM ?? raw.d);
        const lat = Number(raw.lateralM ?? raw.y ?? raw.offset ?? 0);
        const h = Number(raw.heightAglM ?? raw.height ?? raw.z ?? 0);
        return { x: tx - d, y: lat, z: tz + h };
      }
      throw new Error('无法识别的轨迹点字段');
    });
    return {
      name: input.name ?? data.name ?? '导入轨迹',
      source: 'imported',
      points,
    };
  }

  const lines = input.text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  if (lines.length < 2) throw new Error('CSV 内容不足');
  const header = lines[0].split(/[,\s;]+/).map((h) => h.trim());
  const hasHeader = /[a-zA-Z]/.test(header.join(''));
  const rows = (hasHeader ? lines.slice(1) : lines).map((l) =>
    l.split(/[,\s;]+/).filter(Boolean).map(Number),
  );

  const idx = (names: string[], fallback: number) => {
    if (!hasHeader) return fallback;
    const i = header.findIndex((h) => names.includes(h.toLowerCase()));
    return i >= 0 ? i : fallback;
  };
  const iDist = idx(['distancem', 'distance', 'd'], 0);
  const iLat = idx(['lateralm', 'lateral', 'offset', 'y'], 1);
  const iH = idx(['heightaglm', 'height', 'h', 'z'], 2);
  const absolute = hasHeader && header.some((h) => h.toLowerCase() === 'x');

  const points: TrackPoint[] = rows.map((r) => {
    if (absolute) {
      const ix = idx(['x'], 0);
      const iy = idx(['y'], 1);
      const iz = idx(['z'], 2);
      return { x: r[ix], y: r[iy], z: r[iz] };
    }
    const d = r[iDist];
    const lat = r[iLat] ?? 0;
    const h = r[iH] ?? 0;
    return { x: tx - d, y: lat, z: tz + h };
  });
  if (points.length < 2) throw new Error('CSV 轨迹点不足');
  return { name: input.name ?? '导入 CSV 轨迹', source: 'imported', points };
}
