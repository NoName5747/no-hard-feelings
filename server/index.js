// NO HARD FEELINGS - host entry point.
// Serves the browser client over HTTP and runs the game over WebSockets.
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';
import { PORT_DEFAULT, TICK_RATE } from '../shared/constants.js';
import { decode } from '../shared/protocol.js';
import { initPhysics } from './physics.js';
import { Game } from './game.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = Number(process.env.PORT) || PORT_DEFAULT;

// URL prefix -> directory on disk. Everything is local: no CDN, no internet needed.
const MOUNTS = [
  ['/vendor/three/', path.join(ROOT, 'node_modules/three/build')],
  ['/vendor/rapier/', path.join(ROOT, 'node_modules/@dimforge/rapier3d-compat/dist')],
  ['/shared/', path.join(ROOT, 'shared')],
  ['/', path.join(ROOT, 'public')],
];
const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.png': 'image/png', '.svg': 'image/svg+xml',
  '.wasm': 'application/wasm', '.ico': 'image/x-icon',
};
const gzCache = new Map(); // path -> {mtime, gz}

function resolveFile(urlPath) {
  for (const [prefix, dir] of MOUNTS) {
    if (!urlPath.startsWith(prefix)) continue;
    let rel = urlPath.slice(prefix.length) || 'index.html';
    const file = path.resolve(dir, rel);
    if (!file.startsWith(dir + path.sep) && file !== dir) return null; // no ../ escapes
    return file;
  }
  return null;
}

const server = http.createServer((req, res) => {
  let urlPath;
  try { urlPath = decodeURIComponent(new URL(req.url, 'http://x').pathname); } catch { res.writeHead(400).end(); return; }
  const file = resolveFile(urlPath);
  if (!file) { res.writeHead(404).end('nope'); return; }
  fs.stat(file, (err, st) => {
    if (err || !st.isFile()) { res.writeHead(404).end('nope'); return; }
    const type = TYPES[path.extname(file)] || 'application/octet-stream';
    const headers = { 'Content-Type': type, 'Cache-Control': 'no-cache' };
    const wantsGz = /\bgzip\b/.test(req.headers['accept-encoding'] || '') && /text|javascript|json|wasm|svg/.test(type);
    if (!wantsGz) { res.writeHead(200, headers); fs.createReadStream(file).pipe(res); return; }
    const cached = gzCache.get(file);
    if (cached && cached.mtime === st.mtimeMs) {
      res.writeHead(200, { ...headers, 'Content-Encoding': 'gzip' }).end(cached.gz);
      return;
    }
    fs.readFile(file, (e2, buf) => {
      if (e2) { res.writeHead(500).end(); return; }
      zlib.gzip(buf, { level: 6 }, (e3, gz) => {
        if (e3) { res.writeHead(200, headers).end(buf); return; }
        gzCache.set(file, { mtime: st.mtimeMs, gz });
        res.writeHead(200, { ...headers, 'Content-Encoding': 'gzip' }).end(gz);
      });
    });
  });
});

const R = await initPhysics();
const game = new Game(R);

const wss = new WebSocketServer({ server, path: '/ws', maxPayload: 64 * 1024 });
wss.on('connection', (ws, req) => {
  ws._socket?.setNoDelay?.(true);
  const conn = game.onConnect(ws);
  if (!conn) return;
  ws.on('message', (raw) => {
    const msg = decode(raw);
    if (msg) {
      try { game.onMessage(conn, msg); } catch (e) { console.error('message error', e); }
    }
  });
  ws.on('close', () => game.onClose(conn));
  ws.on('error', () => {});
});

