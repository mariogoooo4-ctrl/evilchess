/*
 * Evil Chess · online play with no server setup.
 * The two browsers connect directly (WebRTC via PeerJS). The player who creates the game
 * keeps the master copy of it; the other player's moves are sent to that copy and echoed back.
 * Gives the game the same small db / user / room interface it uses everywhere else.
 */
const PREFIX = 'evilchess-v1-';
const NAME_KEY = 'evilchess.name', PID_KEY = 'evilchess.pid', DOC_KEY = 'evilchess.p2p.', NAMES_KEY = 'evilchess.p2p.names';
const PATH_RE = /^games\/([a-z0-9]{4,12})$/, ID_RE = /^[A-Za-z0-9_]{4,40}$/;
const PALETTE = ['#c2410c', '#2563eb', '#7c3aed', '#0f766e', '#be123c', '#a16207', '#4338ca', '#15803d', '#9d174d', '#0369a1'];

const ls = {
  get: k => { try { return localStorage.getItem(k); } catch (_) { return null; } },
  set: (k, v) => { try { localStorage.setItem(k, v); } catch (_) { /* private mode: keep going in memory */ } },
  del: k => { try { localStorage.removeItem(k); } catch (_) { /* ignore */ } },
  keys: () => { try { return Object.keys(localStorage); } catch (_) { return []; } },
};
const clone = o => JSON.parse(JSON.stringify(o));
const merge = (t, p) => { for (const k in p) { const v = p[k]; if (v && typeof v === 'object' && !Array.isArray(v) && t[k] && typeof t[k] === 'object' && !Array.isArray(t[k])) merge(t[k], v); else if (v !== undefined) t[k] = clone(v); } return t; };
const colorFor = id => { let h = 0; for (const ch of String(id)) h = (h * 31 + ch.charCodeAt(0)) >>> 0; return PALETTE[h % PALETTE.length]; };
const cleanName = n => String(n || '').replace(/[\u0000-\u001f]/g, '').replace(/\s+/g, ' ').trim().slice(0, 24);
const unavailable = msg => ({ code: 'unavailable', message: msg });

function loadScript(src) {
  return new Promise((res, rej) => {
    if (window.Peer) return res();
    const s = document.createElement('script');
    s.src = src; s.onload = res; s.onerror = () => rej(new Error('Could not load ' + src));
    document.head.appendChild(s);
  });
}

