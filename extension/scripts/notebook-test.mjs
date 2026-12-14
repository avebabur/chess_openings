#!/usr/bin/env node
// Tests the Your notes lookups (src/notebook-core.js): notes found by
// position whatever the move order, what counts as an unsaved change, what
// Save to repertoire sends, and where a game left your repertoire. Needs
// nothing running:
//
//   node extension/scripts/notebook-test.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

const src = join(dirname(fileURLToPath(import.meta.url)), '..');
globalThis.addEventListener = () => {};
for (const file of ['vendor/chess.js', 'src/anchors.js', 'src/core.js', 'src/repertoire-index.js', 'src/notebook-core.js']) {
  vm.runInThisContext(readFileSync(join(src, file), 'utf8'), { filename: file });
}
const { OX, OXChess } = globalThis;
const N = OX.notes;
const R = OX.rep;

let passed = 0;
function test(name, run) {
  try { run(); passed++; } catch (error) { console.log(`FAIL ${name}\n  ${error.message}`); process.exitCode = 1; }
}

// The board's line as the box reads it: each move with the position it is
// played from and what is written on it.
function line(moves, written = {}) {
  const chess = new OXChess();
  return moves.split(' ').map((san, i) => {
    const key = OX.positionKey(chess.fen());
    const move = chess.move(san);
    return { key, san: move.san, uci: move.from + move.to + (move.promotion || ''), fen: chess.fen(),
      comment: '', nags: [], shapes: [], ...(written[i + 1] || {}) };
  });
}
function note(color, moves, extra = {}) {
  const path = line(moves);
  const last = path.at(-1);
  return { color, epd_before: last.key, uci: last.uci, san: last.san, epd_after: OX.positionKey(last.fen),
    comment: '', nags: [], shapes: [], ...extra };
}
// A repertoire index from lines, as repertoire-test.mjs builds GET /repertoire/tree.
function rep(color, lines) {
  return R.buildIndex([tree(color, lines)]);
}
function tree(color, lines) {
  const root = { children: [] };
  const byPath = new Map([['', root]]);
  for (const moves of lines) {
    const chess = new OXChess();
    const path = [];
    for (const san of moves.split(' ')) {
      const before = chess.fen();
      const move = chess.move(san);
      const parent = byPath.get(path.join(' '));
      path.push(san);
      if (!byPath.has(path.join(' '))) {
        const node = { san, uci: move.from + move.to, fen_before: before, fen_after: chess.fen(), label: 'main', children: [] };
        parent.children.push(node);
        byPath.set(path.join(' '), node);
      }
    }
  }
  return { color, root, branches: lines.map((moves, i) => ({ id: i + 1, name: '', moves_san: moves, label: 'main' })) };
}

test('a note is found by position, whatever the move order', () => {
  const index = N.buildNotes([note('black', 'd4 Nf6 c4 e6 Nc3 Bb4', { comment: 'pin' })]);
  const other = line('c4 e6 Nc3 Nf6 d4 Bb4');
  assert.equal(N.noteFor(index, 'black', other.at(-1).key, other.at(-1).uci).comment, 'pin');
  assert.equal(N.noteFor(index, 'white', other.at(-1).key, other.at(-1).uci), null);
  assert.deepEqual(N.notesFrom(index, 'black', other.at(-1).key).map(n => n.san), ['Bb4']);
});

test('notes from a position list good moves before mistakes', () => {
  const index = N.buildNotes([
    note('black', 'e4 c6 d4 d5 e5 e6', { nags: [2] }),
    note('black', 'e4 c6 d4 d5 e5 Bf5', { nags: [1] }),
    note('black', 'e4 c6 d4 d5 e5 c5')]);
  assert.deepEqual(N.notesFrom(index, 'black', line('e4 c6 d4 d5 e5').at(-1).fen && OX.positionKey(line('e4 c6 d4 d5 e5').at(-1).fen)).map(n => n.san), ['Bf5', 'c5', 'e6']);
});

test('a move written on in the study but not saved is a change; an empty one is not', () => {
  const index = N.buildNotes([note('black', 'e4 c6', { comment: 'solid' })]);
  const path = line('e4 c6 d4 d5', { 2: { comment: 'solid' }, 4: { comment: 'new', nags: [1] } });
  assert.deepEqual(N.changes(index, 'black', path), [{ at: 3, saved: false }]);
  const edited = line('e4 c6', { 2: { comment: 'solid, and safe' } });
  assert.deepEqual(N.changes(index, 'black', edited), [{ at: 1, saved: true }]);
  assert.deepEqual(N.changes(index, 'black', line('e4 c6')), []);
});

