/** Centre-based box, rotated about the vertical axis. Metres and radians. */
export interface Box { x: number; y: number; z: number; w: number; h: number; d: number; yaw: number }
/** Position of an item's base. */
export interface Pose { x: number; y: number; z: number; yaw: number }

export const rad = (deg: number) => (deg * Math.PI) / 180;
export const deg = (r: number) => (r * 180) / Math.PI;
export const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
export const wrapDeg = (d: number) => ((((d + 180) % 360) + 360) % 360) - 180;

/** Same convention as Object3D.rotation.y. */
export function rotate(x: number, z: number, yaw: number): [number, number] {
  const c = Math.cos(yaw), s = Math.sin(yaw);
  return [x * c + z * s, -x * s + z * c];
}

export function toWorld(p: Pose, x: number, y: number, z: number) {
  const [rx, rz] = rotate(x, z, p.yaw);
  return { x: p.x + rx, y: p.y + y, z: p.z + rz };
}

export function toLocal(p: Pose, x: number, z: number): [number, number] {
  return rotate(x - p.x, z - p.z, -p.yaw);
}

export function placeBox(p: Pose, b: Box): Box {
  return { ...b, ...toWorld(p, b.x, b.y, b.z), yaw: b.yaw + p.yaw };
}

export function corners(b: Box): [number, number][] {
  return [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([i, j]) => {
    const [x, z] = rotate((i * b.w) / 2, (j * b.d) / 2, b.yaw);
    return [b.x + x, b.z + z];
  });
}

export interface Bounds { x0: number; x1: number; y0: number; y1: number; z0: number; z1: number }

export function bounds(boxes: Box[]): Bounds {
  const r = { x0: Infinity, x1: -Infinity, y0: Infinity, y1: -Infinity, z0: Infinity, z1: -Infinity };
  for (const b of boxes) {
    r.y0 = Math.min(r.y0, b.y - b.h / 2);
    r.y1 = Math.max(r.y1, b.y + b.h / 2);
    for (const [x, z] of corners(b)) {
      r.x0 = Math.min(r.x0, x); r.x1 = Math.max(r.x1, x);
      r.z0 = Math.min(r.z0, z); r.z1 = Math.max(r.z1, z);
    }
  }
  return r;
}

/** Separating-axis test. Overlaps smaller than `tol` count as touching. */
export function overlaps(a: Box, b: Box, tol = 0.005): boolean {
  if (Math.abs(a.y - b.y) > (a.h + b.h) / 2 - tol) return false;
  const dx = b.x - a.x, dz = b.z - a.z;
  const axes = [a, b].flatMap(({ yaw }) => {
    const c = Math.cos(yaw), s = Math.sin(yaw);
    return [[c, -s], [s, c]];
  });
  const reach = (o: Box, [nx, nz]: number[]) => {
    const c = Math.cos(o.yaw), s = Math.sin(o.yaw);
    return (o.w / 2) * Math.abs(c * nx - s * nz) + (o.d / 2) * Math.abs(s * nx + c * nz);
  };
  return axes.every((n) => Math.abs(dx * n[0] + dz * n[1]) <= reach(a, n) + reach(b, n) - tol);
}
