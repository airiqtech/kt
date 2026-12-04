#!/bin/bash
# Installs the /kt command for Claude Code and Cursor in the folder that holds your repos.
# Run from anywhere:  bash <workspace>/kt/install.sh
set -e
KT_DIR="$(cd "$(dirname "$0")" && pwd)"
WS="$(dirname "$KT_DIR")"
for tool in .claude .cursor; do
  mkdir -p "$WS/$tool/commands"
  ln -sf "../../kt/commands/kt.md" "$WS/$tool/commands/kt.md"
done
command -v node >/dev/null || echo "Note: install Node.js 18+ to build pages (node kt/build.mjs)."
echo "Installed /kt for Claude Code and Cursor in $WS"
echo "Open $WS in Claude Code or Cursor and type:  /kt <topic>"
