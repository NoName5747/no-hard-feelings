// three.js scene: the map, the dumb-looking players and the camera.
import * as THREE from 'three';
import { PLAYER } from '/shared/constants.js';
import { PF, LF } from '/shared/protocol.js';
import { makeHatStack, makeMark, makeKickMeSign, makeBucket, makeFacePlunger, makeCrown, makeUnderdogLabel, makeNemesisLabel, makeHorn, makeHands, HEAD_TOP, makeBomb, makeJugLabel, makeKingLabel } from './looks.js';

export class Renderer {
  constructor(container) {
    this.renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.5));
    this.renderer.setSize(window.innerWidth, window.innerHeight);
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    container.appendChild(this.renderer.domElement);
    this.quality = null;
    this.autoQuality = true;

    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(80, window.innerWidth / window.innerHeight, 0.05, 300);
    this.camera.rotation.order = 'YXZ';
    this.scene.add(this.camera);

    const hemi = this.hemi = new THREE.HemisphereLight(0xffffff, 0x664422, 1.6);
    this.scene.add(hemi);
    const sun = new THREE.DirectionalLight(0xffffff, 2.2);
    sun.position.set(12, 25, 8);
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    const sc = sun.shadow.camera;
    sc.left = -30; sc.right = 30; sc.top = 30; sc.bottom = -30; sc.near = 1; sc.far = 80;
    sun.shadow.bias = -0.0005;
    this.scene.add(sun);
    this.scene.add(sun.target);
    this.sun = sun;

    this.mapGroup = new THREE.Group();
    this.scene.add(this.mapGroup);
    this.avatars = new Map();
    this.thirdPerson = false;
    this.renderer.autoClear = false;

    // First-person weapon: its own little scene drawn on top so it never clips into walls.
    this.vmScene = new THREE.Scene();
    this.vmCamera = new THREE.PerspectiveCamera(65, window.innerWidth / window.innerHeight, 0.01, 10);
    this.vmScene.add(new THREE.HemisphereLight(0xffffff, 0x664422, 1.8));
    const vmSun = new THREE.DirectionalLight(0xffffff, 1.8);
    vmSun.position.set(1, 2, 1);
    this.vmScene.add(vmSun);
    this.vm = new ViewModel();
    this.vmScene.add(this.vm.root);

    let saved = null;
    try { saved = JSON.parse(localStorage.getItem('nhf.quality')); } catch {}
    this.autoQuality = saved ? saved.auto !== false : true;
    this.setQuality(saved ? saved.q : 2);

    this.projectiles = new Map(); // id -> mesh
    this.shake = 0;

    window.addEventListener('resize', () => {
      this.camera.aspect = window.innerWidth / window.innerHeight;
      this.camera.updateProjectionMatrix();
      this.vmCamera.aspect = this.camera.aspect;
      this.vmCamera.updateProjectionMatrix();
      this.renderer.setSize(window.innerWidth, window.innerHeight);
    });
  }

  get canvas() { return this.renderer.domElement; }

  // Static map boxes get baked into one mesh per material: a few draw calls instead
  // of hundreds. That's most of the frame-time win on bigger maps.
  buildMap(map) {
    this.mapGroup.traverse((o) => { if (o.isMesh) o.geometry.dispose(); });
    this.mapGroup.clear();
    this.scene.background = new THREE.Color(map.sky);
    this.scene.fog = map.fog ? new THREE.Fog(map.fog[0], map.fog[1], map.fog[2]) : null;
    this.hemi.groundColor.set(map.groundLight || 0x664422); // indoor maps: no brown ceilings
    this.camera.far = map.viewDist || 300;
    this.camera.updateProjectionMatrix();
    const groups = new Map(); // key -> {mat, cast, geos[]}
    const tmp = new THREE.Object3D();
    for (const b of map.boxes) {
      if (b.hidden) continue;
      const kind = b.tag === 'net' ? 'net' : b.tag === 'water' ? 'water' : '';
      const cast = b.tag !== 'floor' && b.tag !== 'ceiling' && b.tag !== 'slab' && b.solid !== false && !kind;
      const key = b.c + ':' + kind + ':' + cast;
      let g = groups.get(key);
      if (!g) {
        const mat = kind === 'net' ? new THREE.MeshLambertMaterial({ color: b.c, transparent: true, opacity: 0.45 })
          : kind === 'water' ? new THREE.MeshLambertMaterial({ color: b.c, transparent: true, opacity: 0.6, depthWrite: false })
          : new THREE.MeshLambertMaterial({ color: b.c });
        g = { mat, cast, kind, geos: [] };
        groups.set(key, g);
      }
      tmp.position.set(...b.p);
      tmp.rotation.set(...(b.r || [0, 0, 0]));
      tmp.scale.set(...b.s);
      tmp.updateMatrix();
      const geo = (b.shape === 'cyl' ? cylGeo : boxGeo).clone();
      geo.applyMatrix4(tmp.matrix);
      g.geos.push(geo);
    }
    for (const g of groups.values()) {
      const m = new THREE.Mesh(mergeGeometries(g.geos), g.mat);
      for (const geo of g.geos) geo.dispose();
      m.castShadow = g.cast;
      m.receiveShadow = g.kind !== 'water';
      if (g.kind) m.renderOrder = 1;
      m.matrixAutoUpdate = false;
      this.mapGroup.add(m);
    }
  }

  // ---------- quality ----------
  // 0 potato (no shadows, low res), 1 normal, 2 pretty. Auto-drops when fps sags.
  setQuality(q, manual = false) {
    q = Math.max(0, Math.min(2, q));
    if (manual) this.autoQuality = false;
    if (q === this.quality) return;
    const hadShadows = this.quality == null || this.quality > 0;
    this.quality = q;
    const dpr = window.devicePixelRatio || 1;
    this.renderer.setPixelRatio(q === 0 ? Math.min(dpr, 0.75) : q === 1 ? Math.min(dpr, 1) : Math.min(dpr, 1.5));
    this.renderer.setSize(window.innerWidth, window.innerHeight);
    const size = q === 2 ? 2048 : 1024;
    if (this.sun.shadow.mapSize.x !== size) {
      this.sun.shadow.mapSize.set(size, size);
      this.sun.shadow.map?.dispose(); this.sun.shadow.map = null;
    }
    this.sun.castShadow = q > 0;
    if (hadShadows !== (q > 0)) {
      // shader programs differ with/without shadows: one-off recompile
      this.scene.traverse((o) => { if (o.material) for (const m of [].concat(o.material)) m.needsUpdate = true; });
    }
    try { localStorage.setItem('nhf.quality', JSON.stringify({ q, auto: this.autoQuality })); } catch {}
  }
  qualityName() { return ['potato', 'normal', 'pretty'][this.quality] + (this.autoQuality ? ' (auto)' : ''); }
  // called every frame with the measured fps
  autoTune(fps, dt) {
    if (!this.autoQuality || !fps) return;
    this.lowFpsTime = fps < 45 ? (this.lowFpsTime || 0) + dt : 0;
    if (this.lowFpsTime > 3 && this.quality > 0) { this.lowFpsTime = 0; this.setQuality(this.quality - 1); }
  }

  // Shadows only matter near you: the shadow camera follows the player in texel-sized steps
  // (so shadow edges don't shimmer), which keeps them sharp on big maps too.
  followShadow(x, z) {
    const sun = this.sun;
    const step = 60 / sun.shadow.mapSize.x * 4;
    const cx = Math.round(x / step) * step, cz = Math.round(z / step) * step;
    sun.position.set(cx + 12, 25, cz + 8);
    sun.target.position.set(cx, 0, cz);
    sun.target.updateMatrixWorld();
  }

  // ---------- players ----------
  addAvatar(info, isLocal) {
    const a = new Avatar(info, isLocal);
    this.avatars.set(info.id, a);
    this.scene.add(a.root);
    return a;
  }
  removeAvatar(id) {
    const a = this.avatars.get(id);
    if (!a) return;
    this.scene.remove(a.root);
    a.dispose();
    this.avatars.delete(id);
  }

  // ---------- projectiles ----------
  setProjectile(id, wIdx, x, y, z, vx = 0, vy = 0, vz = 0) {
    let m = this.projectiles.get(id);
    if (!m) {
      m = makeProjectileMesh(wIdx, id);
      this.scene.add(m);
      this.projectiles.set(id, m);
    }
    m.position.set(x, y, z);
    if (m.userData.kind === 'plunger') {
      // fly cup-first
      _d.set(vx, vy, vz);
      if (_d.lengthSq() > 0.01) m.quaternion.setFromUnitVectors(_fwd, _d.normalize());
    } else { m.rotation.x += 0.25; m.rotation.z += 0.13; }   // everything else tumbles
    m.userData.seen = true;
  }

  // Banana peels on the floor: [[id, x, y, z], ...]
  setPeels(list) {
    if (!this.peels) this.peels = new Map();
    const keep = new Set();
    for (const [id, x, y, z] of list) {
      keep.add(id);
      if (this.peels.has(id)) continue;
      const m = new THREE.Mesh(peelGeo, peelMat);
      m.position.set(x, y + 0.04, z);
      m.rotation.y = (id * 2.4) % (Math.PI * 2);
      m.castShadow = true;
      this.scene.add(m);
      this.peels.set(id, m);
    }
    for (const [id, m] of this.peels) if (!keep.has(id)) { this.scene.remove(m); this.peels.delete(id); }
  }
  sweepProjectiles() {
    for (const [id, m] of this.projectiles) {
      if (!m.userData.seen) { this.scene.remove(m); this.projectiles.delete(id); }
      m.userData.seen = false;
    }
  }

  // Sniper zoom: smoothly change the world camera FOV (the viewmodel keeps its own).
  setZoom(targetFov, dt) {
    const c = this.camera;
    const f = c.fov + (targetFov - c.fov) * Math.min(1, dt * 18);
    if (Math.abs(f - c.fov) > 0.01) { c.fov = Math.abs(f - targetFov) < 0.05 ? targetFov : f; c.updateProjectionMatrix(); }
    return c.fov;
  }

  addShake(a) { this.shake = Math.min(1.2, this.shake + a); }

  render(dt, showViewModel) {
    // camera shake (applied after game code positioned the camera, removed right after)
    let ox = 0, oy = 0;
    if (this.shake > 0.001) {
      ox = (Math.random() - 0.5) * this.shake * 0.25;
      oy = (Math.random() - 0.5) * this.shake * 0.25;
      this.shake *= Math.exp(-dt * 7);
    }
    this.camera.rotation.x += oy; this.camera.rotation.y += ox;
    this.renderer.clear();
    this.renderer.render(this.scene, this.camera);
    this.camera.rotation.x -= oy; this.camera.rotation.y -= ox;
    if (showViewModel) {
      this.renderer.clearDepth();
      this.renderer.render(this.vmScene, this.vmCamera);
    }
  }
}

