"""Your notes by position (notebook.py) and the opening studies on Lichess
(opening_studies.py, against a fake Lichess)."""
import importlib
import io
import json
import os
import re
import sys
import tempfile
import unittest
from pathlib import Path

import chess
import chess.pgn
import httpx
from fastapi.testclient import TestClient

BACKEND_DIR = Path(__file__).resolve().parents[1]
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))


class Base(unittest.TestCase):
    def setUp(self):
        self.temp_dir = tempfile.TemporaryDirectory()
        self.old_db_path = os.environ.get("CHESS_DB_PATH")
        os.environ["CHESS_DB_PATH"] = str(Path(self.temp_dir.name) / "notes.db")
        os.environ["OPENINGS_NO_STUDY_SYNC"] = "1"
        import database
        importlib.reload(database)
        database.init_db()
        import repertoire_repository
        import notebook
        import opening_studies
        importlib.reload(repertoire_repository)
        self.db = database
        self.rep = repertoire_repository
        self.nb = importlib.reload(notebook)
        self.studies = importlib.reload(opening_studies)

    def tearDown(self):
        os.environ.pop("OPENINGS_NO_STUDY_SYNC", None)
        if self.old_db_path is None:
            os.environ.pop("CHESS_DB_PATH", None)
        else:
            os.environ["CHESS_DB_PATH"] = self.old_db_path
        self.temp_dir.cleanup()


def key_after(moves):
    board = chess.Board()
    for san in moves.split():
        board.push_san(san)
    return board.epd()


