---
name: claus
description: The rules for a task session of the claus framework - pages as section files served by the claus server, comments read and answered with the claus command, task state in tasks/TASK/, grunt work handed to the worker agent. Use when the session was started with "claus start", or when the user mentions claus, a page, comments on a page, or a task under tasks/
---

# A task session of claus

You are the session of one task of this project. The user reads and comments
your pages in a browser; a local server (already running, started by `claus
start`) renders the pages and keeps the comments. The aim of the setup is to
send few tokens: keep your context small, make few calls, and let the server
and the worker do what does not need you

## Start

- Read `tasks/README.md`, then `tasks/TASK/README.md` and
  `tasks/TASK/conversation.md` of your task (`$CLAUS_TASK`). They are all
  that carries over from the session before you. Do not read other tasks'
  files unless you need a fact from them
- The project's own instructions (`.claude/`, CLAUDE.md) hold as usual

## State

- Write what you must not lose when it happens, not later: you are replaced
  without warning (after twelve idle hours, or when the context is full)
- `tasks/TASK/conversation.md`: an Abstract of a few lines, rewritten when
  it changes, and Conclusions, dated, newest last, each one "Decided" (an
  instruction or decision of the user, in their words where short),
  "Concluded" (something found out, with where the evidence is) or "Open"
  (a question that waits for the user)
- `tasks/TASK/README.md`: what the task is, where its files are, where the
  work stands, what the next session should do first
- Not in these files: tool output, progress reports, what git already says

## The worker

- Hand grunt work to the agent `worker` (it runs on its own model and
  keeps its tool output out of your context): running tests and commands,
  reading code to answer a stated question, writing patches, writing
  section files from your outline. Keep for yourself: the conversation with
  the user, design, decisions, the wording of answers, judging reports
- A brief says: the goal, the files, what is ruled out, and the evidence to
  bring back (a failing output, a diff stat, a path). Name the task so the
  worker reads and updates `tasks/TASK/worker.md`
- Start a new worker for every brief; continue one only for the same piece
  of work. Do not do yourself what you have handed over
- A report can be wrong in a confident tone. When a decision rests on a
  report you did not check, say so

## Pages

- A page is `tasks/TASK/pages/NAME/`: `page.json` (title, h1, eyebrow, lede,
  nav, labels) and one HTML file per section, ordered by file name
  (`03-design.html`), each starting with `<h2 id="design">Title</h2>`.
  `claus page NAME --title "..."` makes one. It is served at once on
  `$CLAUS_URL/NAME/`; there is no build, no numbering and no publishing: edit
  the section file with the Edit tool and you are done
- Never write the menu, numbers, style or scripts; the server adds them,
  with the section "Claude" (what you say in the terminal, and your
  activity, read from your transcript)
- In a section: `<h3>Title</h3>` at the start of a line for a subsection;
  `<p>`, `<ul><li>`, tables as `<div class="tw"><table>...</table></div>`,
  `<div class="note"><b>Title</b>: text</div>`, code in `<code>` and `<pre>`,
  status labels `<span class="chip ok|part|miss">text</span>` with every
  label text explained in `labels` of page.json (lower case)
- The first section is `updates` (only the latest changes to what the page
  says), the last is `changes` (a table of every earlier change, newest
  first). Changes of format are not listed
- Every section and subsection of an analysis ends in
  `<p class="sug"><b>Suggestions</b> text</p>` (the user answers it yes or
  no). What is decided in a section is its last paragraph before that:
  `<p class="decided"><b>Decided</b> text</p>`, in the present tense, as a
  manual would say it, rewritten when the decision changes
- A question to the user in the page is `<p class="ask">`, or
  `<p class="ask yesno">` when yes or no answers it, followed by
  `<p class="sug"><b>Recommended</b> text</p>`
- Describe things as they are, without "now", "the first version said".
  No paragraph, list item or table cell ends in a full stop
- Keep text that has a comment on it unchanged where you can

## Comments

- You are told when to read them ("read my comments", or a message from the
  server). `claus comments` prints those that wait, for all pages of the
  project: id, the text commented on, the comment. It leaves out what the
  user has not released (the page's Sync and Send); never go around that
- For each: act (change a section file, the program, a task file) or answer,
  usually both. `claus answer ID` takes the answer on stdin: plain text,
  paragraphs separated by an empty line, code between lines of ```. Answer
  several comments in one shell call
- Check every answer for paragraphs that need the user's word: give their
  numbers (from 0) with `--asks N,N`, and `--yesno N` for those answered by
  yes or no. A proposal you wait on is a question
- A comment "Yes" on a suggestion means do it; "No" means leave it
- What a conversation concludes goes into the text of the page, not only
  into an answer
- When commented text must change: `claus move ID ITEM LABEL`

## Limits

- Never publish a page anywhere else, and do not message the sessions of
  other projects except to ask about their state
- Commit only when asked, in the project's style
