# claus(1)

## NAME

claus - pages, comments and Claude sessions of the tasks of a project

## SYNOPSIS

```
claus [-p PAGE] COMMAND [OPTIONS] [ARGUMENTS]
claus [help | --help]
```

## DESCRIPTION

`claus` serves the pages of a project on localhost with a document store
for their comments, and runs one Claude session per task of the project.
The user starts a session with `claus start`; the session reads and
answers the comments with the other commands. The setup of a project and
the settings of `claus.json` are in the [user guide](user-guide.md#setting-up-a-project),
what a session does with the commands in
[SKILL.md](../plugin/skills/claus/SKILL.md)

A command is run in the directory of a project. The project is the
nearest directory upwards that has `.claus/`, else the current one.
`start` and `serve` use the current directory

## OPTIONS

- `-p PAGE`, as the first argument: the command works on that one page.
  `CLAUS_PAGE` does the same. `channel` also takes `-p` after the command
- `claus` and `claus help` print the help text, the header of `bin/claus`.
  `claus --help` and an unknown command print it when no page is given

## COMMANDS

### Commands the user runs

#### start

```
claus start [TASK] [--new] [--user-model M] [--worker-model M] [--context-limit N]
            [--idle-hours H] [--channel | --no-channel] [--dry-run]
```

Makes `tasks/TASK/` (default `main`) when it is missing, stops and starts
the server of the project, and runs the session of the task in this
terminal: resumed, or new after `--idle-hours` of quiet or with `--new`.
Prints the project, task, session id, models and address. While it runs,
the server runs no turn of the task

- `--user-model M`: the model of the session (default `fable`)
- `--worker-model M`: the model of its worker agent (default `opus`)
- `--context-limit N`: the session is compacted at N tokens (default
  150000)
- `--idle-hours H`: a session idle for H hours is replaced by a new one
  (default 12)
- `--new`: always a new session
- `--channel`, `--no-channel`: the channel is on by default; with it
  `claude` shows a warning about development channels at every start,
  confirmed with Enter
- `--dry-run`: changes nothing; prints the settings, the channel
  configuration and the `claude` command it would run

An option beats the value of the task in `claus.json`, which beats the
value of the project. `server-turns`, `usage-log` and `stopped` have no option. When the
port is held by something that is not the server of the project, `start`
takes the next free one, says so and writes it to `.claus/port`

`claus start TASK --turn --port N` is how the server runs one turn of a
session without a terminal (`claude -p`); it starts no server and no
channel

#### serve

```
claus serve [--port N] [--bind ADDR]
```

Runs the server in the foreground. Port: `.claus/port`, else the first
free one from 8787, kept there. Bind: `127.0.0.1`

#### stop

```
claus stop [--server]
```

Closes the project down: stops the process in `.claus/server.pid` and
every session of the project. A session of the project is a `claude`
process whose working directory is the project or below it: one started
by `claus start`, a turn of the server, or a `claude` started there by
hand. With `--server` only the server is stopped. Prints `claus: server
stopped` or `claus: no server of this project runs`, and a line per
session with its task, process and terminal. Run inside a session it
leaves that session

`claus start` stops the server by itself when its session ends and no
other session of the project runs

#### task

```
claus task NAME
```

Makes `tasks/NAME/` with `README.md`, `conversation.md` and `pages/`, adds
a row to `tasks/README.md`, prints the directory. Leaves existing files
alone

```
claus task NAME --stop | --start
```

Stops or starts a task that exists: writes `"stopped": true` of the task
to `claus.json`, or takes it out. The server runs no turn of a stopped
task, and `claus start NAME --turn` exits with an error; `claus start
NAME` in a terminal starts it. The same is done by the links on the index
page and on the pages of the task

#### page

```
claus page NAME [--task T] [--title TEXT]
```

Makes `tasks/T/pages/NAME/` with `page.json`, `01-updates.md` and
`99-changes.md`, and prints the directory and the address. T:
`$CLAUS_TASK`, else `main`. Refuses when the page exists

#### usage

```
claus usage [DIR]
```

Per transcript in DIR (default the Claude Code directory of the current
one): calls, tokens sent and written, mean and largest context. Then the
last five lines of `.claus/usage.log` and of `.claus/sessions.log`

#### url

```
claus url
```

Prints the address of the server, `http://localhost:PORT/`

### Commands a session runs

`answer`, `waited` and `move` find the page of the comment themselves when
`-p` is not given

#### comments

```
claus [-p PAGE] comments [--all] [--every] [--verbose]
```

Prints the comments that wait for an answer, as `ID on ITEM "LABEL":` and
the text; a message from the Session box as `ID message:`, a yes or no as
`[yes]` or `[no]`. Pages: those of `$CLAUS_TASK`, all with `--all` or
without the variable, one with `-p`. Held-back comments of a page in
manual mode are only counted. An open refresh request is printed after the
comments of its page

- `--every`: the answered ones too
- `--verbose`: the whole label and the paragraph of an answer or of the
  session's output the comment is on

#### answer

```
claus [-p PAGE] answer ID [--asks N,N] [--yesno N,N] [--waits N,N]
```

Stores the text on stdin as the answer `ID-rN` and marks the comment
handled. Paragraphs are separated by an empty line and numbered from 0.
Prints `answered ID`

- `--asks`: the paragraphs that wait for the user
- `--yesno`: those answered by yes or no. Without `--asks` it sets both;
  without either, `asks` is empty
- `--waits`: those that say the session waits for something

#### waited

```
claus [-p PAGE] waited ANSWER-ID [N,N]
```

Takes the paragraphs N out of the field `waits` of the answer, all of them
when no N is given. Prints what is left

#### move

```
claus [-p PAGE] move ID ITEM LABEL
```

Points the comment ID at rewritten text: sets its `item` and `label`.
Prints `moved ID`

#### wait

```
claus [-p PAGE] wait [--quiet N] [--verbose] [--all]
```

Polls every 5 s until comments wait, prints them as `comments` does and
exits. Live mode: when they have been still for N s (`--quiet`, default
60); manual mode: as soon as released ones wait. A refresh request counts
at once. A server that does not answer is waited for. Holds the task for
10 minutes after printing

#### channel

```
claus channel [--quiet N] [--again N] [--project DIR] [--all] [-p PAGE]
```

The MCP server on stdio that `claude` runs for `start`: sends the session a
notice when comments or a refresh request wait, and a repeat every N s
while they stay unhandled (`--again`, default 120, 0: none). `--quiet` as
for `wait`, `--project` the directory of the project. Ends with its stdin.
Log: `.claus/channel.log`

#### refresh

```
claus [-p PAGE] refresh [NAME] [--begin | --done]
```

The request to regenerate the page as a decision brief, made by the
refresh mark beside its title. Takes the page from `-p` when NAME is left
out

- Without an option: prints the state of the request and the copies in
  `.history/`
- `--begin`: copies the files of the page to its
  `.history/YYYYMMDD-HHMMSS/`
- `--done`: moves the comments to the collection `comments-TIME`, empties
  `marks`, closes the request and marks the session of the task for
  replacement, with a line under "Earlier sessions" in the task's README.
  Does nothing without a `--begin` since the last refresh, or while a
  comment of the page waits, held-back ones too; after the request is
  closed it does nothing

## ENVIRONMENT

- `CLAUS_HOME`: where claus is, default the repository of `bin/claus`;
  `claus` sets it for what it runs
- `CLAUS_TASK`: the task, default `main`
- `CLAUS_STORE`: the store, default `http://localhost:PORT/_api`
- `CLAUS_PAGE`: a default `-p`
- `start` passes `CLAUS_TASK`, `CLAUS_URL`, `CLAUS_STORE` and a `PATH`
  with `bin/` to the session

## FILES

- `claus.json`: the settings of the project, read by `start` and the
  server: `user-model`, `worker-model`, `context-limit`, `idle-hours`,
  `channel`, `server-turns`, `usage-log` (written by the server when the
  link on the index page is used), and `tasks` with the same keys per task and
  `stopped` (written by `claus task NAME --stop` and the stop links). An
  unknown key makes `start` exit
- `.claus/`: what the command and the server keep for the project
  - `port`: the port of the server
  - `server.pid`, `server.log`: the process of the server started by
    `start`, and its output
  - `store.db`: the store, an SQLite file
  - `seen.json`: the entries of the other tasks' conversations that each
    task has seen. It and `store.db` are the two files to keep in git when
    the project is used on several machines, see
    [user-guide.md](user-guide.md#working-on-several-machines)
  - `sessions.json`: the session of each task, and the mark of one to be
    replaced
  - `sessions.log`: a line per replaced session, with its last context
  - `channel.json`, `channel.log`: the MCP configuration of the channel
    that `start` writes, and the log of the channel
  - `turns.log`, `turns-tried.json`, `turn-last.json`: the turns the
    server has run, the comments it has run one for, and the output of
    the last one
  - `usage.log`, `usage-cwd/`: the usage of the subscription, written by
    the server at a write to the store at most once a day, and the
    directory it runs `claude -p /usage` in
- `tasks/README.md`: the list of the tasks
- `tasks/TASK/`: `README.md`, `conversation.md` and `pages/` of a task
- `tasks/TASK/pages/NAME/`: a page: `page.json`, one Markdown file per
  section, `numbers.json` with the numbers of the subsections, and
  `.history/YYYYMMDD-HHMMSS/` with the copies made by `refresh --begin`
- `~/.claude/projects/DIR/`: the transcripts of the Claude Code sessions
  of the project, read by `usage` and by the server

## EXIT STATUS

- 0: the command did its work, also when `stop` finds no server or
  `refresh --done` finds the request closed
- 1: an error, with a message on stderr: `claus.json` unreadable or with
  an unknown key, an option of a setting of `claus.json` only, a page
  that exists (`page`) or does not (`refresh`), no comment of that id, `waited` on what is not an answer, `refresh --done` refused.
  A store that does not answer ends the command with a Python traceback,
  status 1
- `start` in a terminal: the exit status of `claude`, 128 + N when it was
  ended by the signal N. With `--turn` claus becomes `claude`
- `wait` ended by Ctrl+C: 130

## EXAMPLES

```sh
claus start                      # task main
claus start docs --new           # task docs, a new session
claus start --dry-run            # what start would run
claus page design --title "Design review"
claus -p design comments         # what waits on one page
```

```sh
claus answer c12 --asks 2 --yesno 2 <<'EOF'
First paragraph

Second paragraph

Shall the page say so?
EOF
claus waited c12-r1 1
```

## SEE ALSO

claude(1), [user-guide.md](user-guide.md),
[implementation.md](implementation.md),
[SKILL.md](../plugin/skills/claus/SKILL.md), `man/claus.1`