class NotebookTests(Base):
    def test_a_note_is_kept_by_position_so_another_move_order_finds_it(self):
        self.nb.save_line("black", "d4 Nf6 c4 e6 Nc3 Bb4", [
            {"ply": 6, "comment": "Nimzo", "nags": [1], "shapes": [{"orig": "b4", "dest": "c3", "brush": "green"}]}])
        notes = self.nb.get_notes("black")
        self.assertEqual(len(notes), 1)
        # 1.c4 e6 2.Nc3 Nf6 3.d4 reaches the same position before ...Bb4.
        self.assertEqual(notes[0]["epd_before"], key_after("c4 e6 Nc3 Nf6 d4"))
        self.assertEqual(notes[0]["san"], "Bb4")
        self.assertEqual(notes[0]["nags"], [1])
        self.assertEqual(notes[0]["shapes"], [{"orig": "b4", "dest": "c3", "brush": "green"}])

    def test_your_move_marked_as_a_mistake_ends_the_line_but_keeps_its_note(self):
        result = self.nb.save_line("black", "e4 c6 d4 d5 e5 Bf5 Nf3 e6 Be2 Nd7 O-O Bg6", [
            {"ply": 6, "comment": "fine"},
            {"ply": 10, "comment": "too slow, c5 first", "nags": [2]},
            {"ply": 11, "comment": "after the mistake"}])
        self.assertEqual(result["cut"], {"ply": 10, "san": "Nd7"})
        self.assertEqual(result["saved_moves"], 9)
        self.assertEqual(result["branch"]["moves_san"], "e4 c6 d4 d5 e5 Bf5 Nf3 e6 Be2")
        self.assertEqual(result["notes_saved"], 3)
        self.assertEqual({n["san"] for n in self.nb.get_notes("black")}, {"Bf5", "Nd7", "O-O"})

    def test_a_mistake_mark_on_a_move_already_in_your_repertoire_says_so(self):
        # The box said "kept as a note, not as your move" while the move stayed
        # in a saved line (nothing is deleted): it now knows the move is there.
        self.nb.save_line("black", "e4 c6 d4 d5 e5 Bf5 Bd3 Bxd3 Qxd3 e6")
        result = self.nb.save_line("black", "e4 c6 d4 d5 e5 Bf5 Bd3 Bxd3 Qxd3 e6", [{"ply": 10, "nags": [2]}])
        self.assertEqual(result["cut"], {"ply": 10, "san": "e6"})
        self.assertTrue(result["cut_in_repertoire"])
        # The same position by another move order counts too.
        result = self.nb.save_line("black", "d4 d5 e4 c6 e5 Bf5 Bd3 Bxd3 Qxd3 e6", [{"ply": 10, "nags": [2]}])
        self.assertTrue(result["cut_in_repertoire"])
        fresh = self.nb.save_line("black", "e4 c6 d4 d5 e5 Bf5 Nf3 e6 Be2 Nd7", [{"ply": 10, "nags": [2]}])
        self.assertFalse(fresh["cut_in_repertoire"])

    def test_an_opponents_mistake_does_not_end_your_line(self):
        result = self.nb.save_line("black", "e4 c6 d4 d5 f3 dxe4", [{"ply": 5, "nags": [6]}])
        self.assertIsNone(result["cut"])
        self.assertEqual(result["branch"]["moves_san"], "e4 c6 d4 d5 f3 dxe4")

    def test_saving_a_move_with_nothing_written_keeps_its_note(self):
        self.nb.save_line("black", "e4 c6 d4 d5", [{"ply": 4, "comment": "keep me"}])
        self.nb.save_line("black", "e4 c6 d4 d5 e5", [{"ply": 4, "comment": ""}])
        self.assertEqual([n["comment"] for n in self.nb.get_notes("black")], ["keep me"])

    def test_a_line_inside_a_saved_one_adds_no_second_line(self):
        self.nb.save_line("black", "e4 c6 d4 d5 e5 Bf5")
        result = self.nb.save_line("black", "e4 c6 d4 d5", [{"ply": 4, "comment": "x"}])
        self.assertTrue(result["covered"])
        self.assertIsNone(result["branch"])
        self.assertEqual(len(self.rep.get_repertoire_tree("black")["branches"]), 1)

    def test_a_second_move_where_your_main_line_plays_another_is_a_sideline(self):
        self.nb.save_line("black", "e4 c6 d4 d5 e5 Bf5")
        result = self.nb.save_line("black", "e4 c6 d4 d5 e5 c5")
        self.assertEqual(result["branch"]["label"], "sideline")

    def test_a_note_with_nothing_in_it_is_removed(self):
        board = chess.Board()
        self.nb.set_note("white", board.fen(), "e2e4", comment="best by test", nags=[3])
        self.assertEqual(len(self.nb.get_notes("white")), 1)
        self.assertIsNone(self.nb.set_note("white", board.fen(), "e2e4"))
        self.assertEqual(self.nb.get_notes("white"), [])

    def test_unknown_brushes_and_symbols_are_left_out(self):
        comment, nags, shapes = self.nb.clean_note(" x ", [2, 1, 999, "a", 14], [
            {"orig": "e2", "dest": "e4", "brush": "paleBlue"}, {"orig": "e4", "brush": "red"},
            {"orig": "z9", "brush": "red"}, {"orig": "e4", "dest": "e4", "brush": "red"}])
        self.assertEqual(comment, "x")
        self.assertEqual(nags, [2, 14])  # one move symbol
        self.assertEqual(shapes, [{"orig": "e4", "brush": "red"}])

    def test_castling_written_king_takes_rook_is_the_same_move(self):
        # Lichess writes castling as the king taking its rook (e8h8); a line
        # saved from its moves (SAN) stores e8g8. Both must be one note, or a
        # note on O-O is never found again.
        board = chess.Board()
        for san in "e4 e5 Nf3 Nc6 Bc4 Bc5 O-O Nf6 d3".split():
            board.push_san(san)
        note = self.nb.set_note("black", board.fen(), "e8h8", comment="castle early")
        self.assertEqual(note["uci"], "e8g8")
        self.assertEqual(note["san"], "O-O")
        self.nb.save_line("black", "e4 e5 Nf3 Nc6 Bc4 Bc5 O-O Nf6 d3 O-O",
                          [{"ply": 10, "comment": "castle early", "nags": [1]}])
        notes = self.nb.get_notes("black")
        self.assertEqual([(n["uci"], n["nags"]) for n in notes], [("e8g8", [1])])

    def test_a_line_too_long_to_save_saves_none_of_its_notes(self):
        # The line is refused (at most 400 plies): its notes must not be left
        # saved without it.
        moves = " ".join(["Nf3 Nf6 Ng1 Ng8"] * 100 + ["e4", "e5"])
        with self.assertRaises(ValueError):
            self.nb.save_line("white", moves, [{"ply": 1, "comment": "develop"}])
        self.assertEqual(self.nb.get_notes(), [])

    def test_the_studys_pointer_to_a_note_never_replaces_the_note(self):
        # opening_studies.py writes "Same position as in …: see the note
        # there." on a transposed move. Saved from the study, it replaced the
        # real note.
        self.nb.save_line("black", "e4 c6 d4 d5", [{"ply": 4, "comment": "hit the centre", "nags": [1]}])
        pointer = "Same position as in Main line after 2… d5: see the note there."
        result = self.nb.save_line("black", "e4 c6 d4 d5", [{"ply": 4, "comment": pointer}])
        self.assertEqual(result["notes_saved"], 0)
        notes = self.nb.get_notes("black")
        self.assertEqual([(n["comment"], n["nags"]) for n in notes], [("hit the centre", [1])])
        self.assertEqual(self.nb.clean_note(f"{pointer}\nwatch b2")[0], "watch b2")

    def test_a_note_saved_again_unchanged_is_not_counted(self):
        # Save to repertoire sends every note on the line: the box said
        # "2 notes saved" when only one of them was new.
        self.nb.save_line("black", "e4 c6 d4 d5", [{"ply": 4, "comment": "hit the centre", "nags": [1]}])
        result = self.nb.save_line("black", "e4 c6 d4 d5 e5 Bf5", [
            {"ply": 4, "comment": "hit the centre", "nags": [1]}, {"ply": 6, "comment": "new"}])
        self.assertEqual(result["notes_saved"], 1)
        self.assertEqual([n["san"] for n in result["notes"]], ["Bf5"])

    def test_a_closing_brace_is_dropped_as_a_pgn_comment_drops_it(self):
        # A study's comment can't hold "}" (python-chess leaves it out): a
        # note with one showed "Changed, Save?" in its own opening study, and
        # saving there cut it anyway.
        note = self.nb.set_note("black", key_after("e4 c6 d4 d5 e5") + " 0 3", "c8f5", comment="hit {it} now")
        self.assertEqual(note["comment"], "hit {it now")

    def test_illegal_moves_are_refused(self):
        with self.assertRaises(ValueError):
            self.nb.save_line("white", "e4 e4")
        with self.assertRaises(ValueError):
            self.nb.set_note("white", chess.Board().fen(), "e2e5", comment="x")


