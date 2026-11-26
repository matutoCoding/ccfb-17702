import * as BABYLON from '@babylonjs/core';
import type { DistributionProfile, Vec3 } from '../core/types';
import { offAxisAngleDeg, sampleDistribution } from '../core/optics';
import { GLOW_FRAGMENT, GLOW_VERTEX } from './shaders';

export interface RenderLight {
  id: string;
  position: Vec3;
  color: [number, number, number];
  intensityCd: number;
  sizeM: number;
  aimAzimuthDeg: number;
  aimElevationDeg: number;
  distribution?: DistributionProfile | null;
  failed?: boolean;
  /** 直接指定波束因子（PAPI 等）；否则按分布曲线与机位计算 */
  beamFactorOverride?: number | null;
  /** 额外强度倍率（城市灯等） */
  intensityScale?: number;
}

/**
 * 把成百上千盏灯合并成一个带自定义着色器的公告板网格，
 * 每帧只更新一个动态顶点缓冲，绘制调用为 1，保障 1080p 帧率。
 */
export class LightField {
  readonly mesh: BABYLON.Mesh;
  readonly lights: RenderLight[];
  private scene: BABYLON.Scene;
  private positions: Float32Array;
  private colors: Float32Array;
  private params: Float32Array;
  private gain: number;
  private toneExposure: number;
  private sigma = 0.0003;
  private glow = 1;

  constructor(
    name: string,
    scene: BABYLON.Scene,
    lights: RenderLight[],
    opts: { gain?: number; toneExposure?: number } = {},
  ) {
    this.scene = scene;
    this.lights = lights;
    this.gain = opts.gain ?? 240;
    this.toneExposure = opts.toneExposure ?? 1.35;

    const n = lights.length;
    const vertCount = n * 4;
    this.positions = new Float32Array(vertCount * 3);
    this.colors = new Float32Array(vertCount * 4);
    this.params = new Float32Array(vertCount * 2);
    const uvs = new Float32Array(vertCount * 2);
    const indices = new Uint32Array(n * 6);

    for (let i = 0; i < n; i++) {
      const b = i * 4;
      const uvBase = b * 2;
      uvs[uvBase + 0] = 0;
      uvs[uvBase + 1] = 0;
      uvs[uvBase + 2] = 1;
      uvs[uvBase + 3] = 0;
      uvs[uvBase + 4] = 1;
      uvs[uvBase + 5] = 1;
      uvs[uvBase + 6] = 0;
      uvs[uvBase + 7] = 1;
      const ib = i * 6;
      indices[ib + 0] = b + 0;
      indices[ib + 1] = b + 1;
      indices[ib + 2] = b + 2;
      indices[ib + 3] = b + 0;
      indices[ib + 4] = b + 2;
      indices[ib + 5] = b + 3;
    }

    const mesh = new BABYLON.Mesh(name, scene);
    mesh.setVerticesData(BABYLON.VertexBuffer.PositionKind, this.positions, true);
    mesh.setVerticesData(BABYLON.VertexBuffer.UVKind, uvs, false);
    mesh.setVerticesData(BABYLON.VertexBuffer.ColorKind, this.colors, true);
    mesh.setVerticesData(BABYLON.VertexBuffer.UV2Kind, this.params, true);
    mesh.setIndices(indices);
    mesh.isPickable = false;
    mesh.alwaysSelectAsActiveMesh = true;
    mesh.doNotSyncBoundingInfo = true;

    const mat = new BABYLON.ShaderMaterial(
      name + '-glow',
      scene,
      { vertexSource: GLOW_VERTEX, fragmentSource: GLOW_FRAGMENT },
      {
        attributes: ['position', 'uv', 'color', 'uv2'],
        uniforms: ['worldViewProjection', 'uSigma', 'uGain', 'uGlow', 'uToneExposure'],
        needAlphaBlending: true,
      },
    );
    mat.backFaceCulling = false;
    mat.disableDepthWrite = true;
    mat.alphaMode = BABYLON.Engine.ALPHA_ONEONE;
    mat.setFloat('uSigma', this.sigma);
    mat.setFloat('uGain', this.gain);
    mat.setFloat('uGlow', this.glow);
    mat.setFloat('uToneExposure', this.toneExposure);
    mesh.material = mat;
    this.mesh = mesh;

    // 首次填充（相机尚未就绪时用固定轴）
    this.rebuild(null, { x: 0, y: 0, z: 0 });
  }

  setAtmosphere(sigma: number, glow: number): void {
    this.sigma = sigma;
    this.glow = glow;
    const mat = this.mesh.material as BABYLON.ShaderMaterial;
    mat.setFloat('uSigma', sigma);
    mat.setFloat('uGlow', glow ? 1 : 0);
  }

