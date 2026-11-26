# prick-review

The look and the behaviour of the three pages about prick-lang
(prick-lang-overview, prick-design-review, prick-language-review).
`prick-review.html` is the reference page: take its style block and its two
scripts as they are and replace the content of `nav` and `main`. The rules
the pages follow are in `.claude/rules/artifact-format.md`

Look: a plain reference page. Sticky section nav on the left with the
section number in mono, system sans for text and mono for code, teal
accent, light and dark theme from colour tokens on `:root`. Tables in a
`div.tw` that scrolls on its own. Status labels are `span.chip` with
`ok`, `part` or `miss`. Blocks: `div.note`, `div.quote` with a
`span.src` naming the file, `p.sug` for the suggestions of a section,
`p.lede`, `div.facts`

Scripts: the first wraps words with a hyphen or slash in `span.nb` so
lines break at whitespace only. The last is the comment script; set
`NAME` on its first line to the name of the artifact, and keep the
`LABELS` table complete: every chip text of the page, in lower case, with
one sentence that explains it. Block classes with text of their own
besides p, li and table rows go into the selector in `scan()` and into
the hover rule of `.pc`

Tools in `tools/` (they need google-chrome): `ids.py NAME DIR` writes the
item ids of a page as the comment script computes them, `links.py NAME`
turns "section N" into links, `takescript.py NAME [BLOCKS]` copies the
comment CSS and script from another artifact while keeping NAME, LABELS
and the selector
