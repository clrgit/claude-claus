# User guide

For the user of claus on a project of their own: how the project is set up,
how a page is written and edited by hand, and what every mark of a page means
to its reader. The commands are in [commands.md](commands.md)

## Setting up a project

What a project needs besides the [README](../README.md): its settings, its
tasks, the directory `.claus/` and the permissions of a session that runs
without a terminal

### claus.json

An optional file `claus.json` in the project directory. `claus start` reads
it from the directory it is run in, so run it there. Every key is optional:

| Key | Default | What it does |
|---|---|---|
| `user-model` | `fable` | Model of the session that talks to you (`claude --model`) |
| `worker-model` | `opus` | Model of the agent `worker` the session hands grunt work to |
| `context-limit` | `150000` | Tokens at which the session is compacted (`claude --autocompact`) |
| `idle-hours` | `12` | Hours without use after which the session of a task is replaced by a new one |
| `channel` | `true` | The server tells a session in a terminal that comments wait; `false` turns it off, and the warning about development channels with it |
| `server-turns` | `true` | The server runs a turn of a task's session when no terminal holds it; `false` turns it off |
| `usage-log` | `false` | The server keeps the token counts of every task in `tasks/TASK/usage.json`, so they survive a deleted transcript. It holds for the project and is also set by the link "Token-use log" on the index page |
| `stopped` | `false` | Under `tasks` only: the task is stopped, see "Stopping a task". Written by the links "stop" and "start" and by `claus task NAME --stop` |

A value under `tasks` holds for that task alone and beats the project's.
An option of `claus start` beats both (`--user-model M`, `--worker-model M`,
`--context-limit N`, `--idle-hours H`, `--channel`, `--no-channel`);
`server-turns`, `usage-log` and `stopped` have no option. An unknown key, or a `channel` that is not
`true` or `false`, stops `claus start` with an error

```json
{
  "user-model": "opus",
  "idle-hours": 24,
  "tasks": {
    "docs": {"worker-model": "sonnet", "server-turns": false}
  }
}
```

`claus start TASK --dry-run` prints the settings that hold for a task
without starting anything

### Tasks

A task is a line of work with a session of its own. `claus task NAME`
makes it, and `claus start TASK` makes it when it is missing (`main` when no
task is given). Either one writes:

- `tasks/NAME/README.md`: what the task is, where its files are, where it
  stands
- `tasks/NAME/conversation.md`: Abstract and Conclusions, the decisions of
  the task
- `tasks/NAME/pages/`: empty; `claus page NAME --task T` adds a page
- `tasks/README.md`, the list of tasks, with a row for the new task

