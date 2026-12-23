import { spawnSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { DIST, HERE } from './paths.mjs';

/**
 * Runs parts of this prototype inside the image the harness uses for WebKit.
 * The harness connects from outside and gets ephemeral contexts only; in there
 * WebKit starts with a profile on disk. The repository is mounted read-only.
 */
export function runInContainer(parts) {
  const repository = HERE.replace(/\/prototypes\/browser\/storage$/, '');
  mkdirSync(DIST, { recursive: true });
  const { status } = spawnSync('podman', [
    'run', '--rm', '--init', '--pull=never', '--ipc=host', '--security-opt=label=disable', `--name=fluidcad-storage-${process.pid}`,
    '-v', `${repository}:${repository}:ro`, '-v', `${DIST}:${DIST}`, '-w', HERE,
    '-e', 'WEBKIT_IN_CONTAINER=1', '-e', 'ENGINES=webkit',
    'mcr.microsoft.com/playwright:v1.58.0-noble', 'node', 'run.mjs', ...parts,
  ], { stdio: 'inherit' });
  return status ?? 1;
}
