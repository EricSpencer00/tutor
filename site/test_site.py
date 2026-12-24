import json
import re
import subprocess
import sys
import unittest
from datetime import date, timedelta
from pathlib import Path
from unittest.mock import call, patch


SITE_DIR = Path(__file__).parent
sys.path.insert(0, str(SITE_DIR))

import calendar_feed  # noqa: E402
import generate  # noqa: E402
import import_text  # noqa: E402
import schedule  # noqa: E402
import verify_links  # noqa: E402


class LibraryContractTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.library = json.loads((SITE_DIR / "library.json").read_text())

    def test_every_piece_has_unique_curated_fields(self):
        pieces = self.library["pieces"]
        ids = [piece["id"] for piece in pieces]
        self.assertEqual(len(ids), len(set(ids)))
        for piece in pieces:
            for field in ("id", "title", "author", "year", "source", "url", "topic"):
                self.assertTrue(piece.get(field), f"{piece.get('id')} missing {field}")
            self.assertRegex(piece["id"], r"^[a-z0-9]+(-[a-z0-9]+)*$")
            self.assertIn(piece["minutes"], range(1, 241), piece["id"])
            self.assertTrue(bool(piece.get("why")) != bool(piece.get("quote")), f"{piece['id']} needs a why or a quote")
            self.assertTrue(piece["url"].startswith(("http://", "https://")))
            if "fallback_url" in piece:
                self.assertTrue(piece["fallback_url"].startswith("https://"))
                self.assertNotEqual(piece["url"], piece["fallback_url"])

    def test_quotes_are_verbatim(self):
        for piece in self.library["pieces"]:
            if "quote" in piece:
                text = (SITE_DIR / "texts" / f"{piece['id']}.html").read_text()
                self.assertIn(" ".join(piece["quote"].split()), " ".join(import_text.plain(text).split()), piece["id"])

    def test_texts_belong_to_pieces_and_are_plain(self):
        ids = {piece["id"] for piece in self.library["pieces"]}
        specs = json.loads((SITE_DIR / "texts.json").read_text())
        files = {path.stem: path.read_text() for path in (SITE_DIR / "texts").glob("*.html")}
        self.assertEqual(set(files), set(specs))
        self.assertLessEqual(set(files), ids)
        for name, text in files.items():
            self.assertLessEqual(set(re.findall(r"<[^>]*>", text)),
                                 {"<p>", "</p>", "<h2>", "</h2>", "<em>", "</em>", "<br>"}, name)

    def test_blocked_sources_declare_verified_fallbacks(self):
        expected = {
            "dyson-birds-frogs": "https://web.archive.org/web/20110304104413/http://www.ams.org/notices/200902/rtx090200212p.pdf",
            "gowers-two-cultures": "https://www.maths.tcd.ie/~bnick/Gowers.pdf",
        }
        pieces = {piece["id"]: piece for piece in self.library["pieces"]}
        for piece_id, fallback in expected.items():
            piece = pieces[piece_id]
            self.assertEqual(generate.reading_url(piece), fallback)
            self.assertIn(fallback, verify_links.source_urls(piece))


class FetchRetryTests(unittest.TestCase):
    def test_transient_transport_failure_is_retried(self):
        success = b"%PDF-1.7\n__META__200|https://example.test/work.pdf|application/pdf"
        failed = subprocess.CompletedProcess([], 0, stdout=b"", stderr=b"")
        recovered = subprocess.CompletedProcess([], 0, stdout=success, stderr=b"")
        with patch.object(
            verify_links.subprocess,
            "run",
            side_effect=[failed, recovered],
        ) as run, patch.object(verify_links.time, "sleep") as sleep:
            result = verify_links.fetch("https://example.test/work.pdf")

        self.assertEqual(result, (200, "https://example.test/work.pdf", "application/pdf", b"%PDF-1.7"))
        self.assertEqual(run.call_count, 2)
        sleep.assert_called_once_with(0.25)

    def test_permanent_not_found_is_not_retried(self):
        response = b"not found\n__META__404|https://example.test/work|text/html"
        completed = subprocess.CompletedProcess([], 0, stdout=response, stderr=b"")
        with patch.object(verify_links.subprocess, "run", return_value=completed) as run:
            result = verify_links.fetch("https://example.test/work")

        self.assertEqual(result, (404, "https://example.test/work", "text/html", b"not found"))
        run.assert_called_once()


