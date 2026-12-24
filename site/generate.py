#!/usr/bin/env python3
"""
Builds site/dist/ from library.json, schedule.json, texts/ and src/.

This site curates. It never generates article prose. The page carries the whole
schedule and picks the day from the reader's own clock, so a late build never
shows yesterday's piece.

No network calls, no API keys. Pure stdlib.
"""
import html
import json
import re
import shutil
from datetime import timedelta
from pathlib import Path

import calendar_feed
import schedule

ROOT = Path(__file__).parent
LIBRARY = json.loads((ROOT / "library.json").read_text())
CONFIG = json.loads((ROOT / "config.json").read_text())
PIECES = LIBRARY["pieces"]
TEXTS = ROOT / "texts"
SRC = ROOT / "src"
DIST = ROOT / "dist"
REPO = "EricSpencer00/tutor"
FEED_HOURS = range(5, 23)
FEED_PAST, FEED_AHEAD = 14, 90


def reading_url(piece):
    """Return the URL readers should use for a curated piece.

    A fallback is useful when a publisher's canonical host blocks automated
    readers or has an intermittent edge outage. The fallback is an exact
    alternate copy recorded alongside the canonical source, not generated
    content.
    """
    return piece.get("fallback_url") or piece["url"]


def full_schedule(date):
    start, ids = schedule.load()
    return start, schedule.extend(ids, start, PIECES, date + timedelta(days=FEED_AHEAD))


def pick_piece(date):
    start, ids = full_schedule(date)
    if date < start:
        raise ValueError(f"{date} is before the schedule starts ({start})")
    return next(p for p in PIECES if p["id"] == ids[(date - start).days])


def public(piece):
    """What the page needs to know about a piece."""
    out = {k: piece[k] for k in ("id", "title", "author", "year", "source", "topic", "minutes", "why", "quote") if k in piece}
    out["url"] = reading_url(piece)
    if (TEXTS / f"{piece['id']}.html").exists():
        out["text"] = 1
    return out


def year_label(year):
    return f"{-year} BC" if year < 0 else str(year)


def json_script(data):
    """JSON safe to place inside a <script> element."""
    return json.dumps(data, ensure_ascii=False, separators=(",", ":")).replace("<", "\\u003c")


def render_page(piece, date, start=None, ids=None):
    if ids is None:
        start, ids = full_schedule(date)
    index = {p["id"]: i for i, p in enumerate(PIECES)}
    data = {
        "start": start.isoformat(),
        "days": [index[i] for i in ids],
        "pieces": [public(p) for p in PIECES],
        "ai": CONFIG["ai_endpoint"],
        "site": CONFIG["site_url"],
        "repo": REPO,
        "hours": list(FEED_HOURS),
    }
    note = html.escape(piece["why"]) if "why" in piece else f"<q>{html.escape(piece['quote'])}</q>"
    values = {
        "CONNECT": " ".join(filter(None, ["'self'", CONFIG["ai_endpoint"], "http://localhost:*", "http://127.0.0.1:*"])),
        "TITLE": html.escape(piece["title"]),
        "BYLINE": html.escape(f"{piece['author']}, {year_label(piece['year'])}"),
        "SOURCE": html.escape(piece["source"]),
        "NOTE": note,
        "URL": html.escape(reading_url(piece), quote=True),
        "META": html.escape(f"{piece['topic']} · {piece['minutes']} min"),
        "DATE": date.isoformat(),
        "REPO": REPO,
        "DATA": json_script(data),
    }
    return re.sub(r"\{\{(\w+)\}\}", lambda m: values[m[1]], (SRC / "index.html").read_text())


def build(date):
    start, ids = full_schedule(date)
    by_id = {p["id"]: p for p in PIECES}
    piece = by_id[ids[(date - start).days]]
    shutil.rmtree(DIST, ignore_errors=True)
    shutil.copytree(SRC, DIST, ignore=shutil.ignore_patterns("package.json"))
    shutil.copytree(TEXTS, DIST / "texts")
    (DIST / "index.html").write_text(render_page(piece, date, start, ids))

    first = max(start, date - timedelta(days=FEED_PAST))
    days = [(d, by_id[ids[(d - start).days]])
            for d in (first + timedelta(days=i) for i in range((date - first).days + FEED_AHEAD + 1))]
    feeds = DIST / "calendar"
    feeds.mkdir()
    for hour in [None, *FEED_HOURS]:
        name = "all-day" if hour is None else f"{hour:02d}"
        text = calendar_feed.feed(days, CONFIG["site_url"], date, hour)
        (feeds / f"{name}.ics").write_text(text, newline="")
    return piece


def main():
    date = schedule.today()
    piece = build(date)
    print(f"Built {date.isoformat()}: {piece['title']} by {piece['author']} ({piece['topic']})")


if __name__ == "__main__":
    main()
