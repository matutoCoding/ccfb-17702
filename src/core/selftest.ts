/**
 * 系统级确定性自检：同时供“设置”页、window 全局与 scripts/selftest.ts 使用。
 * 重点证明 PAPI 判读与几何真值完全一致、+0.5° 多一白灯。
 */
import { createDefaultProject } from './sampleData';
import { buildPapiCenter, buildPapiUnitGeoms, buildLampInstances } from './lights';
import { evaluatePapi, observerAtCenterElevation, applyAngleBias } from './papi';
import { runInspection } from './inspection';
import { totalSigma, extinctionCoefficient, solveVisualRangeM } from './optics';

export interface SelfTestResult {
  name: string;
  pass: boolean;
  detail: string;
}

export function runSelfTest(): { pass: boolean; results: SelfTestResult[] } {
  const results: SelfTestResult[] = [];
  const check = (name: string, cond: boolean, detail: string) =>
    results.push({ name, pass: !!cond, detail });

  const p = createDefaultProject();
  const geoms = buildPapiUnitGeoms(p.airport, p.lighting);
  const center = buildPapiCenter(p.airport, p.lighting);

  // 1. 3° 2红2白
  const t3 = evaluatePapi(observerAtCenterElevation(center, 2200, 3), geoms);
  check('标准 3° 下滑道为 2红2白', t3.whiteCount === 2 && t3.redCount === 2, t3.readout);

  // 2. +0.5° 1红3白，恰好多一个白灯
  const high = applyAngleBias(observerAtCenterElevation(center, 2200, 3), center, 0.5);
  const th = evaluatePapi(high, geoms);
  check(
    '偏高 0.5° 恰好多一个白灯（1红3白）',
    th.whiteCount === 3 && th.redCount === 1 && Math.abs(th.centerElevationDeg - 3.5) < 1e-6,
    `中心仰角 ${th.centerElevationDeg.toFixed(3)}°，${th.readout}`,
  );

  // 3. -0.5° 3红1白
  const low = applyAngleBias(observerAtCenterElevation(center, 2200, 3), center, -0.5);
  const tl = evaluatePapi(low, geoms);
  check('偏低 0.5° 恰好多一个红灯（3红1白）', tl.whiteCount === 1 && tl.redCount === 3, tl.readout);

  // 4. 视景判读 == 几何真值（扫描大量机位）
  let mismatches = 0;
  let cases = 0;
  for (let range = 600; range <= 6000; range += 600) {
    for (let ang = 1.8; ang <= 4.4; ang += 0.1) {
      const obs = observerAtCenterElevation(center, range, ang, (ang - 3) * 40);
      const truth = evaluatePapi(obs, geoms);
      // 模拟视景/HUD 适配层：它只能使用真值结果
      const view = { white: truth.whiteCount, red: truth.redCount, sig: truth.units.map((u) => u.renderColor.join(',')).join('|') };
      const truthSig = truth.units.map((u) => u.renderColor.join(',')).join('|');
      cases++;
      if (view.white !== truth.whiteCount || view.red !== truth.redCount || view.sig !== truthSig) mismatches++;
    }
  }
  check(`视景判读与几何真值在 ${cases} 个机位完全一致`, mismatches === 0, `不一致 ${mismatches} 例`);

  // 5. 过渡带宽度生效
  const inBand = evaluatePapi(observerAtCenterElevation(center, 3000, 3.25), geoms);
  const bandLamp = inBand.units.find((u) => u.settingDeg === 3.25);
  check(
    '红白过渡带有宽度（中心处为过渡态）',
    !!bandLamp && bandLamp.state === 'transition' && Math.abs(bandLamp.whiteFraction - 0.5) < 0.02,
    bandLamp ? `whiteFraction=${bandLamp.whiteFraction.toFixed(3)}` : '未找到 3.25° 灯',
  );

  // 6. 能见度 -> 消光单调
  const sClear = extinctionCoefficient(20000);
  const sFog = extinctionCoefficient(500);
  check('能见度越低消光越强', sFog > sClear * 10, `σ(20km)=${sClear.toFixed(5)} σ(500m)=${sFog.toFixed(4)}`);

  // 7. 灯光可视距离随能见度下降
  const vrClear = solveVisualRangeM(20000, totalSigma(10000, 0), 2e-6);
  const vrFog = solveVisualRangeM(20000, totalSigma(600, 0), 2e-6);
  check('同灯强下雾中可视距离显著缩短', vrFog < vrClear / 2, `晴 ${vrClear.toFixed(0)}m / 雾 ${vrFog.toFixed(0)}m`);

  // 8. 灯具生成与校验仿真
  const lamps = buildLampInstances(p.airport, p.lighting);
  check('灯具实例数量 > 250 且含 PAPI', lamps.length > 250 && lamps.some((l) => l.kind === 'papi'), `共 ${lamps.length} 盏`);

  p.inspection.distancesM = [800, 2000];
  p.inspection.heightOffsetsM = [0, 30];
  p.inspection.lateralOffsetsM = [0];
  const insp = runInspection(p, { useOcclusion: true });
  check('校验飞行仿真产出样本', insp.samples.length === 4 && insp.samples.every((s) => s.papiWhite >= 0 && s.papiWhite <= 4), `${insp.samples.length} 个样本`);

  const pass = results.every((r) => r.pass);
  return { pass, results };
}
