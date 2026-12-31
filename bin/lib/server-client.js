import { fork } from 'child_process';
import { createServer } from 'net';
import { readFileSync } from 'fs';
import { basename, dirname, join, resolve } from 'path';
import { fileURLToPath } from 'url';
import { parseIntegerOption, parseTimeout, projectDirectory } from './options.js';
import { findEntry } from './project.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const SERVER_ENTRY = resolve(__dirname, '..', '..', 'server', 'dist', 'index.js');

/**
 * Talking to a FluidCAD server from a CLI command, in either of two modes:
 *
 *   attached  — a server is already up for the project (`fluidcad serve` or
 *               an editor extension started it). We find its port through
 *               `<project>/.fluidcad/instance.json` and POST to it; the
 *               scene it is already serving is the one we act on.
 *   ephemeral — nothing is running. We fork the server on a free port, render
 *               the entry file, use it, and kill it again.
 *
 * `withServer` picks the mode for a command and hands it the server.
 */

/** A health probe that hasn't answered by now is talking to a dead port. */
const HEALTH_TIMEOUT_MS = 2000;

/** How much of the forked server's output to keep for failure diagnostics. */
const LOG_TAIL_LINES = 15;

// ─── Discovery ──────────────────────────────────────────────────────────

/**
 * The live server for `projectPath`, or null. A crashed server leaves its
 * instance file behind, so the pid and the health endpoint both get a say.
 */
export async function discoverInstance(projectPath) {
  let entry;
  try {
    entry = JSON.parse(readFileSync(join(projectPath, '.fluidcad', 'instance.json'), 'utf8'));
  } catch {
    return null;
  }
  if (entry?.schemaVersion !== 1 || typeof entry.port !== 'number' || typeof entry.pid !== 'number') {
    return null;
  }
  if (!isPidAlive(entry.pid)) {
    return null;
  }
  if (!(await probeHealth(entry.port))) {
    return null;
  }
  return { port: entry.port, pid: entry.pid, version: entry.version };
}

export function isPidAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    // EPERM means the process exists but belongs to someone else.
    return err?.code === 'EPERM';
  }
}

/** True when a FluidCAD server answers `/api/health` on this port. */
export async function probeHealth(port) {
  try {
    const res = await fetch(`http://127.0.0.1:${port}/api/health`, {
      signal: AbortSignal.timeout(HEALTH_TIMEOUT_MS),
    });
    if (!res.ok) {
      return false;
    }
    const body = await res.json();
    return body?.ok === true;
  } catch {
    return false;
  }
}

/**
 * A port nobody is listening on. `FLUIDCAD_SERVER_PORT=0` is not an option:
 * the server echoes the env value verbatim into its ready URL and instance
 * file rather than reading back what it bound, so the caller must choose.
 */
export function getFreePort() {
  return new Promise((resolvePort, reject) => {
    const probe = createServer();
    probe.unref();
    probe.on('error', reject);
    probe.listen(0, () => {
      const { port } = probe.address();
      probe.close(() => resolvePort(port));
    });
  });
}

/**
 * The first free port at or above `start` — what `serve` uses so a second
 * project doesn't die on the first one's 3100.
 */
export async function findFreePort(start, attempts = 100) {
  const last = Math.min(start + attempts - 1, 65535);
  for (let port = start; port <= last; port++) {
    if (await isPortFree(port)) {
      return port;
    }
  }
  throw new Error(`No free port between ${start} and ${last}.`);
}

/** Probe exactly as the server binds (wildcard host), or we'd miss conflicts. */
function isPortFree(port) {
  return new Promise((resolvePromise, reject) => {
    const probe = createServer();
    probe.unref();
    probe.once('error', (err) => {
      if (err.code === 'EADDRINUSE') {
        resolvePromise(false);
        return;
      }
      reject(err);
    });
    probe.listen(port, () => {
      probe.close(() => resolvePromise(true));
    });
  });
}

// ─── Ephemeral server ───────────────────────────────────────────────────

/**
 * Fork a server, render `entry` in it, and hand back a handle. Resolves only
 * once the scene is on the server's shelf; throws (having reaped the child)
 * on init failure, compile error, timeout, or an early exit. With `entry`
 * null it renders nothing and resolves once the engine is up: for a request
 * that needs no model, such as the list of outputs.
 */
