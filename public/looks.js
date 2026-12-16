// Things that get stuck on, drawn on or stacked on players: hats, marker doodles,
// KICK ME signs, buckets, plungers, the underdog crown and the nemesis marker.
// All built from primitives, cached per type.
import * as THREE from 'three';
import { PLAYER } from '/shared/constants.js';

const L = (color, extra = {}) => new THREE.MeshLambertMaterial({ color, ...extra });
const B = (color) => new THREE.MeshBasicMaterial({ color });
function mesh(geo, mat, x = 0, y = 0, z = 0) {
  const m = new THREE.Mesh(geo, mat);
  m.position.set(x, y, z);
  m.castShadow = true;
  return m;
}

export const HEAD_TOP = PLAYER.halfHeight + PLAYER.radius;   // 0.9 above the capsule centre

// ---------- hats ----------
export const HAT_NAMES = ['Party Hat', 'Top Hat', 'Propeller Beanie', 'Traffic Cone', 'Chef Hat', 'Cowboy Hat', 'Viking Helmet', 'Fez', 'Cooking Pot', 'Rubber Duck'];
const hm = {
  pink: L(0xff5fb0), yellow: L(0xffe03b), black: L(0x1c1c22), red: L(0xd8282a), white: L(0xfafafa), orange: L(0xff7a1a),
  brown: L(0x8a5a2b), grey: L(0x9aa0a8), steel: L(0x55585e), blue: L(0x3b8bff), green: L(0x3bd16f), beak: L(0xff8a00),
};
// Each returns { g: Group with its base at y=0, h: height for stacking }
const HATS = [
  () => {   // party cone
    const g = new THREE.Group();
    g.add(mesh(new THREE.ConeGeometry(0.17, 0.42, 12), hm.pink, 0, 0.21, 0));
    g.add(mesh(new THREE.TorusGeometry(0.12, 0.025, 6, 12), hm.yellow, 0, 0.12, 0)).children.at(-1).rotation.x = Math.PI / 2;
    g.add(mesh(new THREE.SphereGeometry(0.06, 8, 6), hm.yellow, 0, 0.43, 0));
    return { g, h: 0.2 };
  },
  () => {   // top hat
    const g = new THREE.Group();
    g.add(mesh(new THREE.CylinderGeometry(0.31, 0.31, 0.03, 18), hm.black, 0, 0.015, 0));
    g.add(mesh(new THREE.CylinderGeometry(0.2, 0.2, 0.38, 16), hm.black, 0, 0.2, 0));
    g.add(mesh(new THREE.CylinderGeometry(0.205, 0.205, 0.07, 16), hm.red, 0, 0.07, 0));
    return { g, h: 0.39 };
  },
  () => {   // propeller beanie
    const g = new THREE.Group();
    g.add(mesh(new THREE.SphereGeometry(0.25, 14, 8, 0, Math.PI * 2, 0, Math.PI / 2), hm.blue, 0, -0.06, 0));
    g.add(mesh(new THREE.CylinderGeometry(0.015, 0.015, 0.14, 6), hm.yellow, 0, 0.24, 0));
    const prop = new THREE.Group();
    prop.add(mesh(new THREE.BoxGeometry(0.42, 0.01, 0.07), hm.red), mesh(new THREE.BoxGeometry(0.07, 0.01, 0.42), hm.green));
    prop.position.y = 0.31; prop.name = 'prop';
    g.add(prop);
    return { g, h: 0.19 };
  },
  () => {   // traffic cone
    const g = new THREE.Group();
    g.add(mesh(new THREE.BoxGeometry(0.42, 0.04, 0.42), hm.orange, 0, 0.02, 0));
    g.add(mesh(new THREE.ConeGeometry(0.18, 0.5, 14), hm.orange, 0, 0.27, 0));
    g.add(mesh(new THREE.CylinderGeometry(0.105, 0.135, 0.08, 14), hm.white, 0, 0.27, 0));
    return { g, h: 0.3 };
  },
  () => {   // chef hat
    const g = new THREE.Group();
    g.add(mesh(new THREE.CylinderGeometry(0.21, 0.2, 0.2, 16), hm.white, 0, 0.1, 0));
    const puff = mesh(new THREE.SphereGeometry(0.27, 14, 10), hm.white, 0, 0.3, 0);
    puff.scale.y = 0.65;
    g.add(puff);
    return { g, h: 0.42 };
  },
  () => {   // cowboy hat
    const g = new THREE.Group();
    const brim = mesh(new THREE.CylinderGeometry(0.4, 0.4, 0.03, 18), hm.brown, 0, 0.02, 0);
    brim.scale.z = 0.8;
    g.add(brim);
    g.add(mesh(new THREE.CylinderGeometry(0.16, 0.19, 0.22, 14), hm.brown, 0, 0.13, 0));
    g.add(mesh(new THREE.CylinderGeometry(0.195, 0.195, 0.05, 14), hm.black, 0, 0.06, 0));
    return { g, h: 0.24 };
  },
  () => {   // viking helmet
    const g = new THREE.Group();
    g.add(mesh(new THREE.SphereGeometry(0.28, 14, 8, 0, Math.PI * 2, 0, Math.PI / 2), hm.grey, 0, -0.08, 0));
    for (const s of [-1, 1]) {
      const horn = mesh(new THREE.ConeGeometry(0.06, 0.3, 8), hm.white, s * 0.3, 0.1, 0);
      horn.rotation.z = -s * 0.9;
      g.add(horn);
    }
    return { g, h: 0.2 };
  },
  () => {   // fez
    const g = new THREE.Group();
    g.add(mesh(new THREE.CylinderGeometry(0.14, 0.18, 0.24, 14), hm.red, 0, 0.12, 0));
    const tassel = mesh(new THREE.BoxGeometry(0.02, 0.16, 0.02), hm.black, 0.1, 0.18, 0);
    tassel.rotation.z = 0.5;
    g.add(tassel);
    return { g, h: 0.24 };
  },
  () => {   // cooking pot (upside down, obviously)
    const g = new THREE.Group();
    g.add(mesh(new THREE.CylinderGeometry(0.26, 0.26, 0.24, 16), hm.steel, 0, 0.08, 0));
    for (const s of [-1, 1]) g.add(mesh(new THREE.BoxGeometry(0.12, 0.04, 0.06), hm.black, s * 0.31, 0.12, 0));
    g.add(mesh(new THREE.SphereGeometry(0.04, 8, 6), hm.black, 0, 0.22, 0));
    return { g, h: 0.2 };
  },
  () => {   // rubber duck
    const g = new THREE.Group();
    const body = mesh(new THREE.SphereGeometry(0.2, 12, 10), hm.yellow, 0, 0.12, 0.03);
    body.scale.set(1, 0.75, 1.25);
    g.add(body);
    g.add(mesh(new THREE.SphereGeometry(0.12, 12, 10), hm.yellow, 0, 0.3, -0.12));
    g.add(mesh(new THREE.ConeGeometry(0.05, 0.12, 8), hm.beak, 0, 0.29, -0.26)).children.at(-1).rotation.x = -Math.PI / 2;
    for (const s of [-1, 1]) g.add(mesh(new THREE.SphereGeometry(0.025, 6, 6), B(0x000000), s * 0.06, 0.34, -0.22));
    return { g, h: 0.3 };
  },
];
export function makeHat(type) {
  const { g, h } = HATS[((type % HATS.length) + HATS.length) % HATS.length]();
  g.userData.h = h;
  return g;
}

