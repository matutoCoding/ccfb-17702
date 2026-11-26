/**
 * PAPI 几何真值核心（纯函数，无 DOM / 无 Babylon 依赖）。
 *
 * 设计原则：视景灯色、HUD 判读、几何真值面板、校验曲线、自动化自测
 * 全部调用这同一个模块，从数学上保证“判读 == 几何真值”。
 *
 * 光学模型：每个灯箱有一个红白过渡中心角 θ_i 与有限过渡带宽度 w_i。
 * 观察者相对灯箱的真实视线仰角 α_i：
 *   α_i < θ_i - w_i/2  → 红
 *   |α_i - θ_i| <= w/2  → 红白混合（视觉上为粉），whiteFraction 平滑
 *   α_i > θ_i + w_i/2  → 白
 * 离散“几红几白”按过渡中心判定（α_i >= θ_i 记白），这是 PAPI 校准角的定义。
 * 偏高 → 仰角增大 → 白灯增多；偏低 → 红灯增多。
 */

import type { Vec3 } from './types';
import { clamp, elevationAngleDeg, horizDist, lerp, smoothstep } from './math';

export type PapiLightState = 'red' | 'transition' | 'white';

export interface PapiUnitGeom {
  id: string;
  position: Vec3;
  angleDeg: number;
  transitionWidthDeg: number;
}

export interface PapiUnitTruth {
  index: number;
  id: string;
  /** 该灯箱过渡中心角 */
  settingDeg: number;
  transitionWidthDeg: number;
  /** 观察者到该灯箱的几何视线仰角 */
  elevationDeg: number;
  /** elevationDeg - settingDeg */
  deltaDeg: number;
  /** 水平距离 m */
  rangeM: number;
  /** 0=纯红 1=纯白，过渡带内平滑 */
  whiteFraction: number;
  state: PapiLightState;
  /** 按过渡中心给出的离散判读 */
  interpretedWhite: boolean;
  interpretedColor: 'red' | 'white';
  /** 建议渲染颜色 0..1 RGB（红→粉→白） */
  renderColor: [number, number, number];
}

export interface PapiTruth {
  units: PapiUnitTruth[];
  /** 按中心判读的白灯数 0..4 */
  whiteCount: number;
  redCount: number;
  /** 物理上正处于过渡带内的灯数 */
  transitionCount: number;
  /** 连续白度总和 0..4（更精细的真值） */
  whiteFractionSum: number;
  readout: string;
  /** 相对灯列中心的几何仰角 */
  centerElevationDeg: number;
  centerRangeM: number;
}

const RED: [number, number, number] = [1.0, 0.16, 0.1];
const PINK: [number, number, number] = [1.0, 0.55, 0.62];
const WHITE: [number, number, number] = [1.0, 0.96, 0.88];

/** 红→过渡粉→白 的三段配色，按 whiteFraction 取色 */
export function papiColorForFraction(f: number): [number, number, number] {
  const x = clamp(f, 0, 1);
  if (x < 0.5) {
    const t = smoothstep(0, 0.5, x);
    return [lerp(RED[0], PINK[0], t), lerp(RED[1], PINK[1], t), lerp(RED[2], PINK[2], t)];
  }
  const t = smoothstep(0.5, 1, x);
  return [lerp(PINK[0], WHITE[0], t), lerp(PINK[1], WHITE[1], t), lerp(PINK[2], WHITE[2], t)];
}

/**
 * 直接由一组“视线仰角”和灯箱设置角求值（最底层，便于严格单测）。
 * elevations[i] 与 settings[i] 一一对应。
 */
export function evaluatePapiAngles(
  elevationsDeg: number[],
  settings: { angleDeg: number; transitionWidthDeg: number; id?: string }[],
): Omit<PapiTruth, 'units' | 'centerElevationDeg' | 'centerRangeM'> & {
  units: Array<Pick<PapiUnitTruth, 'settingDeg' | 'transitionWidthDeg' | 'elevationDeg' | 'deltaDeg' | 'whiteFraction' | 'state' | 'interpretedWhite' | 'interpretedColor'>>;
} {
  const units = settings.map((s, i) => {
    const elevationDeg = elevationsDeg[i];
    const w = Math.max(1e-6, s.transitionWidthDeg);
    const deltaDeg = elevationDeg - s.angleDeg;
    const half = w / 2;
    // 线性位置 -> smoothstep 白度
    const linear = clamp((deltaDeg + half) / w, 0, 1);
    const whiteFraction = smoothstep(0, 1, linear);
    let state: PapiLightState;
    if (deltaDeg <= -half) state = 'red';
    else if (deltaDeg >= half) state = 'white';
    else state = 'transition';
    const interpretedWhite = deltaDeg >= 0;
    return {
      settingDeg: s.angleDeg,
      transitionWidthDeg: s.transitionWidthDeg,
      elevationDeg,
      deltaDeg,
      whiteFraction,
      state,
      interpretedWhite,
      interpretedColor: interpretedWhite ? ('white' as const) : ('red' as const),
    };
  });

  const whiteCount = units.filter((u) => u.interpretedWhite).length;
  const redCount = units.length - whiteCount;
  const transitionCount = units.filter((u) => u.state === 'transition').length;
  const whiteFractionSum = units.reduce((a, u) => a + u.whiteFraction, 0);
  return {
    units,
    whiteCount,
    redCount,
    transitionCount,
    whiteFractionSum,
    readout: `${redCount}红 ${whiteCount}白`,
  };
}

