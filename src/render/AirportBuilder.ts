import * as BABYLON from '@babylonjs/core';
import type { LampInstance, Project, Vec3 } from '../core/types';
import { buildLampInstances } from '../core/lights';
import { createGroundFn } from '../core/world';
import { seededRng } from '../core/math';
import { LightField, type RenderLight } from './LightField';
import { SKY_FRAGMENT, SKY_VERTEX } from './shaders';

/**
 * 构造巴比伦坐标，按视觉顺序传参：V(纵向 x, 向上 up, 侧向 lateral)，
 * 即调用处通常写 V(p.x, p.z, p.y)。Babylon 也是 y 向上、z 侧向，故恒等映射。
 */
export function V(x: number, up: number, lateral: number): BABYLON.Vector3 {
  return new BABYLON.Vector3(x, up, lateral);
}
/** Babylon(x, y上, z侧) -> domain{x, y侧, z上} */
export function toDomain(p: BABYLON.Vector3): Vec3 {
  return { x: p.x, y: p.z, z: p.y };
}

export function setupNightScene(scene: BABYLON.Scene, project: Project): void {
  const amb = project.environment.ambient;
  scene.clearColor = new BABYLON.Color4(0.012, 0.018, 0.04, 1);
  const fog = new BABYLON.Color3(0.05 + amb * 0.05, 0.07 + amb * 0.06, 0.12 + amb * 0.08);
  scene.fogColor = fog;
  // FOGMODE_EXP 因子为 exp(-density*d)，直接与光学消光系数 σ 对齐
  scene.fogMode = BABYLON.Scene.FOGMODE_EXP;
  const sigma = 2.996 / Math.max(50, project.environment.visibilityM);
  scene.fogDensity = sigma * 1.05;

  const hemi = new BABYLON.HemisphericLight('hemi', new BABYLON.Vector3(0.2, 1, 0.1), scene);
  hemi.intensity = 0.18 + amb * 0.5;
  hemi.diffuse = new BABYLON.Color3(0.55, 0.66, 0.95);
  hemi.groundColor = new BABYLON.Color3(0.08, 0.09, 0.12);

  const moon = new BABYLON.DirectionalLight('moon', new BABYLON.Vector3(-0.55, -0.42, 0.35), scene);
  moon.intensity = 0.25 + amb * 0.4;
  moon.diffuse = new BABYLON.Color3(0.7, 0.8, 1.0);
}

export function updateFog(scene: BABYLON.Scene, project: Project): number {
  const sigma = 2.996 / Math.max(50, project.environment.visibilityM);
  scene.fogMode = BABYLON.Scene.FOGMODE_EXP;
  scene.fogDensity = sigma * 1.05;
  const fog = new BABYLON.Color3(
    0.05 + project.environment.ambient * 0.05,
    0.07 + project.environment.ambient * 0.06,
    0.12 + project.environment.ambient * 0.08,
  );
  scene.fogColor = fog;
  return sigma;
}

/** 地形网格（按高程函数） */
function buildTerrain(scene: BABYLON.Scene, project: Project): BABYLON.Mesh {
  const grid = project.airport.terrain.grid;
  const minX = grid?.minX ?? -9000;
  const maxX = grid?.maxX ?? 6000;
  const minY = grid?.minY ?? -7500;
  const maxY = grid?.maxY ?? 7500;
  const segX = 150;
  const segY = 150;
  const ground = createGroundFn(project);

  const positions: number[] = [];
  const indices: number[] = [];
  const colors: number[] = [];
  for (let j = 0; j <= segY; j++) {
    for (let i = 0; i <= segX; i++) {
      const x = minX + ((maxX - minX) * i) / segX;
      const y = minY + ((maxY - minY) * j) / segY;
      const z = ground(x, y);
      positions.push(x, z, y);
      // 顶点色：低处深绿褐，高处岩灰，夜间整体压暗
      const hNorm = BABYLON.Scalar.Clamp((z - project.airport.elevationM + 20) / 260, 0, 1);
      const flat = Math.abs(y) < 260 && x > -5000 && x < 4000;
      let r = 0.1 + hNorm * 0.16;
      let g = 0.13 + hNorm * 0.12;
      let b = 0.09 + hNorm * 0.1;
      if (flat) {
        r = 0.07;
        g = 0.09;
        b = 0.07;
      }
      colors.push(r, g, b, 1);
    }
  }
  const cols = segX + 1;
  for (let j = 0; j < segY; j++) {
    for (let i = 0; i < segX; i++) {
      const a = j * cols + i;
      const b = a + 1;
      const c = a + cols;
      const d = c + 1;
      indices.push(a, c, b, b, c, d);
    }
  }
  const mesh = new BABYLON.Mesh('terrain', scene);
  const vd = new BABYLON.VertexData();
  vd.positions = positions;
  vd.indices = indices;
  vd.colors = colors;
  const normals: number[] = [];
  BABYLON.VertexData.ComputeNormals(positions, indices, normals);
  vd.normals = normals;
  vd.applyToMesh(mesh);
  mesh.useVertexColors = true;

  const mat = new BABYLON.StandardMaterial('terrainMat', scene);
  mat.specularColor = new BABYLON.Color3(0.02, 0.02, 0.03);
  mat.fogEnabled = true;
  mesh.material = mat;
  mesh.receiveShadows = false;
  return mesh;
}