// ---------- weapon models (all pointing down -Z) ----------
const M = (c, extra = {}) => new THREE.MeshLambertMaterial({ color: c, ...extra });
const mats = {
  steel: M(0x333338), rim: M(0x888890), wood: M(0x7a4a22), yellow: M(0xffd21f), orange: M(0xff8a00),
  red: M(0xff2a2a), black: new THREE.MeshBasicMaterial({ color: 0x000000 }), grey: M(0x777777),
  lime: M(0x5fe03a), white: M(0xfffbe8), pink: M(0xff7fbf),
};
const boxGeo = new THREE.BoxGeometry(1, 1, 1);
const cylGeo = new THREE.CylinderGeometry(0.5, 0.5, 1, 16);

// Tiny stand-in for BufferGeometryUtils.mergeGeometries (indexed position/normal/uv only).
function mergeGeometries(geos) {
  let nv = 0, ni = 0;
  for (const g of geos) { nv += g.attributes.position.count; ni += g.index.count; }
  const pos = new Float32Array(nv * 3), nor = new Float32Array(nv * 3), uv = new Float32Array(nv * 2);
  const idx = nv > 65535 ? new Uint32Array(ni) : new Uint16Array(ni);
  let ov = 0, oi = 0;
  for (const g of geos) {
    pos.set(g.attributes.position.array, ov * 3);
    nor.set(g.attributes.normal.array, ov * 3);
    uv.set(g.attributes.uv.array, ov * 2);
    const src = g.index.array;
    for (let i = 0; i < src.length; i++) idx[oi + i] = src[i] + ov;
    ov += g.attributes.position.count; oi += src.length;
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  out.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  out.setAttribute('uv', new THREE.BufferAttribute(uv, 3 - 1));
  out.setIndex(new THREE.BufferAttribute(idx, 1));
  out.computeBoundingSphere();
  return out;
}
// banana peel lying on the floor: a yellow star of 4 floppy petals
const peelGeo = (() => {
  const g = new THREE.CylinderGeometry(0.28, 0.32, 0.06, 8);
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), z = p.getZ(i), a = Math.atan2(z, x);
    const k = 0.55 + 0.45 * Math.abs(Math.cos(2 * a));
    p.setX(i, x * k); p.setZ(i, z * k);
  }
  g.computeVertexNormals();
  return g;
})();
const peelMat = new THREE.MeshLambertMaterial({ color: 0xffd21f });
const _fwd = new THREE.Vector3(0, 0, -1);
const ballColors = [0xff3b3b, 0xffe03b, 0x3b8bff, 0x3bff6f, 0xff3bf0, 0x3bf7ff];
const ballGeo = new THREE.SphereGeometry(0.15, 12, 10);
const ballMats = ballColors.map((c) => new THREE.MeshLambertMaterial({ color: c }));
function makeProjectileMesh(wIdx, id) {
  let m;
  if (wIdx === 4) {        // plunger
    m = new THREE.Group();
    const stick = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.025, 0.5, 6), mats.wood);
    stick.rotation.x = Math.PI / 2; stick.position.z = 0.15;
    const cup = new THREE.Mesh(new THREE.CylinderGeometry(0.15, 0.08, 0.14, 12), M(0xd4202a));
    cup.rotation.x = -Math.PI / 2; cup.position.z = -0.12;
    m.add(stick, cup);
    m.userData.kind = 'plunger';
  } else if (wIdx === 11) { // bucket
    m = new THREE.Group();
    m.add(new THREE.Mesh(new THREE.CylinderGeometry(0.33, 0.24, 0.45, 14, 1, true), new THREE.MeshLambertMaterial({ color: 0x8f98a3, side: THREE.DoubleSide })));
    const bottom = new THREE.Mesh(new THREE.CircleGeometry(0.24, 14), new THREE.MeshLambertMaterial({ color: 0x8f98a3, side: THREE.DoubleSide }));
    bottom.rotation.x = Math.PI / 2; bottom.position.y = -0.225;
    m.add(bottom);
  } else if (wIdx === 13) { // printer paper
    m = new THREE.Mesh(paperGeo, paperMat);
  } else if (wIdx === 6) { // banana grenade
    m = new THREE.Mesh(new THREE.TorusGeometry(0.16, 0.06, 8, 14, Math.PI * 0.9), mats.yellow);
  } else if (wIdx === 8) { // bouncy ball
    m = new THREE.Mesh(ballGeo, ballMats[id % ballMats.length]);
  } else {
    m = new THREE.Mesh(eggGeo, eggMat);
  }
  m.traverse((o) => { if (o.isMesh) o.castShadow = true; });
  return m;
}
const eggGeo = new THREE.SphereGeometry(0.22, 14, 10).scale(1, 1.3, 1);
const paperGeo = new THREE.BoxGeometry(0.42, 0.01, 0.3);
const paperMat = new THREE.MeshLambertMaterial({ color: 0xffffff });
const eggMat = M(0xfffbe8);

