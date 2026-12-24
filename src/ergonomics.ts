import { body, idealSeat, panelSize, type Screen } from './catalog';
import { bounds, clamp, deg, overlaps, rotate, toLocal, toWorld, wrapDeg, type Box, type Pose } from './geometry';
import { attach, boxesOf, byId, chairFor, clashes, deskTravel, paramsOf, poseOf, roomBounds, shapeOf } from './plan';
import type { Item, Layout } from './types';

export type Status = 'ok' | 'warn' | 'bad';
export interface Check {
  id: string;
  status: Status;
  title: string;
  value: string;
  detail: string;
  items?: string[];
  fix?: { label: string; apply(l: Layout): void };
}

const cm = (m: number) => `${Math.round(m * 100)} cm`;
const half = (v: number) => Math.round(v * 2) / 2;
const grade = (v: number, ok: number, warn: number): Status => (v <= ok ? 'ok' : v <= warn ? 'warn' : 'bad');
/** Allows for a keyboard between the desk top and the hands. */
const KEYS = 0.025;

export const personOf = (l: Layout) => l.items.find((i) => i.kind === 'person');
export const isDesk = (i: Item) => i.kind === 'desk' || (i.kind === 'model' && !!i.params.holds && !i.parent);

export function eyeOf(l: Layout, p: Item) {
  const pose = poseOf(l, p), b = body(paramsOf(l, p));
  return { ...toWorld(pose, 0, b.eye, b.eyeZ), yaw: pose.yaw };
}

/** The desk a person is at: nearest edge within reach. */
export function deskFor(l: Layout, p: Item): Item | undefined {
  let best: Item | undefined, d = 0.9;
  for (const i of l.items) {
    if (!isDesk(i)) continue;
    const s = shapeOf(l, i).surfaces[0], [x, z] = toLocal(poseOf(l, i), p.x, p.z);
    const r = Math.hypot(Math.max(0, Math.abs(x) - s.w / 2), Math.max(0, Math.abs(z) - s.d / 2));
    if (r < d) { d = r; best = i; }
  }
  return best;
}

export interface Sight { item: Item; x: number; y: number; z: number; top: number; distance: number; offAxis: number; gaze: number }

/** Measures one screen from the eye: distance, angle to its surface, and how far the head turns. */
export function sight(item: Item, pose: Pose, s: Screen, eye: Pose): Sight {
  const c = toWorld(pose, s.x, s.y, s.z), yaw = pose.yaw + s.yaw;
  const dx = eye.x - c.x, dz = eye.z - c.z, flat = Math.hypot(dx, dz);
  return {
    item, ...c,
    top: c.y + (s.h / 2) * Math.cos(s.tilt),
    distance: Math.hypot(flat, eye.y - c.y),
    offAxis: Math.abs(wrapDeg(deg(Math.atan2(dx, dz) - yaw))),
    gaze: Math.abs(wrapDeg(deg(Math.atan2(-dx, -dz) - eye.yaw))),
  };
}

export function sights(l: Layout): Sight[] {
  const p = personOf(l);
  if (!p) return [];
  const eye = eyeOf(l, p);
  return l.items.flatMap((i) => {
    const pose = poseOf(l, i);
    return shapeOf(l, i).screens.map((s) => sight(i, pose, s, eye));
  }).filter((s) => s.distance < 3 && s.gaze < 110 && s.offAxis < 88);
}

const worst = (list: Sight[], k: 'offAxis' | 'gaze') => Math.max(...list.map((s) => s[k]));

/** Side angle that points the outer screens at the eye most squarely. */
export function bestAngle(l: Layout, id: string): number {
  const c = structuredClone(l), it = byId(c, id)!, eye = eyeOf(c, personOf(c)!), pose = poseOf(c, it);
  let best = 0, score = Infinity;
  for (let a = 0; a <= 75; a++) {
    it.params.angle = a;
    const v = worst(shapeOf(c, it).screens.map((s) => sight(it, pose, s, eye)), 'offAxis');
    if (v < score - 1e-6) { score = v; best = a; }
  }
  return best;
}

export function setPosture(l: Layout, posture: 'sit' | 'stand') {
  const p = personOf(l);
  if (!p) return;
  p.params.posture = posture;
  const d = deskFor(l, p);
  if (d?.kind === 'desk' && d.params.standing) setDesk(l, d.id);
}

function setDesk(l: Layout, id: string) {
  const d = byId(l, id)!, target = (body(paramsOf(l, personOf(l)!)).elbow - KEYS) * 100;
  d.params.height = d.params.standing ? clamp(half(target), Number(d.params.min), Number(d.params.max)) : half(target);
}

