import type {
  AirportProfile,
  LampInstance,
  LightTypeConfig,
  LightingConfig,
  Vec3,
} from './types';
import type { PapiUnitGeom } from './papi';
import { hexToRgb01 } from './math';
import { runwaySurfaceZ, thresholdX } from './geometry';

/** 进近方向上，灯具光束朝向来机，domain 方位角为 180°（指向 -x） */
export const APPROACH_AIM_AZ = 180;

export function buildPapiCenter(airport: AirportProfile, lighting: LightingConfig): Vec3 {
  const rw = airport.runway;
  const p = lighting.papi;
  const x = thresholdX(rw) + p.longitudinalFromThresholdM;
  const sign = p.side === 'right' ? 1 : -1;
  const y = sign * p.lateralOffsetM;
  const z = runwaySurfaceZ(rw, x) + p.mountHeightM;
  return { x, y, z };
}

/** 四个 PAPI 灯箱的真实空间位置与校准角（几何真值输入） */
export function buildPapiUnitGeoms(airport: AirportProfile, lighting: LightingConfig): PapiUnitGeom[] {
  const center = buildPapiCenter(airport, lighting);
  const p = lighting.papi;
  return p.units.map((u, i) => ({
    id: u.id,
    angleDeg: u.angleDeg,
    transitionWidthDeg: u.transitionWidthDeg,
    position: {
      x: center.x,
      y: center.y + (i - (p.units.length - 1) / 2) * p.unitSpacingM,
      z: center.z,
    },
  }));
}

function lamp(
  id: string,
  kind: LampInstance['kind'],
  x: number,
  y: number,
  z: number,
  cfg: LightTypeConfig | { color: string; intensityCd: number },
  extra?: Partial<LampInstance>,
): LampInstance {
  return {
    id,
    kind,
    position: { x, y, z },
    aimAzimuthDeg: APPROACH_AIM_AZ,
    aimElevationDeg: 2,
    intensityCd: cfg.intensityCd,
    color: hexToRgb01(cfg.color),
    sizeM: kind === 'papi' ? 2.2 : 1.6,
    ...extra,
  };
}

/**
 * 根据配置生成全部灯具实例（不含 PAPI 灯箱本身，PAPI 单独追加）。
 * id 稳定且带语义，便于故障列表与点击拾取。
 */
export function buildLampInstances(airport: AirportProfile, lighting: LightingConfig): LampInstance[] {
  const rw = airport.runway;
  const tx = thresholdX(rw);
  const out: LampInstance[] = [];
  const T = lighting.types;

  // ---------- 进近灯：中线顺序灯 + 横向排灯（barrette） ----------
  if (T.approach.enabled) {
    const c = T.approach;
    const extent = Math.min(c.extentM, 1200);
    const step = Math.max(15, c.spacingM);
    let n = 0;
    for (let d = step; d <= extent + 1e-6; d += step) {
      const x = tx - d;
      const z = runwaySurfaceZ(rw, Math.max(0, x)) + 0.6;
      out.push(
        lamp(`ap-c-${n}`, 'approach', x, 0, z, c, {
          aimElevationDeg: 3,
          sizeM: 2.2,
        }),
      );
      n++;
    }
    // 每两个中线间隔加一排 5 灯 barrette
    let b = 0;
    for (let d = step * 2; d <= extent; d += step * 2) {
      const x = tx - d;
      const z = runwaySurfaceZ(rw, Math.max(0, x)) + 0.6;
      const half = 6;
      for (let k = -2; k <= 2; k++) {
        out.push(
          lamp(`ap-b${b}-${k + 2}`, 'approach', x, (k * half) / 2, z, c, {
            aimElevationDeg: 3,
            sizeM: 2.0,
          }),
        );
      }
      b++;
    }
  }

  // ---------- 入口灯：横贯入口的绿色灯列 + 两侧翼排 ----------
  if (T.threshold.enabled) {
    const c = T.threshold;
    const z = runwaySurfaceZ(rw, tx) + 0.5;
    const halfW = rw.widthM / 2;
    const step = Math.max(2, c.spacingM);
    let i = 0;
    for (let y = -halfW; y <= halfW + 1e-6; y += step) {
      out.push(lamp(`th-${i}`, 'threshold', tx, y, z, c, { sizeM: 2.0 }));
      i++;
    }
    // 入口翼排（向前/入口外侧延伸一小段）
    for (const side of [-1, 1]) {
      for (let k = 1; k <= 4; k++) {
        out.push(
          lamp(`th-wing-${side}-${k}`, 'threshold', tx - k * 3, side * (halfW + k * 3), z, c, {
            sizeM: 2.0,
          }),
        );
      }
    }
  }

  // ---------- 跑道边灯：两侧 ----------
  if (T.edge.enabled) {
    const c = T.edge;
    const yEdge = rw.widthM / 2 + 1.5;
    const step = Math.max(20, c.spacingM);
    let i = 0;
    for (let x = 0; x <= rw.lengthM + 1e-6; x += step) {
      const z = runwaySurfaceZ(rw, x) + 0.4;
      for (const side of [-1, 1]) {
        out.push(
          lamp(`edge-${side < 0 ? 'L' : 'R'}-${i}`, 'edge', x, side * yEdge, z, c, {
            aimAzimuthDeg: side < 0 ? 180 : 180,
            aimElevationDeg: 1,
            sizeM: 1.7,
          }),
        );
      }
      i++;
    }
  }

  // ---------- 中线灯 ----------
  if (T.centerline.enabled) {
    const c = T.centerline;
    const step = Math.max(7.5, c.spacingM);
    let i = 0;
    for (let x = tx; x <= rw.lengthM + 1e-6; x += step) {
      const z = runwaySurfaceZ(rw, x) + 0.15;
      out.push(lamp(`cl-${i}`, 'centerline', x, 0, z, c, { aimElevationDeg: 0, sizeM: 1.5 }));
      i++;
    }
  }

  // ---------- 接地带灯 TDZ：入口后 900m 内成对横排 ----------
  if (T.tdz.enabled) {
    const c = T.tdz;
    const step = Math.max(15, c.spacingM);
    const end = tx + Math.min(c.extentM || 900, 900);
    let r = 0;
    for (let x = tx + step; x <= end + 1e-6; x += step) {
      const z = runwaySurfaceZ(rw, x) + 0.2;
      for (const side of [-1, 1]) {
        for (let k = 0; k < 3; k++) {
          const y = side * (4 + k * 2.2);
          out.push(lamp(`tdz-${r}-${side}-${k}`, 'tdz', x, y, z, c, { sizeM: 1.7 }));
        }
      }
      r++;
    }
  }

  // ---------- PAPI 四个灯箱（颜色由几何真值每帧驱动，这里给白基色） ----------
  if (lighting.papi.enabled) {
    const units = buildPapiUnitGeoms(airport, lighting);
    units.forEach((u, i) => {
      out.push(
        lamp(`papi-${i}`, 'papi', u.position.x, u.position.y, u.position.z, {
          color: lighting.papi.whiteColor,
          intensityCd: 12000,
        }, {
          papiIndex: i,
          aimElevationDeg: lighting.papi.units[i].angleDeg,
          sizeM: 3.2,
        }),
      );
    });
  }

  return out;
}

/** 按 kind 分组索引，便于校验/列表 */
export function groupLampsByKind(lamps: LampInstance[]): Record<string, LampInstance[]> {
  const g: Record<string, LampInstance[]> = {};
  for (const l of lamps) {
    (g[l.kind] ??= []).push(l);
  }
  return g;
}
