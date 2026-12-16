// Cartoon particles: hit stars, feathers, yolk splats, tracers and floating text.
// Absolutely no blood. Only stars. This is a family-friendly bullying simulator.
import * as THREE from 'three';
import { makeStarTexture } from './render.js';

const starTex = makeStarTexture();
const featherTex = (() => {
  const c = document.createElement('canvas'); c.width = c.height = 32;
  const g = c.getContext('2d');
  g.fillStyle = '#fff'; g.strokeStyle = '#bbb'; g.lineWidth = 2;
  g.beginPath(); g.ellipse(16, 16, 6, 14, 0.5, 0, Math.PI * 2); g.fill(); g.stroke();
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
})();
const blobTex = (() => {
  const c = document.createElement('canvas'); c.width = c.height = 32;
  const g = c.getContext('2d');
  g.fillStyle = '#fff'; g.beginPath(); g.arc(16, 16, 14, 0, Math.PI * 2); g.fill();
  const t = new THREE.CanvasTexture(c); return t;
})();

// Sprites and tracer lines are pooled and reused: a chicken blast spawns dozens
// of them, and allocating new materials every shot made the GC hiccup.
const MAX_PARTS = 500;

export class Effects {
  constructor(scene) {
    this.scene = scene;
    this.parts = [];   // live: {obj, vel, life, max, spin, grav, size, grow}
    this.lines = [];
    this.freeSprites = [];
    this.freeLines = [];
  }

