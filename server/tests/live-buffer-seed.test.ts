import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { FluidCadServer } from '../src/fluidcad-server/index.ts';
import type { SceneHost } from '../src/host/scene-host.ts';

// A raw-path render (the save-triggered `process-file`, the in-page host's
// file open) ran the file from disk but left the live-render overlay empty,
// so `getCurrentCode()` — what feature/parse, the edit preflight and the
// side-ref resolvers read — answered null until the editor's first
// live-update. The timeline's double-click refused with "No live code
// buffer" and only worked on the second try, after the breakpoint the first
// gesture inserted had pushed a live-update.

/** Mirrors LocalSceneHost's buffer contract: keyed by the live-render id. */
class FakeHost implements SceneHost {
  buffers = new Map<string, string>();

  async init(): Promise<void> {}

  async loadModule(): Promise<Record<string, any>> {
    return {};
  }

  setBuffer(id: string, code: string): void {
    this.buffers.set(id, code);
  }

  getBuffer(fileName: string): string | null {
    return this.buffers.get(`virtual:live-render:${fileName}`) ?? null;
  }

  dropBuffer(fileName: string): void {
    this.buffers.delete(`virtual:live-render:${fileName}`);
  }

  invalidateModule(): void {}
}

const fakeSceneManager = () => ({
  startScene: () => ({ getRenderedObjects: () => [], getAllSceneObjects: () => [] }),
  startAssemblyScene: () => ({ getRenderedObjects: () => [], getAllSceneObjects: () => [] }),
  setCurrentFile: () => {},
  renderScene: () => {},
  compare: (_prev: any, next: any) => next,
  getAssemblyData: () => null,
});

let project: string;
let file: string;
let server: FluidCadServer;

beforeEach(() => {
  project = fs.mkdtempSync(path.join(os.tmpdir(), 'fluidcad-live-buffer-'));
  file = path.join(project, 'bracket.fluid.js');
  server = new FluidCadServer(new FakeHost());
  server.setSceneManager(fakeSceneManager() as any);
});

afterEach(() => {
  fs.rmSync(project, { recursive: true, force: true });
});

describe('the current code after a raw-path render', () => {
  it('is the disk content the render ran, not null', async () => {
    fs.writeFileSync(file, 'const a = 1;\n');
    await server.processFile(file);
    expect(server.getCurrentCode()).toBe('const a = 1;\n');
  });

  it('keeps the editor buffer once a live-update has arrived', async () => {
    fs.writeFileSync(file, 'const a = 1;\n');
    await server.updateLiveCode(file, 'const a = 2;\n');
    // The save-triggered process-file serves the overlay, exactly as the
    // module loader does — disk must not clobber it.
    await server.processFile(file);
    expect(server.getCurrentCode()).toBe('const a = 2;\n');
  });

  it('is replaced by a later live-update', async () => {
    fs.writeFileSync(file, 'const a = 1;\n');
    await server.processFile(file);
    await server.updateLiveCode(file, 'const a = 3;\n');
    expect(server.getCurrentCode()).toBe('const a = 3;\n');
  });

  it('stays null when the file cannot be read', async () => {
    await server.processFile(path.join(project, 'missing.fluid.js'));
    expect(server.getCurrentCode()).toBeNull();
  });
});

// "Remove file" on a drawing the editor had edited, then "Create drawing…"
// of the same part: the new file rendered as the removed one, and its first
// edit was refused, because the editor's buffer for the path outlived the
// file and a raw-path render keeps an editor's buffer over the disk.
describe('a file removed and made again under the same name', () => {
  it('renders the new file from disk, not the buffer the editor sent for the removed one', async () => {
    fs.writeFileSync(file, 'const a = 1;\n');
    await server.processFile(file);
    await server.updateLiveCode(file, 'const a = 2;\n');

    fs.rmSync(file);
    server.forgetFile(file);
    expect(server.getLiveBuffer(file)).toBeNull();

    fs.writeFileSync(file, 'const b = 1;\n');
    await server.processFile(file);
    expect(server.getCurrentCode()).toBe('const b = 1;\n');
  });

  it('forgets a seed too, so the new file is not compared with the old one\'s disk hash', async () => {
    fs.writeFileSync(file, 'const a = 1;\n');
    await server.processFile(file);
    fs.rmSync(file);
    server.forgetFile(file);
    await server.processFile(file);
    expect(server.getCurrentCode()).toBeNull();
  });
});
