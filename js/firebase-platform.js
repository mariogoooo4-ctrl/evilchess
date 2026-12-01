/*
 * Evil Chess · online layer for GitHub Pages.
 * Uses Firebase Authentication (email/password) + Cloud Firestore.
 * Without Firebase settings in firebase-config.js: peer-to-peer via invite link.
 */
import * as cfg from '../firebase-config.js';
const { firebaseConfig } = cfg;
const appCheckSiteKey = cfg.appCheckSiteKey || '';

const SDK = 'https://www.gstatic.com/firebasejs/12.19.0';
const NAME_KEY = 'evilchess.name';
const GUEST_KEY = 'evilchess.guest';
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
  if (c === 'auth/operation-not-allowed' || c === 'auth/admin-restricted-operation') return 'This sign-in method is turned off. Enable it in Firebase → Authentication → Sign-in method.';
  if (c === 'auth/unauthorized-domain') return 'This website is not in Firebase → Authentication → Settings → Authorized domains.';
  if (c === 'auth/api-key-not-valid' || /api-key-not-valid/.test(c)) return 'The Firebase settings in firebase-config.js are not valid.';
  if (c === 'setup/no-firebase') return 'Accounts are not set up yet: add your Firebase settings to firebase-config.js. You can still continue as a guest.';
  return (err && err.message) ? err.message.replace(/^Firebase:\s*/i, '').replace(/\s*\(auth\/[^)]+\)\.?$/, '') : 'Something went wrong. Please try again.';
}

let resolveReady;
const ready = new Promise(r => { resolveReady = r; });
const api = { configured, kind: configured ? 'firebase' : 'p2p', use: async name => { const ctx = await ready; return ctx ? ctx[name] || null : null; }, setName: async () => {}, signOut: async () => {} };
window.evilPlatform = api;

const ls = {
  get: k => { try { return localStorage.getItem(k) || ''; } catch (_) { return ''; } },
  set: (k, v) => { try { localStorage.setItem(k, v); } catch (_) {} },
  del: k => { try { localStorage.removeItem(k); } catch (_) {} },
};

if (configured) boot().catch(err => { console.warn('[Evil Chess] online play unavailable:', err); resolveReady(null); });
else {
  // Without Firebase there are no accounts: the form explains that, and guests play peer-to-peer.
  if (!ls.get(GUEST_KEY)) {
    const noAccounts = async () => { throw { code: 'setup/no-firebase' }; };
    showAuth({ login: noAccounts, register: noAccounts, guest: async () => { ls.set(GUEST_KEY, '1'); } });
  }
  import('./p2p-platform.js').then(m => m.start(api)).then(resolveReady).catch(err => { console.warn('[Evil Chess] online play unavailable:', err); resolveReady(null); });
}

