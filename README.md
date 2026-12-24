# Daily Tutor

One real, human-written piece a day: read it, write what you remember, and get
asked again days and months later. Deployed at
[ericspencer.us/tutor](https://ericspencer.us/tutor) via GitHub Pages.

No model-generated article text ever appears on the site. The optional tutor
only asks questions about the reader's own note.

## The loop

1. **Read.** Weekdays get pieces of 40 minutes or less; longer ones wait for
   the weekend. Public-domain pieces open on the site, keep your place, and work
   offline. The rest link to the source.
2. **Note.** Write what it said, from memory.
3. **Question** (optional). A model asks up to three questions about the note.
4. **Recall.** The note comes back after 2, 7, 21, 60 and 180 days.

Notes live in the browser (`localStorage`); Settings has export and import.

## Files

| Path | |
| --- | --- |
| `site/library.json` | the pieces |
| `site/schedule.json` | which piece is on which day |
| `site/texts/`, `site/texts.json` | public-domain texts, and where each was copied from |
| `site/src/` | the page |
| `site/config.json` | site URL and Worker URL |
| `worker/` | the Cloudflare Worker |

The page picks the day from the reader's clock, so a late build is harmless.

## Develop

```sh
python3 site/generate.py && python3 -m http.server -d site/dist
python3 -m unittest discover -s site -p 'test_*.py'
node --test 'worker/*.test.mjs'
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

## Tutor

Off until the reader chooses one.

**A model on this computer.** Any OpenAI-compatible server on `localhost`, such
as Ollama or LM Studio. The page's content policy allows no other destination
except the Worker, which this mode never calls. Ollama must be told to accept
the site:

```sh
OLLAMA_ORIGINS=https://ericspencer.us ollama serve
```

Use Chrome or Firefox; Safari does not let a secure page call `localhost`.

**Cloudflare Workers AI.** Hidden until a Worker is deployed:

```sh
cd worker && npx wrangler deploy
```

Put the URL it prints in `ai_endpoint` in `site/config.json`. The Worker stores
and logs nothing, answers only the origins in `ALLOWED_ORIGINS`, and allows 10
questions a minute per address. The origin check stops other sites, not scripts:
on a paid Workers plan, watch usage.
