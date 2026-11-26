# 机场助航灯光视景推演系统

TypeScript + Babylon.js 的浏览器端机场助航灯光布设 / 进近 / 校验飞行推演工具。
灯光光晕与大气散射为自写 GLSL；所有方案经 IndexedDB 本地持久化。内置一套虚构测试机场
**ZULN 云岭支线机场**、程序化高程地形与确定性“手飞偏差轨迹”，无需任何外部数据或密钥。

## 运行

```bash
npm install
npm run dev        # http://127.0.0.1:5173
npm run build      # 类型无关的生产构建到 dist/
npm run preview    # 预览生产构建 http://127.0.0.1:5181
```

质量验证：

```bash
npm test           # vitest：PAPI 真值、空间几何、遮挡、默认数据链路（16 项）
npm run selftest   # Node 直跑 9 项系统自检
npm run typecheck  # tsc --noEmit
```

## 六个页面

| 页面 | 能力 |
| --- | --- |
| 机场档案 | 跑道真实长宽、入口内移、纵坡、道肩、标高；高程网格 JSON / 二维数组 / CSV 导入，程序化地形重生成；俯视设色与纵坡剖面图 |
| 灯光布设 | 进近灯、入口灯、边灯、中线灯、接地带灯、PAPI 独立启用/颜色/峰值光强/光强分布曲线（预设 + 角度:比例 高级编辑）；PAPI 四角与红白过渡带宽度可调；3D 轨道视景点灯切换故障；树木/塔吊遮挡查询、3D 红线与极坐标遮挡方位图 |
| 进近航线 | 下滑角 + 决断高 DH + TCH 生成直线下滑航迹与决断点；一键生成确定性手飞偏差轨迹；导入 JSON/CSV（`distanceM,lateralM,heightAglM` 或绝对 `x,y,z`）；俯视/剖面曲线与偏差统计 |
| 驾驶舱视景 | 沿当前航迹自动/拖动飞行；能见度 MOR、雨、城市背景、环境亮度实时调节；自写灯光着色器实现 Allard 衰减、指数透射与雾中 Mie 光晕展宽；雨粒子；HUD；PAPI 实时判读 vs 几何真值逐帧对照 |
| 校验飞行 | 距离 × 高度偏差 × 侧偏网格仿真，逐灯计算光强分布/Allard 照度/大气透射/故障/遮挡；各灯种可见数-距离曲线、PAPI 白灯数-仰角阶梯真值曲线、距离×高差热力图、明细表与 CSV 导出 |
| 设置 | IndexedDB 方案保存/加载/删除、整工程 JSON 导入导出、渲染分辨率缩放/光晕开关、9 项浏览器自检、恢复测试数据 |

## PAPI 判读为何与几何真值“完全一致”

`src/core/papi.ts` 是唯一判读来源，视景灯色、HUD、真值表、校验曲线、自测全部调用它：

1. 由观察者与每个灯箱的真实空间位置求视线几何仰角
   `ε = atan2(z_obs − z_unit, horizontalDistance)`；
2. 与该灯箱校准中心角 `θ_i`、有限过渡带全宽 `w_i` 比较：
   `ε < θ−w/2` 红，`ε > θ+w/2` 白，之间按 smoothstep 得 `whiteFraction`（视觉为粉）；
3. 离散“几红几白”按过渡中心判定：`ε ≥ θ` 记白。

默认采用 **0.5° 等间隔、中值 3.0°** 的校验型校准角 `[3.75, 3.25, 2.75, 2.25]`：

- 3.00° → **2 红 2 白**
- 3.50°（偏高 0.5°）→ **1 红 3 白（恰好多一个白灯）**

`observerAtCenterElevation / applyAngleBias` 以 PAPI 灯列中心反解高度，保证几何仰角精确变化。
另提供 ICAO 20 角分间隔预设。过渡带不是一刀切：带内灯色连续红→粉→白。

### 自动化验收钩子（浏览器控制台 / Playwright）

```js
await window.__AFVL__.acceptance();
// { onPath:{white:2,red:2}, plus05:{white:3,red:1}, pass:true }
window.__AFVL_SELFTEST__();          // 9 项自检
window.__AFVL__.papiTruthAtElevation(3.5).readout; // "1红 3白"
window.__AFVL_STORE__;               // 全局状态/IndexedDB 方案 API
```

## 能见度与灯光可见性模型

- Koschmieder：`σ = ln(1/0.05) / MOR ≈ 2.996 / MOR`；雨另加附加消光。
- 点光源夜间 Allard 定律：`E = I · D(离轴角) / d² · exp(−σd)`，`E ≥ 阈值` 判可见。
- Babylon 标准材质雾使用 `FOGMODE_EXP` 且 `fogDensity ≈ σ`，与自写灯光着色器同口径。

## 遮挡几何

`src/core/obstacles.ts` 把树/塔吊/楼解析为球、竖直圆柱、胶囊包围体，对
“观察者→灯”线段做解析求交；渲染用的是同一组尺寸/方位（`AirportBuilder`），
保证“所见包围体即所算”。遮挡方位同时输出极坐标区间。

## 性能策略（目标 1080p ≥ 50 FPS）

- 约 560 盏跑道灯具合并为**单个公告板光场网格 / 1 次绘制**，城市灯为第二个光场；
- 每盏灯的光晕用恒定屏幕像素尺寸 + 距离/雾衰减，避免巨型面片与过度绘制；
- 无阴影、无后期辉光栈；地形为单一顶点色网格；障碍物数量精简；
- 渲染分辨率缩放 75%–150% 可调，右上角实时 FPS 徽标（≥50 绿 / ≥30 黄）。
- 在 RTX 3060 + Chromium 实测驾驶舱持续 60 FPS（活动网格约 11 个）。核显/软件渲染可用 75% 缩放。

## 目录

```
src/core     纯领域：类型、PAPI、光学、几何、地形、灯光布设、障碍物、航迹、校验、IndexedDB、状态、自检
src/render   Babylon 引擎宿主、机场构建、LightField 自定义光场、GLSL、驾驶舱/轨道体验
src/ui       无框架 hyperscript 控件、Canvas 图表与六个页面
tests        vitest 单测；scripts/selftest.ts 为 Node 自检
```

坐标约定：`x` 沿跑道着陆方向（航空器由 `x < 入口` 向 `+x`），`y` 为侧向，`z` 为海拔（米）。
渲染层映射到 Babylon 的 `(x, z向上, y侧向)`。