/** 用 Canvas 绘制跑道标识纹理 */
function makeRunwayTexture(scene: BABYLON.Scene, project: Project): BABYLON.DynamicTexture {
  const rw = project.airport.runway;
  const CW = 4096;
  const CH = 512;
  const tex = new BABYLON.DynamicTexture('rwTex', { width: CW, height: CH }, scene, false);
  const ctx = tex.getContext() as CanvasRenderingContext2D;

  // 沥青
  ctx.fillStyle = '#1c1f24';
  ctx.fillRect(0, 0, CW, CH);
  const rng = seededRng(42);
  for (let i = 0; i < 26000; i++) {
    const g = 22 + Math.floor(rng() * 26);
    ctx.fillStyle = `rgba(${g},${g + 2},${g + 6},0.5)`;
    ctx.fillRect(rng() * CW, rng() * CH, 2, 2);
  }

  // 米 -> 纹理像素：u 沿长度 x，v 沿宽度 y
  const px = (x: number) => (x / rw.lengthM) * CW;
  const py = (y: number) => CH / 2 - (y / rw.widthM) * CH;
  const fillRectM = (x0: number, y0: number, x1: number, y1: number) => {
    const X0 = px(Math.min(x0, x1));
    const X1 = px(Math.max(x0, x1));
    const Y0 = py(Math.max(y0, y1));
    const Y1 = py(Math.min(y0, y1));
    ctx.fillRect(X0, Y0, X1 - X0, Y1 - Y0);
  };

  ctx.fillStyle = 'rgba(235,240,245,0.92)';
  // 边线
  fillRectM(0, rw.widthM / 2 - 1.2, rw.lengthM, rw.widthM / 2);
  fillRectM(0, -rw.widthM / 2, rw.lengthM, -rw.widthM / 2 + 1.2);
  // 中线虚线（入口后）
  const tx = rw.displacedThresholdM;
  for (let x = tx + 20; x < rw.lengthM - 60; x += 30) {
    fillRectM(x, -0.9, x + 18, 0.9);
  }
  // 入口斑马线
  for (let y = -rw.widthM / 2 + 3; y < rw.widthM / 2 - 3; y += 5) {
    fillRectM(tx, y, tx + 42, y + 2.4);
  }
  // 接地带标志
  for (let x = tx + 150; x < tx + 900; x += 150) {
    fillRectM(x, -12, x + 6, -4);
    fillRectM(x, 4, x + 6, 12);
  }
  // 内移箭头
  ctx.fillStyle = 'rgba(235,240,245,0.8)';
  for (let x = 40; x < tx - 20; x += 45) {
    const cx = px(x);
    const cy = CH / 2;
    ctx.beginPath();
    ctx.moveTo(cx + 26, cy);
    ctx.lineTo(cx - 10, cy - 22);
    ctx.lineTo(cx - 10, cy + 22);
    ctx.closePath();
    ctx.fill();
  }
  // 跑道编号
  ctx.fillStyle = 'rgba(240,244,250,0.95)';
  const des = rw.designation.split('/')[0] ?? '05';
  ctx.font = 'bold 150px Arial';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.save();
  ctx.translate(px(tx + 120), py(0));
  ctx.rotate(Math.PI / 2);
  ctx.fillText(des, 0, 0);
  ctx.restore();

  tex.update();
  tex.anisotropicFilteringLevel = 8;
  tex.wrapU = BABYLON.Texture.CLAMP_ADDRESSMODE;
  tex.wrapV = BABYLON.Texture.CLAMP_ADDRESSMODE;
  return tex;
}

