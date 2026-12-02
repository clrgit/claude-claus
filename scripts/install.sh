#!/usr/bin/env bash
# Install claus from the repository: Node.js if needed, the dependencies, the built UI, the `claus`
# command, and a user service that keeps the server running (systemd on Linux, launchd on macOS).
# Run it again to update after pulling changes.
#
#   scripts/install.sh [--port N] [--state-dir DIR] [--no-service] [--dry-run]
#   scripts/install.sh --uninstall
set -euo pipefail

REPO="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
PORT=4317
SERVICE=1
DRY=0
UNINSTALL=0
STATE_DIR="" # where the server keeps its sessions (default ~/.config/claus)
NODE_MIN=22
NODE_HOME="${XDG_DATA_HOME:-$HOME/.local/share}/claus/node"
OLD_NODE_HOME="${XDG_DATA_HOME:-$HOME/.local/share}/claude-web/node" # before the rename to claus
BIN_DIR="$HOME/.local/bin"
UNIT_DIR="${XDG_CONFIG_HOME:-$HOME/.config}/systemd/user"
UNIT="claus.service"
OLD_UNIT="claude-web.service" # before the rename to claus
PLIST="$HOME/Library/LaunchAgents/com.claus.server.plist"
OLD_PLIST="$HOME/Library/LaunchAgents/com.claude-web.server.plist"

usage() { sed -n '2,8p' "$0" | sed 's/^# \{0,1\}//'; }
while [ $# -gt 0 ]; do
  case "$1" in
    --port) PORT="${2:?--port needs a number}"; shift ;;
    --state-dir) STATE_DIR="${2:?--state-dir needs a folder}"; shift ;;
    --no-service) SERVICE=0 ;;
    --dry-run) DRY=1 ;;
    --uninstall) UNINSTALL=1 ;;
    -h|--help) usage; exit 0 ;;
    *) echo "Unknown option: $1" >&2; usage; exit 1 ;;
  esac
  shift
done

bold=$'\e[1m'; dim=$'\e[2m'; red=$'\e[31m'; green=$'\e[32m'; yellow=$'\e[33m'; off=$'\e[0m'
step() { printf '\n%s==> %s%s\n' "$bold" "$*" "$off"; }
ok() { printf '  %s✓%s %s\n' "$green" "$off" "$*"; }
warn() { printf '  %s!%s %s\n' "$yellow" "$off" "$*"; }
die() { printf '  %s✗ %s%s\n' "$red" "$*" "$off" >&2; exit 1; }
run() { if [ "$DRY" = 1 ]; then printf '  %s[dry-run] %s%s\n' "$dim" "$*" "$off"; else "$@"; fi; }
OS="$(uname -s)"
trap 'printf "  %s✗ failed at line %s: %s%s\n" "$red" "$LINENO" "$BASH_COMMAND" "$off" >&2' ERR

# --- The install of before the rename to claus (claude-web) ----------------------------------
# Its service would hold the port, and its command would stand beside the new one

remove_old() {
  if [ "$OS" = Linux ] && [ -f "$UNIT_DIR/$OLD_UNIT" ]; then
    run systemctl --user disable --now "$OLD_UNIT" || true
    run rm -f "$UNIT_DIR/$OLD_UNIT"
    run systemctl --user daemon-reload
    ok "removed the old service $OLD_UNIT"
  fi
  if [ "$OS" = Darwin ] && [ -f "$OLD_PLIST" ]; then
    run launchctl unload "$OLD_PLIST" || true
    run rm -f "$OLD_PLIST"
    ok "removed the old LaunchAgent"
  fi
  if [ -f "$BIN_DIR/claude-web" ] && grep -q 'claude-web wrapper' "$BIN_DIR/claude-web"; then
    run rm -f "$BIN_DIR/claude-web"
    ok "removed the old command $BIN_DIR/claude-web"
  fi
  if [ -d "$OLD_NODE_HOME" ] && [ ! -d "$NODE_HOME" ]; then
    run mkdir -p "$(dirname "$NODE_HOME")"
    run mv "$OLD_NODE_HOME" "$NODE_HOME"
    ok "moved $OLD_NODE_HOME to $NODE_HOME"
  fi
}