function mesh(geo, mat, x = 0, y = 0, z = 0) {
  const m = new THREE.Mesh(geo, mat);
  m.position.set(x, y, z);
  return m;
}

export function makeWeaponModel(id) {
  const g = new THREE.Group();
  if (id === 'pan') {
    const handle = mesh(new THREE.BoxGeometry(0.06, 0.06, 0.42), mats.wood, 0, 0, 0.12);
    const pan = mesh(new THREE.CylinderGeometry(0.22, 0.2, 0.05, 20), mats.steel, 0, 0, -0.28);
    pan.rotation.x = Math.PI / 2;
    const rim = mesh(new THREE.TorusGeometry(0.215, 0.02, 6, 20), mats.rim, 0, 0, -0.28);
    g.add(handle, pan, rim);
  } else if (id === 'chicken') {
    const barrel = mesh(new THREE.CylinderGeometry(0.05, 0.06, 0.55, 10), mats.grey, 0, 0, -0.1);
    barrel.rotation.x = Math.PI / 2;
    const grip = mesh(new THREE.BoxGeometry(0.07, 0.18, 0.08), mats.wood, 0, -0.11, 0.1);
    grip.rotation.x = 0.3;
    const body = mesh(new THREE.SphereGeometry(0.13, 12, 10), mats.yellow, 0, 0.12, -0.02);
    body.scale.set(0.9, 0.85, 1.5);
    const head = mesh(new THREE.SphereGeometry(0.08, 10, 8), mats.yellow, 0, 0.24, -0.22);
    const beak = mesh(new THREE.ConeGeometry(0.035, 0.1, 6), mats.orange, 0, 0.23, -0.32);
    beak.rotation.x = -Math.PI / 2;
    const comb = mesh(new THREE.BoxGeometry(0.02, 0.06, 0.09), mats.red, 0, 0.32, -0.21);
    const eyeL = mesh(new THREE.SphereGeometry(0.018, 6, 6), mats.black, -0.06, 0.26, -0.27);
    const eyeR = mesh(new THREE.SphereGeometry(0.018, 6, 6), mats.black, 0.06, 0.26, -0.27);
    const legs = mesh(new THREE.BoxGeometry(0.1, 0.02, 0.02), mats.orange, 0, 0.12, 0.2);
    g.add(barrel, grip, body, head, beak, comb, eyeL, eyeR, legs);
    g.userData.muzzle = new THREE.Vector3(0, 0, -0.4);
  } else if (id === 'egg') {
    const tube = mesh(new THREE.CylinderGeometry(0.11, 0.11, 0.75, 14, 1, true), M(0x5fe03a, { side: THREE.DoubleSide }), 0, 0, -0.05);
    tube.rotation.x = Math.PI / 2;
    const b1 = mesh(new THREE.TorusGeometry(0.115, 0.02, 6, 14), mats.orange, 0, 0, -0.35);
    const b2 = mesh(new THREE.TorusGeometry(0.115, 0.02, 6, 14), mats.orange, 0, 0, 0.2);
    const egg = mesh(eggGeo, eggMat, 0, 0, -0.36);
    egg.scale.setScalar(0.42);
    egg.rotation.x = Math.PI / 2;
    egg.name = 'egg';
    const grip = mesh(new THREE.BoxGeometry(0.07, 0.18, 0.08), mats.pink, 0, -0.15, 0.05);
    const sight = mesh(new THREE.BoxGeometry(0.03, 0.06, 0.03), mats.red, 0, 0.14, -0.3);
    g.add(tube, b1, b2, egg, grip, sight);
    g.userData.muzzle = new THREE.Vector3(0, 0, -0.45);
  } else if (id === 'sniper') {
    // Long Boi 3000: absurdly long barrel, a scope with a googly eye in the lens
    const barrel = mesh(new THREE.CylinderGeometry(0.025, 0.03, 1.1, 8), mats.steel, 0, 0, -0.45);
    barrel.rotation.x = Math.PI / 2;
    const body = mesh(new THREE.BoxGeometry(0.09, 0.12, 0.45), M(0x3a5f2a), 0, -0.02, 0.05);
    const stock = mesh(new THREE.BoxGeometry(0.07, 0.15, 0.3), mats.wood, 0, -0.05, 0.38);
    const grip = mesh(new THREE.BoxGeometry(0.06, 0.15, 0.07), mats.wood, 0, -0.13, 0.12);
    grip.rotation.x = 0.3;
    const scope = mesh(new THREE.CylinderGeometry(0.045, 0.045, 0.34, 12), mats.black, 0, 0.1, -0.02);
    scope.rotation.x = Math.PI / 2;
    const lens = mesh(new THREE.CylinderGeometry(0.05, 0.05, 0.02, 14), mats.white, 0, 0.1, -0.2);
    lens.rotation.x = Math.PI / 2;
    const pupil = mesh(new THREE.SphereGeometry(0.022, 8, 6), mats.black, 0.01, 0.09, -0.212);
    const tip = mesh(new THREE.CylinderGeometry(0.04, 0.03, 0.08, 8), mats.red, 0, 0, -1.02);
    tip.rotation.x = Math.PI / 2;
    g.add(barrel, body, stock, grip, scope, lens, pupil, tip);
    g.userData.muzzle = new THREE.Vector3(0, 0, -1.05);
  } else if (id === 'plunger') {
    const tube = mesh(new THREE.CylinderGeometry(0.07, 0.07, 0.6, 10), mats.lime, 0, 0, -0.05);
    tube.rotation.x = Math.PI / 2;
    const stick = mesh(new THREE.CylinderGeometry(0.02, 0.02, 0.4, 6), mats.wood, 0, 0, -0.45);
    stick.rotation.x = Math.PI / 2;
    const cup = mesh(new THREE.CylinderGeometry(0.13, 0.07, 0.12, 12, 1, true), M(0xd4202a, { side: THREE.DoubleSide }), 0, 0, -0.68);
    cup.rotation.x = -Math.PI / 2;
    const grip = mesh(new THREE.BoxGeometry(0.07, 0.16, 0.08), mats.grey, 0, -0.12, 0.1);
    g.add(tube, stick, cup, grip);
    g.userData.muzzle = new THREE.Vector3(0, 0, -0.7);
  } else if (id === 'blower') {
    const body = mesh(new THREE.BoxGeometry(0.22, 0.24, 0.34), mats.orange, 0, 0, 0.08);
    const tube = mesh(new THREE.CylinderGeometry(0.05, 0.08, 0.75, 12), mats.grey, 0, -0.02, -0.45);
    tube.rotation.x = Math.PI / 2;
    const handle = mesh(new THREE.TorusGeometry(0.08, 0.02, 6, 12, Math.PI), mats.black, 0, 0.14, 0.08);
    handle.rotation.y = Math.PI / 2;
    g.add(body, tube, handle);
    g.userData.muzzle = new THREE.Vector3(0, 0, -0.85);
  } else if (id === 'banana') {
    const b = mesh(new THREE.TorusGeometry(0.16, 0.05, 8, 14, Math.PI * 0.9), mats.yellow, 0, 0, -0.2);
    b.rotation.set(0, Math.PI / 2, 0.3);
    const tip = mesh(new THREE.SphereGeometry(0.03, 6, 6), mats.black, 0, 0.16, -0.2);
    const pin = mesh(new THREE.TorusGeometry(0.035, 0.008, 4, 10), mats.rim, 0.05, 0.14, -0.2);
    g.add(b, tip, pin);
    g.userData.muzzle = new THREE.Vector3(0, 0, -0.3);
  } else if (id === 'magnet') {
    const u = mesh(new THREE.TorusGeometry(0.14, 0.05, 8, 16, Math.PI), M(0xe02a2a), 0, 0, -0.35);
    u.rotation.set(Math.PI / 2, 0, 0);
    const t1 = mesh(new THREE.BoxGeometry(0.1, 0.1, 0.1), mats.rim, -0.14, 0, -0.42);
    const t2 = mesh(new THREE.BoxGeometry(0.1, 0.1, 0.1), mats.rim, 0.14, 0, -0.42);
    const body = mesh(new THREE.CylinderGeometry(0.06, 0.06, 0.35, 10), mats.grey, 0, 0, -0.05);
    body.rotation.x = Math.PI / 2;
    const grip = mesh(new THREE.BoxGeometry(0.07, 0.16, 0.08), mats.black, 0, -0.12, 0.08);
    g.add(u, t1, t2, body, grip);
    g.userData.muzzle = new THREE.Vector3(0, 0, -0.5);
  } else if (id === 'ball') {
    for (let i = 0; i < 4; i++) {
      const a = (i / 4) * Math.PI * 2;
      const br = mesh(new THREE.CylinderGeometry(0.025, 0.025, 0.6, 6), mats.steel, Math.cos(a) * 0.05, Math.sin(a) * 0.05, -0.3);
      br.rotation.x = Math.PI / 2;
      g.add(br);
    }
    const hopper = mesh(new THREE.SphereGeometry(0.15, 12, 10), M(0x3bf7ff, { transparent: true, opacity: 0.6 }), 0, 0.17, 0.05);
    for (const [c, x, y] of [[0xff3b3b, -0.05, 0.15], [0xffe03b, 0.05, 0.13], [0x3b8bff, 0, 0.2]]) g.add(mesh(new THREE.SphereGeometry(0.045, 8, 6), M(c), x, y, 0.05));
    const body = mesh(new THREE.BoxGeometry(0.14, 0.12, 0.3), mats.pink, 0, 0, 0.02);
    const grip = mesh(new THREE.BoxGeometry(0.07, 0.16, 0.08), mats.black, 0, -0.13, 0.1);
    g.add(hopper, body, grip);
    g.userData.muzzle = new THREE.Vector3(0, 0, -0.62);
  } else if (id === 'yeet') {
    const barrel = mesh(new THREE.CylinderGeometry(0.2, 0.12, 0.7, 14, 1, true), M(0x8a3bff, { side: THREE.DoubleSide }), 0, 0, -0.25);
    barrel.rotation.x = -Math.PI / 2;
    const ring = mesh(new THREE.TorusGeometry(0.2, 0.03, 6, 16), mats.yellow, 0, 0, -0.6);
    const back = mesh(new THREE.SphereGeometry(0.14, 12, 10), M(0x8a3bff), 0, 0, 0.12);
    const grip = mesh(new THREE.BoxGeometry(0.07, 0.18, 0.08), mats.black, 0, -0.16, 0.1);
    g.add(barrel, ring, back, grip);
    g.userData.muzzle = new THREE.Vector3(0, 0, -0.6);
  } else if (id === 'bucket') {
    const mat = new THREE.MeshLambertMaterial({ color: 0x8f98a3, side: THREE.DoubleSide });
    const b = mesh(new THREE.CylinderGeometry(0.17, 0.12, 0.26, 14, 1, true), mat, 0, 0.02, -0.15);
    const bottom = mesh(new THREE.CircleGeometry(0.12, 14), mat, 0, -0.11, -0.15);
    bottom.rotation.x = Math.PI / 2;
    const handle = mesh(new THREE.TorusGeometry(0.17, 0.01, 4, 16, Math.PI), mats.black, 0, 0.15, -0.15);
    g.add(b, bottom, handle);
    g.userData.muzzle = new THREE.Vector3(0, 0.1, -0.3);
  } else if (id === 'rename') {
    const body = mesh(new THREE.BoxGeometry(0.1, 0.12, 0.3), M(0x2ad4c4), 0, 0, -0.08);
    const coil = mesh(new THREE.CylinderGeometry(0.06, 0.06, 0.14, 10), mats.yellow, 0, 0, -0.26);
    coil.rotation.x = Math.PI / 2;
    const tip = mesh(new THREE.SphereGeometry(0.055, 10, 8), new THREE.MeshBasicMaterial({ color: 0x7dff5a }), 0, 0, -0.35);
    const grip = mesh(new THREE.BoxGeometry(0.07, 0.17, 0.08), mats.black, 0, -0.12, 0.04);
    grip.rotation.x = 0.25;
    const sticker = mesh(new THREE.BoxGeometry(0.105, 0.06, 0.12), mats.white, 0, 0.035, -0.06);
    g.add(body, coil, tip, grip, sticker);
    g.userData.muzzle = new THREE.Vector3(0, 0, -0.38);
  } else if (id === 'sticky') {
    const body = mesh(new THREE.BoxGeometry(0.08, 0.1, 0.28), mats.pink, 0, 0, -0.08);
    const grip = mesh(new THREE.BoxGeometry(0.07, 0.17, 0.08), mats.pink, 0, -0.12, 0.05);
    grip.rotation.x = 0.25;
    const pad = mesh(new THREE.BoxGeometry(0.12, 0.02, 0.12), mats.yellow, 0, 0.07, -0.05);
    g.add(body, grip, pad);
    g.userData.muzzle = new THREE.Vector3(0, 0, -0.25);
  }
  g.traverse((o) => { if (o.isMesh) o.castShadow = true; });
  return g;
}

