import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';

/** The repository: the server resolves `fluidcad` for a workspace from inside it. */
export const REPO = path.join(import.meta.dirname, '../..');

/** The builds under test. Neither is built here: `npm run build:server` and `npm run build:ui` refresh them. */
export const SERVER_ENTRY = path.join(REPO, 'server/dist/index.js');
export const UI_ENTRY = path.join(REPO, 'ui/dist/index.html');

/** The port of a developer's own tab, which reconnects to whatever answers there. */
const DEVELOPER_PORT = 3200;

/** A FluidCAD server over a scratch workspace, as `npx fluidcad` would run it in a project folder. */
export interface AppServer {
  /** The workspace page, e.g. `http://localhost:41873`. */
  url: string;
  /** The model the tests load and the UI writes to; the server has no editor attached, so every apply lands in this file. */
  modelFile: string;
  /** The scratch folder: workspace, preferences, the server's log. */
  scratch: string;
  pid: number;
}

/** A port nothing listens on, asked of the system; never the developer's. */
async function freePort(): Promise<number> {
  for (;;) {
    const port = await new Promise<number>((resolve, reject) => {
      const probe = net.createServer();
      probe.once('error', reject);
      probe.listen(0, '127.0.0.1', () => {
        const { port } = probe.address() as net.AddressInfo;
        probe.close(() => resolve(port));
      });
    });
    if (port !== DEVELOPER_PORT) {
      return port;
    }
  }
}

/**
 * Starts the built server on a workspace of its own.
 *
 * The workspace is inside the repository (`.verify-tmp`, git-ignored)
 * because the server's Vite resolves `fluidcad` from the workspace upward;
 * `XDG_CONFIG_HOME` keeps the preferences the UI writes (theme, panels) out
 * of the developer's own.
 */
export async function startAppServer(): Promise<{ server: AppServer; child: ChildProcess }> {
  const scratch = path.join(REPO, '.verify-tmp', `touch-tests-${process.pid}`);
  // The folder's name is the project name in the top bar.
  const workspace = path.join(scratch, 'touch-ws');
  fs.rmSync(scratch, { recursive: true, force: true });
  fs.mkdirSync(workspace, { recursive: true });
  fs.writeFileSync(path.join(workspace, 'init.js'), 'import { init } from "fluidcad"\nexport default init()\n');
  fs.writeFileSync(path.join(workspace, 'package.json'), '{"type":"module"}\n');
  const modelFile = path.join(workspace, 'touch.fluid.js');
  fs.writeFileSync(modelFile, '');

  const port = await freePort();
  const log = fs.openSync(path.join(scratch, 'server.log'), 'w');
  const child = spawn(process.execPath, ['--enable-source-maps', SERVER_ENTRY], {
    cwd: REPO,
    env: {
      ...process.env,
      XDG_CONFIG_HOME: path.join(scratch, 'xdg'),
      FLUIDCAD_SERVER_PORT: String(port),
      FLUIDCAD_WORKSPACE_PATH: workspace,
    },
    stdio: ['ignore', log, log],
  });
  fs.closeSync(log);
  // Whoever has to clean up after a killed run finds the process here.
  fs.writeFileSync(path.join(scratch, 'server.pid'), `${child.pid}\n`);

  const url = `http://localhost:${port}`;
  const server: AppServer = { url, modelFile, scratch, pid: child.pid! };
  try {
    await answering(url, child);
    // The file as a tab, which is what makes the server render it.
    await fetch(`${url}/api/files/open`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ path: modelFile }),
    });
  } catch (error) {
    await stopAppServer(server, child);
    throw error;
  }
  return { server, child };
}

/** Resolves when the page is served; rejects when the server exits first or takes over a minute. */
async function answering(url: string, child: ChildProcess): Promise<void> {
  let exited: number | null | undefined;
  child.once('exit', (code) => { exited = code; });
  const deadline = Date.now() + 60_000;
  while (Date.now() < deadline) {
    if (exited !== undefined) {
      throw new Error(`The server exited with code ${exited} before it answered; see server.log in its scratch folder.`);
    }
    const ok = await fetch(url).then((response) => response.ok, () => false);
    if (ok) {
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  throw new Error(`The server did not answer at ${url} within a minute.`);
}

/** Stops the server by the process that was started, and removes its scratch folder. */
export async function stopAppServer(server: AppServer, child: ChildProcess): Promise<void> {
  if (child.exitCode === null && child.signalCode === null) {
    const gone = new Promise<void>((resolve) => child.once('exit', () => resolve()));
    child.kill('SIGTERM');
    const killer = setTimeout(() => child.kill('SIGKILL'), 5_000);
    await gone;
    clearTimeout(killer);
  }
  fs.rmSync(server.scratch, { recursive: true, force: true });
}
