import type { RunwayConfig, Vec3 } from './types';

/** 运行入口在 domain 坐标中的 x（物理端为 0，入口内移 d） */
export function thresholdX(rw: RunwayConfig): number {
  return rw.displacedThresholdM;
}

/** 跑道物理末端 x */
export function runwayEndX(rw: RunwayConfig): number {
  return rw.lengthM;
}

/** 跑道表面标高（考虑纵坡） */
export function runwaySurfaceZ(rw: RunwayConfig, x: number): number {
  return rw.startElevationM + (rw.longitudinalGradePct / 100) * x;
}

export function thresholdElevation(rw: RunwayConfig): number {
  return runwaySurfaceZ(rw, thresholdX(rw));
}

/** 跑道中线点 */
export function centerlinePoint(rw: RunwayConfig, x: number): Vec3 {
  return { x, y: 0, z: runwaySurfaceZ(rw, x) };
}

/**
 * 接地带瞄准点：入口后约 300m（或跑道长度 1/6，取较小者的合理值）。
 * 下滑道与跑道面的设计交点附近。
 */
export function touchdownAimX(rw: RunwayConfig): number {
  return thresholdX(rw) + Math.min(300, rw.lengthM * 0.15);
}

/** 判断点是否在跑道道面范围内（含 x 与宽度） */
export function isOnRunway(rw: RunwayConfig, p: { x: number; y: number }): boolean {
  return p.x >= 0 && p.x <= rw.lengthM && Math.abs(p.y) <= rw.widthM / 2;
}