// Mystery crates: a purple box with question marks on it, wobbling suspiciously.
const crateTex = (() => {
  const c = document.createElement('canvas'); c.width = c.height = 128;
  const g = c.getContext('2d');
  g.fillStyle = '#8a3bff'; g.fillRect(0, 0, 128, 128);
  g.strokeStyle = '#ffe03b'; g.lineWidth = 10; g.strokeRect(5, 5, 118, 118);
  g.font = 'bold 92px sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
  g.lineWidth = 8; g.strokeStyle = '#000'; g.strokeText('?', 64, 70);
  g.fillStyle = '#ffe03b'; g.fillText('?', 64, 70);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
})();
const crateGeo = new THREE.BoxGeometry(0.9, 0.9, 0.9);
const crateMat = new THREE.MeshLambertMaterial({ map: crateTex });
export class Crates {
  constructor(scene) { this.scene = scene; this.items = []; this.t = 0; }
  build(list) {
    for (const it of this.items) this.scene.remove(it);
    this.items = list.map((c) => {
      const m = new THREE.Mesh(crateGeo, crateMat);
      m.castShadow = true;
      m.position.set(c.p[0], c.p[1] + 0.6, c.p[2]);
      m.userData.baseY = c.p[1] + 0.6;
      this.scene.add(m);
      return m;
    });
  }
  setState(arr) { this.items.forEach((m, i) => { m.visible = !!arr[i]; }); }
  update(dt) {
    this.t += dt;
    for (const m of this.items) {
      m.rotation.y = this.t * 0.8;
      m.rotation.z = Math.sin(this.t * 7) * 0.06;     // it's... shaking?
      m.position.y = m.userData.baseY + Math.abs(Math.sin(this.t * 2)) * 0.15;
    }
  }
}

