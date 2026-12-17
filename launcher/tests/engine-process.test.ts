import fs from 'fs';
import os from 'os';
import path from 'path';
import type { ChildProcess } from 'child_process';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import http from 'http';
import type net from 'net';
import { startEngine, stopEngine } from '../src/engine/process';
import type { ResolvedEngine } from '../src/engine/resolver';
import { EngineSession } from '../src/projects/engine-session';

/**
 * The startup handshake is the shell's business; the window's `onExit` is
 * for an engine that was running. Issue #66's screenshot shows what happens
 * otherwise: the engine reports a failed `init-complete`, `startEngine` reaps
 * it, and the reap itself surfaced as "The FluidCAD engine stopped (exit code
 * 0)" on top of the "could not be opened" page.
 */

/** Sends the handshake an engine sends, then idles like a listening server. */
const FAKE_ENGINE =
  "process.send({ type: 'ready', url: 'http://127.0.0.1:1' });\n" +
  "process.send({ type: 'init-complete', success: process.env.FAKE_ENGINE_SUCCESS === '1', error: 'Cannot find module fluidcad (fake)' });\n" +
  'setInterval(() => {}, 60_000);\n';

let dir: string;
let engine: ResolvedEngine;
let spawned: ChildProcess | null;

const exited = (child: ChildProcess) =>
  new Promise<void>((resolve) => {
    if (child.exitCode !== null || child.signalCode !== null) {
      resolve();
    } else {
      child.once('exit', () => resolve());
    }
  });

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fluidcad-fake-engine-'));
  const serverEntry = path.join(dir, 'engine.cjs');
  fs.writeFileSync(serverEntry, FAKE_ENGINE);
  engine = { version: '0.0.0', packageRoot: dir, serverEntry, source: 'builtin', pin: null, unpinned: false };
  spawned = null;
});

afterEach(async () => {
  delete process.env.FAKE_ENGINE_SUCCESS;
  if (spawned) {
    stopEngine(spawned);
    await exited(spawned);
  }
  fs.rmSync(dir, { recursive: true, force: true });
});

describe('startEngine', () => {
  it('reports a failed init through the rejection alone, not as an exit', async () => {
    process.env.FAKE_ENGINE_SUCCESS = '0';
    const onExit = vi.fn();
    await expect(
      startEngine(engine, dir, { onSpawn: (child) => (spawned = child), onExit }),
    ).rejects.toThrow('Cannot find module fluidcad (fake)');

    // The reap is the shell's own doing; the engine is gone…
    await exited(spawned!);
    // …and the window never heard of it as a crash.
    expect(onExit).not.toHaveBeenCalled();
  });

  it('hands the exit to the window once the engine was up', async () => {
    process.env.FAKE_ENGINE_SUCCESS = '1';
    const onExit = vi.fn();
    const started = await startEngine(engine, dir, { onSpawn: (child) => (spawned = child), onExit });
    expect(started.url).toBe('http://127.0.0.1:1');

    stopEngine(started.child);
    await exited(started.child);
    expect(onExit).toHaveBeenCalledTimes(1);
  });
});

/**
 * A project may pin an engine of 0.1.0 or earlier: it reads the project from
 * `FLUIDCAD_WORKSPACE_PATH` and serves its tabs at `/api/workspace/editor-state`.
 */
describe('an engine of 0.1.0 or earlier', () => {
  it('is told the project under the variable it reads, as well as the new one', async () => {
    const serverEntry = path.join(dir, 'old-engine.cjs');
    fs.writeFileSync(serverEntry,
      "require('fs').writeFileSync(require('path').join(process.env.FLUIDCAD_WORKSPACE_PATH, 'env.json'), JSON.stringify({ project: process.env.FLUIDCAD_PROJECT_PATH, workspace: process.env.FLUIDCAD_WORKSPACE_PATH }));\n" +
      "process.send({ type: 'ready', url: 'http://127.0.0.1:1' });\n" +
      "process.send({ type: 'init-complete', success: true });\n" +
      'setInterval(() => {}, 60_000);\n');
    const started = await startEngine({ ...engine, serverEntry }, dir, { onSpawn: (child) => (spawned = child) });
    expect(started.url).toBe('http://127.0.0.1:1');
    expect(JSON.parse(fs.readFileSync(path.join(dir, 'env.json'), 'utf8'))).toEqual({ project: dir, workspace: dir });
  });

  it('is asked for the tab to open first under the route\'s old name when it lacks the new one', async () => {
    const asked: string[] = [];
    const serve = (routes: Record<string, unknown>) => new Promise<{ url: string; close: () => Promise<void> }>((resolve) => {
      const server = http.createServer((request, response) => {
        asked.push(request.url!);
        if (request.url! in routes) {
          response.setHeader('content-type', 'application/json');
          response.end(JSON.stringify(routes[request.url!]));
        } else {
          response.statusCode = 404;
          response.end();
        }
      });
      server.listen(0, '127.0.0.1', () => resolve({
        url: `http://127.0.0.1:${(server.address() as net.AddressInfo).port}`,
        close: () => new Promise<void>((done) => server.close(() => done())),
      }));
    });
    const old = await serve({ '/api/workspace/editor-state': { openTabs: ['lid.part.js'], activeTab: 'lid.part.js' } });
    const current = await serve({ '/api/project/editor-state': { openTabs: ['base.part.js'], activeTab: 'base.part.js' } });
    try {
      expect((await EngineSession.editorState(old.url))?.activeTab).toBe('lid.part.js');
      expect((await EngineSession.editorState(current.url))?.activeTab).toBe('base.part.js');
      expect(asked).toEqual(['/api/project/editor-state', '/api/workspace/editor-state', '/api/project/editor-state']);
    } finally {
      await old.close();
      await current.close();
    }
  });
});
