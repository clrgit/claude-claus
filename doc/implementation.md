# Implementation

What stands behind the [README](../README.md): the idea of the setup, the
commands beside `start`, `serve` and `stop`, the plugin, the settings, what
a page looks like and how a project is laid out

## The idea

The setup is meant to send few tokens. A session edits section files and
never builds a page: the server adds the look, the menu, the numbers and the
scripts at every request. A session reads the waiting comments with one
command and answers each with another. Grunt work goes to a worker agent on
its own model, so its tool output stays out of the session's context

## The other commands

- `claus task NAME`: makes `tasks/NAME/` with `README.md` and
  `conversation.md`, and adds a row to `tasks/README.md`
- `claus page NAME [--task T] [--title TEXT]`: makes the page
  `tasks/T/pages/NAME/` with `page.json`, an Updates and an All changes
  section, and prints its address
- `claus usage`: tokens and calls of the sessions of the project
- `claus --help`: every command with its options

The session uses the other commands itself: `claus comments` (what waits),
`claus answer ID` (an answer on stdin), `claus wait`, `claus waited`,
`claus move`, `claus refresh` and `claus channel`. When no terminal holds a
task and comments are released, the server runs one turn of the task's
session by itself (`claude -p`), logged in `.claus/turns.log`

## The plugin

`plugin/` is a Claude Code plugin: the skill `claus` (the rules a task
session follows, in `plugin/skills/claus/SKILL.md`) and the command `claus`.
`claus start` loads it with `--plugin-dir`, appends the rules of the skill to
the session's system prompt and adds the agent `worker` of
`template/worker.md`, so nothing has to be installed

## claus.json

An optional `claus.json` in the project directory sets the models of the
session and of its worker, the size at which a session is compacted, the
idle hours, the channel and the turns of the server, for the project or per
task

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
  .claus/                     the store, session ids, port and logs; out of git, or only store.db and seen.json in it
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

## How it works

The map of claus for someone who will change it. What a reader sees is in
[user-guide.md](user-guide.md) with the setup, the commands in
[commands.md](commands.md)

### The pieces

- `bin/claus`: the command, one Python file. It sets `CLAUS_HOME` to the repository when it is not given, puts `lib/` on the path and dispatches in `main`
- `lib/claus_server.py`: the HTTP server, the store (`Store`), the index page (`index`) and the turns of the server (`turn_loop`, `turn_run`)
- `lib/claus_pages.py`: renders a page from its section files (`render`, `number`, `versions`) and reads the transcripts for the Session list (`session`, `parse`, `typed`, `earlier`)
- `lib/claus_md.py`: the Markdown dialect of the section files (`render`, `inline`, `items`)
- `lib/claus_paths.py`: every path of the program, derived from `CLAUS_HOME`: the command, the skill file, `template(name)`
- `template/review.html`: the look and the scripts of a page: the style, the sync script (mode, Sync, Send, refresh mark) and the comment script (comments, answers, ticks, circles, Next, menu counts)
- `template/claude-section.html`: the section Claude, with its own style and script, which fill Session and Activity from `/_session/NAME`
- `template/claude-shim.js`: `window.claude.use('db')` for the page scripts, on top of `/_api/NAME/`
- `template/worker.md`: the agent `worker`; its first paragraph is the description, the rest the prompt
- `plugin/`: a Claude Code plugin, `.claude-plugin/plugin.json`, the skill `skills/claus/SKILL.md` and `bin/claus`, a link to the command

### The server and the store

`claus serve` (`serve` in `claus_server.py`) runs a `ThreadingHTTPServer` on `127.0.0.1`, port from `.claus/port`, writes `.claus/server.pid` and starts `turn_loop` in a thread. `handler` routes the requests:

| Path | What it gives |
|---|---|
| `/` or `/artifacts.html` | the index page, made by `index` at every request: a row per task with the state of its session, its context, its pages and their counts, its last change (`changed`) and the link that stops or starts it |
| `GET, PUT /_task/TASK` | whether the task is stopped, `{task, stopped}`; PUT `{"stopped": bool}` writes it to `claus.json` (`claus_stats.set_setting`, `stopped`) |
| `/NAME/` | the page, rendered by `claus_pages.render`, `?version=TIME` for an earlier one; `Last-Modified` from `claus_pages.mtime` |
| `/_api/NAME`, `/_api/NAME/COLL[?since=V]`, `/_api/NAME/COLL/ID` | the store: page info, a collection, one document (GET, PUT, PATCH, DELETE) |
| `/_session/NAME` | the Session and Activity of the page's task as JSON, from `claus_pages.session` |
| `/_held?task=T[&for=N]` | holds the task T for 30 s, or N s up to an hour, so the server runs no turn of it; gives all holds |
| `/_doc/FILE.md` | `README.md` of the project or a file of its `doc/`, as text |
| `/_usage`, `/_turns` | the last 100 lines of `.claus/usage.log` and `.claus/turns.log` |
| `/_shim/claude-shim.js` | the shim |