// ---- auth UI helpers ----
// Shows the login / register / guest screen. Each handler returns a promise; the screen closes when one succeeds.
function showAuth({ login, register, guest }) {
  const $ = id => document.getElementById(id);
  const overlay = $('authOverlay'), form = $('authForm'), errEl = $('authErr');
  const emailIn = $('authEmail'), passIn = $('authPass'), nameIn = $('authName');
  const submitBtn = $('authSubmit'), guestBtn = $('authGuest');
  const tabLogin = $('tabLogin'), tabRegister = $('tabRegister');
  const rememberRow = $('rememberRow'), rememberChk = $('authRemember'), footer = $('authFooter');
  const GUEST_LABEL = 'Continue as guest';
  let isRegister = false, busy = false;

  const idleLabel = () => (isRegister ? 'Create account' : 'Login');
  function switchMode(reg) {
    if (busy) return;
    isRegister = reg;
    tabLogin.classList.toggle('active', !reg);
    tabRegister.classList.toggle('active', reg);
    tabLogin.setAttribute('aria-selected', String(!reg));
    tabRegister.setAttribute('aria-selected', String(reg));
    $('nameField').hidden = !reg;
    rememberRow.hidden = reg;
    submitBtn.textContent = idleLabel();
    passIn.autocomplete = reg ? 'new-password' : 'current-password';
    footer.innerHTML = reg
      ? 'Already have an account? <button type="button" id="authSwitch" class="auth-switch-btn">Login</button>'
      : 'No account yet? <button type="button" id="authSwitch" class="auth-switch-btn">Register</button>';
    $('authSwitch').onclick = () => switchMode(!isRegister);
    errEl.textContent = '';
    (reg ? nameIn : emailIn).focus();
  }
  tabLogin.onclick = () => switchMode(false);
  tabRegister.onclick = () => switchMode(true);
  $('authSwitch').onclick = () => switchMode(!isRegister);

  function setBusy(on, btn, label) {
    busy = on;
    for (const el of [submitBtn, guestBtn, emailIn, passIn, nameIn, rememberChk]) el.disabled = on;
    btn.textContent = label;
  }

  overlay.hidden = false;
  emailIn.focus();

  return new Promise(resolve => {
    async function run(task, btn, busyLabel, idle) {
      errEl.textContent = '';
      setBusy(true, btn, busyLabel);
      try {
        const result = await task();
        overlay.hidden = true;
        resolve(result);
      } catch (err) {
        errEl.textContent = authErrMsg(err);
      } finally {
        setBusy(false, btn, idle());
      }
    }

    form.onsubmit = e => {
      e.preventDefault();
      if (busy) return;
      const email = emailIn.value.trim();
      const pass = passIn.value;
      const name = nameIn.value.replace(/\s+/g, ' ').trim().slice(0, 24);
      if (isRegister && !name) { errEl.textContent = 'Please enter your name.'; nameIn.focus(); return; }
      if (!email) { errEl.textContent = 'Please enter your email.'; emailIn.focus(); return; }
      if (!pass) { errEl.textContent = 'Please enter your password.'; passIn.focus(); return; }
      if (isRegister && pass.length < 6) { errEl.textContent = 'Password must be at least 6 characters.'; passIn.focus(); return; }
      if (isRegister) run(() => register(name, email, pass), submitBtn, 'Creating account…', idleLabel);
      else run(() => login(email, pass, rememberChk.checked), submitBtn, 'Logging in…', idleLabel);
    };
    guestBtn.onclick = () => { if (!busy) run(guest, guestBtn, 'Starting…', () => GUEST_LABEL); };
  });
}

