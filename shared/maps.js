// Map data: plain boxes so the server (Rapier colliders) and the client
// (three.js meshes + prediction colliders) build the exact same world.
//
// box: { p:[x,y,z] centre, s:[w,h,d] full size, c: colour, r?:[rx,ry,rz] euler radians,
//        solid?: default true, tag?: string (for gameplay later) }

const B = (x, y, z, w, h, d, c, extra = {}) => ({ p: [x, y, z], s: [w, h, d], c, ...extra });

function gym() {
  const boxes = [];
  const W = 34, D = 24, H = 7;
  // floor + walls
  boxes.push(B(0, -0.5, 0, W, 1, D, '#d9a55b', { tag: 'floor' }));
  boxes.push(B(0, H / 2, -D / 2 - 0.5, W + 2, H, 1, '#7fd1e0'));
  boxes.push(B(0, H / 2, D / 2 + 0.5, W + 2, H, 1, '#7fd1e0'));
  boxes.push(B(-W / 2 - 0.5, H / 2, 0, 1, H, D, '#f27ec2'));
  boxes.push(B(W / 2 + 0.5, H / 2, 0, 1, H, D, '#f27ec2'));
  // court lines (visual only, flat strips)
  boxes.push(B(0, 0.01, 0, 0.15, 0.02, D - 2, '#ffffff', { solid: false }));
  boxes.push(B(0, 0.01, 0, 6, 0.02, 0.15, '#ffffff', { solid: false }));
  // bleachers along the north wall: 4 steps
  for (let i = 0; i < 4; i++) {
    const h = 0.4 * (i + 1);
    boxes.push(B(-4, h / 2, -D / 2 + 4.5 - i * 1.1, 18, h, 1.1, i % 2 ? '#3a6fe0' : '#4b84ff'));
  }
  // ramp up to a balcony on the east side
  boxes.push(B(12.5, 1.6, 6, 4, 0.4, 8.5, '#9b59ff', { r: [-0.4, 0, 0] }));
  boxes.push(B(12.5, 3.0, -2.5, 8, 0.4, 9, '#7b39df'));                   // balcony
  boxes.push(B(12.5, 1.4, -2.5, 0.6, 2.8, 0.6, '#555577'));               // balcony leg
  // chunky centre platform with a gap under it
  boxes.push(B(-6, 1.6, 4, 5, 0.4, 5, '#ff6b35'));
  boxes.push(B(-8.3, 0.8, 1.7, 0.4, 1.6, 0.4, '#444'));
  boxes.push(B(-3.7, 0.8, 6.3, 0.4, 1.6, 0.4, '#444'));
  boxes.push(B(-8.3, 0.8, 6.3, 0.4, 1.6, 0.4, '#444'));
  boxes.push(B(-3.7, 0.8, 1.7, 0.4, 1.6, 0.4, '#444'));
  boxes.push(B(-2.5, 0.4, 2.5, 1.2, 0.8, 1.2, '#ffd23f'));                // step crate
  // dodgeball nets (thin, solid so you can hide behind them)
  boxes.push(B(4, 1.2, 8, 6, 2.4, 0.1, '#222222', { tag: 'net' }));
  boxes.push(B(4, 1.2, -5, 0.1, 2.4, 5, '#222222', { tag: 'net' }));
  // trash bins (future dunk targets)
  boxes.push(B(-15.5, 0.6, 10.5, 1.2, 1.2, 1.2, '#3f9b3f', { tag: 'bin' }));
  boxes.push(B(15.5, 0.6, 10.5, 1.2, 1.2, 1.2, '#3f9b3f', { tag: 'bin' }));
  // some crates to bonk around
  boxes.push(B(8, 0.5, 2, 1, 1, 1, '#c9772e'));
  boxes.push(B(8.6, 0.5, 3.1, 1, 1, 1, '#c9772e'));
  boxes.push(B(8.3, 1.5, 2.5, 1, 1, 1, '#c9772e', { r: [0, 0.4, 0] }));
  return {
    id: 'gym',
    name: 'Sweaty Gym',
    sky: '#9fe3ff',
    fog: ['#9fe3ff', 30, 80],
    boxes,
    spawns: [
      [-14, 1, -6, Math.PI / 2], [14, 1, 8, -Math.PI / 2], [0, 1, 9, Math.PI], [0, 1, -3, 0],
      [-12, 1, 9, Math.PI * 0.75], [12, 4, -5, -Math.PI / 2], [-6, 3, 4, 0], [10, 1, -9, -Math.PI * 0.25],
    ],
  };
}

export const MAPS = { gym: gym() };
export const DEFAULT_MAP = 'gym';

export function eulerToQuat([x, y, z]) {
  // XYZ order, matches THREE.Euler default
  const c1 = Math.cos(x / 2), c2 = Math.cos(y / 2), c3 = Math.cos(z / 2);
  const s1 = Math.sin(x / 2), s2 = Math.sin(y / 2), s3 = Math.sin(z / 2);
  return {
    x: s1 * c2 * c3 + c1 * s2 * s3,
    y: c1 * s2 * c3 - s1 * c2 * s3,
    z: c1 * c2 * s3 + s1 * s2 * c3,
    w: c1 * c2 * c3 - s1 * s2 * s3,
  };
}
