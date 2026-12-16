// Small vector + intersection helpers shared by server (hit detection) and
// client (predicted tracers). Plain objects {x,y,z}, no allocations in hot loops
// beyond what's obvious.

export const v3 = (x = 0, y = 0, z = 0) => ({ x, y, z });
export const add = (a, b) => v3(a.x + b.x, a.y + b.y, a.z + b.z);
export const sub = (a, b) => v3(a.x - b.x, a.y - b.y, a.z - b.z);
export const scale = (a, s) => v3(a.x * s, a.y * s, a.z * s);
export const dot = (a, b) => a.x * b.x + a.y * b.y + a.z * b.z;
export const len = (a) => Math.hypot(a.x, a.y, a.z);
export const norm = (a) => { const l = len(a) || 1; return v3(a.x / l, a.y / l, a.z / l); };

// View direction for yaw/pitch (yaw 0 looks down -Z, positive pitch looks up).
export function aimDir(yaw, pitch) {
  const cp = Math.cos(pitch);
  return v3(-Math.sin(yaw) * cp, Math.sin(pitch), -Math.cos(yaw) * cp);
}

// Ray (origin ro, unit dir rd) vs capsule segment pa-pb with radius r.
// Returns distance along the ray, or -1 for a miss.
export function rayCapsule(ro, rd, pa, pb, r) {
  const ba = sub(pb, pa), oa = sub(ro, pa);
  const baba = dot(ba, ba), bard = dot(ba, rd), baoa = dot(ba, oa);
  const rdoa = dot(rd, oa), oaoa = dot(oa, oa);
  const a = baba - bard * bard;
  if (a > 1e-8) {
    const b = baba * rdoa - baoa * bard;
    const c = baba * oaoa - baoa * baoa - r * r * baba;
    const h = b * b - a * c;
    if (h < 0) return -1;
    const t = (-b - Math.sqrt(h)) / a;
    const y = baoa + t * bard;
    if (y > 0 && y < baba) return t;
  }
  // caps
  let best = -1;
  for (const cen of [pa, pb]) {
    const oc = sub(ro, cen);
    const b2 = dot(rd, oc), c2 = dot(oc, oc) - r * r;
    const h2 = b2 * b2 - c2;
    if (h2 >= 0) {
      const t = -b2 - Math.sqrt(h2);
      if (t >= 0 && (best < 0 || t < best)) best = t;
    }
  }
  return best;
}

// Distance from point p to segment a-b.
export function distPointSegment(p, a, b) {
  const ab = sub(b, a);
  const t = Math.max(0, Math.min(1, dot(sub(p, a), ab) / (dot(ab, ab) || 1)));
  return len(sub(p, add(a, scale(ab, t))));
}

// Deterministic pseudo-random from an integer seed (mulberry32). Pellet spread
// uses the input sequence number so the client draws the same pellets the server fires.
export function rng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
