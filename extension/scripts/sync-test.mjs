#!/usr/bin/env node
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

const source = readFileSync(join(dirname(fileURLToPath(import.meta.url)), '../src/features/game.js'), 'utf8');

async function syncWith(replies) {
  const requests = [];
  const calls = new Map();
  const OX = {
    defineFeature() {},
    bridge: {
      async api(method, path) {
        const key = `${method} ${path}`;
        requests.push(key);
        const choices = replies[key];
        const index = calls.get(key) || 0;
        calls.set(key, index + 1);
        const reply = choices?.sequence ? choices.sequence[Math.min(index, choices.sequence.length - 1)] : choices;
        if (reply instanceof Error) throw reply;
        return reply;
      },
    },
  };
  const context = vm.createContext({ OX, globalThis: { OX }, setTimeout: callback => queueMicrotask(callback), clearTimeout, Date, URLSearchParams });
  vm.runInContext(source, context, { filename: 'game.js' });
  return { result: await OX.syncGames(), text: OX.syncedText, requests };
}

const accounts = [
  { id: 1, username: 'whitePlayer' },
  { id: 2, username: 'blackPlayer' },
];

const partial = await syncWith({
  'GET /accounts': accounts,
  'POST /accounts/1/sync': { status: 'completed', imported: 3 },
  'POST /accounts/2/sync': { status: 'failed', error: 'rate limited' },
});
assert.equal(partial.result.count, 3);
assert.deepEqual([...partial.result.failures], ['blackPlayer: rate limited']);
assert.match(partial.text(partial.result), /3 new games synced/);
assert.match(partial.text(partial.result), /blackPlayer.*rate limited/);

const rejected = await syncWith({
  'GET /accounts': accounts,
  'POST /accounts/1/sync': { status: 'completed', imported: 2 },
  'POST /accounts/2/sync': new Error('service unavailable'),
});
assert.equal(rejected.result.count, 2);
assert.deepEqual([...rejected.result.failures], ['blackPlayer: service unavailable']);

const allDone = await syncWith({
  'GET /accounts': accounts,
  'POST /accounts/1/sync': { status: 'completed', imported: 0 },
  'POST /accounts/2/sync': { status: 'completed', imported: 0 },
});
assert.equal(allDone.text(allDone.result), 'Up to date: no new games');

const warned = await syncWith({
  'GET /accounts': accounts,
  'POST /accounts/1/sync': { status: 'warning', imported: 1, warnings: ['one game was skipped'] },
  'POST /accounts/2/sync': { status: 'completed', imported: 0 },
});
assert.match(warned.text(warned.result), /1 new game synced.*whitePlayer: one game was skipped/);

const allFailed = await syncWith({
  'GET /accounts': accounts,
  'POST /accounts/1/sync': { status: 'failed', imported: 0, error: 'timeout' },
  'POST /accounts/2/sync': { status: 'cancelled', imported: 0 },
});
assert.match(allFailed.text(allFailed.result), /^No new games synced\. 2 accounts failed:/);

const pollFailed = await syncWith({
  'GET /accounts': accounts,
  'POST /accounts/1/sync': { id: 'job1', status: 'queued', imported: 0 },
  'POST /accounts/2/sync': { status: 'completed', imported: 1 },
  'GET /sync-jobs/job1': new Error('poll failed'),
});
assert.equal(pollFailed.result.count, 1);
assert.deepEqual([...pollFailed.result.failures], ['whitePlayer: poll failed']);
assert.equal(pollFailed.requests.filter(request => request === 'GET /sync-jobs/job1').length, 3);

const transientPoll = await syncWith({
  'GET /accounts': accounts,
  'POST /accounts/1/sync': { id: 'job1', status: 'queued', imported: 0 },
  'POST /accounts/2/sync': { status: 'completed', imported: 1 },
  'GET /sync-jobs/job1': { sequence: [new Error('temporary network error'), { id: 'job1', status: 'completed', imported: 2 }] },
});
assert.equal(transientPoll.result.count, 3, 'a transient poll error must not lose a completed sync');
assert.deepEqual([...transientPoll.result.failures], []);
assert.equal(transientPoll.requests.filter(request => request === 'GET /sync-jobs/job1').length, 2);

