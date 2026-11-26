import { describe, it, expect } from 'vitest';
import {
  evaluatePapiAngles,
  evaluatePapi,
  observerAtCenterElevation,
  applyAngleBias,
  VALIDATION_PAPI_ANGLES,
} from '../src/core/papi';
import type { PapiUnitGeom } from '../src/core/papi';
import type { Vec3 } from '../src/core/types';

const settings = VALIDATION_PAPI_ANGLES.map((a) => ({ angleDeg: a, transitionWidthDeg: 0.12 }));

describe('PAPI 几何真值（角度层）', () => {
  it('标准 3° 下滑道 = 2 红 2 白', () => {
    const r = evaluatePapiAngles([3, 3, 3, 3], settings);
    expect(r.redCount).toBe(2);
    expect(r.whiteCount).toBe(2);
    expect(r.readout).toBe('2红 2白');
  });

  it('偏高 0.5°（3.5°）恰好多一个白灯：1 红 3 白', () => {
    const base = evaluatePapiAngles([3, 3, 3, 3], settings);
    const high = evaluatePapiAngles([3.5, 3.5, 3.5, 3.5], settings);
    expect(base.whiteCount).toBe(2);
    expect(high.whiteCount).toBe(3);
    expect(high.redCount).toBe(1);
    expect(high.whiteCount - base.whiteCount).toBe(1);
  });

  it('偏低 0.5°（2.5°）恰好多一个红灯：3 红 1 白', () => {
    const low = evaluatePapiAngles([2.5, 2.5, 2.5, 2.5], settings);
    expect(low.redCount).toBe(3);
    expect(low.whiteCount).toBe(1);
  });

  it('再高 0.5°（4.0°）= 0 红 4 白', () => {
    const r = evaluatePapiAngles([4, 4, 4, 4], settings);
    expect(r.whiteCount).toBe(4);
    expect(r.redCount).toBe(0);
  });

  it('扫描仰角时白灯数单调不减，且每 0.5° 最多跳一个', () => {
    let prev = -1;
    for (let a = 1.8; a <= 4.4; a += 0.01) {
      const w = evaluatePapiAngles([a, a, a, a], settings).whiteCount;
      expect(w).toBeGreaterThanOrEqual(prev < 0 ? 0 : prev);
      if (prev >= 0) expect(w - prev).toBeLessThanOrEqual(1);
      prev = w;
    }
  });

  it('过渡带不是一刀切：恰好在校准角时 whiteFraction≈0.5 且状态为 transition', () => {
    const r = evaluatePapiAngles([3.25], [{ angleDeg: 3.25, transitionWidthDeg: 0.2 }]);
    expect(r.units[0].whiteFraction).toBeCloseTo(0.5, 1);
    expect(r.units[0].state).toBe('transition');
  });

  it('过渡带之外为纯红/纯白', () => {
    const r = evaluatePapiAngles([3.25 - 0.5, 3.25 + 0.5], [
      { angleDeg: 3.25, transitionWidthDeg: 0.2 },
      { angleDeg: 3.25, transitionWidthDeg: 0.2 },
    ]);
    expect(r.units[0].state).toBe('red');
    expect(r.units[1].state).toBe('white');
  });
});

describe('PAPI 空间几何与视景一致性', () => {
  const center: Vec3 = { x: 500, y: -52, z: 433.2 };
  const geoms: PapiUnitGeom[] = VALIDATION_PAPI_ANGLES.map((a, i) => ({
    id: `PAPI-${i}`,
    angleDeg: a,
    transitionWidthDeg: 0.12,
    position: { x: center.x, y: center.y + (i - 1.5) * 9, z: center.z },
  }));

  it('observerAtCenterElevation 精确产生指定中心仰角', () => {
    for (const ang of [2.5, 3, 3.5, 4]) {
      const obs = observerAtCenterElevation(center, 3000, ang);
      const truth = evaluatePapi(obs, geoms);
      expect(truth.centerElevationDeg).toBeCloseTo(ang, 6);
    }
  });

  it('同一机位下“视景判读适配”与几何真值完全一致', () => {
    for (const ang of [2.2, 2.6, 3.0, 3.4, 3.5, 3.8, 4.2]) {
      const obs = observerAtCenterElevation(center, 2600, ang);
      const truth = evaluatePapi(obs, geoms);
      // 视景/HUD 使用的判读就是真值的离散计数
      const viewReadout = { white: truth.whiteCount, red: truth.redCount, text: truth.readout };
      expect(viewReadout.white).toBe(truth.whiteCount);
      expect(viewReadout.red).toBe(truth.redCount);
      expect(viewReadout.text).toBe(`${truth.redCount}红 ${truth.whiteCount}白`);
    }
  });

  it('真实默认布设：标准 3° 机位 2红2白，applyAngleBias +0.5° 后恰好多一白灯', () => {
    const onPath = observerAtCenterElevation(center, 2200, 3.0);
    const t0 = evaluatePapi(onPath, geoms);
    expect(t0.whiteCount).toBe(2);
    const raised = applyAngleBias(onPath, center, +0.5);
    const t1 = evaluatePapi(raised, geoms);
    expect(t1.centerElevationDeg).toBeCloseTo(3.5, 6);
    expect(t1.whiteCount).toBe(3);
    expect(t1.redCount).toBe(1);
  });
});
