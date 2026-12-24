import * as THREE from 'three';
import { rad, rotate, type Box } from './geometry';
import type { Params } from './types';

export interface Surface { x: number; z: number; w: number; d: number; y: number }
export interface Screen { x: number; y: number; z: number; yaw: number; tilt: number; w: number; h: number }
export interface Shape { boxes: Box[]; surfaces: Surface[]; screens: Screen[] }

export type Field =
  | { key: string; label: string; type: 'range'; min: number; max: number; step: number; unit: string; show?: (p: Params) => boolean }
  | { key: string; label: string; type: 'select'; options: [string, string][]; show?: (p: Params) => boolean }
  | { key: string; label: string; type: 'bool'; show?: (p: Params) => boolean };

export interface Def {
  label: string;
  group: string;
  mount: 'floor' | 'surface' | 'wall';
  defaults: Params;
  lift?: number;
  fields: Field[];
  shape(p: Params): Shape;
  mesh(p: Params): THREE.Group;
}

const num = (p: Params, k: string) => Number(p[k]);
/** Centimetre parameter in metres. */
const cm = (p: Params, k: string) => Number(p[k]) / 100;
const bx = (w: number, h: number, d: number, x = 0, y = h / 2, z = 0, yaw = 0): Box => ({ x, y, z, w, h, d, yaw });
const shape = (boxes: Box[], surfaces: Surface[] = [], screens: Screen[] = []): Shape => ({ boxes, surfaces, screens });
const range = (key: string, label: string, min: number, max: number, step = 1, unit = 'cm', show?: (p: Params) => boolean): Field =>
  ({ key, label, type: 'range', min, max, step, unit, show });

/* ---------- mesh helpers ---------- */

const materials = new Map<string, THREE.MeshStandardMaterial>();
export function mat(color: number, roughness = 0.75, metalness = 0) {
  const key = `${color}/${roughness}/${metalness}`;
  let m = materials.get(key);
  if (!m) materials.set(key, (m = new THREE.MeshStandardMaterial({ color, roughness, metalness })));
  return m;
}
const WOOD = 0xc08a58, DARK = 0x2b3231, STEEL = 0x59625f, FABRIC = 0x3f5b63, WHITE = 0xe9ebe6, SKIN = 0x7d9aa0;

function add(g: THREE.Object3D, geo: THREE.BufferGeometry, m: THREE.Material, x = 0, y = 0, z = 0) {
  const o = new THREE.Mesh(geo, m);
  o.position.set(x, y, z);
  o.castShadow = o.receiveShadow = true;
  g.add(o);
  return o;
}
const solid = (g: THREE.Object3D, b: Box, m: THREE.Material) => {
  const o = add(g, new THREE.BoxGeometry(b.w, b.h, b.d), m, b.x, b.y, b.z);
  o.rotation.y = b.yaw;
  return o;
};
const rod = (g: THREE.Object3D, r: number, h: number, m: THREE.Material, x = 0, y = h / 2, z = 0) =>
  add(g, new THREE.CylinderGeometry(r, r, h, 20), m, x, y, z);
/** Capsule between two points, for the mannequin's limbs. */
function limb(g: THREE.Object3D, a: number[], b: number[], r: number, m: THREE.Material) {
  const p = new THREE.Vector3(...(a as [number, number, number])), q = new THREE.Vector3(...(b as [number, number, number]));
  const dir = q.clone().sub(p);
  const o = add(g, new THREE.CapsuleGeometry(r, dir.length(), 6, 14), m);
  o.position.copy(p).add(q).multiplyScalar(0.5);
  o.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.normalize());
}

let screenMat: THREE.MeshBasicMaterial | undefined;
function screenMaterial() {
  if (screenMat) return screenMat;
  const c = document.createElement('canvas');
  c.width = 1024; c.height = 576;
  const g = c.getContext('2d')!;
  g.fillStyle = '#24566a'; g.fillRect(0, 0, 1024, 576);
  g.fillStyle = '#1a4152'; g.fillRect(0, 544, 1024, 32);
  const win = (x: number, y: number, w: number, h: number, bg: string, ink: string) => {
    g.fillStyle = bg; g.fillRect(x, y, w, h);
    g.fillStyle = ink;
    for (let i = 0; i * 20 < h - 50; i++) g.fillRect(x + 22 + (i % 3) * 16, y + 30 + i * 20, w * (0.3 + ((i * 37) % 45) / 100), 7);
  };
  win(50, 40, 540, 470, '#eef1ec', '#8b9995');
  win(625, 40, 350, 220, '#17211f', '#7fb8a4');
  win(625, 290, 350, 220, '#eef1ec', '#c0a15b');
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return (screenMat = new THREE.MeshBasicMaterial({ map: t }));
}

