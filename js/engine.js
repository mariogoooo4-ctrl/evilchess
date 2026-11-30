const Chess = (() => {
  const FILES = 'abcdefgh';
  const START = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
  const KN = [[1,2],[2,1],[2,-1],[1,-2],[-1,-2],[-2,-1],[-2,1],[-1,2]];
  const KG = [[1,0],[1,1],[0,1],[-1,1],[-1,0],[-1,-1],[0,-1],[1,-1]];
  const DIAG = [[1,1],[1,-1],[-1,1],[-1,-1]];
  const ORTH = [[1,0],[-1,0],[0,1],[0,-1]];
  const VAL = { p: 100, n: 320, b: 330, r: 500, q: 900, k: 0 };
  const sqName = i => FILES[i & 7] + ((i >> 3) + 1);
  const sqIdx = s => (s.charCodeAt(1) - 49) * 8 + (s.charCodeAt(0) - 97);
  const colorOf = p => (p ? (p < 'a' ? 'w' : 'b') : null);
  const opp = c => (c === 'w' ? 'b' : 'w');
  const inB = (f, r) => f >= 0 && f < 8 && r >= 0 && r < 8;

  function parseFEN(fen) {
    const [pl, turn, cast, ep, half, full] = fen.trim().split(/\s+/);
    const board = Array(64).fill(null);
    pl.split('/').forEach((row, i) => {
      let f = 0;
      for (const ch of row) {
        if (/\d/.test(ch)) f += +ch;
        else { board[(7 - i) * 8 + f] = ch; f++; }
      }
    });
    return { board, turn, castle: cast === '-' ? '' : cast, ep: ep === '-' ? -1 : sqIdx(ep), half: +(half || 0), full: +(full || 1) };
  }

  function placement(b) {
    let out = '';
    for (let r = 7; r >= 0; r--) {
      let e = 0;
      for (let f = 0; f < 8; f++) {
        const p = b[r * 8 + f];
        if (!p) e++;
        else { if (e) { out += e; e = 0; } out += p; }
      }
      if (e) out += e;
      if (r) out += '/';
    }
    return out;
  }

  function toFEN(s) {
    return [placement(s.board), s.turn, s.castle || '-', s.ep < 0 ? '-' : sqName(s.ep), s.half, s.full].join(' ');
  }

  function attacked(b, sq, by) {
    const f = sq & 7, r = sq >> 3;
    const w = by === 'w';
    const P = w ? 'P' : 'p', N = w ? 'N' : 'n', K = w ? 'K' : 'k';
    const B = w ? 'B' : 'b', R = w ? 'R' : 'r', Q = w ? 'Q' : 'q';
    const pr = r + (w ? -1 : 1);
    if (pr >= 0 && pr < 8) {
      if (f > 0 && b[pr * 8 + f - 1] === P) return true;
      if (f < 7 && b[pr * 8 + f + 1] === P) return true;
    }
    for (const [df, dr] of KN) { const ff = f + df, rr = r + dr; if (inB(ff, rr) && b[rr * 8 + ff] === N) return true; }
    for (const [df, dr] of KG) { const ff = f + df, rr = r + dr; if (inB(ff, rr) && b[rr * 8 + ff] === K) return true; }
    for (const [df, dr] of DIAG) {
      let ff = f + df, rr = r + dr;
      while (inB(ff, rr)) { const p = b[rr * 8 + ff]; if (p) { if (p === B || p === Q) return true; break; } ff += df; rr += dr; }
    }
    for (const [df, dr] of ORTH) {
      let ff = f + df, rr = r + dr;
      while (inB(ff, rr)) { const p = b[rr * 8 + ff]; if (p) { if (p === R || p === Q) return true; break; } ff += df; rr += dr; }
    }
    return false;
  }

  const kingSq = (b, c) => b.indexOf(c === 'w' ? 'K' : 'k');
  const inCheck = s => attacked(s.board, kingSq(s.board, s.turn), opp(s.turn));

  function pseudo(s) {
    const b = s.board, us = s.turn, them = opp(us), mv = [];
    for (let i = 0; i < 64; i++) {
      const p = b[i];
      if (!p || colorOf(p) !== us) continue;
      const t = p.toLowerCase(), f = i & 7, r = i >> 3;
      const add = (to, extra) => mv.push(Object.assign({ from: i, to, piece: p, captured: b[to] || null }, extra));
      if (t === 'p') {
        const d = us === 'w' ? 1 : -1, startR = us === 'w' ? 1 : 6, lastR = us === 'w' ? 7 : 0, r1 = r + d;
        if (r1 < 0 || r1 > 7) continue;
        const to = r1 * 8 + f;
        if (!b[to]) {
          if (r1 === lastR) for (const pr of 'qrbn') add(to, { promo: pr });
          else {
            add(to);
            if (r === startR && !b[(r + 2 * d) * 8 + f]) add((r + 2 * d) * 8 + f, { flag: 'double' });
          }
        }
        for (const df of [-1, 1]) {
          const ff = f + df;
          if (ff < 0 || ff > 7) continue;
          const t2 = r1 * 8 + ff;
          if (b[t2] && colorOf(b[t2]) === them) {
            if (r1 === lastR) for (const pr of 'qrbn') add(t2, { promo: pr });
            else add(t2);
          } else if (t2 === s.ep && !b[t2]) add(t2, { flag: 'ep', captured: us === 'w' ? 'p' : 'P' });
        }
      } else if (t === 'n' || t === 'k') {
        for (const [df, dr] of t === 'n' ? KN : KG) {
          const ff = f + df, rr = r + dr;
          if (!inB(ff, rr)) continue;
          const to = rr * 8 + ff;
          if (!b[to] || colorOf(b[to]) === them) add(to);
        }
        if (t === 'k') {
          const home = us === 'w' ? 4 : 60, R = us === 'w' ? 'R' : 'r';
          const kc = us === 'w' ? 'K' : 'k', qc = us === 'w' ? 'Q' : 'q';
          if (i === home && !attacked(b, home, them)) {
            if (s.castle.includes(kc) && b[home + 3] === R && !b[home + 1] && !b[home + 2] &&
                !attacked(b, home + 1, them) && !attacked(b, home + 2, them)) add(home + 2, { flag: 'O-O' });
            if (s.castle.includes(qc) && b[home - 4] === R && !b[home - 1] && !b[home - 2] && !b[home - 3] &&
                !attacked(b, home - 1, them) && !attacked(b, home - 2, them)) add(home - 2, { flag: 'O-O-O' });
          }
        }
      } else {
        const dirs = t === 'b' ? DIAG : t === 'r' ? ORTH : DIAG.concat(ORTH);
        for (const [df, dr] of dirs) {
          let ff = f + df, rr = r + dr;
          while (inB(ff, rr)) {
            const to = rr * 8 + ff, q = b[to];
            if (!q) add(to);
            else { if (colorOf(q) === them) add(to); break; }
            ff += df; rr += dr;
          }
        }
      }
    }
    return mv;
  }

  function make(s, m) {
    const b = s.board.slice(), us = s.turn;
    b[m.to] = m.promo ? (us === 'w' ? m.promo.toUpperCase() : m.promo) : m.piece;
    b[m.from] = null;
    if (m.flag === 'ep') b[m.to + (us === 'w' ? -8 : 8)] = null;
    if (m.flag === 'O-O') { b[m.from + 1] = b[m.from + 3]; b[m.from + 3] = null; }
    if (m.flag === 'O-O-O') { b[m.from - 1] = b[m.from - 4]; b[m.from - 4] = null; }
    let c = s.castle;
    if (m.piece === 'K') c = c.replace('K', '').replace('Q', '');
    if (m.piece === 'k') c = c.replace('k', '').replace('q', '');
    for (const sq of [m.from, m.to]) {
      if (sq === 0) c = c.replace('Q', '');
      if (sq === 7) c = c.replace('K', '');
      if (sq === 56) c = c.replace('q', '');
      if (sq === 63) c = c.replace('k', '');
    }
    return {
      board: b, turn: opp(us), castle: c,
      ep: m.flag === 'double' ? (m.from + m.to) >> 1 : -1,
      half: m.piece.toLowerCase() === 'p' || m.captured ? 0 : s.half + 1,
      full: us === 'b' ? s.full + 1 : s.full,
    };
  }

  function legal(s) {
    const us = s.turn, them = opp(us);
    return pseudo(s).filter(m => {
      const n = make(s, m);
      return !attacked(n.board, kingSq(n.board, us), them);
    });
  }

  function san(s, m, list) {
    let str;
    if (m.flag === 'O-O' || m.flag === 'O-O-O') str = m.flag;
    else {
      const t = m.piece.toUpperCase();
      if (t === 'P') str = (m.captured ? FILES[m.from & 7] + 'x' : '') + sqName(m.to) + (m.promo ? '=' + m.promo.toUpperCase() : '');
      else {
        const others = (list || legal(s)).filter(o => o.piece === m.piece && o.to === m.to && o.from !== m.from);
        let dis = '';
        if (others.length) {
          if (!others.some(o => (o.from & 7) === (m.from & 7))) dis = FILES[m.from & 7];
          else if (!others.some(o => o.from >> 3 === m.from >> 3)) dis = String((m.from >> 3) + 1);
          else dis = sqName(m.from);
        }
        str = t + dis + (m.captured ? 'x' : '') + sqName(m.to);
      }
    }
    const n = make(s, m);
    if (inCheck(n)) str += legal(n).length ? '+' : '#';
    return str;
  }

  // Position key for repetition: en passant counts only if a capture is actually possible.
  function key(s) {
    let ep = '-';
    if (s.ep >= 0 && pseudo(s).some(m => m.flag === 'ep')) ep = sqName(s.ep);
    return placement(s.board) + ' ' + s.turn + ' ' + (s.castle || '-') + ' ' + ep;
  }

  function insufficient(b) {
    const minors = [];
    for (let i = 0; i < 64; i++) {
      const p = b[i];
      if (!p) continue;
      const t = p.toLowerCase();
      if (t === 'k') continue;
      if (t === 'p' || t === 'r' || t === 'q') return false;
      minors.push({ t, c: colorOf(p), sq: ((i >> 3) + (i & 7)) & 1 });
    }
    if (minors.length <= 1) return true;
    return minors.every(m => m.t === 'b') && minors.every(m => m.sq === minors[0].sq);
  }

  function hasMatingMaterial(b, c) {
    let n = 0, bb = 0;
    for (const p of b) {
      if (!p || colorOf(p) !== c) continue;
      const t = p.toLowerCase();
      if (t === 'p' || t === 'r' || t === 'q') return true;
      if (t === 'n') n++;
      if (t === 'b') bb++;
    }
    return n + bb >= 2;
  }

  // status: {over, result:'1-0'|'0-1'|'1/2-1/2'|null, reason}
  function status(s, keys) {
    const moves = legal(s);
    if (!moves.length) {
      if (inCheck(s)) return { over: true, result: s.turn === 'w' ? '0-1' : '1-0', reason: 'checkmate', winner: opp(s.turn) };
      return { over: true, result: '1/2-1/2', reason: 'stalemate' };
    }
    if (insufficient(s.board)) return { over: true, result: '1/2-1/2', reason: 'insufficient material' };
    if (s.half >= 100) return { over: true, result: '1/2-1/2', reason: '50-move rule' };
    if (keys) {
      const k = keys[keys.length - 1];
      if (keys.filter(x => x === k).length >= 3) return { over: true, result: '1/2-1/2', reason: 'threefold repetition' };
    }
    return { over: false, result: null, reason: null, check: inCheck(s) };
  }

  // ---- evaluation + small search (used for the hint and the eval meter) ----
  function pst(t, i, c) {
    const f = i & 7, r = c === 'w' ? i >> 3 : 7 - (i >> 3);
    const centre = 3.5 - Math.max(Math.abs(f - 3.5), Math.abs((i >> 3) - 3.5));
    switch (t) {
      case 'p': return [0, 0, 4, 9, 16, 28, 48, 0][r] * [0.35, 0.55, 0.9, 1.25, 1.25, 0.9, 0.55, 0.35][f] + ((f === 3 || f === 4) && r >= 3 ? 10 : 0);
      case 'n': return centre * 9 - (r === 0 ? 14 : 0);
      case 'b': return centre * 5 - (r === 0 ? 14 : 0);
      case 'r': return r === 6 ? 16 : 0;
      case 'q': return centre * 2;
      default: return 0;
    }
  }
  function evaluate(s) {
    let sc = 0, queens = 0, pieces = 0;
    for (const p of s.board) if (p) { const t = p.toLowerCase(); if (t === 'q') queens++; if (t !== 'p' && t !== 'k') pieces++; }
    const endgame = queens === 0 || pieces <= 4;
    for (let i = 0; i < 64; i++) {
      const p = s.board[i];
      if (!p) continue;
      const t = p.toLowerCase(), c = colorOf(p);
      let v = VAL[t] + pst(t, i, c);
      if (t === 'k') {
        const f = i & 7, r = c === 'w' ? i >> 3 : 7 - (i >> 3);
        const centre = 3.5 - Math.max(Math.abs(f - 3.5), Math.abs((i >> 3) - 3.5));
        v += endgame ? centre * 10 : (r === 0 && (f <= 2 || f >= 6) ? 20 : -r * 8);
      }
      sc += c === 'w' ? v : -v;
    }
    return sc; // white-positive centipawns
  }
  const order = ms => ms.sort((a, b) =>
    ((b.captured ? VAL[b.captured.toLowerCase()] * 10 - VAL[b.piece.toLowerCase()] : 0) + (b.promo ? 800 : 0)) -
    ((a.captured ? VAL[a.captured.toLowerCase()] * 10 - VAL[a.piece.toLowerCase()] : 0) + (a.promo ? 800 : 0)));

  function quiesce(s, a, b, d) {
    const stand = (s.turn === 'w' ? 1 : -1) * evaluate(s);
    if (stand >= b) return b;
    if (stand > a) a = stand;
    if (d <= 0) return a;
    for (const m of order(legal(s).filter(m => m.captured || m.promo))) {
      const v = -quiesce(make(s, m), -b, -a, d - 1);
      if (v >= b) return b;
      if (v > a) a = v;
    }
    return a;
  }
  function negamax(s, depth, a, b, ply) {
    const ms = legal(s);
    if (!ms.length) return inCheck(s) ? -100000 + ply : 0;
    if (depth === 0) return quiesce(s, a, b, 4);
    for (const m of order(ms)) {
      const v = -negamax(make(s, m), depth - 1, -b, -a, ply + 1);
      if (v >= b) return b;
      if (v > a) a = v;
    }
    return a;
  }
  function best(s, depth = 3) {
    let bestM = null, bestV = -Infinity, a = -Infinity;
    for (const m of order(legal(s))) {
      const v = -negamax(make(s, m), depth - 1, -Infinity, -a, 1);
      if (v > bestV) { bestV = v; bestM = m; }
      if (v > a) a = v;
    }
    return { move: bestM, score: bestV };
  }
  const evalWhite = s => (s.turn === 'w' ? 1 : -1) * quiesce(s, -Infinity, Infinity, 4);

  // ---- bot: time-limited search with playing strength levels ----
  const LEVELS = {
    easy: { depth: 1, time: 400, noise: 170, blunder: 0.15 },
    medium: { depth: 2, time: 900, noise: 30, blunder: 0 },
    hard: { depth: 5, time: 2400, noise: 0, blunder: 0 },
  };
  let nodes = 0, deadline = 0, aborted = false;
  function negamaxT(s, depth, a, b, ply) {
    if ((++nodes & 255) === 0 && Date.now() > deadline) aborted = true;
    if (aborted) return 0;
    const ms = legal(s);
    if (!ms.length) return inCheck(s) ? -100000 + ply : 0;
    if (depth === 0) return quiesce(s, a, b, 4);
    for (const m of order(ms)) {
      const v = -negamaxT(make(s, m), depth - 1, -b, -a, ply + 1);
      if (aborted) return 0;
      if (v >= b) return b;
      if (v > a) a = v;
    }
    return a;
  }
  function think(s, level) {
    const L = LEVELS[level] || LEVELS.medium;
    const ms = order(legal(s));
    if (!ms.length) return null;
    if (ms.length === 1) return ms[0];
    if (L.blunder && Math.random() < L.blunder) return ms[(Math.random() * ms.length) | 0];
    nodes = 0; aborted = false;
    if (L.noise) {
      // score every move with a full window, then blur the scores so weaker levels make human-like slips
      deadline = Date.now() + L.time * 3;
      let best = ms[0], bv = -Infinity;
      for (const m of ms) {
        const raw = -negamaxT(make(s, m), L.depth - 1, -Infinity, Infinity, 1);
        if (aborted) break;
        const v = raw + (Math.abs(raw) > 90000 ? 0 : (Math.random() * 2 - 1) * L.noise);
        if (v > bv) { bv = v; best = m; }
      }
      return best;
    }
    // iterative deepening, best move first on each pass, stop when time runs out
    deadline = Date.now() + L.time;
    let best = ms[0], list = ms;
    for (let d = 1; d <= L.depth; d++) {
      let a = -Infinity, cur = null;
      for (const m of list) {
        const v = -negamaxT(make(s, m), d - 1, -Infinity, -a, 1);
        if (aborted) break;
        if (v > a) { a = v; cur = m; }
      }
      if (cur) best = cur;
      if (aborted || a > 90000) break;
      list = [cur, ...list.filter(m => m !== cur)];
      if (Date.now() > deadline - L.time * 0.55) break;
    }
    return best;
  }

  return { START, FILES, parseFEN, toFEN, legal, make, san, key, status, inCheck, attacked, colorOf, opp, sqName, sqIdx, best, think, evalWhite, hasMatingMaterial, VAL };
})();
if (typeof module !== 'undefined') module.exports = Chess;
