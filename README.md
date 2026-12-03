# claude-claus

claus runs and watches several Claude Code sessions from a browser, and carries the task workflow of claus: tasks with their own memory, pages to read and comment on, answered by the task's session. Built on the Claude Agent SDK, so each session is a real Claude Code session: your settings, CLAUDE.md, skills, MCP servers and hooks all load, and sessions show up in `claude --resume`.

Needs Claude Code installed (the `claude` command, logged in once): claus runs it and does not carry its own. It looks for `claude` in `~/.local/bin` (where the installer puts it), then on the PATH and in `~/.claude/local`, at every session start; set `CLAUS_CLAUDE` to use another.

## Install from the rpm (Fedora, Oracle Linux)

On Oracle Linux 9, install the current LTS of Node.js from NodeSource first. Otherwise dnf takes Oracle's own nodejs to satisfy the rpm, and that one is older than the 22 claus needs:

```bash
sudo dnf -y module disable nodejs                                 # Oracle's nodejs streams
curl -fsSL https://rpm.nodesource.com/setup_lts.x | sudo bash -   # NodeSource's repository, current LTS
sudo dnf -y install --allowerasing nodejs                         # replaces Oracle's nodejs and npm, if installed
node --version                                                    # the current LTS
```

Then, on every system:

```bash
sudo dnf install ./claude-claus-0.5.0-1.x86_64.rpm
systemctl --user start claus           # it starts by itself at every login from now on
claus                                  # a session in the current folder
```

- Installs the server and the UI in `/usr/share/claus`, the `claus` command in `/usr/bin`, and the user service `claus.service` in `/usr/lib/systemd/user`, enabled for every user. It runs on http://127.0.0.1:4317. Needs Node.js 22+ (`/usr/bin/node`) and git; no npm packages at run time.
- Another port or state folder: `systemctl --user edit claus`, then `[Service]` with `Environment=PORT=4318` (and `Environment=CLAUS_STATE_DIR=...`).
- After an update: `systemctl --user restart claus` (open sessions are resumed). Logs: `journalctl --user -u claus -f`.
- It replaces the `claude-claus` rpm of claus 0.x (the Python claus): same package name, a higher version.
- Coming from `scripts/install.sh`: run `scripts/install.sh --uninstall` first, or its service in `~/.config/systemd/user` shadows the packaged one.

### Building the rpm

```bash
sudo dnf install ruby rubygems rpm-build && gem install qrpm    # once
npm run rpm               # → claude-claus-0.5.0-1.x86_64.rpm in the repository (npm run rpm -- -v shows rpmbuild)
```

Not a bare `qrpm` in the repository: qrpm packs the whole folder it runs in into the source tarball, `node_modules` included (over a gigabyte), and hides rpmbuild's output, so it seems to hang. `npm run rpm` (`scripts/rpm.sh`) builds `dist/` (`npm run dist`: the server bundled into one file with esbuild, the UI, the rules for task sessions and the command), copies just the files `packaging/qrpm.yml` lists into a staging folder and runs qrpm there: a 1 MB rpm in seconds. Every installed file is listed in `packaging/qrpm.yml`; `npm run dist` stops when that list and `dist/` differ, or when the versions in `packaging/qrpm.yml` and `package.json` differ: raise both together. License: MIT.

To try changes from the repository on a machine that runs the rpm: the service runs the copy in `/usr/share/claus`, so edits change nothing until a new rpm is installed.

```bash
npm run rpm                                                # rebuild with your changes
sudo dnf reinstall ./claude-claus-0.5.0-1.x86_64.rpm      # same version and release: install would say "already installed"
systemctl --user restart claus                             # open sessions are resumed
```

Then reload the browser tab for the new UI. An rpm for anyone else needs a higher `release` (or version) in `packaging/qrpm.yml`, so dnf sees it as an update.

Full instructions (prerequisites, checking the rpm, releasing a version, troubleshooting): [docs/building-rpm.md](docs/building-rpm.md).

## Install from the repository (always running)

```bash
scripts/install.sh            # Node.js if needed, build, `claus` command, user service
```

