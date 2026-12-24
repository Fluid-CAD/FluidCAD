import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { installPlatform } from '../../lib/dist/platform/index.js';
import { MemoryFiles, type FileChange } from '../../lib/dist/platform/memory-files.js';
import { nodePlatform } from '../../lib/dist/platform/node.js';
import { EngineProject } from '../worker/engine-project.ts';

const ROOT = '/projects/demo';
const brief = (change: FileChange) => `${change.kind} ${(change.kind === 'move' ? `${change.from} ${change.to}` : change.path).replaceAll(`${ROOT}/`, '')}`;

describe('the engine\'s copy of a project', () => {
  let files: MemoryFiles;
  let project: EngineProject;
  let told: { changes: FileChange[]; heard: number }[];
  let events: string[];
  let asked: { id: number; path: string }[];

  beforeEach(() => {
    files = new MemoryFiles();
    installPlatform({ ...nodePlatform, files });
    told = [];
    events = [];
    asked = [];
    project = new EngineProject({
      root: ROOT,
      files: { 'a.part.js': { content: 'a', mtimeMs: 1000 }, 'parts/b.part.js': { content: 'b' }, 'parts/c.js': { content: 'c' } },
      directories: ['parts', 'empty'],
    }, files, (message) => (message.type === 'changes' ? told.push({ changes: message.changes, heard: message.heard }) : asked.push(message)));
    project.onFileEvent(({ type, path }) => events.push(`${type} ${path}`));
  });

  afterEach(() => installPlatform(nodePlatform));

  it('has the files as they came, their times and the empty folders too', () => {
    expect(files.readText(`${ROOT}/parts/b.part.js`)).toBe('b');
    expect(files.stat(`${ROOT}/a.part.js`)?.mtimeMs).toBe(1000);
    expect(files.stat(`${ROOT}/empty`)?.kind).toBe('directory');
    expect(told).toEqual([]);
  });

  it('tells the page of a change as it is made, and the engine once the call is over', () => {
    files.write(`${ROOT}/a.part.js`, 'first');
    expect(told.flatMap(({ changes }) => changes).map(brief)).toEqual(['write a.part.js']);
    files.write(`${ROOT}/a.part.js`, 'second');
    files.write(`${ROOT}/new.js`, 'n');
    files.removeFile(`${ROOT}/parts/c.js`);
    expect(events).toEqual([]);
    project.settle();
    project.settle();
    expect(told.flatMap(({ changes }) => changes).map(brief)).toEqual(['write a.part.js', 'write a.part.js', 'write new.js', 'remove parts/c.js']);
    expect(events.sort()).toEqual(['file-added new.js', 'file-changed a.part.js', 'file-removed parts/c.js']);
  });

  it('tells a folder that moved as the files in it, to the engine', () => {
    files.move(`${ROOT}/parts`, `${ROOT}/pieces`);
    project.settle();
    expect(told.flatMap(({ changes }) => changes).map(brief)).toEqual(['move parts pieces']);
    expect(events.sort()).toEqual(['file-added pieces/b.part.js', 'file-added pieces/c.js', 'file-removed parts/b.part.js', 'file-removed parts/c.js']);
  });

  it('keeps what is outside the project, and the editor\'s own state, to where it belongs', () => {
    files.makeDirectory('/scratch');
    files.write('/scratch/x', 'x');
    files.makeDirectory(`${ROOT}/.fluidcad`);
    files.write(`${ROOT}/.fluidcad/editor-state.json`, '{}');
    project.settle();
    expect(told.flatMap(({ changes }) => changes).map(brief)).toEqual(['make-directory .fluidcad', 'write .fluidcad/editor-state.json']);
    expect(events).toEqual([]);
  });

  it('takes over what another program changed, without telling it back', () => {
    project.adopt({ type: 'adopted', heard: 0, adopted: { path: 'a.part.js', now: { content: 'theirs', mtimeMs: 5000 } } });
    project.adopt({ type: 'adopted', heard: 0, adopted: { path: 'parts/c.js', now: null } });
    project.adopt({ type: 'adopted', heard: 0, adopted: { path: 'more', now: 'directory' } });
    files.write(`${ROOT}/mine.js`, 'm');
    project.settle();
    expect(files.readText(`${ROOT}/a.part.js`)).toBe('theirs');
    expect(files.exists(`${ROOT}/parts/c.js`)).toBe(false);
    expect(files.exists(`${ROOT}/more`)).toBe(true);
    expect(events).toEqual(['file-added mine.js']);
    expect(told.map(({ heard }) => heard)).toEqual([3]);
  });

  it('keeps its own change that crossed another program\'s, until the page has heard of it', () => {
    files.write(`${ROOT}/a.part.js`, 'mine');
    project.adopt({ type: 'adopted', heard: 0, adopted: { path: 'a.part.js', now: { content: 'theirs' } } });
    expect(files.readText(`${ROOT}/a.part.js`)).toBe('mine');
    project.adopt({ type: 'adopted', heard: 1, adopted: { path: 'a.part.js', now: { content: 'theirs, chosen' } } });
    expect(files.readText(`${ROOT}/a.part.js`)).toBe('theirs, chosen');
  });

  it('hears whether a file is stored from the page, each question its own answer', async () => {
    const answers = ['a.part.js', 'parts/c.js'].map((path) => project.whyNotStored(path));
    expect(asked.map(({ path }) => path)).toEqual(['a.part.js', 'parts/c.js']);
    project.noteStored({ type: 'stored', id: asked[1].id, why: 'it is read-only.' });
    project.noteStored({ type: 'stored', id: asked[0].id, why: null });
    expect(await Promise.all(answers)).toEqual([null, 'it is read-only.']);
  });

  it('tells a whole folder again when asked', () => {
    project.tellAll('parts');
    expect(told.flatMap(({ changes }) => changes).map(brief)).toEqual(['make-directory parts', 'write parts/b.part.js', 'write parts/c.js']);
  });
});