Existing files are left as they are. The session writes the rest of the
task, such as `worker.md`. The whole layout is in
[implementation.md](implementation.md#the-layout-of-a-project). The task
files belong in git: they are all that a new session of the task starts from

### .claus/

`.claus/` holds the state of the project on this machine: the store of
comments (`store.db`), the port, the session id of each task
(`sessions.json`), the pid and log of the server, the configuration of the
channel and the logs of turns, replaced sessions and usage. It is made by the
first `claus start` or `claus serve`. claus does not touch `.gitignore`: to
keep the project on one machine, add the line `.claus/` to it yourself

### Working on several machines

The task files and `claus.json` are in git and follow the repository. Of
`.claus/` two files are worth moving: `store.db`, the comments and answers
of the pages, and `seen.json`, what each task has read of the other tasks'
conversations. The rest belongs to the machine. Ignore it and keep the two:

```
.claus/*
!.claus/store.db
!.claus/seen.json
```

- Commit and push before you leave a machine, and pull before `claus start`
  on the next. `store.db` changes with every comment and every turn
- `store.db` is a binary file that git can't merge. When both machines
  changed it, choose one side: `git checkout --ours .claus/store.db` or
  `--theirs`
- The sessions do not move: `sessions.json` names transcripts under
  `~/.claude/projects/` of the machine. On another machine a task starts a
  new session from its task files, and the section "Claude" of a page and
  the links under "Earlier sessions" are empty for the sessions that ran
  elsewhere

### The session without a terminal

When comments of a task are released (live mode: still for a minute; manual
mode: Sync or Send) or a refresh of a page is requested, and no `claus
start` of the task holds it, the server runs one turn of the task's session
itself, as `claude -p` in the project directory. It does so once for the same
comments, only for tasks that have pages, and only while the server runs.
Each turn is a line of `.claus/turns.log`, also shown at `/_turns`

Such a turn accepts edits (`--permission-mode acceptEdits`) but has nobody
to confirm a command. claus sets up no allow list: give one in the
project's `.claude/settings.json`. The session runs `claus` as a plain
command, so that is the one entry it always needs:

```json
{
  "permissions": {
    "allow": ["Bash(claus *)"]
  }
}
```

Add what your tasks run besides, such as `Bash(git *)` or a test command.
A command that is refused is not retried: the session names it in its answer
as a question to you, and the turn's line in `turns.log` lists it after
`denied:`

### The plugin

The plugin needs no step of its own: `claus start` loads the plugin, the rules and the
worker from where claus is installed, see
[implementation.md](implementation.md#the-plugin)

## Writing a page

A page is written by the Claude session of its task. This is for a person
who edits a section file by hand, or wants to know what the session does.
The syntax of a section file is in the part "Pages" of
[the skill file](../plugin/skills/claus/SKILL.md), which is what a session
is told, and is not repeated here

### Where a page is

A page is the directory `tasks/TASK/pages/NAME/` of the project

- `page.json`: the title, the heading, the line above it, the lede, the
  name in the menu, and the explanation of every status label
- One Markdown file per section, shown in the order of the file names
  (`01-updates.md`, `02-design.md`, `99-changes.md`). A file starts with
  the heading of its section and its id: `## Title {#id}`
- `numbers.json`: the numbers of the subsections, kept by the server. Leave
  it alone

`claus page NAME --title "..."` makes the directory with `page.json`, the
first section, Updates, and the last, All changes

### Editing

- Change a section file in any editor and save it. There is no build: the
  server renders the page at every request, and adds the menu, the numbers,
  the look, the scripts and the section Claude
- The page is at `http://localhost:8787/NAME/` (`claus url` prints the
  address of the server). In live mode an open page reloads by itself when
  a file has changed; in manual mode at the next Sync
- A new section is a new file. Its place in the page is the place of its
  name in the order of the file names
- A new subsection gets a placeholder number, the number before it and a
  letter, and the numbers that exist stay as they are

### What to leave to the session

- A comment sits on the text it was made on. When commented text is
  rewritten, the comment is shown at the end of the page under "Comments on
  text that has since changed", unless the session moves it (`claus move`).
  So change commented text only when you must
- The conventions of a page, such as the Suggestions paragraph that ends a
  section, the Decided paragraph before it, and the questions marked `(?)`
  and `(y/n)`, are in the skill file. What the reader sees of them is in
  [The page, for its reader](#the-page-for-its-reader)

## The page, for its reader

A claus page is a document that a Claude session writes and you read and
comment in the browser. The session reads your comments and answers them on
the page. This manual says what every mark of a page is and what a click on
it does

The pages are served on this computer only, at http://localhost:8787/NAME/

### The parts of a page

- The line above the title names the project, the kind of page and its
  date. It is a link to the list of the pages
- The title, with the refresh mark to its right (see
  [The refresh mark](#the-refresh-mark)), and a short lede under it
- A short paragraph on how to comment stands above the first section
- The menu at the left lists the sections and their subsections. A click
  on an entry goes to it
- The sections are numbered 1, 2, 3, and their subsections 1.1, 1.2. The
  first section, Updates, holds only the latest changes and has a circular
  arrow in place of a number. The last numbered section, All changes, lists
  every earlier change, newest first
- A number, once given, stays with its subsection, so a number you refer to
  keeps pointing at the same text. A subsection added later gets the number
  before it and a letter (3.2a), in italics and in the colour of the part;
  the mouse-over says it is a placeholder
- A paragraph marked DECIDED, with a green bar at its left, says what is
  decided in that subsection, in the words of a manual
- Small labels in the text (chips) say the state of a thing, such as
  "built" or "not built". The mouse-over explains each label
- The last section, Claude, is not numbered (see
  [The Claude section](#the-claude-section))
- At the very bottom stand the links to the earlier versions of the page,
  when there are any

#### The counts in the menu

An entry of the menu can carry up to three counts

| Count | What it counts |
| --- | --- |
| a plain number | your comments in the section |
| green ◌ N | places that are with Claude: your comments that Claude has been handed and not yet answered, and paragraphs where Claude says it is waiting for something |
| orange ● N | places that wait for you: paragraphs of answers to tick, questions to answer, suggestions to say yes or no to. The entry also gets an orange bar at its left |

The orange counts add up to the number on the Next link

### Commenting

- A click on a heading, a paragraph, a bullet, a table row or a note opens
  a comment box under it. A click on a link, or a click that ends a text
  selection, opens nothing
- A comment on a section or subsection heading is a comment on all that
  stands under it; the mouse-over of the heading says so
- Type the comment. It is saved shortly after you stop typing and when you
  leave the box. Ctrl+Enter, Escape or a click elsewhere leaves it
- A click on a comment edits it again. A comment left empty is deleted.
  The small × at its right deletes it, after a confirmation
- Comments are shared: everyone who opens the page sees them
- A comment that has gone to Claude and has no answer yet has a turning
  circle at its right, until the answer arrives
- When Claude has answered a comment, the comment turns italic and can no
  longer be changed or deleted. The answer follows under it as ordinary
  paragraphs, code in a monospaced block
- Every paragraph of an answer can be commented in turn, by a click on it,
  so a conversation can go as deep as it needs
- An answer of more than one paragraph ends with a link "Comment on all N
  paragraphs", which opens one box for the whole answer, and a check mark
  that ticks all its paragraphs
- When the text a comment sits on is rewritten and the comment is not moved
  with it, the comment is shown at the end of the page under "Comments on
  text that has since changed"

### The circles on an answer

Every paragraph of an answer has a circle at its right. A paragraph that is
neither ticked nor commented stands out with an orange background and bar,
and counts in the menu and on the Next link

| Mark | What it means | What a click does |
| --- | --- | --- |
| empty check mark | not read yet | ticks the paragraph as read |
| filled check mark | read | takes the tick back |
| double check mark, on the first paragraph of a longer answer | all paragraphs of the answer | ticks them all; when all are ticked, takes all the ticks back |
| question mark | Claude waits for your answer here | opens a comment box; the paragraph is ticked when you leave the box with text in it |
| a check mark and a minus, side by side | a yes or no question | yes or no; the chosen circle is filled |
| turning circle | Claude is waiting for something (a test, a worker) | nothing: it cannot be ticked and does not count |

- Ticking a paragraph also ticks everything below it: the answers to
  comments on that paragraph, and the answers below those
- A comment on a paragraph counts as ticking it. Its circle shows the check
  mark and says so in the mouse-over
- A yes or no is kept as a comment "Yes" or "No" on the paragraph, so Claude
  reads it as it reads any comment. A click on the chosen circle takes the
  answer back while Claude has not handled it; a click on the other circle
  changes it
- Answering a question, by a comment, by yes or no or by its check mark,
  also ticks the paragraphs before it in the same answer, back to the
  nearest one you have commented on

### Questions and suggestions in the text

#### Questions

- A question of the page itself has the circles of a question in an
  answer: a question mark, or yes and no. It is highlighted until you
  answer it
- Answer it with a comment, or with yes or no. Under the question usually
  stands a paragraph "Recommended" with what the session would do
- A question that has a DECIDED paragraph after it in the same subsection
  is closed: it shows a single check mark, is not highlighted and is not
  counted. A yes or no you gave stays visible, and a click still opens a
  comment on it

#### Suggestions

- A paragraph that starts with "Suggestions" or "Recommended" is a
  proposition, and has a check mark and a minus at its right
- Yes means do it: Claude reads it as a comment and acts on it. No means
  not now: the suggestion is greyed and cut to its first lines, and shows
  in full while the mouse is over it
- To have a suggestion changed rather than done, comment on it
- A suggestion is also settled when the conversation under it is settled,
  and a "Recommended" when you have answered the question above it and it
  has no open conversation of its own. It is then greyed and shows one
  green check mark in place of the two circles. A new comment or a tick
  taken back opens it again

### Folded conversations

- The conversation on a piece of text is folded away when it is settled: it
  has an answer, every comment in it is answered, and every paragraph of
  every answer is ticked or commented
- What is left is one line, "▸ Conversation, N comments:" and the first
  words of the first comment. A click opens it, a second click folds it
  again
- A new comment on the text, or a tick taken back, opens it for good
- What a conversation concluded is written into the text of the page, so a
  reader of the folded page misses nothing

### The Next link

- At the right edge of the window, halfway down, stands a link "Next ↓ N".
  It stays in place as the page scrolls
- N is the number of places that wait for you: unticked paragraphs of
  answers, open questions and open suggestions. A "Recommended" under a
  question is not a place of its own: the question is
- A click moves to the next such place below and outlines it. After the
  last one it starts again from the top
- The link is not shown when nothing waits for you

### Live, Sync, Send

In the bottom left corner, in line with the menu, stands one line: "Live,
Sync, Send". Whatever you do on the page is saved at once in both modes;
the mode decides when Claude is handed it, and when the page shows what
changed elsewhere

- Live mode, Live in bold: your comments go to Claude when they have been still for a short
  while, a minute at most, and the page
  takes in new comments and answers by itself. When the page itself has
  changed it reloads
- A click on Sync or Send in live mode enters manual mode and does nothing
  else. Sync and Send are then in bold
- In manual mode Claude is not handed what you write and the page stands
  still, until you press one of the two
- Sync hands your comments to Claude and takes in what has changed, and
  reloads the page when there is a new version of it. Its count, "(↓N,
  ↑M)", is N changes on the server not yet shown and M comments not yet
  handed
- Send only hands your comments to Claude and leaves the page as it is. Its
  count is "(↑M)". After Send the turning circle on a comment keeps turning
  until a Sync shows the answer
- A count of zero is left out, and the brackets with it when both are
- A click on Live goes back to live mode and takes in the changes

Manual mode is for writing several comments and handing them over as one
round

### The refresh mark

- The circular arrow to the right of the title regenerates the page as a
  decision brief: what is decided, in document style, without the dialogue
  about details; the questions that still stand, as questions of the page;
  and where useful a list of things left to do
- A click asks for a confirmation, then syncs, if the page is in manual
  mode, and sends the request. While the request is open the mark turns and
  cannot be clicked. The page reloads by itself when the brief is written
- The conversations are not lost: each earlier version is kept, read only,
  with its comments and answers, and linked under "Earlier versions" at the
  bottom of the page
- An earlier version has a line on top that says it is read only and links
  back to the page. It has no Claude section, and only its links and its
  folded lines respond to a click
- Beside the mark stands "refreshed" and the date and time of the last
  refresh
- A refresh also replaces the Claude session of the task by a new one,
  which starts from the files of the task

### The Claude section

The last section, Claude, has its own header in the menu, set apart from
the sections of the page, and two parts without numbers

#### Session

- At the top, a box takes a message to the session of the task. Ctrl+Enter
  or leaving the box sends it. Your messages are shown under it, newest
  first, each with the reply
- Below it, one entry per exchange with the session, newest first, also
  from the earlier sessions of the task. Its line shows the date and time
  and the first line of what was typed; a count says how many exchanges
  there are and how many are open
- An open entry shows the input in full in a white box and then what the
  session wrote, on the usual background. Every block of it can be
  commented
- The two newest entries are open and the others closed and dimmed. A
  click on the line of an entry opens or closes it, and it stays so; the
  mouse-over then says it was set by hand
- With the mouse over an entry, a double check mark appears in its line. A
  click closes that entry and every older one

#### Activity

- The last tool calls of the session, newest first, each with its time,
  the tool and what it was for, with the time the list was read
- The list is read again every 15 seconds; in manual mode, and for the
  Session list as well, only on Sync

### Stopping a task

A task that is finished is stopped, so that it is no longer worked on:
the server runs no turn of a stopped task, whatever waits on its pages.
Its pages, its comments and its session stay as they are, and comments
made on its pages wait until it is started

- On the index page: the link "stop" or "start" at the right of the row
- On a page of the task: the start mark and the stop mark beside the
  title, after the refresh mark. The mark of the state the task is in is
  filled, a click on the other one changes it, and the mouse-over of each
  says what it is
- `claus task NAME --stop` and `claus task NAME --start`

A session of the task that runs in a terminal is not ended by a stop.
`claus start NAME` in a terminal starts a stopped task and says so

### The index page

http://localhost:8787/ lists the tasks of the project in a table, and
reloads itself every 15 seconds

| Column | What it shows |
| --- | --- |
| Task | the name of the task and the first sentence of its description |
| Session | the state of its Claude session (terminal, turn, idle, none, stopped, each explained in a mouse-over), a short session id, and "to be replaced" after a refresh |
| Context | how large the session has grown and when it last did something |
| Pages | a link to each page, with labels such as "N waiting", "N held back" (comments kept back in manual mode), "refresh asked" and "manual" |
| Last change | the date and time of the last change of the task: the newest of the files under `tasks/TASK/` and of the comments and answers on its pages; the mouse-over says which |
| | the link "stop" or "start" of the task. The stopped tasks stand last, in grey |

Under the table stand the pages that belong to no task, and links to the
logs of the turns and of the usage

### Help

The last entry of the menu of every page, and a link at the foot of the
index page, is "Help": http://localhost:8787/_help/ lists the documents of
claus, and a click on one shows it as a page. A help page has no comments,
no numbers and no Claude section
