#!/usr/bin/env bash
# One-time install of the server's self-update (trading_agent/self_update.py). On the server, in /opt/trading-agent:
#
#   sudo bash deploy/install-self-update.sh
#
# It installs three things and changes nothing else:
#   1. /etc/sudoers.d/trading-agent-update: the "agent" user may restart the agent's own services (the watch, the dashboard
#      and the three phone services) and start the update unit (for /update on Telegram), and only that.
#   2. /etc/systemd/system/trading-agent-update.service and .timer (the update runs as "agent", every 15 minutes).
#   3. It starts the timer, then shows what an update would do right now (a dry run: nothing is changed).
#
# The phone services (app-api, app-actions, app-bridge) are restarted by an update only if they are enabled or running; an update
# never enables one. Restarting trading-agent-app-bridge can take up to 270 seconds (TimeoutStopSec in its unit: it finishes an
# approval that is in flight before it stops). The update unit allows 1800 seconds and the updater waits BUY_TIMEOUT_S + 210
# seconds (330 at the default; self_update.BRIDGE_EXTRA_S) for that one restart, so a slow restart is not taken for a failure.
#
# Safe to run again after an update changed these files. To stop updates: sudo systemctl disable --now trading-agent-update.timer
set -euo pipefail

main() {
  local here rule tmp
  here="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
  rule=/etc/sudoers.d/trading-agent-update

  [ "$(id -u)" = 0 ] || { echo "Run it with sudo: sudo bash deploy/install-self-update.sh" >&2; exit 1; }
  [ "$here" = /opt/trading-agent ] || { echo "The unit files expect the project in /opt/trading-agent; this copy is in $here." >&2; exit 1; }
  id agent >/dev/null 2>&1 || { echo "There is no 'agent' user on this machine." >&2; exit 1; }
  [ -x /usr/bin/systemctl ] || { echo "/usr/bin/systemctl not found." >&2; exit 1; }
  [ -x "$here/.venv/bin/python" ] || { echo "$here/.venv/bin/python not found." >&2; exit 1; }

  tmp="$(mktemp)"
  trap 'rm -f "$tmp"' EXIT
  cat > "$tmp" <<'RULE'
# Installed by deploy/install-self-update.sh. The trading agent's self-update runs as "agent" and may restart the
# agent's own services; the Telegram bot's /update may start the update unit. Nothing else: no other command, no other
# service, no shell.
agent ALL=(root) NOPASSWD: /usr/bin/systemctl restart trading-agent-watch, /usr/bin/systemctl restart trading-agent-dashboard, /usr/bin/systemctl restart trading-agent-app-api, /usr/bin/systemctl restart trading-agent-app-actions, /usr/bin/systemctl restart trading-agent-app-bridge, /usr/bin/systemctl start --no-block trading-agent-update.service
RULE
  visudo -cf "$tmp" >/dev/null      # a broken sudoers file can lock sudo for everyone: check it before it goes in
  install -o root -g root -m 0440 "$tmp" "$rule"

  install -o root -g root -m 0644 "$here/deploy/systemd/trading-agent-update.service" \
                                  "$here/deploy/systemd/trading-agent-update.timer" /etc/systemd/system/
  systemctl daemon-reload
  systemctl enable trading-agent-update.timer >/dev/null
  systemctl restart trading-agent-update.timer

  echo "Installed. The server now checks GitHub every 15 minutes (not on weekdays 08:00 to 16:30 IST)."
  echo
  echo "What an update would do right now (nothing is changed):"
  (cd "$here" && sudo -u agent "$here/.venv/bin/python" -m trading_agent.self_update --dry-run --now) || true
  echo
  echo "Later:  sudo -u agent $here/.venv/bin/python -m trading_agent.self_update --status"
  echo "        journalctl -u trading-agent-update --since today --no-pager"
}

main "$@"
