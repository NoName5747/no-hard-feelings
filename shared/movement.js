// Player movement. Runs on the server (authoritative) and on the client
// (prediction) with the same Rapier build, so both sides agree.
import { PLAYER, DT, GROUP_WORLD, GROUP_PLAYER, GROUP_PROP, groups } from './constants.js';
import { BTN, PF } from './protocol.js';
import { eulerToQuat } from './maps.js';
import { MODS } from './mods.js';

// Build static map colliders into a Rapier world.
export function buildMapColliders(R, world, map) {
  for (const b of map.boxes) {
    if (b.solid === false || b.dynamic) continue;   // dynamic pieces (barrels, trapdoors) come from buildDynamic
    const d = (b.shape === 'cyl'
      ? R.ColliderDesc.cylinder(b.s[1] / 2, b.s[0] / 2)
      : R.ColliderDesc.cuboid(b.s[0] / 2, b.s[1] / 2, b.s[2] / 2))
      .setTranslation(b.p[0], b.p[1], b.p[2])
      .setCollisionGroups(groups(GROUP_WORLD, 0xffff))
      .setFriction(0.8);
    if (b.r) d.setRotation(eulerToQuat(b.r));
    world.createCollider(d);
  }
}

// Map pieces that can disappear: explosive barrels and trapdoors. Returns their colliders
// so the game can switch them off and on (server: authoritative, client: for prediction).
export function buildDynamic(R, world, map) {
  const mk = (b) => {
    const d = (b.shape === 'cyl' ? R.ColliderDesc.cylinder(b.s[1] / 2, b.s[0] / 2) : R.ColliderDesc.cuboid(b.s[0] / 2, b.s[1] / 2, b.s[2] / 2))
      .setTranslation(b.p[0], b.p[1], b.p[2])
      .setCollisionGroups(groups(GROUP_WORLD, 0xffff))
      .setFriction(0.8);
    return world.createCollider(d);
  };
  return {
    barrels: map.barrels.map((b) => mk({ p: [b.p[0], b.p[1] + 0.55, b.p[2]], s: [0.8, 1.1, 0.8], shape: 'cyl' })),
    traps: map.trapdoors.map((t) => mk(t)),
  };
}

export function makeController(world) {
  const cc = world.createCharacterController(0.02);
  cc.enableAutostep(PLAYER.stepHeight, 0.2, false);
  cc.enableSnapToGround(0.25);
  cc.setMaxSlopeClimbAngle((PLAYER.maxSlopeDeg * Math.PI) / 180);
  cc.setMinSlopeSlideAngle((PLAYER.maxSlopeDeg * Math.PI) / 180);
  cc.setSlideEnabled(true);
  return cc;
}

export function makePlayerCollider(R, world, pos) {
  const d = R.ColliderDesc.capsule(PLAYER.halfHeight, PLAYER.radius)
    .setTranslation(pos[0], pos[1], pos[2])
    .setCollisionGroups(groups(GROUP_PLAYER, GROUP_WORLD | GROUP_PROP))
    .setSensor(false);
  return world.createCollider(d);
}

export function newMoveState(pos = [0, 2, 0], yaw = 0) {
  return { x: pos[0], y: pos[1], z: pos[2], vx: 0, vy: 0, vz: 0, yaw, pitch: 0, flags: 0, stun: 0, impact: 0 };
}

// Character controllers only collide with the world (and props), never other players.
const MOVE_FILTER = groups(GROUP_PLAYER, GROUP_WORLD | GROUP_PROP);

/**
 * Advance one fixed tick.
 * st: move state (mutated), input: {b: buttons, yaw, pitch}, ctx: {cc, col}
 * opts: { speedMul, gravityMul, frozen }
 */
