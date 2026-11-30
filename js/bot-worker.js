/* Evil Chess bot: runs the engine off the main thread so the board never freezes. */
importScripts('engine.js');
onmessage = e => {
  const { id, kind, fen, level } = e.data || {};
  try {
    const s = Chess.parseFEN(fen);
    if (kind === 'eval') { postMessage({ id, cp: Chess.evalWhite(s) }); return; }
    const m = Chess.think(s, level);
    postMessage({ id, uci: m ? Chess.sqName(m.from) + Chess.sqName(m.to) + (m.promo || '') : null });
  } catch (err) { postMessage({ id, uci: null, error: String(err) }); }
};
