import type {
  DistributionProfile,
  LightTypeConfig,
  Project,
} from './types';
import { VALIDATION_PAPI_ANGLES } from './papi';
import { createSampleGrid } from './terrain';

/** 生成常见波束分布曲线（离轴角 deg -> factor） */
export function beamProfile(kind: 'narrow' | 'runway' | 'wide' | 'omnidirectional'): DistributionProfile {
  switch (kind) {
    case 'narrow':
      return {
        horizontalBeamHalfAngleDeg: 4,
        verticalBeamHalfAngleDeg: 3,
        points: [
          { angleDeg: 0, factor: 1 },
          { angleDeg: 2, factor: 0.92 },
          { angleDeg: 4, factor: 0.5 },
          { angleDeg: 7, factor: 0.12 },
          { angleDeg: 12, factor: 0.02 },
          { angleDeg: 25, factor: 0 },
          { angleDeg: 90, factor: 0 },
        ],
      };
    case 'runway':
      return {
        horizontalBeamHalfAngleDeg: 12,
        verticalBeamHalfAngleDeg: 6,
        points: [
          { angleDeg: 0, factor: 1 },
          { angleDeg: 3, factor: 0.95 },
          { angleDeg: 6, factor: 0.8 },
          { angleDeg: 10, factor: 0.5 },
          { angleDeg: 15, factor: 0.22 },
          { angleDeg: 25, factor: 0.06 },
          { angleDeg: 45, factor: 0.01 },
          { angleDeg: 90, factor: 0 },
        ],
      };
    case 'wide':
      return {
        horizontalBeamHalfAngleDeg: 30,
        verticalBeamHalfAngleDeg: 15,
        points: [
          { angleDeg: 0, factor: 1 },
          { angleDeg: 10, factor: 0.9 },
          { angleDeg: 20, factor: 0.7 },
          { angleDeg: 35, factor: 0.4 },
          { angleDeg: 55, factor: 0.15 },
          { angleDeg: 90, factor: 0.03 },
        ],
      };
    case 'omnidirectional':
      return {
        horizontalBeamHalfAngleDeg: 90,
        verticalBeamHalfAngleDeg: 60,
        points: [
          { angleDeg: 0, factor: 1 },
          { angleDeg: 30, factor: 0.95 },
          { angleDeg: 60, factor: 0.85 },
          { angleDeg: 90, factor: 0.7 },
          { angleDeg: 120, factor: 0.5 },
          { angleDeg: 180, factor: 0.3 },
        ],
      };
  }
}

function lightCfg(partial: LightTypeConfig): LightTypeConfig {
  return partial;
}

export function createDefaultProject(): Project {
  const elev = 430;
  return {
    schemaVersion: 1,
    airport: {
      icao: 'ZULN',
      name: '云岭支线机场',
      city: '云岭市',
      elevationM: elev,
      runway: {
        designation: '05/23',
        lengthM: 2600,
        widthM: 45,
        displacedThresholdM: 180,
        startElevationM: elev,
        longitudinalGradePct: 0.4,
        shoulderWidthM: 7.5,
      },
      terrain: {
        source: 'procedural',
        reliefM: 220,
        resolution: 96,
        grid: createSampleGrid(96, 96, -9000, 6000, -7500, 7500, elev),
      },
    },
    lighting: {
      types: {
        approach: lightCfg({
          kind: 'approach',
          label: '进近灯',
          enabled: true,
          color: '#ffffff',
          intensityCd: 20000,
          distribution: beamProfile('narrow'),
          spacingM: 30,
          extentM: 900,
        }),
        threshold: lightCfg({
          kind: 'threshold',
          label: '入口灯',
          enabled: true,
          color: '#19ff7a',
          intensityCd: 12000,
          distribution: beamProfile('runway'),
          spacingM: 3,
          extentM: 0,
        }),
        edge: lightCfg({
          kind: 'edge',
          label: '跑道边灯',
          enabled: true,
          color: '#eaf2ff',
          intensityCd: 8000,
          distribution: beamProfile('omnidirectional'),
          spacingM: 60,
          extentM: 0,
        }),
        centerline: lightCfg({
          kind: 'centerline',
          label: '中线灯',
          enabled: true,
          color: '#ffffff',
          intensityCd: 6000,
          distribution: beamProfile('runway'),
          spacingM: 15,
          extentM: 0,
        }),
        tdz: lightCfg({
          kind: 'tdz',
          label: '接地带灯',
          enabled: true,
          color: '#ffffff',
          intensityCd: 7000,
          distribution: beamProfile('runway'),
          spacingM: 30,
          extentM: 900,
        }),
      },
      papi: {
        enabled: true,
        side: 'left',
        lateralOffsetM: 52,
        longitudinalFromThresholdM: 260,
        unitSpacingM: 9,
        mountHeightM: 3.2,
        redColor: '#ff2a1a',
        whiteColor: '#fff6e0',
        units: VALIDATION_PAPI_ANGLES.map((a, i) => ({
          id: `PAPI-${i + 1}`,
          angleDeg: a,
          transitionWidthDeg: 0.12,
        })),
      },
      failedIds: [],
    },
    route: {
      glideSlopeDeg: 3.0,
      decisionHeightM: 60,
      thresholdCrossingHeightM: 15,
      finalLengthM: 12000,
      sampleSpacingM: 60,
      activeSource: 'generated',
      importedTrack: null,
    },
    environment: {
      visibilityM: 6000,
      rain: 0,
      cityLights: 0.6,
      ambient: 0.35,
    },
    view: {
      renderScale: 1,
      targetFps: 60,
      glowEnabled: true,
      cockpitFrame: true,
      showOcclusionHelpers: true,
    },
    // 周边树木带 + 两台塔吊，布置在进近灯/边灯侧后方，可用于演示遮挡但不压在默认飞行轴线上
    obstacles: [
      { id: 'tree-1', kind: 'tree', name: '杨树 A', x: -1350, y: -96, heightM: 22, radiusM: 9 },
      { id: 'tree-2', kind: 'tree', name: '杨树 B', x: -1650, y: -128, heightM: 26, radiusM: 11 },
      { id: 'tree-3', kind: 'tree', name: '松树 C', x: -1950, y: 96, heightM: 18, radiusM: 7 },
      { id: 'tree-4', kind: 'tree', name: '槐树林 D', x: -900, y: 118, heightM: 20, radiusM: 12 },
      { id: 'tree-5', kind: 'tree', name: '杨树 E', x: -2300, y: -150, heightM: 28, radiusM: 12 },
      { id: 'crane-1', kind: 'crane', name: '塔吊 1 号', x: -1750, y: 150, heightM: 75, radiusM: 6, jibLengthM: 60, jibAzimuthDeg: 210, mastWidthM: 3 },
      { id: 'crane-2', kind: 'crane', name: '塔吊 2 号', x: 900, y: 180, heightM: 62, radiusM: 5, jibLengthM: 52, jibAzimuthDeg: 20, mastWidthM: 2.6 },
      { id: 'bld-1', kind: 'building', name: '机场业务楼', x: 350, y: 260, heightM: 24, radiusM: 34 },
    ],
    inspection: {
      distancesM: [300, 600, 1000, 1500, 2000, 3000, 4500, 6000],
      heightOffsetsM: [-60, -30, -15, 0, 15, 30, 60],
      lateralOffsetsM: [-60, -20, 0, 20, 60],
    },
  };
}
