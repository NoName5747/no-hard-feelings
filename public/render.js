// three.js scene: the map, the dumb-looking players and the camera.
import * as THREE from 'three';
import { PLAYER } from '/shared/constants.js';
import { PF } from '/shared/protocol.js';

export class Renderer {
  constructor(container) {
    this.renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.5));
    this.renderer.setSize(window.innerWidth, window.innerHeight);
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    container.appendChild(this.renderer.domElement);

    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(80, window.innerWidth / window.innerHeight, 0.05, 300);
    this.camera.rotation.order = 'YXZ';
    this.scene.add(this.camera);

    const hemi = new THREE.HemisphereLight(0xffffff, 0x664422, 1.6);
    this.scene.add(hemi);
    const sun = new THREE.DirectionalLight(0xffffff, 2.2);
    sun.position.set(12, 25, 8);
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    const sc = sun.shadow.camera;
    sc.left = -30; sc.right = 30; sc.top = 30; sc.bottom = -30; sc.near = 1; sc.far = 80;
    sun.shadow.bias = -0.0005;
    this.scene.add(sun);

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

  buildMap(map) {
    this.mapGroup.clear();
    this.scene.background = new THREE.Color(map.sky);
    if (map.fog) this.scene.fog = new THREE.Fog(map.fog[0], map.fog[1], map.fog[2]);
    const geo = new THREE.BoxGeometry(1, 1, 1);
    const mats = new Map();
    for (const b of map.boxes) {
      const key = b.c + (b.tag === 'net' ? ':net' : '');
      let mat = mats.get(key);
      if (!mat) {
        mat = b.tag === 'net'
          ? new THREE.MeshLambertMaterial({ color: b.c, transparent: true, opacity: 0.45 })
          : new THREE.MeshLambertMaterial({ color: b.c });
        mats.set(key, mat);
      }
      const m = new THREE.Mesh(geo, mat);
      m.position.set(...b.p);
      m.scale.set(...b.s);
      if (b.r) m.rotation.set(...b.r);
      m.castShadow = b.tag !== 'floor' && b.solid !== false;
      m.receiveShadow = true;
      m.matrixAutoUpdate = false;
      m.updateMatrix();
      this.mapGroup.add(m);
    }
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
  setProjectile(id, wIdx, x, y, z, vx, vy, vz) {
    let m = this.projectiles.get(id);
    if (!m) {
      m = new THREE.Mesh(eggGeo, eggMat);
      m.castShadow = true;
      this.scene.add(m);
      this.projectiles.set(id, m);
    }
    m.position.set(x, y, z);
    // eggs tumble because of course they do
    m.rotation.x += 0.25; m.rotation.z += 0.13;
    m.userData.seen = true;
  }
  sweepProjectiles() {
    for (const [id, m] of this.projectiles) {
      if (!m.userData.seen) { this.scene.remove(m); this.projectiles.delete(id); }
      m.userData.seen = false;
    }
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
const eggGeo = new THREE.SphereGeometry(0.22, 14, 10).scale(1, 1.3, 1);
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
  }
  g.traverse((o) => { if (o.isMesh) o.castShadow = true; });
  return g;
}

// First-person hands-free weapon view with kick / swing / swap / bob animation.
class ViewModel {
  constructor() {
    this.root = new THREE.Group();
    this.holder = new THREE.Group();
    this.root.add(this.holder);
    this.models = {};
    for (const id of ['chicken', 'egg']) {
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
    this.kick = id === 'chicken' ? 1 : 0.7;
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

    this.tag = makeNameTag(info.name, info.color);
    this.tag.position.y = PLAYER.halfHeight + PLAYER.radius + 0.45;
    this.root.add(this.tag);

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

  setName(name, color) {
    this.root.remove(this.tag);
    this.tag.material.map.dispose();
    this.tag = makeNameTag(name, color);
    this.tag.position.y = PLAYER.halfHeight + PLAYER.radius + 0.45;
    this.root.add(this.tag);
  }

  setLocalVisible(v) {
    this.body.visible = v;
    this.tag.visible = v && !this.isLocal;
    for (const l of this.limbs) l.visible = v && !!this.rag;
  }

  /** pos: {x,y,z}, vel: {x,y,z}, yaw, pitch, flags, dt */
  update(pos, vel, yaw, pitch, flags, dt) {
    this.root.position.set(pos.x, pos.y, pos.z);
    this.body.rotation.set(0, yaw, 0);
    this.face.rotation.x = pitch * 0.35;

    const dead = (flags & PF.DEAD) !== 0;
    const flopping = dead || (flags & PF.RAGDOLL) !== 0;
    this.dizzy.visible = flopping;
    if (flopping) this.dizzy.rotation.y += dt * 4;
    this.tag.visible = !this.isLocal && !dead && this.body.visible;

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

    this.wobblePupils(vel, yaw, dt);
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
