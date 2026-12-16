// Cosmetic ragdolls (client only). The server owns *where* a body is; the
// ragdoll owns how stupidly it flops on the way. A spring drags the torso
// toward the authoritative position, the limbs just come along for the ride.
import { PLAYER, GROUP_WORLD, GROUP_RAGDOLL, groups } from '/shared/constants.js';

const LIMB_R = 0.09, LIMB_HH = 0.2;
// [anchor on torso (local), name]
const LIMBS = [
  [[-0.42, 0.2, 0], 'armL'], [[0.42, 0.2, 0], 'armR'],
  [[-0.18, -0.85, 0], 'legL'], [[0.18, -0.85, 0], 'legR'],
];
const STEP = 1 / 60;
const RAG_GROUPS = groups(GROUP_RAGDOLL, GROUP_WORLD);   // parts hit the map, not each other

export class RagdollSystem {
  constructor(R, world) {
    this.R = R;
    this.world = world;
    this.rags = new Set();
    this.acc = 0;
    this.timeScale = 1;
  }

  /** pos/vel: {x,y,z}; yaw: facing; spin: extra tumble */
  spawn(pos, vel, yaw, spin = 1) {
    const R = this.R, w = this.world;
    const q = { x: 0, y: Math.sin(yaw / 2), z: 0, w: Math.cos(yaw / 2) };
    const torso = w.createRigidBody(R.RigidBodyDesc.dynamic()
      .setTranslation(pos.x, pos.y, pos.z).setRotation(q)
      .setLinvel(vel.x, vel.y, vel.z)
      .setAngvel({ x: (Math.random() - 0.5) * 12 * spin + vel.z * 0.8, y: (Math.random() - 0.5) * 6 * spin, z: (Math.random() - 0.5) * 12 * spin - vel.x * 0.8 })
      .setLinearDamping(0.1).setAngularDamping(0.4).setCcdEnabled(true));
    w.createCollider(R.ColliderDesc.capsule(PLAYER.halfHeight, PLAYER.radius)
      .setCollisionGroups(RAG_GROUPS).setRestitution(0.35).setFriction(0.7).setDensity(1), torso);
    const limbs = [];
    for (const [a, name] of LIMBS) {
      // limbs hang off the anchor, pointing outward/down
      const isArm = name.startsWith('arm');
      const off = isArm ? [Math.sign(a[0]) * (LIMB_HH + LIMB_R), 0, 0] : [0, -(LIMB_HH + LIMB_R), 0];
      const local = { x: a[0] + off[0], y: a[1] + off[1], z: a[2] + off[2] };
      const wp = rotate(q, local);
      const body = w.createRigidBody(R.RigidBodyDesc.dynamic()
        .setTranslation(pos.x + wp.x, pos.y + wp.y, pos.z + wp.z).setRotation(isArm ? mul(q, { x: 0, y: 0, z: Math.SQRT1_2, w: Math.SQRT1_2 }) : q)
        .setLinvel(vel.x, vel.y, vel.z).setAngularDamping(1));
      w.createCollider(R.ColliderDesc.capsule(LIMB_HH, LIMB_R)
        .setCollisionGroups(RAG_GROUPS).setFriction(0.8).setDensity(0.6), body);
      // joint: anchor on the torso <-> the limb's end nearest the torso (in the limb's own frame).
      // Arms are rotated 90° about Z: local +Y points to world -X, so the left arm's inner end is -Y.
      const end = LIMB_HH + LIMB_R;
      const limbAnchor = isArm ? { x: 0, y: a[0] < 0 ? -end : end, z: 0 } : { x: 0, y: end, z: 0 };
      w.createImpulseJoint(R.JointData.spherical({ x: a[0], y: a[1], z: a[2] }, limbAnchor), torso, body, true);
      limbs.push({ body, name });
    }
    const rag = { torso, limbs, follow: true, target: { ...pos }, targetVel: { ...vel }, age: 0 };
    this.rags.add(rag);
    return rag;
  }

  remove(rag) {
    if (!rag || !this.rags.has(rag)) return;
    for (const l of rag.limbs) this.world.removeRigidBody(l.body);
    this.world.removeRigidBody(rag.torso);
    this.rags.delete(rag);
  }

  clear() { for (const r of [...this.rags]) this.remove(r); }

  // Give a body a shove (hits on corpses look better with extra spin).
  punch(rag, dir, strength) {
    rag.torso.applyImpulse({ x: dir.x * strength, y: Math.abs(dir.y) * strength + strength * 0.4, z: dir.z * strength }, true);
    rag.torso.applyTorqueImpulse({ x: (Math.random() - 0.5) * strength, y: 0, z: (Math.random() - 0.5) * strength }, true);
  }

  step(dt) {
    if (!this.rags.size) { this.acc = 0; return; }
    this.acc += dt * this.timeScale;
    let n = 0;
    while (this.acc >= STEP && n < 4) {
      this.acc -= STEP; n++;
      for (const rag of this.rags) this.spring(rag);
      this.world.timestep = STEP;
      this.world.step();
    }
    if (n === 4) this.acc = 0;
  }

  spring(rag) {
    rag.age += STEP;
    if (!rag.follow) return;
    const t = rag.torso.translation(), v = rag.torso.linvel();
    const dx = rag.target.x - t.x, dy = rag.target.y - t.y, dz = rag.target.z - t.z;
    if (dx * dx + dy * dy + dz * dz > 9) {
      // way off (teleport / desync): just move it
      const off = { x: dx, y: dy, z: dz };
      rag.torso.setTranslation(rag.target, true);
      for (const l of rag.limbs) { const p = l.body.translation(); l.body.setTranslation({ x: p.x + off.x, y: p.y + off.y, z: p.z + off.z }, true); }
      return;
    }
    const k = 160, c = 16;
    const nv = {
      x: v.x + (dx * k - (v.x - rag.targetVel.x) * c) * STEP,
      y: v.y + (dy * k - (v.y - rag.targetVel.y) * c) * STEP,
      z: v.z + (dz * k - (v.z - rag.targetVel.z) * c) * STEP,
    };
    rag.torso.setLinvel(nv, true);
  }
}

// quaternion helpers
function rotate(q, v) {
  const ix = q.w * v.x + q.y * v.z - q.z * v.y, iy = q.w * v.y + q.z * v.x - q.x * v.z;
  const iz = q.w * v.z + q.x * v.y - q.y * v.x, iw = -q.x * v.x - q.y * v.y - q.z * v.z;
  return {
    x: ix * q.w + iw * -q.x + iy * -q.z - iz * -q.y,
    y: iy * q.w + iw * -q.y + iz * -q.x - ix * -q.z,
    z: iz * q.w + iw * -q.z + ix * -q.y - iy * -q.x,
  };
}
function mul(a, b) {
  return {
    x: a.x * b.w + a.w * b.x + a.y * b.z - a.z * b.y,
    y: a.y * b.w + a.w * b.y + a.z * b.x - a.x * b.z,
    z: a.z * b.w + a.w * b.z + a.x * b.y - a.y * b.x,
    w: a.w * b.w - a.x * b.x - a.y * b.y - a.z * b.z,
  };
}
