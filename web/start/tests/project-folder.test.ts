import { beforeEach, describe, expect, it } from 'vitest';
import type { ProjectContents } from '../../../server/src/project-store/project-archive.ts';
import { FakeDisk } from '../../../server/tests/fixtures/fake-directory.ts';
import { FolderNotEmptyError, ProjectFolder } from '../project-folder.ts';

const bytes = (text: string) => new TextEncoder().encode(text);
const contents = (): ProjectContents => ({
  files: new Map([['fluidcad.json', bytes('{}')], ['a.part.js', bytes('a')], ['parts/b.part.js', bytes('b')]]),
  directories: new Set(['parts', 'empty']),
});
const FILLED = { 'fluidcad.json': '{}', 'a.part.js': 'a', 'parts/b.part.js': 'b', empty: null };

describe('a folder the user picked', () => {
  let disk: FakeDisk;
  let folder: ProjectFolder;

  beforeEach(() => {
    disk = new FakeDisk();
    folder = new ProjectFolder(disk.handle());
  });

  it('is a project, empty or neither, by what a launcher goes by', async () => {
    expect(await folder.kind()).toBe('empty');
    disk.outside.write('.DS_Store', 'x');
    expect(await folder.kind()).toBe('empty');
    disk.outside.write('notes.txt', 'x');
    expect(await folder.kind()).toBe('not-empty');
    disk.outside.write('a.part.js', '');
    expect(await folder.kind()).toBe('project');
    expect((await folder.files()).sort()).toEqual(['.DS_Store', 'a.part.js', 'notes.txt']);
  });

  it('is filled with a project, and told how far it is', async () => {
    const progress: string[] = [];
    await folder.fill(contents(), { onWritten: (written, total) => progress.push(`${written}/${total}`) });
    expect(disk.outside.tree()).toEqual(FILLED);
    expect(progress).toEqual(['1/3', '2/3', '3/3']);
  });

  it.each([
    ['another file', 'notes.txt', 'mine'],
    ['a file of the same name', 'a.part.js', 'mine'],
    ['a file deep inside', 'parts/c.part.js', 'mine'],
    ['a repository', '.git/HEAD', 'ref'],
  ])('is refused, and left as it is, with %s in it', async (_what, path, text) => {
    disk.outside.write(path, text);
    await expect(folder.fill(contents())).rejects.toThrow(FolderNotEmptyError);
    expect(disk.outside.tree()).toEqual({ [path]: text });
  });

  it('is completed after a tab that ended half way', async () => {
    disk.outside.write('a.part.js', 'a');
    disk.outside.write('parts/b.part.js', '');
    await folder.fill(contents());
    expect(disk.outside.tree()).toEqual(FILLED);
  });

  it('is as it was when it is cancelled or the disk is full, whatever was begun', async () => {
    disk.outside.write('.DS_Store', 'x');
    const cancel = new AbortController();
    const filling = folder.fill(contents(), { signal: cancel.signal, onWritten: () => cancel.abort() });
    await expect(filling).rejects.toMatchObject({ name: 'AbortError' });
    expect(disk.outside.tree()).toEqual({ '.DS_Store': 'x' });

    disk.quota = 2;
    await expect(folder.fill(contents())).rejects.toMatchObject({ name: 'QuotaExceededError' });
    expect(disk.outside.tree()).toEqual({ '.DS_Store': 'x' });
  });

  it('keeps a file that another program changed while it was filled', async () => {
    const cancel = new AbortController();
    const filling = folder.fill(contents(), {
      signal: cancel.signal,
      onWritten: () => {
        disk.outside.write('a.part.js', 'theirs');
        cancel.abort();
      },
    });
    await expect(filling).rejects.toMatchObject({ name: 'AbortError' });
    expect(disk.outside.tree()['a.part.js']).toBe('theirs');
  });
});
