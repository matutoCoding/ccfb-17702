import type { Vec3 } from './types';

export const DEG2RAD = Math.PI / 180;
export const RAD2DEG = 180 / Math.PI;

export const clamp = (v: number, lo: number, hi: number): number =>
  v < lo ? lo : v > hi ? hi : v;

export const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;

export function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

export const degToRad = (d: number): number => d * DEG2RAD;
export const radToDeg = (r: number): number => r * RAD2DEG;

export function dist3(a: Vec3, b: Vec3): number {
  return Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
}

/** 水平距离 */
export function horizDist(a: Vec3, b: Vec3): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

/**
 * 视线几何仰角（度）：观察者 o 看目标 t，相对当地水平面。
 * 这是 PAPI 判读的唯一角度来源。
 */
export function elevationAngleDeg(observer: Vec3, target: Vec3): number {
  const dz = observer.z - target.z;
  const h = horizDist(observer, target);
  if (h < 1e-9) return dz >= 0 ? 90 : -90;
  return radToDeg(Math.atan2(dz, h));
}

/** domain 方位角（度），atan2(y, x)，范围 [-180,180] */
export function azimuthDeg(from: Vec3, to: Vec3): number {
  return radToDeg(Math.atan2(to.y - from.y, to.x - from.x));
}

export function wrapAngleDeg(a: number): number {
  let x = a % 360;
  if (x > 180) x -= 360;
  if (x < -180) x += 360;
  return x;
}

/** 可复现的 mulberry32 随机数（测试数据/地形用，避免每次漂移） */
export function seededRng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** 一维平滑噪声（多个正弦叠加的确定性值噪声近似），用于样例偏差轨迹 */
export function smoothNoise1(x: number, seed = 0): number {
  return (
    Math.sin(x * 0.0017 + seed * 12.9898) * 0.55 +
    Math.sin(x * 0.0041 + seed * 4.1414) * 0.3 +
    Math.sin(x * 0.0093 + seed * 7.7) * 0.15
  );
}

export function hexToRgb01(hex: string): [number, number, number] {
  let h = hex.replace('#', '').trim();
  if (h.length === 3) h = h.split('').map((c) => c + c).join('');
  const n = parseInt(h, 16);
  if (Number.isNaN(n) || h.length !== 6) return [1, 1, 1];
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}

export function rgbToCss(c: [number, number, number], alpha = 1): string {
  const r = Math.round(clamp(c[0], 0, 1) * 255);
  const g = Math.round(clamp(c[1], 0, 1) * 255);
  const b = Math.round(clamp(c[2], 0, 1) * 255);
  return `rgba(${r},${g},${b},${alpha})`;
}

/** 线性重采样折线（按弧长），返回等间距点 */
export function resamplePolyline(points: Vec3[], spacingM: number): Vec3[] {
  if (points.length < 2) return points.slice();
  const out: Vec3[] = [points[0]];
  const total = polylineLength(points);
  let cursor = spacingM;
  while (cursor < total) {
    const s = sampleAtArcLength(points, cursor, total);
    if (s) out.push(s.position);
    cursor += spacingM;
  }
  const last = points[points.length - 1];
  if (dist3(out[out.length - 1], last) > 1e-6) out.push(last);
  return out;
}

/** 按绝对弧长取折线位置/切向 */
export function sampleAtArcLength(
  points: Vec3[],
  distance: number,
  total?: number,
): { position: Vec3; tangent: Vec3 } | null {
  if (points.length === 0) return null;
  if (points.length === 1) return { position: points[0], tangent: { x: 1, y: 0, z: 0 } };
  const lenTotal = total ?? polylineLength(points);
  let target = clamp(distance, 0, lenTotal);
  for (let i = 0; i < points.length - 1; i++) {
    const a = points[i];
    const b = points[i + 1];
    const l = dist3(a, b);
    if (target <= l || i === points.length - 2) {
      const k = l < 1e-9 ? 0 : clamp(target / l, 0, 1);
      const position = {
        x: lerp(a.x, b.x, k),
        y: lerp(a.y, b.y, k),
        z: lerp(a.z, b.z, k),
      };
      const tangent =
        l < 1e-9
          ? { x: 1, y: 0, z: 0 }
          : { x: (b.x - a.x) / l, y: (b.y - a.y) / l, z: (b.z - a.z) / l };
      return { position, tangent };
    }
    target -= l;
  }
  const a = points[points.length - 2];
  const b = points[points.length - 1];
  const l = dist3(a, b) || 1;
  return { position: b, tangent: { x: (b.x - a.x) / l, y: (b.y - a.y) / l, z: (b.z - a.z) / l } };
}

export function polylineLength(points: Vec3[]): number {
  let L = 0;
  for (let i = 1; i < points.length; i++) L += dist3(points[i - 1], points[i]);
  return L;
}

/** 按弧长分数 t(0..1) 取折线上的位置与切向 */
export function samplePolylineAtFraction(
  points: Vec3[],
  t: number,
): { position: Vec3; tangent: Vec3 } | null {
  if (points.length === 0) return null;
  if (points.length === 1) return { position: points[0], tangent: { x: 1, y: 0, z: 0 } };
  const total = polylineLength(points);
  let target = clamp(t, 0, 1) * total;
  for (let i = 0; i < points.length - 1; i++) {
    const a = points[i];
    const b = points[i + 1];
    const l = dist3(a, b);
    if (target <= l || i === points.length - 2) {
      const k = l < 1e-9 ? 0 : clamp(target / l, 0, 1);
      const position = {
        x: lerp(a.x, b.x, k),
        y: lerp(a.y, b.y, k),
        z: lerp(a.z, b.z, k),
      };
      const tangent =
        l < 1e-9
          ? { x: 1, y: 0, z: 0 }
          : { x: (b.x - a.x) / l, y: (b.y - a.y) / l, z: (b.z - a.z) / l };
      return { position, tangent };
    }
    target -= l;
  }
  const a = points[points.length - 2];
  const b = points[points.length - 1];
  const l = dist3(a, b) || 1;
  return { position: b, tangent: { x: (b.x - a.x) / l, y: (b.y - a.y) / l, z: (b.z - a.z) / l } };
}
