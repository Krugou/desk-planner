import { CATALOG, defOf, modelSize, type Field } from './catalog';
import { check, personOf, setPosture, spanOf, type Check } from './ergonomics';
import { deg } from './geometry';
import { addRecord, forget, guessParams, instance, loaded, toRecords, type Loaded, type ModelRecord } from './models';
import { attach, byId, clashes, descendants, keepInRoom, poseOf, removeItem, snapToWall, surfaceOf } from './plan';
import { newItem, validState, type Store } from './store';
import { headingOf, thumbnail, type Camera, type View } from './view';
import { uid, type Item, type State } from './types';

type Child = Node | string | null | undefined | false;
function h<K extends keyof HTMLElementTagNameMap>(tag: K, props: Record<string, unknown> = {}, ...kids: Child[]): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v as EventListener);
    else if (k in el && k !== 'list') (el as unknown as Record<string, unknown>)[k] = v;
    else el.setAttribute(k, String(v));
  }
  el.append(...kids.filter((c): c is Node | string => c !== null && c !== undefined && c !== false));
  return el;
}
const icon = (d: string) => {
  const s = document.createElement('span');
  s.className = 'icon';
  s.innerHTML = `<svg viewBox="0 0 20 20" width="18" height="18" aria-hidden="true"><path d="${d}" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
  return s;
};
const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const STATUS = { ok: 'Good', warn: 'Check', bad: 'Fix' } as const;

export class UI {
  private refresh: (() => void)[] = [];
  private inspectorKey = '';
  private checksQueued = false;

  constructor(private root: HTMLElement, private store: Store) { this.build(); }
  view!: View;

  private build() {
    const views: [Camera, string][] = [['3d', '3D'], ['top', 'Top'], ['front', 'Front'], ['eyes', 'Your eyes']];
    const file = h('input', { type: 'file', id: 'file', multiple: true, hidden: true, accept: '.glb,.gltf,.bin,.png,.jpg,.jpeg,.webp,.ktx2,.json', onchange: () => { void this.take([...file.files!].map((f) => ({ path: f.name, data: f }))); file.value = ''; } });
    this.root.append(
      h('header', {},
        h('h1', {}, 'Desk Planner'),
        h('div', { className: 'layouts' },
          h('select', { id: 'layouts', ariaLabel: 'Layout', onchange: (e: Event) => { this.store.state.active = (e.target as HTMLSelectElement).value; this.view.select(null); this.store.commit(); } }),
          h('button', { onclick: () => this.copyLayout(), title: 'Make a copy to try changes on' }, 'Copy layout')),
        h('div', { className: 'group' },
          h('button', { id: 'undo', ariaLabel: 'Undo', title: 'Undo (Ctrl+Z)', onclick: () => this.store.undo() }, icon('M7 4 3 8l4 4M3 8h9a5 5 0 0 1 0 10h-2')),
          h('button', { id: 'redo', ariaLabel: 'Redo', title: 'Redo (Ctrl+Y)', onclick: () => this.store.redo() }, icon('M13 4l4 4-4 4M17 8H8a5 5 0 0 0 0 10h2'))),
        h('div', { className: 'group end' },
          h('button', { onclick: () => void this.save() }, 'Save file'),
          h('button', { onclick: () => file.click() }, 'Open file'))),
      h('aside', { id: 'left', ariaLabel: 'Things to add' }),
      h('main', { id: 'stage' },
        h('div', { className: 'stagebar' },
          h('div', { className: 'seg', role: 'group', ariaLabel: 'View' }, ...views.map(([v, t]) => h('button', { 'data-view': v, onclick: () => this.setView(v) }, t))),
          h('div', { className: 'seg', role: 'group', ariaLabel: 'Posture' }, ...(['sit', 'stand'] as const).map((k) => h('button', {
            'data-posture': k, title: 'Moves you and your sit-stand desk',
            onclick: () => { if (!personOf(this.store.layout)) this.add('person'); setPosture(this.store.layout, k); this.store.commit(); },
          }, k === 'sit' ? 'Sit' : 'Stand'))),
          h('button', { id: 'measure', onclick: () => this.setMeasure(!this.view.measuring) }, 'Measure')),
        h('p', { id: 'hint', role: 'status' })),
      h('aside', { id: 'right', ariaLabel: 'Details and checks' },
        h('section', { id: 'checks' }), h('section', { id: 'inspector' })),
      h('nav', { id: 'tabs', ariaLabel: 'Panels' },
        ...[['add', 'Add'], ['plan', 'Room'], ['info', 'Details']].map(([k, t]) => h('button', { 'data-tab': k, onclick: () => this.tab(k) }, t))),
      h('div', { id: 'drop' }, h('p', {}, 'Drop your glTF models here')),
      h('div', { id: 'toast', role: 'status' }),
      file,
    );
    this.tab('plan');
  }

  start(view: View) {
    this.view = view;
    this.buildCatalog();
    view.onSelect = (id) => { this.inspector(); if (id && innerWidth <= 820 && !view.dragging) this.hint('Open Details to change it.'); };
    view.onLive = () => this.live();
    view.onCommit = () => this.store.commit();
    view.onMeasured = () => this.setMeasure(true);
    this.store.onChange = () => this.update();
    this.setView('3d');
    this.update();
    this.dropZone();
    addEventListener('keydown', (e) => this.key(e));
  }

  /* ---------- refresh ---------- */

  private update() {
    const { state, layout } = this.store;
    if (this.view.selected && !byId(layout, this.view.selected)) this.view.selected = null;
    $('layouts').replaceChildren(...state.layouts.map((l) => h('option', { value: l.id, selected: l.id === state.active }, l.name)));
    $<HTMLButtonElement>('undo').disabled = !this.store.canUndo;
    $<HTMLButtonElement>('redo').disabled = !this.store.canRedo;
    this.runChecks();
    this.view.sync();
    this.inspector();
  }

  /** During a drag or slider move: no undo step yet, checks at most once a frame. */
  private live() {
    this.refresh.forEach((f) => f());
    if (this.checksQueued) return;
    this.checksQueued = true;
    requestAnimationFrame(() => { this.checksQueued = false; this.runChecks(); this.view.sync(); });
  }

  private runChecks() {
    const l = this.store.layout, list = check(l), p = personOf(l);
    this.view.bad = new Set(list.find((c) => c.id === 'clash')?.items ?? []);
    const order = { bad: 0, warn: 1, ok: 2 };
    list.sort((a, b) => order[a.status] - order[b.status]);
    const todo = list.filter((c) => c.status !== 'ok').length;
    const focus = (document.activeElement as HTMLElement | null)?.dataset?.focus;
    document.querySelectorAll<HTMLElement>('[data-posture]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.posture === p?.params.posture)));
    const row = (c: Check) => h('li', { className: c.status },
      h('span', { className: 'badge' }, STATUS[c.status]),
      h('div', {},
        h('p', { className: 'line' },
          h('button', { className: 'link', 'data-focus': `t-${c.id}`, disabled: !c.items?.length, onclick: () => this.view.select(c.items![0]) }, c.title),
          h('b', {}, c.value)),
        h('p', { className: 'detail' }, c.detail),
        c.fix && h('button', { className: 'fix', 'data-focus': `f-${c.id}`, onclick: () => { c.fix!.apply(this.store.layout); this.store.commit(); } }, c.fix.label)));
    $('checks').replaceChildren(
      h('h2', {}, 'Checks', h('span', { className: 'count' }, todo ? `${todo} to look at` : 'All good')),
      ...(p ? [] : [h('button', { className: 'fix', onclick: () => this.add('person') }, 'Add yourself to check ergonomics')]),
      h('ul', {}, ...list.map(row)));
    if (focus) $('checks').querySelector<HTMLElement>(`[data-focus="${CSS.escape(focus)}"]`)?.focus();
  }

  /* ---------- details panel ---------- */

  private inspector() {
    const l = this.store.layout, it = byId(l, this.view.selected);
    const vis = it ? defOf(it.kind).fields.map((f) => (f.show ? f.show(it.params) : true)) : [];
    const key = JSON.stringify([l.id, this.store.state.layouts.length, it?.id, it?.parent, vis]);
    if (key !== this.inspectorKey) {
      this.inspectorKey = key;
      $('right').classList.toggle('has-item', !!it);
      if (it) $('right').scrollTop = 0;
      this.refresh = [];
      $('inspector').replaceChildren(...(it ? this.itemFields(it.id) : this.roomFields()));
    }
    this.refresh.forEach((f) => f());
  }

  private number(label: string, unit: string, get: () => number, set: (v: number) => void, o: { min: number; max: number; step?: number; slider?: boolean }) {
    const step = o.step ?? 1, inputs: HTMLInputElement[] = [], id = uid();
    const make = (type: string) => {
      const el = h('input', { type, min: o.min, max: o.max, step: type === 'range' ? step : 'any', ...(type === 'range' ? { ariaLabel: label } : { id, inputMode: 'decimal' }) });
      el.addEventListener('input', () => {
        const v = parseFloat(el.value);
        if (!Number.isFinite(v) || v < o.min || v > o.max) return;
        set(v);
        this.live();
      });
      el.addEventListener('change', () => { el.blur(); this.store.commit(); });
      inputs.push(el);
      return el;
    };
    this.refresh.push(() => {
      const v = String(Math.round(get() * 10) / 10);
      for (const i of inputs) if (i.type === 'range' || i !== document.activeElement) i.value = v;
    });
    return h('div', { className: 'field' }, h('label', { htmlFor: id }, label), o.slider === false ? h('span') : make('range'),
      h('span', { className: 'num' }, make('number'), h('span', { className: 'unit' }, unit)));
  }

  private choice(label: string, options: [string, string][], get: () => string, set: (v: string) => void) {
    const id = uid(), el = h('select', { id, onchange: () => { set(el.value); this.store.commit(); } }, ...options.map(([v, t]) => h('option', { value: v }, t)));
    this.refresh.push(() => { el.value = get(); });
    return h('div', { className: 'field two' }, h('label', { htmlFor: id }, label), el);
  }

  private toggle(label: string, get: () => boolean, set: (v: boolean) => void) {
    const el = h('input', { type: 'checkbox', onchange: () => { set(el.checked); this.store.commit(); } });
    this.refresh.push(() => { el.checked = get(); });
    return h('label', { className: 'field check' }, el, label);
  }

  private text(label: string, get: () => string, set: (v: string) => void) {
    const id = uid(), el = h('input', { id, type: 'text', maxLength: 60, onchange: () => { set(el.value.trim() || get()); this.store.commit(); } });
    this.refresh.push(() => { if (el !== document.activeElement) el.value = get(); });
    return h('div', { className: 'field two' }, h('label', { htmlFor: id }, label), el);
  }

  private roomFields(): Node[] {
    const l = () => this.store.layout;
    const size = (k: 'w' | 'd' | 'h', label: string, min: number, max: number) =>
      this.number(label, 'cm', () => l().room[k] * 100, (v) => {
        l().room[k] = v / 100;
        for (const i of l().items) if (!i.parent) { if (defOf(i.kind).mount === 'wall') snapToWall(l(), i); else keepInRoom(l(), i); }
      }, { min, max });
    return [
      h('h2', {}, 'Room'),
      this.text('Layout name', () => l().name, (v) => { l().name = v; }),
      size('w', 'Width', 150, 1200), size('d', 'Depth', 150, 1200), size('h', 'Ceiling', 180, 500),
      this.choice('Move in steps of', [['0.01', '1 cm'], ['0.05', '5 cm'], ['0.1', '10 cm']], () => String(this.view.snap), (v) => { this.view.snap = +v; }),
      this.store.state.layouts.length > 1 && h('button', { onclick: () => this.deleteLayout() }, 'Delete this layout'),
      h('p', { className: 'note' }, 'Drag things to move them. Pull the yellow knob to turn them. Arrow keys nudge, Q and E turn, Delete removes.'),
    ].filter(Boolean) as Node[];
  }

  private itemFields(id: string): Node[] {
    const l = () => this.store.layout, it = () => byId(this.store.layout, id)!;
    const def = defOf(it().kind), out: Node[] = [h('h2', {}, 'Details'), this.text('Name', () => it().name, (v) => { it().name = v; })];
    const settle = () => { if (def.mount === 'wall') snapToWall(l(), it()); };
    if (it().kind === 'model') {
      const dim = (k: 'w' | 'h' | 'd', label: string) => this.number(label, 'cm', () => modelSize(it().params)[k] * 100, (v) => {
        const p = it().params, f = v / 100 / modelSize(p)[k];
        p.scale = Number(p.scale) * f;
        p.surf = Number(p.surf) * f;
      }, { min: 0.5, max: 1000, slider: false });
      out.push(h('p', { className: 'note' }, 'Type one real measurement and the rest scales to match.'), dim('w', 'Width'), dim('h', 'Height'), dim('d', 'Depth'));
    }
    const field = (f: Field): Node | null => {
      if (f.show && !f.show(it().params)) return null;
      const get = () => it().params[f.key];
      const set = (v: number | string | boolean) => { it().params[f.key] = v; settle(); };
      if (f.type === 'range') return this.number(f.label, f.unit, () => Number(get()), set, f);
      if (f.type === 'select') return this.choice(f.label, f.options, () => String(get()), set);
      return this.toggle(f.label, () => !!get(), set);
    };
    for (const f of def.fields) { const n = field(f); if (n) out.push(n); }
    if (it().kind === 'monitor') {
      const p = h('p', { className: 'note' });
      this.refresh.push(() => { p.textContent = `Edge to edge: ${Math.round(spanOf(l(), it()) * 100)} cm.`; });
      out.push(p);
    }
    out.push(h('h3', {}, 'Position'));
    if (def.mount !== 'wall') out.push(this.number('Turn', '°', () => headingOf(l(), it()), (v) => {
      const p = poseOf(l(), it());
      attach(l(), it(), p.x, p.z, v, byId(l(), it().parent) ?? null, it().surface);
      keepInRoom(l(), it());
    }, { min: -180, max: 180 }));
    if (it().kind !== 'person') out.push(this.number(def.mount === 'wall' ? 'Height on wall' : it().parent ? 'Raise off surface' : 'Raise off floor', 'cm', () => it().lift * 100, (v) => { it().lift = v / 100; }, { min: 0, max: 250 }));
    out.push(h('div', { className: 'actions' },
      h('button', { onclick: () => this.duplicate() }, 'Duplicate'),
      h('button', { onclick: () => this.remove() }, 'Delete'),
      h('button', { onclick: () => this.view.select(null) }, 'Done')));
    return out;
  }

  /* ---------- adding ---------- */

  private buildCatalog() {
    const groups = new Map<string, [string, string][]>();
    for (const [k, d] of Object.entries(CATALOG)) groups.set(d.group, [...(groups.get(d.group) ?? []), [k, d.label]]);
    $('left').replaceChildren(
      h('section', { id: 'mine' }),
      ...[...groups].map(([g, list]) => h('section', {}, h('h2', {}, g),
        h('div', { className: 'cards' }, ...list.map(([k, label]) => this.card(label, thumbnail(CATALOG[k].mesh(CATALOG[k].defaults)), () => newItem(k)))))));
    this.models();
  }

  private models() {
    $('mine').replaceChildren(
      h('h2', {}, 'Your models'),
      h('button', { className: 'import', onclick: () => $('file').click() }, h('b', {}, 'Add a glTF scan'), h('span', {}, 'or drop .glb or .gltf files anywhere')),
      h('div', { className: 'cards' }, ...[...loaded.values()].map((m) => {
        const g = guessParams(m), group = instance(m.record.id, g.params)!;
        const c = this.card(m.record.name, thumbnail(group), () => this.modelItem(m));
        return h('div', { className: 'own' }, c, h('button', { className: 'x', ariaLabel: `Remove ${m.record.name} from your models`, title: 'Remove from your models', onclick: () => void this.forget(m) }, '×'));
      })));
  }

  private modelItem(m: Loaded): Item {
    return { ...newItem('model', { name: m.record.name, model: m.record.id }), params: guessParams(m).params };
  }

  private async forget(m: Loaded) {
    const id = m.record.id;
    const used = this.store.state.layouts.filter((l) => l.items.some((i) => i.model === id));
    if (used.length) return this.toast(`${m.record.name} is still used in ${used.map((l) => l.name).join(', ')}. Delete it there first.`);
    if (!confirm(`Remove ${m.record.name} from this browser? Your original file is not touched.`)) return;
    await forget(id).catch(() => {});
    this.models();
  }

  private card(label: string, img: string, make: () => Item) {
    const el = h('button', { className: 'card', title: `Drag into the room, or click to add` }, h('img', { src: img, alt: '', draggable: false }), h('span', {}, label));
    let from: [number, number] | null = null, dragged = false;
    el.addEventListener('pointerdown', (e) => { dragged = false; if (e.pointerType !== 'touch' && !e.button) { from = [e.clientX, e.clientY]; el.setPointerCapture(e.pointerId); } });
    el.addEventListener('pointermove', (e) => {
      if (!from || Math.hypot(e.clientX - from[0], e.clientY - from[1]) < 6) return;
      dragged = true;
      const r = $('stage').getBoundingClientRect();
      document.body.classList.add('carrying');
      if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) return;
      from = null;
      document.body.classList.remove('carrying');
      if (this.view.camera === 'eyes') this.setView('3d');
      this.setMeasure(false);
      const it = make();
      this.store.layout.items.push(it);
      this.view.sync();
      this.view.adopt(it.id, e);
    });
    const end = () => { from = null; document.body.classList.remove('carrying'); };
    el.addEventListener('pointerup', end);
    el.addEventListener('pointercancel', end);
    el.addEventListener('click', () => { if (!dragged) this.place(make()); });
    return el;
  }

  private add(kind: string) { this.place(newItem(kind)); }

  /** Put a new item in the first free spot: on a desk for gear, otherwise on the floor. */
  private place(it: Item) {
    const l = this.store.layout, mount = defOf(it.kind).mount;
    l.items.push(it);
    const desk = mount === 'surface' && it.kind !== 'model' ? l.items.find((i) => i.kind === 'desk') : undefined;
    const free = () => !clashes(l).some((c) => c.a === it || c.b === it);
    const spots = (w: number, d: number) => {
      const s: [number, number][] = [];
      for (let z = -4; z <= 4; z++) for (let x = -5; x <= 5; x++) s.push([(x / 10) * w, (z / 8) * d]);
      return s.sort((a, b) => Math.hypot(...a) - Math.hypot(...b));
    };
    const attempt = (parent: Item | null) => {
      const s = parent && surfaceOf(l, parent, 0), room = l.room;
      it.parent = parent?.id ?? null;
      for (const [x, z] of s ? spots(s.w * 0.9, s.d * 0.8) : spots(room.w, room.d)) {
        it.x = x; it.z = z;
        if (!parent) { if (mount === 'wall') snapToWall(l, it); else keepInRoom(l, it); }
        if (free()) return true;
      }
      return false;
    };
    if (!(desk && attempt(desk)) && !attempt(null)) { it.x = it.z = 0; this.toast('No free space, so it was put in the middle of the room.'); }
    this.view.select(it.id);
    this.store.commit();
    if (innerWidth <= 820) this.tab('plan');
  }

  private duplicate() {
    const l = this.store.layout, src = byId(l, this.view.selected);
    if (!src || src.kind === 'person') return;
    const ids = new Map([...descendants(l, src.id)].map((i) => [i, uid()]));
    const copies = l.items.filter((i) => ids.has(i.id)).map((i) => ({ ...structuredClone(i), id: ids.get(i.id)!, parent: ids.get(i.parent ?? '') ?? i.parent }));
    const top = copies.find((c) => c.id === ids.get(src.id))!;
    top.x += 0.2; top.z += src.parent ? 0 : 0.2;
    l.items.push(...copies);
    keepInRoom(l, top);
    this.view.select(top.id);
    this.store.commit();
  }

  private remove() {
    const l = this.store.layout, it = byId(l, this.view.selected);
    if (!it) return;
    removeItem(l, it.id);
    this.view.select(null);
    this.store.commit();
    this.toast(`${it.name} deleted.`, 'Undo', () => this.store.undo());
  }

  private copyLayout() {
    const s = this.store.state, c = structuredClone(this.store.layout);
    c.id = uid();
    const base = c.name.replace(/ \(\d+\)$/, '');
    let n = 2;
    while (s.layouts.some((l) => l.name === `${base} (${n})`)) n++;
    c.name = `${base} (${n})`;
    s.layouts.push(c);
    s.active = c.id;
    this.store.commit();
    this.toast(`You are now editing ${c.name}. The original is unchanged.`);
  }

  private deleteLayout() {
    const s = this.store.state, name = this.store.layout.name;
    s.layouts = s.layouts.filter((l) => l.id !== s.active);
    s.active = s.layouts[0].id;
    this.store.commit();
    this.toast(`${name} deleted.`, 'Undo', () => this.store.undo());
  }

  /* ---------- modes ---------- */

  private setView(v: Camera) {
    if (v === 'eyes' && !personOf(this.store.layout)) return this.toast('Add yourself first, then look through your eyes.');
    this.setMeasure(false);
    this.view.setCamera(v);
    document.querySelectorAll<HTMLElement>('[data-view]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.view === v)));
    this.hint(v === 'eyes' ? 'Drag to look around.' : '');
  }

  private setMeasure(on: boolean) {
    if (on && this.view.camera === 'eyes') this.setView('3d');
    this.view.measuring = on;
    if (!on && this.view.measured) this.view.clearTape();
    $('measure').setAttribute('aria-pressed', String(on));
    $('stage').classList.toggle('measuring', on);
    this.hint(on ? ['Click the first point.', 'Click the second point.', 'Click again to start a new measurement.'][this.view.measured] : '');
  }

  private hint(t: string) { $('hint').textContent = t; }

  private tab(k: string) {
    document.body.dataset.tab = k;
    document.querySelectorAll<HTMLElement>('[data-tab]').forEach((b) => { if (b !== document.body) b.setAttribute('aria-pressed', String(b.dataset.tab === k)); });
  }

  private toastTimer = 0;
  toast(msg: string, action?: string, run?: () => void) {
    const t = $('toast'), hide = () => t.classList.remove('show');
    t.replaceChildren(h('span', {}, msg), ...(action ? [h('button', { onclick: () => { run!(); hide(); } }, action)] : []));
    t.classList.add('show');
    clearTimeout(this.toastTimer);
    this.toastTimer = window.setTimeout(hide, 4000 + msg.length * 40);
  }

  private key(e: KeyboardEvent) {
    const el = e.target as HTMLElement;
    if (el.matches('input:not([type=checkbox]),select,textarea')) return;
    const l = this.store.layout, it = byId(l, this.view.selected), k = e.key.toLowerCase();
    if (e.ctrlKey || e.metaKey) {
      if (k === 'z') { if (e.shiftKey) this.store.redo(); else this.store.undo(); }
      else if (k === 'y') this.store.redo();
      else if (k === 'd' && it) this.duplicate();
      else return;
      return e.preventDefault();
    }
    if (k === 'escape') { this.setMeasure(false); this.view.select(null); return; }
    if (!it || e.altKey) return;
    const wall = defOf(it.kind).mount === 'wall', p = poseOf(l, it), s = e.shiftKey ? 0.1 : 0.01;
    const step: Record<string, [number, number]> = { arrowleft: [-s, 0], arrowright: [s, 0], arrowup: [0, -s], arrowdown: [0, s] };
    const parent = byId(l, it.parent) ?? null;
    if (k === 'delete' || k === 'backspace') this.remove();
    else if (step[k]) {
      attach(l, it, p.x + step[k][0], p.z + step[k][1], deg(p.yaw), parent, it.surface);
      if (wall) snapToWall(l, it); else keepInRoom(l, it);
      this.store.commit();
    } else if ((k === 'q' || k === 'e') && !wall) {
      attach(l, it, p.x, p.z, deg(p.yaw) + (k === 'q' ? 1 : -1) * (e.shiftKey ? 45 : 5), parent, it.surface);
      keepInRoom(l, it);
      this.store.commit();
    } else return;
    e.preventDefault();
  }

  /* ---------- files ---------- */

  private dropZone() {
    let depth = 0;
    const files = (e: DragEvent) => !!e.dataTransfer?.types.includes('Files');
    const show = (on: boolean) => $('drop').classList.toggle('show', on);
    addEventListener('dragenter', (e) => { if (files(e)) { depth++; show(true); } });
    addEventListener('dragleave', (e) => { if (files(e) && --depth <= 0) { depth = 0; show(false); } });
    addEventListener('dragover', (e) => { if (files(e)) e.preventDefault(); });
    addEventListener('drop', (e) => {
      if (!files(e)) return;
      e.preventDefault();
      depth = 0; show(false);
      // Entries must be read before the event ends; folders are walked afterwards.
      const entries = [...e.dataTransfer!.items].map((i) => i.webkitGetAsEntry()).filter((x): x is FileSystemEntry => !!x);
      void Promise.all(entries.map(walk)).then((r) => this.take(r.flat())).catch(() => this.toast('Those files could not be read.'));
    });
  }

  private async take(files: { path: string; data: Blob }[]) {
    if (!files.length) return;
    const plan = files.length === 1 && /\.json$/i.test(files[0].path) ? files[0] : null;
    if (plan) return this.open(plan.data);
    const recs = toRecords(files);
    if (!recs.length) return this.toast('No .glb or .gltf file in there. Export your scan as glTF and try again.');
    this.toast('Reading model…');
    for (const r of recs) {
      try {
        const { model, stored } = await addRecord(r);
        this.models();
        this.setView('3d');
        this.place(this.modelItem(model));
        this.toast([`${r.name} added.`, guessParams(model).note, 'Check its size in Details.', stored ? '' : 'It could not be stored in this browser, so save a file before you leave.'].filter(Boolean).join(' '));
      } catch (e) {
        this.toast(`${r.name} could not be opened. ${(e as Error).message}`);
        return;
      }
    }
  }

  private async save() {
    const used = new Set(this.store.state.layouts.flatMap((l) => l.items.map((i) => i.model)));
    const models = await Promise.all([...loaded.values()].filter((m) => used.has(m.record.id)).map(async ({ record: r }) => ({
      ...r, files: await Promise.all(r.files.map(async (f) => ({ path: f.path, data: await dataUrl(f.data) }))),
    })));
    const url = URL.createObjectURL(new Blob([JSON.stringify({ app: 'desk-planner', state: this.store.state, models })], { type: 'application/json' }));
    h('a', { href: url, download: 'desk-plan.json' }).click();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
  }

  private async open(blob: Blob) {
    let file: { app?: string; state?: State; models?: { id: string; name: string; entry: string; files: { path: string; data: string }[] }[] };
    try { file = JSON.parse(await blob.text()); } catch { return this.toast('That is not a Desk Planner file.'); }
    if (file?.app !== 'desk-planner' || !validState(file.state)) return this.toast('That is not a Desk Planner file.');
    const failed: string[] = [];
    for (const m of file.models ?? []) {
      if (loaded.has(m.id)) continue;
      try {
        const rec: ModelRecord = { ...m, files: m.files.map((f) => ({ path: f.path, data: fromDataUrl(f.data) })) };
        await addRecord(rec);
      } catch { failed.push(String(m?.name)); }
    }
    this.view.select(null);
    this.store.replace(file.state);
    this.models();
    this.setView('3d');
    this.toast(failed.length ? `Opened, but these models could not be read: ${failed.join(', ')}.` : 'Plan opened.', 'Undo', () => this.store.undo());
  }
}

async function walk(e: FileSystemEntry): Promise<{ path: string; data: Blob }[]> {
  if (e.isFile) {
    const f = await new Promise<File>((ok, no) => (e as FileSystemFileEntry).file(ok, no));
    return [{ path: e.fullPath.replace(/^\//, ''), data: f }];
  }
  const reader = (e as FileSystemDirectoryEntry).createReader(), out: FileSystemEntry[] = [];
  for (;;) {
    const part = await new Promise<FileSystemEntry[]>((ok, no) => reader.readEntries(ok, no));
    if (!part.length) break;
    out.push(...part);
  }
  return (await Promise.all(out.map(walk))).flat();
}

const dataUrl = (b: Blob) => new Promise<string>((ok, no) => {
  const r = new FileReader();
  r.onload = () => ok(r.result as string);
  r.onerror = () => no(r.error);
  r.readAsDataURL(b);
});
function fromDataUrl(s: string): Blob {
  const raw = atob(s.slice(s.indexOf(',') + 1)), a = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) a[i] = raw.charCodeAt(i);
  return new Blob([a]);
}
