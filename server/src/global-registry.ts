// Global instance registry at ~/.fluidcad/instances.json — lets a single MCP
// process enumerate every running FluidCAD project on this machine.
//
// Read-modify-write is not crash-safe across multiple writers (we have no
// file lock), but the worst case is a dropped registry entry that the next
// successful write or stale-prune restores. Atomicity for the file itself is
// via tmp + rename.
//
// Engines of every version share the file: a launcher runs each project on
// the engine it pins. Through 0.1.0 an entry named its project
// `workspacePath`, and those engines (and their MCP servers) read an entry
// without one as a broken file, which their next write would empty. So an
// entry is written under both names, and read under either.

import fs from 'fs';
import os from 'os';
import path from 'path';

export const REGISTRY_DIR_NAME = '.fluidcad';
export const REGISTRY_FILE_NAME = 'instances.json';

export type RegistryEntry = {
  projectPath: string;
  port: number;
  pid: number;
  version: string;
  startedAt: string;
};

type RegistryFile = {
  schemaVersion: 1;
  instances: RegistryEntry[];
};

/** An entry as the file holds it: {@link RegistryEntry}, and its project under the name engines through 0.1.0 read. */
type StoredEntry = RegistryEntry & { workspacePath: string };

const EMPTY: RegistryFile = { schemaVersion: 1, instances: [] };

function registryDir(): string {
  return path.join(os.homedir(), REGISTRY_DIR_NAME);
}

export function registryFilePath(): string {
  return path.join(registryDir(), REGISTRY_FILE_NAME);
}

function readRaw(): RegistryFile {
  try {
    const raw = fs.readFileSync(registryFilePath(), 'utf8');
    return parseRegistryFile(JSON.parse(raw)) ?? EMPTY;
  } catch {
    return EMPTY;
  }
}

function writeRaw(file: RegistryFile): void {
  const dir = registryDir();
  fs.mkdirSync(dir, { recursive: true });

  const destination = registryFilePath();
  const tmp = path.join(dir, `${REGISTRY_FILE_NAME}.${process.pid}.tmp`);

  const stored: { schemaVersion: 1; instances: StoredEntry[] } = {
    schemaVersion: 1,
    instances: file.instances.map((entry) => ({ ...entry, workspacePath: entry.projectPath })),
  };
  const payload = JSON.stringify(stored, null, 2) + '\n';
  fs.writeFileSync(tmp, payload, { encoding: 'utf8', mode: 0o644 });
  fs.renameSync(tmp, destination);
}

/**
 * Add or replace an entry keyed by `projectPath`. A new entry for an
 * existing project (second window) supersedes the prior one.
 */
export function addInstance(entry: RegistryEntry): void {
  const file = readRaw();
  const filtered = file.instances.filter((e) => e.projectPath !== entry.projectPath);
  filtered.push(entry);
  writeRaw({ schemaVersion: 1, instances: filtered });
}

/**
 * Remove the entry that matches both projectPath and pid. Matching on pid
 * prevents a clean shutdown from clobbering a freshly-restarted instance.
 */
export function removeInstance(projectPath: string, pid: number): void {
  const file = readRaw();
  const filtered = file.instances.filter(
    (e) => !(e.projectPath === projectPath && e.pid === pid),
  );
  if (filtered.length === file.instances.length) {
    return;
  }
  writeRaw({ schemaVersion: 1, instances: filtered });
}

/**
 * Read the registry, prune entries whose PIDs are no longer alive, and
 * persist the pruned result. Returns the live entries.
 *
 * Liveness is `process.kill(pid, 0)` — sending signal 0 doesn't deliver
 * anything but throws ESRCH if the process is gone. EPERM (running but owned
 * by another user) counts as alive.
 */
export function readInstances(): RegistryEntry[] {
  const file = readRaw();
  const alive: RegistryEntry[] = [];
  const dead: RegistryEntry[] = [];

  for (const entry of file.instances) {
    if (isPidAlive(entry.pid)) {
      alive.push(entry);
    } else {
      dead.push(entry);
    }
  }

  if (dead.length > 0) {
    try {
      writeRaw({ schemaVersion: 1, instances: alive });
    } catch {
      // Pruning is best-effort; readers still get the live set.
    }
  }

  return alive;
}

export function isPidAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err: any) {
    if (err && err.code === 'EPERM') {
      return true;
    }
    return false;
  }
}

/** The file's entries, each with its project under `projectPath`; null when the file is not a registry. */
function parseRegistryFile(value: unknown): RegistryFile | null {
  if (typeof value !== 'object' || value === null) {
    return null;
  }
  const v = value as Record<string, unknown>;
  if (v.schemaVersion !== 1 || !Array.isArray(v.instances)) {
    return null;
  }
  const instances: RegistryEntry[] = [];
  for (const item of v.instances) {
    const entry = parseRegistryEntry(item);
    if (!entry) {
      return null;
    }
    instances.push(entry);
  }
  return { schemaVersion: 1, instances };
}

/**
 * An entry of the file, its project read from `projectPath`, else from the
 * `workspacePath` an engine of 0.1.0 or earlier writes alone; null when it is
 * not an entry.
 */
export function parseRegistryEntry(value: unknown): RegistryEntry | null {
  if (typeof value !== 'object' || value === null) {
    return null;
  }
  const { workspacePath, ...v } = value as Record<string, unknown>;
  const projectPath = typeof v.projectPath === 'string' ? v.projectPath : workspacePath;
  if (
    typeof projectPath !== 'string' ||
    typeof v.port !== 'number' ||
    typeof v.pid !== 'number' ||
    typeof v.version !== 'string' ||
    typeof v.startedAt !== 'string'
  ) {
    return null;
  }
  // Fields this engine does not know are kept: a newer engine's, written back as they were.
  return { ...v, projectPath, port: v.port, pid: v.pid, version: v.version, startedAt: v.startedAt };
}
