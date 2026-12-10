// Your sets and boards in Lichess's own menu (your name, top right → Board and
// Piece set), first in its lists and chosen there like Lichess's own:
//
//  * One of yours: shown at once in this tab and every other (src/look.js),
//    and kept in chrome.storage, the same choice as on the settings page.
//    Lichess binds a click handler to each of its own buttons (lila
//    ui/dasher/src/piece.ts and board.ts), so ours never reach Lichess's
//    handlers and never change your Lichess preferences.
//  * One of Lichess's: Lichess does what it always does (and saves it to your
//    account), and your set or board gives way, so Lichess's shows.
//
// Only in the 2D menus: your pictures are for 2D boards. Lichess redraws its
// lists (Show more, 2D/3D, opening the menu again); a watcher on the menu
// puts ours back first each time. Nothing runs while the menu is closed.
(() => {
  const L = globalThis.OX_LOOK;
  const pick = globalThis.OX_LOOK_PICK;
  if (!L || !pick) return;
  const ext = chrome;
  const LICHESS = 'lichess';
  const ROLES = ['R', 'N', 'B', 'Q', 'K', 'P']; // the order of Lichess's own rows

  const url = path => `url("${ext.runtime.getURL(path)}")`;

  // A row of the Piece set list, as Lichess draws its own.
  function pieceRow(set) {
    const row = document.createElement('button');
    row.type = 'button';
    row.className = 'no-square ox-look';
    row.title = set.name;
    row.dataset.oxLook = set.id;
    for (const role of ROLES) {
      const piece = document.createElement('piece');
      piece.setAttribute('aria-hidden', 'true');
      piece.style.setProperty('--piece-image-default', url(`look/pieces/${set.id}/w${role}.webp`));
      piece.style.setProperty('--piece-image-light', url(`look/pieces/${set.id}/b${role}.webp`));
      row.append(piece);
    }
    return row;
  }

  // A button of the Board list: a corner of the board, as Lichess shows its own.
  function boardButton(board) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'ox-look';
    button.title = board.name;
    button.dataset.oxLook = board.id;
    const preview = document.createElement('span');
    preview.className = 'preview';
    const corner = document.createElement('span');
    corner.style.backgroundImage = url(`look/boards/${board.id}.webp`);
    preview.append(corner);
    button.append(preview);
    return button;
  }

  const MENUS = [
    { kind: 'pieces', list: '#dasher_app .sub.piece.d2 > .list', items: L.sets, make: pieceRow },
    { kind: 'board', list: '#dasher_app .sub.board.d2 > .list', items: L.boards, make: boardButton },
  ];

  // Ours first in each open list (made once per list Lichess draws), the
  // chosen one marked as Lichess marks its own. Writes only what changed, so
  // its own writes don't wake the watcher again.
  function sync() {
    if (!pick.alive()) return stop();
    const look = pick.current();
    if (!look) return;
    for (const { kind, list: selector, items, make } of MENUS) {
      const list = document.querySelector(selector);
      if (!list) continue;
      let ours = [...list.querySelectorAll(':scope > .ox-look')];
      if (ours.length !== items.length) {
        ours.forEach(node => node.remove());
        ours = items.map(make);
      }
      let end = list.querySelector(':scope > .ox-look-end');
      if (!end) {
        end = document.createElement('span');
        end.className = 'ox-look-end';
      }
      const inPlace = [...ours, end].every((node, i) => list.children[i] === node);
      if (!inPlace) list.prepend(...ours, end);
      for (const node of ours) {
        const chosen = node.dataset.oxLook === look[kind];
        if (node.classList.contains('active') !== chosen) node.classList.toggle('active', chosen);
      }
      const picked = look[kind] !== LICHESS;
      if (list.classList.contains('ox-picked') !== picked) list.classList.toggle('ox-picked', picked);
    }
  }

  function choose(event) {
    if (!pick.alive()) return stop();
    const button = event.target?.closest?.('button');
    const list = button?.parentElement;
    if (!list) return;
    for (const { kind, list: selector } of MENUS) {
      if (!list.matches(selector)) continue;
      pick.choose({ [kind]: button.classList.contains('ox-look') ? button.dataset.oxLook : LICHESS });
      sync();
    }
  }

  let watcher = null;
  function stop() {
    watcher?.disconnect();
    document.removeEventListener('click', choose);
  }

  function start() {
    // The menu sits in the top bar of every Lichess page, empty until opened.
    const menu = document.querySelector('.dasher');
    if (!menu) return;
    watcher = new MutationObserver(sync);
    watcher.observe(menu, { childList: true, subtree: true });
    document.addEventListener('click', choose);
    pick.onChange(sync);
    sync();
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start, { once: true });
  else start();
})();
