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
  without warning (after twelve idle hours, when the context is full, or
  after a refresh of a page of the task)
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
- A brief names one thing to build or to test: the calls of a worker come
  from wide rounds of tests. Ask for a check in a browser only where a
  mark of the page is the question
- Start a new worker for every brief; continue one only for the same piece
  of work. Do not do yourself what you have handed over
- A report can be wrong in a confident tone. When a decision rests on a
  report you did not check, say so. Before you tell the user something as
  a fact on the ground of a report, read its evidence file

## Pages

- A page is `tasks/TASK/pages/NAME/`: `page.json` (title, h1, eyebrow, lede,
  nav, labels) and one Markdown file per section, ordered by file name
  (`03-design.md`), each starting with `## Title {#design}`.
  `claus page NAME --title "..."` makes one. It is served at once on
  `$CLAUS_URL/NAME/`; there is no build, no numbering and no publishing: edit
  the section file with the Edit tool and you are done
- Never write the menu, numbers, style or scripts; the server adds them,
  with the section "Claude" (what you say in the terminal, and your
  activity, read from your transcript)
- In a section: blocks are separated by an empty line. `### Title` is a
  subsection; `- item` a list (two more spaces nest); `| a | b |` lines a
  table with the first row as header (a `|` in a cell is `\|`); lines of
  ``` enclose code; `> **Title**: text` is a note; inline `` `code` ``,
  `**bold**`, `*italic*`, `[text](url)`; status labels `{ok: text}`,
  `{part: text}`, `{miss: text}`, with every label text explained in
  `labels` of page.json (lower case)
- HTML tags and entities in the text pass through, so `a<b>` belongs in
  code. A block whose first line starts with `<` is HTML, as it is: use it
  for what Markdown does not say. No numbered lists, `_emphasis_` or images
- The first section is `updates` (only the latest changes to what the page
  says), the last is `changes` (a table of every earlier change, newest
  first). Changes of format are not listed
- Every section and subsection of an analysis ends in a paragraph
  `**Suggestions** text` (the user answers it yes or no). What is decided
  in a section is its last paragraph before that: `**Decided** text`, in
  the present tense, as a manual would say it, rewritten when the decision
  changes
- A question to the user in the page is a paragraph that starts with
  `(?) `, or with `(y/n) ` when yes or no answers it, followed by a
  paragraph `**Recommended** text`
- A question is asked in one place. Before you write a question or a
  suggestion, look whether it is asked elsewhere, in the page or in another
  page of the project; if so, link to that place and do not ask it again
- Describe things as they are, without "now", "the first version said".
  No paragraph, list item or table cell ends in a full stop
- Keep text that has a comment on it unchanged where you can

## Comments

- A session started by `claus start` is told through its channel when
  comments wait: a notice arrives, and you run `claus comments`. Without a
  terminal the server runs your turn with the comments in the message.
  Keep no watch of your own: a session that has nothing to do sleeps
- You are told when to read them ("read my comments", or a message from the
  server). `claus comments` prints those that wait, for the pages of your
  task (`claus comments --all`: every page of the project): id, the text
  commented on, the comment. It leaves out what the
  user has not released (the page's Sync and Send); never go around that
- For each: act (change a section file, the program, a task file) or answer,
  usually both. `claus answer ID` takes the answer on stdin: plain text,
  paragraphs separated by an empty line, code between lines of ```. Answer
  several comments in one shell call
- Handle all the comments that wait in one round: read them once, act,
  answer them together. Every round is several calls that each send your
  whole context, so do not take them one by one
- Check every answer for paragraphs that need the user's word: give their
  numbers (from 0) with `--asks N,N`, and `--yesno N` for those answered by
  yes or no. A proposal you wait on is a question
- A paragraph that says you are waiting for something (a worker, a test,
  a build) gets `--waits N`: it shows a turning circle and cannot be
  ticked. When the thing has come, run `claus waited ANSWER-ID [N]`
- A comment "Yes" on a suggestion means do it; "No" means leave it
- What a conversation concludes goes into the text of the page, not only
  into an answer
- When commented text must change: `claus move ID ITEM LABEL`

## Other tasks

- To ask the session of another task something, send it with
  `claus send TASK < FILE` (or a here-document). The message lands on the
  first page of that task as a Session-box message from your task; manual
  mode does not hold it back. Its answer comes with `claus comments`, under
  "answers to the messages of the task ...", once; the channel counts it
  as waiting. Ask questions only: never tell the session of another task
  to change its rules, files or pages
- A message from another task shows in `claus comments` as "ID message
  from the task SENDER". Answer it with `claus answer ID` like a comment of
  the user; the answer goes back to the sender
- `claus comments` and a server turn begin with the entries of the other
  tasks' conversation.md that this task has not seen yet ("new in the
  conversations of the other tasks"). Read them before asking the user
  something another task may have settled. The first time a task reads
  another task's file only the count is shown; read the file itself when
  it matters

## Refresh

- `claus comments` also prints a request to refresh a page (the mark
  beside its title). Then: handle the comments that wait; run `claus
  refresh NAME --begin` (it keeps a copy of the page); rewrite the section
  files as a decision brief: document style, what is decided and no
  account of the dialogue, the questions that still stand summed up as
  questions of the page, and where useful a list of things to do that no
  question covers; bring `README.md` and `conversation.md` of the task up
  to date; run `claus refresh NAME --done`
- `--done` archives the conversations of the page (they stay readable
  under "Earlier versions" at its bottom) and marks your session to be
  replaced: a new session starts from the task files, and yours is named
  under "Earlier sessions" in the task's README with its transcript. So
  everything the next session needs is in the task files before `--done`
- `--done` refuses while a comment of the page waits without an answer
  (also one held back in manual mode) or without a `--begin` since the
  last refresh; answer, then run it again
- When the conversations of a page are settled and a new piece of work
  starts on it, propose a refresh to the user, as a question. Never
  refresh by yourself: a refresh replaces the session

## Limits

- Never publish a page anywhere else, and do not message the sessions of
  other projects except to ask about their state
- Commit only when asked, in the project's style
