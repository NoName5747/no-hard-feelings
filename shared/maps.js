// Map data: plain boxes so the server (Rapier colliders) and the client
// (three.js meshes + prediction colliders) build the exact same world.
//
// box: { p:[x,y,z] centre, s:[w,h,d] full size, c: colour, r?:[rx,ry,rz] euler radians,
//        solid?: default true, tag?: string, shape?: 'cyl' (diameter = s[0], height = s[1]) }
// tags: 'floor', 'net', 'bin', 'water' (non-solid swimmable volume), 'bounce' (pad, v = launch speed)
// map.pedestals: [{ p:[x, topY, z], w: weaponId, respawn: seconds }]
// map.medkits:   [{ p:[x, floorY, z] }]  walk over one to heal 50
// map.bins:      dunk targets, see dunker()

const B = (x, y, z, w, h, d, c, extra = {}) => ({ p: [x, y, z], s: [w, h, d], c, ...extra });

// Something to dunk bodies into: a hollow box (4 walls + a floor), open at the top.
// kind: 'bin' | 'dumpster' | 'toilet'. tank: which side the toilet tank goes ('n','s','e','w').
// Adds the boxes and returns { kind, p:[x, floorY, z], hw, hd, top } (interior half-sizes).
const BINS = {
  bin: { w: 1.3, h: 1.2, d: 1.3, t: 0.1, c: '#3f9b3f', rim: '#2b6e2b' },
  dumpster: { w: 2.8, h: 1.5, d: 1.7, t: 0.12, c: '#2f7a5f', rim: '#1d4f3d' },
  toilet: { w: 1.4, h: 0.85, d: 1.6, t: 0.1, c: '#e4edf5', rim: '#9fb4c8' },
};
function dunker(boxes, kind, x, y, z, tank = 'n') {
  const k = BINS[kind];
  const { w, h, d, t } = k;
  const tag = { tag: 'bin' };
  boxes.push(B(x, y + 0.075, z, w, 0.15, d, k.rim, tag));                         // floor
  boxes.push(B(x - w / 2 + t / 2, y + h / 2, z, t, h, d, k.c, tag));                // west wall
  boxes.push(B(x + w / 2 - t / 2, y + h / 2, z, t, h, d, k.c, tag));                // east wall
  boxes.push(B(x, y + h / 2, z - d / 2 + t / 2, w - 2 * t, h, t, k.c, tag));        // north wall
  boxes.push(B(x, y + h / 2, z + d / 2 - t / 2, w - 2 * t, h, t, k.c, tag));        // south wall
  if (kind === 'bin') boxes.push(B(x, y + h + 0.04, z, w + 0.1, 0.08, d + 0.1, k.rim, { solid: false }));
  if (kind === 'dumpster') boxes.push(B(x, y + h + 0.3, z - d / 2 - 0.05, w, 0.7, 0.1, k.rim, { r: [-0.5, 0, 0] }));  // lid, flipped open
  if (kind === 'toilet') {
    // a big tank behind the bowl and a lid flipped up: comically large toilet
    const o = { n: [0, -1], s: [0, 1], e: [1, 0], w: [-1, 0] }[tank];
    const along = o[0] !== 0;
    const tw = along ? 0.45 : w, td = along ? d : 0.45;
    const tx = x + o[0] * (w / 2 + 0.225), tz = z + o[1] * (d / 2 + 0.225);
    boxes.push(B(tx, y + 0.8, tz, tw, 1.6, td, '#ffffff'));
    boxes.push(B(tx, y + 1.65, tz, tw + 0.1, 0.1, td + 0.1, '#dcdcdc'));
    boxes.push(B(x + o[0] * (w / 2 - 0.02), y + h + 0.7, z + o[1] * (d / 2 - 0.02), along ? 0.08 : w, 1.4, along ? d : 0.08, '#e8e8e8'));  // lid up
    boxes.push(B(x, y + 0.5, z, w - 2 * t, 0.04, d - 2 * t, '#2f8fe8', { solid: false }));  // water. You'll be in it soon
    boxes.push(B(x, y + 0.01, z, w + 0.9, 0.02, d + 0.9, '#9fd4ff', { solid: false }));  // suspicious puddle
  }
  return { kind, p: [x, y, z], hw: w / 2 - t, hd: d / 2 - t, top: y + h };
}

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
  boxes.push(B(12.5, 1.6, 6, 4, 0.4, 8.5, '#9b59ff', { r: [0.4, 0, 0] }));  // high end meets the balcony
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
  // dunk targets: trash bins and a giant toilet by the bleachers
  const bins = [
    dunker(boxes, 'bin', -15.5, 0, 10.5),
    dunker(boxes, 'bin', 15.5, 0, 10.5),
    dunker(boxes, 'toilet', -15.4, 0, -9.5, 'w'),
  ];
  // some crates to bonk around
  boxes.push(B(8, 0.5, 2, 1, 1, 1, '#c9772e'));
  boxes.push(B(8.6, 0.5, 3.1, 1, 1, 1, '#c9772e'));
  boxes.push(B(8.3, 1.5, 2.5, 1, 1, 1, '#c9772e', { r: [0, 0.4, 0] }));
  return {
    id: 'gym',
    name: 'Sweaty Gym',
    lava: [-0.5, 0.9],
    sky: '#9fe3ff',
    fog: ['#9fe3ff', 30, 80],
    boxes,
    spawns: [
      [-14, 1, -6, Math.PI / 2], [14, 1, 8, -Math.PI / 2], [0, 1, 9, Math.PI], [0, 1, -3, 0],
      [-12, 1, 9, Math.PI * 0.75], [12, 4, -5, -Math.PI / 2], [-6, 3, 4, 0], [10, 1, -9, -Math.PI * 0.25],
    ],
    pedestals: [
      { p: [12.5, 3.2, -5.5], w: 'sniper', respawn: 45 },
      { p: [-6, 1.8, 4], w: 'yeet', respawn: 25 },
      { p: [-12, 0, -4], w: 'banana', respawn: 20 },
      { p: [14, 0, -10], w: 'blower', respawn: 20 },
      { p: [-12, 0, 8], w: 'bucket', respawn: 20 },
    ],
    medkits: [{ p: [-15, 0, 0] }, { p: [0, 0, 10.5] }],
    crates: [{ p: [6, 0, -9] }],
    bins,
  };
}

