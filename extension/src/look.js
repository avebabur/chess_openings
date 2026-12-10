// Your piece set and board (chosen on the settings page) on every Lichess
// board: the analysis board, games, TV, puzzles, studies and the small boards.
//
// Lichess draws a piece from a CSS variable (lila: `.is2d .king.white
// { background-image: var(---white-king) }`, the set's pictures on :root), the
// board in `cg-board::before`, and the coordinates in each board theme's
// colours (---cg-ccw on dark squares, ---cg-ccb on light ones, on `coords`).
// One <style> sets those for 2D boards (Lichess's 3D sets keep their own).
// The piece variables are set without !important on Lichess's .is2d wrapper:
// they win over Lichess's own on :root and <body>, but not over pictures
// Lichess sets on an element itself (its Piece set menu previews the set under
// the pointer that way).
// Lichess's highlights (last move, check, selected square, move dots) are
// drawn on top of the board and stay as they are. The pictures are files of
// the extension (manifest web_accessible_resources): Chrome loads and decodes
// each once per page, however many pieces use it.
//
// Runs at document_start, before Lichess draws: the choice is also kept in
// lichess.org's own localStorage, which can be read at once, so the first
// frame already has your pieces. chrome.storage holds the real choice; when it
// differs, or changes on the settings page, the style follows in open tabs.
(() => {
  const L = globalThis.OX_LOOK;
  if (!L) return;
  const ext = chrome;
  const MIRROR = 'ox.look';
  const STYLE_ID = 'ox-look';
  const LICHESS = 'lichess'; // Lichess's own, as chosen in Lichess's settings
  const NAMES = { K: 'king', Q: 'queen', R: 'rook', B: 'bishop', N: 'knight', P: 'pawn' };

  // Anything stored that is not a known set or board means the default.
  const valid = look => ({
    pieces: look?.pieces === LICHESS || L.sets.some(set => set.id === look?.pieces) ? look.pieces : L.defaults.pieces,
    board: look?.board === LICHESS || L.boards.some(board => board.id === look?.board) ? look.board : L.defaults.board,
  });

  function css({ pieces, board }) {
    const url = path => `url("${ext.runtime.getURL(path)}")`;
    const rules = [];
    if (pieces !== LICHESS) {
      const vars = [];
      for (const [color, colorName] of [['w', 'white'], ['b', 'black']]) {
        for (const [letter, name] of Object.entries(NAMES)) {
          vars.push(`---${colorName}-${name}: ${url(`look/pieces/${pieces}/${color}${letter}.webp`)};`);
        }
      }
      rules.push(`.is2d { ${vars.join(' ')} }`);
    }
    const chosen = L.boards.find(entry => entry.id === board);
    if (chosen) {
      rules.push(`.is2d cg-board::before { background-image: ${url(`look/boards/${chosen.id}.webp`)} !important; }`);
      rules.push(`.is2d coords { ---cg-ccw: ${chosen.light} !important; ---cg-ccb: ${chosen.dark} !important; ---cg-cs: none !important; }`);
    }
    return rules.join('\n');
  }

  let shown = null;
  function apply(look) {
    const text = css(look);
    const key = JSON.stringify(look);
    if (key === shown && document.getElementById(STYLE_ID)) return;
    shown = key;
    let style = document.getElementById(STYLE_ID);
    if (!text) { style?.remove(); return; }
    if (!style) {
      style = document.createElement('style');
      style.id = STYLE_ID;
      // At document_start there is no <head> yet: the style goes first into
      // <html>, which is where Lichess's parser leaves it.
      (document.head || document.documentElement).append(style);
    }
    if (style.textContent !== text) style.textContent = text;
  }

  function remember(look) {
    try { localStorage.setItem(MIRROR, JSON.stringify(look)); } catch { /* storage blocked: chrome.storage still has it */ }
  }

  // A copy cut off by an extension update does nothing more.
  const alive = () => { try { return Boolean(ext.runtime?.id); } catch { return false; } };
  let current = null;
  const watchers = [];
  function show(look) {
    current = look;
    apply(look);
    for (const watcher of watchers) { try { watcher(look); } catch { /* one watcher's trouble stays its own */ } }
  }
  // For src/look-menu.js (your sets in Lichess's own menu).
  globalThis.OX_LOOK_PICK = {
    current: () => current,
    onChange: watcher => watchers.push(watcher),
    alive,
    // Shown here at once, then saved: every other tab and the settings page follow.
    choose(change) {
      if (!alive()) return;
      const next = valid({ ...current, ...change });
      show(next);
      remember(next);
      ext.storage.local.set({ look: next }).catch(() => {});
    },
  };

  let first = null;
  try { first = JSON.parse(localStorage.getItem(MIRROR) || 'null'); } catch { first = null; }
  const start = () => {
    show(valid(first));
    if (!alive()) return;
    ext.storage.local.get('look').then(({ look }) => {
      const real = valid(look);
      show(real);
      remember(real);
    }).catch(() => {});
    ext.storage.onChanged.addListener((changes, area) => {
      if (area !== 'local' || !changes.look || !alive()) return;
      const next = valid(changes.look.newValue);
      show(next);
      remember(next);
    });
  };
  if (document.documentElement) start();
  else {
    // Not seen in Chrome, which creates <html> before document_start scripts.
    const wait = new MutationObserver(() => {
      if (!document.documentElement) return;
      wait.disconnect();
      start();
    });
    wait.observe(document, { childList: true });
  }
})();