# --- Uninstall -----------------------------------------------------------------------

if [ "$UNINSTALL" = 1 ]; then
  step "Removing the claus service and command"
  if [ "$OS" = Linux ] && [ -f "$UNIT_DIR/$UNIT" ]; then
    run systemctl --user disable --now "$UNIT" || true
    run rm -f "$UNIT_DIR/$UNIT"
    run systemctl --user daemon-reload
    ok "systemd service removed"
  fi
  if [ "$OS" = Darwin ] && [ -f "$PLIST" ]; then
    run launchctl unload "$PLIST" || true
    run rm -f "$PLIST"
    ok "LaunchAgent removed"
  fi
  if [ -f "$BIN_DIR/claus" ] && grep -q 'claus wrapper' "$BIN_DIR/claus"; then
    run rm -f "$BIN_DIR/claus"
    ok "removed $BIN_DIR/claus"
  fi
  remove_old
  echo
  echo "Kept: the repository, your sessions (~/.config/claus) and $NODE_HOME (delete them by hand if you want)."
  exit 0
fi

remove_old

# --- Node.js -------------------------------------------------------------------------

node_major() { "$1" -p 'process.versions.node.split(".")[0]' 2>/dev/null || echo 0; }

# The real binary behind a node on the PATH, asked of node itself: fnm puts per-shell links
# there, and Volta/asdf/mise put shims that pick a version by folder (Volta's is a symlink
# to volta-shim, which stops being node once the link is resolved)
real_node() { local n; n="$(command -v node 2>/dev/null)" && (cd "$HOME" && "$n" -p 'process.execPath' 2>/dev/null); }

find_node() {
  # A node on the PATH (its real binary, so the service keeps it), or ours
  local n
  if n="$(real_node)" && [ -x "$n" ]; then
    if [ "$(node_major "$n")" -ge "$NODE_MIN" ]; then echo "$n"; return; fi
  fi
  if [ -x "$NODE_HOME/bin/node" ] && [ "$(node_major "$NODE_HOME/bin/node")" -ge "$NODE_MIN" ]; then echo "$NODE_HOME/bin/node"; return; fi
  return 1
}

lts_version() {
  # The newest release whose "lts" is a name (not false); parsed whole, not through a pipe that closes early
  local index version
  command -v curl >/dev/null || return 1
  index="$(curl -fsSL https://nodejs.org/dist/index.json)" || return 1
  version="$(printf '%s' "$index" | grep -o '"version":"v[0-9.]*"[^}]*"lts":"[^"]*"' | sed -n '1s/.*"version":"\(v[0-9.]*\)".*/\1/p')" || true
  [ -n "$version" ] && echo "$version"
}

install_node() {
  # The current LTS from nodejs.org, into $NODE_HOME (no root needed), checksum verified
  local os arch version file url tmp
  case "$OS" in Linux) os=linux ;; Darwin) os=darwin ;; *) die "Install Node.js $NODE_MIN or newer yourself on $OS" ;; esac
  case "$(uname -m)" in x86_64|amd64) arch=x64 ;; aarch64|arm64) arch=arm64 ;; *) die "No Node.js build for $(uname -m): install it yourself" ;; esac
  command -v curl >/dev/null || die "curl is needed to download Node.js"
  version="$(lts_version)" || die "Could not find the current Node.js LTS on nodejs.org"
  file="node-$version-$os-$arch.tar.xz"
  url="https://nodejs.org/dist/$version/$file"
  echo "  Downloading Node.js $version ($os-$arch) from nodejs.org"
  if [ "$DRY" = 1 ]; then printf '  %s[dry-run] download %s to %s%s\n' "$dim" "$url" "$NODE_HOME" "$off"; NODE="$NODE_HOME/bin/node"; return; fi
  tmp="$(mktemp -d)"
  curl -fSL --progress-bar -o "$tmp/$file" "$url"
  curl -fsSL -o "$tmp/SHASUMS256.txt" "https://nodejs.org/dist/$version/SHASUMS256.txt"
  local want got
  want="$(grep " $file\$" "$tmp/SHASUMS256.txt" | cut -d' ' -f1)"
  got="$( (sha256sum "$tmp/$file" 2>/dev/null || shasum -a 256 "$tmp/$file") | cut -d' ' -f1)"
  [ -n "$want" ] && [ "$want" = "$got" ] || { rm -rf "$tmp"; die "Checksum of $file does not match: not installed"; }
  rm -rf "$NODE_HOME"
  mkdir -p "$NODE_HOME"
  tar -xJf "$tmp/$file" -C "$NODE_HOME" --strip-components=1
  rm -rf "$tmp"
  NODE="$NODE_HOME/bin/node"
  ok "Node.js $version installed in $NODE_HOME (checksum verified)"
}

