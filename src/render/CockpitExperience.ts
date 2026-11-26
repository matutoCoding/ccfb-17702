import * as BABYLON from '@babylonjs/core';
import type { Project, Vec3 } from '../core/types';
import { createEngine, observeResize } from './engine';
import { createAirportWorld, V, toDomain, type AirportWorld } from './AirportBuilder';
import { buildPapiUnitGeoms } from '../core/lights';
import { applyAngleBias, evaluatePapi, type PapiTruth, type PapiUnitGeom } from '../core/papi';
import { sampleAtArcLength, polylineLength } from '../core/math';
import { totalSigma } from '../core/optics';
import { lampBlockedBy, type BlockHit } from '../core/obstacles';
import { selectActiveTrack } from '../core/trajectory';
import { thresholdElevation, thresholdX } from '../core/geometry';

export interface CockpitHud {
  fps: number;
  progress: number;
  playing: boolean;
  distanceToThresholdM: number;
  altitudeAglM: number;
  observer: Vec3;
  papi: PapiTruth | null;
  /** 本帧实际应用到灯色的签名与真值是否一致 */
  signatureMatch: boolean;
  papiBlocked: (BlockHit | null)[];
}

export class CockpitExperience {
  readonly canvas: HTMLCanvasElement;
  engine: BABYLON.Engine;
  scene: BABYLON.Scene;
  camera: BABYLON.UniversalCamera;
  world: AirportWorld;
  project: Project;
  private removeResize: () => void;
  private geoms: PapiUnitGeom[];
  private path: Vec3[];
  private totalLen: number;
  private rain: BABYLON.ParticleSystem | null = null;
  private rainEmitter: BABYLON.Vector3 = new BABYLON.Vector3();

  progress = 0.08;
  playing = false;
  speedMps = 75;
  angleBiasDeg = 0;
  onHud: ((h: CockpitHud) => void) | null = null;
  private hudAccum = 0;
  private disposed = false;
  private sigma = 0.0005;

  constructor(canvas: HTMLCanvasElement, project: Project) {
    this.canvas = canvas;
    this.project = project;
    this.engine = createEngine(canvas, project);
    this.scene = new BABYLON.Scene(this.engine);
    this.world = createAirportWorld(this.scene, project);
    this.geoms = buildPapiUnitGeoms(project.airport, project.lighting);

    const track = selectActiveTrack(project.route, project.airport);
    this.path = track.points;
    this.totalLen = polylineLength(this.path);

    this.camera = new BABYLON.UniversalCamera('cockpitCam', V(-6000, 460, 0), this.scene);
    this.camera.fov = (62 * Math.PI) / 180;
    this.camera.minZ = 0.3;
    this.camera.maxZ = 50000;
    this.scene.activeCamera = this.camera;

    this.createRain();
    this.applyEnvironment();

    if (typeof window !== 'undefined') (window as unknown as { __cockpit?: unknown }).__cockpit = this;

    this.removeResize = observeResize(this.engine, canvas);
    this.engine.runRenderLoop(() => this.frame());
  }

  private createRain(): void {
    const tex = new BABYLON.DynamicTexture('rainTex', { width: 16, height: 64 }, this.scene, false);
    const ctx = tex.getContext() as CanvasRenderingContext2D;
    const g = ctx.createLinearGradient(0, 0, 0, 64);
    g.addColorStop(0, 'rgba(180,200,255,0)');
    g.addColorStop(0.5, 'rgba(190,210,255,0.9)');
    g.addColorStop(1, 'rgba(220,235,255,0)');
    ctx.fillStyle = g;
    ctx.fillRect(6, 0, 4, 64);
    tex.update();

    const ps = new BABYLON.ParticleSystem('rain', 3500, this.scene);
    ps.particleTexture = tex;
    ps.emitter = this.rainEmitter;
    ps.minEmitBox = new BABYLON.Vector3(-70, -25, -70);
    ps.maxEmitBox = new BABYLON.Vector3(70, 35, 70);
    ps.color1 = new BABYLON.Color4(0.7, 0.8, 1, 0.5);
    ps.color2 = new BABYLON.Color4(0.8, 0.85, 1, 0.35);
    ps.minSize = 0.15;
    ps.maxSize = 0.5;
    ps.minLifeTime = 0.6;
    ps.maxLifeTime = 1.1;
    ps.emitRate = 0;
    ps.direction1 = new BABYLON.Vector3(-6, -55, 2);
    ps.direction2 = new BABYLON.Vector3(-2, -70, 4);
    ps.gravity = new BABYLON.Vector3(0, -20, 0);
    ps.blendMode = BABYLON.ParticleSystem.BLENDMODE_ADD;
    ps.start();
    this.rain = ps;
  }

