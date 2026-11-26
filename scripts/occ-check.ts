import { createDefaultProject } from '../src/core/sampleData.ts';
import { buildLampInstances } from '../src/core/lights.ts';
import { createGroundFn } from '../src/core/world.ts';
import { lampBlockedBy } from '../src/core/obstacles.ts';
import { thresholdX, thresholdElevation } from '../src/core/geometry.ts';
import type { Vec3 } from '../src/core/types.ts';

const p = createDefaultProject();
const lamps = buildLampInstances(p.airport, p.lighting);
const ground = createGroundFn(p);
const tx = thresholdX(p.airport.runway);
const tz = thresholdElevation(p.airport.runway);

let best: { obs: Vec3; count: number; examples: string[] } | null = null;
let totalHits = 0;
for (let d = 400; d <= 6000; d += 100) {
  for (const lat of [-160, -120, -90, -60, -30, 0, 30, 60, 90, 120, 160]) {
    for (const agl of [30, 50, 80, 120]) {
      const obs: Vec3 = { x: tx - d, y: lat, z: tz + agl };
      // 排除观察者距任一障碍物过近的退化机位
      if (p.obstacles.some((o) => Math.hypot(o.x - obs.x, o.y - obs.y) < 120)) continue;
      const examples: string[] = [];
      let count = 0;
      for (const l of lamps) {
        const hit = lampBlockedBy(obs, l, p.obstacles, ground);
        if (hit) {
          count++;
          if (examples.length < 5) examples.push(`${l.id}<-${hit.obstacleName}:${hit.part}`);
        }
      }
      totalHits += count;
      // 偏好数量适中（2~20）且在中近距离的案例
      if (count >= 2 && count <= 20 && (!best || (d < 2500 ? 1 : 0) > 0)) {
        if (!best || Math.abs(count - 8) < Math.abs(best.count - 8)) best = { obs, count, examples };
      }
    }
  }
}
console.log('total blocked lamp-samples across search:', totalHits);
if (best) {
  console.log('best observer:', JSON.stringify(best.obs), 'count', best.count);
  console.log('examples:', best.examples);
}