// A big suburban backyard: sniper perches (attic roof, treehouse), a pool,
// bounce pads, hedges to hide behind and an open cliff edge to the east.
function backyard() {
  const boxes = [];
  const grass = '#6cc24a', fence = '#e8d2a8', wall = '#f4e3c3', roof = '#c0504d';
  // ground (top y = 0) with a hole for the pool at x 18..30, z 10..24
  boxes.push(B(-16, -1.5, 0, 68, 3, 80, grass, { tag: 'floor' }));
  boxes.push(B(40, -1.5, 0, 20, 3, 80, grass, { tag: 'floor' }));
  boxes.push(B(24, -1.5, -15, 12, 3, 50, grass, { tag: 'floor' }));
  boxes.push(B(24, -1.5, 32, 12, 3, 16, grass, { tag: 'floor' }));
  // cliff face colour on the open east edge (visual strip)
  boxes.push(B(49.9, -6, 0, 0.2, 9, 80, '#8a6a4a', { solid: false }));
  // pool: bottom, water, steps out on the east end, tiles around the rim
  boxes.push(B(24, -2.75, 17, 12, 0.5, 14, '#bfe9ff'));
  boxes.push(B(24, -1.35, 17, 12, 2.3, 14, '#3fa9ff', { solid: false, tag: 'water' }));
  for (let i = 1; i <= 5; i++) {
    const top = -2.5 + 0.45 * i;
    boxes.push(B((24 + i + 30) / 2, (top - 2.5) / 2, 17, 6 - i, top + 2.5, 3, '#d8f3ff'));
  }
  boxes.push(B(24, 0.01, 9.4, 13.2, 0.02, 1.2, '#e9e4d8', { solid: false }));
  boxes.push(B(24, 0.01, 24.6, 13.2, 0.02, 1.2, '#e9e4d8', { solid: false }));
  boxes.push(B(17.4, 0.01, 17, 1.2, 0.02, 14, '#e9e4d8', { solid: false }));
  boxes.push(B(30.6, 0.01, 17, 1.2, 0.02, 14, '#e9e4d8', { solid: false }));
  // fences on three sides (east is a cliff. Don't go east.)
  boxes.push(B(0, 1.25, -40.15, 100, 2.5, 0.3, fence));
  boxes.push(B(0, 1.25, 40.15, 100, 2.5, 0.3, fence));
  boxes.push(B(-50.15, 1.25, 0, 0.3, 2.5, 80, fence));

  // ---- the house: x -12..4, z -6..6, flat roof terrace at y 4.4 ----
  boxes.push(B(-4, 2, -6, 16, 4, 0.4, wall));                      // north
  boxes.push(B(-8.5, 2, 6, 7, 4, 0.4, wall));                      // south, door gap x -5..-3
  boxes.push(B(0.5, 2, 6, 7, 4, 0.4, wall));
  boxes.push(B(-4, 3.5, 6, 2, 1, 0.4, wall));                      // lintel
  boxes.push(B(-12, 2, -3.5, 0.4, 4, 5, wall));                    // west, door gap z -1..1
  boxes.push(B(-12, 2, 3.5, 0.4, 4, 5, wall));
  boxes.push(B(-12, 3.5, 0, 0.4, 1, 2, wall));
  boxes.push(B(4, 2, 0, 0.4, 4, 12, wall));                        // east
  boxes.push(B(-3.8, 4.2, 0, 16.4, 0.4, 12.4, '#b8a58a'));          // roof slab / terrace floor
  boxes.push(B(-4, 0.01, 0, 15.4, 0.02, 11.4, '#a87b55', { solid: false }));  // wooden floor
  // inside: couch, coffee table, fridge
  boxes.push(B(-8, 0.4, -4.6, 4, 0.8, 1.2, '#e05a8a'));
  boxes.push(B(-8, 1.0, -5.4, 4, 0.8, 0.4, '#e05a8a'));
  boxes.push(B(-8, 0.25, -2.5, 2, 0.5, 1, '#7a4a22'));
  boxes.push(B(2.8, 1.1, 4.8, 1.4, 2.2, 1, '#f2f2f2'));
  // terrace parapets (gap on the east side where the ramp lands)
  boxes.push(B(-3.8, 4.9, -6.05, 16.4, 1, 0.3, wall));
  boxes.push(B(-3.8, 4.9, 6.05, 16.4, 1, 0.3, wall));
  boxes.push(B(-11.85, 4.9, 0, 0.3, 1, 12.4, wall));
  boxes.push(B(4.25, 4.9, 1.5, 0.3, 1, 9.4, wall));
  // outside ramp along the east wall: z 9 (ground) up to z -3 (terrace height), then a landing
  boxes.push(B(5.9, 2.04, 3, 3, 0.3, 12.78, '#9b59ff', { r: [Math.atan2(4.4, 12), 0, 0] }));
  boxes.push(B(5.9, 4.2, -4.6, 3, 0.4, 3.2, '#7b39df'));
  // attic on the terrace: crates to climb, sniper nest on top
  boxes.push(B(-8, 5.9, -2, 4, 3, 4, roof));
  boxes.push(B(-4.6, 4.9, -1, 1, 1, 1, '#c9772e'));
  boxes.push(B(-5.5, 5.4, -1, 1, 2, 1, '#c9772e'));

  // ---- treehouse in the north-west corner ----
  boxes.push(B(-36, 3.5, -26, 1.6, 7, 1.6, '#7a4a22', { shape: 'cyl' }));
  boxes.push(B(-36, 6.8, -26, 6, 0.4, 6, '#a0703a'));
  boxes.push(B(-36, 10.6, -26, 8, 2.6, 8, '#3f9b3f', { solid: false, shape: 'cyl' }));
  boxes.push(B(-38.9, 7.4, -26, 0.2, 0.8, 6, '#a0703a'));           // a railing on the back only
  // ---- shed in the north-east ----
  boxes.push(B(38, 1.5, -26, 8, 3, 6, '#8a5a3a'));
  boxes.push(B(38, 3.15, -26, 8.6, 0.3, 6.6, roof));
  boxes.push(B(33.5, 0.5, -23.5, 1, 1, 1, '#c9772e'));
  boxes.push(B(33.5, 1, -24.6, 1, 2, 1, '#c9772e'));

  // bounce pads: stand on them, go up
  const pad = (x, z, v) => boxes.push(B(x, 0.15, z, 2.2, 0.3, 2.2, '#ff3bf0', { tag: 'bounce', v }));
  pad(-31.8, -26, 19);   // next to the treehouse
  pad(10, -16, 17);
  pad(-22, 18, 15);
  pad(40, 8, 15);

  // hedges (cover from snipers)
  const hedge = '#2f7d32';
  boxes.push(B(-20, 0.8, -10, 10, 1.6, 1.2, hedge));
  boxes.push(B(-28, 0.8, 8, 1.2, 1.6, 10, hedge));
  boxes.push(B(10, 0.8, 18, 1.2, 1.6, 8, hedge));
  boxes.push(B(14, 0.8, -28, 10, 1.6, 1.2, hedge));
  boxes.push(B(-40, 0.8, 22, 8, 1.6, 1.2, hedge));
  boxes.push(B(36, 0.8, -6, 1.2, 1.6, 9, hedge));
  boxes.push(B(-8, 0.8, 26, 9, 1.6, 1.2, hedge));
  // trees: trunk + chunky solid canopy
  for (const [x, z] of [[-25, -32], [15, 32], [-42, 2], [42, 22], [26, -34], [-16, 32], [2, -30]]) {
    boxes.push(B(x, 2, z, 1, 4, 1, '#7a4a22', { shape: 'cyl' }));
    boxes.push(B(x, 5.2, z, 5, 2.6, 5, '#46a83f', { shape: 'cyl' }));
  }
  // the giant garden gnome. He has seen things.
  boxes.push(B(20, 2, -10, 3.2, 4, 3.2, '#3b6fe0', { shape: 'cyl' }));
  boxes.push(B(20, 4.9, -10, 2.4, 1.8, 2.4, '#ffd0a8', { shape: 'cyl' }));
  boxes.push(B(20, 4.4, -8.7, 2, 1.6, 0.4, '#ffffff'));
  boxes.push(B(20, 6.1, -10, 2.6, 0.6, 2.6, '#e02a2a', { shape: 'cyl' }));
  boxes.push(B(20, 6.8, -10, 1.8, 0.8, 1.8, '#e02a2a', { shape: 'cyl' }));
  boxes.push(B(20, 7.5, -10, 1.0, 0.8, 1.0, '#e02a2a', { shape: 'cyl' }));
  boxes.push(B(20, 8.1, -10, 0.4, 0.6, 0.4, '#e02a2a', { shape: 'cyl' }));
  // picnic table + BBQ
  boxes.push(B(0, 0.8, 20, 4, 0.15, 1.6, '#a0703a'));
  boxes.push(B(0, 0.45, 18.8, 4, 0.12, 0.5, '#a0703a'));
  boxes.push(B(0, 0.45, 21.2, 4, 0.12, 0.5, '#a0703a'));
  for (const x of [-1.7, 1.7]) boxes.push(B(x, 0.37, 20, 0.15, 0.74, 1.4, '#7a4a22'));
  boxes.push(B(6, 0.5, 22, 1.2, 1, 0.8, '#333338'));
  boxes.push(B(6, 1.1, 22, 1.2, 0.2, 0.8, '#555555'));
  // crates
  for (const [x, y, z] of [[30, 0.5, -6], [31.1, 0.5, -5.2], [30.5, 1.5, -5.6], [-30, 0.5, -16], [-14, 0.5, 14], [12, 0.5, 2], [44, 0.5, -34]]) {
    boxes.push(B(x, y, z, 1, 1, 1, '#c9772e'));
  }

  const sp = (x, z, y = 0) => [x, y, z, Math.atan2(x, z)];   // facing the middle
  const bins = [
    dunker(boxes, 'dumpster', -20, 0, -34),
    dunker(boxes, 'bin', -6, 0, 9),
    dunker(boxes, 'bin', 8, 0, -10),
    dunker(boxes, 'toilet', -44, 0, -30, 'w'),   // an outdoor toilet. Don't ask
  ];
  return {
    id: 'backyard',
    name: 'Backyard Bonanza',
    sky: '#bfe8ff',
    fog: ['#bfe8ff', 70, 190],
    viewDist: 230,
    killY: -25,
    lava: [-3, 0.9],
    boxes,
    spawns: [
      sp(-44, -34), sp(-44, 30), sp(-32, 0), sp(-20, -20), sp(-8, 14), sp(0, -20),
      sp(12, 8), sp(20, -30), sp(38, -14), sp(42, 30), sp(30, 32), sp(-2, 0),
    ],
    pedestals: [
      { p: [-8, 7.4, -2], w: 'sniper', respawn: 45 },
      { p: [-36.5, 7.0, -27.5], w: 'yeet', respawn: 30 },     // treehouse
      { p: [-20, 0, 0], w: 'plunger', respawn: 20 },
      { p: [42, 0, -18], w: 'blower', respawn: 20 },   // right next to the cliff. You're welcome
      { p: [-32, 0, 15], w: 'magnet', respawn: 20 },
      { p: [-2, 4.4, -4], w: 'ball', respawn: 25 },
      { p: [13, 0, 26], w: 'banana', respawn: 20 },
      { p: [24, 0, 6], w: 'yeet', respawn: 25 },
      { p: [-44, 0, 16], w: 'sticky', respawn: 15 },
      { p: [-10, 0, -20], w: 'bucket', respawn: 20 },
    ],
    medkits: [{ p: [-2, 0, -3] }, { p: [38, 3.3, -26] }, { p: [-30, 0, 30] }, { p: [30, 0, -20] }],
    crates: [{ p: [0, 0, 32] }, { p: [30, 0, -28] }],
    bins,
  };
}

