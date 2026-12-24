#!/usr/bin/env python3
"""Import public-domain texts into site/texts/ from the sources in texts.json.

Each spec names a page (or several), the first words of the work, and the first
words after it. The words are copied unchanged; only page furniture (page
numbers, footnote marks, navigation) is dropped.

    python3 site/import_text.py            # import everything missing
    python3 site/import_text.py ID ...     # re-import some
"""
import html
import json
import re
import subprocess
import sys
from html.parser import HTMLParser
from pathlib import Path

ROOT = Path(__file__).parent
SPECS = ROOT / "texts.json"
TEXTS = ROOT / "texts"
UA = "Mozilla/5.0 (compatible; text-import)"

BLOCKS = {"p", "h1", "h2", "h3", "h4", "h5", "h6", "li", "blockquote", "div", "pre", "dd", "dt", "td", "center", "section"}
HEADINGS = {"h1", "h2", "h3", "h4", "h5", "h6"}
EMPHASIS = {"i", "em"}
VOID = {"br", "hr", "img", "link", "meta", "input", "wbr", "area", "col"}
SKIP_TAGS = {"style", "script", "head", "table", "sup", "figure"}
SKIP_CLASS = re.compile(
    r"pagenum|\bpagen|ws-noexport|reference|mw-editsection|noprint|licenseContainer|"
    r"\bfootnote|fnanchor|headertemplate|wst-header|catlinks|\bfigcenter|sister|toc\b", re.I)


class Blocks(HTMLParser):
    """Flatten a page to [(kind, inline_html)], where kind is 'p' or 'h'."""

    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.out, self.buf, self.stack = [], [], []
        self.skip = 0
        self.kind = "p"
        self.em = 0

    def flush(self):
        text = re.sub(r"\s+", " ", "".join(self.buf)).strip()
        text = re.sub(r"<em>\s*</em>", "", text).replace("\ufeff", "")
        text = re.sub(r"\s*(<br>\s*)+$|^(\s*<br>)+\s*", "", text)
        if re.sub(r"<[^>]+>|\s", "", text):
            self.out.append((self.kind, text))
        self.buf = []

    def handle_starttag(self, tag, attrs):
        attrs = dict(attrs)
        if tag in VOID:
            if tag == "br" and not self.skip:
                self.buf.append("<br>")
            return
        hide = tag in SKIP_TAGS or tag not in ("html", "body") and SKIP_CLASS.search((attrs.get("class") or "") + " " + (attrs.get("id") or ""))
        self.stack.append((tag, bool(hide)))
        if hide:
            self.skip += 1
        if self.skip:
            return
        if tag in BLOCKS:
            self.close_em()
            self.flush()
            self.kind = "h" if tag in HEADINGS else "p"
        elif tag in EMPHASIS:
            if not self.em:
                self.buf.append("<em>")
            self.em += 1

    def close_em(self):
        if self.em:
            self.buf.append("</em>")
            self.em = 0

    def handle_endtag(self, tag):
        if not any(t == tag for t, _ in self.stack):
            return
        while self.stack:
            t, hidden = self.stack.pop()
            if hidden:
                self.skip -= 1
            elif not self.skip:
                if t in BLOCKS:
                    self.close_em()
                    self.flush()
                    self.kind = "p"
                elif t in EMPHASIS and self.em:
                    self.em -= 1
                    if not self.em:
                        self.buf.append("</em>")
            if t == tag:
                break

    def handle_data(self, data):
        if not self.skip:
            self.buf.append(html.escape(data, quote=False))


def fetch(url):
    return subprocess.run(
        ["curl", "-sSfL", "--retry", "3", "--retry-delay", "5", "-A", UA, url],
        capture_output=True, check=True, timeout=180,
    ).stdout.decode("utf-8")


def blocks(page):
    parser = Blocks()
    parser.feed(page)
    parser.flush()
    return parser.out


def plain(fragment):
    return html.unescape(re.sub(r"<[^>]+>", "", fragment.replace("<br>", " ")))


def cut(items, start, until, label):
    """Keep from the block starting with `start` up to, not including, the one starting with `until`."""
    texts = [" ".join(plain(t).split()) for _, t in items]
    first = next((i for i, t in enumerate(texts) if t.startswith(start)), None)
    if first is None:
        raise SystemExit(f"{label}: start marker not found: {start!r}")
    last = next((i for i, t in enumerate(texts) if i > first and t.startswith(until)), None)
    if last is None:
        raise SystemExit(f"{label}: end marker not found: {until!r}")
    return items[first:last]


def build(piece_id, spec):
    out = []
    for part in spec["parts"]:
        kept = cut(blocks(fetch(part["url"])), part["start"], part["until"], piece_id)
        if part.get("heading"):
            out.append(("h", html.escape(part["heading"])))
        out.extend(kept)
    drop = [re.compile(p) for p in spec.get("drop", [])]
    strip = [re.compile(p) for p in spec.get("strip", [])]
    lines = []
    for kind, text in out:
        if any(d.search(plain(text)) for d in drop):
            continue
        for pattern in strip:
            text = pattern.sub("", text)
        lines.append(f"<h2>{text}</h2>" if kind == "h" else f"<p>{text}</p>")
    return "\n".join(lines) + "\n"


def main():
    specs = json.loads(SPECS.read_text())
    TEXTS.mkdir(exist_ok=True)
    wanted = sys.argv[1:] or [i for i in specs if not (TEXTS / f"{i}.html").exists()]
    for piece_id in wanted:
        text = build(piece_id, specs[piece_id])
        (TEXTS / f"{piece_id}.html").write_text(text)
        print(f"{piece_id}: {len(plain(text).split())} words")


if __name__ == "__main__":
    main()
