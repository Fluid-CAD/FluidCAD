// Read-only access to the FluidCAD instance registry.
//
// The MCP process never writes the registry — that's owned by the server.
// We re-implement just the read path here so the MCP package doesn't depend
// on the entire server package surface.

import fs from 'fs';
import os from 'os';
import path from 'path';
import type { RegistryEntry } from './types.ts';

const REGISTRY_DIR_NAME = '.fluidcad';
const REGISTRY_FILE_NAME = 'instances.json';

export function registryFilePath(): string {
  return path.join(os.homedir(), REGISTRY_DIR_NAME, REGISTRY_FILE_NAME);
}

/**
 * Read the on-disk registry and return entries whose PID is still alive.
 *
 * Unlike the server-side `readInstances()`, this never writes back the pruned
 * set — a read-only MCP process should not modify shared global state.
 */
export function listLiveInstances(): RegistryEntry[] {
  const file = readRegistryFile();
  return file.instances.filter((entry) => isPidAlive(entry.pid));
}

export function findByProject(projectPath: string): RegistryEntry | null {
  for (const entry of listLiveInstances()) {
    if (entry.projectPath === projectPath) {
      return entry;
    }
  }
  return null;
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

type RegistryFile = { schemaVersion: 1; instances: RegistryEntry[] };

const EMPTY: RegistryFile = { schemaVersion: 1, instances: [] };

function readRegistryFile(): RegistryFile {
  try {
    const raw = fs.readFileSync(registryFilePath(), 'utf8');
    return parseRegistryFile(JSON.parse(raw)) ?? EMPTY;
  } catch {
    return EMPTY;
  }
}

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
 * An entry, its project read from `projectPath`, else from the
 * `workspacePath` an engine of 0.1.0 or earlier writes alone: engines of
 * every version share the registry (`server/src/global-registry.ts`).
 */
function parseRegistryEntry(value: unknown): RegistryEntry | null {
  if (typeof value !== 'object' || value === null) {
    return null;
  }
  const v = value as Record<string, unknown>;
  const projectPath = typeof v.projectPath === 'string' ? v.projectPath : v.workspacePath;
  if (
    typeof projectPath !== 'string' ||
    typeof v.port !== 'number' ||
    typeof v.pid !== 'number' ||
    typeof v.version !== 'string' ||
    typeof v.startedAt !== 'string'
  ) {
    return null;
  }
  return { projectPath, port: v.port, pid: v.pid, version: v.version, startedAt: v.startedAt };
}
