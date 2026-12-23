// The WebKitGTK installed on this machine, as the little of a Playwright page
// that run.mjs uses. A second WebKit beside the harness's, often a newer one,
// and one that needs no container. Its window opens on a display of its own.
import { spawn } from 'node:child_process';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { createInterface } from 'node:readline';
import { join } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { HERE } from './paths.mjs';

const DISPLAY = 78;

export const hasWebKitGtk = () => ['/usr/bin/gjs', '/usr/bin/Xvnc', '/usr/bin/dbus-run-session'].every(existsSync)
  && ['/usr/lib64', '/usr/lib', '/usr/lib/x86_64-linux-gnu'].some((dir) => existsSync(`${dir}/girepository-1.0/WebKit-6.0.typelib`));

/** The resident memory of the web process below `ancestor`. */
function residentBytes(ancestor) {
  const processes = new Map(readdirSync('/proc').filter((name) => /^\d+$/.test(name)).flatMap((pid) => {
    try {
      const status = readFileSync(`/proc/${pid}/status`, 'utf8');
      const field = (name) => new RegExp(`^${name}:\\s*(\\S+)`, 'm').exec(status)?.[1];
      return [[Number(pid), { name: field('Name'), parent: Number(field('PPid')), resident: Number(field('VmRSS') ?? 0) * 1024 }]];
    } catch {
      return [];
    }
  }));
  const isBelow = (pid) => pid === ancestor || (pid > 1 && isBelow(processes.get(pid)?.parent ?? 0));
  return [...processes].filter(([pid, { name }]) => name.startsWith('WebKitWebProc') && isBelow(pid)).reduce((sum, [, { resident }]) => sum + resident, 0);
}

/** Runs `task` as `runInBrowsers` does, in the installed WebKitGTK. */
export async function runInWebKitGtk(task) {
  const name = 'webkitgtk';
  const screen = spawn('Xvnc', [`:${DISPLAY}`, '-geometry', '1000x700', '-depth', '24', '-SecurityTypes', 'None', '-rfbport', '-1', '-rfbunixpath', join(HERE, 'dist/vnc.sock')], { stdio: 'ignore' });
  while (!existsSync(`/tmp/.X11-unix/X${DISPLAY}`) && screen.exitCode === null) {
    await wait(50);
  }
  const env = { ...process.env, DISPLAY: `:${DISPLAY}`, GDK_BACKEND: 'x11', XDG_SESSION_TYPE: 'x11', LIBGL_ALWAYS_SOFTWARE: '1', GIO_USE_VFS: 'local' };
  delete env.WAYLAND_DISPLAY;
  delete env.DBUS_SESSION_BUS_ADDRESS;
  const shell = spawn('dbus-run-session', ['--', 'gjs', '-m', join(HERE, 'webkitgtk-shell.js')], { env, stdio: ['pipe', 'pipe', 'ignore'] });
  const stop = () => {
    shell.kill();
    screen.kill();
  };
  process.once('exit', stop);
  for (const signal of ['SIGINT', 'SIGTERM']) {
    process.once(signal, () => process.exit(1));
  }
  const waiting = new Map();
  let next = 0;
  const ready = new Promise((done, fail) => waiting.set('ready', { done, fail }));
  const failAll = (error) => waiting.forEach(({ fail }) => fail(error));
  createInterface({ input: shell.stdout }).on('line', (line) => {
    if (!line.startsWith('{')) {
      return;
    }
    const message = JSON.parse(line);
    const call = waiting.get(message.id);
    waiting.delete(message.id);
    message.error ? call?.fail(new Error(message.error)) : call?.done(message);
  });
  shell.on('exit', () => failAll(new Error('WebKitGTK ended')));
  const send = (message) => new Promise((done, fail) => {
    waiting.set(next, { done, fail });
    shell.stdin.write(`${JSON.stringify({ id: next++, ...message })}\n`);
  });
  const evaluate = async (body, argument) => {
    const code = `return JSON.stringify(await (${body})(${JSON.stringify(argument) ?? ''}) ?? null)`;
    return JSON.parse((await send({ code })).value);
  };
  const page = {
    goto: (url) => send({ url }),
    evaluate,
    residentBytes: () => residentBytes(shell.pid),
    /** WebKit takes no request from outside: enough garbage makes it collect. */
    requestGC: () => evaluate(async () => {
      for (let n = 0; n < 40; n++) {
        Array.from({ length: 20000 }, () => new Array(16).fill(n));
        await new Promise((done) => setTimeout(done, 5));
      }
    }),
    waitForTimeout: (ms) => wait(ms),
    async waitForFunction(body) {
      while (!await evaluate(body)) {
        await wait(50);
      }
    },
    addScriptTag: ({ url, type }) => evaluate((input) => {
      document.head.append(Object.assign(document.createElement('script'), { src: input.url, type: input.type }));
    }, { url, type }),
  };
  try {
    const { version } = await ready;
    return { name, version, ok: true, value: await task({ page, name }), log: [] };
  } catch (error) {
    return { name, ok: false, error: String(error?.message ?? error), log: [] };
  } finally {
    shell.stdin.end();
    stop();
  }
}
