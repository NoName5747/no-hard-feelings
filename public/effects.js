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

export class Effects {
  constructor(scene) {
    this.scene = scene;
    this.parts = [];   // {obj, vel, life, max, spin, grav, fade, grow}
    this.lines = [];
  }

  spawnSprite(tex, color, pos, vel, life, size, opts = {}) {
    const mat = new THREE.SpriteMaterial({ map: tex, color, transparent: true, depthWrite: false });
    const s = new THREE.Sprite(mat);
    s.position.copy(pos);
    s.scale.setScalar(size);
    this.scene.add(s);
    this.parts.push({ obj: s, vel, life, max: life, spin: opts.spin ?? 0, grav: opts.grav ?? 0, size, grow: opts.grow ?? 0 });
    return s;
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

  tracer(from, to, color = 0xffe03b) {
    const g = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(...from), new THREE.Vector3(...to)]);
    const m = new THREE.LineBasicMaterial({ color, transparent: true });
    const l = new THREE.Line(g, m);
    this.scene.add(l);
    this.lines.push({ obj: l, life: 0.14, max: 0.14 });
  }

  // floating comic text: "BONK!", "+1", etc.
  text(p, str, color = '#ffe03b', size = 1.2) {
    const c = document.createElement('canvas'); c.width = 256; c.height = 96;
    const g = c.getContext('2d');
    g.font = 'bold 64px "Comic Sans MS", "Chalkboard SE", sans-serif';
    g.textAlign = 'center'; g.textBaseline = 'middle';
    g.lineWidth = 10; g.strokeStyle = '#000'; g.strokeText(str, 128, 48);
    g.fillStyle = color; g.fillText(str, 128, 48);
    const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace;
    const s = this.spawnSprite(t, 0xffffff, new THREE.Vector3(...p), new THREE.Vector3(0, 1.5, 0), 1.1, 1, {});
    s.scale.set(size * 2.6, size, 1);
    s.userData.ownTex = t;
    s.userData.aspect = 2.6;
  }

  update(dt) {
    for (let i = this.parts.length - 1; i >= 0; i--) {
      const p = this.parts[i];
      p.life -= dt;
      if (p.life <= 0) {
        this.scene.remove(p.obj);
        p.obj.material.dispose();
        p.obj.userData.ownTex?.dispose();
        this.parts.splice(i, 1);
        continue;
      }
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
        this.scene.remove(l.obj); l.obj.geometry.dispose(); l.obj.material.dispose();
        this.lines.splice(i, 1);
      } else l.obj.material.opacity = l.life / l.max;
    }
  }
}