A path that is no page is looked for in `artifacts/NAME/` of the project; `wrap` adds the shim to its HTML. Every write to `/_api/` calls `usage_check`, which logs the figures of `/usage` once a day

The store is the SQLite file `.claus/store.db`, one table `documents`: page (`artifact`), collection, document id, `data` as JSON, `version`, `deleted`, `updated_at`. The version of a page is the highest version of its documents, and every write gives the document the next one (`Store.write`). PATCH merges into the old data, DELETE keeps the row as a tombstone. A list with `since` above 0 gives the changes after that version, deleted ones included; that is how the shim polls (every 4 s, `onSnapshot`)

The collections of a page:

- `comments`: the user's comments `{section, item, label, text, createdAt, updatedAt}` and Claude's answers `ID-rN` with `by: "claude"` and `replyTo`; `handled`, `wings`, `choice`, `asks`, `yesno`, `waits` on them as below
- `sync`: `state` `{mode, released}` and `refresh` `{requested, done}`
- `said`: per entry of the Session list, `{open: bool}`
- `marks`: suggestions closed the old way, only read
- `comments-TIME`: the comments archived by a refresh

### How a page is rendered

`claus_pages.source` finds `tasks/*/pages/NAME/` with a `page.json`. `render` takes its section files in the order of their names (`files`: `NN-name.md`, or `.html`), turns each into HTML with `claus_md.render` (the id of the section comes from `## Title {#id}`) and numbers the subsections with `number`. The dialect in `claus_md.render`: `##` and `###` headings, lists nested by indent, tables, code blocks, `>` notes, paragraphs starting with `**Suggestions**` or `**Recommended**` (`p.sug`) or `**Decided**` (`p.decided`), a paragraph starting with `(?)` or `(y/n)` (`p.ask`, `p.ask yesno`), lines starting with `<` as raw HTML, and inline code, bold, italic, links and `{ok:...}` chips

`number` keeps the numbers in `numbers.json` of the page, keyed by section id and heading text. A new subsection gets the number of the one before it and a letter, with `data-new`; the number is the attribute `data-n` of the h3, shown by CSS. `render` has a `renumber` parameter that numbers afresh, and no caller passes it

The page is the template with its parts replaced: the style of `review.html`, the menu from `nav` of `page.json`, the eyebrow linked to `/`, the title with the refresh mark, the sections (Updates gets the refresh sign, the others 1, 2, 3), the section Claude from `claude-section.html` with `@NAME@`, the links to earlier versions, and the scripts of `review.html` with the page name and the `LABELS` of `page.json` put in

An earlier version is a directory `.history/TIME/` of the page, copied by `claus refresh NAME --begin` (`versions`). Rendered with `?version=TIME`, it has no Claude section, reads its comments from `comments-TIME` and is read only: a script blocks the clicks and makes writes do nothing

### How comments reach a session

A comment waits (`waiting` in `bin/claus`, `turn_waiting` in the server) when it is not by Claude, has text, is not handled and has no answer. In manual mode a comment whose `updatedAt` or `createdAt` is after `released` of `sync/state` is held back: the page writes `released` at Sync and Send, and in live mode everything is released. `claus comments` prints what waits on the pages of `$CLAUS_TASK` (`task_pages`, `listing`) and says how many are held back and whether a refresh is asked for (`refresh_open`)

A session keeps no watch of its own and is called only by what the user does: a line in its terminal, or comments released on a page. The watching is the server's and the channel's, processes without a context, which use no tokens. The exception is `claus wait`: as a background command of a session it ends at the time limit of the command (ten minutes when none is given, two hours at most), and the session is then called once on its whole context only to start it again

There are three ways a session hears of it, all built on `watch` (or `turn_waiting`): the comments are ready when they have been unchanged for a while, at once in manual mode and for a refresh request

