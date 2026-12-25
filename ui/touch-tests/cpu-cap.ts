import { execFileSync } from 'node:child_process';
import os from 'node:os';

/** The cores a run may use unless `TOUCH_TEST_CPUS` says otherwise. */
const DEFAULT_CPUS = 4;
/** As low a priority as a desktop still schedules promptly: a developer's own work goes first. */
const NICENESS = 15;

/**
 * How many cores the run is allowed: `TOUCH_TEST_CPUS`, 4 when it is not
 * set. A number at or above the machine's count leaves the run unpinned.
 */
export function cpuBudget(): number {
  const asked = Number(process.env.TOUCH_TEST_CPUS);
  return Number.isInteger(asked) && asked >= 1 ? asked : DEFAULT_CPUS;
}

/** The core numbers of a list as `taskset` prints it: `0-3,8,10-11`. */
function coresOf(list: string): number[] {
  return list.split(',').flatMap((part) => {
    const [first, last = first] = part.split('-').map(Number);
    return Array.from({ length: last - first + 1 }, (_, index) => first + index);
  });
}

/**
 * Confines this process to a few cores at a low priority, and with it
 * everything it starts afterwards: the server, the test workers and the
 * browser all inherit both. Chromium draws WebGL in software here, on every
 * core it can see, so an uncapped run takes seven or eight cores of a
 * developer's machine for as long as it lasts.
 *
 * The cores are the first of those the process already had, so a run that
 * was started confined stays inside its confinement. Pinning is Linux's
 * `taskset`; where there is none the run is only made low priority.
 *
 * @returns What was done, for the run's first line.
 */
export function capCpu(): string {
  const cpus = cpuBudget();
  try {
    // Lower only: a run that was started nicer than this stays as nice as it was.
    if (os.getPriority() < NICENESS) {
      os.setPriority(NICENESS);
    }
  } catch {
    // A priority that cannot be set is not a reason to not run.
  }
  if (process.platform !== 'linux') {
    return `low priority; not pinned to ${cpus} cores (no taskset on ${process.platform})`;
  }
  try {
    const pid = String(process.pid);
    const allowed = coresOf(execFileSync('taskset', ['-c', '-p', pid], { encoding: 'utf8' }).trim().split(': ')[1]);
    if (allowed.length <= cpus) {
      return `low priority; already on ${allowed.length} cores`;
    }
    const cores = allowed.slice(0, cpus).join(',');
    // Every thread this process has now; the ones and the children to come inherit.
    execFileSync('taskset', ['-a', '-c', '-p', cores, pid], { stdio: 'ignore' });
    return `low priority; pinned to cores ${cores} (TOUCH_TEST_CPUS=${cpus})`;
  } catch {
    return `low priority; not pinned to ${cpus} cores (taskset did not run)`;
  }
}