function buildRunway(scene: BABYLON.Scene, project: Project): BABYLON.Mesh {
  const rw = project.airport.runway;
  const z0 = rw.startElevationM;
  const grade = rw.longitudinalGradePct / 100;
  const zL = z0 + grade * rw.lengthM;

  // 道肩（更宽、略低）
  const shoulderW = rw.widthM + rw.shoulderWidthM * 2;
  const sh = new BABYLON.Mesh('shoulder', scene);
  {
    const hw = shoulderW / 2;
    const pos = [
      0, z0 - 0.08, -hw,
      rw.lengthM, zL - 0.08, -hw,
      rw.lengthM, zL - 0.08, hw,
      0, z0 - 0.08, hw,
    ];
    const vd = new BABYLON.VertexData();
    vd.positions = pos;
    vd.indices = [0, 2, 1, 0, 3, 2];
    vd.normals = [0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0];
    vd.applyToMesh(sh);
    const m = new BABYLON.StandardMaterial('shoulderMat', scene);
    m.diffuseColor = new BABYLON.Color3(0.1, 0.11, 0.12);
    m.specularColor = BABYLON.Color3.Black();
    m.backFaceCulling = false;
    sh.material = m;
  }

  // 道面
  const runway = new BABYLON.Mesh('runway', scene);
  const hw = rw.widthM / 2;
  const positions = [
    0, z0, -hw,
    rw.lengthM, zL, -hw,
    rw.lengthM, zL, hw,
    0, z0, hw,
  ];
  const uvs = [0, 0, 1, 0, 1, 1, 0, 1];
  const vd = new BABYLON.VertexData();
  vd.positions = positions;
  vd.indices = [0, 2, 1, 0, 3, 2];
  vd.uvs = uvs;
  const normals: number[] = [];
  BABYLON.VertexData.ComputeNormals(positions, [0, 2, 1, 0, 3, 2], normals);
  vd.normals = normals;
  vd.applyToMesh(runway);

  const mat = new BABYLON.StandardMaterial('runwayMat', scene);
  const tex = makeRunwayTexture(scene, project);
  mat.diffuseTexture = tex;
  mat.emissiveTexture = tex;
  mat.emissiveColor = new BABYLON.Color3(0.34, 0.36, 0.4);
  mat.diffuseColor = new BABYLON.Color3(0.5, 0.52, 0.58);
  mat.specularColor = new BABYLON.Color3(0.06, 0.06, 0.08);
  mat.backFaceCulling = false;
  mat.fogEnabled = true;
  runway.material = mat;
  return runway;
}

