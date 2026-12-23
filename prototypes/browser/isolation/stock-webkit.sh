#!/bin/sh
# Opens $1 in the machine's own WebKitGTK (GNOME Web) on a headless display of
# its own, with a throwaway profile and session bus in $2. Runs until killed,
# and then ends every process of its session.
export XDG_RUNTIME_DIR="$2/run" HOME="$2" XDG_CONFIG_HOME="$2/config" XDG_DATA_HOME="$2/data" XDG_CACHE_HOME="$2/cache"
export GSETTINGS_BACKEND=memory GDK_BACKEND=wayland WAYLAND_DISPLAY=isolation-0
unset DISPLAY DBUS_SESSION_BUS_ADDRESS
mkdir -p -m 700 "$XDG_RUNTIME_DIR"

# The bus and the portal daemons it starts outlive dbus-run-session and lose
# their parent. They all inherit this entry, so it finds them and nothing else.
export ISOLATION_SESSION="$$-$(date +%s%N)"
end_session() {
  trap '' TERM INT HUP
  for try in 1 2 3 4 5 6 7 8 9 10; do
    files=$(env -u ISOLATION_SESSION grep -lzFx "ISOLATION_SESSION=$ISOLATION_SESSION" /proc/[0-9]*/environ 2>/dev/null)
    [ -z "$files" ] && return
    [ "$try" -lt 4 ] && signal=TERM || signal=KILL
    for file in $files; do
      pid=${file#/proc/}
      kill -s "$signal" "${pid%/environ}" 2>/dev/null
    done
    sleep 0.1
  done
}
trap end_session EXIT
trap 'exit 143' TERM INT HUP

dbus-run-session -- sh -c '
  mutter --headless --wayland --no-x11 --virtual-monitor 1280x800 --wayland-display isolation-0 &
  while [ ! -S "$XDG_RUNTIME_DIR/isolation-0" ]; do sleep 0.1; done
  exec epiphany --profile="$HOME/profile" "$0"
' "$1" &
wait $!
