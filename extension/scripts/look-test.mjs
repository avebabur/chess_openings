#!/usr/bin/env node
// Your pieces and board (src/look.js, src/look-catalog.js, extension/look/):
// every set and board the catalogue lists is shipped, small, and reachable
// from Lichess's pages, and look.js writes the CSS that matches the choice,
// whatever is stored. Runs in Node, no browser:
//
//   node extension/scripts/look-test.mjs
//
// The real extension on a Lichess-shaped page, and the settings page's
// picker, are checked by real-extension.mjs.
import { existsSync, readFileSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

const extensionDir = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = file => readFileSync(join(extensionDir, file), 'utf8');
let failures = 0;
const check = (ok, text) => { if (!ok) failures += 1; console.log(`${ok ? '  ok  ' : '  FAIL'} ${text}`); };

const catalogue = (() => {
  const sandbox = {};
  vm.runInNewContext(read('src/look-catalog.js'), { globalThis: sandbox });
  return sandbox.OX_LOOK;
})();
const PIECES = ['wK', 'wQ', 'wR', 'wB', 'wN', 'wP', 'bK', 'bQ', 'bR', 'bB', 'bN', 'bP'];

// A WebP's canvas size and whether it has transparency (RIFF/VP8X header).
function webpInfo(path) {
  const bytes = readFileSync(path);
  if (bytes.toString('ascii', 0, 4) !== 'RIFF' || bytes.toString('ascii', 8, 12) !== 'WEBP') return null;
  const chunk = bytes.toString('ascii', 12, 16);
  if (chunk === 'VP8X') {
    return { width: 1 + bytes.readUIntLE(24, 3), height: 1 + bytes.readUIntLE(27, 3), alpha: Boolean(bytes[20] & 0x10) };
  }
  if (chunk === 'VP8 ') return { width: bytes.readUInt16LE(26) & 0x3fff, height: bytes.readUInt16LE(28) & 0x3fff, alpha: false };
  if (chunk === 'VP8L') {
    const bits = bytes.readUInt32LE(21);
    return { width: (bits & 0x3fff) + 1, height: ((bits >> 14) & 0x3fff) + 1, alpha: Boolean((bits >> 28) & 1) };
  }
  return null;
}

console.log('The catalogue and the files');
check(catalogue?.defaults?.pieces === 'scroll' && catalogue?.defaults?.board === 'marble',
  'Scroll on Blue marble is the default');
const sets = catalogue.sets.map(set => set.id);
check(['scroll', 'scallop', 'whisper', 'damask', 'mono', 'court', 'marble', 'crackle', 'cathedral', 'imperial', 'pearl']
  .every(id => sets.includes(id)) && sets.length === 11, `all eleven sets are listed (${sets.join(', ')})`);
check(catalogue.boards.map(board => board.id).join() === 'marble,slate,crackle,imperial,pearl', 'all five boards are listed, Blue marble first');
const badPieces = [];
let biggest = 0;
for (const set of sets) {
  for (const piece of PIECES) {
    const path = join(extensionDir, 'look', 'pieces', set, `${piece}.webp`);
    const info = existsSync(path) && webpInfo(path);
    if (!info || info.width !== 256 || info.height !== 256 || !info.alpha) badPieces.push(`${set}/${piece}`);
    else biggest = Math.max(biggest, statSync(path).size);
  }
}
check(badPieces.length === 0, `every piece is a 256 px WebP with transparency (${badPieces.join(', ') || 'all 132'})`);
check(biggest > 0 && biggest < 40_000, `no piece is over 40 KB (largest ${Math.round(biggest / 1024)} KB)`);
const badBoards = catalogue.boards.filter(board => {
  const path = join(extensionDir, 'look', 'boards', `${board.id}.webp`);
  const info = existsSync(path) && webpInfo(path);
  return !info || info.width !== 1600 || info.height !== 1600 || statSync(path).size > 250_000
    || !/^#[0-9a-f]{6}$/.test(board.light) || !/^#[0-9a-f]{6}$/.test(board.dark);
}).map(board => board.id);
check(badBoards.length === 0, `every board is a 1600 px WebP under 250 KB with its square colours (${badBoards.join(', ') || 'all five'})`);

console.log('\nThe manifest');
const manifest = JSON.parse(read('manifest.json'));
const resources = (manifest.web_accessible_resources || []).find(entry => entry.resources.includes('look/*'));
check(Boolean(resources) && resources.matches.join() === 'https://lichess.org/*',
  'the pictures can be loaded by lichess.org pages (and only by them)');
const group = manifest.content_scripts.find(entry => entry.js.includes('src/look.js'));
check(group?.run_at === 'document_start' && group.js.join() === 'src/look-catalog.js,src/look.js,src/look-menu.js' && !group.world,
  'look.js (and the menu entries, look-menu.js) run at document_start, after the catalogue, in the extension\'s own world');
check(/look-catalog\.js/.test(read('settings.html')), 'the settings page loads the catalogue');

console.log('\nThe CSS look.js writes');
// look.js against a stand-in page and extension: what <style id="ox-look">
// holds after each step, and what it keeps in lichess.org's localStorage.
function page({ mirror = null, stored } = {}) {
  const local = new Map(mirror ? [['ox.look', JSON.stringify(mirror)]] : []);
  const elements = new Map();
  const listeners = [];
  const html = {
    append(node) { node.isConnected = true; elements.set(node.id, node); },
  };
  const document = {
    documentElement: html,
    head: null,
    getElementById: id => (elements.get(id)?.isConnected ? elements.get(id) : null),
    createElement: () => {
      const node = { id: '', textContent: '', isConnected: false };
      node.remove = () => { node.isConnected = false; };
      return node;
    },
  };
  let resolveStored;
  const chrome = {
    runtime: { id: 'test', getURL: path => `chrome-extension://test/${path}` },
    storage: {
      local: { get: () => new Promise(resolve => { resolveStored = () => resolve(stored === undefined ? {} : { look: stored }); }) },
      onChanged: { addListener: listener => listeners.push(listener) },
    },
  };
  const localStorage = {
    getItem: key => (local.has(key) ? local.get(key) : null),
    setItem: (key, value) => local.set(key, String(value)),
  };
  const sandbox = { document, chrome, localStorage, JSON, Object };
  sandbox.globalThis = sandbox;
  vm.runInNewContext(read('src/look-catalog.js'), sandbox);
  vm.runInNewContext(read('src/look.js'), sandbox);
  return {
    css: () => document.getElementById('ox-look')?.textContent ?? '',
    mirror: () => JSON.parse(local.get('ox.look') || 'null'),
    async storageAnswers() { resolveStored(); await new Promise(resolve => setTimeout(resolve, 0)); },
    change: look => listeners.forEach(listener => listener({ look: { newValue: look } }, 'local')),
  };
}
const url = path => `url("chrome-extension://test/look/${path}")`;
{
  const fresh = page();
  const css = fresh.css();
  check(css.includes(`---white-king: ${url('pieces/scroll/wK.webp')};`)
    && css.includes(`---black-pawn: ${url('pieces/scroll/bP.webp')};`)
    && (css.match(/---(white|black)-(king|queen|rook|bishop|knight|pawn):/g) || []).length === 12,
    'a new install shows Scroll at once: all twelve of Lichess\'s piece variables, before storage answers');
  check(/^\.is2d \{/m.test(css) && !/\.is3d|:root/.test(css), 'only 2D boards are changed (Lichess\'s 3D sets keep their own)');
  check(!/---(white|black)-[a-z]+: [^;]*!important/.test(css),
    "the piece pictures are not !important, so a set Lichess previews in its menu (set on the element itself) still shows");
  const marble = catalogue.boards[0];
  check(css.includes(`.is2d cg-board::before { background-image: ${url('boards/marble.webp')} !important; }`)
    && css.includes(`---cg-ccw: ${marble.light} !important; ---cg-ccb: ${marble.dark} !important;`),
    'Blue marble is the board, and the coordinates take its square colours');
  await fresh.storageAnswers();
  check(fresh.mirror()?.pieces === 'scroll' && fresh.mirror()?.board === 'marble', 'the choice is kept in localStorage for the next page');
}
{
  const kept = page({ mirror: { pieces: 'lichess', board: 'lichess' }, stored: { pieces: 'crackle', board: 'slate' } });
  check(kept.css() === '', 'Lichess default for both: no style at all on the first frame');
  await kept.storageAnswers();
  check(kept.css().includes(url('pieces/crackle/wK.webp')) && kept.css().includes(url('boards/slate.webp')),
    'what storage holds wins once it answers (changed on the settings page meanwhile)');
  check(kept.mirror()?.pieces === 'crackle', 'and is kept for the next page');
  kept.change({ pieces: 'lichess', board: 'pearl' });
  check(!/---white-king/.test(kept.css()) && kept.css().includes(url('boards/pearl.webp')),
    'a change on the settings page reaches an open tab: Lichess\'s pieces on Pearl');
  kept.change({ pieces: 'lichess', board: 'lichess' });
  check(kept.css() === '', 'Lichess default for both again: the style is gone');
  kept.change({ pieces: 'x") } body { display: none } {', board: 42 });
  check(kept.css().includes(url('pieces/scroll/wK.webp')) && !kept.css().includes('display: none'),
    'anything stored that is not a known set or board means the default (it never reaches the CSS)');
}

console.log(failures ? `\n${failures} problem(s) found.` : '\nYour pieces and board are all there.');
process.exit(failures ? 1 : 0);