  spawnSprite(tex, color, pos, vel, life, size, opts = {}) {
    if (this.parts.length >= MAX_PARTS) this.retire(0);
    let s = this.freeSprites.pop();
    if (!s) {
      s = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true, depthWrite: false }));
      this.scene.add(s);
    }
    s.material.map = tex;
    s.material.depthTest = true;
    s.renderOrder = 0;
    s.material.color.set(color);
    s.material.rotation = 0;
    s.material.opacity = 1;
    s.visible = true;
    s.position.copy(pos);
    s.scale.setScalar(size);
    s.userData.aspect = 1;
    this.parts.push({ obj: s, vel, life, max: life, spin: opts.spin ?? 0, grav: opts.grav ?? 0, size, grow: opts.grow ?? 0 });
    return s;
  }

  retire(i) {
    const p = this.parts[i];
    p.obj.visible = false;
    if (p.obj.userData.ownTex) { p.obj.userData.ownTex.dispose(); p.obj.userData.ownTex = null; }
    this.freeSprites.push(p.obj);
    this.parts.splice(i, 1);
  }

  stars(p, n = 6, scale = 1) {
    const pos = new THREE.Vector3(...p);
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2;
      const vel = new THREE.Vector3(Math.cos(a) * 2.5, 2 + Math.random() * 2.5, Math.sin(a) * 2.5).multiplyScalar(scale);
      this.spawnSprite(starTex, 0xffffff, pos, vel, 0.6 + Math.random() * 0.3, 0.28 * scale, { grav: 6, spin: 8 });
    }
  }

  feathers(p, dir, n = 8) {
    const pos = new THREE.Vector3(...p);
    for (let i = 0; i < n; i++) {
      const vel = new THREE.Vector3(dir.x * 3 + (Math.random() - 0.5) * 3, 1 + Math.random() * 2, dir.z * 3 + (Math.random() - 0.5) * 3);
      this.spawnSprite(featherTex, 0xffffff, pos, vel, 1.2 + Math.random(), 0.22, { grav: 1.2, spin: 3 });
    }
  }

  splat(p, r = 3) {
    const pos = new THREE.Vector3(...p);
    for (let i = 0; i < 26; i++) {
      const a = Math.random() * Math.PI * 2, up = Math.random();
      const sp = (2 + Math.random() * 5) * (r / 3.5);
      const vel = new THREE.Vector3(Math.cos(a) * sp, up * 6, Math.sin(a) * sp);
      const yolk = i % 3 !== 0;
      this.spawnSprite(blobTex, yolk ? 0xffc21a : 0xfffbe8, pos, vel, 0.7 + Math.random() * 0.4, yolk ? 0.35 : 0.25, { grav: 14, grow: 0.6 });
    }
    // a quick fat puff so it reads from far away
    this.spawnSprite(blobTex, 0xfff3b0, pos, new THREE.Vector3(), 0.25, r * 0.8, { grow: 4 });
  }

  // leaf blower: a gust of leaves out of the nozzle
  leaves(p, dir, n = 3) {
    const pos = new THREE.Vector3(...p);
    for (let i = 0; i < n; i++) {
      const sp = 8 + Math.random() * 5;
      const vel = new THREE.Vector3(dir.x * sp + (Math.random() - 0.5) * 3, dir.y * sp + Math.random() * 2, dir.z * sp + (Math.random() - 0.5) * 3);
      this.spawnSprite(featherTex, [0x5fb83a, 0xd9822b, 0xc9a227, 0x9b4a1f][i % 4], pos, vel, 0.7 + Math.random() * 0.4, 0.2, { grav: 2, spin: 10 });
    }
  }

  // magnet: little sparks that fly from the target zone back to the muzzle
  sparks(p, dir, n = 3) {
    for (let i = 0; i < n; i++) {
      const d = 4 + Math.random() * 8;
      const pos = new THREE.Vector3(p[0] + dir.x * d + (Math.random() - 0.5) * 2, p[1] + dir.y * d + (Math.random() - 0.5) * 2, p[2] + dir.z * d + (Math.random() - 0.5) * 2);
      const vel = new THREE.Vector3(p[0] - pos.x, p[1] - pos.y, p[2] - pos.z).multiplyScalar(2.2);
      this.spawnSprite(blobTex, i % 2 ? 0xff3b3b : 0x3b8bff, pos, vel, 0.4, 0.12, {});
    }
  }

  // big cartoon puff (yeet cannon, crate trap)
  puff(p, size = 1.5, color = 0xffffff) {
    const pos = new THREE.Vector3(...p);
    for (let i = 0; i < 10; i++) {
      const a = Math.random() * Math.PI * 2;
      const vel = new THREE.Vector3(Math.cos(a) * 3, Math.random() * 2, Math.sin(a) * 3).multiplyScalar(size);
      this.spawnSprite(blobTex, color, pos, vel, 0.5 + Math.random() * 0.3, 0.5 * size, { grow: 1.5 });
    }
  }

  tracer(from, to, color = 0xffe03b, life = 0.14) {
    let l = this.freeLines.pop();
    if (!l) {
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(6), 3));
      l = new THREE.Line(g, new THREE.LineBasicMaterial({ transparent: true }));
      l.frustumCulled = false;
      this.scene.add(l);
    }
    const a = l.geometry.attributes.position;
    a.setXYZ(0, from[0], from[1], from[2]); a.setXYZ(1, to[0], to[1], to[2]);
    a.needsUpdate = true;
    l.material.color.set(color);
    l.material.opacity = 1;
    l.visible = true;
    this.lines.push({ obj: l, life, max: life });
  }

  // floating comic text: "BONK!", "+1", etc.
  text(p, str, color = '#ffe03b', size = 1.2, onTop = false) {
    const c = document.createElement('canvas'); c.width = 256; c.height = 96;
    const g = c.getContext('2d');
    g.font = 'bold 64px "Comic Sans MS", "Chalkboard SE", sans-serif';
    g.textAlign = 'center'; g.textBaseline = 'middle';
    g.lineWidth = 10; g.strokeStyle = '#000'; g.strokeText(str, 128, 48);
    g.fillStyle = color; g.fillText(str, 128, 48);
    const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace;
    const s = this.spawnSprite(t, 0xffffff, new THREE.Vector3(...p), new THREE.Vector3((Math.random() - 0.5) * 0.8, 1.8, (Math.random() - 0.5) * 0.8), 1.1, 1, {});
    s.material.depthTest = !onTop;
    s.renderOrder = onTop ? 10 : 0;
    s.scale.set(size * 2.6, size, 1);
    s.userData.ownTex = t;
    s.userData.aspect = 2.6;
  }

  update(dt) {
    for (let i = this.parts.length - 1; i >= 0; i--) {
      const p = this.parts[i];
      p.life -= dt;
      if (p.life <= 0) { this.retire(i); continue; }
      p.vel.y -= p.grav * dt;
      p.obj.position.addScaledVector(p.vel, dt);
      p.obj.material.rotation += p.spin * dt;
      const k = p.life / p.max;
      p.obj.material.opacity = Math.min(1, k * 2.5);
      if (p.grow) {
        const s = p.size * (1 + (1 - k) * p.grow);
        p.obj.scale.set(s * (p.obj.userData.aspect || 1), s, 1);
      }
    }
    for (let i = this.lines.length - 1; i >= 0; i--) {
      const l = this.lines[i];
      l.life -= dt;
      if (l.life <= 0) {
        l.obj.visible = false;
        this.freeLines.push(l.obj);
        this.lines.splice(i, 1);
      } else l.obj.material.opacity = l.life / l.max;
    }
  }
}
