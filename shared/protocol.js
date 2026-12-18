// Every message that crosses the wire is defined here. Messages are JSON
// objects with a short `t` (type) field. Keep it boring and greppable.

export const PROTOCOL_VERSION = 5;

// Client -> Server
export const C2S = {
  HELLO: 'hello',     // { name, color }                       first message after connecting
  INPUT: 'in',        // { c: [[seq, buttons, yaw, pitch, viewTime], ...] }
  PING: 'ping',       // { c: clientTimeMs }
  CHAT: 'chat',       // { m: text }
  SET_MAP: 'setmap',  // { map }   host only, in the lobby: switch map (same as LOBBY with just a map)
  LOBBY: 'lobby',     // { mode?, map?, limit?, events? }   host only, in the lobby: match settings
  START: 'start',     // {}   host only: start the match
  ABORT: 'abort',     // {}   host only: stop the match and go back to the lobby
  RENAME: 'rename',   // { n }   what your Rename Ray writes on people's name tags
};

// Server -> Client
export const S2C = {
  WELCOME: 'welcome', // { id, tick, time, map, players:[info], hostId, version }
  JOIN: 'join',       // { p: info }
  LEAVE: 'leave',     // { id }
  SNAPSHOT: 'snap',   // { k: tick, tm: serverTimeMs, p: [playerState...], pr: [projectile...] }
  PONG: 'pong',       // { c: clientTimeMs, s: serverTimeMs }
  CHAT: 'chat',       // { id, m }
  NOTICE: 'notice',   // { m }  (server text, e.g. "lobby full")
  HOST: 'host',       // { id }  host changed
  EVENTS: 'ev',       // { e: [event...] }  gameplay events from one server tick (see EV)
  SCORES: 'scores',   // { s: [[id, kills, deaths, points, hats, humiliations], ...] }
  MAP: 'map',         // { map, peds }  the host switched maps: rebuild everything
  PEDS: 'peds',       // { peds: [0|1...] }  which weapon pedestals currently hold a weapon
  KITS: 'kits',       // { kits: [0|1...] }  which medkits are currently there
  CRATES: 'crates',   // { crates: [0|1...] }  which mystery crates are currently there
  HAZ: 'haz',         // { h: [[id, x, y, z], ...] }  banana peels lying on the floor
  LOOKS: 'looks',     // { l: [[id, hats[], marks[], alias, lookFlags, nemesisId], ...] }  see LF
  MATCHEV: 'mev',     // { e: eventId|null, ph: 'warn'|'on'|'off', at: serverMs it starts, dur: s, ropes?: [[a,b]...] }  random match event
  MATCH: 'match',     // match state, see server/match.js state()
  WORLD: 'world',     // { b: [0|1...], d: [0|1...] }  explosive barrels standing / trapdoors open
};

// Per-player look flags inside S2C.LOOKS
export const LF = {
  SIGN: 1 << 0,       // wearing a KICK ME sign
  BUCKET: 1 << 1,     // bucket on the head (nearly blind)
  PLUNGER: 1 << 2,    // plunger stuck on the face (half blind)
  UNDERDOG: 1 << 3,   // last place: bigger knockback and a crown
};

