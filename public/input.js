// Keyboard + mouse -> button bitmask and look angles. Pointer lock for the mouse.
import { BTN } from '/shared/protocol.js';

const KEYMAP = {
  KeyW: BTN.FORWARD, KeyS: BTN.BACK, KeyA: BTN.LEFT, KeyD: BTN.RIGHT,
  ArrowUp: BTN.FORWARD, ArrowDown: BTN.BACK, ArrowLeft: BTN.LEFT, ArrowRight: BTN.RIGHT,
  Space: BTN.JUMP, ControlLeft: BTN.CROUCH, ControlRight: BTN.CROUCH, KeyC: BTN.CROUCH,
  ShiftLeft: BTN.SPRINT, ShiftRight: BTN.SPRINT,
  KeyE: BTN.INTERACT, KeyF: BTN.MELEE, KeyQ: BTN.SWAP, KeyR: BTN.DRAW,
  Digit1: BTN.EMOTE1, Digit2: BTN.EMOTE2, Digit3: BTN.EMOTE3, Digit4: BTN.EMOTE4,
};

export class Input {
  constructor(canvas) {
    this.canvas = canvas;
    this.buttons = 0;
    this.yaw = 0;
    this.pitch = 0;
    this.sens = Number(localStorage.getItem('nhf.sens')) || 0.0022;
    this.invert = 1;          // random events can flip this later
    this.zoom = 1;            // <1 while scoped: slower aim so it isn't twitchy
    this.locked = false;
    this.typing = false;      // chat open: ignore game keys
    this.keyHandlers = {};    // code -> fn for non-movement keys (Tab, T, V...)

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
      this.pitch -= dy * this.sens * this.invert * this.zoom;
      this.pitch = Math.max(-1.55, Math.min(1.55, this.pitch));
    });
    document.addEventListener('pointerlockchange', () => {
      this.locked = document.pointerLockElement === this.canvas;
      if (!this.locked) this.buttons = 0;
      this.onLockChange?.(this.locked);
    });
    window.addEventListener('blur', () => { this.buttons = 0; });
  }

  lock() {
    const p = this.canvas.requestPointerLock?.({ unadjustedMovement: true });
    // Firefox/older browsers don't support the option: fall back.
    if (p && p.catch) p.catch(() => this.canvas.requestPointerLock());
  }

  onKey(e, down) {
    if (this.typing) return;
    if (down && this.keyHandlers[e.code]) {
      if (!e.repeat) this.keyHandlers[e.code](e);
      e.preventDefault();
      return;
    }
    if (e.code === 'Tab') { e.preventDefault(); this.keyHandlers.TabUp?.(down); return; }
    const bit = KEYMAP[e.code];
    if (bit === undefined) return;
    if (this.locked) e.preventDefault(); // stop Ctrl/Space doing browser things
    if (down) this.buttons |= bit; else this.buttons &= ~bit;
  }
}