# --- Oracle Linux: NodeSource instead of the distro's older Node.js ---------------------
# Only when the node on the PATH is Oracle's own (or there is none): a node from nvm, fnm,
# Volta, asdf or mise is the user's choice, and the system packages are left alone.

is_oracle_linux() { [ "$OS" = Linux ] && [ -r /etc/os-release ] && (. /etc/os-release; [ "${ID:-}" = ol ]); }

oracle_node() {
  # The system node, if it comes from an Oracle Linux package (not NodeSource, nvm, ...)
  local n
  n="$(real_node)" || return 1
  command -v rpm >/dev/null && rpm -qf --qf '%{VENDOR}' "$n" 2>/dev/null | grep -qi oracle && echo "$n"
}

as_root() { if [ "$(id -u)" = 0 ]; then run "$@"; else run sudo "$@"; fi; }

install_nodesource() {
  # NodeSource's RPM repo for the LTS major ($1), then dnf swaps Oracle's nodejs for it.
  # Every step returns on failure: this runs inside `if`, where set -e does not apply.
  local major="$1" arch repo
  case "$(uname -m)" in x86_64|amd64) arch=x86_64 ;; aarch64|arm64) arch=aarch64 ;; *) return 1 ;; esac
  command -v dnf >/dev/null || return 1
  [ "$(id -u)" = 0 ] || command -v sudo >/dev/null || { warn "sudo is needed to install NodeSource's Node.js"; return 1; }
  repo="[nodesource-nodejs]
name=Node.js Packages for $arch - nodejs
baseurl=https://rpm.nodesource.com/pub_$major.x/nodistro/nodejs/$arch
priority=9
enabled=1
gpgcheck=1
gpgkey=https://rpm.nodesource.com/gpgkey/ns-operations-public.key
module_hotfixes=1"
  echo "  Switching to Node.js $major.x from NodeSource (needs root)"
  if [ "$DRY" = 1 ]; then printf '  %s[dry-run] write /etc/yum.repos.d/nodesource-nodejs.repo:%s\n%s\n' "$dim" "$off" "$repo"; else
    printf '%s\n' "$repo" | as_root tee /etc/yum.repos.d/nodesource-nodejs.repo >/dev/null || return 1
  fi
  # Oracle's nodejs module stream would otherwise keep offering its own build (no modules on OL10)
  as_root dnf -y module reset nodejs >/dev/null 2>&1 || true
  as_root dnf -y module disable nodejs >/dev/null 2>&1 || true
  # --allowerasing: NodeSource's nodejs bundles npm, which conflicts with Oracle's separate npm package
  as_root dnf -y install --allowerasing nodejs || return 1
  ok "Node.js from NodeSource installed (updates come with dnf upgrade)"
}

step "Node.js"
if is_oracle_linux; then
  OL_NODE="$(oracle_node || true)"
  if [ -n "$OL_NODE" ] || ! command -v node >/dev/null; then
    if LTS="$(lts_version)"; then
      LTS_MAJOR="${LTS#v}"; LTS_MAJOR="${LTS_MAJOR%%.*}"
      if [ -z "$OL_NODE" ] || [ "$(node_major "$OL_NODE")" -lt "$LTS_MAJOR" ]; then
        [ -n "$OL_NODE" ] && warn "Oracle Linux's Node.js $("$OL_NODE" --version) is older than the current LTS ($LTS)"
        install_nodesource "$LTS_MAJOR" || warn "NodeSource install failed: falling back to a private Node.js in $NODE_HOME"
        hash -r
      fi
    else
      warn "Could not reach nodejs.org to find the current LTS"
    fi
  fi
