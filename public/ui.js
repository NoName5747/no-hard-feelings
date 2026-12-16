// Menus that aren't the HUD: settings (sliders + keybinds), the lobby panel on the
// pause screen, the match bar at the top, the countdown and the awards screen.
import { ACTIONS, keyName } from './input.js';
import { MODES, MODE_IDS, AWARDS } from '/shared/modes.js';
import { esc } from './hud.js';

const $ = (id) => document.getElementById(id);
const stop = (e) => e.stopPropagation();

function loadSettings() {
  try { return JSON.parse(localStorage.getItem('nhf.settings')) || {}; } catch { return {}; }
}
function saveSetting(k, v) {
  const s = loadSettings();
  s[k] = v;
  localStorage.setItem('nhf.settings', JSON.stringify(s));
}

// ---------- settings ----------
// opts: { input, getVolume, setVolume, getFov, setFov, onClose }
export class SettingsUI {
  constructor(opts) {
    this.o = opts;
    this.el = $('settings');
    this.el.addEventListener('mousedown', stop);
    this.el.addEventListener('click', stop);
    $('openSettings').addEventListener('click', (e) => { e.stopPropagation(); this.open(); });
  }
  get isOpen() { return !this.el.classList.contains('hidden'); }

  open() {
    this.el.classList.remove('hidden');
    this.render();
  }
  close() {
    this.o.input.capture = null;
    this.el.classList.add('hidden');
    this.o.onClose?.();
  }

  render() {
    const { input } = this.o;
    const sensUi = Math.round(input.sens / 0.0022 * 100);
    const vol = Math.round(this.o.getVolume() * 100);
    const fov = this.o.getFov();
    const rows = ACTIONS.map(([id, label]) =>
      `<tr><td>${esc(label)}</td><td><button class="key" data-act="${id}">${esc(keyName(input.binds[id]))}</button></td></tr>`).join('');
    this.el.innerHTML = `<div class="panel">
      <h2>SETTINGS</h2>
      <div class="cols">
        <div class="col">
          <label>Mouse sensitivity <b id="sv">${sensUi}%</b><input id="sSens" type="range" min="20" max="300" step="5" value="${sensUi}"></label>
          <label><input id="sInv" type="checkbox" ${input.invertY ? 'checked' : ''}> Invert mouse Y</label>
          <label>Volume <b id="vv">${vol}%</b><input id="sVol" type="range" min="0" max="100" step="5" value="${vol}"></label>
          <label>Field of view <b id="fv">${fov}°</b><input id="sFov" type="range" min="60" max="110" step="1" value="${fov}"></label>
          <p class="hint">Fixed keys: left click fire, right click scope, F3 debug, F7 graphics quality. Arrow keys and Ctrl also move and crouch unless you bind them to something else.</p>
        </div>
        <div class="col keys">
          <table>${rows}</table>
          <button id="sReset" class="small">Reset keys</button>
        </div>
      </div>
      <button id="sClose" class="big">DONE</button>
    </div>`;
    $('sSens').oninput = (e) => { input.sens = 0.0022 * e.target.value / 100; $('sv').textContent = e.target.value + '%'; input.save(); };
    $('sInv').onchange = (e) => { input.invertY = e.target.checked; input.save(); };
    $('sVol').oninput = (e) => { this.o.setVolume(e.target.value / 100); $('vv').textContent = e.target.value + '%'; };
    $('sFov').oninput = (e) => { this.o.setFov(+e.target.value); $('fv').textContent = e.target.value + '°'; };
    $('sReset').onclick = () => { input.resetBinds(); this.render(); };
    $('sClose').onclick = () => this.close();
    for (const b of this.el.querySelectorAll('button.key')) {
      b.onclick = () => {
        for (const x of this.el.querySelectorAll('button.key.wait')) x.classList.remove('wait');
        b.classList.add('wait');
        b.textContent = 'press a key… (Esc = none)';
        input.capture = (code) => {
          if (code) input.bind(b.dataset.act, code);
          else { input.binds[b.dataset.act] = ''; input.rebuild(); input.save(); }
          this.render();
        };
      };
    }
  }
}
export function savedFov() { return loadSettings().fov ?? 80; }
export function saveFov(f) { saveSetting('fov', f); }

