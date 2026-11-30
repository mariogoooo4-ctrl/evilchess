/*
 * Evil Chess · online layer for GitHub Pages.
 * Gives the game the same small interface it uses inside Claude (db / user / room).
 * With Firebase settings in firebase-config.js: full lobby (anonymous sign-in + Cloud Firestore).
 * Without them: peer-to-peer games by invite link (see p2p-platform.js).
 */
import { firebaseConfig } from '../firebase-config.js';

const SDK = 'https://www.gstatic.com/firebasejs/12.19.0';
const NAME_KEY = 'evilchess.name';
const BEAT_MS = 90000;      // presence heartbeat
const FRESH_MS = 200000;    // "here now" window
const PALETTE = ['#c2410c', '#2563eb', '#7c3aed', '#0f766e', '#be123c', '#a16207', '#4338ca', '#15803d', '#9d174d', '#0369a1'];

const configured = !!(firebaseConfig && firebaseConfig.apiKey && !/PASTE|YOUR_/i.test(firebaseConfig.apiKey) && firebaseConfig.projectId);
const myName = () => { try { return (localStorage.getItem(NAME_KEY) || '').slice(0, 24); } catch (_) { return ''; } };
const colorFor = id => { let h = 0; for (const ch of String(id)) h = (h * 31 + ch.charCodeAt(0)) >>> 0; return PALETTE[h % PALETTE.length]; };
const mapErr = e => {
  const c = (e && e.code) || '';
  return { code: /permission|unauthenticated|invalid|failed-precondition/.test(c) ? 'invalid_argument' : /resource-exhausted/.test(c) ? 'quota_exceeded' : 'unavailable', message: (e && e.message) || String(e) };
};

let resolveReady;
const ready = new Promise(r => { resolveReady = r; });
const api = { configured, kind: configured ? 'firebase' : 'p2p', use: async name => { const ctx = await ready; return ctx ? ctx[name] || null : null; }, setName: async () => {} };
window.evilPlatform = api;

if (configured) boot().catch(err => { console.warn('[Evil Chess] online play unavailable:', err); resolveReady(null); });
// No Firebase settings: play online peer-to-peer by invite link, nothing to set up.
else import('./p2p-platform.js').then(m => m.start(api)).then(resolveReady).catch(err => { console.warn('[Evil Chess] online play unavailable:', err); resolveReady(null); });