function buildObstacleMeshes(scene: BABYLON.Scene, project: Project, ground: (x: number, y: number) => number): BABYLON.TransformNode[] {
  const nodes: BABYLON.TransformNode[] = [];
  for (const o of project.obstacles) {
    const baseZ = o.baseZ ?? ground(o.x, o.y);
    const root = new BABYLON.TransformNode('obs-' + o.id, scene);
    root.position = V(o.x, baseZ, o.y);
    root.metadata = { obstacleId: o.id };

    if (o.kind === 'tree') {
      const trunk = BABYLON.MeshBuilder.CreateCylinder(o.id + '-trunk', { height: o.heightM * 0.45, diameter: Math.max(0.6, o.radiusM * 0.24) }, scene);
      trunk.position.y = (o.heightM * 0.45) / 2;
      trunk.parent = root;
      const tm = new BABYLON.StandardMaterial(o.id + '-tm', scene);
      tm.diffuseColor = new BABYLON.Color3(0.22, 0.15, 0.08);
      tm.specularColor = BABYLON.Color3.Black();
      trunk.material = tm;

      const crown = BABYLON.MeshBuilder.CreateSphere(o.id + '-crown', { diameter: o.radiusM * 2, segments: 10 }, scene);
      crown.position.y = o.heightM * 0.62;
      crown.scaling.y = o.heightM / (o.radiusM * 1.7);
      crown.parent = root;
      const cm = new BABYLON.StandardMaterial(o.id + '-cm', scene);
      cm.diffuseColor = new BABYLON.Color3(0.07, 0.16, 0.08);
      cm.specularColor = BABYLON.Color3.Black();
      crown.material = cm;
    } else if (o.kind === 'crane') {
      const w = o.mastWidthM ?? 2.6;
      const mast = BABYLON.MeshBuilder.CreateBox(o.id + '-mast', { width: w, height: o.heightM, depth: w }, scene);
      mast.position.y = o.heightM / 2;
      mast.parent = root;
      const mm = new BABYLON.StandardMaterial(o.id + '-mm', scene);
      mm.diffuseColor = new BABYLON.Color3(0.95, 0.72, 0.1);
      mm.emissiveColor = new BABYLON.Color3(0.25, 0.16, 0.0);
      mast.material = mm;

      const jibLen = o.jibLengthM ?? 50;
      const azRad = ((o.jibAzimuthDeg ?? 90) * Math.PI) / 180;
      // 与 obstacles.ts 的大臂胶囊同一方位：domain(cos,sin) -> babylon(x, z)
      const dir = new BABYLON.Vector3(Math.cos(azRad), 0, Math.sin(azRad));
      const orient = new BABYLON.Quaternion();
      BABYLON.Quaternion.FromUnitVectorsToRef(new BABYLON.Vector3(1, 0, 0), dir, orient);

      const jib = BABYLON.MeshBuilder.CreateBox(o.id + '-jib', { width: jibLen, height: 2.4, depth: 2.4 }, scene);
      jib.position = new BABYLON.Vector3((dir.x * jibLen) / 2, o.heightM, (dir.z * jibLen) / 2);
      jib.rotationQuaternion = orient;
      jib.parent = root;
      jib.material = mm;

      const counterLen = jibLen * 0.35;
      const counter = BABYLON.MeshBuilder.CreateBox(o.id + '-cnt', { width: counterLen, height: 3, depth: 3 }, scene);
      counter.position = new BABYLON.Vector3((-dir.x * counterLen) / 2, o.heightM, (-dir.z * counterLen) / 2);
      counter.rotationQuaternion = orient;
      counter.parent = root;
      counter.material = mm;

      // 塔顶红色障碍灯
      const beacon = BABYLON.MeshBuilder.CreateSphere(o.id + '-beacon', { diameter: 2.2, segments: 8 }, scene);
      beacon.position.y = o.heightM + 2;
      beacon.parent = root;
      const bm = new BABYLON.StandardMaterial(o.id + '-bm', scene);
      bm.emissiveColor = new BABYLON.Color3(1, 0.05, 0.05);
      beacon.material = bm;
    } else {
      const b = BABYLON.MeshBuilder.CreateBox(o.id + '-b', { width: o.radiusM * 1.7, height: o.heightM, depth: o.radiusM * 1.7 }, scene);
      b.position.y = o.heightM / 2;
      b.parent = root;
      const bm = new BABYLON.StandardMaterial(o.id + '-bm2', scene);
      bm.diffuseColor = new BABYLON.Color3(0.12, 0.13, 0.16);
      bm.emissiveColor = new BABYLON.Color3(0.03, 0.04, 0.06);
      b.material = bm;
    }
    nodes.push(root);
  }
  return nodes;
}

function buildSky(scene: BABYLON.Scene, project: Project): BABYLON.Mesh {
  const sky = BABYLON.MeshBuilder.CreateSphere('sky', { diameter: 42000, sideOrientation: BABYLON.Mesh.BACKSIDE }, scene);
  const mat = new BABYLON.ShaderMaterial(
    'skyMat',
    scene,
    { vertexSource: SKY_VERTEX, fragmentSource: SKY_FRAGMENT },
    {
      attributes: ['position'],
      uniforms: ['world', 'worldViewProjection', 'uCameraPos', 'uTime', 'uCity', 'uCityDir', 'uAmbient', 'uFogColor'],
    },
  );
  mat.setVector3('uCameraPos', BABYLON.Vector3.Zero());
  mat.setFloat('uTime', 0);
  mat.setFloat('uCity', project.environment.cityLights);
  mat.setVector3('uCityDir', new BABYLON.Vector3(-0.4, 0, 0.9));
  mat.setFloat('uAmbient', project.environment.ambient);
  mat.setColor3('uFogColor', scene.fogColor as BABYLON.Color3);
  mat.disableDepthWrite = true;
  sky.material = mat;
  sky.isPickable = false;
  sky.infiniteDistance = false;
  return sky;
}