export function stepMove(st, input, ctx, opts = {}) {
  const b = input.b | 0;
  st.impact = 0;
  if (st.stun > 0) {
    // ragdolled: no control until the stars stop spinning
    st.stun--;
    if (st.stun === 0) st.flags &= ~PF.RAGDOLL;
    opts = { ...opts, frozen: true };
  }
  if (st.flags & PF.DEAD) opts = { ...opts, frozen: true };
  st.yaw = input.yaw;
  st.pitch = Math.max(-1.55, Math.min(1.55, input.pitch));
  const grounded = (st.flags & PF.GROUNDED) !== 0;
  const crouch = (b & BTN.CROUCH) !== 0;
  st.flags = crouch ? st.flags | PF.CROUCH : st.flags & ~PF.CROUCH;

  // wish direction in world space (yaw 0 looks down -Z)
  let fx = 0, fz = 0;
  if (!opts.frozen) {
    if (b & BTN.FORWARD) fz -= 1;
    if (b & BTN.BACK) fz += 1;
    if (b & BTN.LEFT) fx -= 1;
    if (b & BTN.RIGHT) fx += 1;
  }
  const len = Math.hypot(fx, fz);
  if (len > 0) { fx /= len; fz /= len; }
  const sy = Math.sin(st.yaw), cy = Math.cos(st.yaw);
  const wx = fx * cy + fz * sy;
  const wz = -fx * sy + fz * cy;
  const speed = (crouch ? PLAYER.crouchSpeed : (b & BTN.SPRINT) ? PLAYER.sprintSpeed : PLAYER.walkSpeed) * (opts.speedMul ?? 1) * MODS.speed;

  // friction (ground only), then accelerate toward wish velocity
  if (grounded) {
    const hs = Math.hypot(st.vx, st.vz);
    if (hs > 0) {
      const drop = hs * PLAYER.friction * DT;
      const k = Math.max(0, hs - drop) / hs;
      st.vx *= k; st.vz *= k;
    }
  }
  const accel = grounded ? PLAYER.groundAccel : PLAYER.airAccel;
  const cur = st.vx * wx + st.vz * wz;          // current speed along wish dir
  const add = speed * (len > 0 ? 1 : 0) - cur;
  if (add > 0) {
    const a = Math.min(add, accel * DT);
    st.vx += wx * a; st.vz += wz * a;
  }

  if (grounded && (b & BTN.JUMP) && !opts.frozen) {
    st.vy = PLAYER.jumpVel * MODS.jump;
  }
  st.vy -= PLAYER.gravity * (opts.gravityMul ?? 1) * MODS.gravity * DT;
  if (st.vy < -PLAYER.maxFall) st.vy = -PLAYER.maxFall;

  // fans blow you around (acceleration), conveyor belts carry you (only while standing on them)
  let beltX = 0, beltZ = 0;
  const push = ctx.push;
  if (push) {
    const feet = st.y - PLAYER.halfHeight - PLAYER.radius;
    for (const z of push) {
      if (st.x < z.min[0] || st.x > z.max[0] || st.z < z.min[2] || st.z > z.max[2] || feet < z.min[1] || feet > z.max[1]) continue;
      if (z.belt) { if (grounded) { beltX += z.v[0]; beltZ += z.v[2]; } }
      else { st.vx += z.v[0] * DT; st.vy += z.v[1] * DT; st.vz += z.v[2] * DT; }
    }
  }

  const desired = { x: (st.vx + beltX) * DT, y: st.vy * DT, z: (st.vz + beltZ) * DT };
  ctx.cc.computeColliderMovement(ctx.col, desired, undefined, MOVE_FILTER);
  const m = ctx.cc.computedMovement();
  st.x += m.x; st.y += m.y; st.z += m.z;

  // Hitting walls / ceilings removes the velocity going *into* them (keeps sliding).
  // Uses contact normals, not "did we move less", which is twitchy on landings.
  const nc = ctx.cc.numComputedCollisions();
  for (let i = 0; i < nc; i++) {
    const n = ctx.cc.computedCollision(i)?.normal1; // points from obstacle toward us
    if (!n) continue;
    if (n.y > 0.7) continue;                          // floor: handled by grounded
    const vn = st.vx * n.x + st.vy * n.y + st.vz * n.z;
    if (vn < 0) { st.vx -= n.x * vn; st.vy -= n.y * vn; st.vz -= n.z * vn; }
  }

  // water (e.g. a pool): sink slowly, swim up with jump, never splat
  const zones = ctx.zones;
  let wet = false;
  if (zones) for (const zn of zones) {
    if (st.x > zn.min[0] && st.x < zn.max[0] && st.z > zn.min[2] && st.z < zn.max[2] &&
        st.y - PLAYER.halfHeight < zn.max[1] && st.y > zn.min[1]) { wet = true; break; }
  }
  if (wet) {
    st.vx *= 0.96; st.vz *= 0.96;
    if (st.vy < -3) st.vy *= 0.85;
    if ((b & BTN.JUMP) && !opts.frozen) st.vy = Math.max(st.vy, 4.5);
    st.flags |= PF.BOUNCE;  // reuse: "next landing is soft"
  }

  const nowGrounded = ctx.cc.computedGrounded();
  if (nowGrounded && !grounded && st.vy < 0 && (st.flags & PF.BOUNCE)) {
    st.flags &= ~PF.BOUNCE;   // pad launches and pools always land softly
  } else if (nowGrounded && !grounded && st.vy < 0) {
    // landed: remember how hard (server turns it into fall damage), splat if it was a lot
    st.impact = -st.vy;   // only used for the landing thud sound now: falling doesn't hurt
  }
  if (nowGrounded && st.vy < 0) st.vy = 0;
  st.flags = nowGrounded ? st.flags | PF.GROUNDED : st.flags & ~PF.GROUNDED;

  // bounce pads: stand on one and get yeeted straight up
  const pads = ctx.pads;
  if (nowGrounded && pads && !(st.flags & PF.DEAD)) {
    const feet = st.y - PLAYER.halfHeight - PLAYER.radius;
    for (const pd of pads) {
      if (Math.abs(st.x - pd.p[0]) < pd.s[0] / 2 + 0.2 && Math.abs(st.z - pd.p[2]) < pd.s[2] / 2 + 0.2 &&
          Math.abs(feet - (pd.p[1] + pd.s[1] / 2)) < 0.25) {
        st.vy = pd.v;
        st.flags = (st.flags & ~PF.GROUNDED) | PF.BOUNCE;
        st.impact = -1;       // tells clients to play the boing
        break;
      }
    }
  }

  // Quantize so the server's state is bit-identical to what it sends.
  // Client replays then start from exactly the same numbers -> no drift.
  st.x = q(st.x); st.y = q(st.y); st.z = q(st.z);
  st.vx = q(st.vx); st.vy = q(st.vy); st.vz = q(st.vz);
  ctx.col.setTranslation({ x: st.x, y: st.y, z: st.z });
  return st;
}

const q = (v) => Math.round(v * 10000) / 10000;

export function eyeHeight(st) {
  const e = st.flags & PF.CROUCH ? PLAYER.crouchEyeOffset : PLAYER.eyeOffset;
  if (MODS.giant === 1) return e;
  // giants: same feet, everything above them scaled up
  const feet = PLAYER.halfHeight + PLAYER.radius;
  return (feet + e) * MODS.giant - feet;
}