/* ---------- monitors ---------- */

const ASPECTS: Record<string, number> = { '16:9': 16 / 9, '16:10': 1.6, '21:9': 64 / 27, '32:9': 32 / 9 };
const PANEL_T = 0.035;

export function panelSize(p: Params) {
  const a = ASPECTS[String(p.aspect)] ?? 16 / 9;
  const diag = num(p, 'size') * 0.0254;
  const h = diag / Math.hypot(a, 1), w = h * a;
  return p.portrait ? { w: h, h: w } : { w, h };
}

/** Panels fold about the edge they share, like a real multi-monitor arm. */
function panels(p: Params): Screen[] {
  const { w, h } = panelSize(p);
  const gap = 0.006, a = rad(num(p, 'angle')), tilt = rad(num(p, 'tilt')), y = cm(p, 'raise') + h / 2, z = 0.05;
  const one = (hinge: number, side: number): Screen => {
    const yaw = -side * a;
    const [x, dz] = rotate((side * (w + gap)) / 2, 0, yaw);
    return { x: hinge + x, y, z: z + dz, yaw, tilt, w, h };
  };
  const mid: Screen = { x: 0, y, z, yaw: 0, tilt, w, h };
  const count = num(p, 'count');
  if (count === 1) return [mid];
  if (count === 2) return [one(0, -1), one(0, 1)];
  return [one(-(w + gap) / 2, -1), mid, one((w + gap) / 2, 1)];
}

const curveRadius = (p: Params) => num(p, 'curve') / 1000;
const sag = (r: number, x: number) => (r ? r - Math.sqrt(Math.max(0, r * r - x * x)) : 0);

function curved(geo: THREE.BufferGeometry, r: number) {
  if (!r) return geo;
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) pos.setZ(i, pos.getZ(i) + sag(r, pos.getX(i)));
  geo.computeVertexNormals();
  return geo;
}

const monitor: Def = {
  label: 'Monitors', group: 'Screens', mount: 'surface',
  defaults: { count: '1', size: 27, aspect: '16:9', angle: 30, raise: 12, tilt: 5, curve: '0', portrait: false },
  fields: [
    { key: 'count', label: 'Screens', type: 'select', options: [['1', 'Single'], ['2', 'Dual'], ['3', 'Triple']] },
    range('angle', 'Side angle', 0, 75, 1, '°', (p) => p.count !== '1'),
    range('size', 'Diagonal', 13, 57, 0.5, 'in'),
    { key: 'aspect', label: 'Shape', type: 'select', options: Object.keys(ASPECTS).map((k) => [k, k]) },
    { key: 'curve', label: 'Curve', type: 'select', options: [['0', 'Flat'], ['1800', '1800R'], ['1500', '1500R'], ['1000', '1000R'], ['800', '800R']] },
    range('raise', 'Bottom edge above desk', 2, 60, 0.5),
    range('tilt', 'Tilt back', -10, 25, 1, '°'),
    { key: 'portrait', label: 'Portrait', type: 'bool' },
  ],
  shape(p) {
    const list = panels(p), r = curveRadius(p);
    const boxes = list.map((s) => {
      const s0 = sag(r, s.w / 2), d = PANEL_T + s0 + s.h * Math.sin(Math.abs(s.tilt));
      const [ox, oz] = rotate(0, (s0 - PANEL_T) / 2, s.yaw);
      return bx(s.w, s.h * Math.cos(s.tilt), d, s.x + ox, s.y, s.z + oz, s.yaw);
    });
    return shape([...boxes, bx(0.26, 0.015, 0.2)], [], list);
  },
  mesh(p) {
    const g = new THREE.Group(), r = curveRadius(p), list = panels(p);
    solid(g, bx(0.26, 0.015, 0.2), mat(DARK, 0.5));
    rod(g, 0.02, list[0].y, mat(DARK, 0.5), 0, list[0].y / 2, -0.05);
    if (list.length > 1) for (const s of list) if (s.x) limb(g, [0, s.y, -0.05], [s.x, s.y, s.z - 0.05], 0.012, mat(STEEL, 0.5));
    for (const s of list) {
      const o = new THREE.Group();
      o.position.set(s.x, s.y, s.z);
      o.rotation.set(-s.tilt, s.yaw, 0, 'YXZ');
      add(o, curved(new THREE.BoxGeometry(s.w, s.h, PANEL_T, 24, 1, 1), r), mat(DARK, 0.5), 0, 0, -PANEL_T / 2 - 0.001);
      add(o, curved(new THREE.PlaneGeometry(s.w - 0.014, s.h - 0.014, 24, 1), r), screenMaterial()).castShadow = false;
      g.add(o);
    }
    return g;
  },
};