// Gameplay event kinds inside S2C.EVENTS. Positions are [x,y,z].
export const EV = {
  SHOT: 'shot',       // { id, w, o, e?: [end...] }   someone fired (tracers/sound for others)
  SWING: 'swing',     // { id }                        frying pan swing
  HIT: 'hit',         // { a, v, d, w, p, back?, big? } attacker a damaged victim v by d (w: weapon | 'kick' | 'lava' | 'printer' | 'barrel')
  KILL: 'kill',       // { a, v, w, how, r }           how: 'normal'|'back'|'self'|'void'|'lava'|'trap'; r: random 0..1 for feed text
  BOOM: 'boom',       // { id, p, r }                  egg exploded at p with splash radius r
  SPAWN: 'spawn',     // { id }                        respawned
  PICKUP: 'pickup',   // { id, w, i }                  player id took weapon w from pedestal i
  HEAL: 'heal',       // { id, i, a }                  player id grabbed medkit i and healed a hp
  PLUNGE: 'plunge',   // { id, p, v? }                 id's plunger stuck at p (to player v, or a wall)
  SLIP: 'slip',       // { id, p, by }                 id slipped on a banana peel (thrown by `by`)
  CRATE: 'crate',     // { id, i, w }                  id opened crate i and got w (or 'trap')
  SIGN: 'sign',       // { a, v }                      a slapped a KICK ME sign on v's back
  KICKED: 'kicked',   // { a, v }                      a kicked v (who wore a sign): bonus point
  BLIND: 'blind',     // { a, v, b }                   v got a bucket (b='bucket') or plunger (b='plunger') on the head
  UNBLIND: 'unblind', // { v, b }                      v shook it off
  CARRY: 'carry',     // { a, v, r }                   a picked up v's body. r = seconds until v respawns
  DROP: 'drop',       // { a, v, thrown }              a let go of v's body (or threw it)
  DUNK: 'dunk',       // { a, v, i, r }                a dunked v into bin i. r = seconds until v respawns
  DRAW: 'draw',       // { a, v, m }                   a drew mark m on v's face
  RENAMED: 'renamed', // { a, v, n }                   a's Rename Ray renamed v to n (for one life)
  NEMESIS: 'nemesis', // { a, v }                      a killed v 3 times: a is now v's nemesis
  REVENGE: 'revenge', // { a, v }                      a killed their nemesis v: double points
  HATS: 'hats',       // { a, v, n }                   a stole n hats from v
  UNDERDOG: 'underdog', // { id }                      id is the new underdog (last place)
  EMOTE: 'emote',     // { id, e }                     taunt 1..4
  TRAP: 'trap',       // { id, i }                     trapdoor i opened under the leader id
  PRINT: 'print',     // { i }                         printer i spat out a sheet of paper
  ROPE: 'rope',       // { a, b }                      (friendship) the rope between a and b snapped tight
  BOMB: 'bomb',       // { a, v }                      Hot Potato: a passed the bomb to v (a = 0: it was handed out)
  OUT: 'out',         // { id }                        Hot Potato: id is out of lives
  JUG: 'jug',         // { id, by }                    id is the new Juggernaut (by = who killed the old one)
  THRONE: 'throne',   // { id }                        id scored a point on the golden toilet
};

// Input button bitmask
export const BTN = {
  FORWARD: 1 << 0,
  BACK: 1 << 1,
  LEFT: 1 << 2,
  RIGHT: 1 << 3,
  JUMP: 1 << 4,
  CROUCH: 1 << 5,
  SPRINT: 1 << 6,
  FIRE: 1 << 7,
  ALT: 1 << 8,
  INTERACT: 1 << 9,
  MELEE: 1 << 10,
  SWAP: 1 << 11,
  EMOTE1: 1 << 12,
  EMOTE2: 1 << 13,
  EMOTE3: 1 << 14,
  EMOTE4: 1 << 15,
  DRAW: 1 << 16,       // R: draw on a corpse's face
};

// Player state flags (in snapshots)
export const PF = {
  GROUNDED: 1 << 0,
  CROUCH: 1 << 1,
  DEAD: 1 << 2,
  RAGDOLL: 1 << 3,     // flopping around, no control (currently unused: only dead bodies ragdoll)
  SCOPED: 1 << 4,      // looking down a sniper scope (slow walk)
  BOUNCE: 1 << 5,      // launched by a bounce pad: the next landing doesn't hurt
  CARRIED: 1 << 6,     // this corpse is being carried around by someone
  STEADY: 1 << 7,      // scoped long enough for a dead-on shot (stops "tap right click on the shot" cheats)
};

// Snapshot player state layout (array for compactness):
// [id, x, y, z, vx, vy, vz, yaw, pitch, flags, ackSeq, teleported(0/1),
//  hp, slot, fireCooldown, meleeCooldown, lastButtons, slot0WeaponIdx, slot1WeaponIdx, stunTicks, scopeTicks]
export const PS = {
  ID: 0, X: 1, Y: 2, Z: 3, VX: 4, VY: 5, VZ: 6, YAW: 7, PITCH: 8, FLAGS: 9, ACK: 10, TELE: 11,
  HP: 12, SLOT: 13, CD: 14, MCD: 15, LB: 16, S0: 17, S1: 18, STUN: 19, SCOPE: 20,
};
// Snapshot projectile layout: [id, weaponIdx, x, y, z, vx, vy, vz, ownerId]
export const PR = { ID: 0, W: 1, X: 2, Y: 3, Z: 4, VX: 5, VY: 6, VZ: 7, OWNER: 8 };

export const r4 = (v) => Math.round(v * 10000) / 10000;

export function encode(type, body = {}) {
  body.t = type;
  return JSON.stringify(body);
}

export function decode(raw) {
  try {
    const msg = JSON.parse(typeof raw === 'string' ? raw : raw.toString());
    return msg && typeof msg.t === 'string' ? msg : null;
  } catch {
    return null;
  }
}

// Names show up on everyone's screen: keep them short and harmless.
export function sanitizeName(s, max = 16) {
  if (typeof s !== 'string') return '';
  return s.replace(/[\u0000-\u001f\u007f<>&"'`\\]/g, '').replace(/\s+/g, ' ').trim().slice(0, max);
}