async function boot() {
  const [{ initializeApp }, auth, fs] = await Promise.all([
    import(`${SDK}/firebase-app.js`), import(`${SDK}/firebase-auth.js`), import(`${SDK}/firebase-firestore.js`),
  ]);
  const app = initializeApp(firebaseConfig);
  const db = fs.initializeFirestore(app, { ignoreUndefinedProperties: true });
  const au = auth.getAuth(app);
  const user = await new Promise((res, rej) => {
    const stop = auth.onAuthStateChanged(au, u => { if (u) { stop(); res(u); } }, rej);
    auth.signInAnonymously(au).catch(rej);
  });
  const uid = user.uid;

  // ---------- db: documents and queries ----------
  const toSnap = s => ({ id: s.id, exists: s.exists(), data: () => (s.exists() ? s.data() : undefined),
    metadata: { fromCache: s.metadata.fromCache, hasPendingWrites: s.metadata.hasPendingWrites } });
  const qsnap = s => ({ docs: s.docs.map(toSnap), size: s.size, empty: s.empty, docChanges: () => [],
    metadata: { fromCache: s.metadata.fromCache, hasPendingWrites: s.metadata.hasPendingWrites } });
  const wrap = p => p.catch(e => { throw mapErr(e); });
  function docRef(path) {
    const r = fs.doc(db, path);
    return {
      id: r.id, path,
      get: () => wrap(fs.getDoc(r)).then(toSnap),
      set: d => wrap(fs.setDoc(r, d)),
      update: d => wrap(fs.setDoc(r, d, { merge: true })),   // deep merge, like the Claude store
      delete: () => wrap(fs.deleteDoc(r)),
      acquire: async ({ holder, ttlMs = 30000 }) => {
        const lr = fs.doc(db, 'leases', path.replace(/\//g, '__'));
        try {
          return await fs.runTransaction(db, async tx => {
            const s = await tx.get(lr), now = Date.now();
            if (s.exists() && s.data().until > now && s.data().holder !== holder) return { acquired: false };
            tx.set(lr, { holder, until: now + Math.min(Math.max(ttlMs, 1000), 600000) });
            return { acquired: true, holder };
          });
        } catch (_) { return { acquired: true, holder }; }
      },
      onSnapshot: (next, err) => fs.onSnapshot(r, s => next(toSnap(s)), e => err && err(mapErr(e))),
      collection: sub => colRef(path + '/' + sub),
    };
  }
  function query(path, cons) {
    const q = () => fs.query(fs.collection(db, path), ...cons);
    return {
      where: (f, op, v) => query(path, [...cons, fs.where(f, op, v)]),
      orderBy: (f, d) => query(path, [...cons, fs.orderBy(f, d || 'asc')]),
      limit: n => query(path, [...cons, fs.limit(n)]),
      get: () => wrap(fs.getDocs(q())).then(qsnap),
      onSnapshot: (next, err) => fs.onSnapshot(q(), s => next(qsnap(s)), e => err && err(mapErr(e))),
    };
  }
  const colRef = path => Object.assign(query(path, []), { path, doc: id => docRef(path + '/' + id) });
  const dbApi = { doc: docRef, collection: colRef };

  // ---------- players: names + presence ----------
  const cache = new Map();   // uid -> player doc
  const meRef = fs.doc(db, 'players', uid);
  const state = { where: 'local', game: null };
  const beat = () => fs.setDoc(meRef, { name: myName(), where: state.where, game: state.game, lastSeen: Date.now() }, { merge: true }).catch(() => {});
  beat();
  setInterval(() => { if (document.visibilityState === 'visible') beat(); }, BEAT_MS);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') beat(); });
  addEventListener('pagehide', () => { fs.setDoc(meRef, { lastSeen: 0 }, { merge: true }).catch(() => {}); });

  const profile = id => {
    const p = cache.get(id) || {};
    return { id, name: id === uid ? myName() : (p.name || ''), avatarUrl: '', color: colorFor(id), email: null, isMe: id === uid, guest: false, roles: null };
  };
  const userApi = {
    id: async () => uid,
    me: async () => ({ ...profile(uid), isOwner: false, canEdit: false }),
    isOwner: async () => false,
    canEdit: async () => false,
    can: async () => true,
    name: async () => myName(),
    profiles: async ids => {
      ids = [...new Set([].concat(ids))].filter(Boolean);
      const now = Date.now();
      const stale = id => { const c = cache.get(id); return !c || now - (c._t || 0) > (c.name ? 120000 : 3000); };
      const missing = ids.filter(id => id !== uid && stale(id)).slice(0, 30);
      await Promise.all(missing.map(id => fs.getDoc(fs.doc(db, 'players', id))
        .then(s => cache.set(id, { ...(s.exists() ? s.data() : {}), _t: Date.now() }))
        .catch(() => cache.set(id, { ...(cache.get(id) || {}), _t: Date.now() }))));
      return Object.fromEntries(ids.map(id => [id, profile(id)]));
    },
    search: async q => {
      q = String(q || '').trim().toLowerCase();
      try {
        const s = await fs.getDocs(fs.query(fs.collection(db, 'players'), fs.orderBy('lastSeen', 'desc'), fs.limit(200)));
        for (const d of s.docs) cache.set(d.id, { ...d.data(), _t: Date.now() });
        return s.docs.map(d => profile(d.id)).filter(p => p.name && !p.isMe && (!q || p.name.toLowerCase().includes(q))).slice(0, 8);
      } catch (_) { return []; }
    },
  };

  // Presence: listen to fresh players only while the lobby is open (keeps Firestore reads low).
  const lobbyFns = [], rooms = new Set();
  let docs = [], stopLobby = null, stopGame = null;
  const peersOf = list => list.filter(p => Date.now() - (p.lastSeen || 0) < FRESH_MS).map(p => ({
    by: p.id, peer: p.id, isMe: p.id === uid, sameTab: p.id === uid, kind: 'viewer', guest: false,
    presence: { where: p.where || '', game: p.game || null }, updatedAt: p.lastSeen || 0,
  }));
  const emitLobby = () => { const peers = peersOf(docs); for (const fn of lobbyFns) fn({ peers, joined: [], left: [], updated: [] }); };
  setInterval(emitLobby, 30000);
  function syncListeners() {
    if (state.where === 'lobby' && !stopLobby) {
      stopLobby = fs.onSnapshot(fs.query(fs.collection(db, 'players'), fs.where('lastSeen', '>', Date.now() - FRESH_MS)), s => {
        docs = s.docs.map(d => { cache.set(d.id, { ...d.data(), _t: Date.now() }); return { id: d.id, ...d.data() }; });
        emitLobby();
      }, () => {});
    } else if (state.where !== 'lobby' && stopLobby) { stopLobby(); stopLobby = null; }
    if (stopGame) { stopGame(); stopGame = null; }
    if (state.game) {
      const code = state.game;
      stopGame = fs.onSnapshot(fs.query(fs.collection(db, 'players'), fs.where('game', '==', code)), s => {
        const list = s.docs.map(d => { cache.set(d.id, { ...d.data(), _t: Date.now() }); return { id: d.id, ...d.data() }; });
        const peers = peersOf(list);
        for (const r of rooms) if (r.code === code) for (const fn of r.fns) fn({ peers, joined: [], left: [], updated: [] });
      }, () => {});
    }
  }
  const roomApi = {
    presence: async p => {
      if (p && typeof p.where === 'string') state.where = p.where;
      if (state.where !== 'game') state.game = null;
      syncListeners(); await beat();
    },
    onPeers: fn => { lobbyFns.push(fn); emitLobby(); return () => { const i = lobbyFns.indexOf(fn); if (i >= 0) lobbyFns.splice(i, 1); }; },
    on: () => () => {},            // Firestore listeners already deliver changes live
    emit: async () => {},
    peers: () => peersOf(docs),
    connected: () => true,
    onConnection: fn => { setTimeout(() => fn(true), 0); return () => {}; },
    join: async name => {
      const code = String(name).replace(/^g-/, '');
      const r = { code, fns: [] };
      rooms.add(r);
      state.where = 'game'; state.game = code; syncListeners(); beat();
      return {
        name, emit: async () => {}, on: () => () => {}, presence: async () => {}, peers: () => [],
        onPeers: fn => { r.fns.push(fn); return () => {}; },
        connected: () => true, onConnection: () => () => {},
        leave: async () => { rooms.delete(r); if (state.game === code) { state.game = null; syncListeners(); beat(); } },
      };
    },
  };

  api.setName = async n => {
    n = String(n || '').replace(/\s+/g, ' ').trim().slice(0, 24);
    try { localStorage.setItem(NAME_KEY, n); } catch (_) { /* private mode */ }
    await fs.setDoc(meRef, { name: n, lastSeen: Date.now() }, { merge: true });
  };
  resolveReady({ db: dbApi, user: userApi, room: roomApi });
}
