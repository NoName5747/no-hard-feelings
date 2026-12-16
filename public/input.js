// Keyboard + mouse -> button bitmask and look angles. Pointer lock for the mouse.
// Keys are rebindable (Settings): each action has one key, saved in localStorage.
import { BTN } from '/shared/protocol.js';

// [action, label, default key, button bit (gameplay) or null (menu-ish action)]
export const ACTIONS = [
  ['forward', 'Move forward', 'KeyW', BTN.FORWARD],
  ['back', 'Move back', 'KeyS', BTN.BACK],
  ['left', 'Move left', 'KeyA', BTN.LEFT],
  ['right', 'Move right', 'KeyD', BTN.RIGHT],
  ['jump', 'Jump', 'Space', BTN.JUMP],
  ['crouch', 'Crouch', 'KeyC', BTN.CROUCH],
  ['sprint', 'Sprint', 'ShiftLeft', BTN.SPRINT],
  ['interact', 'Use / pick up / bully', 'KeyE', BTN.INTERACT],
  ['melee', 'Frying pan', 'KeyF', BTN.MELEE],
  ['swap', 'Swap weapon', 'KeyQ', BTN.SWAP],
  ['draw', 'Draw on a face', 'KeyR', BTN.DRAW],
  ['emote1', 'Taunt 1 (crouch spam)', 'Digit1', BTN.EMOTE1],
  ['emote2', 'Taunt 2 (dance)', 'Digit2', BTN.EMOTE2],
  ['emote3', 'Taunt 3 (slow clap)', 'Digit3', BTN.EMOTE3],
  ['emote4', 'Taunt 4 (horn)', 'Digit4', BTN.EMOTE4],
  ['chat', 'Chat', 'KeyT', null],
  ['rename', 'Rename Ray text', 'KeyN', null],
  ['scores', 'Scoreboard (hold)', 'Tab', null],
  ['third', '3rd person camera', 'KeyV', null],
  ['minimap', 'Bigger minimap', 'KeyM', null],
];
const HOLD = new Set(['scores']);   // these get called on press and release
// Always on top of your binds (unless you bound the key to something else)
const EXTRA = { ArrowUp: 'forward', ArrowDown: 'back', ArrowLeft: 'left', ArrowRight: 'right', ControlLeft: 'crouch', ControlRight: 'crouch', ShiftRight: 'sprint' };

export function keyName(code) {
  if (!code) return '—';
  if (code.startsWith('Key')) return code.slice(3);
  if (code.startsWith('Digit')) return code.slice(5);
  if (code.startsWith('Numpad')) return 'Num ' + code.slice(6);
  return { Space: 'Space', ShiftLeft: 'L Shift', ShiftRight: 'R Shift', ControlLeft: 'L Ctrl', ControlRight: 'R Ctrl', AltLeft: 'L Alt', AltRight: 'R Alt',
    Tab: 'Tab', CapsLock: 'Caps', Backquote: '`', Enter: 'Enter', Backspace: 'Backspace' }[code] || code;
}

function loadSettings() {
  try { return JSON.parse(localStorage.getItem('nhf.settings')) || {}; } catch { return {}; }
}

