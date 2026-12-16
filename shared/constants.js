// Tunables shared by server and client. Change here, both sides follow.
export const TICK_RATE = 60;                 // physics / input steps per second
export const DT = 1 / TICK_RATE;
export const SNAPSHOT_RATE = 30;             // snapshots per second
export const INTERP_DELAY_MS = 100;          // how far in the past remote things are rendered
export const HISTORY_MS = 1000;              // lag-compensation rewind window

export const MAX_PLAYERS = 8;
export const NAME_MAX = 16;
export const PORT_DEFAULT = 3000;

// Player body: capsule (half-height of the cylinder part + radius). Position = capsule centre.
export const PLAYER = {
  halfHeight: 0.5,
  radius: 0.4,
  eyeOffset: 0.65,          // eye above capsule centre (standing)
  crouchEyeOffset: 0.15,    // eye above capsule centre (crouching)
  walkSpeed: 6.5,
  sprintSpeed: 10,
  crouchSpeed: 3.2,
  groundAccel: 70,
  airAccel: 18,
  friction: 9,
  jumpVel: 8.2,
  gravity: 22,
  maxFall: 40,
  stepHeight: 0.45,
  maxSlopeDeg: 50,
  killY: -25,
  // pain
  fallDamageSpeed: 13,      // landing faster than this (m/s) hurts
  fallDamagePerMs: 7,       // hp per m/s above that
  fallStunSpeed: 15.5,      // landing faster than this ragdolls you
  stunTicks: 70,            // ragdoll time after a big hit (60 = 1 s)
  fallStunTicks: 55,
  knockStun: 10,            // knockback this strong (m/s) ragdolls you
};

// Physics collision groups: 16 bits membership << 16 | 16 bits filter
export const GROUP_WORLD = 0x0001;
export const GROUP_PLAYER = 0x0002;
export const GROUP_PROP = 0x0004;
export const GROUP_RAGDOLL = 0x0008;   // client-side cosmetic ragdoll parts
export const groups = (member, filter) => ((member & 0xffff) << 16) | (filter & 0xffff);
