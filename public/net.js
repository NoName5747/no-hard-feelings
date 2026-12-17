// WebSocket wrapper: JSON messages, ping, server-clock sync and an optional
// fake-lag knob for testing prediction (?lag=120 adds ~120 ms round trip).
import { C2S, S2C, encode, decode } from '/shared/protocol.js';

const params = new URLSearchParams(location.search);
const FAKE_LAG = Math.max(0, Number(params.get('lag')) || 0);

export class Net {
  constructor() {
    this.handlers = {};
    this.ws = null;
    this.rtt = 0;
    this.offset = null;          // serverTime ≈ performance.now() + offset
    this.fakeLag = FAKE_LAG;
    this.bytesIn = 0;
    this.jitter = 4;             // ms, how unevenly snapshots arrive
  }

  on(type, fn) { this.handlers[type] = fn; }

  connect() {
    return new Promise((resolve, reject) => {
      const proto = location.protocol === 'https:' ? 'wss' : 'ws';
      const ws = new WebSocket(`${proto}://${location.host}/ws`);
      this.ws = ws;
      ws.onopen = () => { resolve(); this.pingTimer = setInterval(() => this.send(C2S.PING, { c: performance.now() }), 1000); };
      ws.onerror = () => reject(new Error('Could not reach the server.'));
      ws.onclose = () => { clearInterval(this.pingTimer); this.handlers.close?.(); };
      ws.onmessage = (ev) => {
        this.bytesIn += ev.data.length;
        if (this.fakeLag) setTimeout(() => this.dispatch(ev.data), this.fakeLag / 2);
        else this.dispatch(ev.data);
      };
    });
  }

  dispatch(raw) {
    const msg = decode(raw);
    if (!msg) return;
    if (msg.t === S2C.PONG) {
      this.rtt = this.rtt ? this.rtt * 0.8 + (performance.now() - msg.c) * 0.2 : performance.now() - msg.c;
    }
    if (msg.t === S2C.SNAPSHOT || msg.t === S2C.WELCOME) this.syncClock(msg.tm ?? msg.time);
    this.handlers[msg.t]?.(msg);
  }

  // Snapshots carry server time. sample = serverTime - localTime - oneWayLatency.
  // Track it smoothly so render time never jumps backwards.
  syncClock(serverTm) {
    const sample = serverTm - performance.now();
    if (this.offset == null || Math.abs(sample - this.offset) > 500) { this.offset = sample; return; }
    const dev = Math.abs(sample - this.offset);
    this.jitter += (Math.min(dev, 150) - this.jitter) * 0.05;
    this.offset += (sample - this.offset) * (sample > this.offset ? 0.1 : 0.02);
  }

  // How far in the past to draw other players: enough to always have a snapshot on both
  // sides (2 snapshot intervals at 60 Hz) plus a margin for this connection's jitter.
  // A quiet wired LAN ends up around 40 ms, Wi-Fi a bit more.
  interpDelay() {
    return Math.max(38, Math.min(180, 33 + this.jitter * 2.5 + 5 + (this.fakeLag ? 10 : 0)));
  }

  serverNow() { return performance.now() + (this.offset ?? 0); }

  send(type, body) {
    if (!this.ws || this.ws.readyState !== 1) return;
    const data = encode(type, body);
    if (this.fakeLag) setTimeout(() => this.ws.readyState === 1 && this.ws.send(data), this.fakeLag / 2);
    else this.ws.send(data);
  }
}