// Medkits: a white first-aid box with a red cross, bobbing on the spot.
const kitBoxGeo = new THREE.BoxGeometry(0.6, 0.4, 0.45);
const kitBoxMat = new THREE.MeshLambertMaterial({ color: 0xffffff });
const kitCrossMat = new THREE.MeshBasicMaterial({ color: 0xff2a2a });
const kitBarH = new THREE.BoxGeometry(0.3, 0.1, 0.47);
const kitBarV = new THREE.BoxGeometry(0.1, 0.3, 0.47);
export class Medkits {
  constructor(scene) { this.scene = scene; this.items = []; this.t = 0; }
  build(list) {
    for (const it of this.items) this.scene.remove(it);
    this.items = list.map((m, i) => {
      const g = new THREE.Group();
      const box = new THREE.Mesh(kitBoxGeo, kitBoxMat);
      box.castShadow = true;
      g.add(box, new THREE.Mesh(kitBarH, kitCrossMat), new THREE.Mesh(kitBarV, kitCrossMat));
      g.position.set(m.p[0], m.p[1] + 0.5, m.p[2]);
      g.userData.phase = i * 1.3;
      this.scene.add(g);
      return g;
    });
  }
  setState(arr) { this.items.forEach((g, i) => { g.visible = !!arr[i]; }); }
  update(dt) {
    this.t += dt;
    for (const g of this.items) {
      g.rotation.y = this.t * 1.2 + g.userData.phase;
      g.position.y = g.userData.baseY ?? (g.userData.baseY = g.position.y);
      g.position.y = g.userData.baseY + Math.sin(this.t * 2.2 + g.userData.phase) * 0.1;
    }
  }
}

// Weapon pedestals: a little podium with the weapon spinning above it.
const pedBaseGeo = new THREE.CylinderGeometry(0.45, 0.55, 0.5, 16);
const pedBaseMat = new THREE.MeshLambertMaterial({ color: 0xffe03b });
const pedRingGeo = new THREE.TorusGeometry(0.5, 0.04, 6, 24);
const pedRingMat = new THREE.MeshBasicMaterial({ color: 0xff3bf0 });
export class Pedestals {
  constructor(scene) { this.scene = scene; this.items = []; this.t = 0; }
  build(list) {
    for (const it of this.items) this.scene.remove(it.root);
    this.items = list.map((pd) => {
      const root = new THREE.Group();
      root.position.set(pd.p[0], pd.p[1], pd.p[2]);
      const base = new THREE.Mesh(pedBaseGeo, pedBaseMat);
      base.position.y = 0.25; base.castShadow = true;
      const ring = new THREE.Mesh(pedRingGeo, pedRingMat);
      ring.rotation.x = Math.PI / 2; ring.position.y = 0.52;
      const w = makeWeaponModel(pd.w);
      w.scale.setScalar(1.4);
      w.position.y = 1.15;
      root.add(base, ring, w);
      this.scene.add(root);
      return { root, w, ring, pd };
    });
  }
  setState(arr) { this.items.forEach((it, i) => { it.w.visible = !!arr[i]; it.ring.visible = !!arr[i]; }); }
  update(dt) {
    this.t += dt;
    for (const it of this.items) {
      it.w.rotation.y = this.t * 1.5;
      it.w.position.y = 1.15 + Math.sin(this.t * 2.5) * 0.08;
    }
  }
}

// First-person hands-free weapon view with kick / swing / swap / bob animation.
class ViewModel {
  constructor() {
    this.root = new THREE.Group();
    this.holder = new THREE.Group();
    this.root.add(this.holder);
    this.models = {};
    for (const id of ['chicken', 'egg', 'sniper', 'plunger', 'blower', 'banana', 'magnet', 'ball', 'yeet', 'sticky', 'bucket', 'rename']) {
      const m = makeWeaponModel(id);
      m.visible = false;
      this.holder.add(m);
      this.models[id] = m;
    }
    this.pan = makeWeaponModel('pan');
    this.pan.visible = false;
    this.root.add(this.pan);
    this.current = null;
    this.kick = 0; this.swing = 1; this.swap = 0; this.bobT = 0; this.eggReload = 1;
  }
  setWeapon(id) {
    if (id === this.current) return;
    if (this.current) this.swap = 1;
    this.current = id;
    for (const [k, m] of Object.entries(this.models)) m.visible = k === id;
  }
  fire(id) {
    this.kick = { chicken: 1, sniper: 1.3, yeet: 1.6, blower: 0.15, magnet: 0.1, ball: 0.25, sticky: 0.4, rename: 0.5, bucket: 1.1 }[id] ?? 0.7;
    if (id === 'egg') this.eggReload = 0;
  }
  melee() { this.swing = 0; }
  update(dt, speed, airborne) {
    this.kick *= Math.exp(-dt * 9);
    this.swap = Math.max(0, this.swap - dt * 4);
    this.eggReload = Math.min(1, this.eggReload + dt * 0.9);
    this.bobT += dt * (airborne ? 0 : speed * 1.4);
    const bob = Math.min(1, speed / 8);
    const bx = Math.sin(this.bobT) * 0.02 * bob, by = Math.abs(Math.cos(this.bobT)) * 0.02 * bob;
    this.holder.position.set(0.3 + bx, -0.32 + by - this.swap * 0.4 - (this.swing < 1 ? 0.15 : 0), -0.6 + this.kick * 0.15);
    this.holder.rotation.set(this.kick * 0.5, 0, 0);
    const egg = this.models.egg.getObjectByName('egg');
    if (egg) egg.visible = this.eggReload > 0.85;

    // pan swing: wind up from the left, smack across the middle, disappear
    if (this.swing < 1) {
      this.swing = Math.min(1, this.swing + dt * 3.2);
      const t = this.swing;
      const arc = t < 0.25 ? -0.6 * (t / 0.25) : -0.6 + 2.0 * Math.min(1, (t - 0.25) / 0.3);
      this.pan.visible = true;
      this.pan.position.set(-0.15 + arc * 0.25, -0.25 - Math.max(0, t - 0.6) * 0.8, -0.55);
      this.pan.rotation.set(-0.3, -arc * 1.2, 0.6 - arc * 0.8);
    } else this.pan.visible = false;
  }
}

