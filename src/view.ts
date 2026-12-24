import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { CSS2DObject, CSS2DRenderer } from 'three/addons/renderers/CSS2DRenderer.js';
import { LineMaterial } from 'three/addons/lines/LineMaterial.js';
import { LineSegments2 } from 'three/addons/lines/LineSegments2.js';
import { LineSegmentsGeometry } from 'three/addons/lines/LineSegmentsGeometry.js';
import { defOf, modelSize } from './catalog';
import { bounds, clamp, corners, deg, rad, wrapDeg, type Box } from './geometry';
import { attach, boxesOf, byId, descendants, keepInRoom, paramsOf, poseOf, roomBounds, shapeOf, snapToWall } from './plan';
import { eyeOf, personOf, sights } from './ergonomics';
import { instance, loaded } from './models';
import type { Item, Layout, Params } from './types';

export type Camera = '3d' | 'top' | 'front' | 'eyes';
interface Entry { key: string; group: THREE.Group; own: boolean }
interface Drag { id: string; pointer: number; offset: THREE.Vector3; x: number; y: number; moved: boolean; mode: 'move' | 'turn' }

const YELLOW = 0xffd21f, RED = 0xd8371f;

export class View {
  readonly renderer = new THREE.WebGLRenderer({ antialias: true });
  snap = 0.01;
  measuring = false;
  camera: Camera = '3d';
  selected: string | null = null;
  bad = new Set<string>();

  onSelect: (id: string | null) => void = () => {};
  onLive: () => void = () => {};
  onCommit: () => void = () => {};
  onMeasured: () => void = () => {};

  private scene = new THREE.Scene();
  private cam = new THREE.PerspectiveCamera(42, 1, 0.05, 80);
  private labels = new CSS2DRenderer();
  private controls!: OrbitControls;
  private entries = new Map<string, Entry>();
  private room = new THREE.Group();
  private roomKey = '';
  private hud = new THREE.Group();
  private knob: THREE.Mesh | null = null;
  private tape: THREE.Vector3[] = [];
  private ray = new THREE.Raycaster();
  private drag: Drag | null = null;
  private look = { yaw: 0, pitch: 0, on: false, x: 0, y: 0 };
  private queued = false;
  private sun = new THREE.DirectionalLight(0xfff4e2, 2.1);
  private lineMats = new Map<string, LineMaterial>();

  constructor(private host: HTMLElement, private layout: () => Layout) {
    const r = this.renderer;
    r.setPixelRatio(Math.min(devicePixelRatio, 2));
    r.shadowMap.enabled = true;
    r.shadowMap.type = THREE.PCFShadowMap;
    r.toneMapping = THREE.NeutralToneMapping;
    host.append(r.domElement, this.labels.domElement);
    this.labels.domElement.className = 'labels';
    r.domElement.setAttribute('aria-label', '3D room. Drag items to move them, drag the background to orbit.');
    r.domElement.tabIndex = 0;

    this.scene.background = new THREE.Color(0xcfd6d2);
    const pmrem = new THREE.PMREMGenerator(r);
    this.scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    this.scene.environmentIntensity = 0.55;
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(2048, 2048);
    this.sun.shadow.bias = -0.0004;
    this.sun.shadow.normalBias = 0.015;
    this.scene.add(this.sun, this.sun.target, this.room, this.hud);

    // Registered before OrbitControls, so grabbing an item can switch orbiting off first.
    const el = r.domElement;
    el.addEventListener('pointerdown', this.down);
    el.addEventListener('pointermove', this.move);
    el.addEventListener('pointerup', this.up);
    el.addEventListener('pointercancel', this.up);
    this.controls = new OrbitControls(this.cam, el);
    this.controls.maxPolarAngle = Math.PI / 2 - 0.01;
    this.controls.minDistance = 0.4;
    this.controls.maxDistance = 25;
    this.controls.addEventListener('change', () => this.invalidate());
    new ResizeObserver(() => this.resize()).observe(host);
    this.resize();
    this.setCamera('3d');
  }

