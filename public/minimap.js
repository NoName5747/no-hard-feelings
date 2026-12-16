// Minimap (top-left): a rotating top-down view centred on you, forward is up.
// Only shows the floor you're on (stuff above your head and far below is hidden),
// pickups, and other players for a moment after they shoot. Press M for a bigger one.

const SMALL = { px: 180, radius: 34 };
const BIG = { px: 320, radius: 75 };

export class Minimap {
  constructor(canvas) {
    this.canvas = canvas;
    this.g = canvas.getContext('2d');
    this.size = SMALL;
    this.acc = 1;
    this.boxes = [];
    this.map = null;
  }

  toggleSize() {
    this.size = this.size === SMALL ? BIG : SMALL;
    this.canvas.width = this.canvas.height = this.size.px;
    this.acc = 1;
  }

  setMap(map) {
    this.map = map;
    // pre-compute flat footprints, lowest first so higher things draw on top
    this.boxes = map.boxes
      .filter((b) => b.tag !== 'floor' && b.tag !== 'ceiling' && !(b.solid === false && b.tag !== 'water' && b.s[1] < 0.1))
      .map((b) => {
        const r = b.r || [0, 0, 0];
        return {
          x: b.p[0], z: b.p[2],
          w: b.s[0] * Math.abs(Math.cos(r[2])) || b.s[0], d: b.s[2] * Math.abs(Math.cos(r[0])) || b.s[2],
          ry: r[1], cyl: b.shape === 'cyl',
          bottom: b.p[1] - b.s[1] / 2 - Math.abs(Math.sin(r[0])) * b.s[2] / 2,
          top: b.p[1] + b.s[1] / 2 + Math.abs(Math.sin(r[0])) * b.s[2] / 2,
          c: b.tag === 'water' ? '#3fa9ff' : b.tag === 'bounce' ? '#ff3bf0' : b.c,
          glass: b.tag === 'net',
        };
      })
      .sort((a, b) => a.top - b.top);
    this.acc = 1;
  }

  draw(pos, yaw, st, game, avatars, shotPings, dt) {
    // 20 fps is plenty for a minimap
    this.acc += dt;
    if (this.acc < 0.05 || !this.map) return;
    this.acc = 0;
    const g = this.g, P = this.size.px, k = P / 2 / this.size.radius, c = P / 2;
    const feet = pos.y - 0.9;
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.clearRect(0, 0, P, P);
    g.save();
    g.beginPath(); g.arc(c, c, c, 0, Math.PI * 2); g.clip();
    g.fillStyle = 'rgba(20,24,30,0.78)';
    g.fillRect(0, 0, P, P);

    // world -> screen: forward (yaw) points up, no mirroring
    const rx = Math.cos(yaw), rz = -Math.sin(yaw);       // right vector
    const fx = -Math.sin(yaw), fz = -Math.cos(yaw);      // forward vector
    const a = k * rx, cc = k * rz, b = -k * fx, d = -k * fz;
    g.setTransform(a, b, cc, d, c - (a * pos.x + cc * pos.z), c - (b * pos.x + d * pos.z));

    const R2 = (this.size.radius + 20) ** 2;
    for (const bx of this.boxes) {
      if (bx.bottom > feet + 2.4 || bx.top < feet - 1.2) continue;      // other floors: hidden
      const ddx = bx.x - pos.x, ddz = bx.z - pos.z;
      if (ddx * ddx + ddz * ddz > R2 + (bx.w * bx.w + bx.d * bx.d)) continue;
      const walkable = bx.top <= feet + 0.5;                              // floors / low stuff you're on: faint
      g.globalAlpha = bx.glass ? 0.35 : walkable ? 0.35 : 0.95;
      g.fillStyle = bx.c;
      if (bx.cyl) { g.beginPath(); g.arc(bx.x, bx.z, bx.w / 2, 0, Math.PI * 2); g.fill(); }
      else if (bx.ry) {
        g.save(); g.translate(bx.x, bx.z); g.rotate(-bx.ry); g.fillRect(-bx.w / 2, -bx.d / 2, bx.w, bx.d); g.restore();
      } else g.fillRect(bx.x - bx.w / 2, bx.z - bx.d / 2, bx.w, bx.d);
    }
    g.globalAlpha = 1;

    // pickups on (roughly) your floor
    const near = (y) => y > feet - 3 && y < feet + 3;
    const dot = (x, z, r, fill, stroke = '#000') => { g.beginPath(); g.arc(x, z, r / k, 0, Math.PI * 2); g.fillStyle = fill; g.fill(); g.lineWidth = 1.5 / k; g.strokeStyle = stroke; g.stroke(); };
    this.map.medkits.forEach((m, i) => {
      if (!game.kits[i] || !near(m.p[1])) return;
      g.fillStyle = '#fff'; g.fillRect(m.p[0] - 3.5 / k, m.p[2] - 3.5 / k, 7 / k, 7 / k);
      g.fillStyle = '#ff2a2a'; g.fillRect(m.p[0] - 2.5 / k, m.p[2] - 0.8 / k, 5 / k, 1.6 / k); g.fillRect(m.p[0] - 0.8 / k, m.p[2] - 2.5 / k, 1.6 / k, 5 / k);
    });
    this.map.pedestals.forEach((pd, i) => { if (game.peds[i] && near(pd.p[1])) dot(pd.p[0], pd.p[2], 4, '#ffe03b'); });
    this.map.crates.forEach((cr, i) => { if (game.crates[i] && near(cr.p[1])) dot(cr.p[0], cr.p[2], 4.5, '#8a3bff', '#ffe03b'); });

    // other players: only show up for 2 s after they make noise (shooting)
    const now = performance.now();
    for (const [id, av] of avatars) {
      if (id === game.myId || !av.root.visible) continue;
      const t = shotPings.get(id);
      if (!t || now - t > 2000) continue;
      const p = av.root.position;
      g.globalAlpha = 1 - (now - t) / 2000;
      dot(p.x, p.z, 4.5, game.players.get(id)?.color || '#f33', '#fff');
    }
    g.globalAlpha = 1;
    g.restore();

    // you: arrow in the centre pointing up
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.beginPath(); g.moveTo(c, c - 8); g.lineTo(c + 6, c + 6); g.lineTo(c, c + 3); g.lineTo(c - 6, c + 6); g.closePath();
    g.fillStyle = '#fff'; g.fill(); g.lineWidth = 2; g.strokeStyle = '#000'; g.stroke();
    g.fillStyle = 'rgba(255,255,255,.7)'; g.font = 'bold 11px sans-serif'; g.textAlign = 'center';
    // north marker on the rim (north = -z in the world)
    g.textBaseline = 'middle';
    g.fillText('N', c + Math.sin(yaw) * (c - 10), c - Math.cos(yaw) * (c - 10));
  }
}
