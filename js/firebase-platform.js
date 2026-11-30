/*
 * Evil Chess · online layer for GitHub Pages.
 * Uses Firebase Authentication (email/password) + Cloud Firestore.
 * Without Firebase settings in firebase-config.js: peer-to-peer via invite link.
 */
import { firebaseConfig } from '../firebase-config.js';

const SDK = 'https://www.gstatic.com/firebasejs/12.19.0';
const NAME_KEY = 'evilchess.name';
const BEAT_MS = 90000;
const FRESH_MS = 200000;
const PALETTE = ['#c2410c', '#2563eb', '#7c3aed', '#0f766e', '#be123c', '#a16207', '#4338ca', '#15803d', '#9d174d', '#0369a1'];

const configured = !!(firebaseConfig && firebaseConfig.apiKey && !/PASTE|YOUR_/i.test(firebaseConfig.apiKey) && firebaseConfig.projectId);
const myName = () => { try { return (localStorage.getItem(NAME_KEY) || '').slice(0, 24); } catch (_) { return ''; } };
const colorFor = id => { let h = 0; for (const ch of String(id)) h = (h * 31 + ch.charCodeAt(0)) >>> 0; return PALETTE[h % PALETTE.length]; };
const mapErr = e => {
  const c = (e && e.code) || '';
  return { code: /permission|unauthenticated|invalid|failed-precondition/.test(c) ? 'invalid_argument' : /resource-exhausted/.test(c) ? 'quota_exceeded' : 'unavailable', message: (e && e.message) || String(e) };
};

// Human-readable Firebase auth error messages
function authErrMsg(err) {
  const c = (err && err.code) || '';
  if (c === 'auth/email-already-in-use') return 'This email is already registered. Try logging in.';
  if (c === 'auth/invalid-email') return 'Please enter a valid email address.';
  if (c === 'auth/weak-password') return 'Password must be at least 6 characters.';
  if (c === 'auth/user-not-found' || c === 'auth/wrong-password' || c === 'auth/invalid-credential') return 'Incorrect email or password.';
  if (c === 'auth/too-many-requests') return 'Too many attempts. Please try again later.';
  if (c === 'auth/network-request-failed') return 'Network error. Check your connection.';
  return (err && err.message) ? err.message.replace(/^Firebase:\s*/i, '').replace(/\s*\(auth\/[^)]+\)\.?$/, '') : 'Something went wrong. Please try again.';
}

let resolveReady;
const ready = new Promise(r => { resolveReady = r; });
const api = { configured, kind: configured ? 'firebase' : 'p2p', use: async name => { const ctx = await ready; return ctx ? ctx[name] || null : null; }, setName: async () => {}, signOut: async () => {} };
window.evilPlatform = api;

if (configured) boot().catch(err => { console.warn('[Evil Chess] online play unavailable:', err); resolveReady(null); });
else import('./p2p-platform.js').then(m => m.start(api)).then(resolveReady).catch(err => { console.warn('[Evil Chess] online play unavailable:', err); resolveReady(null); });

// ---- auth UI helpers ----
function setupAuthUI(au, createFn, signInFn, setPersistenceFn, localP, sessionP) {
  const overlay = document.getElementById('authOverlay');
  const form = document.getElementById('authForm');
  const emailIn = document.getElementById('authEmail');
  const passIn = document.getElementById('authPass');
  const nameIn = document.getElementById('authName');
  const nameField = document.getElementById('nameField');
  const errEl = document.getElementById('authErr');
  const submitBtn = document.getElementById('authSubmit');
  const tabLogin = document.getElementById('tabLogin');
  const tabRegister = document.getElementById('tabRegister');
  const authSwitch = document.getElementById('authSwitch');
  const authFooter = document.getElementById('authFooter');
  const rememberRow = document.getElementById('rememberRow');
  const rememberChk = document.getElementById('authRemember');

  let isRegister = false;

  function switchMode(reg) {
    isRegister = reg;
    tabLogin.classList.toggle('active', !reg);
    tabRegister.classList.toggle('active', reg);
    tabLogin.setAttribute('aria-selected', !reg);
    tabRegister.setAttribute('aria-selected', reg);
    nameField.hidden = !reg;
    if (rememberRow) rememberRow.hidden = reg;
    submitBtn.textContent = reg ? 'Create account' : 'Login';
    passIn.autocomplete = reg ? 'new-password' : 'current-password';
    authFooter.innerHTML = reg
      ? 'Already have an account? <button type="button" id="authSwitch" class="auth-switch-btn">Login</button>'
      : 'No account yet? <button type="button" id="authSwitch" class="auth-switch-btn">Register</button>';
    document.getElementById('authSwitch').addEventListener('click', () => switchMode(!isRegister));
    errEl.textContent = '';
  }

  tabLogin.addEventListener('click', () => switchMode(false));
  tabRegister.addEventListener('click', () => switchMode(true));
  authSwitch.addEventListener('click', () => switchMode(!isRegister));

  return new Promise(resolve => {
    async function handleSubmit(e) {
      e.preventDefault();
      const email = emailIn.value.trim();
      const pass = passIn.value;
      const name = isRegister ? (nameIn.value.replace(/\s+/g, ' ').trim().slice(0, 24)) : '';

      if (!email) { errEl.textContent = 'Please enter your email.'; emailIn.focus(); return; }
      if (!pass) { errEl.textContent = 'Please enter your password.'; passIn.focus(); return; }
      if (isRegister && !name) { errEl.textContent = 'Please enter your name.'; nameIn.focus(); return; }

      errEl.textContent = '';
      submitBtn.disabled = true;
      submitBtn.textContent = isRegister ? 'Creating account…' : 'Logging in…';

      try {
        let cred;
        if (isRegister) {
          cred = await createFn(au, email, pass);
          if (name) {
            try { localStorage.setItem(NAME_KEY, name); } catch (_) {}
          }
        } else {
          const remember = rememberChk ? rememberChk.checked : true;
          await setPersistenceFn(au, remember ? localP : sessionP);
          cred = await signInFn(au, email, pass);
        }
        overlay.hidden = true;
        resolve(cred.user);
      } catch (err) {
        errEl.textContent = authErrMsg(err);
        submitBtn.disabled = false;
        submitBtn.textContent = isRegister ? 'Create account' : 'Login';
      }
    }

    form.addEventListener('submit', handleSubmit);
  });
}