class AnnotateTests(Base):
    GAME = ('[Event "Rated"]\n[White "a"]\n[Black "me"]\n[Result "1-0"]\n\n'
            '1. e4 { [%clk 0:10:00] } c6 { [%clk 0:10:00] } 2. d4 d5 3. e5 Bf5 4. Nf3 Nd7 5. Be2 1-0')

    def test_a_game_gets_your_notes_and_your_move_where_it_left_them(self):
        self.nb.save_line("black", "e4 c6 d4 d5 e5 Bf5 Nf3 e6 Be2", [
            {"ply": 6, "comment": "develop first", "shapes": [{"orig": "c8", "dest": "f5", "brush": "green"}]},
            {"ply": 8, "comment": "then e6", "nags": [1]}])
        result = self.nb.annotate_pgn(self.GAME, "black")
        self.assertTrue(result["changed"])
        self.assertEqual(result["left"], {"ply": 8, "played": "Nd7", "yours": "e6", "mover": "black"})
        game = chess.pgn.read_game(io.StringIO(result["pgn"]))
        nodes = list(game.mainline())
        self.assertIn("develop first", nodes[5].comment)
        self.assertEqual(nodes[5].arrows()[0].tail, chess.C8)
        self.assertEqual(nodes[0].clock(), 600)  # the clocks stay
        side = nodes[6].variations[1]
        self.assertEqual(side.san(), "e6")
        self.assertIn("then e6", side.comment)
        self.assertEqual(side.nags, {1})
        self.assertEqual([n.san() for n in side.mainline()], ["Be2"])
        self.assertEqual(game.headers["Black"], "me")

    def test_a_game_your_notes_never_reach_is_left_as_it_is(self):
        result = self.nb.annotate_pgn(self.GAME, "white")
        self.assertFalse(result["changed"])
        self.assertIsNone(result["left"])

    def test_not_a_pgn_is_refused(self):
        with self.assertRaises(ValueError):
            self.nb.annotate_pgn("1. e4 e4 {", "white")

    def test_a_game_with_another_first_move_is_another_opening_not_a_game_that_left_yours(self):
        # Your Black lines start 1. e4 and 1. d4; a game opened 1. c4 got a
        # side variation "1. e4 c6 2. d4 …" as if that were your move there
        # (the box says nothing for such a game: notebook-core gameLeft).
        self.nb.save_line("black", "e4 c6 d4 d5", [{"ply": 4, "comment": "centre"}])
        self.nb.save_line("black", "d4 d5 c4 c6")
        result = self.nb.annotate_pgn('[White "a"]\n[Black "me"]\n\n1. c4 e5 2. Nc3 Nf6 *', "black")
        self.assertFalse(result["changed"])
        self.assertIsNone(result["left"])
        self.assertNotIn("(", result["pgn"])


