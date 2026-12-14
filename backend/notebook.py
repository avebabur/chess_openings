"""Your notes on opening moves, kept by POSITION.

What you write about a move (a comment, symbols like ? or !, arrows and
highlighted squares) belongs to the move from a position, not to the move
order that led there. So a note is stored under the position the move is
played from (its EPD key, position_key.py) and the move itself: any move order
that reaches the position finds it.

"Save to repertoire" (the extension's Your notes box) saves the moves up to the
board's position as a repertoire line and what you wrote on them as notes. A
move of yours marked ?, ?? or ?! is a mistake: it is kept as a note (what was
wrong with it) but the line stops before it, since you won't play it again.

The notes then go two places: back onto a new game you send to a study
(annotate_pgn), and into one Lichess study per opening (opening_studies.py).
"""
import io
import json
import re

import chess
import chess.pgn
import chess.svg

import repertoire_repository as repertoire
from database import get_db
from position_key import position_key

# Lichess's glyph ids are PGN NAGs. These mark a move as bad.
BAD_NAGS = {2, 4, 6}          # ?  ??  ?!
GOOD_NAGS = {1, 3, 5}         # !  !!  !?
MOVE_NAGS = BAD_NAGS | GOOD_NAGS
NAG_SYMBOLS = {1: "!", 2: "?", 3: "!!", 4: "??", 5: "!?", 6: "?!", 7: "□", 10: "=", 13: "∞",
               14: "⩲", 15: "⩱", 16: "±", 17: "∓", 18: "+−", 19: "−+", 22: "⨀", 32: "⟳",
               36: "→", 40: "↑", 132: "⇆", 138: "⊕", 140: "∆", 146: "N"}
BRUSHES = ("green", "red", "blue", "yellow")
MAX_COMMENT = 4000
MAX_SHAPES = 64
MAX_NAGS = 6
# The moves after a game left your notes that a pre-filled chapter shows of
# your own line, as a side variation.
VARIATION_PLIES = 6
_COMMAND = re.compile(r"\[%[^\]]*\]")
# What an opening study writes on a move it reaches again by transposition
# (opening_studies.py): a pointer, not a note. Read back from the study it
# must never be saved over the real note (notebook-core.js has the same).
POINTER = re.compile(r"^Same position as in .+: see the note there\.$")


def pointer_note(where):
    return f"Same position as in {where}: see the note there."


def plain_comment(text):
    """A PGN comment without its [%…] commands (clock, eval, arrows)."""
    return re.sub(r"\s+", " ", _COMMAND.sub(" ", text or "")).strip()


def clean_note(comment="", nags=(), shapes=()):
    """The note as it is stored: trimmed text, known NAGs, the four brushes."""
    # "}" can't be in a PGN comment (python-chess drops it): kept, the note
    # read back from its opening study differed from the saved one.
    comment = "\n".join(line for line in (comment or "").replace("}", "").splitlines()
                        if not POINTER.match(line.strip())).strip()[:MAX_COMMENT]
    clean_nags = []
    for nag in nags or ():
        try:
            nag = int(nag)
        except (TypeError, ValueError):
            continue
        if 0 < nag < 256 and nag not in clean_nags:
            clean_nags.append(nag)
    # One move-quality symbol at most (Lichess keeps one per kind).
    quality = [nag for nag in clean_nags if nag in MOVE_NAGS][:1]
    clean_nags = quality + [nag for nag in clean_nags if nag not in MOVE_NAGS][:MAX_NAGS - len(quality)]
    clean_shapes = []
    for shape in shapes or ():
        if not isinstance(shape, dict):
            continue
        orig, dest, brush = shape.get("orig"), shape.get("dest"), shape.get("brush")
        if brush not in BRUSHES or orig not in chess.SQUARE_NAMES:
            continue
        if dest is not None and (dest not in chess.SQUARE_NAMES or dest == orig):
            dest = None
        item = {"orig": orig, "brush": brush}
        if dest:
            item["dest"] = dest
        if item not in clean_shapes:
            clean_shapes.append(item)
    return comment, clean_nags, clean_shapes[:MAX_SHAPES]


