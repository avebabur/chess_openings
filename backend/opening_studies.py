"""Your repertoire and notes, copied into Lichess studies: one study per
opening ("Caro-Kann Defense analysis"), one chapter per variation (Advance,
Classical, Exchange…).

The app's database is the one master copy. A chapter is built from it again
on every sync and sent only when it changed, with Lichess's "update the moves
of a chapter" request: the chapter keeps its name and link, nothing is
deleted. Edits made directly in these studies are overwritten (agreed design,
extension/NOTEBOOK-PLAN.md).

Which chapter a line belongs to is decided by the opening its moves reach
(eco_openings, by position, so a transposition lands in the right one): the
name's part before ":" is the study, the variation after it is the chapter.

A study is made for an opening only once you have saved a note in it: the
rest of your repertoire stays out of your Lichess account until you do.

Lichess's API (lichess-org/api, read 2026-12-14): POST /api/study,
POST /api/study/{id}/import-pgn, POST /api/study/{id}/{chapter}/moves,
DELETE /api/study/{id}/{chapter}, GET /api/study/{id}.pgn. All need a token
with study:write. A study holds at most 64 chapters; 30 new studies a day.
"""
import json
import re
import threading
from datetime import datetime, timezone
from hashlib import sha256

import chess
import chess.pgn
import httpx

import database as db
import eco_openings
import notebook
import repertoire_repository as repertoire
from database import get_db
from position_key import position_key

LICHESS = "https://lichess.org"
MAX_CHAPTERS = 64
MAX_NAME = 100
OTHER_FAMILY = "Other openings"
GENERAL_CHAPTER = "Main line"
# How far a chain of notes on moves outside your repertoire (a mistake and
# what you analysed after it) is followed into a chapter.
NOTE_CHAIN_PLIES = 16
SYNC_SETTING = "opening_studies_sync"
_lock = threading.Lock()


class LichessError(Exception):
    def __init__(self, status, message=""):
        super().__init__(f"Lichess answered {status}: {message}".strip())
        self.status = status


class StudyGone(LichessError):
    """The study (or the chapter) is no longer on Lichess."""


class StudyFull(LichessError):
    """The study already holds Lichess's 64 chapters."""


def classify_line(moves_san):
    """(family, chapter) of a line, from the opening its moves reach."""
    found = eco_openings.classify(moves_san)
    if not found:
        return OTHER_FAMILY, GENERAL_CHAPTER
    name = found["name"]
    family, _, rest = name.partition(":")
    chapter = rest.split(",")[0].strip() if rest else ""
    return family.strip(), chapter or GENERAL_CHAPTER


def _move_label(board, move):
    number = board.fullmove_number
    return f"{number}. {board.san(move)}" if board.turn == chess.WHITE else f"{number}… {board.san(move)}"