// A huge two-floor discount store: shelf mazes, a warehouse, escalators up an atrium,
// offices and a bed department upstairs (the beds are trampolines, obviously).
function megastore() {
  const boxes = [];
  const W = 120, D = 90, H = 13;
  const wall = '#8fa3b5', slab = '#b9b2a3';
  boxes.push(B(0, -0.5, 0, W, 1, D, '#cfc8b8', { tag: 'floor' }));
  boxes.push(B(0, H / 2, -D / 2 - 0.5, W + 2, H + 0.4, 1, wall));
  boxes.push(B(0, H / 2, D / 2 + 0.5, W + 2, H + 0.4, 1, wall));
  boxes.push(B(-W / 2 - 0.5, H / 2, 0, 1, H + 0.4, D, wall));
  boxes.push(B(W / 2 + 0.5, H / 2, 0, 1, H + 0.4, D, wall));
  boxes.push(B(0, H + 0.3, 0, W + 2, 0.6, D + 2, '#6b7480', { tag: 'ceiling' }));
  // floor tiles (visual) so you can tell where you are
  boxes.push(B(0, 0.01, 0, 40, 0.02, 30, '#e8e1d0', { solid: false }));
  // ---- upper floor (top y 6.4) with an atrium hole in the middle: x -20..20, z -15..15 ----
  boxes.push(B(0, 6.2, -30, W, 0.4, 30, slab, { tag: 'slab' }));
  boxes.push(B(0, 6.2, 30, W, 0.4, 30, slab, { tag: 'slab' }));
  boxes.push(B(-40, 6.2, 0, 40, 0.4, 30, slab, { tag: 'slab' }));
  boxes.push(B(40, 6.2, 0, 40, 0.4, 30, slab, { tag: 'slab' }));
  // escalators: west one rises to the north edge, east one to the south edge
  const esc = Math.atan2(6.4, 14);
  boxes.push(B(-17, 2.98, -8, 4, 0.4, 15.6, '#4d4d55', { r: [esc, 0, 0] }));
  boxes.push(B(17, 2.98, 8, 4, 0.4, 15.6, '#4d4d55', { r: [-esc, 0, 0] }));
  // glass railings around the atrium (gaps where the escalators arrive)
  const glass = (x, z, w, d) => boxes.push(B(x, 6.95, z, w, 1.1, d, '#bfe6ff', { tag: 'net' }));
  glass(-19.5, -15.1, 1, 0.2); glass(2.5, -15.1, 35, 0.2);
  glass(-2.5, 15.1, 35, 0.2); glass(19.5, 15.1, 1, 0.2);
  glass(-20.1, 0, 0.2, 30); glass(20.1, 0, 0.2, 30);
  // support columns, both floors
  for (const x of [-45, -30, 30, 45]) for (const z of [-30, 30]) {
    boxes.push(B(x, 3, z, 1.2, 6, 1.2, '#9aa0a8', { shape: 'cyl' }));
    boxes.push(B(x, 9.7, z, 1.2, 6.6, 1.2, '#9aa0a8', { shape: 'cyl' }));
  }
  // atrium: fountain + a launch pad to the upper floor
  boxes.push(B(0, 0.4, 0, 6, 0.8, 6, '#9fd3e6', { shape: 'cyl' }));
  boxes.push(B(0, 1.5, 0, 0.8, 3, 0.8, '#d0d8e0', { shape: 'cyl' }));
  boxes.push(B(0, 0.15, -11.5, 2.4, 0.3, 2.4, '#ff3bf0', { tag: 'bounce', v: 20 }));
  boxes.push(B(-8, 0.25, 8, 3, 0.5, 1, '#a0703a'));   // benches
  boxes.push(B(8, 0.25, -8, 3, 0.5, 1, '#a0703a'));
  // ---- ground floor west: shelf maze ----
  const shelfC = ['#e05a5a', '#5a8ae0', '#e0c35a', '#5ae08a', '#c35ae0'];
  let ci = 0;
  for (const x of [-54, -48, -42, -36, -28]) for (const z of [-33, -17, 17, 33]) {
    boxes.push(B(x, 1.6, z, 1.4, 3.2, 12, shelfC[ci++ % shelfC.length]));
  }
  // ---- ground floor east: warehouse stacks (step crates let you climb some) ----
  for (const x of [30, 40, 50]) for (const z of [-35, -22, 22, 35]) {
    boxes.push(B(x, 1.25, z, 3, 2.5, 3, '#c9a26b'));
  }
  for (const [x, z] of [[27.9, -22], [40, -24.1], [52.1, 22], [40, 37.1]]) boxes.push(B(x, 0.6, z, 1.2, 1.2, 1.2, '#c9772e'));
  // ---- ground floor north: TV wall. South: checkouts ----
  for (const x of [-12, 0, 12]) {
    boxes.push(B(x, 1.5, -42.5, 7, 3, 1, '#333338'));
    boxes.push(B(x, 1.9, -41.95, 6, 2, 0.1, '#3bf7ff', { solid: false }));
  }
  for (let x = -15; x <= 15; x += 6) boxes.push(B(x, 0.5, 38, 3.5, 1, 1.2, '#888890'));
  // ---- upper floor north: offices ----
  const ow = (x, z, w, d) => boxes.push(B(x, 8.4, z, w, 4, d, '#e6e0d0'));
  ow(-55, -30, 10, 0.3); ow(-40.5, -30, 11, 0.3); ow(-26.5, -30, 9, 0.3);   // door gaps at x -50..-46 and -35..-31
  ow(-45, -40, 0.3, 10); ow(-35, -40, 0.3, 10);                            // office dividers (open at z -35..-30)
  for (const x of [-52, -40, -30]) boxes.push(B(x, 6.8, -40, 2.4, 0.8, 1.2, '#7a4a22'));   // desks
  // upper floor east: the bed department. Beds bounce.
  for (const x of [30, 38, 46]) for (const z of [-5, 5]) boxes.push(B(x, 6.8, z, 2.2, 0.8, 3, '#f7a1c4', { tag: 'bounce', v: 14 }));
  // upper floor south: food court tables
  for (const x of [-20, -10, 10, 20]) for (const z of [25, 35]) boxes.push(B(x, 6.8, z, 1.4, 0.8, 1.4, '#ffffff'));
  // upper floor west: sports department walls (cover for the sniper nest at the far end)
  boxes.push(B(-35, 7.4, -6, 8, 2, 0.4, '#3a6fe0'));
  boxes.push(B(-35, 7.4, 6, 8, 2, 0.4, '#3a6fe0'));
  boxes.push(B(-52, 7.0, 0, 0.4, 1.2, 6, '#3a6fe0'));

  const bins = [
    dunker(boxes, 'bin', -20, 0, 20),
    dunker(boxes, 'bin', 20, 0, -20),
    dunker(boxes, 'dumpster', 46, 0, 36),
    dunker(boxes, 'toilet', -10, 0, 10, 's'),    // the bathroom showroom spilled into the atrium
    dunker(boxes, 'toilet', 10, 0, 10, 's'),
    dunker(boxes, 'bin', -8, 6.4, 22),
    dunker(boxes, 'bin', 8, 6.4, -22),
  ];
  return {
    id: 'megastore',
    name: 'Bargain Megastore',
    lava: [-0.5, 1.1],     // ground floor only: everyone runs upstairs
    sky: '#d8d4cc',
    fog: ['#d8d4cc', 60, 150],
    groundLight: '#b4aea4',
    viewDist: 200,
    killY: -25,
    boxes,
    spawns: [
      [-40, 0, 0, Math.PI / 2], [40, 0, 0, -Math.PI / 2], [0, 0, 25, Math.PI], [0, 0, -25, 0],
      [-51, 0, -25, Math.PI / 2], [50, 0, 28, -Math.PI / 2], [-25, 0, 40, Math.PI],
      [-55, 6.4, -40, Math.PI / 2], [40, 6.4, -30, -Math.PI / 2], [-40, 6.4, 30, Math.PI / 2], [40, 6.4, 35, Math.PI], [0, 6.4, -35, 0],
    ].map(([x, y, z]) => [x, y, z, Math.atan2(x, z)]), // everyone starts looking at the atrium
    pedestals: [
      { p: [-56, 6.4, 0], w: 'sniper', respawn: 45 },
      { p: [0, 6.4, -25], w: 'plunger', respawn: 20 },
      { p: [-30, 0, 0], w: 'blower', respawn: 20 },
      { p: [30, 0, 0], w: 'magnet', respawn: 20 },
      { p: [40, 6.4, -10], w: 'ball', respawn: 25 },
      { p: [0, 0, -35], w: 'banana', respawn: 20 },
      { p: [0, 6.4, 35], w: 'yeet', respawn: 25 },
      { p: [-45, 0, -8], w: 'sticky', respawn: 15 },
      { p: [0, 0, 30], w: 'bucket', respawn: 20 },
      { p: [-40, 6.4, -10], w: 'rename', respawn: 60 },   // rare
    ],
    medkits: [{ p: [-50, 0, 5] }, { p: [50, 0, -5] }, { p: [-30, 6.4, -38] }, { p: [30, 6.4, 30] }],
    crates: [{ p: [-10, 0, -25] }, { p: [25, 6.4, 25] }],
    bins,
  };
}

