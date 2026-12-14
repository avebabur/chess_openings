# Openings for Lichess (Chrome extension)

Adds your openings tools to lichess.org itself. You keep playing on the real Lichess,
and the app's features sit inside Lichess's own pages, in Lichess's colours (light, dark
and transparent themes all match).

The extension gets data from the local service. You don't need to start it: opening
Lichess starts it (after the one-time `sh extension/native/install.sh`).

## What it adds

| Where on Lichess | Feature | What it does |
|---|---|---|
| Lichess's own engine bar, eval bar and "Practice with computer" | **Your Stockfish in Lichess** | Your Mac's Stockfish 19 serves Lichess through its external engine API with one search thread per performance core (4 on an M2). Lichess's engine settings (search time 8 s by default, lines, memory) apply. Practice answers as Lichess asks: normal Practice in about a second, Mastery mode in your search time (8 s by default; lower it in Lichess's engine settings for faster replies). `OPENINGS_PRACTICE_SECONDS` forces a fixed time. A small box under the engine bar appears only when something needs you. |
| Under the move list, in your study chapters | **Annotate chapter** | You step through the moves with your Stockfish and press **+** where you want it deeper; the bar counts how many moves have a result ("21 of 24"), links the ones that don't yet (a result below depth 12, such as the depth-1 line Lichess keeps from a search you stepped away from at once, does not count and is shown with its depth) and the shallowest one. When every move has a result, **Annotate chapter** publishes them to the chapter, the same request as Lichess's "Analyse on your device" → Publish, and Lichess marks the moves itself: ?!, ?, ??, "X was best" with its line, the accuracy chart. Go deeper on a move later and press **Annotate again** to update the marks. It uses the results Lichess already keeps for that chapter (your engine's, or Lichess's cloud where it used it); nothing runs in the background. |
| Left column (the WikiBook is hidden) | **Repertoire** | Beside the board it shows your moves from the position for White and Black, with each side's main line; the side you look from comes first and gets the "You left your repertoire" warning (on a game of yours, the colour you played, whichever way Lichess turns the board). The saved lines themselves are under **Manage saved lines** (the ones through the board's position first, with the current move order first). Use **Edit** to change a line's name, type, or moves. Play the new move order on the board, choose **Use board moves**, and save the changes. **Manage saved lines** searches the whole repertoire by moves or name. Each saved line can also be deleted or extended. |
| Left column, under the repertoire | **Your notes** | What you wrote about the moves of this position, found by **position**, so a different move order still shows it: the note on the move just played (its symbol, comment, **Show arrows** to draw your saved arrows and squares) and every move from here you wrote about (good ones first, mistakes after). On a game it says, from the whole game, where it left your repertoire (for the colour you played, on a game of yours) and what your move there is. **Save to repertoire** saves the moves up to the board's position as a line and what is written on them in the study (Lichess's own comment box, symbols, arrows, highlighted squares) as notes; a move of yours marked ?, ?? or ?! is kept as a note but the line stops before it. Only what is written is saved: a move with nothing on it keeps its note. A saved move written on differently in a study shows **Changed, Save?**. **Edit note** writes a note right in the box. |
| Lichess's Study button (menu under the board) | **Your notes in a new chapter** | A game you send to a study arrives seen from the side you played, with your notes on the moves it played and, where it left your repertoire, your move as a side variation with its notes (clocks kept). Nothing changes when you have no notes for the game, or when you added side lines of your own on the analysis board. |
| Your Lichess account, by the app | **Opening studies** | Once you save a note in an opening, the app keeps one private study for it ("Caro-Kann Defense analysis"), one chapter per variation (Advance, Exchange…), found from the opening the moves reach: your whole repertoire there, your move first, the mistakes you noted as side variations, and a "Same position as…" pointer where another move order reaches a noted move. After each save the chapters that changed are updated in place (same chapter, same link); edits made directly in these studies are overwritten. Needs the token in Accounts to have **study:write**. Your notes box links to the chapter and shows a sync problem if there is one. |
| Every Lichess board (games, TV, puzzles and the small boards too) | **Your pieces and board** | Chosen in Lichess's own menu (your name, top right → **Piece set** and **Board**), where your sets and boards come first, above a line, with Lichess's below; choosing one of Lichess's there gives Lichess's back. The extension's settings page has the same choice. Your choice is kept by the extension (Lichess's saved preferences are not touched): Scroll on Blue marble unless you change it, out of eleven sets (Scroll, Scallop, Whisper, Damask, Mono in suede; Court, Marble, Crackle, Cathedral, Imperial, Pearl in stone) and five boards (Blue marble, Slate, Crackle, Imperial, Pearl), or Lichess default for either. A change shows at once in open Lichess tabs. Lichess's highlights (last move, check, selected square, move dots) stay on top, and the coordinates take the board's own square colours. Only 2D boards: Lichess's 3D sets keep their own pieces. |
| Left column, under the repertoire | **Opening explorer** | Lichess's explorer moved from the right column (which keeps the engine and moves), when the left column has room for both: the repertoire box takes the height its content needs (it only grows while you step through moves, so the explorer does not jump back and forth) and the explorer the rest, down to the board's bottom. Where the left column is short (a study, with its chapters above) the explorer stays under the moves, where Lichess puts it. Its **My games** tab replaces Lichess's Player tab (on variant boards, where My games has nothing, Lichess's Player tab stays): your chess.com and Lichess games as one history, newest first; it shows the side at the bottom of the board, and **As white ⇄** switches. Results are green for a win and red for a loss. **Sync games** brings in your newest games from every account. Opening a game: a Lichess game opens on its own Lichess page, a chess.com game on the analysis board, turned to your side, with its players and result filled in if you save it to a study with Lichess's Study button. |

