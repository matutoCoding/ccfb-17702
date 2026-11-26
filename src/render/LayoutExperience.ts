import * as BABYLON from '@babylonjs/core';
import type { Project, Vec3 } from '../core/types';
import { createEngine, observeResize } from './engine';
import { createAirportWorld, V, toDomain, type AirportWorld } from './AirportBuilder';
import { buildPapiUnitGeoms } from '../core/lights';
import { evaluatePapi } from '../core/papi';

export interface LineSegment {
  a: Vec3;
  b: Vec3;
  color: 'red' | 'green' | 'amber' | 'cyan';
}

export class LayoutExperience {
  engine: BABYLON.Engine;
  scene: BABYLON.Scene;
  camera: BABYLON.ArcRotateCamera;
  world: AirportWorld;
  project: Project;
  private removeResize: () => void;
  private occRoot: BABYLON.TransformNode;
  onFps: ((fps: number) => void) | null = null;
  onLampClick: ((lampId: string) => void) | null = null;
  private fpsAccum = 0;
  private disposed = false;

  constructor(canvas: HTMLCanvasElement, project: Project) {
    this.project = project;
    this.engine = createEngine(canvas, project);
    this.scene = new BABYLON.Scene(this.engine);
    this.world = createAirportWorld(this.scene, project);
    this.world.lightField.mesh.isPickable = true;

    const target = V(650, project.airport.elevationM + 10, 0);
    this.camera = new BABYLON.ArcRotateCamera('orbit', -Math.PI / 2, 1.15, 3400, target, this.scene);
    this.camera.lowerRadiusLimit = 40;
    this.camera.upperRadiusLimit = 16000;
    this.camera.maxZ = 50000;
    this.camera.minZ = 0.5;
    this.camera.wheelDeltaPercentage = 0.01;
    this.camera.pinchDeltaPercentage = 0.01;
    this.camera.attachControl(canvas, true);

    this.occRoot = new BABYLON.TransformNode('occRoot', this.scene);

    this.scene.onPointerObservable.add((pi) => {
      if (pi.type !== BABYLON.PointerEventTypes.POINTERTAP) return;
      const pick = pi.pickInfo;
      if (pick?.hit && pick.pickedMesh === this.world.lightField.mesh && pick.faceId != null) {
        const lampIndex = Math.floor(pick.faceId / 2);
        const lamp = this.world.lamps[lampIndex];
        if (lamp && this.onLampClick) this.onLampClick(lamp.id);
      }
    });

    this.applyEnvironment();
    this.removeResize = observeResize(this.engine, canvas);
    this.engine.runRenderLoop(() => this.frame());
  }

  applyEnvironment(): void {
    const p = this.project;
    const sigma = 2.996 / Math.max(50, p.environment.visibilityM);
    this.world.lightField.setAtmosphere(sigma, p.view.glowEnabled ? 1 : 0.15);
    this.world.cityField.setGain(1500 * (0.25 + p.environment.cityLights));
    const skyMat = this.world.sky.material as BABYLON.ShaderMaterial;
    skyMat.setFloat('uCity', p.environment.cityLights);
    skyMat.setFloat('uAmbient', p.environment.ambient);
    this.engine.setHardwareScalingLevel(1 / (p.view.renderScale || 1));
  }

  refreshFailures(): void {
    this.world.setFailures(new Set(this.project.lighting.failedIds));
  }

  setView(preset: 'perspective' | 'top' | 'approach'): void {
    const target = V(650, this.project.airport.elevationM + 5, 0);
    this.camera.setTarget(target);
    if (preset === 'top') {
      this.camera.alpha = -Math.PI / 2;
      this.camera.beta = 0.05;
      this.camera.radius = 5200;
    } else if (preset === 'approach') {
      this.camera.alpha = Math.PI;
      this.camera.beta = 1.35;
      this.camera.radius = 4200;
    } else {
      this.camera.alpha = -Math.PI / 2.4;
      this.camera.beta = 1.1;
      this.camera.radius = 3200;
    }
  }

  /** 绘制遮挡线段与观察者标记 */
  setOcclusion(observer: Vec3 | null, segments: LineSegment[]): void {
    this.occRoot.getChildMeshes().forEach((m) => m.dispose());
    this.occRoot.getChildren().forEach((n) => {
      if (n instanceof BABYLON.TransformNode && n !== this.occRoot) n.dispose?.();
    });

    if (observer) {
      const marker = BABYLON.MeshBuilder.CreateSphere('obsMarker', { diameter: 14, segments: 12 }, this.scene);
      marker.position = V(observer.x, observer.z, observer.y);
      marker.parent = this.occRoot;
      const m = new BABYLON.StandardMaterial('obsMarkerMat', this.scene);
      m.emissiveColor = new BABYLON.Color3(0.2, 0.9, 1);
      marker.material = m;
      marker.isPickable = false;
    }

    const groups: Record<string, BABYLON.Vector3[][]> = { red: [], green: [], amber: [], cyan: [] };
    for (const s of segments) {
      groups[s.color].push([V(s.a.x, s.a.z, s.a.y), V(s.b.x, s.b.z, s.b.y)]);
    }
    const colorMap: Record<string, BABYLON.Color3> = {
      red: new BABYLON.Color3(1, 0.15, 0.1),
      green: new BABYLON.Color3(0.2, 1, 0.4),
      amber: new BABYLON.Color3(1, 0.75, 0.1),
      cyan: new BABYLON.Color3(0.2, 0.85, 1),
    };
    for (const key of Object.keys(groups)) {
      if (groups[key].length === 0) continue;
      const lines = BABYLON.MeshBuilder.CreateLineSystem(
        'occ-' + key,
        { lines: groups[key], updatable: false },
        this.scene,
      );
      lines.color = colorMap[key];
      lines.parent = this.occRoot;
      lines.isPickable = false;
      (lines as unknown as { fogEnabled: boolean }).fogEnabled = false;
      const lm = lines.material as unknown as { fogEnabled?: boolean; disableLighting?: boolean } | null;
      if (lm) lm.fogEnabled = false;
    }
  }

  clearOcclusion(): void {
    this.setOcclusion(null, []);
  }

  private frame(): void {
    if (this.disposed) return;
    const observer = toDomain(this.camera.position);

    // 轨道相机视角下 PAPI 颜色同样由几何真值驱动（移动相机即可见红白变化）
    const geoms = buildPapiUnitGeoms(this.project.airport, this.project.lighting);
    const truth = evaluatePapi(observer, geoms);
    truth.units.forEach((u) => {
      const ri = this.world.papiRenderIndex[u.index];
      if (ri == null) return;
      const rl = this.world.renderLights[ri];
      if (rl.failed) return;
      rl.color = u.renderColor;
      rl.beamFactorOverride = 1;
    });

    this.world.lightField.update(this.camera, observer);
    this.world.cityField.update(this.camera, observer);
    this.world.sky.position.copyFrom(this.camera.position);
    const skyMat = this.world.sky.material as BABYLON.ShaderMaterial;
    skyMat.setVector3('uCameraPos', this.camera.position);
    skyMat.setFloat('uTime', performance.now() / 1000);

    this.scene.render();

    this.fpsAccum += this.engine.getDeltaTime() / 1000;
    if (this.fpsAccum > 0.5 && this.onFps) {
      this.fpsAccum = 0;
      this.onFps(Math.round(this.engine.getFps()));
    }
  }

  dispose(): void {
    this.disposed = true;
    this.removeResize();
    this.world.dispose();
    this.scene.dispose();
    this.engine.dispose();
  }
}