// A floor slab (top at y) covering x0..x1, z0..z1 except for rectangular holes [[x0,x1,z0,z1], ...].
function floorWithHoles(boxes, x0, x1, z0, z1, holes, y, color, thick = 1, tag = 'floor') {
  const xs = [...new Set([x0, x1, ...holes.flatMap((h) => [h[0], h[1]])])].sort((a, b) => a - b);
  const zs = [...new Set([z0, z1, ...holes.flatMap((h) => [h[2], h[3]])])].sort((a, b) => a - b);
  for (let i = 0; i < xs.length - 1; i++) {
    // merge cells along z into strips to keep the box count down
    let start = null;
    for (let j = 0; j <= zs.length - 1; j++) {
      const inHole = j < zs.length - 1 && holes.some((h) => xs[i] >= h[0] && xs[i + 1] <= h[1] && zs[j] >= h[2] && zs[j + 1] <= h[3]);
      const open = j < zs.length - 1 && !inHole;
      if (open && start === null) start = zs[j];
      if (!open && start !== null) {
        const zEnd = zs[j];
        boxes.push(B((xs[i] + xs[i + 1]) / 2, y - thick / 2, (start + zEnd) / 2, xs[i + 1] - xs[i], thick, zEnd - start, color, { tag }));
        start = null;
      }
    }
  }
}