export async function startEphemeralServer({ projectPath, entry, port, deadlineAt }) {
  const child = fork(SERVER_ENTRY, [], {
    env: {
      ...process.env,
      FLUIDCAD_SERVER_PORT: String(port),
      FLUIDCAD_PROJECT_PATH: projectPath,
    },
    // Load-bearing: without it the engine's sourceLocations shift by the SSR
    // transform's line offset, mis-targeting breakpoints and feature edits.
    execArgv: ['--enable-source-maps'],
    stdio: ['pipe', 'pipe', 'pipe', 'ipc'],
  });

  // The server is chatty (vite, kernel init). Swallow it, and keep only
  // enough to explain a bring-up failure.
  const output = [];
  const record = (data) => {
    output.push(data.toString());
    if (output.length > 400) {
      output.splice(0, output.length - 400);
    }
  };
  child.stdout.on('data', record);
  child.stderr.on('data', record);

  const logTail = () =>
    output.join('').trimEnd().split('\n').slice(-LOG_TAIL_LINES).join('\n');

  let killed = false;
  const onSignal = () => {
    kill();
    process.exit(130);
  };
  const kill = () => {
    if (killed) {
      return;
    }
    killed = true;
    process.off('SIGINT', onSignal);
    process.off('SIGTERM', onSignal);
    // SIGTERM, not SIGKILL: the server deletes its instance file and registry
    // entry on the way out, and a stale one misleads the next discovery.
    try {
      child.kill('SIGTERM');
    } catch {
      // Already gone.
    }
  };
  process.on('SIGINT', onSignal);
  process.on('SIGTERM', onSignal);

  try {
    await waitForIPC(child, 'ready', remaining(deadlineAt), 'the server to start listening');
    const init = await waitForIPC(child, 'init-complete', remaining(deadlineAt), 'FluidCAD to initialize');
    if (!init.success) {
      throw new Error(`FluidCAD failed to initialize: ${init.error ?? 'unknown error'}`);
    }

    if (entry) {
      child.send({ type: 'process-file', filePath: entry });
      const rendered = await waitForIPC(
        child,
        'scene-rendered',
        remaining(deadlineAt),
        `${basename(entry)} to render`,
      );
      if (rendered.compileError) {
        throw new Error(formatCompileError(rendered.compileError));
      }
    }
  } catch (err) {
    kill();
    if (err?.code === 'server-exited') {
      const tail = logTail();
      if (tail) {
        err.message += `\n\nLast server output:\n${tail}`;
      }
    }
    throw err;
  }

  return { port, child, kill, logTail };
}

function remaining(deadlineAt) {
  return Math.max(1000, deadlineAt - Date.now());
}

/** Resolve on the next IPC message of `type`; reject on timeout or child death. */
function waitForIPC(child, type, timeoutMs, what) {
  return new Promise((resolvePromise, reject) => {
    const timer = setTimeout(() => {
      cleanup();
      reject(
        new Error(
          `Timed out after ${Math.round(timeoutMs / 1000)}s waiting for ${what}. ` +
            'Pass --timeout <sec> to allow more time.',
        ),
      );
    }, timeoutMs);

    const onMessage = (msg) => {
      if (msg?.type === type) {
        cleanup();
        resolvePromise(msg);
      }
    };
    const onExit = (code, signal) => {
      cleanup();
      const how = signal ? `signal ${signal}` : `code ${code}`;
      const err = new Error(`The FluidCAD server exited (${how}) while waiting for ${what}.`);
      err.code = 'server-exited';
      reject(err);
    };
    const onError = (err) => {
      cleanup();
      reject(new Error(`Could not start the FluidCAD server: ${err.message}`));
    };
    function cleanup() {
      clearTimeout(timer);
      child.off('message', onMessage);
      child.off('exit', onExit);
      child.off('error', onError);
    }

    child.on('message', onMessage);
    child.on('exit', onExit);
    child.on('error', onError);
  });
}

/** One line: where the model broke, and why. */
function formatCompileError(compileError) {
  const loc = compileError.sourceLocation;
  const where = loc
    ? `${basename(loc.filePath)}:${loc.line}:${loc.column}`
    : compileError.filePath
      ? basename(compileError.filePath)
      : null;
  const message = compileError.message ?? 'unknown error';
  return where ? `Model failed to compile — ${where}: ${message}` : `Model failed to compile — ${message}`;
}

// ─── Server resolution ──────────────────────────────────────────────────

/**
 * Hand `run` a server to work on: the one already serving this project, or
 * a fresh one that dies with the command. `opts` are the command's
 * `--project`, `--entry`, `--port` and `--timeout` flags as typed; the
 * timeout and the port are read before anything is probed or started.
 * `task` words the messages: `{ verb: 'export', doing: 'exporting' }`.
 * `render: false` is for a request that needs no model (`fluidcad export
 * --list-outputs`): a fresh server then renders nothing, and the project
 * needs no entry file. `prefer: 'drawing'` is for a command that can only
 * mean a drawing file: a fresh server then renders the project's drawing
 * rather than its part (`findEntry`).
 */
