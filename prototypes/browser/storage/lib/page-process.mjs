import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

/** Content processes of the browser that runs on `profile`, and of no other. */
function contentProcesses(profile) {
  const all = execFileSync('ps', ['-eo', 'pid=,ppid=,args='], { encoding: 'utf8', maxBuffer: 1 << 26 }).trim().split('\n')
    .map((line) => line.trim().match(/^(\d+)\s+(\d+)\s+(.*)$/).slice(1));
  const own = new Set(all.filter(([, , args]) => args.includes(profile)).map(([pid]) => pid));
  for (let size = -1; size !== own.size;) {
    size = own.size;
    for (const [pid, parent] of all) { if (own.has(parent)) { own.add(pid); } }
  }
  return all.filter(([pid, , args]) => own.has(pid) && /--type=renderer|\btab\b|WebProcess/.test(args)).map(([pid]) => Number(pid));
}

function cpuTicks(pid) {
  try {
    const fields = readFileSync(`/proc/${pid}/stat`, 'utf8').split(') ')[1].split(' ');
    return Number(fields[11]) + Number(fields[12]);
  } catch {
    return 0;
  }
}

/** The process a page runs in: the one that gets busy when the page does. */
export async function processOf(page, profile) {
  const processes = contentProcesses(profile);
  const before = processes.map(cpuTicks);
  await page.evaluate(() => { const end = Date.now() + 700; while (Date.now() < end) { /* busy */ } });
  const used = processes.map((pid, i) => cpuTicks(pid) - before[i]);
  return processes[used.indexOf(Math.max(...used))];
}