  invalidate() {
    if (this.queued) return;
    this.queued = true;
    requestAnimationFrame(() => {
      this.queued = false;
      this.hideNearWalls();
      this.renderer.render(this.scene, this.cam);
      this.labels.render(this.scene, this.cam);
    });
  }

  /** Doors, windows and shelves on a wall you are looking through would block the view. */
  private hideNearWalls() {
    const l = this.layout();
    for (const it of l.items) {
      const g = this.entries.get(it.id)?.group;
      if (!g || defOf(it.kind).mount !== 'wall') continue;
      const s = Math.sin(g.rotation.y), c = Math.cos(g.rotation.y), wall = -(Math.abs(s) * l.room.w + Math.abs(c) * l.room.d) / 2;
      g.visible = this.cam.position.x * s + this.cam.position.z * c > wall;
    }
  }

  private resize() {
    const { clientWidth: w, clientHeight: h } = this.host;
    if (!w || !h) return;
    this.renderer.setSize(w, h);
    this.labels.setSize(w, h);
    this.cam.aspect = w / h;
    this.cam.updateProjectionMatrix();
    this.invalidate();
  }

  setCamera(c: Camera) {
    this.camera = c;
    const { w, d, h } = this.layout().room;
    // Fit the room in narrow windows too.
    const far = Math.max(w / Math.min(this.cam.aspect, 1.5), d, h) * 1.85 + 0.6;
    this.controls.enabled = c !== 'eyes';
    this.controls.enableRotate = c !== 'top';
    this.cam.fov = c === 'eyes' ? 70 : 42;
    this.cam.updateProjectionMatrix();
    if (c === 'eyes') {
      const p = personOf(this.layout());
      if (p) this.look = { ...this.look, yaw: poseOf(this.layout(), p).yaw, pitch: -0.12 };
    } else {
      const t = this.controls.target;
      if (c === '3d') { t.set(0, 0.6, -d * 0.12); this.cam.position.set(far * 0.42, 0.6 + far * 0.55, far * 0.72); }
      if (c === 'top') { t.set(0, 0, 0); this.cam.position.set(0, far * 1.05, 0.001); }
      if (c === 'front') { t.set(0, 1, -d / 2); this.cam.position.set(0, 1.1, far * 0.8); }
      this.controls.update();
    }
    this.sync();
  }

  private aimEyes() {
    const p = personOf(this.layout());
    if (!p) return;
    const e = eyeOf(this.layout(), p), { yaw, pitch } = this.look;
    this.cam.position.set(e.x, e.y, e.z);
    this.cam.lookAt(e.x + Math.sin(yaw) * Math.cos(pitch), e.y + Math.sin(pitch), e.z + Math.cos(yaw) * Math.cos(pitch));
  }

  /* ---------- scene ---------- */

  /** Bring the scene in line with the layout. Cheap when only positions changed. */
  sync() {
    const l = this.layout();
    this.syncRoom(l);
    const seen = new Set<string>();
    for (const it of l.items) {
      seen.add(it.id);
      const p = paramsOf(l, it), key = JSON.stringify([it.kind, p, it.model && loaded.has(it.model), it.model]);
      let e = this.entries.get(it.id);
      if (!e || e.key !== key) {
        if (e) this.drop(it.id);
        e = { key, ...this.build(it, p) };
        this.entries.set(it.id, e);
        this.scene.add(e.group);
      }
      const q = poseOf(l, it);
      e.group.position.set(q.x, q.y, q.z);
      e.group.rotation.y = q.yaw;
      e.group.visible = !(this.camera === 'eyes' && it.kind === 'person');
    }
    for (const id of [...this.entries.keys()]) if (!seen.has(id)) this.drop(id);
    if (this.camera === 'eyes') this.aimEyes();
    this.syncHud(l);
    this.invalidate();
  }

