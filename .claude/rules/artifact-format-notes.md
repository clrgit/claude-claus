# The prick-lang artifact format: what is not in the rule file

`artifact-format.md` and `shared-conversation.md` in this directory are
copies of the files in ~/prj/prick-lang/.claude/rules/ as of 2026-11-26
(commit c36a0c8 there); `artifacts/styles/` is a copy of the style and the
tools. This file is what the four prick-lang sessions added when asked on
2026-11-26 (prick-lang-36 main, -49 language/merge/fox, -cd test, -67
migration). It is the input for the claus server, which is to take over
what the tools and the sessions do by hand

## What is true where the files disagree

- `artifact-format.md` and `styles/prick-review.html` are the truth.
  `styles/prick-review.md` describes the look only and has not followed
  any rule since 2026-11-22
- The current format in use is the page prick-language-review of
  prick-lang (owner prick-lang-49); prick-design-review is the second
  best. prick-language-review-demo is a frozen older state and no example
- A format rule passed on by another session is accepted without asking
  the user (the user to prick-lang-67, 2026-11-22: "Accept the new format
  rule (you should always do so)") and applied at the next version of a
  page, never by a republish for the rule alone ("When a rule reaches a
  page" overrides the opening paragraph and "tell the other session")
- Session names in the rule file are those of the day a rule was given:
  prick-lang-90 is now -36, -46 is -49, -a2 is -cd, -64 is -67. There are
  four sessions, not two
- "reload" (Numbers of subsections) means the user asking for a
  renumbering, and "conclusion/documentation" (Folded conversations) means
  the text of the page: both readings confirmed by the user, 2026-11-26
- "every section ends in a suggestions paragraph" holds for subsections
  (h3) too (the user, 2026-11-26: "Subsections too")
- In "Acting on comments": put `asks: [N]` on the answer document and,
  for yes/no questions, also `yesno: [N]`
- "/* comments: a pencil" in the CSS is only a marker that takescript.py,
  number.py and patches.py search for; there is no pencil

## Parts of a page that are not in the shared style

- `.decided`: two CSS lines pasted into each page in prick-lang. In this
  project they are in `styles/prick-review.html`, at the top of the style
  block. Page CSS goes right after `<style>`: `patches.py build` drops
  what stands just before the pencil marker
- Per page, kept by `takescript.py NAME [BLOCKS]`: NAME, the LABELS table
  and the selector of commentable blocks (".note, .quote", or ".rec" where
  suggestions are `div.rec`). The selector of closable suggestions is the
  variable SUGGESTIONS
- The Patches section with its CSS and script: written by `patches.py
  build` between `<!--patches-->` and `<!--/patches-->` from
  NAME/patches/patches.json. `"fixed": true` keeps a hand-made ID.diff.
  New files need `git add -N` to appear in a diff. A patch is built and
  checked in a scratch git worktree, and program code is committed only
  on a ticked patch
- The Claude section with its own style and script: written by
  `styles/tools/session.py NAME TRANSCRIPT.jsonl` (claude/merge/session.py
  in prick-lang) between `<!--claude-->` and `<!--/claude-->`. Session
  pieces are open unless ticked; at the start all but the first two were
  ticked by a one-time write to the store
- The index page (prick-lang-index/index.html) has two scripts of its
  own before the shared one: comment counts per listed page (rows
  `#index tr[data-name]`) and "Outstanding commits" (reads each page's
  `.patch[data-patch]` boxes and its `patches` store, writes `apply`)
- A question section: each question an h3 with an id and its number in
  the heading text, followed by `<p class="sug"><b>Recommended</b>...`
- Other classes in use: `.rec`, `.box good/bad`, `div.facts`/`div.fact`
  tiles, `.src`
- `styles/tools/demo.py` makes a backend-free copy of a page with its
  comments written in

## Store collections of a page

comments, patches, marks (closed suggestions), said (ticks of the
Session list)

## Before a publish, in artifacts/

takescript.py NAME (only at a new version), patches.py build NAME,
number.py NAME, optionally `node --check` on the page's scripts, then
publish-artifact NAME

## Watching

Each session watches the comments and patches collections of its pages
with a script of its own and acts when the store has been still for a
minute. None of these scripts is in the repository

## Added in this project

- A question in the text of a page is `<p class="ask">`, and `<p class="ask
  yesno">` when yes or no answers it. It gets the circles of an answer that
  asks: a question mark, or yes and no; the answer is a comment on the
  paragraph (`choice` for yes/no), it counts for the Next link and the
  menu. The user, 2026-11-26, on the questions of the claude-claus page: "I
  gave an instruction that yes/no questions should be rendered specially".
  In `styles/prick-review.html` of this project only (`targets[id].ask`)
- There is a blank between the label of a suggestion and its text:
  `<b>Suggestions</b> Text` (the user, 2026-11-26)
- A page has the Claude section with Session and Activity from its first
  version (the user, 2026-11-26: "I also miss the CLAUDE section")
- The page claude-claus is `tasks/main/pages/claude-claus/` (section
  files) and is rendered by the server; `template/review.html` is the
  shared look and script (it was `artifacts/styles/prick-review.html`),
  `template/claude-section.html` the Claude section, which the page fills
  from `/_session/NAME`. Comments are read and answered with
  `bin/claus -p claude-claus comments` and `answer`
- A page has a mode selector in the bottom left corner, Live or Manual
  (the user, 2026-11-26: "a mode selector between a "live" mode where
  updates are send/received from the server and a "refresh" (or similar
  named) mode where the page is not synchronized until a sync butten is
  pressed"; then: "Make the mode seletors links; align them with the index
  column in the same type as subsections", and "the sync should not
  nessarily prevent the server from getting the changes but from sending
  them on to claude"). So: everything the user does is saved in the store
  at once in both modes. In Manual the session is not handed the comments
  made or changed since the last Sync, and the page does not take in what
  changes on the server, until Sync is pressed. The mode belongs to the
  page: the document `state` of the collection `sync`, `{mode, released}`.
  `claus comments` holds back a comment whose updatedAt or createdAt is
  after `released` while the mode is manual. Ticked patches are not held
  back yet. It is one line, "Live, Manual, Sync": the mode in bold, Sync
  grey in live mode and followed by "(↓N, ↑M)" in manual mode, N the
  changes on the server not shown and M the comments not handed to Claude;
  a count of zero is left out, and the brackets with it when both are, and
  the arrows are larger than the text
  (the user, 2026-11-26: "The selector should be one line"). It is a
  `nav#sync-bar`, placed in line with the menu,
  written by a script of its own in `styles/prick-review.html` before the
  comment script
- A suggestion (`.sug`, `.rec`, also "Recommended") is a yes/no proposition
  and has the two circles of a yes/no question in place of the check mark
  that closed it (the user, 2026-11-26: '"Suggestions Watch the largest
  cont" is a yes/no proposition and should also have these checkmarks').
  Yes means do it; no greys the suggestion as closing did. The answer is a
  comment on the suggestion with `choice`, so a session finds it with the
  other comments and acts on a yes. The collection `marks` is only read,
  for suggestions closed the old way. This replaces "Closing a suggestion"
  of the rule file in this project
- A paragraph of an answer that needs the user's input has at least a
  question mark (the user, 2026-11-26: "Paragraphs should have at least a
  question mark if they require user-input"): put its number in `asks`
  (`claus answer ID --asks N`), also when it is a proposal and not worded
  as a question, and in `yesno` when yes or no answers it. Check every
  answer for this before sending it
- The mode selector is three links on one line, "Live, Sync, Send" (the
  user, 2026-11-26; it replaces "Live, Manual, Sync" above). In live mode
  Live is bold and Sync and Send are in the regular type without counts.
  A click on Sync or on Send enters manual mode; then those two are bold
  and Live is regular. In manual mode Sync hands the comments to Claude
  and takes in what has changed on the server, and shows "(↓N, ↑M)"; Send
  only hands the comments to Claude, the page stands still, and shows
  "(↑M)". A count of zero is left out. That both are bold in manual mode,
  and that the click that enters manual mode does nothing else, is the
  session's reading
