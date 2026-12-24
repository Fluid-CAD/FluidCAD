import { EnvHttpProxyAgent, setGlobalDispatcher } from 'undici';
import { HubRequests } from './hub-requests.ts';
import type { HubClientKind } from './hub-sender.ts';

/**
 * How every hub request leaves the machine: what `HubRequests` holds each
 * one to, over Node's `fetch`, which here also follows `HTTPS_PROXY` and
 * `HTTP_PROXY` (it ignores them on its own), with loopback always exempt.
 *
 * Every request names its client in the user agent:
 * `fluidcad/<version> (<platform>; <arch>; cli|app)`.
 */

export type HubTransportOptions = {
  /** This FluidCAD's version, for the user agent. */
  version: string;
  /** Which FluidCAD is asking: the CLI, or the app's engine. Defaults to `cli`. */
  client?: HubClientKind;
  /** Per-request limit; defaults to {@link HubRequests.JSON_TIMEOUT_MS}. */
  timeoutMs?: number;
  /** The pause before the one retry; defaults to {@link HubRequests.RETRY_DELAY_MS}. */
  retryDelayMs?: number;
  /** Where proxy settings are read; defaults to `process.env`. */
  env?: NodeJS.ProcessEnv;
};

export class HubTransport extends HubRequests {
  private static readonly LOOPBACK = ['localhost', '127.0.0.1', '::1', '[::1]'];
  private static proxyFollowed = false;

  readonly userAgent: string;
  private readonly options: HubTransportOptions;

  constructor(options: HubTransportOptions) {
    const userAgent = HubTransport.userAgent(options.version, options.client ?? 'cli');
    super({
      fetch: (url, init) => fetch(url, init),
      headers: { 'user-agent': userAgent },
      timeoutMs: options.timeoutMs,
      retryDelayMs: options.retryDelayMs,
    });
    this.options = options;
    this.userAgent = userAgent;
    if (!HubTransport.proxyFollowed) {
      HubTransport.proxyFollowed = true;
      HubTransport.followProxyEnvironment(options.env ?? process.env);
    }
  }

  override within(timeoutMs: number): HubTransport {
    return new HubTransport({ ...this.options, timeoutMs: Math.min(this.timeoutMs, timeoutMs) });
  }

  /** `fluidcad/0.0.46 (darwin; arm64; cli)`. */
  static userAgent(version: string, client: HubClientKind, platform: string = process.platform, arch: string = process.arch): string {
    return `fluidcad/${version} (${platform}; ${arch}; ${client})`;
  }

  /**
   * Behind a proxy, hub requests go through it: undici's global dispatcher
   * is the one Node's `fetch` uses underneath, so setting it reaches every
   * `fetch` in the process. Loopback is always exempt (the CLI's own
   * sign-in callback and a local hub must never leave the machine), as is
   * whatever `NO_PROXY` names; `NO_PROXY=*` turns the proxy off. Returns
   * the agent it installed, or null when no proxy is set.
   */
  static followProxyEnvironment(env: NodeJS.ProcessEnv = process.env): EnvHttpProxyAgent | null {
    const httpsProxy = env.HTTPS_PROXY ?? env.https_proxy;
    const httpProxy = env.HTTP_PROXY ?? env.http_proxy;
    const noProxy = env.NO_PROXY ?? env.no_proxy ?? '';
    if (!(httpsProxy || httpProxy) || noProxy.trim() === '*') {
      return null;
    }
    const exempt = [noProxy, ...HubTransport.LOOPBACK].filter((entry) => entry.trim() !== '');
    const agent = new EnvHttpProxyAgent({ httpProxy, httpsProxy, noProxy: exempt.join(',') });
    setGlobalDispatcher(agent);
    return agent;
  }
}
