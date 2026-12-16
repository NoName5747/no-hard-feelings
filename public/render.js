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

    window.addEventListener('resize', () => {
      this.camera.aspect = window.innerWidth / window.innerHeight;
      this.camera.updateProjectionMatrix();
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

  render() { this.renderer.render(this.scene, this.camera); }
}

// A coloured capsule with googly eyes and a name tag. Peak character design.
const capsuleGeo = new THREE.CapsuleGeometry(PLAYER.radius, PLAYER.halfHeight * 2, 6, 12);
const eyeGeo = new THREE.SphereGeometry(0.15, 14, 10);
const pupilGeo = new THREE.SphereGeometry(0.07, 10, 8);
const eyeMat = new THREE.MeshLambertMaterial({ color: 0xffffff });
const pupilMat = new THREE.MeshBasicMaterial({ color: 0x000000 });
const mouthGeo = new THREE.TorusGeometry(0.11, 0.025, 6, 12, Math.PI);
const mouthMat = new THREE.MeshBasicMaterial({ color: 0x220000 });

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

    this.setLocalVisible(!isLocal);
    this.lastVel = new THREE.Vector3();
    this.squash = 0;
  }

  setName(name, color) {
    this.root.remove(this.tag);
    this.tag.material.map.dispose();
    this.tag = makeNameTag(name, color);
    this.tag.position.y = PLAYER.halfHeight + PLAYER.radius + 0.45;
    this.root.add(this.tag);
  }

  setLocalVisible(v) { this.body.visible = v; this.tag.visible = v && !this.isLocal; }

  /** pos: {x,y,z}, vel: {x,y,z}, yaw, pitch, flags, dt */
  update(pos, vel, yaw, pitch, flags, dt) {
    this.root.position.set(pos.x, pos.y, pos.z);
    this.body.rotation.y = yaw;
    this.face.rotation.x = pitch * 0.35;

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