/* ---------- people ---------- */

/** Body landmarks as shares of stature (rounded adult averages), in metres. */
export function body(p: Params) {
  const H = cm(p, 'height'), sit = p.posture === 'sit', shoe = 0.025;
  const seat = p._seat === undefined ? idealSeat(H) : cm(p, '_seat');
  return sit
    ? { H, sit, seat, eye: seat + 0.451 * H, elbow: seat + 0.137 * H, thigh: seat + 0.096 * H, eyeZ: 0.1 }
    : { H, sit, seat, eye: 0.931 * H + shoe, elbow: 0.627 * H + shoe, thigh: 0, eyeZ: 0.1 };
}
export const idealSeat = (H: number) => 0.247 * H + 0.025;

const person: Def = {
  label: 'You', group: 'People', mount: 'floor',
  defaults: { height: 175, posture: 'sit' },
  fields: [
    range('height', 'Body height', 120, 215),
    { key: 'posture', label: 'Posture', type: 'select', options: [['sit', 'Sitting'], ['stand', 'Standing']] },
  ],
  // Only the torso collides: legs belong under the desk, and have their own check.
  shape(p) {
    const b = body(p), y0 = b.sit ? b.seat : 0.5 * b.H;
    return shape([bx(0.24 * b.H, b.eye + 0.1 - y0, 0.2, 0, (b.eye + 0.1 + y0) / 2)]);
  },
  mesh(p) {
    const g = new THREE.Group(), b = body(p), H = b.H, m = mat(SKIN, 0.9), dark = mat(0x4f6b72, 0.9);
    const hip = b.sit ? b.seat + 0.05 * H : 0.51 * H, sh = b.eye - 0.115 * H;
    const head = add(g, new THREE.SphereGeometry(0.062 * H, 24, 18), m, 0, b.eye + 0.005, 0.02);
    head.scale.set(0.85, 1.12, 1);
    limb(g, [0, hip + 0.03, 0], [0, sh - 0.06, 0], 0.075 * H, dark);
    limb(g, [0, sh - 0.03, 0], [0, b.eye - 0.04, 0.01], 0.028 * H, m);
    for (const s of [-1, 1]) {
      const ax = s * 0.12 * H, lx = s * 0.055 * H;
      limb(g, [ax, sh - 0.03, 0], [ax, b.elbow + 0.02, 0.02], 0.024 * H, dark);
      limb(g, [ax, b.elbow + 0.02, 0.02], [ax * 0.8, b.elbow + 0.02, 0.02 + 0.2 * H], 0.02 * H, m);
      if (b.sit) {
        limb(g, [lx, hip, 0.02], [lx, hip, 0.29 * H], 0.042 * H, dark);
        limb(g, [lx, hip, 0.29 * H], [lx, 0.07, 0.29 * H], 0.03 * H, dark);
        limb(g, [lx, 0.035, 0.28 * H], [lx, 0.035, 0.38 * H], 0.03, mat(DARK));
      } else {
        limb(g, [lx, hip, 0], [lx, 0.07, 0], 0.036 * H, dark);
        limb(g, [lx, 0.035, 0], [lx, 0.035, 0.09 * H], 0.03, mat(DARK));
      }
    }
    return g;
  },
};

/* ---------- furniture ---------- */