export async function start(api) {
  await loadScript(new URL('./vendor/peerjs.min.js', import.meta.url).href);
  const Peer = window.Peer;
  const peerOpts = Object.assign({ debug: 0 }, window.EVIL_PEER_OPTS || {});
  let pid = ls.get(PID_KEY);
  if (!pid || !ID_RE.test(pid)) { pid = 'p_' + Array.from(crypto.getRandomValues(new Uint8Array(10)), b => (b % 36).toString(36)).join(''); ls.set(PID_KEY, pid); }
  const myName = () => cleanName(ls.get(NAME_KEY));
  let names = {}; try { names = JSON.parse(ls.get(NAMES_KEY) || '{}') || {}; } catch (_) { names = {}; }
  const saveNames = () => ls.set(NAMES_KEY, JSON.stringify(names));

  const docs = new Map();          // 'games/<code>' -> data
  const hostOf = new Set();        // codes this browser hosts
  const hosted = new Map();        // code -> { peer, conns:Set, closed, tries }
  const guests = new Map();        // code -> { conn, open, closed, hostPid, waiters:[], timer }
  const docFns = new Map();        // path -> Set(fn)
  const colFns = new Set();        // collection listeners
  const roomFns = new Map();       // code -> Set(fn)

  // ---- restore saved games (keep the latest 30, drop finished ones older than a week)
  const saved = ls.keys().filter(k => k.startsWith(DOC_KEY) && k !== NAMES_KEY).map(k => {
    try { const v = JSON.parse(ls.get(k)); return v && v.data && PATH_RE.test('games/' + v.data.code) ? v : null; } catch (_) { return null; }
  }).filter(Boolean).sort((a, b) => (b.data.updatedAt || 0) - (a.data.updatedAt || 0));
  saved.forEach((v, i) => {
    const old = v.data.result && Date.now() - (v.data.updatedAt || 0) > 7 * 864e5;
    if (i >= 30 || old) { ls.del(DOC_KEY + v.data.code); return; }
    docs.set('games/' + v.data.code, v.data);
    if (v.host) hostOf.add(v.data.code);
  });

  const snap = (path, data) => ({ id: path.split('/').pop(), exists: data != null, data: () => (data == null ? undefined : clone(data)),
    metadata: { fromCache: false, hasPendingWrites: false } });
  const listSnap = () => {
    const rows = [...docs.entries()].sort((a, b) => (b[1].createdAt || 0) - (a[1].createdAt || 0)).slice(0, 60);
    return { docs: rows.map(([p, d]) => snap(p, d)), size: rows.length, empty: !rows.length, docChanges: () => [], metadata: { fromCache: false, hasPendingWrites: false } };
  };
  function changed(path) {
    const m = PATH_RE.exec(path), d = docs.get(path);
    if (m) { if (d) ls.set(DOC_KEY + m[1], JSON.stringify({ data: d, host: hostOf.has(m[1]) })); else ls.del(DOC_KEY + m[1]); }
    for (const fn of docFns.get(path) || []) { try { fn(snap(path, d)); } catch (e) { console.error(e); } }
    const ls2 = listSnap();
    for (const fn of colFns) { try { fn(ls2); } catch (e) { console.error(e); } }
  }
  const send = (conn, msg) => { try { if (conn && conn.open) conn.send(msg); } catch (_) { /* dropped */ } };
  function notifyRoom(code) {
    const others = new Set();
    const h = hosted.get(code);
    if (h) for (const c of h.conns) if (c.open && c._pid) others.add(c._pid);
    const g = guests.get(code);
    if (g && g.open && g.hostPid) others.add(g.hostPid);
    const peers = [...others].map(by => ({ by, peer: by, isMe: false, sameTab: false, kind: 'viewer', guest: false, presence: {} }));
    for (const fn of roomFns.get(code) || []) fn({ peers, joined: [], left: [], updated: [] });
  }
  function learnName(id, n) {
    if (!ID_RE.test(String(id || ''))) return;
    const c = cleanName(n);
    if (c && names[id] !== c) { names[id] = c; saveNames(); }
  }
  const hello = () => ({ t: 'hi', pid, name: myName() });

  // ---- hosting: this browser keeps the master copy of the game
  function host(code) {
    hostOf.add(code);
    if (hosted.has(code)) return hosted.get(code);
    const h = { peer: null, conns: new Set(), closed: false, tries: 0 };
    hosted.set(code, h);
    const open = () => {
      if (h.closed) return;
      const p = new Peer(PREFIX + code, peerOpts);
      h.peer = p;
      p.on('connection', conn => {
        conn.on('open', () => {
          h.conns.add(conn);
          send(conn, hello());
          send(conn, { t: 'doc', path: 'games/' + code, data: docs.get('games/' + code) || null });
        });
        conn.on('data', m => onHostMsg(code, conn, m));
        conn.on('close', () => { h.conns.delete(conn); notifyRoom(code); });
        conn.on('error', () => {});
      });
      p.on('disconnected', () => { if (!h.closed && !p.destroyed) setTimeout(() => { try { p.reconnect(); } catch (_) { /* retried below */ } }, 2000); });
      p.on('error', err => {
        if (h.closed) return;
        const t = err && err.type;
        if (t === 'unavailable-id' || t === 'network' || t === 'server-error' || t === 'socket-error' || t === 'socket-closed') {
          try { p.destroy(); } catch (_) { /* ignore */ }
          if (h.tries++ < 60) setTimeout(open, t === 'unavailable-id' ? 3000 : 4000);
        }
      });
    };
    open();
    return h;
  }
  function onHostMsg(code, conn, m) {
    if (!m || typeof m !== 'object') return;
    if (m.t === 'hi') { if (ID_RE.test(String(m.pid || ''))) { conn._pid = m.pid; learnName(m.pid, m.name); } notifyRoom(code); return; }
    if ((m.t === 'set' || m.t === 'merge') && m.path === 'games/' + code && m.data && typeof m.data === 'object' && JSON.stringify(m.data).length < 200000) {
      const cur = docs.get(m.path);
      if (m.t === 'set') docs.set(m.path, clone(m.data)); else if (cur) docs.set(m.path, merge(clone(cur), m.data)); else return;
      broadcast(code);
      changed(m.path);
    }
  }
  function broadcast(code) {
    const h = hosted.get(code);
    if (!h) return;
    const data = docs.get('games/' + code) || null;
    for (const c of h.conns) send(c, { t: 'doc', path: 'games/' + code, data });
  }

  // ---- joining: connect to the browser that hosts the game
  let gpeer = null, gpeerReady = null;
  function guestPeer() {
    if (gpeerReady) return gpeerReady;
    gpeerReady = new Promise(res => {
      const make = () => {
        const p = new Peer(peerOpts);
        gpeer = p;
        p.on('open', () => res(p));
        p.on('disconnected', () => { if (!p.destroyed) setTimeout(() => { try { p.reconnect(); } catch (_) { /* ignore */ } }, 2000); });
        p.on('error', err => {
          const t = err && err.type;
          if (t === 'peer-unavailable') {
            const id = String(err.message || '').match(/evilchess-v1-([a-z0-9]+)/);
            const g = id && guests.get(id[1]);
            if (g) retry(id[1], g);
          } else if (t === 'network' || t === 'server-error' || t === 'socket-error' || t === 'socket-closed') {
            setTimeout(() => { try { p.reconnect(); } catch (_) { /* ignore */ } }, 3000);
          }
        });
      };
      make();
    });
    return gpeerReady;
  }
  function retry(code, g) {
    if (g.closed) return;
    clearTimeout(g.timer);
    try { if (g.conn) g.conn.close(); } catch (_) { /* ignore */ }
    g.open = false; notifyRoom(code);
    g.timer = setTimeout(() => connect(code, g), 3000);
  }
  async function connect(code, g) {
    if (g.closed) return;
    const p = await guestPeer();
    const c = p.connect(PREFIX + code, { reliable: true, serialization: 'json' });
    g.conn = c;
    clearTimeout(g.timer);
    g.timer = setTimeout(() => { if (!g.open) retry(code, g); }, 9000);
    c.on('open', () => { g.open = true; clearTimeout(g.timer); send(c, hello()); notifyRoom(code); });
    c.on('data', m => {
      if (!m || typeof m !== 'object') return;
      if (m.t === 'hi') { if (ID_RE.test(String(m.pid || ''))) { g.hostPid = m.pid; learnName(m.pid, m.name); } notifyRoom(code); return; }
      if (m.t === 'doc' && m.path === 'games/' + code) {
        if (m.data && typeof m.data === 'object') docs.set(m.path, m.data); else docs.delete(m.path);
        const w = g.waiters; g.waiters = [];
        for (const r of w) r();
        changed(m.path);
      }
    });
    c.on('close', () => { if (g.conn === c) retry(code, g); });
    c.on('error', () => {});
  }
  function join(code) {
    if (hostOf.has(code)) return null;
    let g = guests.get(code);
    if (!g) { g = { conn: null, open: false, closed: false, hostPid: null, waiters: [], timer: 0 }; guests.set(code, g); connect(code, g); }
    return g;
  }
  function waitDoc(code, ms) {
    const g = join(code);
    if (!g) return Promise.resolve();
    if (g.open && docs.has('games/' + code)) return Promise.resolve();
    return new Promise((res, rej) => {
      const t = setTimeout(() => { g.waiters = g.waiters.filter(x => x !== done); rej(unavailable('The other player’s page is not open, or the connection is blocked.')); }, ms);
      const done = () => { clearTimeout(t); res(); };
      g.waiters.push(done);
    });
  }

  // ---- db: games/<code> documents shared between the two browsers
  function docRef(path) {
    const m = PATH_RE.exec(path);
    const code = m && m[1];
    const write = async (op, data) => {
      if (!code) throw { code: 'invalid_argument', message: 'Unsupported path ' + path };
      const cur = docs.get(path);
      if (hostOf.has(code) || (!cur && !guests.has(code))) {
        // master copy lives here (a brand-new game makes this browser its host)
        if (op === 'set') docs.set(path, clone(data)); else if (cur) docs.set(path, merge(clone(cur), data)); else throw { code: 'invalid_argument', message: 'No such game' };
        host(code); broadcast(code); changed(path);
        return;
      }
      const g = join(code);
      if (!g.open) throw unavailable('Not connected to the other player right now.');
      if (op === 'set') docs.set(path, clone(data)); else if (cur) docs.set(path, merge(clone(cur), data));
      changed(path);
      send(g.conn, { t: op, path, data });
    };
    return {
      id: path.split('/').pop(), path,
      get: async () => {
        if (code && !hostOf.has(code)) { try { await waitDoc(code, 12000); } catch (e) { if (!docs.has(path)) throw e; } }
        return snap(path, docs.get(path));
      },
      set: d => write('set', d),
      update: d => write('merge', d),
      delete: async () => {
        if (!code) return;
        docs.delete(path);
        if (hostOf.has(code)) { broadcast(code); const h = hosted.get(code); if (h) { h.closed = true; setTimeout(() => { try { h.peer && h.peer.destroy(); } catch (_) { /* ignore */ } }, 500); hosted.delete(code); } hostOf.delete(code); }
        const g = guests.get(code); if (g) { g.closed = true; clearTimeout(g.timer); try { g.conn && g.conn.close(); } catch (_) { /* ignore */ } guests.delete(code); }
        changed(path);
      },
      acquire: async ({ holder }) => ({ acquired: true, holder }),
      onSnapshot: (next) => {
        if (!docFns.has(path)) docFns.set(path, new Set());
        docFns.get(path).add(next);
        if (code && !hostOf.has(code)) join(code);
        if (docs.has(path) || (code && hostOf.has(code))) setTimeout(() => next(snap(path, docs.get(path))), 0);
        return () => { const s = docFns.get(path); if (s) s.delete(next); };
      },
      collection: () => colRef('x'),
    };
  }
  function colRef(path) {
    const q = {
      where: () => q, orderBy: () => q, limit: () => q,
      get: async () => listSnap(),
      onSnapshot: next => { colFns.add(next); setTimeout(() => next(listSnap()), 0); return () => colFns.delete(next); },
    };
    return Object.assign(q, { path, doc: id => docRef(path + '/' + id) });
  }

  // reopen the games this browser hosts, so the other player can come back
  for (const code of hostOf) { const d = docs.get('games/' + code); if (d && !d.result) host(code); }

  const profile = id => ({ id, name: id === pid ? myName() : names[id] || '', avatarUrl: '', color: colorFor(id), email: null, isMe: id === pid, guest: false, roles: null });
  const user = {
    id: async () => pid,
    me: async () => ({ ...profile(pid), isOwner: false, canEdit: false }),
    isOwner: async () => false, canEdit: async () => false, can: async () => true,
    name: async () => myName(),
    profiles: async ids => Object.fromEntries([...new Set([].concat(ids))].filter(Boolean).map(id => [id, profile(id)])),
    search: async () => [],
  };
  const room = {
    presence: async () => {}, onPeers: fn => { setTimeout(() => fn({ peers: [], joined: [], left: [], updated: [] }), 0); return () => {}; },
    on: () => () => {}, emit: async () => {}, peers: () => [], connected: () => true, onConnection: fn => { setTimeout(() => fn(true), 0); return () => {}; },
    join: async name => {
      const code = String(name).replace(/^g-/, '');
      if (!roomFns.has(code)) roomFns.set(code, new Set());
      const fns = new Set();
      const relay = ch => { for (const f of fns) f(ch); };
      roomFns.get(code).add(relay);
      setTimeout(() => notifyRoom(code), 0);
      return {
        name, emit: async () => {}, on: () => () => {}, presence: async () => {}, peers: () => [], connected: () => true, onConnection: () => () => {},
        onPeers: fn => { fns.add(fn); setTimeout(() => notifyRoom(code), 0); return () => fns.delete(fn); },
        leave: async () => {
          roomFns.get(code).delete(relay);
          const g = guests.get(code);
          if (g) { g.closed = true; clearTimeout(g.timer); try { g.conn && g.conn.close(); } catch (_) { /* ignore */ } guests.delete(code); }
        },
      };
    },
  };

  api.kind = 'p2p';
  api.setName = async n => {
    n = cleanName(n);
    ls.set(NAME_KEY, n);
    for (const h of hosted.values()) for (const c of h.conns) send(c, hello());
    for (const g of guests.values()) send(g.conn, hello());
  };
  return { db: { doc: docRef, collection: colRef }, user, room };
}
