import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { installPlatform } from '../../lib/dist/platform/index.js';
import { MemoryFiles } from '../../lib/dist/platform/memory-files.js';
import { nodePlatform } from '../../lib/dist/platform/node.js';
import { MemoryProject } from '../worker/engine-project.ts';
import type { ProjectFile } from '../worker/messages.ts';

const text = (file: ProjectFile | null | undefined) => (file ? new TextDecoder().decode(file.content as Uint8Array) : file);

describe('a project in memory', () => {
  let files: MemoryFiles;
  let project: MemoryProject;
  let told: Record<string, ProjectFile | null>[];
  let events: string[];

  beforeEach(() => {
    files = new MemoryFiles();
    installPlatform({ ...nodePlatform, files });
    told = [];
    events = [];
    project = new MemoryProject('demo', {
      'a.part.js': { content: 'a', mtimeMs: 1000 },
      'parts/b.part.js': { content: 'b' },
      'parts/c.js': { content: 'c' },
    }, files, (changed) => told.push(changed));
    project.onFileEvent(({ type, path }) => events.push(`${type} ${path}`));
  });

  afterEach(() => installPlatform(nodePlatform));

  it('has the files as they came, their times too', () => {
    expect(files.readText('/projects/demo/parts/b.part.js')).toBe('b');
    expect(files.stat('/projects/demo/a.part.js')?.mtimeMs).toBe(1000);
    project.settle();
    expect(told).toEqual([]);
  });

  it('tells what a call changed, once, as it is when the call is over', () => {
    files.write('/projects/demo/a.part.js', 'first');
    files.write('/projects/demo/a.part.js', 'second');
    files.write('/projects/demo/new.js', 'n');
    files.removeFile('/projects/demo/parts/c.js');
    project.settle();
    project.settle();
    expect(told).toHaveLength(1);
    expect(Object.fromEntries(Object.entries(told[0]).map(([path, file]) => [path, text(file)]))).toEqual({ 'a.part.js': 'second', 'new.js': 'n', 'parts/c.js': null });
    expect(told[0]['a.part.js']?.mtimeMs).toBe(files.stat('/projects/demo/a.part.js')?.mtimeMs);
    expect(events.sort()).toEqual(['file-added new.js', 'file-changed a.part.js', 'file-removed parts/c.js']);
  });

  it('tells a folder that moved as the files in it', () => {
    files.move('/projects/demo/parts', '/projects/demo/pieces');
    project.settle();
    expect(events.sort()).toEqual(['file-added pieces/b.part.js', 'file-added pieces/c.js', 'file-removed parts/b.part.js', 'file-removed parts/c.js']);
  });

  it('keeps the editor\'s own state, and does not list it', () => {
    files.makeDirectory('/projects/demo/.fluidcad');
    files.write('/projects/demo/.fluidcad/editor-state.json', '{}');
    project.settle();
    expect(Object.keys(told[0])).toEqual(['.fluidcad/editor-state.json']);
    expect(events).toEqual([]);
  });
});
