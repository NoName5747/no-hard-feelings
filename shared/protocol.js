// Every message that crosses the wire is defined here. Messages are JSON
// objects with a short `t` (type) field. Keep it boring and greppable.

export const PROTOCOL_VERSION = 1;

// Client -> Server
export const C2S = {
  HELLO: 'hello',     // { name, color }                       first message after connecting
  INPUT: 'in',        // { c: [[seq, buttons, yaw, pitch, viewTime], ...] }
  PING: 'ping',       // { c: clientTimeMs }
  CHAT: 'chat',       // { m: text }
};

// Server -> Client
export const S2C = {
  WELCOME: 'welcome', // { id, tick, time, map, players:[info], hostId, version }
  JOIN: 'join',       // { p: info }
  LEAVE: 'leave',     // { id }
  SNAPSHOT: 'snap',   // { k: tick, tm: serverTimeMs, p: [playerState...] }
  PONG: 'pong',       // { c: clientTimeMs, s: serverTimeMs }
  CHAT: 'chat',       // { id, m }
  NOTICE: 'notice',   // { m }  (server text, e.g. "lobby full")
  HOST: 'host',       // { id }  host changed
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
};

// Player state flags (in snapshots)
export const PF = {
  GROUNDED: 1 << 0,
  CROUCH: 1 << 1,
  DEAD: 1 << 2,
};

// Snapshot player state layout (array for compactness):
// [id, x, y, z, vx, vy, vz, yaw, pitch, flags, ackSeq, teleported(0/1)]
export const PS = { ID: 0, X: 1, Y: 2, Z: 3, VX: 4, VY: 5, VZ: 6, YAW: 7, PITCH: 8, FLAGS: 9, ACK: 10, TELE: 11 };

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
