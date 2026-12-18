// One input tick for one player: weapons first (so shots come from where you
// were when you clicked), then recoil, then movement. Server and client both
// run exactly this, which keeps prediction exact even while shooting.
import { stepWeapons, WEAPONS } from './weapons-config.js';
import { stepMove } from './movement.js';
import { aimDir } from './hitmath.js';
import { PF, BTN } from './protocol.js';
import { GROUP_PLAYER, GROUP_WORLD, groups } from './constants.js';

const NO_OPTS = {};
const SCOPED_OPTS = { speedMul: WEAPONS.sniper.scopedSpeed };
const SCOPE_DWELL = WEAPONS.sniper.scopeDwell;

/** onAction(res) is called after weapon logic, before movement (server: hit tests; client: effects). */
export function simulateInput(st, inp, ctx, onAction) {
  const helpless = (st.flags & (PF.DEAD | PF.RAGDOLL)) !== 0;
  // Scope state is decided before firing, so a scoped shot is an accurate shot.
  // A shot is only dead-on once the scope has been held for a moment, so holding right click on
  // the very tick you fire (easy for a cheat client) gives no free accuracy.
  const scoped = !helpless && (inp.b & BTN.ALT) && st.slots[st.slot] === 'sniper';
  st.scope = scoped ? Math.min(60, (st.scope | 0) + 1) : 0;
  st.flags = scoped ? st.flags | PF.SCOPED : st.flags & ~PF.SCOPED;
  st.flags = st.scope > SCOPE_DWELL ? st.flags | PF.STEADY : st.flags & ~PF.STEADY;
  const res = stepWeapons(st, inp.b, helpless);
  if (res.swapped) { st.flags &= ~(PF.SCOPED | PF.STEADY); st.scope = 0; }
  if (onAction && (res.fire || res.melee || res.swapped)) onAction(res);
  const fw = res.fire && WEAPONS[res.fire];
  if (fw && fw.selfPush) {
    // the chicken (and the yeet cannon) kick like a mule: push the shooter backwards
    const f = aimDir(inp.yaw, inp.pitch);
    const k = fw.selfPush;
    st.vx -= f.x * k; st.vz -= f.z * k;
    if (f.y < -0.5) st.vy = Math.max(st.vy, -f.y * k * 1.4);  // shotgun-jump off the floor
  }
  stepMove(st, inp, ctx, st.flags & PF.SCOPED ? SCOPED_OPTS : NO_OPTS);
  return res;
}

// Distance to the first map surface along a ray (Infinity if none within max).
const WORLD_ONLY = groups(GROUP_PLAYER, GROUP_WORLD);
export function worldRayDist(R, world, o, d, max) {
  const hit = world.castRay(new R.Ray(o, d), max, true, undefined, WORLD_ONLY);
  return hit ? hit.timeOfImpact : Infinity;
}
