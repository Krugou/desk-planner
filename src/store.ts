import { CATALOG } from './catalog';
import { uid, type Item, type Layout, type Params, type State } from './types';

const KEY = 'desk-planner';

export function newItem(kind: string, over: Partial<Item> = {}, params: Params = {}): Item {
  const d = CATALOG[kind];
  return {
    id: uid(), kind, name: d?.label ?? 'Model', x: 0, z: 0, yaw: 0, lift: d?.lift ?? 0, parent: null, surface: 0, ...over,
    params: { ...d?.defaults, ...params },
  };
}

export function starter(): Layout {
  const desk = newItem('desk', { x: 0, z: -1.2 }, { width: 180, height: 67.5 });
  const on = (kind: string, x: number, z: number, name?: string, params?: Params) =>
    newItem(kind, { x, z, parent: desk.id, ...(name ? { name } : {}) }, params);
  return {
    id: uid(), name: 'Current setup', room: { w: 4.2, d: 3.4, h: 2.5 },
    items: [
      desk,
      on('monitor', 0, -0.28, 'Triple monitors', { count: '3', angle: 15, raise: 10, size: 24 }),
      on('keyboard', -0.05, 0.24), on('mouse', 0.38, 0.22), on('lamp', -0.78, 0.1),
      newItem('tower', { x: 1.12, z: -1.35 }),
      newItem('shelf', { x: 0, z: -1.55, lift: 1.42 }, { depth: 30 }),
      newItem('chair', { x: 0, z: -0.52, yaw: 180 }),
      newItem('person', { x: 0, z: -0.52, yaw: 180 }),
      newItem('bookcase', { x: -1.96, z: 0.7, yaw: 90 }),
      newItem('door', { x: 1.2, z: 1.7, yaw: 180 }),
    ],
  };
}

export function validState(s: unknown): s is State {
  const o = s as State;
  return !!o && o.version === 1 && Array.isArray(o.layouts) && o.layouts.length > 0
    && o.layouts.every((l) => l?.room && [l.room.w, l.room.d, l.room.h].every(Number.isFinite) && Array.isArray(l.items)
      && l.items.every((i) => i && typeof i.id === 'string' && (i.kind === 'model' || Object.hasOwn(CATALOG, i.kind)) && !!i.params
        && [i.x, i.z, i.yaw, i.lift].every(Number.isFinite)));
}

/** Fill in fields that a hand-edited or older file may lack, and drop dangling or circular parents. */
export function tidy(s: State): State {
  for (const l of s.layouts) {
    for (const i of l.items) {
      i.params = { ...CATALOG[i.kind]?.defaults, ...i.params };
      i.name = String(i.name ?? CATALOG[i.kind]?.label ?? 'Model');
      i.surface = Number(i.surface) || 0;
      const seen = new Set([i.id]);
      for (let p = i.parent; p; p = l.items.find((o) => o.id === p)!.parent) {
        if (seen.has(p) || !l.items.some((o) => o.id === p)) { i.parent = null; break; }
        seen.add(p);
      }
      i.parent ??= null;
    }
  }
  if (!s.layouts.some((l) => l.id === s.active)) s.active = s.layouts[0].id;
  return s;
}

export class Store {
  state: State;
  private past: string[] = [];
  private future: string[] = [];
  private saved: string;
  /** Called after every change. */
  onChange: () => void = () => {};

  constructor() {
    let s: unknown;
    try { s = JSON.parse(localStorage.getItem(KEY) ?? 'null'); } catch { /* unreadable save: start fresh */ }
    if (validState(s)) this.state = tidy(s);
    else {
      const l = starter();
      this.state = { version: 1, active: l.id, layouts: [l] };
    }
    this.saved = JSON.stringify(this.state);
  }

  get layout(): Layout { return this.state.layouts.find((l) => l.id === this.state.active)!; }
  get canUndo() { return this.past.length > 0; }
  get canRedo() { return this.future.length > 0; }

  /** Record the current state as one undo step. */
  commit() {
    const now = JSON.stringify(this.state);
    if (now !== this.saved) {
      this.past.push(this.saved);
      if (this.past.length > 100) this.past.shift();
      this.future = [];
      this.persist(now);
    }
    this.onChange();
  }

  replace(s: State) { this.state = tidy(s); this.commit(); }
  undo() { this.step(this.past, this.future); }
  redo() { this.step(this.future, this.past); }

  private step(from: string[], to: string[]) {
    const s = from.pop();
    if (!s) return;
    to.push(this.saved);
    this.state = JSON.parse(s);
    this.persist(s);
    this.onChange();
  }

  private persist(json: string) {
    this.saved = json;
    try { localStorage.setItem(KEY, json); } catch { /* storage blocked: keep working in memory */ }
  }
}