fi
if NODE="$(find_node)"; then
  ok "Node.js $("$NODE" --version) at $NODE"
else
  warn "No Node.js $NODE_MIN or newer found"
  install_node
fi
NODE_BIN="$(dirname "$NODE")"
NPM="$NODE_BIN/npm"
export PATH="$NODE_BIN:$PATH" # npm's scripts and the build use this node

# --- What sessions need --------------------------------------------------------------

step "Checks"
if command -v git >/dev/null; then ok "git $(git --version | cut -d' ' -f3)"; else warn "git is not installed: the Git and Changes tabs need it"; fi
if [ -f "$HOME/.claude/.credentials.json" ] || [ -n "${ANTHROPIC_API_KEY:-}" ] || [ "$OS" = Darwin ]; then
  ok "Claude Code login found"
else
  warn "No Claude Code login found: sessions need one. Install Claude Code and run \`claude\` once to log in"
fi
port_busy() { (echo >"/dev/tcp/127.0.0.1/$PORT") 2>/dev/null; }

# --- Dependencies and build ------------------------------------------------------------

step "Dependencies and build"
cd "$REPO"
if [ -f package-lock.json ]; then run "$NPM" ci --no-audit --no-fund; else run "$NPM" install --no-audit --no-fund; fi
run "$NPM" run build
ok "built into dist/web"

# --- The claus command --------------------------------------------------------------------

step "The claus command"
run mkdir -p "$BIN_DIR"
WRAPPER="#!/bin/sh
# claus wrapper, made by scripts/install.sh: this exact Node, whatever the shell's is
CLAUS_URL=\"\${CLAUS_URL:-http://127.0.0.1:$PORT}\" exec \"$NODE\" \"$REPO/bin/claus.mjs\" \"\$@\""
if [ "$DRY" = 1 ]; then printf '  %s[dry-run] write %s:%s\n%s%s\n' "$dim" "$BIN_DIR/claus" "$off" "$WRAPPER" ""; else
  printf '%s\n' "$WRAPPER" >"$BIN_DIR/claus"
  chmod +x "$BIN_DIR/claus"
fi
ok "$BIN_DIR/claus"
case ":$PATH:" in *":$BIN_DIR:"*) ;; *) warn "$BIN_DIR is not on your PATH: add it to use \`claus\` from a terminal" ;; esac

# --- The service ---------------------------------------------------------------------------

if [ "$SERVICE" = 0 ]; then
  step "Done (no service)"
  echo "  Start the server with:  cd $REPO && PORT=$PORT $NPM start"
  exit 0
fi

wait_up() {
  [ "$DRY" = 1 ] && return 0
  for _ in $(seq 1 30); do
    if curl -fsS -o /dev/null "http://127.0.0.1:$PORT/"; then return 0; fi
    sleep 1
  done
  return 1
}

if [ "$OS" = Linux ]; then
  step "systemd user service"
  command -v systemctl >/dev/null || die "systemctl not found: run with --no-service and start the server yourself"
  if port_busy && ! systemctl --user is-active --quiet "$UNIT" 2>/dev/null; then
    die "Port $PORT is in use by something else (an \`npm run dev\`?). Stop it, or use --port N"
  fi
  UNIT_TEXT="[Unit]
Description=claus: browser UI for Claude Code sessions and tasks
After=network-online.target

[Service]
Type=simple
WorkingDirectory=$REPO
ExecStart=$NODE --import tsx $REPO/server/index.ts
Environment=PORT=$PORT
Environment=NODE_ENV=production${STATE_DIR:+
Environment=CLAUS_STATE_DIR=$STATE_DIR}
# The tools Claude and git run need a normal PATH (systemd's is minimal)
Environment=PATH=$NODE_BIN:$HOME/.local/bin:/usr/local/bin:/usr/bin:/bin
Restart=on-failure
RestartSec=3
# Stop only the server: Claude sessions are saved and resumed at the next start
KillMode=mixed
TimeoutStopSec=15

