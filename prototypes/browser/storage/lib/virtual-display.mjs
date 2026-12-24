// An X server nobody sees, with its own session bus, so that windows, native
// dialogs and portals of the browsers under test stay off the user's desktop.
import { spawn } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync } from 'node:fs';
import { DIST } from './paths.mjs';

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export async function virtualDisplay(number = 77) {
  const server = spawn('Xvnc', [`:${number}`, '-geometry', '1280x900', '-depth', '24', '-SecurityTypes', 'None', '-rfbport', '-1', '-rfbunixpath', `${DIST}/vnc.sock`], { stdio: 'ignore' });
  for (let i = 0; i < 50 && !existsSync(`/tmp/.X11-unix/X${number}`); i++) {
    await wait(100);
  }
  // A runtime directory of its own and no session bus: with the user's bus, Chromium would hand its
  // file dialogs to the desktop portal, and they would open on the user's screen.
  const runtime = `${DIST}/runtime`;
  mkdirSync(runtime, { recursive: true });
  chmodSync(runtime, 0o700);
  const env = { ...process.env, DISPLAY: `:${number}`, GDK_BACKEND: 'x11', XDG_SESSION_TYPE: 'x11', LIBGL_ALWAYS_SOFTWARE: '1', GIO_USE_VFS: 'local', XDG_RUNTIME_DIR: runtime, DBUS_SESSION_BUS_ADDRESS: 'unix:path=/nonexistent-bus', XDG_CURRENT_DESKTOP: '' };
  delete env.WAYLAND_DISPLAY;
  return { env, close: () => server.kill() };
}
