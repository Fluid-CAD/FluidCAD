import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { createProjectWatcher, type ProjectFileEvent, type ProjectWatcher } from '../../src/files/project-watcher.ts';

// External edits — an agent writing through MCP, a `git checkout` — have to
// reach the in-page editor, so the server announces them over the UI socket.

let project: string;
let watcher: ProjectWatcher | null;
let events: ProjectFileEvent[];

async function untilEvent(match: (e: ProjectFileEvent) => boolean, timeoutMs = 4000): Promise<ProjectFileEvent> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const hit = events.find(match);
    if (hit) {
      return hit;
    }
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  throw new Error(`no matching event; saw ${JSON.stringify(events)}`);
}

/** Chokidar's initial scan is async; give it a beat before mutating files. */
async function settle(): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, 400));
}

describe('project watcher', () => {
  beforeEach(async () => {
    project = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'fluidcad-watch-')));
    events = [];
    watcher = createProjectWatcher(project, (event) => { events.push(event); });
    await settle();
  });

  afterEach(async () => {
    await watcher?.close();
    watcher = null;
    fs.rmSync(project, { recursive: true, force: true });
  });

  it('reports an added, changed and removed file with project-relative paths', async () => {
    const file = path.join(project, 'part.fluid.js');

    fs.writeFileSync(file, 'const a = 1;');
    const added = await untilEvent((e) => e.type === 'file-added');
    expect(added.path).toBe('part.fluid.js');
    expect(added.absPath).toBe(file);
    expect(added.kind).toBe('model');
    expect(typeof added.mtimeMs).toBe('number');

    events = [];
    fs.writeFileSync(file, 'const a = 2;');
    expect((await untilEvent((e) => e.type === 'file-changed')).path).toBe('part.fluid.js');

    events = [];
    fs.unlinkSync(file);
    const removed = await untilEvent((e) => e.type === 'file-removed');
    expect(removed.path).toBe('part.fluid.js');
    expect(removed.mtimeMs).toBeUndefined();
  });

  it('reports a file of a package\'s data folder with its project path, as any project file (workspace-improvements-plan D1)', async () => {
    const file = path.join(project, 'data', '@acme', 'nest', 'quotes', 'desk.json');
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, '{}');
    const added = await untilEvent((e) => e.type === 'file-added' && e.path.startsWith('data/'));
    expect(added.path).toBe('data/@acme/nest/quotes/desk.json');
    expect(added.absPath).toBe(file);
  });

  it('stays quiet for node_modules and gitignored paths', async () => {
    fs.writeFileSync(path.join(project, '.gitignore'), 'ignored/\n');
    await untilEvent((e) => e.path === '.gitignore');

    fs.mkdirSync(path.join(project, 'node_modules'), { recursive: true });
    fs.mkdirSync(path.join(project, 'ignored'), { recursive: true });
    fs.writeFileSync(path.join(project, 'node_modules', 'dep.js'), '');
    fs.writeFileSync(path.join(project, 'ignored', 'out.js'), '');
    // A file that must come through, written last — once it lands, the ignored
    // writes have had at least as long to arrive and didn't.
    fs.writeFileSync(path.join(project, 'watched.fluid.js'), '');

    await untilEvent((e) => e.path === 'watched.fluid.js');
    expect(events.map((e) => e.path)).not.toContain('node_modules/dep.js');
    expect(events.map((e) => e.path)).not.toContain('ignored/out.js');
  });

  it('stays quiet for an installed project copy, by its marker, and reports the rest of packages/', async () => {
    const savedPackages = process.env.FLUIDCAD_PACKAGES;
    process.env.FLUIDCAD_PACKAGES = path.join(project, '..', `${path.basename(project)}-library`);
    try {
      // An install renames a whole tree into place, manifest.json included.
      const staged = path.join(project, 'packages', '.tmp', `${process.pid}-x`, 'tree');
      fs.mkdirSync(path.join(staged, 'parts'), { recursive: true });
      fs.writeFileSync(path.join(staged, 'manifest.json'), '{}');
      fs.writeFileSync(path.join(staged, 'parts', 'spacer.part.js'), '');
      fs.mkdirSync(path.join(project, 'packages', '@acme', 'kit'), { recursive: true });
      fs.renameSync(staged, path.join(project, 'packages', '@acme', 'kit', '0.1.0'));
      fs.mkdirSync(path.join(project, 'packages', 'models'), { recursive: true });
      fs.writeFileSync(path.join(project, 'packages', 'models', 'bracket.part.js'), '');

      await untilEvent((e) => e.path === 'packages/models/bracket.part.js');
      const paths = events.map((e) => e.path);
      expect(paths.filter((p) => p.startsWith('packages/@acme') || p.startsWith('packages/.tmp'))).toEqual([]);
    } finally {
      if (savedPackages === undefined) {
        delete process.env.FLUIDCAD_PACKAGES;
      } else {
        process.env.FLUIDCAD_PACKAGES = savedPackages;
      }
    }
  });
});
