// DOM HUD: debug overlay, player list, chat, toasts.
const $ = (id) => document.getElementById(id);

export class Hud {
  constructor() {
    this.debugEl = $('debug');
    this.board = $('scoreboard');
    this.chatlog = $('chatlog');
    this.chatbox = $('chatbox');
    this.toastEl = $('toast');
    this.hpEl = $('hp');
    this.hpFill = this.hpEl.querySelector('.fill');
    this.weaponsEl = $('weapons');
    this.killfeed = $('killfeed');
    this.hitmarker = $('hitmarker');
    this.dmgflash = $('dmgflash');
    this.yolkEl = $('yolk');
    this.deathEl = $('death');
    this.bannerEl = $('banner');
    this.lastWeaponsKey = '';
    this.showDebug = localStorage.getItem('nhf.debug') === '1';
    this.debugEl.classList.toggle('hidden', !this.showDebug);
  }

  toggleDebug() {
    this.showDebug = !this.showDebug;
    localStorage.setItem('nhf.debug', this.showDebug ? '1' : '0');
    this.debugEl.classList.toggle('hidden', !this.showDebug);
  }

  setDebug(lines) { if (this.showDebug) this.debugEl.textContent = lines.join('\n'); }

  showBoard(show, players, hostId, myId, scores, looks, mode = 'ffa', outIds = []) {
    this.board.classList.toggle('hidden', !show);
    if (!show) return;
    const list = [...players.values()].map((p) => ({ p, s: scores.get(p.id) || [p.id, 0, 0, 0, 0, 0] }));
    list.sort((a, b) => b.s[3] - a.s[3] || b.s[1] - a.s[1]);
    const rows = list.map(({ p, s }) => {
      const lk = looks?.get(p.id);
      let tags = p.id === hostId ? ' 👑' : '';
      if (outIds.includes(p.id)) tags += ' <small style="color:#999">OUT</small>';
      if (lk?.underdog) tags += ' <small style="color:#ffb02e">UNDERDOG</small>';
      if (lk?.nemesisOfMe) tags += ' <small style="color:#ff3b3b">☠ YOUR NEMESIS</small>';
      const alias = lk?.alias ? ` <small style="opacity:.75">aka "${esc(lk.alias)}"</small>` : '';
      return `<tr class="${p.id === myId ? 'me' : ''}"><td><span class="dot" style="background:${p.color};display:inline-block"></span></td>` +
        `<td>${esc(p.name)}${alias}${tags}</td><td>${s[3]}</td><td>${s[1]}</td><td>${s[2]}</td><td>${s[4] ?? 0}</td><td>${s[5] ?? 0}</td></tr>`;
    });
    const label = { potato: 'LIVES', kott: 'THRONE' }[mode] || 'POINTS';
    const foot = {
      ffa: 'Points: kills, dunks and KICK ME kicks. Killing your nemesis counts double. Kill someone to steal their hats.',
      potato: 'Hot Potato: the bomb costs its holder a life when it goes off. Hit someone to pass it on. Last one standing wins.',
      kott: 'King of the Toilet: a point for every second you sit on the golden toilet alone.',
      jug: 'Juggernaut: 3 points for killing the Juggernaut (and you become it). The Juggernaut gets 1 point per kill.',
    }[mode] || '';
    this.board.innerHTML = `<h3>Victims online (${players.size})</h3><table><tr><th></th><th>NAME</th><th>${label}</th><th>KILLS</th><th>DEATHS</th><th>🎩 HATS</th><th>HUMILIATIONS</th></tr>${rows.join('')}</table>` +
      `<div style="font-size:13px;opacity:.7;margin-top:6px">${foot}</div>`;
  }

  showGameHud(on) {
    this.hpEl.classList.toggle('hidden', !on);
    this.weaponsEl.classList.toggle('hidden', !on);
    $('minimap').classList.toggle('hidden', !on);
  }