class SourceFallbackTests(unittest.TestCase):
    def setUp(self):
        self.piece = {
            "id": "example",
            "title": "Example Work",
            "author": "Ada Example",
            "url": "https://canonical.example/work.pdf",
            "fallback_url": "https://archive.example/work.pdf",
        }

    def test_healthy_canonical_source_stays_preferred(self):
        with patch.object(
            verify_links,
            "fetch",
            return_value=(200, self.piece["url"], "application/pdf", b"%PDF-1.7"),
        ) as fetch:
            _, verdict, detail = verify_links.check(self.piece)

        self.assertEqual(verdict, "OK")
        self.assertNotIn("fallback", detail)
        self.assertEqual(fetch.call_args_list, [call(self.piece["url"])])

    def test_failed_canonical_source_uses_fallback(self):
        def fake_fetch(url):
            if url == self.piece["url"]:
                return 403, url, "text/html", b"blocked"
            return 200, url, "application/pdf", b"%PDF-1.7"

        with patch.object(verify_links, "fetch", side_effect=fake_fetch) as fetch:
            _, verdict, detail = verify_links.check(self.piece)

        self.assertEqual(verdict, "OK")
        self.assertIn("fallback verified", detail)
        self.assertEqual(
            fetch.call_args_list,
            [call(self.piece["url"]), call(self.piece["fallback_url"])],
        )

    def test_failed_sources_remain_a_failure(self):
        with patch.object(
            verify_links,
            "fetch",
            return_value=(404, self.piece["url"], "text/html", b"not found"),
        ):
            _, verdict, detail = verify_links.check(self.piece)

        self.assertEqual(verdict, "DEAD")
        self.assertIn("all sources failed", detail)


class GeneratedPageTests(unittest.TestCase):
    def test_fallback_is_used_in_the_generated_reader_link(self):
        piece = next(piece for piece in generate.PIECES if piece["id"] == "dyson-birds-frogs")
        page = generate.render_page(piece, date(2026, 9, 20))

        self.assertIn(f'href="{piece["fallback_url"]}"', page)
        self.assertNotIn(f'href="{piece["url"]}"', page)

    def test_page_data_cannot_close_its_script(self):
        self.assertNotIn("</script", generate.json_script({"x": "</script><b>"}))


class ScheduleTests(unittest.TestCase):
    def setUp(self):
        self.start, self.ids = schedule.load()
        self.pieces = {piece["id"]: piece for piece in generate.PIECES}

    def planned(self):
        """Days chosen by the planner, not carried over from the old rotation."""
        first = date(2026, 12, 25)
        return [(self.start + timedelta(days=i), self.pieces[pid])
                for i, pid in enumerate(self.ids) if self.start + timedelta(days=i) >= first]

    def test_every_scheduled_piece_exists(self):
        self.assertLessEqual(set(self.ids), set(self.pieces))

    def test_weekdays_are_short_and_repeats_are_far_apart(self):
        for day, piece in self.planned():
            if day.weekday() < 5:
                self.assertLessEqual(piece["minutes"], schedule.WEEKDAY_MINUTES, day)
        planned = [piece["id"] for _, piece in self.planned()]
        for i, pid in enumerate(planned):
            self.assertNotIn(pid, planned[i + 1:i + 45])

    def test_growing_the_library_does_not_move_days_already_given_out(self):
        now = date(2027, 2, 1)
        extra = {**generate.PIECES[0], "id": "new-piece", "author": "New", "minutes": 5}
        ids = schedule.replan(self.start, self.ids, generate.PIECES + [extra], now)
        locked = (now - self.start).days + schedule.LOCKED_DAYS + 1
        self.assertEqual(ids[:locked], self.ids[:locked])
        self.assertIn("new-piece", ids[locked:locked + 14])

    def test_build_carries_on_past_the_end_of_the_file(self):
        self.assertIn(generate.pick_piece(self.start + timedelta(days=len(self.ids) + 30)), generate.PIECES)


class CalendarTests(unittest.TestCase):
    def setUp(self):
        day = date(2026, 12, 28)
        piece = {"title": "Commas, semis; and \\", "author": "Zoë", "year": 1900, "minutes": 5, "quote": "é" * 200}
        self.days = [(day, piece), (day + timedelta(days=1), piece)]

    def feed(self, hour=None):
        return calendar_feed.feed(self.days, "https://example.test/", date(2026, 12, 28), hour)

    def test_lines_are_crlf_and_at_most_75_octets(self):
        text = self.feed(7)
        self.assertNotRegex(text, r"(?<!\r)\n")
        for line in text.split("\r\n"):
            self.assertLessEqual(len(line.encode()), 75)

    def test_events_are_unique_and_escaped(self):
        unfolded = self.feed().replace("\r\n ", "")
        self.assertEqual(len(set(re.findall(r"UID:.*", unfolded))), 2)
        self.assertIn("SUMMARY:Commas\\, semis\\; and \\\\", unfolded)
        self.assertIn("DTSTART;VALUE=DATE:20261228\r\nDTEND;VALUE=DATE:20261229", unfolded)
        self.assertNotIn("VTIMEZONE", unfolded)

    def test_timed_events_carry_their_zone(self):
        text = self.feed(7)
        self.assertIn("BEGIN:VTIMEZONE", text)
        self.assertIn("DTSTART;TZID=America/Chicago:20261228T070000\r\nDURATION:PT10M", text)


if __name__ == "__main__":
    unittest.main()
