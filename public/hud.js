// DOM HUD: debug overlay, player list, chat, toasts.
const $ = (id) => document.getElementById(id);

export class Hud {
  constructor() {
    this.debugEl = $('debug');
    this.board = $('scoreboard');
    this.chatlog = $('chatlog');
    this.chatbox = $('chatbox');
    this.toastEl = $('toast');
    this.showDebug = localStorage.getItem('nhf.debug') === '1';
    this.debugEl.classList.toggle('hidden', !this.showDebug);
  }

  toggleDebug() {
    this.showDebug = !this.showDebug;
    localStorage.setItem('nhf.debug', this.showDebug ? '1' : '0');
    this.debugEl.classList.toggle('hidden', !this.showDebug);
  }

  setDebug(lines) { if (this.showDebug) this.debugEl.textContent = lines.join('\n'); }

  showBoard(show, players, hostId, myId) {
    this.board.classList.toggle('hidden', !show);
    if (!show) return;
    const rows = [...players.values()].map((p) => {
      const tags = [p.id === hostId ? ' 👑 host' : '', p.id === myId ? ' (you)' : ''].join('');
      return `<div class="row"><span class="dot" style="background:${p.color}"></span><span>${esc(p.name)}${tags}</span></div>`;
    });
    this.board.innerHTML = `<h3>Victims online (${players.size})</h3>${rows.join('')}`;
  }

  chat(name, color, text) {
    const d = document.createElement('div');
    d.innerHTML = name ? `<b style="color:${color}">${esc(name)}:</b> ${esc(text)}` : `<i>${esc(text)}</i>`;
    this.chatlog.appendChild(d);
    while (this.chatlog.children.length > 8) this.chatlog.firstChild.remove();
    setTimeout(() => { d.style.opacity = '0'; }, 9000);
    setTimeout(() => d.remove(), 10000);
  }

  openChat(onSend, onClose) {
    const box = this.chatbox;
    box.classList.remove('hidden');
    box.value = '';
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

  toast(text, ms = 1800) {
    this.toastEl.textContent = text;
    clearTimeout(this.toastTimer);
    this.toastTimer = setTimeout(() => { this.toastEl.textContent = ''; }, ms);
  }
}

export function esc(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
}
