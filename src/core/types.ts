/**
 * 全局领域类型定义。
 *
 * 坐标约定（机场局部米制坐标系，与渲染引擎解耦）：
 *   x —— 沿跑道着陆方向（航空器从 x < 入口 一侧进近，向 +x 飞行）
 *   y —— 侧向，正值为飞行员面向 +x 时的右侧（纯几何计算只使用水平距离，手性不影响真值）
 *   z —— 海拔/标高，单位米（同一机场基准面）
 * 角度除特别说明外，配置与对外 API 一律使用“度”，内部三角函数可用弧度。
 */

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

export type LightKind =
  | 'approach'
  | 'threshold'
  | 'edge'
  | 'centerline'
  | 'tdz'
  | 'papi';

/** 光强分布剖面：相对光轴夹角(度) -> 相对光强 0..1 */
export interface DistributionProfile {
  /** 水平波束半宽（度，仅用于生成默认曲线/提示） */
  horizontalBeamHalfAngleDeg: number;
  /** 垂直波束半宽（度） */
  verticalBeamHalfAngleDeg: number;
  /** 径向采样点，angleDeg 为离轴角，factor 为光强比例 */
  points: { angleDeg: number; factor: number }[];
}

export interface LightTypeConfig {
  kind: LightKind;
  label: string;
  enabled: boolean;
  /** CSS 颜色，如 #ffffff */
  color: string;
  /** 峰值光强 cd */
  intensityCd: number;
  distribution: DistributionProfile;
  /** 布设间距（米），不同灯种含义不同 */
  spacingM: number;
  /** 进近灯长度/排数等长度参数（米） */
  extentM: number;
}

export interface PapiUnitConfig {
  id: string;
  /** 红白过渡中心角（度，相对水平） */
  angleDeg: number;
  /** 红白过渡带全宽（度），不是一刀切 */
  transitionWidthDeg: number;
}

export interface PapiConfig {
  enabled: boolean;
  side: 'left' | 'right';
  /** 灯列相对跑道中线的横向距离（米，正数；左右由 side 决定） */
  lateralOffsetM: number;
  /** 灯列相对跑道入口（x = displacedThreshold）的纵向位置（米，+x 方向） */
  longitudinalFromThresholdM: number;
  /** 四个灯箱横向间距（米） */
  unitSpacingM: number;
  /** 灯箱光学中心离地高度（米） */
  mountHeightM: number;
  units: PapiUnitConfig[];
  redColor: string;
  whiteColor: string;
}

export interface LightingConfig {
  types: Record<Exclude<LightKind, 'papi'>, LightTypeConfig>;
  papi: PapiConfig;
  /** 故障灯实例 id 列表 */
  failedIds: string[];
}

export interface RunwayConfig {
  designation: string;
  lengthM: number;
  widthM: number;
  /** 入口内移距离：物理端 x=0，运行入口 x=displacedThresholdM */
  displacedThresholdM: number;
  /** 物理端起点标高 z（米） */
  startElevationM: number;
  /** 纵坡（%，沿 +x 抬升为正） */
  longitudinalGradePct: number;
  /** 每侧道肩宽度（米） */
  shoulderWidthM: number;
}

export interface ElevationGrid {
  cols: number;
  rows: number;
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
  /** 长度 cols*rows，行优先；值为地面标高 z（米） */
  heights: number[];
}

export interface TerrainConfig {
  source: 'procedural' | 'imported';
  /** 程序化地形起伏幅度（米） */
  reliefM: number;
  /** 网格分辨率（每边格点数） */
  resolution: number;
  /** 导入的高程网格（source=imported 时） */
  grid: ElevationGrid | null;
}

export interface AirportProfile {
  icao: string;
  name: string;
  city: string;
  /** 机场基准标高（米） */
  elevationM: number;
  runway: RunwayConfig;
  terrain: TerrainConfig;
}

export interface TrackPoint {
  x: number;
  y: number;
  z: number;
}

export interface DeviationTrack {
  name: string;
  source: 'generated-sample' | 'imported';
  points: TrackPoint[];
  note?: string;
}

export interface RouteConfig {
  glideSlopeDeg: number;
  /** 决断高度，相对入口标高的高（米） */
  decisionHeightM: number;
  /** 入口飞越高度 TCH（米） */
  thresholdCrossingHeightM: number;
  /** 最后进近起始距入口距离（米） */
  finalLengthM: number;
  /** 生成航迹的采样间隔（米） */
  sampleSpacingM: number;
  activeSource: 'generated' | 'imported';
  importedTrack: DeviationTrack | null;
}

export interface EnvironmentConfig {
  /** 气象光学视距 MOR（米） */
  visibilityM: number;
  /** 雨强 0..1 */
  rain: number;
  /** 背景城市灯光强度/密度 0..1 */
  cityLights: number;
  /** 夜天光/环境亮度 0..1 */
  ambient: number;
}

export interface ViewSettings {
  /** 渲染分辨率缩放（相对 CSS 像素） */
  renderScale: number;
  /** 帧率上限/目标 */
  targetFps: number;
  glowEnabled: boolean;
  /** 驾驶舱框架 */
  cockpitFrame: boolean;
  /** 显示遮挡分析辅助 */
  showOcclusionHelpers: boolean;
}

export type ObstacleKind = 'tree' | 'crane' | 'building';

export interface Obstacle {
  id: string;
  kind: ObstacleKind;
  name: string;
  x: number;
  y: number;
  /** 基底标高；缺省按地形/跑道采样 */
  baseZ?: number;
  heightM: number;
  /** 树冠/主体包围半径（米） */
  radiusM: number;
  /** 塔吊臂长（米） */
  jibLengthM?: number;
  /** 塔吊大臂指向方位角（度，domain atan2(y,x) 约定） */
  jibAzimuthDeg?: number;
  /** 塔吊塔身宽度（米） */
  mastWidthM?: number;
}

export interface InspectionConfig {
  /** 距入口的进近距离网格（米，入口之前为正距离） */
  distancesM: number[];
  /** 相对标准下滑道的高度偏差网格（米） */
  heightOffsetsM: number[];
  /** 侧向偏离网格（米） */
  lateralOffsetsM: number[];
}

export interface Project {
  schemaVersion: number;
  airport: AirportProfile;
  lighting: LightingConfig;
  route: RouteConfig;
  environment: EnvironmentConfig;
  view: ViewSettings;
  obstacles: Obstacle[];
  inspection: InspectionConfig;
}

/** 由布设配置生成的一盏具体灯 */
export interface LampInstance {
  id: string;
  kind: LightKind;
  position: Vec3;
  /** 光束水平指向方位角（度） */
  aimAzimuthDeg: number;
  /** 光束轴仰角（度） */
  aimElevationDeg: number;
  intensityCd: number;
  /** 0..1 RGB */
  color: [number, number, number];
  /** 渲染基尺寸（米） */
  sizeM: number;
  papiIndex?: number;
}

export interface SchemeMeta {
  id: string;
  name: string;
  updatedAt: number;
  createdAt: number;
}