test('a note saved in the box over what the study says is no change until the study is edited', () => {
  // In a study you edit 7… Qd7's note in the box: the study still has the
  // old comment, and the box said "Changed, Save?" (Save would have put the
  // old text back) beside "Note saved.".
  const index = N.buildNotes([note('black', 'e4 c6', { comment: 'new words' })]);
  const path = line('e4 c6', { 2: { comment: 'old words' } });
  const kept = new Set([N.writtenKey('black', path[1])]);
  assert.deepEqual(N.changes(index, 'black', path, kept), []);
  // Written again in the study: that is a change again.
  assert.equal(N.changes(index, 'black', line('e4 c6', { 2: { comment: 'old words, edited' } }), kept).length, 1);
  // Without the set, as before.
  assert.equal(N.changes(index, 'black', path).length, 1);
  // Save to repertoire then leaves your box note alone.
  assert.deepEqual(N.savePayload('black', path, kept).notes, []);
});

test('the same drawings in another order are no change; a new arrow is', () => {
  const shapes = [{ orig: 'e2', dest: 'e4', brush: 'green' }, { orig: 'd5', brush: 'red' }];
  const index = N.buildNotes([note('white', 'e4', { shapes })]);
  assert.deepEqual(N.changes(index, 'white', line('e4', { 1: { shapes: [...shapes].reverse() } })), []);
  assert.equal(N.changes(index, 'white', line('e4', { 1: { shapes: [...shapes, { orig: 'f7', brush: 'blue' }] } })).length, 1);
  // Lichess's other brushes (paleBlue…) are not kept, so they are no change either.
  assert.deepEqual(N.changes(index, 'white', line('e4', { 1: { shapes: [...shapes, { orig: 'a1', brush: 'paleBlue' }] } })), []);
});

test('Save sends the moves and only what is written, by ply', () => {
  const payload = N.savePayload('black', line('e4 c6 d4 d5', { 2: { comment: ' x ' }, 4: { nags: [2, 1] } }));
  assert.equal(payload.moves_san, 'e4 c6 d4 d5');
  assert.deepEqual(payload.notes, [
    { ply: 2, comment: 'x', nags: [], shapes: [] },
    { ply: 4, comment: '', nags: [2], shapes: [] }]);
});

test('where a game left your repertoire is read from its whole main line', () => {
  const index = rep('black', ['e4 c6 d4 d5 e5 Bf5 Nf3 e6']);
  const mainline = 'e4 c6 d4 d5 e5 Bf5 Nf3 Nd7 Be2 e6'.split(' ');
  assert.deepEqual(N.gameLeft(index, mainline, 'black'),
    { at: 7, played: 'Nd7', yours: 'e6', yoursUci: 'e7e6', mover: 'black', covered: 7 });
  // The opponent leaving it: you prepared for another move.
  const theirs = N.gameLeft(index, 'e4 c6 d4 d5 Nc3 dxe4'.split(' '), 'black');
  assert.equal(theirs.played, 'Nc3');
  assert.equal(theirs.mover, 'white');
  // A game that follows the line to its end, or never reaches it.
  assert.equal(N.gameLeft(index, 'e4 c6 d4 d5 e5 Bf5 Nf3 e6 Be2 c5'.split(' '), 'black').past, true);
  assert.equal(N.gameLeft(index, 'd4 d5 c4'.split(' '), 'black'), null);
});

// Your notes asks this on every draw, with the game's whole main line: it
// replayed all of it (14 ms for a 144-ply game, on every move while
// stepping). It now plays only the moves up to where the game leaves your
// moves.
test('where a game left your repertoire is found without playing the rest of the game', () => {
  const index = rep('black', ['e4 c6 d4 d5 e5 Bf5 Nf3 e6']);
  const moves = [];
  const real = OXChess.prototype.move;
  OXChess.prototype.move = function (...args) { moves.push(args[0]); return real.apply(this, args); };
  try {
    const long = [...'e4 c6 d4 d5 e5 Bf5 Nf3 Nd7 Be2 e6'.split(' '), ...Array(30).fill(['Ng1', 'Ngf6', 'Nf3', 'Ng8']).flat().slice(0, 100)];
    const left = N.gameLeft(index, long, 'black');
    assert.equal(left.played, 'Nd7');
    assert.ok(moves.length <= 8, `${moves.length} moves played`);
  } finally { OXChess.prototype.move = real; }
});

test('symbols read as Lichess writes them', () => {
  assert.equal(N.symbols([4, 14]), '??⩲');
  assert.equal(N.isBad({ nags: [6] }), true);
  assert.equal(N.isBad({ nags: [5] }), false);
});