- Uses Node.js 22+ from your PATH (fnm/nvm too, by its real path), or downloads the current LTS from nodejs.org into `~/.local/share/claus/node` (checksum verified, no root).
- Installs a systemd user service (Linux) or a LaunchAgent (macOS) on port 4317: it starts at login and restarts on failure; Claude sessions are saved and resumed across restarts. Logs: `journalctl --user -u claus -f`.
- Puts `claus` in `~/.local/bin`, tied to that Node.
- Options: `--port N`, `--state-dir DIR`, `--no-service`, `--dry-run`, `--uninstall`. Run it again after `git pull` to update. An install of before the rename (`claude-web`: its service, command and Node.js) is taken over.
- Stop `npm run dev` first (it uses the same port), and develop next to the service with `npm run dev:alt` (port 4318, page on http://localhost:5318, its own sessions). `WEB_PORT=N npm run dev` picks another page port.

## Run

```bash
npm install
npm run dev        # hot reload: server :4317 (tsx watch) + Vite :5317 (HMR) → open http://localhost:5317
# or
npm run build && npm start   # single server → http://localhost:4317
```

In dev, frontend edits apply in place. Server edits restart the server, and open sessions are saved to `~/.config/claus/sessions.json` and resumed on restart, so your sessions survive. A turn that was running during the restart is interrupted; the transcript says so, and the next message continues the conversation. Closing a session with ✕ removes it from that file. Set `CLAUS_STATE_DIR` to store it elsewhere. (`~/.config/claude-web` of before the rename is moved there once.)

### From a terminal

`npm link` (once) puts a `claus` command on your PATH (the rpm and `scripts/install.sh` do too). With the server running, it opens a new session in the current folder:

```bash
claus                      # session in the current folder
claus ~/src/app -m opus -t refactor -p "Look at the failing tests"
claus -t main              # the task's open session, or a new one (claus start); --new forces a new one
claus stop [dir]           # close every session of the project in dir and below (claus stop)
claus task NAME            # make tasks/NAME/ (claus task)
claus task NAME --stop | --start        # stop or start a task, as ▶ ■ beside a page title
claus url                  # the address of the UI
```

The session shows in the open claus tab, or a browser opens if none is. Opening a session of a stopped task starts it again. The server itself keeps running for all projects (the installed user service, or `npm start`); `claus stop` only closes the sessions of one project. `claus --help` lists the options.

The server listens only on 127.0.0.1 because it can run tools on your machine. Set `HOST`/`PORT` to change that, but never expose it without auth in front.

## Features

- Multiple sessions at once, each with its own cwd, model and permission mode. A new session starts in the mode the CLI would pick (`permissions.defaultMode` from your settings, else Auto), unless you choose one in New session. Sidebar shows live status (running / waiting for approval / idle).
- Streaming text and thinking, plus a card for every tool call with input, output and result status. Subagent steps appear nested under their Agent call.
- Diffs for Edit/Write/MultiEdit, built from the tool's real patch: line numbers, word-level highlights, and a unified/split toggle.
- Files tab per session (Alt+F): the project's files as a tree (git-tracked and untracked, .gitignore respected; filter box, or "Changed only"). Read any file with line numbers and syntax highlighting (highlight.js, loaded on first use; files over 600 KB show plain; diffs in the Changes and Git tabs and in the conversation are highlighted too). Long files and diffs (over 300 lines) render only the lines in view, so they open at once; their lines do not wrap; lines added or modified since the session started are marked in the gutter (green added, yellow modified, red line where lines were removed), n/p jump between them, and files Claude edited are marked ✻. Select lines by clicking a line or dragging over lines (Shift+click extends; dragging past the edge scrolls); the text itself is not selectable. Then ask Claude about them, or about the whole file with nothing selected. **Ask** (Ctrl+Enter) sends the question now and switches to the conversation (unless side by side), with the path, line range and the selected code; **Add to review** (Ctrl+Shift+Enter) collects it, and **Send review** sends all collected comments as one message. "Open in Files" in the Changes tab opens the file there. Leaving the tab (or the session) and coming back keeps everything as it was: open folders, filter and tree scroll, and per file its selected lines, scroll position and unsent question.
- Changes tab per session (Alt+C), read from git: every file that differs from the commit HEAD was at when the session started (so Claude's commits, shell edits and untracked files all count), or toggle to uncommitted-only. Files Claude edited are marked ✻. Full-file or changes-only diffs, n/p to jump between changes, unified/split.
- Git tab per session (Alt+G), lazygit-style:
  - Files: stage/unstage files or single hunks, discard, full-file diffs, commit with Conventional Commit prefixes, Claude-suggested messages (✨), amend, commit & push.
  - Branches: check out, merge (--no-ff / --ff-only / --squash), push, rename, delete (local + origin).
  - Log: commit graph across branches, commit details with full-file diffs, branch/tag here, cherry-pick, revert, reset (soft/mixed/hard).
  - Tags: release notes between tags, grouped by commit type.
  - Pipeline (dev → stage → main, auto-detected or set via `git config claudeweb.pipeline "dev stage main"`): land a feature branch (squash or --no-ff), promote with --ff-only after reviewing the commits, start features/hotfixes, back-merge after a hotfix, tag versions. Every action shows the exact git commands first and stops at the first failing step.
  - Merge/rebase/cherry-pick in progress: Continue / Skip / Abort bar, and a conflict editor (pick a side per conflict, both, or edit; take a side for a whole file; or ask Claude to resolve it).
  - Rebase onto a branch, and interactive rebase (pick / reword / squash / fixup / drop, reorder), with warnings and an optional --force-with-lease push when rewriting pushed commits.
  - Releases: bump version.json / package.json, commit "Bump version to X", annotated tag, push with --follow-tags.
  - Security keys (YubiKey): when ssh waits for a touch, a banner and desktop notification say so, with Cancel. PIN, passphrase and host-key prompts open in a desktop dialog (ksshaskpass / ssh-askpass). Network commands time out after 3 minutes.
  - Command log of every git command run, with output. Keys: 1-4 panels, j/k move, space stage, a stage all, c commit message, f fetch, p pull, P push; `?` (or the ⌨ button) lists them all.
- Task sessions (claus-style workflow, see docs/claus-workflow-options.md): pick or name a task in New session. Its memory lives in `tasks/NAME/` (README.md, conversation.md) of the project; it follows `server/task-rules.md`, hands grunt work to a `worker` agent, and ↻ starts a fresh session from the task files (also automatically after `idle-hours`). Settings in `claus.json` (user-model, worker-model, context-limit, idle-hours), per task too, also editable from the "plan · work" chip in the session header. Defaults as in claus: Fable plans (the session), Opus works (the worker), 150k context, 12 idle hours; a model picked in New session wins over user-model.
- Pages tab (Alt+P): documents a task session writes as Markdown section files (`tasks/TASK/pages/NAME/`, the claus format), rendered with stable subsection numbers, Decided / Suggestions / question paragraphs and status chips, reloaded live as Claude edits them. Sessions make pages with their `create_page` tool.
- Comments on pages: click any heading, paragraph, list item or table row to comment. Claude answers under it, paragraph by paragraph; tick paragraphs as read (✓), answer its questions (?) and yes/no (✓ −), comment on any answer paragraph. A paragraph with links has an arrow per link right of it (its own `[text](url)` links and bare http(s) addresses): one to this page jumps within it, another page of the task opens in the viewer, anything else in a new tab. Questions and suggestions on the page get the same circles. Settled conversations fold; the section menu counts comments, what's with Claude (◌) and what waits for you (●); "Next ↓ N" jumps to the next place for you. Live mode hands comments over after 30 s still and takes in changes by itself; Manual (as in claus) freezes the page: your comments wait for Send, and Claude's new answers and page edits wait for Sync, with counts "Sync (↓N, ↑M)". Ticking a paragraph also ticks the replies under it; answering a question ticks the paragraphs before it; "Comment on all N paragraphs" answers a whole answer at once; a suggestion said No to is greyed and cut short, a settled one shows one ✓. Each page ends with a "Claude" section for the page's task (whichever session's tab shows it): a box to message the task's session (a message starts one if none is open); the Session list, one entry per exchange from the task's current and earlier sessions (read from their transcripts on this machine), newest first, each with its date, the two newest open, opened or closed by hand and kept so per page, ✓✓ on hover closes it and every older one, and every block of what the session wrote can be commented like the page; and its last tool calls (Activity). In manual mode the section stands still until Sync. The server tells the task's session (starting one if needed); it reads them with its `comments` tool and answers with `answer`. Stored in `<project>/.claus/comments.json`. Blocks are identified the way claus identifies them (section + a hash of the block's text), so pages taken over from claus keep their anchors.
- Refresh (↻ beside a page title): Claude answers what waits, keeps the page as an earlier version (`.history/`), rewrites it as a decision brief, updates the task files, archives the page's conversations with that version (readable there, read-only), and is replaced by a fresh session; the task README gets an "Earlier sessions" line.
- Tasks overview (☰ Tasks at the top of the page list, or click a page's eyebrow), as claus's index page: per task the state of its session, its pages with what waits on them (waiting, held back, refresh asked, manual), its last change, the questions exchanged with other tasks, its tokens (last 7 days and all, over its sessions and their workers, by model in the mouse-over, with the context and calls of its newest session), and stop/start. `"server-turns": false` in `claus.json` (project or task) keeps the server from starting a session of a task by itself; what waits then goes only to a session of it that is open.
- Stopping a task (▶ ■ beside a page title, as in claus): a stopped task gets nothing by itself: comments on its pages, refresh requests and questions from other tasks wait until it is started again (`"stopped": true` of the task in `claus.json`). A session of it you talk to directly is left alone, and opening a new session of a stopped task in New session starts it again. Stopped tasks stand last and greyed in the page list and New session.
- Between tasks: a session asks another task's session with `ask_task` (that session is started if needed and answers with `reply_to_task`; the answer is delivered back), and sees new Decided/Concluded entries of other tasks' conversation.md via `task_news` and the `comments` tool.
- Several machines: the task files (`tasks/`) and three files in `<project>/.claus/` (`comments.json`: comments and answers on pages; `messages.json`: questions between tasks; `seen.json`: what each task has read of the others, the same file as the Python claus keeps) belong to the project, so commit them and pull before starting on the next machine. A project the Python claus ran has machine files there too (`store.db`, `sessions.json`, logs); `.gitignore` lines `.claus/*`, `!.claus/comments.json`, `!.claus/messages.json`, `!.claus/seen.json` keep just the three. (`<project>/.claude-web/` of before the rename is moved there once.) They are JSON, so git can merge them, but when both machines changed the same file, prefer taking one side whole (`git checkout --ours/--theirs`). Sessions do not move: they are transcripts under `~/.claude/projects/` and `~/.config/claus/` of the machine, so on another machine a task starts a fresh session from its task files, and the Claude section of a page is empty for sessions that ran elsewhere.
- Skills & MCP tab per session (Alt+E):
  - Skills: every skill of the project (`.claude/skills`), yours (`~/.claude/skills`), synced ones from claude.ai, and what plugins and commands add, with whether the running session loaded it. Set each to On / Name only / Only via /name / Off (`skillOverrides`, saved for this project in `.claude/settings.local.json` or for all projects in `~/.claude/settings.json`). Make a new skill, edit its SKILL.md, or delete it (moved to `~/.config/claus/trash/skills/`, so it can be put back). Skill changes reach every open session at once.
  - MCP servers: status, scope, tools and errors as the session sees them. Enable / disable and reconnect a server in the running session, approve or reject the project's `.mcp.json` servers, add a server (stdio, http or sse) for this project, the whole team (`.mcp.json`) or all projects, and remove one; adding and removing go through `claude mcp add-json` / `claude mcp remove`. Env values and headers are never sent to the page.
  - ↻ Reload session restarts Claude Code and resumes the same conversation, so it reads new MCP servers and settings.
- Effort selector beside Send (or `/effort low|medium|high|xhigh|max|auto`): how hard Claude thinks on the next turns, applied at once and kept across restarts. It offers only the levels the session's model has, and hides itself for a model without effort levels; Auto is the model's default.
- Slash commands: type `/` in the message box for a menu of every command (↑↓, Tab completes, Enter runs, Esc closes). Handled here: `/effort [level]`, `/clear` (alias `/reset`, `/new`: fresh conversation), `/model [name]`, `/mode [mode]`, `/plan`, `/rename <title>`, `/usage` and `/context` (usage panel), `/mcp`, `/skills`, `/files`, `/changes`, `/git`, `/pages`, `/reload`, `/stop`. Everything else goes to Claude Code as typed, so its own commands (`/goal`, `/compact`, `/effort`, `/init`, `/code-review`, …) and your skills work too.
- Usage panel (Alt+U): plan limits (5h/weekly), per-session tokens and cost, context-window breakdown.
- Permission prompts (Allow / Always allow / Deny with feedback), AskUserQuestion forms, and plan approval for ExitPlanMode.
- Images: paste, drag-drop or attach. Large images are downscaled before sending.
- Native folder dialog for picking the working directory (kdialog/zenity on Linux, Finder on macOS, a folder dialog on Windows), opened by the server since it runs on your machine. An in-page browser is the fallback.
- Resume past sessions for a directory from the New session dialog.
- Shortcuts: Enter sends · Shift+Enter adds a newline · Esc interrupts · Shift+Tab cycles mode (Ask, Accept edits, Plan, Auto) · Ctrl+O expands everything · Alt+Shift+1..9 switches session (plain Alt+1..9 too where the browser lets it through; Chrome and Brave on Linux keep it for their tabs) · Alt+[ / Alt+] previous / next session · Alt+N opens a new session · Alt+F files · Alt+E skills & MCP.

## Layout

- `server/sessions.ts`: one `query()` per session, fed by an input queue. Permission callbacks are bridged to the UI, and an event log is kept for replay.
- `server/index.ts`: Express + WebSocket protocol, directory autocomplete, session history.
- `web/src/transcript.ts`: turns the SDK event stream into renderable blocks.
- `web/src/components/`: the UI (DiffView, Blocks, PermissionPanel, Composer, ...).
