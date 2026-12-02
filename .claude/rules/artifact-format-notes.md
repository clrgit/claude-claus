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
- When the conversation under a piece of text is settled, the text itself
  is ticked off with it (the user, 2026-11-26: "When all paragraphs are
  winged-off or have reached its conclusion the outer paragraphs should be
  auto-winged too. Eg. "Suggestions Count calls per comment in the new
  setup as the test of it: two is the target""). Settled is as for folding:
  it has an answer, every comment in it is answered, every paragraph of
  every answer is ticked or commented. A suggestion is then greyed and cut
  short like one answered by no, without an answer being recorded for it;
  its yes and no circles keep what the user chose. A new comment or a tick
  taken back opens it again. A question in the text (`.ask`) needs nothing:
  it is ticked by the comment that answers it. That no "Yes" or "No" is
  written, and that "reached its conclusion" means settled, is the
  session's reading. In `template/review.html`: `over`, filled by `render`
  from `settled`, used by `showMarks` (classes `closed-sug`, `settled-sug`)
- A question in the text of a page is closed when a Decided paragraph
  follows it in the same subsection (before the next h3 or h2): it shows
  a single check mark, is not highlighted and is not counted by Next or
  the menu; a yes or no the user gave is still shown, and it can still be
  commented by a click (the user, 2026-11-26, on a decided question:
  "This paragraph should not be marked as open since it is decided right
  below"). Nothing is written to the store for it. In
  `template/review.html`: `decidedBelow`
- A paragraph of an answer that says the session is waiting for something
  has an in-progress indicator in place of its check mark (the user,
  2026-11-26: "When a paragraph says it is waiting for something, it
  should have a in-progress indicator instead of a check-mark"). The
  session says which: the field `waits` on the answer document, paragraph
  numbers like `asks` (`claus answer ID --waits N`), and takes the number
  out when the thing has come (`claus waited ANSWER-ID [N]`); the
  paragraph is then an ordinary unticked one. A waiting paragraph cannot
  be ticked, is not counted by Next or the menu, and keeps its
  conversation from being settled. That it is the session that marks the
  paragraph, and what happens when the wait is over, is the session's
  reading
- The Session list is one entry per exchange, newest first: the user's
  message in full in a white box, then the response on the usual
  background (the user, 2026-11-26: "Session dialogue should close
  automatically except for the two last. They can be expanded by hand and
  should be kept expanded until closed by hand. Display my command in full
  so each entry consist of my input in a white box and your response with
  the usual backgroup"). The two newest entries are open, the others
  closed; an entry opened or closed by hand stays so (`said/ENTRY {open:
  bool}`, no field means the automatic rule). This replaces the check mark
  and "the user's messages are not in it" of the rule file. With the mouse
  over an entry its header shows a double check mark that closes the entry
  and every entry below it (the user, 2026-11-26: "display a double
  checkmark box that closes all following sections too"); that "following"
  is the older entries below is the session's reading
- A page has a big refresh mark beside its title (the user, 2026-11-26:
  "a big refresh checkmark next to the page header. It should regenerate
  the page from scracth (but not before synchronizing) to remove dialogue
  about details and only show a decision brief. It should be written in
  document style but with still standing questions summarized and marked
  as open. It may include a list of next to do items - outstanding
  (general) issues not covered by outstanding questions"). The click
  syncs, then writes `sync/refresh {requested}`; `claus comments` prints
  the request. The session handles the waiting comments, runs `claus
  refresh NAME --begin` (copy to `.history/TIME/`), rewrites the section
  files as the brief, and runs `claus refresh NAME --done` (comments moved
  to `comments-TIME`, `marks` emptied, the page reloads). Earlier versions
  are linked at the bottom, `/NAME/?version=TIME`, read only (the user,
  2026-11-26: yes). That the conversations are archived and not deleted
  is the session's choice
- The menu shows, per section, the number of paragraphs in which the
  session is waiting (`waits`), in green beside the other counts (the
  user, 2026-11-26: "Show the number of waiting comments in the subsection
  list at the left. Just as the comment and commented counts, maybe in
  blue or green"). In `template/review.html`: `busy`, `nav a .busy-n`
- A suggestion whose conversation is settled without a yes or no shows one
  filled green check mark, greyed with the suggestion, in place of the two
  circles (the user, 2026-11-26, on a suggestion settled by a comment: it
  "should have a greyed-out green checkmark to indicate resolution"). In
  `template/review.html`: `res` in `showMarks`
- A "Recommended" suggestion right under a question of the page is ticked
  off with the question: when the user has answered the question (yes, no
  or a comment) and the suggestion has no open conversation of its own, it
  is greyed and shows the single green check mark (the user, 2026-11-26,
  on 8.7: the recommendation was "not auto-marked (grey) when I answerede
  the question with yes and there is no further dialogue"). In
  `template/review.html`: `askedAbove`
- A refresh of a page also replaces the session of its task, so the
  dialogue about details does not stay in its context (the user,
  2026-11-26: the button "should also compact or refresh the session so
  that earlier dialogue about specific issues doesn't eat up tokens (the
  information should be stored in a file though so that it can be
  retrieved later if needed)"). `claus refresh NAME --done` marks the task
  in `.claus/sessions.json` and adds a line under "Earlier sessions" in
  the task's README with the session id, its transcript and the archive;
  the next turn of the server, or `claus start` when the session has been
  still for 20 s, starts a new session from the task files. That it is a
  new session and not a compaction is the session's choice
- The Next link also stops at every open suggestion (the user, 2026-11-26:
  "Open suggestions etc. should be included in the "Next" list"). Open is:
  no yes or no, no comment of the user, not settled, not closed the old
  way. A "Recommended" under a question of the page is not a stop of its
  own: the question is. The counts in the menu do not include suggestions.
  The last two points are the session's reading. In `template/review.html`:
  the class `open-sug`, set by `showMarks`, and `askAbove`
- A comment of the user that has been handed to Claude and has no answer
  in what the page shows has a turning circle at its right until the
  answer arrives (the user, 2026-11-26: "your answer has not come yet.
  Mark my comment as processing until it arrives"). Handed is: the page is
  in live mode, or the comment is not newer than the last Sync or Send. So
  after Send, where the page stands still, the circle turns until Sync
  shows the answer. Nothing is written to the store for it. In
  `template/review.html`: `window.clausSync.handed`, the event
  `claus-sync`, the class `cm-line handed` in `comment`
- The readings marked as the session's for the mode selector (both bold
  in manual mode, the entering click does nothing else), the menu count
  of waiting paragraphs and "following" entries of the Session list are
  confirmed by the user, 2026-11-26
- The green count of a section in the menu includes the comments of the
  user that are handed to Claude and not answered, beside the paragraphs
  with `waits` (the user, 2026-11-26: "the waiting answers to my input
  doesnt show up in the section counts"). In `template/review.html`:
  `busy` in `render`
- The count of a section in the menu includes everything in it that waits
  for the user: the unticked paragraphs of answers, the questions and the
  open suggestions, so the counts add up to the number of the Next link
  (the user, 2026-11-26: "The section count should include anything
  requiring input"). This replaces "The counts in the menu do not include
  suggestions" above. In `template/review.html`: `menuOpen`, called by
  `showMarks`, with `lastOpen` from `render`
- The Session list of a page holds the exchanges of the earlier sessions
  of its task as well, oldest last: the transcripts named under "Earlier
  sessions" in the README of the task. So what a session said last
  before it was replaced by a refresh is still on the page (the user,
  2026-11-27, after a replacement: the page "doesn't seems to include
  your comments and changes"; that this is what was meant is the
  session's reading). In `lib/claus_pages.py`: `earlier`, `parse`
- A "Recommended" under a question of the page has no circles of its
  own: the circles of the question are the one place to answer, and the
  recommendation is greyed with the question when it is answered (the
  user, 2026-11-27: "There is currently two questions instead of one for
  each issue ... There should be only one"). A yes or no given to such a
  recommendation earlier is still shown. In `template/review.html`:
  `under` in `showMarks`
- A question is asked in one place. Before a question or a suggestion is
  written into a page, the session looks whether it is asked elsewhere:
  in the same page, or in another page of the project. If it is, the text
  links to that place and does not ask it again (the user, 2026-11-27:
  "You should not repeat questions. Check if a question is asked elsewhere
  and create a link if so <- general format rule"). That a suggestion
  counts as a question here, and that other pages are looked at too, is
  the session's reading
- The link "Comment on all N paragraphs" and its check mark stand under
  every answer of more than one paragraph (the user, 2026-11-29, passed on
  by the session otherproject-main and confirmed here 2026-12-01: "the
  comment-on-all should be added every time there is more than one
  paragraph"). This replaces "more than two paragraphs" of the rule file.
  In `template/review.html`: the call of `whole` in `answer`
- The task of a page is started and stopped by two icons on the line of
  the title, after the refresh mark: a start mark (triangle) and a stop
  mark (square), each with a mouse-over that names the task and says what
  the state is or what a click does (the user, 2026-12-01: 'The "Task
  followup: started, stop" should be icons (with mouse-over help) at the
  same line as the main page header'). The mark of the state the task is
  in is filled (green for started, the colour of `--part` for stopped) and
  does nothing; a click on the other one writes the state (PUT
  /_task/NAME). There is no line for it in the bottom left corner. A page
  of an earlier version (`?version=`) has no such marks. That it is two
  marks and not one that changes, and their colours, is the session's
  reading. In `template/review.html`: `.cm-task`, `showTask`
- A paragraph of an answer that holds a link has, right of it and outside
  its text, an arrow per link that goes to the target: `[text](url)` and
  bare http(s) addresses, each address once, other schemes left out. A
  target in the same page (`#id`, or the address of the page with `#id`)
  jumps within the page and has an arrow down to a line; another opens in
  a new tab and has an arrow out of a box. The text of the paragraph is
  shown as written. In the Claude section a bare address is a link in the
  text, like `[text](url)` there (the user, 2026-12-02, passed on by the
  session otherproject-usersync: "If the clicking conflicts with the paragraph
  clikcing then put an clickable icon to the right of the paragraph that
  points to the link target", and "I suggest an out-of-paragraph link
  instead"). In `template/review.html`: `links`, `linkMark`, `.cm-link`;
  in `template/claude-section.html`: `inline`
