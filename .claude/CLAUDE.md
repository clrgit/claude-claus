# claude-claus, instructions for Claude

- A session starts by reading `tasks/README.md`, and the `README.md` and
  `conversation.md` of its task (`tasks/main/` unless told otherwise). They
  hold what the session before it knew; nothing else carries over
- Commit messages are short. One change: one short line ending in
  ` /claude`. Several changes: either separate small commits, or one
  commit whose message lists the parts, one `* ` bullet of a few words per
  line, then an empty line and `/claude` on the last line. No
  `Co-Authored-By` or other
  trailer (the user, 2026-11-26). Commit only when asked
- Nothing of this project is published to danak (`publish-artifact`).
  The pages are served by the project's own server on
  localhost only: `bin/claus serve` in the project directory,
  http://localhost:8787/NAME/ (the user, 2026-11-26: "Don't publish
  anything to danak from now on. We use only our self-hosted service on
  localhost"). The server binds to localhost by default and stays so
- The command, the plugin and the template are used from this directory.
  No rpm is built or installed until the user says so
- The format of the pages is in `.claude/rules/artifact-format.md` (a copy
  of prick-lang's) and `.claude/rules/artifact-format-notes.md` (what was
  added here). A page is a directory `tasks/TASK/pages/NAME/`
  with `page.json` and one Markdown file per section (`03-design.md`,
  syntax in `plugin/skills/claus/SKILL.md`), each starting with its
  `## Title {#id}`; the server renders it (look, scripts, menu,
  numbers, the Claude section) at every request, so a session edits the
  section file with the Edit tool and does nothing else: no build, no
  numbering, no publish. Subsections are `### Title`. Its comments are read and answered with `bin/claus -p claude-claus
  comments` and `answer`
- What a session must not lose is written to its task directory when it
  happens, not at the end of the day, because a session is replaced
  without warning (the user, 2026-11-26: "Implement that"): decisions and
  conclusions in `tasks/TASK/conversation.md` (Decided, Concluded, Open,
  dated, as in `.claude/rules/shared-conversation.md`), the state of the
  work and where its files are in `tasks/TASK/README.md`
- Every answer to a comment is checked for paragraphs that need the
  user's input: they go into `--asks`, and into `--yesno` when yes or no
  answers them
- The sessions of other projects (prick-lang and so on) are only asked
  questions. Never tell them to change their rules, files or pages
- Nothing in ~/prj/prick-lang is changed from this project: no file, no
  page, no store, no server started there (the user, 2026-11-26: "You
  should never change anything on prick-lang!!!"). It is read only