// A tower of hats, wobbling a bit. Returns the group and its total height.
export function makeHatStack(types, max = 25) {
  const g = new THREE.Group();
  let y = 0;
  const shown = types.slice(-max);
  shown.forEach((t, i) => {
    const hat = makeHat(t);
    hat.position.y = y;
    hat.rotation.y = (i * 1.7) % (Math.PI * 2);
    hat.rotation.z = Math.sin(i * 2.3) * 0.06;
    hat.position.x = Math.sin(i * 1.3) * 0.03;
    g.add(hat);
    y += hat.userData.h;
  });
  g.userData.h = y;
  return g;
}

// ---------- marker doodles (on the face group: eyes at y 0, z ~ -0.35) ----------
export const MARK_NAMES = ['a mustache', 'a unibrow', 'glasses', 'a stubble beard', 'a monocle', 'clown cheeks'];
const ink = B(0x111111);
const MARKS = [
  () => {   // curly mustache
    const g = new THREE.Group();
    for (const s of [-1, 1]) {
      const t = mesh(new THREE.TorusGeometry(0.07, 0.018, 6, 10, Math.PI * 1.3), ink, s * 0.07, -0.14, -0.385);
      t.rotation.z = s > 0 ? Math.PI * 1.1 : -Math.PI * 0.4;
      g.add(t);
    }
    return g;
  },
  () => {   // unibrow
    const g = new THREE.Group();
    const b = mesh(new THREE.BoxGeometry(0.44, 0.045, 0.02), ink, 0, 0.17, -0.39);
    b.rotation.z = 0.04;
    g.add(b);
    return g;
  },
  () => {   // glasses
    const g = new THREE.Group();
    for (const s of [-1, 1]) g.add(mesh(new THREE.TorusGeometry(0.16, 0.017, 6, 16), ink, s * 0.15, 0, -0.43));
    g.add(mesh(new THREE.BoxGeometry(0.06, 0.02, 0.02), ink, 0, 0.02, -0.44));
    return g;
  },
  () => {   // stubble
    const g = new THREE.Group();
    const dot = new THREE.SphereGeometry(0.014, 4, 3);
    for (let i = 0; i < 26; i++) {
      const a = Math.PI * (0.15 + (i / 26) * 0.7), r = 0.25 + (i % 3) * 0.03;
      const x = Math.cos(a) * r, y = -0.17 - Math.sin(a) * r * 0.55;
      g.add(mesh(dot, ink, x, y, -Math.sqrt(Math.max(0.01, 0.16 - x * x)) - 0.01));
    }
    return g;
  },
  () => {   // monocle
    const g = new THREE.Group();
    g.add(mesh(new THREE.TorusGeometry(0.17, 0.02, 6, 16), L(0xffd21f), 0.15, 0, -0.44));
    const chain = mesh(new THREE.BoxGeometry(0.01, 0.3, 0.01), L(0xffd21f), 0.3, -0.18, -0.36);
    chain.rotation.z = 0.3;
    g.add(chain);
    return g;
  },
  () => {   // clown cheeks
    const g = new THREE.Group();
    for (const s of [-1, 1]) {
      const c = mesh(new THREE.CircleGeometry(0.07, 12), new THREE.MeshBasicMaterial({ color: 0xff2a4a, side: THREE.DoubleSide }), s * 0.25, -0.13, -0.335);
      c.rotation.y = Math.atan2(s * 0.6, -0.8);   // face outwards from the round head
      g.add(c);
    }
    return g;
  },
];
export function makeMark(type) { return MARKS[((type % MARKS.length) + MARKS.length) % MARKS.length](); }

