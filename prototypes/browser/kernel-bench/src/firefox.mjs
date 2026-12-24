// The installed Firefox with a throwaway profile, as the little of a Playwright
// page that run.mjs uses. Playwright's own Firefox runs this kernel several
// times slower (../isolation/FINDINGS.md), so it is no basis for a decision.
import { execFileSync, spawn } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const FIREFOX = process.env.FIREFOX ?? '/usr/bin/firefox';
// Nothing leaves the machine from this profile.
const PREFS = {
  'app.update.enabled': false, 'browser.shell.checkDefaultBrowser': false, 'browser.aboutwelcome.enabled': false, 'browser.newtabpage.enabled': false,
  'datareporting.policy.dataSubmissionEnabled': false, 'datareporting.healthreport.uploadEnabled': false, 'toolkit.telemetry.enabled': false,
  'app.normandy.enabled': false, 'browser.safebrowsing.malware.enabled': false, 'browser.safebrowsing.phishing.enabled': false,
  'network.captive-portal-service.enabled': false, 'network.connectivity-service.enabled': false, 'browser.region.update.enabled': false,
  'extensions.getAddons.cache.enabled': false, 'extensions.update.enabled': false, 'services.settings.server': 'http://127.0.0.1:1/',
};

/** The server's side: give `handler` to serve(). */
export class Remote {
  #queue = [];
  #idle = null;
  #waiting = new Map();
  #next = 1;

  handler = async (req, res, url) => {
    if (url.pathname === '/remote/next') {
      // A page that went away leaves its request behind: only the newest one is answered.
      this.#idle?.destroy();
      this.#idle = res;
      this.#deliver();
      return true;
    }
    if (url.pathname === '/remote/answer') {
      let body = '';
      for await (const chunk of req) {
        body += chunk;
      }
      const { id, value, error } = JSON.parse(body);
      const waiter = this.#waiting.get(id);
      this.#waiting.delete(id);
      error ? waiter?.reject(new Error(error)) : waiter?.resolve(value);
      res.writeHead(204).end();
      return true;
    }
    return false;
  };

  #deliver() {
    if (this.#idle && this.#queue.length) {
      this.#idle.setHeader('Content-Type', 'application/json');
      this.#idle.end(JSON.stringify(this.#queue.shift()));
      this.#idle = null;
    }
  }

  evaluate = (body, argument) => new Promise((resolve, reject) => {
    const id = this.#next++;
    this.#waiting.set(id, { resolve, reject });
    this.#queue.push({ id, code: String(body), argument });
    this.#deliver();
  });

  reset() {
    this.#queue = [];
    this.#waiting.clear();
    this.#idle?.destroy();
    this.#idle = null;
  }
}

export async function runInFirefox(task, remote, origin) {
  const profile = mkdtempSync(join(tmpdir(), 'kernel-bench-firefox-'));
  writeFileSync(join(profile, 'user.js'), Object.entries(PREFS).map(([key, value]) => `user_pref(${JSON.stringify(key)}, ${JSON.stringify(value)});`).join('\n'));
  const version = execFileSync(FIREFOX, ['--version'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).match(/Firefox (\S+)/)?.[1];
  remote.reset();
  const url = `${origin}/?remote`;
  const child = spawn(FIREFOX, ['--headless', '--no-remote', '--profile', profile, url], { stdio: 'ignore', detached: true });
  const stop = () => {
    try {
      process.kill(-child.pid, 'SIGKILL');
    } catch {
      // Gone already.
    }
  };
  process.once('exit', stop);
  let opened = false;
  const page = {
    evaluate: remote.evaluate,
    /** The first page is the one Firefox was started with. */
    async goto() {
      if (opened) {
        await remote.evaluate(() => { setTimeout(() => location.reload(), 50); });
        // Until the old page is gone it would answer for the new one.
        await new Promise((done) => setTimeout(done, 400));
      }
      opened = true;
    },
    waitForFunction: (body) => remote.evaluate(body),
  };
  try {
    return { ok: true, version, value: await task({ page, name: 'firefox' }), log: [] };
  } catch (error) {
    return { ok: false, version, error: String(error?.message ?? error), log: [] };
  } finally {
    process.off('exit', stop);
    stop();
    await new Promise((done) => (child.exitCode === null && child.signalCode === null ? child.once('exit', done) : done()));
    remote.reset();
    rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
}