/** 由观察者位置与灯箱几何求 PAPI 真值（视景/HUD/对照统一入口） */
export function evaluatePapi(observer: Vec3, papiUnits: PapiUnitGeom[]): PapiTruth {
  const center: Vec3 =
    papiUnits.length > 0
      ? {
          x: papiUnits.reduce((a, u) => a + u.position.x, 0) / papiUnits.length,
          y: papiUnits.reduce((a, u) => a + u.position.y, 0) / papiUnits.length,
          z: papiUnits.reduce((a, u) => a + u.position.z, 0) / papiUnits.length,
        }
      : { x: 0, y: 0, z: 0 };

  const detailed: PapiUnitTruth[] = papiUnits.map((u, i) => {
    const elevationDeg = elevationAngleDeg(observer, u.position);
    const rangeM = horizDist(observer, u.position);
    const w = Math.max(1e-6, u.transitionWidthDeg);
    const deltaDeg = elevationDeg - u.angleDeg;
    const half = w / 2;
    const linear = clamp((deltaDeg + half) / w, 0, 1);
    const whiteFraction = smoothstep(0, 1, linear);
    let state: PapiLightState;
    if (deltaDeg <= -half) state = 'red';
    else if (deltaDeg >= half) state = 'white';
    else state = 'transition';
    const interpretedWhite = deltaDeg >= 0;
    return {
      index: i,
      id: u.id,
      settingDeg: u.angleDeg,
      transitionWidthDeg: u.transitionWidthDeg,
      elevationDeg,
      deltaDeg,
      rangeM,
      whiteFraction,
      state,
      interpretedWhite,
      interpretedColor: interpretedWhite ? 'white' : 'red',
      renderColor: papiColorForFraction(whiteFraction),
    };
  });

  const whiteCount = detailed.filter((u) => u.interpretedWhite).length;
  const redCount = detailed.length - whiteCount;
  const transitionCount = detailed.filter((u) => u.state === 'transition').length;
  const whiteFractionSum = detailed.reduce((a, u) => a + u.whiteFraction, 0);

  return {
    units: detailed,
    whiteCount,
    redCount,
    transitionCount,
    whiteFractionSum,
    readout: `${redCount}红 ${whiteCount}白`,
    centerElevationDeg: elevationAngleDeg(observer, center),
    centerRangeM: horizDist(observer, center),
  };
}

/**
 * 以 PAPI 灯列中心为基准，构造一个位于进近后方、指定几何仰角的观察者。
 * rangeM 为到灯列中心的水平距离。用于“偏高/偏低 x 度”的精确校验与自测。
 * 进近方向为 -x（观察者在灯列 x 较小一侧）。
 */
export function observerAtCenterElevation(
  center: Vec3,
  rangeM: number,
  elevationDeg: number,
  lateralM = 0,
): Vec3 {
  const e = Math.tan((elevationDeg * Math.PI) / 180);
  return {
    x: center.x - rangeM,
    y: center.y + lateralM,
    z: center.z + rangeM * e,
  };
}

/**
 * 在不改变观察者水平位置的前提下，把其相对 PAPI 中心的几何仰角
 * 精确调整为 baseElevationDeg + biasDeg。用于驾驶舱“偏高 0.5°”按钮。
 */
export function applyAngleBias(observer: Vec3, center: Vec3, biasDeg: number): Vec3 {
  const rangeM = horizDist(observer, center);
  const base = elevationAngleDeg(observer, center);
  const target = base + biasDeg;
  return {
    x: observer.x,
    y: observer.y,
    z: center.z + rangeM * Math.tan((target * Math.PI) / 180),
  };
}

/**
 * 默认校验型 PAPI 校准角（度），灯箱按横向排列顺序对应 index 0..3。
 *
 * 采用 0.5° 等间隔、中值 3.0°：在标准 3° 下滑道上为 2 红 2 白；
 * 几何仰角 +0.5°（到 3.5°）恰好越过 3.25° 这一个中心，变为 1 红 3 白，
 * 且距相邻过渡中心仍有 0.25°，远大于默认过渡带半宽，结论无歧义。
 */
export const VALIDATION_PAPI_ANGLES = [3.75, 3.25, 2.75, 2.25];

/** ICAO 风格 PAPI：相邻灯箱中心间隔 20 角分 = 1/3°，中值 3° */
export const ICAO_PAPI_ANGLES = [3.5, 3.1666667, 2.8333333, 2.5];