test('castling as Lichess writes it (king takes rook) finds the note saved as O-O', () => {
  // The app stores e8g8; Lichess's move tree has e8h8 for the same O-O.
  const saved = note('black', 'e4 e5 Nf3 Nc6 Bc4 Bc5 O-O Nf6 d3 O-O', { comment: 'castle early' });
  assert.equal(saved.uci, 'e8g8');
  const index = N.buildNotes([saved]);
  const path = line('e4 e5 Nf3 Nc6 Bc4 Bc5 O-O Nf6 d3 O-O', { 10: { comment: 'castle early' } });
  path[6].uci = 'e1h1';
  path[9].uci = 'e8h8';
  assert.equal(N.standardUci(path[9]), 'e8g8');
  assert.equal(N.standardUci(path[6]), 'e1g1');
  assert.equal(N.standardUci({ uci: 'e1h1', san: 'Qh1' }), 'e1h1', 'a queen going e1-h1 is no castling');
  assert.equal(N.standardUci({ uci: 'e1a1', san: 'O-O-O' }), 'e1c1');
  assert.deepEqual(N.changes(index, 'black', path), [], 'the same note on O-O is no change');
});

test("the opening study's pointer to a note written elsewhere is not a note of yours", () => {
  // opening_studies.py writes this on a move reached again by transposition.
  // Read as your note, it showed "Changed, Save?" and saving it overwrote
  // the real note (its text, symbol and arrows) with the pointer.
  const pointer = 'Same position as in Advance Variation after 6… c5: see the note there.';
  const saved = note('black', 'e4 c6 d4 d5 e5 Bf5 Nf3 e6 Bd3 Bxd3 Qxd3 c5', { comment: 'Hit d4 at once.', nags: [1] });
  const index = N.buildNotes([saved]);
  const path = line('e4 c6 d4 d5 e5 Bf5 Nf3 e6 Bd3 Bxd3 Qxd3 c5', { 12: { comment: pointer } });
  assert.deepEqual(N.clean({ comment: pointer }), { comment: '', nags: [], shapes: [] });
  assert.deepEqual(N.changes(index, 'black', path), []);
  assert.deepEqual(N.savePayload('black', path).notes, []);
  // Your own words next to it are kept.
  assert.equal(N.clean({ comment: `${pointer}\nAlso: watch b2.` }).comment, 'Also: watch b2.');
});

test('a move is numbered from its own ply, also in a set-up position', () => {
  // Lichess's node.ply: 1 = White's first move. A board set up at move 6
  // with Black to move starts at ply 11, so its first move is ply 12.
  assert.equal(N.moveLabel({ ply: 12, san: 'c5' }, 0), '6… c5');
  assert.equal(N.moveLabel({ ply: 1, san: 'e4' }, 0), '1. e4');
  assert.equal(N.moveLabel({ ply: 4, san: 'd4' }, 3), '2… d4');
  // No ply from Lichess: counted from the normal start.
  assert.equal(N.moveLabel({ san: 'Nf3' }, 2), '2. Nf3');
});

// The "In Lichess: <study> · <chapter>" line under Your notes: on every move
// the opening was forgotten and asked for again, so the section was drawn
// without that line and again with it a moment later (it jumped by 48 px on
// every move). The last answer now stays until the new one arrives, and a
// line asked for before is answered at once.
{
  const asked = [];
  const answers = {};
  let redraws = 0;
  const lookup = N.familyLookup(moves => new Promise(resolve => { asked.push(moves); answers[moves] = resolve; }), () => redraws++);
  const settle = () => new Promise(resolve => setTimeout(resolve, 0));
  lookup.want('e4 c6');
  await settle();
  answers['e4 c6']({ name: 'Caro-Kann Defense' });
  await settle();
  test('the opening is named after its first part, the chapter after the second', () => {
    assert.deepEqual(lookup.current, { family: 'Caro-Kann Defense', chapter: 'Main line' });
  });
  lookup.want('e4 c6 d4 d5 e5');
  test('the last opening stays shown while the next one is asked for', () => {
    assert.deepEqual(lookup.current, { family: 'Caro-Kann Defense', chapter: 'Main line' });
  });
  await settle();
  answers['e4 c6 d4 d5 e5']({ name: 'Caro-Kann Defense: Advance Variation, Short Variation' });
  await settle();
  test('the answer for the line on the board replaces it', () => {
    assert.deepEqual(lookup.current, { family: 'Caro-Kann Defense', chapter: 'Advance Variation' });
    assert.equal(redraws, 2);
  });
  lookup.want('e4 c6');
  test('a line asked for before is answered at once, without asking again', () => {
    assert.deepEqual(lookup.current, { family: 'Caro-Kann Defense', chapter: 'Main line' });
    assert.deepEqual(asked, ['e4 c6', 'e4 c6 d4 d5 e5']);
  });
  lookup.want('a3');
  await settle();
  answers.a3(null);
  await settle();
  test('a line with no opening name goes to Other openings', () => {
    assert.deepEqual(lookup.current, { family: 'Other openings', chapter: 'Main line' });
  });
}

