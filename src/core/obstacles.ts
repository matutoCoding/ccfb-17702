import type { LampInstance, Obstacle, Vec3 } from './types';
import { azimuthDeg, clamp, wrapAngleDeg } from './math';

/** 把障碍物解析成若干包围体（渲染与遮挡查询共用，保证“所见即所算”） */
export type Volume =
  | { type: 'sphere'; center: Vec3; radius: number; part: string }
  | { type: 'cylinderZ'; cx: number; cy: number; radius: number; zMin: number; zMax: number; part: string }
  | { type: 'capsule'; a: Vec3; b: Vec3; radius: number; part: string };

export function obstacleBaseZ(o: Obstacle, groundFn: (x: number, y: number) => number): number {
  return o.baseZ ?? groundFn(o.x, o.y);
}

export function buildVolumes(o: Obstacle, baseZ: number): Volume[] {
  const vols: Volume[] = [];
  if (o.kind === 'tree') {
    const trunkH = o.heightM * 0.45;
    vols.push({
      type: 'cylinderZ',
      cx: o.x,
      cy: o.y,
      radius: Math.max(0.25, o.radiusM * 0.12),
      zMin: baseZ,
      zMax: baseZ + trunkH,
      part: '树干',
    });
    vols.push({
      type: 'sphere',
      center: { x: o.x, y: o.y, z: baseZ + o.heightM * 0.62 },
      radius: o.radiusM,
      part: '树冠',
    });
  } else if (o.kind === 'crane') {
    const w = o.mastWidthM ?? 2.5;
    vols.push({
      type: 'cylinderZ',
      cx: o.x,
      cy: o.y,
      radius: w / 1.6,
      zMin: baseZ,
      zMax: baseZ + o.heightM,
      part: '塔身',
    });
    const jib = o.jibLengthM ?? 40;
    const az = ((o.jibAzimuthDeg ?? 90) * Math.PI) / 180;
    const top = baseZ + o.heightM;
    const a: Vec3 = { x: o.x, y: o.y, z: top };
    const b: Vec3 = {
      x: o.x + Math.cos(az) * jib,
      y: o.y + Math.sin(az) * jib,
      z: top,
    };
    vols.push({ type: 'capsule', a, b, radius: 2.2, part: '大臂' });
    // 平衡臂（反方向短一些）
    const b2: Vec3 = {
      x: o.x - Math.cos(az) * jib * 0.35,
      y: o.y - Math.sin(az) * jib * 0.35,
      z: top,
    };
    vols.push({ type: 'capsule', a, b: b2, radius: 2.2, part: '平衡臂' });
  } else {
    // building：近似圆柱包围
    vols.push({
      type: 'cylinderZ',
      cx: o.x,
      cy: o.y,
      radius: o.radiusM,
      zMin: baseZ,
      zMax: baseZ + o.heightM,
      part: '楼体',
    });
  }
  return vols;
}

/** 线段 A->B 与球相交，返回最近 t∈[0,1]（且在 B 之前），否则 null */
function segmentSphere(A: Vec3, B: Vec3, c: Vec3, r: number): number | null {
  const dx = B.x - A.x;
  const dy = B.y - A.y;
  const dz = B.z - A.z;
  const fx = A.x - c.x;
  const fy = A.y - c.y;
  const fz = A.z - c.z;
  const a = dx * dx + dy * dy + dz * dz;
  const b = 2 * (fx * dx + fy * dy + fz * dz);
  const cc = fx * fx + fy * fy + fz * fz - r * r;
  if (a < 1e-12) return null;
  const disc = b * b - 4 * a * cc;
  if (disc < 0) return null;
  const sq = Math.sqrt(disc);
  const t1 = (-b - sq) / (2 * a);
  const t2 = (-b + sq) / (2 * a);
  const eps = 1e-4;
  if (t1 > eps && t1 < 1 - eps) return t1;
  if (t1 <= eps && t2 > eps && t2 < 1 - eps) return Math.max(t1, 0);
  return null;
}

/** 线段与竖直圆柱相交 */
function segmentCylinder(
  A: Vec3,
  B: Vec3,
  cx: number,
  cy: number,
  radius: number,
  zMin: number,
  zMax: number,
): number | null {
  const dx = B.x - A.x;
  const dy = B.y - A.y;
  const fx = A.x - cx;
  const fy = A.y - cy;
  const a = dx * dx + dy * dy;
  const b = 2 * (fx * dx + fy * dy);
  const c = fx * fx + fy * fy - radius * radius;
  const eps = 1e-4;
  if (a < 1e-12) {
    // 竖直线/点：若在圆内且 z 区间与线段重叠
    if (c <= 0) {
      const lo = Math.min(A.z, B.z);
      const hi = Math.max(A.z, B.z);
      if (hi >= zMin && lo <= zMax) return 0.001;
    }
    return null;
  }
  const disc = b * b - 4 * a * c;
  if (disc < 0) return null;
  const sq = Math.sqrt(disc);
  const candidates = [(-b - sq) / (2 * a), (-b + sq) / (2 * a)];
  for (const t of candidates) {
    if (t <= eps || t >= 1 - eps) continue;
    const z = A.z + (B.z - A.z) * t;
    if (z >= zMin - 0.5 && z <= zMax + 0.5) return t;
  }
  return null;
}

