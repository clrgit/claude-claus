# claude-claus

Claus is a browser interface for Claude Code sessions. You read and comment
review pages in a browser; a Claude Code session per task writes the pages
and answers your comments under them. A local server renders the pages from
Markdown section files, keeps the comments in a store, and tells the session
of the task when comments wait

The setup is meant to send few tokens. A session edits section files and
never builds a page: the server adds the look, the menu, the numbers and the
scripts at every request. A session reads the waiting comments with one
command and answers each with another. Grunt work goes to a worker agent on
its own model, so its tool output stays out of the session's context

## What it needs

- Python 3, standard library only (the server uses `http.server` and
  `sqlite3`). It is used with Python 3.9
- Claude Code: the `claude` command on the `PATH`
- A browser on the same machine. The server binds to `127.0.0.1` and has
  no access control: anyone who reaches the port reads and writes

## Starting on a project

The command is `bin/claus` in this repository. Put `bin/` on your `PATH`, or
call it by its full path, and run it in the directory of your project

```sh
cd ~/my-project
claus start              # server, task main, and its Claude session in this terminal
claus url                # the address of the server, e.g. http://localhost:8787/
```

- `claus start [TASK]`: makes `tasks/TASK/` when it is missing (default
  `main`), starts the server of the project anew, and runs the Claude session
  of the task in this terminal. The session is resumed, or a new one is
  started when it has been idle for 12 hours (`--new`: always). Claude shows
  a warning about development channels at every start, confirm it with Enter
- `claus serve [--port N] [--bind ADDR]`: runs the server alone, in the
  foreground. `claus start` runs it for you in the background, with its log
  in `.claus/server.log`
- `claus stop`: stops the server of the project
- `claus task NAME`: makes `tasks/NAME/` with `README.md` and
  `conversation.md`, and adds a row to `tasks/README.md`
- `claus page NAME [--task T] [--title TEXT]`: makes the page
  `tasks/T/pages/NAME/` with `page.json`, an Updates and an All changes
  section, and prints its address
- `claus usage`: tokens and calls of the sessions of the project
- `claus --help`: every command with its options

The address without a page name is the index: a row per task with the state
of its session and its pages. A page is at `http://localhost:PORT/NAME/`. The
port is 8787, or the next free one, and is kept in `.claus/port`

The session uses the other commands itself: `claus comments` (what waits),
`claus answer ID` (an answer on stdin), `claus wait`, `claus waited`,
`claus move`, `claus refresh` and `claus channel`. When no terminal holds a
task and comments are released, the server runs one turn of the task's
session by itself (`claude -p`), logged in `.claus/turns.log`

### The plugin

`plugin/` is a Claude Code plugin: the skill `claus` (the rules a task
session follows, in `plugin/skills/claus/SKILL.md`) and the command `claus`.
`claus start` loads it with `--plugin-dir`, appends the rules of the skill to
the session's system prompt and adds the agent `worker` of
`template/worker.md`, so nothing has to be installed

### claus.json

An optional `claus.json` in the project directory sets the models of the
session and of its worker, the size at which a session is compacted, the
idle hours, the channel and the turns of the server, for the project or per
task. See `doc/setup.md`

## What a page looks like

```
my-project · main · 2026-11-27                         (link to the index)
Title of the page  (refresh mark)
+----------------+---------------------------------------------+
| PAGE           | 1 Updates                                   |
|  1 Updates     | 2 Design                                    |
|  2 Design  3 1 |   2.1 Subsection                            |
|  ...           |   A paragraph. Click it to comment          |
|                |     [ your comment ]                        |
| CLAUDE         |     Claude's answer, paragraph by paragraph |
|  Session       |     with a check mark beside each       (v) |
|  Activity      |                                     Next ↓ 4|
| Live, Sync, Send                                             |
+----------------+---------------------------------------------+
```

The title has a refresh mark beside it, which asks the session to rewrite
the page as a decision brief. The menu at the left lists the sections, with
counts of what waits for you and, in green, of what waits for Claude. A click
on any heading, paragraph, list item or table row opens a comment box; a
comment on a heading is on everything under it. Claude's answer stands under
the comment, one paragraph at a time, each with a check mark to tick it off,
a question mark where it asks something, and yes and no circles where yes or
no answers it. A conversation folds away when every paragraph is ticked. The
link Next at the right edge of the window moves to the next place that waits
for you. The line "Live, Sync, Send" in the bottom left corner sets the mode.
In live mode your comments go to Claude when they have been still for a
minute. A click on Sync or Send enters manual mode: everything is saved at
once, and goes to Claude only at the next Sync or Send. The section Claude
has Session, the exchanges with the session in the terminal, newest first,
with a box for a message to the session, and Activity, the last things the
session did

## The layout of a project

```
my-project/
  claus.json                  optional settings
  .claus/                     the store, session ids, port and logs; keep it out of git
  tasks/
    README.md                 the list of tasks
    main/
      README.md               what the task is, where its files are, where it stands
      conversation.md         Abstract, and dated Decided, Concluded and Open entries
      worker.md               what the workers of the task have learnt
      pages/
        NAME/
          page.json           title, h1, eyebrow, lede, nav, labels
          01-updates.md       one Markdown file per section, in the order of the names,
          02-design.md        each starting with "## Title {#id}"
          99-changes.md
```

A session starts from `tasks/README.md` and the `README.md` and
`conversation.md` of its task: they are all that carries over when a session
is replaced

## More

- `doc/page.md`: every mark of a page, for the reader in the browser
- `doc/commands.md`: the commands and their options (not written yet; until then `claus --help`)
- `doc/setup.md`: `claus.json` and the setup of a project (not written yet)
- `doc/writing-a-page.md`: the syntax of section files (not written yet; until then `plugin/skills/claus/SKILL.md`)
- `doc/how-it-works.md`: the server, the store and the turns (not written yet)
