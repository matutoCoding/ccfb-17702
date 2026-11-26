import { store } from '../../core/store';
import type { ShellApi } from '../ctx';
import { h, card, btn, numberField, selectField, checkField, pickFile, downloadText } from '../dom';
import { runSelfTest, type SelfTestResult } from '../../core/selftest';
import type { SchemeRecord } from '../../core/db';

export function mountSettingsPage(root: HTMLElement, api: ShellApi): () => void {
  const p = store.project;
  const schemeName = h('input', { type: 'text', placeholder: '方案名称，如：跑道加长-PAPI迁移论证', value: '云岭 ZULN 灯光迁移方案 v1' }) as HTMLInputElement;
  const schemeList = h('div', { class: 'list-scroll' });
  const selfTestEl = h('div', null, h('div', { class: 'muted small' }, '点击“运行自检”验证 PAPI 真值一致性等核心逻辑。'));

  async function refreshSchemes(): Promise<void> {
    const list = await store.listSchemes();
    schemeList.innerHTML = '';
    if (!list.length) {
      schemeList.appendChild(h('div', { class: 'empty-hint' }, '还没有保存的方案；当前编辑内容会自动保存到本机 IndexedDB。'));
      return;
    }
    for (const s of list as SchemeRecord[]) {
      schemeList.appendChild(h('div', { class: 'fault-item' },
        h('span', null, '📁'),
        h('div', { style: 'min-width:0' },
          h('div', { style: 'font-weight:600' }, s.name),
          h('div', { class: 'faint small' }, new Date(s.updatedAt).toLocaleString())),
        h('span', { class: 'spacer' }),
        btn('加载', async () => {
          await store.loadScheme(s.id);
          api.toast(`已加载方案「${s.name}」`, 'ok');
          api.refresh();
        }, { small: true, primary: true }),
        btn('删除', async () => {
          await store.deleteScheme(s.id);
          refreshSchemes();
        }, { small: true, danger: true }),
      ));
    }
  }
  refreshSchemes();

  const schemeCard = card('方案管理（IndexedDB 本地持久化）',
    h('div', { class: 'row wrap' }, schemeName, btn('保存为方案', async () => {
      const name = schemeName.value.trim() || `方案 ${new Date().toLocaleString()}`;
      const rec = await store.saveScheme(name);
      api.toast(`方案「${rec.name}」已存入 IndexedDB`, 'ok');
      refreshSchemes();
    }, { primary: true })),
    schemeList,
  );

  const ioCard = card('工程导入 / 导出',
    h('div', { class: 'btn-row' },
      btn('导出整个工程 JSON', () => downloadText('airfield-lighting-project.json', JSON.stringify(p, null, 2))),
      btn('导入工程 JSON', async () => {
        const f = await pickFile('.json,application/json');
        if (!f) return;
        try {
          const data = JSON.parse(f.text);
          if (!data.airport || !data.lighting) throw new Error('缺少 airport/lighting 字段');
          store.replace(data);
          api.toast('工程已导入', 'ok');
          api.refresh();
        } catch (e) {
          api.toast('导入失败：' + (e as Error).message, 'err');
        }
      }),
      btn('复制 PAPI 真值自检到控制台', () => {
        const r = runSelfTest();
        console.table(r.results);
        api.toast(r.pass ? '自检全部通过（详见控制台）' : '存在失败项（详见控制台）', r.pass ? 'ok' : 'err');
      }),
    ),
  );

  let resetArmed = false;
  const resetBtn = btn('恢复内置测试数据', () => {
    if (!resetArmed) {
      resetArmed = true;
      resetBtn.textContent = '再点一次确认覆盖当前修改';
      resetBtn.classList.add('btn-danger');
      setTimeout(() => { resetArmed = false; resetBtn.textContent = '恢复内置测试数据'; resetBtn.classList.remove('btn-danger'); }, 3500);
      return;
    }
    store.resetSample();
    api.toast('已恢复内置测试机场/地形/偏差轨迹', 'ok');
    api.refresh();
  });

  const perfCard = card('渲染与性能（目标 1080p ≥ 50 FPS）',
    selectField({
      label: '渲染分辨率缩放', value: String(p.view.renderScale) as never,
      options: [
        { value: '0.75' as never, label: '75%（核显/软件渲染兜底）' },
        { value: '1' as never, label: '100%（1080p 推荐）' },
        { value: '1.25' as never, label: '125%' },
        { value: '1.5' as never, label: '150%（更精细）' },
      ],
      onChange: (v) => { p.view.renderScale = Number(v); store.update(() => {}); },
    }),
    numberField({ label: '目标帧率（仅记录）', value: p.view.targetFps, unit: 'FPS', onChange: (v) => { p.view.targetFps = v; store.update(() => {}); } }),
    checkField('启用自定义光晕（关闭可进一步提速）', p.view.glowEnabled, (v) => { p.view.glowEnabled = v; store.update(() => {}); }),
    h('div', { class: 'muted small' }, '性能策略：全部灯具合并为单个公告板光场（约 1 次绘制/类）、障碍物实例精简、无阴影、无后期处理；雾衰减与 Mie 光晕在自写片元着色器内完成。右上角实时显示 FPS。'),
    h('div', { class: 'btn-row' },
      btn('前往驾驶舱视景看实时 FPS', () => api.go('cockpit'), { primary: true }),
    ),
    resetBtn,
  );

  const testCard = card('PAPI / 几何一致性自检',
    h('div', { class: 'btn-row' },
      btn('运行 9 项自检', () => {
        const r = runSelfTest();
        renderSelfTest(r.results, r.pass);
        api.toast(r.pass ? '全部自检通过' : '存在失败项', r.pass ? 'ok' : 'err');
      }, { primary: true }),
      btn('在控制台运行', () => {
        const r = runSelfTest();
        console.log(r);
      }),
    ),
    selfTestEl,
  );

  const aboutCard = card('关于',
    h('div', { class: 'muted small' },
      '机场助航灯光视景推演系统 · TypeScript + Babylon.js + 自写 GLSL + IndexedDB。',
      h('br'),
      '测试数据：虚构 ZULN 云岭支线机场；高程网格与手飞偏差轨迹均为确定性生成。',
      h('br'),
      'PAPI 离散判读与视景灯色共用同一纯函数几何核心，从构造上保证完全一致。'),
  );

  root.appendChild(h('div', { class: 'page-grid grid-even' },
    h('div', { class: 'scroll-col' }, schemeCard, ioCard),
    h('div', { class: 'scroll-col' }, testCard, perfCard, aboutCard),
  ));

  function renderSelfTest(results: SelfTestResult[], allPass: boolean): void {
    selfTestEl.innerHTML = '';
    selfTestEl.appendChild(h('div', { class: `badge ${allPass ? 'badge-ok' : 'badge-bad'}`, style: 'margin-bottom:8px' }, allPass ? `全部 ${results.length} 项通过` : '存在失败'));
    for (const r of results) {
      selfTestEl.appendChild(h('div', { class: 'selftest-line' },
        h('span', { class: `mark ${r.pass ? 'pass' : 'fail'}` }, r.pass ? '✓' : '✗'),
        h('span', null, r.name),
        h('span', { class: 'detail' }, r.detail),
      ));
    }
  }

  return () => {};
}
