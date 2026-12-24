import { describe, expect, it } from 'vitest';
import { CATALOG, modelSize } from '../src/catalog';
import { deg, overlaps, rad, rotate, toLocal, toWorld, type Box } from '../src/geometry';
import { attach, byId, clashes, deskTravel, keepInRoom, poseOf, removeItem, snapToWall } from '../src/plan';
import { bestAngle, check, eyeOf, personOf, setPosture, sights } from '../src/ergonomics';
import { newItem, starter, tidy, validState } from '../src/store';
import type { Layout } from '../src/types';

const box = (o: Partial<Box>): Box => ({ x: 0, y: 0, z: 0, w: 1, h: 1, d: 1, yaw: 0, ...o });
const find = (l: Layout, kind: string) => l.items.find((i) => i.kind === kind)!;
const empty = (): Layout => ({ id: 'l', name: 'l', room: { w: 4, d: 4, h: 2.5 }, items: [] });

describe('geometry', () => {
  it('separates rotated boxes that only their bounds overlap', () => {
    const a = box({ yaw: rad(45) });
    expect(overlaps(a, box({ x: 1.0, z: 1.0 }))).toBe(false);
    expect(overlaps(a, box({ x: 0.8, z: 0.2 }))).toBe(true);
  });
  it('treats touching boxes as clear', () => {
    expect(overlaps(box({}), box({ y: 1 }))).toBe(false);
    expect(overlaps(box({}), box({ x: 1 }))).toBe(false);
  });
  it('turns +z towards +x and round-trips local coordinates', () => {
    const [x, z] = rotate(0, 1, rad(90));
    expect(x).toBeCloseTo(1); expect(z).toBeCloseTo(0);
    const p = { x: 1, y: 0, z: 2, yaw: 0.7 }, w = toWorld(p, 0.3, 0, -0.4);
    const [lx, lz] = toLocal(p, w.x, w.z);
    expect(lx).toBeCloseTo(0.3); expect(lz).toBeCloseTo(-0.4);
  });
});

describe('plan', () => {
  it('raises items with the desk they stand on', () => {
    const l = starter(), m = find(l, 'monitor'), y = poseOf(l, m).y;
    find(l, 'desk').params.height = 100;
    expect(poseOf(l, m).y - y).toBeCloseTo(0.325);
  });
  it('keeps world position when attaching and when the parent is removed', () => {
    const l = starter(), d = find(l, 'desk'), k = find(l, 'keyboard');
    d.yaw = 30;
    attach(l, k, 0.2, -1.1, 50, d);
    let p = poseOf(l, k);
    expect([p.x, p.z, deg(p.yaw)].map((v) => +v.toFixed(6))).toEqual([0.2, -1.1, 50]);
    removeItem(l, d.id);
    p = poseOf(l, k);
    expect([p.x, p.y, p.z].map((v) => +v.toFixed(6))).toEqual([0.2, 0, -1.1]);
  });
  it('stops the desk where the monitors meet the shelf', () => {
    const l = starter(), t = deskTravel(l, find(l, 'desk').id)!;
    expect(t.above).toContain('Wall shelf');
    find(l, 'desk').params.height = t.high;
    expect(clashes(l)).toHaveLength(0);
    find(l, 'desk').params.height = t.high + 1;
    expect(clashes(l).length).toBeGreaterThan(0);
    // Same answer when the desk is already up against the shelf.
    expect(deskTravel(l, find(l, 'desk').id)).toEqual(t);
    l.items = l.items.filter((i) => i.kind !== 'shelf');
    expect(deskTravel(l, find(l, 'desk').id)).toMatchObject({ low: 62, high: 127 });
  });
  it('snaps wall items to the nearest wall and floor items inside', () => {
    const l = empty(), s = newItem('shelf', { x: 1.7, z: 0.1 }), d = newItem('desk', { x: 5, z: 0 });
    l.items = [s, d];
    snapToWall(l, s); keepInRoom(l, d);
    expect(s.x).toBeCloseTo(2 - 0.125); expect(s.yaw).toBe(-90);
    expect(d.x).toBeCloseTo(1.2);
    expect(clashes(l).filter((c) => !c.b)).toHaveLength(0);
  });
});

describe('ergonomics', () => {
  it('finds the side angle that matches 2·atan(half width / distance)', () => {
    const l = starter(), m = find(l, 'monitor');
    m.params.tilt = 0;
    const best = bestAngle(l, m.id), eye = eyeOf(l, personOf(l)!), p = poseOf(l, m);
    const w = 24 * 0.0254 * 16 / Math.hypot(16, 9) + 0.006, dist = eye.z - (p.z + 0.05);
    expect(Math.abs(best - deg(2 * Math.atan(w / 2 / dist)))).toBeLessThanOrEqual(1);
    m.params.angle = best;
    expect(Math.max(...sights(l).map((s) => s.offAxis))).toBeLessThan(1.5);
  });
  it('sets the desk to the elbows, sitting and standing', () => {
    const l = starter();
    l.items = l.items.filter((i) => i.kind !== 'shelf');
    for (const p of ['sit', 'stand'] as const) {
      setPosture(l, p);
      expect(check(l).find((c) => c.id === 'desk')!.status).toBe('ok');
    }
    expect(find(l, 'desk').params.height).toBeGreaterThan(100);
  });
  it('clears each problem its fix button offers to clear', () => {
    const l = starter();
    find(l, 'chair').params.seat = 60;
    for (let n = 0; n < 12; n++) check(l).find((c) => c.fix)?.fix!.apply(l);
    expect(check(l).filter((c) => c.fix)).toEqual([]);
  });
});

describe('data', () => {
  it('builds a usable shape and mesh for every item', () => {
    for (const [k, d] of Object.entries(CATALOG)) {
      expect(d.shape(d.defaults).boxes.length, k).toBeGreaterThan(0);
      for (const b of d.shape(d.defaults).boxes) expect(Object.values(b).every(Number.isFinite), k).toBe(true);
      if (!['monitor', 'laptop'].includes(k)) expect(d.mesh(d.defaults).children.length, k).toBeGreaterThan(0);
    }
  });
  it('swaps height and depth when a model is tipped', () => {
    expect(modelSize({ nw: 1, nh: 2, nd: 3, scale: 0.5, up: '270' })).toEqual({ w: 0.5, h: 1.5, d: 1 });
  });
  it('rejects junk and repairs circular parents', () => {
    expect(validState({ version: 1, layouts: [] })).toBe(false);
    expect(validState({ version: 1, layouts: [{ room: { w: 1, d: 1, h: 1 }, items: [{ id: 'a', kind: 'constructor', params: {} }] }] })).toBe(false);
    const l = empty(), a = newItem('riser'), b = newItem('riser');
    a.parent = b.id; b.parent = a.id; l.items = [a, b];
    tidy({ version: 1, active: 'x', layouts: [l] });
    expect(byId(l, a.id)!.parent).toBeNull();
    expect(() => poseOf(l, b)).not.toThrow();
  });
});