const deskBoxes = (p: Params) => {
  const w = cm(p, 'width'), d = cm(p, 'depth'), h = cm(p, 'height'), t = 0.025, lx = w / 2 - 0.16;
  return [
    bx(w, t, d, 0, h - t / 2),
    ...[-1, 1].flatMap((s) => [bx(0.07, h - t, 0.09, s * lx, (h - t) / 2), bx(0.08, 0.03, d - 0.08, s * lx)]),
  ];
};
const desk: Def = {
  label: 'Desk', group: 'Desk', mount: 'floor',
  defaults: { width: 160, depth: 80, height: 73, standing: true, min: 62, max: 127 },
  fields: [
    range('height', 'Height', 50, 135, 0.5),
    range('width', 'Width', 60, 260),
    range('depth', 'Depth', 40, 120),
    { key: 'standing', label: 'Sit-stand desk', type: 'bool' },
    range('min', 'Lowest setting', 50, 90, 1, 'cm', (p) => !!p.standing),
    range('max', 'Highest setting', 90, 135, 1, 'cm', (p) => !!p.standing),
  ],
  shape: (p) => shape(deskBoxes(p), [{ x: 0, z: 0, w: cm(p, 'width'), d: cm(p, 'depth'), y: cm(p, 'height') }]),
  mesh(p) {
    const g = new THREE.Group();
    deskBoxes(p).forEach((b, i) => solid(g, b, i ? mat(DARK, 0.5) : mat(WOOD, 0.6)));
    return g;
  },
};

const chairBoxes = (p: Params) => {
  const s = cm(p, 'seat');
  const list = [bx(0.5, 0.08, 0.48, 0, s - 0.04), bx(0.46, 0.55, 0.07, 0, s + 0.38, -0.25), bx(0.56, 0.09, 0.56)];
  if (p.arms) for (const x of [-0.29, 0.29]) list.push(bx(0.07, 0.03, 0.26, x, s + cm(p, 'arm') - 0.015, -0.02));
  return list;
};
const chair: Def = {
  label: 'Office chair', group: 'Desk', mount: 'floor',
  defaults: { seat: 46, arms: true, arm: 22 },
  fields: [
    range('seat', 'Seat height', 36, 70, 0.5),
    { key: 'arms', label: 'Armrests', type: 'bool' },
    range('arm', 'Armrest above seat', 14, 32, 0.5, 'cm', (p) => !!p.arms),
  ],
  shape: (p) => shape(chairBoxes(p)),
  mesh(p) {
    const g = new THREE.Group(), s = cm(p, 'seat'), [seat, back, , ...arms] = chairBoxes(p);
    solid(g, seat, mat(FABRIC, 0.95));
    solid(g, back, mat(FABRIC, 0.95));
    solid(g, bx(0.06, 0.3, 0.02, 0, s + 0.06, -0.27), mat(DARK));
    rod(g, 0.028, s - 0.14, mat(STEEL, 0.4), 0, s / 2);
    for (let i = 0; i < 5; i++) {
      const a = (i / 5) * Math.PI * 2, x = Math.sin(a) * 0.27, z = Math.cos(a) * 0.27;
      limb(g, [0, 0.09, 0], [x, 0.07, z], 0.018, mat(DARK));
      add(g, new THREE.SphereGeometry(0.03, 12, 8), mat(DARK), x, 0.03, z);
    }
    for (const a of arms) {
      solid(g, a, mat(DARK));
      solid(g, bx(0.03, a.y - s + 0.03, 0.05, a.x, (a.y + s - 0.03) / 2, a.z), mat(DARK));
    }
    return g;
  },
};

/** Item made only of its collision boxes. */
function boxy(d: Omit<Def, 'shape' | 'mesh'>, boxes: (p: Params) => Box[], color: (i: number) => THREE.Material, surfaces: (p: Params) => Surface[] = () => []): Def {
  return {
    ...d,
    shape: (p) => shape(boxes(p), surfaces(p)),
    mesh(p) {
      const g = new THREE.Group();
      boxes(p).forEach((b, i) => solid(g, b, color(i)));
      return g;
    },
  };
}
const whd = (w: number[], h: number[], d: number[]) => [range('width', 'Width', w[0], w[1]), range('height', 'Height', h[0], h[1]), range('depth', 'Depth', d[0], d[1])];
const topOf = (p: Params): Surface[] => [{ x: 0, z: 0, w: cm(p, 'width'), d: cm(p, 'depth'), y: cm(p, 'height') }];
const block = (p: Params) => [bx(cm(p, 'width'), cm(p, 'height'), cm(p, 'depth'))];