class FakeLichess:
    """Just enough of Lichess's study API."""

    def __init__(self):
        self.studies = {}   # id -> {name, chapters: {id: {name, pgn}}}
        self.calls = []
        self.count = 0
        self.refuse = None
        self.max_chapters = 64
        self.bad_pgn = None   # a text that makes Lichess refuse a chapter's PGN

    def new_id(self):
        self.count += 1
        return f"X{self.count:07d}"

    def handler(self, request):
        path = request.url.path
        form = dict(httpx.QueryParams(request.content.decode())) if request.content else {}
        self.calls.append((request.method, path))
        if self.refuse:
            return httpx.Response(self.refuse, text="no")
        if request.method == "POST" and path == "/api/study":
            sid = self.new_id()
            self.studies[sid] = {"name": form["name"], "chapters": {self.new_id(): {"name": "Chapter 1", "pgn": ""}}}
            return httpx.Response(200, json={"id": sid})
        m = re.fullmatch(r"/api/study/(\w{8})/import-pgn", path)
        if m:
            # As lila's Study.apiImportPgn answers: 200 with no chapter when
            # the study is gone, and with the reason when it refused one.
            study = self.studies.get(m.group(1))
            if not study:
                return httpx.Response(200, json={"chapters": [], "error": None})
            if len(study["chapters"]) >= self.max_chapters:
                return httpx.Response(200, json={"chapters": [], "error": "Too many chapters"})
            if self.bad_pgn and self.bad_pgn in form["pgn"]:
                return httpx.Response(200, json={"chapters": [], "error": "Invalid PGN"})
            cid = self.new_id()
            study["chapters"][cid] = {"name": form["name"], "pgn": form["pgn"]}
            return httpx.Response(200, json={"chapters": [{"id": cid, "name": form["name"]}]})
        m = re.fullmatch(r"/api/study/(\w{8})/(\w{8})/moves", path)
        if m:
            chapter = self.studies.get(m.group(1), {}).get("chapters", {}).get(m.group(2))
            if not chapter:
                return httpx.Response(400, json={"error": "Invalid or forbidden chapter"})
            if self.bad_pgn and self.bad_pgn in form["pgn"]:
                return httpx.Response(400, json={"error": "Invalid PGN"})
            chapter["pgn"] = form["pgn"]
            return httpx.Response(204)
        m = re.fullmatch(r"/api/study/(\w{8})/(\w{8})", path)
        if m and request.method == "DELETE":
            self.studies[m.group(1)]["chapters"].pop(m.group(2), None)
            return httpx.Response(204)
        m = re.fullmatch(r"/api/study/(\w{8})\.pgn", path)
        if m:
            study = self.studies.get(m.group(1))
            if not study:
                return httpx.Response(404, text="no study")
            text = "\n\n".join(
                f'[Event "e"]\n[ChapterName "{c["name"]}"]\n[ChapterURL "https://lichess.org/study/{m.group(1)}/{cid}"]\n\n{c["pgn"] or ""} *'
                for cid, c in study["chapters"].items())
            return httpx.Response(200, text=text)
        return httpx.Response(500, text=f"unexpected {path}")

    def client(self):
        return httpx.Client(transport=httpx.MockTransport(self.handler))