  /** 依据当前相机与观察者位置重建公告板顶点 */
  update(camera: BABYLON.Camera | null, observerDomain: Vec3): void {
    this.rebuild(camera, observerDomain);
    this.mesh.updateVerticesData(BABYLON.VertexBuffer.PositionKind, this.positions);
    this.mesh.updateVerticesData(BABYLON.VertexBuffer.ColorKind, this.colors);
    this.mesh.updateVerticesData(BABYLON.VertexBuffer.UV2Kind, this.params);
  }

  private rebuild(camera: BABYLON.Camera | null, observer: Vec3): void {
    // 相机正交基（Babylon 世界坐标：x=domain.x, y=domain.z(上), z=domain.y）
    let rx = 1,
      ry = 0,
      rz = 0;
    let ux = 0,
      uy = 1,
      uz = 0;
    if (camera) {
      const f = camera.getForwardRay(1).direction;
      let r = BABYLON.Vector3.Cross(BABYLON.Vector3.Up(), f);
      if (r.lengthSquared() < 1e-6) r = new BABYLON.Vector3(1, 0, 0);
      r.normalize();
      const u = BABYLON.Vector3.Cross(f, r).normalize();
      rx = r.x;
      ry = r.y;
      rz = r.z;
      ux = u.x;
      uy = u.y;
      uz = u.z;
    }

    for (let i = 0; i < this.lights.length; i++) {
      const L = this.lights[i];
      const cx = L.position.x;
      const cy = L.position.z; // domain z(up) -> babylon y
      const cz = L.position.y; // domain y -> babylon z

      const dx = observer.x - L.position.x;
      const dy = observer.y - L.position.y;
      const dz = observer.z - L.position.z;
      const dist = Math.sqrt(dx * dx + dy * dy + dz * dz) || 1;

      let beam = 1;
      if (L.beamFactorOverride != null) beam = L.beamFactorOverride;
      else if (L.distribution) {
        const oa = offAxisAngleDeg(L.position, observer, L.aimAzimuthDeg, L.aimElevationDeg);
        beam = sampleDistribution(L.distribution, oa.totalDeg);
      }
      const effectiveI = L.failed ? 0 : L.intensityCd * (L.intensityScale ?? 1) * beam;

      // 屏幕恒定像素大小的光晕：按当前相机 fov 与绘制缓冲高度，把“像素半径”换算成世界半宽，
      // 这样远处是清晰点光源而不会因纯世界尺寸缩成亚像素，近处也不会出现巨型面片。
      let half: number;
      if (camera) {
        const engine = this.scene.getEngine();
        const renderH = Math.max(1, engine.getRenderHeight());
        const fov = (camera as BABYLON.UniversalCamera).fov ?? 1.05;
        const worldPerPx = (2 * dist * Math.tan(fov / 2)) / renderH;
        const halfPx = BABYLON.Scalar.Clamp(5 + L.sizeM * 1.7, 7, 15);
        half = halfPx * worldPerPx;
      } else {
        half = L.sizeM * 2;
      }
      half = Math.min(half, dist * 0.25);
      half = Math.max(half, 0.05);

      const pb = i * 12; // 4 verts * 3
      const cb = i * 16; // 4 verts * 4 (rgba)
      const qb = i * 8; // 4 verts * 2

      const signs: Array<[number, number]> = [
        [-1, -1],
        [1, -1],
        [1, 1],
        [-1, 1],
      ];
      for (let k = 0; k < 4; k++) {
        const [sx, sy] = signs[k];
        const vi = pb + k * 3;
        this.positions[vi + 0] = cx + rx * sx * half + ux * sy * half;
        this.positions[vi + 1] = cy + ry * sx * half + uy * sy * half;
        this.positions[vi + 2] = cz + rz * sx * half + uz * sy * half;

        const ci = cb + k * 4;
        if (L.failed) {
          this.colors[ci + 0] = 0;
          this.colors[ci + 1] = 0;
          this.colors[ci + 2] = 0;
          this.colors[ci + 3] = 0;
        } else {
          this.colors[ci + 0] = L.color[0];
          this.colors[ci + 1] = L.color[1];
          this.colors[ci + 2] = L.color[2];
          this.colors[ci + 3] = 1;
        }

        const qi = qb + k * 2;
        this.params[qi + 0] = effectiveI;
        this.params[qi + 1] = dist;
      }
    }
  }

  setGain(g: number): void {
    this.gain = g;
    (this.mesh.material as BABYLON.ShaderMaterial).setFloat('uGain', g);
  }

  dispose(): void {
    this.mesh.dispose(false, true);
  }
}