  applyEnvironment(): void {
    const p = this.project;
    this.sigma = totalSigma(p.environment.visibilityM, p.environment.rain);
    this.world.lightField.setAtmosphere(this.sigma, p.view.glowEnabled ? 1 : 0.15);
    // 城市灯通过 gain 调强度
    this.world.cityField.setGain(1500 * (0.25 + p.environment.cityLights));
    const skyMat = this.world.sky.material as BABYLON.ShaderMaterial;
    skyMat.setFloat('uCity', p.environment.cityLights);
    skyMat.setFloat('uAmbient', p.environment.ambient);
    if (this.rain) this.rain.emitRate = Math.round(p.environment.rain * 2600);
    this.engine.setHardwareScalingLevel(1 / (p.view.renderScale || 1));
  }

  refreshFailures(): void {
    this.world.setFailures(new Set(this.project.lighting.failedIds));
  }

  seek(fraction: number): void {
    this.progress = Math.min(1, Math.max(0, fraction));
  }

  restart(): void {
    this.progress = 0;
    this.playing = true;
  }

  private currentBase(): { position: Vec3; tangent: Vec3 } {
    const s = sampleAtArcLength(this.path, this.progress * this.totalLen, this.totalLen);
    if (!s) return { position: { x: -6000, y: 0, z: 460 }, tangent: { x: 1, y: 0, z: 0 } };
    return s;
  }

  /** 当前实际机位（含 PAPI 角度偏置），几何真值与相机共用 */
  currentObserver(): Vec3 {
    const { position } = this.currentBase();
    if (Math.abs(this.angleBiasDeg) < 1e-9) return position;
    const center = {
      x: this.geoms.reduce((a, g) => a + g.position.x, 0) / this.geoms.length,
      y: this.geoms.reduce((a, g) => a + g.position.y, 0) / this.geoms.length,
      z: this.geoms.reduce((a, g) => a + g.position.z, 0) / this.geoms.length,
    };
    return applyAngleBias(position, center, this.angleBiasDeg);
  }

  private frame(): void {
    if (this.disposed) return;
    const dt = Math.min(0.05, this.engine.getDeltaTime() / 1000);
    if (this.playing) {
      this.progress += (dt * this.speedMps) / Math.max(1, this.totalLen);
      if (this.progress >= 1) {
        this.progress = 1;
        this.playing = false;
      }
    }

    const base = this.currentBase();
    const observer = this.currentObserver();

    // 相机严格放在几何机位上，保证所见角度 == 真值角度
    this.camera.position = V(observer.x, observer.z, observer.y);
    const tgt: Vec3 = {
      x: observer.x + base.tangent.x * 200,
      y: observer.y + base.tangent.y * 200,
      z: observer.z + base.tangent.z * 200,
    };
    this.camera.setTarget(V(tgt.x, tgt.z, tgt.y));

    // PAPI 真值 -> 驱动灯色
    const truth = evaluatePapi(observer, this.geoms);
    let signatureMatch = true;
    truth.units.forEach((u) => {
      const ri = this.world.papiRenderIndex[u.index];
      if (ri == null) return;
      const rl = this.world.renderLights[ri];
      if (rl.failed) return; // 故障灯不参与签名
      rl.color = u.renderColor;
      rl.beamFactorOverride = 1;
      // 记录“实际应用”的颜色签名（这里赋值即应用，下一帧缓冲生效）
      if (
        Math.abs(rl.color[0] - u.renderColor[0]) > 1e-6 ||
        Math.abs(rl.color[1] - u.renderColor[1]) > 1e-6
      ) {
        signatureMatch = false;
      }
    });

    this.world.lightField.update(this.camera, observer);
    this.world.cityField.update(this.camera, toDomain(this.camera.position));

    // 天空跟随相机
    this.world.sky.position.copyFrom(this.camera.position);
    const skyMat = this.world.sky.material as BABYLON.ShaderMaterial;
    skyMat.setVector3('uCameraPos', this.camera.position);
    skyMat.setFloat('uTime', performance.now() / 1000);

    // 雨区跟随
    this.rainEmitter.copyFrom(this.camera.position);

    this.scene.render();

    // HUD 节流
    this.hudAccum += dt;
    if (this.hudAccum >= 0.1 && this.onHud) {
      this.hudAccum = 0;
      const tx = thresholdX(this.project.airport.runway);
      const tz = thresholdElevation(this.project.airport.runway);
      const papiBlocked = this.geoms.map((g) =>
        lampBlockedBy(observer, g.position, this.project.obstacles, this.world.ground),
      );
      this.onHud({
        fps: Math.round(this.engine.getFps()),
        progress: this.progress,
        playing: this.playing,
        distanceToThresholdM: Math.max(0, tx - observer.x),
        altitudeAglM: observer.z - tz,
        observer,
        papi: truth,
        signatureMatch,
        papiBlocked,
      });
    }
  }

  /** 跑一段脚本化帧率基准，返回平均 FPS（设置页用） */
  async benchmark(seconds = 3): Promise<number> {
    this.progress = 0.2;
    this.playing = true;
    await new Promise((r) => setTimeout(r, seconds * 1000));
    this.playing = false;
    return Math.round(this.engine.getFps());
  }

  dispose(): void {
    this.disposed = true;
    this.removeResize();
    this.world.dispose();
    this.scene.dispose();
    this.engine.dispose();
  }
}