function buildCityLights(scene: BABYLON.Scene, project: Project): LightField {
  const rng = seededRng(99);
  const lights: RenderLight[] = [];
  const intensity = project.environment.cityLights;
  // 山谷/远端城镇暖光点
  for (let i = 0; i < 420; i++) {
    const angle = -Math.PI * 0.15 + rng() * Math.PI * 1.3; // 朝向 -x 远端一片
    const dist = 5200 + rng() * 3200;
    const x = -2500 + Math.cos(angle) * dist * 0.8 - 2000;
    const y = Math.sin(angle) * dist * 0.9;
    const z = createGroundFn(project)(x, y) + 4 + rng() * 18;
    lights.push({
      id: 'city-' + i,
      position: { x, y, z },
      color: [1, 0.72 + rng() * 0.2, 0.4],
      intensityCd: 1200 + rng() * 2600 * intensity,
      sizeM: 6 + rng() * 8,
      aimAzimuthDeg: 180,
      aimElevationDeg: 0,
      distribution: null,
      intensityScale: 0.4 + intensity,
    });
  }
  const field = new LightField('cityLights', scene, lights, { gain: 1500, toneExposure: 1.1 });
  field.setAtmosphere(0.0003, 0.8);
  return field;
}

export interface AirportWorld {
  lamps: LampInstance[];
  renderLights: RenderLight[];
  lightField: LightField;
  cityField: LightField;
  sky: BABYLON.Mesh;
  obstacleNodes: BABYLON.TransformNode[];
  ground: (x: number, y: number) => number;
  /** papi 实例在 renderLights 中的下标（按 papiIndex） */
  papiRenderIndex: number[];
  setFailures: (failedIds: Set<string>) => void;
  dispose: () => void;
}

export function createAirportWorld(scene: BABYLON.Scene, project: Project): AirportWorld {
  setupNightScene(scene, project);
  const ground = createGroundFn(project);
  buildTerrain(scene, project);
  buildRunway(scene, project);
  const obstacleNodes = buildObstacleMeshes(scene, project, ground);
  const sky = buildSky(scene, project);

  const lamps = buildLampInstances(project.airport, project.lighting);
  const failed = new Set(project.lighting.failedIds);
  const renderLights: RenderLight[] = lamps.map((l) => {
    const dist =
      l.kind === 'papi'
        ? null
        : project.lighting.types[l.kind as Exclude<LampInstance['kind'], 'papi'>]?.distribution ?? null;
    return {
      id: l.id,
      position: l.position,
      color: l.color,
      intensityCd: l.intensityCd,
      sizeM: l.sizeM,
      aimAzimuthDeg: l.aimAzimuthDeg,
      aimElevationDeg: l.aimElevationDeg,
      distribution: dist,
      failed: failed.has(l.id),
    };
  });

  const lightField = new LightField('airfieldLights', scene, renderLights);
  const cityField = buildCityLights(scene, project);

  const papiRenderIndex: number[] = [];
  renderLights.forEach((r, i) => {
    const lamp = lamps[i];
    if (lamp.kind === 'papi' && lamp.papiIndex != null) papiRenderIndex[lamp.papiIndex] = i;
  });

  const setFailures = (ids: Set<string>) => {
    renderLights.forEach((r, i) => {
      r.failed = ids.has(lamps[i].id);
    });
  };

  return {
    lamps,
    renderLights,
    lightField,
    cityField,
    sky,
    obstacleNodes,
    ground,
    papiRenderIndex,
    setFailures,
    dispose: () => {
      lightField.dispose();
      cityField.dispose();
    },
  };
}