const caseLevels = (p: Params) => {
  const n = num(p, 'shelves'), h = cm(p, 'height');
  return Array.from({ length: n + 1 }, (_, i) => 0.02 + (i * (h - 0.02)) / n);
};

const laptopScreen = (p: Params): Screen => {
  const diag = num(p, 'size') * 0.0254, h = diag / Math.hypot(1.6, 1), w = h * 1.6, t = rad(num(p, 'tilt'));
  return { x: 0, y: 0.018 + (h / 2) * Math.cos(t), z: -h / 2 - (h / 2) * Math.sin(t), yaw: 0, tilt: t, w, h };
};

const doorLeaf = (p: Params) => {
  const w = cm(p, 'width'), n = 6, side = p.hinge === 'left' ? -1 : 1;
  return Array.from({ length: n }, (_, i) => {
    const z = ((i + 0.5) / n) * w, len = Math.sqrt(w * w - z * z);
    return bx(len, 2, w / n, side * (w / 2 - len / 2), 1.02, z);
  });
};

export const CATALOG: Record<string, Def> = {
  desk,
  chair,
  person,
  monitor,
  laptop: {
    label: 'Laptop', group: 'Screens', mount: 'surface',
    defaults: { size: 14, tilt: 15 },
    fields: [range('size', 'Diagonal', 11, 18, 0.5, 'in'), range('tilt', 'Screen tilt', 0, 45, 1, '°')],
    shape(p) {
      const s = laptopScreen(p), lean = s.h * Math.sin(s.tilt);
      return shape([bx(s.w, 0.018, s.h), bx(s.w, s.h * Math.cos(s.tilt), lean + 0.01, 0, s.y, s.z)], [], [s]);
    },
    mesh(p) {
      const g = new THREE.Group(), s = laptopScreen(p);
      solid(g, bx(s.w, 0.018, s.h), mat(0x9aa3a0, 0.4, 0.3));
      solid(g, bx(s.w * 0.88, 0.002, s.h * 0.45, 0, 0.019, -s.h * 0.15), mat(DARK));
      const o = new THREE.Group();
      o.position.set(0, s.y, s.z);
      o.rotation.x = -s.tilt;
      add(o, new THREE.BoxGeometry(s.w, s.h, 0.006), mat(0x9aa3a0, 0.4, 0.3), 0, 0, -0.004);
      add(o, new THREE.PlaneGeometry(s.w - 0.012, s.h - 0.012), screenMaterial()).castShadow = false;
      g.add(o);
      return g;
    },
  },
  keyboard: boxy({
    label: 'Keyboard', group: 'Gear', mount: 'surface', defaults: { width: 44 },
    fields: [range('width', 'Width', 25, 50)],
  }, (p) => [bx(cm(p, 'width'), 0.02, 0.14), bx(cm(p, 'width') - 0.02, 0.01, 0.12, 0, 0.025)], (i) => mat(i ? WHITE : DARK)),
  mouse: {
    label: 'Mouse and mat', group: 'Gear', mount: 'surface', defaults: { width: 30, depth: 25 },
    fields: [range('width', 'Mat width', 18, 120), range('depth', 'Mat depth', 16, 60)],
    shape: (p) => shape([bx(cm(p, 'width'), 0.004, cm(p, 'depth')), bx(0.065, 0.04, 0.12)]),
    mesh(p) {
      const g = new THREE.Group();
      solid(g, bx(cm(p, 'width'), 0.004, cm(p, 'depth')), mat(0x34484d, 0.95));
      add(g, new THREE.SphereGeometry(0.06, 20, 14), mat(WHITE, 0.5), 0, 0.018, 0).scale.set(0.54, 0.38, 1);
      return g;
    },
  },
  tower: boxy({
    label: 'PC tower', group: 'Gear', mount: 'surface', defaults: { width: 22, height: 47, depth: 45 },
    fields: whd([8, 35], [20, 70], [20, 70]),
  }, (p) => {
    const w = cm(p, 'width'), h = cm(p, 'height'), d = cm(p, 'depth');
    return [bx(w, h, d - 0.01, 0, h / 2, -0.005), bx(w * 0.7, h * 0.88, 0.01, 0, h / 2, d / 2 - 0.005)];
  }, (i) => mat(i ? STEEL : DARK, 0.5), topOf),
  speaker: boxy({
    label: 'Speaker', group: 'Gear', mount: 'surface', defaults: { width: 17, height: 28, depth: 22 },
    fields: whd([6, 40], [8, 120], [6, 45]),
  }, (p) => {
    const w = cm(p, 'width'), h = cm(p, 'height'), d = cm(p, 'depth');
    return [bx(w, h, d - 0.01, 0, h / 2, -0.005), bx(w * 0.72, w * 0.72, 0.01, 0, w * 0.5, d / 2 - 0.005), bx(w * 0.36, w * 0.36, 0.01, 0, h - w * 0.35, d / 2 - 0.005)];
  }, (i) => mat(i ? STEEL : DARK)),
  lamp: {
    label: 'Desk lamp', group: 'Gear', mount: 'surface', defaults: { height: 45 },
    fields: [range('height', 'Height', 25, 80)],
    shape: (p) => shape([bx(0.17, 0.02, 0.17), bx(0.03, cm(p, 'height'), 0.03), bx(0.14, 0.09, 0.32, 0, cm(p, 'height') - 0.02, 0.14)]),
    mesh(p) {
      const g = new THREE.Group(), h = cm(p, 'height');
      rod(g, 0.085, 0.02, mat(DARK));
      rod(g, 0.01, h, mat(STEEL, 0.4));
      limb(g, [0, h, 0], [0, h, 0.2], 0.01, mat(STEEL, 0.4));
      add(g, new THREE.CylinderGeometry(0.03, 0.07, 0.09, 24), mat(0xf6c915, 0.5), 0, h - 0.02, 0.23);
      return g;
    },
  },
  riser: boxy({
    label: 'Desk shelf', group: 'Gear', mount: 'surface', defaults: { width: 100, height: 11, depth: 24 },
    fields: whd([20, 200], [4, 40], [15, 50]),
  }, (p) => {
    const w = cm(p, 'width'), h = cm(p, 'height'), d = cm(p, 'depth'), t = 0.018;
    return [bx(w, t, d, 0, h - t / 2), bx(t, h - t, d, -w / 2 + 0.05), bx(t, h - t, d, w / 2 - 0.05)];
  }, (i) => mat(i ? DARK : WOOD), topOf),
  drawers: boxy({
    label: 'Drawer unit', group: 'Storage and room', mount: 'floor', defaults: { width: 42, height: 58, depth: 50 },
    fields: whd([25, 160], [25, 130], [25, 80]),
  }, (p) => {
    const w = cm(p, 'width'), h = cm(p, 'height'), d = cm(p, 'depth');
    return [bx(w, h, d - 0.015, 0, h / 2, -0.0075), ...[0, 1, 2].map((i) => bx(w - 0.03, h / 3 - 0.02, 0.015, 0, (h * (i + 0.5)) / 3, d / 2 - 0.0075))];
  }, (i) => mat(i ? WHITE : 0xc7ccc6), topOf),
  bookcase: boxy({
    label: 'Bookcase', group: 'Storage and room', mount: 'floor', defaults: { width: 80, height: 200, depth: 28, shelves: 5 },
    fields: [...whd([30, 240], [40, 240], [18, 60]), range('shelves', 'Compartments', 1, 8, 1, '')],
  }, (p) => {
    const w = cm(p, 'width'), h = cm(p, 'height'), d = cm(p, 'depth'), t = 0.02;
    return [...caseLevels(p).map((y) => bx(w, t, d, 0, y - t / 2)), bx(t, h, d, -w / 2 + t / 2), bx(t, h, d, w / 2 - t / 2), bx(w, h, 0.008, 0, h / 2, -d / 2 + 0.004)];
  }, () => mat(WHITE), (p) => caseLevels(p).map((y) => ({ x: 0, z: 0, w: cm(p, 'width') - 0.04, d: cm(p, 'depth'), y }))),
  shelf: boxy({
    label: 'Wall shelf', group: 'Storage and room', mount: 'wall', lift: 1.5, defaults: { width: 120, height: 3, depth: 25 },
    fields: whd([20, 260], [1, 60], [10, 60]),
  }, block, () => mat(WOOD, 0.6), topOf),
  bed: boxy({
    label: 'Bed', group: 'Storage and room', mount: 'floor', defaults: { width: 120, height: 50, depth: 205 },
    fields: [range('width', 'Width', 70, 200), range('height', 'Mattress top', 25, 90), range('depth', 'Length', 150, 230)],
  }, (p) => {
    const w = cm(p, 'width'), h = cm(p, 'height'), d = cm(p, 'depth');
    return [bx(w, h - 0.18, d, 0, (h - 0.18) / 2), bx(w - 0.04, 0.18, d - 0.04, 0, h - 0.09), bx(w * 0.6, 0.1, 0.4, 0, h + 0.05, -d / 2 + 0.28)];
  }, (i) => mat([WOOD, WHITE, 0xb9c8c6][i])),
  door: {
    label: 'Door', group: 'Storage and room', mount: 'wall', defaults: { width: 85, hinge: 'left' },
    fields: [range('width', 'Width', 60, 120), { key: 'hinge', label: 'Hinge', type: 'select', options: [['left', 'Left'], ['right', 'Right']] }],
    shape: (p) => shape(doorLeaf(p)),
    mesh(p) {
      const g = new THREE.Group(), w = cm(p, 'width'), side = p.hinge === 'left' ? -1 : 1;
      solid(g, bx(w, 2.05, 0.03, 0, 1.025, 0.015), mat(WHITE));
      add(g, new THREE.SphereGeometry(0.03, 12, 10), mat(STEEL, 0.4), -side * (w / 2 - 0.08), 1, 0.05);
      const arc = add(g, new THREE.CircleGeometry(w, 32, side < 0 ? 0 : Math.PI / 2, Math.PI / 2),
        new THREE.MeshBasicMaterial({ color: 0xf6c915, transparent: true, opacity: 0.35, side: THREE.DoubleSide }), side * (w / 2), 0.006, 0);
      arc.rotation.x = Math.PI / 2;
      arc.castShadow = false;
      return g;
    },
  },
  window: boxy({
    label: 'Window', group: 'Storage and room', mount: 'wall', lift: 0.9, defaults: { width: 120, height: 120 },
    fields: [range('width', 'Width', 30, 300), range('height', 'Height', 30, 220)],
  }, (p) => [bx(cm(p, 'width'), cm(p, 'height'), 0.02, 0, cm(p, 'height') / 2, 0.01), bx(cm(p, 'width') - 0.1, cm(p, 'height') - 0.1, 0.006, 0, cm(p, 'height') / 2, 0.021)],
    (i) => (i ? mat(0xbfe0ea, 0.1) : mat(WHITE))),
  box: boxy({
    label: 'Custom box', group: 'Storage and room', mount: 'surface', defaults: { width: 40, height: 40, depth: 40 },
    fields: whd([1, 400], [1, 260], [1, 400]),
  }, block, () => mat(0xa9b7b3), topOf),
};

