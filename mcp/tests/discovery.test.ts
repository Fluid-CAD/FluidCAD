import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { listLiveInstances, findByProject, registryFilePath } from '../src/discovery.ts';
import type { RegistryEntry } from '../src/types.ts';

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

function writeRegistry(entries: RegistryEntry[]): void {
  const dir = path.dirname(registryFilePath());
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(registryFilePath(), JSON.stringify({ schemaVersion: 1, instances: entries }));
}

beforeEach(() => {
  fakeHome = fs.mkdtempSync(path.join(os.tmpdir(), 'fluidcad-mcp-discovery-test-'));
  homeSpy = vi.spyOn(os, 'homedir').mockReturnValue(fakeHome);
});

afterEach(() => {
  homeSpy.mockRestore();
  fs.rmSync(fakeHome, { recursive: true, force: true });
});

describe('listLiveInstances', () => {
  it('returns an empty array when the registry is missing', () => {
    expect(listLiveInstances()).toEqual([]);
  });

  it('returns only entries whose PID is alive', () => {
    writeRegistry([
      entry({ projectPath: '/tmp/ws-live', pid: process.pid }),
      entry({ projectPath: '/tmp/ws-dead', pid: 2 ** 22 - 1 }),
    ]);
    const result = listLiveInstances();
    expect(result.map((e) => e.projectPath)).toEqual(['/tmp/ws-live']);
  });

  it('does NOT write back the pruned list (MCP is read-only)', () => {
    writeRegistry([
      entry({ projectPath: '/tmp/ws-dead', pid: 2 ** 22 - 1 }),
    ]);
    listLiveInstances();
    const raw = JSON.parse(fs.readFileSync(registryFilePath(), 'utf8'));
    expect(raw.instances).toHaveLength(1);
  });

  it('returns an empty array when the registry is malformed', () => {
    const dir = path.dirname(registryFilePath());
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(registryFilePath(), '{not json');
    expect(listLiveInstances()).toEqual([]);
  });
});

describe('entries an engine of 0.1.0 or earlier wrote', () => {
  it('reads the project from the workspacePath such an engine writes alone', () => {
    const { projectPath: _projectPath, ...old } = entry({ projectPath: '/tmp/ws-old', pid: process.pid });
    const dir = path.dirname(registryFilePath());
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(registryFilePath(), JSON.stringify({
      schemaVersion: 1,
      instances: [{ ...old, workspacePath: '/tmp/ws-old' }, { ...entry({ projectPath: '/tmp/ws-new' }), workspacePath: '/tmp/ws-new' }],
    }));
    expect(listLiveInstances()).toEqual([entry({ projectPath: '/tmp/ws-old' }), entry({ projectPath: '/tmp/ws-new' })]);
    expect(findByProject('/tmp/ws-old')?.port).toBe(3847);
  });
});

describe('findByProject', () => {
  it('returns the entry that matches the project path', () => {
    writeRegistry([
      entry({ projectPath: '/tmp/ws-a', pid: process.pid }),
      entry({ projectPath: '/tmp/ws-b', port: 4000, pid: process.pid }),
    ]);
    const found = findByProject('/tmp/ws-b');
    expect(found).not.toBeNull();
    expect(found!.port).toBe(4000);
  });

  it('returns null when no entry matches', () => {
    writeRegistry([entry({ projectPath: '/tmp/ws-a', pid: process.pid })]);
    expect(findByProject('/tmp/missing')).toBeNull();
  });

  it('skips dead entries even if path matches', () => {
    writeRegistry([entry({ projectPath: '/tmp/ws-a', pid: 2 ** 22 - 1 })]);
    expect(findByProject('/tmp/ws-a')).toBeNull();
  });
});
