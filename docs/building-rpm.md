# Building the rpm

The `claude-claus` rpm holds the built server (one file, bundled with esbuild), the UI, the `claus` command and a systemd user service. It carries no `node_modules`: at run time it needs only Node.js 22+ (`/usr/bin/node`), git and an installed Claude Code. Installing it is covered in the [README](../README.md#install-from-the-rpm-fedora-oracle-linux).

## What you need on the build machine

A Fedora or Enterprise Linux machine with:

| What | Why | Install |
|---|---|---|
| Node.js 22+ and npm | builds `dist/` (vite, esbuild) | `sudo dnf install nodejs npm`, or nvm/fnm |
| git | gets the source | `sudo dnf install git` |
| ruby, rubygems, rpm-build | qrpm runs on them | `sudo dnf install ruby rubygems rpm-build` |
| [qrpm](https://rubygems.org/gems/qrpm) | turns `packaging/qrpm.yml` into an rpm | `gem install qrpm` |

`gem install` puts `qrpm` in the gem bin folder (`gem env` → *EXECUTABLE DIRECTORY*, e.g. `~/bin` on Fedora or `~/.rvm/gems/<ruby>/bin` with rvm). That folder has to be on your `PATH`: `command -v qrpm` should print a path.

## Build

```bash
git clone <repository> claude-claus && cd claude-claus
npm run rpm
```

The output is `claude-claus-<version>-<release>.x86_64.rpm` in the repository root (`*.rpm` is in `.gitignore`). It is about 1 MB and builds in seconds.

`npm run rpm` runs `scripts/rpm.sh`, which:

1. runs `npm ci` if there is no `node_modules` yet;
2. runs `npm run dist`: `vite build` for the UI into `dist/web`, then `scripts/bundle.mjs` for the server, the task rules and the command into `dist/server` and `dist/bin`. `bundle.mjs` also checks `packaging/qrpm.yml` against the build (see below);
3. copies `packaging/qrpm.yml` and only the files it lists into an empty temporary folder;
4. runs `qrpm` in that folder and moves the rpm into the repository.

Options after `--` go to qrpm. The useful one is `-v`, which shows rpmbuild's output, since qrpm hides it otherwise:

```bash
npm run rpm -- -v
```

Don't run plain `qrpm` in the repository. It puts the entire folder it runs in into the source tarball, `node_modules` included (over a gigabyte), and because it hides rpmbuild's output it looks like it has hung.

## Check the result

```bash
rpm -qpi claude-claus-*.rpm     # name, version, release, summary
rpm -qpl claude-claus-*.rpm     # files: /usr/share/claus/..., /usr/bin/claus, claus.service, docs
rpm -qpR claude-claus-*.rpm     # requires: /usr/bin/node, git
rpm -qp --scripts claude-claus-*.rpm   # the %post / %preun that enable the user service
```

To try it out, install it with `sudo dnf install ./claude-claus-*.rpm` and run `systemctl --user start claus`.

## Releasing a new version

The version is set in two places, and `npm run dist` stops if they differ:

- `package.json` → `"version"`
- `packaging/qrpm.yml` → `version:`

For a new version, change both and set `release: 1` in `packaging/qrpm.yml`. To rebuild the same version (a packaging fix only), leave the version as it is and raise `release`. Also update the rpm file name in the README's install section (`claude-claus-<version>-1.x86_64.rpm`).

## When the build gains or loses a file

`packaging/qrpm.yml` lists every installed file by name. The UI's files keep stable names for this reason (see `vite.config.ts`). `scripts/bundle.mjs` compares that list with `dist/` and stops on any difference:

```
Built but not in packaging/qrpm.yml (add them): dist/web/new-file.js
In packaging/qrpm.yml but not built: dist/web/old-file.js
```

Add the file under the matching `$home/...` section of `packaging/qrpm.yml` (`$home` is `/usr/share/claus`), or remove the line, then build again. Executables keep the mode that `bundle.mjs` gives them.

## Troubleshooting

| Message | Cause and fix |
|---|---|
| `rpm.sh: qrpm not found` | Install it with `gem install qrpm`, then put the gem bin folder on `PATH` (see above). |
| `The version in packaging/qrpm.yml (…) is not the one in package.json (…)` | Make the two versions the same. |
| `Built but not in packaging/qrpm.yml` / `In packaging/qrpm.yml but not built` | Update the file list (see above). |
| `qrpm: Failed building RPM file. Re-run with -v option to see errors` | Run `npm run rpm -- -v` to see rpmbuild's error. |
| `error creating temporary file /var/tmp/rpm-tmp…: Read-only file system` | rpmbuild needs a writable `%_tmppath` (default `/var/tmp`), which happens in containers and sandboxes. Point it at a writable folder: `mkdir -p ~/rpmbuild/tmp && echo "%_tmppath $HOME/rpmbuild/tmp" >> ~/.rpmmacros` |
| `warning: %source_date_epoch_from_changelog is set, but %changelog has no entries` | Harmless. The spec has no changelog. |