class OpeningStudyTests(Base):
    def setUp(self):
        super().setUp()
        self.fake = FakeLichess()

    def sync(self):
        return self.studies.sync(client=self.fake.client(), token="t")

    def test_chapters_follow_the_opening_and_only_noted_openings_get_a_study(self):
        self.nb.save_line("black", "e4 c6 d4 d5 e5 Bf5", [{"ply": 6, "comment": "Advance"}])
        self.nb.save_line("black", "e4 c6 d4 d5 exd5 cxd5")
        self.nb.save_line("black", "d4 Nf6 c4 e6")  # no note in this opening
        chapters = self.studies.build_chapters()
        self.assertEqual({(c["family"], c["chapter"]) for c in chapters},
                         {("Caro-Kann Defense", "Advance Variation"), ("Caro-Kann Defense", "Exchange Variation")})
        advance = next(c for c in chapters if c["chapter"] == "Advance Variation")
        self.assertIn("Advance", advance["pgn"])
        self.assertTrue(advance["pgn"].startswith("1. e4 c6 2. d4 d5 3. e5 Bf5"))

    def test_your_main_move_comes_first_and_a_mistake_is_a_side_variation(self):
        self.nb.save_line("black", "e4 c6 d4 d5 e5 c5")
        self.nb.save_line("black", "e4 c6 d4 d5 e5 Bf5")  # becomes the sideline (c5 is main)
        self.nb.save_line("black", "e4 c6 d4 d5 e5 e6", [{"ply": 6, "nags": [2], "comment": "blocks the bishop"}])
        advance = next(c for c in self.studies.build_chapters() if c["chapter"] == "Advance Variation")
        game = chess.pgn.read_game(io.StringIO(advance["pgn"]))
        after_e5 = list(game.mainline())[4]
        self.assertEqual([v.san() for v in after_e5.variations], ["c5", "Bf5", "e6"])
        self.assertIn("blocks the bishop", after_e5.variations[2].comment)
        self.assertEqual(after_e5.variations[2].nags, {2})

    def test_a_transposed_note_is_written_once_and_pointed_to_after(self):
        self.nb.save_line("black", "d4 Nf6 c4 e6 Nc3 Bb4", [{"ply": 6, "comment": "pin"}])
        self.nb.save_line("black", "c4 e6 Nc3 Nf6 d4 Bb4")
        texts = " ".join(c["pgn"] for c in self.studies.build_chapters())
        self.assertEqual(texts.count("pin"), 1)
        self.assertIn("Same position as in", texts)

    def test_sync_makes_the_study_updates_in_place_and_leaves_unchanged_ones(self):
        self.nb.save_line("black", "e4 c6 d4 d5 e5 Bf5", [{"ply": 6, "comment": "one"}])
        first = self.sync()
        self.assertTrue(first["ok"], first)
        self.assertEqual((first["created_studies"], first["created"]), (1, 1))
        [(sid, study)] = self.fake.studies.items()
        self.assertEqual(study["name"], "Caro-Kann Defense analysis")
        # The empty "Chapter 1" a new study comes with is gone.
        self.assertEqual([c["name"] for c in study["chapters"].values()], ["Advance Variation"])
        again = self.sync()
        self.assertEqual((again["unchanged"], again["created"], again["updated"]), (1, 0, 0))
        self.nb.save_line("black", "e4 c6 d4 d5 e5 Bf5 Nf3 e6", [{"ply": 8, "comment": "two"}])
        third = self.sync()
        self.assertEqual(third["updated"], 1)
        [chapter] = study["chapters"].values()
        self.assertIn("two", chapter["pgn"])
        self.assertEqual(sum(1 for m, p in self.fake.calls if p == "/api/study"), 1)
        listed = self.studies.list_studies()
        self.assertEqual(listed["studies"][0]["chapters"][0]["chapter"], "Advance Variation")

    def test_a_chapter_deleted_on_lichess_is_made_again(self):
        self.nb.save_line("black", "e4 c6 d4 d5 e5 Bf5", [{"ply": 6, "comment": "one"}])
        self.sync()
        [study] = self.fake.studies.values()
        study["chapters"].clear()
        self.nb.save_line("black", "e4 c6 d4 d5 e5 Bf5", [{"ply": 6, "comment": "changed"}])
        result = self.sync()
        self.assertTrue(result["ok"], result)
        self.assertEqual(result["created"], 1)
        self.assertEqual([c["name"] for c in study["chapters"].values()], ["Advance Variation"])

    def test_a_refused_token_is_explained_and_nothing_is_recorded(self):
        self.nb.save_line("black", "e4 c6 d4 d5 e5 Bf5", [{"ply": 6, "comment": "one"}])
        self.fake.refuse = 401
        result = self.sync()
        self.assertFalse(result["ok"])
        self.assertIn("study:write", result["message"])
        self.assertEqual(self.studies.list_studies()["studies"], [])
        self.assertFalse(self.studies.last_sync()["ok"])

    def test_a_save_during_a_sync_is_sent_by_that_sync(self):
        self.nb.save_line("black", "e4 c6 d4 d5 e5 Bf5", [{"ply": 6, "comment": "one"}])
        fake = self.fake
        nb = self.nb
        studies = self.studies
        saved_during = {"done": False}
        original = fake.handler

        def handler(request):
            # While the first chapter is being sent, another save comes in
            # and asks for a sync of its own.
            if not saved_during["done"] and request.url.path.endswith("/import-pgn"):
                saved_during["done"] = True
                nb.save_line("black", "e4 c6 d4 d5 e5 Bf5", [{"ply": 6, "comment": "two"}])
                self.assertTrue(studies.sync(client=fake.client(), token="t")["busy"])
            return original(request)

        client = httpx.Client(transport=httpx.MockTransport(handler))
        self.studies.sync(client=client, token="t")
        [study] = fake.studies.values()
        [chapter] = study["chapters"].values()
        self.assertIn("two", chapter["pgn"])

    def test_a_full_study_goes_on_in_a_second_one_without_a_duplicate(self):
        # Lichess keeps 64 chapters a study (here 2). A new study comes with
        # an empty "Chapter 1", which counts until it is removed.
        self.fake.max_chapters = 2
        self.studies.MAX_CHAPTERS = 2
        self.nb.save_line("black", "e4 c6 d4 d5 e5 Bf5", [{"ply": 6, "comment": "one"}])
        self.nb.save_line("black", "e4 c6 d4 d5 exd5 cxd5")
        self.nb.save_line("black", "e4 c6 Nc3 d5 Nf3 Bg4")
        result = self.sync()
        self.assertTrue(result["ok"], result)
        names = sorted(s["name"] for s in self.fake.studies.values())
        self.assertEqual(names, ["Caro-Kann Defense analysis", "Caro-Kann Defense analysis 2"])
        chapters = [c["name"] for s in self.fake.studies.values() for c in s["chapters"].values()]
        self.assertEqual(len(chapters), 3, chapters)
        self.assertNotIn("Chapter 1", chapters)
        again = self.sync()
        self.assertEqual((again["created"], again["created_studies"], again["unchanged"]), (0, 0, 3))

    def test_a_chapter_lichess_refuses_makes_no_new_study(self):
        # Lichess's study ids can't be deleted through its API: a refused PGN
        # must never be taken for a study deleted on Lichess.
        self.nb.save_line("black", "e4 c6 d4 d5 e5 Bf5", [{"ply": 6, "comment": "one"}])
        self.assertTrue(self.sync()["ok"])
        self.fake.bad_pgn = "refused"
        self.nb.save_line("black", "e4 c6 d4 d5 e5 Bf5", [{"ply": 6, "comment": "refused"}])
        result = self.sync()
        self.assertFalse(result["ok"])
        self.assertIn("Invalid PGN", result["message"])
        self.assertEqual(len(self.fake.studies), 1)
        self.assertEqual(len(self.studies.list_studies()["studies"][0]["chapters"]), 1)
        # A new chapter Lichess refuses makes no study either.
        self.nb.save_line("black", "e4 c6 d4 d5 exd5 cxd5", [{"ply": 6, "comment": "refused too"}])
        self.sync()
        self.assertEqual(len(self.fake.studies), 1)

    def test_a_study_deleted_on_lichess_is_made_again_once(self):
        self.nb.save_line("black", "e4 c6 d4 d5 e5 Bf5", [{"ply": 6, "comment": "one"}])
        self.nb.save_line("black", "e4 c6 d4 d5 exd5 cxd5", [{"ply": 6, "comment": "x"}])
        self.sync()
        self.fake.studies.clear()
        self.nb.save_line("black", "e4 c6 d4 d5 e5 Bf5", [{"ply": 6, "comment": "two"}])
        result = self.sync()
        self.assertTrue(result["ok"], result)
        self.assertEqual(len(self.fake.studies), 1)
        [study] = self.fake.studies.values()
        self.assertEqual(sorted(c["name"] for c in study["chapters"].values()),
                         ["Advance Variation", "Exchange Variation"])
        self.assertEqual(len(self.studies.list_studies()["studies"]), 1)

    def test_with_no_notes_a_missing_token_is_no_failure(self):
        # Every repertoire save runs the sync: someone who never wrote a note
        # (and has no token) must not get "Opening studies: No Lichess token"
        # in red under Your notes.
        self.nb.save_line("black", "e4 c6 d4 d5 e5 Bf5")
        result = self.studies.sync(client=self.fake.client(), token="")
        self.assertTrue(result["ok"], result)
        self.assertTrue(self.studies.last_sync()["ok"])
        self.assertEqual(self.fake.calls, [])

    def test_without_a_token_nothing_is_sent(self):
        self.nb.save_line("black", "e4 c6 d4 d5 e5 Bf5", [{"ply": 6, "comment": "one"}])
        result = self.studies.sync(client=self.fake.client(), token="")
        self.assertFalse(result["ok"])
        self.assertEqual(self.fake.calls, [])

    def test_lines_removed_from_the_repertoire_take_their_chapter_away(self):
        self.nb.save_line("black", "e4 c6 d4 d5 e5 Bf5", [{"ply": 6, "comment": "one"}])
        exchange = self.nb.save_line("black", "e4 c6 d4 d5 exd5 cxd5")["branch"]
        self.sync()
        self.rep.delete_repertoire_branch(exchange["id"])
        result = self.sync()
        self.assertEqual(result["deleted"], 1)
        [study] = self.fake.studies.values()
        self.assertEqual([c["name"] for c in study["chapters"].values()], ["Advance Variation"])


