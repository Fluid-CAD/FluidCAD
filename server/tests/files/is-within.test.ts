import { afterAll, describe, expect, it, vi } from 'vitest';
import path from 'path';

/** `isWithin` as it runs where `path` is the one of `system`. */
async function isWithinOn(system: 'posix' | 'win32'): Promise<(root: string, file: string) => boolean> {
  vi.resetModules();
  vi.doMock('path', () => ({ ...path[system], default: path[system] }));
  return (await import('../../src/files/is-within.ts')).isWithin;
}

afterAll(() => {
  vi.doUnmock('path');
  vi.resetModules();
});

describe('a path inside a directory', async () => {
  const isWithin = await isWithinOn('posix');

  it('is one under it, at any depth', () => {
    expect(isWithin('/home/project', '/home/project/plate.part.js')).toBe(true);
    expect(isWithin('/home/project', '/home/project/parts/deep/plate.part.js')).toBe(true);
    expect(isWithin('/home/project', '/home/project/..hidden')).toBe(true);
  });

  it('is not the directory itself, however it is spelled', () => {
    expect(isWithin('/home/project', '/home/project')).toBe(false);
    expect(isWithin('/home/project', '/home/project/')).toBe(false);
    expect(isWithin('/home/project/', '/home/project')).toBe(false);
    expect(isWithin('/', '/')).toBe(false);
  });

  it('is not its parent, nor a sibling whose name starts the same', () => {
    expect(isWithin('/home/project', '/home')).toBe(false);
    expect(isWithin('/home/project', '/home/project-old/plate.part.js')).toBe(false);
    expect(isWithin('/home/project', '/home/project.js')).toBe(false);
    expect(isWithin('/home/project/', '/home/project-old/plate.part.js')).toBe(false);
  });

  it('is told alike when the directory ends in a separator, as the root of a file system does', () => {
    expect(isWithin('/home/project/', '/home/project/plate.part.js')).toBe(true);
    expect(isWithin('/', '/plate.part.js')).toBe(true);
  });

  it('is not one that climbs out again', () => {
    expect(isWithin('/home/project', '/home/project/../other/plate.part.js')).toBe(false);
    expect(isWithin('/home/project', '/home/project/parts/../../project-old')).toBe(false);
    expect(isWithin('/home/project', '/home/project/parts/../plate.part.js')).toBe(true);
  });

  it('is not one that only a backslash, a letter like any other here, seems to put there', () => {
    expect(isWithin('/home/project', '/home/project\\plate.part.js')).toBe(false);
  });

  it('is compared letter for letter', () => {
    expect(isWithin('/home/project', '/home/Project/plate.part.js')).toBe(false);
  });
});

describe('a path inside a directory on Windows', async () => {
  const isWithin = await isWithinOn('win32');

  it('is told with either separator', () => {
    expect(isWithin('C:\\project', 'C:\\project\\parts\\plate.part.js')).toBe(true);
    expect(isWithin('C:/project', 'C:\\project\\plate.part.js')).toBe(true);
    expect(isWithin('C:\\project', 'C:/project/plate.part.js')).toBe(true);
    expect(isWithin('C:\\project', 'C:/project/../other/plate.part.js')).toBe(false);
  });

  it('is not the directory, nor a sibling whose name starts the same', () => {
    expect(isWithin('C:\\project', 'C:\\project')).toBe(false);
    expect(isWithin('C:\\project', 'C:\\project\\')).toBe(false);
    expect(isWithin('C:\\project', 'C:\\project-old\\plate.part.js')).toBe(false);
  });

  it('is on the same drive, whose root holds all of it', () => {
    expect(isWithin('C:\\project', 'D:\\project\\plate.part.js')).toBe(false);
    expect(isWithin('C:\\', 'C:\\plate.part.js')).toBe(true);
    expect(isWithin('C:\\', 'D:\\plate.part.js')).toBe(false);
    expect(isWithin('C:\\', 'C:\\')).toBe(false);
  });

  it('is on the same share', () => {
    expect(isWithin('\\\\server\\share', '\\\\server\\share\\plate.part.js')).toBe(true);
    expect(isWithin('\\\\server\\share\\project', '\\\\server\\share\\project\\plate.part.js')).toBe(true);
    expect(isWithin('\\\\server\\share', '\\\\server\\share-old\\plate.part.js')).toBe(false);
  });
});