class _Builder:
    """Builds the chapters of one colour."""

    def __init__(self, color):
        self.color = color
        self.notes = {}
        self.notes_from = {}
        for note in notebook.get_notes(color):
            self.notes[(note["epd_before"], note["uci"])] = note
            self.notes_from.setdefault(note["epd_before"], []).append(note)
        tree = repertoire.get_repertoire_tree(color)
        self.branches = tree["branches"]
        self.main_paths = set()
        for branch in self.branches:
            if branch["label"] == "main":
                sans = branch["moves_san"].split()
                self.main_paths.update(" ".join(sans[:n]) for n in range(1, len(sans) + 1))
        # Where each note was written out, so a second place reaching the
        # same move points there instead of repeating it.
        self.written = {}

    def groups(self, kept=()):
        """{(family, chapter): [moves lists]} of the families with a note, and
        of those that already have a study (`kept`)."""
        groups = {}
        family_keys = {}
        for branch in self.branches:
            sans = branch["moves_san"].split()
            family, chapter = classify_line(branch["moves_san"])
            groups.setdefault((family, chapter), []).append(sans)
            keys = family_keys.setdefault(family, set())
            board = chess.Board()
            for san in sans:
                try:
                    board.push_san(san)
                except ValueError:
                    break
                keys.add(position_key(board))
            keys.add(position_key(chess.Board()))
        noted = {note[0] for note in self.notes}
        wanted = {family for family, keys in family_keys.items() if keys & noted} | set(kept)
        return {key: lines for key, lines in groups.items() if key[0] in wanted}

    def chapter_pgn(self, family, chapter, lines):
        trie = {}
        for sans in lines:
            node = trie
            for san in sans:
                node = node.setdefault(san, {})
        game = chess.pgn.Game()
        game.headers.clear()
        game.headers["Event"] = f"{family}: {chapter}"
        game.headers["Result"] = "*"
        self._add(game, chess.Board(), trie, [], f"{chapter}", set())
        exporter = chess.pgn.StringExporter(headers=False, variations=True, comments=True)
        return game.accept(exporter).strip()

    def _note(self, node, board, move, where):
        key = (position_key(board), move.uci())
        note = self.notes.get(key)
        if not note:
            return
        if key in self.written:
            node.comment = notebook.pointer_note(self.written[key])
            return
        self.written[key] = f"{where} after {_move_label(board, move)}"
        notebook._write_note(node, note, keep_commands=False)

    def _add(self, node, board, trie, path, where, seen):
        def order(san):
            return (" ".join(path + [san]) not in self.main_paths, san)

        played = set()
        for san in sorted(trie, key=order):
            try:
                move = board.parse_san(san)
            except ValueError:
                continue
            played.add(move.uci())
            child = node.add_variation(move)
            self._note(child, board, move, where)
            next_board = board.copy(stack=False)
            next_board.push(move)
            self._add(child, next_board, trie[san], path + [san], where, seen)
        self._add_noted(node, board, played, where, NOTE_CHAIN_PLIES, seen)

    def _add_noted(self, node, board, played, where, depth, seen):
        """Moves from here that are not in your repertoire but have a note
        (a mistake and why), with the noted moves you analysed after them."""
        key = position_key(board)
        if depth <= 0 or key in seen:
            return
        seen = seen | {key}
        for note in self.notes_from.get(key, []):
            if note["uci"] in played:
                continue
            move = chess.Move.from_uci(note["uci"])
            if move not in board.legal_moves:
                continue
            child = node.add_variation(move)
            self._note(child, board, move, where)
            next_board = board.copy(stack=False)
            next_board.push(move)
            self._add_noted(child, next_board, set(), where, depth - 1, seen)


def build_chapters():
    """Every chapter as it should be on Lichess:
    [{color, family, chapter, pgn, sha}], in a stable order."""
    chapters = []
    conn = get_db()
    try:
        kept = {(r["color"], r["family"]) for r in conn.execute("SELECT color, family FROM opening_studies")}
    finally:
        conn.close()
    for color in ("white", "black"):
        builder = _Builder(color)
        groups = builder.groups(family for c, family in kept if c == color)

        def order(item, color=color):
            (family, chapter), _ = item
            return (family, chapter != GENERAL_CHAPTER, chapter)

        for (family, chapter), lines in sorted(groups.items(), key=order):
            pgn = builder.chapter_pgn(family, chapter, lines)
            chapters.append({"color": color, "family": family, "chapter": chapter, "pgn": pgn,
                             "sha": sha256(pgn.encode()).hexdigest()})
    return chapters


def study_name(color, family, part, both_colors):
    name = f"{family} analysis"
    if both_colors:
        name += f" ({color.title()})"
    if part > 1:
        name += f" {part}"
    if len(name) > MAX_NAME:
        name = name[: MAX_NAME - 1] + "…"
    return name


# ---------- Lichess ----------

