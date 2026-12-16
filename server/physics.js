// Server-side Rapier world. Static map + (later) props and projectiles.
import RAPIER from '@dimforge/rapier3d-compat';
import { buildMapColliders } from '../shared/movement.js';

let ready = null;
export function initPhysics() {
  if (!ready) ready = RAPIER.init().then(() => RAPIER);
  return ready;
}

export function createWorld(R, map) {
  const world = new R.World({ x: 0, y: -22, z: 0 });
  world.timestep = 1 / 60;
  buildMapColliders(R, world, map);
  world.step(); // build the broad-phase so scene queries work immediately
  return world;
}
