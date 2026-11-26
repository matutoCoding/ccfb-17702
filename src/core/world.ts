import type { Project } from './types';
import { groundElevation } from './terrain';
import { runwaySurfaceZ } from './geometry';

/**
 * 统一的地面标高查询：跑道/道肩范围内用跑道纵坡表面，
 * 其余用地形网格/程序化地形。渲染放置障碍物与遮挡计算共用，保证一致。
 */
export function createGroundFn(project: Project): (x: number, y: number) => number {
  const rw = project.airport.runway;
  return (x: number, y: number): number => {
    if (x >= -60 && x <= rw.lengthM + 60 && Math.abs(y) <= rw.widthM / 2 + rw.shoulderWidthM + 4) {
      return runwaySurfaceZ(rw, Math.max(0, Math.min(rw.lengthM, x)));
    }
    return groundElevation(project.airport.terrain, project.airport.elevationM, x, y);
  };
}
