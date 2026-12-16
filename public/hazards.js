// Drawing for map hazards and match events: conveyor belts, spinning fans,
// explosive barrels, the leader's trapdoor, rising lava and friendship ropes.
// Gameplay for all of this lives on the server (and shared movement code).
import * as THREE from 'three';

const M = (c, extra = {}) => new THREE.MeshLambertMaterial({ color: c, ...extra });

function canvasTex(w, h, draw) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  draw(c.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

// chevrons for belts: >>>>
const beltTex = () => canvasTex(128, 64, (g, w, h) => {
  g.fillStyle = '#2b2b2b'; g.fillRect(0, 0, w, h);
  g.strokeStyle = '#ffd21f'; g.lineWidth = 9;
  for (let x = -32; x < w + 32; x += 64) { g.beginPath(); g.moveTo(x, 8); g.lineTo(x + 26, h / 2); g.lineTo(x, h - 8); g.stroke(); }
});
const lavaTex = () => canvasTex(256, 256, (g, w, h) => {
  g.fillStyle = '#ff5a00'; g.fillRect(0, 0, w, h);
  for (let i = 0; i < 60; i++) {
    const x = Math.random() * w, y = Math.random() * h, r = 8 + Math.random() * 26;
    g.fillStyle = Math.random() < 0.5 ? '#ffb000' : '#d42a00';
    g.beginPath(); g.arc(x, y, r, 0, Math.PI * 2); g.fill();
  }
});
const trapTex = () => canvasTex(256, 256, (g, w, h) => {
  g.fillStyle = 'rgba(255,59,59,0.22)'; g.fillRect(0, 0, w, h);
  g.strokeStyle = '#ff3b3b'; g.lineWidth = 14; g.setLineDash([22, 14]);
  g.strokeRect(10, 10, w - 20, h - 20);
  g.setLineDash([]);
  g.fillStyle = '#ff3b3b'; g.font = 'bold 44px sans-serif'; g.textAlign = 'center';
  g.fillText('LEADER', w / 2, h / 2 - 8);
  g.fillText('TRAP', w / 2, h / 2 + 40);
  g.font = 'bold 28px sans-serif'; g.fillStyle = '#ffe03b';
  g.fillText('(they can\'t see this)', w / 2, h / 2 + 86);
});

const cylGeo = new THREE.CylinderGeometry(0.4, 0.4, 1.1, 16);
const bandGeo = new THREE.CylinderGeometry(0.41, 0.41, 0.16, 16);
const lidGeo = new THREE.CylinderGeometry(0.3, 0.3, 0.04, 12);
const ropeGeo = new THREE.CylinderGeometry(0.04, 0.04, 1, 6).translate(0, 0.5, 0).rotateX(Math.PI / 2);
const barrelMat = M(0xd42020), bandMat = M(0xffd21f), lidMat = M(0x8a1010);
const bladeMat = M(0x2b2b2b), hubMat = M(0xc0c0c0);
const ropeMat = M(0xc8955a);
const _a = new THREE.Vector3(), _b = new THREE.Vector3(), _m = new THREE.Vector3();

export class MapHazards {
  constructor(scene) {
    this.scene = scene;
    this.group = new THREE.Group();
    scene.add(this.group);
    this.belts = [];
    this.fans = [];
    this.barrels = [];
    this.traps = [];
    this.ropes = [];
    this.t = 0;
    // lava: one big plane, shown during THE FLOOR IS LAVA
    this.lavaMap = lavaTex();
    this.lavaMap.wrapS = this.lavaMap.wrapT = THREE.RepeatWrapping;
    this.lavaMap.repeat.set(40, 40);
    this.lava = new THREE.Mesh(new THREE.PlaneGeometry(400, 400).rotateX(-Math.PI / 2),
      new THREE.MeshBasicMaterial({ map: this.lavaMap, transparent: true, opacity: 0.92, fog: true }));
    this.lava.visible = false;
    this.lava.renderOrder = 2;
    scene.add(this.lava);
    this.ropeGroup = new THREE.Group();
    scene.add(this.ropeGroup);
  }

  build(map) {
    this.group.traverse((o) => { if (o.isMesh && o.userData.own) o.geometry.dispose(); });
    this.group.clear();
    this.belts = []; this.fans = []; this.barrels = []; this.traps = [];
    this.map = map;
    // conveyor belts: chevrons that scroll the way the belt moves
    for (const b of map.boxes) {
      if (b.tag !== 'conveyor') continue;
      const tex = beltTex();
      tex.wrapS = THREE.RepeatWrapping;
      const along = Math.abs(b.v[0]) >= Math.abs(b.v[1]);
      const lenA = along ? b.s[0] : b.s[2], wid = along ? b.s[2] : b.s[0];
      tex.repeat.set(lenA / wid * 2, 1);
      const geo = new THREE.PlaneGeometry(lenA, wid).rotateX(-Math.PI / 2);
      const m = new THREE.Mesh(geo, new THREE.MeshLambertMaterial({ map: tex }));
      m.userData.own = true;
      m.position.set(b.p[0], b.p[1] + b.s[1] / 2 + 0.006, b.p[2]);
      const dir = along ? Math.sign(b.v[0]) : Math.sign(b.v[1]);
      m.rotation.y = along ? (dir > 0 ? 0 : Math.PI) : (dir > 0 ? -Math.PI / 2 : Math.PI / 2);
      m.receiveShadow = true;
      this.group.add(m);
      this.belts.push({ tex, speed: Math.hypot(b.v[0], b.v[1]) / (lenA / tex.repeat.x) });
    }
    // fans: a spinning 4-blade rotor facing the way the wind blows
    for (const f of map.fans) {
      const holder = new THREE.Group();
      holder.position.set(f.p[0], f.p[1], f.p[2]);
      holder.rotation.y = Math.atan2(f.dir[0], f.dir[1]);   // local +Z = wind direction
      const rotor = new THREE.Group();
      const r = f.r || 0.7;
      for (let i = 0; i < 4; i++) {
        const bl = new THREE.Mesh(new THREE.BoxGeometry(0.22, r * 1.9, 0.04), bladeMat);
        bl.userData.own = true;
        bl.position.y = 0; bl.rotation.z = (i * Math.PI) / 4; bl.rotation.y = 0.35;
        rotor.add(bl);
      }
      const hub = new THREE.Mesh(new THREE.SphereGeometry(0.12, 8, 6), hubMat);
      hub.userData.own = true;
      rotor.add(hub);
      // a cage ring so it reads as a fan
      const ring = new THREE.Mesh(new THREE.TorusGeometry(r + 0.05, 0.035, 6, 24), hubMat);
      ring.userData.own = true;
      holder.add(rotor, ring);
      // wind streaks
      const streaks = [];
      for (let i = 0; i < 6; i++) {
        const s = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.03, 0.9), new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.35 }));
        s.userData.own = true;
        s.userData.o = [(Math.random() - 0.5) * f.w * 0.8, (Math.random() - 0.5) * f.h * 0.6, Math.random() * f.len];
        holder.add(s);
        streaks.push(s);
      }
      this.group.add(holder);
      this.fans.push({ rotor, streaks, len: f.len });
    }
    // explosive barrels
    for (const b of map.barrels) {
      const g = new THREE.Group();
      const body = new THREE.Mesh(cylGeo, barrelMat);
      body.position.y = 0.55; body.castShadow = true; body.receiveShadow = true;
      const b1 = new THREE.Mesh(bandGeo, bandMat); b1.position.y = 0.35;
      const b2 = new THREE.Mesh(bandGeo, bandMat); b2.position.y = 0.8;
      const lid = new THREE.Mesh(lidGeo, lidMat); lid.position.y = 1.11;
      g.add(body, b1, b2, lid);
      g.position.set(b.p[0], b.p[1], b.p[2]);
      g.rotation.y = b.p[0] * 1.7;
      this.group.add(g);
      this.barrels.push(g);
    }
    // trapdoors: a hinged lid, plus a warning only non-leaders get to see
    for (const t of map.trapdoors) {
      const hinge = new THREE.Group();
      hinge.position.set(t.p[0] - t.s[0] / 2, t.p[1] + t.s[1] / 2, t.p[2]);
      const door = new THREE.Mesh(new THREE.BoxGeometry(t.s[0], t.s[1], t.s[2]), M(t.c || 0x777777));
      door.userData.own = true;
      door.position.set(t.s[0] / 2, -t.s[1] / 2, 0);
      door.receiveShadow = true;
      hinge.add(door);
      const mark = new THREE.Mesh(new THREE.PlaneGeometry(t.s[0], t.s[2]).rotateX(-Math.PI / 2),
        new THREE.MeshBasicMaterial({ map: trapTex(), transparent: true, depthWrite: false }));
      mark.userData.own = true;
      mark.position.set(t.s[0] / 2, 0.015, 0);
      hinge.add(mark);
      this.group.add(hinge);
      this.traps.push({ hinge, mark, open: false, a: 0 });
    }
    this.lava.visible = false;
    this.setRopes(null);
  }

  // Server WORLD state: { b: barrels up, d: trapdoors open }
  setWorld(w) {
    if (!w) return;
    (w.b || []).forEach((up, i) => { if (this.barrels[i]) this.barrels[i].visible = !!up; });
    (w.d || []).forEach((open, i) => { if (this.traps[i]) this.traps[i].open = !!open; });
  }

  // The leader sees a perfectly normal floor. Everyone else sees the truth.
  setLeader(amLeader) { for (const t of this.traps) t.mark.visible = !amLeader; }

  // ropes: [[idA, idB], ...] or null
  setRopes(ropes) {
    this.ropeList = ropes || null;
    this.ropeGroup.clear();
    this.ropes = [];
    if (!ropes) return;
    for (let i = 0; i < ropes.length; i++) {
      const segs = [];
      for (let k = 0; k < 4; k++) { const m = new THREE.Mesh(ropeGeo, ropeMat); m.castShadow = true; this.ropeGroup.add(m); segs.push(m); }
      this.ropes.push(segs);
    }
  }

  // posOf(id) -> {x,y,z} (waist) or null
  update(dt, lavaY, posOf) {
    this.t += dt;
    for (const b of this.belts) b.tex.offset.x -= b.speed * dt;
    for (const f of this.fans) {
      f.rotor.rotation.z += dt * 22;
      for (const s of f.streaks) {
        const o = s.userData.o;
        o[2] = (o[2] + dt * 14) % f.len;
        s.position.set(o[0], o[1], o[2]);
      }
    }
    for (const t of this.traps) {
      const target = t.open ? -1.45 : 0;
      t.a += (target - t.a) * Math.min(1, dt * (t.open ? 18 : 5));
      t.hinge.rotation.z = t.a;
    }
    // lava
    if (Number.isFinite(lavaY)) {
      this.lava.visible = true;
      this.lava.position.y = lavaY + Math.sin(this.t * 2) * 0.03;
      this.lavaMap.offset.set(this.t * 0.03, this.t * 0.02);
    } else this.lava.visible = false;
    // ropes: a sagging line of 4 sticks between two buddies
    if (this.ropeList) {
      this.ropeList.forEach(([ia, ib], i) => {
        const pa = posOf(ia), pb = posOf(ib);
        const segs = this.ropes[i];
        if (!pa || !pb) { for (const s of segs) s.visible = false; return; }
        _a.set(pa.x, pa.y, pa.z); _b.set(pb.x, pb.y, pb.z);
        const d = _a.distanceTo(_b);
        const sag = Math.max(0, 7 - d) * 0.35;
        let prev = _a.clone();
        for (let k = 1; k <= 4; k++) {
          const t = k / 4;
          _m.lerpVectors(_a, _b, t);
          _m.y -= Math.sin(t * Math.PI) * sag;
          const s = segs[k - 1];
          s.visible = true;
          s.position.copy(prev);
          s.lookAt(_m);
          s.scale.set(1, 1, prev.distanceTo(_m));
          prev = _m.clone();
        }
      });
    }
  }
}
