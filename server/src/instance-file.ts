// Per-project instance discovery file at <project>/.fluidcad/instance.json.
//
// Written when the HTTP server is listening, deleted on graceful shutdown. A
// standalone MCP process reads this file to learn the project's random port
// without scanning. The on-disk format is intentionally small and stable:
// through 0.1.0 it named the project `workspacePath`, and readers of that age
// (an MCP server, an editor extension) require it, so the file holds the
// project under both names and is read under either.

import fs from 'fs';
import path from 'path';
import { INSTANCE_DIR_NAME } from './instance-dir.ts';
import type { LengthUnit } from './project-config.ts';

export { INSTANCE_DIR_NAME };
export const INSTANCE_FILE_NAME = 'instance.json';

export type InstanceFile = {
  /** Schema version; bump when changing the shape. */
  schemaVersion: 1;
  /** Port the HTTP+WS server is listening on. */
  port: number;
  /** PID of the server process — used by MCP for liveness probes. */
  pid: number;
  /** Absolute path to the project this instance serves. */
  projectPath: string;
  /** FluidCAD package version. */
  version: string;
  /** ISO 8601 timestamp captured when the server began listening. */
  startedAt: string;
  /**
   * The project's configured unit (`fluidcad.json`), null when unset (mm).
   * Additive on schema 1 — absent in files older servers wrote, and readers
   * (`bin/lib/server-client.js`, MCP) validate only the fields above.
   */
  unit?: LengthUnit | null;
};

function instanceDir(projectPath: string): string {
  return path.join(projectPath, INSTANCE_DIR_NAME);
}

export function instanceFilePath(projectPath: string): string {
  return path.join(instanceDir(projectPath), INSTANCE_FILE_NAME);
}

/**
 * Atomically write the instance file. Uses a PID-suffixed tmp file plus
 * `renameSync` so a concurrent reader never observes a half-written file.
 */
export function writeInstanceFile(entry: InstanceFile): void {
  const dir = instanceDir(entry.projectPath);
  fs.mkdirSync(dir, { recursive: true });

  const destination = path.join(dir, INSTANCE_FILE_NAME);
  const tmp = path.join(dir, `${INSTANCE_FILE_NAME}.${entry.pid}.tmp`);

  const payload = JSON.stringify({ ...entry, workspacePath: entry.projectPath }, null, 2) + '\n';
  fs.writeFileSync(tmp, payload, { encoding: 'utf8', mode: 0o644 });
  fs.renameSync(tmp, destination);
}

/**
 * Best-effort delete; never throws. Called from SIGINT/SIGTERM and `exit`
 * handlers, where we cannot afford to interrupt shutdown over an I/O error.
 *
 * `expectedPid` guards against deleting another process's file on race —
 * e.g., a second window started for the same project after a crash.
 */
export function deleteInstanceFile(projectPath: string, expectedPid: number): void {
  const file = instanceFilePath(projectPath);
  try {
    const existing = readInstanceFile(projectPath);
    if (existing && existing.pid !== expectedPid) {
      return;
    }
    fs.unlinkSync(file);
  } catch {
    // File missing, permissions, partial write — nothing useful to do during shutdown.
  }
}

export function readInstanceFile(projectPath: string): InstanceFile | null {
  try {
    const raw = fs.readFileSync(instanceFilePath(projectPath), 'utf8');
    return parseInstanceFile(JSON.parse(raw));
  } catch {
    return null;
  }
}

/** The file's entry, its project read from `projectPath`, else from the `workspacePath` a server of 0.1.0 or earlier writes alone. */
function parseInstanceFile(value: unknown): InstanceFile | null {
  if (typeof value !== 'object' || value === null) {
    return null;
  }
  const { workspacePath, ...v } = value as Record<string, unknown>;
  const projectPath = typeof v.projectPath === 'string' ? v.projectPath : workspacePath;
  if (
    v.schemaVersion !== 1 ||
    typeof v.port !== 'number' ||
    typeof v.pid !== 'number' ||
    typeof projectPath !== 'string' ||
    typeof v.version !== 'string' ||
    typeof v.startedAt !== 'string'
  ) {
    return null;
  }
  return { ...v, projectPath } as InstanceFile;
}