// A coloured capsule with googly eyes and a name tag. Peak character design.
const capsuleGeo = new THREE.CapsuleGeometry(PLAYER.radius, PLAYER.halfHeight * 2, 6, 12);
const eyeGeo = new THREE.SphereGeometry(0.15, 14, 10);
const pupilGeo = new THREE.SphereGeometry(0.07, 10, 8);
const eyeMat = new THREE.MeshLambertMaterial({ color: 0xffffff });
const pupilMat = new THREE.MeshBasicMaterial({ color: 0x000000 });
const mouthGeo = new THREE.TorusGeometry(0.11, 0.025, 6, 12, Math.PI);
const mouthMat = new THREE.MeshBasicMaterial({ color: 0x220000 });
const limbGeo = new THREE.CapsuleGeometry(0.09, 0.4, 4, 8);
const _q = new THREE.Quaternion(), _e = new THREE.Euler();
const _up = new THREE.Vector3(0, 1, 0), _d = new THREE.Vector3();
const laserGeo = new THREE.CylinderGeometry(0.012, 0.012, 1, 4, 1, true);
const laserMat = new THREE.MeshBasicMaterial({ color: 0xff2020, transparent: true, opacity: 0.55, depthWrite: false });
const glintMat = new THREE.SpriteMaterial({ map: makeGlintTexture(), color: 0xffffff, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending });
function makeGlintTexture() {
  const c = document.createElement('canvas'); c.width = c.height = 64;
  const g = c.getContext('2d');
  const r = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  r.addColorStop(0, 'rgba(255,255,255,1)'); r.addColorStop(0.25, 'rgba(255,240,200,0.8)'); r.addColorStop(1, 'rgba(255,200,120,0)');
  g.fillStyle = r; g.fillRect(0, 0, 64, 64);
  g.fillStyle = 'rgba(255,255,255,0.9)'; g.fillRect(30, 0, 4, 64); g.fillRect(0, 30, 64, 4);
  return new THREE.CanvasTexture(c);
}

class Avatar {
  constructor(info, isLocal) {
    this.id = info.id;
    this.isLocal = isLocal;
    this.root = new THREE.Group();
    this.body = new THREE.Group();          // squash & stretch lives here
    this.root.add(this.body);
    this.mat = new THREE.MeshLambertMaterial({ color: info.color });
    const cap = new THREE.Mesh(capsuleGeo, this.mat);
    cap.castShadow = true;
    this.body.add(cap);

    // face group pitches with the look direction a little
    this.face = new THREE.Group();
    this.face.position.y = PLAYER.eyeOffset - 0.05;
    this.body.add(this.face);
    this.pupils = [];
    for (const side of [-1, 1]) {
      const eye = new THREE.Mesh(eyeGeo, eyeMat);
      eye.position.set(side * 0.15, 0, -PLAYER.radius + 0.05);
      this.face.add(eye);
      const pupil = new THREE.Mesh(pupilGeo, pupilMat);
      pupil.position.set(side * 0.15, -0.03, -PLAYER.radius - 0.08);
      this.face.add(pupil);
      // googly physics: each pupil is a little spring
      this.pupils.push({ mesh: pupil, base: pupil.position.clone(), off: new THREE.Vector2(), vel: new THREE.Vector2() });
    }
    const mouth = new THREE.Mesh(mouthGeo, mouthMat);
    mouth.position.set(0, -0.25, -PLAYER.radius + 0.02);
    mouth.rotation.z = Math.PI;
    this.face.add(mouth);

    this.name = info.name;
    this.color = info.color;
    this.tag = makeNameTag(info.name, info.color);
    this.tagY = PLAYER.halfHeight + PLAYER.radius + 0.45;
    this.tag.position.y = this.tagY;
    this.root.add(this.tag);

    // bullying decorations: hat tower, doodles, signs, buckets...
    this.deco = new THREE.Group();          // sits on top of the head, follows squash & ragdoll
    this.deco.position.y = HEAD_TOP - 0.08;
    this.body.add(this.deco);
    this.marks = new THREE.Group();
    this.face.add(this.marks);
    this.lookKey = '';
    this.alias = '';
    this.emoteN = 0; this.emoteT = 0;

    this.weaponId = null;
    this.weapon = null;
    this.handPan = makeWeaponModel('pan');
    this.handPan.scale.setScalar(0.9);
    this.handPan.visible = false;
    this.handPan.position.set(-0.5, -0.2, -0.3);
    this.face.add(this.handPan);
    this.swingT = 1;
    this.kickT = 0;
    this.body.rotation.order = 'YXZ';

    this.dizzy = new THREE.Group();
    for (let i = 0; i < 3; i++) {
      const st = new THREE.Sprite(starMat);
      st.scale.setScalar(0.3);
      st.position.set(Math.cos((i / 3) * Math.PI * 2) * 0.45, 0, Math.sin((i / 3) * Math.PI * 2) * 0.45);
      this.dizzy.add(st);
    }
    this.dizzy.visible = false;
    this.root.add(this.dizzy);

    // noodle limbs: only exist while flopping
    this.limbs = [];
    for (let i = 0; i < 4; i++) {
      const l = new THREE.Mesh(limbGeo, this.mat);
      l.castShadow = true;
      l.visible = false;
      this.root.add(l);
      this.limbs.push(l);
    }
    this.rag = null;
    this.getUp = 0;
    this.lastRagQuat = new THREE.Quaternion();

    this.setLocalVisible(!isLocal);
    this.lastVel = new THREE.Vector3();
    this.squash = 0;
  }

  setWeapon(id) {
    if (id === this.weaponId) return;
    if (this.weapon) this.face.remove(this.weapon);
    this.weaponId = id;
    this.weapon = makeWeaponModel(id);
    this.weapon.scale.setScalar(1.3);
    this.weapon.position.set(0.48, -0.25, -0.35);
    this.face.add(this.weapon);
  }
  swing() { this.swingT = 0; }
  kick() { this.kickT = 1; }
  spin() { this.spinT = 1; }   // slipped on a banana: twirl

  // Scoped snipers show a red laser + a lens glint, so everyone knows who to fear.
  setLaser(on, from, dir, length) {
    if (!on) { if (this.laser) this.laser.visible = this.glint.visible = false; return; }
    if (!this.laser) {
      this.laser = new THREE.Mesh(laserGeo, laserMat);
      this.glint = new THREE.Sprite(glintMat);
      this.glint.scale.setScalar(0.7);
      this.laser.frustumCulled = false;
      this.root.parent.add(this.laser, this.glint);
    }
    this.laser.visible = this.glint.visible = true;
    this.laser.position.set(from.x + dir.x * length / 2, from.y + dir.y * length / 2, from.z + dir.z * length / 2);
    this.laser.scale.set(1, length, 1);
    this.laser.quaternion.setFromUnitVectors(_up, _d.set(dir.x, dir.y, dir.z));
    this.glint.position.set(from.x + dir.x * 0.6, from.y + dir.y * 0.6, from.z + dir.z * 0.6);
    this.glint.material.rotation += 0.05;
  }