/** Free distance behind a person before a wall or furniture. */
export function spaceBehind(l: Layout, p: Item) {
  const pose = poseOf(l, p), H = body(p.params).H, r = roomBounds(l);
  const others = l.items.filter((i) => i.kind !== 'person' && i.kind !== 'chair' && i.kind !== 'door').flatMap((i) => boxesOf(l, i));
  for (let s = 0; s <= 1.5; s += 0.02) {
    const b: Box = { ...toWorld(pose, 0, 0.75, -0.1 - s), w: 0.24 * H, h: 1.3, d: 0.02, yaw: pose.yaw };
    const o = bounds([b]);
    if (o.x0 < r.x0 || o.x1 > r.x1 || o.z0 < r.z0 || o.z1 > r.z1 || others.some((q) => overlaps(b, q))) return s;
  }
  return 1.5;
}

export function check(l: Layout): Check[] {
  const out: Check[] = [];
  const hits = clashes(l);
  out.push(hits.length
    ? {
      id: 'clash', status: 'bad', title: 'Things overlap', value: `${hits.length}`,
      detail: hits.slice(0, 4).map((c) => (c.b ? `${c.a.name} and ${c.b.name}` : `${c.a.name} goes through a wall or the ceiling`)).join('. ') + '.',
      items: hits.flatMap((c) => (c.b ? [c.a.id, c.b.id] : [c.a.id])),
    }
    : { id: 'clash', status: 'ok', title: 'Nothing overlaps', value: '', detail: 'Every item has its own space.' });

  const p = personOf(l);
  const b = p && body(paramsOf(l, p));

  for (const d of l.items.filter((i) => i.kind === 'desk' && i.params.standing)) {
    const t = deskTravel(l, d.id), max = Number(d.params.max);
    const H = p ? body(p.params).H : 0;
    const need = p ? half((body({ ...p.params, posture: 'stand' }).elbow - KEYS) * 100) : max;
    if (!t) {
      out.push({ id: `travel-${d.id}`, status: 'bad', title: 'Desk travel', value: 'Blocked', items: [d.id], detail: 'Something is in the way at every height.' });
      continue;
    }
    const reach = t.high >= need;
    const why = [t.above && `Above ${t.high} cm, ${t.above}.`, t.below && `Below ${t.low} cm, ${t.below}.`].filter(Boolean).join(' ');
    out.push({
      id: `travel-${d.id}`, status: !reach ? 'bad' : t.above || t.below ? 'warn' : 'ok',
      title: 'Desk travel', value: `${t.low}–${t.high} cm`, items: [d.id],
      detail: (why || 'The desk clears everything over its full range.')
        + (H && !reach ? ` You need about ${need} cm to stand.` : ''),
    });
  }

  if (!p || !b) return out;

  const d = deskFor(l, p);
  if (!d) {
    out.push({ id: 'desk', status: 'warn', title: 'No desk in reach', value: '', detail: 'Move yourself up to a desk to check its height.', items: [p.id] });
  } else {
    const s = shapeOf(l, d).surfaces[0], top = poseOf(l, d).y + s.y, diff = top + KEYS - b.elbow;
    out.push({
      id: 'desk', status: grade(Math.abs(diff), 0.03, 0.06), title: 'Desk height', value: cm(top), items: [d.id],
      detail: Math.abs(diff) <= 0.03 ? 'Your forearms rest level at the keyboard.'
        : `${cm(Math.abs(diff))} too ${diff > 0 ? 'high' : 'low'} for your elbows. Aim for ${cm(b.elbow - KEYS)}.`,
      fix: d.kind === 'desk' && Math.abs(diff) > 0.03 ? { label: 'Set desk height', apply: (x) => setDesk(x, d.id) } : undefined,
    });
    if (b.sit) {
      const room = top - (d.kind === 'desk' ? 0.025 : 0.03) - b.thigh;
      out.push({
        id: 'thigh', status: room >= 0.03 ? 'ok' : room >= 0 ? 'warn' : 'bad', title: 'Leg room under desk', value: cm(room), items: [d.id],
        detail: room >= 0.03 ? 'Your thighs clear the desk top.' : room >= 0 ? 'Your thighs only just fit. Aim for 3 cm or more.' : 'Your thighs press against the desk. Raise it or lower the chair.',
      });
    }
  }

  if (b.sit) {
    const c = chairFor(l, p), want = idealSeat(b.H);
    if (!c) out.push({ id: 'seat', status: 'warn', title: 'No chair under you', value: '', detail: 'Put a chair where you sit. Until then an ideal seat height is assumed.', items: [p.id] });
    else {
      const diff = b.seat - want;
      out.push({
        id: 'seat', status: grade(Math.abs(diff), 0.03, 0.06), title: 'Seat height', value: cm(b.seat), items: [c.id],
        detail: Math.abs(diff) <= 0.03 ? 'Your feet rest flat on the floor.' : `${cm(Math.abs(diff))} too ${diff > 0 ? 'high' : 'low'}. Aim for ${cm(want)}.`,
        fix: Math.abs(diff) > 0.03 ? { label: 'Set seat height', apply: (x) => { byId(x, c.id)!.params.seat = half(want * 100); } } : undefined,
      });
    }
  }

  const eye = eyeOf(l, p), all = sights(l);
  for (const it of new Set(all.map((s) => s.item))) {
    const mine = all.filter((s) => s.item === it);
    const main = mine.reduce((m, s) => (s.gaze < m.gaze ? s : m)), name = it.name, ids = [it.id];
    const above = main.top - eye.y;
    const low = -above;
    out.push({
      id: `top-${it.id}`, items: ids, title: `${name}: height`, value: `${above > 0 ? '+' : '−'}${cm(Math.abs(above))}`,
      status: above > 0.06 || low > 0.22 ? 'bad' : above > 0.02 || low > 0.12 ? 'warn' : 'ok',
      detail: above > 0.02 ? `The top edge is ${cm(above)} above your eyes. Lower it to avoid tipping your head back.`
        : low > 0.12 ? `The top edge is ${cm(low)} below your eyes. Raise it to avoid bending your neck.`
          : 'The top edge sits at or just below eye level.',
      fix: above > 0.02 || low > 0.12 ? {
        label: above > 0 ? 'Lower screen' : 'Raise screen',
        apply(x) {
          const i = byId(x, it.id)!, by = -0.04 - above;
          if (i.kind === 'monitor') i.params.raise = clamp(half(Number(i.params.raise) + by * 100), 2, 60);
          else i.lift = Math.max(0, i.lift + by);
        },
      } : undefined,
    });
    const dist = main.distance;
    out.push({
      id: `dist-${it.id}`, items: ids, title: `${name}: distance`, value: cm(dist),
      status: dist >= 0.5 && dist <= 1 ? 'ok' : dist >= 0.4 && dist <= 1.2 ? 'warn' : 'bad',
      detail: dist < 0.5 ? 'Too close. Move it back to at least 50 cm.' : dist > 1 ? 'Far away. Within 100 cm is easier to read.' : 'Within the usual 50 to 100 cm.',
    });
    const off = worst(mine, 'offAxis'), multi = it.kind === 'monitor' && it.params.count !== '1';
    const best = multi ? bestAngle(l, it.id) : 0;
    const canAngle = multi && best !== Number(it.params.angle);
    out.push({
      id: `axis-${it.id}`, items: ids, title: `${name}: facing you`, value: `${Math.round(off)}° off`, status: grade(off, 15, 30),
      detail: off <= 15 ? 'You look at every screen almost square on.'
        : multi ? `The worst screen is turned ${Math.round(off)}° away from your eyes.${canAngle ? ` A side angle of ${best}° suits this distance.` : ' Sit nearer the middle.'}`
          : 'Turn it to face you for even colour and focus.',
      fix: off <= 15 ? undefined : multi
        ? canAngle ? { label: `Set side angle to ${best}°`, apply: (x) => { byId(x, it.id)!.params.angle = best; } } : undefined
        : {
          label: 'Turn to face you',
          apply(x) {
            const i = byId(x, it.id)!, q = poseOf(x, i);
            attach(x, i, q.x, q.z, deg(Math.atan2(eye.x - q.x, eye.z - q.z)), byId(x, i.parent) ?? null, i.surface);
          },
        },
    });
    const turn = worst(mine, 'gaze');
    out.push({
      id: `gaze-${it.id}`, items: ids, title: `${name}: head turn`, value: `${Math.round(turn)}°`, status: grade(turn, 45, 65),
      detail: turn <= 45 ? 'The furthest screen is an easy glance away.'
        : `The furthest screen is ${Math.round(turn)}° to the side. Keep what you use most in the middle.`,
    });
  }

  const back = spaceBehind(l, p);
  out.push({
    id: 'behind', status: back >= 0.75 ? 'ok' : back >= 0.5 ? 'warn' : 'bad', title: 'Space behind you', value: back >= 1.5 ? '150+ cm' : cm(back), items: [p.id],
    detail: back >= 0.75 ? 'Enough room to push back and get up.' : 'Tight for pushing the chair back. Aim for 75 cm.',
  });
  return out;
}

/** Total width of a monitor set, for the inspector. */
export function spanOf(l: Layout, it: Item) {
  if (it.kind !== 'monitor') return 0;
  const { w } = panelSize(it.params), xs = shapeOf(l, it).screens.flatMap((s) => [-1, 1].map((k) => s.x + rotate((k * w) / 2, 0, s.yaw)[0]));
  return Math.max(...xs) - Math.min(...xs);
}