// Dark shaft walls under a hole, so a pit looks like a pit.
function pitWalls(boxes, x0, x1, z0, z1, top, depth, color = '#2a2a30') {
  const y = top - depth / 2 - 0.01;
  boxes.push(B((x0 + x1) / 2, y, z0 - 0.1, x1 - x0 + 0.4, depth, 0.2, color));
  boxes.push(B((x0 + x1) / 2, y, z1 + 0.1, x1 - x0 + 0.4, depth, 0.2, color));
  boxes.push(B(x0 - 0.1, y, (z0 + z1) / 2, 0.2, depth, z1 - z0, color));
  boxes.push(B(x1 + 0.1, y, (z0 + z1) / 2, 0.2, depth, z1 - z0, color));
}

// An office: cubicles, a boss with a trapdoor in front of his desk, printers that shoot paper,
// a mailroom conveyor belt that feeds people into the shredder, a break room and a restroom.
function office() {
  const boxes = [];
  const W = 48, D = 36, H = 4.2;
  const wall = '#c9c3a8', carpet = '#6f7f8f', part = '#8a96a8', desk = '#b98b5a';
  const TRAP = [-19, -17, -11, -9], SHRED = [20, 23, 12.5, 15.5];
  floorWithHoles(boxes, -W / 2, W / 2, -D / 2, D / 2, [TRAP, SHRED], 0, carpet);
  pitWalls(boxes, ...TRAP, 0, 6);
  pitWalls(boxes, ...SHRED, 0, 4, '#3a3a40');
  for (let i = 0; i < 6; i++) boxes.push(B(20.3 + i * 0.5, -2.2, 14, 0.12, 0.5, 3, '#9aa0a8', { solid: false, r: [0.6, 0, 0] }));  // shredder teeth
  boxes.push(B(0, H / 2, -D / 2 - 0.5, W + 2, H, 1, wall));
  boxes.push(B(0, H / 2, D / 2 + 0.5, W + 2, H, 1, wall));
  boxes.push(B(-W / 2 - 0.5, H / 2, 0, 1, H, D, wall));
  boxes.push(B(W / 2 + 0.5, H / 2, 0, 1, H, D, wall));
  boxes.push(B(0, H + 0.25, 0, W + 2, 0.5, D + 2, '#e8e6df', { tag: 'ceiling' }));
  // ceiling lights (visual)
  for (let x = -18; x <= 18; x += 9) for (let z = -12; z <= 12; z += 8) boxes.push(B(x, H - 0.02, z, 2.4, 0.04, 0.6, '#fffbe8', { solid: false }));
  // main aisle carpet stripe (visual)
  boxes.push(B(2, 0.01, 0, 26, 0.02, 3, '#5b6977', { solid: false }));

  // ---- cubicle farm: 4 x 2 blocks of cubicles, x -10..14, z -14..-3 and 3..14 ----
  for (const zc of [-8.5, 8.5]) {
    for (let i = 0; i < 4; i++) {
      const x = -8 + i * 6;
      const open = zc < 0 ? 1 : -1;   // opening faces the main aisle
      boxes.push(B(x, 0.65, zc - open * 2.5, 5, 1.3, 0.12, part));      // back
      boxes.push(B(x - 2.5, 0.65, zc, 0.12, 1.3, 5, part));             // sides
      boxes.push(B(x + 2.5, 0.65, zc, 0.12, 1.3, 5, part));
      boxes.push(B(x, 0.725, zc - open * 1.7, 3.6, 0.1, 1.4, desk));    // desk top (y 0.775)
      boxes.push(B(x - 1.6, 0.36, zc - open * 1.7, 0.1, 0.72, 1.2, '#555'));
      boxes.push(B(x + 1.6, 0.36, zc - open * 1.7, 0.1, 0.72, 1.2, '#555'));
      boxes.push(B(x, 1.05, zc - open * 2.05, 0.9, 0.55, 0.08, '#222'));  // monitor
      boxes.push(B(x, 1.05, zc - open * 2.0, 0.8, 0.45, 0.02, ['#3b8bff', '#3bff6f', '#ff3bf0', '#ffe03b'][(i + (zc > 0 ? 2 : 0)) % 4], { solid: false }));
      boxes.push(B(x + 0.6, 0.25, zc - open * 0.6, 0.6, 0.5, 0.6, '#333'));   // chair
    }
  }
  // ---- boss office (north-west), glass walls, a big desk and THE trapdoor ----
  boxes.push(B(-12, 1.6, -13, 0.15, 3.2, 10, '#bfe6ff', { tag: 'net' }));            // glass wall (east side), door gap at z -8..-6
  boxes.push(B(-18, 1.6, -6, 12, 3.2, 0.15, '#bfe6ff', { tag: 'net' }));             // glass wall (south side), gap via x -12..-13
  boxes.push(B(-18, 0.45, -14.5, 5, 0.9, 1.6, '#5a3a22'));                            // boss desk
  boxes.push(B(-18, 0.6, -16.5, 1.2, 1.2, 1.0, '#222'));                              // boss chair
  // fancy rug, cut around the trapdoor (which is rug-coloured: nobody suspects a rug)
  for (const [x, z, w, d] of [[-20.25, -12, 2.5, 7], [-15.75, -12, 2.5, 7], [-18, -13.25, 2, 4.5], [-18, -8.75, 2, 0.5]]) {
    boxes.push(B(x, 0.01, z, w, 0.02, d, '#8a2a3a', { solid: false }));
  }
  boxes.push(B(-23.4, 1.3, -12, 0.2, 1.4, 2.2, '#3b8bff', { solid: false }));         // motivational poster
  // ---- restroom (west), one toilet for dunking ----
  boxes.push(B(-18, 1.6, -1, 12, 3.2, 0.15, wall));                                  // wall between boss office and restroom row
  boxes.push(B(-15, 1.6, 4, 0.15, 3.2, 3, wall));                                    // restroom east wall stub (door at z 0..2.5)
  // ---- break room (south-west) ----
  boxes.push(B(-18, 1.6, 6, 12, 3.2, 0.15, wall));
  boxes.push(B(-23.2, 0.9, 10, 1.0, 1.8, 1.2, '#e8e8e8'));                           // fridge
  boxes.push(B(-23.2, 0.95, 14, 1.0, 1.9, 1.4, '#d8282a'));                          // vending machine
  boxes.push(B(-17, 0.375, 12, 3, 0.75, 1.6, '#e0d0b0'));                            // table
  boxes.push(B(-14, 0.5, 16.9, 0.6, 1.0, 0.6, '#d0d8e0', { shape: 'cyl' }));         // water cooler base
  boxes.push(B(-14, 1.25, 16.9, 0.5, 0.5, 0.5, '#7fc8ff', { shape: 'cyl' }));        // water cooler bottle
  // ---- printers (east): they shoot paper down the aisles ----
  boxes.push(B(23.3, 0.5, -12, 1.2, 1.0, 1.4, '#e6e6e6'));
  boxes.push(B(23.3, 0.5, 0, 1.2, 1.0, 1.4, '#e6e6e6'));
  boxes.push(B(22.6, 0.75, -12, 0.1, 0.1, 0.9, '#222', { solid: false }));
  boxes.push(B(22.6, 0.75, 0, 0.1, 0.1, 0.9, '#222', { solid: false }));
  // ---- mailroom (south-east): a fan blows you onto the conveyor, the conveyor feeds the shredder ----
  boxes.push(B(16.5, 0.1, 14, 7, 0.2, 2.4, '#2b2b2b', { tag: 'conveyor', v: [3.5, 0] }));
  boxes.push(B(16.5, 0.35, 12.7, 7, 0.3, 0.15, '#ffd21f', { solid: false }));
  boxes.push(B(16.5, 0.35, 15.3, 7, 0.3, 0.15, '#ffd21f', { solid: false }));
  boxes.push(B(21.5, 2.2, 17.85, 3, 0.6, 0.1, '#ff3b3b', { solid: false }));         // red "SHREDDER" sign strip on the wall
  boxes.push(B(9.4, 0.7, 14, 0.6, 1.4, 1.6, '#444'));                                // the fan housing
  boxes.push(B(15, 0.6, 17.2, 2, 1.2, 1.2, '#c9772e'));                              // parcels
  boxes.push(B(12, 0.5, 17.3, 1, 1, 1, '#c9772e'));
  boxes.push(B(12, 1.4, 17.3, 0.8, 0.8, 0.8, '#b8682a', { r: [0, 0.4, 0] }));
  // filing cabinets for cover along the aisle
  for (const [x, z] of [[-6, -2.6], [6, 2.6], [14, -2.6]]) boxes.push(B(x, 0.7, z, 1.2, 1.4, 0.8, '#7a8290'));

  const bins = [
    dunker(boxes, 'bin', -6, 0, 3),
    dunker(boxes, 'bin', 12, 0, -3.5),
    dunker(boxes, 'bin', 20, 0, 6),
    dunker(boxes, 'toilet', -22.6, 0, 2.5, 'w'),
  ];
  return {
    id: 'office',
    name: 'Cubicle Hell',
    sky: '#e8e6df',
    fog: ['#e8e6df', 30, 70],
    groundLight: '#c8c2b4',
    killY: -15,
    lava: [-0.5, 0.55],     // desks (0.78) are safe
    boxes,
    spawns: [
      [-8, 0, 0], [8, 0, 0], [20, 0, -4], [-20, 0, 9], [0, 0, -12.5], [5, 0, 13.5], [-16, 0, -8], [20, 0, -16],
    ].map(([x, y, z]) => [x, y, z, Math.atan2(x - 2, z)]),
    pedestals: [
      { p: [2, 0, 0], w: 'yeet', respawn: 25 },
      { p: [-20, 0, -8.5], w: 'bucket', respawn: 20 },
      { p: [18, 0, -6], w: 'blower', respawn: 20 },
      { p: [-10.5, 0, 16], w: 'sticky', respawn: 15 },
      { p: [11, 0, -16], w: 'magnet', respawn: 20 },
      { p: [-3, 0, 16.5], w: 'banana', respawn: 20 },
      { p: [-3, 0, -16.5], w: 'plunger', respawn: 20 },
    ],
    medkits: [{ p: [-12.6, 0, 16.6] }, { p: [22, 0, -17] }],
    crates: [{ p: [12, 0, 4] }, { p: [-20, 0, 3] }],
    printers: [{ p: [22.4, 0.8, -12], dir: [-1, 0] }, { p: [22.4, 0.8, 0], dir: [-1, 0] }],
    fans: [{ p: [9.7, 0.7, 14], dir: [1, 0], len: 10, w: 2.6, h: 2.2, push: 34, r: 0.6 }],
    barrels: [{ p: [-10, 0, -1.5] }, { p: [16, 0, 4] }, { p: [3, 0, 15.5] }, { p: [-22.5, 0, -3] }],
    trapdoors: [{ p: [(TRAP[0] + TRAP[1]) / 2, -0.1, (TRAP[2] + TRAP[3]) / 2], s: [TRAP[1] - TRAP[0], 0.2, TRAP[3] - TRAP[2]], c: '#8a2a3a' }],   // rug-coloured
    bins,
  };
}

