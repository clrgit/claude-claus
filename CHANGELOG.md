# Changelog

All notable changes to claude-claus. Versions match `package.json` and `packaging/qrpm.yml`; each has a `v<version>` git tag.

## [0.5.0] - 2026-12-03

### Added
- The UI can be installed as a PWA (web app manifest, service worker, icons).
- Diffs of images.
- Mouse selection in git staging.
- The arrow keys scroll through history.
- The dev web port is now 5317 and can be configured.

### Fixed
- The path to `claude`.
- The diff view scrolls to the first change.

## [0.4.0] - 2026-12-02

### Changed
- claus is replaced by the claude-web port.
- Tasks are no longer tracked.
- Host and project names are removed.
- The package is built for x86_64.
- The token-use log is an option and off by default.

### Added
- Link marks to the right of answer paragraphs that have links.
- Docs: Node.js LTS from NodeSource on Oracle Linux 9.

## [0.3.1] - 2026-12-01

### Fixed
- The crash of `claus start`.

## [0.3.0] - 2026-12-01

### Added
- Task start and stop icons beside the page title.

### Fixed
- Running Ruby commands.

## [0.2.0] - 2026-12-01

### Added
- Tasks can be stopped.

## [0.1.4] - 2026-12-01

### Added
- "Comment on all" for answers of more than one paragraph.

## [0.1.3] - 2026-11-29

### Changed
- `claus start` of the installed rpm starts the server.
- `claus start` takes the next free port when its own port is in use.

## [0.1.2] - 2026-11-29

### Changed
- `claus stop` also closes the sessions of the project.

## [0.1.1] - 2026-11-29

First release.

- The package is built with qrpm.
- A man page, help and documentation.
- Usage and per-turn statistics; the cost of a turn alone in `turns.log`.
- Messages between tasks; task tokens and their own page.
- Pages, task files and evidence; the server renders pages from section files.
- Mode selector: Live, Sync, Send.
- Yes/no circles on suggestions.
- The Claude section is read from the transcript.
- Task data and project rules.
- Comments and the channel are limited to the task.
- The session list spans earlier sessions.
- Paths are derived from `CLAUS_HOME`.
- Menu counts, a turning circle and the refresh date.
- Fixed: `refresh --done` and `claus start`.

[0.5.0]: ../../compare/v0.4.0...v0.5.0
[0.4.0]: ../../compare/v0.3.1...v0.4.0
[0.3.1]: ../../compare/v0.3.0...v0.3.1
[0.3.0]: ../../compare/v0.2.0...v0.3.0
[0.2.0]: ../../compare/v0.1.4...v0.2.0
[0.1.4]: ../../compare/v0.1.3...v0.1.4
[0.1.3]: ../../compare/v0.1.2...v0.1.3
[0.1.2]: ../../compare/v0.1.1...v0.1.2
[0.1.1]: ../../releases/tag/v0.1.1
