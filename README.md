# Daily Tutor

One real, human-written piece a day. Deployed at
[ericspencer.us/tutor](https://ericspencer.us/tutor) via GitHub Pages.

No model-generated text appears on the site, and the site calls no model.

## Files

| Path | |
| --- | --- |
| `site/library.json` | the pieces |
| `site/schedule.json` | which piece is on which day |
| `site/texts/`, `site/texts.json` | public-domain texts, and where each was copied from |
| `site/src/` | the page |
| `site/config.json` | site URL |

The page picks the day from the reader's clock, so a late build is harmless.

## Develop

```sh
python3 site/generate.py && python3 -m http.server -d site/dist
python3 -m unittest discover -s site -p 'test_*.py'
node site/e2e.mjs                  # needs playwright
```

## Adding a piece

Add an object to `pieces` in `site/library.json`: `id` (unique, kebab-case),
`title`, `author`, `year`, `source`, `url`, `topic`, `minutes`, and one of

- `why`: a sentence or two on what the reader gets out of it, written by a
  person, not generated; or
- `quote`: a verbatim passage. Tests check it against the text in `site/texts/`.

If the canonical host blocks automated readers, add `fallback_url` with an exact
alternate copy; the page links to that copy.

To host a public-domain text, add its source and start and end markers to
`site/texts.json` and run `python3 site/import_text.py`.

Then run `python3 site/schedule.py`. It keeps every day through a week from
now and plans the rest again with the new piece in it.

## Calendar

Settings has subscribe links. `calendar/all-day.ics` and `calendar/05.ics` to
`calendar/22.ics` (the hour, Chicago time) each cover the next 90 days.