def _empty(comment, nags, shapes):
    return not comment and not nags and not shapes


def _row(row):
    note = dict(row)
    note["nags"] = json.loads(note["nags"] or "[]")
    note["shapes"] = json.loads(note["shapes"] or "[]")
    return note


def _color(color):
    value = (color or "").strip().lower()
    if value not in ("white", "black"):
        raise ValueError("color must be 'white' or 'black'")
    return value


def get_notes(color=None):
    conn = get_db()
    try:
        if color:
            rows = conn.execute("SELECT * FROM move_notes WHERE color = ? ORDER BY id", (_color(color),))
        else:
            rows = conn.execute("SELECT * FROM move_notes ORDER BY id")
        return [_row(row) for row in rows.fetchall()]
    finally:
        conn.close()


def _upsert(conn, color, board, move, comment, nags, shapes):
    """Write (or with nothing in it, remove) the note on `move` from `board`."""
    epd_before = position_key(board)
    san = board.san(move)
    after = board.copy(stack=False)
    after.push(move)
    if _empty(comment, nags, shapes):
        conn.execute("DELETE FROM move_notes WHERE color = ? AND epd_before = ? AND uci = ?",
                     (color, epd_before, move.uci()))
        return None
    conn.execute(
        """INSERT INTO move_notes (color, epd_before, uci, san, epd_after, comment, nags, shapes)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(color, epd_before, uci) DO UPDATE SET
             san = excluded.san, epd_after = excluded.epd_after, comment = excluded.comment,
             nags = excluded.nags, shapes = excluded.shapes, updated_at = datetime('now')""",
        (color, epd_before, move.uci(), san, position_key(after), comment,
         json.dumps(nags), json.dumps(shapes)),
    )
    return conn.execute("SELECT * FROM move_notes WHERE color = ? AND epd_before = ? AND uci = ?",
                        (color, epd_before, move.uci())).fetchone()


def _parse_move(board, uci=None, san=None):
    # parse_uci also takes castling written as the king taking its rook
    # (e1h1, as Lichess writes it) and gives the standard move (e1g1), so a
    # note on O-O is one note whichever way it came.
    try:
        move = board.parse_uci(uci) if uci else board.parse_san(san or "")
    except ValueError as exc:
        raise ValueError(f"Illegal move: {uci or san}") from exc
    if not move or move not in board.legal_moves:
        raise ValueError(f"Illegal move: {uci or san}")
    return move


def set_note(color, fen_before, uci, comment="", nags=(), shapes=()):
    """Write one note (the Your notes box's own editor). Empty removes it.
    Returns the note, or None when it was removed."""
    color = _color(color)
    try:
        board = chess.Board(fen_before)
    except ValueError as exc:
        raise ValueError("Not a position") from exc
    move = _parse_move(board, uci=uci)
    comment, nags, shapes = clean_note(comment, nags, shapes)
    conn = get_db()
    try:
        conn.execute("BEGIN IMMEDIATE")
        row = _upsert(conn, color, board, move, comment, nags, shapes)
        conn.commit()
        return _row(row) if row else None
    finally:
        conn.close()


def _replay(moves_san):
    board = chess.Board()
    moves = []
    for raw in (moves_san or "").split():
        move = _parse_move(board, san=raw)
        moves.append((board.copy(stack=False), move))
        board.push(move)
    if not moves:
        raise ValueError("moves_san is empty")
    return moves


def _mover(board):
    return "white" if board.turn == chess.WHITE else "black"


def _branch_label(conn, color, sans):
    """'main' unless one of your main lines already plays another move of
    yours somewhere on this line: then this one is a sideline there."""
    mains = [row["moves_san"].split() for row in conn.execute(
        "SELECT moves_san FROM repertoire_branches WHERE color = ? AND label = 'main'", (color,))]
    own_ply_parity = 0 if color == "white" else 1
    for main in mains:
        same = 0
        while same < len(main) and same < len(sans) and main[same] == sans[same]:
            same += 1
        if same < len(main) and same < len(sans) and same % 2 == own_ply_parity:
            return "sideline"
    return "main"