- The channel: `claus start` gives the session an MCP server, `claus channel` (`channel`), which speaks JSON-RPC on stdin and stdout and sends a `notifications/claude/channel` notice when comments are ready, again every 120 s while they wait. It holds the task through `/_held`. Log: `.claus/channel.log`
- `claus wait` (`wait`): blocks until comments are ready, prints them and holds the task for ten minutes
- A turn of the server: `turn_loop` looks every 5 s at the tasks with pages (`turn_tasks`). When comments are ready (60 s still, at once in manual mode or for a refresh), the task is not held, turns are on (`turns_on`, `server-turns` of `claus.json`), the task is not stopped (`claus_stats.stopped`) and the comments have not been tried before (`.claus/turns-tried.json`), `turn_run` runs `claus start TASK --turn`, one turn at a time, and logs it to `.claus/turns.log`

An answer is written by `claus answer ID`: a PUT of `ID-rN` in `comments` with the text from stdin and the item and section of the comment, `asks` (default empty), `yesno` (which implies `asks`) and `waits`, the paragraph numbers that ask, that yes or no answers and that wait. Then the comment is PATCHed with `handled`. `claus waited` takes numbers out of `waits`, `claus move` gives a comment a new item and label. The page writes the user's ticks as `wings` on the answer and a yes or no as a comment with `choice`

### How a session is started and replaced

`start` in `bin/claus` makes the task directory when it is missing (`task_dir`), restarts the server (`claus serve`, log `.claus/server.log`) unless it runs a turn, and calls `build`. `.claus/sessions.json` maps a task to `{id, replace, page}`. `build` starts a new session id when the record is marked `replace` by a refresh, at the first `--new`, when the transcript is missing, or when it is older than `idle-hours` (12); else it resumes. A replacement is logged by `replaced_log` to `.claus/sessions.log` with the size of the context and the idle hours. The settings come from `settings`: option, then the task in `claus.json`, then the project, then `DEFAULTS`

The command is `claude --plugin-dir plugin --model M --agents ... --autocompact LIMIT --name PROJECT-TASK --append-system-prompt PROMPT` with `--session-id` or `--resume`. The prompt is `SKILL.md` without its front matter, a section "This session" (project, task, server, new or resumed) and a paragraph on the channel or on the turn. The agent `worker` is `template/worker.md` on `worker-model`. The channel is `.claus/channel.json` with `--mcp-config` and `--dangerously-load-development-channels server:claus`. The environment has `CLAUS_TASK`, `CLAUS_URL`, `CLAUS_STORE` and `bin/` on the `PATH`. A turn adds `-p` with a fixed prompt, `--permission-mode acceptEdits` and `--output-format json`, and replaces the process

In a terminal (`terminal`) claude runs as a child, and `keeper` holds the task every 10 s. When the record is marked `replace` and the transcript has been still for 20 s, `keeper` ends claude and `terminal` starts it again through `build`, now as a new session that starts from the task files. A context that fills is compacted by claude at `context-limit` (150000)

`claus refresh NAME --done` marks the record, and writes a line under "## Earlier sessions" in `tasks/TASK/README.md` with the old session id, its transcript, the page and where its comments and sections are archived. It refuses while comments wait or are held back, or without a `--begin` since the last refresh

### The Session list and Activity

`claus_pages.session` reads the transcript of the task's session: `transcript` takes the id from `.claus/sessions.json` and the file from `~/.claude/projects/` (the path of the project with every other character than letters and digits as `-`), or the newest transcript there. `parse` reads it, cached by size and time, and `typed` keeps only what the user typed: harness tags, meta lines, tool results and messages of other origins are left out. An entry is the user's message and the text the session wrote after it, its id the uuid of the message and the id of a piece `UUID-N`. Entries stand newest first, and the transcripts named under "Earlier sessions" (`earlier`) follow, oldest last. Activity is the last 40 tool calls, each by its description, file, summary or skill

The page asks `/_session/NAME` every 15 s, and in manual mode only at a Sync; `claude-section.html` renders the pieces as Markdown in the browser, keeps opened and closed entries in `said`, and makes each paragraph commentable with the item `said:PIECE:N`

## The documents

- [commands.md](commands.md): every command of `claus` with its options
- [user-guide.md](user-guide.md): setting up a project (`claus.json`, tasks, `.claus/`, the permissions of a session without a terminal), writing a page, and every mark of a page for the reader in the browser