// ---------- lobby panel (on the pause screen) ----------
// opts: { send(type, body), maps: () => [{id,name}], isHost: () => bool }
export class LobbyUI {
  constructor(opts) {
    this.o = opts;
    this.el = $('lobbyPanel');
    this.el.addEventListener('click', stop);
    this.el.addEventListener('mousedown', stop);
  }
  render(match, players, hostId, myId, mapName) {
    if (!match) return;
    const s = match.set;
    const isHost = myId === hostId;
    const mode = MODES[s.mode];
    const host = players.get(hostId)?.name ?? '?';
    let html = '';
    if (match.st === 'lobby') {
      const plist = [...players.values()].map((p) => `<span class="pl" style="border-color:${p.color}">${esc(p.name)}${p.id === hostId ? ' 👑' : ''}</span>`).join('');
      if (isHost) {
        const opt = (v, label, cur) => `<option value="${esc(String(v))}" ${String(v) === String(cur) ? 'selected' : ''}>${esc(label)}</option>`;
        html = `<h3>LOBBY · you're the host</h3>
          <div class="row"><label>Mode</label><select id="lMode">${MODE_IDS.map((id) => opt(id, MODES[id].name, s.mode)).join('')}</select></div>
          <div class="desc">${esc(mode.desc)}</div>
          <div class="row"><label>Map</label><select id="lMap">${this.o.maps().map((m) => opt(m.id, m.name, s.map)).join('')}</select></div>
          <div class="row"><label>${s.mode === 'potato' ? 'Lives' : 'Win at'}</label><select id="lLimit">${mode.limits.map((l) => opt(l, `${l} ${mode.unit}`, s.limit)).join('')}</select></div>
          <div class="row"><label>Random events</label><input id="lEv" type="checkbox" ${s.events ? 'checked' : ''}></div>
          <div class="players">${plist}</div>
          <button id="lStart" class="big">START MATCH</button>
          ${players.size < mode.min ? `<div class="hint">${esc(mode.name)} needs ${mode.min}+ players.</div>` : '<div class="hint">Until then: warm-up. Nothing counts.</div>'}`;
      } else {
        html = `<h3>LOBBY</h3>
          <div class="now"><b>${esc(mode.name)}</b> on <b>${esc(mapName)}</b> · ${s.mode === 'potato' ? `${s.limit} lives` : `first to ${s.limit} ${esc(mode.unit)}`} · events ${s.events ? 'on' : 'off'}</div>
          <div class="desc">${esc(mode.desc)}</div>
          <div class="players">${plist}</div>
          <div class="hint">Waiting for ${esc(host)} (the host) to start. Warm up meanwhile.</div>`;
      }
    } else {
      html = `<h3>${match.st === 'awards' ? 'MATCH OVER' : esc(mode.name.toUpperCase())}</h3>
        <div class="now">on <b>${esc(mapName)}</b> · ${s.mode === 'potato' ? `${s.limit} lives` : `first to ${s.limit} ${esc(mode.unit)}`}</div>
        ${isHost ? '<button id="lAbort" class="small">End match (back to the lobby)</button>' : ''}`;
    }
    if (html === this.last) return;   // don't rebuild under the mouse every frame
    this.last = html;
    this.el.innerHTML = html;
    const send = (body) => this.o.send('lobby', body);
    if ($('lMode')) $('lMode').onchange = (e) => send({ mode: e.target.value });
    if ($('lMap')) $('lMap').onchange = (e) => send({ map: e.target.value });
    if ($('lLimit')) $('lLimit').onchange = (e) => send({ limit: Number(e.target.value) });
    if ($('lEv')) $('lEv').onchange = (e) => send({ events: e.target.checked });
    if ($('lStart')) $('lStart').onclick = () => this.o.send('start', {});
    if ($('lAbort')) {
      const b = $('lAbort');
      b.onclick = () => {
        if (b.dataset.armed) { this.o.send('abort', {}); return; }
        b.dataset.armed = '1'; b.textContent = 'Sure? Click again';
        setTimeout(() => { delete b.dataset.armed; b.textContent = 'End match (back to the lobby)'; }, 3000);
      };
    }
  }
}

// ---------- awards screen ----------
export function showAwards(result, players, myId) {
  const el = $('awards');
  if (!result) { el.classList.add('hidden'); return; }
  const P = (id) => players.get(id);
  const name = (id) => { const p = P(id); return p ? `<b style="color:${p.color}">${esc(p.name)}</b>` : '<b>someone who left</b>'; };
  const unit = result.mode === 'potato' ? 'lives left' : MODES[result.mode]?.unit ?? 'points';
  const places = ['🥇', '🥈', '🥉'];
  const order = [1, 0, 2];   // 2nd, 1st, 3rd on the podium
  const pod = order.filter((i) => result.podium[i]).map((i) => {
    const [id, pts] = result.podium[i];
    const p = P(id);
    return `<div class="step s${i + 1}"><div class="who" style="background:${p?.color ?? '#888'}"></div><div class="nm">${name(id)}</div>
      <div class="pts">${result.mode === 'potato' && pts <= 0 ? 'mashed' : `${pts} ${esc(pts === 1 ? unit.replace('lives', 'life').replace(/points$/, 'point').replace(/seconds/, 'second') : unit)}`}</div><div class="block">${places[i]}</div></div>`;
  }).join('');
  const cards = result.awards.map(([key, id, n]) => {
    const a = AWARDS.find((x) => x[0] === key);
    if (!a) return '';
    return `<div class="award"><div class="t">${esc(a[1])}</div><div class="n">${name(id)}</div><div class="d">${esc(a[2].replace('{n}', n))}</div></div>`;
  }).join('');
  const why = result.reason === 'time' ? 'Time is up!' : result.reason === 'players' ? 'Not enough players left.' : result.reason === 'last' ? 'Last one standing!' : '';
  el.innerHTML = `<h1>${result.winner === myId ? 'YOU WIN!' : `${name(result.winner)} WINS`}</h1>
    <div class="why">${esc(why)}</div>
    <div class="podium">${pod}</div>
    <div class="awardlist">${cards || '<div class="award"><div class="t">No awards</div><div class="d">Everyone behaved. Suspicious.</div></div>'}</div>
    <div class="back" id="awardsBack"></div>`;
  el.classList.remove('hidden');
}