[Install]
WantedBy=default.target"
  if [ "$DRY" = 1 ]; then printf '  %s[dry-run] write %s:%s\n%s\n' "$dim" "$UNIT_DIR/$UNIT" "$off" "$UNIT_TEXT"; else
    mkdir -p "$UNIT_DIR"
    printf '%s\n' "$UNIT_TEXT" >"$UNIT_DIR/$UNIT"
  fi
  # Desktop variables for the folder picker and ssh's PIN/passphrase dialog (the desktop
  # normally passes them to user services at login; this covers the current login too)
  run systemctl --user import-environment DISPLAY WAYLAND_DISPLAY XDG_CURRENT_DESKTOP XAUTHORITY SSH_AUTH_SOCK 2>/dev/null || true
  run systemctl --user daemon-reload
  run systemctl --user enable "$UNIT"
  run systemctl --user restart "$UNIT"
  if wait_up; then ok "running on http://127.0.0.1:$PORT (starts at login, restarts on failure)"; else
    die "The service did not answer on port $PORT. Look at: journalctl --user -u claus -n 50"
  fi
  LOGS="journalctl --user -u claus -f"
  RESTART="systemctl --user restart claus"
elif [ "$OS" = Darwin ]; then
  step "launchd agent"
  if port_busy && ! launchctl list 2>/dev/null | grep -q com.claus.server; then
    die "Port $PORT is in use by something else (an \`npm run dev\`?). Stop it, or use --port N"
  fi
  LOGDIR="$HOME/Library/Logs/claus"
  PLIST_TEXT="<?xml version=\"1.0\" encoding=\"UTF-8\"?>
<!DOCTYPE plist PUBLIC \"-//Apple//DTD PLIST 1.0//EN\" \"http://www.apple.com/DTDs/PropertyList-1.0.dtd\">
<plist version=\"1.0\"><dict>
  <key>Label</key><string>com.claus.server</string>
  <key>ProgramArguments</key><array><string>$NODE</string><string>--import</string><string>tsx</string><string>$REPO/server/index.ts</string></array>
  <key>WorkingDirectory</key><string>$REPO</string>
  <key>EnvironmentVariables</key><dict>
    <key>PORT</key><string>$PORT</string>
    <key>NODE_ENV</key><string>production</string>${STATE_DIR:+
    <key>CLAUS_STATE_DIR</key><string>$STATE_DIR</string>}
    <key>PATH</key><string>$NODE_BIN:$HOME/.local/bin:/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin</string>
  </dict>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><dict><key>SuccessfulExit</key><false/></dict>
  <key>StandardOutPath</key><string>$LOGDIR/server.log</string>
  <key>StandardErrorPath</key><string>$LOGDIR/server.log</string>
</dict></plist>"
  if [ "$DRY" = 1 ]; then printf '  %s[dry-run] write %s%s\n' "$dim" "$PLIST" "$off"; else
    mkdir -p "$(dirname "$PLIST")" "$LOGDIR"
    launchctl unload "$PLIST" 2>/dev/null || true
    printf '%s\n' "$PLIST_TEXT" >"$PLIST"
    launchctl load "$PLIST"
  fi
  if wait_up; then ok "running on http://127.0.0.1:$PORT (starts at login, restarts on failure)"; else
    die "The agent did not answer on port $PORT. Look at: $LOGDIR/server.log"
  fi
  LOGS="tail -f $LOGDIR/server.log"
  RESTART="launchctl kickstart -k gui/$(id -u)/com.claus.server"
else
  die "No service support on $OS: run with --no-service"
fi

step "Done"
cat <<EOF
  Open           http://127.0.0.1:$PORT
  From a folder  claus                 (claus --help)
  Logs           $LOGS
  After changes  git pull && scripts/install.sh      (or: npm run build && $RESTART)
  Develop it     npm run dev:alt       (port 4318 and its own sessions, next to the service)
  Remove         scripts/install.sh --uninstall
EOF
