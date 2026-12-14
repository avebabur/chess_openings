# Plan: your analysis saved by position, mirrored into opening studies

Status: built in 0.23.0 (2026-12-14). Phase 0's findings are below under "Verified facts".

## What it is for

You analyse a lost game in a Lichess study. The opening part of that analysis
(moves, comments, symbols, arrows, highlighted squares) is saved in the app's
database **by position**, so it shows again whatever move order reaches the
position. The database then keeps one study per opening family ("Caro-Kann
analysis") up to date, one chapter per main line, for reading on the phone and
sharing. Middlegame and endgame analysis stays in the games study and is never
saved unless you choose to.

### The workflow

1. You lose a game.
2. You open it on the analysis board.
3. You send it to your games study (Lichess's own "Study" button). The new
   chapter **arrives pre-filled**: along the moves the game followed, your saved
   comments, symbols, arrows and squares; where the game left your notes, your
   saved move as a side variation with its notes, a few moves deep.
4. As you step through, the extension box shows what you saved for each
   position: your move here, your notes, whether the game followed it. It knows
   the whole game when the page opens ("Your notes cover this game to move 9;
   you played 9…Bd6, your move is 9…Nf6").
5. You analyse in the study with Lichess's own comment box, symbols and arrows.
   On an opening move you press **Save to repertoire**: the moves up to there
   and what you wrote on them go to the database.
6. Middlegame and endgame: you analyse the same way and simply don't press Save.
7. The extension finds or creates "Caro-Kann analysis", picks the chapter (e.g.
   Advance) and updates it **in place**: same chapter, same link.

### Settled decisions

- **The database is the one master copy.** Opening studies are rebuilt from it,
  one way only. No check for edits made directly in an opening study: they are
  overwritten on the next update (agreed).
- **Nothing is saved without Save.** A saved move edited later in a games study
  shows **"Changed, Save?"**; one press updates the database. No auto-save.
- **Chapters are found automatically** by the position they start from; you
  never label a line as a sideline. Your move is the chapter's main line.
- **Transpositions:** full notes in one place in the study; the other move
  order gets "= same position as Advance after 6.Be2". In the extension's box
  the notes show for every move order.
- **No trainer.** Repertoire = the moves you will play, plus your notes on the
  moves you won't (the "?" ones, with why).
- **Never during a live game**, on any site.
- **Size:** about 0.3–0.5 KB per position; tens of MB at most. The existing
  backup download covers it.

## Verified facts (Lichess API spec, lichess-org/api, read 2026-12-14)

- `POST /api/study` creates a study with one empty chapter. Scope `study:write`.
- `POST /api/study/{studyId}/import-pgn` adds chapters (name ≤ 100 chars).
  **A study holds at most 64 chapters.**
- `POST /api/study/{studyId}/{chapterId}/moves` **replaces a chapter's move tree
  in place** and keeps its tags, id and link. This is how chapters are updated:
  nothing is deleted.
- `DELETE /api/study/{studyId}/{chapterId}`, chapter tags, and PGN export also
  exist.
- All writes need a token with **`study:write`**. Today's token (Accounts modal)
  is only used for the explorer. You will need to make a new token that also has
  `study:write` on lichess.org. You do this yourself; the app only stores it.

Confirmed in phase 0 (2026-12-14, against real Lichess):
- Lichess turns `[%cal …]` / `[%csl …]` in imported PGN comments back into
  arrows and squares, colours included, and keeps NAGs as symbols.
- `/moves` replaced a chapter's tree in place (204, same chapter id).
- A new study comes with an empty "Chapter 1"; it can be deleted once another
  chapter is there.
- The page bridge reads `node.comments` ({by, text}), `node.glyphs` ({id,
  symbol}) and `node.shapes` ({orig, dest?, brush}) from the controller.
- The "Study" form on a game's own page is made when the menu opens, sends
  `gameId` with an empty `pgn`, and Lichess's submit writes the game's moves
  WITH its clock comments into `pgn`. With a `gameId` Lichess makes the chapter
  from the game and ignores `pgn`, so the extension removes `gameId` when it
  puts your annotated game in (the picker page /study/as carries the id again
  from the game's tags; it is removed there too).
- The stored token already had `study:write`.

## Data (backend/database.py, plain schema, no migrations)

```sql
-- What you wrote about one move, keyed by the position it is played from,
-- so any move order finds it. A move you won't play (a "?") is stored here
-- without being a repertoire branch.
CREATE TABLE IF NOT EXISTS move_notes (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    color TEXT NOT NULL,             -- repertoire side: white | black
    epd_before TEXT NOT NULL,        -- position_key.py's key
    uci TEXT NOT NULL,
    san TEXT NOT NULL,
    epd_after TEXT NOT NULL,
    comment TEXT NOT NULL DEFAULT '',
    glyphs JSON NOT NULL DEFAULT '[]',   -- ["?", "!"] as Lichess glyph ids
    shapes JSON NOT NULL DEFAULT '[]',   -- arrows and squares, with colour
    updated_at TEXT DEFAULT (datetime('now')),
    UNIQUE(color, epd_before, uci)
);
-- One study per opening family, one chapter per main line.
CREATE TABLE IF NOT EXISTS opening_studies (
    family TEXT PRIMARY KEY,         -- "Caro-Kann Defense"
    color TEXT NOT NULL,
    study_id TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS opening_chapters (
    study_id TEXT NOT NULL,
    chapter_id TEXT NOT NULL,
    name TEXT NOT NULL,              -- "Advance Variation", renamable
    start_moves_san TEXT NOT NULL,   -- where the chapter starts
    start_epd TEXT NOT NULL,
    dirty INTEGER NOT NULL DEFAULT 1, -- needs pushing to Lichess
    PRIMARY KEY (study_id, chapter_id)
);
```

Repertoire branches and nodes stay as they are. Save to repertoire = the
existing branch save (moves up to here) + an upsert of `move_notes` for every
move on the path that has something written on it.

## Phases

One session per phase. Every phase: failing test first for any bug, a row in
`BUGS.md`, `./check-all.sh` ends in PASS, restart the app after backend changes.

### Phase 0: confirm the three unknowns (small)
Spike only, no product code: a throwaway study, one import with `[%cal]`/`[%csl]`,
one `/moves` replace, the Study form from a Lichess game page, and reading
`node.comments/glyphs/shapes` through the bridge. Write the findings here.

### Phase 1: store and show notes
- Backend: `move_notes` table; `GET /notes?color=` (all notes, small enough to
  load whole like the repertoire index); `PUT /notes` (batch upsert);
  `POST /repertoire/save-with-notes` (branch + notes in one transaction).
  Tests in `backend/tests`.
- Extension: `features/notebook.js` on analysis and study pages. For the
  position on the board, looked up by EPD (`repertoire-index.js` already does
  this for branches): your move here, your notes, symbols; draw your saved
  arrows and squares on the board. On page open, compare the whole game and
  say where it left your notes. Edit a note right in the box.
- Tests: `scripts/repertoire-test.mjs` style, plus `check.mjs` injection.

### Phase 2: Save to repertoire from a study
- Page bridge: read the current node's comment, glyphs and shapes, and the path
  to it.
- "Save to repertoire" saves moves + notes up to the current move.
- "Changed, Save?" when a saved move's comment, symbols or shapes differ from
  the database.

### Phase 3: pre-fill the games-study chapter
- Extend the `formdata` hook in `features/game.js` to every game sent to a
  study: put your notes into the PGN as comments with `[%cal]`/`[%csl]` and
  NAGs, and add your saved move at the point of departure as a side variation
  (a few moves deep, not the whole tree).

### Phase 4: build the opening studies
- Backend builds each chapter's PGN: family and chapter from `eco_openings.py`
  (proposed names, renamable), every saved line through the chapter's start
  position, your move first, `?` moves as side variations with notes,
  transposition pointers.
- Push from the backend with the stored token: create the study if missing
  (`POST /api/study`), new chapters by `import-pgn`, changes by `/moves` in
  place. Push the chapters marked dirty after each Save. Past 64 chapters, a
  second study "Caro-Kann analysis 2".
- Accounts modal: a note when the token lacks `study:write`, saying where to
  make one.

### Later: chess.com
`chesscom-extension/` is look-and-layout only today. The same backend notes
could show on chess.com's analysis board once phases 1–4 work on Lichess.
Analysis and review pages only, never a live game.