async function boot() {
  const [{ initializeApp }, auth, fs] = await Promise.all([
    import(`${SDK}/firebase-app.js`), import(`${SDK}/firebase-auth.js`), import(`${SDK}/firebase-firestore.js`),
  ]);
  const app = initializeApp(firebaseConfig);
  // App Check proves requests come from this site in a real browser, so a copied API key alone can't use the project.
  if (appCheckSiteKey) {
    try {
      const ac = await import(`${SDK}/firebase-app-check.js`);
      ac.initializeAppCheck(app, { provider: new ac.ReCaptchaEnterpriseProvider(appCheckSiteKey), isTokenAutoRefreshEnabled: true });
    } catch (e) { console.warn('[Evil Chess] App Check unavailable:', e); }
  }
  const db = fs.initializeFirestore(app, { ignoreUndefinedProperties: true });
  const au = auth.getAuth(app);

  // Restore the saved session; with none, ask the person to log in, register or continue as a guest.
  const user = await new Promise((res, rej) => {
    const stop = auth.onAuthStateChanged(au, u => {
      stop();
      if (u) return res(u);
      showAuth({
        login: async (email, pass, remember) => {
          await auth.setPersistence(au, remember ? auth.browserLocalPersistence : auth.browserSessionPersistence);
          return (await auth.signInWithEmailAndPassword(au, email, pass)).user;
        },
        register: async (name, email, pass) => {
          await auth.setPersistence(au, auth.browserLocalPersistence);
          const { user: u2 } = await auth.createUserWithEmailAndPassword(au, email, pass);
          ls.set(NAME_KEY, name);
          await auth.updateProfile(u2, { displayName: name }).catch(() => {});
          return u2;
        },
        guest: async () => (await auth.signInAnonymously(au)).user,
      }).then(res);
    }, rej);
  });

  const uid = user.uid;
  const isGuest = user.isAnonymous;

  // An account's name follows it across devices; a guest gets a placeholder they can change in the lobby.
  if (!isGuest && user.displayName) ls.set(NAME_KEY, user.displayName.slice(0, 24));
  else if (!myName()) ls.set(NAME_KEY, isGuest ? 'Guest ' + uid.slice(0, 4).toUpperCase() : (user.email || '').split('@')[0].slice(0, 24));

  const kUser = document.getElementById('kUser');
  const kUserName = document.getElementById('kUserName');
  const kUserAv = document.getElementById('kUserAv');
  const paintUser = () => {
    const n = myName() || 'Player';
    kUserName.textContent = n.slice(0, 14) + (n.length > 14 ? '…' : '');
    kUserAv.textContent = n.slice(0, 1).toUpperCase();
    kUserAv.style.background = colorFor(uid);
  };
  const leave = async () => {
    ls.del(NAME_KEY);
    try { await auth.signOut(au); } catch (_) {}
    location.reload();
  };
  kUser.hidden = false;
  kUser.title = isGuest ? 'Log in or create an account' : 'Sign out';
  paintUser();
  kUser.addEventListener('click', () => {
    if (confirm(isGuest ? 'Leave guest mode to log in or create an account?' : 'Sign out?')) leave();
  });

  // ---------- db: documents and queries ----------
  // Firestore rejects arrays inside arrays (the game stores clocks as [[w, b], ...]), so inner arrays are saved as { __a: [...] }.
  const enc = v => Array.isArray(v) ? v.map(x => (Array.isArray(x) ? { __a: enc(x) } : enc(x)))
    : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, enc(x)])) : v;
  const dec = v => Array.isArray(v) ? v.map(dec)
    : v && typeof v === 'object' ? (Array.isArray(v.__a) && Object.keys(v).length === 1 ? dec(v.__a) : Object.fromEntries(Object.entries(v).map(([k, x]) => [k, dec(x)]))) : v;
  const toSnap = s => ({ id: s.id, exists: s.exists(), data: () => (s.exists() ? dec(s.data()) : undefined),
    metadata: { fromCache: s.metadata.fromCache, hasPendingWrites: s.metadata.hasPendingWrites } });
  const qsnap = s => ({ docs: s.docs.map(toSnap), size: s.size, empty: s.empty, docChanges: () => [],
    metadata: { fromCache: s.metadata.fromCache, hasPendingWrites: s.metadata.hasPendingWrites } });
  const wrap = f => Promise.resolve().then(f).catch(e => { throw mapErr(e); });
  function docRef(path) {
    const r = fs.doc(db, path);
    return {
      id: r.id, path,
      get: () => wrap(() => fs.getDoc(r)).then(toSnap),
      set: d => wrap(() => fs.setDoc(r, enc(d))),
      update: d => wrap(() => fs.setDoc(r, enc(d), { merge: true })),
      delete: () => wrap(() => fs.deleteDoc(r)),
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
      get: () => wrap(() => fs.getDocs(q())).then(qsnap),
      onSnapshot: (next, err) => fs.onSnapshot(q(), s => next(qsnap(s)), e => err && err(mapErr(e))),
    };
  }
  const colRef = path => Object.assign(query(path, []), { path, doc: id => docRef(path + '/' + id) });
  const dbApi = { doc: docRef, collection: colRef };

  // ---------- players: names + presence ----------
  const cache = new Map();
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
    ls.set(NAME_KEY, n);
    paintUser();
    if (!isGuest) auth.updateProfile(user, { displayName: n }).catch(() => {});
    await fs.setDoc(meRef, { name: n, lastSeen: Date.now() }, { merge: true });
  };

  api.signOut = leave;

  resolveReady({ db: dbApi, user: userApi, room: roomApi });
}