def save_line(color, moves_san, notes=(), name=""):
    """Save to repertoire: the moves as a repertoire line, what is written on
    them as notes. `notes` is [{ply, comment, nags, shapes}] with ply 1 = the
    first move. Returns what was done:
      {saved_moves, cut: {ply, san} | None, branch | None, notes_saved, notes}
    A move of yours marked ?, ?? or ?! ends the line before it (cut)."""
    color = _color(color)
    moves = _replay(moves_san)
    by_ply = {}
    for note in notes or ():
        try:
            ply = int(note.get("ply"))
        except (TypeError, ValueError, AttributeError):
            continue
        if 1 <= ply <= len(moves):
            by_ply[ply] = clean_note(note.get("comment"), note.get("nags"), note.get("shapes"))

    cut = None
    for ply, (board, move) in enumerate(moves, start=1):
        nags = by_ply.get(ply, ("", [], []))[1]
        if _mover(board) == color and BAD_NAGS & set(nags):
            cut = {"ply": ply, "san": board.san(move)}
            break
    line = [board.san(move) for board, move in moves[: (cut["ply"] - 1) if cut else len(moves)]]
    # Refused before anything is written: a line the repertoire won't take
    # must not leave its notes saved without it.
    if len(line) > repertoire.MAX_BRANCH_PLIES:
        raise ValueError(f"Save a line of at most {repertoire.MAX_BRANCH_PLIES // 2} full moves")

    conn = get_db()
    saved = []
    try:
        conn.execute("BEGIN IMMEDIATE")
        # Only what is written is saved: a move with nothing on it keeps the
        # note it has (the chapter you save from may never have had it).
        for ply, (comment, nags, shapes) in sorted(by_ply.items()):
            if _empty(comment, nags, shapes):
                continue
            board, move = moves[ply - 1]
            # A note already saved as it is: not counted ("2 notes saved"
            # when one was new), and its date is left alone.
            old = conn.execute("SELECT comment, nags, shapes FROM move_notes WHERE color = ? AND epd_before = ? AND uci = ?",
                               (color, position_key(board), move.uci())).fetchone()
            if old and (old["comment"], json.loads(old["nags"] or "[]"), json.loads(old["shapes"] or "[]")) == (comment, nags, shapes):
                continue
            saved.append(_row(_upsert(conn, color, board, move, comment, nags, shapes)))
        joined = " ".join(line)
        # A saved line that already runs through these moves covers them.
        covered = bool(line) and conn.execute(
            "SELECT 1 FROM repertoire_branches WHERE color = ? AND (moves_san = ? OR moves_san LIKE ?)",
            (color, joined, joined + " %"),  # SAN has no % or _
        ).fetchone() is not None
        label = _branch_label(conn, color, line) if line and not covered else None
        # The move marked as a mistake may already be in a saved line (it is
        # not taken out of it): the box says so instead of "not your move".
        cut_in_repertoire = False
        if cut:
            board, move = moves[cut["ply"] - 1]
            cut_in_repertoire = conn.execute(
                "SELECT 1 FROM repertoire_nodes WHERE color = ? AND uci = ? AND fen_before LIKE ?",
                (color, move.uci(), position_key(board) + " %"),
            ).fetchone() is not None
        conn.commit()
    finally:
        conn.close()

    branch = None
    if line and not covered:
        import eco_openings
        found = eco_openings.classify(" ".join(line))
        line_name = (name or "").strip() or (found["name"] if found else "")
        branch = repertoire.save_repertoire_branch(color, line_name, " ".join(line), label=label or "main")
    return {
        "saved_moves": len(line),
        "cut": cut,
        "cut_in_repertoire": cut_in_repertoire,
        "branch": branch,
        "covered": covered,
        "notes_saved": len(saved),
        "notes": saved,
    }


# ---------- notes onto a game's PGN ----------

def _notes_index(color):
    index = {}
    for note in get_notes(color):
        index[(note["epd_before"], note["uci"])] = note
    return index


