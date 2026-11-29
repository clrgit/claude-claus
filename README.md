# claude-claus

Claus is a browser interface for Claude Code sessions. You read and comment
review pages in a browser; a Claude Code session per task writes the pages
and answers your comments under them. A local server renders the pages from
Markdown section files, keeps the comments in a store, and tells the session
of the task when comments wait

## Install

- Python 3, standard library only (the server uses `http.server` and
  `sqlite3`). It is used with Python 3.9
- Claude Code: the `claude` command on the `PATH`
- A browser on the same machine. The server binds to `127.0.0.1` and has
  no access control: anyone who reaches the port reads and writes

Claus is installed from the rpm `claude-claus`:

```sh
sudo dnf install claude-claus-0.1.0-1.x86_64.rpm
```

It puts the command at `/usr/bin/claus`, the program under
`/usr/share/claus/`, the man page `claus(1)` and these documents under
`/usr/share/doc/claude-claus/`. Run `claus` in the directory of your project

The rpm is built with [qrpm](https://github.com/clrgit/qrpm) in the
repository, from `qrpm.yml`, and lands in its top directory:

```sh
qrpm          # qrpm -f while there are uncommitted changes
```

The version stands in `qrpm.yml`, and `plugin/.claude-plugin/plugin.json` carries the same. The license is BSD

## Run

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
- `claus stop`: stops the server and every session of the project (`--server`: the server only)

The address without a page name is the index: a row per task with the state
of its session and its pages. A page is at `http://localhost:PORT/NAME/`. The
port is 8787, or the next free one, and is kept in `.claus/port`

The rest is in `doc/`: [implementation.md](doc/implementation.md) (the other
commands, the plugin, the layout of a project, how it works),
[commands.md](doc/commands.md) (the commands, as a man page) and
[user-guide.md](doc/user-guide.md) (setting up a project, writing a page,
every mark of a page for its reader)
