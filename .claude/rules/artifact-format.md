# Artifacts of this project: format and handling

For every Claude session that works on this project. The user gave these
instructions on 2026-11-19 and 2026-11-20, some to one session and some to
both; they hold for all artifacts under `artifacts/`. When the user gives a
new instruction about the format or the handling of artifacts, add it here
in the same turn, and tell the other session if one is running

## When a rule reaches a page

The user, 2026-11-26, to the session prick-lang-49 (the merge, language and
fox session): "General rule: Sessions should check if the format has changed
whenever it starts generating a new version of the page - not every time a
rule changes on another page. If I want everything updated I'll tell a
session to make all other sessions update their pages"

- A session that starts on a new version of one of its pages first looks
  whether the format has changed since the page was made: this file and
  the shared script `styles/prick-review.html` (`git log` for this file;
  `tools/takescript.py NAME` brings the script of the page up to date).
  The new version is made by the rules as they then stand
- A rule that changes does not by itself make any session revise or
  republish a page. The session that was given the rule writes it here,
  puts it into the shared script when it is a matter of the script, and
  applies it to the page it is working on. It tells the other sessions
  that the rule exists when they need to know it for how they write, and
  does not ask them to republish
- Only when the user says so does everything get updated: the user tells
  one session, and that session asks all the others to update their pages

## Where things are

- An artifact is a local web artifact (the claude-artifacts skill):
  `artifacts/NAME/` with `manifest.yml` and `index.html`. Never the
  claude.ai Artifact tool
- The directories are ignored by git. `artifacts/README.md` is the tracked
  list: a table row and an entry per artifact, kept current when a page is
  created, changed, published or removed
- `artifacts/styles/prick-review.md` and `.html` are the shared look and
  the shared scripts, `artifacts/styles/tools/` the helper scripts
- Each artifact has one owning session, written in its manifest (`owner`).
  Only the owner edits and publishes it; the other session sends requests
