// Your notes, looked up by POSITION: what you wrote about a move belongs to
// the move from a position, so any move order that reaches the position finds
// it (backend/notebook.py stores them that way). This file is the lookup and
// the questions the Your notes box asks of it; it touches no page, so
// scripts/notebook-test.mjs runs it in Node.
(() => {
  const OX = (globalThis.OX = globalThis.OX || {});
  const MOVE_NAGS = new Set([1, 2, 3, 4, 5, 6]);
  const BAD_NAGS = new Set([2, 4, 6]);
  const BRUSHES = new Set(['green', 'red', 'blue', 'yellow']);
  const MAX_COMMENT = 4000;
  const MAX_SHAPES = 64;
  const SYMBOLS = {
    1: '!', 2: '?', 3: '!!', 4: '??', 5: '!?', 6: '?!', 7: '□', 10: '=', 13: '∞', 14: '⩲', 15: '⩱',
    16: '±', 17: '∓', 18: '+−', 19: '−+', 22: '⨀', 32: '⟳', 36: '→', 40: '↑', 132: '⇆', 138: '⊕',
    140: '∆', 146: 'N',
  };
  // The symbols the box's editor offers, in Lichess's order, and their names
  // (Lichess's own: what a screen reader says for each button).
  const EDIT_NAGS = [1, 2, 3, 4, 5, 6];
  const NAG_NAMES = { 1: 'Good move', 2: 'Mistake', 3: 'Brilliant move', 4: 'Blunder', 5: 'Interesting move', 6: 'Dubious move' };

  // notes: [{ color, epd_before, uci, san, epd_after, comment, nags, shapes }]
  function buildNotes(notes) {
    const byMove = new Map();
    const from = new Map();
    for (const note of notes || []) {
      byMove.set(`${note.color}|${note.epd_before}|${note.uci}`, note);
      const key = `${note.color}|${note.epd_before}`;
      if (!from.has(key)) from.set(key, []);
      from.get(key).push(note);
    }
    return { byMove, from, count: (notes || []).length };
  }

  // Lichess writes castling as the king taking its rook (e1h1); the app
  // stores the standard move (e1g1). Only an O-O / O-O-O is rewritten.
  const CASTLING = { e1h1: 'e1g1', e1a1: 'e1c1', e8h8: 'e8g8', e8a8: 'e8c8' };
  const standardUci = ({ uci, san }) => (/^O-O/.test(san || '') && CASTLING[uci]) || uci;

  const noteFor = (index, color, epdBefore, uci) => index.byMove.get(`${color}|${epdBefore}|${uci}`) || null;
  // Every move from this position you wrote about, good ones first.
  const notesFrom = (index, color, epd) => [...(index.from.get(`${color}|${epd}`) || [])]
    .sort((a, b) => Number(isBad(a)) - Number(isBad(b)) || a.san.localeCompare(b.san));

  const isBad = note => (note?.nags || []).some(nag => BAD_NAGS.has(nag));

  // What an opening study writes on a move it reaches again by transposition
  // (backend opening_studies.py): a pointer to the note, not a note. Taken
  // for one, it showed "Changed, Save?" and saving overwrote the real note.
  const POINTER = /^Same position as in .+: see the note there\.$/;
  // "}" can't be in a PGN comment: the study shows "a {b}" as "a {b" (backend
  // clean_note drops it too).
  const withoutPointer = text => String(text || '').replaceAll('}', '').split('\n').filter(line => !POINTER.test(line.trim())).join('\n');

  // A note as the app stores it (backend notebook.clean_note), so what the
  // board has and what was saved can be compared.
  function clean({ comment = '', nags = [], shapes = [] } = {}) {
    const ids = [];
    for (const nag of nags || []) if (Number.isInteger(nag) && nag > 0 && nag < 256 && !ids.includes(nag)) ids.push(nag);
    const quality = ids.filter(nag => MOVE_NAGS.has(nag)).slice(0, 1);
    const kept = [];
    for (const shape of shapes || []) {
      if (!shape || !BRUSHES.has(shape.brush) || typeof shape.orig !== 'string') continue;
      const item = shape.dest && shape.dest !== shape.orig
        ? { orig: shape.orig, dest: shape.dest, brush: shape.brush } : { orig: shape.orig, brush: shape.brush };
      if (!kept.some(other => same(other, item))) kept.push(item);
    }
    // As much as the service keeps (backend notebook.py MAX_COMMENT, in
    // characters, MAX_SHAPES): more was refused as a whole.
    return {
      comment: [...withoutPointer(comment).trim()].slice(0, MAX_COMMENT).join(''),
      nags: [...quality, ...ids.filter(nag => !MOVE_NAGS.has(nag))].slice(0, 6),
      shapes: kept.slice(0, MAX_SHAPES),
    };
  }
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  // A move and what the study has written on it, as one string.
  const writtenKey = (color, move) => {
    const note = clean(move);
    return JSON.stringify([color, move.key, standardUci(move), note.comment, [...note.nags].sort(), note.shapes.map(shapeKey).sort()]);
  };
  const empty = note => !note.comment && !note.nags.length && !note.shapes.length;
  const shapeKey = s => `${s.brush}:${s.orig}:${s.dest || ''}`;
  // Same text, symbols and drawings (the order of the drawings doesn't matter).
  function sameNote(a, b) {
    const x = clean(a);
    const y = clean(b);
    return x.comment === y.comment && same([...x.nags].sort(), [...y.nags].sort())
      && same(x.shapes.map(shapeKey).sort(), y.shapes.map(shapeKey).sort());
  }

  // The moves on the board's line whose note there (in the study) is not the
  // one saved: "Changed, Save?". A move with nothing written on the board is
  // never a change (the chapter may simply not have the note).
  //   path: [{ key (position before), uci, comment, nags, shapes }]
  //   kept: writtenKey()s of what the study had on a move when you saved
  //   another note on it in the box: not a change until the study's changes.
  function changes(index, color, path, kept = null) {
    const found = [];
    path.forEach((move, i) => {
      const here = clean(move);
      if (empty(here)) return;
      if (kept?.has(writtenKey(color, move))) return;
      const saved = noteFor(index, color, move.key, standardUci(move));
      if (!saved || !sameNote(here, saved)) found.push({ at: i, saved: !!saved });
    });
    return found;
  }

  // What Save to repertoire sends for a line: the moves and, by ply, what is
  // written on them (only moves with something on them).
  // A move in `kept` (see changes) keeps the note you saved in the box.
  function savePayload(color, path, kept = null) {
    const notes = [];
    path.forEach((move, i) => {
      const note = clean(move);
      if (!empty(note) && !kept?.has(writtenKey(color, move))) notes.push({ ply: i + 1, ...note });
    });
    return { color, moves_san: path.map(move => move.san).join(' '), notes };
  }

  // Where the game on the page left your repertoire, from its whole main
  // line (so it is known when the page opens, before you step through):
  //   null, or { at, played, yours, mover, covered } (`at` = ply index,
  //   `covered` = the moves before it that were in your repertoire).
  // Only the moves up to where the game leaves your moves are played (the
  // box asks on every draw; the whole of a 144-ply game took 14 ms).
  function gameLeft(rep, mainline, color) {
    if (!rep || !Array.isArray(mainline) || mainline.some(san => !san)) return null;
    const chess = new globalThis.OXChess(OX.rep.START);
    for (let at = 0; at < mainline.length; at++) {
      const entry = rep.positions.get(OX.positionKey(chess.fen()));
      const book = entry ? OX.rep.sorted(entry.moves[color]) : [];
      if (!book.length) {
        return at > 0 && entry?.reached[color] ? { at, past: true, covered: at } : null;
      }
      let san;
      // The move as chess.js writes it, as the repertoire has it.
      try { san = chess.move(mainline[at]).san; } catch { return null; }
      if (!book.some(move => move.san === san)) {
        // A first move other than the ones you prepare for is another
        // opening, not a game that left yours.
        if (at === 0) return null;
        return { at, played: san, yours: book[0].san, yoursUci: book[0].uci,
          mover: at % 2 === 0 ? 'white' : 'black', covered: at };
      }
    }
    return null;
  }

  // "6… c5": a move numbered from its own ply (Lichess's node.ply, 1 = White's
  // first move), so a board set up in the middle of a game counts right;
  // without one, from the normal start (`index` = the move's place on the line).
  const moveLabel = (move, index) => OX.rep.numberFrom(
    (Number.isInteger(move.ply) && move.ply > 0 ? move.ply : index + 1) - 1, [move.san]);

  // The opening study and chapter a line belongs to (backend
  // opening_studies.py names them so): "Caro-Kann Defense: Advance Variation,
  // Short Variation" is the study "Caro-Kann Defense", chapter "Advance
  // Variation".
  function familyName(found) {
    if (!found?.name) return { family: 'Other openings', chapter: 'Main line' };
    const [family, rest = ''] = found.name.split(/:(.*)/s);
    return { family: family.trim(), chapter: rest.split(',')[0].trim() || 'Main line' };
  }
  // Asks `classify(moves)` once per line. `current` keeps the last answer
  // until the one for the board's line arrives (cleared on every move, the
  // box drew itself twice per move); `changed()` runs when it is replaced.
  function familyLookup(classify, changed) {
    const known = new Map();
    let current = null;
    let wanted = null;
    return {
      get current() { return current; },
      want(moves) {
        if (wanted === moves) return;
        wanted = moves;
        if (known.has(moves)) { current = known.get(moves); return; }
        Promise.resolve().then(() => classify(moves)).then(found => {
          const family = familyName(found);
          if (known.size > 500) known.clear();
          known.set(moves, family);
          if (wanted === moves) { current = family; changed(); }
        }, () => { if (wanted === moves) { current = null; changed(); } });
      },
    };
  }

  // Whose notes the box shows: the board's side, unless only the other colour
  // has notes here (on the move just played, or from this position), or only
  // its repertoire reaches this position (a White board after your White
  // repertoire was left: the Black notes and lines still apply). The
  // repertoire box above shows both colours the same way.
  //   move: { key (position before), uci, san } or null
  function notesColor(index, rep, board, epd, move) {
    const other = board === 'white' ? 'black' : 'white';
    const written = color => !!((move?.key && noteFor(index, color, move.key, standardUci(move)))
      || index.from.get(`${color}|${epd}`)?.length);
    if (written(board)) return board;
    if (written(other)) return other;
    const entry = rep?.positions.get(epd);
    const reaches = color => !!(entry && (entry.reached[color] || entry.moves[color]?.size));
    return !reaches(board) && reaches(other) ? other : board;
  }

  // The colour you had in a game: `me` is the name you are signed in with,
  // `players` the game's [{ name, color }]. null when you didn't play it.
  function playedColor(me, players) {
    const name = String(me || '').toLowerCase();
    if (!name) return null;
    return (players || []).find(player => String(player.name || '').toLowerCase() === name)?.color || null;
  }

  const symbols = nags => (nags || []).map(nag => SYMBOLS[nag] || '').join('');

  OX.notes = { writtenKey, buildNotes, noteFor, notesColor, playedColor, notesFrom, isBad, clean, sameNote, changes, savePayload, gameLeft, symbols, moveLabel, standardUci, familyLookup,
    SYMBOLS, EDIT_NAGS, NAG_NAMES, BAD_NAGS, MAX_COMMENT };
})();
