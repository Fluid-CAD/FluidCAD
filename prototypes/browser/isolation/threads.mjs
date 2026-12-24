// Counts a browser's worker threads from /proc: evidence that does not depend
// on what the page believes. Each engine names its worker threads.
import { readFileSync, readdirSync } from 'node:fs';

const WORKER_THREAD = { chromium: /^DedicatedWorker/, firefox: /^DOM Worker/, webkit: /^WebCore: Worker/ };

const read = (path) => {
  try {
    return readFileSync(path, 'utf8');
  } catch {
    return '';
  }
};

function parentOf(pid) {
  return Number(/^PPid:\s+(\d+)/m.exec(read(`/proc/${pid}/status`))?.[1] ?? 0);
}

function pids() {
  return readdirSync('/proc').filter((name) => /^\d+$/.test(name)).map(Number);
}

/** Processes under `root`, however deep, but none under the pids in `except`. */
function descendants(root, except) {
  const parents = new Map(pids().map((pid) => [pid, parentOf(pid)]));
  return [...parents.keys()].filter((pid) => {
    for (let at = pid; at > 1; at = parents.get(at)) {
      if (except.has(at)) {
        return false;
      }
      if (at === root) {
        return true;
      }
    }
    return false;
  });
}

/** WebKit runs in a container, so its web processes are not ours: they are told apart by when they appeared. */
export function webProcesses() {
  return pids().filter((pid) => /WebKitWebProces|WPEWebProcess/.test(read(`/proc/${pid}/comm`)));
}

/** The live worker threads of `engine` in `processes`: [{ tid, cpu }], cpu in milliseconds. */
function threadsOf(engine, processes) {
  const threads = [];
  for (const pid of processes) {
    let tids = [];
    try {
      tids = readdirSync(`/proc/${pid}/task`);
    } catch {
      continue;
    }
    for (const tid of tids) {
      const stat = read(`/proc/${pid}/task/${tid}/stat`);
      const name = stat.slice(stat.indexOf('(') + 1, stat.lastIndexOf(')'));
      if (WORKER_THREAD[engine].test(name)) {
        const fields = stat.slice(stat.lastIndexOf(')') + 2).split(' ');
        // Clock ticks are 10 ms.
        threads.push({ tid: Number(tid), cpu: (Number(fields[11]) + Number(fields[12])) * 10 });
      }
    }
  }
  return threads;
}

/** Of a browser Playwright started; `container` lists WebKit's web processes, `except` the pids of browsers started otherwise. */
export function workerThreads(engine, { container = [], except = new Set() } = {}) {
  return threadsOf(engine, engine === 'webkit' ? container : descendants(process.pid, except));
}

/** Of a browser this process started as `pid`. */
export function workerThreadsUnder(engine, pid) {
  return threadsOf(engine, descendants(pid, new Set()));
}
