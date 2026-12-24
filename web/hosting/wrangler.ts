import { spawn, type ChildProcess } from 'child_process';
import fs from 'fs';
import path from 'path';

/** Wrangler, the one of this folder's own `package.json`, run in this folder for its `wrangler.toml`. */
export class Wrangler {
  private static readonly ENTRY = path.join(import.meta.dirname, 'node_modules/wrangler/bin/wrangler.js');
  private static readonly QUIET = { WRANGLER_SEND_METRICS: 'false', WRANGLER_SEND_ERROR_REPORTS: 'false', WRANGLER_HIDE_BANNER: 'true' };

  /** Resolves with what it said, once it is done; `code` is 0 when it went well. */
  static async run(args: string[], env: NodeJS.ProcessEnv = {}): Promise<{ code: number | null; said: string }> {
    const child = Wrangler.start(args, env);
    let said = '';
    child.stdout!.on('data', (text) => { said += text; });
    child.stderr!.on('data', (text) => { said += text; });
    const code = await new Promise<number | null>((resolve, reject) => {
      child.on('error', reject);
      child.on('close', resolve);
    });
    return { code, said };
  }

  static start(args: string[], env: NodeJS.ProcessEnv): ChildProcess {
    if (!fs.existsSync(Wrangler.ENTRY)) {
      throw new Error('Wrangler is not there: run `npm ci` in web/hosting.');
    }
    return spawn(process.execPath, [Wrangler.ENTRY, ...args], {
      cwd: import.meta.dirname, env: { ...process.env, ...Wrangler.QUIET, ...env }, stdio: ['ignore', 'pipe', 'pipe'],
    });
  }

  /** What it runs on this machine alone: with nobody's account, and asking nothing of Cloudflare. */
  static localEnv(folder: string): NodeJS.ProcessEnv {
    const none: NodeJS.ProcessEnv = {};
    Object.keys(process.env).filter((name) => /^(CLOUDFLARE|CF)_/.test(name)).forEach((name) => { none[name] = undefined; });
    return { ...none, XDG_CONFIG_HOME: folder, CLOUDFLARE_CF_FETCH_ENABLED: 'false' };
  }
}
