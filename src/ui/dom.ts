/** 极简 hyperscript 与表单控件，无框架依赖 */

export type Child = Node | string | number | false | null | undefined | Child[];

export interface Props {
  class?: string;
  id?: string;
  dataset?: Record<string, string>;
  title?: string;
  style?: Partial<CSSStyleDeclaration> | string;
  attrs?: Record<string, string | number | boolean>;
  html?: string;
  value?: string | number;
  checked?: boolean;
  disabled?: boolean;
  placeholder?: string;
  type?: string;
  rows?: number;
  cols?: number;
  min?: number;
  max?: number;
  step?: number;
  for?: string;
  [event: `on${string}`]: unknown;
}

export function h<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props?: Props | null,
  ...children: Child[]
): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  if (props) {
    for (const [key, val] of Object.entries(props)) {
      if (val == null || val === false) continue;
      if (key === 'class') el.className = String(val);
      else if (key === 'html') el.innerHTML = String(val);
      else if (key === 'style') {
        if (typeof val === 'string') el.setAttribute('style', val);
        else Object.assign(el.style, val);
      } else if (key === 'attrs') {
        for (const [a, av] of Object.entries(val as Record<string, string | number | boolean>)) {
          if (av === false) el.removeAttribute(a);
          else el.setAttribute(a, String(av));
        }
      } else if (key === 'dataset') {
        for (const [dk, dv] of Object.entries(val as Record<string, string>)) {
          el.dataset[dk] = dv;
        }
      } else if (key.startsWith('on') && typeof val === 'function') {
        el.addEventListener(key.slice(2).toLowerCase(), val as EventListener);
      } else if (key === 'value') {
        (el as HTMLInputElement).value = String(val);
      } else if (key === 'checked') {
        (el as HTMLInputElement).checked = !!val;
      } else if (key === 'disabled') {
        (el as HTMLInputElement).disabled = !!val;
      } else if (key === 'placeholder') {
        (el as HTMLInputElement).placeholder = String(val);
      } else {
        // @ts-expect-error 通用属性赋值
        el[key] = val;
      }
    }
  }
  appendChildren(el, children);
  return el;
}

function appendChildren(el: HTMLElement, children: Child[]): void {
  for (const c of children) {
    if (c == null || c === false) continue;
    if (Array.isArray(c)) appendChildren(el, c);
    else if (c instanceof Node) el.appendChild(c);
    else el.appendChild(document.createTextNode(String(c)));
  }
}

export function clear(el: HTMLElement): void {
  while (el.firstChild) el.removeChild(el.firstChild);
}

export function card(title: string, ...body: Child[]): HTMLElement {
  return h('section', { class: 'card' }, h('h3', { class: 'card-title' }, title), h('div', { class: 'card-body' }, ...body));
}

export function btn(label: string, onClick: () => void, opts: { primary?: boolean; danger?: boolean; small?: boolean; id?: string } = {}): HTMLButtonElement {
  return h('button', {
    class: `btn ${opts.primary ? 'btn-primary' : ''} ${opts.danger ? 'btn-danger' : ''} ${opts.small ? 'btn-sm' : ''}`,
    id: opts.id,
    onClick,
  }, label);
}

/** 滑块行：实时回调，自带数值显示与格式化 */
export function slider(opts: {
  label: string;
  min: number;
  max: number;
  step: number;
  value: number;
  unit?: string;
  format?: (v: number) => string;
  onInput: (v: number) => void;
}): HTMLElement {
  const val = h('span', { class: 'ctrl-value' }, opts.format ? opts.format(opts.value) : `${opts.value}${opts.unit ?? ''}`);
  const input = h('input', {
    type: 'range',
    min: opts.min,
    max: opts.max,
    step: opts.step,
    value: opts.value,
    onInput: () => {
      const v = Number(input.value);
      val.textContent = opts.format ? opts.format(v) : `${v}${opts.unit ?? ''}`;
      opts.onInput(v);
    },
  }) as HTMLInputElement;
  return h('label', { class: 'ctrl slider-ctrl' }, h('span', { class: 'ctrl-label' }, opts.label), h('div', { class: 'ctrl-row' }, input, val));
}

export function numberField(opts: {
  label: string;
  value: number;
  step?: number;
  min?: number;
  max?: number;
  unit?: string;
  onChange: (v: number) => void;
}): HTMLElement {
  const input = h('input', {
    type: 'number',
    class: 'num-input',
    value: opts.value,
    step: opts.step ?? 1,
    min: opts.min,
    max: opts.max,
    onChange: () => {
      const v = Number(input.value);
      if (Number.isFinite(v)) opts.onChange(v);
    },
  }) as HTMLInputElement;
  return h('label', { class: 'ctrl num-ctrl' }, h('span', { class: 'ctrl-label' }, opts.label), h('span', { class: 'ctrl-row' }, input, opts.unit ? h('span', { class: 'unit' }, opts.unit) : null));
}

export function colorField(label: string, value: string, onChange: (v: string) => void): HTMLElement {
  const input = h('input', {
    type: 'color',
    value,
    onInput: () => onChange(input.value),
  }) as HTMLInputElement;
  return h('label', { class: 'ctrl color-ctrl' }, h('span', { class: 'ctrl-label' }, label), input);
}

export function checkField(label: string, value: boolean, onChange: (v: boolean) => void): HTMLElement {
  const input = h('input', { type: 'checkbox', checked: value, onChange: () => onChange(input.checked) }) as HTMLInputElement;
  return h('label', { class: 'ctrl check-ctrl' }, input, h('span', null, label));
}

export function selectField<T extends string>(opts: {
  label?: string;
  value: T;
  options: { value: T; label: string }[];
  onChange: (v: T) => void;
}): HTMLElement {
  const sel = h(
    'select',
    { class: 'select-input', onChange: () => opts.onChange(sel.value as T) },
    opts.options.map((o) => h('option', { value: o.value, ...(o.value === opts.value ? { selected: true } : {}) }, o.label)),
  ) as HTMLSelectElement;
  return h('label', { class: 'ctrl select-ctrl' }, opts.label ? h('span', { class: 'ctrl-label' }, opts.label) : null, sel);
}

export function badge(text: string, tone: 'ok' | 'warn' | 'bad' | 'info' = 'info'): HTMLElement {
  return h('span', { class: `badge badge-${tone}` }, text);
}

export function stat(label: string, value: string, tone?: string): HTMLElement {
  return h('div', { class: 'stat' }, h('div', { class: 'stat-label' }, label), h('div', { class: `stat-value ${tone ?? ''}` }, value));
}

/** 触发浏览器下载 */
export function downloadText(filename: string, text: string, mime = 'application/json'): void {
  const blob = new Blob([text], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

export function pickFile(accept: string): Promise<{ name: string; text: string } | null> {
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = accept;
    input.onchange = async () => {
      const f = input.files?.[0];
      if (!f) return resolve(null);
      resolve({ name: f.name, text: await f.text() });
    };
    input.click();
  });
}
