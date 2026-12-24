import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { DRACOLoader } from 'three/addons/loaders/DRACOLoader.js';
import { KTX2Loader } from 'three/addons/loaders/KTX2Loader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { clone } from 'three/addons/utils/SkeletonUtils.js';
import { rad } from './geometry';
import { modelSize } from './catalog';
import { uid, type Params } from './types';

export interface ModelRecord { id: string; name: string; entry: string; files: { path: string; data: Blob }[] }
export interface Loaded { record: ModelRecord; scene: THREE.Object3D; box: THREE.Box3 }

export const loaded = new Map<string, Loaded>();

/* ---------- storage ---------- */

let dbp: Promise<IDBDatabase> | undefined;
const db = () => (dbp ??= new Promise((ok, no) => {
  const r = indexedDB.open('desk-planner', 1);
  r.onupgradeneeded = () => r.result.createObjectStore('models', { keyPath: 'id' });
  r.onsuccess = () => ok(r.result);
  r.onerror = () => no(r.error);
}));
async function tx<T>(mode: IDBTransactionMode, run: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const t = (await db()).transaction('models', mode);
  const req = run(t.objectStore('models'));
  return new Promise((ok, no) => {
    t.oncomplete = () => ok(req.result);
    t.onerror = t.onabort = () => no(t.error);
  });
}

/* ---------- loading ---------- */

let draco: DRACOLoader, ktx2: KTX2Loader;
export function setupLoaders(renderer: THREE.WebGLRenderer) {
  draco = new DRACOLoader();
  ktx2 = new KTX2Loader().detectSupport(renderer);
}

const norm = (p: string) => decodeURIComponent(p).replace(/^\.?\//, '');
const dirOf = (p: string) => p.slice(0, p.lastIndexOf('/') + 1);

async function parse(rec: ModelRecord): Promise<Loaded> {
  const urls = new Map<string, string>(), missing = new Set<string>();
  for (const f of rec.files) urls.set(f.path, URL.createObjectURL(f.data));
  const root = dirOf(rec.entry), BASE = 'model:///';
  const manager = new THREE.LoadingManager();
  manager.setURLModifier((u) => {
    if (/^(blob|data):/.test(u)) return u;
    // Only files the user supplied are used; a model never triggers a network request.
    const rel = norm(u.startsWith(BASE) ? u.slice(BASE.length) : u), name = rel.split('/').pop()!;
    const found = urls.get(root + rel) ?? urls.get(rel) ?? [...urls].find(([p]) => p.split('/').pop() === name)?.[1];
    if (found) return found;
    missing.add(name);
    return 'data:,';
  });
  const loader = new GLTFLoader(manager).setDRACOLoader(draco).setKTX2Loader(ktx2).setMeshoptDecoder(MeshoptDecoder);
  try {
    const data = await rec.files.find((f) => f.path === rec.entry)!.data.arrayBuffer();
    const gltf = await loader.parseAsync(data, BASE).catch((e) => {
      throw new Error(missing.size ? `It also needs ${[...missing].join(', ')}. Drop all its files together.` : String(e?.message ?? e));
    });
    if (missing.size) throw new Error(`It also needs ${[...missing].join(', ')}. Drop all its files together.`);
    const scene = gltf.scene;
    scene.updateMatrixWorld(true);
    scene.traverse((o) => { if (o instanceof THREE.Light || o instanceof THREE.Camera) o.visible = false; });
    const box = new THREE.Box3().setFromObject(scene, true);
    if (box.isEmpty()) throw new Error('There is no visible geometry in it.');
    const out = { record: rec, scene, box };
    loaded.set(rec.id, out);
    return out;
  } finally {
    urls.forEach((u) => URL.revokeObjectURL(u));
  }
}

/** Returns models that could not be read, by name. */
export async function restore(): Promise<string[]> {
  const failed: string[] = [];
  for (const r of await tx<ModelRecord[]>('readonly', (s) => s.getAll())) {
    await parse(r).catch(() => failed.push(r.name));
  }
  return failed;
}

export async function addRecord(rec: ModelRecord): Promise<{ model: Loaded; stored: boolean }> {
  const model = await parse(rec);
  const stored = await tx('readwrite', (s) => s.put(rec)).then(() => true, () => false);
  return { model, stored };
}

export async function forget(id: string) {
  loaded.delete(id);
  await tx('readwrite', (s) => s.delete(id));
}

/** Group dropped files into models: each .glb alone, each .gltf with everything beside it. */
export function toRecords(files: { path: string; data: Blob }[]): ModelRecord[] {
  const rest = files.filter((f) => !/\.(glb|gltf)$/i.test(f.path));
  return files.filter((f) => /\.(glb|gltf)$/i.test(f.path)).map((f) => ({
    id: uid(), entry: f.path, name: f.path.split('/').pop()!.replace(/\.\w+$/, '').replace(/[_-]+/g, ' ').trim() || 'Model',
    files: /\.glb$/i.test(f.path) ? [f] : [f, ...rest],
  }));
}

/** First guess at units, since many scanners export centimetres or millimetres. */
export function guessParams(m: Loaded): { params: Params; note: string } {
  const s = m.box.getSize(new THREE.Vector3()), max = Math.max(s.x, s.y, s.z);
  const [scale, note] = max > 100 ? [0.001, 'It looked like millimetres, so it was scaled down.'] : max > 8 ? [0.01, 'It looked like centimetres, so it was scaled down.'] : [1, ''];
  return { params: { nw: s.x, nh: s.y, nd: s.z, scale, up: '0', holds: false, surf: Math.round(s.y * scale * 1000) / 10 }, note };
}

/** A copy of the model, centred on its footprint with its base at zero. */
export function instance(id: string, p: Params): THREE.Group | null {
  const m = loaded.get(id);
  if (!m) return null;
  const g = new THREE.Group(), turn = new THREE.Group(), copy = clone(m.scene);
  const c = m.box.getCenter(new THREE.Vector3());
  copy.position.sub(c);
  turn.add(copy);
  turn.rotation.x = rad(Number(p.up));
  turn.scale.setScalar(Number(p.scale));
  turn.position.y = modelSize(p).h / 2;
  g.add(turn);
  copy.traverse((o) => { if (o instanceof THREE.Mesh) o.castShadow = o.receiveShadow = true; });
  return g;
}
