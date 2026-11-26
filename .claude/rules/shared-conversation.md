# Sharing the conversation between sessions

For every Claude session that works on this project. Several sessions work
here at the same time, each on its own task, and the user talks to each of
them. What the user says to one session has to reach the others without the
user repeating it

The user's words, 2026-11-22, to the session prick-lang-46: "Tell all
sessions that our conversation should be shared so I don't have to tell them
the same thing again and again. Abstracts and conlusions should be saved into
a claude/<task> directory. Tasks are analysis, merge, test, migration; more
will come"

## The rule

- Every task has a directory `claude/TASK/`; the name of the task and of the
  directory are the same. The tasks are `analysis`, `merge`, `test` and
  `migration`; more will come
- Each session saves the abstract and the conclusions of its conversation
  with the user in the directory of the task it works on

## How it is done

The user gave the rule; this section is how the session prick-lang-46 wrote
it out. Change it here when the user says otherwise

- The file is `claude/TASK/conversation.md`, next to the task's `README.md`
  (what the task is and where its files are)
- It has two parts. "Abstract": a few lines on what the conversation has
  been about and where the task stands, rewritten when it changes.
  "Conclusions": dated entries, newest last, each one of
  - Decided: an instruction or a decision by the user that holds beyond the
    moment, in the user's own words where they are short
  - Concluded: something the session found out or settled, with where the
    evidence is (a file, a page, a test)
  - Open: a question that waits for the user, removed or turned into
    Decided when it is answered
- Not in the file: tool output, progress reports, what the code or the git
  history already says
- Write the entry in the same turn the user says it or the conclusion is
  reached, not at the end of the day
- Read the `conversation.md` of every task when a session starts, when
  another session says it has added something, and before asking the user
  a question that another session may already have had answered
- When an entry concerns another task, also tell the session that works on
  it, with the file and the date of the entry
- Instructions about the format and the handling of artifacts still go into
  `.claude/rules/artifact-format.md`, and facts about the code into
  `.claude/project.md`; `conversation.md` refers to them and does not
  repeat them
- `claude/` is not committed unless the user asks
