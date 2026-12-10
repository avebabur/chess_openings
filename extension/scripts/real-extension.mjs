#!/usr/bin/env node
// Runs the REAL extension (service worker, manifest, settings page and all) in
// a separate headless Chrome with a fresh profile, for what check.mjs and your
// own Chrome can't show: Lichess's narrower layouts, and the settings page.
//
//   node extension/scripts/real-extension.mjs
//
// It only reads. It is signed out of Lichess, so the opening explorer (and My
// games) can't be tested here, and Cloudflare blocks headless Chrome on game
// pages and /analysis/<fen>.
//
// The temporary extension talks only to the fixture server below, never to the
// user's app. Screenshots go to
// extension/check-output/real-*.png.
// See extension/TESTING.md.
import { createRequire } from 'node:module';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

const here = dirname(fileURLToPath(import.meta.url));
const extensionDir = join(here, '..');
const { chromium } = createRequire(import.meta.url)('playwright');
const ID = 'jedkgjcnhhhbioonbcfiabgmeicodnfn'; // fixed by the manifest's key
const outDir = join(extensionDir, 'check-output');
mkdirSync(outDir, { recursive: true });
const checkNarrow = process.env.OX_CHECK_NARROW === '1';
const version = JSON.parse(readFileSync(join(extensionDir, 'manifest.json'), 'utf8')).version;

// A Lichess board as lila styles it (pieces from ---white-king… on :root,
// the board theme in cg-board::before, coordinate colours on coords), on a
// game page so the boxes stay away. lichess-*.svg/jpg stand for Lichess's
// own pictures; they need not load.
const lookPage = `<!doctype html><html><head><style>
:root { ---white-king: url(/ox-look/lichess-wK.svg); ---black-pawn: url(/ox-look/lichess-bP.svg); }
.is2d .king.white, .is3d .king.white { background-image: var(---white-king); }
.is2d .pawn.black { background-image: var(---black-pawn); }
cg-board { display: block; position: relative; width: 320px; height: 320px; }
cg-board::before { content: ""; position: absolute; inset: 0; background-size: cover; }
body[data-board=blue2] .is2d cg-board::before { background-image: url(/ox-look/lichess-board.jpg); }
piece { position: absolute; width: 40px; height: 40px; background-size: cover; }
body[data-board=blue2] coords { ---cg-ccw: #97b2c7; ---cg-ccb: #546f82; ---cg-cs: none; }
coords .coord-light { color: var(---cg-ccb, #fff); }
coords .coord-dark { color: var(---cg-ccw, #fff); }
#dasher_app .piece .no-square piece { display: block; width: 30px; height: 30px; background: var(--piece-image-default) 0 0 / contain no-repeat; }
#dasher_app .piece .no-square.active { background: rgb(1, 2, 3); }
#dasher_app .board .list button.active { background-color: rgb(4, 5, 6); }
#dasher_app .board .preview { display: block; width: 64px; height: 32px; }
#dasher_app .board .preview > span { display: block; width: 100%; height: 100%; }
</style></head><body data-board="blue2"><main class="round">
<div class="main-board is2d"><div class="cg-wrap"><cg-container><cg-board><piece class="white king"></piece><piece class="black pawn"></piece></cg-board>
<coords class="ranks"><coord class="coord-dark">1</coord><coord class="coord-light">2</coord></coords></cg-container></div></div>
<div class="is3d"><piece class="white king" id="three-d"></piece></div>
</main>
<div class="dasher"><button id="user_tag" type="button">me</button><div id="dasher_app" class="dropdown"></div></div>
<script>
  // Lichess's Board and Piece set menus as lila's dasher draws them
  // (ui/dasher/src/piece.ts, board.ts): each of Lichess's buttons has its own
  // click handler, which marks it chosen and saves it to your Lichess account.
  window.__lichessSaved = [];
  window.__oxMenu = (kind, dim = 'd2') => {
    const names = kind === 'piece' ? ['cburnett', 'merida', 'alpha'] : ['brown', 'blue3', 'green'];
    const current = kind === 'piece' ? 'merida' : 'blue3';
    const sub = document.createElement('div');
    sub.className = 'sub ' + kind + ' ' + dim;
    const list = document.createElement('div');
    list.className = 'list';
    for (const name of names) {
      const button = document.createElement('button');
      button.type = 'button';
      button.title = name;
      if (kind === 'piece') {
        button.className = 'no-square';
        button.innerHTML = '<piece aria-hidden="true" style="--piece-image-default:url(/ox-look/' + name + '-wR.svg)"></piece>';
      } else button.innerHTML = '<span class="preview"><span class="' + name + '"></span></span>';
      button.classList.toggle('active', name === current);
      button.addEventListener('click', () => {
        list.querySelectorAll(':scope > button:not(.ox-look)').forEach(other => other.classList.toggle('active', other === button));
        window.__lichessSaved.push(name);
      });
      list.append(button);
    }
    sub.append(list);
    document.getElementById('dasher_app').replaceChildren(sub);
  };
</script>
<div id="piecePreview"><div class="is2d" style="---white-king: url(/ox-look/lichess-preview-wK.svg)"><cg-board><piece class="white king" id="preview-king"></piece></cg-board></div></div>
</body></html>`;
const catalogue = (() => {
  const sandbox = {};
  vm.runInNewContext(readFileSync(join(extensionDir, 'src', 'look-catalog.js'), 'utf8'), { globalThis: sandbox });
  return sandbox.OX_LOOK;
})();
const rgb = hex => `rgb(${[1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16)).join(', ')})`;

