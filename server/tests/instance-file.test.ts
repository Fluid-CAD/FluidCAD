import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';
import {
  writeInstanceFile,
  deleteInstanceFile,
  readInstanceFile,
  instanceFilePath,
  INSTANCE_DIR_NAME,
  INSTANCE_FILE_NAME,
  type InstanceFile,
} from '../src/instance-file.ts';

function makeEntry(projectPath: string, overrides: Partial<InstanceFile> = {}): InstanceFile {
  return {
    schemaVersion: 1,
    port: 3847,
    pid: process.pid,
    projectPath,
    version: '0.0.33',
    startedAt: '2026-05-20T12:00:00.000Z',
    ...overrides,
  };
}

let project: string;

beforeEach(() => {
  project = fs.mkdtempSync(path.join(os.tmpdir(), 'fluidcad-instance-test-'));
});

afterEach(() => {
  fs.rmSync(project, { recursive: true, force: true });
});

describe('writeInstanceFile', () => {
  it('creates the .fluidcad directory and writes the file', () => {
    const entry = makeEntry(project);
    writeInstanceFile(entry);

    const dirPath = path.join(project, INSTANCE_DIR_NAME);
    expect(fs.existsSync(dirPath)).toBe(true);
    expect(fs.existsSync(path.join(dirPath, INSTANCE_FILE_NAME))).toBe(true);
  });

  it('round-trips the entry through readInstanceFile', () => {
    const entry = makeEntry(project, { port: 4000, pid: 99999 });
    writeInstanceFile(entry);
    const read = readInstanceFile(project);
    expect(read).toEqual(entry);
  });

  it('overwrites an existing file atomically', () => {
    writeInstanceFile(makeEntry(project, { port: 4000 }));
    writeInstanceFile(makeEntry(project, { port: 5000 }));
    expect(readInstanceFile(project)?.port).toBe(5000);

    // No tmp file should be left behind.
    const leftovers = fs
      .readdirSync(path.join(project, INSTANCE_DIR_NAME))
      .filter((name) => name.endsWith('.tmp'));
    expect(leftovers).toEqual([]);
  });
});

describe('readInstanceFile', () => {
  it('returns null when the file is missing', () => {
    expect(readInstanceFile(project)).toBeNull();
  });

  it('returns null when the file is malformed', () => {
    const dir = path.join(project, INSTANCE_DIR_NAME);
    fs.mkdirSync(dir);
    fs.writeFileSync(instanceFilePath(project), '{not json');
    expect(readInstanceFile(project)).toBeNull();
  });

  it('returns null when the schema version is wrong', () => {
    const dir = path.join(project, INSTANCE_DIR_NAME);
    fs.mkdirSync(dir);
    fs.writeFileSync(
      instanceFilePath(project),
      JSON.stringify({ schemaVersion: 99, port: 1, pid: 1, projectPath: '/', version: 'x', startedAt: 'x' }),
    );
    expect(readInstanceFile(project)).toBeNull();
  });
});

describe('the name the project had through 0.1.0', () => {
  it('writes the project under workspacePath too, which readers of 0.1.0 and earlier require', () => {
    writeInstanceFile(makeEntry(project));
    const stored = JSON.parse(fs.readFileSync(instanceFilePath(project), 'utf8'));
    expect(stored.projectPath).toBe(project);
    expect(stored.workspacePath).toBe(project);
    expect(readInstanceFile(project)).toEqual(makeEntry(project));
  });

  it('reads a file a server of 0.1.0 wrote, with workspacePath alone', () => {
    fs.mkdirSync(path.join(project, INSTANCE_DIR_NAME));
    const { projectPath: _projectPath, ...old } = makeEntry(project, { unit: 'in' });
    fs.writeFileSync(instanceFilePath(project), JSON.stringify({ ...old, workspacePath: project }));
    expect(readInstanceFile(project)).toEqual(makeEntry(project, { unit: 'in' }));
  });

  it('refuses a file that names its project under neither name', () => {
    fs.mkdirSync(path.join(project, INSTANCE_DIR_NAME));
    const { projectPath: _projectPath, ...old } = makeEntry(project);
    fs.writeFileSync(instanceFilePath(project), JSON.stringify(old));
    expect(readInstanceFile(project)).toBeNull();
  });
});

describe('deleteInstanceFile', () => {
  it('removes the file when pid matches', () => {
    const entry = makeEntry(project, { pid: 12345 });
    writeInstanceFile(entry);
    deleteInstanceFile(project, 12345);
    expect(readInstanceFile(project)).toBeNull();
  });

  it('leaves the file alone when pid does not match', () => {
    const entry = makeEntry(project, { pid: 12345 });
    writeInstanceFile(entry);
    deleteInstanceFile(project, 99999);
    expect(readInstanceFile(project)).toEqual(entry);
  });

  it('does not throw when the file is already gone', () => {
    expect(() => deleteInstanceFile(project, 1)).not.toThrow();
  });
});