export async function withServer(opts, task, run, { render = true, prefer } = {}) {
  const project = projectDirectory(opts);
  const timeoutMs = parseTimeout(opts.timeout);
  const explicitPort = parseIntegerOption(opts.port, '--port', { min: 1, max: 65535 });

  const attachedPort = await resolveAttachedPort(project, explicitPort);
  if (attachedPort !== null) {
    const served = await attachedModel(attachedPort, project, opts.entry, task);
    return run({ mode: 'attached', port: attachedPort, project, timeoutMs, file: served.file, modelName: served.modelName });
  }

  const entry = render ? findEntry(project, opts.entry, { prefer }) : null;
  const port = await getFreePort();
  process.stderr.write(entry ? `Starting FluidCAD and rendering ${basename(entry)}...\n` : 'Starting FluidCAD...\n');
  const server = await startEphemeralServer({
    projectPath: project,
    entry,
    port,
    deadlineAt: Date.now() + timeoutMs,
  });

  try {
    return await run({
      mode: 'ephemeral',
      port,
      project,
      timeoutMs,
      entry,
      file: entry,
      modelName: entry ? modelName(entry) : 'model',
    });
  } finally {
    server.kill();
  }
}

async function resolveAttachedPort(project, explicitPort) {
  if (explicitPort !== undefined) {
    if (!(await probeHealth(explicitPort))) {
      throw new Error(
        `No FluidCAD server is responding on port ${explicitPort}. ` +
          'Start one with `fluidcad serve`, or drop --port to let the CLI spawn its own.',
      );
    }
    return explicitPort;
  }
  const instance = await discoverInstance(project);
  return instance ? instance.port : null;
}

/**
 * The file the running server is serving and the output name derived from it
 * — that scene is what the command acts on, whether or not `--entry` agrees.
 */
async function attachedModel(port, project, entryOption, task) {
  const summary = await getJson(port, '/api/scene/summary');
  const served = summary.ok && typeof summary.body?.file === 'string' ? summary.body.file : null;

  if (entryOption) {
    const entry = findEntry(project, entryOption);
    if (served && resolve(served) !== entry) {
      process.stderr.write(
        `Warning: a FluidCAD server is already running on port ${port} — ${task.doing} ${basename(served)}, ` +
          `not ${basename(entry)}. Stop that server to ${task.verb} a different file.\n`,
      );
    }
    const file = served ?? entry;
    return { file, modelName: modelName(file) };
  }
  if (served) {
    return { file: served, modelName: modelName(served) };
  }
  const entry = tryFindEntry(project);
  return { file: entry, modelName: entry ? modelName(entry) : 'model' };
}

function tryFindEntry(project) {
  try {
    return findEntry(project);
  } catch {
    // Zero or several candidates: the running server's scene is what counts,
    // and we only wanted a name for the model.
    return null;
  }
}

function modelName(filePath) {
  const base = basename(filePath).replace(/\.(fluid|assembly|part|drawing)\.js$/i, '').replace(/\.js$/i, '');
  return base || 'model';
}

// ─── HTTP ───────────────────────────────────────────────────────────────

/** POST JSON, read the reply as bytes — export and screenshot both return raw. */
export async function postForBuffer(port, apiPath, body) {
  const res = await fetch(`http://127.0.0.1:${port}${apiPath}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  return {
    status: res.status,
    ok: res.ok,
    contentType: res.headers.get('content-type') ?? '',
    headers: res.headers,
    buffer: Buffer.from(await res.arrayBuffer()),
  };
}

export async function getJson(port, apiPath) {
  const res = await fetch(`http://127.0.0.1:${port}${apiPath}`);
  const body = await res.json().catch(() => null);
  return { status: res.status, ok: res.ok, body };
}

/**
 * POST JSON and read a JSON reply. `body` is null when the reply is not JSON;
 * `text` is the reply as sent, for the message of a failure.
 */
export async function postJson(port, apiPath, body) {
  const res = await fetch(`http://127.0.0.1:${port}${apiPath}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  const text = await res.text();
  let parsed = null;
  try {
    parsed = JSON.parse(text);
  } catch {
    // Not JSON: the caller reports `text`.
  }
  return { status: res.status, ok: res.ok, body: parsed, text };
}

/** The server's `{ error }` message out of a raw-bytes response. */
export function responseError(result) {
  const text = result.buffer.toString('utf8');
  try {
    const parsed = JSON.parse(text);
    if (typeof parsed?.error === 'string') {
      return parsed.error;
    }
  } catch {
    // Not JSON — fall through to the raw body.
  }
  return text.slice(0, 300) || `HTTP ${result.status}`;
}

export function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}
