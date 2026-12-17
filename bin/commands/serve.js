import { fork } from 'child_process';
import { existsSync } from 'fs';
import { resolve, dirname, isAbsolute, join } from 'path';
import { fileURLToPath } from 'url';
import open from 'open';
import { createFileWatcher, findFluidFiles, isFluidScriptFile } from '../watcher.js';
import { findFreePort } from '../lib/server-client.js';
import { readProjectEditorState } from '../../server/dist/routes/project-state.js';
import { projectDirectory, projectOption, workspaceOption } from '../lib/options.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const serverEntry = resolve(__dirname, '..', '..', 'server', 'dist', 'index.js');

/**
 * The model to render first. A project that has been opened before names it
 * — reopening should land on what the user was last looking at, not on
 * whatever sorts first — and a fresh one falls back to the first model
 * (part or assembly) at the top level. The page restores the rest of the tab
 * strip itself.
 */
function pickOpeningFile(projectPath) {
  const { activeTab } = readProjectEditorState(projectPath);
  if (activeTab) {
    const absPath = isAbsolute(activeTab) ? activeTab : join(projectPath, activeTab);
    if (existsSync(absPath) && isFluidScriptFile(absPath)) {
      return absPath;
    }
  }
  return findFluidFiles(projectPath)[0] ?? null;
}

/**
 * The exit code an engine ends with when the page asks for a restart
 * (`POST /api/engine/restart`, offered once its OpenCascade kernel trapped
 * and its memory may be damaged). `serve` then starts a fresh engine on the
 * same port, where the page reconnects by itself. The engine learns the
 * code from FLUIDCAD_RESTART_EXIT_CODE.
 */
const RESTART_EXIT_CODE = 75;

async function runServe(opts) {
  const projectPath = projectDirectory(opts);
  const requestedPort = Number(opts.port);
  if (!Number.isInteger(requestedPort) || requestedPort < 1 || requestedPort > 65535) {
    throw new Error(`Invalid --port "${opts.port}".`);
  }

  // Another project's server (or an editor extension) is often already on
  // 3100; step aside instead of dying on EADDRINUSE.
  const freePort = await findFreePort(requestedPort);
  if (freePort !== requestedPort) {
    console.log(`Port ${requestedPort} is in use — starting on ${freePort} instead.`);
  }
  let port = String(freePort);

  let server;
  let watcher;
  let openedBrowser = false;

  const startServer = () => {
    server = fork(serverEntry, [], {
      env: {
        ...process.env,
        FLUIDCAD_SERVER_PORT: port,
        FLUIDCAD_PROJECT_PATH: projectPath,
        FLUIDCAD_RESTART_EXIT_CODE: String(RESTART_EXIT_CODE),
      },
      // Load-bearing: without it the engine's sourceLocations shift by the SSR
      // transform's line offset, mis-targeting breakpoints and feature edits.
      execArgv: ['--enable-source-maps'],
      stdio: ['pipe', 'pipe', 'pipe', 'ipc'],
    });
    const child = server;

    child.stdout.on('data', (data) => { process.stdout.write(data); });
    child.stderr.on('data', (data) => { process.stderr.write(data); });

    child.on('message', (msg) => {
      if (msg.type === 'ready') {
        console.log(`FluidCAD ready at ${msg.url}`);
        if (opts.open && !openedBrowser) {
          openedBrowser = true;
          open(msg.url).catch((err) => {
            console.error(`Failed to open browser: ${err.message}`);
          });
        }
      }
      if (msg.type === 'init-complete') {
        if (msg.success) {
          console.log('FluidCAD initialized successfully.');
          watcher = createFileWatcher(projectPath, child);

          const opening = pickOpeningFile(projectPath);
          if (opening) {
            child.send({ type: 'process-file', filePath: opening });
          }
        } else {
          console.error(`FluidCAD initialization failed: ${msg.error}`);
          process.exit(1);
        }
      }
    });

    child.on('exit', (code) => {
      if (watcher) { watcher.close(); watcher = undefined; }
      if (code === RESTART_EXIT_CODE) {
        // The page asked for a fresh engine. Same port when it is still
        // free, so the open page reconnects without a reload.
        console.log('Restarting the FluidCAD engine…');
        findFreePort(Number(port)).then((next) => {
          if (String(next) !== port) {
            console.log(`Port ${port} is in use — the engine starts on ${next} instead; reload the page there.`);
            port = String(next);
          }
          startServer();
        }).catch((err) => {
          console.error(`Failed to restart the engine: ${err?.message ?? err}`);
          process.exit(1);
        });
        return;
      }
      process.exit(code || 0);
    });
  };

  startServer();

  process.on('SIGINT', () => {
    if (watcher) { watcher.close(); }
    server.kill('SIGINT');
  });

  process.on('SIGTERM', () => {
    if (watcher) { watcher.close(); }
    server.kill('SIGTERM');
  });
}

export function registerServeCommand(program) {
  program
    .command('serve')
    .description('Open FluidCAD in the browser: 3D viewport, code editor, and live rebuild')
    .addOption(projectOption('project directory (defaults to cwd)'))
    .addOption(workspaceOption())
    .option('-p, --port <port>', 'server port (the first free port at or above it is used)', '3100')
    // The page is the whole product now — a viewport, a code editor and the
    // engine — so opening it is the point of the command rather than an extra.
    // `--open` is kept as a no-op flag so existing scripts don't break.
    .option('--open', 'open the UI in the default browser when ready', true)
    .option('--no-open', 'do not open a browser — useful for CI and remote sessions')
    .action((opts) => {
      runServe(opts).catch((err) => {
        console.error(err?.message ?? err);
        process.exit(1);
      });
    });
}