  private build(it: Item, p: Params) {
    const real = it.model ? instance(it.model, p) : null;
    const group = real ?? defOf(it.kind).mesh(p);
    if (real) {
      // Scans can have millions of triangles, so a plain box stands in for them when picking.
      const { w, h, d } = modelSize(p);
      const proxy = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), new THREE.MeshBasicMaterial({ visible: false }));
      proxy.position.y = h / 2;
      proxy.name = 'proxy';
      group.add(proxy);
    }
    group.traverse((o) => { o.userData.item = it.id; });
    return { group, own: !real };
  }

  private drop(id: string) {
    const e = this.entries.get(id)!;
    this.scene.remove(e.group);
    // Scan geometry is shared between copies, so only built-in shapes are freed.
    if (e.own) e.group.traverse((o) => { if (o instanceof THREE.Mesh) o.geometry.dispose(); });
    this.entries.delete(id);
  }

  private syncRoom(l: Layout) {
    const { w, d, h } = l.room, key = `${w},${d},${h}`;
    if (key === this.roomKey) return;
    this.roomKey = key;
    this.room.traverse((o) => { if (o instanceof THREE.Mesh || o instanceof THREE.LineSegments) o.geometry.dispose(); });
    this.room.clear();
    const plane = (pw: number, ph: number, color: number, x: number, y: number, z: number, rx: number, ry: number) => {
      const m = new THREE.Mesh(new THREE.PlaneGeometry(pw, ph), new THREE.MeshStandardMaterial({ color, roughness: 1 }));
      m.position.set(x, y, z);
      m.rotation.set(rx, ry, 0);
      m.receiveShadow = true;
      this.room.add(m);
    };
    plane(w, d, 0x8d9994, 0, 0, 0, -Math.PI / 2, 0);
    // One-sided walls: you see through whichever ones are between you and the room.
    plane(w, h, 0xe6e9e3, 0, h / 2, -d / 2, 0, 0);
    plane(w, h, 0xe6e9e3, 0, h / 2, d / 2, 0, Math.PI);
    plane(d, h, 0xdde2dc, -w / 2, h / 2, 0, 0, Math.PI / 2);
    plane(d, h, 0xdde2dc, w / 2, h / 2, 0, 0, -Math.PI / 2);
    const lines = (step: number, skip: number, opacity: number) => {
      const pts: number[] = [];
      for (let i = 0; i * step <= w + 1e-6; i++) if (!skip || i % skip) pts.push(-w / 2 + i * step, 0.002, -d / 2, -w / 2 + i * step, 0.002, d / 2);
      for (let i = 0; i * step <= d + 1e-6; i++) if (!skip || i % skip) pts.push(-w / 2, 0.002, -d / 2 + i * step, w / 2, 0.002, -d / 2 + i * step);
      const g = new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
      this.room.add(new THREE.LineSegments(g, new THREE.LineBasicMaterial({ color: 0x33413d, transparent: true, opacity })));
    };
    lines(0.1, 10, 0.1);
    lines(1, 0, 0.45);
    const s = Math.max(w, d) * 0.75 + 0.5, c = this.sun.shadow.camera;
    this.sun.position.set(w * 0.35, h + 3, d * 0.6);
    c.left = c.bottom = -s; c.right = c.top = s; c.far = 20;
    c.updateProjectionMatrix();
  }

  /* ---------- outlines, tape labels ---------- */

  private lines(pts: number[], color: number, width = 3, onTop = true) {
    const k = `${color}/${width}/${onTop}`;
    let m = this.lineMats.get(k);
    if (!m) this.lineMats.set(k, (m = new LineMaterial({ color, linewidth: width, depthTest: !onTop, transparent: onTop })));
    const o = new LineSegments2(new LineSegmentsGeometry().setPositions(pts), m);
    o.renderOrder = 10;
    this.hud.add(o);
  }

  private label(text: string, x: number, y: number, z: number, cls = 'tape') {
    const el = document.createElement('div');
    el.className = cls;
    el.textContent = text;
    const o = new CSS2DObject(el);
    o.position.set(x, y, z);
    this.hud.add(o);
  }

  private outline(boxes: Box[], pose: { x: number; y: number; z: number; yaw: number }, color: number) {
    const b = bounds(boxes);
    const o: Box = { x: (b.x0 + b.x1) / 2, y: 0, z: (b.z0 + b.z1) / 2, w: b.x1 - b.x0 + 0.02, h: 0, d: b.z1 - b.z0 + 0.02, yaw: 0 };
    const pts: number[] = [], c = Math.cos(pose.yaw), s = Math.sin(pose.yaw);
    const q = corners(o).map(([x, z]) => [pose.x + x * c + z * s, pose.z - x * s + z * c]);
    const y0 = pose.y + b.y0 + 0.004, y1 = pose.y + b.y1 + 0.01;
    q.forEach(([x, z], i) => {
      const [X, Z] = q[(i + 1) % 4];
      pts.push(x, y0, z, X, y0, Z, x, y1, z, X, y1, Z, x, y0, z, x, y1, z);
    });
    this.lines(pts, color, 2.5);
    return b;
  }

  private syncHud(l: Layout) {
    for (const o of [...this.hud.children]) {
      if (o instanceof CSS2DObject) o.element.remove();
      else if (o instanceof THREE.Mesh) o.geometry.dispose();
    }
    this.hud.clear();
    this.knob = null;
    if (this.camera !== 'eyes') {
      for (const it of l.items) if (this.bad.has(it.id) && it.id !== this.selected) this.outline(shapeOf(l, it).boxes, poseOf(l, it), RED);
      const it = byId(l, this.selected);
      if (it) this.hudFor(l, it);
    }
    if (this.tape.length) {
      const [a, b] = this.tape;
      for (const p of this.tape) {
        const m = new THREE.Mesh(new THREE.SphereGeometry(0.018, 14, 10), new THREE.MeshBasicMaterial({ color: YELLOW, depthTest: false, transparent: true }));
        m.position.copy(p);
        m.renderOrder = 11;
        this.hud.add(m);
      }
      if (b) {
        this.lines([...a.toArray(), ...b.toArray()], YELLOW, 4);
        const m = a.clone().add(b).multiplyScalar(0.5);
        this.label(`${(a.distanceTo(b) * 100).toFixed(1)} cm`, m.x, m.y, m.z);
      }
    }
  }

  private hudFor(l: Layout, it: Item) {
    const pose = poseOf(l, it), b = this.outline(shapeOf(l, it).boxes, pose, this.bad.has(it.id) ? RED : YELLOW);
    const f = (m: number) => `${Math.round(m * 100)}`;
    this.label(`W ${f(b.x1 - b.x0)} × D ${f(b.z1 - b.z0)} × H ${f(b.y1 - b.y0)} cm`, pose.x, pose.y + b.y1 + 0.1, pose.z);

    // Distance to the nearest wall each way.
    const a = bounds(boxesOf(l, it)), r = roomBounds(l), y = a.y0 + 0.02, cx = (a.x0 + a.x1) / 2, cz = (a.z0 + a.z1) / 2;
    const gap = (p: number, q: number, horizontal: boolean) => {
      if (Math.abs(p - q) < 0.015) return;
      const v = horizontal ? [p, y, cz, q, y, cz] : [cx, y, p, cx, y, q];
      this.lines(v, YELLOW, 2.5);
      this.label(`${f(Math.abs(p - q))}`, (v[0] + v[3]) / 2, y, (v[2] + v[5]) / 2);
    };
    if (a.x0 - r.x0 < r.x1 - a.x1) gap(a.x0, r.x0, true); else gap(a.x1, r.x1, true);
    if (a.z0 - r.z0 < r.z1 - a.z1) gap(a.z0, r.z0, false); else gap(a.z1, r.z1, false);

    if (defOf(it.kind).mount !== 'wall') {
      const reach = b.z1 + 0.16;
      this.knob = new THREE.Mesh(new THREE.SphereGeometry(0.045, 20, 14), new THREE.MeshBasicMaterial({ color: YELLOW, depthTest: false, transparent: true }));
      this.knob.position.set(pose.x + Math.sin(pose.yaw) * reach, pose.y + 0.03, pose.z + Math.cos(pose.yaw) * reach);
      this.knob.renderOrder = 12;
      this.hud.add(this.knob);
    }
    const p = personOf(l);
    if (p && (it.id === p.id || shapeOf(l, it).screens.length)) {
      const e = eyeOf(l, p);
      for (const s of sights(l)) if (it.id === p.id || s.item.id === it.id) {
        this.lines([e.x, e.y, e.z, s.x, s.y, s.z], s.offAxis > 30 ? RED : 0x17211f, 1.5);
        this.label(`${f(s.distance)} cm, ${Math.round(s.offAxis)}° off`, e.x + (s.x - e.x) * 0.6, e.y + (s.y - e.y) * 0.6, e.z + (s.z - e.z) * 0.6, 'sight');
      }
    }
  }

  /* ---------- pointer ---------- */

  private aim(e: { clientX: number; clientY: number }) {
    const r = this.renderer.domElement.getBoundingClientRect();
    this.ray.setFromCamera(new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, 1 - ((e.clientY - r.top) / r.height) * 2), this.cam);
    return this.ray.ray;
  }

  private pickItem(): { id: string; point: THREE.Vector3 } | null {
    const targets: THREE.Object3D[] = [];
    for (const e of this.entries.values()) {
      if (!e.group.visible) continue;
      const proxy = e.own ? null : e.group.getObjectByName('proxy');
      targets.push(proxy ?? e.group);
    }
    const hits = this.ray.intersectObjects(targets, true);
    if (!hits.length) return null;
    let best = hits[0];
    // A scan's stand-in box hides what stands on it, so prefer those items.
    for (const h of hits) if (best.object.name === 'proxy' && byId(this.layout(), h.object.userData.item)?.parent === best.object.userData.item) best = h;
    return { id: best.object.userData.item, point: best.point };
  }

  private down = (e: PointerEvent) => {
    if (e.button || this.drag) return;
    const el = this.renderer.domElement;
    if (this.camera === 'eyes') {
      this.look = { ...this.look, on: true, x: e.clientX, y: e.clientY };
      el.setPointerCapture(e.pointerId);
      return;
    }
    this.aim(e);
    if (this.measuring) { this.measureAt(); return; }
    if (this.knob && this.ray.intersectObject(this.knob).length) {
      this.begin(this.selected!, e, new THREE.Vector3(), 'turn');
      return;
    }
    const hit = this.pickItem();
    this.select(hit?.id ?? null);
    if (hit) {
      const p = poseOf(this.layout(), byId(this.layout(), hit.id)!);
      this.begin(hit.id, e, hit.point.sub(new THREE.Vector3(p.x, p.y, p.z)), 'move');
    }
  };

  private begin(id: string, e: PointerEvent, offset: THREE.Vector3, mode: Drag['mode']) {
    this.controls.enabled = false;
    this.drag = { id, pointer: e.pointerId, offset, x: e.clientX, y: e.clientY, moved: false, mode };
    this.renderer.domElement.setPointerCapture(e.pointerId);
  }

  /** Continue a drag that started on a catalogue card. */
  adopt(id: string, e: PointerEvent) {
    this.select(id);
    this.begin(id, e, new THREE.Vector3(), 'move');
    this.drag!.moved = true;
    this.move(e);
  }

  private move = (e: PointerEvent) => {
    if (this.look.on) {
      this.look.yaw += (e.clientX - this.look.x) * 0.004;
      this.look.pitch = clamp(this.look.pitch + (e.clientY - this.look.y) * 0.004, -1.4, 1.4);
      this.look.x = e.clientX; this.look.y = e.clientY;
      this.aimEyes();
      this.invalidate();
      return;
    }
    const d = this.drag;
    if (!d || d.pointer !== e.pointerId) return;
    if (!d.moved && Math.hypot(e.clientX - d.x, e.clientY - d.y) < 4) return;
    const l = this.layout(), it = byId(l, d.id);
    if (!it) return;
    d.moved = true;
    const ray = this.aim(e).clone();
    if (d.mode === 'turn') {
      const p = poseOf(l, it), q = planeHit(ray, p.y);
      if (!q) return;
      const step = e.shiftKey ? 1 : 5, world = Math.round(deg(Math.atan2(q.x - p.x, q.z - p.z)) / step) * step;
      attach(l, it, p.x, p.z, world, byId(l, it.parent) ?? null, it.surface);
      keepInRoom(l, it);
    } else {
      ray.origin.sub(d.offset);
      this.moveAlong(l, it, ray);
    }
    this.sync();
    this.onLive();
  };

  private moveAlong(l: Layout, it: Item, ray: THREE.Ray) {
    const yaw = deg(poseOf(l, it).yaw), snap = (v: number) => Math.round(v / this.snap) * this.snap;
    const mount = defOf(it.kind).mount;
    let at = planeHit(ray, it.lift), parent: Item | null = null, surface = 0;
    if (mount === 'surface') {
      let near = at ? at.distanceTo(ray.origin) : Infinity;
      const mine = descendants(l, it.id);
      for (const c of l.items) {
        if (mine.has(c.id)) continue;
        const p = poseOf(l, c);
        shapeOf(l, c).surfaces.forEach((s, i) => {
          const q = planeHit(ray, p.y + s.y + it.lift);
          if (!q) return;
          const dx = q.x - p.x, dz = q.z - p.z, cos = Math.cos(p.yaw), sin = Math.sin(p.yaw);
          const x = dx * cos - dz * sin - s.x, z = dx * sin + dz * cos - s.z, far = q.distanceTo(ray.origin);
          if (Math.abs(x) <= s.w / 2 && Math.abs(z) <= s.d / 2 && far < near) { near = far; at = q; parent = c; surface = i; }
        });
      }
    }
    if (!at) return;
    const r = roomBounds(l);
    attach(l, it, clamp(snap(at.x), r.x0, r.x1), clamp(snap(at.z), r.z0, r.z1), yaw, parent, surface);
    if (mount === 'wall') snapToWall(l, it); else keepInRoom(l, it);
  }

  private up = (e: PointerEvent) => {
    this.look.on = false;
    const d = this.drag;
    if (!d || d.pointer !== e.pointerId) return;
    this.drag = null;
    this.controls.enabled = this.camera !== 'eyes';
    if (d.moved) this.onCommit();
  };

  get dragging() { return !!this.drag?.moved; }

  select(id: string | null) {
    if (id === this.selected) return;
    this.selected = id;
    this.sync();
    this.onSelect(id);
  }

  /* ---------- measuring ---------- */

  private measureAt() {
    const groups = [...this.entries.values()].filter((e) => e.group.visible).map((e) => e.group);
    const hit = this.ray.intersectObjects([...groups, ...this.room.children.filter((o) => o instanceof THREE.Mesh)], true).find((h) => h.object.name !== 'proxy');
    if (!hit) return;
    if (this.tape.length === 2) this.tape = [];
    this.tape.push(hit.point.clone());
    this.sync();
    this.onMeasured();
  }
  get measured() { return this.tape.length; }
  clearTape() { this.tape = []; this.sync(); }
}

