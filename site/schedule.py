#!/usr/bin/env python3
"""Which piece belongs to which day.

schedule.json is the record: a start date and one piece id per day. Days up to
a week ahead never change once written, so a link, a note, or a calendar entry
keeps meaning the same thing when the library grows.

    python3 site/schedule.py     # after editing library.json
"""
import json
from datetime import date, datetime, timedelta, timezone
from pathlib import Path
from zoneinfo import ZoneInfo

ROOT = Path(__file__).parent
SCHEDULE = ROOT / "schedule.json"
ZONE = ZoneInfo("America/Chicago")
LOCKED_DAYS = 7
AHEAD_DAYS = 400
WEEKDAY_MINUTES = 40   # anything longer waits for a weekend

FIELDS = {
    "Computing": "software", "Software engineering": "software", "Programming": "software",
    "Programming languages": "software", "Systems design": "software", "Distributed systems": "software",
    "Networking": "software", "Security": "software", "Reliability": "software",
    "Ubiquitous computing": "software", "Artificial intelligence": "ai", "Machine learning": "ai",
    "Mathematics": "maths", "Computability": "maths", "Logic": "maths", "Information theory": "maths",
    "Statistics": "maths", "Economics": "society", "Sociology": "society", "History": "society",
    "Organizations": "society", "Literature": "letters", "Writing": "letters", "Fiction": "letters",
    "Satire": "letters", "Linguistics": "letters", "Philosophy": "philosophy",
    "Philosophy of mind": "philosophy", "Science": "science", "Physics": "science",
    "Chemistry": "science", "Biology": "life", "Nature": "life", "Natural history": "life",
    "Environmental science": "life", "Geology": "science", "Medicine": "life",
}


def field(piece):
    return FIELDS.get(piece["topic"], piece["topic"])


def extend(ids, start, pieces, until):
    """Add days to `ids` until it covers `until`. Deterministic."""
    ids = list(ids)
    by_id = {p["id"]: p for p in pieces}
    order = {p["id"]: i for i, p in enumerate(pieces)}
    last = {pid: i for i, pid in enumerate(ids)}
    while start + timedelta(days=len(ids)) <= until:
        n = len(ids)
        weekend = (start + timedelta(days=n)).weekday() >= 5
        pool = [p for p in pieces if (p["minutes"] > WEEKDAY_MINUTES) == weekend] or pieces
        # Longest unseen first; among those, avoid recent subjects and authors.
        pool = sorted(pool, key=lambda p: (last.get(p["id"], -1), order[p["id"]] * 37 % 101))[:12]
        recent = [by_id[i] for i in ids[-7:] if i in by_id]
        fields = [field(p) for p in recent[-3:]]
        authors = {p["author"] for p in recent}
        pick = min(enumerate(pool), key=lambda t: (
            t[1]["author"] in authors, fields.count(field(t[1])), t[0]))[1]
        last[pick["id"]] = n
        ids.append(pick["id"])
    return ids


def load():
    data = json.loads(SCHEDULE.read_text())
    return date.fromisoformat(data["start"]), data["ids"]


def today():
    return datetime.now(timezone.utc).astimezone(ZONE).date()


def replan(start, ids, pieces, now):
    """Keep every day through a week from now; plan the rest from the current library."""
    keep = ids[:(now - start).days + LOCKED_DAYS + 1]
    return extend(keep, start, pieces, now + timedelta(days=AHEAD_DAYS))


def main():
    pieces = json.loads((ROOT / "library.json").read_text())["pieces"]
    start, ids = load()
    ids = replan(start, ids, pieces, today())
    SCHEDULE.write_text(json.dumps({"start": start.isoformat(), "ids": ids}, indent=0) + "\n")
    print(f"{start} to {start + timedelta(days=len(ids) - 1)}: {len(ids)} days")


if __name__ == "__main__":
    main()