/** 两线段最近距离平方所需的标准实现，返回最近距离与 ray 上的 t */
function segmentSegmentClosest(
  p1: Vec3,
  q1: Vec3,
  p2: Vec3,
  q2: Vec3,
): { dist: number; s: number } {
  const d1 = { x: q1.x - p1.x, y: q1.y - p1.y, z: q1.z - p1.z };
  const d2 = { x: q2.x - p2.x, y: q2.y - p2.y, z: q2.z - p2.z };
  const r = { x: p1.x - p2.x, y: p1.y - p2.y, z: p1.z - p2.z };
  const a = d1.x * d1.x + d1.y * d1.y + d1.z * d1.z;
  const e = d2.x * d2.x + d2.y * d2.y + d2.z * d2.z;
  const f = d2.x * r.x + d2.y * r.y + d2.z * r.z;
  const c = d1.x * r.x + d1.y * r.y + d1.z * r.z;
  const b = d1.x * d2.x + d1.y * d2.y + d1.z * d2.z;
  let s = 0;
  let t = 0;
  const denom = a * e - b * b;
  if (denom !== 0) s = clamp((b * f - c * e) / denom, 0, 1);
  t = e !== 0 ? clamp((b * s + f) / e, 0, 1) : 0;
  if (s === 0 || s === 1) {
    t = e !== 0 ? clamp((b * s + f) / e, 0, 1) : t;
  }
  const c1 = { x: p1.x + d1.x * s, y: p1.y + d1.y * s, z: p1.z + d1.z * s };
  const c2 = { x: p2.x + d2.x * t, y: p2.y + d2.y * t, z: p2.z + d2.z * t };
  return { dist: Math.hypot(c1.x - c2.x, c1.y - c2.y, c1.z - c2.z), s };
}

function segmentCapsule(A: Vec3, B: Vec3, capA: Vec3, capB: Vec3, radius: number): number | null {
  const { dist, s } = segmentSegmentClosest(A, B, capA, capB);
  if (dist <= radius && s > 1e-4 && s < 1 - 1e-4) return s;
  return null;
}

export interface BlockHit {
  obstacleId: string;
  obstacleName: string;
  kind: Obstacle['kind'];
  part: string;
  t: number;
  /** 从观察者指向被挡灯的方位角 */
  azimuthDeg: number;
}

/** 判断一盏灯是否被任一障碍物挡住，返回最近命中 */
export function lampBlockedBy(
  observer: Vec3,
  lamp: LampInstance | Vec3,
  obstacles: Obstacle[],
  groundFn: (x: number, y: number) => number,
): BlockHit | null {
  const target: Vec3 = 'position' in lamp ? lamp.position : lamp;
  const az = azimuthDeg(observer, target);
  let best: BlockHit | null = null;
  for (const o of obstacles) {
    const baseZ = obstacleBaseZ(o, groundFn);
    const vols = buildVolumes(o, baseZ);
    for (const v of vols) {
      let t: number | null = null;
      if (v.type === 'sphere') t = segmentSphere(observer, target, v.center, v.radius);
      else if (v.type === 'cylinderZ')
        t = segmentCylinder(observer, target, v.cx, v.cy, v.radius, v.zMin, v.zMax);
      else t = segmentCapsule(observer, target, v.a, v.b, v.radius);
      if (t !== null && (!best || t < best.t)) {
        best = {
          obstacleId: o.id,
          obstacleName: o.name,
          kind: o.kind,
          part: v.part,
          t,
          azimuthDeg: az,
        };
      }
    }
  }
  return best;
}

export interface OcclusionReport {
  lampId: string;
  kind: string;
  azimuthDeg: number;
  blocked: boolean;
  hit: BlockHit | null;
}

/** 批量分析 */
export function analyzeOcclusion(
  observer: Vec3,
  lamps: LampInstance[],
  obstacles: Obstacle[],
  groundFn: (x: number, y: number) => number,
): OcclusionReport[] {
  return lamps.map((l) => {
    const hit = lampBlockedBy(observer, l, obstacles, groundFn);
    return {
      lampId: l.id,
      kind: l.kind,
      azimuthDeg: azimuthDeg(observer, l.position),
      blocked: !!hit,
      hit,
    };
  });
}

/**
 * 障碍物在观察者处张成的方位区间（度，展开到 observer->obstacle 方位附近，
 * 不做 ±180 缠绕拆分，调用方按中心角绘制）。
 */
export function obstacleAzimuthSpan(
  observer: Vec3,
  o: Obstacle,
  groundFn: (x: number, y: number) => number,
): { centerDeg: number; halfWidthDeg: number } {
  const baseZ = obstacleBaseZ(o, groundFn);
  const center: Vec3 = { x: o.x, y: o.y, z: baseZ + o.heightM * 0.5 };
  const d = Math.hypot(o.x - observer.x, o.y - observer.y);
  // 塔吊按臂长取更大的等效角半径
  const effectiveR = o.kind === 'crane' ? Math.max(o.radiusM, (o.jibLengthM ?? 40) * 0.6) : o.radiusM;
  const half = Math.min(89, (Math.atan2(effectiveR, Math.max(1, d)) * 180) / Math.PI);
  return { centerDeg: wrapAngleDeg(azimuthDeg(observer, center)), halfWidthDeg: half };
}