export class Input {
  constructor(canvas) {
    this.canvas = canvas;
    this.buttons = 0;
    this.yaw = 0;
    this.pitch = 0;
    const s = loadSettings();
    this.sens = s.sens ?? (Number(localStorage.getItem('nhf.sens')) || 0.0022);
    this.invertY = !!s.invertY;
    this.binds = {};
    for (const [id, , def] of ACTIONS) this.binds[id] = s.binds?.[id] ?? def;
    this.invert = 1;          // random events flip this (INVERTED MOUSE)
    this.zoom = 1;            // <1 while scoped: slower aim so it isn't twitchy
    this.locked = false;
    this.typing = false;      // chat open: ignore game keys
    this.keyHandlers = {};    // code -> fn for fixed keys (F3, F7)
    this.actionHandlers = {}; // action -> fn for chat, scores, ...
    this.capture = null;      // settings menu waiting for a key: fn(code)
    this.rebuild();

    document.addEventListener('keydown', (e) => this.onKey(e, true));
    document.addEventListener('keyup', (e) => this.onKey(e, false));
    document.addEventListener('mousedown', (e) => {
      if (!this.locked) return;
      if (e.button === 0) this.buttons |= BTN.FIRE;
      if (e.button === 2) this.buttons |= BTN.ALT;
    });
    document.addEventListener('mouseup', (e) => {
      if (e.button === 0) this.buttons &= ~BTN.FIRE;
      if (e.button === 2) this.buttons &= ~BTN.ALT;
    });
    document.addEventListener('contextmenu', (e) => e.preventDefault());
    document.addEventListener('mousemove', (e) => {
      if (!this.locked) return;
      // Clamp crazy spikes some browsers produce on lock
      const dx = Math.max(-300, Math.min(300, e.movementX));
      const dy = Math.max(-300, Math.min(300, e.movementY));
      this.yaw -= dx * this.sens * this.invert * this.zoom;
      this.pitch -= dy * this.sens * this.invert * this.zoom * (this.invertY ? -1 : 1);
      this.pitch = Math.max(-1.55, Math.min(1.55, this.pitch));
    });
    document.addEventListener('pointerlockchange', () => {
      this.locked = document.pointerLockElement === this.canvas;
      if (!this.locked) this.buttons = 0;
      this.onLockChange?.(this.locked);
    });
    window.addEventListener('blur', () => { this.buttons = 0; });
  }

  // code -> action, from the binds (+ the always-on extras that don't clash)
  rebuild() {
    this.codeToAction = {};
    for (const [code, id] of Object.entries(EXTRA)) this.codeToAction[code] = id;
    for (const [id, code] of Object.entries(this.binds)) if (code) this.codeToAction[code] = id;
    this.bits = {};
    for (const [id, , , bit] of ACTIONS) if (bit != null) this.bits[id] = bit;
    this.buttons = 0;
  }

  // Bind `code` to `action`. Whatever used that key before loses it.
  bind(action, code) {
    for (const [id, c] of Object.entries(this.binds)) if (c === code && id !== action) this.binds[id] = '';
    this.binds[action] = code;
    this.rebuild();
    this.save();
  }
  resetBinds() {
    for (const [id, , def] of ACTIONS) this.binds[id] = def;
    this.rebuild();
    this.save();
  }
  save() {
    const s = loadSettings();
    s.binds = this.binds; s.sens = this.sens; s.invertY = this.invertY;
    localStorage.setItem('nhf.settings', JSON.stringify(s));
  }

  lock() {
    const p = this.canvas.requestPointerLock?.({ unadjustedMovement: true });
    // Firefox/older browsers don't support the option: fall back.
    if (p && p.catch) p.catch(() => this.canvas.requestPointerLock());
  }

  onKey(e, down) {
    if (this.capture) {
      if (!down) return;
      e.preventDefault();
      const cb = this.capture;
      this.capture = null;
      cb(e.code === 'Escape' ? null : e.code);
      return;
    }
    if (this.typing) return;
    if (down && this.keyHandlers[e.code]) {
      if (!e.repeat) this.keyHandlers[e.code](e);
      e.preventDefault();
      return;
    }
    const action = this.codeToAction[e.code];
    if (!action) return;
    if (e.code === 'Tab' || this.locked) e.preventDefault(); // stop Tab/Ctrl/Space doing browser things
    const bit = this.bits[action];
    if (bit != null) {
      if (down) this.buttons |= bit; else this.buttons &= ~bit;
      return;
    }
    const h = this.actionHandlers[action];
    if (!h) return;
    if (HOLD.has(action)) { if (!down || !e.repeat) h(down); }
    else if (down && !e.repeat) h(e);
  }
}
