import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';
import {
  addInstance,
  removeInstance,
  readInstances,
  registryFilePath,
  isPidAlive,
  type RegistryEntry,
} from '../src/global-registry.ts';

// Re-route HOME to a tmp dir so tests don't touch the real ~/.fluidcad.
let fakeHome: string;
let homeSpy: ReturnType<typeof vi.spyOn>;

function entry(overrides: Partial<RegistryEntry> = {}): RegistryEntry {
  return {
    projectPath: '/tmp/ws-a',
    port: 3847,
    pid: process.pid,
    version: '0.0.33',
    startedAt: '2026-05-20T12:00:00.000Z',
    ...overrides,
  };
}

beforeEach(() => {
  fakeHome = fs.mkdtempSync(path.join(os.tmpdir(), 'fluidcad-registry-test-'));
  homeSpy = vi.spyOn(os, 'homedir').mockReturnValue(fakeHome);
});

afterEach(() => {
  homeSpy.mockRestore();
  fs.rmSync(fakeHome, { recursive: true, force: true });
});

describe('addInstance', () => {
  it('creates the registry file with the first entry', () => {
    addInstance(entry({ projectPath: '/tmp/ws-a' }));
    const raw = fs.readFileSync(registryFilePath(), 'utf8');
    const parsed = JSON.parse(raw);
    expect(parsed.schemaVersion).toBe(1);
    expect(parsed.instances).toHaveLength(1);
    expect(parsed.instances[0].projectPath).toBe('/tmp/ws-a');
  });

  it('appends a second project without dropping the first', () => {
    addInstance(entry({ projectPath: '/tmp/ws-a' }));
    addInstance(entry({ projectPath: '/tmp/ws-b', port: 3200 }));
    const all = readInstances();
    expect(all.map((e) => e.projectPath).sort()).toEqual(['/tmp/ws-a', '/tmp/ws-b']);
  });

  it('replaces an entry for the same projectPath (re-launch supersedes)', () => {
    addInstance(entry({ projectPath: '/tmp/ws-a', port: 3000, pid: process.pid }));
    addInstance(entry({ projectPath: '/tmp/ws-a', port: 4000, pid: process.pid }));
    const all = readInstances();
    expect(all).toHaveLength(1);
    expect(all[0].port).toBe(4000);
  });
});

describe('removeInstance', () => {
  it('removes an entry that matches projectPath + pid', () => {
    addInstance(entry({ projectPath: '/tmp/ws-a', pid: process.pid }));
    removeInstance('/tmp/ws-a', process.pid);
    expect(readInstances()).toHaveLength(0);
  });

  it('leaves the entry alone when pid does not match', () => {
    addInstance(entry({ projectPath: '/tmp/ws-a', pid: process.pid }));
    removeInstance('/tmp/ws-a', 999999);
    expect(readInstances()).toHaveLength(1);
  });
});

describe('readInstances', () => {
  it('returns an empty array when the file does not exist', () => {
    expect(readInstances()).toEqual([]);
  });

  it('prunes entries with dead PIDs and persists the pruned set', () => {
    addInstance(entry({ projectPath: '/tmp/ws-live', pid: process.pid }));
    // PID 1 is init on Linux — definitely alive but not us. Use a clearly
    // dead PID instead: pick one that has never existed in this session.
    addInstance(entry({ projectPath: '/tmp/ws-dead', pid: 2 ** 22 - 1 }));

    const alive = readInstances();
    expect(alive.map((e) => e.projectPath)).toEqual(['/tmp/ws-live']);

    // The prune was persisted, so a second read sees only the live entry too.
    const raw = JSON.parse(fs.readFileSync(registryFilePath(), 'utf8'));
    expect(raw.instances).toHaveLength(1);
    expect(raw.instances[0].projectPath).toBe('/tmp/ws-live');
  });

  it('ignores malformed registry files', () => {
    fs.mkdirSync(path.dirname(registryFilePath()), { recursive: true });
    fs.writeFileSync(registryFilePath(), '{not json');
    expect(readInstances()).toEqual([]);
  });
});

describe('the name the project had through 0.1.0', () => {
  /** How an engine or MCP server of 0.1.0 checked an entry: without a `workspacePath` the whole file read as broken. */
  const readableByOldEngines = (value: any) =>
    typeof value?.workspacePath === 'string' && typeof value.port === 'number' && typeof value.pid === 'number'
    && typeof value.version === 'string' && typeof value.startedAt === 'string';

  it('writes each entry under both names, so engines of 0.1.0 and earlier still read the file', () => {
    addInstance(entry({ projectPath: '/tmp/ws-a' }));
    const raw = JSON.parse(fs.readFileSync(registryFilePath(), 'utf8'));
    expect(raw.instances).toEqual([{ ...entry({ projectPath: '/tmp/ws-a' }), workspacePath: '/tmp/ws-a' }]);
    expect(raw.instances.every(readableByOldEngines)).toBe(true);
    expect(readInstances()).toEqual([entry({ projectPath: '/tmp/ws-a' })]);
  });

  it('reads the entries an engine of 0.1.0 wrote, and keeps them, under both names, when it writes', () => {
    const { projectPath: _projectPath, ...old } = entry({ projectPath: '/tmp/ws-old', port: 3100 });
    fs.mkdirSync(path.dirname(registryFilePath()), { recursive: true });
    fs.writeFileSync(registryFilePath(), JSON.stringify({ schemaVersion: 1, instances: [{ ...old, workspacePath: '/tmp/ws-old' }] }));
    expect(readInstances()).toEqual([entry({ projectPath: '/tmp/ws-old', port: 3100 })]);

    addInstance(entry({ projectPath: '/tmp/ws-new', port: 3200 }));
    const raw = JSON.parse(fs.readFileSync(registryFilePath(), 'utf8'));
    expect(raw.instances.map((e: any) => [e.projectPath, e.workspacePath])).toEqual([['/tmp/ws-old', '/tmp/ws-old'], ['/tmp/ws-new', '/tmp/ws-new']]);
    expect(raw.instances.every(readableByOldEngines)).toBe(true);
  });

  it('keeps the fields of an entry it does not know', () => {
    fs.mkdirSync(path.dirname(registryFilePath()), { recursive: true });
    fs.writeFileSync(registryFilePath(), JSON.stringify({ schemaVersion: 1, instances: [{ ...entry({ projectPath: '/tmp/ws-a' }), shell: 3 }] }));
    addInstance(entry({ projectPath: '/tmp/ws-b' }));
    const raw = JSON.parse(fs.readFileSync(registryFilePath(), 'utf8'));
    expect(raw.instances[0]).toEqual({ ...entry({ projectPath: '/tmp/ws-a' }), shell: 3, workspacePath: '/tmp/ws-a' });
  });
});

describe('isPidAlive', () => {
  it('returns true for the current process', () => {
    expect(isPidAlive(process.pid)).toBe(true);
  });

  it('returns false for a clearly absent PID', () => {
    // 2^22-1 is an unlikely-to-be-real PID on default Linux configs.
    expect(isPidAlive(2 ** 22 - 1)).toBe(false);
  });
});