  setHealth(hp, max = 100) {
    const pct = Math.max(0, hp) / max * 100;
    this.hpFill.style.width = `${pct}%`;
    this.hpFill.classList.toggle('low', pct <= 30);
    this.hpEl.classList.toggle('jug', max > 100);
  }

  // slots: [{id, name, on, cd (0..1 remaining)}]
  setWeapons(slots) {
    const key = slots.map((s) => `${s.id}${s.on}${Math.round(s.cd * 10)}`).join('|');
    if (key === this.lastWeaponsKey) return;
    this.lastWeaponsKey = key;
    this.weaponsEl.innerHTML = slots.map((s, i) =>
      `<div class="slot ${s.on ? 'on' : ''}"><small>${s.key}</small>${esc(s.name)}<div class="bar"><div style="width:${(1 - s.cd) * 100}%"></div></div></div>`).join('');
  }

  feed(html, mine) {
    const d = document.createElement('div');
    d.innerHTML = html;
    if (mine) d.className = 'mine';
    this.killfeed.appendChild(d);
    while (this.killfeed.children.length > 6) this.killfeed.firstChild.remove();
    setTimeout(() => { d.style.opacity = '0'; }, 6000);
    setTimeout(() => d.remove(), 7000);
  }

  hit(kill) {
    const h = this.hitmarker;
    h.classList.toggle('kill', !!kill);
    h.classList.add('on');
    clearTimeout(this.hmTimer);
    this.hmTimer = setTimeout(() => h.classList.remove('on'), kill ? 250 : 90);
  }

  hurt() {
    this.dmgflash.classList.add('on');
    clearTimeout(this.dfTimer);
    this.dfTimer = setTimeout(() => this.dmgflash.classList.remove('on'), 60);
  }

  // egg yolk on your screen: a few blobs that slide down and fade
  yolk(n = 3) {
    for (let i = 0; i < n; i++) {
      const y = document.createElement('div');
      y.className = 'y';
      const size = 140 + Math.random() * 220;
      y.style.width = y.style.height = size + 'px';
      y.style.left = (Math.random() * 90 - 5) + 'vw';
      y.style.top = (Math.random() * 70) + 'vh';
      this.yolkEl.appendChild(y);
      requestAnimationFrame(() => { y.style.transform = `translateY(${60 + Math.random() * 80}px) scaleY(1.25)`; });
      setTimeout(() => { y.style.opacity = '0'; }, 4500 + Math.random() * 1500);
      setTimeout(() => y.remove(), 7000);
    }
  }
  clearYolk() { this.yolkEl.innerHTML = ''; }

  death(show, byText, title = 'YOU GOT BONKED') {
    this.deathEl.classList.toggle('hidden', !show);
    if (show) { $('deathBy').innerHTML = byText; this.deathEl.querySelector('h2').textContent = title; }
  }
  // slow-mo replay banner. While it's up, the big death text waits.
  killcam(on, html = '') {
    $('killcam').classList.toggle('hidden', !on);
    if (on) $('killcamBy').innerHTML = html;
    this.deathEl.classList.toggle('waiting', on);
  }

  deathTimer(s) { $('deathTimer').textContent = s > 0 ? `Respawning in ${s.toFixed(1)}...` : ''; }

  // Match event pill at the top: html or null to hide. warn = flashing countdown style
  eventBar(html, warn = false) {
    const el = $('mev');
    if (!html) { el.classList.add('hidden'); this.mevHtml = null; return; }
    el.classList.remove('hidden');
    el.classList.toggle('warn', warn);
    if (html !== this.mevHtml) { el.innerHTML = html; this.mevHtml = html; }
  }
  lavaGlow(on) { $('lavaGlow').classList.toggle('hidden', !on); }