async function boot() {
  const [{ initializeApp }, auth, fs] = await Promise.all([
    import(`${SDK}/firebase-app.js`), import(`${SDK}/firebase-auth.js`), import(`${SDK}/firebase-firestore.js`),
  ]);
  const app = initializeApp(firebaseConfig);
  const db = fs.initializeFirestore(app, { ignoreUndefinedProperties: true });
  const au = auth.getAuth(app);

  // Try to restore existing session, otherwise show auth UI
  const user = await new Promise((res, rej) => {
    const stop = auth.onAuthStateChanged(au, u => {
      stop();
      if (u) {
        res(u);
      } else {
        // No session — show login/register overlay
        setupAuthUI(au, auth.createUserWithEmailAndPassword, auth.signInWithEmailAndPassword, auth.setPersistence, auth.browserLocalPersistence, auth.browserSessionPersistence)
          .then(res)
          .catch(rej);
      }
    }, rej);
  });

  const uid = user.uid;

  // Update header user button
  const kUser = document.getElementById('kUser');
  const kUserName = document.getElementById('kUserName');
  const kUserAv = document.getElementById('kUserAv');
  if (kUser) {
    kUser.hidden = false;
    const savedName = myName() || (user.displayName || user.email || '').slice(0, 18);
    if (savedName) {
      kUserName.textContent = savedName.slice(0, 14) + (savedName.length > 14 ? '…' : '');
      kUserAv.textContent = savedName.slice(0, 1).toUpperCase();
      kUserAv.style.background = colorFor(uid);
    }
    kUser.title = 'Sign out';
    kUser.addEventListener('click', async () => {
      if (!confirm('Sign out?')) return;
      try { await auth.signOut(au); } catch (_) {}
      location.reload();
    });
  }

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
      update: d => wrap(fs.setDoc(r, d, { merge: true })),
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
  const cache = new Map();
  const meRef = fs.doc(db, 'players', uid);
  const state = { where: 'local', game: null };

  // Ensure name is set: use localStorage value, then Firebase Auth displayName, then email prefix
  if (!myName()) {
    const fallback = (user.displayName || (user.email || '').split('@')[0] || '').slice(0, 24);
    if (fallback) { try { localStorage.setItem(NAME_KEY, fallback); } catch (_) {} }
  }

  const beat = () => fs.setDoc(meRef, { name: myName(), where: state.where, game: state.game, lastSeen: Date.now() }, { merge: true }).catch(() => {});
  beat();
  setInterval(() => { if (document.visibilityState === 'visible') beat(); }, BEAT_MS);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') beat(); });
  addEventListener('pagehide', () => { fs.setDoc(meRef, { lastSeen: 0 }, { merge: true }).catch(() => {}); });

  // Update header after name is known
  if (kUser && myName()) {
    const n = myName();
    kUserName.textContent = n.slice(0, 14) + (n.length > 14 ? '…' : '');
    kUserAv.textContent = n.slice(0, 1).toUpperCase();
    kUserAv.style.background = colorFor(uid);
  }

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
    on: () => () => {},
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
    try { localStorage.setItem(NAME_KEY, n); } catch (_) {}
    // Update header
    if (kUser && n) {
      kUserName.textContent = n.slice(0, 14) + (n.length > 14 ? '…' : '');
      kUserAv.textContent = n.slice(0, 1).toUpperCase();
      kUserAv.style.background = colorFor(uid);
    }
    await fs.setDoc(meRef, { name: n, lastSeen: Date.now() }, { merge: true });
  };

  api.signOut = async () => {
    try { await auth.signOut(au); } catch (_) {}
    location.reload();
  };

  resolveReady({ db: dbApi, user: userApi, room: roomApi });
}