// Fixed-step loop: catches up if the timer fires late, never runs ahead.
// Timers are coarse on some systems (Windows wakes Node up only every ~15.6 ms, which is
// almost a whole 16.7 ms tick), so ticks and snapshots would go out in uneven bursts and every
// player would see stutter. We measure how late setTimeout really fires, sleep only while there
// is time to spare, and wait out the last bit with setImmediate (which keeps network I/O flowing).
// Set NHF_LOWCPU=1 to never spin (smoother on nothing, but lighter on a weak host laptop).
const stepMs = 1000 / TICK_RATE;
const LOWCPU = !!process.env.NHF_LOWCPU;
const DEBUG = !!process.env.NHF_DEBUG;
let last = performance.now(), acc = 0;
let late = stepMs;            // how late setTimeout fires (ms); assume the worst until measured
// A separate probe measures that, so the game loop itself never has to risk a long sleep.
const overs = [];
const probe = () => {
  const t = performance.now();
  setTimeout(() => {
    overs.push(performance.now() - t - 1);
    if (overs.length > 10) overs.shift();
    late = Math.max(...overs);      // plan for the worst recent wake-up, not the average
  }, 1);
};
for (let i = 0; i < 5; i++) setTimeout(probe, i * 20);
setInterval(probe, 1000).unref();
const tickStats = { sum: 0, n: 0, gaps: [] };
let lastStep = 0;
if (DEBUG) setInterval(() => {
  const g = tickStats.gaps.sort((a, b) => a - b);
  const p = (q) => (g[Math.floor(g.length * q)] ?? 0).toFixed(1);
  console.log(`[debug] avg tick ${(tickStats.sum / Math.max(1, tickStats.n)).toFixed(3)} ms, gap p50 ${p(0.5)} p99 ${p(0.99)} max ${p(1 - 1e-9)} ms, timer late ${late.toFixed(1)} ms, ${game.players.size} players`);
  tickStats.sum = tickStats.n = 0; tickStats.gaps = [];
}, 2000);
function loop() {
  const now = performance.now();
  acc += now - last; last = now;
  let steps = 0;
  while (acc >= stepMs && steps < 5) {
    const t0 = performance.now();
    if (DEBUG && lastStep) tickStats.gaps.push(t0 - lastStep);
    lastStep = t0;
    try { game.step(); } catch (e) { console.error('tick error', e); }
    tickStats.sum += performance.now() - t0; tickStats.n++;
    acc -= stepMs; steps++;
  }
  if (steps === 5) acc = 0; // server hiccup: drop the backlog rather than spiral
  const wait = stepMs - acc;
  const margin = Math.min(late, stepMs) + 0.5;
  if (LOWCPU || wait > margin + 1) {
    setTimeout(loop, Math.max(1, Math.floor(LOWCPU ? wait - 1 : wait - margin)));
  } else setImmediate(loop);
}
loop();

server.on('error', (e) => {
  if (e.code === 'EADDRINUSE') {
    console.error(`\n  Port ${PORT} is already in use. Is the game already running in another window?`);
    console.error('  Close that window (or press Ctrl+C in it), then run npm start again.');
    console.error('  Or use another port:  PORT=3001 npm start   (PowerShell: $env:PORT=3001; npm start)\n');
  } else console.error(e);
  process.exit(1);
});
wss.on('error', () => {}); // ws re-emits the server's listen error; handled above

server.listen(PORT, '0.0.0.0', () => {
  const ips = [];
  for (const [name, addrs] of Object.entries(os.networkInterfaces())) {
    for (const a of addrs || []) {
      if (a.family === 'IPv4' || a.family === 4) if (!a.internal) ips.push({ name, ip: a.address });
    }
  }
  console.log('\n  NO HARD FEELINGS server is up. Be nice. (Or don\'t.)\n');
  console.log(`  You (this PC):     http://localhost:${PORT}`);
  if (ips.length === 0) console.log('  No LAN address found. Are you connected to Wi-Fi/Ethernet?');
  for (const { name, ip } of ips) console.log(`  Friends join at:   http://${ip}:${PORT}   (${name})`);
  console.log('\n  If friends cannot connect, allow port ' + PORT + ' in your firewall (see README).\n');
});
