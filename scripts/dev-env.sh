# Source this on the Linux dev server: Node and a virtual display live in the home folder (no root needed).
export PATH="$HOME/.local/opt/node-v26.15.1-linux-x64/bin:$PATH"
_X="$HOME/.local/opt/xvfb"
export DISPLAY=:97
if ! [ -e /tmp/.X11-unix/X97 ]; then
  LD_LIBRARY_PATH="$_X/usr/lib/x86_64-linux-gnu" setsid "$_X/usr/bin/Xvfb" :97 -screen 0 1500x950x24 \
    -xkbdir "$_X/usr/share/X11/xkb" -nolisten tcp >/dev/null 2>&1 &
  sleep 2
fi
