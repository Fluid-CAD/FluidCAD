#!/bin/sh
# Opens $1 in the machine's own WebKitGTK (GNOME Web) on a headless display of
# its own, with a throwaway profile and session bus in $2. Runs until killed.
export XDG_RUNTIME_DIR="$2/run" HOME="$2" XDG_CONFIG_HOME="$2/config" XDG_DATA_HOME="$2/data" XDG_CACHE_HOME="$2/cache"
export GSETTINGS_BACKEND=memory GDK_BACKEND=wayland WAYLAND_DISPLAY=isolation-0
unset DISPLAY DBUS_SESSION_BUS_ADDRESS
mkdir -p -m 700 "$XDG_RUNTIME_DIR"
exec dbus-run-session -- sh -c '
  mutter --headless --wayland --no-x11 --virtual-monitor 1280x800 --wayland-display isolation-0 &
  while [ ! -S "$XDG_RUNTIME_DIR/isolation-0" ]; do sleep 0.1; done
  exec epiphany --profile="$HOME/profile" "$0"
' "$1"
