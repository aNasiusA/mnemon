#!/bin/sh
# Runs the sync every 5 minutes and at login, as a per-user LaunchAgent.
set -e
DIR="$(cd "$(dirname "$0")" && pwd)"
NODE="$(command -v node)"
LABEL="local.ownmind.notion-sync"
PLIST="$HOME/Library/LaunchAgents/$LABEL.plist"
[ -f "$DIR/.env" ] || { echo "Create $DIR/.env first (copy .env.example)."; exit 1; }
[ -d "$DIR/node_modules" ] || (cd "$DIR" && npm install --silent)
mkdir -p "$HOME/Library/LaunchAgents"
cat > "$PLIST" <<PL
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key><string>$LABEL</string>
  <key>ProgramArguments</key><array><string>$NODE</string><string>$DIR/sync.mjs</string></array>
  <key>WorkingDirectory</key><string>$DIR</string>
  <key>StartInterval</key><integer>300</integer>
  <key>RunAtLoad</key><true/>
  <key>StandardOutPath</key><string>$DIR/sync.log</string>
  <key>StandardErrorPath</key><string>$DIR/sync.log</string>
  <key>ProcessType</key><string>Background</string>
</dict></plist>
PL
# Stop and remove the agent from before the rename to OwnMind, if there is one.
launchctl bootout "gui/$(id -u)/local.mnemon.notion-sync" 2>/dev/null || true
rm -f "$HOME/Library/LaunchAgents/local.mnemon.notion-sync.plist"
launchctl bootout "gui/$(id -u)/$LABEL" 2>/dev/null || true
launchctl bootstrap "gui/$(id -u)" "$PLIST"
echo "✓ Sync scheduled every 5 minutes. Log: $DIR/sync.log"
echo "  Pause:  launchctl bootout gui/\$(id -u)/$LABEL"