// ---------- signs, buckets, plungers, crowns ----------
function labelTexture(text, bg, fg, w = 256, h = 160, font = 'bold 64px "Comic Sans MS", sans-serif') {
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  const g = c.getContext('2d');
  if (bg) { g.fillStyle = bg; g.fillRect(0, 0, w, h); }
  g.font = font; g.textAlign = 'center'; g.textBaseline = 'middle';
  const lines = text.split('\n');
  lines.forEach((ln, i) => {
    const y = h / 2 + (i - (lines.length - 1) / 2) * (h / (lines.length + 0.6));
    if (!bg) { g.lineWidth = 8; g.strokeStyle = '#000'; g.strokeText(ln, w / 2, y); }
    g.fillStyle = fg; g.fillText(ln, w / 2, y);
  });
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

const signMat = new THREE.MeshLambertMaterial({ map: labelTexture('KICK\nME', '#fffbe8', '#d8282a'), side: THREE.DoubleSide });
export function makeKickMeSign() {
  const g = new THREE.Group();
  const paper = new THREE.Mesh(new THREE.PlaneGeometry(0.46, 0.34), signMat);
  paper.position.set(0, 0.05, PLAYER.radius + 0.02);
  paper.rotation.z = 0.12;
  g.add(paper);
  g.add(mesh(new THREE.BoxGeometry(0.05, 0.03, 0.01), L(0xd0d0d0), -0.17, 0.19, PLAYER.radius + 0.025));   // tape
  g.add(mesh(new THREE.BoxGeometry(0.05, 0.03, 0.01), L(0xd0d0d0), 0.17, 0.24, PLAYER.radius + 0.025));
  return g;
}

const bucketMat = new THREE.MeshLambertMaterial({ color: 0x8f98a3, side: THREE.DoubleSide });
export function makeBucket() {
  const g = new THREE.Group();
  // upside down: wide end down over the head
  g.add(mesh(new THREE.CylinderGeometry(0.33, 0.44, 0.62, 16, 1, true), bucketMat, 0, 0, 0));
  g.add(mesh(new THREE.CylinderGeometry(0.33, 0.33, 0.02, 16), bucketMat, 0, 0.31, 0));
  const handle = mesh(new THREE.TorusGeometry(0.43, 0.015, 4, 20, Math.PI), L(0x444444), 0, -0.2, 0);
  handle.rotation.z = Math.PI;
  g.add(handle);
  g.userData.h = 0.62;
  return g;
}

export function makeFacePlunger() {
  const g = new THREE.Group();
  const cup = mesh(new THREE.CylinderGeometry(0.2, 0.12, 0.16, 14, 1, true), L(0xd4202a, { side: THREE.DoubleSide }), 0, 0, -0.47);
  cup.rotation.x = Math.PI / 2;
  const stick = mesh(new THREE.CylinderGeometry(0.03, 0.03, 0.7, 8), L(0x7a4a22), 0, 0, -0.88);
  stick.rotation.x = Math.PI / 2;
  g.add(cup, stick);
  return g;
}

export function makeCrown() {
  const g = new THREE.Group();
  const gold = L(0xffc21f, { emissive: 0x442200 });
  g.add(mesh(new THREE.CylinderGeometry(0.2, 0.2, 0.12, 14, 1, true), new THREE.MeshLambertMaterial({ color: 0xffc21f, emissive: 0x442200, side: THREE.DoubleSide }), 0, 0.06, 0));
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2;
    g.add(mesh(new THREE.ConeGeometry(0.045, 0.12, 6), gold, Math.cos(a) * 0.19, 0.17, Math.sin(a) * 0.19));
  }
  g.userData.h = 0.2;
  return g;
}