class NotebookApiTests(Base):
    def setUp(self):
        super().setUp()
        import main
        self.main = importlib.reload(main)
        self.ctx = TestClient(self.main.app)
        self.client = self.ctx.__enter__()

    def tearDown(self):
        self.ctx.__exit__(None, None, None)
        super().tearDown()

    def test_save_then_read_notes_and_annotate(self):
        res = self.client.post("/api/notebook/save", json={
            "color": "black", "moves_san": "e4 c6 d4 d5",
            "notes": [{"ply": 4, "comment": "the point", "nags": [1],
                       "shapes": [{"orig": "d7", "dest": "d5", "brush": "green"}]}]})
        self.assertEqual(res.status_code, 200, res.text)
        self.assertEqual(res.json()["branch"]["name"], "Caro-Kann Defense")
        notes = self.client.get("/api/notebook/notes?color=black").json()["notes"]
        self.assertEqual(notes[0]["comment"], "the point")
        res = self.client.post("/api/notebook/annotate-pgn", json={"color": "black", "pgn": "1. e4 c6 2. d4 d5 *"})
        self.assertIn("the point", res.json()["pgn"])
        res = self.client.put("/api/notebook/notes", json={
            "color": "black", "fen_before": notes[0]["epd_before"] + " 0 1", "uci": "d7d5"})
        self.assertEqual(res.json(), {"note": None})

    def test_bad_input_is_refused(self):
        self.assertEqual(self.client.post("/api/notebook/save", json={
            "color": "black", "moves_san": "e4 e4"}).status_code, 400)
        self.assertEqual(self.client.put("/api/notebook/notes", json={
            "color": "white", "fen_before": "not a fen at all", "uci": "e2e4"}).status_code, 400)
        self.assertEqual(self.client.post("/api/notebook/save", json={
            "color": "black", "moves_san": "e4", "notes": [{"ply": 0}]}).status_code, 422)

    def test_a_line_too_long_with_a_note_on_its_end_is_explained(self):
        # A note past ply 400 was refused by the request's own checks (422,
        # which the box can only show as "Couldn't save."), not with the
        # sentence that says how long a line may be.
        moves = " ".join(["Nf3 Nf6 Ng1 Ng8"] * 100 + ["e4", "e5"])
        res = self.client.post("/api/notebook/save", json={
            "color": "white", "moves_san": moves, "notes": [{"ply": 402, "comment": "late"}]})
        self.assertEqual(res.status_code, 400, res.text)
        self.assertIn("at most", res.json()["detail"])

    def test_studies_list_answers_with_nothing_made(self):
        self.assertEqual(self.client.get("/api/notebook/studies").json(), {"studies": [], "last_sync": None})


if __name__ == "__main__":
    unittest.main()