// What the service takes: 4000 characters of comment, 64 drawings. A longer
// comment written in a study was refused as a whole (422, "Couldn't save.")
// and the move kept saying "Not saved"; it is now saved cut to that length,
// as the service itself keeps it, and then counts as saved.
test('a note longer than the service keeps is sent cut to its length, and then counts as saved', () => {
  const long = '🙂'.repeat(10) + 'x'.repeat(4995);
  const shapes = [];
  for (const file of 'abcdefgh') for (const rank of '12345678') shapes.push({ orig: `${file}${rank}`, brush: 'green' });
  shapes.push({ orig: 'a1', dest: 'h8', brush: 'red' });
  const path = line('e4 c6', { 2: { comment: long, shapes } });
  const sent = N.savePayload('black', path).notes[0];
  assert.equal([...sent.comment].length, 4000);
  assert.ok(sent.comment.startsWith('🙂'.repeat(10)));
  assert.equal(sent.shapes.length, 64);
  const saved = { color: 'black', epd_before: path[1].key, uci: path[1].uci, san: 'c6', ...sent };
  assert.deepEqual(N.changes(N.buildNotes([saved]), 'black', path), []);
});

test("the notes shown are the colour whose repertoire or notes are at this position, not only the board's side", () => {
  // White board, your White repertoire left at move 3 (3. e5), your Black
  // repertoire plays on: the box offered a White note on 6... c5 and hid the
  // Black note already saved on it.
  const index = R.buildIndex([tree('white', ['e4 c6 d4 d5 Nc3']), tree('black', ['e4 c6 d4 d5 e5 Bf5 Bd3 Bxd3 Qxd3 e6 Nf3 c5'])]);
  const path = line('e4 c6 d4 d5 e5 Bf5 Bd3 Bxd3 Qxd3 e6 Nf3 c5');
  const last = path.at(-1);
  const here = OX.positionKey(last.fen);
  const blackNote = note('black', 'e4 c6 d4 d5 e5 Bf5 Bd3 Bxd3 Qxd3 e6 Nf3 c5', { comment: 'Hit d4 at once.' });
  const notes = N.buildNotes([blackNote]);
  assert.equal(N.notesColor(notes, index, 'white', here, last), 'black');
  // No note anywhere: the colour whose repertoire reaches the position.
  assert.equal(N.notesColor(N.buildNotes([]), index, 'white', here, last), 'black');
  // The board's side when it has notes here, or its repertoire is here, or nothing is.
  const whiteNote = note('white', 'e4 c6 d4 d5 e5 Bf5 Bd3 Bxd3 Qxd3 e6 Nf3 c5', { comment: 'mine' });
  assert.equal(N.notesColor(N.buildNotes([blackNote, whiteNote]), index, 'white', here, last), 'white');
  const early = line('e4 c6 d4 d5').at(-1);
  assert.equal(N.notesColor(notes, index, 'white', OX.positionKey(early.fen), early), 'white');
  const elsewhere = line('d4 Nf6').at(-1);
  assert.equal(N.notesColor(notes, index, 'white', OX.positionKey(elsewhere.fen), elsewhere), 'white');
  assert.equal(N.notesColor(notes, null, 'black', OX.positionKey(elsewhere.fen), null), 'black');
});

// Your own Lichess game opened at /game/<id> (a shared link, Lichess's
// search) is shown from White's side: "This game left your White repertoire
// with 3. e5" about a game you had Black in. Where the game left your
// repertoire is about the colour you played.
test('on a game you played, the game section is about your colour', () => {
  const players = [{ name: 'Stany13b', color: 'white' }, { name: 'avebabur', color: 'black' }];
  assert.equal(N.playedColor('avebabur', players), 'black');
  assert.equal(N.playedColor('AveBabur', players), 'black');
  assert.equal(N.playedColor('someoneelse', players), null);
  assert.equal(N.playedColor('', players), null);
  assert.equal(N.playedColor('avebabur', []), null);
});

// A PGN comment can't hold "}": the opening study shows a note "a {b}" as
// "a {b". That is no change ("Changed, Save?" on your own note).
test('a closing brace the study could not keep is no change', () => {
  assert.equal(N.sameNote({ comment: 'hit {it now' }, { comment: 'hit {it} now' }), true);
  assert.equal(N.clean({ comment: 'a}b' }).comment, 'ab');
});

console.log(`notebook-test: ${passed} passed${process.exitCode ? ', some FAILED' : ''}`);