let failures = 0;
const record = (ok, text) => { if (!ok) failures += 1; console.log(`${ok ? '  ok  ' : '  FAIL'} ${text}`); };

const healthReports = [];
let profileReads = 0;
let removed = 0;
let imported = 0;
let syncStatus = 'running';
let cancelRequests = 0;
const service = createServer(async (req, res) => {
  const { pathname, searchParams } = new URL(req.url, 'http://localhost');
  const reply = (value, status = 200) => {
    res.writeHead(status, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(value));
  };
  switch (`${req.method} ${pathname}`) {
    case 'GET /api/profile':
      return reply({ has_lichess_token: false, accounts: [
        { id: 1, platform: 'lichess', username: 'FixtureSync', games: imported,
          sync_job: { id: 'sync-1', status: syncStatus, seen: ++profileReads, imported, cancel_requested: cancelRequests > 0 } },
        ...(removed ? [] : [{ id: 2, platform: 'chesscom', username: 'FixtureIdle', games: 0 }]),
      ] });
    case 'DELETE /api/accounts/2':
      removed += 1;
      return reply({ success: true });
    case 'DELETE /api/sync-jobs/sync-1':
      cancelRequests += 1;
      return reply({ id: 'sync-1', status: syncStatus, cancel_requested: true }, 202);
    case 'GET /api/repertoire/tree':
      return reply({ color: searchParams.get('color'), root: { children: [] }, branches: [] });
    case 'POST /api/extension/health': {
      let body = '';
      for await (const chunk of req) body += chunk;
      healthReports.push(JSON.parse(body));
      return reply({ ok: true });
    }
    case 'GET /api/extension/build':
      return reply({ build: 1 });
    case 'GET /api/lichess-engine':
      return reply({ state: 'off' });
    case 'GET /api/health':
    case 'POST /api/keepalive':
      return reply({ ok: true });
    default:
      return reply({ detail: 'No fixture for this route' }, 404);
  }
});
await new Promise((resolve, reject) => {
  service.once('error', reject);
  service.listen(0, '127.0.0.1', resolve);
});
const fixturePort = service.address().port;
const sandbox = mkdtempSync(join(tmpdir(), 'ox-real-'));
const fixtureExtension = join(sandbox, 'extension');
let context;
try {
  mkdirSync(fixtureExtension);
  for (const name of ['src', 'vendor', 'icons', 'look', 'manifest.json', 'settings.html', 'settings.css', 'settings.js']) {
    cpSync(join(extensionDir, name), join(fixtureExtension, name), { recursive: true });
  }
  for (const name of ['manifest.json', 'src/background.js', 'settings.html']) {
    const path = join(fixtureExtension, name);
    const source = readFileSync(path, 'utf8');
    if (!source.includes('127.0.0.1:8001')) throw new Error(`Expected localhost address in ${name}`);
    writeFileSync(path, source.replaceAll('127.0.0.1:8001', `127.0.0.1:${fixturePort}`)
      .replace("'openings_app'", "'openings_test_fixture_only'"));
  }
  context = await chromium.launchPersistentContext(join(sandbox, 'profile'), {
    channel: 'chrome', headless: true, viewport: { width: 1440, height: 1000 },
    args: ['--enable-unsafe-extension-debugging'], ignoreDefaultArgs: ['--disable-extensions'],
  });
  // Branded Chrome ignores --load-extension; this is the call that works.
  const cdp = await context.browser().newBrowserCDPSession();
  const loaded = await cdp.send('Extensions.loadUnpacked', { path: fixtureExtension });
  record(loaded.id === ID, `the extension loads under its fixed id (${loaded.id}), version ${version}`);

  const errors = [];
  const page = await context.newPage();
  page.on('pageerror', error => errors.push(String(error).slice(0, 200)));
  page.on('console', message => { if (/\[openings\]/.test(message.text())) errors.push(message.text().slice(0, 200)); });

  const state = () => page.evaluate(() => {
    const height = id => Math.round(document.querySelector(`[data-ox-host=${id}]`)?.getBoundingClientRect().height || 0);
    const side = document.querySelector('aside.analyse__side')?.getBoundingClientRect();
    const board = document.querySelector('main.analyse .cg-wrap')?.getBoundingClientRect();
    return {
      columns: getComputedStyle(document.body).getPropertyValue('---display-columns').trim(),
      overflow: document.documentElement.scrollWidth - innerWidth,
      hosts: [...document.querySelectorAll('[data-ox-host]')].map(host => host.dataset.oxHost),
      repertoire: height('repertoire'),
      engineBar: !!document.querySelector('main.analyse .analyse__tools > .ceval'),
      beside: !!side && !!board && side.right <= board.left,
      sideBelowBoard: !!side && !!board ? Math.round(side.bottom - board.bottom) : 0,
    };
  });

  const skipped = [];
  const botCheck = target => target.evaluate(() => !document.querySelector('main.analyse')
    && /security verification|verify you are human/i.test(document.body?.innerText || '')).catch(() => false);
  console.log('\nThe analysis board');
  const widths = [[1440, 1000], [1100, 900]];
  if (checkNarrow) widths.push([900, 900], [700, 900], [390, 800]);
  for (const [width, height] of widths) {
    await page.setViewportSize({ width, height });
    await page.goto('https://lichess.org/analysis/pgn/e4_e5_Nf3_Nc6', { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(9500); // past the runner's 8 s grace: a missing feature would be reported by now
    // Since Nov 2026 Lichess (Cloudflare) answers headless Chrome with a
    // "verify you are human" page. Never get round it: say the board was not
    // checked here, and check it in the real Chrome (TESTING.md pass 2).
    if (await botCheck(page)) {
      skipped.push(`${width}px`);
      console.log(`  skip ${width}px: Lichess shows its bot check to headless Chrome; check the board in the real Chrome`);
      await page.screenshot({ path: join(outDir, `real-analysis-${width}.png`) });
      continue;
    }
    const s = await state();
    const label = `${width}px (${s.columns} column${s.columns === '1' ? '' : 's'})`;
    record(s.repertoire > 0, `${label}: the repertoire is on the page (${s.repertoire}px high)`);
    record(s.overflow <= 0, `${label}: the page is no wider than the window (${s.overflow}px over)`);
    record(s.hosts.includes('engine') === s.engineBar, `${label}: the engine box is there exactly when Lichess's engine bar is`);
    if (s.beside) record(s.sideBelowBoard <= 2, `${label}: the left column ends with the board (${s.sideBelowBoard}px below)`);
    await page.screenshot({ path: join(outDir, `real-analysis-${width}.png`), fullPage: s.columns === '1' });
  }
  if (checkNarrow && !skipped.length) {
    // The same page narrowed and widened without a reload.
    await page.setViewportSize({ width: 1440, height: 1000 });
    await page.waitForTimeout(1500);
    const widened = await state();
    record(widened.columns === '3' && widened.repertoire > 0 && widened.hosts.includes('engine'),
      'widened again without a reload: everything is back in place');
  }

  const broken = new Set(healthReports.flatMap(report => Object.values(report.features)
    .filter(feature => ['missing', 'hidden', 'error'].includes(feature.status)).map(feature => feature.name)));
  if (skipped.length < widths.length) record(healthReports.some(report => report.page_kind === 'analyse') && broken.size === 0,
    `analysis health reports reached the fixture without errors (${[...broken].join(', ') || 'none'})`);

  console.log('\nThe settings page');
  const settings = await context.newPage();
  settings.on('pageerror', error => errors.push(`settings: ${String(error).slice(0, 200)}`));
  await settings.goto(`chrome-extension://${ID}/settings.html`);
  await settings.waitForTimeout(2500);
  const text = (await settings.evaluate(() => document.body.innerText)).replace(/\s+/g, ' ');
  record(/Connected to the local service/.test(text), 'it reaches the app');
  record(/FixtureSync/.test(text), 'it lists the game accounts');
  await settings.screenshot({ path: join(outDir, 'real-settings.png'), fullPage: true });
  if (checkNarrow) {
    await settings.setViewportSize({ width: 390, height: 800 });
    await settings.waitForTimeout(500);
    record(await settings.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'it fits a phone-wide window');
    await settings.screenshot({ path: join(outDir, 'real-settings-390.png'), fullPage: true });
  }

  const idle = settings.locator('#accounts li').filter({ hasText: 'FixtureIdle' });
  const remove = idle.getByRole('button', { name: 'Remove', exact: true });
  const confirm = idle.getByRole('button', { name: 'Confirm deletion of FixtureIdle and its imported games' });
  await remove.dblclick();
  record(await confirm.isVisible() && removed === 0, 'double-clicking Remove only arms the confirmation');
  await idle.getByRole('button', { name: 'Cancel', exact: true }).click();
  await remove.focus();
  await settings.keyboard.press('Enter');
  const progress = await settings.locator('#accounts li').filter({ hasText: 'FixtureSync' }).innerText();
  await settings.waitForFunction(previous => {
    const row = [...document.querySelectorAll('#accounts li')].find(item => item.textContent.includes('FixtureSync'));
    return row && row.innerText !== previous;
  }, progress);
  const retained = await confirm.isVisible() && await confirm.evaluate(node => node === document.activeElement);
  record(retained && removed === 0, 'an account sync poll preserves the other account’s confirmation and keyboard focus');
  if (retained) {
    await settings.keyboard.press('Enter');
    await idle.waitFor({ state: 'detached' });
    record(removed === 1, 'confirming after the poll removes only the fixture account once');
  }

  imported = 5;
  syncStatus = 'completed';
  const account = settings.locator('#accounts li').filter({ hasText: 'FixtureSync' });
  await account.getByText('5 games', { exact: true }).waitFor();

  // A different tab can also start a new sync after the settings page was idle.
  syncStatus = 'running';
  const cancelSync = account.getByRole('button', { name: 'Cancel sync' });
  const syncStarted = await cancelSync
    .waitFor({ timeout: 7500 }).then(() => true, () => false);
  record(syncStarted, 'a new sync started elsewhere is picked up while settings is open');
  if (syncStarted) {
    await cancelSync.click();
    const cancelling = account.getByRole('button', { name: 'Cancelling…', exact: true });
    await cancelling.waitFor({ timeout: 4000 });
    record(await cancelling.isDisabled() && await account.getByRole('button', { name: 'Remove' }).isDisabled()
      && cancelRequests === 1 && await settings.getByText('Cancelling sync of FixtureSync…').isVisible(),
      'a running sync stays visibly pending and its controls stay disabled after cancellation is requested');
    syncStatus = 'cancelled';
    await settings.getByText('FixtureSync: sync cancelled.').waitFor({ timeout: 4000 });
    record(await account.getByRole('button', { name: 'Sync', exact: true }).isEnabled(),
      'settings confirms cancellation and enables Sync once the worker stops');
  }

  console.log('\nYour pieces and board');
  await context.route('https://lichess.org/ox-look', route => route.fulfill({ status: 200, contentType: 'text/html', body: lookPage }));
  await context.route('https://lichess.org/ox-look/**', route => route.fulfill({ status: 404, body: '' }));
  const lookTab = await context.newPage();
  lookTab.on('pageerror', error => errors.push(`look page: ${String(error).slice(0, 200)}`));
  await lookTab.goto('https://lichess.org/ox-look', { waitUntil: 'domcontentloaded' });
  const lookState = () => lookTab.evaluate(async () => {
    const image = node => getComputedStyle(node).backgroundImage;
    const king = image(document.querySelector('.is2d piece.king'));
    const loaded = await new Promise(resolve => {
      const img = new Image();
      img.onload = () => resolve(img.naturalWidth);
      img.onerror = () => resolve(0);
      img.src = king.slice(5, -2);
    });
    return {
      king, loaded, pawn: image(document.querySelector('.is2d piece.pawn')),
      threeD: image(document.getElementById('three-d')),
      board: getComputedStyle(document.querySelector('cg-board'), '::before').backgroundImage,
      onDark: getComputedStyle(document.querySelector('.coord-dark')).color,
      onLight: getComputedStyle(document.querySelector('.coord-light')).color,
    };
  });
  const waitLook = (test, text) => lookTab.waitForFunction(test, null, { timeout: 4000 }).then(() => true, () => false)
    .then(ok => record(ok, text));
  const marble = catalogue.boards.find(board => board.id === 'marble');
  let look = await lookState();
  record(look.king.includes(`chrome-extension://${ID}/look/pieces/scroll/wK.webp`) && look.pawn.includes('/look/pieces/scroll/bP.webp'),
    'a new install shows Scroll on Lichess\'s boards');
  record(look.loaded === 256, `Lichess's page can load the extension's pictures (${look.loaded} px wide)`);
  record(look.board.includes('/look/boards/marble.webp'), 'on Blue marble');
  record(look.onDark === rgb(marble.light) && look.onLight === rgb(marble.dark),
    `the coordinates take Blue marble's square colours (${look.onDark} on dark squares, ${look.onLight} on light ones)`);
  record(look.threeD.includes('lichess-wK.svg'), "Lichess's 3D pieces keep their own pictures");
  // Lichess's Piece set menu shows the set under the pointer on a small board
  // (lila ui/dasher/src/piece.ts: its pictures set on the preview's own .is2d).
  record((await lookTab.evaluate(() => getComputedStyle(document.getElementById('preview-king')).backgroundImage)).includes('lichess-preview-wK.svg'),
    "the preview of a Lichess set in Lichess's Piece set menu shows that set, not yours");

  const choice = (group, value) => settings.locator('label.choice', { has: settings.locator(`input[name=${group}][value=${value}]`) });
  record(await settings.locator('input[name=pieces][value=scroll]').isChecked()
    && await settings.locator('input[name=board][value=marble]').isChecked()
    && await settings.locator('#look-preview img').count() === 32,
    'settings: Scroll and Blue marble are chosen, and the preview shows all 32 pieces');
  await choice('pieces', 'crackle').click();
  await waitLook(() => getComputedStyle(document.querySelector('.is2d piece.king')).backgroundImage.includes('/look/pieces/crackle/wK.webp'),
    'choosing Crackle in settings changes the open Lichess tab at once');
  await settings.locator('input[name=board][value=marble]').focus();
  await settings.keyboard.press('ArrowRight');
  await waitLook(() => getComputedStyle(document.querySelector('cg-board'), '::before').backgroundImage.includes('/look/boards/slate.webp'),
    'the boards are a keyboard radio group: an arrow key picks Slate, and the tab follows');
  await choice('pieces', 'lichess').click();
  await choice('board', 'lichess').click();
  await waitLook(() => getComputedStyle(document.querySelector('.is2d piece.king')).backgroundImage.includes('lichess-wK.svg')
    && getComputedStyle(document.querySelector('cg-board'), '::before').backgroundImage.includes('lichess-board.jpg')
    && getComputedStyle(document.querySelector('.coord-dark')).color === 'rgb(151, 178, 199)',
    "Lichess default brings back Lichess's own pieces, board and coordinate colours");
  record(await settings.locator('#look-preview img').count() === 0, 'settings: the preview has no pieces of ours for Lichess default');
  await lookTab.reload({ waitUntil: 'domcontentloaded' });
  look = await lookState();
  record(look.king.includes('lichess-wK.svg') && look.board.includes('lichess-board.jpg'), 'the choice holds after a reload');
  await choice('pieces', 'scroll').click();
  await choice('board', 'marble').click();
  await waitLook(() => getComputedStyle(document.querySelector('.is2d piece.king')).backgroundImage.includes('/look/pieces/scroll/wK.webp'),
    'and Scroll comes back when chosen again');
  await settings.screenshot({ path: join(outDir, 'real-settings-look.png'), clip: await settings.locator('#look').boundingBox() });

  console.log("\nYour sets and boards in Lichess's own menu");
  const menu = () => lookTab.evaluate(() => {
    const list = document.querySelector('#dasher_app .list');
    const rows = [...list.children];
    const lichessChosen = rows.find(row => !row.classList.contains('ox-look') && row.classList.contains('active'));
    return {
      order: rows.map(row => row.dataset.oxLook || row.title || row.className),
      active: rows.filter(row => row.classList.contains('active')).map(row => row.dataset.oxLook || row.title),
      lichessChosenBackground: lichessChosen ? getComputedStyle(lichessChosen).backgroundColor : '',
      firstPicture: getComputedStyle(list.querySelector('.ox-look piece, .ox-look .preview > span') || list).backgroundImage,
    };
  });
  const menuReady = count => lookTab.waitForFunction(n => document.querySelectorAll('#dasher_app .list > .ox-look').length === n,
    count, { timeout: 3000 }).then(menu, menu);
  const pieceIsOurs = id => lookTab.evaluate(set => getComputedStyle(document.querySelector('.is2d piece.king')).backgroundImage
    .includes(`/look/pieces/${set}/wK.webp`), id);
  const lichessSaved = () => lookTab.evaluate(() => window.__lichessSaved.join());

  await lookTab.evaluate(() => window.__oxMenu('piece'));
  let menuState = await menuReady(catalogue.sets.length);
  record(menuState.order.slice(0, 11).join() === catalogue.sets.map(set => set.id).join()
    && menuState.order[11] === 'ox-look-end' && menuState.order.slice(12).join() === 'cburnett,merida,alpha',
    `Piece set: your eleven sets come first, then a line, then Lichess's (${menuState.order.slice(0, 2).join(', ')} … ${menuState.order.slice(-3).join(', ')})`);
  record(menuState.firstPicture.includes(`chrome-extension://${ID}/look/pieces/scroll/wR.webp`),
    "each of your rows shows its own pieces, the way Lichess's rows do");
  record(menuState.active.join() === 'scroll,merida' && menuState.lichessChosenBackground !== 'rgb(1, 2, 3)',
    "Scroll is marked chosen; Lichess's saved set is not highlighted meanwhile");
  await lookTab.click('#dasher_app .ox-look[data-ox-look=crackle]');
  await waitLook(() => getComputedStyle(document.querySelector('.is2d piece.king')).backgroundImage.includes('/look/pieces/crackle/wK.webp'),
    'choosing Crackle in the menu shows it on the board at once');
  menuState = await menu();
  record(menuState.active.join() === 'crackle,merida' && await lichessSaved() === '',
    "Crackle is marked chosen, and nothing reached Lichess's own handlers (your Lichess preferences stay as they are)");
  record(await settings.locator('input[name=pieces][value=crackle]').isChecked(), 'the settings page shows the same choice');
  await lookTab.click('#dasher_app button[title=cburnett]');
  await waitLook(() => getComputedStyle(document.querySelector('.is2d piece.king')).backgroundImage.includes('lichess-wK.svg'),
    "choosing one of Lichess's sets there gives Lichess's pieces back");
  menuState = await menu();
  record(menuState.active.join() === 'cburnett' && menuState.lichessChosenBackground === 'rgb(1, 2, 3)' && await lichessSaved() === 'cburnett',
    "Lichess's set is marked as Lichess marks it, and Lichess saved it as always");
  await lookTab.evaluate(() => window.__oxMenu('piece'));
  menuState = await menuReady(catalogue.sets.length);
  record(menuState.order.length === 15 && menuState.order[0] === 'scroll' && menuState.active.join() === 'merida',
    'when Lichess draws the list again, your sets are back first');
  await lookTab.click('#dasher_app .ox-look[data-ox-look=scroll]');
  await waitLook(() => getComputedStyle(document.querySelector('.is2d piece.king')).backgroundImage.includes('/look/pieces/scroll/wK.webp'),
    'and Scroll can be chosen there again');
  await lookTab.evaluate(() => window.__oxMenu('piece', 'd3'));
  await lookTab.waitForTimeout(300);
  record((await menu()).order.join() === 'cburnett,merida,alpha', "the 3D menu lists only Lichess's sets (yours are 2D pictures)");
  await lookTab.click('#dasher_app button[title=cburnett]');
  await lookTab.waitForTimeout(300);
  record(await pieceIsOurs('scroll'), "a click in the 3D menu (Lichess's separate 3D choice) leaves your 2D set as it is");

  await lookTab.evaluate(() => window.__oxMenu('board'));
  menuState = await menuReady(catalogue.boards.length);
  record(menuState.order.slice(0, 5).join() === catalogue.boards.map(board => board.id).join()
    && menuState.order[5] === 'ox-look-end' && menuState.order.slice(6).join() === 'brown,blue3,green',
    "Board: your five boards come first, then a line, then Lichess's");
  record(menuState.firstPicture.includes('/look/boards/marble.webp'), 'each shows a corner of its board');
  record(menuState.active.join() === 'marble,blue3' && menuState.lichessChosenBackground !== 'rgb(4, 5, 6)',
    "Blue marble is marked chosen; Lichess's saved board is not highlighted meanwhile");
  await lookTab.click('#dasher_app .ox-look[data-ox-look=pearl]');
  await waitLook(() => getComputedStyle(document.querySelector('cg-board'), '::before').backgroundImage.includes('/look/boards/pearl.webp'),
    'choosing Pearl in the menu changes the board at once');
  await lookTab.click('#dasher_app button[title=green]');
  await waitLook(() => getComputedStyle(document.querySelector('cg-board'), '::before').backgroundImage.includes('lichess-board.jpg'),
    "choosing one of Lichess's boards gives Lichess's board back");
  record(await settings.locator('input[name=board][value=lichess]').isChecked()
    && await settings.locator('input[name=pieces][value=scroll]').isChecked(), 'the settings page follows the menu');
  await lookTab.evaluate(() => window.__oxMenu('board'));
  await menuReady(catalogue.boards.length);
  await lookTab.screenshot({ path: join(outDir, 'real-menu-board.png') });
  await choice('pieces', 'scroll').click();
  await choice('board', 'marble').click();
  await lookTab.waitForTimeout(300);

  record(errors.length === 0, `no errors from the extension on any page (${errors.join(' | ') || 'none'})`);
} finally {
  // The persistent context owns this whole browser. Close the browser
  // directly so teardown doesn't depend on a separate context-close event.
  await context?.browser()?.close();
  await new Promise(resolve => service.close(resolve));
  rmSync(sandbox, { recursive: true, force: true });
}
console.log(failures ? `\n${failures} problem(s) found.` : '\nThe real extension passed every check.');
process.exit(failures ? 1 : 0);