  setName(name, color) {
    const vis = this.tag.visible;
    this.root.remove(this.tag);
    this.tag.material.map.dispose();
    this.tag = makeNameTag(name, color);
    this.tag.position.y = this.tagY;
    this.tag.visible = vis;
    this.root.add(this.tag);
  }

  /** look: { hats:[types], marks:[types], alias, flags (LF), nemesis: bool (they're MY nemesis) } */
  setLooks(look) {
    const key = JSON.stringify(look);
    if (key === this.lookKey) return;
    this.lookKey = key;
    // hats (+ bucket underneath, + underdog crown on top)
    for (const c of [...this.deco.children]) this.deco.remove(c);
    let y = 0;
    if (look.flags & LF.BUCKET) {
      const b = makeBucket();
      b.position.y = 0.1;
      this.deco.add(b);
      y += 0.42;
    }
    const stack = makeHatStack(look.hats || []);
    stack.position.y = y;
    this.deco.add(stack);
    this.hatStack = stack;
    y += stack.userData.h;
    if (look.flags & LF.UNDERDOG) {
      const c = makeCrown();
      c.position.y = y;
      this.deco.add(c);
      y += c.userData.h;
    }
    this.towerH = y;
    // doodles on the face
    for (const c of [...this.marks.children]) this.marks.remove(c);
    for (const m of look.marks || []) this.marks.add(makeMark(m));
    if (look.flags & LF.PLUNGER) this.marks.add(makeFacePlunger());
    // KICK ME sign on the back
    if ((look.flags & LF.SIGN) && !this.sign) { this.sign = makeKickMeSign(); this.body.add(this.sign); }
    else if (!(look.flags & LF.SIGN) && this.sign) { this.body.remove(this.sign); this.sign = null; }
    // name tag: renamed people get the new name (in quotes, so it's obvious)
    this.tagY = HEAD_TOP - 0.08 + y + 0.4;
    if ((look.alias || '') !== this.alias) {
      this.alias = look.alias || '';
      this.setName(this.alias ? `"${this.alias}"` : this.name, this.color);
    }
    this.tag.position.y = this.tagY;
    // floating labels
    if ((look.flags & LF.UNDERDOG) && !this.udLabel) { this.udLabel = makeUnderdogLabel(); this.root.add(this.udLabel); }
    else if (!(look.flags & LF.UNDERDOG) && this.udLabel) { this.root.remove(this.udLabel); this.udLabel = null; }
    if (look.nemesis && !this.nemLabel) { this.nemLabel = makeNemesisLabel(); this.root.add(this.nemLabel); }
    else if (!look.nemesis && this.nemLabel) { this.root.remove(this.nemLabel); this.nemLabel = null; }
    let ly = this.tagY + 0.32;
    if (this.udLabel) { this.udLabel.position.y = ly; ly += 0.3; }
    if (this.nemLabel) this.nemLabel.position.y = ly;
  }

  // Match roles: bomb on the head (Hot Potato), JUGGERNAUT / KING labels
  setRole(bomb, jug, king) {
    if (bomb && !this.bomb) { this.bomb = makeBomb(); this.deco.add(this.bomb); }
    else if (!bomb && this.bomb) { this.deco.remove(this.bomb); this.bomb = null; }
    if (this.bomb) {
      this.bomb.position.y = this.towerH || 0;
      const sp = this.bomb.userData.spark;
      sp.scale.setScalar(0.7 + Math.random() * 0.8);
    }
    if (jug && !this.jugLabel) { this.jugLabel = makeJugLabel(); this.root.add(this.jugLabel); }
    else if (!jug && this.jugLabel) { this.root.remove(this.jugLabel); this.jugLabel = null; }
    if (king && !this.kingLabel) { this.kingLabel = makeKingLabel(); this.root.add(this.kingLabel); }
    else if (!king && this.kingLabel) { this.root.remove(this.kingLabel); this.kingLabel = null; }
    const y = this.tagY + 0.32 + (this.udLabel ? 0.3 : 0) + (this.nemLabel ? 0.3 : 0);
    if (this.jugLabel) { this.jugLabel.position.y = y; this.jugLabel.visible = !this.isLocal && this.root.visible; }
    if (this.kingLabel) { this.kingLabel.position.y = y + (this.jugLabel ? 0.3 : 0); this.kingLabel.visible = !this.isLocal && this.root.visible; }
  }

  // taunts: 1 crouch-spam, 2 dance, 3 slow clap, 4 horn
  emote(n) {
    this.emoteN = n;
    this.emoteT = [0, 1.6, 2.4, 2.4, 1.0][n] || 1;
    if (n === 3 && !this.hands) { this.hands = makeHands(this.mat); this.face.add(this.hands); }
    if (n === 4 && !this.horn) { this.horn = makeHorn(); this.horn.position.set(0.2, -0.2, -0.55); this.face.add(this.horn); }
  }

  setLocalVisible(v) {
    this.body.visible = v;
    this.tag.visible = v && !this.isLocal;
    if (this.udLabel) this.udLabel.visible = v && !this.isLocal;
    for (const l of this.limbs) l.visible = v && !!this.rag;
  }