  banner(text, sub = '', ms = 1300) {
    const now = performance.now();
    if (this.bannerUntil && now < this.bannerUntil - 300 && (this.bannerQ ||= []).length < 3) {
      // another banner is still up: show this one right after it
      this.bannerQ.push([text, sub, ms]);
      clearTimeout(this.bqTimer);
      this.bqTimer = setTimeout(() => this.nextBanner(), this.bannerUntil - now);
      return;
    }
    this.showBanner(text, sub, ms);
  }
  nextBanner() {
    const b = this.bannerQ?.shift();
    if (!b) return;
    this.showBanner(...b);
    if (this.bannerQ.length) this.bqTimer = setTimeout(() => this.nextBanner(), b[2]);
  }
  showBanner(text, sub, ms) {
    this.bannerUntil = performance.now() + ms;
    this.bannerEl.innerHTML = `${esc(text)}${sub ? `<small>${sub}</small>` : ''}`;
    this.bannerEl.classList.add('on');
    clearTimeout(this.bnTimer);
    this.bnTimer = setTimeout(() => this.bannerEl.classList.remove('on'), ms);
  }

  chat(name, color, text) {
    const d = document.createElement('div');
    d.innerHTML = name ? `<b style="color:${color}">${esc(name)}:</b> ${esc(text)}` : `<i>${esc(text)}</i>`;
    this.chatlog.appendChild(d);
    while (this.chatlog.children.length > 8) this.chatlog.firstChild.remove();
    setTimeout(() => { d.style.opacity = '0'; }, 9000);
    setTimeout(() => d.remove(), 10000);
  }

  openChat(onSend, onClose, prefill = '') {
    const box = this.chatbox;
    box.classList.remove('hidden');
    box.value = prefill;
    box.focus();
    const done = (send) => {
      box.removeEventListener('keydown', key);
      box.classList.add('hidden');
      box.blur();
      if (send && box.value.trim()) onSend(box.value.trim());
      onClose();
    };
    const key = (e) => {
      e.stopPropagation();
      if (e.key === 'Enter') done(true);
      else if (e.key === 'Escape') done(false);
    };
    box.addEventListener('keydown', key);
  }

  // Bucket / plunger over your face. kind: 'bucket' | 'plunger' | null
  blind(kind, key = 'E') {
    const el = $('blind');
    if (kind !== this.blindKind) {
      this.blindKind = kind;
      el.className = kind ? kind + (kind === 'plunger' ? (Math.random() < 0.5 ? ' left' : ' right') : '') : '';
    }
    if (kind) el.querySelector('.mash').textContent = `MASH ${key} TO GET THE ${kind.toUpperCase()} OFF!`;
  }
  kickMeNote(on) { $('signNote').style.display = on ? 'block' : 'none'; }

  // Sticky Note Pistol: a rude note slapped on your screen for a few seconds.
  stickyNote(seed) {
    const NOTES = ['KICK ME', 'loser :)', 'no hard feelings', 'ur aim lol', 'BONK', 'get good', 'smell ya later', 'L', 'nice try', 'reminder: you suck', 'call your mum', 'skill issue'];
    const COLORS = ['#fff475', '#ffb3d9', '#a7f0ff', '#b6ff9e', '#ffcf8a'];
    const el = document.createElement('div');
    el.className = 'note';
    el.textContent = NOTES[seed % NOTES.length];
    el.style.background = COLORS[(seed >> 3) % COLORS.length];
    el.style.left = `${8 + Math.random() * 72}%`;
    el.style.top = `${10 + Math.random() * 60}%`;
    el.style.transform = `rotate(${(Math.random() - 0.5) * 30}deg) scale(1.3)`;
    const box = $('notes');
    box.appendChild(el);
    requestAnimationFrame(() => { el.style.transform = el.style.transform.replace('scale(1.3)', 'scale(1)'); });
    while (box.children.length > 8) box.firstChild.remove();
    setTimeout(() => { el.style.opacity = '0'; }, 6000);
    setTimeout(() => el.remove(), 7000);
  }
  clearNotes() { $('notes').innerHTML = ''; }

  toast(text, ms = 1800) {
    this.toastEl.textContent = text;
    clearTimeout(this.toastTimer);
    this.toastTimer = setTimeout(() => { this.toastEl.textContent = ''; }, ms);
  }
}

export function esc(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
}