class Lichess:
    def __init__(self, token, client=None, base=LICHESS):
        self.base = base
        self.client = client or httpx.Client(timeout=httpx.Timeout(30.0, connect=10.0))
        self.headers = {"Authorization": f"Bearer {token}"}

    def _call(self, method, path, data=None, accept="application/json"):
        try:
            response = self.client.request(method, self.base + path, data=data,
                                           headers={**self.headers, "Accept": accept})
        except httpx.HTTPError as exc:
            raise LichessError(0, str(exc)) from exc
        if response.status_code >= 400:
            raise LichessError(response.status_code, response.text[:200])
        return response

    def create_study(self, name):
        answer = self._call("POST", "/api/study", {
            "name": name, "visibility": "private", "computer": "everyone", "explorer": "everyone",
            "cloneable": "owner", "shareable": "owner", "chat": "nobody", "sticky": "false",
        }).json()
        return answer["id"]

    def import_chapter(self, study_id, name, color, pgn):
        answer = self._call("POST", f"/api/study/{study_id}/import-pgn", {
            "pgn": pgn, "name": name[:MAX_NAME], "orientation": color, "variant": "standard",
        }).json()
        chapters = answer.get("chapters") or []
        if not chapters:
            # lila's apiImportPgn answers 200 either way: with no chapter and
            # no reason when the study is gone, with the reason when it
            # refused the chapter (only "Too many chapters" means full).
            error = answer.get("error")
            if not error:
                raise StudyGone(404, "the study is gone")
            if "too many chapters" in str(error).lower():
                raise StudyFull(400, str(error))
            raise LichessError(400, str(error))
        return chapters[0]["id"]

    def set_moves(self, study_id, chapter_id, pgn):
        """Replace a chapter's moves. Raises StudyGone only when the chapter
        really is gone: Lichess answers 400 for a refused PGN too."""
        try:
            self._call("POST", f"/api/study/{study_id}/{chapter_id}/moves", {"pgn": pgn})
        except LichessError as exc:
            if exc.status not in (400, 404):
                raise
            try:
                ids = [chapter for chapter, _, _ in self.chapters(study_id)]
            except LichessError as missing:
                if missing.status == 404:
                    raise StudyGone(404, "the study is gone") from exc
                raise
            if chapter_id not in ids:
                raise StudyGone(404, "the chapter is gone") from exc
            raise

    def delete_chapter(self, study_id, chapter_id):
        self._call("DELETE", f"/api/study/{study_id}/{chapter_id}")

    def chapters(self, study_id):
        """[(chapter_id, name, has_moves)] of a study, from its PGN."""
        text = self._call("GET", f"/api/study/{study_id}.pgn", accept="application/x-chess-pgn").text
        found = []
        for block in re.split(r"\n\n(?=\[Event )", text.strip()):
            url = re.search(r'\[ChapterURL "[^"]*/([A-Za-z0-9]{8})"\]', block)
            name = re.search(r'\[ChapterName "([^"]*)"\]', block)
            moves = re.sub(r"^\[.*\]\s*$", "", block, flags=re.M).strip()
            if url:
                found.append((url.group(1), name.group(1) if name else "", moves not in ("", "*")))
        return found


# ---------- sync ----------

def _rows(conn, sql, args=()):
    return [dict(row) for row in conn.execute(sql, args).fetchall()]


def _record(result):
    result["at"] = datetime.now(timezone.utc).isoformat(timespec="seconds")
    db.set_setting(SYNC_SETTING, json.dumps(result))
    return result


def last_sync():
    try:
        return json.loads(db.get_setting(SYNC_SETTING) or "null")
    except ValueError:
        return None


def list_studies():
    conn = get_db()
    try:
        studies = _rows(conn, "SELECT * FROM opening_studies ORDER BY family, color, part")
        chapters = _rows(conn, "SELECT * FROM opening_chapters ORDER BY family, chapter")
    finally:
        conn.close()
    for study in studies:
        study["url"] = f"{LICHESS}/study/{study['study_id']}"
        study["chapters"] = [
            {"chapter": c["chapter"], "chapter_id": c["chapter_id"],
             "url": f"{LICHESS}/study/{c['study_id']}/{c['chapter_id']}"}
            for c in chapters if c["study_id"] == study["study_id"]]
    return {"studies": studies, "last_sync": last_sync()}


_again = threading.Event()


def sync(client=None, token=None):
    """Bring the opening studies on Lichess in line with the database.
    Returns {ok, created_studies, created, updated, deleted, unchanged, message}.
    A save made while a sync runs makes that sync go round once more, so its
    change is not left for the next save."""
    if not _lock.acquire(blocking=False):
        _again.set()
        return {"ok": True, "busy": True, "message": "A sync is already running; it will include this."}
    try:
        while True:
            _again.clear()
            result = _record(_sync(client, token))
            if not _again.is_set() or not result["ok"]:
                return result
    finally:
        _lock.release()


def _sync(client, token):
    token = token if token is not None else (db.get_setting("lichess_token") or "")
    result = {"ok": True, "created_studies": 0, "created": 0, "updated": 0, "deleted": 0,
              "unchanged": 0, "message": ""}
    wanted = build_chapters()
    if not wanted and not list_studies()["studies"]:
        # No note written yet: nothing goes to Lichess, so a missing token
        # is no failure (every repertoire save runs this).
        return result
    if not token:
        result.update(ok=False, message="No Lichess token: add one in the extension's Accounts.")
        return result
    lichess = Lichess(token, client)
    families = {}
    for chapter in wanted:
        families.setdefault(chapter["family"], set()).add(chapter["color"])
    try:
        # A study found deleted on Lichess takes its other chapters with it
        # (counted unchanged before it was found): one more round makes them.
        if _apply(lichess, wanted, families, result):
            _apply(lichess, wanted, families, result)
    except LichessError as exc:
        result["ok"] = False
        if exc.status in (401, 403):
            result["message"] = ("Lichess refused the token: make one with the study:write "
                                 "permission and add it in the extension's Accounts.")
        elif exc.status == 429:
            result["message"] = "Lichess asked to slow down. The studies update on the next save."
        else:
            result["message"] = str(exc)
    return result


