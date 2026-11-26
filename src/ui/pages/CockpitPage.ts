import { store } from '../../core/store';
import type { ShellApi } from '../ctx';
import { h, card, btn, slider, checkField, selectField } from '../dom';
import { CockpitExperience, type CockpitHud } from '../../render/CockpitExperience';
import { rgbToCss } from '../../core/math';

export function mountCockpitPage(root: HTMLElement, api: ShellApi): () => void {
  const p = store.project;
  const canvas = h('canvas') as HTMLCanvasElement;

  // ---------- HUD 元素 ----------
  const hudDist = h('span', { class: 'v' }, '—');
  const hudAlt = h('span', { class: 'v' }, '—');
  const hudAng = h('span', { class: 'v' }, '—');
  const hudSpd = h('span', { class: 'v' }, Math.round(75 * 3.6).toString());
  const hudDots = [0, 1, 2, 3].map(() => h('div', { class: 'dot' }) as HTMLDivElement);
  const bigDots = [0, 1, 2, 3].map(() => h('div', { class: 'lens' }) as HTMLDivElement);
  const hudReadout = h('div', { style: 'color:#fff;font-weight:800;font-size:15px;align-self:center;min-width:74px;text-align:center' }, '—');
  const matchBadge = h('span', { class: 'badge badge-ok' }, '等待视景…');
  const blockBadge = h('span', { class: 'badge badge-ok' }, 'PAPI 视线无遮挡');
  const faultBadge = h('span', { class: 'badge badge-warn', style: 'display:none' }, '');

  const hud = h('div', { class: 'hud-overlay' },
    h('div', { class: 'hud-top-left' },
      h('div', { class: 'hud-box hud-kv' },
        h('div', null, h('div', { class: 'k' }, '距入口'), hudDist, h('div', { class: 'k' }, 'm')),
        h('div', null, h('div', { class: 'k' }, '高 AGL'), hudAlt, h('div', { class: 'k' }, 'm')),
        h('div', null, h('div', { class: 'k' }, 'PAPI 中心仰角'), hudAng, h('div', { class: 'k' }, '°')),
      ),
    ),
    h('div', { class: 'hud-papi' }, ...hudDots, hudReadout),
    h('div', { style: 'position:absolute;right:14px;top:12px;display:flex;flex-direction:column;gap:6px;align-items:flex-end' }, faultBadge, matchBadge, blockBadge),
    h('div', { class: 'hud-bottom' },
      h('div', { class: 'hud-box hud-kv' },
        h('div', null, h('div', { class: 'k' }, '表速 km/h'), hudSpd),
      ),
    ),
  );

  const frame = h('div', { class: 'cockpit-frame' }, h('div', { class: 'cockpit-pillar l' }), h('div', { class: 'cockpit-pillar r' }));
  frame.style.display = p.view.cockpitFrame ? 'block' : 'none';

  const viewport = h('div', { class: 'viewport-col', style: 'min-height:560px' }, canvas, frame, hud);

  // ---------- 播放条 ----------
  const playBtn = btn('▶ 播放', () => {
    if (!exp) return;
    exp.playing = !exp.playing;
    playBtn.textContent = exp.playing ? '⏸ 暂停' : '▶ 播放';
  }, { primary: true, small: true });
  const restartBtn = btn('⟲ 重来', () => { exp?.restart(); playBtn.textContent = '⏸ 暂停'; }, { small: true });
  const progress = h('input', { type: 'range', min: 0, max: 1000, value: 80 }) as HTMLInputElement;
  let seeking = false;
  const releaseSeek = () => (seeking = false);
  progress.addEventListener('pointerdown', () => (seeking = true));
  window.addEventListener('pointerup', releaseSeek);
  progress.addEventListener('input', () => exp?.seek(Number(progress.value) / 1000));
  const playbar = h('div', { class: 'playbar' }, playBtn, restartBtn, progress);

  let exp: CockpitExperience | null = null;
  let cancelled = false;
  setTimeout(() => {
    if (cancelled || !canvas.isConnected) return;
    try {
      exp = new CockpitExperience(canvas, p);
      exp.onHud = updateHud;
    } catch (e) {
      console.error(e);
      viewport.appendChild(h('div', { class: 'empty-hint', style: 'position:absolute;inset:20px' }, 'WebGL 初始化失败：' + (e as Error).message));
    }
  }, 0);

  // ---------- 真值表 ----------
  const truthRows = p.lighting.papi.units.map((u, i) => {
    const elEps = h('span', { class: 'mono' }, '—');
    const elDelta = h('span', { class: 'mono' }, '—');
    const elState = h('span', { class: 'badge' }, '—');
    const elBlock = h('span', { class: 'small faint' }, '');
    const row = h('div', { class: 'papi-angle-row', style: 'grid-template-columns:52px 1fr 1fr 70px' },
      h('span', { class: 'mono' }, u.id),
      h('span', null, 'ε ', elEps, ' / θ ', u.angleDeg.toFixed(2), '°'),
      h('span', null, 'Δ ', elDelta),
      h('span', { class: 'row gap-sm' }, elState, elBlock),
    );
    return { row, elEps, elDelta, elState, elBlock, i };
  });

  const bigReadout = h('div', { class: 'papi-readout-big' }, '—');
  const truthCard = card('PAPI 几何真值 vs 视景判读（完全同源）',
    h('div', { class: 'papi-lamps' }, ...bigDots.map((d, i) =>
      h('div', { class: 'papi-lamp' }, d, h('div', { class: 'lid' }, p.lighting.papi.units[i].id)))),
    bigReadout,
    h('div', { class: 'row', style: 'justify-content:center' }, matchBadge),
    h('hr', { class: 'sep' }),
    h('div', { class: 'papi-angle-row', style: 'color:var(--txt-faint);font-size:11px' },
      h('span', null, '灯号'), h('span', null, '仰角 ε / 设定 θ'), h('span', null, '偏差 Δ'), h('span', null, '状态')),
    ...truthRows.map((r) => r.row),
    h('div', { id: 'papi-block-line', class: 'small' }),
  );

  function updateHud(h: CockpitHud): void {
    api.setFps(h.fps);
    if (!seeking) progress.value = String(Math.round(h.progress * 1000));
    hudDist.textContent = h.distanceToThresholdM.toFixed(0);
    hudAlt.textContent = h.altitudeAglM.toFixed(1);
    hudAng.textContent = h.papi ? h.papi.centerElevationDeg.toFixed(3) : '—';
    if (exp) hudSpd.textContent = Math.round(exp.speedMps * 3.6).toString();
    if (h.playing) playBtn.textContent = '⏸ 暂停';
    else if (h.progress >= 1) playBtn.textContent = '▶ 播放';

    if (h.papi) {
      bigReadout.textContent = h.papi.readout;
      hudReadout.textContent = h.papi.readout;
      h.papi.units.forEach((u, i) => {
        const css = rgbToCss(u.renderColor);
        const failed = p.lighting.failedIds.includes(`papi-${i}`);
        for (const dot of [hudDots[i], bigDots[i]]) {
          dot.style.background = failed ? '#222' : css;
          dot.style.color = failed ? '#444' : css;
          dot.style.opacity = failed ? '0.35' : '1';
        }
        const r = truthRows[i];
        if (r) {
          r.elEps.textContent = u.elevationDeg.toFixed(3) + '°';
          r.elDelta.textContent = (u.deltaDeg >= 0 ? '+' : '') + u.deltaDeg.toFixed(3) + '°';
          const map = { red: ['红', 'bad'], white: ['白', 'ok'], transition: ['过渡粉', 'warn'] } as const;
          const [txt, tone] = map[u.state];
          r.elState.textContent = failed ? '故障' : txt;
          r.elState.className = `badge badge-${failed ? 'bad' : tone}`;
          const blk = h.papiBlocked[i];
          r.elBlock.textContent = blk ? '🚫' : '';
          r.elBlock.title = blk ? `被 ${blk.obstacleName}·${blk.part} 遮挡` : '';
        }
      });
      const blockedCount = h.papiBlocked.filter(Boolean).length;
      if (blockedCount) {
        blockBadge.className = 'badge badge-bad';
        blockBadge.textContent = `${blockedCount} 个 PAPI 视线被挡`;
      } else {
        blockBadge.className = 'badge badge-ok';
        blockBadge.textContent = 'PAPI 视线无遮挡';
      }
      const failedPapi = [0, 1, 2, 3].filter((i) => p.lighting.failedIds.includes(`papi-${i}`)).length;
      if (failedPapi > 0) {
        faultBadge.style.display = '';
        faultBadge.className = 'badge badge-bad';
        faultBadge.textContent = `⚠ ${failedPapi} 个 PAPI 灯故障：剩余灯组构型异常，不能按常规 2红2白 判读`;
      } else {
        faultBadge.style.display = 'none';
      }
    }
    if (h.signatureMatch) {
      matchBadge.className = 'badge badge-ok';
      matchBadge.textContent = '✓ 视景灯色/判读与几何真值逐帧一致';
    } else {
      matchBadge.className = 'badge badge-warn';
      matchBadge.textContent = '签名不同步（下一帧恢复）';
    }
  }

  // ---------- 偏差校验 ----------
  const biasVal = h('span', { class: 'ctrl-value' }, '0.00°');
  const biasSlider = h('input', { type: 'range', min: -1, max: 1, step: 0.05, value: 0 }) as HTMLInputElement;
  biasSlider.addEventListener('input', () => {
    const v = Number(biasSlider.value);
    if (exp) exp.angleBiasDeg = v;
    biasVal.textContent = (v >= 0 ? '+' : '') + v.toFixed(2) + '°';
  });
  function setBias(v: number): void {
    biasSlider.value = String(v);
    if (exp) exp.angleBiasDeg = v;
    biasVal.textContent = (v >= 0 ? '+' : '') + v.toFixed(2) + '°';
  }
  const biasCard = card('PAPI 角度偏差校验（关键验收）',
    h('div', { class: 'btn-row' },
      btn('对准 3° 下滑道', () => setBias(0), { small: true }),
      btn('偏低 0.5°', () => setBias(-0.5), { small: true }),
      btn('偏高 0.5°（多一白灯）', () => setBias(0.5), { small: true, primary: true }),
    ),
    h('label', { class: 'ctrl' }, h('span', { class: 'ctrl-label' }, '几何仰角偏置', biasVal), h('div', { class: 'ctrl-row' }, biasSlider)),
    h('div', { class: 'muted small' }, '偏置按 PAPI 灯列中心精确反解高度，使中心几何仰角恰好变化对应度数；真值表可核对每一盏。'),
  );

  // ---------- 环境 ----------
  const env = p.environment;
  const envCard = card('能见度 / 雾 / 雨 / 城市背景',
    slider({ label: '气象能见度 MOR', min: 100, max: 15000, step: 50, value: env.visibilityM, format: (v) => (v >= 1000 ? (v / 1000).toFixed(1) + ' km' : v + ' m'), onInput: (v) => { env.visibilityM = v; exp?.applyEnvironment(); } }),
    h('div', { class: 'btn-row' },
      btn('CAVOK 10km', () => setVis(10000), { small: true }),
      btn('轻霾 3km', () => setVis(3000), { small: true }),
      btn('大雾 800m', () => setVis(800), { small: true }),
      btn('浓雾 200m', () => setVis(200), { small: true }),
    ),
    slider({ label: '雨强', min: 0, max: 1, step: 0.05, value: env.rain, format: (v) => `${Math.round(v * 100)}%`, onInput: (v) => { env.rain = v; exp?.applyEnvironment(); } }),
    slider({ label: '背景城市灯光', min: 0, max: 1, step: 0.05, value: env.cityLights, format: (v) => `${Math.round(v * 100)}%`, onInput: (v) => { env.cityLights = v; exp?.applyEnvironment(); } }),
    slider({ label: '夜天光/环境亮度', min: 0, max: 1, step: 0.05, value: env.ambient, format: (v) => `${Math.round(v * 100)}%`, onInput: (v) => { env.ambient = v; exp?.applyEnvironment(); } }),
  );
  function setVis(v: number): void {
    env.visibilityM = v;
    store.update(() => {});
    api.refresh();
  }

  const viewCard = card('视景与性能',
    selectField({
      label: '渲染分辨率缩放', value: String(p.view.renderScale) as never,
      options: [0.75, 1, 1.25, 1.5].map((v) => ({ value: String(v) as never, label: `${Math.round(v * 100)}%（${v < 1 ? '更快' : v > 1 ? '更清晰' : '均衡'}）` })),
      onChange: (v) => { p.view.renderScale = Number(v); store.update(() => {}); exp?.applyEnvironment(); },
    }),
    slider({ label: '进近速度', min: 30, max: 140, step: 5, value: 75, unit: ' m/s', onInput: (v) => { if (exp) exp.speedMps = v; } }),
    checkField('自定义光晕', p.view.glowEnabled, (v) => { p.view.glowEnabled = v; exp?.applyEnvironment(); }),
    checkField('驾驶舱框架', p.view.cockpitFrame, (v) => { p.view.cockpitFrame = v; frame.style.display = v ? 'block' : 'none'; }),
    h('div', { class: 'muted small' }, '全部灯具合并为单次绘制的公告板光场，自定义雾衰减/Mie 光晕着色器，无后期辉光开销。'),
  );

  const faultQuick = card('PAPI 故障快切',
    h('div', { class: 'btn-row' }, ...[0, 1, 2, 3].map((i) => btn(`PAPI-${i + 1}`, () => {
      const id = `papi-${i}`;
      const set = new Set(p.lighting.failedIds);
      if (set.has(id)) set.delete(id);
      else set.add(id);
      p.lighting.failedIds = [...set];
      exp?.refreshFailures();
      api.toast(set.has(id) ? `PAPI-${i + 1} 已故障` : `PAPI-${i + 1} 已恢复`, set.has(id) ? 'err' : 'ok', 1500);
    }, { small: true }))),
    h('div', { class: 'muted small' }, '完整故障模拟与点击布设视景请见“灯光布设”页。'),
  );

  root.appendChild(h('div', { class: 'page-grid grid-32' },
    h('div', { class: 'scroll-col' }, playbackCard(), biasCard, truthCard, envCard, viewCard, faultQuick),
    h('div', { class: 'cockpit-right' }, viewport, playbar),
  ));

  function playbackCard(): HTMLElement {
    return card('推演控制',
      h('div', { class: 'muted small' }, '沿“进近航线”页选定的航迹（理想或导入偏差轨迹）自动飞行，也可拖动进度条。'),
    );
  }

  return () => {
    cancelled = true;
    window.removeEventListener('pointerup', releaseSeek);
    api.setFps(null);
    exp?.dispose();
    exp = null;
  };
}
