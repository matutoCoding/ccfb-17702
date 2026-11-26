import * as BABYLON from '@babylonjs/core';
import type { Project } from '../core/types';

/** 创建带分辨率缩放与高性能参数的引擎 */
export function createEngine(canvas: HTMLCanvasElement, project: Project): BABYLON.Engine {
  const engine = new BABYLON.Engine(
    canvas,
    true,
    {
      powerPreference: 'high-performance',
      stencil: false,
      antialias: true,
      preserveDrawingBuffer: false,
      disableWebGL2Support: false,
    },
    false, // 不自动适配 DPR，用 renderScale 显式控制，保证 1080p 性能可预期
  );
  const scale = project.view.renderScale || 1;
  engine.setHardwareScalingLevel(1 / scale);
  return engine;
}

export function observeResize(engine: BABYLON.Engine, canvas: HTMLCanvasElement): () => void {
  const onResize = () => engine.resize();
  const ro = new ResizeObserver(onResize);
  ro.observe(canvas.parentElement ?? canvas);
  window.addEventListener('resize', onResize);
  return () => {
    ro.disconnect();
    window.removeEventListener('resize', onResize);
  };
}