def _write_note(node, note, keep_commands=True):
    """Put a note on a PGN node: its text after the node's own comment, its
    symbols, its arrows and squares. The node's [%clk]/[%eval] stay."""
    own = node.comment or ""
    commands = "".join(_COMMAND.findall(own)) if keep_commands else ""
    # Arrows and squares are written by set_arrows; keep other commands.
    commands = re.sub(r"\[%(?:cal|csl)[^\]]*\]", "", commands)
    text = plain_comment(own)
    if note["comment"] and note["comment"] not in text:
        text = f"{text} {note['comment']}".strip()
    node.comment = f"{commands} {text}".strip()
    for nag in note["nags"]:
        if nag in MOVE_NAGS:
            node.nags -= MOVE_NAGS
        node.nags.add(nag)
    if note["shapes"]:
        arrows = [chess.svg.Arrow(chess.parse_square(s["orig"]),
                                  chess.parse_square(s.get("dest") or s["orig"]), color=s["brush"])
                  for s in note["shapes"]]
        node.set_arrows(arrows)


def _repertoire_moves(color):
    """position key -> [(uci, main)] of the moves your repertoire plays there."""
    tree = repertoire.get_repertoire_tree(color)
    moves = {}

    def walk(node):
        for child in node["children"]:
            key = position_key(chess.Board(child["fen_before"]))
            entries = moves.setdefault(key, [])
            if all(uci != child["uci"] for uci, _ in entries):
                entries.append((child["uci"], child["label"] == "main"))
            elif child["label"] == "main":
                moves[key] = [(u, m or u == child["uci"]) for u, m in entries]
            walk(child)

    walk(tree["root"])
    for key in moves:
        moves[key].sort(key=lambda entry: not entry[1])
    return moves


def annotate_pgn(pgn, color):
    """A game's PGN with your notes on it, for a new games-study chapter:
    every move the game played that has a note gets it, and where the game
    left your repertoire your own move is added as a side variation (a few
    moves of your line, with their notes). Returns
      {pgn, changed, notes_added, left: {ply, played, yours} | None}."""
    color = _color(color)
    game = chess.pgn.read_game(io.StringIO(pgn or ""))
    if game is None or game.errors:
        raise ValueError("Not a readable PGN")
    notes = _notes_index(color)
    book = _repertoire_moves(color)
    added = 0
    left = None
    node = game
    board = game.board()
    if position_key(board) != position_key(chess.Board()):
        return {"pgn": pgn, "changed": False, "notes_added": 0, "left": None}
    ply = 0
    while node.variations:
        child = node.variations[0]
        move = child.move
        key = position_key(board)
        ply += 1
        note = notes.get((key, move.uci()))
        if note:
            _write_note(child, note)
            added += 1
        prepared = book.get(key, [])
        # A first move other than the ones you prepare for is another
        # opening, not a game that left yours (notebook-core.js gameLeft).
        if left is None and ply > 1 and prepared and all(uci != move.uci() for uci, _ in prepared):
            yours_uci = prepared[0][0]
            yours = chess.Move.from_uci(yours_uci)
            left = {"ply": ply, "played": board.san(move), "yours": board.san(yours),
                    "mover": _mover(board)}
            _add_line(node, board, yours, notes, book)
            added += 1
        board.push(move)
        node = child
    out = game.accept(chess.pgn.StringExporter(headers=True, variations=True, comments=True))
    return {"pgn": out, "changed": added > 0, "notes_added": added, "left": left}


def _add_line(node, board, first, notes, book):
    """Your line from `board` as a side variation of `node`: `first`, then
    your main moves for up to VARIATION_PLIES moves, each with its note."""
    branch_board = board.copy(stack=False)
    parent = node.add_variation(first)
    seen = {position_key(branch_board)}
    note = notes.get((position_key(branch_board), first.uci()))
    if note:
        _write_note(parent, note, keep_commands=False)
    branch_board.push(first)
    for _ in range(VARIATION_PLIES - 1):
        key = position_key(branch_board)
        if key in seen or not book.get(key):
            break
        seen.add(key)
        move = chess.Move.from_uci(book[key][0][0])
        parent = parent.add_variation(move)
        note = notes.get((key, move.uci()))
        if note:
            _write_note(parent, note, keep_commands=False)
        branch_board.push(move)