// floating text labels above a player (sprites)
function labelSprite(text, fg, onTop = false) {
  const mat = new THREE.SpriteMaterial({ map: labelTexture(text, null, fg, 256, 64, 'bold 40px "Comic Sans MS", sans-serif'), depthWrite: false, depthTest: !onTop, transparent: true });
  const s = new THREE.Sprite(mat);
  s.scale.set(1.4, 0.35, 1);
  if (onTop) s.renderOrder = 20;
  return s;
}
export const makeUnderdogLabel = () => labelSprite('UNDERDOG', '#ffb02e');
export const makeNemesisLabel = () => labelSprite('☠ NEMESIS ☠', '#ff3b3b', true);
export const makeJugLabel = () => labelSprite('JUGGERNAUT', '#ff3b3b', true);
export const makeKingLabel = () => labelSprite('👑 KING', '#ffd21f', true);

// Hot Potato: a cartoon bomb with a sparking fuse, worn on top of the head
export function makeBomb() {
  const g = new THREE.Group();
  const ball = new THREE.Mesh(new THREE.SphereGeometry(0.26, 16, 12), new THREE.MeshLambertMaterial({ color: 0x1a1a1a }));
  ball.position.y = 0.26;
  const cap = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.08, 0.08, 10), new THREE.MeshLambertMaterial({ color: 0x777777 }));
  cap.position.y = 0.53;
  const fuse = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.02, 0.18, 6), new THREE.MeshLambertMaterial({ color: 0xc8955a }));
  fuse.position.set(0.04, 0.63, 0); fuse.rotation.z = -0.4;
  const spark = new THREE.Mesh(new THREE.SphereGeometry(0.06, 8, 6), new THREE.MeshBasicMaterial({ color: 0xffd21f }));
  spark.position.set(0.08, 0.72, 0);
  g.add(ball, cap, fuse, spark);
  g.userData.spark = spark;
  g.userData.h = 0.75;
  return g;
}

// ---------- emote props ----------
export function makeHorn() {
  const g = new THREE.Group();
  const bell = mesh(new THREE.ConeGeometry(0.1, 0.25, 12, 1, true), L(0xffd21f, { side: THREE.DoubleSide }), 0, 0, -0.12);
  bell.rotation.x = Math.PI / 2;
  const bulb = mesh(new THREE.SphereGeometry(0.09, 10, 8), L(0xd8282a), 0, 0, 0.08);
  bulb.name = 'bulb';
  g.add(bell, bulb);
  return g;
}
export function makeHands(colorMat) {
  const g = new THREE.Group();
  const geo = new THREE.SphereGeometry(0.1, 10, 8);
  for (const s of [-1, 1]) { const h = mesh(geo, colorMat, s * 0.25, -0.3, -0.45); h.name = s < 0 ? 'l' : 'r'; g.add(h); }
  return g;
}
