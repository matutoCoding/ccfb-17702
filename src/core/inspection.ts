import type { LampInstance, Project, Vec3 } from './types';
import { buildLampInstances, buildPapiUnitGeoms } from './lights';
import { thresholdElevation, thresholdX } from './geometry';
import { degToRad } from './math';
import {
  DEFAULT_ILLUMINANCE_THRESHOLD_LX,
  evaluateLightVisibility,
  totalSigma,
} from './optics';
import { evaluatePapi, observerAtCenterElevation, type PapiTruth } from './papi';
import { lampBlockedBy } from './obstacles';
import { createGroundFn } from './world';
import { beamProfile } from './sampleData';

export interface KindVisibility {
  visible: number;
  total: number;
  /** 该类灯中最差（最小）照度裕度 dB */
  minMarginDb: number;
}

export interface InspectionSample {
  distanceM: number;
  heightOffsetM: number;
  lateralM: number;
  observer: Vec3;
  papi: PapiTruth;
  papiWhite: number;
  papiReadout: string;
  centerElevationDeg: number;
  byKind: Record<string, KindVisibility>;
  totalVisible: number;
  totalLamps: number;
  blockedLamps: number;
}

export interface InspectionResult {
  samples: InspectionSample[];
  sigma: number;
  thresholdLx: number;
  lampCount: number;
  /** 元数据，便于复算 */
  visibilityM: number;
  rain: number;
}

const PAPI_FALLBACK_DIST = beamProfile('narrow');

export interface RunInspectionOptions {
  useOcclusion?: boolean;
  thresholdLx?: number;
  /** 进度回调 */
  onProgress?: (done: number, total: number) => void;
}

/** 执行校验飞行网格仿真 */
export function runInspection(project: Project, opts: RunInspectionOptions = {}): InspectionResult {
  const useOcclusion = opts.useOcclusion ?? true;
  const thresholdLx = opts.thresholdLx ?? DEFAULT_ILLUMINANCE_THRESHOLD_LX;
  const sigma = totalSigma(project.environment.visibilityM, project.environment.rain);
  const lamps = buildLampInstances(project.airport, project.lighting);
  const papiGeoms = buildPapiUnitGeoms(project.airport, project.lighting);
  const groundFn = createGroundFn(project);
  const failed = new Set(project.lighting.failedIds);

  const rw = project.airport.runway;
  const tx = thresholdX(rw);
  const tz = thresholdElevation(rw);
  const tan = Math.tan(degToRad(project.route.glideSlopeDeg));

  const grid = project.inspection;
  const jobs: Array<{ d: number; h: number; lat: number }> = [];
  for (const d of grid.distancesM)
    for (const h of grid.heightOffsetsM)
      for (const lat of grid.lateralOffsetsM) jobs.push({ d, h, lat });

  const samples: InspectionSample[] = [];
  jobs.forEach((job, idx) => {
    const { d, h, lat } = job;
    const observer: Vec3 = {
      x: tx - d,
      y: lat,
      z: tz + project.route.thresholdCrossingHeightM + tan * d + h,
    };

    const byKind: Record<string, KindVisibility> = {};
    let totalVisible = 0;
    let blockedLamps = 0;

    for (const lamp of lamps) {
      const k = lamp.kind;
      const agg = (byKind[k] ??= { visible: 0, total: 0, minMarginDb: Infinity });
      agg.total++;

      const isFailed = failed.has(lamp.id);
      let blocked = false;
      if (useOcclusion && !isFailed && project.obstacles.length) {
        const hit = lampBlockedBy(observer, lamp, project.obstacles, groundFn);
        if (hit) {
          blocked = true;
          blockedLamps++;
        }
      }

      const dx = observer.x - lamp.position.x;
      const dy = observer.y - lamp.position.y;
      const dz = observer.z - lamp.position.z;
      const distanceM = Math.sqrt(dx * dx + dy * dy + dz * dz);

      // 离轴角（内联，避免重复对象）
      const horiz = Math.hypot(dx, dy);
      const az = (Math.atan2(dy, dx) * 180) / Math.PI;
      const el = (Math.atan2(dz, horiz) * 180) / Math.PI;
      let dAz = Math.abs(((az - lamp.aimAzimuthDeg + 540) % 360) - 180);
      if (!Number.isFinite(dAz)) dAz = 180;
      const dEl = Math.abs(el - lamp.aimElevationDeg);
      const offAxisDeg = Math.sqrt(dAz * dAz + dEl * dEl);

      const distProfile =
        lamp.kind === 'papi'
          ? PAPI_FALLBACK_DIST
          : project.lighting.types[lamp.kind as Exclude<LampInstance['kind'], 'papi'>]?.distribution ??
            PAPI_FALLBACK_DIST;

      const res = evaluateLightVisibility({
        distanceM,
        intensityCd: lamp.intensityCd,
        distribution: distProfile,
        offAxisDeg,
        sigma,
        illuminanceThresholdLx: thresholdLx,
        failed: isFailed,
        blocked,
      });

      if (res.visible) {
        agg.visible++;
        totalVisible++;
      }
      if (Number.isFinite(res.marginDb)) agg.minMarginDb = Math.min(agg.minMarginDb, res.marginDb);
    }

    const papi = evaluatePapi(observer, papiGeoms);
    samples.push({
      distanceM: d,
      heightOffsetM: h,
      lateralM: lat,
      observer,
      papi,
      papiWhite: papi.whiteCount,
      papiReadout: papi.readout,
      centerElevationDeg: papi.centerElevationDeg,
      byKind,
      totalVisible,
      totalLamps: lamps.length,
      blockedLamps,
    });

    opts.onProgress?.(idx + 1, jobs.length);
  });

  return {
    samples,
    sigma,
    thresholdLx,
    lampCount: lamps.length,
    visibilityM: project.environment.visibilityM,
    rain: project.environment.rain,
  };
}

export interface AngleSweepPoint {
  angleDeg: number;
  whiteCount: number;
  redCount: number;
  transitionCount: number;
  readout: string;
}

/** PAPI 仰角扫描：输出阶梯曲线，直接证明 +0.5° 多一白灯 */
export function papiAngleSweep(project: Project, rangeM = 3000, stepDeg = 0.05): AngleSweepPoint[] {
  const geoms = buildPapiUnitGeoms(project.airport, project.lighting);
  const center: Vec3 = {
    x: geoms.reduce((a, g) => a + g.position.x, 0) / geoms.length,
    y: geoms.reduce((a, g) => a + g.position.y, 0) / geoms.length,
    z: geoms.reduce((a, g) => a + g.position.z, 0) / geoms.length,
  };
  const out: AngleSweepPoint[] = [];
  for (let a = 1.5; a <= 4.5 + 1e-9; a += stepDeg) {
    const obs = observerAtCenterElevation(center, rangeM, a);
    const t = evaluatePapi(obs, geoms);
    out.push({
      angleDeg: Number(a.toFixed(3)),
      whiteCount: t.whiteCount,
      redCount: t.redCount,
      transitionCount: t.transitionCount,
      readout: t.readout,
    });
  }
  return out;
}

/** 取固定 lateral/heightOffset 下，某灯种可见数随距离的曲线 */
export function visibilityDistanceSeries(
  result: InspectionResult,
  kind: string,
  heightOffsetM = 0,
  lateralM = 0,
): { x: number; y: number }[] {
  return result.samples
    .filter((s) => s.heightOffsetM === heightOffsetM && s.lateralM === lateralM)
    .sort((a, b) => a.distanceM - b.distanceM)
    .map((s) => ({ x: s.distanceM, y: s.byKind[kind]?.visible ?? 0 }));
}