function planeHit(ray: THREE.Ray, y: number): THREE.Vector3 | null {
  return ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 1, 0), -y), new THREE.Vector3());
}

/* ---------- catalogue thumbnails ---------- */

let thumb: { r: THREE.WebGLRenderer; scene: THREE.Scene; cam: THREE.PerspectiveCamera } | undefined;
export function thumbnail(group: THREE.Object3D): string {
  if (!thumb) {
    const r = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true });
    r.setSize(168, 128);
    const scene = new THREE.Scene(), sun = new THREE.DirectionalLight(0xffffff, 2.4);
    sun.position.set(2, 4, 3);
    scene.add(new THREE.HemisphereLight(0xffffff, 0x9aa6a2, 2.2), sun);
    thumb = { r, scene, cam: new THREE.PerspectiveCamera(24, 168 / 128, 0.01, 100) };
  }
  const { r, scene, cam } = thumb;
  scene.add(group);
  const s = new THREE.Box3().setFromObject(group).getBoundingSphere(new THREE.Sphere());
  const dir = new THREE.Vector3(0.55, 0.42, 1).normalize();
  cam.position.copy(s.center).addScaledVector(dir, (s.radius / Math.sin(rad(12))) * 0.92);
  cam.lookAt(s.center);
  r.render(scene, cam);
  scene.remove(group);
  return r.domElement.toDataURL();
}

export const headingOf = (l: Layout, it: Item) => Math.round(wrapDeg(deg(poseOf(l, it).yaw)));