/* ---------- imported models ---------- */

/** Size in metres after the "which side is up" turn and the scale. nw, nh, nd are the file's own units. */
export function modelSize(p: Params) {
  const s = num(p, 'scale'), turned = num(p, 'up') % 180 !== 0;
  return { w: num(p, 'nw') * s, h: num(p, turned ? 'nd' : 'nh') * s, d: num(p, turned ? 'nh' : 'nd') * s };
}

export const MODEL: Def = {
  label: 'Imported model', group: '', mount: 'surface', defaults: {},
  fields: [
    { key: 'up', label: 'Turn upright', type: 'select', options: [['0', 'As in file'], ['270', 'Tip back 90°'], ['90', 'Tip forward 90°'], ['180', 'Upside down']] },
    { key: 'holds', label: 'Things can stand on it', type: 'bool' },
    range('surf', 'Surface height', 0, 250, 0.5, 'cm', (p) => !!p.holds),
  ],
  shape(p) {
    const { w, h, d } = modelSize(p);
    if (!p.holds) return shape([bx(w, h, d)]);
    // A scanned desk is hollow underneath, so only its top collides.
    const y = Math.max(cm(p, 'surf'), 0.005), t = Math.min(0.03, y);
    return shape([bx(w, t, d, 0, y - t / 2)], [{ x: 0, z: 0, w, d, y }]);
  },
  mesh(p) {
    const g = new THREE.Group(), { w, h, d } = modelSize(p);
    solid(g, bx(w, h, d), mat(0xa9b7b3));
    return g;
  },
};

export const defOf = (kind: string): Def => (kind === 'model' ? MODEL : CATALOG[kind]);
