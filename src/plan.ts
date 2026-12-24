import { bounds, clamp, overlaps, placeBox, rad, toLocal, toWorld, deg, wrapDeg, type Bounds, type Box, type Pose } from './geometry';
import { defOf, type Shape, type Surface } from './catalog';
import type { Item, Layout, Params } from './types';

export const byId = (l: Layout, id: string | null | undefined) => (id ? l.items.find((i) => i.id === id) : undefined);

/** Seat height comes from the chair a person is sitting at. */
export function paramsOf(l: Layout, it: Item): Params {
  if (it.kind !== 'person' || it.params.posture !== 'sit') return it.params;
  const c = chairFor(l, it);
  return c ? { ...it.params, _seat: c.params.seat } : it.params;
}

export function chairFor(l: Layout, person: Item): Item | undefined {
  let best: Item | undefined, d = 0.5;
  for (const c of l.items) {
    if (c.kind !== 'chair') continue;
    const r = Math.hypot(c.x - person.x, c.z - person.z);
    if (r < d) { d = r; best = c; }
  }
  return best;
}

export const shapeOf = (l: Layout, it: Item): Shape => defOf(it.kind).shape(paramsOf(l, it));

export function surfaceOf(l: Layout, parent: Item, index: number): Surface | undefined {
  const s = shapeOf(l, parent).surfaces;
  return s[clamp(index, 0, s.length - 1)];
}

export function poseOf(l: Layout, it: Item): Pose {
  const parent = byId(l, it.parent);
  const s = parent && surfaceOf(l, parent, it.surface);
  if (!parent || !s) return { x: it.x, y: it.lift, z: it.z, yaw: rad(it.yaw) };
  const p = poseOf(l, parent);
  return { ...toWorld(p, it.x, s.y + it.lift, it.z), yaw: p.yaw + rad(it.yaw) };
}

export function boxesOf(l: Layout, it: Item): Box[] {
  const p = poseOf(l, it);
  return shapeOf(l, it).boxes.map((b) => placeBox(p, b));
}

export function descendants(l: Layout, id: string): Set<string> {
  const out = new Set<string>([id]);
  for (let grew = true; grew;) {
    grew = false;
    for (const i of l.items) if (i.parent && out.has(i.parent) && !out.has(i.id)) { out.add(i.id); grew = true; }
  }
  return out;
}

/** Re-express a world position in the frame of a parent's surface (or the floor). */
export function attach(l: Layout, it: Item, x: number, z: number, worldYaw: number, parent: Item | null, surface = 0) {
  it.parent = parent?.id ?? null;
  it.surface = surface;
  if (parent) {
    const p = poseOf(l, parent);
    [it.x, it.z] = toLocal(p, x, z);
    it.yaw = wrapDeg(worldYaw - deg(p.yaw));
  } else {
    it.x = x; it.z = z; it.yaw = wrapDeg(worldYaw);
  }
}

/** Remove an item; whatever stood on it drops to the floor in place. */
export function removeItem(l: Layout, id: string) {
  for (const c of l.items) {
    if (c.parent !== id) continue;
    const p = poseOf(l, c);
    c.lift = 0;
    attach(l, c, p.x, p.z, deg(p.yaw), null);
  }
  l.items = l.items.filter((i) => i.id !== id);
}

export function roomBounds(l: Layout): Bounds {
  const { w, d, h } = l.room;
  return { x0: -w / 2, x1: w / 2, y0: 0, y1: h, z0: -d / 2, z1: d / 2 };
}

/** Push a floor or wall item back inside the walls. */
export function keepInRoom(l: Layout, it: Item) {
  if (it.parent) return;
  const b = bounds(boxesOf(l, it)), r = roomBounds(l);
  if (b.x1 - b.x0 <= l.room.w) it.x += Math.max(0, r.x0 - b.x0) - Math.max(0, b.x1 - r.x1);
  if (b.z1 - b.z0 <= l.room.d) it.z += Math.max(0, r.z0 - b.z0) - Math.max(0, b.z1 - r.z1);
}