def _study_for(conn, lichess, color, family, both_colors, result, full=()):
    """A study of this family with room for one more chapter (made if none).
    `full`: studies Lichess said are full although fewer chapters are known."""
    studies = _rows(conn, "SELECT * FROM opening_studies WHERE color = ? AND family = ? ORDER BY part",
                    (color, family))
    for study in studies:
        if study["study_id"] in full:
            continue
        count = conn.execute("SELECT COUNT(*) FROM opening_chapters WHERE study_id = ?",
                             (study["study_id"],)).fetchone()[0]
        if count < MAX_CHAPTERS:
            return study["study_id"], False
    taken = conn.execute("SELECT MAX(part) FROM opening_studies WHERE color = ? AND family = ?",
                         (color, family)).fetchone()[0]
    part = (taken or 0) + 1
    name = study_name(color, family, part, both_colors)
    study_id = lichess.create_study(name)
    conn.execute("INSERT INTO opening_studies (study_id, color, family, part, name) VALUES (?, ?, ?, ?, ?)",
                 (study_id, color, family, part, name))
    conn.commit()
    result["created_studies"] += 1
    return study_id, True


def _drop_empty_first_chapter(lichess, study_id, keep):
    """A new study comes with an empty "Chapter 1": remove it once a real
    chapter is there (a study can't be left with none)."""
    try:
        for chapter_id, _, has_moves in lichess.chapters(study_id):
            if chapter_id not in keep and not has_moves:
                lichess.delete_chapter(study_id, chapter_id)
    except LichessError:
        pass  # only tidiness: the empty chapter stays


def _apply(lichess, wanted, families, result):
    conn = get_db()
    try:
        known = {(r["color"], r["family"], r["chapter"]): r for r in _rows(conn, "SELECT * FROM opening_chapters")}
        gone = False
        full = set()
        for chapter in wanted:
            key = (chapter["color"], chapter["family"], chapter["chapter"])
            row = known.pop(key, None)
            if row and row["pgn_sha"] == chapter["sha"]:
                result["unchanged"] += 1
                continue
            if row:
                try:
                    lichess.set_moves(row["study_id"], row["chapter_id"], chapter["pgn"])
                    conn.execute("UPDATE opening_chapters SET pgn_sha = ? WHERE color = ? AND family = ? AND chapter = ?",
                                 (chapter["sha"], *key))
                    conn.commit()
                    result["updated"] += 1
                    continue
                except StudyGone:
                    # The chapter (or its study) was deleted on Lichess: make it again.
                    conn.execute("DELETE FROM opening_chapters WHERE color = ? AND family = ? AND chapter = ?", key)
                    conn.commit()
            both = len(families.get(chapter["family"], ())) > 1
            for attempt in range(4):
                study_id, new = _study_for(conn, lichess, chapter["color"], chapter["family"], both, result, full)
                try:
                    chapter_id = lichess.import_chapter(study_id, chapter["chapter"], chapter["color"], chapter["pgn"])
                    break
                except StudyFull:
                    if new or attempt == 3:
                        raise
                    full.add(study_id)
                except StudyGone:
                    if new or attempt == 3:
                        raise
                    # The study itself is gone: forget it (its chapters go
                    # with it) and make a new one.
                    conn.execute("DELETE FROM opening_studies WHERE study_id = ?", (study_id,))
                    conn.commit()
                    gone = True
            conn.execute(
                """INSERT INTO opening_chapters (color, family, chapter, study_id, chapter_id, pgn_sha)
                   VALUES (?, ?, ?, ?, ?, ?)""", (*key, study_id, chapter_id, chapter["sha"]))
            conn.commit()
            result["created"] += 1
            if new:
                # At once, not at the end: the empty chapter counts towards
                # Lichess's 64 while this sync fills the study.
                _drop_empty_first_chapter(lichess, study_id, {chapter_id})
        # Chapters whose lines are all gone from the repertoire.
        for key, row in known.items():
            try:
                lichess.delete_chapter(row["study_id"], row["chapter_id"])
            except LichessError as exc:
                if exc.status not in (400, 404):
                    raise
            conn.execute("DELETE FROM opening_chapters WHERE color = ? AND family = ? AND chapter = ?", key)
            conn.commit()
            result["deleted"] += 1
        return gone
    finally:
        conn.close()
