/**
 * 大气光学与灯光可见性模型。
 * - 由气象光学视距 MOR（米）求消光系数 σ（Koschmieder，对比阈值 0.05）
 * - 点光源夜间视距用 Allard 定律：照度 E = I·D(离轴角) / d² · exp(-σ d)
 * - 当 E >= 照度阈值 时判定灯“可见”
 * 这是工程近似，用于推演与曲线趋势，参数可在设置/校验中调整。
 */

import { clamp, degToRad, wrapAngleDeg } from './math';
import type { DistributionProfile } from './types';

/** Koschmieder 常数 ln(1/0.05) ≈ 2.9957 */
export const KOSCHMIEDER = 2.995732;

export function extinctionCoefficient(visibilityM: number): number {
  const v = Math.max(1, visibilityM);
  return KOSCHMIEDER / v;
}

/** 透射率 */
export function transmittance(distanceM: number, sigma: number): number {
  return Math.exp(-sigma * Math.max(0, distanceM));
}

/**
 * 分布曲线查询：points 为按 angleDeg 升序的采样，线性插值 + 端点钳制。
 * angleDeg 为离轴角（非负）。
 */
export function sampleDistribution(profile: DistributionProfile, angleDeg: number): number {
  const pts = profile.points;
  if (!pts || pts.length === 0) return 1;
  const a = Math.abs(angleDeg);
  if (a <= pts[0].angleDeg) return pts[0].factor;
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = pts[i];
    const p1 = pts[i + 1];
    if (a >= p0.angleDeg && a <= p1.angleDeg) {
      const t = p1.angleDeg === p0.angleDeg ? 0 : (a - p0.angleDeg) / (p1.angleDeg - p0.angleDeg);
      return clamp(p0.factor + (p1.factor - p0.factor) * t, 0, 1);
    }
  }
  return pts[pts.length - 1].factor;
}

/**
 * 计算观察者相对灯束轴的离轴角（度）。
 * 灯束轴由水平方位 aimAz 与仰角 aimEl 描述；返回总离轴角近似
 * （用水平/垂直分量合成的球面角）。
 */
export function offAxisAngleDeg(
  lampPos: { x: number; y: number; z: number },
  observer: { x: number; y: number; z: number },
  aimAzDeg: number,
  aimElDeg: number,
): { totalDeg: number; horizontalDeg: number; verticalDeg: number } {
  const dx = observer.x - lampPos.x;
  const dy = observer.y - lampPos.y;
  const dz = observer.z - lampPos.z;
  const horiz = Math.hypot(dx, dy);
  const az = (Math.atan2(dy, dx) * 180) / Math.PI;
  const el = (Math.atan2(dz, horiz) * 180) / Math.PI;
  const horizontalDeg = Math.abs(wrapAngleDeg(az - aimAzDeg));
  const verticalDeg = Math.abs(el - aimElDeg);
  // 球面离轴角（半正矢公式的小角近似合成，足够灯光波束使用）
  const totalDeg = Math.sqrt(horizontalDeg * horizontalDeg + verticalDeg * verticalDeg);
  return { totalDeg, horizontalDeg, verticalDeg };
}

export interface VisibilityInput {
  distanceM: number;
  intensityCd: number;
  distribution: DistributionProfile;
  offAxisDeg: number;
  sigma: number;
  /** 照度阈值 lx */
  illuminanceThresholdLx: number;
  /** 故障灯不发光 */
  failed?: boolean;
  /** 被障碍物遮挡 */
  blocked?: boolean;
}

export interface VisibilityResult {
  visible: boolean;
  illuminanceLx: number;
  effectiveIntensityCd: number;
  transmission: number;
  /** 照度相对阈值的裕度（dB），20·log10(E/Eth) */
  marginDb: number;
}

export function evaluateLightVisibility(input: VisibilityInput): VisibilityResult {
  const {
    distanceM,
    intensityCd,
    distribution,
    offAxisDeg,
    sigma,
    illuminanceThresholdLx,
    failed,
    blocked,
  } = input;

  if (failed || blocked) {
    return {
      visible: false,
      illuminanceLx: 0,
      effectiveIntensityCd: 0,
      transmission: transmittance(distanceM, sigma),
      marginDb: -Infinity,
    };
  }

  const d = Math.max(1, distanceM);
  const factor = sampleDistribution(distribution, offAxisDeg);
  const effectiveIntensityCd = intensityCd * factor;
  const tau = transmittance(d, sigma);
  const illuminanceLx = (effectiveIntensityCd / (d * d)) * tau;
  const visible = illuminanceLx >= illuminanceThresholdLx;
  const ratio = illuminanceLx / Math.max(1e-12, illuminanceThresholdLx);
  const marginDb = 20 * Math.log10(Math.max(1e-12, ratio));
  return {
    visible,
    illuminanceLx,
    effectiveIntensityCd,
    transmission: tau,
    marginDb,
  };
}

/**
 * 给定灯强/分布与大气，反解标称可视距离（米）。
 * 用二分求 Allard 方程，供 UI 显示“标称可视距离”。
 */
export function solveVisualRangeM(
  intensityCd: number,
  sigma: number,
  thresholdLx: number,
  distribution?: DistributionProfile,
  offAxisDeg = 0,
): number {
  const dist = distribution ? sampleDistribution(distribution, offAxisDeg) : 1;
  const I = intensityCd * dist;
  if (I <= 0) return 0;
  let lo = 1;
  let hi = 200000;
  const f = (d: number) => (I / (d * d)) * Math.exp(-sigma * d) - thresholdLx;
  if (f(hi) > 0) return hi;
  for (let i = 0; i < 60; i++) {
    const mid = (lo + hi) / 2;
    if (f(mid) > 0) lo = mid;
    else hi = mid;
  }
  return (lo + hi) / 2;
}

/** 把能见度（米）映射到着色器用的雾密度（与 σ 同量纲，略作艺术化系数） */
export function visibilityToFogDensity(visibilityM: number): number {
  // exp2 雾在 Babylon 中因子为 exp(-(density*d)^2)，这里返回匹配 σ 的等效密度
  return Math.sqrt(extinctionCoefficient(visibilityM));
}

export const DEFAULT_ILLUMINANCE_THRESHOLD_LX = 2e-6;

/** 雨对消光的附加贡献（极简化）：rain 0..1 → 额外 σ 增量 */
export function rainExtinctionBonus(rain01: number): number {
  return clamp(rain01, 0, 1) * 0.004; // 最大约 +4/km
}

export function totalSigma(visibilityM: number, rain01: number): number {
  return extinctionCoefficient(visibilityM) + rainExtinctionBonus(rain01);
}

// 避免未使用告警（degToRad 预留给波束几何）
void degToRad;