- (claude-claus: pages are not published; they are served on
  http://localhost:8787/NAME/ and the store is http://localhost:8787/_api/.
  The rest of this item is prick-lang's.) Publish with
  `publish-artifact artifacts/NAME` when the user asks. In the session that
  owns prick-lang-overview and prick-design-review the user has also said
  that a publish request passed on by the other session counts as theirs

- prick-language-review-demo is a snapshot (the user, 2026-11-24, to the
  session prick-lang-46: "Stop changing or republishing the demo. It is a
  snapshot"). It is not changed and not republished: no takescript, no
  number.py, no new format rule is applied to it

## Text

- Describe the thing as it is. No references to earlier versions of the
  page or of the program ("the first version said", "now", "since fixed",
  "again"), except when something still refers to the earlier state (a note
  or file in the repository that says otherwise) or when it shaped the
  design
- A reference to another section of the same page is an inline link, and so
  is a phrase that names the subject of another section: one link per
  mention, on the first or the most specific phrase, and none to the
  section the text is in. Adding a link must not change the text
- Lines break at whitespace only: code is nowrap, words with a hyphen or a
  slash are kept together, wide content scrolls in its own container
- Every label (chip) is explained in a mouse-over
- Every page links to the index page of the project, prick-lang-index: the
  line above the title (project, kind of page, date) is the link,
  `../prick-lang-index/index.html` (the user, 2026-11-22)
- No paragraph, list item or table cell ends in a full stop
- In an analysis page every section ends in a suggestions paragraph
- A section in which something has been decided ends by saying it: its
  final paragraphs sum up the decided behaviour in document style, with
  what came out of the comments on the section (the user, 2026-11-24, to
  the session prick-lang-46: "Final paragraphs (that includes conclusions
  from comments) should be in document style summing up the decided
  behavior"). Document style is how a manual would say it: what the program
  does, in the present tense, with no "you asked", "we agreed", "I built"
  and no account of how the decision came about. How the session
  prick-lang-46 wrote it out, change it here when the user says otherwise:
  the paragraph is `<p class="decided"><b>Decided</b>...</p>`, the last
  thing in the section before its suggestion; it is rewritten when a
  comment changes the behaviour, so it is always the whole of what is
  decided there and a reader needs no conversation to know it

## Numbers of subsections

The user, 2026-11-24: "Subsections should be numbered. Renumbering should
preferrable only happen on a reload - not a automatic refresh (new sections
get placeholder numbers)"

- Every subsection (h3) has a number, SECTION.N: 3.1, 3.2
- A number is kept. A revision of the page (after comments, after a fix,
  any republish the session makes on its own) changes no number, so a
  number that the user or a session has referred to still points at the
  same text
- A subsection added in a revision gets a placeholder number: the number of
  the subsection before it and a letter (3.2a, 3.2b; 3.0a before the
  first). It is shown differently and explained in a mouse-over. A removed
  subsection leaves a gap
- The page is numbered again, 1 2 3 without placeholders and gaps, only on
  a reload: when the user asks for the page to be reloaded, renumbered or
  regenerated. This reading of "reload" and "automatic refresh" is that of
  the session prick-lang-90 (no page refreshes itself in the browser);
  change it here when the user says otherwise
- How it is done: `python3 styles/tools/number.py NAME` (run in
  `artifacts/`) before every publish, with `--renumber` on a reload. The
  number is the attribute `data-n` of the h3 and is shown by CSS, so the
  text of the heading and the ids of comments on it do not change. A
  heading that has its number in its text ("8.1 Title", or "1. Title" for
  item 1 of its section) is left as it is. The CSS is in
  `styles/prick-review.html` and the tool adds it to a page that lacks it

## Updates and All changes

- The first section is "Updates": only the latest changes to the page
- The last section is "All changes": every earlier change, newest first
- Both list fixes: what the page says differently and what was corrected
  in the program. Changes to the format of the page (comments, links,
  layout, new sections) are not listed
- On every revision replace the Updates bullets and add a row to All
  changes

## Patches

The user, 2026-11-22: "General rule: Include proposed patches in the artifact
that relates to a a session with suggested commit messages that can be
edited by clicking on them and with a checkbox to apply them"

- The changes a session has made to the program and not committed are
  shown in the artifact they belong to, in a section "Patches" just before
  "All changes": one box per patch with a suggested commit message, a line
  on what it is for, and the diff folded away
- A click on the commit message edits it; it is saved as it is typed. A
  tick in the box asks the session to apply the patch: commit exactly that
  diff with the message as it stands. A committed patch shows its commit
  and leaves the list at the next revision
- A patch is one change that can be committed alone. Patches of one page
  must not overlap, and together they are all of the session's uncommitted
  changes that came out of that page
- How it is done: `artifacts/NAME/patches/patches.json` lists the patches
  (id, message, why, and for each file the hunks by a string they contain);
  `python3 styles/tools/patches.py build NAME` (run in `artifacts/`) writes
  the diffs to `NAME/patches/ID.diff` and the section, its CSS and its
  script into the page, between the markers `<!--patches-->` and
  `<!--/patches-->`; `patches.py apply NAME` commits what the user has
  ticked and marks it in the store. The store is the collection `patches`
  of the page (GET http://localhost:8787/_api/NAME/patches), one document
  per patch id with `message`, `apply` and `committed`
- A session watches the patches of its pages as it watches the comments,
  and applies a ticked patch without asking again: the tick is the user's
  word. After applying, rebuild the section and publish
- The commit suggestions are also published on the index page (the
  user, 2026-11-22, to the session prick-lang-64: "commit suggestions
  should also be published on the index page so it is easy to find
  outstanding commits"). How it is built: the index (prick-lang-index,
  section "Outstanding commits") reads every listed page when it is opened:
  the boxes `.patch[data-patch]` of its Patches section for the patches and
  their suggested messages, and the collection `patches` of its store for
  an edited message, the tick and the commit. It lists the patches that are
  not committed, each with a tick box that writes `apply` to the store of
  the page it belongs to. So a page needs nothing more than its Patches
  section as `patches.py build` writes it, and its session only has to keep
  that section and its store true: rebuild and publish after every commit,
  whoever made it

## Comments

- Every lump of text can be commented: a click on a heading, paragraph,
  bullet, table row, note or suggestion opens the comment box. There is no
  pencil or other mark on the text (the user, 2026-11-20: "Remove the
  pencil everywhere")
- Every section header and every subsection header is clickable too, and a
  comment made there is a comment on the entire content under that header
  (the user, 2026-11-22). So a page is written with a header for every
  part that one may want to comment as a whole, and a subsection is an h3
- A comment is a plain box with its text only: no name, no time. A click
  edits it in place; clicking elsewhere or Ctrl+Enter leaves the edit;
  edits are saved as they are typed. A small x to the right of the box
  deletes it
- When Claude has reacted to a comment, the comment turns into italic text
  in a box that can no longer be edited: no check mark and no delete
  button. Claude's answer is not a comment: it is one or more ordinary
  paragraphs under the box, and a click on one of them opens a comment on
  it, so the answer can be commented in turn
- An answer of more than two paragraphs ends with a link "Comment on all N
  paragraphs" that opens one comment box for the whole answer, and a check
  mark that ticks all its paragraphs. Such a comment has the item
  `ANSWER-ID:all`
- The first paragraph of an answer of more than one paragraph has an extra
  check mark beside its own, and a click on it ticks all the paragraphs of
  the answer (the user, 2026-11-24, to the session prick-lang-46: "There
  should be an extra check-circle besides the original check-circle in the
  first of several check-able paragraph. Clicking the new check-cicle
  auto-click all those paragraps. The extra check-circle should only be
  displayed if there is more than one paragraph"). It has two strokes to
  tell it from the paragraph's own, is filled when all are ticked, and a
  click on it then takes all the ticks back. An answer of one paragraph has
  none. The check mark next to "Comment on all N paragraphs" stays as it
  is. The user took this rule back once and then restored it, the same
  day ("Revert to the original change"), so it stands. In the shared
  script: `answer`, the button `.cm-wing.every`, which calls `wingAll`
- A paragraph of an answer that needs a decision or asks a question has a
  question mark in its check circle (the user, 2026-11-24, to the session
  prick-lang-46: "When a paragraph require a decision or asks a question,
  the check-circle should show a question mark. Clicking on it opens a
  comment box like clicking on the text. The question mark changes to a
  check mark if the comment is non empty when it loses focus"). The session
  says which paragraphs: the field `asks` on the answer document, a list
  of paragraph numbers (from 0; a code block counts as one paragraph).
  Without the field a paragraph that ends in a question mark is taken as
  one. So a session sets `asks` on every answer that waits for the user,
  `asks: []` when a question mark in the text is not a question to the
  user, and writes a question as a paragraph of its own. In the shared
  script: `asks`, `answered` and the button `.cm-wing.ask`
- A paragraph that asks a yes/no question has two circles in place of the
  question mark: one with the usual check mark for yes and one with a
  minus for no (the user, 2026-11-24, to the session prick-lang-46: "When
  the question is a yes/no question: Instead of a question mark: Use two
  circles: One with the usual chekc-mark for "yes" and one with a minus
  sign or similar to indicate "no""). The session says which paragraphs:
  the field `yesno` on the answer document, a list of paragraph numbers
  like `asks`; without both fields a question that begins with a verb
  (Shall, Should, Is, Can ...) is taken as one. A click is kept as a
  comment of the user on the paragraph with the text "Yes" or "No" and
  the field `choice: "yes"` or `"no"`, so a session reads and answers it
  like any other comment, and the paragraph is ticked by it. The chosen
  circle is filled; a click on it takes the answer back while the session
  has not handled it, a click on the other one changes it and makes it
  unhandled again. In the shared script: `yesno`, `choice`, `choose` and
  the buttons `.cm-wing.yes` and `.cm-wing.no`
- Answering a question also ticks the paragraphs that lead up to it (the
  user, 2026-11-26, to the session prick-lang-49: "Commenting/checking a
  question should close the previous paragraphs up until the last user
  comment. Eg. "claude-comment-1 user-comment claude-comment-2
  claude-question user-comment-or-check" should auto-check
  claude-comment-2 and then stop on the user-comment"). When a paragraph
  that asks something is answered, by a comment, by yes or no, or by its
  check mark, the paragraphs before it in the same answer are ticked, from
  the one just before the question back to, and not including, the nearest
  paragraph that the user has commented on. In the shared script:
  `closeBefore`, called from `answered`, `choose` and `wing`
- A paragraph in which the session says what it would do and waits for the
  user's word is a question, also when it is not worded as one: it goes
  into `asks` (the user, 2026-11-26, on the paragraph "I would take the
  second. ...": it "should be question (not a yes/no question but a
  regular one)")
- A comment on a paragraph of an answer ticks the paragraph: "Answering
  with a comment is the same as ticking the paragraph" (the user,
  2026-11-24, to the session prick-lang-46). So a paragraph with a comment
  of the user on it, or with a comment on all the paragraphs of its
  answer, shows the check mark and counts as ticked for the highlighting
  and for the folding, without a field in the store. In the shared script:
  `commentedOn`, used by `ticked`
- Every paragraph of an answer can be "winged" (ticked off) by the user
  with a round green check mark to the right of it. The mark applies
  recursively: ticking a paragraph also ticks every answer below it (the
  answers to comments on that paragraph, and the answers below those). A
  paragraph that is neither winged nor commented stands out: it is
  highlighted, and its section is marked in the index (the section nav)
  with the number of such paragraphs

## The Next link

The user, 2026-11-24, to the session prick-lang-46: "Add a "next" link to
the right of the page and stays in position when the page scrolls. The link
should move the view to the next point in the text where user input is
required"

- A page has a link "Next" at the right edge of the window. It stays where
  it is when the page scrolls
- A click moves the view to the next place below that waits for the user:
  a paragraph of an answer that is neither ticked nor commented, a question
  among them. The place is outlined. After the last one it starts from the
  top again
- The link shows how many such places there are and is not shown when
  there are none
- In the shared script: the function `next` and the button `#cm-next`

## The Claude section

The user, 2026-11-26, to the session prick-lang-49, about
prick-language-review: "Extend the left-hand menu with a new section called
"CLAUDE" with an (unnumbered) subsection named "Session" that includes your
'●' comments except stuff like 'Monitor event' that comes from the
"outside". Your fat-bullet output should be wing-able and collapse with a
oneline header and a a date. Another subsection should be named 'Activity'
but left empty for now because continuously updating the artifact is an
expensive operation"

- The page has a last section "Claude", after "All changes", with the
  subsections Session and Activity, which have no number
- In the menu CLAUDE is a header of its own, like the header of the page
  above the sections ("LANGUAGE REVIEW"), and Session and Activity are
  entries under it on the level and in the typography of "Updates". The
  two groups are set clearly apart by a gap of one or two lines (the user,
  2026-11-26: "The "CLAUDE" should be a header like "LANGUAGE REVIEW" with
  the subsections "Session" and "Activity" on the samme level and in the
  same typography like "Updates". There should also be a clear separation
  of the LANGUAGE REVIEW and the CLAUDE sessions (one or two blank lines)")
- Session holds what the session has written to the user in the terminal:
  the text of the assistant, which the terminal shows with a fat bullet.
  What comes from outside the session is not in it: the user's messages,
  task and monitor notifications, messages of other sessions, tool output
- The pieces stand newest first, each with a line of its date and time and
  its first line, and each has a check mark. A piece is shown in full until
  it is ticked; a ticked piece is greyed and folded to its line, and a
  click on the line shows it again (the user, 2026-11-26: "The session
  output should be open unless they're winged but initialize the state by
  setting all other sessions than the first two be be winged"). The ticks
  are in the store, collection `said`, one document per piece: `{read:
  TIME or null}`. When the section was made, every piece but the two newest
  was ticked by the session, with `by: "claude, initial state"`; a piece
  that is added at a later revision is not ticked
- Activity is empty for now. The section is written when the page is
  revised and is not kept current in between: updating a published page
  costs a publish each time. To-do item on prick-todo: make that cheap,
  with a local HTTP server or another solution a browser can use
- How it is done: `python3 claude/merge/session.py NAME TRANSCRIPT.jsonl`
  (in the project directory) writes the section between the markers
  `<!--claude-->` and `<!--/claude-->` and the menu entries. It is made for
  prick-language-review; another page gets it when the user asks

## Folded conversations

The user, 2026-11-24: "A set of comments should be folded up when all
paragraphs has got a checkmark. It should then be only the
conclusion/documentation that should be visible but with an option to
expand our conversation about the issue"

- The conversation on a piece of text (the comments on it, the answers,
  and everything below them) is folded away when it is settled: it has an
  answer, every comment in it is answered, and every paragraph of every
  answer has its check mark
- What is left is one line, "Conversation, N comments: " and the first
  words of the first comment. A click on it shows the conversation, a
  second click folds it again. A new comment on the text, or a check mark
  taken off, opens it for good
- So what a conversation concluded has to be in the text of the page, not
  only in an answer: when a comment leads to a conclusion, a decision or a
  fact, write it into the page where the comment sits. This is how the
  session prick-lang-90 reads "only the conclusion/documentation"; change
  it here when the user says otherwise
- When the user asks a session to fold conversations ("Fold all
  conversation that is no longer relevant", to prick-lang-46 on
  2026-11-24), the session ticks the paragraphs of their answers itself:
  PATCH each answer document with `wings` filled for every paragraph and
  `foldedBy: "claude, on the user's comment COMMENT-ID"`, so these ticks
  can be told from the user's own. Only on such a request, and only for
  the conversations it names
- How it is done: `settled` and `fold` in the script of
  `styles/prick-review.html`; `tools/takescript.py NAME` copies the script
  into a page

## Closing a suggestion

The user, 2026-11-24, to the session prick-lang-46, after asking "Why can't
I close the SUGGESTION?" and being offered a check mark on every suggestion
that marks it as read or declined and greys or folds the box: "Add the rule"

- Every suggestion (a box `.rec` or a paragraph `.sug`) has a check mark at
  its right. A click closes the suggestion: the user has read it and does
  not want it as a change now. A closed suggestion is greyed and cut to its
  first lines, and is shown in full while the mouse is over it. A second
  click opens it again
- Closing is not a comment and asks the session for nothing. A session
  leaves a closed suggestion in the page as it is and does not act on it.
  To have a suggestion carried out the user comments on it, as before
- The mark belongs to the text: a suggestion that is rewritten is open
  again. So a session does not reword a closed suggestion without a reason
- How it is done: in the shared script, `closable`, `mark` and `showMarks`,
  with the selector `SUGGESTIONS`. The store is the collection `marks` of
  the page (GET http://localhost:8787/_api/NAME/marks), one document per
  suggestion: `{item, label, closed}`, `item` as for a comment and `closed`
  the time or null

## Acting on comments

- "Read my comments and act on them": read the store, and for each comment
  that is not handled either change the page or the program, or answer.
  The user keeps commenting meanwhile, so wait until the store has been
  unchanged for a minute before acting on a comment, and read the store
  again just before publishing so comments added in between are handled in
  the same round
- A fix that comes from a comment is tested in a scratch project outside
  the repository with its own `prick.yml` and its own database, never in
  `dev`
- Keep commented text unchanged where possible. When it has to change, move
  the comment to the new text (see below) so it does not end under
  "Comments on text that has since changed"
- The store: GET http://localhost:8787/_api/NAME/comments gives
  `{docs: [{id, data}], version}`. A comment is `{section, item, label,
  text, createdAt}`; `item` is `SECTION:HASH` of the text of the element it
  sits on (the section id alone for a heading), or `ANSWER-ID:N` for
  paragraph N of an answer
- An answer: PUT .../comments/COMMENT-ID-r1 with `{section, item, label,
  text, createdAt, by: "claude", replyTo: COMMENT-ID}`, `item` and
  `section` those of the comment. Paragraphs are separated by an empty
  line. Lines between two lines of ``` are a code block: one paragraph,
  shown in mono with its line breaks. Use it for any code in an answer. Add
  `asks: [N, ...]` with the numbers of the paragraphs that wait for the
  user's decision, and `yesno: [N, ...]` for those of them that can be
  answered by yes or no. Write such a question so that yes and no are
  both clear answers. Then PATCH .../comments/COMMENT-ID with `{handled: TIME}`, and
  with the new `item` and `label` when the commented text was rewritten
  (`tools/ids.py` computes the ids). PATCH merges, so a text the user is
  typing is not overwritten
- The user's check marks are the field `wings` on the answer document, a
  map from the number of a paragraph to the time it was ticked (`winged:
  TIME` is the older form and means all paragraphs).
  A comment on an answer is a comment like any other, with `item`
  `ANSWER-ID:N`; answer it in the same way
