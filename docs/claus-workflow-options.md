# Bringing the claus workflow into claude-web

Analysis of 2026-12-01 of the colleague's tool `claus` (`../claude-claus`), and
the three ways to bring its workflow here. **Option B was chosen** (2026-12-01);
A and C are kept here in case we want to switch.

## What claus is

A Python tool (~2,700 lines + a 76 KB HTML/JS page template, BSD licensed) in
which you work with Claude through review documents instead of a chat:

1. **Tasks**: each line of work is `tasks/NAME/` with one Claude session.
   `README.md` (where the work stands), `conversation.md` (Abstract + dated
   Decided / Concluded / Open), `worker.md`. Sessions are disposable: after 12
   idle hours or a page refresh a fresh session starts from those files.
2. **Pages**: Claude writes Markdown section files (`tasks/T/pages/NAME/03-design.md`,
   `page.json`, `numbers.json`); a server renders them as numbered documents with
   stable numbers, `**Decided**` / `**Suggestions**` paragraphs, `(?)` and `(y/n)`
   questions and `{ok: ...}` chips.
3. **Comments**: click any block to comment. Claude answers with `claus answer`;
   every paragraph of an answer has a circle (read / question / yes-no / waiting),
   settled threads fold, "Next ↓ N" jumps to what waits for you, Live or manual
   (Sync / Send) delivery.
4. **Delivery**: an MCP "channel" notifies a terminal session, or the server runs a
   headless `claude -p` turn when no terminal holds the task.
5. **Refresh**: rewrites a page as a decision brief, archives the old version with
   its comments, replaces the session.
6. **Token economy**: a `worker` agent on a cheaper model does grunt work; context
   capped at 150k; comments handled in one round.
7. **Cross-task**: `claus send`, and sessions read each other's `conversation.md`.

Docs worth reading there: `README.md`, `doc/user-guide.md` (every mark of a page),
`doc/implementation.md` (server, store, how comments reach a session),
`plugin/skills/claus/SKILL.md` (the rules a task session follows).

## What is easier here

claus drives the `claude` CLI from outside, so much of it is plumbing: channels,
"held" tasks, headless turns, transcript parsing. This app owns sessions through
the Agent SDK, so comment delivery is just a message into the live session, and
the session's commands can be in-process SDK tools instead of a CLI.

## The options

### A: integrate claus itself (~1–2 days)

- Run `claus serve` for a project and show its pages in a "Pages" tab (iframe)
- Start task sessions here with its skill as appended system prompt, its plugin
  and `worker` agent, and env `CLAUS_TASK`, `CLAUS_URL`, `PATH` with its `bin/`, so
  the session uses `claus comments` / `claus answer`
- Hold the task via `/_held?task=T` so its server doesn't run headless turns, and
  forward waiting comments into the live session ourselves
- Write our session id into `.claus/sessions.json`; watch its `replace` flag (set by
  a refresh) and start a fresh session

Pros: full experience at once; compatible with the colleague (same files, same
pages, same store). Cons: depends on claus internals (`sessions.json`, the hold
API) that may drift; needs Python 3.

### B: reimplement natively (~1.5–2 weeks to parity) ← chosen, built 2026-12-01

Built: tasks and task files, pages (claus format and numbering), comments with answers
per paragraph, refresh with archived versions, questions between tasks and their news.
Parity pass (phase 5, same day): Manual mode freezes the page until Sync with (↓N, ↑M)
counts, the Claude section (Session, Activity) on pages, comment on a whole answer, deep
ticks, ticks before an answered question, declined/settled suggestions.
Comment sharing with claus's `.claus/store.db` was built and verified, then removed on
the user's word (2026-12-01: "The plan is to only use my tool. i'm just trying to port
his to mine"). Kept from it: block ids follow claus's scan() and hash exactly (verified on
all 371 blocks of the four claus pages), so pages taken over from claus keep their anchors.

| Part | Effort |
|---|---|
| Tasks, task files, rules as system prompt, worker agent, context limit | ~1 day |
| Replace a session from task files (idle / refresh) | ~0.5 day |
| Comment delivery into the live session | ~0.5 day |
| Page rendering (dialect, stable numbering) | ~1 day |
| Comment UI: per-paragraph answers, circles, yes/no, folding, Next, counts, Live/Sync/Send, moved comments | 3–5 days |
| Refresh, versions, cross-task messages | ~1–2 days |

Pros: one UI (comments next to Changes and Git), in-process tools cheaper on
tokens, no Python. Cons: forks from the colleague's tool.

Choices made for B: keep claus's **file layout** (`tasks/NAME/`, pages as section
files, `page.json`, `conversation.md`) so projects stay portable; our own comment
store.

### C: only the discipline (~1–2 days)

Tasks, task files, the worker agent and session replacement, with no review
pages: you keep chatting. Gets the "memory in files, disposable sessions" half of
the value cheaply.

## Switching later

- **To A** from B: the file layout is the same, so pages and task files carry
  over; comments in our store would not move to claus's `.claus/store.db`
  (schema in claus `doc/implementation.md`, "The server and the store").
- **To C** from B: turn off the Pages tab; the task layer is the same code.