/** Stick a wall item to the nearest wall, facing into the room. */
export function snapToWall(l: Layout, it: Item) {
  const { w, d } = l.room, s = shapeOf(l, it).boxes;
  const back = -Math.min(...s.map((b) => b.z - b.d / 2));
  const gaps = [it.z + d / 2, it.x + w / 2, d / 2 - it.z, w / 2 - it.x];
  const side = gaps.indexOf(Math.min(...gaps));
  it.yaw = [0, 90, 180, -90][side];
  if (side === 0) it.z = -d / 2 + back;
  if (side === 1) it.x = -w / 2 + back;
  if (side === 2) it.z = d / 2 - back;
  if (side === 3) it.x = w / 2 - back;
  keepInRoom(l, it);
}

const hit = (a: Box[], b: Box[]) => a.some((p) => b.some((q) => overlaps(p, q)));
/** A person's body is meant to meet the chair. */
const ignored = (a: Item, b: Item) => (a.kind === 'person' && b.kind === 'chair') || (a.kind === 'chair' && b.kind === 'person');

export interface Clash { a: Item; b: Item | null }

export function clashes(l: Layout): Clash[] {
  const all = l.items.map((i) => boxesOf(l, i)), out: Clash[] = [], r = roomBounds(l), t = 0.005;
  l.items.forEach((a, i) => {
    const b = bounds(all[i]);
    if (b.x0 < r.x0 - t || b.x1 > r.x1 + t || b.z0 < r.z0 - t || b.z1 > r.z1 + t || b.y1 > r.y1 + t) out.push({ a, b: null });
    for (let j = i + 1; j < all.length; j++) if (!ignored(a, l.items[j]) && hit(all[i], all[j])) out.push({ a, b: l.items[j] });
  });
  return out;
}

export interface Travel { low: number; high: number; above?: string; below?: string }

/** The range a sit-stand desk can use around its current height before something it carries hits something else. Centimetres; null if it is blocked everywhere. */
export function deskTravel(l: Layout, deskId: string): Travel | null {
  const c = structuredClone(l), d = byId(c, deskId)!, moving = descendants(c, deskId);
  const movers = c.items.filter((i) => moving.has(i.id));
  // People and chairs move with you, so they do not limit the desk.
  const others = c.items.filter((i) => !moving.has(i.id) && i.kind !== 'person' && i.kind !== 'chair').map((i) => ({ i, boxes: boxesOf(c, i) }));
  const blocked = (h: number) => {
    d.params.height = h;
    for (const m of movers) {
      const mine = boxesOf(c, m);
      if (bounds(mine).y1 > c.room.h + 0.005) return `${m.name} would hit the ceiling`;
      for (const o of others) if (hit(mine, o.boxes)) return `${m.name} would hit ${o.i.name}`;
    }
    return undefined;
  };
  const min = Number(d.params.min), max = Number(d.params.max), now = Number(d.params.height), steps: { h: number; why?: string }[] = [];
  const heights = new Set([min, max]);
  if (now >= min && now <= max) heights.add(now);
  for (let h = Math.ceil(min * 2) / 2; h < max; h += 0.5) heights.add(h);
  for (const h of [...heights].sort((a, b) => a - b)) steps.push({ h, why: blocked(h) });
  // Start from the free height nearest to where the desk is now.
  const free = steps.filter((s) => !s.why).sort((a, b) => Math.abs(a.h - now) - Math.abs(b.h - now))[0];
  if (!free) return null;
  let lo = steps.indexOf(free), hi = lo;
  while (lo > 0 && !steps[lo - 1].why) lo--;
  while (hi < steps.length - 1 && !steps[hi + 1].why) hi++;
  return { low: steps[lo].h, high: steps[hi].h, below: steps[lo - 1]?.why, above: steps[hi + 1]?.why };
}
