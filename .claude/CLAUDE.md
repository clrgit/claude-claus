# claude-claus, instructions for Claude

- Nothing of this project is published to danak (shared.example,
  `publish-artifact`). The pages are served by the project's own server on
  localhost only: `bin/claus serve` in the project directory,
  http://localhost:8787/NAME/ (the user, 2026-11-26: "Don't publish
  anything to danak from now on. We use only our self-hosted service on
  localhost"). The server binds to localhost by default and stays so
- The command, the plugin and the template are used from this directory.
  No rpm is built or installed until the user says so
- The format of the pages is in `.claude/rules/artifact-format.md` (a copy
  of prick-lang's) and `.claude/rules/artifact-format-notes.md` (what was
  added here). The page claude-claus is built with
  `python3 tasks/main/page/build.py` from `tasks/main/page/body.html`;
  its comments are read and answered with `bin/claus -p claude-claus
  comments` and `answer`
- The sessions of other projects (prick-lang and so on) are only asked
  questions. Never tell them to change their rules, files or pages
