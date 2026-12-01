(() => {
  const C = Chess;
  const $ = id => document.getElementById(id);
  const RM = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const NAMES = { p: 'pawn', n: 'knight', b: 'bishop', r: 'rook', q: 'queen', k: 'king' };
  const PV = { p: 1, n: 3, b: 3, r: 5, q: 9 };
  const TCS = [['1+0', 60, 0], ['3+2', 180, 2], ['5+3', 300, 3], ['10+0', 600, 0], ['∞', 0, 0]];
  const SAMPLE = 'e2e4 e7e5 g1f3 b8c6 f1c4 f8c5 c2c3 g8f6 d2d4 e5d4 c3d4 c5b4 c1d2 b4d2 b1d2 d7d5 e4d5 f6d5 d1b3 c6e7 e1g1 e8g8 f1e1 c7c6'.split(' ');
  const SW = [['sound', 'Sound', 'Clicks, thuds, alarms'], ['hints', 'Legal moves', 'Dots on targets'], ['coords', 'Coordinates', 'Files and ranks'], ['autoflip', 'Auto-flip', 'Turn after each move']];
  const THEMES = [['obsidian', 'Obsidian', '#45454c', '#2a2a2f'], ['bone', 'Bone', '#d9d5cf', '#8c857c'], ['dither', 'Dither', '#4b4b52', '#202024']];
  const S = { sound: true, hints: true, coords: true, autoflip: false };
  let G = null, theme = 'obsidian', flipped = false, nextTc = null, busy = false;
  let mode = 'bot', GL = null, GO = null, localNames = ['Player one', 'Player two'], localFlip = false, touched = false;
  const NET = { ok: false, db: null, user: null, room: null, me: null, canWrite: null, code: null, ref: null, data: null, unsub: null,
    my: null, games: [], names: {}, groom: null, peersBy: new Set(), loadT: 0, first: true, flagSent: false, err: '', lobbySeen: false };
  const isOnline = () => mode === 'online';
  const isBot = () => mode === 'bot';
  const WEB = window.EVIL_HOST === 'web';
  const P2P = () => WEB && !!window.evilPlatform && window.evilPlatform.kind === 'p2p';
  const PLAT = () => (WEB ? window.evilPlatform : window.claude);
  const LV = { easy: 'Easy', medium: 'Medium', hard: 'Hard' };
  const BOT = { level: 'medium', col: 'w', human: 'w', name: 'You', thinking: false, req: 0, worker: null, pending: null };
  let GB = null;
  const botName = () => `Evil Bot · ${LV[BOT.level]}`;
  const seated = () => NET.my === 'w' || NET.my === 'b';
  const bothSeated = () => !!(NET.data && NET.data.seats.w && NET.data.seats.b);
  let sel = -1, drag = null, hover = -1, pendingPromo = null, hint = null, coolUntil = 0, lastT = performance.now();
  let PE = [], LC = { s: null, list: [] };
  const board = $('board');

  // ---------------- game model ----------------
  const tcOf = k => TCS.find(t => t[0] === k) || TCS[2];
  function fresh(k) {
    const t = tcOf(k), s0 = C.parseFEN(C.START);
    G = { tc: t[0], base: t[1] * 1000, inc: t[2] * 1000, timed: t[1] > 0, states: [s0], moves: [], keys: [C.key(s0)],
      clock: { w: t[1] * 1000, b: t[1] * 1000 }, running: false, paused: false, result: null, view: null, offer: null };
    return G;
  }
  const live = () => G.states[G.states.length - 1];
  const shownIdx = () => (G.view == null ? G.states.length - 1 : G.view);
  const shown = () => G.states[shownIdx()];
  const canPlay = () => !G.result && G.view == null && !G.paused && !pendingPromo && !busy &&
    (!isBot() || (live().turn === BOT.human && !BOT.thinking)) &&
    (!isOnline() || (!!NET.data && G.code === NET.data.code && seated() && bothSeated() && live().turn === NET.my && !lobbyOpen));
  const legalNow = () => { if (LC.s !== live()) LC = { s: live(), list: C.legal(live()) }; return LC.list; };
  const targets = sq => legalNow().filter(m => m.from === sq);
  const name = c => (c === 'w' ? $('nW') : $('nB')).value.trim() || (c === 'w' ? 'White' : 'Black');
  const score = r => (r === '1/2-1/2' ? '½–½' : r.replace('-', '–'));
  const parseUci = (s, u) => C.legal(s).find(m => C.sqName(m.from) === u.slice(0, 2) && C.sqName(m.to) === u.slice(2, 4) && (m.promo || '') === (u[4] || ''));

  function commit(m, opt = {}) {
    const s = live(), san = C.san(s, m, legalNow()), before = { ...G.clock };
    const n = C.make(s, m);
    if (G.timed && !opt.silent && !opt.remote) G.clock[s.turn] += G.inc;
    G.moves.push({ m, san, uci: C.sqName(m.from) + C.sqName(m.to) + (m.promo || ''), before, after: { ...G.clock } });
    G.states.push(n);
    G.keys.push(C.key(n));
    const st = C.status(n, G.keys);
    if (opt.silent) { if (st.over) G.result = { result: st.result, reason: st.reason, winner: st.winner || null }; return; }
    if (G.timed) { G.running = true; lastT = performance.now(); }
    if (G.offer) { G.offer = null; drawOffer('no'); }
    sel = -1; hint = null;
    sound(st.over && st.reason === 'checkmate' ? 'cap' : C.inCheck(n) ? 'check' : m.captured ? 'cap' : 'move');
    render({ move: m, ash: true });
    if (st.over) end(st.result, st.reason, st.winner || null);
    if (isOnline() && !opt.remote) pushMove();
    if (isBot() && !opt.bot && !st.over) scheduleBot();
  }

  function end(result, reason, winner) {
    G.result = { result, reason, winner };
    G.running = false;
    cancelPromo();
    sound('end');
    const burnKing = winner && ['checkmate', 'resignation', 'time'].includes(reason);
    setTimeout(() => {
      if (burnKing) {
        const sq = live().board.indexOf(winner === 'w' ? 'k' : 'K');
        const e = PE.find(x => x.sq === sq);
        if (e) { const p = sqCenter(sq); burst(p.x, p.y, e.p < 'a' ? 'w' : 'b', 130, 1.25); e.el.classList.add('burnt'); }
      }
      if (reason === 'checkmate') confetti();
      showOver();
    }, reason === 'checkmate' ? 420 : 140);
    render({});
  }

  function takeback() {
    if (!G.moves.length) return;
    const last = G.moves.pop();
    G.states.pop(); G.keys.pop();
    G.clock = { ...last.before };
    G.result = null; G.view = null; G.paused = false; sel = -1; hint = null;
    G.running = G.timed && G.moves.length > 0;
    lastT = performance.now();
    hideOver();
    render({});
    sound('move');
  }

  function flag(side) {
    const w = C.opp(side);
    if (!C.hasMatingMaterial(live().board, w)) end('1/2-1/2', 'timeout vs insufficient material', null);
    else end(w === 'w' ? '1-0' : '0-1', 'time', w);
  }

  // ---------------- geometry ----------------
  const sqXY = sq => (flipped ? [7 - (sq & 7), sq >> 3] : [sq & 7, 7 - (sq >> 3)]);
  function sqAt(e) {
    const r = board.getBoundingClientRect();
    const c = Math.floor((e.clientX - r.left) / (r.width / 8)), w = Math.floor((e.clientY - r.top) / (r.height / 8));
    if (c < 0 || c > 7 || w < 0 || w > 7) return -1;
    return flipped ? w * 8 + (7 - c) : (7 - w) * 8 + c;
  }
  function sqCenter(sq) {
    const r = board.getBoundingClientRect(), [c, w] = sqXY(sq);
    return { x: r.left + (c + 0.5) * r.width / 8, y: r.top + (w + 0.5) * r.height / 8 };
  }

  // ---------------- drawing ----------------
  const pieceSVG = p => `<svg class="${p < 'a' ? 'pw' : 'pb'}" viewBox="0 0 100 100" aria-hidden="true"><use href="#P-${p.toLowerCase()}"/></svg>`;

  function drawSquares() {
    let h = '';
    for (let sq = 0; sq < 64; sq++) {
      const [c, w] = sqXY(sq), dark = ((sq >> 3) + (sq & 7)) % 2 === 0;
      let co = '';
      if (w === 7) co += `<span class="co cf">${'abcdefgh'[sq & 7]}</span>`;
      if (c === 0) co += `<span class="co cr">${(sq >> 3) + 1}</span>`;
      h += `<div class="sq${dark ? ' d' : ''}" style="left:${c * 12.5}%;top:${w * 12.5}%">${co}</div>`;
    }
    $('sqs').innerHTML = h;
  }

  function drawMarks() {
    const s = shown(), idx = shownIdx(), out = [];
    const at = (sq, cls) => { const [c, w] = sqXY(sq); out.push(`<i class="${cls}" style="left:${c * 12.5}%;top:${w * 12.5}%"></i>`); };
    const lm = idx > 0 ? G.moves[idx - 1].m : null;
    if (lm) { at(lm.from, 'mk-last'); at(lm.to, 'mk-last'); }
    if (C.inCheck(s)) at(s.board.indexOf(s.turn === 'w' ? 'K' : 'k'), 'mk-chk');
    if (sel >= 0 && canPlay()) {
      at(sel, 'mk-sel');
      if (S.hints) {
        const seen = new Set();
        for (const m of targets(sel)) { if (seen.has(m.to)) continue; seen.add(m.to); at(m.to, s.board[m.to] ? 'mk-cap' : 'mk-dot'); }
      }
      if (drag && drag.moved && hover >= 0 && hover !== sel) at(hover, 'mk-hov');
    }
    $('marks').innerHTML = out.join('');
  }

  function place(e) { const [c, w] = sqXY(e.sq); e.el.style.transform = `translate(${c * 100}%,${w * 100}%)`; }
  function mkPiece(p, sq, cls, delay) {
    const el = document.createElement('div');
    el.className = 'pc ' + cls;
    if (delay) el.style.setProperty('--d', delay + 'ms');
    el.innerHTML = pieceSVG(p);
    el.addEventListener('animationend', () => el.classList.remove('drop', 'fade'), { once: true });
    $('pcs').appendChild(el);
    const e = { el, p, sq };
    place(e);
    return e;
  }

  function syncPieces(bd, o) {
    const pool = PE.slice(), next = [];
    const take = f => { const i = pool.findIndex(f); return i < 0 ? null : pool.splice(i, 1)[0]; };
    if (o.move) {
      const m = o.move, e = take(x => x.sq === m.from);
      if (e) { if (bd[m.to] !== e.p) { e.p = bd[m.to]; e.el.innerHTML = pieceSVG(e.p); } e.sq = m.to; next.push(e); }
      if (m.flag === 'O-O' || m.flag === 'O-O-O') {
        const rf = m.flag === 'O-O' ? m.from + 3 : m.from - 4, rt = m.flag === 'O-O' ? m.from + 1 : m.from - 1;
        const r = take(x => x.sq === rf);
        if (r) { r.sq = rt; next.push(r); }
      }
    }
    const rest = [];
    bd.forEach((p, sq) => {
      if (!p || next.some(e => e.sq === sq)) return;
      const e = take(x => x.p === p && x.sq === sq);
      if (e) next.push(e); else rest.push({ p, sq });
    });
    for (const w of rest) {
      let bi = -1, bdist = 99;
      pool.forEach((e, i) => { if (e.p !== w.p) return; const d = Math.abs((e.sq & 7) - (w.sq & 7)) + Math.abs((e.sq >> 3) - (w.sq >> 3)); if (d < bdist) { bdist = d; bi = i; } });
      if (bi >= 0) { const e = pool.splice(bi, 1)[0]; e.sq = w.sq; next.push(e); }
      else {
        const rank = w.p < 'a' ? w.sq >> 3 : 7 - (w.sq >> 3);
        next.push(mkPiece(w.p, w.sq, o.drop ? 'drop' : 'fade', o.drop ? rank * 70 + (w.sq & 7) * 18 : 0));
      }
    }
    for (const e of pool) {
      if (o.ash && !RM) { const c = sqCenter(e.sq); burst(c.x, c.y, e.p < 'a' ? 'w' : 'b', 70, 1); e.el.classList.add('burnt'); }
      else e.el.classList.add('gone');
      setTimeout(() => e.el.remove(), 260);
    }
    for (const e of next) { if (!drag || drag.pe !== e) place(e); if (!G.result) e.el.classList.remove('burnt'); }
    PE = next;
  }

  function drawArrow() {
    const a = $('arrows');
    if (!hint || hint.ply !== G.states.length || G.view != null) { a.innerHTML = ''; return; }
    const [c1, r1] = sqXY(hint.from), [c2, r2] = sqXY(hint.to);
    const x1 = c1 + 0.5, y1 = r1 + 0.5, x2 = c2 + 0.5, y2 = r2 + 0.5, L = Math.hypot(x2 - x1, y2 - y1), ux = (x2 - x1) / L, uy = (y2 - y1) / L;
    const hx = x2 - ux * 0.1, hy = y2 - uy * 0.1, bx = hx - ux * 0.4, by = hy - uy * 0.4, px = -uy * 0.24, py = ux * 0.24;
    a.innerHTML = `<line x1="${x1 + ux * 0.22}" y1="${y1 + uy * 0.22}" x2="${bx}" y2="${by}"/><path d="M${hx} ${hy}L${bx + px} ${by + py}L${bx - px} ${by - py}Z"/>`;
  }

  function drawStrips() {
    const s = shown(), cnt = { w: { p: 0, n: 0, b: 0, r: 0, q: 0 }, b: { p: 0, n: 0, b: 0, r: 0, q: 0 } }, mat = { w: 0, b: 0 };
    for (const p of s.board) { if (!p || /k/i.test(p)) continue; const c = C.colorOf(p), t = p.toLowerCase(); cnt[c][t]++; mat[c] += PV[t]; }
    const START = { p: 8, n: 2, b: 2, r: 2, q: 1 };
    for (const c of ['w', 'b']) {
      const o = C.opp(c);
      const groups = ['q', 'r', 'b', 'n', 'p'].map(t => ({ t, n: Math.max(0, START[t] - cnt[o][t]) })).filter(g => g.n);
      const diff = mat[c] - mat[o];
      $(c === 'w' ? 'cW' : 'cB').innerHTML = groups.map(g => Array(g.n).fill(pieceSVG(o === 'w' ? g.t.toUpperCase() : g.t)).join('')).join('<span class="gap"></span>') +
        (diff > 0 ? `<span class="diff">+${diff}</span>` : '');
      $(c === 'w' ? 'sW' : 'sB').classList.toggle('on', !G.result && G.view == null && live().turn === c);
      const id = NET.data && isOnline() ? NET.data.seats[c] : null;
      $(c === 'w' ? 'hW' : 'hB').classList.toggle('on', !!id && (id === NET.me || NET.peersBy.has(id)));
    }
  }

  const moveLabel = i => `${(i >> 1) + 1}${i % 2 ? '…' : '.'} ${G.moves[i].san}`;
  function drawMoves() {
    const list = $('mlist'), cur = shownIdx();
    if (!G.moves.length) list.innerHTML = '<li class="empty" style="display:block">No moves yet. White starts.</li>';
    else {
      let h = '';
      for (let i = 0; i < G.moves.length; i += 2) {
        const b = G.moves[i + 1];
        h += `<li><span class="n">${(i >> 1) + 1}.</span><button type="button" class="mv${cur === i + 1 ? ' cur' : ''}" data-ply="${i + 1}">${esc(G.moves[i].san)}</button>` +
          (b ? `<button type="button" class="mv${cur === i + 2 ? ' cur' : ''}" data-ply="${i + 2}">${esc(b.san)}</button>` : '<span></span>') + '</li>';
      }
      list.innerHTML = h;
    }
    const el = list.querySelector('.cur');
    if (G.view == null) { list.scrollTop = list.scrollHeight; requestAnimationFrame(() => { if (G.view == null) list.scrollTop = list.scrollHeight; }); }
    else if (el) {
      const r = el.getBoundingClientRect(), lr = list.getBoundingClientRect();
      if (r.top < lr.top) list.scrollTop -= lr.top - r.top + 8; else if (r.bottom > lr.bottom) list.scrollTop += r.bottom - lr.bottom + 8;
    }
    const n = Math.ceil(G.moves.length / 2);
    $('plyNote').textContent = n ? `${n} move${n === 1 ? '' : 's'}` : '';
    $('res').textContent = G.result ? `${score(G.result.result)} · ${G.result.reason}` : '';
    $('nFirst').disabled = $('nPrev').disabled = cur === 0;
    $('nNext').disabled = $('nLast').disabled = G.view == null;
  }

  function drawStatus() {
    const st = $('status'), s = shown();
    let cls = '', html;
    if (G.view != null) html = G.view === 0 ? 'Reviewing <b>start position</b>' : `Reviewing <b>${esc(moveLabel(G.view - 1))}</b>`;
    else if (isOnline() && NET.err) { html = esc(NET.err); cls = 'hot'; }
    else if (isOnline() && lobbyOpen) { html = `<b>Lobby</b>${people.length ? ` · ${people.length} other${people.length === 1 ? '' : 's'} here` : ''}`; }
    else if (isOnline() && !NET.data) html = 'Connecting…';
    else if (isOnline() && !G.result && !bothSeated()) html = seated() ? 'Waiting for an opponent to join' : 'Waiting for players';
    else if (G.result) {
      const [t, sub] = resultInfo();
      html = `<b>${esc(t.charAt(0) + t.slice(1).toLowerCase())}</b> · ${esc(sub)}`; cls = 'hot';
    } else if (G.paused) html = '<b>Paused</b>';
    else if (hint && hint.ply === G.states.length) { html = `Hint for ${esc(name(s.turn))}: <b>${esc(hint.san)}</b>`; cls = s.turn; }
    else if (isBot() && !G.result && G.view == null && live().turn !== BOT.human) {
      html = `<b>Evil Bot</b> ${BOT.thinking ? 'is thinking…' : 'to move'}`; cls = live().turn;
    }
    else if (isOnline()) {
      const chk = C.inCheck(s), t = s.turn;
      if (!seated()) html = `Watching · <b>${esc(name(t))}</b> ${chk ? 'is in check' : 'to move'}`;
      else if (t === NET.my) html = chk ? '<b>You are in check</b>' : '<b>Your move</b>';
      else html = `Waiting for <b>${esc(oppName())}</b>${chk ? ' (in check)' : ''}`;
      if (P2P() && seated() && !NET.peersBy.size) html += ' · connecting…';
      cls = chk ? 'hot' : t;
    }
    else {
      const chk = C.inCheck(s);
      html = `<b>${esc(name(s.turn))}</b> ${chk ? 'is in check' : 'to move'}`;
      cls = chk ? 'hot' : s.turn;
    }
    st.className = 'status ' + cls;
    $('statusText').innerHTML = html;
    const alarm = !G.result && C.inCheck(live()) && !lobbyOpen, shut = !!G.result && !lobbyOpen;
    for (const eye of document.querySelectorAll('.eye')) { eye.classList.toggle('alarm', alarm); eye.classList.toggle('shut', shut); }
  }

  function drawButtons() {
    const on = isOnline(), player = on && seated() && bothSeated() && !!NET.data && G.code === NET.data.code;
    $('undo').disabled = !G.moves.length || busy || (on && (!player || !!(NET.data && NET.data.offer))) || (isBot() && G.moves.length < (BOT.human === 'w' ? 1 : 2));    $('hint').disabled = (on && !G.result) || !canPlay() || performance.now() < coolUntil;
    $('hint').title = on ? 'Hints are off in online games' : '';
    $('drawBtn').disabled = on ? (!player || !!G.result || !!(NET.data && NET.data.offer)) : !canPlay();
    $('resign').disabled = !!G.result || busy || (on && !player);
    if (!holdT && !$('resign').classList.contains('done')) $('resign').querySelector('.lbl').textContent = on || isBot() ? 'Hold to resign' : `Hold to resign · ${name(live().turn)}`;
    $('rv').disabled = on && !G.result;
    if ($('rv').disabled && $('reveal').classList.contains('open')) $('rv').click();
    $('pause').disabled = on || !G.timed || !G.running || !!G.result;
    $('pauseLayer').hidden = !G.paused;
    $('pauseIco').innerHTML = G.paused ? '<path d="M4 2.5v11l9.5-5.5z"/>' : '<rect x="3" y="2" width="3.6" height="12" rx="1"/><rect x="9.4" y="2" width="3.6" height="12" rx="1"/>';
    $('pause').setAttribute('aria-label', G.paused ? 'Resume clock' : 'Pause clock');
  }

  const fmt = ms => {
    if (!G.timed) return '∞';
    ms = Math.max(0, ms);
    if (ms < 20000) return (Math.floor(ms / 100) / 10).toFixed(1);
    const s = Math.ceil(ms / 1000);
    return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0');
  };
  let clockCache = '';
  function drawClock() {
    const turn = live().turn, started = G.moves.length > 0;
    const key = [fmt(G.clock.w), fmt(G.clock.b), turn, started, G.running, G.paused, !!G.result].join('|');
    if (key === clockCache) return;
    clockCache = key;
    for (const c of ['w', 'b']) {
      const f = $(c === 'w' ? 'fW' : 'fB'), up = c === turn;
      $(c === 'w' ? 'tW' : 'tB').textContent = fmt(G.clock[c]);
      f.classList.toggle('on', up && !G.result && !G.paused);
      f.classList.toggle('low', G.timed && G.clock[c] < 20000 && G.clock[c] > 0);
      f.classList.toggle('flag', G.timed && G.clock[c] <= 0);
      const pl = $(c === 'w' ? 'plW' : 'plB');
      pl.classList.toggle('down', started && (!up || !!G.result));
      pl.classList.toggle('live', up && G.running && !G.paused && !G.result);
      const sc = $(c === 'w' ? 'scW' : 'scB');
      sc.textContent = fmt(G.clock[c]);
      sc.classList.toggle('on', up && !G.result && !G.paused);
      sc.classList.toggle('low', G.timed && G.clock[c] < 20000 && G.clock[c] > 0);
      sc.classList.toggle('flag', G.timed && G.clock[c] <= 0);
    }
    $('lW').textContent = name('w'); $('lB').textContent = name('b');
  }

  function drawTcs() {
    const on = isOnline();
    $('tcs').hidden = on; $('onInfo').hidden = !on;
    if (on) {
      $('onText').textContent = !NET.code ? 'Online · no game open' : `Online · ${G.tc} · ${NET.my === 'w' ? 'you play White' : NET.my === 'b' ? 'you play Black' : 'watching'}`;
      const waitingLink = !!(NET.data && NET.data.private && seated() && !bothSeated() && !NET.data.result);
      $('copyCur').hidden = !waitingLink;
      $('tcNote').textContent = !NET.code ? 'Pick a game in the lobby.' :
        waitingLink ? (P2P() ? 'Send the link to your opponent and keep this page open until they join.' : 'Send the link to your opponent.') :
        G.timed ? 'Both clocks run live on both screens.' : 'No clock in this game.';
      return;
    }
    $('tcs').innerHTML = TCS.map(([k]) => `<button type="button" class="tc${nextTc === k ? ' next' : ''}" data-k="${k}" aria-pressed="${G.tc === k}">${k}</button>`).join('');
    $('botCfg').hidden = !isBot();
    if (isBot()) {
      $('bLvl').innerHTML = Object.keys(LV).map(k => `<button type="button" class="tc" data-k="${k}" aria-pressed="${BOT.level === k}">${LV[k]}</button>`).join('');
      $('bCol').innerHTML = [['w', 'White'], ['r', 'Random'], ['b', 'Black']].map(([k, t]) => `<button type="button" class="tc" data-k="${k}" aria-pressed="${BOT.col === k}">${t}</button>`).join('');
    }
    $('tcNote').textContent = nextTc ? `${nextTc} starts with the next game.` :
      isBot() && G.moves.length && !G.result && BOT.nextCol ? 'Your colour changes with the next game.' :
      !G.timed ? 'No clock. Take your time.' :
      G.running || G.result ? 'Minutes + seconds added per move.' : 'Clock starts with the next move.';
  }

  let evT = 0;
  function scheduleEval() {
    clearTimeout(evT);
    evT = setTimeout(() => {
      const s = shown(), ms = C.legal(s);
      let cp, txt = null;
      if (!ms.length) { if (C.inCheck(s)) { cp = s.turn === 'w' ? -5000 : 5000; txt = s.turn === 'w' ? '0–1' : '1–0'; } else { cp = 0; txt = '½'; } }
      else cp = C.evalWhite(s);
      $('ebar').style.width = (50 + 50 * Math.tanh(cp / 450)).toFixed(1) + '%';
      $('ev').textContent = txt || (cp >= 0 ? '+' : '−') + Math.abs(cp / 100).toFixed(1);
    }, 80);
  }

  function drawGraph() {
    const s = $('mgs'), W = s.clientWidth, H = s.clientHeight;
    if (!W || !G) return;
    const vals = G.states.map(st => { let d = 0; for (const p of st.board) if (p && !/k/i.test(p)) d += (p < 'a' ? 1 : -1) * PV[p.toLowerCase()]; return d; });
    const n = vals.length, bw = (W - 8) / Math.max(n, 30), max = Math.max(4, ...vals.map(Math.abs)), mid = H / 2, cur = shownIdx();
    let h = `<line class="ax" x1="4" x2="${W - 4}" y1="${mid}" y2="${mid}"/><text class="lab" x="8" y="15">White</text><text class="lab" x="8" y="${H - 7}">Black</text>`;
    vals.forEach((v, i) => {
      const bh = Math.abs(v) / max * (mid - 8);
      if (bh) h += `<rect x="${(4 + i * bw + 0.5).toFixed(1)}" y="${(v > 0 ? mid - bh : mid).toFixed(1)}" width="${Math.max(1, bw - 1).toFixed(1)}" height="${bh.toFixed(1)}" class="${i === cur ? 'cur' : v > 0 ? 'bw' : 'bb'}"/>`;
    });
    const x = (4 + (cur + 0.5) * bw).toFixed(1);
    h += `<line class="now" x1="${x}" x2="${x}" y1="4" y2="${H - 4}"/>`;
    s.innerHTML = h;
    const v = vals[cur];
    $('mval').textContent = v === 0 ? 'Even' : `${v > 0 ? name('w') : name('b')} +${Math.abs(v)}`;
    s.dataset.bw = bw;
  }
  const mgObs = new ResizeObserver(() => drawGraph());
  mgObs.observe($('mg'));
  $('mg').addEventListener('click', e => {
    const s = $('mgs'), r = s.getBoundingClientRect(), bw = +s.dataset.bw || 1;
    goView(Math.floor((e.clientX - r.left - 4) / bw));
  });

  function render(o = {}) {
    drawMarks();
    syncPieces(shown().board, o);
    drawArrow();
    drawStrips();
    drawMoves();
    drawStatus();
    drawButtons();
    drawTcs();
    clockCache = '';
    drawClock();
    drawGraph();
    scheduleEval();
    if (!sLock) $('slideLbl').textContent = isOnline() ? 'Slide to detonate · lobby' : 'Slide to detonate · new game';
  }

  function goView(i) {
    if (busy) return;
    const max = G.states.length - 1;
    i = Math.max(0, Math.min(max, i));
    const v = i >= max ? null : i;
    if (v === G.view) return;
    G.view = v; sel = -1;
    cancelPromo();
    render({});
    sound('move');
  }

  function setFlip(v) {
    if (flipped === v) return;
    flipped = v;
    $('wrap').classList.toggle('flip', v);
    drawSquares();
    const bz = $('bez');
    bz.classList.remove('jit'); void bz.offsetWidth; bz.classList.add('jit');
    render({});
  }

  // ---------------- result copy ----------------
  function resultInfo() {
    const r = G.result, on = isOnline() && NET.data;
    const pn = c => (on ? nm(NET.data.seats[c]) || (c === 'w' ? 'White' : 'Black') : name(c));
    const W = r.winner ? pn(r.winner) : '', L = r.winner ? pn(C.opp(r.winner)) : '';
    const youWin = on && r.winner && r.winner === NET.my, youLose = on && r.winner && C.opp(r.winner) === NET.my;
    switch (r.reason) {
      case 'checkmate': return ['CHECKMATE', youWin ? `You win · ${score(r.result)}` : `${W} wins · ${score(r.result)}`];
      case 'resignation': return ['RESIGNED', youLose ? `You resigned · ${W} wins` : youWin ? `${L} resigned · You win` : `${L} resigned · ${W} wins`];
      case 'time': return ['FLAG FELL', youLose ? `You ran out of time · ${W} wins` : youWin ? `${L} ran out of time · You win` : `${L} ran out of time · ${W} wins`];
      case 'timeout vs insufficient material': return ['FLAG FELL', 'Draw · no mating material left'];
      case 'stalemate': return ['STALEMATE', `Draw · ${score(r.result)}`];
      case 'threefold repetition': return ['REPETITION', 'Draw by threefold repetition'];
      case '50-move rule': return ['FIFTY MOVES', 'Draw by the 50-move rule'];
      case 'insufficient material': return ['DEAD DRAW', 'Neither side can mate'];
      default: return ['DRAW AGREED', `Draw · ${score(r.result)}`];
    }
  }
  let overTimer = 0;
  function showOver() {
    if (!G.result) return;
    const [t, sub] = resultInfo(), h = $('overTitle');
    h.dataset.text = t; h.firstElementChild.textContent = t;
    $('overSub').textContent = sub;
    let note = '', lbl = 'Rematch';
    if (isOnline()) {
      const d = NET.data;
      if (!seated()) lbl = 'Lobby';
      else if (d && d.rematch && d.rematchBy !== NET.me) { note = `${oppName()} wants a rematch.`; lbl = 'Join rematch'; }
      else if (d && d.rematch) { note = 'Rematch created.'; lbl = 'Open rematch'; }
    }
    if (isBot()) lbl = 'Play again';
    $('overNote').textContent = note;
    $('rematch').firstChild.textContent = lbl + ' ';
    $('over').hidden = false;
    glitch(h, 520);
    clearInterval(overTimer);
    overTimer = setInterval(() => glitch(h, 380), 1900);
    drawStatus();
  }
  function hideOver() { $('over').hidden = true; clearInterval(overTimer); }

  // ---------------- board pointer input ----------------
  function tryMove(from, to) {
    const ms = targets(from).filter(m => m.to === to);
    if (!ms.length) return false;
    if (ms[0].promo) { askPromo(from, to, ms); return true; }
    commit(ms[0]);
    return true;
  }
  board.addEventListener('pointerdown', e => {
    if (e.button) return;
    audioInit();
    touched = true;
    if (G.view != null && !busy) { G.view = null; sel = -1; render({}); return; }
    if (!canPlay()) return;
    const sq = sqAt(e);
    if (sq < 0) return;
    const s = live(), p = s.board[sq];
    if (sel >= 0 && sel !== sq && targets(sel).some(m => m.to === sq)) { tryMove(sel, sq); return; }
    if (p && C.colorOf(p) === s.turn) {
      const wasSel = sel === sq;
      sel = sq;
      const pe = PE.find(x => x.sq === sq);
      if (pe) { drag = { pe, wasSel, moved: false, x0: e.clientX, y0: e.clientY }; board.setPointerCapture(e.pointerId); }
      drawMarks();
    } else { sel = -1; drawMarks(); }
  });
  board.addEventListener('pointermove', e => {
    if (!drag) return;
    if (!drag.moved && Math.hypot(e.clientX - drag.x0, e.clientY - drag.y0) < 4) return;
    drag.moved = true;
    drag.pe.el.classList.add('drag');
    const r = board.getBoundingClientRect(), sz = r.width / 8;
    drag.pe.el.style.transform = `translate(${e.clientX - r.left - sz / 2}px,${e.clientY - r.top - sz / 2}px)`;
    const h = sqAt(e);
    if (h !== hover) { hover = h; drawMarks(); }
  });
  function endDrag(e, cancel) {
    if (!drag) return;
    const d = drag, to = cancel ? -1 : sqAt(e);
    drag = null; hover = -1;
    d.pe.el.classList.remove('drag');
    if (d.moved && to >= 0 && to !== sel && tryMove(sel, to)) return;
    place(d.pe);
    if (!d.moved && d.wasSel) sel = -1;
    drawMarks();
  }
  board.addEventListener('pointerup', e => endDrag(e, false));
  board.addEventListener('pointercancel', e => endDrag(e, true));

  function askPromo(from, to, ms) {
    pendingPromo = { from, to, ms };
    const color = live().turn, [c, w] = sqXY(to), down = w === 0;
    $('promo').innerHTML = ['q', 'n', 'r', 'b'].map((t, i) =>
      `<button type="button" data-p="${t}" style="left:${c * 12.5}%;top:${(down ? w + i : w - i) * 12.5}%" aria-label="Promote to ${NAMES[t]}">${pieceSVG(color === 'w' ? t.toUpperCase() : t)}</button>`).join('');
    $('promo').hidden = false;
    const pe = PE.find(x => x.sq === from);
    if (pe) pe.el.style.transform = `translate(${c * 100}%,${w * 100}%)`;
    $('promo').querySelector('button').focus();
  }
  function cancelPromo() {
    if (!pendingPromo) return;
    const pe = PE.find(x => x.sq === pendingPromo.from);
    pendingPromo = null;
    $('promo').hidden = true;
    if (pe) place(pe);
  }
  $('promo').addEventListener('pointerdown', e => e.stopPropagation());
  $('promo').addEventListener('click', e => {
    const b = e.target.closest('button');
    if (!b) { cancelPromo(); drawMarks(); return; }
    const m = pendingPromo.ms.find(x => x.promo === b.dataset.p);
    pendingPromo = null; $('promo').hidden = true;
    commit(m);
  });
  for (const id of ['over', 'pauseLayer']) $(id).addEventListener('pointerdown', e => e.stopPropagation());

  // ---------------- glitch ----------------
  function glitch(el, dur = 450) {
    if (RM) return;
    el.classList.add('g-on');
    const t0 = performance.now(), r = Math.random;
    const f = () => {
      if (performance.now() - t0 > dur) { el.classList.remove('g-on'); return; }
      const v = { a1: r() * 60, b1: r() * 40, a2: r() * 50, b2: r() * 45 };
      for (const k in v) el.style.setProperty('--' + k, (v[k] | 0) + '%');
      el.style.setProperty('--x1', ((r() - 0.5) * 9).toFixed(1) + 'px');
      el.style.setProperty('--x2', ((r() - 0.5) * 9).toFixed(1) + 'px');
      el.style.setProperty('--fl', r() < 0.2 ? 0.35 : 1);
      setTimeout(f, 50);
    };
    f();
  }

  // ---------------- actions ----------------
  // Doubt button: takeback needs extra confirmations
  const DOUBTS = ['Really?', 'They saw.'];
  let dl = 0, dTimer = 0;
  const undoBtn = $('undo');
  function resetDoubt() { dl = 0; undoBtn.dataset.l = 0; undoBtn.querySelector('.t').textContent = 'Take back'; }
  undoBtn.addEventListener('click', () => {
    if (!G.moves.length || busy) return;
    clearTimeout(dTimer);
    undoBtn.classList.remove('wob'); void undoBtn.offsetWidth; undoBtn.classList.add('wob');
    if (dl < DOUBTS.length) {
      dl++;
      undoBtn.dataset.l = dl;
      undoBtn.querySelector('.t').textContent = DOUBTS[dl - 1];
      sound('sw');
      dTimer = setTimeout(resetDoubt, 2600);
    } else if (isOnline()) {
      requestOffer('takeback');
      dl = 0; undoBtn.dataset.l = 0;
      undoBtn.querySelector('.t').textContent = 'Asked.';
      dTimer = setTimeout(resetDoubt, 1400);
    } else {
      if (isBot()) { cancelBot(); takeback(); if (G.moves.length && live().turn !== BOT.human) takeback(); scheduleBot(); }
      else takeback();
      dl = 0; undoBtn.dataset.l = 0;
      undoBtn.querySelector('.t').textContent = 'Undone.';
      dTimer = setTimeout(resetDoubt, 1200);
    }
  });

  // Glitch flip
  const flipBtn = $('flipBtn');
  flipBtn.addEventListener('pointerenter', () => glitch(flipBtn));
  flipBtn.addEventListener('click', () => { glitch(flipBtn, 300); setFlip(!flipped); });
  $('kFlip').addEventListener('click', () => setFlip(!flipped));

  // Cooldown hint
  const COOL = 12000;
  function runHint() {
    if ((isOnline() && !G.result) || !canPlay() || performance.now() < coolUntil) return;
    const b = $('hint');
    b.querySelector('.t').textContent = 'Thinking…';
    b.disabled = true;
    requestAnimationFrame(() => setTimeout(() => {
      const s = live(), r = C.best(s, 3);
      if (r.move && live() === s) { hint = { from: r.move.from, to: r.move.to, san: C.san(s, r.move), ply: G.states.length }; drawArrow(); drawStatus(); }
      coolUntil = performance.now() + COOL;
      cool();
    }, 20));
  }
  function cool() {
    const b = $('hint'), left = coolUntil - performance.now();
    if (left <= 0) { b.style.setProperty('--cd', 0); b.querySelector('.t').textContent = 'Hint'; b.disabled = !canPlay(); return; }
    b.style.setProperty('--cd', (left / COOL).toFixed(3));
    b.querySelector('.t').textContent = Math.ceil(left / 1000) + 's';
    b.disabled = true;
    requestAnimationFrame(cool);
  }
  $('hint').addEventListener('click', runHint);
  $('kHint').addEventListener('click', runHint);
  $('kBack').addEventListener('click', () => goView(shownIdx() - 1));

  // Morph draw offer
  function showAsk(text, canAccept) {
    const d = $('draw');
    for (const x of d.parentElement.querySelectorAll('.cpw')) x.hidden = true;
    d.style.gridColumn = '1 / -1';
    $('drawQ').textContent = text;
    $('drawYes').hidden = !canAccept;
    d.classList.add('ask');
  }
  function drawOffer(state) {
    const d = $('draw'), row = d.parentElement;
    $('drawYes').hidden = false;
    d.classList.remove('ask');
    row.classList.remove('asking');
    for (const x of row.querySelectorAll('.cpw')) x.hidden = false;
    d.style.gridColumn = '';
    if (state === 'no') {
      d.classList.remove('no'); void d.offsetWidth; d.classList.add('no');
      $('drawBtn').textContent = 'Declined';
      setTimeout(() => { d.classList.remove('no'); $('drawBtn').textContent = 'Offer draw'; }, 1300);
    }
  }
  $('drawBtn').textContent = 'Offer draw';
  $('drawBtn').addEventListener('click', () => {
    if (isOnline()) { requestOffer('draw'); return; }
    if (isBot()) {
      if (!canPlay()) return;
      showAsk('Evil Bot is weighing your offer…', false); $('drawNo').hidden = true;
      const g = G;
      askBot('eval', d => setTimeout(() => {
        $('drawNo').hidden = false;
        if (G !== g || G.result) { drawOffer(); return; }
        const botCp = (BOT.human === 'w' ? -1 : 1) * (+d.cp || 0);
        if (botCp <= -120 || (G.moves.length > 80 && Math.abs(botCp) < 40)) { drawOffer(); end('1/2-1/2', 'agreement', null); }
        else drawOffer('no');
      }, 900));
      return;
    }
    if (!canPlay()) return;
    G.offer = live().turn;
    const d = $('draw');
    for (const x of d.parentElement.querySelectorAll('.cpw')) x.hidden = true;
    d.style.gridColumn = '1 / -1';
    $('drawQ').textContent = `${name(C.opp(G.offer))}, accept a draw?`;
    d.classList.add('ask');
    sound('sw');
    $('drawYes').focus();
  });
  $('drawYes').addEventListener('click', () => { if (isOnline()) { answerOffer(true); return; } G.offer = null; drawOffer(); end('1/2-1/2', 'agreement', null); });
  $('drawNo').addEventListener('click', () => { if (isOnline()) { answerOffer(false); return; } G.offer = null; drawOffer('no'); });

  // Copy buttons
  function pgn() {
    const d = new Date(), pad = n => String(n).padStart(2, '0');
    const tags = [['Event', 'Casual game'], ['Site', 'Evil Chess'], ['Date', `${d.getFullYear()}.${pad(d.getMonth() + 1)}.${pad(d.getDate())}`],
      ['White', name('w')], ['Black', name('b')], ['Result', G.result ? G.result.result : '*'], ['TimeControl', G.timed ? `${G.base / 1000}+${G.inc / 1000}` : '-']];
    return tags.map(([k, v]) => `[${k} "${v.replace(/"/g, "'")}"]`).join('\n') + '\n\n' + movetext() + ' ' + (G.result ? G.result.result : '*');
  }
  const movetext = () => G.moves.map((x, i) => (i % 2 ? '' : (i / 2 + 1) + '. ') + x.san).join(' ');
  function legacyCopy(t) {
    try {
      const ta = document.createElement('textarea');
      ta.value = t; ta.style.position = 'fixed'; ta.style.opacity = '0';
      document.body.appendChild(ta); ta.select();
      const ok = document.execCommand('copy');
      ta.remove();
      return ok;
    } catch (_) { return false; }
  }
  async function copy(btn, fly, text, preview, label) {
    let ok = false;
    try { await navigator.clipboard.writeText(text); ok = true; } catch (_) { ok = legacyCopy(text); }
    fly.textContent = ok ? preview : 'Copy blocked by the browser';
    fly.classList.toggle('bad', !ok);
    fly.classList.remove('go'); void fly.offsetWidth; fly.classList.add('go');
    btn.querySelector('.t').textContent = ok ? 'Copied' : 'Failed';
    btn.querySelector('.ico').innerHTML = ok ? '<path d="m3 8.5 3 3 7-7"/>' : '<path d="m4 4 8 8M12 4l-8 8"/>';
    clearTimeout(btn._t);
    btn._t = setTimeout(() => {
      btn.querySelector('.t').textContent = label;
      btn.querySelector('.ico').innerHTML = '<rect x="5" y="5" width="9" height="9" rx="2"/><path d="M11 5V3.5A1.5 1.5 0 0 0 9.5 2h-6A1.5 1.5 0 0 0 2 3.5v6A1.5 1.5 0 0 0 3.5 11H5"/>';
    }, 1500);
  }
  $('cpPgn').addEventListener('click', e => copy(e.currentTarget, $('flyPgn'), pgn(), movetext().slice(-60) || 'Empty game', 'PGN'));
  $('cpFen').addEventListener('click', e => { const f = C.toFEN(shown()); copy(e.currentTarget, $('flyFen'), f, f, 'FEN'); });

  // Hold to resign
  const HOLD = 1500, rs = $('resign');
  let holdT = 0, holdRaf = 0;
  function holdStart(e) {
    if (rs.disabled || holdT || G.result || busy || (isOnline() && !seated())) return;
    if (e && e.pointerId != null) rs.setPointerCapture(e.pointerId);
    holdT = performance.now();
    rs.classList.remove('nope');
    rs.querySelector('.lbl').textContent = 'Keep holding…';
    const f = now => {
      if (!holdT) return;
      const p = Math.min(1, (now - holdT) / HOLD);
      rs.style.setProperty('--p', p.toFixed(3));
      if (p >= 1) {
        holdT = 0;
        rs.classList.add('done');
        rs.querySelector('.lbl').textContent = 'Resigned';
        const side = isOnline() ? NET.my : isBot() ? BOT.human : live().turn;
        end(side === 'w' ? '0-1' : '1-0', 'resignation', C.opp(side));
        if (isOnline()) netWrite({ result: { ...G.result }, offer: null });
        setTimeout(() => { rs.classList.remove('done'); rs.style.setProperty('--p', 0); drawButtons(); }, 1400);
        return;
      }
      holdRaf = requestAnimationFrame(f);
    };
    holdRaf = requestAnimationFrame(f);
  }
  function holdEnd() {
    if (!holdT) return;
    holdT = 0;
    cancelAnimationFrame(holdRaf);
    rs.style.setProperty('--p', 0);
    rs.classList.remove('nope'); void rs.offsetWidth; rs.classList.add('nope');
    drawButtons();
  }
  rs.addEventListener('pointerdown', holdStart);
  rs.addEventListener('pointerup', holdEnd);
  rs.addEventListener('pointercancel', holdEnd);
  rs.addEventListener('keydown', e => { if ((e.key === ' ' || e.key === 'Enter') && !e.repeat) { e.preventDefault(); holdStart(); } });
  rs.addEventListener('keyup', e => { if (e.key === ' ' || e.key === 'Enter') holdEnd(); });
  rs.addEventListener('click', e => e.preventDefault());

  // Slide to detonate
  const sl = $('slide'), knob = sl.querySelector('.knob');
  let sx = 0, sd = 0, sDrag = null, sRun = false, sLock = false;
  const maxX = () => sl.clientWidth - 8 - 44;
  const resist = t => (t <= 0.6 ? t : t - 0.4375 * (t - 0.6) ** 2);
  function slideLoop() {
    sd += (resist(sx) - sd) * 0.45;
    if (Math.abs(resist(sx) - sd) < 0.001) sd = resist(sx);
    sl.style.setProperty('--x', (sd * maxX()).toFixed(1) + 'px');
    sl.style.setProperty('--k', sd.toFixed(3));
    sl.classList.toggle('armed', sd >= 0.9);
    sl.setAttribute('aria-valuenow', Math.round(sd * 100));
    if (sd !== resist(sx) || sDrag) requestAnimationFrame(slideLoop); else sRun = false;
  }
  const kick = () => { if (!sRun) { sRun = true; requestAnimationFrame(slideLoop); } };
  function slideRelease() {
    if (sLock) return;
    if (resist(sx) >= 0.9) {
      sLock = true; sx = 1; kick();
      sl.classList.add('boom');
      $('slideLbl').textContent = 'Detonated';
      detonate();
      setTimeout(() => { sx = 0; sLock = false; sl.classList.remove('boom'); $('slideLbl').textContent = isOnline() ? 'Slide to detonate · lobby' : 'Slide to detonate · new game'; kick(); }, 1600);
    } else { sx = 0; kick(); }
  }
  knob.addEventListener('pointerdown', e => {
    if (sLock || busy) return;
    audioInit();
    knob.setPointerCapture(e.pointerId);
    sDrag = { off: e.clientX - sl.getBoundingClientRect().left - 4 - sd * maxX() };
    kick();
  });
  knob.addEventListener('pointermove', e => {
    if (!sDrag) return;
    sx = Math.max(0, Math.min(1, (e.clientX - sl.getBoundingClientRect().left - 4 - sDrag.off) / maxX()));
  });
  const kRel = () => { if (!sDrag) return; sDrag = null; slideRelease(); };
  knob.addEventListener('pointerup', kRel);
  knob.addEventListener('pointercancel', kRel);
  sl.addEventListener('keydown', e => {
    if (sLock) return;
    const k = e.key;
    if (k === 'ArrowRight' || k === 'ArrowUp') sx = Math.min(1, sx + 0.1);
    else if (k === 'ArrowLeft' || k === 'ArrowDown') sx = Math.max(0, sx - 0.1);
    else if (k === 'Home') sx = 0;
    else if (k === 'End') sx = 1;
    else return;
    e.preventDefault();
    kick();
    if (sx >= 1) setTimeout(slideRelease, 250);
  });

  function detonate(opts = {}) {
    busy = true;
    audioInit();
    sound('boom');
    hideOver(); cancelPromo();
    sel = -1; hint = null;
    if (G) { G.running = false; G.offer = null; }
    drawOffer();
    const bz = $('bez'), fl = $('flash');
    bz.classList.remove('shake'); void bz.offsetWidth; bz.classList.add('shake');
    fl.classList.remove('go'); void fl.offsetWidth; fl.classList.add('go');
    for (const e of PE) {
      const c = sqCenter(e.sq);
      burst(c.x, c.y, e.p < 'a' ? 'w' : 'b', 22, 1.6);
      e.el.classList.add('burnt');
      setTimeout(() => e.el.remove(), 200);
    }
    PE = [];
    $('arrows').innerHTML = ''; $('marks').innerHTML = '';
    setTimeout(() => {
      if (isOnline()) { busy = false; leaveGame(); render({ drop: true }); showLobby(true); return; }
      if (isBot()) { busy = false; if (opts.swap && BOT.col !== 'r') BOT.col = BOT.col === 'w' ? 'b' : 'w'; startBotGame(nextTc || G.tc, true); nextTc = null; return; }
      if (opts.swap) { const a = $('nW').value; $('nW').value = $('nB').value; $('nB').value = a; }
      fresh(nextTc || G.tc);
      nextTc = null;
      busy = false;
      $('sampleNote').hidden = true;
      if (S.autoflip) { flipped = false; $('wrap').classList.remove('flip'); drawSquares(); }
      render({ drop: true });
    }, 650);
  }
  $('rematch').addEventListener('click', () => (isOnline() ? rematchOnline() : detonate({ swap: true })));
  $('reviewBtn').addEventListener('click', () => { hideOver(); for (const e of PE) e.el.classList.remove('burnt'); });

  // Clock
  $('pause').addEventListener('click', () => {
    if (!G.timed || !G.running || G.result) return;
    G.paused = !G.paused;
    lastT = performance.now();
    if (G.paused) { sel = -1; cancelPromo(); }
    render({});
    scheduleBot();
  });
  $('pauseLayer').addEventListener('click', () => { if (G.paused) { G.paused = false; lastT = performance.now(); render({}); scheduleBot(); } });
  function loop(now) {
    const dt = now - lastT;
    lastT = now;
    if (G && G.timed && G.running && !G.paused && !G.result && !busy && (!isOnline() || (NET.data && G.code === NET.data.code))) {
      const side = live().turn;
      G.clock[side] -= dt;
      if (G.clock[side] <= 0) { if (isOnline()) onlineFlag(side); else { G.clock[side] = 0; flag(side); } }
    }
    if (G && !busy) drawClock();
    requestAnimationFrame(loop);
  }
  $('tcs').addEventListener('click', e => {
    const b = e.target.closest('.tc');
    if (!b) return;
    const k = b.dataset.k;
    if (!G.moves.length && !G.result) { if (isBot()) startBotGame(k); else { fresh(k); nextTc = null; render({}); } }
    else nextTc = k === G.tc ? null : k;
    drawTcs();
  });
  $('bLvl').addEventListener('click', e => {
    const b = e.target.closest('.tc'); if (!b || !LV[b.dataset.k]) return;
    BOT.level = b.dataset.k; applyBotNames(); drawTcs(); drawStatus(); sound('sw');
  });
  $('bCol').addEventListener('click', e => {
    const b = e.target.closest('.tc'); if (!b) return;
    BOT.col = b.dataset.k; sound('sw');
    if (!G.moves.length || G.result) startBotGame(G.tc); else { BOT.nextCol = true; drawTcs(); }
  });

  // Push switches + themes
  $('sws').innerHTML = SW.map(([k, t, d]) => `<button class="psw" type="button" data-k="${k}" aria-pressed="${S[k]}"><span class="sock"><span class="cap"><svg viewBox="0 0 16 16"><path d="M8 2v5.5"/><path d="M4.4 4.6a5 5 0 1 0 7.2 0"/></svg></span></span><span><b>${t}</b><small>${d}</small></span></button>`).join('');
  $('sws').addEventListener('click', e => {
    const b = e.target.closest('.psw');
    if (!b) return;
    const k = b.dataset.k;
    S[k] = !S[k];
    b.setAttribute('aria-pressed', S[k]);
    applySettings();
    if (k === 'sound' && S[k]) { audioInit(); sound('sw'); } else sound('sw');
    if (k === 'autoflip') setFlip(S.autoflip ? live().turn === 'b' : flipped);
    drawMarks();
  });
  function applySettings() {
    board.classList.toggle('nocoord', !S.coords);
    board.classList.remove('t-bone', 't-dither');
    if (theme !== 'obsidian') board.classList.add('t-' + theme);
    $('themes').innerHTML = THEMES.map(([k, t, a, b]) => `<button type="button" class="th" data-k="${k}" aria-pressed="${theme === k}"><i style="--a:${a};--b:${b}"></i>${t}</button>`).join('');
    for (const b of $('sws').children) b.setAttribute('aria-pressed', S[b.dataset.k]);
  }
  $('themes').addEventListener('click', e => { const b = e.target.closest('.th'); if (!b) return; theme = b.dataset.k; applySettings(); sound('sw'); });

  // Move list + review
  $('mlist').addEventListener('click', e => { const b = e.target.closest('.mv'); if (b) goView(+b.dataset.ply); });
  $('nFirst').addEventListener('click', () => goView(0));
  $('nPrev').addEventListener('click', () => goView(shownIdx() - 1));
  $('nNext').addEventListener('click', () => goView(shownIdx() + 1));
  $('nLast').addEventListener('click', () => goView(G.states.length - 1));
  for (const id of ['nW', 'nB']) $(id).addEventListener('input', () => {
    if (isBot() && (id === 'nW') === (BOT.human === 'w')) BOT.name = $(id).value;
    drawStatus(); drawButtons(); clockCache = ''; drawClock();
  });

  // Reveal evaluation
  $('rv').addEventListener('click', () => {
    const r = $('reveal'), open = !r.classList.contains('open');
    r.classList.toggle('open', open);
    $('rv').setAttribute('aria-pressed', open);
    $('rv').setAttribute('aria-label', open ? 'Hide evaluation' : 'Reveal evaluation');
    $('rvIco').innerHTML = open ? '<path d="M2 2l12 12M6.5 3.3A6.8 6.8 0 0 1 8 3c4.4 0 7 5 7 5a12 12 0 0 1-2 2.6M4 4.6A12 12 0 0 0 1 8s2.6 5 7 5a6.6 6.6 0 0 0 3.3-.9"/>' : '<path d="M1 8s2.6-5 7-5 7 5 7 5-2.6 5-7 5-7-5-7-5z"/><circle cx="8" cy="8" r="2"/>';
  });

  // Phone layout (chess.com style): clock, actions and settings live in a bottom sheet opened from the tab row under the board.
  const phone = matchMedia('(max-width:680px)');
  const sheetPanels = ['.a-clock', '.a-act', '.a-set'].map(s => document.querySelector(s));
  const sheetTitles = { '.a-clock': 'New game', '.a-act': 'Game', '.a-set': 'Settings' };
  let sheetFrom = null;
  function placePanels() {
    const host = phone.matches ? $('sheetBody') : $('app');
    for (const p of sheetPanels) host.appendChild(p);
    if (!phone.matches) closeSheet();
  }
  function openSheet(sel, from) {
    const s = $('sheet'), target = document.querySelector(sel);
    sheetFrom = from || null;
    $('sheetTitle').textContent = sheetTitles[sel] || 'Game';
    s.hidden = false;
    $('sheetBody').scrollTop = target ? target.offsetTop - 4 : 0;
    requestAnimationFrame(() => requestAnimationFrame(() => s.classList.add('open')));
    if (from) from.setAttribute('aria-expanded', 'true');
    setTimeout(() => $('sheetClose').focus(), 50);
  }
  function closeSheet() {
    const s = $('sheet');
    if (s.hidden) return;
    s.classList.remove('open');
    if (sheetFrom) { sheetFrom.setAttribute('aria-expanded', 'false'); sheetFrom.focus(); sheetFrom = null; }
    setTimeout(() => { if (!s.classList.contains('open')) s.hidden = true; }, 320);
  }
  phone.addEventListener('change', placePanels);
  placePanels();
  $('tbOnline').addEventListener('click', () => $('mOnline').click());
  $('tbNew').addEventListener('click', e => openSheet('.a-clock', e.currentTarget));
  $('tbGame').addEventListener('click', e => openSheet('.a-act', e.currentTarget));
  $('tbSettings').addEventListener('click', e => openSheet('.a-set', e.currentTarget));
  $('newGameBtn').addEventListener('click', () => { closeSheet(); setTimeout(() => detonate(), 200); });
  $('sheetClose').addEventListener('click', closeSheet);
  $('sheetScrim').addEventListener('click', closeSheet);
  $('toLobby').addEventListener('click', closeSheet);
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && !$('sheet').hidden) closeSheet(); });

  // Keyboard
  document.addEventListener('keydown', e => {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    const t = e.target;
    if (t.closest && t.closest('input, textarea, [role=slider], #resign')) return;
    const k = e.key;
    if (k === 'Escape') { cancelPromo(); sel = -1; drawMarks(); return; }
    if (k === 'ArrowLeft') { e.preventDefault(); goView(shownIdx() - 1); }
    else if (k === 'ArrowRight') { e.preventDefault(); goView(shownIdx() + 1); }
    else if (k === 'f' || k === 'F') { glitch(flipBtn, 300); setFlip(!flipped); }
    else if (k === 'h' || k === 'H') runHint();
  });

  // ---------------- evil eye + panel highlight ----------------
  const eyes = [...document.querySelectorAll('.eye')], panels = [...document.querySelectorAll('.panel')];
  let pm = null;
  document.addEventListener('pointermove', e => {
    if (pm) { pm = e; return; }
    pm = e;
    requestAnimationFrame(() => {
      const ev = pm; pm = null;
      for (const p of panels) { const r = p.getBoundingClientRect(); p.style.setProperty('--mx', (ev.clientX - r.left) + 'px'); p.style.setProperty('--my', (ev.clientY - r.top) + 'px'); }
      for (const eye of eyes) {
        const r = eye.getBoundingClientRect();
        if (!r.width) continue;
        const dx = ev.clientX - (r.left + r.width / 2), dy = ev.clientY - (r.top + r.height / 2), d = Math.hypot(dx, dy) || 1, k = Math.min(1, d / (r.width * 4));
        eye.querySelector('.ir').style.transform = `translate(${(dx / d * 6 * k).toFixed(2)}px,${(dy / d * 3.2 * k).toFixed(2)}px)`;
      }
    });
  });
  (function blink() {
    setTimeout(() => { if (!RM) { for (const eye of eyes) eye.classList.add('blink'); setTimeout(() => { for (const eye of eyes) eye.classList.remove('blink'); }, 150); } blink(); }, 2600 + Math.random() * 3800);
  })();

  // ---------------- sound ----------------
  let AC = null;
  function audioInit() { if (AC || !S.sound) return; try { AC = new (window.AudioContext || window.webkitAudioContext)(); } catch (_) { AC = null; } }
  function sound(k) {
    if (!S.sound) return;
    audioInit();
    if (!AC) return;
    try {
      if (AC.state === 'suspended') AC.resume();
      const now = AC.currentTime;
      const tone = (f, d, type, v, t0 = 0, f2) => {
        const o = AC.createOscillator(), g = AC.createGain();
        o.type = type; o.frequency.setValueAtTime(f, now + t0);
        if (f2) o.frequency.exponentialRampToValueAtTime(f2, now + t0 + d);
        g.gain.setValueAtTime(v, now + t0); g.gain.exponentialRampToValueAtTime(0.0001, now + t0 + d);
        o.connect(g).connect(AC.destination); o.start(now + t0); o.stop(now + t0 + d + 0.02);
      };
      const nz = (d, f, q, v, t0 = 0, type = 'bandpass', f2) => {
        const len = Math.max(1, (AC.sampleRate * d) | 0), b = AC.createBuffer(1, len, AC.sampleRate), ch = b.getChannelData(0);
        for (let i = 0; i < len; i++) ch[i] = (Math.random() * 2 - 1) * (1 - i / len) ** 2;
        const s = AC.createBufferSource(), fl = AC.createBiquadFilter(), g = AC.createGain();
        s.buffer = b; fl.type = type; fl.frequency.setValueAtTime(f, now + t0);
        if (f2) fl.frequency.exponentialRampToValueAtTime(f2, now + t0 + d);
        fl.Q.value = q; g.gain.value = v;
        s.connect(fl).connect(g).connect(AC.destination); s.start(now + t0);
      };
      if (k === 'move') { nz(0.05, 1800, 1.3, 0.55); tone(200, 0.06, 'sine', 0.2); }
      else if (k === 'cap') { nz(0.14, 900, 0.8, 0.8); tone(115, 0.12, 'triangle', 0.3); nz(0.3, 3200, 0.7, 0.18, 0.04); }
      else if (k === 'check') { nz(0.05, 1800, 1.3, 0.45); tone(880, 0.12, 'sine', 0.12, 0.02); tone(1320, 0.2, 'sine', 0.1, 0.11); }
      else if (k === 'end') { tone(196, 0.9, 'triangle', 0.16, 0.05); tone(147, 1.2, 'sine', 0.18, 0.2); }
      else if (k === 'boom') { nz(1.2, 2600, 0.5, 1.2, 0, 'lowpass', 60); tone(70, 0.9, 'sine', 0.5, 0, 30); }
      else if (k === 'sw') nz(0.03, 3200, 2, 0.35);
    } catch (_) { /* audio is optional */ }
  }

  // ---------------- ash + confetti particles ----------------
  const fx = $('fx'), ctx = fx.getContext('2d');
  let PT = [], fxOn = false, dpr = 1, acc = 0, fxLast = 0, floor = { y: 0, x0: 0, x1: 0 };
  const HM = new Map();
  const glow = (() => {
    const c = document.createElement('canvas'); c.width = c.height = 32;
    const g = c.getContext('2d'), rg = g.createRadialGradient(16, 16, 0, 16, 16, 16);
    rg.addColorStop(0, 'rgba(255,170,110,1)'); rg.addColorStop(0.3, 'rgba(255,77,46,.55)'); rg.addColorStop(1, 'rgba(255,77,46,0)');
    g.fillStyle = rg; g.fillRect(0, 0, 32, 32);
    return c;
  })();
  function fxSize() { dpr = Math.min(2, devicePixelRatio || 1); fx.width = innerWidth * dpr; fx.height = innerHeight * dpr; }
  fxSize();
  addEventListener('resize', fxSize);
  function burst(x, y, col, n, pw = 1) {
    if (RM || !n) return;
    const r = $('bez').getBoundingClientRect();
    floor = { y: r.bottom - 3, x0: r.left - 4, x1: r.right + 4 };
    const ash = col === 'w' ? ['#f5f5f4', '#d6d3d1', '#a8a29e', '#78716c'] : ['#71717a', '#52525b', '#3f3f46', '#27272a'];
    for (let i = 0; i < n; i++) {
      const em = Math.random() < 0.24, a = (-90 + (Math.random() - 0.5) * 110) * Math.PI / 180, sp = (1.6 + Math.random() * 5.6) * pw;
      PT.push({ x: x + (Math.random() - 0.5) * 18, y: y + (Math.random() - 0.5) * 18, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp,
        r: em ? 1 + Math.random() * 1.5 : 1.4 + Math.random() * 2.6, c: em ? (Math.random() < 0.5 ? '#ff4d2e' : '#ff9a3d') : ash[(Math.random() * 4) | 0],
        em, t: 0, life: em ? 1 + Math.random() * 1.2 : 2.4 + Math.random() * 1.4, rest: false });
    }
    wake();
  }
  function confetti() {
    if (RM) return;
    const r = $('bez').getBoundingClientRect(), cols = ['#ff4d2e', '#ff9a3d', '#fafafa', '#a1a1aa', '#3f3f46'];
    for (let i = 0; i < 150; i++) PT.push({ cf: 1, x: r.left + r.width / 2 + (Math.random() - 0.5) * 80, y: r.top + r.height * 0.42, vx: (Math.random() - 0.5) * 15, vy: -5 - Math.random() * 10,
      w: 4 + Math.random() * 5, h: 7 + Math.random() * 7, rot: Math.random() * 6, vr: (Math.random() - 0.5) * 0.4, c: cols[i % 5], t: 0, life: 3.4 + Math.random() * 1.2, s: Math.random() * 6 });
    wake();
  }
  function wake() { if (fxOn) return; fxOn = true; fxLast = performance.now(); acc = 0; requestAnimationFrame(fxLoop); }
  function fxStep() {
    for (const p of PT) {
      p.t += 1 / 60;
      if (p.cf) { p.vy += 0.2; p.vx *= 0.985; p.vy *= 0.985; p.vx += Math.sin(p.t * 7 + p.s) * 0.15; p.x += p.vx; p.y += p.vy; p.rot += p.vr; continue; }
      if (p.rest) continue;
      p.vy += p.em ? 0.06 : 0.24; p.vx *= 0.985; p.vy *= 0.992; p.x += p.vx; p.y += p.vy;
      if (!p.em && p.vy > 0 && p.x > floor.x0 && p.x < floor.x1) {
        const col = (p.x / 3) | 0, fy = floor.y - (HM.get(col) || 0);
        if (p.y >= fy) {
          p.y = fy;
          if (p.vy < 2.4) { p.rest = true; HM.set(col, Math.min(40, (HM.get(col) || 0) + p.r * 0.8)); }
          else { p.vy *= -0.28; p.vx *= 0.55; }
        }
      }
    }
    PT = PT.filter(p => p.t < p.life && p.y < innerHeight + 40);
    if (!PT.length) HM.clear();
  }
  function fxLoop(now) {
    acc += Math.min(0.1, (now - fxLast) / 1000); fxLast = now;
    while (acc >= 1 / 60) { fxStep(); acc -= 1 / 60; }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, innerWidth, innerHeight);
    for (const p of PT) {
      const a = Math.max(0, Math.min(1, (p.life - p.t) / 0.9));
      if (p.cf) {
        ctx.globalAlpha = a; ctx.fillStyle = p.c; ctx.save(); ctx.translate(p.x, p.y); ctx.rotate(p.rot); ctx.scale(1, Math.cos(p.t * 9 + p.s));
        ctx.fillRect(-p.w / 2, -p.h / 2, p.w, p.h); ctx.restore();
      } else if (p.em) {
        ctx.globalCompositeOperation = 'lighter';
        ctx.globalAlpha = a * 0.75; const s = p.r * 8; ctx.drawImage(glow, p.x - s / 2, p.y - s / 2, s, s);
        ctx.globalAlpha = a; ctx.fillStyle = p.c; ctx.beginPath(); ctx.arc(p.x, p.y, p.r * 0.7, 0, 7); ctx.fill();
        ctx.globalCompositeOperation = 'source-over';
      } else { ctx.globalAlpha = a; ctx.fillStyle = p.c; ctx.fillRect(p.x - p.r / 2, p.y - p.r / 2, p.r, p.r * 0.8); }
    }
    ctx.globalAlpha = 1;
    if (PT.length) requestAnimationFrame(fxLoop); else { fxOn = false; ctx.clearRect(0, 0, innerWidth, innerHeight); }
  }

  // ---------------- bot opponent ----------------
  const uciOf = m => C.sqName(m.from) + C.sqName(m.to) + (m.promo || '');
  function botWorker() {
    if (BOT.worker !== null) return BOT.worker;
    try {
      BOT.worker = new Worker(window.EVIL_BOT_WORKER || 'js/bot-worker.js');
      BOT.worker.onmessage = e => onBotMsg(e.data);
      BOT.worker.onerror = () => { BOT.worker = false; if (BOT.pending) localBot(BOT.pending.msg); };
    } catch (_) { BOT.worker = false; }
    return BOT.worker;
  }
  function localBot(msg) {
    setTimeout(() => {
      const s = C.parseFEN(msg.fen);
      if (msg.kind === 'eval') onBotMsg({ id: msg.id, cp: C.evalWhite(s) });
      else { const m = C.think(s, msg.level); onBotMsg({ id: msg.id, uci: m ? uciOf(m) : null }); }
    }, 30);
  }
  function onBotMsg(d) {
    if (!d || !BOT.pending || d.id !== BOT.pending.msg.id) return;
    const cb = BOT.pending.cb;
    BOT.pending = null;
    cb(d);
  }
  function askBot(kind, cb) {
    const msg = { id: ++BOT.req, kind, fen: C.toFEN(live()), level: BOT.level };
    BOT.pending = { msg, cb };
    const w = WEB ? botWorker() : false;
    if (w) w.postMessage(msg); else localBot(msg);
  }
  function cancelBot() { BOT.pending = null; BOT.thinking = false; eyeThink(false); }
  function eyeThink(on) { for (const e of document.querySelectorAll('.eye')) e.classList.toggle('think', on); }
  function scheduleBot() {
    if (!isBot() || !G || G.result || busy || G.paused || pendingPromo || BOT.thinking) return;
    if (live().turn === BOT.human) return;
    BOT.thinking = true; eyeThink(true); drawStatus(); drawButtons();
    const g = G, n = G.states.length, t0 = performance.now();
    askBot('move', d => {
      const wait = Math.max(0, 420 + Math.random() * 380 - (performance.now() - t0));
      setTimeout(() => {
        BOT.thinking = false; eyeThink(false);
        if (!isBot() || busy || G !== g || G.states.length !== n || G.result || G.paused) { drawStatus(); drawButtons(); scheduleBot(); return; }
        const m = (d.uci && parseUci(live(), d.uci)) || legalNow()[0];
        if (m) commit(m, { bot: true }); else { drawStatus(); drawButtons(); }
      }, wait);
    });
  }
  function applyBotNames() {
    if (!isBot()) return;
    const hw = BOT.human === 'w';
    $('nW').value = hw ? BOT.name : botName(); $('nB').value = hw ? botName() : BOT.name;
    $('nW').readOnly = !hw; $('nB').readOnly = hw;
    clockCache = ''; drawClock();
  }
  function startBotGame(tc, drop) {
    cancelBot(); hideOver(); drawOffer(); sel = -1; hint = null;
    BOT.human = BOT.col === 'r' ? (Math.random() < 0.5 ? 'w' : 'b') : BOT.col;
    BOT.nextCol = false;
    G = GB = fresh(tc || '∞');
    applyBotNames(); setFlipQuiet(BOT.human === 'b');
    render(drop ? { drop: true } : {});
    scheduleBot();
  }

  // ---------------- online play + lobby ----------------
  const CODE_RE = /^[a-z0-9]{4,12}$/, UCI_RE = /^[a-h][1-8][a-h][1-8][qrbn]?$/, ID_RE = /^[A-Za-z0-9_:.@+-]{1,200}$/;
  const newCode = () => Array.from({ length: 6 }, () => 'abcdefghjkmnpqrstuvwxyz23456789'[(Math.random() * 31) | 0]).join('');
  const nm = id => (id && NET.names[id]) || '';
  const oppName = () => { const d = NET.data; const id = d && seated() ? d.seats[C.opp(NET.my)] : null; return nm(id) || 'your opponent'; };
  const validDoc = d => d && typeof d === 'object' && CODE_RE.test(d.code || '') && d.seats && typeof d.seats === 'object' &&
    Array.isArray(d.moves) && d.moves.every(u => typeof u === 'string' && UCI_RE.test(u)) && Array.isArray(d.clocks || []) && TCS.some(t => t[0] === d.tc);
  const clockAt = (d, i) => { const c = (d.clocks || [])[i]; return Array.isArray(c) && c.length === 2 ? { w: +c[0] || 0, b: +c[1] || 0 } : { w: G.base, b: G.base }; };
  const ago = t => { const s = Math.max(0, (Date.now() - (+t || 0)) / 1000); return s < 60 ? 'just now' : s < 3600 ? Math.floor(s / 60) + ' min ago' : s < 86400 ? Math.floor(s / 3600) + ' h ago' : Math.floor(s / 86400) + ' d ago'; };
  const colName = c => (c === 'w' ? 'White' : 'Black');
  let editingName = false, pendingJoin = null;
  const linkFor = code => location.origin + location.pathname + '?join=' + code;
  let wq = Promise.resolve(), lobbyOpen = false, people = [], prevSent = new Map(), seenIncoming = new Set(), toastFor = null, found = [];
  NET.prof = {};

  async function loadNames(ids) {
    ids = [...new Set(ids.filter(x => x && ID_RE.test(x)))];
    if (!NET.user || !ids.length) return;
    try {
      const ps = await NET.user.profiles(ids);
      for (const id of ids) { const p = ps[id] || {}; NET.names[id] = p.name || ''; NET.prof[id] = { avatarUrl: p.avatarUrl || '', color: p.color || '' }; }
    } catch (_) { /* names are optional */ }
  }
  function applyNames() {
    if (!isOnline()) return;
    const d = NET.data;
    for (const c of ['w', 'b']) {
      const id = d ? d.seats[c] : null;
      $(c === 'w' ? 'nW' : 'nB').value = !d ? colName(c) : !id ? 'Waiting…' : id === NET.me ? (nm(id) ? nm(id) + ' (you)' : 'You') : nm(id) || colName(c);
    }
    clockCache = ''; drawClock();
  }
  // avatar: platform-given url, else initials on the person's colour
  function av(id, live) {
    const n = id === NET.me ? (NET.myName || 'You') : nm(id) || '?';
    const p = NET.prof[id] || {}, ini = n.split(/\s+/).map(w => w[0] || '').join('').slice(0, 2).toUpperCase();
    const col = /^(#[0-9a-fA-F]{3,8}|rgba?\([\d\s.,%]+\)|hsla?\([\d\s.,%deg]+\))$/.test(p.color || '') ? p.color : '#3f3f46';
    return `<span class="av${live ? ' live' : ''}" style="--c:${col}"><span class="ini">${esc(ini)}</span>${p.avatarUrl ? `<img alt="" src="${esc(p.avatarUrl)}">` : ''}</span>`;
  }
  const hookImgs = el => { for (const im of el.querySelectorAll('img')) im.addEventListener('error', () => im.remove(), { once: true }); };

  async function initOnline() {
    let tries = 0;
    while (!(PLAT() && typeof PLAT().use === 'function') && tries++ < 20) await new Promise(r => setTimeout(r, 300));
    if (!(PLAT() && typeof PLAT().use === 'function')) return offline();
    try {
      const P = PLAT();
      const [db, user, room] = await Promise.all([P.use('db'), P.use('user'), P.use('room')]);
      if (!db || !user) return offline();
      NET.db = db; NET.user = user; NET.room = room;
      NET.me = await user.id();
      if (!NET.me) return offline();
      const me = await user.me();
      NET.myName = me.name || '';
      NET.prof[NET.me] = { avatarUrl: me.avatarUrl || '', color: me.color || '' };
      NET.names[NET.me] = me.name || '';
      NET.canWrite = await user.can('data.write');
      NET.ok = true;
      $('mOnline').disabled = false; $('mOnline').title = '';
      db.collection('games').orderBy('createdAt', 'desc').limit(60).onSnapshot(s => {
        setGames(s.docs.map(x => x.data()));
        if (!NET.lobbySeen && !s.metadata.fromCache) { NET.lobbySeen = true; dropStaleQuick(); if (!deepJoin()) autoOpen(); }
      }, () => { NET.err = 'The lobby can’t be reached right now.'; renderLobby(); });
      if (room) {
        room.presence({ where: 'local' }).catch(() => {});
        room.onPeers(ch => {
          const seen = new Map();
          for (const p of ch.peers) if (!p.isMe && p.by && p.kind !== 'agent' && ID_RE.test(p.by)) {
            const w = p.presence && p.presence.where;
            if (!seen.has(p.by) || w === 'game') seen.set(p.by, w === 'game' ? 'In a game' : w === 'lobby' ? 'In the lobby' : 'On the page');
          }
          people = [...seen].map(([id, st]) => ({ id, st }));
          renderLobby(); drawStrips(); drawStatus(); quickCheck();
        }, () => {});
        room.on('ping', msg => { if (!msg.isMe && msg.data && msg.data.to === NET.me) refreshGames(); }, () => {});
      }
    } catch (_) { offline(); }
  }
  function offline() {
    NET.ok = false;
    $('mOnline').disabled = true;
    $('mOnline').title = !WEB ? 'The lobby needs this page opened in Claude while signed in.' :
      window.evilPlatform && window.evilPlatform.configured === false ? 'Online play is not set up yet: add your Firebase settings to firebase-config.js (see README).' :
      'Could not connect to the online service. Check firebase-config.js and the README.';
  }
  function refreshGames() {
    if (!NET.db) return;
    NET.db.collection('games').orderBy('createdAt', 'desc').limit(60).get().then(s => setGames(s.docs.map(x => x.data()))).catch(() => {});
  }
  function ping(to, code) { if (NET.room && to) NET.room.emit('ping', { to, code }).catch(() => {}); }
  function where(w) { if (NET.room) NET.room.presence({ where: w }).catch(() => {}); }

  // lobby buckets
  const mine = g => g.seats.w === NET.me || g.seats.b === NET.me;
  const full = g => !!(g.seats.w && g.seats.b);
  const fresh24 = g => Date.now() - (+g.createdAt || 0) < 24 * 3600e3;
  const incoming = () => NET.games.filter(g => !g.result && g.invitee === NET.me && !g.declined && !full(g) && !mine(g) && fresh24(g));
  const sent = () => NET.games.filter(g => !g.result && g.invitee && mine(g) && !full(g));
  const active = () => NET.games.filter(g => !g.result && mine(g) && full(g));
  const openCh = () => NET.games.filter(g => !g.result && !g.invitee && !full(g) && fresh24(g) && (!g.private || mine(g)));
  const liveNow = () => NET.games.filter(g => !g.result && !mine(g) && full(g) && fresh24(g));
  const recent = () => NET.games.filter(g => g.result && mine(g)).slice(0, 5);

  // "Play random opponent": join the oldest waiting game of the same time control whose host is online,
  // otherwise post a quick game and wait. Two people who search at once converge on the older game.
  let QS = null;
  const hostOf = g => g.seats.w || g.seats.b;
  const isHere = id => people.some(p => p.id === id);
  const matchesFor = tc => openCh().filter(g => !mine(g) && !g.private && g.tc === tc && isHere(hostOf(g)))
    .sort((a, b) => (+a.createdAt - +b.createdAt) || (a.code < b.code ? -1 : 1));
  const mmss = ms => { const s = Math.floor(ms / 1000); return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0'); };
  const searchSub = () => (QS ? `${QS.tc} · ${mmss(Date.now() - QS.since)}` : '');
  async function startQuick() {
    if (QS) return;
    if (WEB && !NET.myName) { NET.err = 'Add your name first.'; renderLobby(); return; }
    if (!NET.ok || NET.canWrite === false) return;
    NET.err = ''; NET.note = '';
    QS = { tc: lobbyPrefs.tc, since: Date.now(), code: null, busy: true, n: 0 };
    QS.tick = setInterval(quickTick, 1000);
    renderLobby();
    const m = matchesFor(QS.tc)[0];
    if (m && await takeMatch(m)) return;
    if (!QS || QS.code) return;
    const code = await createGame(null, false, { tc: QS.tc });
    if (!QS) { if (code) NET.db.doc('games/' + code).delete().catch(() => {}); return; }
    if (!code) { stopQuick(false); return; }
    QS.code = code; QS.busy = false;
    renderLobby();
  }
  async function takeMatch(g) {
    if (!QS) return false;
    QS.busy = true;
    if (QS.code) {
      const ref = NET.db.doc('games/' + QS.code);
      const s = await ref.get().catch(() => null);
      const d = s && s.exists ? s.data() : null;
      if (d && full(d)) { const c = QS.code; stopQuick(false); openGame(c); return true; }
      await ref.delete().catch(() => {});
      if (!QS) return false;
      QS.code = null;
    }
    const ok = await joinGame(g.code);
    if (!QS) return ok;
    if (ok) { stopQuick(false); return true; }
    NET.err = '';
    const code = await createGame(null, false, { tc: QS.tc });
    if (!QS) { if (code) NET.db.doc('games/' + code).delete().catch(() => {}); return false; }
    QS.code = code; QS.busy = false;
    if (!code) stopQuick(false); else renderLobby();
    return false;
  }
  function quickTick() {
    if (!QS) return;
    const el = $('lSearchSub');
    if (el) el.textContent = searchSub();
    if (++QS.n % 45 === 0) where('lobby');
    quickCheck();
  }
  function quickCheck() {
    if (!QS || QS.busy || !QS.code) return;
    const myG = NET.games.find(g => g.code === QS.code);
    if (!myG || full(myG)) return;
    const older = matchesFor(QS.tc).find(g => +g.createdAt < +myG.createdAt || (+g.createdAt === +myG.createdAt && g.code < myG.code));
    if (older) takeMatch(older);
  }
  function stopQuick(drop) {
    if (!QS) return;
    clearInterval(QS.tick);
    const code = QS.code;
    QS = null;
    if (drop && code) NET.db.doc('games/' + code).delete().then(refreshGames).catch(() => {});
    renderLobby();
  }
  function dropStaleQuick() {
    for (const g of NET.games) if (g.quick && mine(g) && !full(g) && !g.result && !(QS && QS.code === g.code)) NET.db.doc('games/' + g.code).delete().catch(() => {});
  }
  addEventListener('pagehide', () => { if (QS && QS.code && NET.db) NET.db.doc('games/' + QS.code).delete().catch(() => {}); });

  function setGames(list) {
    NET.games = list.filter(validDoc);
    // my invitations that were just accepted -> take me to the game
    for (const g of NET.games) {
      if (prevSent.has(g.code) && full(g) && !g.result) {
        prevSent.delete(g.code);
        const opp = g.seats.w === NET.me ? g.seats.b : g.seats.w;
        if (QS && QS.code === g.code) { stopQuick(false); if (!isOnline()) setMode('online'); sound('check'); openGame(g.code); }
        else if (isOnline() && (lobbyOpen || !NET.code || (NET.data && NET.data.result))) { sound('check'); openGame(g.code); }
        else notify({ kind: 'accepted', code: g.code, who: opp });
      }
    }
    prevSent = new Map(NET.games.filter(g => !g.result && mine(g) && !full(g)).map(g => [g.code, g]));
    for (const g of incoming()) if (!seenIncoming.has(g.code)) { seenIncoming.add(g.code); sound('check'); }
    renderLobby(); badge(); renderToast(); quickCheck();
  }
  function deepJoin() {
    let code = null;
    try { code = new URLSearchParams(location.search).get('join'); } catch (_) { return false; }
    if (!code || !CODE_RE.test(code)) return false;
    try { history.replaceState(null, '', location.pathname + location.hash); } catch (_) { /* fine */ }
    touched = true;
    setMode('online');
    if (WEB && !NET.myName) { pendingJoin = code; showLobby(true); setTimeout(() => $('nameIn').focus(), 80); return true; }
    const g = NET.games.find(x => x.code === code);
    if (g && mine(g)) openGame(code); else joinGame(code);
    return true;
  }
  function badge() { $('mBadge').hidden = (isOnline() && lobbyOpen) || !(incoming().length || (!isOnline() && active().length)); }
  function autoOpen() {
    if (touched || isOnline()) return;
    setMode('online');
  }

  function setMode(m) {
    touched = true;
    if (m === mode) { if (m === 'online') showLobby(!lobbyOpen || !NET.code ? true : false); return; }
    if (m === 'online' && !NET.ok) return;
    cancelPromo(); sel = -1; hint = null; hideOver(); drawOffer();
    if (mode === 'bot') { GB = G; cancelBot(); }
    mode = m;
    $('mBot').setAttribute('aria-pressed', m === 'bot');
    $('mOnline').setAttribute('aria-pressed', m === 'online');
    document.body.classList.toggle('online', m === 'online');
    document.body.classList.toggle('bot', m === 'bot');
    for (const i of ['nW', 'nB']) $(i).readOnly = m === 'online';
    if (m === 'bot') {
      showLobby(false);
      if (GB) { G = GB; applyBotNames(); setFlipQuiet(BOT.human === 'b'); render({}); if (G.result) showOver(); scheduleBot(); }
      else startBotGame('∞');
      where('local');
    } else {
      if (NET.code && NET.data) { NET.first = true; rebuild(NET.data, true); }
      else { G = GO = fresh('5+3'); applyNames(); setFlipQuiet(false); render({}); }
      showLobby(!NET.code);
    }
    lastT = performance.now(); badge(); renderToast();
  }
  function setFlipQuiet(v) { flipped = v; $('wrap').classList.toggle('flip', v); drawSquares(); }

  const lobbyPrefs = { tc: '5+3', col: 'r' };
  function showLobby(v) {
    lobbyOpen = !!v && isOnline();
    if (!isOnline()) { $('app').hidden = false; $('lv').hidden = true; }
    $('app').hidden = lobbyOpen; $('lv').hidden = !lobbyOpen;
    if (lobbyOpen) { NET.err = ''; hideOver(); renderLobby(); where('lobby'); window.scrollTo(0, 0); }
    else { if (isOnline()) where(NET.code ? 'game' : 'lobby'); if (G && G.result && isOnline() && NET.data) showOver(); }
    drawStatus(); drawButtons(); badge(); renderToast();
  }

  let lrT = 0;
  function renderLobby() { clearTimeout(lrT); lrT = setTimeout(renderLobbyNow, 30); }
  async function renderLobbyNow() {
    if (!lobbyOpen) return;
    const can = NET.canWrite !== false && !(WEB && !NET.myName);
    const ids = [NET.me, ...people.map(p => p.id), ...NET.games.flatMap(g => [g.seats.w, g.seats.b, g.invitee])];
    await loadNames(ids);
    if (!lobbyOpen) return;
    // hero
    const n = people.length;
    $('lvCount').textContent = P2P() ? 'Create a game link and send it to your opponent. No accounts, no setup.' : !NET.room ? 'See who is around and start a game.' : n ? `${n} other ${n === 1 ? 'person is' : 'people are'} here right now.` : (WEB ? 'Nobody else is here right now. Copy an invite link and send it to someone.' : 'Nobody else is here right now. Invite a colleague and they will see it when they open this page.');
    $('meAv').outerHTML = av(NET.me, true).replace('class="av', 'id="meAv" class="av');
    $('meName').textContent = NET.myName || (WEB ? 'Add your name' : 'You');
    const needName = WEB && !NET.myName;
    $('nameForm').hidden = !(WEB && (needName || editingName));
    $('meCard').hidden = !$('nameForm').hidden;
    if (!$('nameForm').hidden && document.activeElement !== $('nameIn')) { $('nameIn').value = NET.myName || ''; }
    $('lLink').hidden = !WEB;
    $('lv').classList.toggle('p2p', P2P());
    $('lLink').classList.toggle('shiny', P2P());
    $('srchNote').textContent = WEB ? 'Search finds people who have opened this site before. Anyone else: send them an invite link.' : 'The time and colour above apply to invites too. Your colleague needs access to this page: share it with them as a Contributor first.';
    $('meSub').textContent = NET.code && NET.data && !NET.data.result ? 'In a game' : 'In the lobby';
    const cur = NET.code && NET.data && !NET.data.result && mine(NET.data);
    $('lvBack').hidden = !cur;
    // invitations
    const inc = incoming(), out = sent();
    $('invCount').textContent = inc.length ? `${inc.length} for you` : '';
    $('lvIn').innerHTML = (inc.map(g => {
      const from = g.seats.w || g.seats.b, myCol = g.seats.w ? 'b' : 'w';
      return `<div class="row inv in">${av(from, people.some(p => p.id === from))}<span class="rt"><b>${esc(nm(from) || 'Someone')} invites you</b><small>${esc(g.tc)} · you play ${colName(myCol)} · ${ago(g.createdAt)}</small></span><span class="acts"><button type="button" class="btn sm" data-dec="${esc(g.code)}">Decline</button><button type="button" class="btn sm shiny" data-acc="${esc(g.code)}"${can ? '' : ' disabled'}>Accept</button></span></div>`;
    }).join('') + out.map(g => {
      const myCol = g.seats.w === NET.me ? 'w' : 'b';
      return g.declined
        ? `<div class="row inv">${av(g.invitee)}<span class="rt"><b>${esc(nm(g.invitee) || 'They')} declined</b><small>${esc(g.tc)} · you would play ${colName(myCol)}</small></span><button type="button" class="btn sm" data-cancel="${esc(g.code)}">Dismiss</button></div>`
        : `<div class="row inv out">${av(g.invitee, people.some(p => p.id === g.invitee))}<span class="rt"><b>Waiting for ${esc(nm(g.invitee) || 'your colleague')}</b><small>${esc(g.tc)} · you play ${colName(myCol)} · sent ${ago(g.createdAt)}</small></span><button type="button" class="btn sm" data-cancel="${esc(g.code)}">Cancel</button></div>`;
    }).join('')) || '<p class="empty2">No invitations yet. Invite someone who is here now, or search for a colleague.</p>';
    // new game settings
    $('lTc').innerHTML = TCS.map(([k]) => `<button type="button" class="tc" data-k="${k}" aria-pressed="${lobbyPrefs.tc === k}">${k}</button>`).join('');
    $('lCol').innerHTML = [['w', 'White'], ['r', 'Random'], ['b', 'Black']].map(([k, t]) => `<button type="button" class="tc" data-k="${k}" aria-pressed="${lobbyPrefs.col === k}">${t}</button>`).join('');
    const posted = openCh().some(g => mine(g) && !g.private && !g.quick);
    $('lCreate').disabled = !can || posted;
    $('lCreate').textContent = posted ? 'Your challenge is posted' : 'Post open challenge';
    $('lLink').disabled = !can;
    $('lLink').textContent = P2P() ? 'Create game link' : 'Invite a friend';
    $('lQuick').hidden = !!QS; $('lQuick').disabled = !can;
    $('lSearching').hidden = !QS;
    if (QS) $('lSearchSub').textContent = searchSub();
    const shareG = openCh().find(g => mine(g) && g.private);
    $('lShare').hidden = !shareG;
    if (shareG) { $('lShare').dataset.code = shareG.code; $('lShareCode').textContent = shareG.code.toUpperCase(); }
    $('lNative').hidden = !navigator.share;
    const invited = new Set(out.filter(g => !g.declined).map(g => g.invitee));
    const invBtn = id => invited.has(id) ? '<button type="button" class="btn sm" disabled>Invited</button>' : `<button type="button" class="btn sm" data-inv="${esc(id)}"${can ? '' : ' disabled'}>Invite</button>`;
    $('lvFound').innerHTML = found.filter(p => p.id !== NET.me).map(p => `<div class="row">${av(p.id, people.some(x => x.id === p.id))}<span class="rt"><b>${esc(p.name || 'Someone')}</b><small>${people.some(x => x.id === p.id) ? 'Here now' : 'Sees the invite when they open this page'}</small></span>${invBtn(p.id)}</div>`).join('');
    // people here now
    $('pplCount').textContent = n ? String(n) : '';
    $('lvPeople').innerHTML = people.length ? people.map(p => `<div class="row">${av(p.id, true)}<span class="rt"><b>${esc(nm(p.id) || 'Someone')}</b><small>${esc(p.st)}</small></span>${invBtn(p.id)}</div>`).join('')
      : `<p class="empty2">${NET.room ? 'Nobody else has this page open right now.' : 'Live presence isn’t available here.'}</p>`;
    // games
    const grp = (title, list, fn) => list.length ? `<p class="gh">${title}</p><div class="rows">${list.map(fn).join('')}</div>` : '';
    const vs = g => { const o = g.seats.w === NET.me ? g.seats.b : g.seats.w; return o; };
    const html =
      grp('Your games', active(), g => { const o = vs(g), my = g.seats.w === NET.me ? 'w' : 'b', turn = g.moves.length % 2 ? 'b' : 'w';
        return `<div class="row">${av(o, people.some(p => p.id === o))}<span class="rt"><b>You vs ${esc(nm(o) || 'opponent')}</b><small>${esc(g.tc)} · ${turn === my ? 'your move' : 'their move'} · move ${Math.max(1, Math.ceil(g.moves.length / 2))}</small></span><button type="button" class="btn sm${turn === my ? ' shiny' : ''}" data-open="${esc(g.code)}">${g.code === NET.code ? 'Back' : 'Resume'}</button></div>`; }) +
      grp(P2P() ? 'Waiting for an opponent' : 'Open challenges', openCh().filter(g => !(g.quick && mine(g))), g => { const h = g.seats.w || g.seats.b, free = g.seats.w ? 'b' : 'w';
        return mine(g) ? `<div class="row">${av(NET.me)}<span class="rt"><b>${g.private ? 'Your invite link' : 'Your challenge'}</b><small>${esc(g.tc)} · you play ${colName(free === 'w' ? 'b' : 'w')} · waiting</small></span>${g.private ? `<button type="button" class="btn sm" data-copy="${esc(g.code)}">Copy link</button>` : ''}<button type="button" class="btn sm" data-cancel="${esc(g.code)}">Remove</button></div>`
          : `<div class="row">${av(h, people.some(p => p.id === h))}<span class="rt"><b>${esc(nm(h) || 'Someone')}</b><small>${esc(g.tc)} · you play ${colName(free)} · ${ago(g.createdAt)}</small></span><button type="button" class="btn sm shiny" data-join="${esc(g.code)}"${can ? '' : ' disabled'}>Play</button></div>`; }) +
      grp('Live now', liveNow(), g => `<div class="row">${av(g.seats.w)}<span class="rt"><b>${esc(nm(g.seats.w) || 'White')} vs ${esc(nm(g.seats.b) || 'Black')}</b><small>${esc(g.tc)} · move ${Math.max(1, Math.ceil(g.moves.length / 2))}</small></span><button type="button" class="btn sm" data-open="${esc(g.code)}">Watch</button></div>`) +
      grp('Recent', recent(), g => { const o = vs(g), my = g.seats.w === NET.me ? 'w' : 'b', r = g.result || {};
        const res = r.winner ? (r.winner === my ? 'You won' : 'You lost') : 'Draw';
        return `<div class="row">${av(o)}<span class="rt"><b>${res} vs ${esc(nm(o) || 'opponent')}</b><small>${esc(String(r.reason || ''))} · ${ago(g.updatedAt || g.createdAt)}</small></span><button type="button" class="btn sm" data-open="${esc(g.code)}">Review</button></div>`; });
    $('lvGames').innerHTML = !NET.lobbySeen ? '<p class="empty2">Loading games…</p>' : html || `<p class="empty2">${P2P() ? 'No games yet. Create a game link to start.' : 'No games yet. Post a challenge or invite someone.'}</p>`;
    $('lMsg').textContent = NET.canWrite === false ? 'Your access to this page is view-only, so you can watch games but not play. Ask the owner to share it with you as a Contributor.' :
      NET.err || (WEB && !NET.myName ? 'Add your name above so other players know who you are.' : NET.note || '');
    $('lMsg').classList.toggle('ok', !NET.err && NET.canWrite !== false && !(WEB && !NET.myName) && !!NET.note);
    hookImgs($('lv'));
  }

  // incoming invite / accepted notice, shown anywhere on the page
  function notify(t) { toastFor = t; renderToast(); }
  function renderToast() {
    const el = $('toast');
    const inc = incoming();
    let t = null;
    if (inc.length && !lobbyOpen) t = { kind: 'invite', g: inc[0], more: inc.length - 1 };
    else if (toastFor && toastFor.kind === 'accepted' && !(isOnline() && NET.code === toastFor.code)) t = toastFor;
    if (!t) { el.hidden = true; return; }
    if (t.kind === 'invite') {
      const g = t.g, from = g.seats.w || g.seats.b;
      el.innerHTML = `<div class="row">${av(from, true)}<span class="rt"><b>${esc(nm(from) || 'Someone')} invites you to play</b><small>${esc(g.tc)} · you play ${colName(g.seats.w ? 'b' : 'w')}${t.more ? ` · +${t.more} more` : ''}</small></span></div><div class="acts"><button type="button" class="btn sm" data-dec="${esc(g.code)}">Decline</button><button type="button" class="btn sm" data-lobby="1">Lobby</button><button type="button" class="btn sm shiny" data-acc="${esc(g.code)}"${NET.canWrite === false ? ' disabled' : ''}>Accept</button></div>`;
    } else {
      el.innerHTML = `<div class="row">${av(t.who, true)}<span class="rt"><b>${esc(nm(t.who) || 'Your colleague')} accepted your invite</b><small>The game is ready</small></span></div><div class="acts"><button type="button" class="btn sm" data-x="1">Later</button><button type="button" class="btn sm shiny" data-open="${esc(t.code)}">Play now</button></div>`;
    }
    el.hidden = false;
    hookImgs(el);
    const need = [t.who, t.g && (t.g.seats.w || t.g.seats.b)].filter(id => id && NET.names[id] === undefined);
    if (need.length) loadNames(need).then(() => { if (need.some(id => NET.names[id] !== undefined)) renderToast(); });
  }

  // one click handler for every lobby/toast action
  async function lobbyAction(e) {
    const b = e.target.closest('button');
    if (!b || b.disabled) return;
    const d = b.dataset, code = d.acc || d.dec || d.cancel || d.join || d.open || d.copy;
    if (code && !CODE_RE.test(code)) return;
    if (d.lobby) { setMode('online'); showLobby(true); return; }
    if (d.x) { toastFor = null; renderToast(); return; }
    if (d.k && b.closest('#lTc')) { lobbyPrefs.tc = d.k; renderLobby(); return; }
    if (d.k && b.closest('#lCol')) { lobbyPrefs.col = d.k; renderLobby(); return; }
    if (d.inv) { if (ID_RE.test(d.inv)) { b.disabled = true; b.textContent = 'Sending…'; await createGame(d.inv); } return; }
    if (d.acc) { b.disabled = true; toastFor = null; if (!isOnline()) setMode('online'); await joinGame(code); return; }
    if (d.dec) {
      b.disabled = true;
      const g = NET.games.find(x => x.code === code);
      try { await NET.db.doc('games/' + code).update({ declined: true, updatedAt: Date.now() }); } catch (err) { netFail(err); }
      if (g) ping(g.seats.w || g.seats.b, code);
      refreshGames(); return;
    }
    if (d.cancel) {
      b.disabled = true;
      const g = NET.games.find(x => x.code === code);
      try { await NET.db.doc('games/' + code).delete(); } catch (err) { netFail(err); }
      if (g && g.invitee) ping(g.invitee, code);
      refreshGames(); return;
    }
    if (d.join) { await joinGame(code); return; }
    if (d.copy) { copyLink(code, b); return; }
    if (d.open) { toastFor = null; if (!isOnline()) setMode('online'); if (code === NET.code && NET.data) showLobby(false); else openGame(code); }
  }
  $('lv').addEventListener('click', lobbyAction);
  $('toast').addEventListener('click', lobbyAction);
  $('lCreate').addEventListener('click', () => createGame(null));
  $('lLink').addEventListener('click', async () => {
    const pending = openCh().find(g => mine(g) && g.private && g.tc === lobbyPrefs.tc);
    const code = pending ? pending.code : await createGame(null, true);
    if (code) copyLink(code, $('lLink'));
  });
  $('lQuick').addEventListener('click', startQuick);
  $('lQuickCancel').addEventListener('click', () => stopQuick(true));
  const shareCode = () => (!$('lShare').hidden && CODE_RE.test($('lShare').dataset.code || '') ? $('lShare').dataset.code : '');
  $('lCopyLink').addEventListener('click', () => { const c = shareCode(); if (c) copyLink(c, $('lCopyLink')); });
  $('lCopyCode').addEventListener('click', async () => {
    const c = shareCode(), btn = $('lCopyCode');
    if (!c) return;
    let ok = false;
    try { await navigator.clipboard.writeText(c.toUpperCase()); ok = true; } catch (_) { ok = legacyCopy(c.toUpperCase()); }
    btn.textContent = ok ? 'Copied' : 'Copy failed';
    setTimeout(() => { btn.textContent = 'Copy code'; }, 1500);
  });
  $('lNative').addEventListener('click', async () => {
    const c = shareCode();
    if (!c || !navigator.share) return;
    try { await navigator.share({ title: 'Evil Chess', text: `Play chess with me on Evil Chess. Game code: ${c.toUpperCase()}`, url: linkFor(c) }); } catch (_) { /* closed the share sheet */ }
  });
  $('lShareCancel').addEventListener('click', async () => {
    const c = shareCode(), btn = $('lShareCancel');
    if (!c) return;
    btn.disabled = true;
    try { await NET.db.doc('games/' + c).delete(); } catch (err) { netFail(err); }
    btn.disabled = false;
    refreshGames();
  });
  async function copyLink(code, btn) {
    const url = linkFor(code);
    let ok = false;
    try { await navigator.clipboard.writeText(url); ok = true; } catch (_) { ok = legacyCopy(url); }
    NET.note = ok ? 'Link copied. Send it to your friend.' : `Copy this link and send it to your friend: ${url}`;
    if (btn) { const t = btn.textContent; btn.textContent = ok ? 'Copied' : 'Copy failed'; setTimeout(() => { btn.textContent = t; }, 1500); }
    renderLobby();
  }
  $('copyCur').addEventListener('click', () => { if (NET.code) copyLink(NET.code, $('copyCur')); });
  $('codeForm').addEventListener('submit', e => {
    e.preventDefault();
    let c = $('codeIn').value.trim().toLowerCase();
    const m = c.match(/[?&]join=([a-z0-9]{4,12})/); if (m) c = m[1];
    if (!CODE_RE.test(c)) { NET.err = 'That doesn’t look like a game code. It has 6 letters and digits.'; renderLobby(); return; }
    if (WEB && !NET.myName) { pendingJoin = c; NET.err = 'Add your name first.'; renderLobby(); return; }
    NET.err = ''; NET.note = P2P() ? 'Connecting to the other player…' : ''; renderLobby();
    joinGame(c);
  });
  $('meCard').addEventListener('click', () => { if (WEB) { editingName = true; renderLobby(); setTimeout(() => $('nameIn').focus(), 60); } });
  $('nameForm').addEventListener('submit', async e => {
    e.preventDefault();
    const n = $('nameIn').value.replace(/\s+/g, ' ').trim().slice(0, 24);
    if (!n || !window.evilPlatform || !window.evilPlatform.setName) return;
    try { await window.evilPlatform.setName(n); } catch (_) { /* saved locally anyway */ }
    NET.myName = n; NET.names[NET.me] = n; editingName = false;
    renderLobby(); applyNames();
    if (pendingJoin) { const c = pendingJoin; pendingJoin = null; joinGame(c); }
  });
  $('lvBack').addEventListener('click', () => showLobby(false));
  $('mBot').addEventListener('click', () => setMode('bot'));
  $('mOnline').addEventListener('click', () => setMode('online'));
  $('toLobby').addEventListener('click', () => showLobby(true));
  const srch = $('lvSearch');
  const doSearch = async () => {
    if (!NET.user) return;
    let r = [];
    try { r = await NET.user.search(srch.value.trim()); } catch (_) { r = []; }
    found = r.filter(p => p && p.id && ID_RE.test(p.id)).slice(0, 8);
    for (const p of found) { NET.names[p.id] = p.name || ''; NET.prof[p.id] = { avatarUrl: p.avatarUrl || '', color: p.color || '' }; }
    if (!found.length && srch.value.trim()) $('lvFound').innerHTML = '<p class="empty2">No one found. Search may be limited for your account.</p>';
    else renderLobby();
  };
  srch.addEventListener('input', doSearch);
  srch.addEventListener('focus', doSearch);

  const blankGame = (code, seats, tc) => ({ code, createdAt: Date.now(), createdBy: NET.me, seats, tc, moves: [], clocks: [], moveAt: 0, seq: 1,
    result: null, offer: null, rematch: null, rematchBy: null, invitee: null, declined: false, private: false, updatedAt: Date.now() });
  async function createGame(invitee, priv, quick) {
    if (!NET.ok || NET.canWrite === false || (WEB && !NET.myName)) return null;
    const pick = quick ? 'r' : lobbyPrefs.col;
    const code = newCode(), col = pick === 'r' ? (Math.random() < 0.5 ? 'w' : 'b') : pick;
    const seats = { w: null, b: null }; seats[col] = NET.me;
    const body = blankGame(code, seats, quick ? quick.tc : lobbyPrefs.tc);
    body.invitee = invitee || null;
    body.private = !!priv;
    body.quick = !!quick;
    $('lCreate').disabled = true;
    try {
      await NET.db.doc('games/' + code).set(body);
      prevSent.set(code, body);
      if (invitee) ping(invitee, code);
      refreshGames();
    } catch (e) { netFail(e); renderLobby(); return null; }
    renderLobby();
    return code;
  }
  async function joinGame(code) {
    const ref = NET.db.doc('games/' + code);
    try {
      const l = await ref.acquire({ holder: NET.me, ttlMs: 4000 });
      if (!l.acquired) { NET.err = 'Someone else is joining that game right now. Try again in a moment.'; renderLobby(); return false; }
      const s = await ref.get();
      const d = s.exists ? s.data() : null;
      if (!validDoc(d)) { NET.err = 'That game no longer exists.'; NET.note = ''; renderLobby(); return false; }
      NET.note = '';
      if (d.invitee && d.invitee !== NET.me && !mine(d)) { NET.err = 'That invitation is for someone else.'; renderLobby(); return false; }
      const free = !d.seats.w ? 'w' : !d.seats.b ? 'b' : null;
      if (!free && !mine(d)) { NET.err = 'That game already has two players.'; renderLobby(); return false; }
      if (free && !mine(d)) await ref.update({ seats: { [free]: NET.me }, seq: (+d.seq || 0) + 1, updatedAt: Date.now() });
      const host = d.seats.w || d.seats.b;
      if (host && host !== NET.me) ping(host, code);
      openGame(code);
      return true;
    } catch (e) { NET.note = ''; if ($('codeIn')) $('codeIn').value = code; netFail(e); return false; }
  }

  function openGame(code) {
    if (!CODE_RE.test(code)) return;
    if (QS && QS.code !== code) stopQuick(true);
    if (NET.unsub) { NET.unsub(); NET.unsub = null; }
    if (NET.groom) { NET.groom.leave().catch(() => {}); NET.groom = null; }
    NET.code = code; NET.ref = NET.db.doc('games/' + code); NET.data = null; NET.my = null; NET.first = true; NET.flagSent = false; NET.err = ''; NET.peersBy = new Set();
    hideOver(); drawOffer();
    G = GO = fresh('5+3'); G.code = null;
    showLobby(false); applyNames(); render({});
    clearTimeout(NET.loadT);
    NET.loadT = setTimeout(() => { if (!NET.data && NET.code === code) { NET.err = P2P() ? 'Waiting for the other player’s page. Both of you need this page open.' : 'Can’t reach this game yet. Check your connection.'; drawStatus(); } }, 10000);
    NET.unsub = NET.ref.onSnapshot(s => onGameSnap(s, false), () => { NET.err = 'Lost the connection to this game.'; drawStatus(); });
    joinRoom(code);
    where('game');
  }
  function leaveGame() {
    if (NET.unsub) { NET.unsub(); NET.unsub = null; }
    if (NET.groom) { NET.groom.leave().catch(() => {}); NET.groom = null; }
    NET.code = null; NET.ref = null; NET.data = null; NET.my = null; NET.peersBy = new Set();
    G = GO = fresh('5+3'); applyNames(); drawOffer();
  }

  function onGameSnap(s, fromGet) {
    if (!s || !NET.code) return;
    clearTimeout(NET.loadT);
    if (!s.exists) { if (!s.metadata || !s.metadata.fromCache) { NET.err = 'This game was removed.'; drawStatus(); } return; }
    const d = s.data();
    if (!validDoc(d) || d.code !== NET.code) return;
    if (fromGet && NET.data && (+d.seq || 0) < (+NET.data.seq || 0)) return;
    const prev = NET.data;
    NET.data = d; NET.err = '';
    NET.my = d.seats.w === NET.me ? 'w' : d.seats.b === NET.me ? 'b' : null;
    if (!isOnline()) return;
    loadNames([d.seats.w, d.seats.b]).then(() => { applyNames(); drawStatus(); if (!$('over').hidden) showOver(); });
    syncGame(d, prev);
  }

  function syncGame(d, prev) {
    const local = G === GO && G.code === d.code ? G.moves.map(x => x.uci) : null;
    const prefix = local && local.length <= d.moves.length && local.every((u, i) => u === d.moves[i]);
    if (!prefix) rebuild(d, false);
    else if (d.moves.length > local.length) applyRemote(d);
    else if (!G.result) { G.clock = d.moves.length ? clockAt(d, d.moves.length - 1) : G.clock; }
    if (d.result && !G.result) end(d.result.result, d.result.reason, d.result.winner || null);
    zeroFlag();
    renderOffer(d, prev);
    if (d.rematch && G.result && (!prev || prev.rematch !== d.rematch)) showOver();
    if (prev && prev.seats && (!prev.seats.w || !prev.seats.b) && d.seats.w && d.seats.b) sound('check');
    drawStatus(); drawButtons(); drawTcs(); drawStrips(); clockCache = ''; drawClock();
  }

  function rebuild(d, quiet) {
    const sameGame = GO && GO.code === d.code;
    G = GO = fresh(d.tc); G.code = d.code;
    for (let i = 0; i < d.moves.length; i++) {
      const m = parseUci(live(), d.moves[i]);
      if (!m) break;
      commit(m, { silent: true });
      G.moves[i].after = clockAt(d, i);
    }
    if (G.moves.length) G.clock = { ...G.moves[G.moves.length - 1].after };
    if (d.result) G.result = { ...d.result };
    zeroFlag();
    G.running = G.timed && G.moves.length > 0 && !G.result;
    if (NET.first && G.running && +d.moveAt) G.clock[live().turn] -= Math.max(0, Math.min(Date.now() - d.moveAt, 600000));
    NET.first = false;
    lastT = performance.now(); sel = -1; hint = null; cancelPromo();
    if (!sameGame || quiet) setFlipQuiet(NET.my === 'b');
    hideOver(); applyNames(); render({});
    if (G.result) showOver();
  }

  function zeroFlag() {
    const r = G.result;
    if (!r || !G.timed) return;
    if (r.reason === 'time' && r.winner) G.clock[C.opp(r.winner)] = 0;
    if (r.reason === 'timeout vs insufficient material') G.clock[live().turn] = 0;
  }
  function applyRemote(d) {
    for (let i = G.moves.length; i < d.moves.length; i++) {
      const m = parseUci(live(), d.moves[i]);
      if (!m) { rebuild(d, false); return; }
      sel = -1; cancelPromo();
      commit(m, { remote: true });
      G.moves[i].after = clockAt(d, i);
    }
    G.clock = clockAt(d, d.moves.length - 1);
    G.running = G.timed && !G.result;
    NET.flagSent = false;
    lastT = performance.now();
  }

  async function upd(ref, patch) {
    try { await ref.update(patch); }
    catch (e) {
      if (e && e.code === 'unavailable') { await new Promise(r => setTimeout(r, 400 + Math.random() * 700)); return ref.update(patch); }
      throw e;
    }
  }
  function netWrite(patch) {
    const ref = NET.ref;
    if (!ref || !seated()) return Promise.resolve();
    patch.seq = (+(NET.data && NET.data.seq) || 0) + 1;
    patch.updatedAt = Date.now();
    wq = wq.then(() => upd(ref, patch)).catch(netFail);
    return wq;
  }
  function netFail(e) {
    const c = e && e.code;
    NET.err = P2P() && c === 'unavailable' ? 'Couldn’t reach the other player. Their page must be open, then try again.' :
      c === 'invalid_argument' ? (WEB ? 'Not saved: the server refused it. Check the Firestore rules in the README.' : 'Not saved: your access to this page looks view-only.') :
      c === 'quota_exceeded' ? 'Not saved: the game storage is full.' : 'Not saved: connection problem. Try that again.';
    if (c === 'invalid_argument' && !WEB) NET.canWrite = false;
    drawStatus(); renderLobby();
    if (NET.data && isOnline() && NET.code) setTimeout(() => rebuild(NET.data, false), 50);
  }
  function pushMove() {
    netWrite({ moves: G.moves.map(x => x.uci), clocks: G.moves.map(x => [Math.round(x.after.w), Math.round(x.after.b)]),
      moveAt: Date.now(), offer: null, result: G.result ? { ...G.result } : null }).then(poke);
  }
  function onlineFlag(side) {
    if (!seated() || NET.flagSent || G.result) return;
    if (side !== NET.my && G.clock[side] > -2500) return;
    NET.flagSent = true;
    G.clock[side] = 0;
    flag(side);
    netWrite({ result: { ...G.result }, offer: null, clocks: G.moves.map(x => [Math.round(x.after.w), Math.round(x.after.b)]) });
  }

  function requestOffer(type) {
    if (!seated() || !bothSeated() || G.result || (NET.data && NET.data.offer)) return;
    netWrite({ offer: { type, by: NET.my, ply: G.moves.length } });
    sound('sw');
  }
  function answerOffer(yes) {
    const d = NET.data, o = d && d.offer;
    if (!o) { drawOffer(); return; }
    if (o.by === NET.my) NET.selfCancel = true;
    if (o.by === NET.my || !yes) { netWrite({ offer: null }); drawOffer(); return; }
    if (o.type === 'draw') { drawOffer(); end('1/2-1/2', 'agreement', null); netWrite({ offer: null, result: { ...G.result } }); return; }
    const n = d.moves.length, turn = n % 2 ? 'b' : 'w', cut = Math.min(n, turn === o.by ? 2 : 1);
    netWrite({ moves: d.moves.slice(0, n - cut), clocks: (d.clocks || []).slice(0, n - cut), offer: null, result: null, moveAt: Date.now() });
    drawOffer();
  }
  function renderOffer(d, prev) {
    const o = d.offer, p = prev && prev.offer;
    if (!o || !seated() || G.result) {
      const declined = p && p.by === NET.my && !NET.selfCancel && !d.result && prev.moves.length === d.moves.length;
      NET.selfCancel = false;
      if ($('draw').classList.contains('ask') || declined) drawOffer(declined ? 'no' : undefined);
      return;
    }
    if (o.by === NET.my) showAsk(`Waiting for ${oppName()}…`, false);
    else {
      showAsk(o.type === 'draw' ? `${oppName()} offers a draw` : `${oppName()} asks to take back`, true);
      if (!p || p.type !== o.type || p.by !== o.by) sound('check');
    }
  }

  async function rematchOnline() {
    const d = NET.data;
    if (!d || !seated()) { showLobby(true); return; }
    if (d.rematch && CODE_RE.test(d.rematch)) { openGame(d.rematch); return; }
    try {
      const l = await NET.ref.acquire({ holder: NET.me, ttlMs: 4000 });
      const cur = (await NET.ref.get()).data();
      if (cur && cur.rematch && CODE_RE.test(cur.rematch)) { openGame(cur.rematch); return; }
      if (!l.acquired) return;
      const code = newCode();
      await NET.db.doc('games/' + code).set(blankGame(code, { w: d.seats.b, b: d.seats.w }, d.tc));
      await upd(NET.ref, { rematch: code, rematchBy: NET.me, seq: (+d.seq || 0) + 1, updatedAt: Date.now() });
      openGame(code);
    } catch (e) { netFail(e); }
  }

  async function joinRoom(code) {
    if (!NET.room) return;
    try {
      const r = await NET.room.join('g-' + code);
      if (NET.code !== code) { r.leave().catch(() => {}); return; }
      NET.groom = r;
      r.presence({ game: code }).catch(() => {});
      r.onPeers(ch => { NET.peersBy = new Set(ch.peers.filter(p => !p.isMe && p.by).map(p => p.by)); drawStrips(); drawStatus(); }, () => {});
      r.on('poke', msg => {
        if (msg.isMe || !NET.ref || NET.code !== code) return;
        const n = msg.data && +msg.data.n;
        if (!NET.data || n !== NET.data.moves.length) NET.ref.get().then(s => onGameSnap(s, true)).catch(() => {});
      }, () => {});
    } catch (_) { /* presence is optional */ }
  }
  function poke() { if (NET.groom) NET.groom.emit('poke', { n: G.moves.length }).catch(() => {}); }

  // ---------------- boot ----------------
  function snapshot() {
    const g = GL || G;
    return { tc: g.tc, uci: g.moves.map(x => x.uci), clock: g.clock, result: g.result, S: { ...S }, theme, flipped: localFlip,
      names: localNames, sample: !$('sampleNote').hidden };
  }
  try { if (window.claude && window.claude.hot && window.claude.hot.snapshot) window.claude.hot.snapshot(snapshot); } catch (_) {}
  function start(d) {
    d = d || {};
    if (d.S) Object.assign(S, d.S);
    if (d.theme) theme = d.theme;
    if (d.names) { $('nW').value = d.names[0]; $('nB').value = d.names[1]; }
    flipped = !!d.flipped;
    $('wrap').classList.toggle('flip', flipped);
    const restore = Array.isArray(d.uci);
    fresh(restore ? d.tc : '5+3');
    for (const u of restore ? d.uci : SAMPLE) { const m = parseUci(live(), u); if (m) commit(m, { silent: true }); }
    if (restore) { if (d.clock) G.clock = d.clock; if (d.result) G.result = d.result; $('sampleNote').hidden = !d.sample; }
    else G.clock = { w: 247400, b: 231000 };
    applySettings();
    drawSquares();
    render({});
    if (G.result) showOver();
    GL = G;
    requestAnimationFrame(loop);
    initOnline();
  }
  if (window.claude && window.claude.hot && window.claude.hot.ready) window.claude.hot.ready(start);
  else start(window.claude && window.claude.hot ? window.claude.hot.data : {});
})();