  /** pos: {x,y,z}, vel: {x,y,z}, yaw, pitch, flags, dt */
  update(pos, vel, yaw, pitch, flags, dt) {
    this.root.position.set(pos.x, pos.y, pos.z);
    this.spinT = Math.max(0, (this.spinT || 0) - dt * 1.4);
    this.body.rotation.set(0, yaw + (1 - this.spinT) * Math.PI * 4 * (this.spinT > 0 ? 1 : 0), 0);
    this.face.rotation.x = pitch * 0.35;

    const dead = (flags & PF.DEAD) !== 0;
    const flopping = dead || (flags & PF.RAGDOLL) !== 0;
    this.dizzy.visible = flopping;
    if (flopping) this.dizzy.rotation.y += dt * 4;
    this.tag.visible = !this.isLocal && !dead && this.body.visible;
    if (this.udLabel) this.udLabel.visible = this.tag.visible;
    if (this.nemLabel) this.nemLabel.visible = !this.isLocal && !dead && this.root.visible;

    if (this.rag) {
      // the physics ragdoll drives everything
      const t = this.rag.torso.translation(), r = this.rag.torso.rotation();
      this.root.position.set(t.x, t.y, t.z);
      this.body.quaternion.set(r.x, r.y, r.z, r.w);
      this.body.scale.set(1, 1, 1);
      this.body.position.set(0, 0, 0);
      this.face.rotation.x = 0;
      this.lastRagQuat.copy(this.body.quaternion);
      this.rag.limbs.forEach((l, i) => {
        const p = l.body.translation(), q = l.body.rotation();
        const m = this.limbs[i];
        m.visible = this.body.visible;
        m.position.set(p.x - t.x, p.y - t.y, p.z - t.z);
        m.quaternion.set(q.x, q.y, q.z, q.w);
      });
      this.dizzy.position.set(0, PLAYER.halfHeight + PLAYER.radius + 0.2, 0);
      if (this.weapon) this.weapon.visible = false;
      this.handPan.visible = false;
      if (this.hands) this.hands.visible = false;
      if (this.horn) this.horn.visible = false;
      const lv = this.rag.torso.linvel();
      this.wobblePupils({ x: lv.x, y: lv.y, z: lv.z }, 0, dt);
      return;
    }
    for (const m of this.limbs) m.visible = false;
    this.dizzy.position.set(0, PLAYER.halfHeight + PLAYER.radius + 0.2, 0);

    // held weapon kick + pan swing
    this.kickT *= Math.exp(-dt * 10);
    if (this.weapon) { this.weapon.rotation.x = this.kickT * 0.6; this.weapon.visible = this.swingT >= 1; }
    if (this.swingT < 1) {
      this.swingT = Math.min(1, this.swingT + dt * 3.2);
      this.handPan.visible = true;
      this.handPan.rotation.y = -1.2 + this.swingT * 2.6;
      this.handPan.position.x = -0.5 + this.swingT * 0.8;
    } else this.handPan.visible = false;

    // squash on landing, stretch when flying up, crouch = squish
    const crouch = (flags & PF.CROUCH) !== 0;
    const landed = this.lastVel.y < -6 && vel.y > -1;
    if (landed) this.squash = Math.min(0.45, -this.lastVel.y * 0.03);
    this.squash *= Math.exp(-dt * 10);
    const stretch = Math.max(-0.15, Math.min(0.2, vel.y * 0.02));
    let sy = 1 + stretch - this.squash;
    if (crouch) sy *= 0.72;
    const sxz = 1 / Math.sqrt(Math.max(0.4, sy));
    this.body.scale.set(sxz, sy, sxz);
    this.body.position.y = crouch ? -0.25 : 0;

    // just got up from a ragdoll: blend from the flopped pose back to upright
    if (this.getUp > 0) {
      this.getUp = Math.max(0, this.getUp - dt);
      const k = 1 - this.getUp / 0.3;
      _q.setFromEuler(_e.set(0, yaw, 0, 'YXZ'));
      this.body.quaternion.slerpQuaternions(this.lastRagQuat, _q, k * k * (3 - 2 * k));
    }
    this.updateEmote(dt);
    this.updateDeco(vel, dt);
    this.wobblePupils(vel, yaw, dt);
  }

  updateEmote(dt) {
    if (this.hands) this.hands.visible = false;
    if (this.horn) this.horn.visible = false;
    if (this.emoteT <= 0) return;
    this.emoteT = Math.max(0, this.emoteT - dt);
    const t = this.emoteT;
    if (this.emoteN === 1) {           // crouch spam
      const d = (Math.sin(t * 22) + 1) / 2;
      this.body.scale.y *= 1 - d * 0.3;
      this.body.position.y -= d * 0.28;
    } else if (this.emoteN === 2) {    // a deeply silly dance
      this.body.rotation.y += t * 9;
      this.body.rotation.z = Math.sin(t * 14) * 0.25;
      this.body.position.y += Math.abs(Math.sin(t * 9)) * 0.3;
    } else if (this.emoteN === 3) {    // slow... clap
      this.hands.visible = this.body.visible;
      const c = Math.pow(Math.abs(Math.cos(t * Math.PI / 0.6)), 6);
      this.hands.getObjectByName('l').position.x = -0.05 - (1 - c) * 0.2;
      this.hands.getObjectByName('r').position.x = 0.05 + (1 - c) * 0.2;
    } else if (this.emoteN === 4) {    // honk
      this.horn.visible = this.body.visible;
      const sq = 1 - Math.abs(Math.sin(t * 9)) * 0.45;
      this.horn.getObjectByName('bulb').scale.set(1 / sq, sq, 1 / sq);
    }
  }

  updateDeco(vel, dt) {
    // hat towers sway when you move, and propellers spin
    if (this.hatStack) {
      const n = this.hatStack.children.length;
      const sway = Math.min(0.25, 0.012 * n);
      this.hatStack.rotation.x = Math.max(-sway, Math.min(sway, -this.lastVel.z * 0.004 * n));
      this.hatStack.rotation.z = Math.max(-sway, Math.min(sway, this.lastVel.x * 0.004 * n));
      this.propT = (this.propT || 0) + dt * (6 + Math.hypot(vel.x, vel.z) * 3);
      for (const h of this.hatStack.children) { const pr = h.getObjectByName('prop'); if (pr) pr.rotation.y = this.propT; }
    }
  }

  wobblePupils(vel, yaw, dt) {
    if (dt <= 0) return;
    // googly eyes: pupils lag behind acceleration
    const ax = (vel.x - this.lastVel.x) / Math.max(dt, 1e-3);
    const ay = (vel.y - this.lastVel.y) / Math.max(dt, 1e-3);
    const az = (vel.z - this.lastVel.z) / Math.max(dt, 1e-3);
    const cy = Math.cos(yaw), sny = Math.sin(yaw);
    const localX = ax * cy - az * sny;
    for (const p of this.pupils) {
      p.vel.x += (-p.off.x * 120 - localX * 0.004) * dt;
      p.vel.y += (-p.off.y * 120 - ay * 0.004 - 2) * dt;
      p.vel.multiplyScalar(Math.exp(-dt * 4));
      p.off.addScaledVector(p.vel, dt);
      if (p.off.length() > 0.07) p.off.setLength(0.07);
      p.mesh.position.set(p.base.x + p.off.x, p.base.y + p.off.y, p.base.z);
    }
    this.lastVel.set(vel.x, vel.y, vel.z);
  }

  dispose() {
    if (this.laser) this.laser.parent?.remove(this.laser, this.glint);
    this.mat.dispose();
    this.tag.material.map.dispose();
    this.tag.material.dispose();
  }
}

const starMat = new THREE.SpriteMaterial({ map: makeStarTexture(), depthWrite: false });

export function makeStarTexture(color = '#ffe03b') {
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const g = c.getContext('2d');
  g.translate(32, 32);
  g.beginPath();
  for (let i = 0; i < 10; i++) {
    const r = i % 2 ? 12 : 28, a = (i / 10) * Math.PI * 2 - Math.PI / 2;
    g.lineTo(Math.cos(a) * r, Math.sin(a) * r);
  }
  g.closePath();
  g.fillStyle = color; g.fill();
  g.lineWidth = 4; g.strokeStyle = '#000'; g.stroke();
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

function makeNameTag(name, color) {
  const c = document.createElement('canvas');
  c.width = 256; c.height = 64;
  const g = c.getContext('2d');
  g.font = 'bold 34px "Comic Sans MS", "Chalkboard SE", sans-serif';
  g.textAlign = 'center'; g.textBaseline = 'middle';
  const w = Math.min(250, g.measureText(name).width + 24);
  g.fillStyle = 'rgba(0,0,0,0.55)';
  g.beginPath(); g.roundRect(128 - w / 2, 8, w, 48, 14); g.fill();
  g.lineWidth = 5; g.strokeStyle = '#000'; g.strokeText(name, 128, 33);
  g.fillStyle = color; g.fillText(name, 128, 33);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  const mat = new THREE.SpriteMaterial({ map: tex, depthWrite: false });
  const s = new THREE.Sprite(mat);
  s.scale.set(1.6, 0.4, 1);
  return s;
}