// Your notes go into a game sent to a study (game.js useNotes). On a game's own
// page Lichess writes the game's clocks into the form as { [%clk …] }: those
// were taken for analysis of your own and the notes were left out, so Lichess
// made the chapter from the game's id without them.
async function studyForm(pathname, fields, storage = new Map(), kind = 'analyse', page = {}) {
  const listeners = [];
  const document = {
    body: { dataset: { user: page.user ?? '' } },
    documentElement: { getAttribute: () => null, setAttribute() {}, removeAttribute() {} },
    addEventListener: (type, fn) => { if (type === 'formdata') listeners.push(fn); },
    removeEventListener() {},
    dispatchEvent() {},
  };
  const OX = {
    defineFeature() {},
    pageKind: () => kind,
    gameInProgressHere: () => false,
    lichessGameId: () => 'W5blBq6p',
    bridge: { async api(method, path, body) {
      if (path === '/notebook/annotate-pgn') page.askedColor = body.color;
      if (path.startsWith('/games/')) return page.game ?? null;
      return path === '/notebook/annotate-pgn' ? { changed: true, pgn: page.annotated ?? '[Event "x"]\n\n1. e4 { note } *' } : null;
    } },
    lichess: { showSide: () => true },
  };
  const context = vm.createContext({
    OX, document, location: { pathname }, setTimeout, clearTimeout, Date, URLSearchParams,
    sessionStorage: { getItem: key => storage.get(key) ?? null, setItem: (key, value) => storage.set(key, String(value)) },
    fetch: async () => ({ ok: true, text: async () => page.pgn ?? '1. e4 *' }),
  });
  context.globalThis = context;
  vm.runInContext(source, context, { filename: 'game.js' });
  await new Promise(resolve => setTimeout(resolve, 0));
  const data = new Map(Object.entries(fields));
  const formData = { get: key => data.get(key) ?? null, set: (key, value) => data.set(key, value), delete: key => data.delete(key) };
  const action = pathname === '/study/as' ? '"/study"' : '"/study/as"';
  const target = { matches: selector => selector.includes(action) };
  for (const listener of listeners) listener({ target, formData });
  return Object.fromEntries(data);
}
const sent = await studyForm('/game/W5blBq6p/black', {
  gameId: 'W5blBq6p', pgn: '1. e4 { [%clk 0:10:00] } 1... c6 { [%clk 0:10:00] } *',
});
assert.equal(sent.gameId, undefined, 'the game id must go, or Lichess makes the chapter without your notes');
assert.match(sent.pgn, /note/);

// Lichess's study picker (/study/as) puts the game's id back; it is dropped
// there only for the game whose notes this tab just sent. Another game sent
// to a study in the next half hour, with no notes of yours, kept losing its
// id: Lichess then made its chapter from the bare moves, without the game.
const tab = new Map();
await studyForm('/W5blBq6p/black', { gameId: 'W5blBq6p', pgn: '1. e4 c6 *' }, tab);
const samePicked = await studyForm('/study/as', { gameId: 'W5blBq6p', pgn: '[Site "https://lichess.org/W5blBq6p"]\n\n1. e4 { note } *' }, tab, 'other');
assert.equal(samePicked.gameId, undefined, 'the picker must drop the id of the game sent with your notes');
const otherPicked = await studyForm('/study/as', { gameId: 'Xy12Ab34', pgn: '1. d4 d5 *' }, tab, 'other');
assert.equal(otherPicked.gameId, 'Xy12Ab34', 'another game sent to a study must keep its id');

// Whose notes go in: the side you played, not the side the page was opened
// from. Your own game opened at /game/<id> (a shared link, Lichess's search)
// is shown from White's side, and the notes of your White repertoire were
// asked for a game you had Black in: none of your notes went into the study.
const asBlack = { user: 'avebabur', pgn: '[White "Stany13b"]\n[Black "AveBabur"]\n\n1. e4 c6 *' };
await studyForm('/game/W5blBq6p', { gameId: 'W5blBq6p', pgn: '1. e4 c6 *' }, new Map(), 'analyse', asBlack);
assert.equal(asBlack.askedColor, 'black', 'your Black game opened from White\'s side must get your Black notes');
const someoneElse = { user: 'avebabur', pgn: '[White "a"]\n[Black "b"]\n\n1. e4 c6 *' };
await studyForm('/game/W5blBq6p/black', { gameId: 'W5blBq6p', pgn: '1. e4 c6 *' }, new Map(), 'analyse', someoneElse);
assert.equal(someoneElse.askedColor, 'black', 'someone else\'s game keeps the side it was opened from');

// The chapter opens from that side too: Lichess copies the board's
// orientation into the form, and your Black game opened at /game/<id> made a
// chapter seen from White, where the Your notes box then spoke of your White
// repertoire.
const flipped = await studyForm('/game/W5blBq6p', { gameId: 'W5blBq6p', orientation: 'white', pgn: '1. e4 c6 *' },
  new Map(), 'analyse', { user: 'avebabur', pgn: '[White "Stany13b"]\n[Black "avebabur"]\n\n1. e4 c6 *' });
assert.equal(flipped.orientation, 'black', 'a game you had Black in must make a chapter seen from Black');

// A chess.com game opened from My games is on the analysis board, which
// sends its own moves: those you played on past the game's end (or instead
// of its last moves) went, as the game with your notes took their place.
// Your notes go in only while the board's main line is the game's.
const opened = () => new Map([['ox.game:/analysis/pgn/e4_c6', JSON.stringify({ id: 7, studyTags: {} })]]);
const chesscom = { game: { pgn: '1. e4 c6 *', user_color: 'black' }, annotated: '[Event "x"]\n\n1. e4 { note } 1... c6 ( 1... e5 { mine } ) *' };
const asPlayed = await studyForm('/analysis/pgn/e4_c6', { pgn: '[Event "?"]\n\n1. e4 { [%clk 0:10:00] } 1... c6 *' }, opened(), 'analyse', chesscom);
assert.match(asPlayed.pgn, /note/, 'the game as played gets your notes');
const playedOn = await studyForm('/analysis/pgn/e4_c6', { pgn: '[Event "?"]\n\n1. e4 c6 2. d4 d5 *' }, opened(), 'analyse', chesscom);
assert.match(playedOn.pgn, /2\. d4 d5/, 'moves you played on past the game must stay in the chapter');
const cutShort = await studyForm('/analysis/pgn/e4_c6', { pgn: '[Event "?"]\n\n1. e4 *' }, opened(), 'analyse', chesscom);
assert.doesNotMatch(cutShort.pgn, /note/, 'a board whose moves are not the game\'s keeps its own moves');

console.log('Sync result checks passed.');