// Rooftops at different heights with planks between them, fans that blow you off,
// a water tower, a billboard sniper nest, and a long way down to the street.
function rooftop() {
  const boxes = [];
  const tar = '#5d5a63', facade = '#8b6f5e', facade2 = '#6f7f95', facade3 = '#9c8a6a', facade4 = '#7a6a8a';
  const HATCH = [-7, -5, -7, -5];
  const STREET = -40;
  // building A: main roof, top y 0, x -20..10, z -14..14, with a roof hatch (the leader trapdoor)
  floorWithHoles(boxes, -20, 10, -14, 14, [HATCH], 0, tar, 1);
  pitWalls(boxes, ...HATCH, 0, 8, '#1d1b22');
  // the building under it is hollow (so the hatch is a long way down)
  const ah = -STREET - 1, ay = (STREET - 1) / 2;
  boxes.push(B(-5, ay, -13.7, 30, ah, 0.6, facade));
  boxes.push(B(-5, ay, 13.7, 30, ah, 0.6, facade));
  boxes.push(B(-19.7, ay, 0, 0.6, ah, 27.4, facade));
  boxes.push(B(9.7, ay, 0, 0.6, ah, 27.4, facade));
  // building B: taller, top y 3, x 16..32, z -12..4
  boxes.push(B(24, 2.5, -4, 16, 1, 16, tar, { tag: 'floor' }));
  boxes.push(B(24, (STREET + 2) / 2, -4, 16, -STREET + 2 - 0.02, 16, facade2));
  // building C: lower, top y -3, x 14..30, z 10..26
  boxes.push(B(22, -3.5, 18, 16, 1, 16, tar, { tag: 'floor' }));
  boxes.push(B(22, (STREET - 4) / 2, 18, 16, -STREET - 4 - 0.02, 16, facade3));
  // building D: billboard roof, top y 6, x -34..-24, z -8..8
  boxes.push(B(-29, 5.5, 0, 10, 1, 16, tar, { tag: 'floor' }));
  boxes.push(B(-29, (STREET + 5) / 2, 0, 10, -STREET + 5 - 0.02, 16, facade4));
  // the street, far below (you will not survive the trip)
  boxes.push(B(0, STREET, 0, 220, 0.2, 220, '#3a3a40', { solid: false }));
  for (let i = -5; i <= 5; i++) boxes.push(B(i * 18, STREET + 0.12, 40, 8, 0.02, 0.6, '#ffffff', { solid: false }));
  // planks between roofs
  const up = Math.atan2(3, 6);
  boxes.push(B(13, 1.5, -6, 6.7, 0.2, 1.4, '#a0703a', { r: [0, 0, up] }));              // A -> B (up)
  const down = Math.atan2(3, 4);
  boxes.push(B(12, -1.5, 12, 5, 0.2, 1.4, '#a0703a', { r: [0, 0, -down] }));            // A -> C (down)
  boxes.push(B(20, 0, 7, 1.4, 0.2, 8.6, '#a0703a', { r: [Math.atan2(6, 6), 0, 0] }));    // C -> B (steep!)
  // bounce pads: A -> billboard roof, C -> back up to A
  boxes.push(B(-17.5, 0.1, 0, 2, 0.2, 2, '#ff3bf0', { tag: 'bounce', v: 17.5 }));    // run west off it to reach the billboard
  boxes.push(B(15.2, -2.9, 16.5, 2, 0.2, 2, '#ff3bf0', { tag: 'bounce', v: 15.5 }));  // run west off it to get back up
  // low parapets on a few edges (only a few: this map is about falling)
  boxes.push(B(-5, 0.25, -14.2, 30, 0.5, 0.4, '#8a8590'));
  boxes.push(B(17.5, 3.25, 4.2, 3, 0.5, 0.4, '#8a8590'));    // gap at x 19..21 for the plank
  boxes.push(B(26.5, 3.25, 4.2, 11, 0.5, 0.4, '#8a8590'));
  // AC units with big fans (they blow you toward the edges, obviously)
  boxes.push(B(5, 0.7, 7.5, 2.2, 1.4, 2.2, '#b8bcc4'));
  boxes.push(B(-12, 0.7, 9, 2.2, 1.4, 2.2, '#b8bcc4'));
  boxes.push(B(26, 3.7, -9.5, 2.2, 1.4, 2.2, '#b8bcc4'));
  // water tower on A: four legs, a tank, and a crate staircase up to its top
  for (const [dx, dz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) boxes.push(B(2 + dx * 1.3, 1.5, -9 + dz * 1.3, 0.25, 3, 0.25, '#5a4a3a'));
  boxes.push(B(2, 4.5, -9, 4, 3, 4, '#8b5a3a', { shape: 'cyl' }));
  boxes.push(B(2, 6.15, -9, 4.4, 0.3, 4.4, '#6b4a2a', { shape: 'cyl' }));
  boxes.push(B(-2.5, 0.6, -12, 1.2, 1.2, 1.2, '#c9772e'));
  boxes.push(B(-2.5, 1.2, -10.6, 1.2, 2.4, 1.2, '#c9772e'));
  boxes.push(B(-2.5, 1.8, -9.2, 1.2, 3.6, 1.2, '#c9772e'));
  boxes.push(B(-1.0, 2.45, -9.0, 1.2, 4.9, 1.2, '#b8682a'));
  // billboard on D (cover for the sniper)
  boxes.push(B(-33.5, 9, 0, 0.4, 5, 14, '#ffe03b'));
  boxes.push(B(-33.2, 9, 0, 0.05, 3.6, 12, '#ff3b3b', { solid: false }));
  for (const z of [-5, 5]) boxes.push(B(-33.5, 6.75, z, 0.3, 1.5, 0.3, '#444'));
  // roof clutter for cover
  boxes.push(B(-14, 0.5, -8, 3, 1, 1.5, '#7a7680'));         // vent box
  boxes.push(B(-4, 0.9, 6, 1.2, 1.8, 1.2, '#9aa0a8', { shape: 'cyl' }));
  boxes.push(B(28, 3.75, 0, 2, 1.5, 2, '#7a7680'));          // stairwell hut on B
  boxes.push(B(18, -2.25, 14, 2, 1.5, 1.2, '#7a7680'));

  const bins = [
    dunker(boxes, 'dumpster', 25, -3, 22),
    dunker(boxes, 'bin', 8, 0, -12.5),
    dunker(boxes, 'bin', -18.5, 0, 12.5),
  ];
  return {
    id: 'rooftop',
    name: 'Rooftop Rumble',
    sky: '#ffb37a',
    fog: ['#ffb37a', 70, 220],
    viewDist: 250,
    killY: -20,
    lava: [-12, 0.6],     // the main roof floods; the tall roofs and the water tower are safe
    boxes,
    spawns: [
      [-12, 0, -4], [6, 0, 2], [-8, 0, 10], [0, 0, -2], [22, 3, -6], [29, 3, 2], [20, -3, 24], [27, -3, 13],
    ].map(([x, y, z]) => [x, y, z, Math.atan2(x - 2, z)]),
    pedestals: [
      { p: [-29, 6, -4], w: 'sniper', respawn: 45 },
      { p: [2, 6.3, -9], w: 'yeet', respawn: 25 },
      { p: [20, 3, -1], w: 'blower', respawn: 20 },
      { p: [-10, 0, 3], w: 'magnet', respawn: 20 },
      { p: [24, -3, 15], w: 'plunger', respawn: 20 },
      { p: [6, 0, -4], w: 'banana', respawn: 20 },
      { p: [-16, 0, -12], w: 'ball', respawn: 25 },
      { p: [30, 3, -11], w: 'bucket', respawn: 20 },
    ],
    medkits: [{ p: [-26, 6, 6] }, { p: [16, -3, 12] }, { p: [9, 0, 12] }],
    crates: [{ p: [-2, 0, 12] }, { p: [22, 3, -11] }],
    fans: [
      { p: [5, 0.7, 8.7], dir: [0, 1], len: 8, w: 2.4, h: 2.4, push: 38, r: 0.9 },
      { p: [-13.2, 0.7, 9], dir: [-1, 0], len: 9, w: 2.4, h: 2.4, push: 38, r: 0.9 },
      { p: [26, 3.7, -10.7], dir: [0, -1], len: 6, w: 2.4, h: 2.4, push: 38, r: 0.9 },
    ],
    barrels: [{ p: [-6, 0, 0] }, { p: [8, 0, 8] }, { p: [18, 3, -10] }, { p: [16.5, -3, 20] }, { p: [-27, 6, 5] }],
    trapdoors: [{ p: [(HATCH[0] + HATCH[1]) / 2, -0.1, (HATCH[2] + HATCH[3]) / 2], s: [HATCH[1] - HATCH[0], 0.2, HATCH[3] - HATCH[2]], c: tar }],
    bins,
  };
}

// Derived gameplay data (pads, water) for the movement code.
function finish(m) {
  m.pads = m.boxes.filter((b) => b.tag === 'bounce').map((b) => ({ p: b.p, s: b.s, v: b.v }));
  m.zones = m.boxes.filter((b) => b.tag === 'water').map((b) => ({
    min: [b.p[0] - b.s[0] / 2, b.p[1] - b.s[1] / 2, b.p[2] - b.s[2] / 2],
    max: [b.p[0] + b.s[0] / 2, b.p[1] + b.s[1] / 2, b.p[2] + b.s[2] / 2],
  }));
  m.pedestals = m.pedestals || [];
  m.medkits = m.medkits || [];
  m.crates = m.crates || [];
  m.bins = m.bins || [];
  m.printers = m.printers || [];
  m.fans = m.fans || [];
  m.barrels = m.barrels || [];
  m.trapdoors = m.trapdoors || [];
  m.lava = m.lava || [-1, 0.9];
  m.throne = m.throne || THRONES[m.id] || [0, 0, 0];
  // push zones for the movement code: conveyor belts (carry you while you stand on them) and fan wind
  m.push = [
    ...m.boxes.filter((b) => b.tag === 'conveyor').map((b) => {
      const top = b.p[1] + b.s[1] / 2;
      return { belt: true, min: [b.p[0] - b.s[0] / 2, top - 0.3, b.p[2] - b.s[2] / 2], max: [b.p[0] + b.s[0] / 2, top + 0.3, b.p[2] + b.s[2] / 2], v: [b.v[0], 0, b.v[1]] };
    }),
    ...m.fans.map((f) => {
      const [dx, dz] = f.dir;
      const x0 = f.p[0], z0 = f.p[2], x1 = x0 + dx * f.len, z1 = z0 + dz * f.len;
      const hw = f.w / 2;
      return {
        belt: false,
        min: [Math.min(x0, x1) - (dx ? 0 : hw), f.p[1] - f.h / 2 - 0.5, Math.min(z0, z1) - (dz ? 0 : hw)],
        max: [Math.max(x0, x1) + (dx ? 0 : hw), f.p[1] + f.h / 2, Math.max(z0, z1) + (dz ? 0 : hw)],
        v: [dx * f.push, 2, dz * f.push],
      };
    }),
  ];
  return m;
}

// golden toilet for King of the Toilet (an open spot near the middle of each map)
const THRONES = { gym: [2, 0, 2], backyard: [1, 0, -3], megastore: [0, 0, 6], office: [0, 0, 0], rooftop: [0, 0, 2] };

export const MAPS = { gym: finish(gym()), backyard: finish(backyard()), megastore: finish(megastore()), office: finish(office()), rooftop: finish(rooftop()) };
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