These run on the analysis board, your games and studies (interactive lessons excluded). No
links lead out of Lichess.

## Setup on this Mac (once)

1. **Auto-start:** run `sh extension/native/install.sh` yourself, once. It registers a
   launchd job (`com.openings.app`, which runs `./start.sh`, not at login) and Chrome's
   helper. The app must not live in `~/Documents`: macOS doesn't let background services
   open that folder (that's why it moved to `~/code/openings`). Opening Lichess then asks launchd to start the app if it isn't running. Closing the
   last Lichess tab (and the settings page) stops it at once, Stockfish included. While
   they are open the extension tells the app every half minute, and the app stops itself
   after two minutes without hearing from it, so it also stops when Chrome is quit,
   crashes, or the extension is turned off (log:
   `~/Library/Logs/openings-app.log`, kept under 2 MB). An app you started yourself with
   `./start.sh` in Terminal is never stopped. Undo: `sh extension/native/install.sh --uninstall`.
2. **Your Stockfish in Lichess:** the app needs a Lichess token with engine access. Click the extension icon and open its settings page. The link there pre-ticks
   *engine:read* and *engine:write*. The app then registers "Your Stockfish"
   on your Lichess account, and the extension picks it in Lichess's engine menu for you.
   To undo: Lichess → analysis → engine settings → delete the engine, and remove the token.

## Nothing shows while you play

- The features only run on analysis pages: the analysis board, finished games and studies.
  A game page (one you play or watch, Lichess TV included) shows none of the extension's
  boxes, and neither does the analysis board of a game still in progress (its forecast
  board). Only your pieces and board are there (choose Lichess default on the settings page
  to keep Lichess's own). Other tabs are left as they are.
- If the app stops unexpectedly while Lichess is open, the extension starts it again within
  half a minute, and the boxes and Lichess's engine bar recover by themselves.

## Install in Chrome (once)

1. Open `chrome://extensions` and turn on **Developer mode** (top right).
2. Click **Load unpacked** and choose the folder `~/code/openings/extension`.
   Its id is always `jedkgjcnhhhbioonbcfiabgmeicodnfn` (fixed by the `key` in the manifest),
   which is what lets the start helper trust it.
3. Run `sh ~/code/openings/extension/native/install.sh` (auto start/stop).
4. Pin it: puzzle-piece icon → pin "Openings for Lichess".

After a code change nothing is needed: the next Lichess page you open makes the extension
reload itself, and tabs already open get the new copy. (Changes to `manifest.json` permissions
still need the reload button on `chrome://extensions`.)

## When Lichess changes its pages

Lichess updates its site about 35 times a day. If one of those changes moves something
the extension relies on:

- That feature is simply **left out**. The rest keep working and Lichess's page is never
  broken.
- The toolbar icon shows **!**, and its tooltip names the missing features.
- `extension/health-report.json` lists exactly which feature is missing, on which kind of
  page, and which selector stopped matching.

To check on demand, without installing anything, run this (the app must be running):

```bash
node extension/scripts/check.mjs
```

Install the browser-check dependency with `npm install --prefix extension/scripts`. The extension and local service do not need Node.

It opens real Lichess pages, runs the extension in them, checks that game pages stay clean, and
prints what's showing. To fix, hand an agent `extension/REPAIR.md`.

## Files

- `src/anchors.js`: every Lichess selector the extension uses. Repairs happen here.
- `src/core.js`: page detection, placing features, health reports.
- `src/page.css`: the few styles applied to Lichess's own page (hidden WikiBook, explorer in the left column).
- `src/styles.js`: the styles of the added boxes (inside their shadow roots).
- `settings.html`: the page the toolbar icon opens (pieces and board, accounts, engine token, backup).
- `src/look.js`: your pieces and board on Lichess's boards (one style, set before Lichess draws). `src/look-menu.js` puts them into Lichess's own Board and Piece set menus. `src/look-catalog.js` lists the sets and boards; `look/` has the pictures (256 px WebP pieces, 1600 px WebP boards). Both are made by `scripts/make-look.py` from the renders in `../chess-sets/`; `scripts/look-test.mjs` checks them.
- `src/annotate-core.js`: Annotate chapter's logic (Lichess's thresholds for ?!/?/??, the document its Publish takes); tested by `scripts/annotate-test.mjs`. `src/features/annotate.js` is its bar.
- `src/repertoire-index.js`: the repertoire looked up by position (transpositions); tested by `scripts/repertoire-test.mjs`.
- `src/notebook-core.js`: your notes looked up by position, what counts as an unsaved change, what Save sends, where a game left your repertoire; tested by `scripts/notebook-test.mjs`. `src/features/notebook.js` is the Your notes box. The app side is `../backend/notebook.py` (notes, Save, notes onto a game's PGN) and `../backend/opening_studies.py` (the opening studies on Lichess).
- `src/features/*.js`: one file per feature.
- `vendor/chess.js`: chess.js 1.4.0 (BSD-2), to replay a study's moves into a position.
- `src/background.js`: talks to the app on 127.0.0.1:8001, starts the app, tells it every half minute that Lichess is still open, stops it when the last Lichess tab closes, replaces itself after a code change.
- `src/engine-select.js`: before Lichess starts, picks your Stockfish in Lichess's engine choice.
- `native/`: the start/stop helper Chrome runs, and `install.sh` that sets it up.
- `src/page-bridge.js`: runs in Lichess's page world (the only place that reaches Lichess's analysis controller) and carries out play-a-move, jump and Practice for the other scripts, and tells them the position in studies. It also paces the page's requests to Lichess's engine service, which refuses an address that asks too often; tested by `scripts/engine-pacing-test.mjs`.
- `scripts/engine_check.py`: asks Lichess's engine service for an analysis the way Lichess's page does, to test the engine link without a browser.
- `../backend/lichess_engine_provider.py`: the app side that serves your Stockfish to Lichess.
- `scripts/check.mjs`: the on-demand check.
- `scripts/real-extension.mjs`: the real extension in a separate headless Chrome, at each of Lichess's layout widths, and its settings page.
- `scripts/service-fuzz.py`: bad and simultaneous requests against a throwaway copy of the service and database.
- `TESTING.md`: how an agent hunts for bugs (the two scripts above are part of it); `REPAIR.md`: what to do when Lichess changes.
